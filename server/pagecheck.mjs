/** Checks a page Kiwi wrote before it goes public. Scripts are compiled, never run. */
import vm from "node:vm";

export function extractHtml(raw) {
  let text = String(raw || "").trim();
  const start = text.search(/<!doctype html|<html/i);
  if (start < 0) return null;
  text = text.slice(start);
  const end = text.toLowerCase().lastIndexOf("</html>");
  return end > 0 ? text.slice(0, end + 7) : text;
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
