/** Runs the real server code in an empty folder, with a scripted Gemini and an in-memory Redis. */
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

export function tempWorld() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kiwi-test-"));
  process.chdir(dir);
  return dir;
}

export async function mockGemini(models = ["gemini-9.0-flash", "gemini-9.0-flash-lite", "gemini-8.0-flash-lite"]) {
  const g = { calls: [], reply: () => ({}), models };
  const server = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (req.method === "GET") return res.end(JSON.stringify({ models: g.models.map((n) => ({ name: `models/${n}`, supportedGenerationMethods: ["generateContent"] })) }));
      const model = decodeURIComponent(req.url.match(/models\/([^:]+):/)[1]);
      const body = JSON.parse(raw);
      const call = { model, system: body.systemInstruction.parts[0].text, user: body.contents[0].parts[0].text };
      g.calls.push(call);
      const out = g.reply(call);
      if (out?.status) return res.writeHead(out.status).end(out.body || "{}");
      res.end(JSON.stringify({ candidates: [{ finishReason: out?.finish || "STOP", content: { parts: [{ text: typeof out === "string" ? out : JSON.stringify(out?.data ?? out) }] } }] }));
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  server.unref();
  process.env.GEMINI_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  return g;
}

/** Just enough of the Redis protocol for the persistence layer. */
export async function mockRedis() {
  const strings = new Map();
  const hash = new Map();
  const bulk = (s) => (s == null ? "$-1\r\n" : `$${Buffer.byteLength(s)}\r\n${s}\r\n`);
  const list = (a) => `*${a.length}\r\n${a.map(bulk).join("")}`;
  const run = ([cmd, , ...a], args) => {
    switch (cmd.toUpperCase()) {
      case "GET": return bulk(strings.get(args[1]));
      case "SET": strings.set(args[1], args[2]); return "+OK\r\n";
      case "HKEYS": return list([...hash.keys()]);
      case "HGETALL": return list([...hash].flat());
      case "HSET": for (let i = 0; i < a.length; i += 2) hash.set(a[i], a[i + 1]); return ":1\r\n";
      case "HDEL": a.forEach((k) => hash.delete(k)); return ":1\r\n";
      default: return "+OK\r\n";
    }
  };
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on("error", () => {});
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      for (;;) {
        let pos = 0;
        const line = () => { const e = buf.indexOf("\r\n", pos); if (e < 0) return null; const s = buf.toString("utf8", pos, e); pos = e + 2; return s; };
        const head = line();
        if (!head) return;
        const args = [];
        for (let i = 0; i < Number(head.slice(1)); i += 1) {
          const len = line();
          if (len === null || buf.length < pos + Number(len.slice(1)) + 2) return;
          args.push(buf.toString("utf8", pos, pos + Number(len.slice(1))));
          pos += Number(len.slice(1)) + 2;
        }
        buf = buf.subarray(pos);
        sock.write(run(args, args));
      }
    });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  server.unref();
  return { strings, hash, url: `redis://127.0.0.1:${server.address().port}` };
}

export const goodPage = (extra = "") =>
  `<!doctype html><html><head><meta name="viewport" content="width=device-width"><title>t</title></head><body><p>${"A real page with things to do. ".repeat(60)}</p><script>const a = 1;${extra}</script></body></html>`;
