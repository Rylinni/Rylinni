// End-to-end check in a real browser, with a simulated microphone, a fake Deepgram and a fake Claude
// (scripted answers: this checks the plumbing and the screens, not Claude's judgment) and a fake Serper
// that returns 30 results, as Google Images does. Its pictures are real Wikipedia thumbnails, so it needs
// internet access to show them (the layout checks pass without).
//   npm run build && npm run smoke [-- --screenshots <dir>]
// Needs Playwright with Chromium available (not a project dependency).
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { WebSocketServer } from "ws";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");

const shotsDir = process.argv.includes("--screenshots") ? process.argv[process.argv.indexOf("--screenshots") + 1] : null;
const log = (...a) => console.log("•", ...a);
const fail = (msg) => {
  console.error("✗", msg);
  process.exitCode = 1;
};

// ---- Fake Deepgram: replies with a scripted conversation once audio arrives.
const script = [
  { after: 16000, words: [["So", 0], ["what", 0], ["was", 0], ["that", 0], ["hat", 0], ["called,", 0], ["the", 0], ["tall", 0], ["one", 0], ["with", 0], ["the", 0], ["buckle?", 0]] },
  { after: 32000, words: [["The", 1], ["Pilgrims", 1], ["wore", 1], ["them.", 1], ["I", 1], ["think", 1], ["it's", 1], ["a", 1], ["capotain.", 1]] },
];
let audioBytes = 0;
const dg = new WebSocketServer({ port: 0 });
dg.on("connection", (socket, req) => {
  log("fake Deepgram connected:", new URL(req.url, "ws://x").searchParams.get("model"));
  socket.on("message", (data, isBinary) => {
    if (!isBinary) return;
    audioBytes += data.length;
    for (const s of script) {
      if (!s.sent && audioBytes >= s.after) {
        s.sent = true;
        const words = s.words.map(([w, sp]) => ({ word: w.toLowerCase(), punctuated_word: w, speaker: sp }));
        socket.send(JSON.stringify({ type: "Results", is_final: false, channel: { alternatives: [{ transcript: s.words.slice(0, 3).map((w) => w[0]).join(" "), words: words.slice(0, 3) }] } }));
        setTimeout(() => socket.send(JSON.stringify({ type: "Results", is_final: true, channel: { alternatives: [{ transcript: "", words }] } })), 150);
      }
    }
  });
});
await new Promise((r) => dg.once("listening", r));

// ---- Fake Claude: scripted plans and answers, recording what it was asked.
const claudeRequests = [];
const reply = (content, stop_reason) => ({
  id: "msg_smoke", type: "message", role: "assistant", model: "claude-opus-5-5", content, stop_reason, stop_sequence: null,
  usage: { input_tokens: 1, output_tokens: 1 },
});
const claude = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const body = JSON.parse(raw);
    const prompt = JSON.stringify(body.messages);
    claudeRequests.push({ system: body.system, prompt });
    let out;
    if (String(body.system).includes("pull something up")) {
      const plan = /Boiler Room/.test(prompt)
        ? { understood: true, topic: "Charlotte de Witte set", show: "video", image_query: "", video_query: "Charlotte de Witte Boiler Room", question: "", line: "Here's her Boiler Room set." }
        : /how tall/i.test(prompt)
        ? { understood: true, topic: "Burj Khalifa height", show: "fact", image_query: "Burj Khalifa", video_query: "", question: "How tall is the Burj Khalifa?", line: "Checking the Burj Khalifa." }
        : { understood: true, topic: "Capotain hat", show: "images", image_query: "capotain hat pilgrim", video_query: "", question: "", line: "Here's a capotain, the tall Puritan hat." };
      out = reply([{ type: "text", text: JSON.stringify(plan) }], "end_turn");
    } else {
      out = reply([{ type: "tool_use", id: "toolu_1", name: "present", input: {
        headline: "828 m (2,717 ft)",
        detail: "The tallest building in the world since 2010, in Dubai.",
        line: "Actually it's about 2,700 feet, not 2,000. Not even close, man.",
        sources: [{ title: "Burj Khalifa", url: "https://en.wikipedia.org/wiki/Burj_Khalifa" }],
      } }], "tool_use");
    }
    setTimeout(() => {
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(out));
    }, 400);
  });
});
await new Promise((r) => claude.listen(0, "127.0.0.1", r));

