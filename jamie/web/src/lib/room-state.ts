import type { DeviceInfo, Interim, RoomStatus, ScreenState, Segment, ServerMessage } from "../../../shared/protocol";
import { EMPTY_SCREEN } from "../../../shared/protocol";

export interface RoomState {
  connected: boolean;
  code: string;
  you: string;
  status: RoomStatus;
  segments: Segment[];
  interim: Interim | null;
  devices: DeviceInfo[];
  screen: ScreenState;
  level: number;
  levelAt: number;
  /** The session was ended or no longer exists. */
  closed: boolean;
  /** Another device took over the microphone. */
  replaced: boolean;
}

export const initialRoomState: RoomState = {
  connected: false,
  code: "",
  you: "",
  status: { listening: false, transcriber: "off" },
  segments: [],
  interim: null,
  devices: [],
  screen: EMPTY_SCREEN,
  level: 0,
  levelAt: 0,
  closed: false,
  replaced: false,
};

const KEEP_SEGMENTS = 400;

export type RoomAction =
  | { type: "message"; msg: ServerMessage; now: number }
  | { type: "connected"; connected: boolean }
  | { type: "closed" }
  | { type: "reset-replaced" };

export function roomReducer(state: RoomState, action: RoomAction): RoomState {
  switch (action.type) {
    case "connected":
      return { ...state, connected: action.connected };
    case "closed":
      return { ...state, closed: true, connected: false };
    case "reset-replaced":
      return { ...state, replaced: false };
    case "message":
      break;
  }
  const msg = action.msg;
  switch (msg.type) {
    case "snapshot":
      return {
        ...state,
        code: msg.room.code,
        you: msg.room.you,
        status: msg.room.status,
        segments: msg.room.segments,
        interim: msg.room.interim,
        devices: msg.room.devices,
        screen: msg.room.screen ?? EMPTY_SCREEN,
      };
    case "transcript.interim":
      return { ...state, interim: msg.interim };
    case "transcript.final": {
      const segments = state.segments.concat(msg.segments);
      return {
        ...state,
        segments: segments.length > KEEP_SEGMENTS ? segments.slice(-KEEP_SEGMENTS) : segments,
        interim: msg.segments.some((s) => s.source === "speech") ? null : state.interim,
      };
    }
    case "status":
      return { ...state, status: msg.status, level: msg.status.listening ? state.level : 0 };
    case "level":
      return { ...state, level: msg.level, levelAt: action.now };
    case "devices":
      return { ...state, devices: msg.devices };
    case "screen":
      return { ...state, screen: msg.screen };
    case "host.replaced":
      return { ...state, replaced: true };
    case "room.closed":
      return { ...state, closed: true };
    default:
      return state;
  }
}

export interface CaptionLine {
  key: string;
  speaker: number | null;
  source: Segment["source"];
  text: string;
  interim?: boolean;
}

/** Joins consecutive segments by the same speaker into lines, with any in-progress speech last. */
export function captionLines(segments: Segment[], interim: Interim | null, mergeWithinMs = 8000): CaptionLine[] {
  const lines: CaptionLine[] = [];
  let lastAt = 0;
  for (const s of segments) {
    const prev = lines[lines.length - 1];
    if (prev && prev.speaker === s.speaker && prev.source === s.source && s.at - lastAt <= mergeWithinMs) {
      prev.text += ` ${s.text}`;
    } else {
      lines.push({ key: s.id, speaker: s.speaker, source: s.source, text: s.text });
    }
    lastAt = s.at;
  }
  if (interim?.text) {
    lines.push({ key: "interim", speaker: interim.speaker, source: "speech", text: interim.text, interim: true });
  }
  return lines;
}

export function speakerName(line: Pick<CaptionLine, "speaker" | "source">): string {
  if (line.source === "typed") return "Typed";
  return line.speaker === null ? "Someone" : `Speaker ${line.speaker + 1}`;
}
