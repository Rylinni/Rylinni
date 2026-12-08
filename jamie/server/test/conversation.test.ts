import { describe, expect, it } from "vitest";
import type { ScreenState, ServerMessage, VideoResult } from "../../shared/protocol.js";
import type { AddressedInput, Brain, FactResult, PlanInput, PullUpPlan } from "../src/jamie/brain.js";
import { formatTranscript } from "../src/jamie/desk.js";
import type { ImageSearch } from "../src/jamie/images.js";
import { parseDuration, youtubeId } from "../src/jamie/videos.js";
import { Room, type Client } from "../src/rooms.js";

const until = async (cond: () => boolean, ms = 2000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
};
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

const vids = (q: string, n = 5): VideoResult[] =>
  Array.from({ length: n }, (_, i) => ({
    id: `vid${i}xxxxxx`,
    title: `${q} ${i + 1}`,
    channel: "Boiler Room",
    duration: 3570,
    published: "Nov 8, 2017",
    thumb: `https://i.ytimg.com/vi/vid${i}xxxxxx/hqdefault.jpg`,
    url: `https://www.youtube.com/watch?v=vid${i}xxxxxx`,
  }));

class FakeBrain implements Brain {
  plans: PlanInput[] = [];
  checks: AddressedInput[] = [];
  forJamie = true;
  planResult: Partial<PullUpPlan> = {};
  async plan(input: PlanInput): Promise<PullUpPlan> {
    this.plans.push(input);
    return { understood: true, topic: "Capotain hat", show: "images", imageQuery: "capotain hat", videoQuery: "", question: "", line: "Here's a capotain.", ...this.planResult };
  }
  async research(): Promise<FactResult> {
    return { headline: "40", detail: "", line: "", sources: [] };
  }
  async addressed(input: AddressedInput): Promise<boolean> {
    this.checks.push(input);
    return this.forJamie;
  }
}

const images: ImageSearch = {
  name: "open",
  search: async (q) => [{ url: `https://img.example/${q}.jpg`, thumb: `https://img.example/${q}t.jpg`, title: q, pageUrl: "https://a.example", source: "a.example" }],
};

function setup(window = 80) {
  const brain = new FakeBrain();
  const queries: string[] = [];
  const room = new Room("r", "ABCD", null, Date.now(), {
    brain,
    images,
    videos: { search: async (q) => (queries.push(q), vids(q)) },
    requestWindowMs: window,
  });
  const screens: ScreenState[] = [];
  const client = (id: string, role: Client["role"]): Client => ({
    id,
    role,
    label: id,
    send: (m: ServerMessage) => void (m.type === "screen" && screens.push(m.screen)),
  });
  const remote = client("remote", "remote");
  room.join(remote);
  const last = () => screens.at(-1);
  const speech = (text: string) => room.desk!.heard([{ id: String(Math.random()), speaker: 0, text, source: "speech", at: Date.now() }]);
  return { room, brain, remote, client, screens, last, speech, queries };
}

describe("hearing the whole request", () => {
  it("keeps listening past a pause when the request trails off", async () => {
    const { room, brain, last, speech } = setup();
    speech("Jamie, can you pull up");
    room.desk!.paused(); // speech-to-text saw a pause mid-sentence
    expect(last()?.card?.body).toEqual({ kind: "pending", listening: true });
    await pause(40);
    room.desk!.speaking(); // half-heard words: still talking
    await pause(60);
    speech("that video from the concert in Belize.");
    room.desk!.paused();
    await until(() => last()?.card?.status === "ready");
    expect(brain.plans[0].request).toBe("Jamie, can you pull up that video from the concert in Belize.");
  });

  it("goes as soon as a finished-sounding request pauses", async () => {
    const { room, brain, last, speech } = setup(5000);
    speech("Jamie, pull that up.");
    room.desk!.paused();
    await until(() => last()?.card?.status === "ready", 1000);
    expect(brain.plans).toHaveLength(1);
  });

  it("ends on a quiet spell even without a pause signal", async () => {
    const { brain, last, speech } = setup(60);
    speech("Jamie, pull up the Eiffel Tower");
    await until(() => last()?.card?.status === "ready");
    expect(brain.plans[0].request).toBe("Jamie, pull up the Eiffel Tower");
  });
});

