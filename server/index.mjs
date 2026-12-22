import http from "node:http";
import { notifyOwner, notifyConfigured, publicUrl } from "./notify.mjs";
import { publishToBluesky, socialConfigured } from "./social.mjs";
import { fixDoubleScale } from "./pagecheck.mjs";
import { flushNow, persistStatus, restoreFromStore } from "./persist.mjs";
import { decide, resultPage, reviewLink, reviewPage, setOwnerSecret, verifyReview } from "./owner.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import {
  CREATIONS_DIR,
  STATE_FILE,
  loadBrainConfig,
  loadWorldState,
  sanitizePublicConfig,
  saveBrainConfig,
  saveWorldState,
} from "./store.mjs";
import { ensureInitialCreationSeed, getLlmHealth, runCognitiveTick } from "./brain.mjs";
import { buildAndSaveCreation, restoreRescuedPages } from "./creator.mjs";
import { addMemory, publicState, pushCreation, pushDiary, safeKey } from "./util.mjs";
import { makeBackup, readBackup } from "./backup.mjs";

const isPublicMode =
  process.argv.includes("--public") ||
  Boolean(process.env.RENDER || process.env.PORT_PUBLIC);
const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || (isPublicMode ? "0.0.0.0" : "127.0.0.1");
const DIST_DIR = path.resolve(process.cwd(), "dist");

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".wasm": "application/wasm",
  ".map": "application/json; charset=utf-8",
};

await restoreFromStore({ stateFile: STATE_FILE, creationsDir: CREATIONS_DIR });
let worldState = loadWorldState();
ensureInitialCreationSeed(worldState);
restoreRescuedPages(worldState);
saveWorldState(worldState);

let brainConfig = loadBrainConfig();
setOwnerSecret(brainConfig.adminToken);
let isTicking = false;
let tickTimer = null;
const sseClients = new Set();
const rateLimitMap = new Map();

function checkRateLimit(req, bucket, maxHits = 8, windowMs = 60000) {
  // Cloudflare (in front of Render) sets cf-connecting-ip itself; x-forwarded-for can be faked by the caller.
  const ip =
    (process.env.RENDER && String(req.headers["cf-connecting-ip"] || "").trim()) ||
    String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
    req.socket.remoteAddress ||
    "unknown";
  const key = `${ip}:${bucket}`;
  const now = Date.now();
  const hits = (rateLimitMap.get(key) || []).filter((ts) => now - ts < windowMs);
  if (hits.length >= maxHits) return false;
  hits.push(now);
  rateLimitMap.set(key, hits);
  return true;
}

setInterval(() => {
  const now = Date.now();
  for (const [key, hits] of rateLimitMap) if (now - hits[hits.length - 1] > 15 * 60000) rateLimitMap.delete(key);
}, 5 * 60000).unref();

function publicConfig() {
  return { ...sanitizePublicConfig(brainConfig), brainHealth: getLlmHealth(), emailAlerts: notifyConfigured(), social: socialConfigured(), webSearch: Boolean(process.env.BRAVE_API_KEY), memory: persistStatus(), uptime };
}

function broadcastState() {
  const payload = JSON.stringify({
    type: "state",
    state: publicState(worldState),
    config: publicConfig(),
  });
  for (const res of sseClients) {
    try {
      res.write(`data: ${payload}\n\n`);
    } catch {
      sseClients.delete(res);
    }
  }
}

async function triggerTick(options = {}) {
  if (isTicking) return worldState;
  isTicking = true;
  try {
    await runCognitiveTick(worldState, brainConfig, options, () => {
      saveWorldState(worldState);
      broadcastState();
    });
    saveWorldState(worldState);
    broadcastState();
  } finally {
    isTicking = false;
  }
  return worldState;
}

