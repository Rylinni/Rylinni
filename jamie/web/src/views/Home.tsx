import { useEffect, useState } from "react";
import { api, ApiError, type RoomSummary, type SessionInfo } from "../lib/api";
import { navigate } from "../lib/router";

function ago(ts: number): string {
  const m = Math.round((Date.now() - ts) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

export function Home({ session, onLogout }: { session: SessionInfo; onLogout: () => void }) {
  const { speechToText, research } = session;
  const [rooms, setRooms] = useState<RoomSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.rooms().then(setRooms, () => setRooms([]));
  }, []);

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const room = await api.createRoom();
      navigate(`/host/${room.id}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach Jamie. Check your connection.");
      setBusy(false);
    }
  };

  return (
    <div className="page center">
      <div className="card">
        <div className="wordmark big">
          JAMIE<span className="onair" data-live />
        </div>
        <p className="muted">
          Put this device near the conversation and start. To use a TV, mirror this screen with AirPlay, or open{" "}
          <strong>{location.host}/join</strong> on another device.
        </p>
        {!speechToText && (
          <p className="notice">Speech-to-text isn't set up on the server yet, so Jamie can only take typed lines.</p>
        )}
        {!research && (
          <p className="notice">Jamie's research isn't set up on the server yet, so it can only pull up things named outright.</p>
        )}
        {error && <p className="error">{error}</p>}
        <button className="btn primary big" onClick={start} disabled={busy}>
          {busy ? "Starting…" : "Start a session"}
        </button>

        {rooms && rooms.length > 0 && (
          <div className="sessions">
            <h2>Open sessions</h2>
            {rooms.map((r) => (
              <div className="session" key={r.id}>
                <div>
                  <strong>{r.code}</strong>
                  <span className="muted">
                    {" "}
                    · started {ago(r.createdAt)} · {r.screens} {r.screens === 1 ? "device" : "devices"}
                    {r.listening ? " · listening" : ""}
                  </span>
                </div>
                <div className="session-actions">
                  <button className="btn small" onClick={() => navigate(`/host/${r.id}`)}>
                    Use as mic
                  </button>
                  <button className="btn small" onClick={() => navigate(`/stage/${r.id}`)}>
                    Screen
                  </button>
                  <button className="btn small" onClick={() => navigate(`/remote/${r.id}`)}>
                    Remote
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="row-links">
          <button className="btn link" onClick={() => navigate("/join")}>
            Join with a code
          </button>
          <button
            className="btn link"
            onClick={async () => {
              await api.logout().catch(() => {});
              onLogout();
            }}
          >
            Lock
          </button>
        </div>
      </div>
    </div>
  );
}
