# Jamie: accounts, keys and hosting

This is the checklist for whoever provisions Jamie. **Never put a key in this repo, in a chat or in a commit.** Keys go only into the hosting provider's secret store (Fly secrets) or GitHub Actions secrets.

## 1. Accounts and keys

| # | Service | What to get | Secret name | Notes |
|---|---|---|---|---|
| 1 | Anthropic (console.anthropic.com) | API key | `ANTHROPIC_API_KEY` | Pay-as-you-go. Set a monthly spend limit (suggest $100 to start). |
| 2 | Deepgram (deepgram.com) | API key with "Member" scope | `DEEPGRAM_API_KEY` | Comes with free starter credit. |
| 3 | Serper (serper.dev) | API key | `SERPER_API_KEY` | Google web/images/videos/news results. Free starter credit. |
| 4 | Fly.io (fly.io) | Account with billing; a deploy token for the app | `FLY_API_TOKEN` (GitHub Actions secret only) | See section 2. |
| 5 | You choose | A passcode to open the app | `JAMIE_PASSCODE` | Something easy to type on a phone. |
| 6 | Generated | Random 32+ character string | `SESSION_SECRET` | Signs login cookies. `openssl rand -hex 32`. |

Optional, only if testing shows we need it:
- Browserbase (browserbase.com): `BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID`, for sites that block our server browser.

## 2. Hosting on Fly.io

1. Create the app: `fly apps create jamie-<something-unique>`. Pick the region closest to you (e.g. `ord`, `iad`, `sjc`, `dfw`).
2. Create a 1 GB volume for saved sessions: `fly volumes create jamie_data --size 1 --region <region>`.
3. Set secrets:
   ```
   fly secrets set ANTHROPIC_API_KEY=... DEEPGRAM_API_KEY=... SERPER_API_KEY=... \
     JAMIE_PASSCODE=... SESSION_SECRET=...
   ```
4. Machine size: `shared-cpu-2x` with 2 GB RAM. It runs a headless Chromium for web pages. Auto-stop when idle, auto-start on request.
5. Create a deploy token: `fly tokens create deploy -a <app>`. Add it as the GitHub Actions secret `FLY_API_TOKEN` on `rylinni/rylinni`. The repo will include `jamie/fly.toml`, a `Dockerfile` and a deploy workflow.
6. Tell Claude the app name and region, and nothing else. Claude never needs the key values.

## 3. On the iPhone

1. Open `https://<app>.fly.dev` in Safari, enter the passcode, then Share → **Add to Home Screen**.
2. Open Jamie from the home screen and allow the microphone.
3. To use the TV: Control Center → **Screen Mirroring** → your Apple TV, then turn the phone sideways.
4. No TV: just use the phone (sideways), or open the same address on an iPad or laptop and enter the pairing code shown on the phone.
