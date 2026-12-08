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
