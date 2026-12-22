/** Checks a page Kiwi wrote before it goes public. Scripts are compiled, never run. */
import vm from "node:vm";

export function extractHtml(raw) {
  let text = String(raw || "").trim();
  const start = text.search(/<!doctype html|<html/i);
  if (start < 0) return null;
  text = text.slice(start);
  const end = text.toLowerCase().lastIndexOf("</html>");
  return fixDoubleScale(end > 0 ? text.slice(0, end + 7) : text);
}

/**
 * His most common canvas mistake: scaling the context for sharp screens AND using the
 * already-scaled canvas size as the drawing size, which pushes half the picture off
 * the edge on phones. Keep the drawing size in CSS pixels instead.
 */
export function fixDoubleScale(html) {
  const scaled = html.match(/\b(\w+)\.scale\(\s*((?:window\.)?devicePixelRatio|dpr)\s*,\s*\2\s*\);?/);
  if (!scaled) return html;
  const [call, ctx, r] = scaled;
  const ratio = r.replace(".", "\\.");
  // Drawing on a fixed "logical" sheet and never fitting it: shrink it to the screen, centred.
  const w = html.match(/const logicalWidth = (\d+);/)?.[1];
  const h = html.match(/const logicalHeight = (\d+);/)?.[1];
  if (w && h) {
    if (/\/\s*logical(Width|Height)|(style|canvas)\.(width|height)\s*=\s*[^;]*logical/.test(html)) return html; // already fits it
    return html.replace(call, () => `{ const c = ${ctx}.canvas, fit = Math.min(c.width / ${w}, c.height / ${h}); ${ctx}.setTransform(fit, 0, 0, fit, (c.width - ${w} * fit) / 2, (c.height - ${h} * fit) / 2); }`);
  }
  return html
    .replace(new RegExp(`^([ \\t]*)(\\w+) = (canvas\\.(?:width|height)) = ([\\w.]+) \\* ${ratio};`, "gm"), (_, pad, v, c, size) => `${pad}${c} = ${size} * ${r}; ${v} = ${size};`)
    .replace(/^([ \t]*(?:(?:const|let|var) )?\w+ = canvas\.(?:width|height));/gm, (_, set) => `${set} / ${r};`);
}

/** Returns a list of problems; empty means it's fit to publish. */
export function pageProblems(html, previous = "") {
  if (!html) return ["No HTML document was returned."];
  const out = [];
  if (!/<\/html>\s*$/i.test(html)) out.push("The page is cut off: it never reaches </html>.");
  if (html.length < 1200) out.push("The page is almost empty.");
  if (html.length > 78000) out.push("The page is too big; keep it under 60KB.");
  if (previous && html.length < previous.length * 0.5) out.push("This version lost more than half of the previous one. Keep what already worked.");
  if (/<(script|link|img|iframe|audio|video)\b[^>]*\b(src|href)\s*=\s*["']?(https?:)?\/\//i.test(html)) out.push("It loads something from another website. Everything must be inline.");
  if (!/name=["']?viewport/i.test(html)) out.push("It needs a viewport meta tag to work on phones.");
  if (/\b(localStorage|sessionStorage|document\.cookie)\b/.test(html)) out.push("Browser storage isn't available on these pages; using it crashes the script. Remove it.");
  for (const [, attrs, code] of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/\btype\s*=\s*["']?(module|importmap|application\/(ld\+)?json|x-)/i.test(attrs)) continue;
    try {
      new vm.Script(code);
    } catch (err) {
      out.push(`JavaScript syntax error: ${err.message}`);
    }
  }
  return out;
}
