// Тести «🗳 Опитування» організатора: index.js з підміненим fetch (моки Telegram і GitHub) і зафіксованим годинником + чисті функції vote.js.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import * as vote from "../src/vote.js";
import worker from "../src/index.js";
import { initGit } from "./gh-mock.mjs";

Math.random = () => 0;
const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const DEF = core.parseDef(HTML);
const THU = new Date("2026-12-17T09:00:00Z"); // четвер, 11:00 у Києві
const GID = "g20261218";
const ADMIN = 101;
const Q = "Збираємось посидіти 27.12?";
// Аня — організатор; Дана (p5) без бота; Еля (p6) неактивна, але підключена
const NAMES = ["Аня", "Борис", "Вова", "Гліб", "Дана", "Еля"];
const chat = (pid) => 100 + +pid.slice(1);
const allChats = () => Object.fromEntries(["p1", "p2", "p3", "p4", "p6"].map((p) => [p, { id: chat(p), u: "" }]));
function fixture(o = {}) {
  return {
    v: 1,
    settings: { payFrom: "2026-11-01", org: "p1", testMode: !!o.testMode, poll: { need: 20 }, remind: { on: false, mode: "after", after: 1, times: ["12:00"], quiet: { from: "22:00", to: "09:00" }, every: 1, max: 3 } },
    players: NAMES.map((n, i) => ({ id: "p" + (i + 1), name: n, active: i < 5, ...(i === 1 ? { call: "Боря" } : {}) })),
    games: o.games || [],
  };
}

