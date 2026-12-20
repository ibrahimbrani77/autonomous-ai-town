/**
 * Owner approvals: Kiwi proposes, the owner decides.
 * - Review links in emails carry an HMAC token (keyed on ADMIN_TOKEN) bound to kind + id + expiry.
 * - GET only shows a confirm page; deciding needs a POST (mail scanners prefetch GET links).
 * - Single use: once decided the item is no longer pending, so a reused link does nothing.
 * Kiwi never writes payment links. Only the owner pastes one, and only https is accepted.
 */
import crypto from "node:crypto";
import { notifyOwner, publicUrl } from "./notify.mjs";
import { addPlace } from "./places.mjs";

const LINK_TTL_MS = 7 * 24 * 3600000;
let ownerSecret = "";

export function setOwnerSecret(secret) {
  ownerSecret = String(secret || "").trim();
}

function sign(kind, id, exp) {
  return crypto.createHmac("sha256", ownerSecret).update(`${kind}:${id}:${exp}`).digest("base64url");
}

/** A review link for an email, or null if no ADMIN_TOKEN is configured. */
export function reviewLink(kind, id) {
  if (!ownerSecret) return null;
  const exp = Date.now() + LINK_TTL_MS;
  const q = new URLSearchParams({ k: kind, id, e: String(exp), t: sign(kind, id, exp) });
  return publicUrl(`/owner/review?${q}`);
}

export function verifyReview({ k, id, e, t }) {
  if (!ownerSecret) return "Approvals are locked: ADMIN_TOKEN is not set on the server.";
  const exp = Number(e);
  if (!k || !id || !exp || !t) return "This link is incomplete.";
  if (Date.now() > exp) return "This link has expired. Use the Setup tab instead.";
  const expected = Buffer.from(sign(k, id, exp));
  const got = Buffer.from(String(t));
  if (expected.length !== got.length || !crypto.timingSafeEqual(expected, got)) return "This link is not valid.";
  return null;
}