// Visitor-triggered ticks share one global cooldown so the public can't burn the LLM quota.
const VISITOR_TICK_COOLDOWN_MS = 30000;
let lastVisitorTickAt = 0;
function triggerVisitorTick(options = {}) {
  const now = Date.now();
  if (isTicking || now - lastVisitorTickAt < VISITOR_TICK_COOLDOWN_MS) return false;
  lastVisitorTickAt = now;
  void triggerTick(options);
  return true;
}

function scheduleLoop() {
  if (tickTimer) clearInterval(tickTimer);
  const seconds = Math.max(5, Math.min(300, Number(brainConfig.tickIntervalSeconds) || 14));
  tickTimer = setInterval(() => {
    void triggerTick();
  }, seconds * 1000);
}

function adminDenied(req) {
  const token = (brainConfig.adminToken || "").trim();
  if (!token) return isPublicMode ? "Locked: set the ADMIN_TOKEN env var on the server." : null;
  const provided = String(req.headers["x-admin-token"] || "");
  const a = Buffer.from(provided);
  const b = Buffer.from(token);
  return a.length === b.length && crypto.timingSafeEqual(a, b) ? null : "Invalid or missing admin token.";
}

const uptime = { bootedAt: new Date().toISOString(), pings: 0, lastPingAt: null, lastPinger: "" };

function sendJson(res, statusCode, body) {
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

function readRequestForm(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > 1024 * 16) reject(new Error("Payload too large"));
    });
    req.on("end", () => resolve(Object.fromEntries(new URLSearchParams(raw))));
    req.on("error", reject);
  });
}

function sendHtml(res, statusCode, html) {
  res.writeHead(statusCode, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
  });
  res.end(html);
}

function applyDecision(kind, id, decision, extra) {
  const result = decide(worldState, kind, id, decision, extra);
  if (result.ok && kind === "post" && decision === "approve") {
    const post = worldState.posts.find((p) => p.id === id);
    if (!socialConfigured()) {
      post.status = "approved-manual";
      result.message = "Approved. Bluesky isn't connected, so copy the text from the Setup tab and post it yourself.";
    } else {
      post.status = "posting";
      const page = worldState.creations.find((c) => c.url && post.link.endsWith(c.url));
      publishToBluesky(post.text, post.link, page?.title || "Kiwi's Gazette")
        .then((url) => Object.assign(post, { status: "posted", postUrl: url, postedAt: new Date().toISOString() }))
        .catch((e) => {
          Object.assign(post, { status: "failed", error: String(e.message).slice(0, 160) });
          return notifyOwner("approval", "Kiwi's post didn't go out", `You approved this, but Bluesky refused it:\n\n"${post.text}"\n\nReason: ${post.error}\n\nEdit it or try again:\n${reviewLink("post", post.id) || "(use the Setup tab)"}`);
        })
        .finally(() => { saveWorldState(worldState); broadcastState(); });
      result.message = "Approved. Posting to Bluesky now.";
    }
  }
  if (result.ok) {
    saveWorldState(worldState);
    broadcastState();
  }
  return result;
}

function readRequestJson(req, limit = 1024 * 64) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", (chunk) => {
      raw += chunk;
      if (raw.length > limit) {
        reject(new Error("Payload too large"));
      }
    });
    req.on("end", () => {
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new Error("Invalid JSON"));
      }
    });
    req.on("error", reject);
  });
}

