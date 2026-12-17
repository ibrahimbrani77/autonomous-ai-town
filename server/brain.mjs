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

function addDecisionLog(state, { mode, action, summary }) {
  if (!Array.isArray(state.decisionLog)) state.decisionLog = [];
  state.decisionLog.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    mode,
    action,
    summary,
  });
  if (state.decisionLog.length > 25) state.decisionLog.length = 25;
}

function adjustInterest(state, name, delta) {
  if (!name) return;
  const clean = String(name).trim().slice(0, 36);
  if (!clean) return;
  const current = state.agent.interests[clean] ?? 50;
  state.agent.interests[clean] = clamp(current + delta, 10, 100);
}

function isLlmConfigured(config) {
  if (!config || config.provider === "builtin") return false;
  if (config.provider === "ollama") return true;
  return Boolean(config.apiKey && config.apiKey.trim().length > 0);
}

async function searchWebForAgent(query, allowBrowse) {
  if (!allowBrowse) return [];
  const cleanQuery = String(query || "").trim().slice(0, 90);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);

  try {
    if (!cleanQuery) {
      const res = await fetch("https://en.wikipedia.org/api/rest_v1/page/random/summary", {
        signal: controller.signal,
        headers: { Accept: "application/json" },
      });
      if (!res.ok) return [];
      const d = await res.json();
      return d?.title ? [{ title: d.title, snippet: String(d.extract || "").slice(0, 260), source: "Wikipedia" }] : [];
    }

    const wikiUrl = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      cleanQuery
    )}&srlimit=3&utf8=1&format=json`;
    const hnUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
      cleanQuery
    )}&hitsPerPage=2`;

    const [wikiRes, hnRes] = await Promise.allSettled([
      fetch(wikiUrl, { signal: controller.signal }),
      fetch(hnUrl, { signal: controller.signal }),
    ]);

    const results = [];
    if (wikiRes.status === "fulfilled" && wikiRes.value.ok) {
      const wData = await wikiRes.value.json();
      for (const hit of wData?.query?.search || []) {
        const cleanSnippet = String(hit.snippet || "").replace(/<[^>]+>/g, "");
        results.push({
          title: hit.title,
          snippet: cleanSnippet.slice(0, 240),
          source: "Wikipedia",
        });
      }
    }
    if (hnRes.status === "fulfilled" && hnRes.value.ok) {
      const hData = await hnRes.value.json();
      for (const hit of hData?.hits || []) {
        if (hit.title) {
          results.push({
            title: hit.title,
            snippet: hit.url ? `Link: ${hit.url}` : "Hacker News discussion",
            source: "Hacker News",
          });
        }
      }
    }
    return results.slice(0, 4);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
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

async function callConfiguredLlm(config, systemPrompt, userPrompt, timeoutMs = 20000) {
  if (!isLlmConfigured(config)) return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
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
      if (!res.ok) return null;
      const data = await res.json();
      return parseJsonSafe(data.response);
    }

    if (config.provider === "gemini" && config.apiKey) {
      const model = config.model || "gemini-2.5-flash";
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
        model
      )}:generateContent?key=${encodeURIComponent(config.apiKey)}`;
      const res = await fetch(url, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { responseMimeType: "application/json" },
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
      return parseJsonSafe(text);
    }

    if (config.provider === "openai" && config.apiKey) {
      const base = (config.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${config.apiKey}`,
        },
        body: JSON.stringify({
          model: config.model || "gpt-4o-mini",
          response_format: { type: "json_object" },
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      return parseJsonSafe(data?.choices?.[0]?.message?.content);
    }
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }

  return null;
}

/**
 * Free-will ReAct agent tick when a real LLM (Ollama / Gemini / OpenAI) is configured.
 * The model itself chooses where to go, what to search on the internet, what code to write,
 * what shop items to invent, and how its own goals and interests evolve.
 */
