/** One file with Kiwi's whole life: his world plus every page he made. */
import fs from "node:fs";
import path from "node:path";
import { CREATIONS_DIR, migrateState } from "./store.mjs";
import { linkedPages, pageFile } from "./util.mjs";

const PAGE = /^[a-z0-9-]+\.html$/;

export function makeBackup(state) {
  const pages = {};
  for (const name of new Set([...state.creations.map(pageFile), ...linkedPages(state)])) {
    const file = path.join(CREATIONS_DIR, name);
    if (PAGE.test(name) && fs.existsSync(file)) pages[name] = fs.readFileSync(file, "utf8");
  }
  return { kiwiBackup: 1, at: new Date().toISOString(), state, pages };
}

/** Checks a backup, writes its pages and returns the world. Throws if it isn't one. */
export function readBackup(data) {
  if (data?.kiwiBackup !== 1 || !data.state?.agent?.name || !Array.isArray(data.state.memories)) throw new Error("That isn't a Kiwi backup file.");
  const state = migrateState(data.state);
  for (const [name, html] of Object.entries(data.pages || {})) {
    if (PAGE.test(name) && typeof html === "string") fs.writeFileSync(path.join(CREATIONS_DIR, name), html, "utf8");
  }
  return state;
}
