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

