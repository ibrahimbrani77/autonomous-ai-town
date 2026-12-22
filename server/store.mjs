import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { persistState } from "./persist.mjs";

export const DATA_DIR = path.resolve(process.cwd(), "data");
export const CREATIONS_DIR = path.join(DATA_DIR, "creations");
export const STATE_FILE = path.join(DATA_DIR, "world-state.json");
const CONFIG_FILE = path.join(DATA_DIR, "brain-config.json");

export function ensureDataDirs() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(CREATIONS_DIR, { recursive: true });
}

export function createDefaultState() {
  const now = new Date().toISOString();
  return {
    agent: {
      name: "Kiwi",
      petName: "Mochi",
      goal: "Find out what I'm good at, and make one thing a stranger would come back for",
      plan: "",
      starCoins: 100,
      purseTopUp: 1,
      location: "plaza",
      state: "Exploring",
      thought: "Waking up in town — checking memories and planning today's little projects.",
      needs: { fullness: 70, energy: 86, wonder: 74, joy: 68, calm: 64 },
      mood: "content",
      question: "Would the midnight train feel different if I paid for the ticket myself?",
      latestChange: null,
      asleep: false,
      lastDreamDate: "",
      moodHistory: [],
      interests: {
        "Generative Shaders": 78,
        "Miniature Trains": 64,
        "Ambient Synths": 71,
        "Cozy Web Toys": 83,
      },
      importanceSinceReflect: 0,
      tickCount: 0,
      lastTickAt: now,
    },
    diary: [
      {
        id: crypto.randomUUID(),
        timestamp: now,
        location: "Central Plaza",
        state: "Exploring",
        text: "Settled into the town square under the lanterns. Ready to browse ideas, craft mini-sites, and read visitor notes.",
      },
    ],
    memories: [
      {
        id: crypto.randomUUID(),
        timestamp: now,
        kind: "reflection",
        importance: 8,
        tags: ["identity", "town", "goal"],
        text: "I live in a quiet 3D town where I build tiny websites, compose ambient chimes, and save Star Coins toward a midnight train ticket.",
      },
      {
        id: crypto.randomUUID(),
        timestamp: now,
        kind: "observation",
        importance: 6,
        tags: ["pet", "mochi"],
        text: "My little cat companion Mochi loves wandering beside me between the workshop and the pond.",
      },
    ],
    offerings: [],
    creations: [],
    decisionLog: [],
    threads: [],
    wants: [],
    visitors: {},
    collections: {},
    town: null,
    shopItems: [
      {
        id: "sketchbook-01",
        name: "Tiny Town Sketchbook #01",
        price: 5,
        description: "Procedural starlight sketches and town field notes.",
        sales: 1,
      },
      {
        id: "shrine-shaders",
        name: "Glowing Shrine Shaders",
        price: 8,
        description: "Twilight bloom and pond ripple presets crafted in the workshop.",
        sales: 0,
      },
      {
        id: "train-ticket",
        name: "Midnight Railway Pass",
        price: 12,
        description: "A collectible ticket funding the companion's train simulator dream.",
        sales: 0,
      },
    ],
  };
}

export function loadWorldState() {
  ensureDataDirs();
  if (!fs.existsSync(STATE_FILE)) {
    const initial = migrateState(createDefaultState());
    saveWorldState(initial);
    return initial;
  }
  // Never replace a world we can't read with a blank one: keep the file and stop.
  // (On Render a failed start leaves the previous version running.)
  const raw = fs.readFileSync(STATE_FILE, "utf8");
  try {
    return migrateState(JSON.parse(raw));
  } catch (err) {
    fs.writeFileSync(`${STATE_FILE}.unreadable-${Date.now()}`, raw, "utf8");
    throw new Error(`Kiwi's saved world could not be loaded, so nothing was overwritten: ${err.message}`);
  }
}

