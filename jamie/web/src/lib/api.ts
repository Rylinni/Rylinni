export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? `Request failed (${res.status})`);
  return data as T;
}

export interface SessionInfo {
  owner: boolean;
  guestRoom: string | null;
  speechToText: boolean;
  research: boolean;
  images: "google" | "open" | null;
}

export interface RoomSummary {
  id: string;
  code: string;
  createdAt: number;
  listening: boolean;
  screens: number;
}

export const api = {
  session: () => request<SessionInfo>("GET", "/api/session"),
  login: (passcode: string) => request<{ ok: true }>("POST", "/api/login", { passcode }),
  logout: () => request<{ ok: true }>("POST", "/api/logout"),
  rooms: () => request<RoomSummary[]>("GET", "/api/rooms"),
  createRoom: () => request<{ id: string; code: string }>("POST", "/api/rooms"),
  room: (id: string) => request<{ id: string; code: string }>("GET", `/api/rooms/${encodeURIComponent(id)}`),
  endRoom: (id: string) => request<{ ok: true }>("DELETE", `/api/rooms/${encodeURIComponent(id)}`),
  join: (code: string) => request<{ roomId: string }>("POST", "/api/join", { code }),
};
