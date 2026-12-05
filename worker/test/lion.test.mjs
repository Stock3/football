// Тести «🦁 Лев матчу»: index.js з підміненим fetch (моки Telegram і GitHub) і зафіксованим годинником + чисті функції lion.js і ST.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import * as lion from "../src/lion.js";
import { ST } from "../src/st.js";
import { card } from "../src/stats.js";
import worker from "../src/index.js";
import { initGit } from "./gh-mock.mjs";

Math.random = () => 0;
const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const DEF = core.parseDef(HTML);
const GID = "g20261113";
const AFTER = new Date("2026-11-13T20:00:00Z"); // пʼятниця, 22:00 у Києві: гра вже зіграна
const ADMIN = 101;
const NAMES = ["Аня", "Борис", "Вова", "Гліб", "Дана", "Еля", "Женя", "Зоя"];
const chat = (pid) => 100 + +pid.slice(1);
const P = (name) => "p" + (NAMES.indexOf(name) + 1);

// жовті: Аня (організатор), Борис, Вова; сині: Гліб, Дана, Еля + гість. Бот у всіх, окрім Елі (p6). Женя й Зоя не грали.
function fixture({ testMode = false, game = {} } = {}) {
  return {
    v: 1,
    settings: { payFrom: "2026-11-01", price: 100, org: "p1", testMode, time: "20:00" },
    players: NAMES.map((n, i) => ({ id: "p" + (i + 1), name: n, active: true, top: [] })),
    games: [{ id: GID, date: "2026-11-13", y: ["p1", "p2", "p3"], b: ["p4", "p5", "p6"], gy: 0, gb: 1, sy: 5, sb: 3, ...game }],
  };
}
const allChats = () => Object.fromEntries(["p1", "p2", "p3", "p4", "p5", "p7", "p8"].map((p) => [p, { id: chat(p), u: "" }]));

