import type { Interim, TranscriberState } from "../../../shared/protocol.js";
import type { SpeakerRun } from "../transcript.js";

export interface TranscriberEvents {
  interim(interim: Interim | null): void;
  final(runs: SpeakerRun[]): void;
  utteranceEnd(): void;
  state(state: TranscriberState, detail?: string): void;
}

/** A live speech-to-text stream for one room. */
export interface Transcriber {
  start(): void;
  /** 16 kHz mono signed 16-bit little-endian PCM. */
  send(audio: Buffer): void;
  stop(): void;
}

export type TranscriberFactory = (events: TranscriberEvents) => Transcriber;