const SECRET = "s3cr3t", env = { TG_TOKEN: "123456:TG-TOKEN", GH_TOKEN: "github_pat_WORKER", TG_SECRET: SECRET, GH_REPO: "Stock3/football", GH_BRANCH: "main", SITE_ORIGIN: "https://stock3.github.io" };
// Telegram-мок памʼятає вміст повідомлень: редагування на той самий текст і кнопки — 400 «message is not modified», як справжній
function mockWorld({ data = fixture(), tg = { chats: allChats() }, block = [] } = {}) {
  const w = { files: { "data.json": JSON.stringify(data), "index.html": HTML, "tg.json": JSON.stringify(tg) }, sent: [], tgCalls: [], mid: 500, content: {}, notModified: 0 };
  const gh = initGit(w);
  globalThis.fetch = async (url, opt = {}) => {
    url = String(url); const body = opt.body ? JSON.parse(opt.body) : null;
    const res = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });
    if (url.startsWith("https://api.telegram.org/bot")) {
      const method = url.split("/").pop(); w.tgCalls.push({ method, body });
      const view = (b) => JSON.stringify([b.text, b.reply_markup || null]);
      if (method === "sendMessage") {
        if (block.includes(body.chat_id)) return res(403, { ok: false, description: "Forbidden: bot was blocked by the user" });
        w.sent.push({ ...body, mid: ++w.mid }); w.content[body.chat_id + ":" + w.mid] = view(body);
        return res(200, { ok: true, result: { message_id: w.mid } });
      }
      if (method === "editMessageText") {
        const k = body.chat_id + ":" + body.message_id;
        if (w.content[k] === view(body)) { w.notModified++; return res(400, { ok: false, description: "Bad Request: message is not modified: specified new message content and reply markup are exactly the same" }); }
        w.content[k] = view(body);
      }
      return res(200, { ok: true, result: true });
    }
    if (url.startsWith("https://api.open-meteo.com/")) return res(500, {});
    const r = gh(url, opt, body, res);
    if (r) return r;
    throw new Error("Неочікуваний запит " + url);
  };
  return w;
}
const tgState = (w) => JSON.parse(w.files["tg.json"]);
const quiet = async (fn) => { const orig = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = orig; } };
const clock = (t, d) => t.mock.timers.enable({ apis: ["Date"], now: d });
async function hook(body) {
  const waits = [];
  await worker.fetch(new Request("https://bot.example/tg", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": SECRET }, body: JSON.stringify(body) }), env, { waitUntil: (p) => waits.push(p) });
  await Promise.all(waits);
}
const say = (text, from = ADMIN) => quiet(() => hook({ message: { text, chat: { id: from, type: "private" }, from: { username: "" } } }));
let cbn = 0;
const press = (data, from = ADMIN, mid = 9) => quiet(() => hook({ callback_query: { id: "cb" + ++cbn, from: { id: from }, data, message: { message_id: mid, chat: { id: from, type: "private" } } } }));
const cron = () => quiet(async () => { const waits = []; await worker.scheduled({}, env, { waitUntil: (p) => waits.push(p) }); await Promise.all(waits); });
const last = (w) => w.sent.at(-1);
const labels = (kb) => kb.inline_keyboard.flat().map((b) => b.text);
const datas = (kb) => kb.inline_keyboard.flat().map((b) => b.callback_data);
const edits = (w) => w.tgCalls.filter((c) => c.method === "editMessageText").map((c) => c.body);
const answers = (w) => w.tgCalls.filter((c) => c.method === "answerCallbackQuery").map((c) => c.body.text || "");
const ballots = (w, from = 0) => w.sent.slice(from).filter((m) => m.text.endsWith("🗳 " + Q) && m.reply_markup);
const V = (w) => tgState(w).vote;
const MENU = 30; // id повідомлення з меню адміна (його редагує чернетка)

// Створити й розіслати опитування: стандартні варіанти, «Усі підключені»
async function create(w, { q = Q, own = null } = {}) {
  await press("adm:vote", ADMIN, MENU);
  await say(q);
  if (own) { await press("vd:own", ADMIN, MENU + 1); await say(own); }
  else await press("vd:std", ADMIN, MENU + 1);
  await press("vd:all", ADMIN, MENU + 1);
  await press("vd:ok:" + tgState(w).voteDraft.id, ADMIN, MENU + 1);
  return V(w);
}
// голос гравця pid за варіант i — з його бюлетеня
const cast = (w, pid, i) => press(`vp:${V(w).id}:${i}`, chat(pid), V(w).msg[pid]);

// ---------- створення ----------
test("опитування: створення — питання → стандартні варіанти → усі підключені → перегляд → надіслати; бюлетені й живе повідомлення організатору", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  await press("adm:vote", ADMIN, MENU);
  let e = edits(w).at(-1);
  assert.equal(e.message_id, MENU);
  assert.match(e.text, /^🗳 Нове опитування\nНапиши питання наступним повідомленням/);
  assert.deepEqual(tgState(w).voteDraft.step, "q");
  await say(Q);
  assert.equal(last(w).chat_id, ADMIN);
  assert.equal(last(w).text, `🗳 ${Q}\n\nЯкі варіанти відповіді?`);
  assert.deepEqual(labels(last(w).reply_markup), ["Стандартні: ✅ Буду / ❌ Не буду / 🤔 Не знаю", "✏️ Свої варіанти", "✖️ Скасувати"]);
  assert.deepEqual(tgState(w).voteDraft, { step: "opts", q: Q, at: THU.toISOString() });
  await press("vd:std", ADMIN, 41);
  e = edits(w).at(-1);
  assert.equal(e.text, `🗳 ${Q}\nВаріанти: ✅ Буду · ❌ Не буду · 🤔 Не знаю\n\nКому надіслати?`);
  assert.deepEqual(labels(e.reply_markup), ["Усі підключені", "Обрати", "✖️ Скасувати"]);
  await press("vd:all", ADMIN, 41);
  e = edits(w).at(-1);
  assert.equal(e.text, `🗳 Нове опитування\n\n${Q}\n\nВаріанти:\n• ✅ Буду\n• ❌ Не буду\n• 🤔 Не знаю\n\nОтримають 5: Аня, Борис, Вова, Гліб, Еля`, "без бота (Дана) — ні; підключена неактивна Еля — так");
  assert.deepEqual(labels(e.reply_markup), ["📤 Надіслати", "✖️ Скасувати"]);
  const D = tgState(w).voteDraft;
  assert.equal(D.step, "preview");
  assert.ok(datas(e.reply_markup).every((d) => !d.includes("|")));
  const n = w.sent.length;
  await press("vd:ok:" + D.id, ADMIN, 41);
  assert.equal(edits(w).at(-1).text, "📤 Опитування надіслано: 5\nАня, Борис, Вова, Гліб, Еля");
  assert.equal(tgState(w).voteDraft, undefined, "чернетку прибрано");
  const B = ballots(w, n);
  assert.deepEqual(B.map((m) => m.chat_id), [101, 102, 103, 104, 106]);
  assert.ok(B.every((m) => m.text === `🗳 ${Q}`));
  const v = V(w);
  assert.equal(v.id, D.id);
  assert.deepEqual(datas(B[1].reply_markup), [0, 1, 2].map((i) => `vp:${v.id}:${i}`));
  assert.deepEqual(B[1].reply_markup.inline_keyboard.map((r) => r.length), [1, 1, 1], "по варіанту в рядку");
  // організатору — ще й живе повідомлення з результатами (окремо від його бюлетеня)
  const live = w.sent.slice(n).find((m) => m.chat_id === ADMIN && /відповіли 0 з 5/.test(m.text));
  assert.equal(live.text, `🗳 ${Q}\nвідповіли 0 з 5\n\n✅ Буду (0)\n❌ Не буду (0)\n🤔 Не знаю (0)\n\nНе відповіли (5): Аня, Борис, Вова, Гліб, Еля`);
  assert.deepEqual(labels(live.reply_markup), ["🔄 Оновити", "🔒 Закрити"]);
  // стан: id повідомлень (для редагування при закритті)
  assert.deepEqual(v.ids, ["p1", "p2", "p3", "p4", "p6"]);
  assert.deepEqual(v.ans, {});
  assert.equal(v.adm, live.mid);
  assert.deepEqual(v.msg, Object.fromEntries(B.map((m) => ["p" + (m.chat_id - 100), m.mid])));
  assert.equal(v.q, Q);
  assert.deepEqual(v.opts, vote.STD);
  assert.ok(w.commits.some((c) => c.message === `Бот: опитування «${Q}»: старт` && c.files.join() === "tg.json"));
});

test("опитування: свої варіанти — 2–6, кожен ≤ 40 символів, без повторів; інакше пояснення й ще раз; задовге питання", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  await press("adm:vote", ADMIN, MENU);
  await say("x".repeat(301));
  assert.match(last(w).text, /^Задовге питання: 301 символів, можна до 300/);
  assert.equal(tgState(w).voteDraft.step, "q");
  await say("Куди йдемо?");
  await press("vd:own", ADMIN, 41);
  assert.match(edits(w).at(-1).text, /Надішли свої варіанти наступним повідомленням — кожен з нового рядка, від 2 до 6, кожен до 40 символів/);
  assert.equal(tgState(w).voteDraft.step, "own");
  const c0 = w.commits.length;
  for (const [txt, re] of [
    ["Лише один", /Потрібно від 2 до 6 варіантів, а в тебе 1/],
    ["1\n2\n3\n4\n5\n6\n7", /а в тебе 7/],
    ["Піца\n" + "д".repeat(41), /задовгий: 41 символів, можна до 40/],
    ["Піца\nСуші\nпіца", /Варіант «піца» повторюється/],
  ]) {
    await say(txt);
    assert.match(last(w).text, re, txt);
    assert.match(last(w).text, /Надішли варіанти ще раз/);
    assert.equal(tgState(w).voteDraft.step, "own");
  }
  assert.equal(w.commits.length, c0, "помилки не комітяться");
  // порожні рядки й зайві пробіли не рахуються; 40 символів — можна
  const forty = "😀" + "а".repeat(39);
  await say("  Піца  \n\n Суші   і   роли \n" + forty);
  assert.deepEqual(tgState(w).voteDraft.opts, ["Піца", "Суші і роли", forty]);
  assert.equal(tgState(w).voteDraft.step, "aud");
  assert.match(last(w).text, /Варіанти: Піца · Суші і роли · 😀/);
  assert.deepEqual(vote.parseOpts("a\nb\nc\nd\ne\nf").opts.length, 6);
});

