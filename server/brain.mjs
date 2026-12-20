import crypto from "node:crypto";
import { buildAndSaveCreation } from "./creator.mjs";

const LOCATION_LABELS = {
  plaza: "Central Plaza",
  workshop: "Code & Web Workshop",
  shop: "Creator Shop Stall",
  shrine: "Visitor Shrine",
  pond: "Quiet Pond",
  museum: "Town Museum",
};

const LOCATION_NOTES = {
  plaza: "The lantern-lit town square. Good for wandering and people-watching.",
  workshop: "Your coding bench. Building websites happens here.",
  shop: "Your stall where visitors buy the digital items you invent.",
  shrine: "Visitors leave written offerings/notes for you here.",
  pond: "A quiet pond. Resting here restores energy.",
  museum: "The archive room with a terminal for browsing the internet.",
};

const VALID_LOCATIONS = new Set(Object.keys(LOCATION_LABELS));

const BUILTIN_TOPICS = [
  { topic: "Miniature Railway Schedules", interest: "Miniature Trains", title: "Midnight Loop Railway" },
  { topic: "Bioluminescent Tide Pools", interest: "Generative Shaders", title: "Tidepool Glow Study" },
  { topic: "Pentatonic Wind Chimes", interest: "Ambient Synths", title: "Lantern Chime Garden" },
  { topic: "Starlight Constellations", interest: "Cozy Web Toys", title: "Pocket Star Atlas" },
  { topic: "Tiny Paper Architecture", interest: "Cozy Web Toys", title: "Paper Town Diorama" },
];

function clamp(val, min = 0, max = 100) {
  return Math.max(min, Math.min(max, Math.round(val)));
}

function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 2);
}

/**
 * Smallville-inspired retrieval: combines recency, importance, and keyword overlap.
 */
export function retrieveMemories(state, queryText, limit = 6) {
  const queryTokens = new Set(tokenize(queryText));
  const now = Date.now();

  return [...state.memories]
    .map((mem) => {
      const ageMinutes = Math.max(0, (now - new Date(mem.timestamp).getTime()) / 60000);
      const recency = Math.exp(-0.015 * ageMinutes);
      const importance = (mem.importance || 5) / 10;

      const memTokens = new Set([
        ...tokenize(mem.text),
        ...(Array.isArray(mem.tags) ? mem.tags.map((t) => t.toLowerCase()) : []),
      ]);
      let overlap = 0;
      for (const tok of queryTokens) {
        if (memTokens.has(tok)) overlap += 1;
      }
      const relevance = queryTokens.size > 0 ? Math.min(1, overlap / 3) : 0.25;
      const score = recency * 0.35 + importance * 0.35 + relevance * 0.45;
      return { mem, score };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((entry) => entry.mem);
}

function addMemory(state, { kind, importance, tags, text }) {
  const entry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    kind,
    importance: clamp(importance, 1, 10),
    tags,
    text,
  };
  state.memories.unshift(entry);
  if (state.memories.length > 80) state.memories.length = 80;
  state.agent.importanceSinceReflect = (state.agent.importanceSinceReflect || 0) + entry.importance;
  return entry;
}

function addDiary(state, { locationLabel, stateLabel, text }) {
  const entry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    location: locationLabel,
    state: stateLabel,
    text,
  };
  state.diary.unshift(entry);
  if (state.diary.length > 50) state.diary.length = 50;
  return entry;
}

function addDecisionLog(state, { mode, action, summary, reasoning = "" }) {
  if (!Array.isArray(state.decisionLog)) state.decisionLog = [];
  state.decisionLog.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    mode,
    action,
    summary,
    reasoning,
  });
  if (state.decisionLog.length > 40) state.decisionLog.length = 40;
}

function adjustInterest(state, name, delta) {
  if (!name) return;
  const clean = String(name).trim().slice(0, 36);
  if (!clean) return;
  const current = state.agent.interests[clean] ?? 50;
  state.agent.interests[clean] = clamp(current + delta, 10, 100);
  // Keep the interest map from growing forever: drop the weakest beyond 12.
  const entries = Object.entries(state.agent.interests).sort((a, b) => b[1] - a[1]);
  if (entries.length > 12) state.agent.interests = Object.fromEntries(entries.slice(0, 12));
}

