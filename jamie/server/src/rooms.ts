import { randomBytes, randomInt } from "node:crypto";
import type {
  DeviceInfo,
  Interim,
  NavCommand,
  Role,
  RoomSnapshot,
  RoomStatus,
  ServerMessage,
  TranscriberState,
} from "../../shared/protocol.js";
import { MAX_SAY_LENGTH } from "../../shared/protocol.js";
import { pcm16Level } from "./audio.js";
import { Desk, type DeskDeps } from "./jamie/desk.js";
import { Screen } from "./jamie/screen.js";
import { Transcript } from "./transcript.js";
import type { Transcriber, TranscriberFactory } from "./transcriber/types.js";

/** Letters that can't be confused with each other or with digits when read off a TV. */
export const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const CODE_LENGTH = 4;

export function generateCode(rand: (max: number) => number = randomInt): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += CODE_ALPHABET[rand(CODE_ALPHABET.length)];
  return code;
}

export function normalizeCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z]/g, "");
}

/** One connected screen or mic. */
export interface Client {
  id: string;
  role: Role;
  label: string;
  send(msg: ServerMessage): void;
  /** Disconnect this client (used when the room ends). */
  close?(): void;
}

const SNAPSHOT_SEGMENTS = 200;
const LEVEL_INTERVAL_MS = 150;

export class Room {
  readonly transcript = new Transcript();
  readonly clients = new Set<Client>();
  /** What every screen shows. */
  readonly screen = new Screen((screen) => this.broadcast({ type: "screen", screen }));
  /** Jamie: acts on commands and pull-ups heard in the conversation. */
  readonly desk: Desk | null;
  host: Client | null = null;
  /** When the last client left; null while anyone is connected. */
  emptySince: number | null;

  private transcriber: Transcriber | null = null;
  private status: RoomStatus = { listening: false, transcriber: "off" };
  private lastLevelAt = 0;

  constructor(
    readonly id: string,
    readonly code: string,
    private readonly createTranscriber: TranscriberFactory | null,
    readonly createdAt = Date.now(),
    deskDeps: DeskDeps | null = null,
  ) {
    this.emptySince = createdAt;
    this.desk = deskDeps ? new Desk(this.transcript, this.screen, deskDeps) : null;
  }

  get listening(): boolean {
    return this.status.listening;
  }

  join(client: Client): void {
    if (client.role === "host") {
      if (this.host && this.host !== client) this.host.send({ type: "host.replaced" });
      this.host = client;
    }
    this.clients.add(client);
    this.emptySince = null;
    this.choosePlayer();
    client.send({ type: "snapshot", room: this.snapshot(client.id) });
    this.broadcastDevices();
  }

  leave(client: Client, now = Date.now()): void {
    if (!this.clients.delete(client)) return;
    if (this.host === client) {
      this.host = null;
      this.stopListening();
    }
    if (this.clients.size === 0) this.emptySince = now;
    this.choosePlayer();
    this.broadcastDevices();
  }

  /**
   * One screen plays a video's sound, so the room doesn't hear it twice: a paired screen
   * (TV browser, laptop) if there is one, otherwise the mic phone (which AirPlay mirrors to the TV).
   */
  private choosePlayer(): void {
    const all = [...this.clients];
    const player = all.find((c) => c.role === "stage") ?? all.find((c) => c.role === "host") ?? null;
    this.screen.setPlayer(player?.id ?? null);
  }

  /** The playing screen's own report: started, paused, finished, or can't play it. */
  videoState(from: Client, state: "playing" | "paused" | "ended"): void {
    if (this.screen.state().playback?.player === from.id) this.screen.playerState(state);
  }

  videoError(from: Client, id: string): void {
    if (this.screen.state().playback?.player === from.id) this.screen.unplayable(id);
  }

  startListening(by: Client): void {
    if (by !== this.host || this.status.listening) return;
    if (!this.createTranscriber) {
      this.setStatus({
        listening: true,
        transcriber: "unavailable",
        detail: "Speech-to-text isn't set up yet. Typed lines still work.",
      });
      return;
    }
    this.setStatus({ listening: true, transcriber: "connecting" });
    const transcriber = this.createTranscriber({
      interim: (interim) => {
        this.onInterim(interim);
        if (interim) this.desk?.speaking();
      },
      final: (runs) => {
        const segments = this.transcript.addFinal(runs, "speech", this.screen.videoPlaying);
        this.broadcast({ type: "transcript.final", segments });
        this.desk?.heard(segments);
      },
      utteranceEnd: () => {
        this.broadcast({ type: "utterance.end" });
        this.desk?.paused();
      },
      state: (state, detail) => this.onTranscriberState(transcriber, state, detail),
    });
    this.transcriber = transcriber;
    transcriber.start();
  }

  stopListening(): void {
    const t = this.transcriber;
    this.transcriber = null;
    t?.stop();
    if (this.status.listening) this.setStatus({ listening: false, transcriber: "off" });
    this.onInterim(null);
  }