test("опитування: «Обрати» — перемикачі ⬜/☑️ по 2 в рядку, «Готово (0)» лише з підказкою, вибраним — бюлетень", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  await press("adm:vote", ADMIN, MENU); await say(Q); await press("vd:std", ADMIN, 41);
  await press("vd:sel", ADMIN, 41);
  let e = edits(w).at(-1);
  assert.equal(e.text, `🗳 ${Q}\n\nКому надіслати? Обери гравців (обрано 0):`);
  assert.deepEqual(e.reply_markup.inline_keyboard.map((r) => r.map((b) => b.text)), [["⬜ Аня", "⬜ Борис"], ["⬜ Вова", "⬜ Гліб"], ["⬜ Еля"], ["Готово (0)", "✖️ Скасувати"]]);
  assert.equal(e.reply_markup.inline_keyboard[0][1].callback_data, "vd:t:p2");
  await press("vd:done", ADMIN, 41);
  assert.equal(answers(w).at(-1), "Обери хоча б одного гравця");
  assert.equal(tgState(w).voteDraft.step, "sel");
  await press("vd:t:p2", ADMIN, 41); await press("vd:t:p3", ADMIN, 41);
  e = edits(w).at(-1);
  assert.deepEqual(labels(e.reply_markup), ["⬜ Аня", "☑️ Борис", "☑️ Вова", "⬜ Гліб", "⬜ Еля", "Готово (2)", "✖️ Скасувати"]);
  assert.match(e.text, /обрано 2/);
  await press("vd:t:p2", ADMIN, 41);
  assert.deepEqual(tgState(w).voteDraft.sel, ["p3"]);
  await press("vd:t:p5", ADMIN, 41); // без бота — не обрати
  assert.equal(answers(w).at(-1), "Цього гравця немає серед підключених");
  await press("vd:done", ADMIN, 41);
  assert.match(edits(w).at(-1).text, /Отримають 1: Вова$/);
  const n = w.sent.length;
  await press("vd:ok:" + tgState(w).voteDraft.id, ADMIN, 41);
  assert.deepEqual(ballots(w, n).map((m) => m.chat_id), [103]);
  assert.deepEqual(V(w).ids, ["p3"]);
  assert.match(w.sent.slice(n).find((m) => m.chat_id === ADMIN).text, /Не відповіли \(1\): Вова/, "організатор не серед отримувачів — лише живе повідомлення");
});

