import type { Card, NavCommand, Playback, ScreenState } from "../../../shared/protocol.js";

const HISTORY = 30;
/** Rough images per scroll step, used only to stop "scroll down" running far past the end. */
const IMAGES_PER_STEP = 8;

/**
 * What every screen in a room shows. The server owns it so the TV, the phone and
 * the laptop always agree; voice commands and taps both change it here.
 */
export class Screen {
  private history: Card[] = [];
  private index = -1;
  private selected: number | null = null;
  private scroll = 0;
  private hidden = false;
  /** The open video's play state; meaningful only while a video is open. */
  private playing = false;
  private muted = false;
  private seek: Playback["seek"] = { seq: 0, to: null, by: null };
  /** The screen that plays videos' sound (set by the room as screens come and go). */
  private player: string | null = null;

  constructor(private readonly onChange: (state: ScreenState) => void) {}

  get current(): Card | null {
    return this.hidden ? null : (this.history[this.index] ?? null);
  }

  /** True while an open video is playing: what's heard may be the video, not the room. */
  get videoPlaying(): boolean {
    return this.playback() !== null && this.playing;
  }

  setPlayer(id: string | null): void {
    if (id === this.player) return;
    this.player = id;
    if (this.playback()) this.emit();
  }

  private playback(): Playback | null {
    const card = this.current;
    if (!card || card.body.kind !== "videos" || this.selected === null) return null;
    return { playing: this.playing, muted: this.muted, seek: this.seek, player: this.player };
  }

  private videoCount(): number {
    const card = this.current;
    return card?.body.kind === "videos" ? card.body.videos.length : 0;
  }

  /** Opens a video and plays it from the start. */
  private open(index: number): void {
    this.selected = index;
    this.playing = true;
    this.seek = { seq: this.seek.seq + 1, to: 0, by: null };
  }

  /** Opens and plays the video at `index` of the current card (Jamie does this when videos come in). */
  play(index = 0): boolean {
    if (index < 0 || index >= this.videoCount()) return false;
    this.open(index);
    this.emit();
    return true;
  }

  /** What the playing screen reports: it started, paused or finished by itself. */
  playerState(state: "playing" | "paused" | "ended"): void {
    if (!this.playback()) return;
    const playing = state === "playing";
    if (playing === this.playing) return;
    this.playing = playing;
    this.emit();
  }

  /** YouTube won't play this video here: move on to the next one, or back to the list. */
  unplayable(id: string): void {
    const card = this.current;
    if (!card || card.body.kind !== "videos" || this.selected === null) return;
    if (card.body.videos[this.selected]?.id !== id) return;
    if (this.selected + 1 < card.body.videos.length) this.open(this.selected + 1);
    else {
      this.selected = null;
      this.playing = false;
    }
    this.emit();
  }

  state(): ScreenState {
    return {
      card: this.current,
      selected: this.current ? this.selected : null,
      playback: this.playback(),
      scroll: this.current ? this.scroll : 0,
      canGoBack: this.hidden ? this.index >= 0 : this.index > 0,
    };
  }

  /** Puts a card on screen. */
  show(card: Card): void {
    this.history = this.history.slice(0, this.index + 1).filter((c) => c.id !== card.id);
    this.history.push(card);
    if (this.history.length > HISTORY) this.history.shift();
    this.index = this.history.length - 1;
    this.hidden = false;
    this.selected = null;
    this.playing = false;
    this.scroll = 0;
    this.emit();
  }

  /** Updates a card in place; only redraws if it's the one showing. */
  update(id: string, patch: Partial<Omit<Card, "id" | "createdAt">>): Card | null {
    const i = this.history.findIndex((c) => c.id === id);
    if (i < 0) return null;
    const card = { ...this.history[i], ...patch };
    this.history[i] = card;
    if (i === this.index && !this.hidden) {
      if (card.body.kind !== "images" && card.body.kind !== "videos") this.selected = null;
      this.emit();
    }
    return card;
  }

  apply(cmd: NavCommand): boolean {
    const card = this.current;
    const videos = card?.body.kind === "videos";
    const images = card?.body.kind === "images" ? card.body.images.length : this.videoCount();
    switch (cmd.kind) {
      case "close":
        if (!card) return false;
        this.hidden = true;
        this.playing = false;
        break;
      case "back":
        this.playing = false;
        if (this.selected !== null) this.selected = null;
        else if (this.hidden && this.index >= 0) this.hidden = false;
        else if (this.index > 0) {
          this.index -= 1;
          this.scroll = 0;
        } else return false;
        break;
      case "scroll": {
        if (!card) return false;
        if (this.selected !== null) {
          if (videos) return false;
          // Scrolling while one picture is open: step through the pictures instead.
          return this.apply({ kind: cmd.direction === "down" ? "next" : "previous" });
        }
        const max = Math.max(0, Math.ceil(images / IMAGES_PER_STEP) - 1);
        const next = Math.min(max, Math.max(0, this.scroll + (cmd.direction === "down" ? 1 : -1)));
        if (next === this.scroll) return false;
        this.scroll = next;
        break;
      }
      case "select":
        if (cmd.index < 0 || cmd.index >= images) return false;
        if (videos) this.open(cmd.index);
        else this.selected = cmd.index;
        break;
      case "next":
      case "previous": {
        if (!images) return false;
        const from = this.selected ?? (cmd.kind === "next" ? -1 : images);
        const to = from + (cmd.kind === "next" ? 1 : -1);
        if (to < 0 || to >= images) return false;
        if (videos) this.open(to);
        else this.selected = to;
        break;
      }
      case "play":
        if (!videos) return false;
        if (cmd.index !== undefined) {
          if (cmd.index < 0 || cmd.index >= images) return false;
          this.open(cmd.index);
        } else if (this.selected === null) this.open(0);
        else if (this.playing) return false;
        else this.playing = true;
        break;
      case "pause":
        if (!this.playback() || !this.playing) return false;
        this.playing = false;
        break;
      case "mute":
        if (!this.playback() || this.muted === cmd.muted) return false;
        this.muted = cmd.muted;
        break;
      case "seek": {
        if (!this.playback()) return false;
        const to = typeof cmd.to === "number" ? Math.max(0, cmd.to) : null;
        const by = to === null && typeof cmd.by === "number" ? cmd.by : null;
        if (to === null && by === null) return false;
        this.seek = { seq: this.seek.seq + 1, to, by };
        this.playing = true;
        break;
      }
    }
    this.emit();
    return true;
  }

  private emit(): void {
    this.onChange(this.state());
  }
}