const SECRET = "s3cr3t";
const env = { TG_TOKEN: "123:TG", GH_TOKEN: "gh", TG_SECRET: SECRET, GH_REPO: "Stock3/football", GH_BRANCH: "main", SITE_ORIGIN: "https://stock3.github.io" };
function mockWorld({ data = fixture(), tg = { chats: allChats() }, block = [] } = {}) {
  const w = { files: { "data.json": JSON.stringify(data), "index.html": HTML, "tg.json": JSON.stringify(tg) }, sent: [], tgCalls: [], mid: 500 };
  const gh = initGit(w);
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); const body = opt.body ? JSON.parse(opt.body) : null;
    const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/bot")) {
      const method = url.split("/").pop(); w.tgCalls.push({ method, body });
      if (method === "sendMessage") {
        if (block.includes(body.chat_id)) return res(403, { ok: false, description: "Forbidden: bot was blocked by the user" });
        w.sent.push({ ...body, mid: ++w.mid }); return res(200, { ok: true, result: { message_id: w.mid } });
      }
      return res(200, { ok: true, result: true });
    }
    const r = gh(url, opt, body, res);
    if (r) return r;
    if (url === "https://api.github.com/repos/Stock3/football") return res(200, { permissions: { push: true } });
    throw new Error("Неочікуваний запит " + url);
  };
  return w;
}
const tgState = (w) => JSON.parse(w.files["tg.json"]);
const dataState = (w) => JSON.parse(w.files["data.json"]);
const gameOf = (w) => dataState(w).games.find((g) => g.id === GID);
const setData = (w, f) => { const d = dataState(w); f(d); w.files["data.json"] = JSON.stringify(d); };
const quiet = async (fn) => { const orig = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = orig; } };
const clock = (t, d) => t.mock.timers.enable({ apis: ["Date"], now: d });
async function hook(body) {
  const waits = [];
  await worker.fetch(new Request("https://bot.example/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(body) }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}
let cbn = 0;
const press = (data, from, mid = 9) => quiet(() => hook({ callback_query: { id: "cb" + ++cbn, from: { id: from }, data, message: { message_id: mid, chat: { id: from, type: "private" } } } }));
const notify = (b) => quiet(async () => (await worker.fetch(new Request("https://bot.example/notify", { method: "POST", headers: { Origin: env.SITE_ORIGIN, Authorization: "Bearer t" }, body: JSON.stringify(b) }), env, { waitUntil() {} })).json());
const cron = () => quiet(async () => { const waits = []; await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); });
const ballots = (w, from = 0) => w.sent.slice(from).filter((m) => /Хто лев матчу/.test(m.text));
const answers = (w) => w.tgCalls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.body.text || "");
const edits = (w) => w.tgCalls.filter((c) => c.method === "editMessageText").map((c) => c.body);
// голос гравця voter за candidate його бюлетенем
const vote = (w, voter, cand) => press(`lv:${GID}:${P(cand)}`, chat(P(voter)), tgState(w).lion.msg[P(voter)]);

// ---------- старт ----------
test("лев: старт одразу після підсумку гри — бюлетені тим, хто грав і має бота (організатор теж), без себе й гостей", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  const j = await notify({ mode: "played", game: GID });
  assert.ok(j.ok);
  assert.deepEqual(j.sent.sort(), ["Аня", "Борис", "Вова", "Гліб", "Дана"], "у відповідь сайту бюлетені не рахуються");
  const B = ballots(w);
  assert.deepEqual(B.map((m) => m.chat_id), [101, 102, 103, 104, 105], "Еля без бота, Женя/Зоя не грали");
  assert.equal(B[0].text, "🦁 Хто лев матчу? Голосування до 23:00");
  // спершу підсумок гри, потім бюлетень
  for (const c of [101, 102, 103, 104, 105]) {
    const mine = w.sent.filter((m) => m.chat_id === c);
    assert.ok(mine.findIndex((m) => /Хто лев/.test(m.text)) > mine.findIndex((m) => /списано/.test(m.text)), "бюлетень — після підсумку");
  }
  // Борис: усі інші справжні гравці гри (Еля без бота теж — за неї можна голосувати), за імʼям, по 2 в рядку
  const kb = B.find((m) => m.chat_id === 102).reply_markup.inline_keyboard;
  assert.deepEqual(kb.map((r) => r.length), [2, 2, 1]);
  assert.deepEqual(kb.flat().map((b) => b.text), ["Аня", "Вова", "Гліб", "Дана", "Еля"]);
  assert.deepEqual(kb.flat().map((b) => b.callback_data), ["p1", "p3", "p4", "p5", "p6"].map((p) => `lv:${GID}:${p}`));
  assert.ok(!kb.flat().some((b) => b.callback_data.includes("|")));
  const L = tgState(w).lion;
  assert.equal(L.gid, GID);
  assert.deepEqual(L.ids, ["p1", "p2", "p3", "p4", "p5"]);
  assert.equal(L.until, "2026-11-13T21:00:00.000Z");
  assert.deepEqual(L.votes, {});
  assert.deepEqual(Object.keys(L.msg).sort(), ["p1", "p2", "p3", "p4", "p5"], "id бюлетенів запамʼятовано");
  for (const m of B) assert.equal(L.msg["p" + (m.chat_id - 100)], m.mid, "message_id з відповіді Telegram");
  assert.ok(w.commits.some((c) => c.message === "Бот: лев матчу: голосування 13 листопада"));
  assert.equal(gameOf(w).lion, undefined, "data.json до закриття не чіпаємо");

  // повторне збереження / cron — нового голосування немає
  const n = w.sent.length;
  await notify({ mode: "sync" });
  await cron();
  assert.equal(ballots(w, n).length, 0);
});