test("опитування: «✖️ Скасувати» і /cancel на будь-якому кроці; старі кнопки чернетки неактуальні; чернетка живе годину", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  await press("adm:vote", ADMIN, MENU);
  await say("/cancel");
  assert.equal(last(w).text, "Опитування скасовано");
  assert.equal(tgState(w).voteDraft, undefined);
  await say(Q);
  assert.match(last(w).text, /Я вмію/, "без чернетки текст — звичайне повідомлення");
  await press("vd:std", ADMIN, 41);
  assert.equal(answers(w).at(-1), "Уже неактуально");
  await press("adm:vote", ADMIN, MENU); await say(Q); await press("vd:std", ADMIN, 41); await press("vd:sel", ADMIN, 41);
  await press("vd:x", ADMIN, 41);
  assert.equal(edits(w).at(-1).text, "Опитування скасовано");
  assert.equal(tgState(w).voteDraft, undefined);
  // на кроці перегляду; застарілий перегляд
  await press("adm:vote", ADMIN, MENU); await say(Q); await press("vd:std", ADMIN, 41); await press("vd:all", ADMIN, 41);
  await press("vd:ok:zzz", ADMIN, 41);
  assert.equal(answers(w).at(-1), "Це застарілий перегляд — дивись останній");
  await say("/cancel");
  assert.equal(tgState(w).voteDraft, undefined);
  assert.equal(V(w), undefined, "нічого не розіслано");
  // годину без дій — чернетка протухла: текст — звичайне повідомлення, будь-який крок прибирає її з tg.json
  await press("adm:vote", ADMIN, MENU);
  t.mock.timers.setTime(THU.getTime() + 61 * 60e3);
  await say(Q);
  assert.match(last(w).text, /Я вмію/);
  await say("/who"); // будь-який крок опитування прибирає протухлу чернетку з tg.json
  assert.equal(tgState(w).voteDraft, undefined);
});

test("опитування: чернетка, розсилка й причина /out — окремі; звичайний текст забирає те, що почалось пізніше; /cancel — пізніше з розсилки й чернетки", async (t) => {
  clock(t, THU);
  const w = mockWorld({ data: fixture({ games: [{ id: GID, date: "2026-12-18", c: ["p1"], y: [], b: [], gy: 0, gb: 0 }] }) });
  await say("/poll");
  const at = (min) => t.mock.timers.setTime(THU.getTime() + min * 60e3);
  // /out (1) → розсилка (2) → чернетка (3): текст — питання; далі розсилка; далі причина
  at(1); await say("❌ Не зможу");
  at(2); await press("adm:bc"); await press("bc:all");
  at(3); await press("adm:vote", ADMIN, MENU);
  at(4); await say(Q);
  assert.equal(tgState(w).voteDraft.step, "opts");
  assert.equal(tgState(w).voteDraft.q, Q);
  assert.equal(tgState(w).bc.step, "text", "розсилка досі чекає");
  assert.ok(tgState(w).poll.wait.p1, "причина досі чекає");
  // чернетка на кроці opts текст не чекає — наступний текст іде в розсилку (пізніша з решти)
  at(5); await say("текст розсилки");
  assert.equal(tgState(w).bc.step, "preview");
  assert.equal(tgState(w).voteDraft.step, "opts");
  // свої варіанти (крок own) — знову пізніше за розсилку: текст — варіанти
  at(6); await press("vd:own", ADMIN, 41);
  at(7); await say("Так\nНі");
  assert.deepEqual(tgState(w).voteDraft.opts, ["Так", "Ні"]);
  assert.equal(tgState(w).bc.text, "текст розсилки");
  // /cancel: пізніша — чернетка (7) → лише вона; потім розсилка; потім нічого
  at(8); await say("/cancel");
  assert.equal(tgState(w).voteDraft, undefined);
  assert.equal(tgState(w).bc.step, "preview");
  await say("/cancel");
  assert.equal(tgState(w).bc, undefined);
  await say("/cancel");
  assert.match(last(w).text, /Нічого скасовувати/);
  // тепер текст — причина /out
  at(9); await say("захворів");
  assert.equal(tgState(w).poll.inv.p1.reason, "захворів");
  // причина пізніше за чернетку: текст — причина, чернетка чекає
  at(10); await say("✅ Хочу грати");
  at(11); await press("adm:vote", ADMIN, MENU);
  at(12); await say("❌ Не зможу");
  at(13); await say("знову причина");
  assert.equal(tgState(w).poll.inv.p1.reason, "знову причина");
  assert.equal(tgState(w).voteDraft.step, "q");
  // команда й кнопка внизу не стають питанням
  await say("/who"); await say("👥 Хто йде"); await say("👤 Профіль");
  assert.equal(tgState(w).voteDraft.step, "q");
  // текст не-організатора не стає питанням
  await say("питання від Бориса", 102);
  assert.equal(tgState(w).voteDraft.step, "q");
});

