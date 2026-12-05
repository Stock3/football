// ✏️ Профіль гравця з Telegram Mini App (src/profile.js + GET/POST /profile в index.js) і звертання players[].call (core.addr).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import * as poll from "../src/poll.js";
import * as stats from "../src/stats.js";
import * as prof from "../src/profile.js";
import worker from "../src/index.js";
import { initGit } from "./gh-mock.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const PAGE = fs.readFileSync(path.join(dir, "..", "..", "profile.html"), "utf8");
const DEF = core.parseDef(HTML);
const NOW = new Date("2026-11-12T09:00:00Z");
const NOW_S = Math.floor(NOW.getTime() / 1000);
const SITE = "https://stock3.github.io/football/";
const ORIGIN = "https://stock3.github.io";
const TOKEN = "123456:TEST-TOKEN";

// initData так, як його підписує Telegram
function sign(fields, token = TOKEN) {
  const pairs = Object.entries(fields).map(([k, v]) => k + "=" + v).sort();
  const secret = createHmac("sha256", "WebAppData").update(token).digest();
  const hash = createHmac("sha256", secret).update(pairs.join("\n")).digest("hex");
  const q = new URLSearchParams(fields); q.set("hash", hash);
  return q.toString();
}
const initFor = (userId, o = {}) => sign({ query_id: "AAE1", user: JSON.stringify({ id: userId, first_name: "Тест", username: "t" }), auth_date: String(o.auth ?? NOW_S - 60), ...(o.extra || {}) }, o.token);

// ---------- initData ----------
test("initData: дійсний підпис → user; підробка, чужий токен, протермінований, без user — відмова", async () => {
  const ok = await prof.verifyInitData(initFor(202), TOKEN, NOW.getTime());
  assert.equal(ok.ok, true);
  assert.equal(ok.user.id, 202);
  // поле signature (нові клієнти) теж входить у рядок перевірки
  assert.equal((await prof.verifyInitData(initFor(202, { extra: { signature: "abc" } }), TOKEN, NOW.getTime())).ok, true);

  const q = new URLSearchParams(initFor(202)); q.set("user", JSON.stringify({ id: 201 }));
  assert.equal((await prof.verifyInitData(q.toString(), TOKEN, NOW.getTime())).reason, "hash", "змінений user — підпис не збігається");
  const bad = new URLSearchParams(initFor(202)); bad.set("hash", "0".repeat(64));
  assert.equal((await prof.verifyInitData(bad.toString(), TOKEN, NOW.getTime())).reason, "hash");
  assert.equal((await prof.verifyInitData(initFor(202, { token: "999:OTHER" }), TOKEN, NOW.getTime())).reason, "hash", "підписано іншим ботом");
  const noHash = new URLSearchParams(initFor(202)); noHash.delete("hash");
  assert.equal((await prof.verifyInitData(noHash.toString(), TOKEN, NOW.getTime())).reason, "hash");

  assert.equal((await prof.verifyInitData(initFor(202, { auth: NOW_S - 24 * 3600 + 30 }), TOKEN, NOW.getTime())).ok, true, "23:59 — ще дійсний");
  assert.equal((await prof.verifyInitData(initFor(202, { auth: NOW_S - 24 * 3600 - 1 }), TOKEN, NOW.getTime())).reason, "expired");
  assert.equal((await prof.verifyInitData(initFor(202, { auth: NOW_S + 3600 }), TOKEN, NOW.getTime())).reason, "expired", "з майбутнього");
  assert.equal((await prof.verifyInitData(sign({ auth_date: String(NOW_S) }), TOKEN, NOW.getTime())).reason, "user");
  assert.equal((await prof.verifyInitData("", TOKEN, NOW.getTime())).ok, false);
  assert.equal((await prof.verifyInitData(initFor(202), "", NOW.getTime())).reason, "no-token");
});

