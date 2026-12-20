export function isLlmConfigured(config) {
  if (!config || config.provider === "builtin") return false;
  if (config.provider === "ollama") return true;
  return Boolean(config.apiKey && config.apiKey.trim().length > 0);
}

/* ------------------------------------------------------------------ */
/* LLM adapters with visible errors and rate-limit backoff             */
/* ------------------------------------------------------------------ */

const llmHealth = { backoffUntil: 0, failures: 0, lastError: "", lastOkAt: "", lastModel: "" };
let geminiRanking = null;

export function getLlmHealth() {
  const resting = Date.now() < llmHealth.backoffUntil;
  return {
    status: resting ? "resting" : llmHealth.lastError ? "error" : "ok",
    lastError: llmHealth.lastError,
    backoffUntil: resting ? new Date(llmHealth.backoffUntil).toISOString() : null,
    lastOkAt: llmHealth.lastOkAt,
    lastModel: llmHealth.lastModel,
  };
}

class LlmError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.status = status;
  }
}

function parseJsonSafe(raw) {
  if (!raw || typeof raw !== "string") return null;
  try {
    return JSON.parse(raw);
  } catch {
    const match = raw.match(/\{[\s\S]*\}/);
    if (!match) return null;
    try {
      return JSON.parse(match[0]);
    } catch {
      return null;
    }
  }
}

const GEMINI_BASE = (process.env.GEMINI_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/$/, "");

/**
 * Ranks the general-purpose Gemini Flash models this key can call, best first.
 * Prefers newer, stable over preview, and full Flash over Flash-Lite.
 */
export async function rankGeminiModels(apiKey, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`${GEMINI_BASE}/models?pageSize=200`, {
      headers: { "x-goog-api-key": apiKey },
    });
    if (!res.ok) return [];
    const data = await res.json();
    const score = (name) => {
      const [, major, minor] = name.match(/^gemini-(\d+)\.?(\d*)/) || [];
      return (
        Number(major) * 1000 +
        Number(minor || 0) * 10 -
        (name.includes("lite") ? 3 : 0) -
        (name.includes("preview") ? 15 : 0)
      );
    };
    const names = (data.models || [])
      .filter((m) => (m.supportedGenerationMethods || []).includes("generateContent"))
      .map((m) => String(m.name || "").replace(/^models\//, ""))
      .filter((n) => /^gemini-\d+(\.\d+)?-flash/.test(n) && !/(image|tts|audio|live|exp|embedding)/.test(n))
      .sort((a, b) => score(b) - score(a));
    return names;
  } catch {
    return [];
  }
}

export async function resolveGeminiModel(apiKey, fetchImpl = fetch) {
  return (await rankGeminiModels(apiKey, fetchImpl))[0] || null;
}

async function failFromResponse(provider, res) {
  // Log the provider's body on the server only; it can echo partial keys.
  const body = await res.text().catch(() => "");
  console.error(`[brain] ${provider} HTTP ${res.status}: ${body.slice(0, 400)}`);
  const hint =
    res.status === 429
      ? "rate limit / quota reached"
      : res.status === 401 || res.status === 403
        ? "API key rejected"
        : res.status === 400 || res.status === 404
          ? "bad request (check model name)"
          : "provider error";
  throw new LlmError(`${provider} HTTP ${res.status}: ${hint}`, res.status);
}

/**
 * Returns { ok: true, data } or { ok: false, error }. Never throws.
 * opts.json (default true): parse a JSON object; false returns the raw text (e.g. HTML).
 */