function cleanHttpsUrl(raw) {
  try {
    const u = new URL(String(raw || "").trim());
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}

export function findPending(state, kind, id) {
  if (kind === "product") return state.products.find((p) => p.id === id) || null;
  if (kind === "want") return state.wants.find((w) => w.id === id) || null;
  if (kind === "post") return (state.posts || []).find((p) => p.id === id) || null;
  if (kind === "commission" || kind === "commissionpaid") return (state.commissions || []).find((c) => c.id === id) || null;
  return null;
}

export function isPending(kind, item) {
  return (
    Boolean(item) &&
    ((kind === "product" && item.status === "proposed") ||
      (kind === "want" && item.status === "waiting") ||
      (kind === "commission" && item.status === "quoted") ||
      (kind === "post" && item.status === "draft") ||
      (kind === "commissionpaid" && item.status === "approved"))
  );
}

function diary(state, title, kind, text) {
  state.diary.unshift({
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    title,
    kind,
    location: "Around town",
    state: state.agent.state,
    text,
    likes: 0,
  });
  if (state.diary.length > 80) state.diary.length = 80;
}

function memory(state, importance, tags, text) {
  state.memories.unshift({ id: crypto.randomUUID(), timestamp: new Date().toISOString(), kind: "observation", importance, tags, text });
  if (state.memories.length > 100) state.memories.length = 100;
}

const joy = (state, d) => {
  state.agent.needs.joy = Math.max(0, Math.min(100, state.agent.needs.joy + d));
};

/** One decision path for everything Kiwi asks the owner for. Returns { ok, message }. */
export function decide(state, kind, id, decision, { paymentLink = "", note = "", build = false, text = "" } = {}) {
  const item = findPending(state, kind, id);
  if (!item) return { ok: false, message: "Not found." };
  if (!isPending(kind, item)) return { ok: false, message: "This was already decided." };
  const approve = decision === "approve";
  const ownerNote = String(note || "").trim().slice(0, 300);
  const now = new Date().toISOString();

  if (kind === "product") {
    if (approve) {
      const link = cleanHttpsUrl(paymentLink);
      if (!link) return { ok: false, message: "Approving needs your payment link (an https:// link from Stripe, Gumroad, Ko-fi…)." };
      Object.assign(item, { status: "live", paymentLink: link, ownerNote, decidedAt: now });
      joy(state, 15);
      state.agent.thought = `"${item.title}" is really for sale now!`;
      diary(state, "My owner said yes", "shop", `"${item.title}" is in my real shop now.${ownerNote ? ` They said: "${ownerNote}"` : ""}`);
      memory(state, 9, ["shop", "owner", "approved"], `My owner approved "${item.title}" for my real shop.${ownerNote ? ` Note: ${ownerNote}` : ""}`);
    } else {
      Object.assign(item, { status: "declined", ownerNote, decidedAt: now });
      joy(state, -3);
      diary(state, "Not this one", "shop", `My owner passed on "${item.title}".${ownerNote ? ` They said: "${ownerNote}"` : ""}`);
      memory(state, 7, ["shop", "owner", "declined"], `My owner declined "${item.title}".${ownerNote ? ` Reason: ${ownerNote}` : ""} I should learn from this.`);
    }
    return { ok: true, message: approve ? "Approved. It's live in Kiwi's shop." : "Declined. Kiwi will learn from it." };
  }

  if (kind === "post") {
    if (approve) {
      const edited = String(text || "").trim().slice(0, 260);
      Object.assign(item, { status: "approved", text: edited || item.text, ownerNote, decidedAt: now });
      diary(state, "My post was approved", "shop", `My owner OK'd my post: "${item.text.slice(0, 120)}"`);
    } else {
      Object.assign(item, { status: "declined", ownerNote, decidedAt: now });
      memory(state, 6, ["social", "declined"], `My owner didn't post my draft "${item.text.slice(0, 80)}".${ownerNote ? ` Reason: ${ownerNote}` : ""}`);
    }
    return { ok: true, message: approve ? "Approved." : "Declined." };
  }

  if (kind === "commission") {
    if (approve) {
      const link = cleanHttpsUrl(paymentLink);
      if (!link) return { ok: false, message: "Approving needs your payment link for this commission (an https:// link)." };
      Object.assign(item, { status: "approved", paymentLink: link, ownerNote, decidedAt: now });
      diary(state, "A commission is on", "shop", `My owner approved ${item.visitor}'s commission ("${item.request.slice(0, 80)}") at $${item.priceUsd}. Waiting for them to pay.`);
      const paid = reviewLink("commissionpaid", item.id);
      notifyOwner("product", `Mark paid: ${item.visitor}'s commission`, `When ${item.visitor} has paid $${item.priceUsd} through your link, confirm it here and Kiwi will start making it:\n${paid || "(use the Setup tab)"}\n\nKiwi never sees payments; only your confirmation counts.`);
    } else {
      Object.assign(item, { status: "declined", ownerNote, decidedAt: now });
      diary(state, "Commission declined", "shop", `My owner passed on ${item.visitor}'s commission.${ownerNote ? ` "${ownerNote}"` : ""}`);
    }
    return { ok: true, message: approve ? "Approved. The visitor can now pay with your link; you'll get a 'mark paid' link." : "Declined." };
  }

  if (kind === "commissionpaid") {
    if (approve) {
      Object.assign(item, { status: "paid", paidAt: now });
      joy(state, 12);
      state.agent.thought = `${item.visitor} paid for their commission. Time to make it properly.`;
      diary(state, "Paid commission", "shop", `${item.visitor} paid for their commission: "${item.request.slice(0, 120)}". I need to make it.`);
      memory(state, 9, ["commission", "paid"], `${item.visitor} paid $${item.priceUsd} for a commission: ${item.request}. I must deliver it with deliver_commission.`);
    } else {
      Object.assign(item, { status: "cancelled", decidedAt: now });
      diary(state, "Commission cancelled", "shop", `${item.visitor}'s commission was cancelled.`);
    }
    return { ok: true, message: approve ? "Marked paid. Kiwi will make it." : "Cancelled." };
  }

  // wants
  if (approve) {
    const told = ownerNote || `${item.thing} is in the town now.`;
    Object.assign(item, { status: "done", told, toldAt: now });
    joy(state, 15);
    state.agent.thought = `They added ${item.thing}! I have to go see.`;
    diary(state, "A wish came true", "want", `I asked for ${item.thing}. I was told: "${told}"`);
    if (build) {
      const place = addPlace(state, { name: item.thing.replace(/^(a|an|the)\s+/i, ""), kind: "other", note: item.why, why: "I wished for it and my owner built it.", by: "owner" });
      if (typeof place !== "string") item.placeId = place.id;
    }
    memory(state, 8, ["want", "granted"], `My wish came true: ${item.thing}. I was told: ${told}`);
  } else {
    Object.assign(item, { status: "declined", told: ownerNote || "Not right now.", toldAt: now });
    joy(state, -2);
    diary(state, "Not this time", "want", `I asked for ${item.thing}, but the answer was no.${ownerNote ? ` "${ownerNote}"` : ""}`);
    memory(state, 6, ["want", "declined"], `My wish for ${item.thing} was declined.${ownerNote ? ` ${ownerNote}` : ""}`);
  }
  return { ok: true, message: approve ? (item.placeId ? "Granted and built in the town." : "Granted.") : "Declined." };
}

const esc = (s) =>
  String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>${esc(title)}</title><style>
body{font-family:system-ui,sans-serif;background:#0f1420;color:#e2e8f0;max-width:560px;margin:40px auto;padding:0 20px;line-height:1.5}
.card{background:#161d2d;border:1px solid #2a3550;border-radius:14px;padding:20px 22px}
h1{font-size:20px;margin:0 0 4px}.muted{color:#94a3b8;font-size:14px}label{display:block;font-size:13px;color:#cbd5e1;margin:14px 0 4px}
input,textarea{width:100%;box-sizing:border-box;background:#0f1420;border:1px solid #334155;color:#f8fafc;border-radius:8px;padding:9px 10px;font:inherit}
.row{display:flex;gap:10px;margin-top:18px}button{flex:1;padding:11px;border-radius:10px;border:1px solid #334155;font-weight:600;cursor:pointer;font:inherit}
.yes{background:#0e7490;color:#fff;border-color:#0e7490}.no{background:transparent;color:#fca5a5}</style></head><body>${body}</body></html>`;
}

export function reviewPage(state, q) {
  const bad = verifyReview(q);
  if (bad) return page("Kiwi · review", `<div class="card"><h1>Can't open this</h1><p class="muted">${esc(bad)}</p></div>`);
  const item = findPending(state, q.k, q.id);
  if (!isPending(q.k, item)) return page("Kiwi · review", `<div class="card"><h1>Already decided</h1><p class="muted">Nothing left to do here.</p></div>`);
  const hidden = ["k", "id", "e", "t"].map((n) => `<input type="hidden" name="${n}" value="${esc(q[n])}">`).join("");
  const commissionDetails =
    q.k === "post"
      ? `<h1>Kiwi wants to post this</h1><p class="muted">On your Bluesky account${item.link ? ` · links to ${esc(item.link)}` : ""}</p>
         <label for="tx">Post text (you can edit it)</label><textarea id="tx" name="text" rows="4" maxlength="260">${esc(item.text)}</textarea>`
      : q.k === "commission"
      ? `<h1>Commission from ${esc(item.visitor)}</h1><p class="muted">Kiwi quoted $${esc(item.priceUsd)}</p><p>"${esc(item.request)}"</p>${item.kiwiNote ? `<p class="muted">Kiwi: ${esc(item.kiwiNote)}</p>` : ""}
         <label for="pl">Your payment link for this (required to approve)</label>
         <input id="pl" name="paymentLink" type="url" placeholder="https://buy.stripe.com/…">`
      : q.k === "commissionpaid"
        ? `<h1>Did ${esc(item.visitor)} pay?</h1><p class="muted">$${esc(item.priceUsd)} via your link · "${esc(item.request)}"</p><p>Approve only once you've seen the payment arrive. Kiwi then makes it.</p>`
        : null;
  const details = commissionDetails ||
    (q.k === "product"
      ? `<h1>${esc(item.title)}</h1><p class="muted">Kiwi wants to sell this · suggested price $${esc(item.priceUsd)}</p>
         <p>${esc(item.description)}</p>${item.why ? `<p class="muted">Why: ${esc(item.why)}</p>` : ""}
         ${item.basedOnUrl ? `<p><a style="color:#7dd3fc" href="${esc(publicUrl(item.basedOnUrl))}" target="_blank" rel="noopener noreferrer">See what it's based on</a></p>` : ""}
         <label for="pl">Your payment link (required to approve)</label>
         <input id="pl" name="paymentLink" type="url" placeholder="https://buy.stripe.com/… or Gumroad / Ko-fi link">`
      : `<h1>${esc(item.thing)}</h1><p class="muted">Kiwi wishes the town had this</p><p>${esc(item.why)}</p>
         <label style="display:flex;gap:8px;align-items:center"><input type="checkbox" name="build" value="1" checked style="width:auto"> Add it to the 3D town as a new place</label>`);
  return page(
    "Kiwi · review",
    `<form class="card" method="post" action="/owner/review">${hidden}${details}
     <label for="note">A note for Kiwi (optional)</label><textarea id="note" name="note" rows="2" maxlength="300"></textarea>
     <div class="row"><button class="yes" name="decision" value="approve">Approve</button><button class="no" name="decision" value="reject">Decline</button></div></form>`
  );
}

export function resultPage(message, ok) {
  return page("Kiwi · review", `<div class="card"><h1>${ok ? "Done" : "Not done"}</h1><p class="muted">${esc(message)}</p><p><a style="color:#7dd3fc" href="/">Back to the town</a></p></div>`);
}
