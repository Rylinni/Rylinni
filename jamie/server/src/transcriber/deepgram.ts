import WebSocket from "ws";
import { AUDIO_SAMPLE_RATE } from "../../../shared/protocol.js";
import { splitBySpeaker, type SttWord } from "../transcript.js";
import type { Transcriber, TranscriberEvents } from "./types.js";

export interface DeepgramOptions {
  apiKey: string;
  /** Listen endpoint, e.g. wss://api.deepgram.com/v1/listen */
  url: string;
  keepAliveMs?: number;
  maxRetries?: number;
  backoffMs?: (attempt: number) => number;
}

/** Streaming parameters. Kept in one place so they're easy to tune. */
export function deepgramListenUrl(base: string): string {
  const params = new URLSearchParams({
    model: "nova-3",
    language: "en",
    encoding: "linear16",
    sample_rate: String(AUDIO_SAMPLE_RATE),
    channels: "1",
    smart_format: "true",
    punctuate: "true",
    diarize: "true",
    interim_results: "true",
    utterance_end_ms: "1000",
    vad_events: "true",
    endpointing: "300",
    keyterm: "Jamie",
  });
  return `${base}?${params}`;
}

interface DgResults {
  type: "Results";
  is_final?: boolean;
  channel?: { alternatives?: { transcript?: string; words?: SttWord[] }[] };
}

/** Bytes of audio held while (re)connecting: ~5 s. */
const MAX_QUEUED_BYTES = AUDIO_SAMPLE_RATE * 2 * 5;
/** A connection that lasted this long counts as healthy, resetting the retry count. */
const HEALTHY_CONNECTION_MS = 5000;

export class DeepgramTranscriber implements Transcriber {
  private ws: WebSocket | null = null;
  private stopped = false;
  private attempt = 0;
  private queue: Buffer[] = [];
  private queuedBytes = 0;
  private lastSentAt = 0;
  private keepAlive: NodeJS.Timeout | null = null;
  private retryTimer: NodeJS.Timeout | null = null;

  private readonly keepAliveMs: number;
  private readonly maxRetries: number;
  private readonly backoffMs: (attempt: number) => number;

  constructor(
    private readonly opts: DeepgramOptions,
    private readonly events: TranscriberEvents,
  ) {
    this.keepAliveMs = opts.keepAliveMs ?? 3000;
    this.maxRetries = opts.maxRetries ?? 6;
    this.backoffMs = opts.backoffMs ?? ((n) => Math.min(8000, 500 * 2 ** (n - 1)));
  }

  start(): void {
    this.stopped = false;
    this.events.state("connecting");
    this.connect();
    this.keepAlive = setInterval(() => this.tickKeepAlive(), Math.max(250, this.keepAliveMs / 2));
  }

  send(audio: Buffer): void {
    if (this.stopped) return;
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(audio);
      this.lastSentAt = Date.now();
      return;
    }
    this.queue.push(audio);
    this.queuedBytes += audio.length;
    while (this.queuedBytes > MAX_QUEUED_BYTES && this.queue.length) {
      this.queuedBytes -= this.queue.shift()!.length;
    }
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.clearTimers();
    this.queue = [];
    this.queuedBytes = 0;
    const ws = this.ws;
    this.ws = null;
    if (ws?.readyState === WebSocket.OPEN) {
      // Ask Deepgram to flush the last words, then close if it hasn't already.
      ws.send(JSON.stringify({ type: "CloseStream" }));
      setTimeout(() => ws.close(), 1500).unref();
    } else {
      ws?.terminate();
    }
    this.events.state("off");
  }

  private connect(): void {
    const ws = new WebSocket(deepgramListenUrl(this.opts.url), {
      headers: { Authorization: `Token ${this.opts.apiKey}` },
    });
    this.ws = ws;
    let openedAt = 0;
    let rejectedStatus: number | null = null;

    ws.on("unexpected-response", (_req, res) => {
      rejectedStatus = res.statusCode ?? 0;
      ws.terminate();
    });
    ws.on("open", () => {
      openedAt = Date.now();
      this.events.state("live");
      for (const chunk of this.queue) ws.send(chunk);
      this.queue = [];
      this.queuedBytes = 0;
      this.lastSentAt = Date.now();
    });
    ws.on("message", (data, isBinary) => {
      if (!isBinary) this.handleMessage(data.toString());
    });
    ws.on("error", () => {
      // "close" always follows; reconnect logic lives there.
    });
    ws.on("close", (code, reason) => {
      // Messages from a connection that stop() already handed off still count, but its close doesn't.
      if (this.ws !== ws) return;
      this.ws = null;
      this.events.interim(null);
      if (this.stopped) return;

      if (rejectedStatus === 401 || rejectedStatus === 403) {
        this.fail("Deepgram rejected the API key.");
        return;
      }
      if (openedAt && Date.now() - openedAt >= HEALTHY_CONNECTION_MS) this.attempt = 0;
      this.attempt += 1;
      if (this.attempt > this.maxRetries) {
        const why = rejectedStatus ? `HTTP ${rejectedStatus}` : `${code} ${reason.toString()}`.trim();
        this.fail(`Lost the speech-to-text connection (${why}).`);
        return;
      }
      this.events.state("reconnecting");
      this.retryTimer = setTimeout(() => this.connect(), this.backoffMs(this.attempt));
    });
  }

  private handleMessage(raw: string): void {
    let msg: { type?: string };
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg.type === "Results") {
      const alt = (msg as DgResults).channel?.alternatives?.[0];
      const words = alt?.words ?? [];
      if ((msg as DgResults).is_final) {
        this.events.interim(null);
        const runs = splitBySpeaker(words);
        if (runs.length) this.events.final(runs);
      } else {
        const text = alt?.transcript?.trim() ?? "";
        const speaker = words.find((w) => typeof w.speaker === "number")?.speaker ?? null;
        this.events.interim(text ? { speaker, text } : null);
      }
    } else if (msg.type === "UtteranceEnd") {
      this.events.utteranceEnd();
    }
  }

  private tickKeepAlive(): void {
    if (this.ws?.readyState !== WebSocket.OPEN) return;
    if (Date.now() - this.lastSentAt >= this.keepAliveMs) {
      this.ws.send(JSON.stringify({ type: "KeepAlive" }));
      this.lastSentAt = Date.now();
    }
  }

  private fail(detail: string): void {
    this.stopped = true;
    this.clearTimers();
    this.events.state("error", detail);
  }

  private clearTimers(): void {
    if (this.keepAlive) clearInterval(this.keepAlive);
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.keepAlive = null;
    this.retryTimer = null;
  }
}
