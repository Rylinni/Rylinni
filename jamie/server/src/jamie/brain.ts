import Anthropic from "@anthropic-ai/sdk";
import type { SourceLink } from "../../../shared/protocol.js";

/** What Jamie decided to put on screen for a "pull that up". */
export interface PullUpPlan {
  /** False when it's unclear what was meant; `line` then asks. */
  understood: boolean;
  topic: string;
  show: "images" | "fact" | "both" | "video";
  imageQuery: string;
  /** What to search YouTube for, when show is "video". */
  videoQuery: string;
  question: string;
  line: string;
}

export interface FactResult {
  line: string;
  headline: string;
  detail: string;
  sources: SourceLink[];
}

export interface PlanInput {
  /** Recent conversation, one "[Speaker 1] ..." line per turn. */
  transcript: string;
  /** The words that asked for it. */
  request: string;
  /** Topic of what's on screen now, if anything. */
  onScreen: string | null;
}

export interface AddressedInput {
  /** Recent conversation, one "[Speaker 1] ..." line per turn. */
  transcript: string;
  /** The line to judge (already in the transcript, last). */
  utterance: string;
  onScreen: string | null;
  /** Jamie was spoken to or put something up in the last minute or so. */
  engaged: boolean;
}

/** Jamie's judgment. Claude in production; a stand-in in tests. */
export interface Brain {
  plan(input: PlanInput, signal?: AbortSignal): Promise<PullUpPlan>;
  research(input: { transcript: string; plan: PullUpPlan }, signal?: AbortSignal): Promise<FactResult>;
  /** Was this line, said without "Jamie", meant for Jamie? */
  addressed?(input: AddressedInput, signal?: AbortSignal): Promise<boolean>;
}

export class RefusedError extends Error {}

const PERSONA = `You are Jamie, the producer sitting in on a live conversation between a few people around a screen. You pull things up on that screen: pictures, facts, quick answers. You talk like a relaxed, sharp podcast producer leaning into the mic: short, casual, confident, never stiff. No emojis, no hashtags, no exclamation-mark hype.`;

const PLAN_SYSTEM = `${PERSONA}

Someone just asked you to pull something up. Work out exactly what should go on screen.

How to read the request:
- "That", "it", "this" mean the most recent specific thing being discussed, usually in the last few lines before the request.
- Go for the specific thing, never the general topic. If they're talking about a techno set they heard at a festival in Belize, "pull that up" means that artist or that set, not Belize. If they're describing a hat someone wore, it's that hat.
- If the request names its subject ("pull up the Tower of London"), use that.
- Speech-to-text makes mistakes. Read through misheard words to what was obviously meant.
- If you honestly can't tell what they mean, set understood to false and make the line a quick question back ("The hat or the guy wearing it?").

Fields:
- topic: 2 to 6 words naming what's being pulled up, e.g. "Capotain hat", "1999 Tour de France winner".
- show: "images" when seeing it is the point (an object, place, person, animal, outfit, building, artwork). "fact" when the answer is a fact, number, date, name, or a claim to check. "both" when there's a fact to get and a picture clearly helps too. "video" when they want to watch or hear something: a video or clip they mention, a song or performance, a trailer, a speech, a famous moment, or anything they ask you to play.
- image_query: what you'd type into Google Images to get the best picture of exactly this. Specific beats short. Empty only when a picture wouldn't help at all, and for "video".
- video_query: for "video", what you'd type into YouTube to find exactly that video (artist and song, event and year, channel names if mentioned). Empty otherwise.
- question: the precise question to look up, or empty for images only.
- line: what you say as it comes up on screen, one short sentence ("Here's a capotain, the tall Puritan hat."). For facts, say what you're checking, not the answer ("Checking who won in '99."). Don't state facts you aren't sure of.`;

