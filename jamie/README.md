# Jamie

A producer in the room: listens to a conversation and pulls up what helps. See [PLAN.md](PLAN.md) for the goal and design, and [SETUP.md](SETUP.md) for accounts and hosting.

## Status

**Step 1 (done):** phone mic → live transcript → shared screen.

- Passcode login. Sessions with 4-letter pairing codes for extra screens (TV browser, iPad, laptop).
- The phone streams 16 kHz audio to the server, which streams it to Deepgram (Nova-3, speaker labels). The transcript goes live to every screen.
- The Stage (the shared screen) works on a phone held sideways (for AirPlay mirroring), a TV, an iPad or a laptop. Captions can be turned off.
- A Remote view (`/remote/<id>`) with the full transcript, connected devices and a box for typed lines.
- Nothing is saved: the transcript lives in memory and is gone when the session ends.

**Step 2 (done):** "Jamie, pull that up."

- Say "Jamie, pull that up" (or "pull up a capotain", "Jamie, how tall is the Burj Khalifa?"). A placeholder goes on screen at once. Claude reads the last few minutes of conversation to work out what "that" is, picking the specific thing over the general topic.
- Pictures come up in a numbered grid, like an image search. Questions get a fact card: a big answer, a line of detail and a picture. The picture goes up as soon as it's found, and the answer fills in when research finishes. A fact-check line says it straight ("Actually it's about 2,700 feet, not 2,000").
- Jamie's line sits at the bottom of the screen with its sources.
- Voice controls, with no wake word needed while something is on screen: "show me number 3", "next one", "go back", "scroll down", "close it". Tapping a screen, arrow keys and the Remote work too.
- Images come from Google Images via Serper when `SERPER_API_KEY` is set. Without it, a keyless fallback uses Wikipedia and Openverse, which is fine for famous things and weak for everything else.
- Without `ANTHROPIC_API_KEY`, only things named outright work ("pull up a capotain"), and there are no facts.

**Also in step 2:**

- **Whole requests.** Jamie keeps listening after "Jamie, can you pull up…" until you've finished: half-heard words keep the request open, and one that trails off ("…that video from the") waits for the rest. The screen says "Listening…" meanwhile.
- **No name needed every time.** After you've talked to Jamie or it has put something up, follow-ups count without the name for 45 seconds ("now show me his house", "play the second one"). A line without the name that sounds like a request ("can you show us where that is?") gets a quick Claude check of whether it was said to Jamie or to the room; ordinary talk is never sent.
- **YouTube videos.** "Jamie, play that Boiler Room set", "pull up the video of…": the top YouTube result opens and plays, with its title, channel, date, length and a progress bar. "Pause", "play", "mute", "skip ahead 30 seconds", "go back 10 seconds", "start over", "skip to 2 minutes", "play the third one", "show me the other videos" (a list with lengths), "close it". The Remote and the phone have buttons; a laptop has space, arrows, M and number keys.
- One screen plays the sound: a paired TV or laptop if there is one, otherwise the mic phone (which AirPlay mirrors). Other screens show what's playing. A video YouTube won't play outside youtube.com is skipped for the next one. On an iPhone the first video may need a tap to start (the screen says so).
- While a video plays, what the mic hears may be the video, so it isn't used as conversation, and commands without "Jamie" must be short.

## Develop

```
npm install
npm run dev          # server on :8787 and the web app on http://localhost:5173 (passcode: jamie)
npm test             # unit and integration tests (fake Deepgram, real WebSockets)
npm run typecheck
npm run build && npm run smoke   # full browser run-through with a simulated mic (needs Playwright + Chromium)
JAMIE_PASSCODE=... npm run live -- https://<app>.fly.dev   # real Claude and image search on a running Jamie
```

`npm run live` types a short conversation into a new session and prints what Jamie put on screen, what it said and how long it took: a "pull that up" that needs context, voice controls, a fact-check, and a taste test (a concert in Belize should bring up the artist, not Belize). It also reports how long the first picture took and checks that pictures come from Google Images. It costs a few cents of Claude per run.

With no `DEEPGRAM_API_KEY`, Jamie runs with typed lines only. Set it in your shell to try real speech locally. Likewise `ANTHROPIC_API_KEY` (Claude), `SERPER_API_KEY` (Google Images) and optionally `JAMIE_MODEL` (default `claude-opus-5-5`) and `JAMIE_FAST_MODEL` (the "was that said to Jamie?" check; defaults to `JAMIE_MODEL`).

Tests never call real services: Deepgram and Claude are faked (`server/test/fake-deepgram.ts`, and a fake Messages API in `brain.test.ts` and `scripts/smoke.mjs`). The smoke run uses a fake Serper that returns 30 results, as Google Images does, and checks that the grid's tiles keep their shape; its pictures are real Wikipedia thumbnails, so it needs internet access to show them. `JAMIE_ANTHROPIC_BASE_URL` and `JAMIE_SERPER_URL` point the server at the fakes; don't set them in production.

## Layout

```
shared/protocol.ts     messages between server and screens
server/src/
  app.ts               HTTP API, login, pairing, WebSocket handling, static files
  rooms.ts             sessions: devices, mic, transcript, broadcasting
  transcriber/         Deepgram streaming client (with reconnects and keep-alives)
  transcript.ts        speaker runs and the in-memory transcript
  jamie/
    commands.ts        spotting "pull that up" and voice controls in what was said (fast, no AI)
    desk.ts            runs a pull-up: placeholder, plan, pictures and facts in parallel, the card
    brain.ts           Claude: work out what to show; research a question with web search
    images.ts          image search (Serper / Google Images, or Wikipedia + Openverse)
    videos.ts          YouTube search (Serper video search)
    screen.ts          what's on screen: card history, selected picture, scrolling, the open video and its play state
server/test/           tests, including a fake Deepgram server
web/src/
  views/               Login, Home, Host (mic + screen), StagePage, Join, Remote
  components/Stage.tsx the shared screen
  components/CardView.tsx  picture grid, single picture, fact card, video list and video, Jamie's line
  components/VideoPlayer.tsx  the YouTube player, following the room's play state
  lib/mic.ts, pcm-worklet.ts, resample.ts   mic capture → 16 kHz PCM
  lib/useRoom.ts       live connection to a session
scripts/smoke.mjs      browser run-through
scripts/live-check.mjs checks a running Jamie with real Claude
Dockerfile, fly.toml   deployment (see SETUP.md)
```
