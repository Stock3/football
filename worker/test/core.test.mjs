// Тести бота без мережі: node --test worker/test/
// core.js — чисті функції; index.js — з підміненим fetch (моки Telegram, GitHub API, Open-Meteo).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import worker from "../src/index.js";
import { initGit } from "./gh-mock.mjs";
import { BLOCKS } from "../sync.mjs";

const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const DEF = core.parseDef(HTML);
const NOW = new Date("2026-11-11T10:00:00Z"); // середа, 12:00 у Києві

function fixture() {
  return {
    v: 1,
    settings: { payFrom: "2026-11-01", card: "1234567812345678", remind: { on: true, mode: "after", after: 1, times: ["12:00"], quiet: { from: "", to: "" }, every: 2, max: 3 } },
    players: [
      { id: "p1", name: "Аня", active: true },
      { id: "p2", name: "Борис", active: true, tg: "bob" },
      { id: "p3", name: "Вова", active: true, top: [{ id: "t0", d: "2026-10-01", a: 81 }] }, // давнє поповнення: баланс 0, без подяки
      { id: "p4", name: "Гліб", active: true },
      { id: "p5", name: "Дана", active: true },
    ],
    games: [
      { id: "g1", date: "2026-11-06", y: ["p1", "p2"], b: ["p3", "p4"], gy: 0, gb: 0, sy: 3, sb: 2, paid: ["p3"] },
      { id: "g2", date: "2026-11-13", c: ["p1", "p5"], y: ["p2"], b: [], gy: 1, gb: 0 },
    ],
  };
}
const chats = { p1: { id: 101, u: "anya" }, p2: { id: 102, u: "bob" }, p3: { id: 103, u: "" } };
const C0 = (o = {}) => core.context({ data: o.data || fixture(), DEF, tg: o.tg || { chats }, now: o.now || NOW, site: "https://stock3.github.io/football/", rand: () => 0 });
const pm = (text, chat = 900, username = "") => ({ text, chat: { id: chat, type: "private" }, from: { username } });