function serveFileSafe(res, baseDir, relPath, isUserCreation = false) {
  const normalized = path.normalize(relPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const fullPath = path.join(baseDir, normalized);
  if (!fullPath.startsWith(baseDir) || !fs.existsSync(fullPath)) {
    return false;
  }
  const stat = fs.statSync(fullPath);
  if (!stat.isFile()) return false;

  const ext = path.extname(fullPath).toLowerCase();
  const headers = {
    "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
    "Cache-Control": ext === ".html" ? "no-cache" : "public, max-age=3600",
  };
  if (isUserCreation) {
    headers["Content-Security-Policy"] = "sandbox allow-scripts";
  }
  res.writeHead(200, headers);
  if (isUserCreation && /\.html$/i.test(fullPath)) res.end(fixDoubleScale(fs.readFileSync(fullPath, "utf8")));
  else fs.createReadStream(fullPath).pipe(res);
  return true;
}

const server = http.createServer((req, res) => {
  handleRequest(req, res).catch((err) => {
    console.error("[server] request failed:", err);
    if (!res.headersSent) sendJson(res, 500, { error: "Internal server error" });
    else res.end();
  });
});

async function handleRequest(req, res) {
  let url;
  let pathname;
  try {
    url = new URL(req.url || "/", "http://localhost");
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return sendJson(res, 400, { error: "Malformed URL" });
  }

  if (req.method === "GET" && pathname === "/api/health") {
    return sendJson(res, 200, {
      ok: true,
      tickCount: worldState.agent.tickCount,
      provider: brainConfig.provider,
    });
  }

  if (req.method === "GET" && pathname === "/api/state") {
    return sendJson(res, 200, {
      state: publicState(worldState),
      config: publicConfig(),
    });
  }

  if (req.method === "GET" && pathname === "/api/events") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      Connection: "keep-alive",
    });
    sseClients.add(res);
    res.write(
      `data: ${JSON.stringify({
        type: "state",
        state: publicState(worldState),
        config: publicConfig(),
      })}\n\n`
    );
    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        clearInterval(keepAlive);
      }
    }, 20000);
    req.on("close", () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
    return;
  }

  if (req.method === "POST" && pathname === "/api/commissions") {
    if (!checkRateLimit(req, "commissions", 3, 10 * 60000)) return sendJson(res, 429, { error: "Too many requests. Try again later." });
    try {
      const body = await readRequestJson(req);
      const request = String(body.request || "").trim().slice(0, 400);
      const visitor = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 24) || "a visitor";
      if (request.length < 8) return sendJson(res, 400, { error: "Describe what you'd like Kiwi to make." });
      const open = worldState.commissions.filter((c) => ["requested", "quoted", "approved", "paid"].includes(c.status)).length;
      if (open >= 6) return sendJson(res, 429, { error: "Kiwi has a full queue of commissions right now. Try again later." });
      worldState.commissions.unshift({ id: `cm-${crypto.randomBytes(3).toString("hex")}`, visitor, request, status: "requested", priceUsd: 0, kiwiNote: "", paymentLink: "", url: "", createdAt: new Date().toISOString() });
      worldState.commissions.splice(30);
      saveWorldState(worldState);
      broadcastState();
      return sendJson(res, 200, { ok: true });
    } catch {
      return sendJson(res, 400, { error: "Bad request." });
    }
  }

  if (req.method === "POST" && pathname === "/api/offerings") {
    if (!checkRateLimit(req, "offerings", 8, 60000)) {
      return sendJson(res, 429, { error: "Too many notes right now. Try again in a minute." });
    }
    try {
      const body = await readRequestJson(req);
      const message = String(body.message || "").trim().slice(0, 240);
      const name = String(body.name || "").trim().replace(/\s+/g, " ").slice(0, 24) || "a visitor";
      if (!message) return sendJson(res, 400, { error: "Write something first." });
      worldState.offerings.unshift({ id: crypto.randomUUID(), name, message, createdAt: new Date().toISOString(), read: false });
      if (worldState.offerings.length > 40) worldState.offerings.length = 40;
      const key = safeKey(name.toLowerCase());
      const v = (worldState.visitors[key] ||= { name, notes: 0, liked: 0, influence: 0, firstAt: new Date().toISOString() });
      v.notes += 1;
      v.lastAt = new Date().toISOString();
      saveWorldState(worldState);
      broadcastState();
      triggerVisitorTick({ forceLocation: "shrine" });
      return sendJson(res, 200, { state: publicState(worldState) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/interact/wave") {
    if (!checkRateLimit(req, "wave", 20, 60000)) return sendJson(res, 429, { error: "Slow down a moment!" });
    const a = worldState.agent;
    a.needs.joy = Math.min(100, a.needs.joy + 2);
    if (!a.asleep) a.thought = "Someone waved! Waved back with a wing.";
    saveWorldState(worldState);
    broadcastState();
    return sendJson(res, 200, { state: publicState(worldState) });
  }

  if (req.method === "POST" && pathname === "/api/diary/like") {
    if (!checkRateLimit(req, "like", 30, 60000)) return sendJson(res, 429, { error: "Easy there!" });
    try {
      const body = await readRequestJson(req);
      const entry = worldState.diary.find((d) => d.id === body.id);
      if (!entry) return sendJson(res, 404, { error: "Entry not found." });
      entry.likes = (entry.likes || 0) + 1;
      worldState.agent.needs.joy = Math.min(100, worldState.agent.needs.joy + 1);
      saveWorldState(worldState);
      broadcastState();
      return sendJson(res, 200, { likes: entry.likes });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if ((req.method === "GET" || req.method === "HEAD") && pathname === "/healthz") {
    const agent = String(req.headers["user-agent"] || "unknown").slice(0, 60);
    uptime.pings += 1;
    uptime.lastPingAt = new Date().toISOString();
    uptime.lastPinger = agent;
    console.log(`[healthz] ping #${uptime.pings} from ${agent}`);
    res.writeHead(200, { "Content-Type": "text/plain", "Cache-Control": "no-store" });
    return res.end("ok");
  }

  if (pathname === "/owner/review") {
    if (req.method === "GET") {
      return sendHtml(res, 200, reviewPage(worldState, Object.fromEntries(url.searchParams)));
    }
    if (req.method === "POST") {
      if (!checkRateLimit(req, "owner", 20, 60000)) return sendHtml(res, 429, resultPage("Too many tries. Wait a minute.", false));
      try {
        const form = await readRequestForm(req);
        const bad = verifyReview(form);
        if (bad) return sendHtml(res, 403, resultPage(bad, false));
        const result = applyDecision(form.k, form.id, form.decision, { paymentLink: form.paymentLink, note: form.note, build: form.build === "1", text: form.text });
        return sendHtml(res, result.ok ? 200 : 400, resultPage(result.message, result.ok));
      } catch (err) {
        return sendHtml(res, 400, resultPage(err.message, false));
      }
    }
  }

  if (req.method === "POST" && (pathname === "/api/owner/decide" || pathname === "/api/wants/grant")) {
    const denied = adminDenied(req);
    if (denied) return sendJson(res, 403, { error: denied });
    try {
      const body = await readRequestJson(req);
      const legacy = pathname === "/api/wants/grant";
      const result = applyDecision(legacy ? "want" : body.kind, body.id, legacy ? "approve" : body.decision, {
        paymentLink: body.paymentLink,
        note: body.message ?? body.note,
        build: body.build === true,
        text: body.text,
      });
      return sendJson(res, result.ok ? 200 : 400, result.ok ? { message: result.message } : { error: result.message });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (pathname === "/api/owner/backup" && (req.method === "GET" || req.method === "POST")) {
    if (!checkRateLimit(req, "backup", 10, 60000)) return sendJson(res, 429, { error: "Wait a minute." });
    const denied = adminDenied(req);
    if (denied) return sendJson(res, 403, { error: denied });
    if (req.method === "GET") return sendJson(res, 200, makeBackup(worldState));
    if (isTicking) return sendJson(res, 409, { error: "Kiwi is mid-thought. Try again in a minute." });
    try {
      worldState = readBackup(await readRequestJson(req, 8 * 1024 * 1024));
      saveWorldState(worldState);
      broadcastState();
      return sendJson(res, 200, { message: "Restored." });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/owner/gift") {
    const denied = adminDenied(req);
    if (denied) return sendJson(res, 403, { error: denied });
    try {
      const body = await readRequestJson(req);
      const coins = Math.max(0, Math.min(500, Math.round(Number(body.coins) || 0)));
      const message = String(body.message || "").trim().slice(0, 300);
      if (!coins && !message) return sendJson(res, 400, { error: "Give some coins or a message." });
      const a = worldState.agent;
      a.starCoins += coins;
      a.needs.joy = Math.min(100, a.needs.joy + (coins ? 10 : 5));
      a.thought = coins ? `My owner sent me ${coins} coins!` : "My owner left me a note.";
      const text = `${coins ? `My owner gave me ${coins} Star Coins.` : "My owner wrote to me."}${message ? ` "${message}"` : ""}`;
      pushDiary(worldState, { title: "A gift from my owner", kind: "gift", text });
      addMemory(worldState, { importance: 8, tags: ["owner", "gift"], text });
      saveWorldState(worldState);
      broadcastState();
      return sendJson(res, 200, { coins: a.starCoins });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/interact/think") {
    if (!checkRateLimit(req, "think", 10, 60000)) {
      return sendJson(res, 429, { error: "Please wait a few seconds between manual steps." });
    }
    const started = triggerVisitorTick();
    return sendJson(res, started ? 202 : 200, { state: publicState(worldState), started });
  }

  if (req.method === "POST" && pathname === "/api/creations") {
    if (!checkRateLimit(req, "creations", 6, 60000)) {
      return sendJson(res, 429, { error: "Too many build requests. Wait a minute." });
    }
    try {
      const body = await readRequestJson(req);
      const topic = String(body.topic || "Town Starlight Toy").trim().slice(0, 80);
      const created = buildAndSaveCreation({ title: topic, promptInspiration: `Asked for in the studio: ${topic}`, kind: "Visitor sketch (template)" });
      pushCreation(worldState, created);
      saveWorldState(worldState);
      broadcastState();
      return sendJson(res, 200, { creation: created, state: publicState(worldState) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/shop/buy") {
    if (!checkRateLimit(req, "shop", 15, 60000)) return sendJson(res, 429, { error: "Please wait a moment." });
    try {
      const body = await readRequestJson(req);
      const item = worldState.shopItems.find((i) => i.id === body.itemId);
      if (!item) return sendJson(res, 404, { error: "Shop item not found." });
      item.sales = (item.sales || 0) + 1;
      const a = worldState.agent;
      a.starCoins += item.price;
      a.needs.joy = Math.min(100, a.needs.joy + 6);
      pushDiary(worldState, { title: "Sold something", kind: "shop", location: "Creator Shop Stall", text: `Someone bought "${item.name}" (+${item.price} coins). Purse: ${a.starCoins}.` });
      addMemory(worldState, { importance: 6, tags: ["shop", "sale", "coins"], text: `A visitor bought "${item.name}" (+${item.price} coins).` });
      void notifyOwner("sale", `Someone bought "${item.name}"`, `A visitor bought "${item.name}" for ${item.price} Star Coins. Kiwi now has ${a.starCoins}.\nTotal sales of this item: ${item.sales}.`);
      saveWorldState(worldState);
      broadcastState();
      return sendJson(res, 200, { state: publicState(worldState) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "POST" && pathname === "/api/config") {
    const denied = adminDenied(req);
    if (denied) return sendJson(res, 403, { error: denied });
    try {
      const body = await readRequestJson(req);
      const allowedProviders = new Set(["builtin", "ollama", "gemini", "openai"]);
      const patch = {};
      if (allowedProviders.has(body.provider)) patch.provider = body.provider;
      if (typeof body.model === "string" && body.model.trim()) patch.model = body.model.trim();
      if (typeof body.ollamaUrl === "string" && body.ollamaUrl.trim()) {
        patch.ollamaUrl = body.ollamaUrl.trim();
      }
      if (typeof body.openaiBaseUrl === "string" && body.openaiBaseUrl.trim()) {
        patch.openaiBaseUrl = body.openaiBaseUrl.trim();
      }
      if (typeof body.apiKey === "string" && body.apiKey.trim()) {
        patch.apiKey = body.apiKey.trim();
      }
      if (typeof body.adminToken === "string") {
        patch.adminToken = body.adminToken.trim();
      }
      if (body.clearApiKey === true) {
        patch.apiKey = "";
      }
      if (typeof body.allowWebBrowse === "boolean") {
        patch.allowWebBrowse = body.allowWebBrowse;
      }
      if (typeof body.maxStepsPerTick === "number" && Number.isFinite(body.maxStepsPerTick)) {
        patch.maxStepsPerTick = Math.max(1, Math.min(8, Math.round(body.maxStepsPerTick)));
      }
      if (typeof body.tickIntervalSeconds === "number" && Number.isFinite(body.tickIntervalSeconds)) {
        patch.tickIntervalSeconds = Math.max(5, Math.min(300, Math.round(body.tickIntervalSeconds)));
      }

      brainConfig = saveBrainConfig(patch);
      setOwnerSecret(brainConfig.adminToken);
      scheduleLoop();
      broadcastState();
      return sendJson(res, 200, { config: publicConfig() });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === "GET" && (pathname === "/gazette" || pathname === "/gazette.rss")) {
    const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
    const items = worldState.gazette || [];
    const base = publicUrl("") || `http://${req.headers.host}`;
    if (pathname === "/gazette.rss") {
      const xml = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Kiwi's Gazette</title><link>${esc(base)}/gazette</link><description>Daily notes from a small AI bird's town.</description>${items
        .map((g) => `<item><title>${esc(g.headline)}</title><link>${esc(base)}/gazette#${esc(g.date)}</link><guid isPermaLink="false">kiwi-gazette-${esc(g.date)}</guid><pubDate>${new Date(g.at).toUTCString()}</pubDate><description>${esc(g.body)}</description></item>`)
        .join("")}</channel></rss>`;
      res.writeHead(200, { "Content-Type": "application/rss+xml; charset=utf-8", "Cache-Control": "max-age=600" });
      return res.end(xml);
    }
    const body = items.length
      ? items.map((g) => `<article id="${esc(g.date)}"><time>${esc(g.date)}</time><h2>${esc(g.headline)}</h2>${esc(g.body).split(/\n+/).map((p) => `<p>${p}</p>`).join("")}</article>`).join("")
      : "<p>The first issue comes out this evening.</p>";
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "max-age=300" });
    return res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Kiwi's Gazette</title><link rel="alternate" type="application/rss+xml" href="/gazette.rss"><style>body{font-family:Georgia,serif;background:#f6f1e7;color:#2b2620;max-width:640px;margin:40px auto;padding:0 20px;line-height:1.6}h1{font-size:34px;margin:0}h2{font-size:22px;margin:4px 0 8px}time{font:13px system-ui;color:#8a7f70}article{border-top:1px solid #d8cdb9;padding:20px 0}a{color:#7a4b1d}</style></head><body><h1>Kiwi's Gazette</h1><p><a href="/">Visit the town</a> · <a href="/gazette.rss">RSS</a></p>${body}</body></html>`);
  }

  if (req.method === "GET" && pathname.startsWith("/creations/")) {
    const rel = pathname.slice("/creations/".length);
    if (serveFileSafe(res, CREATIONS_DIR, rel, true)) return;
    res.writeHead(404);
    res.end("Creation not found");
    return;
  }

  if (fs.existsSync(DIST_DIR)) {
    const rel = pathname === "/" ? "index.html" : pathname.slice(1);
    if (serveFileSafe(res, DIST_DIR, rel)) return;
    if (serveFileSafe(res, DIST_DIR, "index.html")) return;
  }

  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Not found. Run `npm run build` first to build the frontend.");
}

scheduleLoop();
server.listen(PORT, HOST, () => {
  console.log(`Autonomous AI Town server running at http://${HOST}:${PORT}/`);
});

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.once(signal, async () => {
    try {
      saveWorldState(worldState);
      await flushNow();
    } finally {
      process.exit(0);
    }
  });
}
