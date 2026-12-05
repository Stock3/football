// Тести «📊 Підсумки сезону»: розрахунок ST.seasonSummary (спільний блок /*ST*/), текст summary.js і надсилання з меню адміна (admin.js).
// Усі числа фікстури пораховані вручну (Elo — незалежним перерахунком за формулою з CLAUDE.md).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import * as summary from "../src/summary.js";
import { ST } from "../src/st.js";
import { ACH } from "../src/ach.js";
import worker from "../src/index.js";
import { initGit } from "./gh-mock.mjs";

Math.random = () => 0;
const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const DEF = core.parseDef(HTML);
const NOW = new Date("2026-12-05T10:00:00Z"); // субота, сезон 2026 ще триває
const ADMIN = 101;
const chat = (pid) => 100 + +pid.slice(1);

// Гравці: Аня (організатор), Борис, Вова, Гліб, Дана, Еля (без бота), Женя, Зоя (неактивна, без ігор і без бота)
const NAMES = ["Аня", "Борис", "Вова", "Гліб", "Дана", "Еля", "Женя", "Зоя"];
const players = () => NAMES.map((n, i) => ({ id: "p" + (i + 1), name: n, active: i < 7, ...(i === 0 ? { call: "Анюта" } : {}) }));
const G = (date, y, b, sy, sb, extra = {}) => ({ id: "g" + date.replace(/-/g, ""), date, y, b, gy: 0, gb: 0, sy, sb, ...extra });
// Сезон 2025 — одна гра; сезон 2026 — 12 зіграних, + скасована з рахунком і запланована (обидві не рахуються)
const GAMES = () => [
  G("2025-12-05", ["p1", "p2"], ["p3", "p4"], 3, 1, { lion: ["p2"] }),
  G("2026-01-09", ["p1", "p2", "p5"], ["p3", "p4", "p6"], 5, 2, { lion: ["p5"] }),
  G("2026-01-16", ["p1", "p2", "p5"], ["p3", "p4", "p6"], 4, 4),
  G("2026-01-23", ["p1", "p2", "p3"], ["p4", "p5", "p6"], 6, 1, { lion: ["p1"] }),
  G("2026-01-30", ["p1", "p2", "p3"], ["p4", "p5", "p6"], 2, 3),
  G("2026-02-06", ["p1", "p2", "p4"], ["p3", "p5", "p6"], 3, 0),
  G("2026-02-13", ["p1", "p2", "p4"], ["p3", "p5", "p6"], 1, 2),
  G("2026-02-20", ["p1", "p2", "p6"], ["p3", "p4", "p5"], 7, 5, { lion: ["p6", "p1"], lv: 2 }),
  G("2026-02-27", ["p1", "p2", "p6"], ["p3", "p4", "p5"], 0, 5),
  G("2026-03-06", ["p1", "p2", "p7"], ["p3", "p4", "p5"], 2, 2),
  G("2026-03-13", ["p1", "p2", "p7"], ["p3", "p4", "p6"], 3, 1, { lion: [] }),
  G("2026-03-20", ["p3", "p4", "p5"], ["p1", "p2", "p6"], 8, 4, { lion: ["p5"] }),
  G("2026-03-27", ["p3", "p4", "p5"], ["p1", "p2", "p7"], 1, 3),
  G("2026-04-03", ["p1"], ["p3"], 20, 0, { x: true }), // скасована — не рахується
  { id: "g20261211", date: "2026-12-11", c: ["p1"], y: [], b: [], gy: 0, gb: 0 }, // запланована — не рахується
];
function fixture(o = {}) {
  return { v: 1, settings: { org: "p1", payFrom: "", testMode: !!o.testMode }, players: players(), games: o.games || GAMES() };
}
// підключені — усі, крім Елі (p6) і Зої (p8)
const allChats = () => Object.fromEntries(["p1", "p2", "p3", "p4", "p5", "p7"].map((p) => [p, { id: chat(p), u: "" }]));
const ctx = (o = {}) => core.context({ data: o.data || fixture(), DEF, tg: o.tg || { chats: allChats() }, now: o.now || NOW, site: "https://stock3.github.io/football/", rand: () => 0 });

