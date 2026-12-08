import { randomBytes } from "node:crypto";
import type { Card, CardBody, ImageResult, Segment, SourceLink, VideoResult } from "../../../shared/protocol.js";
import type { Transcript } from "../transcript.js";
import type { Brain, FactResult, PullUpPlan } from "./brain.js";
import { RefusedError } from "./brain.js";
import { detectCommand, explicitSubject, looksAddressable, mentionsName, soundsFinished } from "./commands.js";
import type { ImageSearch } from "./images.js";
import type { VideoSearch } from "./videos.js";
import type { Screen } from "./screen.js";

export interface DeskDeps {
  /** Claude; null when no API key is configured (only explicitly named things can be pulled up then). */
  brain: Brain | null;
  images: ImageSearch;
  /** YouTube search; null when none is configured (videos then aren't offered). */
  videos?: VideoSearch | null;
  log?: (info: Record<string, unknown>, msg: string) => void;
  /**
   * How long a quiet spell ends a request that's still coming ("Jamie, can you pull up..." "...that video
   * from the concert"). Any words, even half-heard ones, restart it.
   */
  requestWindowMs?: number;
  /** After Jamie is spoken to or puts something up, follow-ups count without "Jamie" for this long. */
  engagedMs?: number;
}

/** The longest a single request is listened to, however much is said. */
const MAX_REQUEST_MS = 15_000;

const CONTEXT_SEGMENTS = 40;
const CONTEXT_WINDOW_MS = 6 * 60 * 1000;

