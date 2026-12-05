// Тести «🏅 Досягнення»: чистий блок ACH (index.html → src/ach.js) і сповіщення бота (index.js з моками Telegram і GitHub).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ACH } from "../src/ach.js";
import worker from "../src/index.js";
import { initGit } from "./gh-mock.mjs";

Math.random = () => 0;
const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");

// ---------- чисті функції ----------
let gn = 0;
// гра: дата, жовті, сині, рахунок (null — запланована), додаткові поля
const g = (date, y, b, sy, sb, extra = {}) => ({ id: "g" + date.replace(/-/g, "") + String.fromCharCode(97 + (gn++ % 26)), date, y, b, gy: 0, gb: 0, ...(sy == null ? {} : { sy, sb }), ...extra });
// n ігор щотижня від дати
const weeks = (from, n, f) => Array.from({ length: n }, (_, i) => { const d = new Date(from + "T00:00:00Z"); d.setUTCDate(d.getUTCDate() + 7 * i); return f(d.toISOString().slice(0, 10), i); });
const PL = [{ id: "a", name: "А" }, { id: "b", name: "Б" }, { id: "c", name: "В" }, { id: "d", name: "Г" }];
const ids = (games, pid, players = PL) => ACH.earned(games, players, pid).map((e) => e.id);
const at = (games, pid, id, players = PL) => (ACH.earned(games, players, pid).find((e) => e.id === id) || {}).date || null;
const prog = (games, pid, id, players = PL) => ACH.progress(games, players, pid).find((x) => x.id === id);

test("ACH.LIST: 41 досягнення, унікальні id, категорії й назви як домовлено", () => {
  assert.equal(ACH.LIST.length, 41);
  assert.equal(new Set(ACH.LIST.map((a) => a.id)).size, 41);
  const cats = ACH.CATS.map((c) => c[0]);
  for (const a of ACH.LIST) {
    assert.ok(cats.includes(a.cat), a.id);
    assert.ok(a.name && a.emoji && a.desc && a.need >= 1, a.id);
  }
  const names = (cat) => ACH.LIST.filter((a) => a.cat === cat).map((a) => a.need + " " + a.name);
  assert.deepEqual(names("games"), ["1 Дебют", "5 Не випадковий перехожий", "10 Прописка на штучці", "25 Абонемент", "50 Частина газону", "100 Пам'ятник біля воріт"]);
  assert.deepEqual(names("wins"), ["5 Смак перемоги", "10 Звичка вигравати", "25 Колекціонер перемог", "50 Головний біль суперників", "100 Сотня в кишені"]);
  assert.deepEqual(names("streak").map((x) => +x.split(" ")[0]), [2, 3, 4, 5, 6, 7, 8, 9, 10, 15]);
  assert.deepEqual(names("lions"), ["1 Перший рик", "5 Грива росте", "10 Король прайду", "15 Легенда савани"]);
  assert.deepEqual(names("noskip"), ["5 Без відмазок", "10 Залізний", "15 Як на роботу", "30 Пропускати? Не чув"]);
  assert.deepEqual(names("margin"), ["5 Без шансів", "10 Рознос", "15 Знущання за правилами"]);
  assert.deepEqual(names("draws"), ["1 Мирова", "3 Дипломат", "5 Майстер компромісу", "10 Швейцарія"]);
  assert.deepEqual(ACH.LIST.filter((a) => a.cat === "special").map((a) => a.name), ["Різнобарвний", "Повернення", "Іменинник", "Нерозлучні"]);
  assert.equal(ACH.BY.g25.desc, "25 ігор");
  assert.equal(ACH.BY.s5.desc, "5 перемог поспіль");
  assert.equal(ACH.BY.m10.desc, "перемога з різницею 10+");
  assert.equal(ACH.BY.d1.desc, "1 нічия");
  assert.equal(ACH.BY.l5.desc, "лев матчу 5 разів");
});

test("ігри: Дебют на першій зіграній, 5 — на пʼятій; скасовані й без рахунку не рахуються", () => {
  const games = weeks("2026-01-02", 6, (d, i) => g(d, ["a"], ["b"], 1, 0, i === 2 ? { x: true } : {}));
  games.push(g("2026-03-01", ["a"], ["b"])); // запланована
  assert.equal(at(games, "a", "g1"), "2026-01-02");
  assert.equal(at(games, "a", "g5"), "2026-02-06"); // 6 ігор, одна скасована
  assert.equal(prog(games, "a", "g10").left, 5);
  const e = ACH.earned(games, PL, "a").find((x) => x.id === "g1");
  assert.equal(e.gid, games[0].id);
});

