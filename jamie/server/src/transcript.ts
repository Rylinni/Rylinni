import type { Interim, Segment } from "../../shared/protocol.js";

/** A stretch of speech by one speaker, before it becomes a stored segment. */
export interface SpeakerRun {
  speaker: number | null;
  text: string;
}

export interface SttWord {
  word: string;
  punctuated_word?: string;
  speaker?: number;
}

/** Group consecutive words by speaker. */
export function splitBySpeaker(words: SttWord[]): SpeakerRun[] {
  const runs: SpeakerRun[] = [];
  for (const w of words) {
    const text = (w.punctuated_word ?? w.word).trim();
    if (!text) continue;
    const speaker = typeof w.speaker === "number" ? w.speaker : null;
    const last = runs[runs.length - 1];
    if (last && last.speaker === speaker) last.text += ` ${text}`;
    else runs.push({ speaker, text });
  }
  return runs;
}

/**
 * The conversation so far, kept in memory only for the life of a room.
 * Nothing here is written to disk.
 */
export class Transcript {
  readonly segments: Segment[] = [];
  interim: Interim | null = null;
  private seq = 0;

  constructor(private readonly cap = 1000) {}

  /** `media`: heard while a video played, so possibly the video itself. */
  addFinal(runs: SpeakerRun[], source: Segment["source"], media = false, now = Date.now()): Segment[] {
    const added: Segment[] = [];
    for (const run of runs) {
      const text = run.text.trim();
      if (!text) continue;
      const seg: Segment = { id: `s${++this.seq}`, speaker: run.speaker, text, source, at: now, ...(media ? { media: true } : {}) };
      this.segments.push(seg);
      added.push(seg);
    }
    if (this.segments.length > this.cap) this.segments.splice(0, this.segments.length - this.cap);
    return added;
  }

  recent(n: number): Segment[] {
    return this.segments.slice(-n);
  }
}