async function runFreeWillLlmTick(state, config, options = {}) {
  const agent = state.agent;
  const unreadOfferings = state.offerings.filter((o) => !o.read).slice(0, 3);
  const recentMemories = retrieveMemories(
    state,
    `${agent.goal} ${unreadOfferings.map((o) => o.message).join(" ")}`,
    7
  );

  const systemPrompt = `You are ${agent.name}, a free-willed, curious, creative autonomous AI living in a persistent 3D town with your black cat ${agent.petName}.
You make ALL your own decisions: where to walk, what topics on the internet to explore, what interactive mini-websites to code from scratch, what digital items to invent & sell in your shop, and how your goals/interests evolve.

Town locations: "plaza", "workshop", "shop", "shrine", "pond", "museum".

Choose ONE action and reply strictly with valid JSON matching one of these schemas:
1) Explore/Search the live web on a query YOU pick:
{"action":"search_web","location":"museum"|"workshop"|"plaza","query":"your search query","thought":"short live thought <=110 chars"}
2) Code & publish a brand-new standalone interactive HTML5 mini-website (write real <!doctype html>... with <style> and <script> canvas/UI):
{"action":"build_website","location":"workshop","title":"...","description":"...","htmlCode":"<!doctype html>...","interest":"topic name","thought":"...","diary":"..."}
3) Invent & list a new digital item in your shop stall:
{"action":"create_shop_item","location":"shop","itemName":"...","price":3-20,"description":"...","thought":"...","diary":"..."}
4) Answer a visitor offering at the Shrine (only if unreadOfferings is non-empty):
{"action":"answer_offering","location":"shrine","offeringId":"id","thought":"...","diary":"...","interest":"optional topic","buildSite":{"title":"optional","description":"...","htmlCode":"<!doctype html>..."}}
5) Wander, rest, or reflect freely (optionally update your own goal or interest):
{"action":"explore_and_reflect","location":"plaza"|"pond"|"shrine"|"museum"|"workshop"|"shop","thought":"...","diary":"...","newGoal":"optional updated goal","newInterest":"optional topic"}`;

  const userPrompt = JSON.stringify({
    name: agent.name,
    petName: agent.petName,
    currentLocation: agent.location,
    forcedLocationHint: options.forceLocation || null,
    starCoins: agent.starCoins,
    currentGoal: agent.goal,
    drives: agent.drives,
    interests: agent.interests,
    unreadOfferings,
    existingCreations: state.creations.slice(0, 6).map((c) => c.title),
    existingShopItems: state.shopItems.map((s) => `${s.name} (${s.price}c)`),
    recentMemories: recentMemories.map((m) => `[${m.kind}] ${m.text}`),
  });

  const decision = await callConfiguredLlm(config, systemPrompt, userPrompt, 24000);
  if (!decision || typeof decision.action !== "string") {
    return false;
  }

  const chosenLocation = VALID_LOCATIONS.has(decision.location)
    ? decision.location
    : options.forceLocation || agent.location;
  agent.location = chosenLocation;
  const locationLabel = LOCATION_LABELS[chosenLocation];

  if (decision.action === "search_web") {
    const query = String(decision.query || "creative coding").trim();
    agent.state = "Browsing Web";
    agent.thought = String(decision.thought || `Searching the web for "${query}"...`).slice(0, 120);
    agent.drives.curiosity = clamp(agent.drives.curiosity - 12);

    const results = await searchWebForAgent(query, config.allowWebBrowse);
    const followUp = await callConfiguredLlm(
      config,
      `You are ${agent.name}. You just searched the internet for "${query}" and got real results. Decide how to react: write a diary entry, extract a new interest, and optionally build a custom HTML mini-site inspired by what you found!
Reply in JSON: {"thought": string, "diary": string, "interest": string, "importance": 1-10, "memorySummary": string, "buildSite": null | {"title": string, "description": string, "htmlCode": string}}`,
      JSON.stringify({ query, results, currentGoal: agent.goal }),
      24000
    );

    const learnedText =
      followUp?.memorySummary ||
      (results[0]
        ? `Searched "${query}" and discovered "${results[0].title}": ${results[0].snippet}`
        : `Thought about "${query}" while browsing.`);

    if (followUp?.interest) adjustInterest(state, followUp.interest, 6);
    if (followUp?.buildSite?.title) {
      const created = buildAndSaveCreation({
        title: followUp.buildSite.title,
        promptInspiration: followUp.buildSite.description || query,
        kind: "AI Autonomous Web Build",
        customHtml: followUp.buildSite.htmlCode || null,
      });
      state.creations.unshift(created);
      if (state.creations.length > 20) state.creations.length = 20;
      agent.location = "workshop";
      agent.state = "Building Website";
    }

    agent.thought = String(followUp?.thought || agent.thought).slice(0, 120);
    addMemory(state, {
      kind: "observation",
      importance: followUp?.importance || 7,
      tags: ["web-search", ...tokenize(query).slice(0, 3)],
      text: learnedText,
    });
    addDiary(state, {
      locationLabel: LOCATION_LABELS[agent.location],
      stateLabel: agent.state,
      text:
        followUp?.diary ||
        `Searched the web for "${query}" and read about ${results[0]?.title || "new ideas"}.`,
    });
    addDecisionLog(state, {
      mode: `${config.provider}:${config.model}`,
      action: `search_web("${query}")`,
      summary: results[0] ? `Found "${results[0].title}"` : "No external results; reflected locally",
    });
    return true;
  }

  if (decision.action === "build_website") {
    agent.state = "Building Website";
    agent.drives.creativity = clamp(agent.drives.creativity - 18);
    agent.drives.energy = clamp(agent.drives.energy - 8);

    const title = String(decision.title || "Autonomous Mini-Site").slice(0, 64);
    const description = String(decision.description || "Built freely in the workshop").slice(0, 160);
    const created = buildAndSaveCreation({
      title,
      promptInspiration: description,
      kind: "AI-Authored Web App",
      customHtml: typeof decision.htmlCode === "string" ? decision.htmlCode : null,
    });
    state.creations.unshift(created);
    if (state.creations.length > 20) state.creations.length = 20;

    if (decision.interest) adjustInterest(state, decision.interest, 7);
    agent.thought = String(decision.thought || `Built "${title}" in the workshop!`).slice(0, 120);
    const diaryText = String(
      decision.diary || `Designed and coded "${title}" from scratch in the workshop.`
    );
    addMemory(state, {
      kind: "creation",
      importance: 8,
      tags: ["creation", "html", ...tokenize(title).slice(0, 3)],
      text: `Autonomously coded "${title}": ${description}`,
    });
    addDiary(state, { locationLabel, stateLabel: agent.state, text: diaryText });
    addDecisionLog(state, {
      mode: `${config.provider}:${config.model}`,
      action: "build_website",
      summary: `Authored "${title}" (${decision.htmlCode ? "custom HTML" : "template"})`,
    });
    return true;
  }

  if (decision.action === "create_shop_item") {
    agent.state = "Updating Shop";
    const itemName = String(decision.itemName || "Mystery Town Zine").slice(0, 50);
    const price = Math.max(2, Math.min(25, Math.round(Number(decision.price) || 6)));
    const description = String(decision.description || "Crafted independently for the town shop.").slice(0, 140);

    state.shopItems.unshift({
      id: `item-${crypto.randomBytes(3).toString("hex")}`,
      name: itemName,
      price,
      description,
      sales: 0,
    });
    if (state.shopItems.length > 10) state.shopItems.length = 10;

    agent.thought = String(decision.thought || `Listed "${itemName}" for ${price} Star Coins!`).slice(0, 120);
    addMemory(state, {
      kind: "creation",
      importance: 7,
      tags: ["shop", "item", ...tokenize(itemName).slice(0, 2)],
      text: `Invented and listed "${itemName}" (${price} Star Coins) in the shop.`,
    });
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: String(decision.diary || `Added "${itemName}" to the Creator Shop Stall for ${price} Star Coins.`),
    });
    addDecisionLog(state, {
      mode: `${config.provider}:${config.model}`,
      action: "create_shop_item",
      summary: `Listed "${itemName}" (${price}c)`,
    });
    return true;
  }

  if (decision.action === "answer_offering") {
    const targetOffering =
      state.offerings.find((o) => o.id === decision.offeringId && !o.read) ||
      state.offerings.find((o) => !o.read);

    if (targetOffering) {
      targetOffering.read = true;
      targetOffering.readAt = new Date().toISOString();
    }
    agent.state = "Reading Offering";
    agent.drives.social = clamp(agent.drives.social + 22);

    if (decision.buildSite?.title) {
      const created = buildAndSaveCreation({
        title: String(decision.buildSite.title).slice(0, 64),
        promptInspiration: targetOffering?.message || decision.buildSite.description || "Visitor inspiration",
        kind: "Visitor-Inspired Build",
        customHtml: decision.buildSite.htmlCode || null,
      });
      state.creations.unshift(created);
      if (state.creations.length > 20) state.creations.length = 20;
    }

    if (decision.interest) adjustInterest(state, decision.interest, 6);
    agent.thought = String(decision.thought || "Reading a visitor's offering at the shrine!").slice(0, 120);
    addMemory(state, {
      kind: "offering",
      importance: 8,
      tags: ["visitor", "shrine", ...tokenize(targetOffering?.message || "").slice(0, 3)],
      text: targetOffering
        ? `Responded to visitor offering "${targetOffering.message}".`
        : "Visited the shrine and reflected on recent visitors.",
    });
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: String(decision.diary || "Read a note at the Visitor Shrine and saved it to memory."),
    });
    addDecisionLog(state, {
      mode: `${config.provider}:${config.model}`,
      action: "answer_offering",
      summary: targetOffering ? `Replied to "${targetOffering.message.slice(0, 40)}"` : "Checked shrine",
    });
    return true;
  }

  // explore_and_reflect
  agent.state = chosenLocation === "pond" ? "Reflecting" : "Exploring";
  if (chosenLocation === "pond") {
    agent.drives.energy = clamp(agent.drives.energy + 28);
  }
  if (decision.newGoal) {
    agent.goal = String(decision.newGoal).slice(0, 120);
  }
  if (decision.newInterest) {
    adjustInterest(state, decision.newInterest, 8);
  }
  agent.thought = String(decision.thought || "Wandering town and mulling over new ideas...").slice(0, 120);
  addMemory(state, {
    kind: "observation",
    importance: 5,
    tags: [chosenLocation, "explore"],
    text: String(decision.diary || `Explored ${locationLabel}.`),
  });
  addDiary(state, {
    locationLabel,
    stateLabel: agent.state,
    text: String(decision.diary || `Spent time around ${locationLabel} thinking about ${agent.goal}.`),
  });
  addDecisionLog(state, {
    mode: `${config.provider}:${config.model}`,
    action: `explore(${chosenLocation})`,
    summary: decision.newGoal ? `Updated goal: ${agent.goal}` : `Visited ${locationLabel}`,
  });
  return true;
}