const T2026 = [
  "📊 <b>Підсумки сезону 2026</b>",
  "",
  "📅 Ігор зіграно: <b>12</b>",
  "⚽ Голів: <b>74</b> · <b>6,2</b> за гру",
  "🟡 vs 🔵 — перемоги <b>6</b> : <b>4</b> · нічиїх <b>2</b>",
  "⚽ Голи 🟡 <b>42</b> : <b>32</b> 🔵",
  "",
  "🔥 Найрезультативніша гра: 20.02 · <b>7:5</b>, 20.03 · <b>8:4</b> (12 голів)",
  "💥 Найбільший розгром: 23.01 · <b>6:1</b>, 27.02 · <b>0:5</b> (різниця 5)",
  "",
  "👟 <b>Найбільше ігор</b>",
  "🥇 Аня, Борис, Вова +1 — 12",
  "",
  "🏆 <b>Найкращий % перемог</b> <i>(від 5 ігор)</i>",
  "🥇 Аня, Борис — 50%",
  "🥉 Дана — 45% (5/11)",
  "",
  "📈 <b>Лідери Elo на кінець сезону</b>",
  "🥇 Аня, Борис — 1042",
  "🥉 Женя — 1032",
  "🚀 Найбільший приріст Elo: Женя <b>+32</b>",
  "",
  "🦁 <b>Найбільше левів</b>",
  "🥇 Аня, Дана — 2",
  "🥉 Еля — 1",
  "",
  "🏅 <b>Найбільше досягнень за сезон</b>",
  "🥇 Аня — 10",
  "🥈 Борис, Дана — 9",
  "",
  "📏 Найдовша серія перемог: <b>2</b> — Гліб (30.01–06.02), Еля (13.02–20.02), Женя (13.03–27.03)",
  "🤝 Найкраща пара <i>(від 10 ігор разом)</i>: Аня і Борис — 6/12 (50%)",
  "",
  "🌱 Новачки сезону: Дана, Еля, Женя",
  "👥 Різних гравців за сезон: <b>7</b>",
].join("\n");