// ---------- поля ----------
test("sanitize: обрізання, межі, порожнє → прибрати, невідомі ключі ігноруються", () => {
  const cur = { id: "p2", name: "Борис", num: 7, pos: ["st"], foot: "r", h: 180, quote: "Стара", phone: "+380 50 000 00 00", tg: "boris" };
  const r = prof.sanitize({ call: "  Боря \n ", num: "10", pos: ["cm", "am", "cm"], foot: "l", h: 185, bd: "1990-02-28", quote: "  Граю\tдо кінця ", phone: "+380 67 111 22 33", name: "Хакер", active: false, prio: 1, tg: "x", top: [{ a: 1e6 }] }, cur, "2026-11-12");
  assert.deepEqual(r.errors, {});
  assert.deepEqual(r.set, { call: "Боря", num: 10, pos: ["cm", "am"], foot: "l", h: 185, bd: "1990-02-28", quote: "Граю до кінця", phone: "+380 67 111 22 33" });
  assert.deepEqual(r.del, []);
  // порожнє — прибрати (лише те, що було)
  const e = prof.sanitize({ call: "", num: "", pos: [], foot: "", h: "", bd: "", quote: "  ", phone: "" }, cur, "2026-11-12");
  assert.deepEqual(e.set, {});
  assert.deepEqual(e.del.sort(), ["foot", "h", "num", "phone", "pos", "quote"]);
  // помилки — по полях
  const bad = prof.sanitize({ call: "x".repeat(31), num: "100", pos: ["gk", "xx"], foot: "both", h: "119", bd: "2026-11-13", quote: "я".repeat(121), phone: "+380-50<script>" }, cur, "2026-11-12");
  assert.deepEqual(Object.keys(bad.errors).sort(), ["bd", "call", "foot", "h", "num", "phone", "pos", "quote"]);
  assert.match(prof.sanitize({ pos: ["gk", "cb", "st"] }, cur, "2026-11-12").errors.pos, /двох/);
  assert.ok(prof.sanitize({ num: "7.5" }, {}, "2026-11-12").errors.num);
  assert.ok(prof.sanitize({ num: -1 }, {}, "2026-11-12").errors.num);
  assert.ok(prof.sanitize({ h: "231" }, {}, "2026-11-12").errors.h);
  assert.ok(prof.sanitize({ bd: "2001-02-29" }, {}, "2026-11-12").errors.bd, "неіснуюча дата");
  assert.ok(prof.sanitize({ bd: "12.05.1990" }, {}, "2026-11-12").errors.bd);
  assert.equal(prof.sanitize({ bd: "2026-11-12" }, {}, "2026-11-12").set.bd, "2026-11-12", "сьогодні — можна");
  assert.ok(prof.sanitize({ phone: "1".repeat(21) }, {}, "2026-11-12").errors.phone);
  assert.ok(prof.sanitize({ call: { x: 1 } }, {}, "2026-11-12").errors.call);
  assert.equal(prof.sanitize({ call: "😀".repeat(30) }, {}, "2026-11-12").set.call.length, 60, "межа — у символах, не в UTF-16");
  assert.equal(prof.sanitize({ num: 0 }, {}, "2026-11-12").set.num, 0);
  // поле не надіслане — не змінюється; збережене організатором значення поза правилами — лишається як є
  const legacy = { quote: "к".repeat(140), phone: "(050) 000-00-00" };
  assert.deepEqual(prof.sanitize({ quote: legacy.quote, phone: legacy.phone }, legacy, "2026-11-12"), { set: {}, del: [], errors: {} });
  assert.deepEqual(prof.sanitize({}, cur, "2026-11-12"), { set: {}, del: [], errors: {} });
  assert.ok(prof.sanitize([], cur, "2026-11-12").errors._);
});

test("POS у profile.js, index.html і profile.html — ті самі коди", () => {
  const codes = (src) => JSON.parse(src.match(/var POS = (\[\[[^;]*\]\]);/)[1]).map((x) => x[0]);
  assert.deepEqual(codes(HTML), prof.POS);
  assert.deepEqual(codes(PAGE), prof.POS);
});

