import { useEffect, useRef } from "react";
import { SayBox, ScreenButtons } from "../components/Controls";
import { speakerColor, StatusPill } from "../components/Stage";
import { captionLines, speakerName } from "../lib/room-state";
import { navigate } from "../lib/router";
import { useRoom } from "../lib/useRoom";

/** A second device for whoever's running things: full transcript, devices, typed lines. */
export function Remote({ roomId }: { roomId: string }) {
  const { state, send } = useRoom(roomId, "remote");
  const listRef = useRef<HTMLDivElement>(null);
  const lines = captionLines(state.segments, state.interim);

  useEffect(() => {
    const el = listRef.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 120) el.scrollTop = el.scrollHeight;
  }, [lines.length, state.interim?.text]);

  if (state.closed) {
    return (
      <div className="page center">
        <div className="card narrow">
          <h2>This session has ended.</h2>
          <button className="btn primary" onClick={() => navigate("/", true)}>
            Back to start
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="remote">
      <header className="remote-top">
        <button className="btn link" onClick={() => navigate("/")}>
          ← Jamie
        </button>
        <div className="remote-code">
          Code <strong>{state.code}</strong>
        </div>
        <StatusPill state={state} />
      </header>
      <div className="remote-body">
        <section className="transcript" ref={listRef}>
          {lines.length === 0 && <p className="muted">The conversation will appear here.</p>}
          {lines.map((l) => (
            <p key={l.key} className={l.interim ? "interim" : undefined}>
              <b style={{ color: speakerColor(l.speaker, l.source) }}>{speakerName(l)}</b> {l.text}
            </p>
          ))}
        </section>
        <aside className="remote-side">
          <h3>Devices</h3>
          <ul>
            {state.devices.map((d) => (
              <li key={d.id}>
                {d.label}
                {d.role === "host" && <span className="muted"> · mic</span>}
                {d.id === state.you && <span className="muted"> (this one)</span>}
              </li>
            ))}
          </ul>
          {state.status.detail && <p className="notice">{state.status.detail}</p>}
          <h3>On screen</h3>
          {state.screen.card ? (
            <div className="on-screen">
              <p>
                <strong>{state.screen.card.topic || "Pulling something up…"}</strong>
                {state.screen.card.status === "working" && <span className="muted"> · working</span>}
              </p>
              {state.screen.card.line && <p className="muted">{state.screen.card.line}</p>}
              <div className="row">
                <ScreenButtons screen={state.screen} onNav={(command) => send({ type: "screen", command })} />
              </div>
            </div>
          ) : (
            <p className="muted">Nothing right now.</p>
          )}
        </aside>
      </div>
      <footer className="remote-bottom">
        <SayBox onSay={(text) => send({ type: "say", text })} />
      </footer>
    </div>
  );
}