// «рік» і його форми окремим словом (сезон — це календарний рік, але в текстах — лише «сезон»)
const NO_YEAR = /(^|[^а-яіїєґʼ'])р(ік|оку|оки|оків|ці|оком)(?![а-яіїєґ])/i;

// ---------- розрахунок ----------
test("seasonSummary: кожен рядок фікстури 2026 (пораховано вручну)", () => {
  const o = ST.seasonSummary(GAMES(), players(), "2026", ACH);
  assert.equal(o.n, 12, "скасована й запланована не рахуються");
  assert.deepEqual([o.goals, o.gy, o.gb, o.yw, o.bw, o.dr], [74, 42, 32, 6, 4, 2]);
  assert.equal(o.avg.toFixed(3), "6.167");
  assert.deepEqual(o.top.map((x) => [x.date, x.t]), [["2026-02-20", 12], ["2026-03-20", 12]]);
  assert.deepEqual(o.rout.map((x) => [x.date, x.m]), [["2026-01-23", 5], ["2026-02-27", 5]]);
  const ids = (groups) => groups.map((g) => [g.place, g.items.map((x) => x.id), g.items[0].v]);
  assert.deepEqual(ids(o.games), [[1, ["p1", "p2", "p3", "p4"], 12]], "Дана (11) — 5-те місце, не входить");
  assert.equal(o.mg, 5, "40% від 12 = 4,8 → 5");
  assert.deepEqual(o.pct.map((g) => [g.place, g.items.map((x) => x.id + " " + x.w + "/" + x.g)]), [[1, ["p1 6/12", "p2 6/12"]], [3, ["p5 5/11"]]],
    "Женя 2/3 нижче порогу; 2-го місця немає (двоє на 1-му)");
  assert.deepEqual(ids(o.elo), [[1, ["p1", "p2"], 1042], [3, ["p7"], 1032]]);
  assert.deepEqual(o.gain.map((x) => [x.id, x.v]), [["p7", 32]]);
  assert.deepEqual(ids(o.lions), [[1, ["p1", "p5"], 2], [3, ["p6"], 1]], "лев 2025 (Борис) — в іншому сезоні; lion [] — без лева");
  assert.deepEqual(ids(o.ach), [[1, ["p1"], 10], [2, ["p2", "p5"], 9]], "«Повернення» лише після 90+ днів — у 2026 його не здобули Аня, Борис і Гліб");
  assert.deepEqual(o.streak.map((x) => [x.id, x.v, x.from, x.to]), [["p4", 2, "2026-01-30", "2026-02-06"], ["p6", 2, "2026-02-13", "2026-02-20"], ["p7", 2, "2026-03-13", "2026-03-27"]],
    "перемога 2025 + 2026 не склеюються в серію сезону");
  assert.deepEqual(o.pair.map((q) => [q.a, q.b, q.w, q.g]), [["p1", "p2", 6, 12]], "Аня й Женя 2/3 — менше 10 ігор разом");
  assert.deepEqual(o.novices, ["p5", "p6", "p7"]);
  assert.equal(o.players, 7);
});

test("seasonSummary: поріг % перемог — 40% ігор сезону вгору (без похибки дробів); пара — від 10 ігор разом", () => {
  const many = (n) => Array.from({ length: n }, (_, i) => G(`2026-01-${String(i + 1).padStart(2, "0")}`, ["p1", "p2"], ["p3"], 2, 1));
  for (const [n, mg] of [[1, 1], [2, 1], [3, 2], [5, 2], [10, 4], [12, 5], [15, 6], [20, 8], [25, 10]]) assert.equal(ST.seasonSummary(many(n), players(), "2026").mg, mg, `${n} ігор`);
  assert.deepEqual(ST.seasonSummary(many(9), players(), "2026").pair, [], "9 ігор разом — замало");
  assert.deepEqual(ST.seasonSummary(many(10), players(), "2026").pair.map((q) => [q.a, q.b, q.w, q.g]), [["p1", "p2", 10, 10]]);
  // рівно на порозі — входить, на одну гру менше — ні
  const g = [...many(10), G("2026-02-01", ["p4"], ["p5"], 1, 0), G("2026-02-02", ["p4"], ["p5"], 1, 0), G("2026-02-03", ["p4"], ["p5"], 1, 0), G("2026-02-04", ["p4"], ["p5"], 1, 0), G("2026-02-05", ["p4"], ["p5"], 1, 0)];
  const o = ST.seasonSummary(g, players(), "2026"); // 15 ігор → поріг 6: Гліб 5/5 не входить
  assert.equal(o.mg, 6);
  assert.ok(!o.pct.some((x) => x.items.some((i) => i.id === "p4")));
});

test("seasonSummary: рівні — усі; місця з поділом (1, 1, 3); без ACH досягнень немає", () => {
  const t = ST.topPlaces([{ id: "a", v: 5 }, { id: "b", v: 5 }, { id: "c", v: 4 }, { id: "d", v: 3 }]);
  assert.deepEqual(t.map((g) => [g.place, g.items.map((x) => x.id)]), [[1, ["a", "b"]], [3, ["c"]]]);
  assert.deepEqual(ST.topPlaces([{ id: "a", v: 3 }, { id: "b", v: 2 }, { id: "c", v: 1 }, { id: "d", v: 1 }, { id: "e", v: 0 }]).map((g) => g.items.length), [1, 1, 2]);
  assert.deepEqual(ST.seasonSummary(GAMES(), players(), "2026").ach, []);
});

// ---------- текст ----------
test("текст підсумків 2026 — рядок у рядок; ≤ 4096; без «рік»; імена (не call)", () => {
  const C = ctx();
  const t = summary.text(C, "2026");
  assert.equal(t, T2026);
  assert.ok(t.length <= 4096);
  assert.doesNotMatch(t, NO_YEAR);
  assert.doesNotMatch(t, /Анюта/, "звертання call не використовується");
  assert.doesNotMatch(t, /завершено/, "позначка незавершеного сезону — лише в перегляді");
});

test("порожні розділи не показуються: одна нічия без левів; перший сезон — без новачків", () => {
  const C = ctx({ data: fixture({ games: [G("2026-05-01", ["p1", "p2"], ["p3", "p4"], 2, 2)] }) });
  const t = summary.text(C, "2026");
  for (const s of ["💥", "🦁", "📏", "🤝", "🌱", "🚀"]) assert.ok(!t.includes(s), s + " — немає даних");
  assert.match(t, /🔥 Найрезультативніша гра: 01\.05 · <b>2:2<\/b> \(4 голи\)/);
  assert.match(t, /🥇 Аня, Борис, Вова \+1 — 1/);
  assert.match(t, /👥 Різних гравців за сезон: <b>4<\/b>/);
  assert.doesNotMatch(t, /\n\n\n/, "без порожніх блоків");
  // сезон 2025 фікстури — перший з даними: новачків не показуємо
  const t25 = summary.text(ctx(), "2025");
  assert.doesNotMatch(t25, /Новачки/);
  assert.match(t25, /🦁 <b>Найбільше левів<\/b>\n🥇 Борис — 1/);
  assert.match(summary.text(ctx(), "2030"), /ще немає зіграних ігор/);
  assert.doesNotMatch(t25, NO_YEAR);
});

test("HTML: імена екрануються", () => {
  const data = fixture(); data.players[1].name = "Бо<рис>&";
  const t = summary.text(ctx({ data }), "2026");
  assert.match(t, /Бо&lt;рис&gt;&amp;/);
  assert.doesNotMatch(t, /<рис>/);
});

test("перегляд: «(сезон ще не завершено)» лише для поточного сезону; отримувачі — усі підключені", () => {
  const C = ctx();
  const ids = ["p1", "p2", "p3"];
  const pv = summary.preview(C, "2026", ids);
  assert.ok(pv.startsWith(T2026 + "\n\n"), "текст — точно такий, як отримають гравці");
  assert.match(pv, /<i>\(сезон ще не завершено\)<\/i>\nОтримають 3: Аня, Борис, Вова$/);
  assert.doesNotMatch(summary.preview(C, "2025", ids), /завершено/);
  assert.doesNotMatch(summary.preview(ctx({ now: new Date("2027-01-02T10:00:00Z") }), "2026", ids), /завершено/, "у 2027 сезон 2026 уже завершено");
  assert.deepEqual(summary.seasons(C), ["2026", "2025"]);
  assert.doesNotMatch(pv, NO_YEAR);
});

// ---------- через бота ----------
const SECRET = "s3cr3t", env = { TG_TOKEN: "123456:TG-TOKEN", GH_TOKEN: "github_pat_WORKER", TG_SECRET: SECRET, GH_REPO: "Stock3/football", GH_BRANCH: "main", SITE_ORIGIN: "https://stock3.github.io" };
function mockWorld({ data = fixture(), tg = { chats: allChats() } } = {}) {
  const w = { files: { "data.json": JSON.stringify(data), "index.html": HTML, "tg.json": JSON.stringify(tg) }, sent: [], tgCalls: [], mid: 500 };
  const gh = initGit(w);
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); const body = opt.body ? JSON.parse(opt.body) : null;
    const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/bot")) {
      const method = url.split("/").pop(); w.tgCalls.push({ method, body });
      if (method === "sendMessage" && w.block && w.block.includes(body.chat_id)) return res(403, { ok: false, description: "Forbidden: bot was blocked by the user" });
      if (method === "sendMessage") { w.sent.push(body); return res(200, { ok: true, result: { message_id: ++w.mid } }); }
      return res(200, { ok: true, result: true });
    }
    const r = gh(url, opt, body, res);
    if (r) return r;
    throw new Error("Неочікуваний запит " + url);
  };
  return w;
}
const tgState = (w) => JSON.parse(w.files["tg.json"]);
const quiet = async (fn) => { const orig = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = orig; } };
const clock = (t, d) => t.mock.timers.enable({ apis: ["Date"], now: d || NOW });
async function hook(body) {
  const waits = [];
  await worker.fetch(new Request("https://bot.example/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(body) }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}
const say = (text, from = ADMIN) => quiet(() => hook({ message: { text, chat: { id: from, type: "private" }, from: { username: "" } } }));
let cbn = 0;
const press = (data, from = ADMIN, mid = 9) => quiet(() => hook({ callback_query: { id: "cb" + ++cbn, from: { id: from }, data, message: { message_id: mid, chat: { id: from, type: "private" } } } }));
const edits = (w) => w.tgCalls.filter((c) => c.method === "editMessageText").map((c) => c.body);
const answers = (w) => w.tgCalls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.body);
const buttons = (kb) => kb.inline_keyboard.flat().map((b) => [b.text, b.callback_data]);
const KC = { S: {} };

test("меню адміна → «📊 Підсумки сезону» → сезон → перегляд → надіслати всім підключеним; повтор не дублює", async (t) => {
  clock(t);
  const w = mockWorld();
  await say("⚙️ Адмін");
  assert.ok(w.sent.at(-1).reply_markup.inline_keyboard.flat().some((b) => b.text === "📊 Підсумки сезону" && b.callback_data === "adm:sum"));
  await press("adm:sum");
  const menu = edits(w).at(-1);
  assert.equal(menu.text, "📊 Підсумки сезону. Який сезон?");
  assert.deepEqual(buttons(menu.reply_markup), [["Сезон 2026", "adm:sum:2026"], ["Сезон 2025", "adm:sum:2025"], ["← Назад", "adm:menu"]]);

  await press("adm:sum:2026");
  const pv = edits(w).at(-1);
  assert.equal(pv.parse_mode, "HTML");
  assert.equal(pv.text, T2026 + "\n\n— — —\n<i>(сезон ще не завершено)</i>\nОтримають 6: Аня, Борис, Вова, Гліб, Дана, Женя");
  const ok = pv.reply_markup.inline_keyboard[0][0].callback_data;
  assert.deepEqual(buttons(pv.reply_markup).map((b) => b[0]), ["📤 Надіслати", "✖️ Скасувати", "← Інший сезон"]);
  assert.match(ok, /^adm:sok:[0-9a-z]+$/);
  assert.equal(tgState(w).sum.season, "2026");
  assert.ok(w.commits.at(-1).message.startsWith("Бот: підсумки сезону"));

  const before = w.sent.length;
  await press(ok);
  const got = w.sent.slice(before);
  assert.equal(got.length, 6);
  assert.deepEqual(got.map((m) => m.chat_id).sort(), [101, 102, 103, 104, 105, 107]);
  for (const m of got) {
    assert.equal(m.text, T2026, "без позначки «сезон ще не завершено»");
    assert.equal(m.parse_mode, "HTML");
    assert.deepEqual(m.reply_markup, core.mainKb(m.chat_id === ADMIN, KC), "клавіатура внизу — як у розсилці");
  }
  assert.equal(tgState(w).sum, undefined);
  assert.match(edits(w).at(-1).text, /^📤 Підсумки сезону 2026 надіслано: 6\nАня, Борис, Вова, Гліб, Дана, Женя$/);
  assert.match(w.commits.at(-1).message, /підсумки сезону 2026 розіслано/);
  // повторне натискання (або повтор того ж оновлення Telegram) — нічого не шле
  await press(ok);
  assert.equal(answers(w).at(-1).text, "Уже неактуально");
  assert.equal(w.sent.length, before + 6);
  for (const s of [menu.text, pv.text, edits(w).at(-1).text, "Уже неактуально"]) assert.doesNotMatch(s, NO_YEAR);
});

test("підсумки: «Скасувати», застарілий перегляд, TTL години, не організатор", async (t) => {
  clock(t);
  const w = mockWorld();
  await press("adm:sum:2025");
  const old = edits(w).at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  assert.doesNotMatch(edits(w).at(-1).text, /завершено/);
  t.mock.timers.tick(1000);
  await press("adm:sum:2026");
  const cur = edits(w).at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  assert.notEqual(old, cur);
  const n = w.sent.length;
  await press(old);
  assert.equal(answers(w).at(-1).text, "Уже неактуально", "старий перегляд не діє");
  await press("adm:sx");
  assert.equal(tgState(w).sum, undefined);
  assert.match(edits(w).at(-1).text, /скасовано/);
  await press(cur);
  assert.equal(w.sent.length, n, "після скасування нічого не надіслано");

  // перегляд живе годину
  await press("adm:sum:2026");
  const id = edits(w).at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  t.mock.timers.tick(61 * 60e3);
  await press(id);
  assert.equal(answers(w).at(-1).text, "Уже неактуально");
  assert.equal(tgState(w).sum, undefined);
  assert.equal(w.sent.length, n);

  // не організатор
  await press("adm:sum", 102);
  assert.equal(answers(w).at(-1).text, core.context({ data: fixture(), DEF, tg: { chats: allChats() }, now: NOW }).S.say.adminOnly);
  await press("adm:sum:2026", 102);
  assert.equal(tgState(w).sum, undefined);
  // невідомий сезон
  await press("adm:sum:2019");
  assert.equal(answers(w).at(-1).text, "Уже неактуально");
});

test("підсумки: зіграних ігор немає — сезонів немає", async (t) => {
  clock(t);
  const w = mockWorld({ data: fixture({ games: [{ id: "g20261211", date: "2026-12-11", c: [], y: [], b: [], gy: 0, gb: 0 }] }) });
  await press("adm:sum");
  assert.equal(answers(w).at(-1).text, "Ще немає зіграних ігор");
});

test("підсумки: недоставлені — організатору; хто відключився після перегляду — не отримує", async (t) => {
  clock(t);
  const w = mockWorld();
  await press("adm:sum:2026");
  const id = edits(w).at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  const tg = tgState(w); delete tg.chats.p4; w.files["tg.json"] = JSON.stringify(tg); // Гліб відключився
  w.block = [chat("p3")]; // Вова заблокував бота
  const before = w.sent.length;
  await press(id);
  const got = w.sent.slice(before);
  assert.equal(got.filter((m) => m.text === T2026).length, 4, "6 − Гліб − Вова");
  assert.ok(got.some((m) => m.chat_id === ADMIN && m.text === "⚠️ Підсумки сезону не дійшли: Вова"));
  assert.ok(!got.some((m) => /Розсилка не дійшла/.test(m.text)));
});

test("режим тесту: як розсилка — усе в чат адміна з «👤 для Імʼя:», клавіатура адмінська, реальним гравцям — нічого", async (t) => {
  clock(t);
  const w = mockWorld({ data: fixture({ testMode: true }) });
  await press("adm:sum", 102);
  assert.equal(tgState(w).sum, undefined, "реальний гравець у тесті — нічого");
  await press("adm:sum:2026");
  assert.match(edits(w).at(-1).text, /Отримають 7: Аня, Борис, Вова, Гліб, Дана, Еля, Женя$/, "у тесті — усі активні, Еля без бота теж");
  const id = edits(w).at(-1).reply_markup.inline_keyboard[0][0].callback_data;
  const before = w.sent.length;
  await press(id);
  const got = w.sent.slice(before);
  assert.equal(got.length, 7);
  assert.ok(got.every((m) => m.chat_id === ADMIN && m.parse_mode === "HTML"));
  assert.ok(got.every((m) => JSON.stringify(m.reply_markup) === JSON.stringify(core.mainKb(true, KC))));
  assert.ok(got.some((m) => m.text === "👤 для Борис:\n" + T2026));
  assert.ok(got.some((m) => m.text === "👤 для Еля (немає бота):\n" + T2026));
  assert.ok(got.some((m) => m.text === T2026), "собі — без позначки");
});

test("normState зберігає tg.sum; крон його не губить", async (t) => {
  clock(t);
  const s = core.normState({ chats: {}, sum: { season: "2026", ids: ["p1"], id: "x", at: NOW.toISOString() } });
  assert.deepEqual(s.sum, { season: "2026", ids: ["p1"], id: "x", at: NOW.toISOString() });
  const w = mockWorld();
  await press("adm:sum:2026");
  const sum = tgState(w).sum;
  const waits = [];
  await quiet(async () => { await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); });
  assert.deepEqual(tgState(w).sum, sum);
});

// ---------- спільний блок ----------
test("ST: worker/src/st.js — точна копія блоку з index.html, і блок дає ті самі підсумки", () => {
  const html = HTML.replace(/\r\n/g, "\n");
  const block = html.match(/\/\*ST\*\/[\s\S]*?\/\*\/ST\*\//)[0];
  const copy = fs.readFileSync(path.join(dir, "..", "src", "st.js"), "utf8").replace(/\r\n/g, "\n");
  assert.ok(copy.includes("export const ST = (" + block + ")();"), "копія розійшлася — запусти node worker/sync.mjs");
  const SITE = new Function("return (" + block + ")();")();
  assert.deepEqual(SITE.seasonSummary(GAMES(), players(), "2026", ACH), ST.seasonSummary(GAMES(), players(), "2026", ACH));
});
