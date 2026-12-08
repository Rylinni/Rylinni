import { useCallback, useEffect, useState } from "react";
import { api, type SessionInfo } from "./lib/api";
import { match, usePath } from "./lib/router";
import { Home } from "./views/Home";
import { Host } from "./views/Host";
import { Join } from "./views/Join";
import { Login } from "./views/Login";
import { Remote } from "./views/Remote";
import { StagePage } from "./views/StagePage";

export function App() {
  const path = usePath();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [offline, setOffline] = useState(false);

  const refresh = useCallback(() => {
    api.session().then(
      (s) => {
        setSession(s);
        setOffline(false);
      },
      () => setOffline(true),
    );
  }, []);

  useEffect(refresh, [refresh, path]);

  if (offline && !session) {
    return (
      <div className="page center">
        <div className="card narrow">
          <h2>Can't reach Jamie.</h2>
          <p className="muted">Check your connection and try again.</p>
          <button className="btn primary" onClick={refresh}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (!session) return <div className="page" />;

  if (path === "/join") return <Join />;

  const stage = match("/stage/:id", path);
  if (stage) {
    if (session.owner || session.guestRoom === stage.id) return <StagePage roomId={stage.id} />;
    return <Join />;
  }

  if (!session.owner) return <Login onDone={refresh} />;

  const host = match("/host/:id", path);
  if (host) return <Host roomId={host.id} />;
  const remote = match("/remote/:id", path);
  if (remote) return <Remote roomId={remote.id} />;

  return <Home speechToText={session.speechToText} onLogout={refresh} />;
}