  audio(from: Client, chunk: Buffer, now = Date.now()): void {
    if (from !== this.host || !this.status.listening) return;
    this.transcriber?.send(chunk);
    if (now - this.lastLevelAt >= LEVEL_INTERVAL_MS) {
      this.lastLevelAt = now;
      this.broadcast({ type: "level", level: Math.round(pcm16Level(chunk) * 100) / 100 });
    }
  }

  /** A typed line, treated as a complete utterance. */
  say(from: Client, text: string): void {
    if (from.role === "stage") return;
    const clean = text.replace(/\s+/g, " ").trim().slice(0, MAX_SAY_LENGTH);
    if (!clean) return;
    const segments = this.transcript.addFinal([{ speaker: null, text: clean }], "typed");
    this.broadcast({ type: "transcript.final", segments });
    this.broadcast({ type: "utterance.end" });
    this.desk?.heard(segments);
    this.desk?.paused(true);
  }

  /** A tap or click on a screen: open a picture, scroll, close. */
  navigate(command: NavCommand): void {
    this.screen.apply(command);
  }

  close(): void {
    this.desk?.dispose();
    this.stopListening();
    this.broadcast({ type: "room.closed" });
    const clients = [...this.clients];
    this.clients.clear();
    for (const c of clients) c.close?.();
    this.host = null;
  }

  snapshot(you: string): RoomSnapshot {
    return {
      id: this.id,
      code: this.code,
      createdAt: this.createdAt,
      status: this.status,
      segments: this.transcript.recent(SNAPSHOT_SEGMENTS),
      interim: this.transcript.interim,
      devices: this.devices(),
      screen: this.screen.state(),
      you,
    };
  }

  devices(): DeviceInfo[] {
    return [...this.clients].map((c) => ({ id: c.id, role: c.role, label: c.label }));
  }

  broadcast(msg: ServerMessage): void {
    for (const c of this.clients) c.send(msg);
  }

  private onInterim(interim: Interim | null): void {
    if (!interim && !this.transcript.interim) return;
    this.transcript.interim = interim;
    this.broadcast({ type: "transcript.interim", interim });
  }

  private onTranscriberState(source: Transcriber, state: TranscriberState, detail?: string): void {
    // A stopped transcriber reports "off"; ignore anything from one that's been replaced.
    if (source !== this.transcriber) return;
    if (state === "error") this.transcriber = null;
    this.setStatus({ listening: state !== "error" && this.status.listening, transcriber: state, detail });
  }

  private setStatus(status: RoomStatus): void {
    this.status = status;
    this.broadcast({ type: "status", status });
  }

  private broadcastDevices(): void {
    this.broadcast({ type: "devices", devices: this.devices() });
  }
}

export interface RegistryOptions {
  createTranscriber: TranscriberFactory | null;
  /** Jamie's tools (Claude, image search). Without them, rooms only transcribe. */
  desk?: DeskDeps | null;
  /** Remove a room this long after its last screen disconnects. */
  emptyTtlMs?: number;
  maxRooms?: number;
}

export class RoomRegistry {
  private rooms = new Map<string, Room>();
  private readonly emptyTtlMs: number;
  private readonly maxRooms: number;

  constructor(private readonly opts: RegistryOptions) {
    this.emptyTtlMs = opts.emptyTtlMs ?? 15 * 60 * 1000;
    this.maxRooms = opts.maxRooms ?? 20;
  }

  /** Returns null when the room limit is reached and none can be reclaimed. */
  create(now = Date.now()): Room | null {
    this.sweep(now);
    if (this.rooms.size >= this.maxRooms) {
      const oldestEmpty = [...this.rooms.values()]
        .filter((r) => r.emptySince !== null)
        .sort((a, b) => a.createdAt - b.createdAt)[0];
      if (!oldestEmpty) return null;
      this.destroy(oldestEmpty.id);
    }
    const taken = new Set([...this.rooms.values()].map((r) => r.code));
    let code = generateCode();
    while (taken.has(code)) code = generateCode();
    const room = new Room(randomBytes(9).toString("base64url"), code, this.opts.createTranscriber, now, this.opts.desk ?? null);
    this.rooms.set(room.id, room);
    return room;
  }

  get(id: string): Room | undefined {
    return this.rooms.get(id);
  }

  byCode(code: string): Room | undefined {
    const c = normalizeCode(code);
    for (const r of this.rooms.values()) if (r.code === c) return r;
    return undefined;
  }

  list(): Room[] {
    return [...this.rooms.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  destroy(id: string): void {
    const room = this.rooms.get(id);
    if (!room) return;
    room.close();
    this.rooms.delete(id);
  }

  sweep(now = Date.now()): void {
    for (const room of this.rooms.values()) {
      if (room.emptySince !== null && now - room.emptySince >= this.emptyTtlMs) this.destroy(room.id);
    }
  }

  closeAll(): void {
    for (const id of [...this.rooms.keys()]) this.destroy(id);
  }
}
