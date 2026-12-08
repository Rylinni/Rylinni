import { useEffect, useState, type ReactNode } from "react";
import type { ClientMessage, NavCommand } from "../../../shared/protocol";
import { CardView, JamieLine, type VideoContext } from "./CardView";
import type { RoomState } from "../lib/room-state";
import { captionLines, speakerName } from "../lib/room-state";

const SPEAKER_COLORS = ["#7cc4ff", "#ffb4a2", "#b9f18c", "#e7a6ff", "#ffd86b", "#8ff0e0"];

export function speakerColor(speaker: number | null, source: "speech" | "typed" = "speech"): string {
  if (source === "typed" || speaker === null) return "#c9c7c0";
  return SPEAKER_COLORS[speaker % SPEAKER_COLORS.length];
}

/** Meter level, falling to zero when updates stop arriving. */
function useLiveLevel(state: RoomState): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = window.setInterval(() => setNow(Date.now()), 300);
    return () => window.clearInterval(t);
  }, []);
  return state.status.listening && now - state.levelAt < 900 ? state.level : 0;
}

export function statusText(state: RoomState, hasHost: boolean): { label: string; tone: "live" | "idle" | "warn" } {
  if (state.closed) return { label: "Session ended", tone: "idle" };
  if (!state.connected) return { label: "Reconnecting…", tone: "warn" };
  switch (state.status.transcriber) {
    case "live":
      return { label: "Listening", tone: "live" };
    case "connecting":
      return { label: "Starting…", tone: "idle" };
    case "reconnecting":
      return { label: "Reconnecting…", tone: "warn" };
    case "unavailable":
      return { label: "Typed lines only", tone: "warn" };
    case "error":
      return { label: "Can't hear right now", tone: "warn" };
    case "off":
      return { label: hasHost ? "Paused" : "Mic not connected", tone: "idle" };
  }
}

export function LevelBars({ level }: { level: number }) {
  const bars = [0.35, 0.7, 1, 0.7, 0.35];
  return (
    <span className="level" aria-hidden>
      {bars.map((w, i) => (
        <i key={i} style={{ transform: `scaleY(${0.18 + Math.min(1, level * 1.3 * w) * 0.82})` }} />
      ))}
    </span>
  );
}

export function StatusPill({ state }: { state: RoomState }) {
  const level = useLiveLevel(state);
  const hasHost = state.devices.some((d) => d.role === "host");
  const { label, tone } = statusText(state, hasHost);
  return (
    <div className={`pill pill-${tone}`} title={state.status.detail}>
      <span className="dot" />
      {label}
      {tone === "live" && <LevelBars level={level} />}
    </div>
  );
}

export function Captions({ state, lines: maxLines }: { state: RoomState; lines: number }) {
  const lines = captionLines(state.segments, state.interim).slice(-maxLines);
  if (!lines.length) return null;
  return (
    <div className="captions" aria-live="polite">
      {lines.map((l) => (
        <p key={l.key} className={l.interim ? "interim" : undefined}>
          <b style={{ color: speakerColor(l.speaker, l.source) }}>{speakerName(l)}</b>
          <span>{l.text}</span>
        </p>
      ))}
    </div>
  );
}

interface StageProps {
  state: RoomState;
  captions: boolean;
  /** Show "add a screen" instructions with the pairing code. */
  joinHint?: boolean;
  children?: ReactNode;
  onTap?: () => void;
  /** Taps on what's showing (open a picture, step through them). */
  onNav?: (command: NavCommand) => void;
  /** Sends this screen's video player reports; without it this screen never plays video sound. */
  send?: (msg: ClientMessage) => void;
}

/** The shared screen: what goes on the TV, the iPad, the laptop, or the phone held sideways. */
export function Stage({ state, captions, joinHint = true, children, onTap, onNav = () => {}, send }: StageProps) {
  const level = useLiveLevel(state);
  const hasHost = state.devices.some((d) => d.role === "host");
  const { label } = statusText(state, hasHost);
  const live = state.status.transcriber === "live";
  const detail = state.status.detail;
  const card = state.screen.card;

  return (
    <div className="stage" data-card={card ? card.body.kind : undefined} onClick={onTap}>
      <header className="stage-top">
        <div className="wordmark">
          JAMIE<span className="onair" data-live={live || undefined} />
        </div>
        <StatusPill state={state} />
      </header>

      <main className="stage-main">
        {card ? (
          <CardView
            screen={state.screen}
            onNav={onNav}
            video={
              send && {
                you: state.you,
                devices: state.devices,
                onState: (s) => send({ type: "video.state", state: s }),
                onError: (id) => send({ type: "video.error", id }),
              }
            }
          />
        ) : (
          <div className="idle">
            <div className="orb" data-live={live || undefined} style={{ ["--level" as string]: String(level) }} />
            <h1>{label}</h1>
            <p>{detail ?? (live ? "Say “Jamie, pull that up” anytime." : " ")}</p>
          </div>
        )}
      </main>

      <footer className="stage-bottom">
        {card && <JamieLine card={card} />}
        {captions && <Captions state={state} lines={card ? 1 : 3} />}
        {joinHint && state.code && !card && (
          <div className="join-hint">
            Add a screen: <span>{location.host}/join</span> · code <strong>{state.code}</strong>
          </div>
        )}
      </footer>
      {children}
    </div>
  );
}
