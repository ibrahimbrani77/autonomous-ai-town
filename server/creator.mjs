import { fixDoubleScale } from "./pagecheck.mjs";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { CREATIONS_DIR, ensureDataDirs } from "./store.mjs";
import { persistCreation } from "./persist.mjs";
import { pageFile } from "./util.mjs";

const PALETTES = [
  { bg: "#070b16", accent: "#38bdf8", secondary: "#a855f7", label: "Moonlit Cyan" },
  { bg: "#0b101b", accent: "#34d399", secondary: "#fbbf24", label: "Firefly Meadow" },
  { bg: "#130b18", accent: "#fb7185", secondary: "#60a5fa", label: "Lantern Dusk" },
  { bg: "#091318", accent: "#2dd4bf", secondary: "#f97316", label: "Harbor Glow" },
];

function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function slugify(input) {
  const base = String(input)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 36);
  return `${base || "creation"}-${crypto.randomBytes(2).toString("hex")}`;
}

/**
 * Wraps or builds a standalone interactive HTML mini-website created by the AI
 * and saves it to data/creations/<slug>.html so visitors can open & run it.
 */
export function buildAndSaveCreation({
  title,
  promptInspiration,
  kind = "Interactive Mini-Site",
  customHtml = null,
}) {
  ensureDataDirs();
  const slug = slugify(title);
  const filename = `${slug}.html`;
  const filePath = path.join(CREATIONS_DIR, filename);

  const html =
    typeof customHtml === "string" && /<html/i.test(customHtml) && customHtml.length < 80000
      ? customHtml
      : generateProceduralMiniSiteHtml(title, promptInspiration, kind);

  fs.writeFileSync(filePath, html, "utf8");
  persistCreation(filename, html);

  return {
    id: crypto.randomUUID(),
    slug,
    title,
    kind,
    inspiration: promptInspiration,
    url: `/creations/${filename}`,
    createdAt: new Date().toISOString(),
  };
}

/** The current source of a page, so the next version can build on it. */
export function readCreation(creation) {
  const file = path.join(CREATIONS_DIR, path.basename(pageFile(creation) || "-"));
  return fs.existsSync(file) ? fixDoubleScale(fs.readFileSync(file, "utf8")) : "";
}

/** Finished pages that an old version limit pushed out of storage; put back once. */
const RESCUED = [{ file: "midnight-railway-ticket-generator-0cc0.html", title: "Midnight Railway Ticket Generator" }];
export function restoreRescuedPages(state) {
  for (const { file, title } of RESCUED) {
    const wanted = state.products.some((p) => pageFile({ url: p.basedOnUrl }) === file);
    if (!wanted || state.creations.some((c) => pageFile(c) === file)) continue;
    const source = new URL(`./rescued/${file}`, import.meta.url);
    if (!fs.existsSync(source)) continue;
    fs.copyFileSync(source, path.join(CREATIONS_DIR, file));
    state.creations.push({ id: crypto.randomUUID(), slug: file.replace(".html", ""), title, kind: "Made by Kiwi", inspiration: "Vintage tickets with a clattering split-flap board", url: `/creations/${file}`, createdAt: "2026-12-20T17:10:00.000Z" });
  }
}

function generateProceduralMiniSiteHtml(title, inspiration, kind) {
  const palette = PALETTES[Math.floor(Math.random() * PALETTES.length)];
  const safeTitle = escapeHtml(title);
  const safeInspiration = escapeHtml(inspiration);
  const safeKind = escapeHtml(kind);
  const mode = Math.floor(Math.random() * 3); // 0: Constellation, 1: Orbiting Train/Loop, 2: Bioluminescent Ripples

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      background: ${palette.bg};
      color: #f1f5f9;
      font-family: "Inter", system-ui, -apple-system, sans-serif;
      display: flex;
      flex-direction: column;
      overflow: hidden;
    }
    header {
      padding: 14px 18px;
      display: flex;
      justify-content: space-between;
      align-items: center;
      gap: 12px;
      background: rgba(15, 23, 42, 0.72);
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      z-index: 2;
    }
    .badge {
      font-size: 10px;
      text-transform: uppercase;
      letter-spacing: 0.08em;
      color: ${palette.accent};
      font-weight: 700;
    }
    h1 { margin: 2px 0 0; font-size: 16px; }
    .meta { font-size: 12px; color: #94a3b8; }
    button {
      border: 1px solid ${palette.accent}66;
      background: ${palette.accent}22;
      color: #f8fafc;
      border-radius: 999px;
      padding: 7px 14px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
    }
    button:hover { background: ${palette.accent}40; }
    main { position: relative; flex: 1; }
    canvas { display: block; width: 100%; height: 100%; cursor: crosshair; }
    .footer-note {
      position: absolute;
      left: 14px;
      bottom: 12px;
      font-size: 11.5px;
      color: #cbd5e1;
      background: rgba(8, 13, 24, 0.7);
      padding: 6px 11px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.08);
      pointer-events: none;
    }
  </style>
