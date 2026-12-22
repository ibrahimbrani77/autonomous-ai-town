import { LandmarkId } from "../world/TownBuilder";

export interface AgentNeeds {
  fullness: number;
  energy: number;
  wonder: number;
  joy: number;
  calm: number;
}

export interface ThreadStep {
  at: string;
  text: string;
}

export interface LifeThread {
  id: string;
  kind: "making" | "looking_into" | "promise";
  title: string;
  by: string;
  startedAt: string;
  updatedAt: string;
  dueAt: string | null;
  status: "going" | "done" | "broken" | "dropped";
  versions: number;
  steps: ThreadStep[];
}

export interface TownWant {
  id: string;
  thing: string;
  why: string;
  status: "waiting" | "done" | "declined";
  askedAt: string;
  told: string | null;
  toldAt?: string;
}

export interface VisitorRecord {
  name: string;
  notes: number;
  liked: number;
  influence: number;
  firstAt: string;
  lastAt: string;
}

export interface Offering {
  id: string;
  name: string;
  message: string;
  createdAt: string;
  read: boolean;
  reply?: string;
  liked?: boolean;
}

export interface WorldDiaryEntry {
  id: string;
  timestamp: string;
  location: string;
  state: string;
  text: string;
  title?: string;
  kind?: string;
  likes?: number;
  because?: string | null;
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
  threadId?: string;
  format?: string;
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
    today?: { date: string; items: Array<{ text: string; done: boolean }> };
    starCoins: number;
    location: LandmarkId;
    state: string;
    thought: string;
    needs: AgentNeeds;
    mood?: string;
    question?: string;
    asleep?: boolean;
    latestChange?: { text: string; because: string | null; at: string } | null;
    moodHistory?: Array<{ t: string; v: number }>;
    selfModel?: { sections: Record<string, string>; revisions: Array<{ at: string; section: string; before: string; after: string }> };
  hobbies?: Record<string, { sessions: number; level: number; firstAt: string; lastAt?: string; notes: string[] }>;
    interests: Record<string, number>;
    tickCount: number;
    lastTickAt: string;
  };
  diary: WorldDiaryEntry[];
  memories: WorldMemoryEntry[];
  creations: WorldCreationItem[];
  decisionLog: DecisionLogEntry[];
  shopItems: WorldShopItem[];
  offerings?: Offering[];
  threads?: LifeThread[];
  wants?: TownWant[];
  visitors?: Record<string, VisitorRecord>;
  collections?: Record<string, string[]>;
  posts?: Array<{ id: string; text: string; link: string; status: string; createdAt: string; postUrl?: string; error?: string }>;
  gazette?: Array<{ date: string; headline: string; body: string; at: string }>;
  commissions?: Array<{ id: string; visitor: string; request: string; status: string; priceUsd: number; kiwiNote: string; paymentLink: string; url: string; createdAt: string }>;
  companions?: Array<{ id: string; name: string; species: string; personality: string; why: string; color: string; location: string; mood: string; bond: number; createdAt: string; talks: Array<{ at: string; kiwi: string; them: string }> }>;
  places?: Array<{ id: string; name: string; kind: string; note: string; why: string; by: string; slot: number; builtAt: string }>;
  products?: Array<{ id: string; title: string; description: string; priceUsd: number; basedOnTitle: string; basedOnUrl: string; why: string; status: "proposed" | "live" | "declined"; proposedAt: string; paymentLink: string; ownerNote: string }>;
  ideas?: Array<{ id: string; title: string; pitch: string; whoWouldPay: string; firstStep: string; at: string; status: string }>;
  town?: { time: string; isNight: boolean; tz: string; event?: string | null; season?: string } | null;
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
  emailAlerts?: boolean;
  brainHealth?: {
    status: "ok" | "error" | "resting";
    lastError: string;
    backoffUntil: string | null;
    lastOkAt: string;
  };
}