// ---- Fake Serper: 30 results, like Google Images. The pictures are real Wikipedia thumbnails, repeated.
const thumbs = [];
try {
  const res = await fetch("https://en.wikipedia.org/w/rest.php/v1/search/page?q=hat&limit=10", { headers: { "user-agent": "jamie-smoke-test" } });
  for (const page of (await res.json()).pages ?? []) if (page.thumbnail?.url) thumbs.push(`https:${page.thumbnail.url.replace(/^https?:/, "")}`);
} catch {}
if (!thumbs.length) log("no internet for pictures: tiles will show placeholders");
const serper = createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c));
  req.on("end", () => {
    const { q } = JSON.parse(raw);
    if (req.url.endsWith("/videos")) {
      const ids = ["sq2MsyiBfDQ", "QeDDc3y6EmM", "er2lzvlfPCE", "dQw4w9WgXcQ", "jNQXAC9IVRw"];
      const videos = ids.map((id, i) => ({ title: `${q} ${i + 1}`, link: `https://www.youtube.com/watch?v=${id}`, channel: "Boiler Room", duration: ["59:30", "1:59:28", "4:13", "3:33", "0:19"][i], date: "Nov 8, 2017" }));
      videos.splice(2, 0, { title: "Not YouTube", link: "https://www.facebook.com/watch?v=1", duration: "0:36" });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ videos }));
      return;
    }
    const images = Array.from({ length: 30 }, (_, i) => {
      const url = `${thumbs[i % Math.max(1, thumbs.length)] ?? "https://example.invalid/missing.jpg"}?n=${i}`;
      return { title: `${q} ${i + 1}`, imageUrl: url, thumbnailUrl: url, link: `https://example.com/${i}`, domain: `site${i % 4}.example` };
    });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ images }));
  });
});
await new Promise((r) => serper.listen(0, "127.0.0.1", r));

// ---- The built server.
const port = 18000 + Math.floor(Math.random() * 1000);
const server = spawn(process.execPath, ["dist/server/index.js"], {
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    JAMIE_PASSCODE: "smoke-test",
    SESSION_SECRET: "smoke-test-secret-0123456789",
    DEEPGRAM_API_KEY: "fake",
    DEEPGRAM_URL: `ws://127.0.0.1:${dg.address().port}/v1/listen`,
    ANTHROPIC_API_KEY: "fake",
    JAMIE_ANTHROPIC_BASE_URL: `http://127.0.0.1:${claude.address().port}`,
    SERPER_API_KEY: "fake",
    JAMIE_SERPER_URL: `http://127.0.0.1:${serper.address().port}`,
  },
  stdio: ["ignore", process.env.SMOKE_VERBOSE ? "inherit" : "ignore", "inherit"],
});
const base = `http://127.0.0.1:${port}`;
for (let i = 0; ; i++) {
  try {
    if ((await fetch(`${base}/healthz`)).ok) break;
  } catch {}
  if (i > 50) throw new Error("server didn't start");
  await new Promise((r) => setTimeout(r, 100));
}
log("server up on", base);

