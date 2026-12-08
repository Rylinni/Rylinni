import { useState, type FormEvent } from "react";
import { api, ApiError } from "../lib/api";
import { navigate } from "../lib/router";

export function Join() {
  const [code, setCode] = useState(new URLSearchParams(location.search).get("code") ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const { roomId } = await api.join(code);
      navigate(`/stage/${roomId}`, true);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "Couldn't reach Jamie. Check your connection.");
      setBusy(false);
    }
  };

  return (
    <div className="page center">
      <form className="card narrow" onSubmit={submit}>
        <div className="wordmark big">
          JAMIE<span className="onair" data-live />
        </div>
        <p className="muted">Type the 4-letter code shown on the main screen.</p>
        <input
          className="field code"
          inputMode="text"
          autoCapitalize="characters"
          autoComplete="off"
          spellCheck={false}
          maxLength={4}
          placeholder="ABCD"
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase().replace(/[^A-Z]/g, ""))}
          autoFocus
        />
        {error && <p className="error">{error}</p>}
        <button className="btn primary" disabled={busy || code.length !== 4}>
          {busy ? "Joining…" : "Show Jamie on this screen"}
        </button>
      </form>
    </div>
  );
}
