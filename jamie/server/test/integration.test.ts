import { afterEach, beforeEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import type { ServerMessage } from "../../shared/protocol.js";
import { buildApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { DeepgramTranscriber } from "../src/transcriber/deepgram.js";
import type { TranscriberEvents } from "../src/transcriber/types.js";
import { results, startFakeDeepgram, type FakeDeepgram } from "./fake-deepgram.js";

const until = async (cond: () => boolean, ms = 3000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 10));
  }
};

let dg: FakeDeepgram;
beforeEach(async () => {
  dg = await startFakeDeepgram();
});
afterEach(async () => {
  await dg.close();
});

function recorder() {
  const log: string[] = [];
  const events: TranscriberEvents = {
    interim: (i) => log.push(`interim:${i ? `${i.speaker}:${i.text}` : "null"}`),
    final: (runs) => log.push(`final:${runs.map((r) => `${r.speaker}:${r.text}`).join("|")}`),
    utteranceEnd: () => log.push("end"),
    state: (s, d) => log.push(`state:${s}${d ? `:${d}` : ""}`),
  };
  return { log, events };
}

describe("DeepgramTranscriber", () => {
  it("connects with the right parameters, streams audio and parses results", async () => {
    const { log, events } = recorder();
    const t = new DeepgramTranscriber({ apiKey: "KEY", url: dg.url, keepAliveMs: 200 }, events);
    t.start();
    t.send(Buffer.alloc(3200)); // queued until open
    await until(() => log.includes("state:live"));
    const conn = dg.connections[0];
    expect(conn.auth).toBe("Token KEY");
    const params = new URL(conn.url, "ws://x").searchParams;
    expect(params.get("encoding")).toBe("linear16");
    expect(params.get("sample_rate")).toBe("16000");
    expect(params.get("diarize")).toBe("true");
    expect(params.get("model")).toBe("nova-3");
    await until(() => conn.audioBytes === 3200);

    dg.sendToAll(results([{ w: "Pull", s: 0 }], false));
    dg.sendToAll(results([{ w: "Pull", s: 0 }, { w: "that", s: 0 }, { w: "up.", s: 0 }, { w: "Okay.", s: 1 }], true));
    dg.sendToAll({ type: "UtteranceEnd", last_word_end: 1 });
    await until(() => log.includes("end"));
    expect(log).toContain("interim:0:Pull");
    expect(log).toContain("final:0:Pull that up.|1:Okay.");

    await until(() => conn.texts.some((x) => x.includes("KeepAlive")));
    t.stop();
    expect(log.at(-1)).toBe("state:off");
    await until(() => conn.texts.some((x) => x.includes("CloseStream")));
  });

  it("reconnects after a dropped connection", async () => {
    const { log, events } = recorder();
    const t = new DeepgramTranscriber({ apiKey: "KEY", url: dg.url, backoffMs: () => 20 }, events);
    t.start();
    await until(() => dg.connections.length === 1 && log.includes("state:live"));
    dg.connections[0].socket.terminate();
    await until(() => log.includes("state:reconnecting"));
    await until(() => dg.connections.length === 2 && log.filter((l) => l === "state:live").length === 2);
    t.stop();
  });

  it("gives up with a clear message when the key is rejected", async () => {
    dg.rejectWith = 401;
    const { log, events } = recorder();
    const t = new DeepgramTranscriber({ apiKey: "BAD", url: dg.url, backoffMs: () => 10 }, events);
    t.start();
    await until(() => log.some((l) => l.startsWith("state:error")));
    expect(log.at(-1)).toBe("state:error:Deepgram rejected the API key.");
    t.stop();
  });
});