test("перемоги й нічиї — загальна кількість", () => {
  const games = [...weeks("2026-01-02", 5, (d) => g(d, ["a"], ["b"], 2, 1)), ...weeks("2026-03-01", 3, (d) => g(d, ["a"], ["b"], 2, 2))];
  assert.ok(ids(games, "a").includes("w5"));
  assert.ok(!ids(games, "b").includes("w5"));
  assert.ok(ids(games, "a").includes("d1") && ids(games, "a").includes("d3") && !ids(games, "a").includes("d5"));
  assert.equal(prog(games, "a", "d5").left, 2);
  assert.equal(prog(games, "b", "w5").left, 5);
});

test("серія перемог: пропуск не рве, нічия й поразка — рвуть", () => {
  // a виграє, пропускає гру, виграє ще двічі — серія 3
  const games = [g("2026-01-02", ["a"], ["b"], 1, 0), g("2026-01-09", ["c"], ["b"], 1, 0), g("2026-01-16", ["a"], ["b"], 1, 0), g("2026-01-23", ["a"], ["b"], 1, 0)];
  assert.deepEqual(ids(games, "a").filter((x) => x[0] === "s"), ["s2", "s3"]);
  assert.equal(at(games, "a", "s3"), "2026-01-23");
  // нічия між ними — серія з нуля
  const dr = [g("2026-01-02", ["a"], ["b"], 1, 0), g("2026-01-09", ["a"], ["b"], 1, 1), g("2026-01-16", ["a"], ["b"], 1, 0), g("2026-01-23", ["a"], ["b"], 1, 0)];
  assert.deepEqual(ids(dr, "a").filter((x) => x[0] === "s"), ["s2"]);
  assert.equal(prog(dr, "a", "s3").cur, 2);
  // поразка теж
  const ls = [g("2026-01-02", ["a"], ["b"], 1, 0), g("2026-01-09", ["a"], ["b"], 0, 1), g("2026-01-16", ["a"], ["b"], 1, 0)];
  assert.deepEqual(ids(ls, "a").filter((x) => x[0] === "s"), []);
  // за синіх теж рахується
  const bl = weeks("2026-01-02", 15, (d) => g(d, ["c"], ["a"], 0, 3));
  assert.ok(["s2", "s3", "s4", "s5", "s6", "s7", "s8", "s9", "s10", "s15"].every((x) => ids(bl, "a").includes(x)));
});

test("леви: ігри, де гравець у g.lion (нічия — кілька левів; скасована не рахується)", () => {
  const games = weeks("2026-01-02", 6, (d, i) => g(d, ["a", "b"], ["c"], 1, 0, { lion: i < 5 ? ["a", "b"] : [] }));
  games.push(g("2026-03-01", ["a"], ["c"], 1, 0, { lion: ["a"], x: true }));
  assert.ok(ids(games, "a").includes("l1") && ids(games, "a").includes("l5"));
  assert.equal(at(games, "b", "l5"), games[4].date);
  assert.ok(!ids(games, "c").includes("l1"));
  assert.equal(prog(games, "a", "l10").left, 5);
});

test("без пропусків: поспіль ігри компанії; пропуск — з нуля; скасована гра — не пропуск", () => {
  const games = weeks("2026-01-02", 4, (d) => g(d, ["a"], ["b"], 1, 0));
  games.push(g("2026-02-01", ["c"], ["b"], 1, 0)); // a пропустив
  games.push(...weeks("2026-02-06", 4, (d) => g(d, ["a"], ["b"], 1, 0)));
  assert.ok(!ids(games, "a").includes("n5"));
  assert.equal(prog(games, "a", "n5").cur, 4);
  assert.ok(ids(games, "b").includes("n5"), "b не пропускав");
  games.push(g("2026-03-08", ["c"], ["d"], 1, 0, { x: true })); // скасована без a — не рве
  games.push(g("2026-03-13", ["a"], ["b"], 1, 0));
  assert.equal(at(games, "a", "n5"), "2026-03-13");
});

