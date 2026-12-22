/**
 * Owner email notifications via Resend (https://resend.com).
 * Env: RESEND_API_KEY, OWNER_EMAIL, optional NOTIFY_FROM (default: Resend's test sender,
 * which can only deliver to the email that owns the Resend account).
 * Plain-text only, throttled per kind and capped per day so Kiwi can never spam you.
 */

const RESEND_URL = process.env.RESEND_API_URL || "https://api.resend.com/emails";
const DAILY_CAP = Number(process.env.NOTIFY_DAILY_CAP) || 25;

// minimum minutes between two emails of the same kind
const MIN_GAP_MIN = {
  approval: 0, // needs the owner's decision: never dropped by throttling
  creation: 20,
  idea: 60,
  product: 30,
  world: 30,
  want: 60,
  promise: 30,
  sale: 10,
  brain: 360,
  digest: 600,
  message: 120,
};

const lastSent = new Map();
let day = "";
let sentToday = 0;

export function notifyConfigured() {
  return Boolean(process.env.RESEND_API_KEY && process.env.OWNER_EMAIL);
}

export function publicUrl(pathname = "") {
  const base = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || "").replace(/\/$/, "");
  return base ? `${base}${pathname}` : pathname;
}

/** Fire-and-forget. Returns true if an email was handed to Resend. */
export async function notifyOwner(kind, subject, text, attachments) {
  if (!notifyConfigured()) return false;
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    sentToday = 0;
  }
  if (sentToday >= DAILY_CAP && kind !== "approval") return false;
  const gap = (MIN_GAP_MIN[kind] ?? 30) * 60000;
  if (Date.now() - (lastSent.get(kind) || 0) < gap) return false;
  lastSent.set(kind, Date.now());
  sentToday += 1;

  try {
    const res = await fetch(RESEND_URL, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.NOTIFY_FROM || "Kiwi's Town <onboarding@resend.dev>",
        to: [process.env.OWNER_EMAIL],
        subject: `[Kiwi] ${String(subject).slice(0, 120)}`,
        text: `${text}\n\n— Kiwi's town${publicUrl() ? `\n${publicUrl("/")}` : ""}`,
        ...(attachments ? { attachments } : {}),
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      console.warn(`[notify] Resend HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return false;
    }
    return true;
  } catch (err) {
    console.warn(`[notify] failed: ${err.message}`);
    return false;
  }
}
