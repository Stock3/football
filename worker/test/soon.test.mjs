// Нагадування перед грою (settings.gameSoon, sent[gid][pid].soon) і дні народження організатору (tg.bd).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import worker from "../src/index.js";
import { initGit } from "./gh-mock.mjs";

Math.random = () => 0; // бот обирає випадковий варіант тексту — у тестах завжди перший
const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const DEF = core.parseDef(HTML);
const GID = "g20261113";
// Київ = UTC+2 у листопаді; пʼятниця 13.11.2026, гра о 21:00
const FRI = (hm) => new Date(`2026-11-13T${String(+hm.slice(0, 2) - 2).padStart(2, "0")}:${hm.slice(3)}:00Z`);

function fixture(o = {}) {
  return {
    v: 1,
    settings: { org: "p1", time: "21:00", place: "Поле", ...(o.settings || {}) },
    players: [
      { id: "p1", name: "Аня", active: true, bd: "1990-11-13" },
      { id: "p2", name: "Борис", active: true, bd: "2000-11-13" },
      { id: "p3", name: "Вова", active: true, bd: "1995-01-02" },
      { id: "p4", name: "Гліб", active: false, bd: "1980-11-13" }, // неактивний — без привітання
      { id: "p5", name: "Дана", active: true },
    ],
    games: o.games || [{ id: GID, date: "2026-11-13", c: ["p5"], y: ["p1", "p2"], b: ["p3"], gy: 1, gb: 0 }],
  };
}
const chats = { p1: { id: 101 }, p2: { id: 102 }, p3: { id: 103 } }; // у Дани (p5) бота немає
const C0 = (o = {}) => core.context({ data: o.data || fixture(), DEF, tg: o.tg || { chats }, now: o.now || FRI("20:00"), rand: () => 0 });

// ---------- нагадування перед грою ----------
test("DEF: gameSoon увімкнено за годину, текст з {time} {min} {place}", () => {
  assert.deepEqual(DEF.gameSoon, { on: true, before: 60 });
  assert.equal(DEF.gameSoonText[0], "⏰ Сьогодні гра о {time} — вже через {min} хв. {place}, не забудь 😉");
  assert.deepEqual(core.normSoon(undefined, DEF), { on: true, before: 60 });
  assert.deepEqual(core.normSoon({ on: false, before: "90" }, DEF), { on: false, before: 90 });
  assert.deepEqual(core.normSoon({ before: 1 }, DEF), { on: true, before: 5 });
});
test("gameSoon: у вікні «гра − before» … гра — кожному з c/y/b з ботом, один раз; {min} — скільки лишилось", () => {
  const r = core.gameSoon(C0());
  assert.deepEqual(r.msgs.map((m) => m.pid), ["p5", "p1", "p2", "p3"].filter((p) => chats[p]));
  assert.equal(r.msgs[0].text, "⏰ Сьогодні гра о 21:00 — вже через 60 хв. Поле, не забудь 😉");
  assert.deepEqual(r.msgs[0].ops.map((o) => [o.op, o.gid, o.pid]), [["soon", GID, "p1"]]);
  // cron запізнився: 20:35 → 25 хв
  assert.match(core.gameSoon(C0({ now: FRI("20:35") })).msgs[0].text, /через 25 хв/);
  // уже надіслано — повторно ні (решті — так)
  const tg = core.applyOps({ chats }, r.msgs[0].ops, fixture(), "2026-11-13");
  assert.equal(tg.sent[GID].p1.soon > "", true);
  assert.deepEqual(core.gameSoon(C0({ tg, now: FRI("20:15") })).msgs.map((m) => m.pid), ["p2", "p3"]);
});
test("gameSoon: зарано, після початку, не сьогодні, скасована, з рахунком, вимкнено чи без текстів — нічого", () => {
  const none = (o) => assert.equal(core.gameSoon(C0(o)).msgs.length, 0, JSON.stringify(o.now || ""));
  none({ now: FRI("19:59") });
  none({ now: FRI("21:00") });
  none({ now: FRI("22:30") });
  none({ now: new Date("2026-11-12T18:30:00Z") }); // четвер
  none({ data: fixture({ games: [{ id: GID, date: "2026-11-13", y: ["p1"], b: ["p2"], gy: 0, gb: 0, x: true }] }) });
  none({ data: fixture({ games: [{ id: GID, date: "2026-11-13", y: ["p1"], b: ["p2"], gy: 0, gb: 0, sy: 1, sb: 0 }] }) });
  none({ data: fixture({ settings: { gameSoon: { on: false, before: 60 } } }) });
  none({ data: fixture({ settings: { gameSoonText: [] } }) });
  // інший час гри й інше вікно
  const d = fixture({ settings: { time: "19:00", gameSoon: { before: 120 } } });
  assert.equal(core.gameSoon(C0({ data: d, now: FRI("17:00") })).msgs.length, 3);
  assert.equal(core.gameSoon(C0({ data: d, now: FRI("16:59") })).msgs.length, 0);
});
test("applyOps: soon тримається, поки гра існує; describeOps", () => {
  const tg = core.applyOps({ chats }, [{ op: "soon", gid: GID, pid: "p2", at: "t" }], fixture(), "2026-11-13");
  assert.deepEqual(tg.sent[GID].p2, { r: [], soon: "t" });
  assert.equal(core.applyOps(tg, [], { players: [], games: [] }, "2026-11-13").sent[GID], undefined);
  assert.equal(core.describeOps([{ op: "soon" }], fixture()), "нагадування перед грою");
});

