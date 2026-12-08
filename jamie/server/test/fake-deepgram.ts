import { WebSocketServer, type WebSocket } from "ws";
import type { AddressInfo } from "node:net";

/** A stand-in for Deepgram's streaming endpoint, for tests and local runs. */
export interface FakeDeepgram {
  url: string;
  connections: { url: string; auth: string | undefined; socket: WebSocket; audioBytes: number; texts: string[] }[];
  /** Reply with HTTP status instead of upgrading (e.g. 401). */
  rejectWith: number | null;
  sendToAll(msg: unknown): void;
  close(): Promise<void>;
}

export async function startFakeDeepgram(): Promise<FakeDeepgram> {
  const fake: FakeDeepgram = {
    url: "",
    connections: [],
    rejectWith: null,
    sendToAll(msg) {
      for (const c of fake.connections) if (c.socket.readyState === c.socket.OPEN) c.socket.send(JSON.stringify(msg));
    },
    close: () => new Promise<void>((resolve) => {
      for (const c of fake.connections) c.socket.terminate();
      wss.close(() => resolve());
    }),
  };
  const wss = new WebSocketServer({
    port: 0,
    verifyClient: (_info, cb) => (fake.rejectWith ? cb(false, fake.rejectWith) : cb(true)),
  });
  wss.on("connection", (socket, req) => {
    const conn = { url: req.url ?? "", auth: req.headers.authorization, socket, audioBytes: 0, texts: [] as string[] };
    fake.connections.push(conn);
    socket.on("message", (data, isBinary) => {
      if (isBinary) conn.audioBytes += (data as Buffer).length;
      else {
        conn.texts.push(data.toString());
        if (data.toString().includes("CloseStream")) socket.close(1000);
      }
    });
  });
  await new Promise<void>((r) => wss.once("listening", () => r()));
  fake.url = `ws://127.0.0.1:${(wss.address() as AddressInfo).port}/v1/listen`;
  return fake;
}

export function results(words: { w: string; s: number }[], isFinal: boolean) {
  return {
    type: "Results",
    is_final: isFinal,
    channel: {
      alternatives: [
        {
          transcript: words.map((x) => x.w).join(" "),
          words: words.map((x) => ({ word: x.w.toLowerCase(), punctuated_word: x.w, speaker: x.s, start: 0, end: 0 })),
        },
      ],
    },
  };
}
