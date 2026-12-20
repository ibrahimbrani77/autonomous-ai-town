/**
 * Places Kiwi adds to the town. The server only assigns a numbered plot (0-7);
 * the 3D client owns the coordinates, so the model can never pick positions.
 */
import crypto from "node:crypto";

export const MAX_CUSTOM_PLACES = 8;
export const PLACE_KINDS = ["garden", "studio", "gallery", "bandstand", "observatory", "workshop", "shop", "cafe", "library", "home", "other"];
export const BUILD_COST = 30;

export function freePlot(state) {
  const used = new Set(state.places.map((p) => p.slot));
  for (let i = 0; i < MAX_CUSTOM_PLACES; i += 1) if (!used.has(i)) return i;
  return -1;
}

/** Returns the new place, or a string explaining why it can't be built. */
export function addPlace(state, { name, kind, note, why, by }) {
  const clean = String(name || "").trim().replace(/\s+/g, " ").slice(0, 40);
  if (!clean) return "It needs a name.";
  if (state.places.some((p) => p.name.toLowerCase() === clean.toLowerCase())) return `There's already a place called ${clean}.`;
  const slot = freePlot(state);
  if (slot < 0) return "The town has no free plots left.";
  const place = {
    id: `pl-${crypto.randomBytes(3).toString("hex")}`,
    name: clean,
    kind: PLACE_KINDS.includes(kind) ? kind : "other",
    note: String(note || "").slice(0, 160),
    why: String(why || "").slice(0, 240),
    by: by || "kiwi",
    slot,
    builtAt: new Date().toISOString(),
  };
  state.places.push(place);
  return place;
}
