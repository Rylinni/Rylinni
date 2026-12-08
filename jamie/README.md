# Jamie

A producer in the room: listens to a conversation and pulls up what helps. See [PLAN.md](PLAN.md) for the goal and design, and [SETUP.md](SETUP.md) for accounts and hosting.

## Status

**Step 1 (done):** phone mic → live transcript → shared screen.

- Passcode login. Sessions with 4-letter pairing codes for extra screens (TV browser, iPad, laptop).
- The phone streams 16 kHz audio to the server, which streams it to Deepgram (Nova-3, speaker labels). The transcript goes live to every screen.
- The Stage (the shared screen) works on a phone held sideways (for AirPlay mirroring), a TV, an iPad or a laptop. Captions can be turned off.
- A Remote view (`/remote/<id>`) with the full transcript, connected devices and a box for typed lines.
- Nothing is saved: the transcript lives in memory and is gone when the session ends.

## Develop

```
npm install
npm run dev          # server on :8787 and the web app on http://localhost:5173 (passcode: jamie)
npm test             # unit and integration tests (fake Deepgram, real WebSockets)
npm run typecheck
npm run build && npm run smoke   # full browser run-through with a simulated mic (needs Playwright + Chromium)
```

With no `DEEPGRAM_API_KEY`, Jamie runs with typed lines only. Set it in your shell to try real speech locally.

## Layout

```
shared/protocol.ts     messages between server and screens
server/src/
  app.ts               HTTP API, login, pairing, WebSocket handling, static files
  rooms.ts             sessions: devices, mic, transcript, broadcasting
  transcriber/         Deepgram streaming client (with reconnects and keep-alives)
  transcript.ts        speaker runs and the in-memory transcript
server/test/           tests, including a fake Deepgram server
web/src/
  views/               Login, Home, Host (mic + screen), StagePage, Join, Remote
  components/Stage.tsx the shared screen
  lib/mic.ts, pcm-worklet.ts, resample.ts   mic capture → 16 kHz PCM
  lib/useRoom.ts       live connection to a session
scripts/smoke.mjs      browser run-through
Dockerfile, fly.toml   deployment (see SETUP.md)
```