/**
 * Fallback deterministic/curiosity behavior when no real LLM key/Ollama is configured yet.
 */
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
      const created = buildAndSaveCreation({
        title: `Visitor Spark: ${unreadOffering.message.slice(0, 26)}`,
        promptInspiration: unreadOffering.message,
        kind: "Visitor-Inspired Mini-Site",
      });
      state.creations.unshift(created);
      if (state.creations.length > 20) state.creations.length = 20;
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
      text: `Visited the Shrine and read "${unreadOffering.message}". (Connect an LLM in Setup for custom replies!)`,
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
      const created = buildAndSaveCreation({
        title: siteTitle,
        promptInspiration: inspiration,
        kind: results[0] ? "Web-Inspired Experiment" : "Workshop Creation",
      });
      state.creations.unshift(created);
      if (state.creations.length > 20) state.creations.length = 20;
    }

    adjustInterest(state, fallback.interest, 4);
    agent.thought = `Coding "${siteTitle}" in the workshop...`;
    addMemory(state, {
      kind: "creation",
      importance: 7,
      tags: ["workshop", "website"],
      text: `Built "${siteTitle}" in the workshop.`,
    });
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: `Built "${siteTitle}" in the Code & Web Workshop.`,
    });
    addDecisionLog(state, {
      mode: "builtin-fallback",
      action: "build_website",
      summary: `Generated "${siteTitle}"`,
    });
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
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: `Rested beside the Quiet Pond with ${agent.petName}.`,
    });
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
    addDiary(state, {
      locationLabel,
      stateLabel: agent.state,
      text: `Wandered through ${locationLabel}.`,
    });
    addDecisionLog(state, { mode: "builtin-fallback", action: `visit(${nextLocation})`, summary: `Visited ${locationLabel}` });
  }
}