test("лев: не стартує без підсумку, для давнього підсумку, коли вже був лев, без голосуючих", async (t) => {
  clock(t, AFTER);
  // підсумок розіслали 4 години тому — запізно
  let w = mockWorld({ tg: { chats: allChats(), sent: { [GID]: { p1: { pg: "2026-11-13T16:00:00.000Z", r: [] }, p2: { pg: "2026-11-13T16:00:00.000Z", r: [] }, p3: { pg: "2026-11-13T16:00:00.000Z", r: [] }, p4: { pg: "2026-11-13T16:00:00.000Z", r: [] }, p5: { pg: "2026-11-13T16:00:00.000Z", r: [] } } } } });
  await cron();
  assert.equal(ballots(w).length, 0);
  assert.equal(tgState(w).lion, undefined);
  // голосування вже було (lion: []) — редагування рахунку його не перезапускає
  w = mockWorld({ data: fixture({ game: { lion: [] } }) });
  await notify({ mode: "played", game: GID });
  assert.equal(ballots(w).length, 0);
  assert.ok(w.sent.length > 0, "підсумок гри пішов");
  // без payFrom підсумку немає — і голосування теж
  const d = fixture(); d.settings.payFrom = "";
  w = mockWorld({ data: d });
  await notify({ mode: "played", game: GID });
  assert.equal(ballots(w).length, 0);
  // підсумок свіжий, але бота немає ні в кого з тих, хто грав (Женя й Зоя не грали) — нікому голосувати
  const fresh = { pg: "2026-11-13T19:50:00.000Z", r: [] };
  w = mockWorld({ tg: { chats: { p7: { id: 107 }, p8: { id: 108 } }, sent: { [GID]: { p1: fresh } } } });
  await cron();
  assert.equal(ballots(w).length, 0);
  assert.equal(tgState(w).lion, undefined);
  // скасована гра
  w = mockWorld({ data: fixture({ game: { x: true } }) });
  await notify({ mode: "played", game: GID });
  assert.equal(ballots(w).length, 0);
});

// ---------- голос ----------
test("лев: один голос, змінити не можна, за себе не можна; «✅ Голос враховано» без кнопок", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  await notify({ mode: "played", game: GID });
  const mid = tgState(w).lion.msg.p2;
  await press(`lv:${GID}:p2`, 102, mid);
  assert.equal(answers(w).at(-1), "", "мовчки ігнорується");
  assert.deepEqual(tgState(w).lion.votes, {});
  await vote(w, "Борис", "Гліб");
  assert.deepEqual(tgState(w).lion.votes, { p2: "p4" });
  const e = edits(w).at(-1);
  assert.deepEqual([e.chat_id, e.message_id, e.text, e.reply_markup], [102, mid, "✅ Голос враховано", undefined]);
  assert.equal(answers(w).at(-1), "✅ Голос враховано");
  await press(`lv:${GID}:p1`, 102, mid);
  assert.equal(answers(w).at(-1), "Ти вже проголосував");
  assert.deepEqual(tgState(w).lion.votes, { p2: "p4" }, "голос не змінився");
  // хто не грав / без бюлетеня
  await press(`lv:${GID}:p1`, 107, 1);
  assert.equal(answers(w).at(-1), "", "мовчки ігнорується");
  assert.deepEqual(tgState(w).lion.votes, { p2: "p4" });
  assert.ok(w.commits.some((c) => c.message === "Бот: лев матчу: голос" && c.files.join() === "tg.json"));
});

test("лев: дедлайн — кнопки не приймають рівно з until; перший cron після — підсумок лише голосуючим, невикористані бюлетені редагуються", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  await notify({ mode: "played", game: GID });
  await vote(w, "Борис", "Гліб");
  await vote(w, "Вова", "Гліб");
  await vote(w, "Гліб", "Аня");
  t.mock.timers.setTime(Date.parse("2026-11-13T21:00:00Z"));
  await vote(w, "Дана", "Аня");
  assert.equal(answers(w).at(-1), "Голосування завершено");
  assert.deepEqual(Object.keys(tgState(w).lion.votes).sort(), ["p2", "p3", "p4"]);
  const n = w.sent.length, c0 = w.commits.length, msg = tgState(w).lion.msg;
  t.mock.timers.setTime(Date.parse("2026-11-13T21:05:00Z"));
  await cron();
  const g = gameOf(w);
  assert.deepEqual(g.lion, ["p4"]);
  assert.equal(g.lv, 2);
  assert.equal(tgState(w).lion, undefined, "стан прибрано");
  const res = w.sent.slice(n).filter((m) => /🦁/.test(m.text));
  assert.deepEqual(res.map((m) => m.chat_id), [101, 102, 103, 104, 105]);
  assert.ok(res.every((m) => m.text === "🦁 Лев матчу — Гліб (2 голоси)"), "без розкладу голосів");
  // невикористані бюлетені: Аня й Дана
  const ed = edits(w).filter((e) => e.text === "Голосування завершено");
  assert.deepEqual(ed.map((e) => [e.chat_id, e.message_id]).sort(), [[101, msg.p1], [105, msg.p5]]);
  // data.json і tg.json — одним комітом
  const lc = w.commits.slice(c0).find((c) => /лев матчу 13 листопада/.test(c.message));
  assert.deepEqual(lc.files, ["data.json", "tg.json"]);
  assert.equal(lc.message, "Бот: лев матчу 13 листопада: Гліб; досягнення: Гліб"); // «Перший рик» — тим самим комітом
  // повторний cron і повторне збереження рахунку — нічого нового
  const n2 = w.sent.length;
  await cron();
  setData(w, (d) => { d.games[0].sy = 6; });
  await notify({ mode: "played", game: GID });
  assert.equal(w.sent.slice(n2).filter((m) => /🦁/.test(m.text)).length, 0);
});