test("опитування: лише організатор — меню, кнопки чернетки й закриття", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  await create(w);
  const ADM = DEF.say.adminOnly, c0 = w.commits.length, id = V(w).id;
  for (const d of ["adm:vote", "vd:std", "vd:sel", "vd:t:p2", "vd:done", "vd:x", `vp:${id}:a`, `vp:${id}:c`, `vp:${id}:cy`]) {
    await press(d, 102);
    assert.equal(answers(w).at(-1), ADM, d);
  }
  assert.equal(w.commits.length, c0);
  assert.equal(V(w).closedAt, undefined);
});

// ---------- одне активне ----------
test("опитування: одне активне — «🗳 Опитування» показує результати з [Закрити]; новий перегляд не надсилається", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  await create(w);
  await cast(w, "p2", 0);
  const id = V(w).id;
  // чернетку почали до старту першого — «Надіслати» не спрацює
  await press("adm:vote", ADMIN, 77);
  const e = edits(w).at(-1);
  assert.equal(e.message_id, 77);
  assert.match(e.text, new RegExp(`^🗳 ${Q.replace("?", "\\?")}\nвідповіли 1 з 5\n\n✅ Буду \\(1\\): Борис`));
  assert.deepEqual(datas(e.reply_markup), [`vp:${id}:a`, `vp:${id}:c`]);
  assert.equal(tgState(w).voteDraft, undefined, "нової чернетки немає");
  // гонка: чернетка з переглядом лежить у стані, а опитування вже йде
  const tg = tgState(w); tg.voteDraft = { step: "preview", q: "Інше?", opts: vote.STD, ids: ["p2"], id: "abc", at: THU.toISOString() }; w.files["tg.json"] = JSON.stringify(tg);
  const n = w.sent.length;
  await press("vd:ok:abc", ADMIN, 41);
  assert.equal(answers(w).at(-1), "Уже йде інше опитування — спершу закрий його");
  assert.equal(V(w).id, id);
  assert.equal(w.sent.length, n);
});

// ---------- голос ----------
test("опитування: голос і зміна голосу — повідомлення гравця з розкладом і іменами, вибір позначено, [🔄 Оновити]; живе повідомлення організатора оновлюється", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  const v = await create(w);
  await cast(w, "p3", 0);
  await cast(w, "p2", 0);
  let e = edits(w).at(-2); // бюлетень Бориса (останнє — живе повідомлення організатора)
  assert.equal(e.chat_id, 102);
  assert.equal(e.message_id, v.msg.p2);
  assert.equal(e.text, `🗳 ${Q}\nТвій вибір: ✅ Буду\n\n✅ Буду (2): Борис, Вова\n❌ Не буду (0)\n🤔 Не знаю (0)`, "у розкладі — імʼя, не «як звертатися»");
  assert.deepEqual(labels(e.reply_markup), ["• ✅ Буду", "❌ Не буду", "🤔 Не знаю", "🔄 Оновити"]);
  assert.deepEqual(datas(e.reply_markup), [`vp:${v.id}:0`, `vp:${v.id}:1`, `vp:${v.id}:2`, `vp:${v.id}:r`]);
  assert.equal(answers(w).at(-1), "Записав: ✅ Буду");
  let live = edits(w).at(-1);
  assert.deepEqual([live.chat_id, live.message_id], [ADMIN, v.adm]);
  assert.equal(live.text, `🗳 ${Q}\nвідповіли 2 з 5\n\n✅ Буду (2): Борис, Вова\n❌ Не буду (0)\n🤔 Не знаю (0)\n\nНе відповіли (3): Аня, Гліб, Еля`);
  assert.deepEqual(labels(live.reply_markup), ["🔄 Оновити", "🔒 Закрити"]);
  // інших гравців не оновлюємо: Вова свого повідомлення не отримав
  assert.equal(edits(w).filter((x) => x.chat_id === 103).length, 1);
  // змінити голос
  await cast(w, "p2", 2);
  e = edits(w).at(-2);
  assert.match(e.text, /Твій вибір: 🤔 Не знаю\n\n✅ Буду \(1\): Вова\n❌ Не буду \(0\)\n🤔 Не знаю \(1\): Борис$/);
  assert.deepEqual(labels(e.reply_markup).slice(0, 3), ["✅ Буду", "❌ Не буду", "• 🤔 Не знаю"]);
  assert.deepEqual(V(w).ans, { p3: 0, p2: 2 });
  assert.match(edits(w).at(-1).text, /🤔 Не знаю \(1\): Борис/);
  // той самий варіант ще раз — без коміту
  const c0 = w.commits.length;
  await cast(w, "p2", 2);
  assert.equal(w.commits.length, c0);
  assert.equal(answers(w).at(-1), "Записав: 🤔 Не знаю");
  // організатор голосує своїм бюлетенем — як усі
  await cast(w, "p1", 1);
  assert.equal(V(w).ans.p1, 1);
  // хто не отримував (Дана без бота) — ні; неіснуючий варіант — мовчки
  await press(`vp:${v.id}:0`, chat("p5"), 1);
  assert.match(answers(w).at(-1), /Я тебе ще не знаю/);
  await press(`vp:${v.id}:9`, chat("p4"), v.msg.p4);
  assert.equal(V(w).ans.p4, undefined);
  assert.ok(w.commits.some((c) => c.message === `Бот: опитування «${Q}»: голос`));
});

