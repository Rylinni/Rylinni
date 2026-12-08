// Checks a running Jamie (deployed or local) end to end with real Claude and real image search:
// typed conversation in, cards out. Prints what Jamie put on screen and how long it took.
//   JAMIE_PASSCODE=... node scripts/live-check.mjs https://<app>.fly.dev
// Each run makes a few Claude calls (a few cents) and ends its session afterwards.
import WebSocket from "ws";

const base = (process.argv[2] ?? "http://localhost:8787").replace(/\/$/, "");
const passcode = process.env.JAMIE_PASSCODE ?? (base.includes("localhost") ? "jamie" : "");
if (!passcode) {
  console.error("Set JAMIE_PASSCODE.");
  process.exit(2);
}

let failures = 0;
const log = (...a) => console.log("•", ...a);
const bad = (...a) => {
  failures++;
  console.log("✗", ...a);
};

async function api(method, path, body, cookie = "") {
  const res = await fetch(base + path, {
    method,
    headers: { cookie, ...(body ? { "content-type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : null, setCookie: res.headers.get("set-cookie") };
}

// ---- Log in and open a session.
const health = await api("GET", "/healthz");
if (health.status !== 200) throw new Error(`healthz: HTTP ${health.status}`);
const login = await api("POST", "/api/login", { passcode });
if (login.status !== 200) throw new Error(`login: HTTP ${login.status}`);
const cookie = login.setCookie.split(";")[0];
const session = (await api("GET", "/api/session", null, cookie)).json;
log("server:", JSON.stringify(session));
if (!session.research) bad("research is off: ANTHROPIC_API_KEY isn't set on the server, or this is an older build");
if (session.images !== "google") bad(`pictures come from "${session.images}", not Google Images: SERPER_API_KEY isn't set on the server`);
const room = (await api("POST", "/api/rooms", {}, cookie)).json;
log("session", room.code);

const ws = new WebSocket(`${base.replace(/^http/, "ws")}/ws/${room.id}?role=remote&label=live-check`, { headers: { cookie } });
let screen = null;
const waiters = new Set();
ws.on("message", (data, binary) => {
  if (binary) return;
  const msg = JSON.parse(data.toString());
  if (msg.type === "snapshot") screen = msg.room.screen ?? null;
  if (msg.type === "screen") screen = msg.screen;
  for (const w of waiters) w();
});
await new Promise((resolve, reject) => {
  ws.once("open", resolve);
  ws.once("unexpected-response", (_q, res) => reject(new Error(`WebSocket: HTTP ${res.statusCode}`)));
  ws.once("error", reject);
});

const say = (text) => ws.send(JSON.stringify({ type: "say", text }));
function until(pred, ms) {
  return new Promise((resolve) => {
    const check = () => {
      if (pred(screen)) done(true);
    };
    const done = (ok) => {
      waiters.delete(check);
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => done(false), ms);
    waiters.add(check);
    check();
  });
}
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Say some lines, then a request; report the card that comes back. */
async function pullUp(name, lines, request, expect) {
  console.log(`\n── ${name}`);
  for (const line of lines) {
    say(line);
    await pause(150);
  }
  const before = screen?.card?.id;
  const t0 = Date.now();
  say(request);
  const shown = await until((s) => s?.card && s.card.id !== before, 3000);
  if (!shown) return bad("nothing went on screen within 3 s");
  log(`placeholder after ${Date.now() - t0} ms`);
  const picture = (s) => s?.card?.body.kind === "images" || (s?.card?.body.kind === "fact" && !!s.card.body.image);
  const pictureAt = until(picture, 60000).then((ok) => (ok ? Date.now() - t0 : null));
  const finished = await until((s) => s.card.status !== "working", 60000);
  const card = screen.card;
  const ms = Date.now() - t0;
  if (!finished) return bad(`still working after ${ms} ms`);
  const firstPicture = await Promise.race([pictureAt, Promise.resolve(null)]);
  log(`${card.status} after ${ms} ms: ${card.body.kind}, topic "${card.topic}"`);
  log(firstPicture === null ? "no picture on screen" : `first picture after ${firstPicture} ms`);
  if (card.line) log(`Jamie: "${card.line}"`);
  if (card.body.kind === "images") {
    log(`${card.body.images.length} pictures for "${card.body.query}"`);
    if (card.body.images.some((img) => !/^https:/.test(img.url) || !/^https:/.test(img.thumb))) bad("a picture isn't https");
    for (const img of card.body.images.slice(0, 5)) log(`   ${img.source}: ${img.title.slice(0, 80)}`);
  }
  const fact = card.body.kind === "fact" ? card.body : card.body.kind === "images" ? card.body.fact : null;
  if (fact) log(`fact: ${fact.headline}: ${fact.detail}`);
  for (const s of card.sources) log(`   source: ${s.title} (${s.url})`);
  if (card.status !== "ready") bad("the card didn't finish ready");
  const problem = expect?.(card);
  if (problem) bad(problem);
  return card;
}

try {
  await pullUp(
    "Context: what is \"that\"?",
    ["So what was that hat called, the tall one with the buckle the Pilgrims wore?", "I think it's called a capotain."],
    "Jamie, pull that up.",
    (card) => (/capotain/i.test(card.topic + (card.body.query ?? "")) ? null : "expected the capotain"),
  );

  console.log("\n── Voice controls (typed lines take the same path as speech)");
  say("Show me number 2.");
  if (await until((s) => s?.selected === 1, 3000)) log("opened picture 2");
  else bad("didn't open picture 2");
  say("Close it.");
  if (await until((s) => s && !s.card, 3000)) log("closed");
  else bad("didn't close");

  await pullUp(
    "Fact-check",
    ["The Burj Khalifa is like 2,000 feet tall, right?", "Something like that."],
    "Jamie, how tall is it actually?",
    (card) => (/2,?7\d\d|828/.test(JSON.stringify(card.body) + card.line) ? null : "expected about 828 m / 2,717 ft"),
  );

  await pullUp(
    "Taste: the specific thing, not the place",
    ["We went to this concert in Belize in April.", "It was Charlotte de Witte, the techno DJ. She played on the beach."],
    "Jamie, pull that up.",
    (card) => (/belize/i.test(card.topic) && !/witte/i.test(card.topic) ? "showed Belize instead of the artist" : null),
  );
} finally {
  await api("DELETE", `/api/rooms/${room.id}`, null, cookie);
  ws.close();
}
console.log(failures ? `\nLIVE CHECK: ${failures} problem(s)` : "\nLIVE CHECK PASSED");
process.exit(failures ? 1 : 0);
