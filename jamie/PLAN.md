# Jamie: plan

Jamie is a producer in the room. It listens to a conversation and looks things up on several threads at once. It puts something on screen only when that adds to the conversation.

## The goal, in one paragraph

Two or more people talk in a room. Jamie listens through a phone. It follows the conversation and quietly researches whatever might help: fact-checks, pictures of the thing someone is trying to describe, a video, a Wikipedia section, a web page, or search results. It shows these on a shared screen only when they help. That screen can be a TV over AirPlay, or the phone, an iPad or a laptop itself. Each item comes with a short line in Jamie's voice, such as "On the hat thing from earlier, it's called a capotain. Here's what they looked like," plus the sources. When someone says "pull that up," Jamie pulls it up right away. Anyone can steer what's on screen by voice ("scroll down," "click the second one," "go back," "close it"). By default Jamie keeps nothing after a session. Saving a conversation is opt-in for each session.

## What success looks like for v1

1. Open Jamie on an iPhone, tap Start and mirror to an Apple TV. Within about 30 seconds, the conversation is being followed.
2. "Pull that up" puts *something* relevant on screen in under ~4 seconds, then improves it if a better result arrives.
3. Jamie shows things unprompted as often as they genuinely help. Nearly all of them should feel welcome, and none should be "a picture of the generic thing that was mentioned."
4. An image search scrolls like the image results people know, and the screen responds to "scroll down" or "show me the third one."
5. Jamie can open a real web page and scroll it on screen.
6. Fact-checks show a verdict, a one-line reason and the sources.
7. When something it researched earlier pays off, Jamie comes back to it with "Regarding X from earlier…", but only if it matters.
8. The same screen works on a phone, iPad or laptop when there's no TV.

## Decisions

| Area | Decision | Why |
|---|---|---|
| Where it runs | **Fly.io**: one always-ready machine (2 GB RAM) that sleeps when idle, plus a small volume for saved sessions | Supports WebSockets and long-lived connections. It can run a real Chromium browser for web pages. It's cheap (~$10–20/mo) and needs no laptop. |
| Language | **TypeScript end to end**: a Node server (Fastify + WebSockets) and a React web app (Vite), in one repo | One language for the real-time server, the browser control (Playwright) and the screens. Claude and Deepgram both have first-class TypeScript SDKs. |
| App type | **Web app installed to the home screen** (PWA), no App Store | Works on iPhone, iPad, laptop and any TV browser. It ships instantly. Home-screen mode gives full-screen display with no Safari toolbars. |
| Speech to text | **Deepgram Nova-3, streaming**, with speaker labels | Fast (~300 ms), tells speakers apart and detects end of speech, which is what lets Jamie react quickly. About $0.50/hour. |
| Brain | **Claude Opus 5.5** for both the producer and the researchers. The producer runs at low effort for speed; researchers at medium. | One strong model with good judgment, which is the "taste" the project depends on. See *Cost* below for a cheaper option for the producer. |
| Web search, fact-checks, reading pages | **Claude's built-in web search and web fetch tools** | No extra keys. Results come with citations, so the sources are free. |
| Images, video, news results | **Serper.dev** (Google results via an API: images, videos, news, web) | Real Google image results, legally and quickly, at ~$1 per 1,000 searches. We draw them in our own scrolling image grid. |
| Web pages on screen | **A real Chromium browser on the server** (Playwright), streamed to the screen as live video frames | Most sites can't be embedded in another page, so we run the browser ourselves and show its screen. Scrolling and clicking are direct commands. Claude computer use takes over only for fuzzy requests like "click the article about the shipwreck." |
| Google Images screen | **Our own image grid**, fed by Serper's Google Images results | Real Google Images run on a server gets blocked by CAPTCHAs. Our grid feels the same (endless scroll, tap or say "the third one" to enlarge) and responds instantly to voice. |
| YouTube | Embedded YouTube player, started at the relevant timestamp when we can find one | Embeds work everywhere, AirPlay mirroring included. |
| TV | **iPhone → AirPlay Screen Mirroring → Apple TV.** Also: open the Stage link on any smart TV browser, laptop or iPad and pair with a 4-letter code | Covers your setup now and everything else later. |
| Storage | Nothing is kept by default. A **"Save this conversation"** switch per session stores the transcript and cards in SQLite on the Fly volume. | Matches "can save, off by default." |
| Access | One passcode for the app, plus pairing codes for extra screens | It's on the public internet, so it needs a lock. |

## How it works

