import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { mockRedis, goodPage, tempWorld } from "./helpers.mjs";

const dir = tempWorld();
const redis = await mockRedis();
process.env.REDIS_URL = redis.url;
const store = await import("../server/store.mjs");
const util = await import("../server/util.mjs");
const persist = await import("../server/persist.mjs");
const { decide, reviewLink, reviewPage, setOwnerSecret } = await import("../server/owner.mjs");
const { makeBackup, readBackup } = await import("../server/backup.mjs");
const { isPrivateAddress, readAnyPage } = await import("../server/web.mjs");
const { pageProblems, extractHtml, fixDoubleScale } = await import("../server/pagecheck.mjs");
const world = () => store.migrateState(store.createDefaultState());
const page = (n, extra = {}) => ({ id: `i${n}`, title: `P${n}`, kind: "Made by Kiwi", url: `/creations/p${n}.html`, threadId: `t${n}`, ...extra });

test("an unreadable world stops the start and is never overwritten", () => {
  store.ensureDataDirs();
  fs.writeFileSync(store.STATE_FILE, "{ broken");
  assert.throws(() => store.loadWorldState(), /nothing was overwritten/);
  assert.equal(fs.readFileSync(store.STATE_FILE, "utf8"), "{ broken");
  fs.rmSync(store.STATE_FILE);
});

test("an owner decision doesn't erase memories", () => {
  const s = world();
  for (let i = 0; i < 300; i += 1) util.addMemory(s, { text: `m${i}` });
  s.products.push({ id: "x", title: "T", status: "proposed" });
  assert.ok(decide(s, "product", "x", "reject", { note: "no" }).ok);
  assert.ok(s.memories.length > 300);
});

test("memory stays capped and keeps the important ones", () => {
  const s = world();
  util.addMemory(s, { text: "precious", importance: 10 });
  for (let i = 0; i < 900; i += 1) util.addMemory(s, { text: `m${i}`, importance: 3 });
  assert.equal(s.memories.length, util.MAX_MEMORIES);
  assert.ok(s.memories.some((m) => m.text === "precious"));
});

test("paid and linked pages survive; visitor sketches can't push out his work", () => {
  const s = world();
  s.commissions.push({ url: "/creations/paid.html" });
  s.products.push({ basedOnUrl: "/creations/p1.html" });
  util.pushCreation(s, page("aid", { kind: "Commission", url: "/creations/paid.html" }));
  for (let i = 1; i <= 90; i += 1) util.pushCreation(s, page(i));
  const mine = s.creations.length;
  for (let i = 0; i < 100; i += 1) util.pushCreation(s, page(`v${i}`, { kind: "Visitor sketch (template)" }));
  assert.ok(s.creations.some((c) => c.kind === "Commission"));
  assert.ok(s.creations.some((c) => c.url === "/creations/p1.html"));
  assert.equal(s.creations.length, mine + 4);
});

test("only the newest three versions of a project are kept", () => {
  const s = world();
  for (let i = 1; i <= 8; i += 1) util.pushCreation(s, page(i, { threadId: "same" }));
  assert.deepEqual(s.creations.map((c) => c.title), ["P8", "P7", "P6"]);
});

test("Redis: restores, keeps a backup, repairs lost pages, removes only stale ones", async () => {
  const s = world();
  s.agent.starCoins = 181;
  s.creations = [page(1)];
  s.commissions = [{ url: "/creations/paid.html" }];
  redis.strings.set("kiwi:state", JSON.stringify(s));
  redis.hash.set("p1.html", goodPage());
  redis.hash.set("paid.html", goodPage());
  redis.hash.set("old.html", goodPage());
  assert.equal(await persist.restoreFromStore({ stateFile: store.STATE_FILE, creationsDir: store.CREATIONS_DIR }), true);
  assert.equal(store.loadWorldState().agent.starCoins, 181);
  assert.ok(redis.strings.get("kiwi:state:backup"));
  redis.hash.delete("p1.html");
  persist.persistState(s);
  await persist.flushNow();
  assert.deepEqual([...redis.hash.keys()].sort(), ["p1.html", "paid.html"]);
});

test("Redis: a broken save falls back to the last good copy", async () => {
  redis.strings.set("kiwi:state", "{ half a fi");
  await persist.restoreFromStore({ stateFile: store.STATE_FILE, creationsDir: store.CREATIONS_DIR });
  assert.equal(store.loadWorldState().agent.starCoins, 181);
  redis.strings.set("kiwi:state:backup", "nope");
  await assert.rejects(persist.restoreFromStore({ stateFile: store.STATE_FILE, creationsDir: store.CREATIONS_DIR }), /refusing/);
});

