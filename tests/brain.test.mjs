import test, { beforeEach } from "node:test";
import assert from "node:assert/strict";
import { goodPage, mockGemini, tempWorld } from "./helpers.mjs";

tempWorld();
delete process.env.REDIS_URL;
// pin the town clock to about midday so nobody is asleep
const h = 12 - new Date().getUTCHours();
process.env.TOWN_TZ = h === 0 ? "UTC" : `Etc/GMT${h > 0 ? "-" : "+"}${Math.abs(h)}`;
const gemini = await mockGemini();
const store = await import("../server/store.mjs");
const { runCognitiveTick } = await import("../server/brain.mjs");
const { callConfiguredLlm, getRouteStats } = await import("../server/llm.mjs");
const config = { provider: "gemini", model: "gemini-9.0-flash", apiKey: "k", maxStepsPerTick: 2, allowWebBrowse: false };

const PLAN = { looking_back: "I made the same page ten times.", close: [], goal: "Make a game someone finishes", plan: "small steps", today: ["Build a tiny game", "Talk to Mochi", "Build a garden"] };
let actions; // what the scripted Kiwi does next
let plan;
let html;
const kinds = (c) => (/planning your day/.test(c.system) ? "plan" : /writing a small, charming/.test(c.system) ? "html" : /Each tick you get/.test(c.system) ? "step" : "other");
let s;

beforeEach(() => {
  s = store.migrateState(store.createDefaultState());
  actions = [];
  plan = PLAN;
  html = () => goodPage();
  gemini.calls.length = 0;
  gemini.reply = (c) => {
    const k = kinds(c);
    if (k === "plan") return plan;
    if (k === "html") return html(c);
    if (k === "step") return actions.shift() || { action: "finish", args: {} };
    if (/"reply"/.test(c.system)) return { reply: "Mrow. Fine.", mood: "smug" };
    return { did: "I sat on a warm step.", go: "plaza", mood: "calm", messageToKiwi: "" };
  };
});
const tick = () => runCognitiveTick(s, config);
const steps = () => gemini.calls.filter((c) => kinds(c) === "step").map((c) => JSON.parse(c.user));
const build = (title, extra = {}) => ({ action: "build_website", args: { title, format: "game", concept: "A little game about sorting tickets by colour.", ...extra } });

test("he plans once a day, closes old threads, never drops a promise", async () => {
  s.threads = [
    { id: "a", kind: "making", title: "Old", status: "going", versions: 9, steps: [], startedAt: new Date().toISOString(), by: "self" },
    { id: "p", kind: "promise", title: "For hema", status: "going", versions: 0, steps: [], startedAt: new Date().toISOString(), by: "hema" },
  ];
  plan = { ...PLAN, close: [{ threadId: "a", status: "done" }, { threadId: "p", status: "dropped" }, { threadId: "zzz", status: "done" }] };
  await tick();
  await tick();
  assert.equal(gemini.calls.filter((c) => kinds(c) === "plan").length, 1);
  assert.equal(s.threads.find((t) => t.id === "a").status, "done");
  assert.equal(s.threads.find((t) => t.id === "p").status, "going");
  assert.equal(s.agent.goal, PLAN.goal);
  assert.equal(steps()[0].todaysPlan.length, 3);
});

test("a malformed plan changes nothing and the day goes on", async () => {
  plan = { goal: 5, today: "nope", close: "x" };
  const goal = s.agent.goal;
  await tick();
  assert.equal(s.agent.goal, goal);
  assert.ok(steps().length > 0);
});

test("plan items get ticked off only when the action worked", async () => {
  actions = [{ ...build("Tickets"), planDone: 1 }, { action: "talk_to", args: { companion: "Nobody", message: "hi" }, planDone: 2 }];
  await tick();
  assert.deepEqual(s.agent.today.items.map((i) => i.done), [true, false, false]);
});

test("the first walk doesn't use up an action", async () => {
  actions = [{ action: "walk_to", args: { location: "pond" } }, { action: "wonder", args: { question: "Why ponds?" } }, { action: "rest", args: {} }, { action: "collect", args: { item: "x" } }];
  await tick();
  assert.deepEqual(s.agent.days[0].did, { walk_to: 1, wonder: 1, rest: 1 });
});

test("a message is heard once, and he can answer Mochi", async () => {
  s.beingMessages = [{ from: "Mochi", text: "Clean your desk." }];
  actions = [{ action: "talk_to", args: { companion: "Mochi", message: "It's art." } }];
  await tick();
  await tick();
  const seen = steps().map((x) => x.messagesFromOthers.length);
  assert.equal(seen[0], 1);
  assert.ok(seen.slice(1).every((n) => n === 0));
  assert.match(s.diary.find((d) => d.title === "Talking with Mochi").text, /Mrow/);
});