// ---------- core ----------
test("/start з параметром підключає гравця й вітає", () => {
  const r = core.onMessage(C0({ tg: {} }), pm("/start p1", 555, "anya"));
  assert.equal(r.ops.length, 1);
  assert.deepEqual({ ...r.ops[0], at: undefined }, { op: "link", pid: "p1", id: 555, u: "anya", at: undefined });
  assert.match(r.msgs[0].text, /Привіт, Аня!/);
});
test("/start без параметра — за username з профілю", () => {
  const r = core.onMessage(C0({ tg: {} }), pm("/start", 556, "BOB"));
  assert.equal(r.ops[0].pid, "p2");
});
test("/start: чужий username не може підключитися до профілю з іншим username", () => {
  const r = core.onMessage(C0({ tg: {} }), pm("/start p2", 557, "mallory"));
  assert.equal(r.ops.length, 0);
  assert.match(r.msgs[0].text, /Це посилання для гравця Борис/);
});
test("/start <id>: username належить іншому гравцю → відмова без підключення; свій id і звичайний /start працюють", () => {
  // Борис (p2) має tg «bob»; хтось із цим username відкрив посилання Вови (p3)
  const r = core.onMessage(C0({ tg: {} }), pm("/start p3", 558, "Bob"));
  assert.equal(r.ops.length, 0);
  assert.equal(r.msgs[0].text, "Ти вже є в списку як Борис 🙂 Натисни /start без посилання.");
  // посилання з власним id — підключає
  assert.equal(core.onMessage(C0({ tg: {} }), pm("/start p2", 559, "bob")).ops[0].pid, "p2");
  // звичайний /start за username — як раніше
  assert.equal(core.onMessage(C0({ tg: {} }), pm("/start", 560, "bob")).ops[0].pid, "p2");
  // username, якого немає в профілях, посилання не блокує
  assert.equal(core.onMessage(C0({ tg: {} }), pm("/start p3", 561, "vova")).ops[0].pid, "p3");
});
test("/start: невідомий гравець і невідомий username", () => {
  assert.match(core.onMessage(C0(), pm("/start p99")).msgs[0].text, /Не знайшов такого гравця/);
  assert.match(core.onMessage(C0(), pm("/start", 1, "nobody")).msgs[0].text, /Щоб я знав, хто ти/);
});
const BANK = "https://send.monobank.ua/jar/abc";
const BTN = { inline_keyboard: [[{ text: "💳 Поповнити", web_app: { url: BANK } }]] }; // https-банка → web_app (TOPUP_WEBAPP)
test("/balance: баланс, остання списана гра; кнопка «💳 Поповнити» — завжди, хоч у плюсі; тексту з посиланням немає", () => {
  const data = fixture(); data.settings.bank = BANK;
  data.players[2].top.push({ id: "t1", d: "2026-11-07", a: 19.5 });
  const C = C0({ data });
  const m = (t, chat) => core.onMessage(C, pm(t, chat)).msgs[0];
  assert.equal(m("/balance", 101).text, "💰 Баланс: -81 грн\nОстання списана гра: 06.11, 81 грн");
  assert.deepEqual(m("/balance", 101).kb, BTN, "мінус — кнопка");
  assert.equal(m("/balance", 103).text, "💰 Баланс: 19,5 грн\nОстання списана гра: 06.11, 81 грн");
  assert.deepEqual(m("/balance", 103).kb, BTN, "плюс — кнопка теж");
  assert.deepEqual(m("баланс", 103).kb, BTN, "текстовий тригер");
  assert.ok(!/monobank/.test(m("/balance", 101).text));
  assert.equal(core.onMessage(C, pm("/balance", 999)).msgs[0].kb, undefined);
  assert.match(core.onMessage(C, pm("/balance", 999)).msgs[0].text, /Я тебе ще не знаю/);
  assert.match(m("/status", 101).text, /^Я вмію: .*\/balance — мій баланс, \/topup — поповнити баланс/);
  assert.equal(m("/status", 101).kb, undefined);
  // ще не грав і не поповнював
  assert.equal(core.onMessage(C0({ data, tg: { chats: { ...chats, p5: { id: 105 } } } }), pm("/balance", 105)).msgs[0].text, "💰 Баланс: 0 грн");
});
test("/balance, /topup без банки (порожньо чи не https-посилання): без кнопки, «Посилання на банку ще не налаштоване»", () => {
  for (const bank of [undefined, "", "   ", "monobank.ua/jar/abc"]) {
    const data = fixture(); if (bank !== undefined) data.settings.bank = bank; // у fixture є card — картка кнопкою не стає
    const b = core.onMessage(C0({ data }), pm("/balance", 101)).msgs[0], t = core.onMessage(C0({ data }), pm("/topup", 101)).msgs[0];
    assert.equal(b.text, "💰 Баланс: -81 грн\nОстання списана гра: 06.11, 81 грн\nПосилання на банку ще не налаштоване");
    assert.equal(t.text, "💰 Баланс: -81 грн\nПосилання на банку ще не налаштоване");
    assert.ok(!("kb" in b) && !("kb" in t));
  }
});
test("/topup: баланс і кнопка «💳 Поповнити» (завжди); незнайомцю — підказка", () => {
  const data = fixture(); data.settings.bank = BANK;
  const r = core.onMessage(C0({ data }), pm("/topup", 103)).msgs[0];
  assert.equal(r.text, "💰 Баланс: 0 грн\nЩойно організатор зарахує поповнення, я напишу 🙂");
  assert.deepEqual(r.kb, BTN);
  assert.deepEqual(core.onMessage(C0({ data }), pm("/topup", 101)).msgs[0].kb, BTN);
  assert.deepEqual(core.onMessage(C0({ data }), pm("поповнити", 101)).msgs[0].kb, BTN);
  assert.match(core.onMessage(C0(), pm("/topup", 999)).msgs[0].text, /Я тебе ще не знаю/);
});
test("/stop відключає; невідома команда — підказка з /weather", () => {
  assert.deepEqual(core.onMessage(C0(), pm("/stop", 102)).ops, [{ op: "unlink", pid: "p2" }]);
  assert.match(core.onMessage(C0(), pm("/foo", 102)).msgs[0].text, /\/weather — погода на пʼятницю/);
});
test("/weather і «погода» — будь-кому; без даних — ввічлива відповідь", () => {
  assert.deepEqual(core.onMessage(C0(), pm("/weather@x_bot", 999)).weather, { chat: 999 });
  assert.deepEqual(core.onMessage(C0(), pm("Погода?", 998)).weather, { chat: 998 });
  assert.match(core.weatherReply(C0(), null), /недоступний/);
  assert.equal(core.nextFriday(core.kyiv(NOW)), "2026-11-13");
  assert.equal(core.nextFriday(core.kyiv(new Date("2026-11-13T20:00:00Z"))), "2026-11-13"); // пʼятниця → сьогодні
  assert.equal(core.nextFriday(core.kyiv(new Date("2026-11-14T08:00:00Z"))), "2026-11-20"); // субота → наступна
});
test("не приватні чати й повідомлення без тексту ігноруються", () => {
  assert.deepEqual(core.onMessage(C0(), { text: "/status", chat: { id: 1, type: "group" } }), { msgs: [], ops: [] });
  assert.deepEqual(core.onMessage(C0(), { chat: { id: 1, type: "private" } }), { msgs: [], ops: [] });
});
test("подяка за поповнення — один раз; кілька нових — одним повідомленням; відʼємні, давні й без бота — без подяки", () => {
  const data = fixture();
  data.players[0].top = [{ id: "t1", d: "2026-11-10", a: 50 }, { id: "t2", d: "2026-11-11", a: 50, n: "Monobank" }];
  data.players[1].top = [{ id: "t3", d: "2026-11-10", a: -20, n: "виправлення" }, { id: "t4", d: "2026-10-01", a: 10 }, { id: "t5", d: "2026-11-11", a: 30 }];
  data.players[3].top = [{ id: "t6", d: "2026-11-11", a: 81 }]; // Гліб без бота
  const C = C0({ data });
  const r = core.thanks(C);
  assert.deepEqual(r.msgs.map((m) => m.pid), ["p1", "p2"]);
  assert.equal(r.msgs[0].text, "✅ Аня, зараховано 100 грн, баланс 19 грн. Дякуємо, до пʼятниці ⚽");
  assert.deepEqual(r.msgs[0].ops.map((o) => [o.op, o.gid, o.pid]), [["thx", "t1", "p1"], ["thx", "t2", "p1"]]);
  // Борис і після поповнення в мінусі (−81 − 20 + 10 + 30): до подяки дописано, куди поповнити
  assert.equal(r.msgs[1].text, "✅ Борис, зараховано 30 грн, баланс -61 грн. Дякуємо, до пʼятниці ⚽");
  assert.equal(r.msgs[1].kb, undefined, "подяка без кнопки");
  assert.deepEqual(r.msgs[1].ops.map((o) => o.gid), ["t5"]);
  const tg = core.applyOps(C.tg, r.msgs.flatMap((m) => m.ops), data, C.T.date);
  assert.ok(tg.sent.t1.p1.thx && tg.sent.t5.p2.thx, "прапорці поповнень не прибираються як «зниклі ігри»");
  assert.equal(core.thanks(C0({ data, tg })).msgs.length, 0);
  // нове поповнення — нова подяка
  data.players[0].top.push({ id: "t7", d: "2026-11-11", a: 81 });
  const again = core.thanks(C0({ data, tg }));
  assert.equal(again.msgs.length, 1);
  assert.match(again.msgs[0].text, /^✅ Аня, зараховано 81 грн, баланс 100 грн/);
  // поповнення видалили з data.json — прапорець прибирається
  data.players[0].top = [];
  assert.ok(!core.applyOps(tg, [], data, C.T.date).sent.t1);
});
test("баланс: організатор платить, гості ні; скасовані, заплановані й ігри до payFrom не списуються; знімок ціни; відʼємні поповнення; paid ігнорується", () => {
  const S = { price: 100, payFrom: "2026-11-01", org: "p1" };
  const data = {
    players: [{ id: "p1", name: "Орг" }, { id: "p2", name: "Б", top: [{ id: "a", d: "2026-11-05", a: 200 }, { id: "b", d: "2026-11-06", a: -50, n: "помилка" }, { id: "c", d: "кривий", a: 5 }, { id: "d", d: "2026-11-07", a: "x" }] }],
    games: [
      { id: "g0", date: "2026-10-30", y: ["p1"], b: ["p2"], gy: 3, gb: 2, sy: 1, sb: 0 }, // до початку обліку
      { id: "g1", date: "2026-11-06", y: ["p1"], b: ["p2"], gy: 3, gb: 2, sy: 1, sb: 0, pr: 81, paid: ["p1", "p2"] }, // знімок ціни
      { id: "g2", date: "2026-11-13", y: ["p1"], b: ["p2"], gy: 0, gb: 0, sy: 2, sb: 2 }, // без pr — поточна ціна
      { id: "g3", date: "2026-11-20", y: ["p1"], b: ["p2"], gy: 0, gb: 0, sy: 2, sb: 2, x: true }, // скасована
      { id: "g4", date: "2026-11-27", c: ["p1", "p2"], y: [], b: [], gy: 0, gb: 0 }, // запланована
    ],
  };
  assert.equal(core.BAL.balance(data, S, "p1"), -181, "організатор теж платить");
  assert.equal(core.BAL.balance(data, S, "p2"), 200 - 50 - 81 - 100);
  const I = core.BAL.info(data, S, "p2");
  // того ж дня поповнення йде перед списанням; некоректні записи відкидаються
  assert.deepEqual(I.hist.map((e) => [e.k, e.id, e.a, e.b]), [["top", "a", 200, 200], ["top", "b", -50, 150], ["game", "g1", -81, 69], ["game", "g2", -100, -31]]);
  assert.deepEqual(I.lastTop, { k: "top", id: "b", d: "2026-11-06", a: -50, n: "помилка", b: 150 });
  assert.deepEqual(I.lastGame, { id: "g2", d: "2026-11-13", a: 100 });
  assert.equal(core.BAL.balance(data, { ...S, payFrom: "" }, "p2"), 150, "порожній payFrom — облік вимкнено, лише поповнення");
  assert.equal(core.BAL.balance(data, S, "p9"), 0);
  assert.equal(core.BAL.fmt(-30.5), "-30,5");
  assert.equal(core.BAL.fmt(0.1 + 0.2), "0,3");
});
test("нагадування за розкладом: не двічі за слот, повтор через every", () => {
  let C = C0();
  let r = core.reminders(C);
  assert.deepEqual(r.msgs.map((m) => m.pid).sort(), ["p1", "p2"]); // p3 з балансом 0, p4 без бота
  assert.equal(r.msgs[0].text, "👋 Аня, баланс у мінусі (-81 грн), поповни, будь ласка\nЯк зарахують, я сам скажу «дякую» 😉");
  assert.equal(r.msgs[0].kb, undefined, "банки немає — кнопки немає");
  const dB = fixture(); dB.settings.bank = BANK;
  assert.deepEqual(core.reminders(C0({ data: dB })).msgs.map((m) => m.kb), [BTN, BTN], "кнопка — кожному нагадуванню");
  assert.deepEqual(core.reminders(C0({ data: dB }), { manual: true }).msgs.map((m) => m.kb), [BTN, BTN], "і ручному");
  assert.deepEqual(r.msgs[0].ops, [{ op: "r", gid: "g1", pid: "p1", key: "2026-11-11 12:00" }]);
  assert.deepEqual(r.ops, [{ op: "slots", keys: ["2026-11-11 12:00"] }]);
  let tg = core.applyOps(C.tg, [...r.ops, ...r.msgs.flatMap((m) => m.ops)], C.data, C.T.date);
  assert.equal(core.reminders(C0({ tg, now: new Date("2026-11-11T10:40:00Z") })).msgs.length, 0, "той самий слот");
  assert.equal(core.reminders(C0({ tg, now: new Date("2026-11-12T10:05:00Z") })).msgs.length, 0, "every=2");
  assert.equal(core.reminders(C0({ tg, now: new Date("2026-11-13T10:05:00Z") })).msgs.length, 2, "через 2 дні");
  assert.equal(core.reminders(C0({ now: new Date("2026-11-11T09:55:00Z") })).msgs.length, 0, "до 12:00");
});
test("нагадування вручну: одному або всім, missing — боржники без бота", () => {
  const r = core.reminders(C0({ now: new Date("2026-11-11T22:00:00Z") }), { manual: true });
  assert.deepEqual(r.msgs.map((m) => m.pid).sort(), ["p1", "p2"]);
  assert.deepEqual(r.missing, ["Гліб"]);
  assert.equal(r.msgs[0].ops[0].key, "2026-11-12 manual");
  const one = core.reminders(C0(), { manual: true, player: "p4" });
  assert.equal(one.msgs.length, 0); assert.deepEqual(one.missing, ["Гліб"]);
  assert.equal(core.reminders(C0(), { manual: true, player: "p3" }).msgs.length, 0, "баланс 0 — не нагадуємо");
});
test("нагадування: організатор теж; не більше max на гру; нова гра в мінусі — лічильник знову; поповнив — тиша", () => {
  const data = fixture(); data.settings.org = "p1"; data.settings.remind.every = 1; data.settings.remind.max = 2;
  const day = (d) => new Date(`2026-11-${d}T10:05:00Z`);
  let tg = { chats };
  const run = (now) => { const C = C0({ data, tg, now }); const r = core.reminders(C); tg = core.applyOps(C.tg, [...r.ops, ...r.msgs.flatMap((m) => m.ops)], data, C.T.date); return r.msgs.map((m) => m.pid).sort(); };
  assert.deepEqual(run(day(11)), ["p1", "p2"], "організатор у мінусі теж отримує");
  assert.deepEqual(run(day(12)), ["p1", "p2"]);
  assert.deepEqual(run(day(13)), [], "max = 2 на гру");
  // зіграли ще одну гру, обидва досі в мінусі; Борис поповнив
  data.games[1] = { id: "g2", date: "2026-11-13", y: ["p1"], b: ["p2"], gy: 0, gb: 0, sy: 1, sb: 1 };
  data.players[1].top = [{ id: "t1", d: "2026-11-14", a: 200 }];
  assert.deepEqual(run(day(14)), ["p1"], "нова гра — знову; Борис у плюсі (38)");
  assert.match(core.reminders(C0({ data, now: day(14) }), { manual: true }).msgs[0].text, /Аня, баланс у мінусі \(-162 грн\)/);
});
test("gather/cancel — лише гравцям цієї гри", () => {
  for (const kind of ["gather", "cancel"]) {
    const r = core.announce(C0(), kind, "g2");
    assert.deepEqual(r.msgs.map((m) => m.pid).sort(), ["p1", "p2"]); // p3 підключений, але не в грі
    assert.deepEqual(r.missing, ["Дана"]);
    assert.equal(r.msgs[0].text, core.fill(DEF[kind][0], { name: "Аня", date: "13 листопада", day: "пʼятниця", time: "21:00", place: "штучне поле Буковини", count: 4, list: "Аня, Дана, Борис + 1 гість", site: "https://stock3.github.io/football/" }));
  }
  assert.equal(core.announce(C0(), "gather", "nope").error, "Гру не знайдено");
});
test("applyOps: один чат — один гравець, прибирання зниклих ігор і старих слотів", () => {
  const s = core.applyOps({ chats: { p1: { id: 7 } }, sent: { gone: { p1: { r: ["x"] } }, g1: { p2: { r: [] } } }, slots: ["2026-10-01 12:00", "2026-11-10 12:00"], offset: 5 },
    [{ op: "link", pid: "p2", id: 7, u: "", at: "t" }], fixture(), "2026-11-11");
  assert.deepEqual(Object.keys(s.chats), ["p2"]);
  assert.deepEqual(s.sent, {});
  assert.deepEqual(s.slots, ["2026-11-10 12:00"]);
  assert.ok(!("offset" in s));
});
test("старі налаштування без нових полів працюють (DEF)", () => {
  const data = fixture(); data.settings = { payFrom: "2026-11-01", remind: { on: true, after: 1, every: 2, max: 3, hour: 12 } };
  const C = C0({ data });
  assert.deepEqual(C.S.remind.times, ["12:00"]);
  assert.equal(C.S.time, "21:00");
  assert.equal(core.reminders(C).msgs.length, 2);
});
for (const [tag, file] of BLOCKS) {
  test(`worker/src/${file} збігається з блоком /*${tag}*/ в index.html (інакше: node worker/sync.mjs)`, () => {
    const re = new RegExp("/\\*" + tag + "\\*/[\\s\\S]*?/\\*/" + tag + "\\*/");
    const lf = (s) => s.replace(/\r\n/g, "\n");
    const copy = lf(fs.readFileSync(path.join(dir, "..", "src", file), "utf8")).match(re);
    assert.ok(copy, `у src/${file} немає блоку`);
    assert.equal(copy[0], lf(HTML).match(re)[0]);
  });
}
test("баланс на сайті й у боті — той самий код: блок BAL з index.html дає ті самі числа", () => {
  const src = HTML.match(/\/\*BAL\*\/[\s\S]*?\/\*\/BAL\*\//)[0];
  const SITE = new Function("return (" + src + ")();")();
  const data = fixture(); data.games[0].pr = 70; data.players[0].top = [{ id: "x", d: "2026-11-06", a: 33.3 }];
  for (const p of data.players) assert.deepEqual(SITE.info(data, data.settings, p.id), core.BAL.info(data, data.settings, p.id));
});

// ---------- index.js з моками ----------
const SECRET = "s3cr3t-webhook", TGT = "123456:TG-TOKEN-XYZ", GHT = "github_pat_WORKER_TOKEN";
const env = { TG_TOKEN: TGT, GH_TOKEN: GHT, TG_SECRET: SECRET, GH_REPO: "Stock3/football", GH_BRANCH: "main", SITE_ORIGIN: "https://stock3.github.io" };
function mockWorld({ data = fixture(), tg = { chats }, conflicts = 0, onConflict } = {}) {
  // GitHub — test/gh-mock.mjs: w.commits — коміти бота, w.attempts — спроби оновити гілку; conflicts — скільки наступних відхилити
  const w = { files: { "data.json": JSON.stringify(data), "index.html": HTML, "tg.json": JSON.stringify(tg) }, sent: [], tgCalls: [], conflicts, logs: [], om: 0, ens: 0, mid: 500 };
  w.onConflict = onConflict;
  const gh = initGit(w, { onConflict: (w2) => w2.onConflict && w2.onConflict(w2) });
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); const body = opt.body ? JSON.parse(opt.body) : null; const hdr = opt.headers || {};
    const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/bot")) {
      assert.ok(url.includes(TGT));
      const method = url.split("/").pop(); w.tgCalls.push({ method, body });
      if (method === "sendMessage") {
        if (w.blocked && w.blocked.includes(body.chat_id)) return res(403, { ok: false, description: "Forbidden: bot was blocked by the user" });
        w.sent.push(body); return res(200, { ok: true, result: { message_id: ++w.mid } });
      }
      if (method === "getWebhookInfo") return res(200, { ok: true, result: { url: "https://bot.example/tg", pending_update_count: 0 } });
      return res(200, { ok: true, result: true });
    }
    if (url.startsWith("https://api.open-meteo.com/")) { w.om++; return w.omJson ? res(200, w.omJson) : res(500, {}); }
    if (url.startsWith("https://ensemble-api.open-meteo.com/")) { w.ens++; return w.ensJson ? res(200, w.ensJson) : res(500, {}); }
    if (url.startsWith("https://api.github.com/repos/Stock3/football/")) {
      assert.equal(hdr.Authorization, "Bearer " + GHT);
      assert.ok(hdr["User-Agent"]);
      const r = gh(url, opt, body, res);
      if (r) return r;
    }
    if (url === "https://api.github.com/repos/Stock3/football") {
      const t = hdr.Authorization;
      if (t === "Bearer owner-token") return res(200, { permissions: { push: true } });
      if (t === "Bearer reader-token") return res(200, { permissions: { push: false, pull: true } });
      return res(401, { message: "Bad credentials" });
    }
    throw new Error("Неочікуваний запит " + url);
  };
  return w;
}
const ctxMock = () => { const p = []; return { waitUntil: (x) => p.push(x), done: () => Promise.all(p) }; };
const req = (url, opt = {}) => new Request("https://bot.shtuchka.workers.dev" + url, opt);
const tgState = (w) => JSON.parse(w.files["tg.json"]);
async function quiet(fn) { const logs = [], orig = console.log; console.log = (...a) => logs.push(a.join(" ")); try { await fn(); } finally { console.log = orig; } return logs; }

