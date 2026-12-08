import { useCallback, useEffect, useRef, useState } from "react";
import { Stage } from "../components/Stage";
import { ControlBar, navFromKey, SayBox, ScreenButtons, Sheet, useAutoHide } from "../components/Controls";
import { api } from "../lib/api";
import { Mic, micErrorMessage } from "../lib/mic";
import { usePref } from "../lib/prefs";
import { navigate } from "../lib/router";
import { useRoom } from "../lib/useRoom";
import { keepScreenOn } from "../lib/wakelock";

type MicState = "ready" | "starting" | "on" | "paused" | "interrupted";

/** This device is the microphone, and also a screen (on its own or mirrored to a TV). */
export function Host({ roomId }: { roomId: string }) {
  const { state, send, sendAudio } = useRoom(roomId, "host", deviceLabel());
  const [mic] = useState(() => new Mic());
  const [micState, setMicState] = useState<MicState>("ready");
  const [error, setError] = useState<string | null>(null);
  const [captions, setCaptions] = usePref("captions", true);
  const [sheet, setSheet] = useState<null | "screens" | "type" | "end">(null);
  const { visible, poke } = useAutoHide(micState === "on" && sheet === null);
  const micOn = useRef(false);

  mic.onChunk = sendAudio;
  mic.onEnded = () => {
    if (!micOn.current) return;
    micOn.current = false;
    mic.stop();
    send({ type: "listen.stop" });
    setMicState("interrupted");
  };

  // (Re)announce listening whenever the connection comes up while the mic is on.
  useEffect(() => {
    if (state.connected && micOn.current) send({ type: "listen.start" });
  }, [state.connected, send]);

  useEffect(() => {
    if (micState !== "on") return;
    return keepScreenOn();
  }, [micState]);

  useEffect(() => () => mic.stop(), [mic]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = navFromKey(e, state.screen);
      if (command) send({ type: "screen", command });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [state.screen, send]);

  useEffect(() => {
    if (state.replaced || state.closed) {
      micOn.current = false;
      mic.stop();
      setMicState("paused");
    }
  }, [state.replaced, state.closed, mic]);

  const startMic = useCallback(async () => {
    setError(null);
    setMicState("starting");
    try {
      await mic.start();
      micOn.current = true;
      setMicState("on");
      send({ type: "listen.start" });
    } catch (err) {
      setError(micErrorMessage(err));
      setMicState("ready");
    }
  }, [mic, send]);

  const pause = () => {
    micOn.current = false;
    mic.stop();
    send({ type: "listen.stop" });
    setMicState("paused");
  };

  const end = async () => {
    pause();
    await api.endRoom(roomId).catch(() => {});
    navigate("/", true);
  };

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

  const needsTap = micState === "ready" || micState === "interrupted" || micState === "starting";

  return (
    <Stage state={state} captions={captions} onTap={poke} onNav={(command) => send({ type: "screen", command })} send={send}>
      {needsTap && !state.replaced && (
        <div className="start-overlay" onClick={(e) => e.stopPropagation()}>
          <button className="btn primary huge" onClick={startMic} disabled={micState === "starting"}>
            {micState === "starting" ? "Starting…" : micState === "interrupted" ? "Tap to keep listening" : "Start listening"}
          </button>
          {micState === "interrupted" && <p>The microphone stopped when Jamie left the screen.</p>}
          {micState === "ready" && <p>Mirroring to a TV? Turn your phone sideways.</p>}
          {error && <p className="error">{error}</p>}
        </div>
      )}

      {state.replaced && (
        <div className="start-overlay" onClick={(e) => e.stopPropagation()}>
          <p>Another device is the microphone now.</p>
          <button className="btn primary" onClick={() => location.reload()}>
            Use this device as the mic
          </button>
        </div>
      )}

      <ControlBar visible={visible || needsTap}>
        <ScreenButtons screen={state.screen} onNav={(command) => send({ type: "screen", command })} />
        {micState === "on" ? (
          <button className="btn" onClick={pause}>
            Pause
          </button>
        ) : (
          micState === "paused" &&
          !state.replaced && (
            <button className="btn primary" onClick={startMic}>
              Resume
            </button>
          )
        )}
        <button className="btn" data-on={captions || undefined} onClick={() => setCaptions(!captions)}>
          Captions
        </button>
        <button className="btn" onClick={() => setSheet("screens")}>
          Add a screen
        </button>
        <button className="btn" onClick={() => setSheet("type")}>
          Type
        </button>
        <button className="btn danger" onClick={() => setSheet("end")}>
          End
        </button>
      </ControlBar>

      {sheet === "screens" && (
        <Sheet onClose={() => setSheet(null)}>
          <h2>Add a screen</h2>
          <p>
            <strong>Apple TV:</strong> open Control Center → Screen Mirroring → your Apple TV, then turn this phone
            sideways.
          </p>
          <p>
            <strong>Any other screen</strong> (iPad, laptop, smart TV browser): go to <strong>{location.host}/join</strong>{" "}
            and enter
          </p>
          <div className="big-code">{state.code}</div>
          <p className="muted">
            {state.devices.length} {state.devices.length === 1 ? "device" : "devices"} connected
          </p>
          <button className="btn" onClick={() => setSheet(null)}>
            Done
          </button>
        </Sheet>
      )}

      {sheet === "type" && (
        <Sheet onClose={() => setSheet(null)}>
          <h2>Type a line</h2>
          <p className="muted">
            Goes into the conversation as if someone said it. Try “Jamie, pull up a capotain hat.”
          </p>
          <SayBox autoFocus onSay={(text) => send({ type: "say", text })} />
        </Sheet>
      )}

      {sheet === "end" && (
        <Sheet onClose={() => setSheet(null)}>
          <h2>End this session?</h2>
          <p className="muted">Every screen disconnects and the conversation is cleared. Nothing is saved.</p>
          <div className="row">
            <button className="btn" onClick={() => setSheet(null)}>
              Keep going
            </button>
            <button className="btn danger" onClick={end}>
              End session
            </button>
          </div>
        </Sheet>
      )}
    </Stage>
  );
}

function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return "iPhone";
  if (/iPad|Macintosh.*Mobile/.test(ua)) return "iPad";
  if (/Android/.test(ua)) return "Android";
  if (/Macintosh/.test(ua)) return "Mac";
  if (/Windows/.test(ua)) return "PC";
  return "Mic";
}

export { deviceLabel };