test("a new version is built from the real page, after a rest, up to a limit", async () => {
  actions = [build("Tickets"), build("Tickets")];
  html = () => goodPage("const FIRST = 1;");
  await tick();
  const t = s.threads[0];
  assert.equal(t.versions, 1, "second version right away is refused");
  for (let v = 2; v <= 6; v += 1) {
    t.lastVersionAt = "2020-01-01T00:00:00Z";
    actions = [build("Tickets v9", { threadId: t.id })];
    await tick();
  }
  assert.equal(t.versions, 4);
  assert.equal(s.threads.length, 1);
  assert.match(gemini.calls.filter((c) => kinds(c) === "html")[1].user, /CURRENT PAGE SOURCE[\s\S]*FIRST/);
});

test("a broken page is repaired once, and never published if it stays broken", async () => {
  let n = 0;
  html = (c) => (++n === 1 ? goodPage("let x = ;") : (assert.match(c.user, /syntax error/), goodPage()));
  actions = [build("Fixed")];
  await tick();
  assert.equal(s.creations[0].title, "Fixed");
  html = () => ({ data: "<!doctype html><html><body>oops", finish: "MAX_TOKENS" });
  actions = [build("Broken")];
  await tick();
  assert.ok(!s.creations.some((c) => c.title === "Broken"));
  assert.ok(!s.threads.some((x) => x.title === "Broken"));
});

test("doing something new feels better than doing the same again", async () => {
  s.agent.needs.joy = 20;
  actions = [build("One")];
  await tick();
  const first = s.agent.needs.joy;
  s.agent.needs.joy = 20;
  actions = [build("Two")];
  await tick();
  assert.ok(first > s.agent.needs.joy);
});

test("the same hobby can't be ground over and over", async () => {
  const p = { action: "practice_hobby", args: { hobby: "Maps", what: "drew", learned: "ink" } };
  actions = [p, p];
  await tick();
  assert.equal(s.agent.hobbies.maps.sessions, 1);
});

test("when Gemini is down, visitors' notes wait instead of being swallowed", async () => {
  s.offerings = [{ id: "o", name: "hema", message: "do u doom scroll?", read: false, createdAt: "" }];
  await runCognitiveTick(s, { provider: "builtin" }, { forceLocation: "shrine" });
  assert.equal(s.offerings[0].read, false);
  actions = [{ action: "answer_offering", args: { offeringId: "o", reply: "Only timetables.", liked: true } }];
  await tick();
  assert.equal(s.offerings[0].reply, "Only timetables.");
});

test("reflections that repeat an old one are thrown away", async () => {
  const old = "I notice my best work happens when I bridge strict geometric grids with soft washes.";
  s.memories.unshift({ id: "r", timestamp: new Date().toISOString(), kind: "reflection", tags: ["reflection"], importance: 9, text: old });
  s.agent.importanceSinceReflect = 100;
  const base = gemini.reply;
  gemini.reply = (c) => (/have NOT had before/.test(c.system) ? { reflection: old.replace("soft", "gentle"), change: "x" } : base(c));
  await tick();
  assert.equal(s.memories.filter((m) => m.tags?.includes("reflection")).length, 1);
});

test("old saved worlds are tidied once", () => {
  const w = store.createDefaultState();
  w.agent.interests = { "Cozy Web Toys": 100, "cozy web toys": 60 };
  w.threads = [{ title: "Nebula Drift v1" }];
  w.offerings = [{ name: "hema", message: "hi", read: true }];
  store.migrateState(w);
  assert.deepEqual(w.agent.interests, { "Cozy Web Toys": 100 });
  assert.equal(w.threads[0].title, "Nebula Drift");
  assert.equal(w.offerings[0].read, false);
  w.offerings[0].read = true;
  store.migrateState(w);
  assert.equal(w.offerings[0].read, true);
});

// Last: these put models to rest.
test("overloaded models are skipped, lite ones first, and left alone for a while", async () => {
  gemini.reply = (c) => (c.model.includes("lite") ? { status: 503 } : { ok: 1 });
  const r = await callConfiguredLlm(config, "s", "u", { tier: "lite" });
  assert.ok(r.ok);
  assert.deepEqual(gemini.calls.map((c) => c.model), ["gemini-9.0-flash-lite", "gemini-8.0-flash-lite", "gemini-9.0-flash"]);
  gemini.calls.length = 0;
  await callConfiguredLlm(config, "s", "u", { tier: "lite" });
  assert.deepEqual(gemini.calls.map((c) => c.model), ["gemini-9.0-flash"]);
  assert.equal(getRouteStats().resting.length, 2);
  gemini.reply = () => ({ status: 429, body: "PerDay" });
  await callConfiguredLlm(config, "s", "u");
  gemini.calls.length = 0;
  assert.equal((await callConfiguredLlm(config, "s", "u")).error, "backoff");
  assert.equal(gemini.calls.length, 0);
});