describe("server", () => {
  let app: FastifyInstance;
  let base: string;

  beforeEach(async () => {
    const config = { ...loadConfig({ JAMIE_PASSCODE: "letmein" }), deepgramApiKey: "KEY", deepgramUrl: dg.url };
    app = await buildApp({ ...config, webDir: "/nonexistent" }, { logger: false });
    await app.listen({ port: 0, host: "127.0.0.1" });
    base = `127.0.0.1:${(app.server.address() as AddressInfo).port}`;
  });
  afterEach(async () => {
    await app.close();
  });

  async function post(path: string, body: unknown, cookie = "") {
    const res = await fetch(`http://${base}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", cookie },
      body: JSON.stringify(body),
    });
    const setCookie = res.headers.get("set-cookie")?.split(";")[0] ?? "";
    return { status: res.status, json: (await res.json()) as any, cookie: setCookie };
  }

  function connect(roomId: string, role: string, cookie: string) {
    const got: ServerMessage[] = [];
    const ws = new WebSocket(`ws://${base}/ws/${roomId}?role=${role}`, { headers: { cookie } });
    ws.on("message", (d) => got.push(JSON.parse(d.toString())));
    const opened = new Promise<void>((resolve, reject) => {
      ws.once("open", () => resolve());
      ws.once("unexpected-response", (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      ws.once("error", reject);
    });
    return { ws, got, opened };
  }

  it("requires the passcode", async () => {
    expect((await post("/api/login", { passcode: "nope" })).status).toBe(401);
    expect((await post("/api/rooms", {})).status).toBe(401);
    const ok = await post("/api/login", { passcode: "letmein" });
    expect(ok.status).toBe(200);
    expect(ok.cookie).toMatch(/^jamie_owner=/);
    expect((await post("/api/rooms", {}, ok.cookie)).json.code).toMatch(/^[A-Z]{4}$/);
  });

  it("rate-limits passcode guessing", async () => {
    for (let i = 0; i < 8; i++) await post("/api/login", { passcode: `guess${i}` });
    expect((await post("/api/login", { passcode: "letmein" })).status).toBe(429);
  });

  it("streams the host's audio to speech-to-text and the transcript to every screen", async () => {
    const owner = (await post("/api/login", { passcode: "letmein" })).cookie;
    const room = (await post("/api/rooms", {}, owner)).json as { id: string; code: string };

    // A TV pairs with the code, without the passcode.
    const joined = await post("/api/join", { code: room.code.toLowerCase() });
    expect(joined.json.roomId).toBe(room.id);
    const tv = connect(room.id, "stage", joined.cookie);
    await tv.opened;

    // A paired screen can't become the mic.
    await expect(connect(room.id, "host", joined.cookie).opened).rejects.toThrow("401");

    const host = connect(room.id, "host", owner);
    await host.opened;
    host.ws.send(JSON.stringify({ type: "listen.start" }));
    await until(() => tv.got.some((m) => m.type === "status" && m.status.transcriber === "live"));

    const chunk = Buffer.alloc(3200);
    for (let i = 0; i < 1600; i++) chunk.writeInt16LE(Math.round(Math.sin(i / 5) * 8000), i * 2);
    host.ws.send(chunk);
    await until(() => dg.connections[0]?.audioBytes === 3200);
    await until(() => tv.got.some((m) => m.type === "level" && m.level > 0.5));

    dg.sendToAll(results([{ w: "What's", s: 0 }, { w: "that", s: 0 }, { w: "hat", s: 0 }, { w: "called?", s: 0 }], true));
    await until(() => tv.got.some((m) => m.type === "transcript.final"));
    const final = tv.got.find((m) => m.type === "transcript.final") as Extract<ServerMessage, { type: "transcript.final" }>;
    expect(final.segments[0]).toMatchObject({ speaker: 0, text: "What's that hat called?", source: "speech" });

    // A screen that joins later gets the conversation so far.
    const late = connect(room.id, "stage", joined.cookie);
    await late.opened;
    await until(() => late.got.length > 0);
    const snap = late.got[0] as Extract<ServerMessage, { type: "snapshot" }>;
    expect(snap.room.segments.map((s) => s.text)).toEqual(["What's that hat called?"]);
    expect(snap.room.devices.map((d) => d.role).sort()).toEqual(["host", "stage", "stage"]);

    // When the mic device leaves, listening stops.
    host.ws.close();
    await until(() => tv.got.some((m) => m.type === "status" && !m.status.listening));

    // Ending the session disconnects the screens.
    const closed = new Promise<number>((r) => tv.ws.once("close", (code) => r(code)));
    await fetch(`http://${base}/api/rooms/${room.id}`, { method: "DELETE", headers: { cookie: owner } });
    expect(await closed).toBe(4000);
    late.ws.close();
  });

  it("rejects wrong pairing codes and guest access to other rooms", async () => {
    const owner = (await post("/api/login", { passcode: "letmein" })).cookie;
    const a = (await post("/api/rooms", {}, owner)).json;
    const b = (await post("/api/rooms", {}, owner)).json;
    const wrong = a.code === "ZZZZ" ? "YYYY" : "ZZZZ";
    if (b.code !== wrong) expect((await post("/api/join", { code: wrong })).status).toBe(404);
    const guest = (await post("/api/join", { code: a.code })).cookie;
    await expect(connect(b.id, "stage", guest).opened).rejects.toThrow("401");
    await expect(connect(a.id, "remote", guest).opened).rejects.toThrow("401");
    const ok = connect(a.id, "stage", guest);
    await ok.opened;
    ok.ws.close();
  });
});