describe("talking to Jamie without the name", () => {
  it("checks a request-like line and acts when it was for Jamie", async () => {
    const { room, brain, last, speech } = setup();
    speech("We saw Charlotte de Witte in Belize.");
    room.desk!.paused();
    speech("Can you show us what the stage looked like?");
    room.desk!.paused();
    await until(() => last()?.card?.status === "ready");
    expect(brain.checks.map((c) => c.utterance)).toEqual(["Can you show us what the stage looked like?"]);
    expect(brain.plans[0].request).toBe("Can you show us what the stage looked like?");
  });

  it("leaves the room's own questions alone", async () => {
    const { room, brain, last, speech } = setup();
    brain.forJamie = false;
    speech("What time is the game tomorrow?");
    room.desk!.paused();
    await pause(50);
    expect(brain.checks).toHaveLength(1);
    expect(last()?.card ?? null).toBeNull();
  });

  it("never sends small talk to the check", async () => {
    const { room, brain, speech } = setup();
    speech("Yeah, that was a great trip.");
    room.desk!.paused();
    await pause(20);
    expect(brain.checks).toHaveLength(0);
  });

  it("takes a follow-up straight away while Jamie is engaged", async () => {
    const { room, brain, last, speech } = setup();
    room.say(room.clients.values().next().value!, "Jamie, pull up a capotain.");
    await until(() => last()?.card?.status === "ready");
    speech("Now show me a picture of a Puritan bonnet.");
    await until(() => brain.plans.length === 2);
    expect(brain.checks).toHaveLength(0);
  });
});

describe("videos", () => {
  it("finds the video, opens the top one and plays it on one screen", async () => {
    const { room, brain, client, last, queries } = setup();
    const tv = client("tv", "stage");
    room.join(tv);
    brain.planResult = { topic: "Charlotte de Witte set", show: "video", imageQuery: "", videoQuery: "Charlotte de Witte Boiler Room" };
    room.say(room.clients.values().next().value!, "Jamie, play that Boiler Room set.");
    await until(() => last()?.playback?.playing === true);
    expect(queries).toEqual(["Charlotte de Witte Boiler Room"]);
    expect(last()?.card?.body.kind).toBe("videos");
    expect(last()).toMatchObject({ selected: 0, playback: { playing: true, muted: false, player: "tv" } });
  });

  it("is driven by voice: pause, jump, another video, back to the list", async () => {
    const { room, brain, remote, last } = setup();
    brain.planResult = { show: "video", videoQuery: "set" };
    room.say(remote, "Jamie, play that video.");
    await until(() => last()?.playback?.playing === true);
    room.say(remote, "Pause it.");
    expect(last()?.playback?.playing).toBe(false);
    const seq = last()!.playback!.seek.seq;
    room.say(remote, "Skip ahead 30 seconds.");
    expect(last()?.playback).toMatchObject({ playing: true, seek: { seq: seq + 1, by: 30, to: null } });
    room.say(remote, "Play the third one.");
    expect(last()).toMatchObject({ selected: 2, playback: { playing: true, seek: { to: 0 } } });
    room.say(remote, "Show me the other videos.");
    expect(last()).toMatchObject({ selected: null, playback: null });
  });

  it("only the playing screen's reports count; an unplayable video moves to the next", async () => {
    const { room, brain, remote, client, last } = setup();
    const host = client("phone", "host");
    room.join(host);
    brain.planResult = { show: "video", videoQuery: "set" };
    room.say(remote, "Jamie, play that video.");
    await until(() => last()?.playback?.playing === true);
    expect(last()?.playback?.player).toBe("phone");
    room.videoState(remote, "paused");
    expect(last()?.playback?.playing).toBe(true);
    room.videoState(host, "paused");
    expect(last()?.playback?.playing).toBe(false);
    room.videoError(host, "vid0xxxxxx");
    expect(last()).toMatchObject({ selected: 1, playback: { playing: true } });
  });

  it("what's heard while a video plays isn't used as conversation", async () => {
    const { room, brain, remote, last } = setup();
    brain.planResult = { show: "video", videoQuery: "set" };
    room.say(remote, "Jamie, play that video.");
    await until(() => last()?.playback?.playing === true);
    const [seg] = room.transcript.addFinal([{ speaker: 1, text: "Welcome to Boiler Room" }], "speech", room.screen.videoPlaying);
    expect(seg.media).toBe(true);
    expect(formatTranscript(room.transcript.recent(50))).not.toContain("Welcome to Boiler Room");
  });
});

describe("video search helpers", () => {
  it.each([
    ["https://www.youtube.com/watch?v=sq2MsyiBfDQ", "sq2MsyiBfDQ"],
    ["https://youtu.be/sq2MsyiBfDQ?t=30", "sq2MsyiBfDQ"],
    ["https://m.youtube.com/shorts/abcDEF12345", "abcDEF12345"],
    ["https://www.facebook.com/watch?v=123", null],
    ["https://www.google.com/goto?url=x", null],
  ])("youtubeId(%j)", (link, id) => {
    expect(youtubeId(link)).toBe(id);
  });
  it("parses durations", () => {
    expect(parseDuration("59:30")).toBe(3570);
    expect(parseDuration("1:59:28")).toBe(7168);
    expect(parseDuration("LIVE")).toBeNull();
  });
});
