import { describe, expect, it } from "vitest";
import type { ImageResult, ScreenState, ServerMessage } from "../../shared/protocol.js";
import type { Brain, FactResult, PlanInput, PullUpPlan } from "../src/jamie/brain.js";
import { RefusedError } from "../src/jamie/brain.js";
import type { ImageSearch } from "../src/jamie/images.js";
import { Room, type Client } from "../src/rooms.js";

const until = async (cond: () => boolean, ms = 2000) => {
  const start = Date.now();
  while (!cond()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 5));
  }
};

const pics = (q: string, n = 12): ImageResult[] =>
  Array.from({ length: n }, (_, i) => ({
    url: `https://img.example/${encodeURIComponent(q)}/${i}.jpg`,
    thumb: `https://img.example/${encodeURIComponent(q)}/${i}t.jpg`,
    title: `${q} ${i}`,
    pageUrl: `https://site${i % 4}.example/page`,
    source: `site${i % 4}.example`,
  }));

class FakeBrain implements Brain {
  plans: PlanInput[] = [];
  planResult: Partial<PullUpPlan> = {};
  factResult: FactResult | Error = { headline: "Lance Armstrong", detail: "Later stripped of the title.", line: "Armstrong, though they took it back.", sources: [{ title: "Tour de France 1999", url: "https://en.wikipedia.org/wiki/1999_Tour_de_France" }] };
  planDelay = 0;
  researchDelay = 0;
  async plan(input: PlanInput, signal?: AbortSignal): Promise<PullUpPlan> {
    this.plans.push(input);
    await new Promise((r) => setTimeout(r, this.planDelay));
    if (signal?.aborted) throw new Error("aborted");
    return { understood: true, topic: "Capotain hat", show: "images", imageQuery: "capotain hat", videoQuery: "", question: "", line: "Here's a capotain.", ...this.planResult };
  }
  async research(): Promise<FactResult> {
    await new Promise((r) => setTimeout(r, this.researchDelay));
    if (this.factResult instanceof Error) throw this.factResult;
    return this.factResult;
  }
}

class FakeImages implements ImageSearch {
  readonly name = "open" as const;
  queries: string[] = [];
  fail = false;
  async search(q: string) {
    this.queries.push(q);
    if (this.fail) throw new Error("down");
    return pics(q);
  }
}

function setup(brain: Brain | null = new FakeBrain()) {
  const images = new FakeImages();
  const room = new Room("r", "ABCD", null, Date.now(), { brain, images, requestWindowMs: 60 });
  const screens: ScreenState[] = [];
  const client: Client = {
    id: "remote",
    role: "remote",
    label: "Remote",
    send: (m: ServerMessage) => void (m.type === "screen" && screens.push(m.screen)),
  };
  room.join(client);
  const last = () => screens.at(-1);
  return { room, client, images, brain: brain as FakeBrain, screens, last };
}