test("webhook: невалідний секрет → 403, без обробки", async () => {
  const w = mockWorld(), c = ctxMock();
  const r = await worker.fetch(req("/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "wrong" }, body: JSON.stringify({ message: pm("/status", 101) }) }), env, c);
  assert.equal(r.status, 403); await c.done(); assert.equal(w.sent.length, 0);
  const r2 = await worker.fetch(req("/tg", { method: "POST", body: "{}" }), env, c);
  assert.equal(r2.status, 403);
});
test("webhook: /start одразу 200, далі підключення й запис tg.json", async () => {
  const w = mockWorld({ tg: {} }), c = ctxMock();
  const r = await worker.fetch(req("/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify({ update_id: 1, message: pm("/start p5", 505, "dana") }) }), env, c);
  assert.equal(r.status, 200);
  await c.done();
  assert.match(w.sent[0].text, /Привіт, Дана/);
  assert.equal(tgState(w).chats.p5.id, 505);
  assert.deepEqual(w.commits, [{ message: "Бот: підключено Дана", files: ["tg.json"] }]);
});
test("webhook: /balance не пише tg.json; /weather при помилці Open-Meteo відповідає", async () => {
  const w = mockWorld(), c = ctxMock();
  const h = { "X-Telegram-Bot-Api-Secret-Token": SECRET };
  await worker.fetch(req("/tg", { method: "POST", headers: h, body: JSON.stringify({ message: pm("/balance", 102) }) }), env, c);
  await worker.fetch(req("/tg", { method: "POST", headers: h, body: JSON.stringify({ message: pm("/weather", 9999) }) }), env, c);
  await quiet(() => c.done());
  assert.equal(w.attempts.length, 0);
  assert.match(w.sent.find((m) => m.chat_id === 102).text, /^💰 Баланс: -81 грн/);
  assert.match(w.sent.find((m) => m.chat_id === 9999).text, /недоступний/);
  assert.equal(w.om, 1);
});
test("webhook: /weather — картка гри й таблиця 15–23 у HTML (parse_mode HTML); ансамбль і моделі — паралельно", async () => {
  const time = [], mk = (v) => time.map(() => v), h = {};
  for (let d = -1; d < 10; d++) for (let i = 0; i < 24; i++) time.push(new Date(Date.now() + d * 864e5).toISOString().slice(0, 10) + "T" + String(i).padStart(2, "0") + ":00");
  for (const m of ["icon_eu", "ecmwf_ifs", "ukmo_global_deterministic_10km"]) Object.assign(h, { ["temperature_2m_" + m]: mk(5), ["apparent_temperature_" + m]: mk(2), ["precipitation_" + m]: mk(0), ["snowfall_" + m]: mk(0), ["precipitation_probability_" + m]: mk(20), ["weather_code_" + m]: mk(3), ["wind_speed_10m_" + m]: mk(3), ["wind_gusts_10m_" + m]: mk(7) });
  const ens = { time }; for (let j = 0; j < 10; j++) ens["precipitation_member" + String(j + 1).padStart(2, "0") + "_ecmwf_ifs025_ensemble"] = mk(j < 3 ? 0.4 : 0);
  for (const withEns of [true, false]) {
    const w = mockWorld(), c = ctxMock();
    w.omJson = { hourly: { time, ...h } }; if (withEns) w.ensJson = { hourly: ens };
    await worker.fetch(req("/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify({ message: pm("/weather", 9999) }) }), env, c);
    await quiet(() => c.done());
    assert.equal(w.om, 1); assert.equal(w.ens, 1);
    const m = w.sent.find((x) => x.chat_id === 9999);
    assert.equal(m.parse_mode, "HTML");
    const pp = withEns ? "30%" : "20%"; // ансамбль: 3 з 10 членів; без нього — медіана моделей
    const L = m.text.split("\n");
    assert.match(L[0], /^🌦 Погода · пт, \d\d\.\d\d( · .+)?$/);
    assert.deepEqual(L.slice(1, 5), ["🕘 Гра 21:00–22:30 ☁️", "🌡 +5°, відчувається +2°", "✅ На гру сухо · " + pp, "💨 3 м/с, пориви до 7"]);
    assert.ok(L[5].startsWith("<pre>год "));
    assert.equal(L[6], "15  +5°  (+2)  0,0  " + pp + "   3 ☁️");
    assert.match(L.at(-1), /^Оновлено \d\d:\d\d · ICON-EU, ECMWF, UKMO$/);
    assert.ok(L.at(-2).endsWith("</pre>"));
  }
});
test("tg.json: конфлікт (гілку змінено) → перечитати, застосувати знову (зберігаються обидві зміни)", async () => {
  const w = mockWorld({ tg: { chats: {} }, conflicts: 1, onConflict: (w) => { w.files["tg.json"] = JSON.stringify({ chats: { p3: { id: 103 } }, sent: {}, slots: [] }); } }), c = ctxMock();
  const logs = await quiet(async () => {
    await worker.fetch(req("/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify({ message: pm("/start p1", 101, "anya") }) }), env, c);
    await c.done();
  });
  assert.equal(w.attempts.length, 2);
  assert.equal(w.commits.length, 1);
  assert.deepEqual(Object.keys(tgState(w).chats).sort(), ["p1", "p3"]);
  assert.ok(logs.some((l) => /tg\.json: конфлікт \(гілку змінено\), спроба 2/.test(l)));
});
test("tg.json: три конфлікти поспіль — помилка в лог, без зациклення", async () => {
  const w = mockWorld({ tg: { chats: {} }, conflicts: 5 }), c = ctxMock();
  const logs = await quiet(async () => {
    await worker.fetch(req("/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify({ message: pm("/start p1", 101, "anya") }) }), env, c);
    await c.done();
  });
  assert.equal(w.attempts.length, 3);
  assert.equal(w.commits.length, 0);
  assert.ok(logs.some((l) => /webhook: GitHub запис tg\.json: конфлікт/.test(l)), logs.join("\n"));
});
test("/notify: без токена 401, без права запису 403, CORS", async () => {
  mockWorld();
  const o = { Origin: "https://stock3.github.io", "content-type": "application/json" };
  let r = await worker.fetch(req("/notify", { method: "POST", headers: o, body: '{"mode":"thanks"}' }), env, ctxMock());
  assert.equal(r.status, 401);
  r = await worker.fetch(req("/notify", { method: "POST", headers: { ...o, Authorization: "Bearer reader-token" }, body: '{"mode":"thanks"}' }), env, ctxMock());
  assert.equal(r.status, 403);
  assert.equal(r.headers.get("Access-Control-Allow-Origin"), "https://stock3.github.io");
  r = await worker.fetch(req("/notify", { method: "POST", headers: { ...o, Authorization: "Bearer garbage" }, body: '{"mode":"thanks"}' }), env, ctxMock());
  assert.equal(r.status, 401);
  r = await worker.fetch(req("/notify", { method: "OPTIONS", headers: { Origin: "https://stock3.github.io" } }), env, ctxMock());
  assert.equal(r.status, 204);
  assert.match(r.headers.get("Access-Control-Allow-Headers"), /Authorization/);
  r = await worker.fetch(req("/notify", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }), env, ctxMock());
  assert.equal(r.status, 403);
});
test("/notify thanks / remind / gather / cancel", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW }); // вікно подяк (21 день) рахується від сьогодні
  const data = fixture();
  data.players[0].top = [{ id: "t9", d: "2026-11-10", a: 81 }]; data.players[2].top.push({ id: "t8", d: "2026-11-10", a: 10 });
  const w = mockWorld({ data });
  const call = async (b) => { const r = await worker.fetch(req("/notify", { method: "POST", headers: { Origin: "https://stock3.github.io", Authorization: "Bearer owner-token" }, body: JSON.stringify(b) }), env, ctxMock()); return { status: r.status, j: await r.json() }; };
  await quiet(async () => {
    let r = await call({ mode: "thanks" });
    assert.deepEqual(r.j.sent.sort(), ["Аня", "Вова"]);
    assert.equal(tgState(w).sent.t9.p1.thx > "", true);
    assert.equal(w.commits.at(-1).message, "Бот: подяки за поповнення");
    r = await call({ mode: "thanks" });
    assert.deepEqual(r.j.sent, [], "повторно не дякує");
    r = await call({ mode: "remind", player: "" });
    assert.deepEqual(r.j, { ok: true, sent: ["Борис"], missing: ["Гліб"] });
    r = await call({ mode: "gather", game: "g2" });
    assert.deepEqual(r.j, { ok: true, sent: ["Аня", "Борис"], missing: ["Дана"] });
    r = await call({ mode: "cancel", game: "g2" });
    assert.deepEqual(r.j.sent, ["Аня", "Борис"]);
    r = await call({ mode: "gather", game: "nope" });
    assert.equal(r.status, 404);
    r = await call({ mode: "bad" });
    assert.equal(r.status, 400);
  });
});
test("/notify unlink: потрібен токен; привʼязка прибирається, гравцю нічого не пишемо; повторно — ok без запису", async () => {
  const w = mockWorld();
  const o = { Origin: "https://stock3.github.io", "content-type": "application/json" };
  const call = async (b, auth) => { const r = await worker.fetch(req("/notify", { method: "POST", headers: { ...o, ...(auth === null ? {} : { Authorization: "Bearer " + (auth || "owner-token") }) }, body: JSON.stringify(b) }), env, ctxMock()); return { status: r.status, j: await r.json() }; };
  await quiet(async () => {
    assert.equal((await call({ mode: "unlink", player: "p3" }, null)).status, 401);
    assert.equal((await call({ mode: "unlink", player: "p3" }, "reader-token")).status, 403);
    assert.deepEqual(Object.keys(tgState(w).chats), ["p1", "p2", "p3"], "без прав привʼязка лишається");
    assert.equal(w.attempts.length, 0);
    assert.equal((await call({ mode: "unlink" })).status, 400);
    let r = await call({ mode: "unlink", player: "p3" });
    assert.deepEqual(r, { status: 200, j: { ok: true, unlinked: true } });
    assert.deepEqual(Object.keys(tgState(w).chats), ["p1", "p2"]);
    assert.deepEqual(w.commits.map((c) => c.message), ["Бот: відключено Вова"]);
    assert.equal(w.sent.length, 0, "повідомлення гравцю немає");
    r = await call({ mode: "unlink", player: "p3" });
    assert.deepEqual(r.j, { ok: true, unlinked: false });
    assert.equal(w.commits.length, 1);
  });
});
test("cron: нагадування за розкладом один раз за слот", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const data = fixture(); data.settings.remind.times = ["00:00"];
  data.players[2].top.push({ id: "t8", d: "2026-11-10", a: 5 });
  // підсумок гри g1 уже надіслано — тут перевіряємо лише нагадування й подяки
  const w = mockWorld({ data, tg: { chats, sent: { g1: { p1: { pg: "t", r: [] }, p2: { pg: "t", r: [] }, p3: { pg: "t", r: [] } } } } });
  for (let i = 0; i < 2; i++) { const c = ctxMock(); await quiet(async () => { await worker.scheduled({}, env, c); await c.done(); }); }
  // нагадування Ані й Борису + подяка-страховка Вові (поповнення внесено, подяки ще не було); другий запуск — нічого
  assert.deepEqual(w.sent.map((m) => m.chat_id).sort(), [101, 102, 103]);
  assert.match(w.sent.find((m) => m.chat_id === 103).text, /Вова, .*зараховано 5 грн, баланс 5 грн\./);
  // + тихий початковий стан досягнень (перший cron після релізу)
  assert.deepEqual(w.commits, [{ message: "Бот: подяки за поповнення; нагадування", files: ["tg.json"] }, { message: "Бот: досягнення: початковий стан", files: ["tg.json"] }]);
});
test("/setup: ключ, webhook з секретом, команди; /health", async () => {
  const w = mockWorld();
  assert.equal((await worker.fetch(req("/setup?key=nope"), env, ctxMock())).status, 403);
  const r = await worker.fetch(req("/setup?key=" + SECRET), env, ctxMock());
  const t = await r.text();
  assert.match(t, /setWebhook https:\/\/bot\.shtuchka\.workers\.dev\/tg: OK/);
  assert.match(t, /setMyCommands: OK/);
  assert.match(t, /GitHub data\.json: OK/);
  const sw = w.tgCalls.find((x) => x.method === "setWebhook").body;
  assert.deepEqual(sw, { url: "https://bot.shtuchka.workers.dev/tg", secret_token: SECRET, allowed_updates: ["message", "callback_query"], drop_pending_updates: false });
  // /poll і /endpoll — лише для організатора, у публічному меню їх немає
  assert.deepEqual(w.tgCalls.find((x) => x.method === "setMyCommands").body.commands.map((c) => c.command), ["who", "in", "out", "balance", "topup", "weather", "stats", "profile", "stop"]);
  const h = await worker.fetch(req("/health"), env, ctxMock());
  assert.equal(await h.text(), "ok");
  assert.equal((await worker.fetch(req("/nope"), env, ctxMock())).status, 404);
});
test("токени ніколи не потрапляють у лог", async () => {
  mockWorld({ tg: { chats: {} }, conflicts: 5 });
  globalThis.fetch = ((f) => async (url, opt) => { if (String(url).includes("sendMessage")) return new Response(JSON.stringify({ ok: false, description: "Forbidden: bot was blocked by the user" }), { status: 403 }); return f(url, opt); })(globalThis.fetch);
  const c = ctxMock();
  const logs = await quiet(async () => {
    await worker.fetch(req("/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify({ message: pm("/start p1", 101, "anya") }) }), env, c);
    await worker.fetch(req("/setup?key=" + SECRET), env, c);
    await c.done();
  });
  const all = logs.join("\n");
  assert.ok(all.length > 0);
  for (const s of [TGT, GHT, SECRET, "owner-token"]) assert.ok(!all.includes(s), "у лозі є секрет");
  assert.match(all, /Telegram sendMessage: Forbidden: bot was blocked by the user/);
});

// ---------- опитування через index.js ----------
// p1 — організатор (чат 101); гра ще не створена — /poll створить її в data.json
// «сьогодні» — четвер 12 листопада 2026, 11:00 у Києві: найближча гра — пʼятниця 13 листопада
const clock = (t) => t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-11-12T09:00:00Z") });
function pollWorld(o = {}) {
  const data = fixture();
  data.settings.org = "p1";
  data.games = [data.games[0]];
  return mockWorld({ data, tg: { chats }, ...o });
}
const hook = (body) => worker.fetch(req("/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(body) }), env, ctxMockRun);
let ctxMockRun;
async function tgUpdate(body) { ctxMockRun = ctxMock(); const r = await hook(body); await ctxMockRun.done(); return r; }
const dataState = (w) => JSON.parse(w.files["data.json"]);

test("webhook: /poll → гра в data.json, запрошення з кнопками, стан у tg.json; кнопка «Буду» → c, редагування, answerCallbackQuery", async (t) => {
  clock(t);
  const w = pollWorld();
  await quiet(async () => {
    await tgUpdate({ message: pm("/poll", 101) });
    const g = dataState(w).games.find((x) => x.id === "g20261113");
    assert.ok(g, "гру створено");
    // одна подія — один коміт з обома файлами; другий крок — id розісланих запрошень
    assert.equal(w.commits.length, 2);
    assert.deepEqual(w.commits[1], { message: "Бот: запрошення доставлено", files: ["tg.json"] });
    assert.deepEqual(w.commits[0].files, ["data.json", "tg.json"]);
    assert.match(w.commits[0].message, /^Бот: нова гра 2026-11-13; /);
    const poll = tgState(w).poll;
    assert.equal(poll.game, "g20261113");
    // 5 активних: p1, p2, p3 мають бота; p4, p5 — без бота (організатору 📵)
    const inv = w.sent.filter((m) => m.reply_markup);
    assert.deepEqual(inv.map((m) => m.chat_id).sort(), [101, 102, 103]);
    assert.match(w.sent.find((m) => m.chat_id === 101 && !m.reply_markup).text, /📵 Гліб без бота/);
    w.sent.length = 0; w.tgCalls.length = 0;
    await tgUpdate({ callback_query: { id: "cb1", from: { id: 102 }, data: "y|g20261113", message: { message_id: 9, chat: { id: 102, type: "private" } } } });
  });
  assert.deepEqual(dataState(w).games.find((x) => x.id === "g20261113").c, ["p2"]);
  assert.equal(tgState(w).poll.inv.p2.ans, "yes");
  const ans = w.tgCalls.find((x) => x.method === "answerCallbackQuery");
  assert.equal(ans.body.callback_query_id, "cb1");
  const ed = w.tgCalls.find((x) => x.method === "editMessageText");
  assert.equal(ed.body.message_id, 9);
  assert.equal(ed.body.text, "Ти в грі ✅ (1/10)");
  assert.match(w.sent.find((m) => m.chat_id === 101).text, /✅ Борис — буде \(1\/10\)/);
});
test("webhook: конфлікт на оновленні гілки (сайт зберіг data.json) → перечитати й перерахувати; один коміт, гравець не дублюється", async (t) => {
  clock(t);
  const w = pollWorld();
  await quiet(() => tgUpdate({ message: pm("/poll", 101) }));
  w.commits.length = 0; w.attempts.length = 0; w.tgCalls.length = 0; w.sent.length = 0;
  // поки бот рахував, сайт зберіг data.json (додав Аню вручну) — гілка пішла вперед, PATCH ref не fast-forward
  w.conflicts = 1;
  w.onConflict = (w2) => { const d = JSON.parse(w2.files["data.json"]); d.games.find((x) => x.id === "g20261113").y = ["p1"]; w2.files["data.json"] = JSON.stringify(d); };
  const logs = await quiet(() => tgUpdate({ callback_query: { id: "cb2", data: "y|g20261113", message: { message_id: 3, chat: { id: 102 } } } }));
  const g = dataState(w).games.find((x) => x.id === "g20261113");
  assert.deepEqual(g.c, ["p2"]); assert.deepEqual(g.y, ["p1"]);
  assert.equal(tgState(w).poll.inv.p2.ans, "yes");
  assert.ok(logs.some((l) => /опитування: конфлікт \(гілку змінено\), спроба 2/.test(l)), logs.join("\n"));
  assert.equal(w.attempts.length, 2);
  assert.deepEqual(w.commits, [{ message: "Бот: Борис буде", files: ["data.json", "tg.json"] }]);
  assert.equal(w.tgCalls.filter((x) => x.method === "answerCallbackQuery").length, 1);
  assert.equal(w.sent.filter((m) => m.chat_id === 101 && /Борис — буде/.test(m.text)).length, 1, "звіт — один раз, після коміту");
});
test("webhook: data.json змінено між читанням і записом (sha блоба в дереві інший) → перерахувати без зайвого PATCH", async (t) => {
  clock(t);
  const w = pollWorld();
  await quiet(() => tgUpdate({ message: pm("/poll", 101) }));
  w.commits.length = 0; w.attempts.length = 0;
  // сайт зберігає data.json саме тоді, коли бот уже прочитав файли (на першому GET гілки)
  const orig = globalThis.fetch; let once = true;
  globalThis.fetch = async (url, opt = {}) => {
    if (once && String(url).endsWith("/git/ref/heads/main")) {
      once = false;
      const d = JSON.parse(w.files["data.json"]); d.games.find((x) => x.id === "g20261113").b = ["p3"]; w.files["data.json"] = JSON.stringify(d);
    }
    return orig(url, opt);
  };
  const logs = await quiet(() => tgUpdate({ callback_query: { id: "cb3", data: "y|g20261113", message: { message_id: 3, chat: { id: 102 } } } }));
  const g = dataState(w).games.find((x) => x.id === "g20261113");
  assert.deepEqual(g.c, ["p2"]); assert.deepEqual(g.b, ["p3"]);
  assert.ok(logs.some((l) => /опитування: конфлікт \(data\.json змінено\)/.test(l)), logs.join("\n"));
  assert.equal(w.attempts.length, 1);
  assert.equal(w.commits.length, 1);
});
test("webhook: крок лише зі станом опитування (tg.json) → один коміт лише з tg.json, примітка опитування", async (t) => {
  clock(t);
  const w = pollWorld();
  await quiet(() => tgUpdate({ message: pm("/poll", 101) }));
  w.commits.length = 0;
  const data0 = w.files["data.json"];
  await quiet(() => tgUpdate({ callback_query: { id: "cb4", data: "l|g20261113", message: { message_id: 3, chat: { id: 102 } } } }));
  assert.equal(tgState(w).poll.inv.p2.ans, "later");
  assert.equal(w.files["data.json"], data0, "data.json не змінено");
  assert.deepEqual(w.commits, [{ message: "Бот: Борис пізніше", files: ["tg.json"] }]);
});
test("webhook: запрошення не дійшло (бот заблокований) → 📵 організатору, місце тримається", async (t) => {
  clock(t);
  const w = pollWorld(); w.blocked = [103];
  await quiet(() => tgUpdate({ message: pm("/poll", 101) }));
  assert.equal(tgState(w).poll.inv.p3.nobot, true);
  assert.ok(w.sent.some((m) => m.chat_id === 101 && /📵 Вова без бота/.test(m.text)));
});
test("webhook: /out → причина → вихід зі складу; /who; не організатор — /poll заборонено", async (t) => {
  clock(t);
  const w = pollWorld();
  await quiet(async () => {
    await tgUpdate({ message: pm("/poll", 101) });
    await tgUpdate({ callback_query: { id: "c", data: "y|g20261113", message: { message_id: 3, chat: { id: 102 } } } });
    w.sent.length = 0;
    await tgUpdate({ message: pm("/poll", 102) });
    assert.equal(w.sent.at(-1).text, "Ця команда лише для організатора");
    await tgUpdate({ message: pm("/who", 103) });
    assert.match(w.sent.at(-1).text, /✅ Буде \(1\): Борис/);
    await tgUpdate({ message: pm("/out", 102) });
    assert.match(w.sent.at(-1).text, /Напиши причину/);
    await tgUpdate({ message: pm("температура", 102) });
  });
  assert.deepEqual(dataState(w).games.find((x) => x.id === "g20261113").c, []);
  assert.ok(w.sent.some((m) => m.chat_id === 101 && /🚫 Борис скасував: температура/.test(m.text)));
});
test("/notify sync: рахунок внесено → підсумок гри з оплатою (один раз), опитування закривається", async (t) => {
  clock(t);
  const data = fixture(); data.settings.org = "p1";
  data.games[0].paid = ["p3"];
  const w = mockWorld({ data, tg: { chats, poll: { game: "g1", open: true, startedAt: "x", announced: null, short: false, queueFront: [], inv: {} } } });
  const call = async (b) => { const r = await worker.fetch(req("/notify", { method: "POST", headers: { Origin: "https://stock3.github.io", Authorization: "Bearer owner-token" }, body: JSON.stringify(b) }), env, ctxMock()); return r.json(); };
  let j;
  await quiet(async () => { j = await call({ mode: "sync", game: "g1" }); });
  // g1 зіграна 3:2: жовті Аня (p1, організатор) і Борис — перемога; Вова оплатив — йому лише подяка; Гліб без бота
  assert.deepEqual(j.sent.sort(), ["Аня", "Борис", "Вова"]);
  assert.match(w.sent.find((m) => m.chat_id === 103).text, /Вова/);  assert.deepEqual(j.missing, ["Гліб"]);
  assert.match(w.sent.find((m) => m.chat_id === 102).text, /^(🏆 Борис, класна гра — перемога 3:2!|💪 Три очки наші, 3:2!)/); // текст обирається випадково
  assert.equal(tgState(w).poll.open, false);
  assert.ok(tgState(w).sent.g1.p2.pg);
  await quiet(async () => { j = await call({ mode: "played", game: "g1" }); });
  assert.deepEqual(j.sent, [], "вдруге не надсилає");
});

// ---------- списання з балансу вручну (players[].top з прапорцем w) ----------
const WD = { id: "w1", d: "2026-11-10", a: -100, n: "футбол 17.12 поза графіком", w: true };
function wdData(...entries) {
  const data = fixture(); data.settings.bank = BANK;
  data.players[2].top.push(...(entries.length ? entries : [WD])); // Вова: 81 поповнення − 81 за гру, далі списання
  return data;
}
// поповнення й підсумок гри вже надіслані — лишаються самі списання
const wdTg = () => ({ chats, sent: { t0: { p3: { thx: "t" } }, g1: { p1: { pg: "t" }, p2: { pg: "t" }, p3: { pg: "t" } } } });

test("списання: баланс рахується тим самим BAL, w видно в історії, «останнє поповнення» — не списання; сайт = бот", () => {
  const data = wdData(WD, { id: "c1", d: "2026-11-11", a: -5, n: "помилка" });
  const S = core.settings(data, DEF), I = core.BAL.info(data, S, "p3");
  assert.equal(I.bal, -105);
  assert.deepEqual(I.hist.find((e) => e.id === "w1"), { k: "top", id: "w1", d: "2026-11-10", a: -100, n: WD.n, w: true, b: -100 });
  assert.equal(I.hist.find((e) => e.id === "c1").w, undefined);
  assert.equal(I.lastTop.id, "c1", "тихе виправлення — як і раніше");
  assert.equal(core.BAL.info(wdData(), S, "p3").lastTop.id, "t0");
  const SITE = new Function("return (" + HTML.match(/\/\*BAL\*\/[\s\S]*?\/\*\/BAL\*\//)[0] + ")();")();
  for (const p of data.players) assert.deepEqual(SITE.info(data, S, p.id), core.BAL.info(data, S, p.id));
});
test("списання: одне повідомлення на запис і лише раз; мінус — кнопка «💳 Поповнити»; applyOps тримає sent.wd", () => {
  const C = C0({ data: wdData(), tg: wdTg() });
  const r = core.withdrawals(C);
  assert.equal(r.msgs.length, 1);
  assert.equal(r.msgs[0].chat, 103);
  assert.equal(r.msgs[0].text, "💸 Списано 100 грн — футбол 17.12 поза графіком. Баланс -100 грн");
  assert.deepEqual(r.msgs[0].kb, BTN);
  assert.deepEqual(r.msgs[0].ops, [{ op: "wd", gid: "w1", pid: "p3", at: NOW.toISOString() }]);
  assert.equal(core.describeOps(r.msgs[0].ops, C.data), "списання з балансу");
  assert.equal(core.thanks(C).msgs.length, 0, "подяки за відʼємні суми немає");
  const tg = core.applyOps(C.tg, r.msgs[0].ops, C.data, "2026-11-11");
  assert.equal(tg.sent.w1.p3.wd, NOW.toISOString());
  assert.equal(core.withdrawals(C0({ data: wdData(), tg })).msgs.length, 0, "вдруге не пишемо");
  assert.equal(core.applyOps(tg, [], wdData(), "2026-11-12").sent.w1.p3.wd, NOW.toISOString(), "id із top лишається");
  assert.equal(core.applyOps(tg, [], fixture(), "2026-11-12").sent.w1, undefined, "запис видалено — стан теж");
});
test("списання: кілька записів — кожен окремо; у плюсі — без кнопки; текст із налаштувань, {name} — як звертатись, коментар — як є", () => {
  const data = wdData({ id: "w1", d: "2026-11-10", a: -10.5, n: "<b>&{balance}</b> {jar}", w: true }, { id: "w2", d: "2026-11-09", a: -2, n: "вода", w: true });
  data.players[2].top.push({ id: "t2", d: "2026-11-09", a: 50 });
  data.players[2].call = "Вовчик";
  data.settings.withdraw = ["{name}: {amount} | {comment} | {balance} | {date}"];
  const r = core.withdrawals(C0({ data, tg: wdTg() }));
  assert.deepEqual(r.msgs.map((m) => m.text), ["Вовчик: 10,5 | <b>&{balance}</b> {jar} | 37,5 | 10 листопада", "Вовчик: 2 | вода | 37,5 | 9 листопада"]);
  assert.ok(r.msgs.every((m) => !m.kb && !m.html), "звичайний текст: розмітка з коментаря не працює");
});
test("списання: тихі виправлення без w, давні записи, гравець без бота й режим тесту — нічого й без позначок", () => {
  const none = (data, o = {}) => assert.deepEqual(core.withdrawals(C0({ data, tg: o.tg || wdTg() })), { msgs: [], ops: [] });
  none(wdData({ id: "c1", d: "2026-11-10", a: -100, n: "помилка" }));
  none(wdData({ ...WD, d: "2026-10-01" }));
  none(wdData(), { tg: { chats: { p1: chats.p1 } } });
  const test_ = wdData(); test_.settings.testMode = true; test_.settings.org = "p1";
  none(test_);
});
test("/notify sync і cron: списання надсилається один раз, позначка — комітом «списання з балансу»", async (t) => {
  clock(t);
  const data = wdData({ ...WD, d: core.kyiv(new Date()).date });
  data.settings.payFrom = "2099-01-01"; // без списань за ігри: лише ручне
  const call = async () => { const r = await worker.fetch(req("/notify", { method: "POST", headers: { Origin: "https://stock3.github.io", Authorization: "Bearer owner-token" }, body: JSON.stringify({ mode: "sync" }) }), env, ctxMock()); return r.json(); };
  let w = mockWorld({ data, tg: wdTg() }), j;
  await quiet(async () => { j = await call(); });
  assert.deepEqual(j.sent, ["Вова"]);
  const m = w.sent.find((x) => x.chat_id === 103);
  assert.equal(m.text, "💸 Списано 100 грн — футбол 17.12 поза графіком. Баланс -19 грн");
  assert.deepEqual(m.reply_markup, BTN);
  assert.ok(tgState(w).sent.w1.p3.wd);
  assert.ok(w.commits.some((c) => c.message === "Бот: списання з балансу"));
  await quiet(async () => { j = await call(); });
  assert.deepEqual(j.sent, []);
  // cron — страховка, якщо сайт не достукався
  w = mockWorld({ data, tg: wdTg() });
  for (let i = 0; i < 2; i++) { const c = ctxMock(); await quiet(async () => { await worker.scheduled({}, env, c); await c.done(); }); }
  assert.equal(w.sent.filter((x) => /Списано/.test(x.text)).length, 1);
});