// ---------- ендпоінт /profile з моками ----------
const env = { TG_TOKEN: TOKEN, GH_TOKEN: "github_pat_P", TG_SECRET: "s", GH_REPO: "Stock3/football", GH_BRANCH: "main", SITE_ORIGIN: ORIGIN };
function fixture() {
  return {
    v: 1,
    settings: { org: "p1", worker: "https://bot.example" },
    players: [
      { id: "p1", name: "Аня", active: true, num: 8, tg: "anya", top: [{ id: "t1", d: "2026-11-01", a: 500 }] },
      { id: "p2", name: "Борис", active: true, prio: 2, tg: "boris", pos: ["st"], quote: "Стара", extra: { keep: 1 } },
      { id: "p3", name: "Вова", active: true },
    ],
    games: [{ id: "g1", date: "2026-11-06", y: ["p1"], b: ["p2"], gy: 0, gb: 0, sy: 1, sb: 0 }],
  };
}
function mockWorld(o = {}) {
  const w = { files: { "data.json": JSON.stringify(o.data || fixture(), null, 1) + "\n", "index.html": HTML, "tg.json": JSON.stringify({ chats: { p1: { id: 101, u: "anya" }, p2: { id: 202, u: "boris" } } }) }, tg: [] };
  const gh = initGit(w, { onConflict: o.onConflict });
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); const body = opt.body ? JSON.parse(opt.body) : null;
    const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/")) { w.tg.push(url); return res(200, { ok: true, result: true }); }
    const r = gh(url, opt, body, res);
    if (r) return r;
    throw new Error("Неочікуваний запит " + url);
  };
  return w;
}
const quiet = async (fn) => { const orig = console.log, logs = []; console.log = (...a) => logs.push(a.join(" ")); try { return await fn(logs); } finally { console.log = orig; } };
const call = (method, { init, body, origin = ORIGIN, raw } = {}) => quiet(() => worker.fetch(new Request("https://bot.example/profile", {
  method, headers: { ...(origin ? { Origin: origin } : {}), ...(init != null ? { Authorization: "tma " + init } : {}), ...(body || raw ? { "Content-Type": "application/json" } : {}) },
  ...(body ? { body: JSON.stringify(body) } : raw ? { body: raw } : {}),
}), env, { waitUntil() {} }));
const D = (w) => JSON.parse(w.files["data.json"]);

test("/profile GET: префіл своїх полів; CORS лише для сайту", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = mockWorld();
  const r = await call("GET", { init: initFor(202) });
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.deepEqual(await r.json(), { ok: true, name: "Борис", fields: { pos: ["st"], quote: "Стара" } });
  assert.equal(w.commits.length, 0);
});

test("/profile: невідомий користувач — 403; поганий підпис або протермінований initData — 401; без initData — 401", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = mockWorld();
  let r = await call("GET", { init: initFor(999) });
  assert.equal(r.status, 403);
  assert.equal((await r.json()).error, "Спершу підключись до бота");
  r = await call("POST", { init: initFor(999), body: { call: "X" } });
  assert.equal(r.status, 403);
  const bad = new URLSearchParams(initFor(202)); bad.set("user", JSON.stringify({ id: 101 }));
  assert.equal((await call("POST", { init: bad.toString(), body: { call: "X" } })).status, 401, "підмінений user.id");
  assert.equal((await call("GET", { init: initFor(202, { auth: NOW_S - 25 * 3600 }) })).status, 401);
  assert.equal((await call("GET", {})).status, 401);
  assert.equal(w.commits.length, 0);
});

