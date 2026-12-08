import { createHmac, timingSafeEqual } from "node:crypto";

/** Signed cookie payloads. `exp` is epoch ms. */
export type Token =
  | { k: "owner"; exp: number }
  | { k: "guest"; room: string; exp: number };

export const OWNER_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const GUEST_TTL_MS = 12 * 60 * 60 * 1000;

function sign(body: string, secret: string): string {
  return createHmac("sha256", secret).update(body).digest("base64url");
}

export function signToken(payload: Token, secret: string): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${body}.${sign(body, secret)}`;
}

export function verifyToken(token: string | undefined, secret: string, now = Date.now()): Token | null {
  if (!token) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  if (!safeEqual(token.slice(dot + 1), sign(body, secret))) return null;
  try {
    const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Token;
    if (typeof payload.exp !== "number" || payload.exp < now) return null;
    if (payload.k === "owner") return payload;
    if (payload.k === "guest" && typeof payload.room === "string") return payload;
    return null;
  } catch {
    return null;
  }
}

/** Constant-time string comparison that does not leak length. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHmac("sha256", "cmp").update(a).digest();
  const hb = createHmac("sha256", "cmp").update(b).digest();
  return timingSafeEqual(ha, hb) && a.length === b.length;
}