```
 iPhone (mic + screen)                      Fly.io server
 ┌───────────────────────┐   audio   ┌──────────────────────────────────────────┐
 │  Jamie PWA            │──────────▶│ Deepgram stream → transcript (speakers)  │
 │  • Stage (full-screen)│           │            │                             │
 │  • mini controls      │◀──────────│            ▼                             │
 └───────────┬───────────┘  screen   │  PRODUCER (Claude, runs on each pause)   │
             │ AirPlay        events │   reads: recent transcript, running      │
             ▼                       │   summary, open threads, what's on screen│
        Apple TV / any screen        │   decides: nothing | start thread |      │
   (or iPad / laptop via code)       │   command | show | hold | drop           │
                                     │            │                             │
                                     │            ▼                             │
                                     │  RESEARCH THREADS (up to ~4 at once)     │
                                     │   web search · fetch · fact-check ·      │
                                     │   images · video · Wikipedia ·           │
                                     │   live browser                           │
                                     │            │ cards                       │
                                     │            ▼                             │
                                     │  EDITOR: show now / hold for a callback /│
                                     │  drop, plus cooldowns and the "taste"    │
                                     └──────────────────────────────────────────┘
```

### 1. Listening
- The phone streams mic audio to the server, which streams it to Deepgram. The transcript comes back with speaker labels and end-of-speech signals.
- The server keeps a rolling transcript (the last ~3 minutes, word for word) and a **running summary** of everything before it, updated every few minutes. Earlier topics stay available for callbacks.

### 2. The producer: Jamie's judgment
It runs on each natural pause, at most every ~3 seconds. It returns one structured decision:
- `nothing`, the expected answer most of the time
- `command`: an explicit request ("pull that up," "scroll down," "go back," "close it," "show the second picture," "play it," "mute it"). Commands skip all the taste checks and run immediately.
- `start_thread` (with a topic and a goal: *describe / fact-check / find media / find the page / back up a claim*) or `update_thread` / `cancel_thread`

**Taste: show the specific thing, not the topic.**
Unprompted items are welcome and don't have to be rare, as long as each one earns its place. Before showing anything, Jamie asks itself:
1. **Is it specific?** It must be *the* thing being talked about, not the general category. "A concert in Belize in April where they played techno by that artist" → that artist, that festival, that track. **Not** a picture of Belize.
2. **Is it new to the room?** Everyone knows what a snowman or a beach looks like. Showing it adds nothing. An obscure hat, a person's face, a building, a statistic, a song: yes.
3. **Does it make the conversation better?** It helps someone who is struggling (a name, a number, something visual), corrects something that matters, or adds an interesting detail that gives people more to talk about.
4. **Is now the moment?** Don't cover something people are using. Don't pull up something for a topic the conversation already left, unless it's a worthwhile callback.

Good examples: the artist and the festival from the Belize story, the exact hat being described, a "wait, how tall is that building?" number, a short clip of the thing being described, a surprising fact related to a claim someone just made.
Bad examples: a snowman, a generic map of a country someone mentioned, a Wikipedia page for a common word, anything that repeats what was just said.

Other rules:
- Fact-checks are **friendly but direct**: "Actually, it was 1912, not 1915. Close though."
- **Callbacks** ("Regarding ___ from earlier…") need the finding to add something real: a correction, a surprising number, or the answer to something left unsettled.
- No fixed quota. There's a short cooldown (~20s) so items don't pile on each other, and a **Quiet ↔ Chatty** setting moves the bar.
- Safe Search on. Nothing graphic unless asked for.
- **Feedback during play tests:** saying "nice one, Jamie" or "not that" (or tapping 👍/👎 on the Remote) is logged with what Jamie saw at the time. Those examples tune the producer's guidance as we play test.

### 3. Research threads
- Each thread is a short Claude agent run with tools: `web_search`, `web_fetch`, `image_search`, `video_search`, `news_search`, `wikipedia`, `open_page` (live browser) and `fact_check` (a verdict structure).
- Threads run in parallel (up to ~4). Each ends with a **card**:
  - **Jamie line**: one or two casual sentences, like a producer leaning into the mic. No voice yet; text only.
  - **Display type**, chosen by the model to fit the moment: `image_grid`, `single_image`, `web_page` (live browser), `article_excerpt` (a clean readable highlight), `video`, `fact_check`, `quick_fact` (a big number or name), `search_results`.
  - **Sources**: always at least one link.
  - **Value score** and **urgency** (now / can wait / callback only).
