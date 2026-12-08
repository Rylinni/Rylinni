import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

/** Controls that fade away so they don't end up on the TV, and come back with a tap. */
export function useAutoHide(enabled: boolean, ms = 4000) {
  const [visible, setVisible] = useState(true);
  const timer = useRef<number | undefined>(undefined);
  const poke = () => {
    setVisible(true);
    window.clearTimeout(timer.current);
    if (enabled) timer.current = window.setTimeout(() => setVisible(false), ms);
  };
  useEffect(() => {
    poke();
    return () => window.clearTimeout(timer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled]);
  return { visible, poke };
}

export function ControlBar({ visible, children }: { visible: boolean; children: ReactNode }) {
  return (
    <div className="controls" data-visible={visible || undefined} onClick={(e) => e.stopPropagation()}>
      {children}
    </div>
  );
}

export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  return (
    <div
      className="sheet-backdrop"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div className="sheet" onClick={(e) => e.stopPropagation()}>
        {children}
      </div>
    </div>
  );
}

export function SayBox({ onSay, autoFocus }: { onSay: (text: string) => void; autoFocus?: boolean }) {
  const [text, setText] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    onSay(text);
    setText("");
  };
  return (
    <form className="say" onSubmit={submit}>
      <input
        className="field"
        placeholder="Type a line, as if someone said it"
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoFocus={autoFocus}
        maxLength={500}
      />
      <button className="btn" disabled={!text.trim()}>
        Send
      </button>
    </form>
  );
}

/** Back / close buttons for whatever is on screen. */
export function ScreenButtons({
  screen,
  onNav,
}: {
  screen: import("../../../shared/protocol").ScreenState;
  onNav: (c: import("../../../shared/protocol").NavCommand) => void;
}) {
  if (!screen.card && !screen.canGoBack) return null;
  const pb = screen.playback;
  return (
    <>
      {pb && (
        <>
          <button className="btn" onClick={() => onNav({ kind: "seek", by: -15 })} aria-label="Back 15 seconds">
            −15s
          </button>
          <button className="btn" onClick={() => onNav(pb.playing ? { kind: "pause" } : { kind: "play" })}>
            {pb.playing ? "Pause" : "Play"}
          </button>
          <button className="btn" onClick={() => onNav({ kind: "seek", by: 30 })} aria-label="Ahead 30 seconds">
            +30s
          </button>
          <button className="btn" onClick={() => onNav({ kind: "mute", muted: !pb.muted })}>
            {pb.muted ? "Unmute" : "Mute"}
          </button>
        </>
      )}
      {(screen.selected !== null || screen.canGoBack) && (
        <button className="btn" onClick={() => onNav({ kind: "back" })}>
          Back
        </button>
      )}
      {screen.card && (
        <button className="btn" onClick={() => onNav({ kind: "close" })}>
          Close
        </button>
      )}
    </>
  );
}

/** Arrow keys, Escape and number keys drive the screen on a laptop. */
export function navFromKey(e: KeyboardEvent, screen: import("../../../shared/protocol").ScreenState): import("../../../shared/protocol").NavCommand | null {
  if (e.target instanceof HTMLInputElement || e.metaKey || e.ctrlKey || e.altKey) return null;
  const pb = screen.playback;
  if (pb) {
    if (e.key === " " || e.key === "k") return pb.playing ? { kind: "pause" } : { kind: "play" };
    if (e.key === "m") return { kind: "mute", muted: !pb.muted };
    if (e.key === "ArrowRight" || e.key === "l") return { kind: "seek", by: 10 };
    if (e.key === "ArrowLeft" || e.key === "j") return { kind: "seek", by: -10 };
  }
  switch (e.key) {
    case "ArrowRight":
      return { kind: "next" };
    case "ArrowLeft":
      return { kind: "previous" };
    case "ArrowDown":
      return { kind: "scroll", direction: "down" };
    case "ArrowUp":
      return { kind: "scroll", direction: "up" };
    case "Escape":
    case "Backspace":
      return screen.selected !== null || !screen.card ? { kind: "back" } : { kind: "close" };
  }
  if (/^[1-9]$/.test(e.key) && screen.card?.body.kind === "images") return { kind: "select", index: Number(e.key) - 1 };
  if (/^[1-9]$/.test(e.key) && screen.card?.body.kind === "videos") return { kind: "play", index: Number(e.key) - 1 };
  return null;
}