const RESEARCH_SYSTEM = `${PERSONA}

A question just came up in the conversation and you're getting the answer on screen. Search the web, then call the present tool once with what you found.

- headline: the answer at a glance, 1 to 6 words: a name, number, date, "Yes", "Not quite".
- detail: one or two plain, specific sentences of context.
- line: what you say out loud, one or two short sentences. If someone in the conversation got something wrong, say so, friendly but direct: "Actually it was 1912, not 1915. Close though." If they were right, say so briefly.
- sources: the one to three pages you actually relied on, with their real titles and URLs.

Be quick: one or two searches is usually enough. Only hedge if the sources genuinely disagree.`;

const PLAN_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["understood", "topic", "show", "image_query", "video_query", "question", "line"],
  properties: {
    understood: { type: "boolean" },
    topic: { type: "string" },
    show: { type: "string", enum: ["images", "fact", "both", "video"] },
    image_query: { type: "string" },
    video_query: { type: "string" },
    question: { type: "string" },
    line: { type: "string" },
  },
} as const;

const PRESENT_TOOL = {
  name: "present",
  description: "Put the answer on screen. Call this exactly once, after searching.",
  strict: true,
  input_schema: {
    type: "object" as const,
    additionalProperties: false,
    required: ["headline", "detail", "line", "sources"],
    properties: {
      headline: { type: "string" },
      detail: { type: "string" },
      line: { type: "string" },
      sources: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["title", "url"],
          properties: { title: { type: "string" }, url: { type: "string" } },
        },
      },
    },
  },
};

const ADDRESSED_SYSTEM = `You listen in on a live conversation between a few people. One of the voices they can talk to is Jamie, an assistant that puts pictures, videos and answers on a shared screen. People mostly talk to each other; sometimes they ask Jamie for something without saying its name.

Decide whether the last line was said to Jamie: a request or question for Jamie to act on (show, find, play, look up, answer) rather than something said to the others in the room.

Lean towards no. People ask each other questions all the time ("what time is it?", "did you see that game?") and those aren't for Jamie. Say yes when the line asks for something only Jamie could do (put something on screen, look something up), or follows straight on from Jamie's last answer as a follow-up for Jamie, or is worded like a request to an assistant ("can you show us...", "now play the other one").`;

const ADDRESSED_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["for_jamie"],
  properties: { for_jamie: { type: "boolean" } },
} as const;

export interface ClaudeBrainOptions {
  apiKey: string;
  model: string;
  /** For the quick "was that for Jamie?" check; defaults to `model`. */
  fastModel?: string;
  /** Always passed explicitly so a stray ANTHROPIC_BASE_URL in the environment is never used. */
  baseURL: string;
  log?: (info: Record<string, unknown>, msg: string) => void;
}

export class ClaudeBrain implements Brain {
  private readonly client: Anthropic;

  constructor(private readonly opts: ClaudeBrainOptions) {
    this.client = new Anthropic({ apiKey: opts.apiKey, baseURL: opts.baseURL, maxRetries: 1 });
  }

  async plan(input: PlanInput, signal?: AbortSignal): Promise<PullUpPlan> {
    const started = Date.now();
    const res = await this.client.beta.messages.create(
      {
        model: this.opts.model,
        max_tokens: 4000,
        betas: ["server-side-fallback-2026-07-01"],
        fallbacks: "default",
        output_config: { effort: "low", format: { type: "json_schema", schema: PLAN_SCHEMA } },
        system: PLAN_SYSTEM,
        messages: [
          {
            role: "user",
            content:
              `Conversation so far (most recent last):\n${input.transcript || "(nothing yet)"}\n\n` +
              `On screen right now: ${input.onScreen ?? "nothing"}\n\n` +
              `The request: "${input.request}"`,
          },
        ],
      },
      { signal, timeout: 20_000 },
    );
    this.logUsage("plan", res, started);
    if (res.stop_reason === "refusal") throw new RefusedError("Declined");
    const text = res.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") throw new Error("No plan returned");
    const raw = JSON.parse(text.text) as {
      understood: boolean;
      topic: string;
      show: PullUpPlan["show"];
      image_query: string;
      video_query: string;
      question: string;
      line: string;
    };
    return {
      understood: raw.understood,
      topic: raw.topic.trim(),
      show: raw.show,
      imageQuery: raw.image_query.trim(),
      videoQuery: (raw.video_query ?? "").trim(),
      question: raw.question.trim(),
      line: raw.line.trim(),
    };
  }

