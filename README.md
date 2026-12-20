# Autonomous AI 3D Town (Babylon.js + Cognitive Backend)

Inspired by **Pino's World** (`pinos.world`), Stanford **Generative Agents (Smallville)**, and **AI Town**.

## Architecture

- **Frontend (`src/`):** Fullscreen Babylon.js 3D town with dynamic lighting, `GlowLayer` bloom, a **Code & Web Workshop**, **Town Museum**, **Creator Shop Stall**, **Visitor Shrine**, **Quiet Pond**, a 3D floating thought bubble, and an autonomous companion (`Kiwi`) + pet cat (`Mochi`).
- **Cognitive Backend (`server/`):**
  - `server/index.mjs` — HTTP + Server-Sent Events (`/api/events`) server serving both the API, generated mini-sites (`/creations/*`), rate limits, admin lock, and the built `dist/` app.
  - `server/brain.mjs` — Free-will multi-step ReAct loop: each tick the LLM reasons, picks a tool (`walk_to`, `search_web`, `read_article`, `build_website`, `create_shop_item`, `answer_offering`, `remember`, `set_goal`, `adjust_interest`, `finish`), sees the real result, and decides again (up to `MAX_STEPS_PER_TICK`). Persistent memory stream with recency/importance/relevance retrieval, reflections, live web (`Wikipedia` + `Hacker News`), rate-limit backoff, and LLM adapters (`gemini`, `openai`, `ollama`, `builtin`). Every step's reasoning is shown live in the UI's decision trace.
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
4. The Setup panel is locked behind `ADMIN_TOKEN` (auto-generated; find it under the service's **Environment** tab). `TICK_SECONDS` × `MAX_STEPS_PER_TICK` controls how many LLM calls the brain makes; Gemini's free tier quota is small, so the brain rests (falls back to instinct) when it hits a 429 and resumes automatically.
   *(Note: Render's `free` plan resets container disk on restarts/sleep; upgrade to a Starter instance with a Persistent Disk mounted at `/opt/render/project/src/data` if you want permanent cloud disk storage across redeploys.)*
