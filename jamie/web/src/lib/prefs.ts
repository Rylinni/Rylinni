import { useState } from "react";

/** A per-device preference kept in localStorage. */
export function usePref(key: string, initial: boolean): [boolean, (v: boolean) => void] {
  const storageKey = `jamie.${key}`;
  const [value, setValue] = useState<boolean>(() => {
    const stored = localStorage.getItem(storageKey);
    return stored === null ? initial : stored === "1";
  });
  const set = (v: boolean) => {
    localStorage.setItem(storageKey, v ? "1" : "0");
    setValue(v);
  };
  return [value, set];
}