- "Pull that up" works differently: show the best quick result within ~2–4 seconds (usually the top image or page), then replace it if the thread finds something better.

### 4. The editor
- Takes finished cards and decides: **show now**, **hold** (shown when it fits or when asked: "Jamie, what did you find?"), or **drop**.
- Checks the conversation is still on that topic before showing anything late.
- Keeps a stack of what was shown, so "go back" and "bring the hat back up" work.

### 5. The Stage (the shared screen)
- A full-screen 16:9 layout: a main media area, a lower-third with Jamie's line, small source labels and a tiny "Jamie's listening / researching (2)" indicator.
- **Responsive**: works on a TV, iPad, laptop or a phone held sideways. With no TV, the phone simply is the screen.
- Interactions: voice commands, plus tap/scroll/swipe on whatever device shows the Stage. A laptop gets keyboard shortcuts and a side panel.
- Optional **Remote** view (`/remote`) for a second device: live transcript, active threads, held cards, show/hide, Quiet↔Chatty setting, Save switch.

### 6. Voice commands
Anyone can give them. They're recognized from the transcript and don't need a wake word, though "Jamie, …" makes them certain. Examples: pull that up · scroll down / up · next / back · zoom in · click the second one · open that · play it · pause · mute · close it · what did you find · go back to the hat.

## Phone and video calls

Same Jamie, different audio sources:
- **Call on speaker, Jamie on another device.** For example, the call on a laptop on speaker and Jamie listening on the phone. Works with any call app; no setup.
- **Laptop, browser-based call (Google Meet, Zoom in the browser, etc.).** Jamie in Chrome captures the call tab's audio plus the laptop mic. Cleaner audio, and it hears everyone clearly.
- **Remote participants see Jamie** when you share Jamie's Stage window in the call.
- Not possible: Jamie listening to a call happening *on the same iPhone*. iOS doesn't let a web app hear other apps' audio. Use one of the options above.

## Known risks (tested first)

1. **iPhone as both mic and AirPlay source.** iOS Safari sometimes lowers or reroutes playback audio while the mic is active. Week-one test: video audio to the Apple TV while the mic stays live. Fallback: use any second device (old phone or iPad) as the mic, with the first phone as the screen.
2. **Jamie hearing its own videos.** When a video plays, the mic picks it up. While media plays, Jamie only listens for commands and ignores the content for research.
3. **Bot-blocking on websites** in the server browser. Fallback: a hosted browser service (Browserbase), or show the clean article excerpt instead.
4. **Taste is the product.** Every session (when saved) or a local debug log records what Jamie considered and rejected, so we can tune it.

## Cost (rough, per hour of conversation)

| Item | ~$/hour |
|---|---|
| Deepgram streaming | 0.50 |
| Producer (Claude Opus 5.5, low effort, cached context) | 2–4 |
| Research threads (~15–40/hour, incl. web search) | 2–6 |
| Serper | < 0.10 |
| **Total** | **~$5–11/hour**, plus ~$10–20/month for hosting |

Option to decide later: run the frequent producer step on Claude Haiku 5.5 to cut its cost ~40× and speed it up, keeping Opus for research. I'd only do that if testing shows Haiku's taste holds up.

## Build order

1. **Pipeline.** Server on Fly, passcode, phone PWA mic → Deepgram → live transcript on the Stage. Pairing codes for other screens. Run the iPhone/AirPlay audio test.
2. **"Pull that up."** Commands, image grid (Serper), single image, quick facts, the Jamie line and sources on the Stage.
3. **Producer and threads.** Unprompted research, parallel threads, editor, cooldowns, the Quiet↔Chatty setting.
4. **Live browser.** Server Chromium streamed to the Stage, scroll/click/back by voice, computer use for fuzzy clicks.
5. **Fact-checks, video, callbacks.** "Regarding X from earlier…", held cards, "what did you find?"
6. **Calls.** Tab-audio capture on laptop, call-friendly layout for screen sharing.
7. **Save switch and recaps.** Opt-in saving, session history with transcript and cards.
8. **Tuning.** Play recorded conversations through it and adjust the taste.

## Repo layout (planned)

```
jamie/
  PLAN.md          this file
  SETUP.md         accounts, keys and hosting, for whoever provisions them
  server/          Node: audio, Deepgram, producer, threads, editor, browser, storage
  web/             React PWA: Stage, Remote, Start screen
  shared/          types for events and cards
  fly.toml, Dockerfile
```