test("різниця в перемозі й суха перемога", () => {
  const games = [g("2026-01-02", ["a"], ["b"], 6, 1), g("2026-01-09", ["a"], ["b"], 2, 12), g("2026-01-16", ["a"], ["b"], 3, 0)];
  assert.deepEqual(ids(games, "a").filter((x) => x[0] === "m"), ["m5"]);
  assert.deepEqual(ids(games, "b").filter((x) => x[0] === "m"), ["m5", "m10"]);
  assert.equal(at(games, "a", "cs"), "2026-01-16");
  assert.ok(!ids(games, "b").includes("cs"));
  assert.equal(prog(games, "a", "m10").left, null, "«ще N» лише для лічильників");
  assert.equal(prog(games, "a", "m10").cur, 5);
  // 0:0 — не перемога
  assert.ok(!ids([g("2026-01-02", ["a"], ["b"], 0, 0)], "a").includes("cs"));
});

test("Різнобарвний: ≥10 ігор за жовтих і ≥10 за синіх", () => {
  const games = [...weeks("2026-01-02", 10, (d) => g(d, ["a"], ["b"], 1, 0)), ...weeks("2026-06-05", 9, (d) => g(d, ["b"], ["a"], 1, 0))];
  assert.ok(!ids(games, "a").includes("col"));
  assert.equal(prog(games, "a", "col").left, 1);
  games.push(g("2026-09-04", ["b"], ["a"], 1, 0));
  assert.equal(at(games, "a", "col"), "2026-09-04");
});

test("Повернення: гра через ≥90 днів після попередньої власної; перша гра — ні", () => {
  assert.ok(!ids([g("2026-01-02", ["a"], ["b"], 1, 0)], "a").includes("ret"));
  const short = [g("2026-01-02", ["a"], ["b"], 1, 0), g("2026-04-01", ["a"], ["b"], 1, 0)]; // 89 днів
  assert.ok(!ids(short, "a").includes("ret"));
  const long = [g("2026-01-02", ["a"], ["b"], 1, 0), g("2026-02-15", ["c"], ["b"], 1, 0), g("2026-04-02", ["a"], ["b"], 0, 1)]; // 90 днів, програв — однаково
  assert.equal(at(long, "a", "ret"), "2026-04-02");
  assert.equal(ACH.RET_DAYS, 90);
  assert.ok(!ids(long, "b").includes("ret"), "b грав без довгих перерв");
});

test("Іменинник: перемога в день народження (місяць-день); поразка — ні; 29.02 — 28.02 у невисокосний", () => {
  const P = [{ id: "a", name: "А", bd: "1990-03-06" }, { id: "b", name: "Б", bd: "1992-02-29" }, { id: "c", name: "В" }];
  const lose = [g("2026-03-06", ["c"], ["a"], 1, 0)];
  assert.ok(!ids(lose, "a", P).includes("bday"));
  const win = [g("2026-03-06", ["a"], ["c"], 1, 0)];
  assert.equal(at(win, "a", "bday", P), "2026-03-06");
  assert.ok(ids([g("2026-02-28", ["b"], ["c"], 2, 0)], "b", P).includes("bday"));
  assert.ok(!ids([g("2028-02-28", ["b"], ["c"], 2, 0)], "b", P).includes("bday"), "2028 — високосний");
  assert.ok(!ids(win, "c", P).includes("bday"), "без bd — ні");
});

test("Нерозлучні: 25 ігор в одній команді з тим самим гравцем (за будь-який колір)", () => {
  const games = [...weeks("2026-01-02", 12, (d) => g(d, ["a", "b"], ["c"], 1, 0)), ...weeks("2026-05-01", 12, (d) => g(d, ["c"], ["a", "b"], 1, 0))];
  games.push(g("2026-09-01", ["a"], ["b", "c"], 1, 0)); // проти — не рахується
  assert.ok(!ids(games, "a").includes("pair"));
  assert.equal(prog(games, "a", "pair").left, 1);
  games.push(g("2026-09-08", ["a", "b", "d"], ["c"], 1, 1));
  assert.equal(at(games, "a", "pair"), "2026-09-08");
  assert.equal(at(games, "b", "pair"), "2026-09-08");
  assert.ok(!ids(games, "d").includes("pair"));
});

