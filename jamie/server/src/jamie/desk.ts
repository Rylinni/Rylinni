import { randomBytes } from "node:crypto";
import type { Card, CardBody, ImageResult, Segment, SourceLink } from "../../../shared/protocol.js";
import type { Transcript } from "../transcript.js";
import type { Brain, FactResult, PullUpPlan } from "./brain.js";
import { RefusedError } from "./brain.js";
import { detectCommand, explicitSubject } from "./commands.js";
import type { ImageSearch } from "./images.js";
import type { Screen } from "./screen.js";

export interface DeskDeps {
  /** Claude; null when no API key is configured (only explicitly named things can be pulled up then). */
  brain: Brain | null;
  images: ImageSearch;
  log?: (info: Record<string, unknown>, msg: string) => void;
  /** How long to wait for the rest of a request ("Jamie, pull up..." "...the Eiffel Tower"). */
  requestWindowMs?: number;
}

const CONTEXT_SEGMENTS = 40;
const CONTEXT_WINDOW_MS = 6 * 60 * 1000;

export function formatTranscript(segments: Segment[], now = Date.now()): string {
  return segments
    .filter((s) => now - s.at <= CONTEXT_WINDOW_MS)
    .slice(-CONTEXT_SEGMENTS)
    .map((s) => `[${s.source === "typed" ? "Typed" : s.speaker === null ? "Someone" : `Speaker ${s.speaker + 1}`}] ${s.text}`)
    .join("\n");
}

function imageSources(images: ImageResult[]): SourceLink[] {
  const seen = new Set<string>();
  const out: SourceLink[] = [];
  for (const i of images) {
    if (!i.source || seen.has(i.source)) continue;
    seen.add(i.source);
    out.push({ title: i.source, url: i.pageUrl });
    if (out.length === 3) break;
  }
  return out;
}

/** Without Claude, only a named subject can be pulled up ("pull up the Eiffel Tower"). */
export function plainPlan(request: string): PullUpPlan {
  const subject = explicitSubject(request);
  if (!subject) {
    return {
      understood: false,
      topic: "",
      show: "images",
      imageQuery: "",
      question: "",
      line: "Name it and I'll pull it up, like \"pull up the Eiffel Tower.\"",
    };
  }
  return { understood: true, topic: subject, show: "images", imageQuery: subject, question: "", line: `Here's ${subject}.` };
}

interface Job {
  cardId: string;
  request: string;
  /** Topic of what was on screen when the request came in. */
  onScreen: string | null;
  controller: AbortController;
  /** Resolves when the request has been heard out. */
  heardOut: Promise<void>;
  finishHearing: () => void;
}

/**
 * Jamie's desk: hears every finished bit of transcript, acts on explicit commands
 * right away, and runs "pull that up" requests from a placeholder card to a finished one.
 */
export class Desk {
  /** Words heard since the last pause or command. */
  private utterance = "";
  private job: Job | null = null;
  private readonly requestWindowMs: number;

  constructor(
    private readonly transcript: Transcript,
    private readonly screen: Screen,
    private readonly deps: DeskDeps,
  ) {
    this.requestWindowMs = deps.requestWindowMs ?? 1500;
  }

  heard(segments: Segment[]): void {
    for (const s of segments) {
      if (this.job && this.isHearing(this.job)) {
        // Still part of the request that started the current pull-up.
        this.job.request += ` ${s.text}`;
        continue;
      }
      this.utterance = this.utterance ? `${this.utterance} ${s.text}` : s.text;
      const card = this.screen.current;
      const detected = detectCommand(this.utterance, {
        screenActive: !!card,
        showingImages: card?.body.kind === "images",
      });
      if (!detected) continue;
      const request = this.utterance;
      this.utterance = "";
      if (detected.kind === "nav") this.screen.apply(detected.command);
      else this.pullUp(request);
    }
  }

  /** The speaker paused: whatever comes next is a new utterance. */
  paused(): void {
    this.utterance = "";
    this.job?.finishHearing();
  }

  dispose(): void {
    this.job?.controller.abort();
    this.job = null;
  }

  private hearing = new WeakSet<Job>();
  private isHearing(job: Job): boolean {
    return this.hearing.has(job);
  }

