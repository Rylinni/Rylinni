import { describe, expect, it } from "vitest";
import { pcm16Level } from "../src/audio.js";
import { loadConfig } from "../src/config.js";
import { FailureLimiter } from "../src/ratelimit.js";
import { CODE_ALPHABET, generateCode, normalizeCode, Room, RoomRegistry, type Client } from "../src/rooms.js";
import { safeEqual, signToken, verifyToken } from "../src/tokens.js";
import { splitBySpeaker, Transcript } from "../src/transcript.js";
import type { ServerMessage } from "../../shared/protocol.js";

describe("tokens", () => {
  it("round-trips and rejects tampering, expiry and other secrets", () => {
    const t = signToken({ k: "guest", room: "abc", exp: Date.now() + 1000 }, "s".repeat(20));
    expect(verifyToken(t, "s".repeat(20))).toMatchObject({ k: "guest", room: "abc" });
    expect(verifyToken(t, "x".repeat(20))).toBeNull();
    expect(verifyToken(t.replace(/^./, "A"), "s".repeat(20))).toBeNull();
    expect(verifyToken(t, "s".repeat(20), Date.now() + 5000)).toBeNull();
    expect(verifyToken(undefined, "s".repeat(20))).toBeNull();
    expect(verifyToken("garbage", "s".repeat(20))).toBeNull();
  });
  it("compares strings safely", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);
  });
});

describe("config", () => {
  it("requires a passcode and secret in production", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(/JAMIE_PASSCODE/);
    expect(() => loadConfig({ NODE_ENV: "production", JAMIE_PASSCODE: "x", SESSION_SECRET: "short" })).toThrow(
      /SESSION_SECRET/,
    );
    const c = loadConfig({ NODE_ENV: "production", JAMIE_PASSCODE: "x", SESSION_SECRET: "y".repeat(32) });
    expect(c.deepgramApiKey).toBeNull();
  });
  it("has dev defaults", () => {
    expect(loadConfig({}).passcode).toBe("jamie");
  });
});

describe("FailureLimiter", () => {
  it("blocks after too many failures and resets after the window", () => {
    const l = new FailureLimiter(3, 1000);
    for (let i = 0; i < 3; i++) l.fail("ip", 0);
    expect(l.isBlocked("ip", 10)).toBe(true);
    expect(l.isBlocked("other", 10)).toBe(false);
    expect(l.isBlocked("ip", 1001)).toBe(false);
  });
  it("clears on success", () => {
    const l = new FailureLimiter(2, 1000);
    l.fail("ip");
    l.fail("ip");
    l.succeed("ip");
    expect(l.isBlocked("ip")).toBe(false);
  });
});

describe("audio level", () => {
  it("is 0 for silence and near 1 for full scale", () => {
    expect(pcm16Level(Buffer.alloc(320))).toBe(0);
    const loud = Buffer.alloc(320);
    for (let i = 0; i < 160; i++) loud.writeInt16LE(i % 2 ? 32767 : -32768, i * 2);
    expect(pcm16Level(loud)).toBeGreaterThan(0.99);
  });
});

describe("transcript", () => {
  it("splits words into speaker runs using punctuated words", () => {
    expect(
      splitBySpeaker([
        { word: "hi", punctuated_word: "Hi,", speaker: 0 },
        { word: "jamie", punctuated_word: "Jamie.", speaker: 0 },
        { word: "yo", punctuated_word: "Yo.", speaker: 1 },
        { word: "ok", speaker: 0 },
      ]),
    ).toEqual([
      { speaker: 0, text: "Hi, Jamie." },
      { speaker: 1, text: "Yo." },
      { speaker: 0, text: "ok" },
    ]);
  });
  it("caps stored segments", () => {
    const t = new Transcript(3);
    for (let i = 0; i < 5; i++) t.addFinal([{ speaker: 0, text: `line ${i}` }], "speech");
    expect(t.segments.map((s) => s.text)).toEqual(["line 2", "line 3", "line 4"]);
    expect(t.addFinal([{ speaker: 0, text: "   " }], "speech")).toEqual([]);
  });
});

function fakeClient(role: Client["role"], id: string = role): Client & { got: ServerMessage[] } {
  const got: ServerMessage[] = [];
  return { id, role, label: id, got, send: (m) => void got.push(m) };
}

describe("codes and rooms", () => {
  it("generates 4-letter codes from the unambiguous alphabet", () => {
    for (let i = 0; i < 50; i++) {
      const c = generateCode();
      expect(c).toMatch(/^[A-Z]{4}$/);
      for (const ch of c) expect(CODE_ALPHABET).toContain(ch);
    }
    expect(normalizeCode(" ab-cd ")).toBe("ABCD");
  });

  it("finds rooms by code, case-insensitively, and expires empty rooms", () => {
    const reg = new RoomRegistry({ createTranscriber: null, emptyTtlMs: 1000 });
    const room = reg.create(0)!;
    expect(reg.byCode(room.code.toLowerCase())).toBe(room);
    reg.sweep(500);
    expect(reg.get(room.id)).toBe(room);
    reg.sweep(1000);
    expect(reg.get(room.id)).toBeUndefined();
  });

  it("reclaims the oldest empty room at the limit, and refuses when all are busy", () => {
    const reg = new RoomRegistry({ createTranscriber: null, maxRooms: 2 });
    const a = reg.create(1)!;
    const b = reg.create(2)!;
    const c = reg.create(3)!;
    expect(reg.get(a.id)).toBeUndefined();
    b.join(fakeClient("stage"));
    c.join(fakeClient("stage"));
    expect(reg.create(4)).toBeNull();
  });

  it("only lets the host start listening, and reports missing speech-to-text", () => {
    const room = new Room("r", "ABCD", null);
    const host = fakeClient("host");
    const stage = fakeClient("stage");
    room.join(host);
    room.join(stage);
    room.startListening(stage);
    expect(room.listening).toBe(false);
    room.startListening(host);
    expect(stage.got.at(-1)).toMatchObject({ type: "status", status: { listening: true, transcriber: "unavailable" } });
  });

  it("accepts typed lines from host and remote but not from paired screens", () => {
    const room = new Room("r", "ABCD", null);
    const remote = fakeClient("remote");
    const stage = fakeClient("stage");
    room.join(remote);
    room.join(stage);
    room.say(stage, "nope");
    room.say(remote, "  Jamie,   pull that up  ");
    expect(room.transcript.segments.map((s) => s.text)).toEqual(["Jamie, pull that up"]);
    expect(stage.got.some((m) => m.type === "transcript.final")).toBe(true);
  });

  it("tells the old host when another device takes over the mic", () => {
    const room = new Room("r", "ABCD", null);
    const h1 = fakeClient("host", "h1");
    const h2 = fakeClient("host", "h2");
    room.join(h1);
    room.join(h2);
    expect(h1.got.at(-2)).toEqual({ type: "host.replaced" });
    expect(room.host).toBe(h2);
  });
});
