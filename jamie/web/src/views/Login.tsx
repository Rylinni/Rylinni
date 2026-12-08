import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";

export function Login({ onDone }: { onDone: () => void }) {
  const [passcode, setPasscode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.login(passcode);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach Jamie. Check your connection.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page center">
      <form className="card narrow" onSubmit={submit}>
        <div className="wordmark big">
          JAMIE<span className="onair" data-live />
        </div>
        <p className="muted">Enter the passcode to start.</p>
        <input
          className="field"
          type="password"
          autoComplete="current-password"
          placeholder="Passcode"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          autoFocus
        />
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy || !passcode}>
          {busy ? "Checking…" : "Unlock"}
        </button>
        <button type="button" className="btn link" onClick={() => navigate("/join")}>
          Have a code? Add this device as a screen
        </button>
      </form>
    </div>
  );
}