export async function callConfiguredLlm(config, systemPrompt, userPrompt, opts = {}) {
  const json = opts.json !== false;
  const timeoutMs = opts.timeoutMs || 75000;
  if (!isLlmConfigured(config)) return { ok: false, error: "not-configured" };
  if (Date.now() < llmHealth.backoffUntil) return { ok: false, error: "backoff" };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    let text = "";
    if (config.provider === "ollama") {
      const res = await fetch(`${config.ollamaUrl.replace(/\/$/, "")}/api/generate`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model: config.model || "llama3.2",
          prompt: `${systemPrompt}\n\n${userPrompt}`,
          ...(json ? { format: "json" } : {}),
          stream: false,
        }),
      });
      if (!res.ok) await failFromResponse("ollama", res);
      text = (await res.json()).response;
    } else if (config.provider === "gemini") {
      // Each attempt gets its own timeout so a fallback model still has time to answer.
      const attempt = async (model) => {
        const ctl = new AbortController();
        const t = setTimeout(() => ctl.abort(), timeoutMs);
        try {
          return await fetch(`${GEMINI_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
            method: "POST",
            signal: ctl.signal,
            headers: { "Content-Type": "application/json", "x-goog-api-key": config.apiKey },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: systemPrompt }] },
              contents: [{ role: "user", parts: [{ text: userPrompt }] }],
              generationConfig: { responseMimeType: json ? "application/json" : "text/plain", temperature: 1.0 },
            }),
          });
        } finally {
          clearTimeout(t);
        }
      };
      const ranked = async () => {
        if (!geminiRanking) geminiRanking = await rankGeminiModels(config.apiKey);
        return geminiRanking;
      };

      let model = config.model || "gemini-2.5-flash";
      let res = null;
      let lastError = null;
      const tried = new Set();
      for (let i = 0; i < 3; i += 1) {
        tried.add(model);
        try {
          res = await attempt(model);
          lastError = null;
        } catch (err) {
          res = null;
          lastError = err;
        }
        if (res?.ok) break;
        const status = res?.status;
        // 404: model retired -> switch permanently. 503/timeout: overloaded -> try the next model this time.
        if (status !== 404 && status !== 503 && res) break;
        const next = (await ranked()).find((m) => !tried.has(m));
        if (!next) break;
        if (status === 404) {
          console.log(`[brain] gemini model "${model}" unavailable; switching to "${next}"`);
          config.model = next;
        } else {
          console.log(`[brain] gemini model "${model}" overloaded (${status || "timeout"}); trying "${next}"`);
        }
        model = next;
      }
      if (!res) throw lastError;
      if (!res.ok) await failFromResponse("gemini", res);
      llmHealth.lastModel = model;
      const data = await res.json();
      text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || "").join("");
    } else if (config.provider === "openai") {
      const base = (config.openaiBaseUrl || "https://api.openai.com/v1").replace(/\/$/, "");
      const res = await fetch(`${base}/chat/completions`, {
        method: "POST",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model: config.model || "gpt-4o-mini",
          ...(json ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
        }),
      });
      if (!res.ok) await failFromResponse("openai", res);
      text = (await res.json())?.choices?.[0]?.message?.content;
    }

    const data = json ? parseJsonSafe(text) : String(text || "");
    if (!data) throw new LlmError(json ? "model replied with non-JSON output" : "model replied with empty output");
    llmHealth.failures = 0;
    llmHealth.lastError = "";
    llmHealth.lastOkAt = new Date().toISOString();
    return { ok: true, data };
  } catch (err) {
    const timedOut = err?.name === "AbortError";
    const status = err?.status || 0;
    const message = timedOut ? "LLM request timed out" : String(err?.message || err).slice(0, 160);
    llmHealth.lastError = message;
    const networkError = !(err instanceof LlmError);
    if (timedOut || networkError || status === 429 || status >= 500) {
      llmHealth.failures += 1;
      const waitMs = Math.min(15 * 60000, 30000 * 2 ** (llmHealth.failures - 1));
      llmHealth.backoffUntil = Date.now() + waitMs;
    } else if (status === 401 || status === 403) {
      // A bad key will not fix itself; stop hammering for a while.
      llmHealth.backoffUntil = Date.now() + 10 * 60000;
    }
    return { ok: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}

