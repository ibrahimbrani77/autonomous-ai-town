import { LandmarkId } from "../world/TownBuilder";

export interface AgentDrives {
  energy: number;
  curiosity: number;
  creativity: number;
  social: number;
}

export interface WorldDiaryEntry {
  id: string;
  timestamp: string;
  location: string;
  state: string;
  text: string;
}

export interface WorldMemoryEntry {
  id: string;
  timestamp: string;
  kind: "observation" | "offering" | "creation" | "reflection";
  importance: number;
  tags: string[];
  text: string;
}

export interface WorldCreationItem {
  id: string;
  slug: string;
  title: string;
  kind: string;
  inspiration: string;
  url: string;
  createdAt: string;
}

export interface WorldShopItem {
  id: string;
  name: string;
  price: number;
  description: string;
  sales: number;
}

export interface DecisionLogEntry {
  id: string;
  timestamp: string;
  mode: string;
  action: string;
  summary: string;
  reasoning?: string;
}

export interface WorldState {
  agent: {
    name: string;
    petName: string;
    goal: string;
    plan?: string;
    starCoins: number;
    location: LandmarkId;
    state: string;
    thought: string;
    drives: AgentDrives;
    interests: Record<string, number>;
    tickCount: number;
    lastTickAt: string;
  };
  diary: WorldDiaryEntry[];
  memories: WorldMemoryEntry[];
  creations: WorldCreationItem[];
  decisionLog: DecisionLogEntry[];
  shopItems: WorldShopItem[];
}

export interface BrainConfigPublic {
  provider: "builtin" | "ollama" | "gemini" | "openai";
  model: string;
  ollamaUrl: string;
  openaiBaseUrl: string;
  tickIntervalSeconds: number;
  maxStepsPerTick?: number;
  allowWebBrowse: boolean;
  hasApiKey: boolean;
  isLlmActive: boolean;
  requiresAdminToken: boolean;
  brainHealth?: {
    status: "ok" | "error" | "resting";
    lastError: string;
    backoffUntil: string | null;
    lastOkAt: string;
  };
}