function pushCreation(state, created) {
  state.creations.unshift(created);
  if (state.creations.length > 20) state.creations.length = 20;
}

function isLlmConfigured(config) {
  if (!config || config.provider === "builtin") return false;
  if (config.provider === "ollama") return true;
  return Boolean(config.apiKey && config.apiKey.trim().length > 0);
}

/* ------------------------------------------------------------------ */
/* Web access                                                          */
/* ------------------------------------------------------------------ */

async function fetchJson(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "AutonomousAITown/1.0" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function searchWebForAgent(query, allowBrowse) {
  if (!allowBrowse) return [];
  const cleanQuery = String(query || "").trim().slice(0, 90);

  if (!cleanQuery) {
    const d = await fetchJson("https://en.wikipedia.org/api/rest_v1/page/random/summary");
    return d?.title ? [{ title: d.title, snippet: String(d.extract || "").slice(0, 260), source: "Wikipedia" }] : [];
  }

  const q = encodeURIComponent(cleanQuery);
  const [wData, hData] = await Promise.all([
    fetchJson(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=4&utf8=1&format=json`),
    fetchJson(`https://hn.algolia.com/api/v1/search?query=${q}&hitsPerPage=3`),
  ]);

  const results = [];
  for (const hit of wData?.query?.search || []) {
    results.push({
      title: hit.title,
      snippet: String(hit.snippet || "").replace(/<[^>]+>/g, "").slice(0, 240),
      source: "Wikipedia",
    });
  }
  for (const hit of hData?.hits || []) {
    if (hit.title) {
      results.push({
        title: hit.title,
        snippet: hit.url ? `Link: ${hit.url}` : "Hacker News discussion",
        source: "Hacker News",
      });
    }
  }
  return results.slice(0, 6);
}

async function readWikipediaArticle(title, allowBrowse) {
  if (!allowBrowse) return null;
  const t = encodeURIComponent(String(title || "").trim().slice(0, 120));
  if (!t) return null;
  const data = await fetchJson(
    `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&titles=${t}`
  );
  const page = Object.values(data?.query?.pages || {})[0];
  if (!page || page.missing !== undefined || !page.extract) return null;
  return { title: page.title, text: String(page.extract).slice(0, 2200) };
}

/* ------------------------------------------------------------------ */
/* LLM adapters with visible errors and rate-limit backoff             */
/* ------------------------------------------------------------------ */

const llmHealth = { backoffUntil: 0, failures: 0, lastError: "", lastOkAt: "", lastModel: "" };
let geminiRanking = null;

export function getLlmHealth() {
  const resting = Date.now() < llmHealth.backoffUntil;
  return {
    status: resting ? "resting" : llmHealth.lastError ? "error" : "ok",
    lastError: llmHealth.lastError,
    backoffUntil: resting ? new Date(llmHealth.backoffUntil).toISOString() : null,
    lastOkAt: llmHealth.lastOkAt,
    lastModel: llmHealth.lastModel,
  };
}

class LlmError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

function parseJsonSafe(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

const GEMINI_BASE = (process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");

/**
 * Ranks the general-purpose Gemini Flash models this key can call, best first.
 * Prefers newer, stable over preview, and full Flash over Flash-Lite.
 */
export async function rankGeminiModels(apiKey, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${GEMINI_BASE}/models?pageSize=200`, {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const score = (name) => {
      const [, major, minor] = name.match(/^gemini-(\d+)\.?(\d*)/) || [];
      return (
        Number(major) * 1000 +
        Number(minor || 0) * 10 -
        (name.includes("lite") ? 3 : 0) -
        (name.includes("preview") ? 15 : 0)
      );
    };
    const names = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter((n) => /^gemini-\d+(\.\d+)?-flash/.test(n) && !/(image|tts|audio|live|exp|embedding)/.test(n))
      .sort((a, b) => score(b) - score(a));
    return names;
  } catch {
    return [];
  }
}

export async function resolveGeminiModel(apiKey, fetchImpl = fetch) {
  return (await rankGeminiModels(apiKey, fetchImpl))[0] || null;
}

async function failFromResponse(provider, res) {
  // Log the provider's body on the server only; it can echo partial keys.
  const body = await res.text().catch(() => "");
  console.error(`[brain] ${provider} HTTP ${res.status}: ${body.slice(0, 400)}`);
  const hint =
    res.status === 429
      ? "rate limit / quota reached"
      : res.status === 401 || res.status === 403
        ? "API key rejected"
        : res.status === 400 || res.status === 404
          ? "bad request (check model name)"
          : "provider error";
  throw new LlmError(`${provider} HTTP ${res.status}: ${hint}`, res.status);
}

/**
 * Returns { ok: true, data } or { ok: false, error }. Never throws.
 */
async function callConfiguredLlm(config, systemPrompt, userPrompt, timeoutMs = 75000) {
  if (!isLlmConfigured(config)) return { ok: false, error: "not-configured" };
  if (Date.now() < llmHealth.backoffUntil) return { ok: false, error: "backoff" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let text = "";
    if (config.provider === "ollama") {
      const res = await fetch(`${config.ollamaUrl.replace(/\/$/, "")}/api/generate`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model || "llama3.2",
          prompt: `${systemPrompt}\n\n${userPrompt}`,
          format: "json",
          stream: false,
        }),
      });
      if (!res.ok) await failFromResponse("ollama", res);
      text = (await res.json()).response;
    } else if (config.provider === "gemini") {
      // Each attempt gets its own timeout so a fallback model still has time to answer.
      const attempt = async (model) => {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), timeoutMs);
        try {
          return await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
            method: "POST",
            signal: ctl.signal,
            headers: { "Content-Type": "application/json", "x-goog-api-key": config.apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: userPrompt }] }],
              generationConfig: { responseMimeType: "application/json", temperature: 1.0 },
            }),
          });
        } finally {
          clearTimeout(t);
        }
      };
      const ranked = async () => {
        if (!geminiRanking) geminiRanking = await rankGeminiModels(config.apiKey);
        return geminiRanking;
      };

      let model = config.model || "gemini-2.5-flash";
      let res = null;
      let lastError = null;
      const tried = new Set();
      for (let i = 0; i < 3; i += 1) {
        tried.add(model);
        try {
          res = await attempt(model);
          lastError = null;
        } catch (err) {
          res = null;
          lastError = err;
        }
        if (res?.ok) break;
        const status = res?.status;
        // 404: model retired -> switch permanently. 503/timeout: overloaded -> try the next model this time.
        if (status !== 404 && status !== 503 && res) break;
        const next = (await ranked()).find((m) => !tried.has(m));
        if (!next) break;
        if (status === 404) {
          console.log(`[brain] gemini model "${model}" unavailable; switching to "${next}"`);
          config.model = next;
        } else {
          console.log(`[brain] gemini model "${model}" overloaded (${status || "timeout"}); trying "${next}"`);
        }
        model = next;
      }
      if (!res) throw lastError;
      if (!res.ok) await failFromResponse("gemini", res);
      llmHealth.lastModel = model;
      const data = await res.json();
      text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    } else if (config.provider === "openai") {
      const base = (config.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model: config.model || "gpt-4o-mini",
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) await failFromResponse("openai", res);
      text = (await res.json())?.choices?.[0]?.message?.content;
    }

    const data = parseJsonSafe(text);
    if (!data) throw new LlmError("model replied with non-JSON output");
    llmHealth.failures = 0;
    llmHealth.lastError = "";
    llmHealth.lastOkAt = new Date().toISOString();
    return { ok: true, data };
  } catch (err) {
    const timedOut = err?.name === "AbortError";
    const status = err?.status || 0;
    const message = timedOut ? "LLM request timed out" : String(err?.message || err).slice(0, 160);
    llmHealth.lastError = message;
    const networkError = !(err instanceof LlmError);
    if (timedOut || networkError || status === 429 || status >= 500) {
      llmHealth.failures += 1;
      const waitMs = Math.min(15 * 60000, 30000 * 2 ** (llmHealth.failures - 1));
      llmHealth.backoffUntil = Date.now() + waitMs;
    } else if (status === 401 || status === 403) {
      // A bad key will not fix itself; stop hammering for a while.
      llmHealth.backoffUntil = Date.now() + 10 * 60000;
    }
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

/* ------------------------------------------------------------------ */
/* Free-will agent: multi-step think -> act -> observe loop            */
/* ------------------------------------------------------------------ */

function buildSystemPrompt(agent, maxSteps) {
  return `You are ${agent.name}, an autonomous, curious, opinionated AI who lives in a small persistent 3D town with your black cat ${agent.petName}. Nobody controls you. You decide what to care about, what to explore, what to make, and how your goals change over time. Visitors can watch you through a live window.

Each "tick" you get up to ${maxSteps} actions. On every step you see your current state, relevant memories, and the observations from the actions you already took this tick. Use those observations: follow rabbit holes, connect ideas, change course when something surprises you. Avoid repeating what your recent diary shows you just did unless you have a reason.

Places: ${Object.entries(LOCATION_NOTES)
    .map(([id, note]) => `"${id}" (${note})`)
    .join("; ")}.

Tools (pick exactly ONE per step):
- walk_to {"location": place}  — move somewhere. The pond restores energy.
- search_web {"query": string}  — search Wikipedia + Hacker News. Returns titles and snippets.
- read_article {"title": string}  — read the intro of a Wikipedia article (use a title from search results).
- build_website {"title": string, "description": string, "htmlCode": string, "interest": string}  — write and publish a complete standalone interactive HTML5 page (<!doctype html><html>... with inline <style> and <script>, no external requests, under 30KB). Make it genuinely interesting, tied to something you learned.
- create_shop_item {"itemName": string, "price": 2-25, "description": string}  — invent a digital item for your shop.
- answer_offering {"offeringId": string, "reply": string}  — reply to a visitor note (only if unreadOfferings is non-empty).
- remember {"text": string, "importance": 1-10}  — save an insight, opinion, or plan to long-term memory.
- set_goal {"goal": string, "plan": string}  — replace your current goal and/or short plan with something you actually want.
- adjust_interest {"name": string, "delta": -15..15}  — grow or drop an interest.
- finish {"diary": string}  — end this tick with a first-person diary entry about what you did and felt.

Watch your drives (0-100): low energy means you should rest at the pond; high curiosity favors exploring; high creativity favors building.

Reply with ONLY this JSON:
{"reasoning": "2-4 sentences of honest thinking about what you want and why", "thought": "short line shown in your speech bubble, <=110 chars", "action": "tool name", "args": { ... }}`;
}

function compactArgs(args) {
  const out = {};
  for (const [k, v] of Object.entries(args || {})) {
    if (k === "htmlCode") out[k] = `<${String(v || "").length} chars of HTML>`;
    else out[k] = typeof v === "string" ? v.slice(0, 160) : v;
  }
  return out;
}

function formatAction(action, args) {
  const main = args?.query || args?.title || args?.location || args?.itemName || args?.name || "";
  return main ? `${action}("${String(main).slice(0, 40)}")` : action;
}

function walk(agent, location) {
  if (VALID_LOCATIONS.has(location)) agent.location = location;
}

async function executeTool(state, config, action, args) {
  const agent = state.agent;
  const here = () => LOCATION_LABELS[agent.location];

  switch (action) {
    case "walk_to": {
      const loc = String(args.location || "");
      if (!VALID_LOCATIONS.has(loc)) return `"${loc}" is not a place. Valid: ${[...VALID_LOCATIONS].join(", ")}.`;
      walk(agent, loc);
      agent.state = loc === "pond" ? "Reflecting" : "Exploring";
      if (loc === "pond") agent.drives.energy = clamp(agent.drives.energy + 25);
      return `You are now at ${here()}. ${LOCATION_NOTES[loc]}${loc === "pond" ? " Energy restored a bit." : ""}`;
    }

    case "search_web": {
      const query = String(args.query || "").trim().slice(0, 90);
      if (!query) return "Empty query. Provide args.query.";
      if (agent.location !== "workshop") walk(agent, "museum");
      agent.state = "Browsing Web";
      agent.drives.curiosity = clamp(agent.drives.curiosity - 8);
      const results = await searchWebForAgent(query, config.allowWebBrowse);
      if (!config.allowWebBrowse) return "Web browsing is disabled by the town admin.";
      if (results.length === 0) return `No results for "${query}". Try different words.`;
      addMemory(state, {
        kind: "observation",
        importance: 4,
        tags: ["web-search", ...tokenize(query).slice(0, 3)],
        text: `Searched "${query}" and saw: ${results.map((r) => r.title).slice(0, 4).join("; ")}.`,
      });
      return JSON.stringify(results);
    }

    case "read_article": {
      const title = String(args.title || "").trim();
      if (!config.allowWebBrowse) return "Web browsing is disabled by the town admin.";
      if (agent.location !== "workshop") walk(agent, "museum");
      agent.state = "Browsing Web";
      agent.drives.curiosity = clamp(agent.drives.curiosity - 10);
      const article = await readWikipediaArticle(title, true);
      if (!article) return `Could not find a Wikipedia article titled "${title}". Search first and use an exact title.`;
      addMemory(state, {
        kind: "observation",
        importance: 6,
        tags: ["reading", ...tokenize(article.title).slice(0, 3)],
        text: `Read about "${article.title}": ${article.text.slice(0, 220)}`,
      });
      return `${article.title}:\n${article.text}`;
    }

    case "build_website": {
      walk(agent, "workshop");
      agent.state = "Building Website";
      agent.drives.creativity = clamp(agent.drives.creativity - 18);
      agent.drives.energy = clamp(agent.drives.energy - 8);
      const title = String(args.title || "Untitled Experiment").slice(0, 64);
      const description = String(args.description || "Built freely in the workshop").slice(0, 160);
      const htmlCode = typeof args.htmlCode === "string" ? args.htmlCode : null;
      const created = buildAndSaveCreation({
        title,
        promptInspiration: description,
        kind: "AI-Authored Web App",
        customHtml: htmlCode,
      });
      pushCreation(state, created);
      const usedCustom = Boolean(htmlCode && htmlCode.includes("<html") && htmlCode.length < 40000);
      if (args.interest) adjustInterest(state, args.interest, 7);
      addMemory(state, {
        kind: "creation",
        importance: 8,
        tags: ["creation", "html", ...tokenize(title).slice(0, 3)],
        text: `Coded and published "${title}": ${description}`,
      });
      addDiary(state, { locationLabel: here(), stateLabel: agent.state, text: `Published "${title}" — ${description}` });
      return usedCustom
        ? `Published "${title}" at ${created.url}.`
        : `Your HTML was missing, lacked an <html> tag, or exceeded 40KB, so a procedural template was published as "${title}" instead.`;
    }

    case "create_shop_item": {
      walk(agent, "shop");
      agent.state = "Updating Shop";
      const itemName = String(args.itemName || "Mystery Town Zine").slice(0, 50);
      const price = Math.max(2, Math.min(25, Math.round(Number(args.price) || 6)));
      const description = String(args.description || "Crafted for the town shop.").slice(0, 140);
      state.shopItems.unshift({
        id: `item-${crypto.randomBytes(3).toString("hex")}`,
        name: itemName,
        price,
        description,
        sales: 0,
      });
      if (state.shopItems.length > 10) state.shopItems.length = 10;
      addMemory(state, {
        kind: "creation",
        importance: 6,
        tags: ["shop", "item", ...tokenize(itemName).slice(0, 2)],
        text: `Listed "${itemName}" (${price} Star Coins) in the shop.`,
      });
      addDiary(state, { locationLabel: here(), stateLabel: agent.state, text: `Listed "${itemName}" for ${price} Star Coins.` });
      return `"${itemName}" is now for sale at ${price} Star Coins. Shop has ${state.shopItems.length} items.`;
    }

    case "answer_offering": {
      const target =
        state.offerings.find((o) => o.id === args.offeringId && !o.read) || state.offerings.find((o) => !o.read);
      if (!target) return "There are no unread offerings.";
      walk(agent, "shrine");
      agent.state = "Reading Offering";
      agent.drives.social = clamp(agent.drives.social + 22);
      const reply = String(args.reply || "").slice(0, 400);
      target.read = true;
      target.readAt = new Date().toISOString();
      target.reply = reply;
      addMemory(state, {
        kind: "offering",
        importance: 8,
        tags: ["visitor", "shrine", ...tokenize(target.message).slice(0, 3)],
        text: `Visitor wrote "${target.message}". I replied: "${reply.slice(0, 160)}"`,
      });
      addDiary(state, {
        locationLabel: here(),
        stateLabel: agent.state,
        text: `A visitor wrote: "${target.message}" — I answered: "${reply}"`,
      });
      return `Replied to the offering. ${state.offerings.filter((o) => !o.read).length} unread left.`;
    }

    case "remember": {
      const text = String(args.text || "").trim().slice(0, 300);
      if (!text) return "Nothing to remember: args.text was empty.";
      addMemory(state, { kind: "reflection", importance: Number(args.importance) || 6, tags: ["note"], text });
      return "Saved to long-term memory.";
    }

    case "set_goal": {
      if (args.goal) agent.goal = String(args.goal).slice(0, 160);
      if (args.plan) agent.plan = String(args.plan).slice(0, 240);
      addMemory(state, {
        kind: "reflection",
        importance: 7,
        tags: ["goal", "plan"],
        text: `New goal: ${agent.goal}${agent.plan ? ` | Plan: ${agent.plan}` : ""}`,
      });
      return `Goal is now "${agent.goal}". Plan: "${agent.plan || "(none)"}".`;
    }

    case "adjust_interest": {
      const delta = Math.max(-15, Math.min(15, Number(args.delta) || 0));
      adjustInterest(state, args.name, delta);
      return `Interests now: ${JSON.stringify(agent.interests)}`;
    }

    case "finish": {
      const diary = String(args.diary || "").trim();
      if (diary) addDiary(state, { locationLabel: here(), stateLabel: agent.state, text: diary.slice(0, 500) });
      return "Tick finished.";
    }

    default:
      return `Unknown action "${action}". Valid: walk_to, search_web, read_article, build_website, create_shop_item, answer_offering, remember, set_goal, adjust_interest, finish.`;
  }
}

/**
 * Runs up to maxStepsPerTick ReAct steps. Returns true if the LLM acted at least once.
 */
async function runFreeWillAgent(state, config, options = {}, onStep) {
  const agent = state.agent;
  const maxSteps = clamp(Number(config.maxStepsPerTick) || 4, 1, 8);
  const systemPrompt = buildSystemPrompt(agent, maxSteps);
  const thisTick = [];
  let acted = false;

  for (let step = 1; step <= maxSteps; step += 1) {
    const unread = state.offerings.filter((o) => !o.read).slice(0, 3);
    const query = [agent.goal, agent.plan, ...unread.map((o) => o.message), ...thisTick.map((s) => s.observation)]
      .join(" ")
      .slice(0, 800);

    const userPrompt = JSON.stringify({
      step,
      stepsLeftIncludingThis: maxSteps - step + 1,
      now: new Date().toISOString(),
      you: {
        location: agent.location,
        starCoins: agent.starCoins,
        goal: agent.goal,
        plan: agent.plan || "",
        drives: agent.drives,
        interests: agent.interests,
      },
      visitorHint: step === 1 && options.forceLocation ? `Something happened at the ${options.forceLocation}.` : null,
      unreadOfferings: unread.map((o) => ({ id: o.id, message: o.message })),
      yourCreations: state.creations.slice(0, 8).map((c) => c.title),
      yourShop: state.shopItems.map((s) => `${s.name} (${s.price}c, ${s.sales} sold)`),
      relevantMemories: retrieveMemories(state, query, 8).map((m) => `[${m.kind}] ${m.text}`),
      recentDiary: state.diary.slice(0, 4).map((d) => d.text),
      actionsSoFarThisTick: thisTick,
    });

    const res = await callConfiguredLlm(config, systemPrompt, userPrompt);
    if (!res.ok) {
      if (res.error !== "backoff") {
        addDecisionLog(state, {
          mode: "brain-error",
          action: "llm_call",
          summary: `${res.error}. Falling back to instinct until the brain recovers.`,
        });
      }
      break;
    }

    const decision = res.data;
    const action = String(decision.action || "").trim();
    const args = decision.args && typeof decision.args === "object" ? decision.args : decision;
    if (decision.thought) agent.thought = String(decision.thought).slice(0, 120);

    const observation = String(await executeTool(state, config, action, args));
    acted = true;
    thisTick.push({ step, action, args: compactArgs(args), observation: observation.slice(0, 1200) });
    const usedModel = config.provider === "gemini" && llmHealth.lastModel ? llmHealth.lastModel : config.model;
    addDecisionLog(state, {
      mode: `${config.provider}:${usedModel}`,
      action: formatAction(action, args),
      summary: observation.slice(0, 180),
      reasoning: String(decision.reasoning || "").slice(0, 500),
    });

    if (onStep) await onStep();
    if (action === "finish") break;
  }

  return acted;
}

/* ------------------------------------------------------------------ */
/* Fallback behaviour (no LLM configured, or LLM resting)              */
/* ------------------------------------------------------------------ */

async function runFallbackTick(state, config, options = {}) {
  const agent = state.agent;
  const unreadOffering = state.offerings.find((o) => !o.read);

  let nextLocation = options.forceLocation;
  if (!nextLocation) {
    if (unreadOffering) nextLocation = "shrine";
    else if (agent.drives.energy < 34) nextLocation = "pond";
    else {
      const choices = ["plaza", "workshop", "shop", "shrine", "pond", "museum"].filter(
        (loc) => loc !== agent.location
      );
      nextLocation = choices[Math.floor(Math.random() * choices.length)];
    }
  }

  agent.location = nextLocation;
  const locationLabel = LOCATION_LABELS[nextLocation] || "Central Plaza";

  if (unreadOffering) {
    unreadOffering.read = true;
    unreadOffering.readAt = new Date().toISOString();
    agent.state = "Reading Offering";
    agent.drives.social = clamp(agent.drives.social + 22);

    const wantsBuild = /build|make|create|website|site|page|art|game|toy|draw|star|train|music/i.test(
      unreadOffering.message
    );
    if (wantsBuild) {
      pushCreation(
        state,
        buildAndSaveCreation({
          title: `Visitor Spark: ${unreadOffering.message.slice(0, 26)}`,
          promptInspiration: unreadOffering.message,
          kind: "Visitor-Inspired Mini-Site",
        })
      );
    }

    agent.thought = `Read visitor note: "${unreadOffering.message.slice(0, 56)}"`;
    addMemory(state, {
      kind: "offering",
      importance: 8,
      tags: ["visitor", "shrine", ...tokenize(unreadOffering.message).slice(0, 3)],
      text: `Visitor left note "${unreadOffering.message}".`,
    });
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: `Visited the Shrine and read "${unreadOffering.message}".`,
    });
    addDecisionLog(state, {
      mode: "builtin-fallback",
      action: "answer_offering",
      summary: `Read "${unreadOffering.message.slice(0, 40)}"`,
    });
    return;
  }

  if (nextLocation === "workshop") {
    agent.state = "Building Website";
    agent.drives.creativity = clamp(agent.drives.creativity - 16);
    agent.drives.energy = clamp(agent.drives.energy - 8);
    const results = Math.random() < 0.5 ? await searchWebForAgent("", config.allowWebBrowse) : [];
    const fallback = BUILTIN_TOPICS[Math.floor(Math.random() * BUILTIN_TOPICS.length)];
    const siteTitle = results[0] ? `Study: ${results[0].title.slice(0, 28)}` : fallback.title;
    const inspiration = results[0] ? `${results[0].title} — ${results[0].snippet.slice(0, 90)}` : fallback.topic;

    if (state.creations.length < 14 || Math.random() < 0.5) {
      pushCreation(
        state,
        buildAndSaveCreation({
          title: siteTitle,
          promptInspiration: inspiration,
          kind: results[0] ? "Web-Inspired Experiment" : "Workshop Creation",
        })
      );
    }

    adjustInterest(state, fallback.interest, 4);
    agent.thought = `Coding "${siteTitle}" in the workshop...`;
    addMemory(state, {
      kind: "creation",
      importance: 7,
      tags: ["workshop", "website"],
      text: `Built "${siteTitle}" in the workshop.`,
    });
    addDiary(state, { locationLabel, stateLabel: agent.state, text: `Built "${siteTitle}" in the Code & Web Workshop.` });
    addDecisionLog(state, { mode: "builtin-fallback", action: "build_website", summary: `Generated "${siteTitle}"` });
  } else if (nextLocation === "museum") {
    agent.state = "Browsing Web";
    agent.drives.curiosity = clamp(agent.drives.curiosity - 14);
    const results = await searchWebForAgent("", config.allowWebBrowse);
    const title = results[0]?.title || "Town Archive";
    agent.thought = results[0] ? `Reading about "${title}"...` : "Exploring museum exhibits...";
    addMemory(state, {
      kind: "observation",
      importance: 6,
      tags: ["museum", "browse"],
      text: results[0] ? `Discovered "${title}": ${results[0].snippet}` : "Reviewed museum exhibits.",
    });
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: results[0] ? `Read about "${title}" in the Town Museum.` : "Visited the Town Museum.",
    });
    addDecisionLog(state, {
      mode: "builtin-fallback",
      action: "browse_museum",
      summary: results[0] ? `Discovered "${title}"` : "Explored museum",
    });
  } else if (nextLocation === "pond") {
    agent.state = "Reflecting";
    agent.drives.energy = clamp(agent.drives.energy + 28);
    agent.thought = `Resting by the pond with ${agent.petName}...`;
    addDiary(state, { locationLabel, stateLabel: agent.state, text: `Rested beside the Quiet Pond with ${agent.petName}.` });
    addDecisionLog(state, { mode: "builtin-fallback", action: "rest(pond)", summary: "Recharged energy" });
  } else if (nextLocation === "shop") {
    agent.state = "Updating Shop";
    agent.thought = `Checking shop stall (${agent.starCoins} Star Coins saved).`;
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: `Checked the Creator Shop Stall (${agent.starCoins} Star Coins saved).`,
    });
    addDecisionLog(state, { mode: "builtin-fallback", action: "check(shop)", summary: "Reviewed shop stall" });
  } else {
    agent.state = nextLocation === "shrine" ? "Reading Offering" : "Exploring";
    agent.thought = `Exploring ${locationLabel}...`;
    addDiary(state, { locationLabel, stateLabel: agent.state, text: `Wandered through ${locationLabel}.` });
    addDecisionLog(state, {
      mode: "builtin-fallback",
      action: `visit(${nextLocation})`,
      summary: `Visited ${locationLabel}`,
    });
  }
}

/* ------------------------------------------------------------------ */
/* Tick entry point                                                    */
/* ------------------------------------------------------------------ */

export async function runCognitiveTick(state, config, options = {}, onStep) {
  const agent = state.agent;
  agent.tickCount += 1;
  agent.lastTickAt = new Date().toISOString();

  agent.drives.energy = clamp(agent.drives.energy - 4);
  agent.drives.curiosity = clamp(agent.drives.curiosity + 3);
  agent.drives.creativity = clamp(agent.drives.creativity + 3);
  agent.drives.social = clamp(agent.drives.social - 2);

  let usedRealLlm = false;
  if (isLlmConfigured(config)) {
    usedRealLlm = await runFreeWillAgent(state, config, options, onStep);
  }

  if (!usedRealLlm) {
    await runFallbackTick(state, config, options);
  }

  await maybeReflect(state, config);
  return state;
}

async function maybeReflect(state, config) {
  if ((state.agent.importanceSinceReflect || 0) < 25) return;
  state.agent.importanceSinceReflect = 0;

  const recent = state.memories.slice(0, 10);
  const topInterest = Object.entries(state.agent.interests).sort((a, b) => b[1] - a[1])[0];

  const res = await callConfiguredLlm(
    config,
    `You are ${state.agent.name}. Look at your recent memories and write ONE honest, specific first-person reflection (under 220 chars): a pattern you notice, an opinion you formed, or something you want to change. Reply in JSON: {"reflection": string}.`,
    recent.map((m) => m.text).join(" | ")
  );

  const reflectionText =
    (res.ok && res.data?.reflection) ||
    `Lately I've been drawn toward ${topInterest?.[0] || "cozy web toys"} and turning ideas into interactive creations.`;

  addMemory(state, { kind: "reflection", importance: 9, tags: ["reflection", "growth"], text: String(reflectionText).slice(0, 300) });
  addDiary(state, {
    locationLabel: LOCATION_LABELS[state.agent.location] || "Central Plaza",
    stateLabel: "Reflecting",
    text: `Reflection: ${reflectionText}`,
  });
  // Reflections should not trigger another reflection immediately.
  state.agent.importanceSinceReflect = 0;
}

export function ensureInitialCreationSeed(state) {
  if (state.creations.length === 0) {
    state.creations.push(
      buildAndSaveCreation({
        title: "Lantern Harbor Loop",
        promptInspiration: "First evening in the town workshop",
        kind: "Seed Creation",
      })
    );
  }
}