export function formatTranscript(segments: Segment[], now = Date.now()): string {
  return segments
    .filter((s) => now - s.at <= CONTEXT_WINDOW_MS && !s.media)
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
      videoQuery: "",
      question: "",
      line: "Name it and I'll pull it up, like \"pull up the Eiffel Tower.\"",
    };
  }
  if (/\b(video|videos|clip|clips|play|watch|trailer|song|music video)\b/i.test(request)) {
    return { understood: true, topic: subject, show: "video", imageQuery: "", videoQuery: subject, question: "", line: `Here's ${subject}.` };
  }
  return { understood: true, topic: subject, show: "images", imageQuery: subject, videoQuery: "", question: "", line: `Here's ${subject}.` };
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
  /** Restarts the quiet-spell timer: more words are coming. */
  stillTalking: () => void;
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
    this.requestWindowMs = deps.requestWindowMs ?? 1800;
  }

  /** Until when follow-ups count as talking to Jamie without the name. */
  private engagedUntil = 0;
  /** Bumped by each new utterance, so a slow "was that for Jamie?" check can't act on an old one. */
  private utteranceSeq = 0;

  get engaged(): boolean {
    return Date.now() < this.engagedUntil;
  }

  /** Jamie was spoken to or put something up: follow-ups need no name for a while. */
  private engage(): void {
    this.engagedUntil = Date.now() + (this.deps.engagedMs ?? 45_000);
  }

  private context() {
    const card = this.screen.current;
    return {
      screenActive: !!card,
      showingImages: card?.body.kind === "images",
      showingVideos: card?.body.kind === "videos",
      videoPlaying: this.screen.videoPlaying,
      engaged: this.engaged,
    };
  }

  heard(segments: Segment[]): void {
    for (const s of segments) {
      if (this.job && this.isHearing(this.job)) {
        // Still part of the request that started the current pull-up.
        this.job.request += ` ${s.text}`;
        this.job.stillTalking();
        continue;
      }
      if (!this.utterance) this.utteranceSeq++;
      this.utterance = this.utterance ? `${this.utterance} ${s.text}` : s.text;
      // A typed line can't be the video talking.
      const ctx = this.context();
      const detected = detectCommand(this.utterance, s.source === "typed" ? { ...ctx, videoPlaying: false } : ctx);
      if (!detected) continue;
      const request = this.utterance;
      this.utterance = "";
      this.engage();
      if (detected.kind === "nav") this.screen.apply(detected.command);
      else this.pullUp(request);
    }
  }

  /** Something is being said (a half-heard word): a request that's still coming isn't over. */
  speaking(): void {
    if (this.job && this.isHearing(this.job)) this.job.stillTalking();
  }

  /**
   * The speaker paused. A request that sounds finished ("...pull that up.") is complete; one that
   * trails off ("Jamie, can you pull up that video from") gets a moment more. `complete`: a typed line.
   */
  paused(complete = false): void {
    const said = this.utterance;
    this.utterance = "";
    const job = this.job;
    if (job && this.isHearing(job)) {
      if (complete || soundsFinished(job.request)) job.finishHearing();
      else job.stillTalking();
      return;
    }
    if (said) void this.maybeForJamie(said, this.utteranceSeq);
  }

  /**
   * A finished line with no "Jamie" in it that wasn't an obvious command. If it sounds like a request
   * ("can you show us where that is?", "how old is he?"), a quick check reads it in context and decides
   * whether it was said to Jamie or to the room.
   */
  private async maybeForJamie(said: string, seq: number): Promise<void> {
    const { brain, log } = this.deps;
    if (!brain?.addressed || mentionsName(said) || this.screen.videoPlaying || !looksAddressable(said)) return;
    const started = Date.now();
    try {
      const forJamie = await brain.addressed({
        transcript: formatTranscript(this.transcript.recent(CONTEXT_SEGMENTS)),
        utterance: said,
        onScreen: this.screen.current?.topic || null,
        engaged: this.engaged,
      });
      log?.({ ms: Date.now() - started, forJamie }, "addressee check");
      // Something newer was said, or a request started, while checking: that takes over.
      if (!forJamie || seq !== this.utteranceSeq || this.utterance || this.job) return;
      this.engage();
      // Named for detection: it was said to Jamie, so treat it like "Jamie, ..." (a command or a pull-up).
      const detected = detectCommand(`Jamie, ${said}`, { ...this.context(), engaged: true });
      if (detected?.kind === "nav") this.screen.apply(detected.command);
      else this.pullUp(said, true);
    } catch (err) {
      log?.({ err: (err as Error).message }, "addressee check failed");
    }
  }

  dispose(): void {
    this.job?.controller.abort();
    this.job = null;
  }

  private hearing = new WeakSet<Job>();
  private isHearing(job: Job): boolean {
    return this.hearing.has(job);
  }

  /** `heard`: the whole request is already in (a typed line, or one checked after it finished). */
  pullUp(request: string, heard = false): void {
    this.job?.controller.abort();
    const onScreen = this.screen.current?.topic || null;
    const card: Card = {
      id: randomBytes(6).toString("base64url"),
      createdAt: Date.now(),
      topic: "",
      line: null,
      status: "working",
      body: { kind: "pending", listening: !heard },
      sources: [],
    };
    this.screen.show(card);

    let finishHearing!: () => void;
    const heardOut = new Promise<void>((resolve) => (finishHearing = resolve));
    let quiet: NodeJS.Timeout | undefined;
    const stillTalking = () => {
      clearTimeout(quiet);
      quiet = setTimeout(finishHearing, this.requestWindowMs);
    };
    const job: Job = { cardId: card.id, request, onScreen, controller: new AbortController(), heardOut, finishHearing, stillTalking };
    this.job = job;
    if (heard) finishHearing();
    else {
      this.hearing.add(job);
      stillTalking();
      const cap = setTimeout(finishHearing, MAX_REQUEST_MS);
      void heardOut.then(() => {
        clearTimeout(quiet);
        clearTimeout(cap);
        this.hearing.delete(job);
        if (!job.controller.signal.aborted) this.update(job, { body: { kind: "pending" } });
      });
    }
    void this.run(job);
  }

  private update(job: Job, patch: Partial<Omit<Card, "id" | "createdAt">>): void {
    if (!job.controller.signal.aborted) this.screen.update(job.cardId, patch);
  }

  private async runVideo(job: Job, query: string): Promise<void> {
    const { videos, log } = this.deps;
    const signal = job.controller.signal;
    if (!videos) {
      this.update(job, { status: "failed", body: { kind: "note" }, line: "I can't search for videos yet. That needs the SERPER_API_KEY." });
      return;
    }
    const started = Date.now();
    const found: VideoResult[] = await videos.search(query, signal).catch((err: Error) => {
      if (!signal.aborted) log?.({ err: err.message }, "video search failed");
      return [];
    });
    if (signal.aborted) return;
    log?.({ ms: Date.now() - started, videos: found.length }, "pull-up videos");
    if (!found.length) {
      this.update(job, { status: "failed", body: { kind: "note" }, line: "Couldn't find a video of that." });
      return;
    }
    this.update(job, {
      body: { kind: "videos", query, videos: found },
      sources: [{ title: `YouTube · ${found[0].channel || "video"}`, url: found[0].url }],
      status: "ready",
    });
    // Straight to the top result, playing; "show me the other videos" goes back to the list.
    if (this.screen.current?.id === job.cardId) this.screen.play(0);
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
      this.engage();

      if (plan.show === "video") {
        await this.runVideo(job, plan.videoQuery || plan.topic);
        return;
      }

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
