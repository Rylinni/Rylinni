// Messages exchanged between the Jamie server and its screens over the room WebSocket.
// Binary frames from the host are raw audio: 16 kHz, mono, signed 16-bit little-endian PCM.

export const AUDIO_SAMPLE_RATE = 16000;

export type Role = "host" | "stage" | "remote";

export type TranscriberState =
  | "off" // not listening
  | "connecting"
  | "live"
  | "reconnecting"
  | "unavailable" // no speech-to-text key configured: typed lines only
  | "error";

export interface Segment {
  id: string;
  /** Diarized speaker index from speech-to-text; null for typed lines. */
  speaker: number | null;
  text: string;
  source: "speech" | "typed";
  /** Wall-clock time the segment was finalized (epoch ms). */
  at: number;
}

export interface Interim {
  speaker: number | null;
  text: string;
}

export interface DeviceInfo {
  id: string;
  role: Role;
  label: string;
}

export interface RoomStatus {
  listening: boolean;
  transcriber: TranscriberState;
  /** Human-readable detail for errors and degraded states. */
  detail?: string;
}

export interface RoomSnapshot {
  id: string;
  code: string;
  createdAt: number;
  status: RoomStatus;
  segments: Segment[];
  interim: Interim | null;
  devices: DeviceInfo[];
  /** The device id the server gave this connection. */
  you: string;
}

export type ServerMessage =
  | { type: "snapshot"; room: RoomSnapshot }
  | { type: "transcript.interim"; interim: Interim | null }
  | { type: "transcript.final"; segments: Segment[] }
  | { type: "utterance.end" }
  | { type: "status"; status: RoomStatus }
  | { type: "level"; level: number }
  | { type: "devices"; devices: DeviceInfo[] }
  | { type: "host.replaced" }
  | { type: "room.closed" }
  | { type: "error"; message: string }
  | { type: "pong" };

export type ClientMessage =
  | { type: "listen.start" }
  | { type: "listen.stop" }
  | { type: "say"; text: string }
  | { type: "ping" };

export const MAX_SAY_LENGTH = 500;
/** Largest binary audio frame accepted (bytes): ~2 s of audio. */
export const MAX_AUDIO_FRAME_BYTES = 64 * 1024;
