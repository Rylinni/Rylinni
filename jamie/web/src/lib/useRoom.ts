import { useCallback, useEffect, useReducer, useRef } from "react";
import type { ClientMessage, Role, ServerMessage } from "../../../shared/protocol";
import { initialRoomState, roomReducer } from "./room-state";

const PING_MS = 20_000;

/** Connects to a room as a screen, mic or remote, reconnecting as needed. */
export function useRoom(roomId: string, role: Role, label?: string) {
  const [state, dispatch] = useReducer(roomReducer, initialRoomState);
  const wsRef = useRef<WebSocket | null>(null);

  useEffect(() => {
    let stopped = false;
    let attempt = 0;
    let retry: number | undefined;
    let ping: number | undefined;

    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      const params = new URLSearchParams({ role });
      if (label) params.set("label", label);
      const ws = new WebSocket(`${proto}://${location.host}/ws/${encodeURIComponent(roomId)}?${params}`);
      ws.binaryType = "arraybuffer";
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        dispatch({ type: "connected", connected: true });
        ping = window.setInterval(() => ws.readyState === WebSocket.OPEN && ws.send('{"type":"ping"}'), PING_MS);
      };
      ws.onmessage = (e) => {
        if (typeof e.data !== "string") return;
        const msg = JSON.parse(e.data) as ServerMessage;
        dispatch({ type: "message", msg, now: Date.now() });
        if (msg.type === "room.closed") stopped = true;
      };
      ws.onclose = (e) => {
        window.clearInterval(ping);
        if (wsRef.current === ws) wsRef.current = null;
        dispatch({ type: "connected", connected: false });
        // 4000 = session ended. A refused upgrade (bad session/permissions) closes with 1006 before opening.
        if (e.code === 4000 || e.code === 4404) {
          stopped = true;
          dispatch({ type: "closed" });
        }
        if (stopped) return;
        attempt += 1;
        if (attempt > 3) {
          // Several failures in a row: check the session still exists before trying forever.
          fetch(`/api/rooms/${encodeURIComponent(roomId)}`, { credentials: "same-origin" })
            .then((r) => {
              if (r.status === 404 || r.status === 401) {
                stopped = true;
                dispatch({ type: "closed" });
              }
            })
            .catch(() => {});
        }
        retry = window.setTimeout(connect, Math.min(10_000, 500 * 2 ** Math.min(attempt, 5)));
      };
    };

    connect();
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      window.clearInterval(ping);
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [roomId, role, label]);

  const send = useCallback((msg: ClientMessage) => {
    const ws = wsRef.current;
    if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }, []);

  const sendAudio = useCallback((chunk: ArrayBuffer) => {
    const ws = wsRef.current;
    // Drop audio rather than queue it if the connection is backed up; live speech is what matters.
    if (ws?.readyState === WebSocket.OPEN && ws.bufferedAmount < 64 * 1024) ws.send(chunk);
  }, []);

  const clearReplaced = useCallback(() => dispatch({ type: "reset-replaced" }), []);

  return { state, send, sendAudio, clearReplaced };
}
