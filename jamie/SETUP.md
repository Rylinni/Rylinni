# Jamie: accounts, keys and hosting

This is the checklist for whoever provisions Jamie. **Never put a key in this repo, in a chat or in a commit.** The `rylinni/rylinni` repo is public. Keys go only into Fly secrets or GitHub Actions secrets.

## What each step needs

| Secret / setting | Where it goes | Needed from |
|---|---|---|
| `JAMIE_PASSCODE`: a passcode you choose, easy to type on a phone | Fly secret | Step 1 |
| `SESSION_SECRET`: random, 32+ characters (`openssl rand -hex 32`) | Fly secret | Step 1 |
| `DEEPGRAM_API_KEY`: from deepgram.com, "Member" scope | Fly secret | Step 1 (without it, Jamie only takes typed lines) |
| `FLY_API_TOKEN`: deploy token for the app | GitHub Actions **secret** | Step 1 |
| `JAMIE_FLY_APP`: the Fly app name | GitHub Actions **variable** | Step 1 |
| `JAMIE_FLY_REGION`: Fly region code near you (e.g. `ord`, `iad`, `sjc`, `dfw`) | GitHub Actions **variable** | Step 1 |
| `ANTHROPIC_API_KEY`: from console.anthropic.com, with a monthly spend limit | Fly secret | Step 2 (without it, Jamie only pulls up things named outright) |
| `SERPER_API_KEY`: from serper.dev (Google Images) | Fly secret | Step 2 (without it, pictures come from Wikipedia and Openverse, which is much weaker) |
| `JAMIE_MODEL`: optional, the Claude model. Default `claude-opus-5-5` | Fly secret or `[env]` in fly.toml | Optional |

Optional, only if testing shows we need it: Browserbase (`BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID`) for sites that block our server browser.

## Fly.io

1. Create the app (the name must be unique on Fly): `fly apps create jamie-<something>`
2. Set the secrets:
   ```
   fly secrets set -a <app> JAMIE_PASSCODE=... SESSION_SECRET=... DEEPGRAM_API_KEY=...
   ```
   Add `ANTHROPIC_API_KEY` and `SERPER_API_KEY` the same way when step 2 lands. Setting secrets restarts the app; nothing else is needed.
3. Create a deploy token: `fly tokens create deploy -a <app>`
4. In GitHub → `rylinni/rylinni` → Settings → Secrets and variables → Actions:
   - Secret `FLY_API_TOKEN` = the deploy token
   - Variables `JAMIE_FLY_APP` = the app name, `JAMIE_FLY_REGION` = the region
5. Deploy: GitHub → Actions → **Jamie** → Run workflow → pick the branch (currently `claude/jamie-podcast-assistant-ixuehu`). Pushes to the repo's default branch deploy automatically.
6. Check `https://<app>.fly.dev/healthz` shows `{"ok":true}`.

Notes:
- Jamie runs on **one** machine (the workflow deploys with `--ha=false`). Sessions live in memory, so a second machine would split the phone and the TV apart. Don't scale it out.
- It sleeps when no one is connected and wakes on the next visit. The first load after a sleep takes a few seconds.
- It starts at 512 MB of memory. Step 4 (the live web browser) will raise this to 2 GB in `jamie/fly.toml`.
- A volume for saved conversations comes with step 7. Not needed yet.
- The Claude agent working on Jamie never needs to see key values. Only tell it the app name and region.

## On the iPhone

1. Open `https://<app>.fly.dev` in Safari, then Share → **Add to Home Screen**.
2. Open Jamie **from the home screen** and enter the passcode. The home-screen app keeps its own login, separate from Safari.
3. Tap **Start a session**, then **Start listening**, and allow the microphone.
4. TV: Control Center → **Screen Mirroring** → your Apple TV, then turn the phone sideways.
5. No TV: just use the phone. Or open `https://<app>.fly.dev/join` on an iPad, laptop or smart TV browser and enter the 4-letter code shown on the phone.