describe("pull that up", () => {
  it("puts a placeholder up at once, then the pictures, using the conversation for context", async () => {
    const { room, client, brain, images, last } = setup();
    room.say(client, "What was that hat called, the tall one with the buckle?");
    room.say(client, "The Pilgrims wore them. A capotain, I think.");
    room.say(client, "Jamie, pull that up.");
    expect(last()?.card).toMatchObject({ status: "working", body: { kind: "pending" } });
    await until(() => last()?.card?.status === "ready");
    expect(brain.plans[0].request).toBe("Jamie, pull that up.");
    expect(brain.plans[0].transcript).toContain("[Typed] The Pilgrims wore them. A capotain, I think.");
    expect(images.queries).toEqual(["capotain hat"]);
    expect(last()?.card).toMatchObject({ topic: "Capotain hat", line: "Here's a capotain.", body: { kind: "images" } });
    expect(last()?.card?.sources.map((s) => s.title)).toEqual(["site0.example", "site1.example", "site2.example"]);
  });

  it("then responds to voice navigation", async () => {
    const { room, client, last } = setup();
    room.say(client, "Pull that up.");
    await until(() => last()?.card?.status === "ready");
    room.say(client, "Scroll down.");
    expect(last()?.scroll).toBe(1);
    room.say(client, "Show the third one.");
    expect(last()?.selected).toBe(2);
    room.say(client, "Next one.");
    expect(last()?.selected).toBe(3);
    room.say(client, "Close it.");
    expect(last()?.card).toBeNull();
  });

  it("waits for the rest of the request when it's split across pauses in speech", async () => {
    const { room, brain, last } = setup();
    // Speech arrives in pieces without a pause between them.
    room.desk!.heard([{ id: "1", speaker: 0, text: "Jamie, pull up", source: "speech", at: Date.now() }]);
    room.desk!.heard([{ id: "2", speaker: 0, text: "the Eiffel Tower at night.", source: "speech", at: Date.now() }]);
    room.desk!.paused();
    await until(() => last()?.card?.status === "ready");
    expect(brain.plans[0].request).toBe("Jamie, pull up the Eiffel Tower at night.");
  });

  it("answers factual questions with a headline, Jamie's line and sources", async () => {
    const { room, client, brain, screens, last } = setup();
    brain.planResult = { topic: "1999 Tour de France winner", show: "fact", imageQuery: "Lance Armstrong 1999", question: "Who won the 1999 Tour de France?", line: "Checking who won in '99." };
    room.say(client, "Jamie, who won the Tour de France in 1999?");
    await until(() => last()?.card?.status === "ready");
    expect(screens.some((s) => s.card?.line === "Checking who won in '99.")).toBe(true);
    expect(last()?.card).toMatchObject({
      line: "Armstrong, though they took it back.",
      body: { kind: "fact", headline: "Lance Armstrong", detail: "Later stripped of the title." },
      sources: [{ url: "https://en.wikipedia.org/wiki/1999_Tour_de_France" }],
    });
    const body = last()?.card?.body;
    expect(body?.kind === "fact" ? body.image?.url : "").toContain("Lance%20Armstrong");
  });

  it("shows a picture of the subject while a fact is still being looked up", async () => {
    const { room, client, brain, screens, last } = setup();
    brain.planResult = { topic: "Burj Khalifa height", show: "fact", imageQuery: "Burj Khalifa", question: "How tall is the Burj Khalifa?", line: "Checking the Burj Khalifa." };
    brain.researchDelay = 80;
    room.say(client, "Jamie, how tall is the Burj Khalifa?");
    await until(() => last()?.card?.status === "ready");
    const early = screens.find((s) => s.card?.status === "working" && s.card.body.kind === "fact");
    expect(early?.card?.body).toMatchObject({ kind: "fact", headline: "", image: { url: expect.stringContaining("Burj%20Khalifa") } });
    expect(last()?.card?.body).toMatchObject({ kind: "fact", headline: "Lance Armstrong" });
  });

  it("drops the early picture for a note when the fact can't be found", async () => {
    const { room, client, brain, last } = setup();
    brain.planResult = { show: "fact", question: "How tall?" };
    brain.factResult = new Error("search down");
    room.say(client, "Jamie, how tall is that?");
    await until(() => last()?.card?.status === "failed");
    expect(last()?.card?.body.kind).toBe("note");
  });

  it("shows pictures first, then adds the fact, when both are wanted", async () => {
    const { room, client, brain, screens, last } = setup();
    brain.planResult = { show: "both", question: "When were capotains worn?" };
    brain.researchDelay = 30;
    room.say(client, "Pull that up.");
    await until(() => last()?.card?.status === "ready");
    expect(screens.some((s) => s.card?.body.kind === "images" && s.card.status === "working")).toBe(true);
    expect(last()?.card?.body).toMatchObject({ kind: "images", fact: { headline: "Lance Armstrong" } });
  });

  it("asks back when it can't tell what was meant", async () => {
    const { room, client, brain, last } = setup();
    brain.planResult = { understood: false, line: "The hat or the guy wearing it?" };
    room.say(client, "Pull that up.");
    await until(() => last()?.card?.status === "failed");
    expect(last()?.card).toMatchObject({ line: "The hat or the guy wearing it?", body: { kind: "note" } });
  });

  it("drops a slow request when a new one comes in", async () => {
    const { room, client, brain, last } = setup();
    brain.planDelay = 80;
    room.say(client, "Pull that up.");
    const first = last()!.card!.id;
    await new Promise((r) => setTimeout(r, 10));
    brain.planDelay = 0;
    brain.planResult = { topic: "Second thing", imageQuery: "second thing" };
    room.say(client, "Actually pull up the other one.");
    await until(() => last()?.card?.status === "ready");
    await new Promise((r) => setTimeout(r, 120));
    expect(last()?.card?.topic).toBe("Second thing");
    expect(last()?.card?.id).not.toBe(first);
  });

  it("says so when things fail", async () => {
    const refused = setup();
    refused.brain.plan = async () => {
      throw new RefusedError("no");
    };
    refused.room.say(refused.client, "Pull that up.");
    await until(() => refused.last()?.card?.status === "failed");
    expect(refused.last()?.card?.line).toBe("Going to pass on that one.");

    const noPics = setup();
    noPics.images.fail = true;
    noPics.room.say(noPics.client, "Pull that up.");
    await until(() => noPics.last()?.card?.status === "failed");
    expect(noPics.last()?.card?.line).toMatch(/Couldn't find a good picture/);

    const noFact = setup();
    noFact.brain.planResult = { show: "fact", imageQuery: "", question: "q" };
    noFact.brain.factResult = new Error("search down");
    noFact.room.say(noFact.client, "Jamie, how tall is it?");
    await until(() => noFact.last()?.card?.status === "failed");
    expect(noFact.last()?.card?.line).toBe("Couldn't track that one down.");
  });

  it("without Claude, still pulls up things named outright", async () => {
    const named = setup(null);
    named.room.say(named.client, "Jamie, pull up the Eiffel Tower.");
    await until(() => named.last()?.card?.status === "ready");
    expect(named.images.queries).toEqual(["the eiffel tower"]);

    const vague = setup(null);
    vague.room.say(vague.client, "Pull that up.");
    await until(() => vague.last()?.card?.status === "failed");
    expect(vague.last()?.card?.line).toMatch(/Name it/);
  });

  it("taps from any screen navigate too", async () => {
    const { room, client, last } = setup();
    room.say(client, "Pull that up.");
    await until(() => last()?.card?.status === "ready");
    room.navigate({ kind: "select", index: 5 });
    expect(last()?.selected).toBe(5);
  });
});