test("опитування: 🔄 Оновити — свіжі результати без коміту; без змін — «message is not modified» не ламає відповідь", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  const v = await create(w);
  await cast(w, "p2", 0);
  await cast(w, "p3", 1); // Борис цього ще не бачить
  const c0 = w.commits.length;
  await press(`vp:${v.id}:r`, 102, v.msg.p2);
  const e = edits(w).at(-1);
  assert.equal(e.text, `🗳 ${Q}\nТвій вибір: ✅ Буду\n\n✅ Буду (1): Борис\n❌ Не буду (1): Вова\n🤔 Не знаю (0)`);
  assert.equal(answers(w).at(-1), "Оновлено");
  assert.equal(w.commits.length, c0, "оновлення стану не змінює");
  // ще раз без змін — Telegram каже «not modified», бот усе одно відповідає на натискання
  const nm = w.notModified;
  await press(`vp:${v.id}:r`, 102, v.msg.p2);
  assert.equal(w.notModified, nm + 1);
  assert.equal(answers(w).at(-1), "Оновлено");
  // організатор: 🔄 у живому повідомленні
  await press(`vp:${v.id}:a`, ADMIN, v.adm);
  assert.equal(answers(w).at(-1), "Оновлено");
  assert.equal(w.commits.length, c0);
});

// ---------- закриття ----------
test("опитування: «🔒 Закрити» з підтвердженням — бюлетені стають підсумком без кнопок, кожному нове «Опитування завершено», організатору — з «Не відповіли»; старі кнопки", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  const v = await create(w);
  await cast(w, "p2", 0); await cast(w, "p3", 0); await cast(w, "p4", 1);
  await press(`vp:${v.id}:c`, ADMIN, v.adm);
  let e = edits(w).at(-1);
  assert.match(e.text, /Закрити опитування\? Кожен учасник отримає підсумок\.$/);
  assert.deepEqual(labels(e.reply_markup), ["🔒 Так, закрити", "← Ні"]);
  assert.equal(V(w).closedAt, undefined, "ще не закрито");
  await press(`vp:${v.id}:a`, ADMIN, v.adm); // «← Ні»
  assert.deepEqual(labels(edits(w).at(-1).reply_markup), ["🔄 Оновити", "🔒 Закрити"]);
  const n = w.sent.length, e0 = edits(w).length;
  await press(`vp:${v.id}:c`, ADMIN, v.adm);
  await press(`vp:${v.id}:cy`, ADMIN, v.adm);
  assert.equal(answers(w).at(-1), "🔒 Опитування закрито");
  assert.ok(V(w).closedAt);
  const final = `✅ Буду (2): Борис, Вова\n❌ Не буду (1): Гліб\n🤔 Не знаю (0)`;
  const ed = edits(w).slice(e0 + 1);
  // бюлетені — усім отримувачам (і тим, хто не голосував), без кнопок
  for (const p of ["p1", "p2", "p3", "p4", "p6"]) {
    const x = ed.find((y) => y.chat_id === chat(p) && y.message_id === v.msg[p]);
    assert.ok(x, p);
    assert.equal(x.reply_markup, undefined);
    assert.match(x.text, /🔒 Опитування завершено$/);
  }
  assert.equal(ed.find((y) => y.message_id === v.msg.p2).text, `🗳 ${Q}\nТвій вибір: ✅ Буду\n\n${final}\n\n🔒 Опитування завершено`);
  assert.equal(ed.find((y) => y.message_id === v.msg.p6).text, `🗳 ${Q}\nТи ще не відповів\n\n${final}\n\n🔒 Опитування завершено`);
  const adm = ed.find((y) => y.message_id === v.adm);
  assert.equal(adm.text, `🗳 ${Q}\n🔒 Опитування завершено · відповіли 3 з 5\n\n${final}\n\nНе відповіли (2): Аня, Еля`);
  assert.equal(adm.reply_markup, undefined);
  // кожному — одне нове повідомлення з підсумком
  const fin = w.sent.slice(n);
  assert.deepEqual(fin.map((m) => m.chat_id).sort(), [101, 102, 103, 104, 106]);
  assert.ok(fin.every((m) => m.text === `🗳 Опитування завершено: ${Q}\n\n${final}` && !m.reply_markup));
  assert.ok(w.commits.some((c) => c.message === `Бот: опитування «${Q}»: закрито`));
  // старі кнопки — «Опитування завершено», стан не змінюється
  const c0 = w.commits.length;
  for (const [d, from] of [[`vp:${v.id}:1`, 102], [`vp:${v.id}:r`, 103], [`vp:${v.id}:cy`, ADMIN], [`vp:${v.id}:a`, ADMIN]]) {
    await press(d, from);
    assert.equal(answers(w).at(-1), vote.CLOSED, d);
  }
  assert.equal(w.commits.length, c0);
  // «🗳 Опитування» після закриття — нова чернетка; нове опитування прибирає закрите
  await press("adm:vote", ADMIN, MENU);
  assert.equal(tgState(w).voteDraft.step, "q");
  const v2 = await create(w, { q: "Друге?", own: "Так\nНі" });
  assert.notEqual(v2.id, v.id);
  await press(`vp:${v.id}:0`, 102);
  assert.equal(answers(w).at(-1), vote.CLOSED, "кнопки старого — завершено");
});