/** Brings older saved worlds up to the current shape without losing anything. */
export function migrateState(st) {
  const a = st.agent;
  if (typeof a.plan !== "string") a.plan = "";
  if (!a.needs) {
    const d = a.drives || {};
    a.needs = { fullness: 70, energy: d.energy ?? 80, wonder: d.curiosity ?? 70, joy: 65, calm: 65 };
  }
  delete a.drives;
  a.mood ??= "content";
  a.question ??= "";
  a.latestChange ??= null;
  a.asleep ??= false;
  a.lastDreamDate ??= "";
  if (!Array.isArray(a.moodHistory)) a.moodHistory = [];
  if (!a.hobbies || typeof a.hobbies !== "object") a.hobbies = {};
  if (!a.selfModel || typeof a.selfModel !== "object") a.selfModel = { sections: {}, revisions: [] };
  // one-time: existing worlds get the new 100-coin starting purse
  if (!a.purseTopUp) {
    a.starCoins = Math.max(a.starCoins || 0, 100);
    a.purseTopUp = 1;
  }
  if (!Array.isArray(a.days)) a.days = [];
  // one-time tidy of what older versions left behind
  if (!a.tidied) {
    a.tidied = 1;
    const merged = {};
    for (const [k, v] of Object.entries(a.interests || {})) {
      const twin = Object.keys(merged).find((m) => m.toLowerCase() === k.toLowerCase());
      merged[twin || k] = Math.max(merged[twin] || 0, v);
    }
    a.interests = merged;
    for (const t of st.threads || []) t.title = String(t.title || "Untitled").replace(/\s+v\d+$/i, "");
    // notes his backup mode marked as read without ever answering
    for (const o of st.offerings || []) if (o.read && !o.reply && o.name !== "Memory Check") o.read = false;
    for (const m of st.beingMessages || []) m.seen = true;
  }
  a.lastDigestDate ??= "";
  a.notifyCount ??= 0;
  for (const key of ["decisionLog", "threads", "wants", "ideas", "products", "places", "companions", "beingMessages", "commissions", "gazette", "posts", "offerings", "diary", "memories", "creations", "shopItems"]) {
    if (!Array.isArray(st[key])) st[key] = [];
  }
  if (!st.visitors || typeof st.visitors !== "object") st.visitors = {};
  if (!st.collections || typeof st.collections !== "object") st.collections = {};
  for (const o of st.offerings) o.name ??= "a visitor";
  for (const d of st.diary) {
    d.title ??= d.location || "Around town";
    d.kind ??= "place";
    d.likes ??= 0;
  }
  return st;
}

export function saveWorldState(state) {
  ensureDataDirs();
  const tmpFile = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmpFile, STATE_FILE);
  persistState(state);
}

export function getDefaultBrainConfig() {
  return {
    provider: process.env.AI_PROVIDER || "builtin",
    model: process.env.AI_MODEL || "llama3.2",
    ollamaUrl: process.env.OLLAMA_URL || "http://127.0.0.1:11434",
    apiKey: process.env.GEMINI_API_KEY || process.env.OPENAI_API_KEY || "",
    openaiBaseUrl: process.env.OPENAI_BASE_URL || "https://api.openai.com/v1",
    tickIntervalSeconds: Number(process.env.TICK_SECONDS || 14),
    maxStepsPerTick: Number(process.env.MAX_STEPS_PER_TICK || 4),
    allowWebBrowse: true,
    adminToken: process.env.ADMIN_TOKEN || "",
  };
}

export function loadBrainConfig() {
  ensureDataDirs();
  const defaults = getDefaultBrainConfig();
  if (!fs.existsSync(CONFIG_FILE)) {
    return defaults;
  }
  try {
    const saved = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    return { ...defaults, ...saved };
  } catch {
    return defaults;
  }
}

export function saveBrainConfig(nextConfig) {
  ensureDataDirs();
  const merged = { ...loadBrainConfig(), ...nextConfig };
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(merged, null, 2), "utf8");
  return merged;
}

export function sanitizePublicConfig(config) {
  return {
    provider: config.provider,
    model: config.model,
    ollamaUrl: config.ollamaUrl,
    openaiBaseUrl: config.openaiBaseUrl,
    tickIntervalSeconds: config.tickIntervalSeconds,
    maxStepsPerTick: config.maxStepsPerTick,
    allowWebBrowse: Boolean(config.allowWebBrowse),
    hasApiKey: Boolean(config.apiKey && config.apiKey.trim().length > 0),
    isLlmActive:
      config.provider === "ollama" ||
      ((config.provider === "gemini" || config.provider === "openai") &&
        Boolean(config.apiKey && config.apiKey.trim().length > 0)),
    requiresAdminToken: Boolean(config.adminToken && config.adminToken.trim().length > 0),
  };
}
