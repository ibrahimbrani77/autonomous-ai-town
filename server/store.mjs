import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

export const DATA_DIR = path.resolve(process.cwd(), "data");
export const CREATIONS_DIR = path.join(DATA_DIR, "creations");
const STATE_FILE = path.join(DATA_DIR, "world-state.json");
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
      goal: "Save 30 Star Coins for a midnight railway ticket & build 5 tiny web toys",
      plan: "",
      starCoins: 8,
      location: "plaza",
      state: "Exploring",
      thought: "Waking up in town — checking memories and planning today's little projects.",
      drives: {
        energy: 86,
        curiosity: 74,
        creativity: 80,
        social: 62,
      },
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
    const initial = createDefaultState();
    saveWorldState(initial);
    return initial;
  }
  try {
    const raw = fs.readFileSync(STATE_FILE, "utf8");
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed.decisionLog)) parsed.decisionLog = [];
    if (typeof parsed.agent?.plan !== "string") parsed.agent.plan = "";
    return parsed;
  } catch {
    const fallback = createDefaultState();
    saveWorldState(fallback);
    return fallback;
  }
}

export function saveWorldState(state) {
  ensureDataDirs();
  const tmpFile = `${STATE_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(state, null, 2), "utf8");
  fs.renameSync(tmpFile, STATE_FILE);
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
