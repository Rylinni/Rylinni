// End-to-end check of step 1 in a real browser, with a simulated microphone and a fake Deepgram.
//   npm run build && npm run smoke [-- --screenshots <dir>]
// Needs Playwright with Chromium available (not a project dependency).
import { spawn } from "node:child_process";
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
  },
  stdio: ["ignore", "ignore", "inherit"],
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
});
try {
  // Phone, held sideways (as when mirroring to a TV).
  const phone = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, permissions: ["microphone"] });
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
  const tv = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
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

  // Typed line from a remote.
  const r = await phone.newPage();
  await r.goto(`${p.url().replace("/host/", "/remote/")}`);
  await r.getByPlaceholder("Type a line, as if someone said it").fill("Jamie, pull that up.");
  await r.getByRole("button", { name: "Send" }).click();
  await t.getByText("Jamie, pull that up.").waitFor({ timeout: 5000 });
  log("typed line reached the TV");

  if (shotsDir) {
    await p.waitForTimeout(4500); // let the phone's controls fade, as they would on the TV
    await p.screenshot({ path: `${shotsDir}/phone-landscape.png` });
    await t.screenshot({ path: `${shotsDir}/tv.png` });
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
}
console.log(process.exitCode ? "SMOKE FAILED" : "SMOKE PASSED");
