import type { Card, NavCommand, ScreenState } from "../../../shared/protocol.js";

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

  constructor(private readonly onChange: (state: ScreenState) => void) {}

  get current(): Card | null {
    return this.hidden ? null : (this.history[this.index] ?? null);
  }

  state(): ScreenState {
    return {
      card: this.current,
      selected: this.current ? this.selected : null,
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
      if (card.body.kind !== "images") this.selected = null;
      this.emit();
    }
    return card;
  }

  apply(cmd: NavCommand): boolean {
    const card = this.current;
    const images = card?.body.kind === "images" ? card.body.images.length : 0;
    switch (cmd.kind) {
      case "close":
        if (!card) return false;
        this.hidden = true;
        break;
      case "back":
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
        this.selected = cmd.index;
        break;
      case "next":
      case "previous": {
        if (!images) return false;
        const from = this.selected ?? (cmd.kind === "next" ? -1 : images);
        const to = from + (cmd.kind === "next" ? 1 : -1);
        if (to < 0 || to >= images) return false;
        this.selected = to;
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
