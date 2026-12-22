/* ------------------------------------------------------------------ */
/* Web access                                                          */
/* ------------------------------------------------------------------ */

async function fetchJson(url, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: "application/json", "User-Agent": "AutonomousAITown/1.0" },
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function searchWebForAgent(query, allowBrowse) {
  if (!allowBrowse) return [];
  const cleanQuery = String(query || "").trim().slice(0, 90);

  if (!cleanQuery) {
    const d = await fetchJson("https://en.wikipedia.org/api/rest_v1/page/random/summary");
    return d?.title ? [{ title: d.title, snippet: String(d.extract || "").slice(0, 260), source: "Wikipedia" }] : [];
  }

  const q = encodeURIComponent(cleanQuery);
  const [wData, hData] = await Promise.all([
    fetchJson(`https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${q}&srlimit=4&utf8=1&format=json`),
    fetchJson(`https://hn.algolia.com/api/v1/search?query=${q}&hitsPerPage=3`),
  ]);

  const results = [];
  for (const hit of wData?.query?.search || []) {
    results.push({
      title: hit.title,
      snippet: String(hit.snippet || "").replace(/<[^>]+>/g, "").slice(0, 240),
      source: "Wikipedia",
    });
  }
  for (const hit of hData?.hits || []) {
    if (hit.title) {
      results.push({
        title: hit.title,
        snippet: hit.url ? `Link: ${hit.url}` : "Hacker News discussion",
        source: "Hacker News",
      });
    }
  }
  return results.slice(0, 6);
}

export async function readWikipediaArticle(title, allowBrowse) {
  if (!allowBrowse) return null;
  const t = encodeURIComponent(String(title || "").trim().slice(0, 120));
  if (!t) return null;
  const data = await fetchJson(
    `https://en.wikipedia.org/w/api.php?action=query&prop=extracts&exintro=1&explaintext=1&redirects=1&format=json&titles=${t}`
  );
  const page = Object.values(data?.query?.pages || {})[0];
  if (!page || page.missing !== undefined || !page.extract) return null;
  return { title: page.title, text: String(page.extract).slice(0, 2200) };
}

/* ------------------------------------------------------------------ */
/* Open web: any public page, read-only                                */
/* ------------------------------------------------------------------ */
import dns from "node:dns/promises";
import net from "node:net";
import http from "node:http";
import https from "node:https";

const PRIVATE = new net.BlockList();
for (const [ip, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["224.0.0.0", 3]]) PRIVATE.addSubnet(ip, bits, "ipv4");
// loopback, local, multicast, and the ranges that wrap an IPv4 address (NAT64, 6to4, Teredo); mapped addresses use the IPv4 rules above
for (const [ip, bits] of [["::", 96], ["64:ff9b::", 16], ["2001::", 32], ["2002::", 16], ["fc00::", 7], ["fe80::", 9], ["ff00::", 8]]) PRIVATE.addSubnet(ip, bits, "ipv6");

/** True for loopback, private, link-local (cloud metadata), CGNAT and other non-public ranges. */
export function isPrivateAddress(ip) {
  const family = net.isIP(ip);
  return !family || PRIVATE.check(ip, family === 6 ? "ipv6" : "ipv4");
}

/** GET one URL. The address is checked again at connection time, so DNS can't change its answer in between. */
function getPublic(u) {
  return new Promise((resolve, reject) => {
    const req = (u.protocol === "https:" ? https : http).get(u, {
      signal: AbortSignal.timeout(12000),
      headers: { "User-Agent": "KiwiTownBot/1.0 (a small AI bird reading the web)", Accept: "text/html,text/plain;q=0.9", "Accept-Encoding": "identity" },
      lookup: (host, opts, cb) =>
        dns.lookup(host, { all: true }).then((addrs) => {
          if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) return cb(new Error("That address is private."));
          return opts.all ? cb(null, addrs) : cb(null, addrs[0].address, addrs[0].family);
        }, cb),
    }, resolve);
    req.on("error", reject);
  });
}

async function assertPublicUrl(raw) {
  let u;
  try { u = new URL(raw); } catch { throw new Error("That isn't a valid web address."); }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Only http and https pages can be read.");
  if (u.username || u.password) throw new Error("Addresses with logins can't be read.");
  if (u.port && u.port !== "80" && u.port !== "443") throw new Error("Only standard web ports can be read.");
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(host)) throw new Error("That address is private.");
  const addrs = net.isIP(host) ? [host] : (await dns.lookup(host, { all: true }).catch(() => [])).map((x) => x.address);
  if (!addrs.length) throw new Error("That site couldn't be found.");
  if (addrs.some(isPrivateAddress)) throw new Error("That address is private.");
  return u;
}

function htmlToText(html) {
  return html
    .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();
}

/** Read one public page (GET only, redirects checked hop by hop). Returns {url,title,text,links} or throws. */
export async function readAnyPage(rawUrl) {
  let url = String(rawUrl || "").trim();
  for (let hop = 0; hop < 4; hop += 1) {
    const u = await assertPublicUrl(url);
    let res;
    try {
      res = await getPublic(u);
    } catch { throw new Error("The page didn't answer."); }
    if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
      res.destroy();
      url = new URL(res.headers.location, u).toString();
      continue;
    }
    try {
      if (res.statusCode !== 200) throw new Error(`The page answered ${res.statusCode}.`);
      const type = res.headers["content-type"] || "";
      if (!/text\/html|text\/plain|application\/xhtml/i.test(type)) throw new Error("That isn't a readable text page.");
      const chunks = [];
      let size = 0;
      try {
        for await (const chunk of res) {
          chunks.push(chunk);
          size += chunk.length;
          if (size >= 1_500_000) break;
        }
      } catch { if (!size) throw new Error("The page didn't answer."); }
      const html = Buffer.concat(chunks).toString("utf8");
      const title = (html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] || u.hostname).replace(/\s+/g, " ").trim().slice(0, 120);
      const links = [];
      for (const m of html.matchAll(/<a\s[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
        const text = htmlToText(m[2]).slice(0, 60);
        try {
          const href = new URL(m[1], u);
          if (text && /^https?:$/.test(href.protocol) && !links.some((l) => l.url === href.href)) links.push({ text, url: href.href });
        } catch {}
        if (links.length >= 15) break;
      }
      return { url: u.toString(), title, text: htmlToText(type.includes("plain") ? html.replace(/</g, "&lt;") : html).slice(0, 3500), links };
    } finally {
      res.destroy();
    }
  }
  throw new Error("Too many redirects.");
}

/** Optional real web search (Brave Search API) when BRAVE_API_KEY is set. */
export async function searchOpenWeb(query) {
  const key = process.env.BRAVE_API_KEY;
  if (!key) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`https://api.search.brave.com/res/v1/web/search?count=6&q=${encodeURIComponent(query)}`, {
      signal: controller.signal,
      headers: { Accept: "application/json", "X-Subscription-Token": key },
    });
    if (!res.ok) return null;
    const data = await res.json();
    return (data.web?.results || []).slice(0, 6).map((r) => ({ title: r.title, snippet: `${String(r.description || "").replace(/<[^>]+>/g, "").slice(0, 200)} — ${r.url}`, source: "Web" }));
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