test("/profile POST: лише свій запис і лише редаговані поля, коміт «Бот: профіль Імʼя»; initData не логується", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = mockWorld();
  const before = D(w);
  const init = initFor(202);
  const [r, logs] = await quiet(async (logs) => [await worker.fetch(new Request("https://bot.example/profile", { method: "POST", headers: { Origin: ORIGIN, Authorization: "tma " + init, "Content-Type": "application/json" },
    body: JSON.stringify({ call: "Боря", num: "9", pos: ["cm"], foot: "l", h: "181", bd: "1991-05-12", quote: "", phone: "+380 50 123 45 67", name: "Злам", active: false, prio: 0, tg: "evil", top: [{ id: "x", a: 9999 }], id: "p1" }) }), env, { waitUntil() {} }), logs]);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { ok: true, saved: true });
  assert.deepEqual(w.commits, [{ message: "Бот: профіль Борис", files: ["data.json"] }]);
  const after = D(w);
  assert.deepEqual(after.players[1], { id: "p2", name: "Борис", active: true, prio: 2, tg: "boris", pos: ["cm"], extra: { keep: 1 }, call: "Боря", num: 9, foot: "l", h: 181, bd: "1991-05-12", phone: "+380 50 123 45 67" });
  assert.deepEqual(after.players[0], before.players[0], "чужий запис не змінено");
  assert.deepEqual(after.players[2], before.players[2]);
  assert.deepEqual(after.games, before.games);
  assert.deepEqual(after.settings, before.settings);
  assert.equal(w.tg.length, 0, "організатору нічого не надсилається");
  assert.ok(!logs.some((l) => l.includes(init) || l.includes("hash") || l.includes(TOKEN)), "initData і токени не логуються");

  // без змін — без коміту
  const r2 = await call("POST", { init, body: { call: "Боря", num: 9 } });
  assert.deepEqual(await r2.json(), { ok: true, saved: false });
  assert.equal(w.commits.length, 1);
});

test("/profile POST: помилки перевірки — 400 з помилками по полях, нічого не записано", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = mockWorld();
  const r = await call("POST", { init: initFor(202), body: { call: "Боря", h: "300", bd: "2030-01-01" } });
  assert.equal(r.status, 400);
  const j = await r.json();
  assert.equal(j.ok, false);
  assert.deepEqual(Object.keys(j.errors).sort(), ["bd", "h"]);
  assert.equal(w.commits.length, 0);
  assert.equal((await call("POST", { init: initFor(202), raw: "{не json" })).status, 400);
  assert.equal((await call("POST", { init: initFor(202), raw: JSON.stringify({ quote: "x".repeat(9000) }) })).status, 413);
});

test("/profile POST: конфлікт (сайт зберіг data.json під час запису) — перечитати й застосувати ще раз", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = mockWorld({ onConflict: (w2) => { const d = JSON.parse(w2.files["data.json"]); d.players[2].num = 77; d.games.push({ id: "g2", date: "2026-11-13", c: ["p3"], y: [], b: [], gy: 0, gb: 0 }); w2.files["data.json"] = JSON.stringify(d, null, 1) + "\n"; } });
  w.conflicts = 1;
  const r = await call("POST", { init: initFor(202), body: { call: "Боря" } });
  assert.equal(r.status, 200);
  assert.equal(w.attempts.length, 2);
  const d = D(w);
  assert.equal(d.players[1].call, "Боря");
  assert.equal(d.players[2].num, 77, "чужа зміна не загублена");
  assert.equal(d.games.length, 2);
});