test("лев: усі проголосували — закривається одразу; нічия — кілька левів", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  await notify({ mode: "played", game: GID });
  await vote(w, "Аня", "Гліб");
  await vote(w, "Борис", "Гліб");
  await vote(w, "Вова", "Аня");
  await vote(w, "Гліб", "Аня");
  const n = w.sent.length;
  await vote(w, "Дана", "Еля");
  assert.equal(tgState(w).lion, undefined);
  assert.deepEqual(gameOf(w).lion, ["p1", "p4"]);
  assert.equal(gameOf(w).lv, 2);
  const res = w.sent.slice(n).filter((m) => !/^🏅/.test(m.text)); // 🏅 «Перший рик» левам — окремо
  assert.equal(res.length, 5);
  assert.ok(res.every((m) => m.text === "🦁 Леви матчу — Аня і Гліб (по 2 голоси)"));
  assert.equal(edits(w).filter((e) => e.text === "Голосування завершено").length, 0, "усі бюлетені використано");
});

test("лев: ніхто не проголосував — lion [] без lv", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  await notify({ mode: "played", game: GID });
  t.mock.timers.setTime(Date.parse("2026-11-13T21:15:00Z"));
  const n = w.sent.length;
  await cron();
  assert.deepEqual(gameOf(w).lion, []);
  assert.ok(!("lv" in gameOf(w)));
  assert.ok(w.sent.slice(n).every((m) => m.text === "🦁 Цього разу без лева — ніхто не проголосував"));
  assert.equal(w.sent.slice(n).length, 5);
  assert.equal(edits(w).filter((e) => e.text === "Голосування завершено").length, 5);
});

test("лев: кому бюлетень не дійшов — не голосує (голосування не чекає його)", async (t) => {
  clock(t, AFTER);
  const w = mockWorld({ block: [105] }); // Дана заблокувала бота
  await notify({ mode: "played", game: GID });
  assert.deepEqual(tgState(w).lion.ids, ["p1", "p2", "p3", "p4"]);
  for (const v of ["Аня", "Борис", "Вова"]) await vote(w, v, "Гліб");
  await vote(w, "Гліб", "Вова");
  assert.equal(tgState(w).lion, undefined, "закрито: проголосували всі, кому дійшло");
  assert.deepEqual(gameOf(w).lion, ["p4"]);
  assert.equal(gameOf(w).lv, 3);
});

test("лев: нова гра під час активного голосування — старе спершу закривається", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  await notify({ mode: "played", game: GID });
  await vote(w, "Борис", "Вова");
  setData(w, (d) => d.games.push({ id: "g20261113b", date: "2026-11-13", y: ["p7", "p2"], b: ["p8", "p3"], gy: 0, gb: 0, sy: 1, sb: 0 }));
  const n = w.sent.length;
  await notify({ mode: "played", game: "g20261113b" });
  assert.deepEqual(gameOf(w).lion, ["p3"]);
  assert.equal(tgState(w).lion.gid, "g20261113b");
  const after = w.sent.slice(n).map((m) => m.text);
  assert.ok(after.indexOf("🦁 Лев матчу — Вова (1 голос)") < after.findIndex((x) => /Хто лев/.test(x)), "спершу підсумок старого");
});