test("опитування: закриття з меню адміна — те повідомлення теж стає підсумком", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  const v = await create(w);
  await press("adm:vote", ADMIN, 77);
  await press(`vp:${v.id}:c`, ADMIN, 77);
  await press(`vp:${v.id}:cy`, ADMIN, 77);
  const ed = edits(w);
  assert.ok(ed.some((e) => e.message_id === 77 && /^🗳 .*\n🔒 Опитування завершено · відповіли 0 з 5/.test(e.text) && !e.reply_markup));
  assert.ok(ed.some((e) => e.message_id === v.adm && /🔒 Опитування завершено/.test(e.text)));
});

test("опитування: само закривається через 7 днів (cron, поза тихими годинами), закрите прибирається через 3 дні", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  const v = await create(w);
  await cast(w, "p2", 1);
  t.mock.timers.setTime(THU.getTime() + 6.9 * 864e5);
  await cron();
  assert.equal(V(w).closedAt, undefined, "ще не минуло");
  // 7 днів минуло вночі (тихі години 22:00–09:00) — чекаємо ранку
  t.mock.timers.setTime(Date.parse("2026-12-24T21:30:00Z")); // 23:30 Київ
  await cron();
  assert.equal(V(w).closedAt, undefined, "у тихі години не закриваємо");
  t.mock.timers.setTime(Date.parse("2026-12-25T07:15:00Z")); // 09:15
  const n = w.sent.length;
  await cron();
  assert.equal(V(w).closedAt, "2026-12-25T07:15:00.000Z");
  const got = w.sent.slice(n);
  assert.equal(got.filter((m) => m.text.startsWith("🗳 Опитування завершено: ")).length, 5);
  assert.ok(got.some((m) => m.chat_id === ADMIN && m.text.includes(`🗳 Опитування «${Q}» закрито: минуло 7 днів`)), "організатору — що закрито само");
  assert.ok(edits(w).some((e) => e.message_id === v.adm && /🔒 Опитування завершено/.test(e.text)));
  await press(`vp:${v.id}:0`, 103, v.msg.p3);
  assert.equal(answers(w).at(-1), vote.CLOSED);
  // ще 2 дні — лежить; 3 — прибрано
  t.mock.timers.setTime(Date.parse("2026-12-27T08:00:00Z"));
  await cron();
  assert.ok(V(w));
  t.mock.timers.setTime(Date.parse("2026-12-28T08:00:00Z"));
  await cron();
  assert.equal(V(w), undefined);
  await press(`vp:${v.id}:0`, 103, v.msg.p3);
  assert.equal(answers(w).at(-1), vote.CLOSED);
});

// ---------- доставка, режим тесту, конфлікти ----------
test("опитування: кому не дійшло — не в опитуванні, організатору — хто саме", async (t) => {
  clock(t, THU);
  const w = mockWorld({ block: [104] }); // Гліб заблокував бота
  await create(w);
  assert.deepEqual(V(w).ids, ["p1", "p2", "p3", "p6"]);
  assert.ok(w.sent.some((m) => m.chat_id === ADMIN && /⚠️ Опитування не дійшло: Гліб/.test(m.text)));
  assert.ok(edits(w).some((e) => e.message_id === V(w).adm && /відповіли 0 з 4/.test(e.text)), "живе повідомлення — уже без Гліба");
});

