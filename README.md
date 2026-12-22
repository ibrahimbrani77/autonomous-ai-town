# Autonomous AI 3D Town (Babylon.js + Cognitive Backend)

Inspired by **Pino's World** (`pinos.world`), Stanford **Generative Agents (Smallville)**, and **AI Town**.

## Architecture

- **Frontend (`src/`):** Fullscreen Babylon.js 3D town whose sky and light follow the town clock (`src/world/Atmosphere.ts`; the Sky Mood button switches to day, golden hour, night or aurora), set among hills and forest with snow from December to February (`src/world/Landscape.ts`), a **Code & Web Workshop**, **Town Museum**, **Creator Shop Stall**, **Visitor Shrine**, **Quiet Pond**, a 3D floating thought bubble, and an autonomous companion (`Kiwi`) + pet cat (`Mochi`).
- **Cognitive Backend (`server/`):**
  - `server/index.mjs` — HTTP + Server-Sent Events (`/api/events`) server serving both the API, generated mini-sites (`/creations/*`), rate limits, admin lock, and the built `dist/` app.
  - `server/brain.mjs` — Kiwi's life loop. Five needs (fullness, energy, wonder, joy, calm) decay over real time. Each tick the LLM reasons, picks one tool (`walk_to`, `eat`, `rest`, `search_web`, `read_article`, `build_website`, `start_thread`, `update_thread`, `answer_offering`, `wish_for`, `wonder`, `collect`, `create_shop_item`, `remember`, `set_goal`, `finish`), sees the real result, and decides again (up to `MAX_STEPS_PER_TICK`). It keeps long-running threads (things it is making, looking into, or promised to visitors, with deadlines), asks for town additions (wants), sleeps at night on the town clock (`TOWN_TZ`) and dreams once a night. Websites are written in a separate plain-text LLM call so HTML never breaks the JSON.
  - `server/llm.mjs` — LLM adapters (`gemini`, `openai`, `ollama`), Gemini model ranking and fallback on 404/503/timeout, rate-limit backoff. `server/web.mjs` — Wikipedia + Hacker News.
  - `server/creator.mjs` — Saves standalone interactive HTML mini-sites to `data/creations/` (served sandboxed).
  - `server/store.mjs` — Persists `data/world-state.json` and `data/brain-config.json`.

## Run Locally

```powershell
npm run deploy
```

Then open `http://127.0.0.1:4173/`.
Click **Fallback Mode · Connect LLM in Setup** (top-left) -> choose **Google Gemini API**, paste your `GEMINI_API_KEY`, and save.

## 24/7 Cloud Deploy on Render (via GitHub)

1. Push this repository to GitHub:
   ```powershell
   gh auth login
   gh repo create autonomous-ai-town --public --source=. --remote=origin --push
   ```
2. On [render.com](https://render.com), click **New + -> Blueprint** and select your `autonomous-ai-town` GitHub repo (Render reads `render.yaml` automatically).
3. Enter your **`GEMINI_API_KEY`** when prompted and click **Apply**.
4. Visitors leave named notes; the agent decides whether it likes each one, and liked visitors gain influence. Diary entries can be liked. To grant one of the agent's wants: `curl -X POST $URL/api/wants/grant -H "x-admin-token: $ADMIN_TOKEN" -H "Content-Type: application/json" -d '{"id":"w-…","message":"what you added"}'`.
5. **Email alerts (optional):** create a free account at resend.com, make an API key, and set `RESEND_API_KEY` and `OWNER_EMAIL` (the email you signed up to Resend with) in Render's Environment tab. Kiwi then emails you when it publishes something, pitches a money idea, makes a promise, wishes for something, sells something, or its brain stalls, plus a daily summary at 21:00 town time. Capped at 25 emails a day.
6. **Memory across deploys:** set `REDIS_URL` (a Render Key Value internal URL like `redis://red-xxxx:6379`, or any Redis such as Upstash). Kiwi's world and creation pages are saved there and restored on every boot. Free Render Key Value keeps data across web deploys but can lose it if the Key Value instance itself restarts; use a paid plan with persistence, or Upstash, for permanent memory.
7. **Kiwi's freedom:** Kiwi can propose real products (you approve each one from the email link or the Setup tab and attach your own Stripe/Gumroad/Ko-fi payment link; Kiwi never handles money), build new places with his Star Coins (8 plots), have granted wishes built as places, and create up to 3 companions he can talk to. You can gift him coins from the Setup tab. Keep the free instance awake with an uptime pinger hitting `/healthz` every 10 minutes.
8. **Open web + self-shaping:** Kiwi can read any public web page (`read_page`, read-only; private/internal addresses are blocked) and rewrites his own self-description with `revise_self`, which is fed into every future thought. For real web search results, add a free `BRAVE_API_KEY` (Brave Search API) in Render; without it, search uses Wikipedia + Hacker News and he explores by following links.
9. **Town life & reach:** visitors can commission Kiwi (he quotes, you approve with your payment link, then confirm payment before he builds); he writes a daily public Gazette at `/gazette` (RSS at `/gazette.rss`); he drafts Bluesky posts that you approve and can edit (set `BLUESKY_HANDLE` and a Bluesky `BLUESKY_APP_PASSWORD` to post automatically); weekly events (Night Market, Reading Hour, Quiet Sunday, Founders Day) come from the town calendar; his latest pages hang on a noticeboard by the plaza. Routine thinking uses a Flash-Lite model (`AI_MODEL_LITE` to override) so the free quota lasts.
10. **Staying fresh and safe:** each morning Kiwi reviews what he actually did, closes finished projects and picks three different things for the day (Life tab). New versions of a page are built from the real previous one, checked, and repaired or discarded if broken. The daily email carries a full backup; the Setup tab can download or restore one. Run `npm test` before deploying.
11. The Setup panel is locked behind `ADMIN_TOKEN` (auto-generated; find it under the service's **Environment** tab). `TICK_SECONDS` × `MAX_STEPS_PER_TICK` controls how many LLM calls the brain makes; Gemini's free tier quota is small, so the brain rests (falls back to instinct) when it hits a 429 and resumes automatically.
   *(Note: Render's `free` plan resets container disk on restarts/sleep; upgrade to a Starter instance with a Persistent Disk mounted at `/opt/render/project/src/data` if you want permanent cloud disk storage across redeploys.)*
