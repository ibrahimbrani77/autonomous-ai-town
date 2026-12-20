/**
 * Posting Kiwi's owner-approved drafts to Bluesky. Credentials come only from the
 * environment (BLUESKY_HANDLE + BLUESKY_APP_PASSWORD, an app password the owner made).
 * Nothing is ever posted without an explicit owner approval of that exact post.
 */
const SERVICE = (process.env.BLUESKY_SERVICE || "https://bsky.social").replace(/\/$/, "");

export function socialConfigured() {
  return Boolean(process.env.BLUESKY_HANDLE && process.env.BLUESKY_APP_PASSWORD);
}

async function xrpc(method, body, token) {
  const res = await fetch(`${SERVICE}/xrpc/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Bluesky ${res.status}: ${String(data.message || data.error || "error").slice(0, 120)}`);
  return data;
}

/** Posts text (+ optional link, made clickable). Returns the post's web URL. */
export async function publishToBluesky(text, link) {
  if (!socialConfigured()) throw new Error("Bluesky isn't connected (BLUESKY_HANDLE / BLUESKY_APP_PASSWORD not set).");
  const session = await xrpc("com.atproto.server.createSession", { identifier: process.env.BLUESKY_HANDLE, password: process.env.BLUESKY_APP_PASSWORD });
  let full = String(text).trim();
  const facets = [];
  if (link) {
    const prefix = `${full}\n\n`;
    const byteStart = Buffer.byteLength(prefix, "utf8");
    full = `${prefix}${link}`;
    facets.push({ index: { byteStart, byteEnd: byteStart + Buffer.byteLength(link, "utf8") }, features: [{ $type: "app.bsky.richtext.facet#link", uri: link }] });
  }
  const record = { $type: "app.bsky.feed.post", text: full, createdAt: new Date().toISOString(), ...(facets.length ? { facets } : {}) };
  const out = await xrpc("com.atproto.repo.createRecord", { repo: session.did, collection: "app.bsky.feed.post", record }, session.accessJwt);
  const rkey = String(out.uri || "").split("/").pop();
  return `https://bsky.app/profile/${session.handle || process.env.BLUESKY_HANDLE}/post/${rkey}`;
}