test("/profile CORS: OPTIONS із сайту — 204 з методами; чужий Origin — 403; інші методи — 405", async () => {
  mockWorld();
  const o = await call("OPTIONS", {});
  assert.equal(o.status, 204);
  assert.equal(o.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.match(o.headers.get("Access-Control-Allow-Methods"), /GET.*POST/);
  assert.match(o.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  assert.equal((await call("OPTIONS", { origin: "https://evil.example" })).status, 403);
  const ev = await call("POST", { origin: "https://evil.example", init: initFor(202), body: { call: "X" } });
  assert.equal(ev.status, 403);
  assert.equal(ev.headers.get("Access-Control-Allow-Origin"), null);
  assert.equal((await call("PUT", { init: initFor(202) })).status, 405);
});

// ---------- точки входу в боті ----------
const C0 = (data = fixture(), o = {}) => core.context({ data, DEF, tg: o.tg || { chats: { p1: { id: 101 }, p2: { id: 202 } } }, now: NOW, site: o.site ?? SITE, rand: () => 0 });
const pm = (text, id) => ({ text, chat: { id, type: "private" }, from: {} });

test("/profile у боті: текст і web_app-кнопка на profile.html; без https-сайту — без кнопки; незнайомцю — «не знаю»", () => {
  const r = core.onMessage(C0(), pm("/profile", 202));
  assert.match(r.msgs[0].text, /профіль/);
  assert.deepEqual(r.msgs[0].kb, { inline_keyboard: [[{ text: "✏️ Редагувати профіль", web_app: { url: SITE + "profile.html" } }]] });
  assert.equal(core.onMessage(C0(fixture(), { site: "http://x/" }), pm("/profile", 202)).msgs[0].kb, undefined);
  assert.match(core.onMessage(C0(), pm("/profile", 999)).msgs[0].text, /не знаю/);
  assert.match(core.onMessage(C0(), pm("щось", 202)).msgs[0].text, /\/profile/, "у підказці команд");
});

test("картка статистики: блок профілю (позиції, нога, зріст, цитата; без телефону), рядки ≤ 32; «✏️» лише на своїй", () => {
  const data = fixture();
  Object.assign(data.players[1], { num: 9, pos: ["am", "cb"], foot: "l", h: 182, phone: "+380501234567", quote: "Граю до останнього свистка, а потім ще <трохи> & пʼю чай" });
  const r = stats.card(C0(data), "p2", "2026", "p2");
  const L = r.text.split("\n");
  assert.deepEqual(L.slice(0, 7), [
    "📊 <b>Борис</b> · #9",
    "🎽 Атакувальний півзахисник",
    "     Центральний захисник",
    "🦶 ліва нога · 📏 182 см",
    "<i>«Граю до останнього свистка, а</i>",
    "<i>потім ще &lt;трохи&gt; &amp; пʼю чай»</i>",
    "Сезон 2026",
  ]);
  assert.ok(!r.text.includes("380"), "телефону немає");
  for (const l of L.slice(1, 6)) assert.ok([...l.replace(/<\/?i>/g, "").replace(/&lt;|&gt;|&amp;/g, "_")].length <= 32, l);
  assert.deepEqual(r.kb.inline_keyboard[1], [{ text: "✏️ Редагувати профіль", web_app: { url: SITE + "profile.html" } }]);
  assert.equal(r.kb.inline_keyboard.at(-1)[0].callback_data, "st:l");
  // чужа картка — блок є, кнопки немає
  const o = stats.card(C0(data), "p2", "2026", "p1");
  assert.equal(o.text.split("\n")[1], "🎽 Атакувальний півзахисник");
  assert.ok(!JSON.stringify(o.kb).includes("web_app"));
  // одна позиція — один рядок; без полів профілю — як раніше
  data.players[1].pos = ["st", "lw"];
  assert.equal(stats.card(C0(data), "p2", "2026").text.split("\n")[1], "🎽 Нападник · Лівий вінгер");
  assert.deepEqual(stats.card(C0(data), "p3", "2026").text.split("\n").slice(0, 2), ["📊 <b>Вова</b>", "Сезон 2026"]);
});

test("webhook: своя картка через «st:<pid>» має кнопку «✏️», чужа — ні", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const w = mockWorld();
  const calls = [];
  const f0 = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { if (String(url).includes("editMessageText")) calls.push(JSON.parse(opt.body)); return f0(url, opt); };
  const press = (data) => quiet(async () => { const waits = []; await worker.fetch(new Request("https://bot.example/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "s" }, body: JSON.stringify({ callback_query: { id: "c", from: { id: 202 }, data, message: { message_id: 5, chat: { id: 202, type: "private" } } } }) }), env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); });
  await press("st:p2");
  assert.ok(JSON.stringify(calls.at(-1).reply_markup).includes(SITE + "profile.html"));
  await press("st:p1");
  assert.ok(!JSON.stringify(calls.at(-1).reply_markup).includes("web_app"));
  assert.equal(w.commits.length, 0);
});

// ---------- звертання: players[].call ----------
test("addr: call || імʼя; у повідомленнях гравцю — call, у списках і позначках — імʼя", () => {
  const data = fixture();
  data.settings.payFrom = "2026-11-01";
  data.players[1].call = "  Боря ";
  const C = C0(data);
  assert.equal(core.addr(C, "p2"), "Боря");
  assert.equal(core.addr(C, "p1"), "Аня");
  assert.equal(core.addr(C, "p404"), "p404");
  // підсумок гри (свіжа гра 06.11): звертання — call, ім'я в полі name (звіти) — справжнє
  const pg = core.postGame(C).msgs.find((m) => m.pid === "p2");
  assert.match(pg.text, /Боря/);
  assert.doesNotMatch(pg.text, /Борис/);
  assert.equal(pg.name, "Борис");
  // нагадування про мінус (вручну)
  assert.match(core.reminders(C, { manual: true, player: "p2" }).msgs[0].text, /Боря/);
  // подяка за поповнення
  data.players[1].top = [{ id: "t9", d: "2026-11-11", a: 100 }];
  assert.match(core.thanks(C0(data)).msgs.find((m) => m.pid === "p2").text, /Боря/);
  // привітання при підключенні
  const hello = core.onMessage(C0(data, { tg: { chats: {} } }), { text: "/start p2", chat: { id: 202, type: "private" }, from: { username: "boris" } });
  assert.match(hello.msgs[0].text, /Привіт, Боря!/);
  // оголошення: звертання — call, список складу — імена
  data.games.push({ id: "g2", date: "2026-11-13", c: ["p2", "p3"], y: [], b: [], gy: 0, gb: 0 });
  const an = core.announce(C0(data), "gather", "g2").msgs.find((m) => m.pid === "p2").text;
  assert.match(an, /Боря/);
  assert.match(an, /Борис, Вова/);
});

test("addr в опитуванні: запрошення й «Буду» — call; «Хто йде» і звіт організатору — імʼя; у тесті «👤 для Імʼя:»", async (t) => {
  const data = fixture();
  data.players[1].call = "Боря";
  const W = { data, tg: { chats: { p1: { id: 101 }, p2: { id: 202 }, p3: { id: 303 } } } };
  const go = (ev) => { const r = poll.step(C0(W.data, { tg: W.tg }), ev); if (r.data) W.data = r.data; if (r.tg) W.tg = r.tg; return r; };
  const r = go({ t: "start", chat: 101 });
  const inv = r.msgs.find((m) => m.pid === "p2" && !m.admin);
  assert.match(inv.text, /Боря/);
  assert.match(r.msgs.find((m) => m.admin).text, /Борис/);
  const y = go({ t: "cb", id: "q", chat: 202, msg: 1, data: "y|" + W.tg.poll.game });
  assert.match(y.msgs.find((m) => m.pid === "p2" && !m.admin).text, /Боря/);
  const who = go({ t: "who", chat: 202 });
  assert.match(who.msgs[0].text, /Борис/);
  assert.doesNotMatch(who.msgs[0].text, /Боря/);
});

test("addr у режимі тесту: позначка «👤 для Борис:», у тексті — «Боря»", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const d = fixture(); d.settings.testMode = true; d.players[1].call = "Боря";
  mockWorld({ data: d });
  const sent = [];
  const f0 = globalThis.fetch;
  globalThis.fetch = async (url, opt) => { if (String(url).includes("sendMessage")) sent.push(JSON.parse(opt.body)); return f0(url, opt); };
  await quiet(async () => { const waits = []; await worker.fetch(new Request("https://bot.example/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "s" }, body: JSON.stringify({ message: { text: "/poll", chat: { id: 101, type: "private" }, from: {} } }) }), env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); });
  const m = sent.find((x) => x.text.startsWith("👤 для Борис:"));
  assert.ok(m, "запрошення Борису пішло адміну з позначкою");
  assert.equal(m.chat_id, 101);
  assert.match(m.text.slice(m.text.indexOf(":") + 1), /Боря/);
});