  pullUp(request: string): void {
    this.job?.controller.abort();
    const onScreen = this.screen.current?.topic || null;
    const card: Card = {
      id: randomBytes(6).toString("base64url"),
      createdAt: Date.now(),
      topic: "",
      line: null,
      status: "working",
      body: { kind: "pending" },
      sources: [],
    };
    this.screen.show(card);

    let finishHearing!: () => void;
    const heardOut = new Promise<void>((resolve) => (finishHearing = resolve));
    const job: Job = { cardId: card.id, request, onScreen, controller: new AbortController(), heardOut, finishHearing };
    this.hearing.add(job);
    const timer = setTimeout(finishHearing, this.requestWindowMs);
    void heardOut.then(() => {
      clearTimeout(timer);
      this.hearing.delete(job);
    });
    this.job = job;
    void this.run(job);
  }

  private update(job: Job, patch: Partial<Omit<Card, "id" | "createdAt">>): void {
    if (!job.controller.signal.aborted) this.screen.update(job.cardId, patch);
  }

  private async run(job: Job): Promise<void> {
    const { brain, images, log } = this.deps;
    const signal = job.controller.signal;
    const started = Date.now();
    try {
      await job.heardOut;
      if (signal.aborted) return;
      const transcript = formatTranscript(this.transcript.recent(CONTEXT_SEGMENTS));
      const plan = brain
        ? await brain.plan({ transcript, request: job.request.trim(), onScreen: job.onScreen }, signal) : plainPlan(job.request);
      if (signal.aborted) return;
      if (!plan.understood) {
        this.update(job, { status: "failed", body: { kind: "note" }, line: plan.line || "Pull what up? Say it again." });
        return;
      }
      this.update(job, { topic: plan.topic, line: plan.line });

      const wantFact = plan.show !== "images" && brain !== null;
      const imagesP = plan.imageQuery
        ? images.search(plan.imageQuery, signal).catch((err: Error) => {
            log?.({ err: err.message }, "image search failed");
            return [] as ImageResult[];
          })
        : Promise.resolve([] as ImageResult[]);
      const factP: Promise<FactResult | null> = wantFact
        ? brain!.research({ transcript, plan }, signal).catch((err: Error) => {
            if (!signal.aborted) log?.({ err: err.message }, "research failed");
            return null;
          })
        : Promise.resolve(null);

      const found = await imagesP;
      if (signal.aborted) return;
      const showGrid = plan.show !== "fact" && found.length > 0;
      if (showGrid) {
        this.update(job, {
          body: { kind: "images", query: plan.imageQuery, images: found },
          sources: imageSources(found),
          status: wantFact ? "working" : "ready",
        });
      } else if (wantFact && found.length > 0) {
        // A fact takes a while to research; show the thing itself while it does, then fill in the answer.
        this.update(job, { body: { kind: "fact", headline: "", detail: "", image: found[0] }, sources: imageSources(found) });
      }
      log?.({ ms: Date.now() - started, images: found.length, provider: images.name }, "pull-up images");

      if (!wantFact) {
        if (!showGrid) {
          this.update(job, { status: "failed", body: { kind: "note" }, line: `Couldn't find a good picture of that.` });
        }
        return;
      }

      const fact = await factP;
      if (signal.aborted) return;
      if (!fact) {
        if (showGrid) this.update(job, { status: "ready" });
        else this.update(job, { status: "failed", body: { kind: "note" }, line: "Couldn't track that one down." });
        return;
      }
      const summary = { headline: fact.headline, detail: fact.detail };
      const body: CardBody = showGrid
        ? { kind: "images", query: plan.imageQuery, images: found, fact: fact.headline ? summary : undefined }
        : { kind: "fact", headline: fact.headline, detail: fact.detail, image: found[0] ?? null };
      this.update(job, { body, line: fact.line || plan.line, sources: fact.sources.length ? fact.sources : imageSources(found), status: "ready" });
      log?.({ ms: Date.now() - started }, "pull-up done");
    } catch (err) {
      if (signal.aborted) return;
      log?.({ err: (err as Error).message }, "pull-up failed");
      const line = err instanceof RefusedError ? "Going to pass on that one." : "Couldn't pull that up. Try again?";
      this.update(job, { status: "failed", body: { kind: "note" }, line });
    } finally {
      if (this.job === job) this.job = null;
    }
  }
}