// ---------- дні народження ----------
test("birthdays: з 09:00 — одне повідомлення організатору, вік, лише активні; раз на день (tg.bd)", () => {
  assert.equal(core.birthdays(C0({ now: FRI("08:59") })).msgs.length, 0);
  const r = core.birthdays(C0({ now: FRI("09:00") }));
  assert.equal(r.msgs.length, 1);
  assert.deepEqual({ ...r.msgs[0] }, { chat: 101, admin: true, text: "🎂 Сьогодні ДН: Аня (36), Борис (26)", ops: [{ op: "bd", date: "2026-11-13" }] });
  // пізніший cron того ж дня — уже ні; наступного дня — знову перевіряє
  const tg = core.applyOps({ chats }, r.msgs[0].ops, fixture(), "2026-11-13");
  assert.equal(tg.bd, "2026-11-13");
  assert.equal(core.birthdays(C0({ tg, now: FRI("15:00") })).msgs.length, 0);
  assert.equal(core.birthdays(C0({ tg, now: new Date("2027-11-13T08:00:00Z") })).msgs[0].text, "🎂 Сьогодні ДН: Аня (37), Борис (27)");
});
test("birthdays: без року — без віку; нікого — нічого; без бота в організатора — нічого; 29.02 у невисокосний рік — 28.02", () => {
  const d = fixture(); d.players[1].bd = "--11-13"; d.players[0].bd = "";
  assert.equal(core.birthdays(C0({ data: d, now: FRI("10:00") })).msgs[0].text, "🎂 Сьогодні ДН: Борис");
  assert.equal(core.birthdays(C0({ now: new Date("2026-11-14T10:00:00Z") })).msgs.length, 0);
  assert.equal(core.birthdays(C0({ tg: { chats: { p2: { id: 102 } } }, now: FRI("10:00") })).msgs.length, 0);
  const l = fixture(); l.players[2].bd = "2004-02-29";
  assert.equal(core.birthdays(C0({ data: l, now: new Date("2027-02-28T10:00:00Z") })).msgs[0].text, "🎂 Сьогодні ДН: Вова (23)");
  assert.equal(core.birthdays(C0({ data: l, now: new Date("2028-02-28T10:00:00Z") })).msgs.length, 0);
  assert.equal(core.birthdays(C0({ data: l, now: new Date("2028-02-29T10:00:00Z") })).msgs[0].text, "🎂 Сьогодні ДН: Вова (24)");
});
test("normState / applyOps зберігають tg.bd (інші операції його не гублять)", () => {
  const tg = core.applyOps({ chats, bd: "2026-11-12" }, [{ op: "unlink", pid: "p3" }], fixture(), "2026-11-13");
  assert.equal(tg.bd, "2026-11-12");
  assert.equal(core.normState({ bd: "2026-11-12" }).bd, "2026-11-12");
  assert.equal("bd" in core.normState({}), false);
  assert.equal(core.applyOps({ bd: "2026-11-13" }, [{ op: "bd", date: "2026-11-12" }], fixture()).bd, "2026-11-13", "назад не йде");
});