const browser = await chromium.launch({
  args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"],
  // Inside a sandbox with an egress proxy, images on the open web only load through it.
  ...(process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: "127.0.0.1,localhost" } } : {}),
});
// Some image hosts refuse headless browsers' default user agent.
const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
try {
  // Phone, held sideways (as when mirroring to a TV).
  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, permissions: ["microphone"], userAgent });
  const p = await phone.newPage();
  p.on("pageerror", (e) => fail(`phone page error: ${e.message}`));
  await p.goto(base);
  await p.getByPlaceholder("Passcode").fill("wrong");
  await p.getByRole("button", { name: "Unlock" }).click();
  await p.getByText("That passcode isn't right.").waitFor();
  await p.getByPlaceholder("Passcode").fill("smoke-test");
  await p.getByRole("button", { name: "Unlock" }).click();
  await p.getByRole("button", { name: "Start a session" }).click();
  await p.getByRole("button", { name: "Start listening" }).click();
  await p.locator(".pill-live").waitFor({ timeout: 5000 });
  log("phone is listening");

  // The code shown on the phone, entered on a TV-sized screen.
  const code = (await p.locator(".join-hint strong").textContent()).trim();
  log("pairing code", code);
  const tv = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5, userAgent });
  const t = await tv.newPage();
  t.on("pageerror", (e) => fail(`tv page error: ${e.message}`));
  await t.goto(`${base}/join`);
  await t.getByPlaceholder("ABCD").fill(code.toLowerCase());
  await t.getByRole("button", { name: "Show Jamie on this screen" }).click();
  await t.locator(".stage").waitFor();

  // Real (simulated) mic audio must reach the fake Deepgram, and its transcript must reach both screens.
  await t.getByText("capotain", { exact: false }).waitFor({ timeout: 15000 });
  await p.getByText("capotain", { exact: false }).waitFor({ timeout: 5000 });
  log(`audio streamed: ${audioBytes} bytes (~${(audioBytes / 32000).toFixed(1)} s)`);
  if (audioBytes < 32000) fail("too little audio reached speech-to-text");

  const level = await t.evaluate(() => getComputedStyle(document.querySelector(".level i:nth-child(3)")).transform);
  log("TV meter transform:", level);

  const captions = await t.locator(".captions p").allTextContents();
  log("TV captions:", captions);
  if (!captions.some((c) => c.includes("SPEAKER 1") || c.includes("Speaker 1"))) fail("speaker labels missing");

  if (shotsDir) await t.screenshot({ path: `${shotsDir}/tv-listening.png` });

  // "Pull that up", typed on a remote: placeholder at once, then pictures, using the conversation for context.
  const r = await phone.newPage();
  await r.goto(`${p.url().replace("/host/", "/remote/")}`);
  await r.getByText("capotain", { exact: false }).first().waitFor({ timeout: 10000 }); // connected, with the transcript
  const say = async (text) => {
    await r.getByPlaceholder("Type a line, as if someone said it").fill(text);
    await r.getByRole("button", { name: "Send" }).click();
  };
  const t0 = Date.now();
  await say("Jamie, pull that up.");
  await t.locator(".pending, .tile").first().waitFor({ timeout: 3000 }).catch(async (e) => {
    log("TV stage:", (await t.locator(".stage").evaluate((el) => el.outerHTML)).slice(0, 2000));
    throw e;
  });
  log(`card on the TV after ${Date.now() - t0} ms`);
  await t.locator(".tile").first().waitFor({ timeout: 10000 });
  log(`pictures on the TV after ${Date.now() - t0} ms: ${await t.locator(".tile").count()} images`);
  await t.getByText("Here's a capotain, the tall Puritan hat.").waitFor();
  const planAsk = claudeRequests.find((q) => String(q.system).includes("pull something up"));
  if (!planAsk?.prompt.includes("capotain")) fail("Claude wasn't given the conversation");
  await p.locator(".tile").first().waitFor({ timeout: 5000 });
  // Tiles keep their 4:3 shape and never overlap, however many pictures there are (a long grid scrolls).
  for (const [name, page] of [["TV", t], ["phone", p]]) {
    const boxes = await page.$$eval(".tile", (ts) => ts.map((el) => { const r = el.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }));
    const squashed = boxes.filter((b) => Math.abs(b.h - b.w * 0.75) > 2).length;
    const overlaps = boxes.some((a, i) => boxes.some((b, j) => j > i && a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1));
    if (squashed || overlaps) fail(`${name} grid: ${squashed} squashed tile(s)${overlaps ? ", tiles overlap" : ""}`);
  }
  await t.waitForTimeout(2500); // let pictures load
  const loaded = await t.$$eval(".tile img", (imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 0).length);
  log(`pictures loaded in the TV browser: ${loaded}`);
  if (shotsDir) {
    await p.waitForTimeout(2000); // let the phone's controls fade, as they would on the TV
    await t.screenshot({ path: `${shotsDir}/tv-images.png` });
    await p.screenshot({ path: `${shotsDir}/phone-images.png` });
  }

  // Voice navigation (typed here): open the second picture, step on, close.
  await say("Show the second one.");
  await t.locator(".viewer").waitFor({ timeout: 3000 });
  await t.getByText("2 /", { exact: false }).waitFor();
  await t.waitForTimeout(1500);
  if (shotsDir) await t.screenshot({ path: `${shotsDir}/tv-viewer.png` });
  await say("Next one.");
  await t.getByText("3 /", { exact: false }).waitFor({ timeout: 3000 });
  // A tap on a screen works the same way: the TV goes back to the grid.
  await t.locator(".viewer-frame").click();
  await t.locator(".tile").first().waitFor({ timeout: 3000 });
  await say("Close it.");
  await t.locator(".orb").waitFor({ timeout: 3000 });
  log("navigation: open, next, tap back, close all worked");

  // A fact check.
  await say("I think the Burj Khalifa is like 2,000 feet.");
  await say("Jamie, how tall is it?");
  await t.locator(".fact-headline").waitFor({ timeout: 10000 });
  await t.getByText("828 m (2,717 ft)").waitFor();
  await t.getByText("Actually it's about 2,700 feet", { exact: false }).waitFor();
  log("fact card on the TV:", (await t.locator(".fact-headline").textContent()).trim());

  // A video: it plays on the TV (the paired screen), and the phone shows what's playing there.
  await say("Jamie, play that Boiler Room set.");
  await t.locator(".video-player .video-frame").waitFor({ timeout: 10000 });
  await p.locator(".video-poster").waitFor({ timeout: 5000 });
  await p.getByText("Playing on", { exact: false }).waitFor();
  log("video: player on the TV,", (await p.locator(".video-poster-state").textContent()).trim(), "on the phone");
  await t.waitForTimeout(4000);
  const started = await t.locator(".video-frame iframe").count();
  log(`YouTube player ${started ? "loaded" : "didn't load (no internet?)"} on the TV`);
  if (shotsDir) await t.screenshot({ path: `${shotsDir}/tv-video.png` });
  await say("Pause it.");
  await p.getByText("Paused", { exact: false }).waitFor({ timeout: 3000 });
  await say("Skip ahead 30 seconds.");
  await p.getByText("Playing on", { exact: false }).waitFor({ timeout: 3000 });
  await say("Show me the other videos.");
  await t.locator(".video-tile").first().waitFor({ timeout: 3000 });
  const lengths = await t.locator(".video-length").allTextContents();
  log(`video list: ${await t.locator(".video-tile").count()} YouTube videos, lengths ${lengths.join(", ")}`);
  if (lengths.length !== 5 || lengths[0] !== "59:30") fail("expected 5 YouTube videos with their lengths");
  await t.waitForTimeout(1500);
  const thumbs = await t.$$eval(".video-thumb img", (imgs) => imgs.filter((i) => i.complete && i.naturalWidth > 0).length);
  log(`video thumbnails loaded: ${thumbs} / ${lengths.length}`);
  if (shotsDir) await t.screenshot({ path: `${shotsDir}/tv-video-list.png` });
  await say("Close it.");

  if (shotsDir) {
    await t.waitForTimeout(2000);
    await t.screenshot({ path: `${shotsDir}/tv-fact.png` });
    await p.screenshot({ path: `${shotsDir}/phone-fact.png` });
    await r.setViewportSize({ width: 1100, height: 700 });
    await r.screenshot({ path: `${shotsDir}/remote.png` });
    await p.locator(".stage").click({ position: { x: 400, y: 150 } });
    await p.getByRole("button", { name: "Add a screen" }).click();
    await p.screenshot({ path: `${shotsDir}/phone-add-screen.png` });
    log("screenshots in", shotsDir);
  }

  // Ending the session on the phone ends it on the TV.
  await p.goto(p.url());
  await p.getByRole("button", { name: "Start listening" }).click();
  await p.locator(".pill-live").waitFor({ timeout: 5000 });
  await p.getByRole("button", { name: "End", exact: true }).click();
  await p.getByRole("button", { name: "End session" }).click();
  await t.getByText("This session has ended.").waitFor({ timeout: 5000 });
  log("ending the session cleared the TV");
} catch (e) {
  fail(e.message);
} finally {
  await browser.close();
  server.kill();
  dg.close();
  claude.closeAllConnections();
  claude.close();
  serper.close();
}
console.log(process.exitCode ? "SMOKE FAILED" : "SMOKE PASSED");
process.exit();