test("лев: конфлікт запису — крок перераховується, голос зараховано один раз, повідомлення лише після коміту", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  await notify({ mode: "played", game: GID });
  w.conflicts = 1;
  const e0 = edits(w).length;
  await vote(w, "Борис", "Гліб");
  assert.deepEqual(tgState(w).lion.votes, { p2: "p4" });
  assert.equal(w.conflicts, 0, "конфлікт справді був");
  assert.equal(edits(w).length - e0, 1, "одне редагування");
  // конфлікт на закритті: data.json + tg.json усе одно одним комітом, результат — один раз
  for (const v of ["Аня", "Вова", "Гліб"]) await vote(w, v, "Дана");
  w.conflicts = 2;
  const n = w.sent.length;
  await vote(w, "Дана", "Аня");
  assert.deepEqual(gameOf(w).lion, ["p5"]);
  assert.equal(w.sent.slice(n).filter((m) => !/^🏅/.test(m.text)).length, 5);
  assert.equal(w.sent.slice(n).filter((m) => /^🏅/.test(m.text)).length, 1, "🏅 леву — один раз, попри конфлікти");
  assert.equal(w.conflicts, 0);
  assert.ok(w.attempts.length > w.commits.length, "були відхилені спроби");
  assert.equal(w.commits.filter((c) => /лев матчу 13/.test(c.message)).length, 1);
});

// ---------- режим тесту ----------
test("лев: режим тесту — усе адміну з «👤 для Імʼя:», кнопки голосують від імені гравця", async (t) => {
  clock(t, AFTER);
  const w = mockWorld({ data: fixture({ testMode: true }), tg: { chats: allChats(), poll: { game: GID, open: false, startedAt: "2026-11-12T09:00:00Z", announced: null, short: false, queueFront: [], inv: {} } } });
  await notify({ mode: "played", game: GID });
  const B = ballots(w);
  assert.equal(B.length, 6, "у тесті голосують усі справжні гравці, Еля теж");
  assert.ok(w.sent.every((m) => m.chat_id === ADMIN));
  assert.ok(B.some((m) => m.text.startsWith("👤 для Еля (немає бота):\n🦁 Хто лев матчу?")));
  const bor = B.find((m) => m.text.startsWith("👤 для Борис:"));
  const cbd = bor.reply_markup.inline_keyboard.flat().find((b) => b.text === "Гліб").callback_data;
  assert.equal(cbd, `lv:${GID}:p4|p2`);
  const mid = tgState(w).lion.msg.p2;
  await press(cbd, ADMIN, mid);
  assert.deepEqual(tgState(w).lion.votes, { p2: "p4" });
  const e = edits(w).at(-1);
  assert.equal(e.chat_id, ADMIN);
  assert.equal(e.text, "👤 для Борис:\n✅ Голос враховано");
  // реальний гравець натискає під час тесту — нічого не змінює
  await press(`lv:${GID}:p4`, 103, 1);
  assert.equal(answers(w).at(-1), "Бот зараз на тестуванні 🛠");
  // закриття: підсумок кожному — адміну з позначкою; невикористані бюлетені — у чаті адміна
  t.mock.timers.setTime(Date.parse("2026-11-13T21:01:00Z"));
  const n = w.sent.length;
  await cron();
  const res = w.sent.slice(n).filter((m) => /Лев матчу/.test(m.text));
  assert.equal(res.length, 6);
  assert.ok(res.every((m) => m.chat_id === ADMIN));
  assert.ok(res.some((m) => m.text === "👤 для Дана:\n🦁 Лев матчу — Гліб (1 голос)"));
  assert.ok(res.some((m) => m.text === "🦁 Лев матчу — Гліб (1 голос)"), "адміну — без позначки");
  assert.ok(edits(w).filter((x) => /Голосування завершено$/.test(x.text)).every((x) => x.chat_id === ADMIN));
  assert.ok(edits(w).some((x) => x.text === "👤 для Вова:\nГолосування завершено"));
});