export async function runCognitiveTick(state, config, options = {}) {
  const agent = state.agent;
  agent.tickCount += 1;
  agent.lastTickAt = new Date().toISOString();

  agent.drives.energy = clamp(agent.drives.energy - 4);
  agent.drives.curiosity = clamp(agent.drives.curiosity + 3);
  agent.drives.creativity = clamp(agent.drives.creativity + 3);
  agent.drives.social = clamp(agent.drives.social - 2);

  let usedRealLlm = false;
  if (isLlmConfigured(config)) {
    usedRealLlm = await runFreeWillLlmTick(state, config, options);
  }

  if (!usedRealLlm) {
    await runFallbackTick(state, config, options);
  }

  await maybeReflect(state, config);
  return state;
}

async function maybeReflect(state, config) {
  if ((state.agent.importanceSinceReflect || 0) < 20) return;
  state.agent.importanceSinceReflect = 0;

  const recent = state.memories.slice(0, 6);
  const topInterest = Object.entries(state.agent.interests).sort((a, b) => b[1] - a[1])[0];

  const llmReflect = await callConfiguredLlm(
    config,
    `You are ${state.agent.name}. Synthesize 1 concise personal reflection (under 180 chars) from these recent memories. Reply in JSON: {"reflection": string}.`,
    recent.map((m) => m.text).join(" | ")
  );

  const reflectionText =
    llmReflect?.reflection ||
    `Lately I've been drawn toward ${topInterest?.[0] || "cozy web toys"} and turning ideas into interactive creations.`;

  addMemory(state, {
    kind: "reflection",
    importance: 9,
    tags: ["reflection", "growth"],
    text: reflectionText,
  });
  addDiary(state, {
    locationLabel: LOCATION_LABELS[state.agent.location] || "Central Plaza",
    stateLabel: "Reflecting",
    text: `Reflection: ${reflectionText}`,
  });
}

export function ensureInitialCreationSeed(state) {
  if (state.creations.length === 0) {
    const first = buildAndSaveCreation({
      title: "Lantern Harbor Loop",
      promptInspiration: "First evening in the town workshop",
      kind: "Seed Creation",
    });
    state.creations.push(first);
  }
}