test("ACH.all: усі гравці зі списку й ті, хто грав", () => {
  const games = [g("2026-01-02", ["a", "z"], ["b"], 1, 0)];
  const m = ACH.all(games, PL);
  assert.deepEqual(Object.keys(m).sort(), ["a", "b", "c", "d", "z"]);
  assert.deepEqual(m.c, []);
  assert.deepEqual(m.a.map((e) => e.id), ["g1", "cs"]);
});

test("блок ACH з index.html дає ті самі результати, що й worker/src/ach.js", () => {
  const src = HTML.match(/\/\*ACH\*\/[\s\S]*?\/\*\/ACH\*\//)[0];
  const SITE = new Function("return (" + src + ")();")();
  const data = JSON.parse(fs.readFileSync(path.join(dir, "..", "..", "data.json"), "utf8"));
  assert.deepEqual(SITE.all(data.games, data.players), ACH.all(data.games, data.players));
  for (const p of data.players) assert.deepEqual(SITE.progress(data.games, data.players, p.id), ACH.progress(data.games, data.players, p.id));
});

// ---------- бот ----------
const GID = "g20261113";
const AFTER = new Date("2026-11-13T20:00:00Z"); // пʼятниця, 22:00 у Києві
const NAMES = ["Аня", "Борис", "Вова", "Гліб", "Дана", "Еля"];
const chat = (pid) => 100 + +pid.slice(1);
// history ігор жовті (Аня, Борис, Вова) виграють 3:1 у синіх (Гліб, Дана, Еля); остання — 13 листопада (рахунок — коли sy задано)
function fixture({ history = 4, last = { sy: 3, sb: 1 }, testMode = false } = {}) {
  // щотижня, остання — 6 листопада (без перерви, тож «Повернення» немає)
  const start = new Date(Date.UTC(2026, 10, 6 - 7 * (history - 1))).toISOString().slice(0, 10);
  const games = weeks(start, history, (d) => ({ id: "g" + d.replace(/-/g, ""), date: d, y: ["p1", "p2", "p3"], b: ["p4", "p5", "p6"], gy: 0, gb: 0, sy: 3, sb: 1 }));
  games.push({ id: GID, date: "2026-11-13", y: ["p1", "p2", "p3"], b: ["p4", "p5", "p6"], gy: 0, gb: 0, ...last });
  return { v: 1, settings: { payFrom: "2026-11-01", price: 100, org: "p1", testMode, time: "20:00" }, players: NAMES.map((n, i) => ({ id: "p" + (i + 1), name: n, active: true })), games };
}
const allChats = () => Object.fromEntries(["p1", "p2", "p3", "p4", "p5"].map((p) => [p, { id: chat(p), u: "" }])); // Еля без бота
// стан «до гри»: усе, що здобуто без гри 13 листопада
const baseOf = (data) => { const d = { ...data, games: data.games.filter((x) => x.id !== GID) }; const m = {}; for (const [k, v] of Object.entries(ACH.all(d.games, d.players))) if (v.length) m[k] = v.map((e) => e.id); return m; };

const SECRET = "s3cr3t";
const env = { TG_TOKEN: "123:TG", GH_TOKEN: "gh", TG_SECRET: SECRET, GH_REPO: "Stock3/football", GH_BRANCH: "main", SITE_ORIGIN: "https://stock3.github.io" };
function mockWorld({ data = fixture(), tg } = {}) {
  const w = { files: { "data.json": JSON.stringify(data), "index.html": HTML, "tg.json": JSON.stringify(tg || { chats: allChats(), ach: baseOf(data) }) }, sent: [], tgCalls: [], mid: 500 };
  const gh = initGit(w);
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); const body = opt.body ? JSON.parse(opt.body) : null;
    const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/bot")) {
      const method = url.split("/").pop(); w.tgCalls.push({ method, body });
      if (method === "sendMessage") { w.sent.push({ ...body, mid: ++w.mid }); return res(200, { ok: true, result: { message_id: w.mid } }); }
      return res(200, { ok: true, result: true });
    }
    const r = gh(url, opt, body, res);
    if (r) return r;
    if (url === "https://api.github.com/repos/Stock3/football") return res(200, { permissions: { push: true } });
    if (url.startsWith("https://api.open-meteo.com")) return res(500, {});
    throw new Error("Неочікуваний запит " + url);
  };
  return w;
}
const tgState = (w) => JSON.parse(w.files["tg.json"]);
const quiet = async (fn) => { const orig = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = orig; } };
const clock = (t, d) => t.mock.timers.enable({ apis: ["Date"], now: d });
const notify = (b) => quiet(async () => (await worker.fetch(new Request("https://bot.example/notify", { method: "POST", headers: { Origin: env.SITE_ORIGIN, Authorization: "Bearer t" }, body: JSON.stringify(b) }), env, { waitUntil() {} })).json());
const cron = () => quiet(async () => { const waits = []; await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); });
const medals = (w, from = 0) => w.sent.slice(from).filter((m) => /🏅/.test(m.text));
async function hook(body) {
  const waits = [];
  await worker.fetch(new Request("https://bot.example/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(body) }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}
const say = (from, text) => quiet(() => hook({ message: { message_id: 1, chat: { id: from, type: "private" }, from: { id: from }, text } }));

test("бот: перший запуск без tg.ach — тихий початковий стан одним комітом, без повідомлень", async (t) => {
  clock(t, AFTER);
  const data = fixture();
  const w = mockWorld({ data, tg: { chats: allChats(), sent: Object.fromEntries([[GID, Object.fromEntries(["p1", "p2", "p3", "p4", "p5"].map((p) => [p, { pg: "x" }]))]]) } });
  await cron();
  assert.equal(medals(w).length, 0);
  const s = tgState(w);
  assert.deepEqual(s.ach.p1, ACH.earned(data.games, data.players, "p1").map((e) => e.id), "уже здобуте записано, разом із грою 13 листопада");
  assert.ok(s.ach.p6, "і для гравця без бота");
  assert.equal(w.commits.filter((c) => c.message === "Бот: досягнення: початковий стан").length, 1);
  await cron();
  assert.equal(medals(w).length, 0, "і потім — нічого");
});

test("бот: кілька нових — одним повідомленням списком, кнопка «🌐 Профіль»; повторно — нічого; без бота — лише позначка", async (t) => {
  clock(t, AFTER);
  const w = mockWorld();
  const j = await notify({ mode: "played", game: GID });
  assert.ok(j.ok);
  const M = medals(w);
  assert.deepEqual(M.map((m) => m.chat_id), [101, 102, 103, 104, 105]);
  const anya = M.find((m) => m.chat_id === 101);
  assert.equal(anya.text, [
    "🏅 Нові досягнення:",
    "• «Не випадковий перехожий» — 5 ігор",
    "• «Смак перемоги» — 5 перемог",
    "• «На хвилі» — 5 перемог поспіль",
    "• «Без відмазок» — 5 ігор поспіль без пропусків",
  ].join("\n"));
  assert.deepEqual(anya.reply_markup, { inline_keyboard: [[{ text: "🌐 Профіль", url: "https://stock3.github.io/football/#p1" }]] });
  assert.equal(anya.parse_mode, undefined);
  assert.equal(M.find((m) => m.chat_id === 104).text, "🏅 Нові досягнення:\n• «Не випадковий перехожий» — 5 ігор\n• «Без відмазок» — 5 ігор поспіль без пропусків");
  // у підсумок гри досягнення не потрапили; 🏅 — після підсумку
  const pg = w.sent.filter((m) => m.chat_id === 101 && /3:1/.test(m.text));
  assert.ok(pg.length && !pg.some((m) => /🏅|досягн/i.test(m.text)));
  assert.ok(w.sent.indexOf(anya) > w.sent.indexOf(pg[0]));
  const s = tgState(w);
  assert.ok(s.ach.p1.includes("g5") && s.ach.p1.includes("s5"));
  assert.ok(s.ach.p6.includes("g5"), "Елі (без бота) — нічого, але позначено");
  assert.ok(w.commits.some((c) => c.message === "Бот: досягнення: Аня, Борис, Вова, Гліб, Дана"));
  const n = w.sent.length;
  await notify({ mode: "sync" });
  await cron();
  assert.equal(medals(w, n).length, 0, "один раз");
});

test("бот: одне нове — «🏅 Нове досягнення: «…» — …»; ті, кому нічого, — без повідомлень", async (t) => {
  clock(t, AFTER);
  const w = mockWorld({ data: fixture({ history: 5 }) });
  await notify({ mode: "played", game: GID });
  const M = medals(w);
  assert.deepEqual(M.map((m) => [m.chat_id, m.text]), [101, 102, 103].map((c) => [c, "🏅 Нове досягнення: «Без гальм» — 6 перемог поспіль"]));
});

test("бот: досягнення з давньої гри (виправили старий рахунок) — позначка без повідомлення", async (t) => {
  clock(t, AFTER);
  const data = fixture({ history: 5 });
  const w = mockWorld({ data });
  data.games[0].sy = 9; // давня гра: тепер 9:1 — «Без шансів» у жовтих (разом зі збереженням гри 13 листопада)
  w.files["data.json"] = JSON.stringify(data);
  await notify({ mode: "played", game: GID });
  assert.deepEqual(medals(w).map((m) => m.text), Array(3).fill("🏅 Нове досягнення: «Без гальм» — 6 перемог поспіль"), "про «Без шансів» мовчимо");
  assert.ok(tgState(w).ach.p1.includes("m5"), "але позначено");
});

test("бот: заплановану гру без рахунку не рахуємо — нічого", async (t) => {
  clock(t, AFTER);
  const w = mockWorld({ data: fixture({ last: {} }) });
  await notify({ mode: "sync" });
  await cron();
  assert.equal(medals(w).length, 0);
  assert.ok(!w.commits.some((c) => /досягнення/.test(c.message)));
});

test("бот: режим тесту — усе адміну з «👤 для Імʼя:», реальний tg.ach не чіпаємо, повтору немає; /testreset скидає", async (t) => {
  clock(t, AFTER);
  const data = fixture({ testMode: true });
  const ach0 = baseOf(data);
  const poll = { game: GID, open: false, startedAt: "2026-11-12T09:00:00Z", announced: null, short: false, queueFront: [], inv: {} };
  const w = mockWorld({ data, tg: { chats: allChats(), ach: ach0, poll } });
  await notify({ mode: "played", game: GID });
  const M = medals(w);
  assert.equal(M.length, 6, "усі шість гравців гри, Еля теж");
  assert.ok(M.every((m) => m.chat_id === 101));
  assert.ok(M.some((m) => m.text.startsWith("👤 для Борис:\n🏅 Нові досягнення:")));
  assert.ok(M.some((m) => m.text.startsWith("👤 для Еля (немає бота):\n🏅")));
  assert.ok(M.find((m) => /для Борис/.test(m.text)).reply_markup.inline_keyboard[0][0].url.endsWith("#p2"), "url-кнопка без змін");
  const s = tgState(w);
  assert.deepEqual(s.ach, ach0, "реальні позначки не змінено");
  assert.ok(s.achT.p2.includes("g5"));
  const n = w.sent.length;
  await notify({ mode: "sync" });
  assert.equal(medals(w, n).length, 0, "у тесті теж один раз");
  await say(101, "/testreset");
  assert.equal(tgState(w).achT, undefined);
  // тест вимкнено — тестові позначки прибираються, реальним гравцям іде як звичайно
  const d = JSON.parse(w.files["data.json"]); d.settings.testMode = false; w.files["data.json"] = JSON.stringify(d);
  await notify({ mode: "played", game: GID });
  assert.deepEqual(medals(w, n).filter((m) => !/👤/.test(m.text)).map((m) => m.chat_id), [101, 102, 103, 104, 105]);
});

test("бот: «Перший рик» — одразу після закриття голосування «Лев матчу», тим самим комітом", async (t) => {
  clock(t, AFTER);
  const w = mockWorld({ data: fixture({ history: 5 }) });
  await notify({ mode: "played", game: GID });
  const L = tgState(w).lion;
  assert.ok(L, "голосування почалося");
  const n = w.sent.length;
  let cb = 0;
  for (const [v, c] of [["p1", "p4"], ["p2", "p4"], ["p3", "p4"], ["p4", "p1"], ["p5", "p4"]]) {
    await quiet(() => hook({ callback_query: { id: "c" + ++cb, from: { id: chat(v) }, data: `lv:${GID}:${c}`, message: { message_id: L.msg[v], chat: { id: chat(v), type: "private" } } } }));
  }
  assert.deepEqual(JSON.parse(w.files["data.json"]).games.at(-1).lion, ["p4"]);
  assert.deepEqual(medals(w, n).map((m) => [m.chat_id, m.text]), [[104, "🏅 Нове досягнення: «Перший рик» — лев матчу 1 раз"]]);
  assert.ok(w.commits.some((c) => c.message === "Бот: лев матчу 13 листопада: Гліб; лев матчу: голос; досягнення: Гліб" && c.files.join() === "data.json,tg.json"));
});
