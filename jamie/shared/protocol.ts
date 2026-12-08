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

// ---- What's on screen ------------------------------------------------------

export interface ImageResult {
  /** Full-size image (https). */
  url: string;
  /** Small version for the grid (https). */
  thumb: string;
  title: string;
  /** Page the image comes from. */
  pageUrl: string;
  /** Short site name, e.g. "wikipedia.org". */
  source: string;
  width?: number;
  height?: number;
}

export interface SourceLink {
  title: string;
  url: string;
}

export type CardBody =
  | { kind: "pending" }
  | { kind: "images"; query: string; images: ImageResult[]; fact?: { headline: string; detail: string } }
  | { kind: "fact"; headline: string; detail: string; image: ImageResult | null }
  /** Just Jamie's line, e.g. when Jamie needs the request repeated. */
  | { kind: "note" };

export interface Card {
  id: string;
  createdAt: number;
  /** Short label for what this is, e.g. "Capotain hat". Empty until known. */
  topic: string;
  /** What Jamie says about it. */
  line: string | null;
  status: "working" | "ready" | "failed";
  body: CardBody;
  sources: SourceLink[];
}

export interface ScreenState {
  card: Card | null;
  /** Index of the enlarged image, if one is open. */
  selected: number | null;
  /** How many steps the image grid is scrolled down. */
  scroll: number;
  /** Whether "go back" has an earlier card to return to. */
  canGoBack: boolean;
}

export type NavCommand =
  | { kind: "scroll"; direction: "up" | "down" }
  /** 0-based image index. */
  | { kind: "select"; index: number }
  | { kind: "next" }
  | { kind: "previous" }
  | { kind: "back" }
  | { kind: "close" };

export const EMPTY_SCREEN: ScreenState = { card: null, selected: null, scroll: 0, canGoBack: false };

export interface RoomSnapshot {
  id: string;
  code: string;
  createdAt: number;
  status: RoomStatus;
  segments: Segment[];
  interim: Interim | null;
  devices: DeviceInfo[];
  screen: ScreenState;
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
  | { type: "screen"; screen: ScreenState }
  | { type: "host.replaced" }
  | { type: "room.closed" }
  | { type: "error"; message: string }
  | { type: "pong" };

export type ClientMessage =
  | { type: "listen.start" }
  | { type: "listen.stop" }
  | { type: "say"; text: string }
  | { type: "screen"; command: NavCommand }
  | { type: "ping" };

export const MAX_SAY_LENGTH = 500;
/** Largest binary audio frame accepted (bytes): ~2 s of audio. */
export const MAX_AUDIO_FRAME_BYTES = 64 * 1024;