test("опитування: режим тесту — отримувачі всі активні гравці, усе адміну з «👤 для Імʼя:»; кнопки голосують від імені гравця", async (t) => {
  clock(t, THU);
  const w = mockWorld({ data: fixture({ testMode: true }) });
  // реальний гравець під час тесту — нічого не змінює
  await press("adm:vote", 102);
  assert.equal(tgState(w).voteDraft, undefined);
  const n = w.sent.length;
  const v = await create(w);
  assert.deepEqual(v.ids, ["p1", "p2", "p3", "p4", "p5"], "усі активні (Дана без бота теж), неактивна Еля — ні");
  const got = w.sent.slice(n);
  assert.ok(got.every((m) => m.chat_id === ADMIN), "реальним гравцям — нічого");
  const B = ballots(w, n);
  assert.equal(B.length, 5);
  assert.ok(B.some((m) => m.text === `👤 для Дана (немає бота):\n🗳 ${Q}`));
  assert.ok(B.some((m) => m.text === `🗳 ${Q}`), "собі — без позначки");
  const bor = B.find((m) => m.text.startsWith("👤 для Борис:"));
  assert.deepEqual(datas(bor.reply_markup), [0, 1, 2].map((i) => `vp:${v.id}:${i}|p2`));
  assert.equal(v.msg.p2, bor.mid);
  // кнопка в повідомленні «для Борис» — голос Бориса
  await press(`vp:${v.id}:1|p2`, ADMIN, bor.mid);
  assert.deepEqual(V(w).ans, { p2: 1 });
  const e = edits(w).find((x) => x.message_id === bor.mid);
  assert.equal(e.chat_id, ADMIN);
  assert.match(e.text, /^👤 для Борис:\n🗳 .*\nТвій вибір: ❌ Не буду\n/);
  assert.deepEqual(datas(e.reply_markup), [`vp:${v.id}:0|p2`, `vp:${v.id}:1|p2`, `vp:${v.id}:2|p2`, `vp:${v.id}:r|p2`]);
  assert.ok(edits(w).some((x) => x.message_id === v.adm && /❌ Не буду \(1\): Борис/.test(x.text)), "живе повідомлення — без позначки");
  // /as — команди від імені гравця далі працюють; закриття: підсумок кожному — адміну з позначкою
  await press(`vp:${v.id}:c`); await press(`vp:${v.id}:cy`, ADMIN, v.adm);
  const fin = w.sent.filter((m) => m.text.includes("🗳 Опитування завершено: "));
  assert.equal(fin.length, 5);
  assert.ok(fin.every((m) => m.chat_id === ADMIN));
  assert.ok(fin.some((m) => m.text.startsWith("👤 для Гліб:\n🗳 Опитування завершено: ")));
  assert.ok(edits(w).some((x) => x.message_id === bor.mid && x.text.startsWith("👤 для Борис:\n") && /🔒 Опитування завершено$/.test(x.text)));
});

test("опитування: конфлікт запису — крок перераховується, голос один раз, повідомлення лише після коміту", async (t) => {
  clock(t, THU);
  const w = mockWorld();
  const v = await create(w);
  w.conflicts = 1;
  const e0 = edits(w).length;
  await cast(w, "p2", 0);
  assert.equal(w.conflicts, 0, "конфлікт справді був");
  assert.deepEqual(V(w).ans, { p2: 0 });
  assert.equal(edits(w).length - e0, 2, "одне редагування бюлетеня й одне — живого повідомлення");
  // чужий коміт між голосами (сайт зберіг data.json) не губить голоси
  w.conflicts = 2;
  await cast(w, "p3", 2);
  assert.deepEqual(V(w).ans, { p2: 0, p3: 2 });
  // закриття під конфліктом — підсумок один раз
  w.conflicts = 1;
  const n = w.sent.length;
  await press(`vp:${v.id}:cy`, ADMIN, v.adm);
  assert.equal(w.sent.slice(n).filter((m) => m.text.startsWith("🗳 Опитування завершено: ")).length, 5);
  assert.equal(w.commits.filter((c) => /закрито/.test(c.message)).length, 1);
  assert.ok(w.attempts.length > w.commits.length, "були відхилені спроби");
});

// ---------- чисті функції ----------
test("опитування: normState/applyOps зберігають tg.vote і tg.voteDraft; voteDraftActive — година й лише кроки з текстом", () => {
  const vt = { id: "x", q: "?", opts: ["a", "b"], ids: ["p1"], ans: { p1: 1 }, msg: { p1: 5 }, adm: 6, at: "2026-12-17T09:00:00.000Z" };
  const dr = { step: "sel", q: "?", opts: ["a", "b"], sel: ["p2"], at: "2026-12-17T09:00:00.000Z" };
  assert.deepEqual(core.normState({ vote: vt, voteDraft: dr }).vote, vt);
  const s = core.applyOps({ vote: vt, voteDraft: dr, chats: {} }, [{ op: "link", pid: "p3", id: 3, at: "x" }], fixture(), "2026-12-17");
  assert.deepEqual([s.vote, s.voteDraft], [vt, dr]);
  const now = Date.parse(dr.at);
  assert.ok(core.voteDraftActive({ voteDraft: dr }, now + 59 * 60e3));
  assert.equal(core.voteDraftActive({ voteDraft: dr }, now + 60 * 60e3), null);
  assert.equal(core.voteDraftText(dr), false);
  assert.equal(core.voteDraftText({ ...dr, step: "q" }), true);
  assert.equal(core.voteDraftText({ ...dr, step: "own" }), true);
  const C = core.context({ data: fixture(), DEF, tg: { chats: allChats() }, now: THU });
  const V0 = { ...vt, ids: ["p1", "p2", "p3"], ans: { p3: 0, p1: 0 }, opts: ["Так", "Ні"] };
  assert.equal(vote.breakdown(C, V0), "Так (2): Аня, Вова\nНі (0)");
  assert.match(vote.adminText(C, V0), /Не відповіли \(1\): Борис$/);
});