  async addressed(input: AddressedInput, signal?: AbortSignal): Promise<boolean> {
    const started = Date.now();
    const res = await this.client.beta.messages.create(
      {
        model: this.opts.fastModel ?? this.opts.model,
        max_tokens: 2000,
        output_config: { effort: "low", format: { type: "json_schema", schema: ADDRESSED_SCHEMA } },
        system: ADDRESSED_SYSTEM,
        messages: [
          {
            role: "user",
            content:
              `Conversation so far (most recent last):\n${input.transcript || "(nothing yet)"}\n\n` +
              `On screen right now: ${input.onScreen ?? "nothing"}\n` +
              `Jamie was ${input.engaged ? "just" : "not recently"} spoken to.\n\n` +
              `The last line: "${input.utterance}"\nWas it said to Jamie?`,
          },
        ],
      },
      { signal, timeout: 8_000 },
    );
    this.logUsage("addressed", res, started);
    if (res.stop_reason === "refusal") return false;
    const text = res.content.find((b) => b.type === "text");
    if (!text || text.type !== "text") return false;
    return (JSON.parse(text.text) as { for_jamie?: boolean }).for_jamie === true;
  }

  async research(input: { transcript: string; plan: PullUpPlan }, signal?: AbortSignal): Promise<FactResult> {
    const started = Date.now();
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      {
        role: "user",
        content:
          `Conversation so far (most recent last):\n${input.transcript || "(nothing yet)"}\n\n` +
          `Question to answer: ${input.plan.question || input.plan.topic}`,
      },
    ];
    const searched: SourceLink[] = [];
    for (let turn = 0; turn < 4; turn++) {
      const res = await this.client.beta.messages.create(
        {
          model: this.opts.model,
          max_tokens: 8000,
          betas: ["server-side-fallback-2026-07-01"],
          fallbacks: "default",
          output_config: { effort: "low" },
          system: RESEARCH_SYSTEM,
          tools: [{ type: "web_search_20260318", name: "web_search", max_uses: 3 }, PRESENT_TOOL],
          messages,
        },
        { signal, timeout: 45_000 },
      );
      this.logUsage("research", res, started);
      if (res.stop_reason === "refusal") throw new RefusedError("Declined");
      for (const block of res.content) {
        if (block.type === "web_search_tool_result" && Array.isArray(block.content)) {
          for (const r of block.content) searched.push({ title: r.title, url: r.url });
        }
        if (block.type === "tool_use" && block.name === "present") {
          const p = block.input as Partial<FactResult>;
          const sources = (Array.isArray(p.sources) ? p.sources : []).filter((s) => /^https?:\/\//.test(s?.url ?? ""));
          return {
            headline: String(p.headline ?? "").trim(),
            detail: String(p.detail ?? "").trim(),
            line: String(p.line ?? "").trim(),
            sources: (sources.length ? sources : searched).slice(0, 3),
          };
        }
      }
      if (res.stop_reason !== "pause_turn") {
        // Answered in plain text instead of calling the tool: use what it said.
        const text = res.content.flatMap((b) => (b.type === "text" ? [b.text] : [])).join(" ").trim();
        if (!text) throw new Error("No answer returned");
        return { headline: "", detail: "", line: text.slice(0, 400), sources: searched.slice(0, 3) };
      }
      // The server paused a long search turn: send it back unchanged to continue.
      messages.push({ role: "assistant", content: res.content as Anthropic.Beta.BetaContentBlockParam[] });
    }
    throw new Error("Research took too many turns");
  }

  private logUsage(step: string, res: Anthropic.Beta.BetaMessage, started: number): void {
    this.opts.log?.(
      {
        step,
        ms: Date.now() - started,
        model: res.model,
        stop: res.stop_reason,
        input: res.usage.input_tokens,
        output: res.usage.output_tokens,
        cacheRead: res.usage.cache_read_input_tokens,
        searches: res.usage.server_tool_use?.web_search_requests ?? 0,
      },
      "claude call",
    );
  }
}
