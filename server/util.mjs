/** Small helpers shared by everything that writes to Kiwi's world. */
import crypto from "node:crypto";

export const MAX_MEMORIES = 600;
export const MAX_DIARY = 200;
const MAX_PAGES = 60;
const MAX_VERSIONS_KEPT = 3;
const MAX_VISITOR_SKETCHES = 4;

/** Object keys that come from people or the model must never reach Object.prototype. */
export function safeKey(raw) {
  const k = String(raw || "").trim();
  return k in Object.prototype ? `${k.replace(/_/g, "")}.` : k;
}

export function addMemory(state, { kind = "observation", importance = 5, tags = [], text }) {
  const entry = { id: crypto.randomUUID(), timestamp: new Date().toISOString(), kind, importance: Math.max(1, Math.min(10, Math.round(Number(importance) || 5))), tags, text };
  state.memories.unshift(entry);
  while (state.memories.length > MAX_MEMORIES) {
    // forget the least important of the older half, not simply the oldest
    const older = state.memories.slice(MAX_MEMORIES / 2);
    const forget = older.reduce((lo, m) => ((m.importance || 5) <= (lo.importance || 5) ? m : lo), older[0]);
    state.memories.splice(state.memories.indexOf(forget), 1);
  }
  state.agent.importanceSinceReflect = (state.agent.importanceSinceReflect || 0) + entry.importance;
  return entry;
}

export function pushDiary(state, { title, kind, text, location = "Around town", because = null }) {
  const entry = { id: crypto.randomUUID(), timestamp: new Date().toISOString(), title, kind, location, state: state.agent.state, text: String(text || "").slice(0, 700), likes: 0, because };
  state.diary.unshift(entry);
  if (state.diary.length > MAX_DIARY) state.diary.length = MAX_DIARY;
  return entry;
}

/** Pages someone paid for, or that a product or post links to. These are never removed. */
export function linkedPages(state) {
  const urls = [
    ...(state.commissions || []).map((c) => c.url),
    ...(state.products || []).map((p) => p.basedOnUrl),
    ...(state.posts || []).filter((p) => p.status !== "declined").map((p) => p.link),
  ];
  return new Set(urls.filter(Boolean).map((u) => String(u).split("/").pop()));
}

export function pageFile(creation) {
  return String(creation?.url || "").split("/").pop();
}

/** Adds a page, then trims old versions and visitor sketches without touching linked pages. */
export function pushCreation(state, created) {
  state.creations.unshift(created);
  const linked = linkedPages(state);
  const versions = new Map();
  let sketches = 0;
  let kept = 0;
  state.creations = state.creations.filter((c) => {
    if (c.kind === "Commission" || linked.has(pageFile(c))) return true;
    if (/^Visitor sketch/.test(c.kind)) return ++sketches <= MAX_VISITOR_SKETCHES;
    const n = (versions.get(c.threadId || c.id) || 0) + 1;
    versions.set(c.threadId || c.id, n);
    return n <= MAX_VERSIONS_KEPT && ++kept <= MAX_PAGES;
  });
}

/** What browsers receive: the whole world minus the long tail of history. */
export function publicState(state) {
  return { ...state, memoryCount: state.memories.length, memories: state.memories.slice(0, 40), diary: state.diary.slice(0, 80) };
}