// ---------- cron (index.js з моками) ----------
const SECRET = "s3cr3t";
const env = { TG_TOKEN: "1:T", GH_TOKEN: "gh", TG_SECRET: SECRET, GH_REPO: "Stock3/football", GH_BRANCH: "main", SITE_ORIGIN: "https://stock3.github.io" };
function mockWorld(data, tg) {
  const w = { files: { "data.json": JSON.stringify(data), "index.html": HTML, "tg.json": JSON.stringify(tg) }, sent: [] };
  const gh = initGit(w);
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); const body = opt.body ? JSON.parse(opt.body) : null;
    const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/bot")) { if (url.endsWith("/sendMessage")) w.sent.push(body); return res(200, { ok: true, result: { message_id: 1 } }); }
    const r = gh(url, opt, body, res);
    if (r) return r;
    throw new Error("Неочікуваний запит " + url);
  };
  return w;
}
const quiet = async (fn) => { const orig = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = orig; } };
const cron = () => quiet(async () => { const waits = []; await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); });
const tgState = (w) => JSON.parse(w.files["tg.json"]);

test("cron 20:15: нагадування перед грою й ДН — один раз; тихі години не діють", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: FRI("20:15") });
  const w = mockWorld(fixture({ settings: { remind: { on: false, quiet: { from: "20:00", to: "09:00" } } } }), { chats });
  await cron();
  const soon = w.sent.filter((m) => /Сьогодні гра о 21:00/.test(m.text));
  assert.deepEqual(soon.map((m) => m.chat_id), [101, 102, 103]);
  assert.match(soon[0].text, /через 45 хв/);
  assert.deepEqual(w.sent.filter((m) => /ДН/.test(m.text)).map((m) => [m.chat_id, m.text]), [[101, "🎂 Сьогодні ДН: Аня (36), Борис (26)"]]);
  const s = tgState(w);
  assert.equal(s.bd, "2026-11-13");
  assert.deepEqual(Object.keys(s.sent[GID]).sort(), ["p1", "p2", "p3"]);
  assert.ok(w.commits.some((c) => c.message === "Бот: нагадування перед грою; дні народження"));
  const n = w.sent.length;
  t.mock.timers.setTime(+FRI("20:30"));
  await cron();
  assert.equal(w.sent.length, n, "повторно нічого");
});
test("режим тесту: нагадування перед грою лише для гри опитування, усе адміну з «👤 для Імʼя:»; ДН — адміну як є", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: FRI("20:15") });
  const d = fixture({ settings: { testMode: true } });
  const other = { id: "g20261113b", date: "2026-11-13", y: ["p3"], b: [], gy: 0, gb: 0 };
  d.games.push(other);
  const w = mockWorld(d, { chats, poll: { game: GID, open: false, startedAt: "x", announced: null, short: false, queueFront: [], inv: {} } });
  await cron();
  assert.ok(w.sent.every((m) => m.chat_id === 101));
  const soon = w.sent.filter((m) => /Сьогодні гра о/.test(m.text)).map((m) => m.text.split("\n")[0]);
  assert.deepEqual(soon, ["👤 для Дана (немає бота):", "⏰ Сьогодні гра о 21:00 — вже через 45 хв. Поле, не забудь 😉", "👤 для Борис:", "👤 для Вова:"]);
  assert.ok(w.sent.some((m) => m.text === "🎂 Сьогодні ДН: Аня (36), Борис (26)"));
  assert.equal(tgState(w).sent[other.id], undefined, "реальна гра не чіпається");
});
