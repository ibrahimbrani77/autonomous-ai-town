/**
 * Durable memory for Kiwi via any Redis-compatible store (REDIS_URL).
 * The local data/ folder stays the working copy; this mirrors it so a fresh
 * container (new deploy, wake from sleep) restores Kiwi's world and creations.
 *
 * Keys: kiwi:state (JSON), kiwi:creations (hash filename -> html).
 * No REDIS_URL -> everything is a no-op and the app runs on local files only.
 */
import fs from "node:fs";
import path from "node:path";
import { createClient } from "redis";
import { linkedPages, pageFile } from "./util.mjs";

const STATE_KEY = "kiwi:state";
const BACKUP_KEY = "kiwi:state:backup";
const FILES_KEY = "kiwi:creations";
const DEBOUNCE_MS = 3000;

let client = null;
let pendingState = null;
let pagesDir = "";
let timer = null;
let lastError = "";
let lastSavedAt = "";

export function persistStatus() {
  return { enabled: Boolean(client?.isReady), lastSavedAt, lastError };
}

async function connect() {
  const url = process.env.REDIS_URL;
  if (!url) return null;
  const c = createClient({
    url,
    RESP: 2, // widest compatibility (Redis, Valkey, Upstash)
    maintNotifications: "disabled",
    socket: { connectTimeout: 8000, reconnectStrategy: (retries) => Math.min(retries * 500, 10000) },
  });
  c.on("error", (err) => {
    lastError = err.message;
  });
  // Never let a slow or unreachable store block the town from starting.
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error("connect timed out after 10s")), 10000);
  });
  try {
    await Promise.race([c.connect(), timeout]);
  } catch (err) {
    c.destroy();
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }
  return c;
}

/**
 * Call once at startup, before the state file is read.
 * Writes the saved state and creation pages back into the local data folder.
 */
export async function restoreFromStore({ stateFile, creationsDir }) {
  pagesDir = creationsDir;
  try {
    for (let i = 1; ; i += 1) {
      try {
        client = await connect();
        break;
      } catch (err) {
        if (i >= 4) throw err;
        console.warn(`[persist] connect attempt ${i} failed: ${err.message}`);
        await new Promise((r) => setTimeout(r, i * 2000));
      }
    }
  } catch (err) {
    lastError = err.message;
    console.warn(`[persist] could not connect, running on local files only: ${err.message}`);
    client = null;
    return false;
  }
  if (!client) return false;

  let raw = await client.get(STATE_KEY);
  if (raw && !readable(raw)) {
    console.error("[persist] saved world is unreadable; using the last good backup");
    raw = await client.get(BACKUP_KEY);
    if (!readable(raw)) throw new Error("saved world and backup are both unreadable; refusing to overwrite them");
  } else if (raw) {
    await client.set(BACKUP_KEY, raw); // last good copy from before this version touches it
  }
  if (!raw) {
    console.log("[persist] connected; no saved world yet, starting fresh");
    return false;
  }
  fs.mkdirSync(creationsDir, { recursive: true });
  fs.writeFileSync(stateFile, raw, "utf8");
  const files = await client.hGetAll(FILES_KEY);
  let count = 0;
  for (const [name, html] of Object.entries(files)) {
    if (!/^[a-z0-9-]+\.html$/.test(name)) continue; // only plain slugs, never paths
    fs.writeFileSync(path.join(creationsDir, name), html, "utf8");
    count += 1;
  }
  console.log(`[persist] restored Kiwi's world and ${count} creation pages`);
  return true;
}

function readable(raw) {
  try {
    return Boolean(JSON.parse(raw)?.agent);
  } catch {
    return false;
  }
}

/** Debounced: many saves per tick become one write a few seconds later. */
export function persistState(state) {
  if (!client) return;
  pendingState = state;
  if (timer) return;
  timer = setTimeout(flush, DEBOUNCE_MS);
}

async function flush() {
  timer = null;
  const state = pendingState;
  pendingState = null;
  if (!state || !client?.isReady) return;
  try {
    await client.set(STATE_KEY, JSON.stringify(state));
    // drop pages no longer listed, and put back any the store has lost
    const keep = new Set([...(state.creations || []).map(pageFile), ...linkedPages(state)]);
    const stored = new Set(await client.hKeys(FILES_KEY));
    const stale = [...stored].filter((name) => !keep.has(name));
    if (stale.length) await client.hDel(FILES_KEY, stale);
    for (const name of keep) {
      const file = path.join(pagesDir, name);
      if (/^[a-z0-9-]+\.html$/.test(name) && !stored.has(name) && fs.existsSync(file)) await client.hSet(FILES_KEY, name, fs.readFileSync(file, "utf8"));
    }
    lastSavedAt = new Date().toISOString();
    lastError = "";
  } catch (err) {
    lastError = err.message;
    console.warn(`[persist] save failed: ${err.message}`);
  }
}

export function persistCreation(filename, html) {
  if (!client?.isReady) return;
  client.hSet(FILES_KEY, filename, html).catch((err) => {
    lastError = err.message;
  });
}

/** Flush before the process exits (Render sends SIGTERM on deploy). */
export async function flushNow() {
  if (timer) {
    clearTimeout(timer);
    await flush();
  }
}