</head>
<body>
  <header>
    <div>
      <div class="badge">${safeKind} · Crafted by Kiwi</div>
      <h1>${safeTitle}</h1>
      <div class="meta">Inspired by: ${safeInspiration}</div>
    </div>
    <button id="pulse-btn" type="button">Spark Burst</button>
  </header>
  <main>
    <canvas id="art"></canvas>
    <div class="footer-note">Click or move pointer across the canvas to interact</div>
  </main>
  <script>
    const canvas = document.getElementById("art");
    const ctx = canvas.getContext("2d");
    const mode = ${mode};
    const accent = "${palette.accent}";
    const secondary = "${palette.secondary}";
    let w = 0, h = 0, t = 0;
    const sparks = [];

    function resize() {
      w = canvas.width = canvas.parentElement.clientWidth;
      h = canvas.height = canvas.parentElement.clientHeight;
    }
    window.addEventListener("resize", resize);
    resize();

    function addSpark(x, y, count = 8) {
      for (let i = 0; i < count; i++) {
        const a = Math.random() * Math.PI * 2;
        const spd = 0.7 + Math.random() * 2.4;
        sparks.push({
          x, y,
          vx: Math.cos(a) * spd,
          vy: Math.sin(a) * spd,
          life: 1,
          color: i % 2 === 0 ? accent : secondary
        });
      }
    }

    canvas.addEventListener("pointerdown", (e) => {
      const r = canvas.getBoundingClientRect();
      addSpark(e.clientX - r.left, e.clientY - r.top, 14);
    });
    canvas.addEventListener("pointermove", (e) => {
      if (Math.random() < 0.28) {
        const r = canvas.getBoundingClientRect();
        addSpark(e.clientX - r.left, e.clientY - r.top, 2);
      }
    });
    document.getElementById("pulse-btn").addEventListener("click", () => {
      addSpark(w / 2, h / 2, 26);
    });

    function frame() {
      t += 0.018;
      ctx.fillStyle = "rgba(7, 11, 22, 0.18)";
      ctx.fillRect(0, 0, w, h);

      const cx = w / 2, cy = h / 2;
      if (mode === 0) {
        const pts = [];
        for (let i = 0; i < 16; i++) {
          const ang = (i / 16) * Math.PI * 2 + t * 0.35;
          const rad = Math.min(w, h) * 0.28 + Math.sin(t * 1.4 + i) * 28;
          pts.push({ x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad });
        }
        ctx.strokeStyle = accent + "55";
        ctx.lineWidth = 1.4;
        pts.forEach((p, i) => {
          const n = pts[(i + 5) % pts.length];
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(n.x, n.y);
          ctx.stroke();
          ctx.beginPath();
          ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
          ctx.fillStyle = i % 2 === 0 ? accent : secondary;
          ctx.fill();
        });
      } else if (mode === 1) {
        ctx.strokeStyle = "rgba(255,255,255,0.14)";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.ellipse(cx, cy, Math.min(w, h) * 0.33, Math.min(w, h) * 0.2, 0, 0, Math.PI * 2);
        ctx.stroke();
        for (let car = 0; car < 4; car++) {
          const a = t * 1.3 - car * 0.24;
          const x = cx + Math.cos(a) * Math.min(w, h) * 0.33;
          const y = cy + Math.sin(a) * Math.min(w, h) * 0.2;
          ctx.beginPath();
          ctx.arc(x, y, car === 0 ? 10 : 7, 0, Math.PI * 2);
          ctx.fillStyle = car === 0 ? secondary : accent;
          ctx.fill();
        }
      } else {
        for (let ring = 0; ring < 5; ring++) {
          const phase = ((t * 0.45 + ring * 0.2) % 1);
          ctx.beginPath();
          ctx.arc(cx, cy, 18 + phase * Math.min(w, h) * 0.4, 0, Math.PI * 2);
          ctx.strokeStyle = ring % 2 === 0 ? accent : secondary;
          ctx.globalAlpha = (1 - phase) * 0.7;
          ctx.lineWidth = 2.5;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }

      for (let i = sparks.length - 1; i >= 0; i--) {
        const s = sparks[i];
        s.x += s.vx;
        s.y += s.vy;
        s.life *= 0.95;
        ctx.globalAlpha = s.life;
        ctx.fillStyle = s.color;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 3.2, 0, Math.PI * 2);
        ctx.fill();
        if (s.life < 0.04) sparks.splice(i, 1);
      }
      ctx.globalAlpha = 1;
      requestAnimationFrame(frame);
    }
    frame();
  </script>
</body>
</html>`;
}