// ---------- чисті функції ----------
test("лев: множина «голос»", () => {
  const r = [1, 2, 4, 5, 11, 12, 14, 21, 22, 25, 101, 111, 112].map(lion.votesWord);
  assert.deepEqual(r, ["1 голос", "2 голоси", "4 голоси", "5 голосів", "11 голосів", "12 голосів", "14 голосів", "21 голос", "22 голоси", "25 голосів", "101 голос", "111 голосів", "112 голосів"]);
  assert.equal(lion.resultText(["Ден"], 4), "🦁 Лев матчу — Ден (4 голоси)");
  assert.equal(lion.resultText(["Ден", "Стас"], 3), "🦁 Леви матчу — Ден і Стас (по 3 голоси)");
  assert.equal(lion.resultText(["А", "Б", "В"], 1), "🦁 Леви матчу — А, Б і В (по 1 голос)");
  assert.equal(lion.resultText([], 0), "🦁 Цього разу без лева — ніхто не проголосував");
});

test("лев: normState/applyOps зберігають tg.lion", () => {
  const L = { gid: GID, at: "a", until: "b", ids: ["p1"], votes: { p1: "p2" }, msg: { p1: 5 } };
  assert.deepEqual(core.normState({ lion: L }).lion, L);
  assert.deepEqual(core.applyOps({ lion: L, chats: {} }, [{ op: "link", pid: "p3", id: 3, at: "x" }], fixture(), "2026-11-13").lion, L);
});

test("лев: ST — леви за період, лідери, профіль, останні ігри; картка бота", () => {
  const d = fixture();
  d.games[0].lion = ["p4"]; d.games[0].lv = 3;
  d.games.push({ id: "g20261120", date: "2026-11-20", y: ["p4", "p2"], b: ["p1", "p3"], gy: 0, gb: 0, sy: 2, sb: 1, lion: ["p4", "p2"], lv: 2 });
  d.games.push({ id: "g20251120", date: "2025-11-20", y: ["p1", "p2"], b: ["p3", "p4"], gy: 0, gb: 0, sy: 2, sb: 1, lion: ["p1"], lv: 1 });
  d.games.push({ id: "g20261127", date: "2026-11-27", y: ["p1", "p2"], b: ["p3", "p4"], gy: 0, gb: 0, sy: 1, sb: 1, lion: [] });
  d.games.push({ id: "g20261204", date: "2026-12-04", y: ["p1"], b: ["p4"], gy: 0, gb: 0, x: true, sy: 1, sb: 0, lion: ["p1"] });
  assert.deepEqual(ST.lions(d.games, "2026"), { p4: 2, p2: 1 }, "скасована гра не рахується");
  assert.deepEqual(ST.lions(d.games, "all"), { p4: 2, p2: 1, p1: 1 });
  assert.equal(ST.lionsOf(d.games, "p4", "2026"), 2);
  assert.equal(ST.lionsOf(d.games, "p8", "2026"), 0);
  assert.deepEqual(ST.lionLeaders(d.games, "all"), [{ id: "p4", n: 2 }, { id: "p1", n: 1 }, { id: "p2", n: 1 }]);
  const pr = ST.profile(d.games, "p4", "2026", 3);
  assert.equal(pr.lions, 2);
  assert.deepEqual(pr.last.map((x) => [x.g.id, x.lion]), [["g20261127", false], ["g20261120", true], [GID, true]]);
  const C = core.context({ data: d, DEF, tg: {}, now: AFTER });
  const c = card(C, "p4", "2026").text;
  assert.match(c, /🦁 Лев матчу <b>×2<\/b>/);
  assert.match(c, /20\.11 {2}🟡 2:1 🦁/);
  assert.doesNotMatch(card(C, "p3", "2026").text, /Лев матчу/, "0 — рядка немає");
});

test("лев: форма гри на сайті зберігає поля гри, яких не знає (lion, lv)", () => {
  // saveForm копіює всі поля старої гри й перезаписує лише свої; lion/lv ніде не прибираються
  const m = HTML.match(/function saveForm\(\)\{[\s\S]*?\n\}/);
  assert.ok(m);
  assert.match(m[0], /if\(old\)Object\.keys\(old\)\.forEach\(function\(k\)\{g\[k\]=old\[k\];\}\);/);
  assert.doesNotMatch(m[0], /delete g\.(lion|lv)\b/);
  assert.doesNotMatch(m[0], /g\.(lion|lv)\s*=/);
});