test("backup round trip, and junk is refused", () => {
  const s = world();
  s.agent.starCoins = 77;
  s.creations = [page("backup")];
  fs.writeFileSync(path.join(store.CREATIONS_DIR, "pbackup.html"), goodPage());
  const b = JSON.parse(JSON.stringify(makeBackup(s)));
  fs.rmSync(path.join(store.CREATIONS_DIR, "pbackup.html"));
  b.pages["../../evil.html"] = "x";
  assert.equal(readBackup(b).agent.starCoins, 77);
  assert.ok(fs.existsSync(path.join(store.CREATIONS_DIR, "pbackup.html")));
  assert.ok(!fs.existsSync(path.join(dir, "evil.html")));
  assert.throws(() => readBackup({ hello: 1 }), /isn't a Kiwi backup/);
});

test("names can't reach Object.prototype", () => {
  for (const n of ["__proto__", "constructor", "toString"]) {
    const o = {};
    (o[util.safeKey(n)] ||= {}).notes = 1;
    assert.equal({}.notes, undefined);
    assert.equal(Object.keys(o).length, 1);
  }
  assert.equal(util.safeKey("hema"), "hema");
});

test("private addresses are refused in every spelling; public ones are not", async () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "::ffff:7f00:1", "::ffff:a9fe:a9fe", "64:ff9b::7f00:1", "2002:7f00:1::", "fd00::1"]) assert.ok(isPrivateAddress(ip), ip);
  for (const ip of ["8.8.8.8", "1.1.1.1", "2607:f8b0::1"]) assert.ok(!isPrivateAddress(ip), ip);
  for (const u of ["http://[::ffff:127.0.0.1]/", "http://localhost/", "file:///etc/passwd", "http://127.1/", "http://example.com:8080/"]) await assert.rejects(readAnyPage(u), undefined, u);
});

test("page check catches what breaks pages", () => {
  assert.deepEqual(pageProblems(goodPage()), []);
  const has = (html, re, prev) => assert.match(pageProblems(html, prev).join(" "), re);
  has(goodPage("let x = ;"), /syntax error/);
  has(goodPage().replace("</html>", ""), /cut off/);
  has(goodPage("localStorage.x = 1;"), /storage/);
  has(goodPage().replace("<title>", '<script src="https://cdn.example/x.js"></script><title>'), /another website/);
  has(goodPage(), /lost more than half/, goodPage("/*" + "x".repeat(9000) + "*/"));
  assert.ok(extractHtml("```html\n" + goodPage() + "\n```").endsWith("</html>"));
});

test("canvas drawings scaled twice are corrected, correct ones untouched", () => {
  const scale = "\nctx.scale(window.devicePixelRatio, window.devicePixelRatio);";
  assert.match(fixDoubleScale("  width = canvas.width;" + scale), /width = canvas\.width \/ window\.devicePixelRatio;/);
  assert.match(fixDoubleScale("  width = canvas.width = window.innerWidth * window.devicePixelRatio;" + scale), /canvas\.width = window\.innerWidth \* window\.devicePixelRatio; width = window\.innerWidth;/);
  assert.match(fixDoubleScale("const logicalWidth = 800; const logicalHeight = 500;" + scale), /fit = Math\.min\(c\.width \/ 800[^}]*ctx\.setTransform\(fit/);
  const fits = "const logicalWidth = 800; const logicalHeight = 500; const k = w / logicalWidth;" + scale + "\nctx.scale(k, k);";
  assert.equal(fixDoubleScale(fits), fits);
  assert.match(fixDoubleScale("const logicalWidth = 800; const logicalHeight = 500; ctx.scale(2, 1);" + scale), /ctx\.scale\(2, 1\);\n\{ const c/);
  for (const ok of ["  width = canvas.width;", "  canvas.width = w * window.devicePixelRatio;" + scale, "  width = canvas.width / window.devicePixelRatio;" + scale]) assert.equal(fixDoubleScale(ok), ok);
});

test("a long post fits Bluesky because its link is a card; a failed one can be retried", async () => {
  const sent = [];
  const srv = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (d) => (raw += d));
    req.on("end", () => {
      sent.push(JSON.parse(raw));
      res.end(JSON.stringify({ did: "d", handle: "h", accessJwt: "t", uri: "at://d/app.bsky.feed.post/r1" }));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  srv.unref();
  Object.assign(process.env, { BLUESKY_SERVICE: `http://127.0.0.1:${srv.address().port}`, BLUESKY_HANDLE: "h", BLUESKY_APP_PASSWORD: "test" });
  const { publishToBluesky } = await import("../server/social.mjs");
  const link = "https://autonomous-ai-town.onrender.com/creations/clockwork-cylinder-box-v3-9998.html";
  assert.equal(await publishToBluesky("x".repeat(260), link, "Box"), "https://bsky.app/profile/h/post/r1");
  assert.equal(sent[1].record.text.length, 260);
  assert.equal(sent[1].record.embed.external.uri, link);
  const s = world();
  s.posts.push({ id: "p", text: "hello there", status: "failed", error: "too big" });
  setOwnerSecret("test-secret");
  process.env.PUBLIC_URL = "https://kiwi.test";
  const q = Object.fromEntries(new URL(reviewLink("post", "p")).searchParams);
  assert.match(reviewPage(s, q), /<textarea[^>]*>hello there<[\s\S]*value="approve"/);
  assert.ok(decide(s, "post", "p", "approve", {}).ok);
  assert.match(reviewPage(Object.assign(s, { posts: [{ id: "p", status: "posted" }] }), q), /Already decided/);
  s.posts[0].status = "approved";
  assert.ok(!decide(s, "post", "p", "approve", {}).ok);
});
