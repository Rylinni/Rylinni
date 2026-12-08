import { useEffect } from "react";
import { ControlBar, navFromKey, ScreenButtons, useAutoHide } from "../components/Controls";
import { Stage } from "../components/Stage";
import { usePref } from "../lib/prefs";
import { navigate } from "../lib/router";
import { useRoom } from "../lib/useRoom";
import { keepScreenOn } from "../lib/wakelock";

/** A screen that just shows Jamie: TV browser, iPad, laptop. */
export function StagePage({ roomId }: { roomId: string }) {
  const { state, send } = useRoom(roomId, "stage");
  const nav = (command: import("../../../shared/protocol").NavCommand) => send({ type: "screen", command });
  const [captions, setCaptions] = usePref("captions", true);
  const { visible, poke } = useAutoHide(true, 3000);

  useEffect(() => keepScreenOn(), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "c") setCaptions(!captions);
      if (e.key === "f") toggleFullscreen();
      const command = navFromKey(e, state.screen);
      if (command) nav(command);
      poke();
    };
    const onMove = () => poke();
    window.addEventListener("keydown", onKey);
    window.addEventListener("mousemove", onMove);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("mousemove", onMove);
    };
  });

  if (state.closed) {
    return (
      <div className="page center">
        <div className="card narrow">
          <h2>This session has ended.</h2>
          <button className="btn primary" onClick={() => navigate("/join", true)}>
            Join another
          </button>
        </div>
      </div>
    );
  }

  return (
    <Stage state={state} captions={captions} joinHint={false} onTap={poke} onNav={nav} send={send}>
      <ControlBar visible={visible}>
        <ScreenButtons screen={state.screen} onNav={nav} />
        <button className="btn" data-on={captions || undefined} onClick={() => setCaptions(!captions)}>
          Captions
        </button>
        {document.fullscreenEnabled && (
          <button className="btn" onClick={toggleFullscreen}>
            Full screen
          </button>
        )}
      </ControlBar>
    </Stage>
  );
}

function toggleFullscreen() {
  if (document.fullscreenElement) void document.exitFullscreen();
  else void document.documentElement.requestFullscreen?.().catch(() => {});
}
