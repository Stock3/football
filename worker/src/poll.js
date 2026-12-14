// Опитування «хто йде» на найближчу пʼятницю. Чиста логіка без мережі, як і core.js.
//
// step(C, ev) → { data, tg, msgs, edits, answer, weather, note, dnote }
//   data / tg — новий data.json / tg.json або null, якщо файл не змінився.
//   index.js записує спершу data.json, потім tg.json; при конфлікті (409) перечитує обидва файли й викликає step
//   ще раз на свіжих даних, тож обробники ідемпотентні (повторний «Буду» не додасть гравця двічі тощо).
//   Повідомлення надсилаються лише після успішного запису.
//
// Склад гри живе в data.json (c — «буде», y/b — команди, gy/gb — гості). У tg.json — лише стан опитування:
// poll { game, open, startedAt, closedAt?, announced, short, empty?, queueFront: [pid], wait?: {pid: ISO},
//        inv: { pid: { at, ans: "yes"|"no"|"later"|null, laterUntil?, remindedAt?, reason?, nobot?, msg?, req?, reqTold? } } }
//   inv — кого бот запрошував; announced — коли розіслано «Збір є»; short — після «Збір є» когось бракує;
//   «День гри» — сьогодні (Київ) дата гри опитування.
//   req — гравець сам попросився грати (/in, «↩️ Повернутися», «Передумав», «Буду»), коли склад був повний, і чекає місця
//   (ans "no", місця не тримає). Не в день гри він чекає в черзі за prio — на тому ж місці, що й у запрошеннях;
//   у день гри — у queueFront (за часом натискання), і ці гравці йдуть перед чергою за prio.
//   reqTold — гравцю з черги вже сказано «Нас уже {count} ✅ … ти в черзі» (pollFull, один раз після «Збір є»).
//   queueFront — попросились у день гри (у старих даних — і раніше): перші на наступне вільне місце;
//   wait — після /out чекаємо причину; empty — організатору вже сказано, що черга закінчилась;
//   inv.msg — id повідомлення з кнопками: останнє запрошення чи нагадування або те, на яке натиснув гравець (щоб /out і /in могли його відредагувати).
//
// Події ev.t: start (/poll або автозапуск), end (/endpoll), cb (кнопка), ask (/out), out (причина або /skip), in (/in — хочу грати),
//   who (/who), sync (сайт зберіг дані), tick (cron), invmsg (index.js розіслав запрошення й нагадування: id повідомлень і кому не дійшло),
//   testreset (/testreset — лише в режимі тесту: скинути опитування й прапорці надсилання тестової гри),
//   bctext / bccancel (текст розсилки й /cancel), а кнопки «adm:…»/«bc:…» (меню адміна, розсилка) — у cb → admin.js; розсилка — tg.bc.
//   lion / lionmsg і кнопки «lv:…» — голосування «🦁 Лев матчу» (lion.js; стан — tg.lion, результат — games[].lion/lv).
//   ach — 🏅 нові досягнення (achbot.js; стан — tg.ach).
//   vdtext / vdcancel / votemsg і кнопки «vd:…»/«vp:…» — 🗳 опитування організатора (vote.js; стан — tg.voteDraft, tg.vote);
//   tick ще закриває його через 7 днів і прибирає закрите.
// Режим тесту (settings.testMode): ev.as — id гравця, від імені якого діє адмін (/as; кнопка в перенаправленому повідомленні несе id
//   гравця третьою частиною callback_data «дія|гра|гравець»). Події не з чату адміна ігноруються.
import { fill, pick, nameOf, gameIds, gameVars, dmon, played, inQuiet, nextFriday, addDays, gameTime, DAYS, chatFor, testOn, testBlocked, bcActive, voteDraftActive } from "./core.js";
import * as admin from "./admin.js";
import * as stats from "./stats.js";
import * as lion from "./lion.js";
import * as achbot from "./achbot.js";
import * as vote from "./vote.js";

export const REMIND_AFTER_H = 3;
const H = 3600e3;
// «Скажу пізніше»: варіанти й за замовчуванням (хв); у день гри — коротші
const LATER = { l10: 10, l15: 15, l30: 30, l60: 60, l120: 120 };
const LATER_LABEL = { 10: "10 хв", 15: "15 хв", 30: "30 хв", 60: "1 год", 120: "2 год" };
const LATER_OPTS = { day: [15, 30, 60], other: [10, 30, 60, 120] };
const LATER_DEF = { day: 30, other: 120 };
const SLACK = 5 * 60e3; // cron */15 спрацьовує з невеликим запізненням: інтервал нагадувань рахуємо з запасом
const clone = (x) => JSON.parse(JSON.stringify(x));
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- черга й підрахунок ----------
const hasPrio = (p) => p.prio != null && p.prio !== "" && isFinite(+p.prio);
export function byPrio(a, b) {
  if (hasPrio(a) !== hasPrio(b)) return hasPrio(a) ? -1 : 1;
  if (hasPrio(a) && +a.prio !== +b.prio) return +a.prio - +b.prio;
  return String(a.name).localeCompare(String(b.name), "uk");
}
// Черга запрошень: активні гравці за prio (без prio — після, за імʼям). Неактивних не запрошуємо.
export const queue = (players) => players.filter((p) => p.active !== false).sort(byPrio).map((p) => p.id);
export const need = (C) => C.S.poll.need;
export const count = (g) => gameIds(g).length + (+g.gy || 0) + (+g.gb || 0);
const inGame = (g, pid) => gameIds(g).includes(pid);
// Тримають місце: запрошені, які ще не відповіли або сказали «пізніше» (і ті, кому написати має організатор)
const holds = (P, g, pid) => !inGame(g, pid) && !!P.inv[pid] && (P.inv[pid].ans == null || P.inv[pid].ans === "later");
const holders = (P, g) => Object.keys(P.inv).filter((pid) => holds(P, g, pid));
const free = (X, g) => need(X.C) - count(g) - holders(X.P, g).length;
export const isGameDay = (C, g) => !!g && C.T.date === g.date;
// Чекають місця: самі попросились (req), не в грі й місця не тримають
const waiting = (P, g, pid) => !!P.inv[pid] && !!P.inv[pid].req && !inGame(g, pid) && !holds(P, g, pid);
const unqueue = (P, pid) => { P.queueFront = P.queueFront.filter((x) => x !== pid); if (P.inv[pid]) { delete P.inv[pid].req; delete P.inv[pid].reqTold; } };

// Дата гри для опитування: найближча пʼятниця; у пʼятницю після часу гри — наступна.
export function pollDate(C) {
  const f = nextFriday(C.T);
  return f === C.T.date && C.T.time >= gameTime(C.S) ? addDays(f, 7) : f;
}
const pastGame = (C, g) => C.T.date > g.date || (C.T.date === g.date && C.T.time >= gameTime(C.S));

// Групи для /who і сайту
export function groups(g, P) {
  const r = { yes: gameIds(g), queue: [], no: [], later: [], wait: [], nobot: [] };
  for (const [pid, x] of Object.entries((P && P.game === g.id && P.inv) || {})) {
    if (r.yes.includes(pid) || x.ans === "yes") continue;
    if (x.ans === "no" && x.req) r.queue.push(pid);
    else if (x.ans === "no") r.no.push(pid);
    else if (x.ans === "later") r.later.push(pid);
    else if (x.nobot) r.nobot.push(pid);
    else r.wait.push(pid);
  }
  return r;
}
export function whoText(C, g, P) {
  const G = groups(g, P), guests = (+g.gy || 0) + (+g.gb || 0);
  const nm = (ids) => (ids.length ? ids.map((id) => nameOf(C, id)).join(", ") : "—");
  const day = cap(DAYS[new Date(g.date + "T00:00:00Z").getUTCDay()]);
  return [
    `⚽ ${day}, ${dmon(g.date)}, ${gameTime(C.S)} — ${count(g)}/${need(C)}` + (P && P.game === g.id && !P.open ? " (опитування закрито)" : ""),
    `✅ Буде (${G.yes.length + guests}): ${G.yes.length || !guests ? nm(G.yes) : ""}${guests ? `${G.yes.length ? " + " : ""}${guests} ${guests === 1 ? "гість" : guests < 5 ? "гості" : "гостей"}` : ""}`,
    ...(G.queue.length ? [`🔁 Чекає місця (${G.queue.length}): ${nm(G.queue)}`] : []),
    `❌ Не зможе (${G.no.length}): ${nm(G.no)}`,
    `🕐 Скаже пізніше (${G.later.length}): ${nm(G.later)}`,
    `⏳ Не відповів (${G.wait.length}): ${nm(G.wait)}`,
    `📵 Без бота (${G.nobot.length}): ${nm(G.nobot)}`,
  ].join("\n");
}

// ---------- клавіатури ----------
// callback_data: «дія|id гри» (до 64 байт)
const kb = (rows) => ({ inline_keyboard: rows.map((r) => r.map(([text, data]) => ({ text, callback_data: data }))) });
export const inviteKb = (gid) => kb([[["✅ Буду", "y|" + gid], ["❌ Не зможу", "n|" + gid]], [["🕐 Скажу пізніше", "l|" + gid], ["🌦 Погода", "w|" + gid]]]);
const changedKb = (gid) => kb([[["🔄 Передумав", "c|" + gid], ["🌦 Погода", "w|" + gid]]]);
// після виходу зі складу: дія r — це «хочу грати», а не «передумав»: якщо гравець уже в грі, вона нічого не скасовує
const backKb = (gid) => kb([[["↩️ Повернутися в гру", "r|" + gid], ["🌦 Погода", "w|" + gid]]]);
const laterKb = (gid, day) => kb([LATER_OPTS[day ? "day" : "other"].map((m) => [LATER_LABEL[m], "l" + m + "|" + gid])]);

// ---------- крок ----------
export function step(C, ev) {
  const tg = clone(C.tg);
  if (tg.bc && !bcActive(tg, C.now.getTime())) delete tg.bc; // розсилка, що застрягла (годину без дій), — прибрати
  if (tg.voteDraft && !voteDraftActive(tg, C.now.getTime())) delete tg.voteDraft; // так само чернетка 🗳 опитування
  if (tg.sum && !admin.sumActive(tg, C.now.getTime())) delete tg.sum; // і перегляд 📊 підсумків сезону
  const X = {
    C, ev, D: clone(C.data), tg, P: tg.poll || null, now: C.now.toISOString(),
    msgs: [], edits: [], answer: null, weather: null, head: [], tail: [], left: [], notes: [], dnotes: [],
  };
  X.pid = Object.keys(tg.chats).find((k) => tg.chats[k].id === ev.chat) || null;
  X.as = null;
  // режим тесту: адмін діє від імені гравця — ev.as (/as) або остання частина callback_data
  // («дія|гра|гравець»; у кнопок без гри — «adm:…», «bc:…», «st:…», «lv:…», «vd:…», «vp:…» — це «дія|гравець»)
  if (testOn(C) && !testBlocked(C, ev.chat) && ev.chat != null) {
    const parts = ev.t === "cb" ? String(ev.data || "").split("|") : [];
    const tag = /^(adm|bc|st|lv|vd|vp):/.test(parts[0] || "") ? parts[1] : parts[2];
    const as = ev.as || tag;
    if (as && C.players[as]) { X.as = as; X.pid = as; }
  }
  if (ev.t === "cb") X.answer = { id: ev.id, text: "" };
  if (ev.t === "cb" && testBlocked(C, ev.chat)) { // реальний гравець натиснув стару кнопку під час тесту: нічого не змінюємо
    X.answer.text = "Бот зараз на тестуванні 🛠";
    return finish(X);
  }
  closeIf(X);
  (HANDLERS[ev.t] || (() => {}))(X, ev);
  const g = game(X);
  if (X.P && X.P.open && g) {
    reconcile(X, g);
    const inv = fillSlots(X, g);
    if (inv.length) X.head.push("📨 Запрошено: " + inv.join(", "));
    announceCheck(X, g);
  }
  return finish(X);
}

function finish(X) {
  const org = X.C.S.org, admin = org && X.tg.chats[org];
  const lines = [...X.head, ...X.tail];
  if (lines.length && admin) X.msgs.push({ chat: admin.id, pid: org, name: nameOf(X.C, org), text: lines.join("\n"), admin: true });
  if (X.P) X.tg.poll = X.P;
  const data = JSON.stringify(X.D) !== JSON.stringify(X.C.data) ? X.D : null;
  const tg = JSON.stringify(X.tg) !== JSON.stringify(X.C.tg) ? X.tg : null;
  return { data, tg, msgs: X.msgs, edits: X.edits, answer: X.answer, weather: X.weather,
    note: X.notes.join("; ") || "опитування", dnote: X.dnotes.join("; ") || "склад гри" };
}

const game = (X) => (X.P && X.D.games.find((g) => g.id === X.P.game)) || null;
const S = (X) => X.C.S;
const say = (X, k, v) => fill(S(X).say[k] || "", v || {});
const pv = (X, g, pid, extra) => ({ ...gameVars(X.C, g, pid), need: need(X.C), ...(extra || {}) });
const arrow = (l) => (l.length ? " → запрошено: " + l.join(", ") : "");
const reply = (X, chat, text) => { if (chat != null && text) X.msgs.push({ chat, text, ...(X.as ? { as: X.as } : {}) }); };
// повідомлення гравцю; false — у гравця немає бота
function toP(X, pid, text, markup, extra) {
  const ch = chatFor(X.C, pid);
  if (!ch) return false;
  X.msgs.push({ chat: ch.id, pid, name: nameOf(X.C, pid), text, kb: markup, ...(extra || {}) });
  return true;
}
// extra: {nopv: true} — без прев’ю посилань (картка статистики)
const edit = (X, m, text, markup, extra) => { if (m && m.chat != null && m.msg != null) X.edits.push({ chat: m.chat, msg: m.msg, text, kb: markup || null, ...(X.as ? { pid: X.as } : {}), ...(extra || {}) }); };
// Що редагувати: повідомлення, на яке натиснули; для команд (/out, /in) — останнє повідомлення гравця з кнопками
const target = (X, pid, m) => {
  if (m) return m;
  const inv = X.P && X.P.inv[pid], ch = chatFor(X.C, pid);
  return inv && inv.msg != null && ch ? { chat: ch.id, msg: inv.msg } : null;
};
const quiet = (X) => inQuiet(X.C.T.time, S(X).remind.quiet);
const mins = (t) => +t.slice(0, 2) * 60 + +t.slice(3, 5);

function closeIf(X) {
  const P = X.P;
  if (!P || !P.open) return;
  const g = game(X);
  const why = !g ? "гру видалено" : g.x ? "гру скасовано" : played(g) ? "внесено рахунок" : pastGame(X.C, g) ? "настав час гри" : "";
  if (!why) return;
  P.open = false; P.closedAt = X.now; delete P.wait;
  X.tail.push(`🏁 Збір завершено: ${why}`);
  X.notes.push("опитування закрито");
}

// Запросити наступних із черги на вільні місця. Повертає імена запрошених.
// Порядок: queueFront (попросились у день гри), далі черга за prio — і ще не запрошені, і ті, хто сам попросився (req),
// разом з неактивними, що попросились самі (/in).
function fillSlots(X, g) {
  const P = X.P, out = [];
  const q = X.D.players.filter((p) => p.active !== false || (P.inv[p.id] && P.inv[p.id].req)).sort(byPrio).map((p) => p.id);
  let f = free(X, g);
  while (f > 0) {
    let pid = P.queueFront.find((p) => !inGame(g, p) && !holds(P, g, p));
    if (pid) P.queueFront = P.queueFront.filter((x) => x !== pid);
    else pid = q.find((p) => !inGame(g, p) && (!P.inv[p] || waiting(P, g, p)));
    if (!pid) break;
    P.inv[pid] = { at: X.now, ans: null };
    if (!invite(X, g, pid, "pollInvite")) markNobot(X, pid);
    out.push(nameOf(X.C, pid)); f--; delete P.empty;
  }
  if (f > 0 && !P.empty) { P.empty = true; X.tail.push(`⚠️ Черга закінчилась, є ${count(g)}/${need(X.C)}`); }
  if (out.length) X.notes.push("запрошено " + out.join(", "));
  return out;
}
function invite(X, g, pid, kind) {
  return toP(X, pid, fill(pick(X.C, S(X)[kind]), pv(X, g, pid)), inviteKb(g.id), { inv: pid });
}
function markNobot(X, pid) {
  X.P.inv[pid].nobot = true;
  X.tail.push(`📵 ${nameOf(X.C, pid)} без бота — напиши йому сам`);
}

// Сайт змінив склад: хто відповів «Буду», але зник із гри — як /out без причини; кого додали — рахується.
function reconcile(X, g) {
  for (const [pid, inv] of Object.entries(X.P.inv)) {
    const inG = inGame(g, pid);
    if (inv.ans === "yes" && !inG) out(X, g, pid, "", "site");
    else if (inG && inv.ans !== "yes") { inv.ans = "yes"; delete inv.laterUntil; delete inv.nobot; unqueue(X.P, pid); }
  }
}

// Набралось / забракло / знову набралось
function announceCheck(X, g) {
  const P = X.P, N = need(X.C), n = count(g);
  if (!P.announced && g.ann && g.ann.gather) P.announced = g.ann.gather; // «Збір є» уже надіслали кнопкою сайту
  if (!P.announced) {
    if (n < N) return;
    for (const pid of gameIds(g)) toP(X, pid, fill(pick(X.C, S(X).gather), gameVars(X.C, g, pid)));
    P.announced = X.now; P.short = false;
    g.ann = { ...(g.ann || {}), gather: X.now };
    X.tail.push(`🎉 Зібрано ${n}/${N} — розіслано «Збір є»`);
    X.notes.push("збір є"); X.dnotes.push("збір є");
    tellQueue(X, g);
    return;
  }
  if (X.left.length && n < N) {
    for (const pid of gameIds(g)) toP(X, pid, fill(pick(X.C, S(X).pollShort), pv(X, g, pid, { who: X.left.join(", ") })));
    P.short = true;
    X.tail.push(`📣 Решті гравців: нас тепер ${n}/${N}`);
  } else if (P.short && n >= N) {
    for (const pid of gameIds(g)) toP(X, pid, fill(pick(X.C, S(X).pollBack), pv(X, g, pid)));
    P.short = false;
    X.tail.push(`✅ Знову ${n}/${N} — усім надіслано склад`);
  }
  if (gathered(X, g)) tellQueue(X, g);
}
// «Збір є» розіслано, і склад досі повний
const gathered = (X, g) => !!X.P.announced && !X.P.short && count(g) >= need(X.C);
// Тим, хто сам попросився й чекає місця, — один раз «Нас уже {count} ✅ … ти в черзі» (без номера в черзі)
function tellQueue(X, g) {
  const told = [];
  for (const pid of Object.keys(X.P.inv)) {
    const inv = X.P.inv[pid];
    if (!waiting(X.P, g, pid) || inv.reqTold) continue;
    inv.reqTold = X.now;
    if (toP(X, pid, fill(pick(X.C, S(X).pollFull), pv(X, g, pid)))) told.push(nameOf(X.C, pid));
  }
  if (told.length) { X.tail.push("🔁 Черзі сказано, що склад зібрано: " + told.join(", ")); X.notes.push("черзі сказано"); }
}

// ---------- відповіді ----------
function yes(X, g, pid, m, back) {
  const P = X.P, N = need(X.C), name = nameOf(X.C, pid);
  const held = holds(P, g, pid); // запис inv створюємо лише після перевірки місця: незапрошений (/in) сам себе місцем не тримає
  if (inGame(g, pid)) {
    if ((P.inv[pid] || {}).ans === "yes") { X.answer && (X.answer.text = "Ти вже в грі ✅"); edit(X, m, say(X, "inGame", { count: count(g), need: N }), changedKb(g.id)); return; }
    // уже в складі (додав сайт або попередня спроба запису) — далі як звичайне «Буду»
  } else {
    if (count(g) >= N || (!held && free(X, g) <= 0)) return full(X, g, pid, m, back);
    (g.c ??= []).push(pid);
  }
  const inv = (P.inv[pid] ??= { at: X.now, ans: null });
  inv.ans = "yes"; delete inv.laterUntil; delete inv.nobot;
  unqueue(P, pid);
  edit(X, target(X, pid, m), say(X, "inGame", { count: count(g), need: N }), changedKb(g.id));
  toP(X, pid, fill(pick(X.C, S(X).pollYes), pv(X, g, pid)));
  X.head.push(back ? `↩️ ${name} повернувся (${count(g)}/${N})` : `✅ ${name} — буде (${count(g)}/${N})`);
  X.notes.push(name + (back ? " повернувся" : " буде")); X.dnotes.push(name + (back ? " повернувся" : " буде"));
}
// Повернення: кнопка «↩️ Повернутися в гру» і /in (також для того, кого не запрошували):
// вільне місце — «Буду», склад повний — перший у черзі.
function comeBack(X, g, pid, m) {
  if (inGame(g, pid)) {
    const t = say(X, "inGame", { count: count(g), need: need(X.C) });
    if (m) { if (X.answer) X.answer.text = "Ти вже в грі ✅"; edit(X, m, t, changedKb(g.id)); } else reply(X, X.ev.chat, t);
    return;
  }
  yes(X, g, pid, m, true);
}
// Склад повний, а гравець просить місце. Не в день гри — чекає в черзі за prio (req), у день гри — у кінці queueFront.
// Після «Збір є» відповідь — «Нас уже {count} ✅ … ти в черзі» (pollFull), інакше — say.full. Номер у черзі гравцю не кажемо.
function full(X, g, pid, m, back) {
  const P = X.P, day = isGameDay(X.C, g), name = nameOf(X.C, pid);
  const inv = (P.inv[pid] = { ...(P.inv[pid] || { at: X.now }), ans: "no" }); // ans "no" + req: місця не тримає, у /who — «Чекає місця»
  delete inv.laterUntil;
  inv.req ??= X.now;
  if (day) { if (!P.queueFront.includes(pid)) P.queueFront.push(pid); }
  else P.queueFront = P.queueFront.filter((x) => x !== pid);
  const told = gathered(X, g);
  const text = told ? fill(pick(X.C, S(X).pollFull), pv(X, g, pid)) : say(X, "full");
  if (told) inv.reqTold = X.now;
  if (X.answer) X.answer.text = "Вже повний склад";
  const t = target(X, pid, m);
  if (t) edit(X, t, text, back ? backKb(g.id) : changedKb(g.id));
  if (!m) toP(X, pid, text); // команда /in: відповідь окремим повідомленням
  const where = day ? `у черзі дня гри (№${P.queueFront.indexOf(pid) + 1})` : "у черзі за пріоритетом";
  X.head.push(back ? `↩️ ${name} хоче грати — ${where}` : `🔁 ${name} хоче грати, але склад повний — ${where}`);
  X.notes.push(name + " у черзі");
}
function no(X, g, pid, m) {
  const P = X.P, inv = (P.inv[pid] ??= { at: X.now, ans: null }), name = nameOf(X.C, pid);
  if (inGame(g, pid) || inv.ans === "yes") return out(X, g, pid, "", "changed", m);
  if (inv.ans === "no") { // хто чекав місця й натиснув «Не зможу» (стара кнопка) — більше не в черзі
    if (inv.req || P.queueFront.includes(pid)) { unqueue(P, pid); X.head.push(`❌ ${name} — більше не чекає місця`); X.notes.push(name + " не зможе"); }
    if (X.answer) X.answer.text = "Уже записав: не зможеш";
    edit(X, m, say(X, "skipped"), changedKb(g.id));
    return;
  }
  inv.ans = "no"; delete inv.laterUntil;
  edit(X, m, say(X, "skipped"), changedKb(g.id));
  toP(X, pid, fill(pick(X.C, S(X).pollNo), pv(X, g, pid)));
  const invd = fillSlots(X, g);
  X.head.push(`❌ ${name} — не зможе` + arrow(invd));
  X.notes.push(name + " не зможе");
}
function later(X, g, pid, m) {
  const inv = (X.P.inv[pid] ??= { at: X.now, ans: null }), name = nameOf(X.C, pid);
  if (inGame(g, pid)) { X.answer.text = "Ти вже в грі ✅"; return; }
  if (inv.ans === "no") { X.answer.text = "Натисни «Передумав», якщо зможеш"; return; }
  const day = isGameDay(X.C, g), mins = LATER_DEF[day ? "day" : "other"];
  inv.ans = "later"; inv.laterUntil = new Date(X.C.now.getTime() + mins * 60e3).toISOString();
  edit(X, m, say(X, day ? "laterAskDay" : "laterAsk"), laterKb(g.id, day));
  X.head.push(`🕐 ${name} — відповість пізніше (за замовчуванням через ${LATER_LABEL[mins]})`);
  X.notes.push(name + " пізніше");
}
function laterSet(X, g, pid, mins, m) {
  const inv = X.P.inv[pid];
  if (!inv || inv.ans !== "later") { X.answer.text = "Уже неактуально"; return; }
  inv.laterUntil = new Date(X.C.now.getTime() + mins * 60e3).toISOString();
  edit(X, m, say(X, "laterOk", { after: LATER_LABEL[mins] }));
  X.head.push(`🕐 ${nameOf(X.C, pid)} — відповість через ${LATER_LABEL[mins]}`);
  X.notes.push(nameOf(X.C, pid) + " пізніше");
}
function changed(X, g, pid, m) {
  if (inGame(g, pid)) return out(X, g, pid, "", "changed", m);
  if (count(g) < need(X.C) && (holds(X.P, g, pid) || free(X, g) > 0)) return yes(X, g, pid, m);
  full(X, g, pid, m);
}
// /out («❌ Не зможу» внизу чату) того, хто не в грі:
//   запрошений без відповіді або «пізніше» — те саме, що кнопка «❌ Не зможу» під запрошенням;
//   чекає місця — прибрати з черги; ще не запрошений — одразу «ні», щоб у цьому зборі його не запрошували.
function decline(X, g, pid, chat) {
  const P = X.P, inv = P.inv[pid], name = nameOf(X.C, pid);
  if (inv && (inv.ans == null || inv.ans === "later")) { unqueue(P, pid); return no(X, g, pid, target(X, pid, null)); }
  const queued = P.queueFront.includes(pid) || !!(inv && inv.req);
  if (inv && !queued) return reply(X, chat, say(X, "skipAlready"));
  if (!inv && !queued && (X.C.players[pid] || {}).active === false) return reply(X, chat, say(X, "notIn")); // неактивного й так не запрошують
  unqueue(P, pid);
  P.inv[pid] ??= { at: X.now, ans: "no" };
  if (queued) edit(X, target(X, pid, null), say(X, "skipped"), changedKb(g.id));
  X.head.push(`❌ ${name} — ` + (queued ? "більше не чекає місця" : "не зможе (ще не був запрошений)"));
  X.notes.push(name + " не зможе");
  reply(X, chat, say(X, "skipOk"));
}
// Вихід зі складу: /out, «Передумав» після «Буду», прибрано на сайті, відмітка організатора (меню адміна).
function out(X, g, pid, reason, src, m) {
  const P = X.P, inv = P.inv[pid], name = nameOf(X.C, pid);
  if (!inGame(g, pid) && !(inv && inv.ans === "yes")) { if (src === "cmd") toP(X, pid, say(X, "notIn")); return false; }
  for (const k of ["c", "y", "b"]) if (Array.isArray(g[k])) g[k] = g[k].filter((x) => x !== pid);
  P.inv[pid] = { ...(inv || { at: X.now }), ans: "no" };
  delete P.inv[pid].laterUntil;
  if (reason) P.inv[pid].reason = reason;
  X.left.push(name);
  const invd = fillSlots(X, g);
  const why = reason ? ": " + reason : src === "site" ? " (прибрано на сайті)" : src === "admin" ? " (відмітив організатор)" : "";
  X.head.push(`🚫 ${name} скасував${why}` + arrow(invd));
  if (src === "cmd" || src === "changed") toP(X, pid, say(X, "outOk"));
  const t = src === "cmd" || src === "admin" || m ? target(X, pid, m) : null; // прибрано на сайті — повідомлення гравця не чіпаємо
  if (t) edit(X, t, say(X, "skipped"), backKb(g.id));
  if (src === "admin") toP(X, pid, say(X, "adminNo", gameVars(X.C, g, pid)), backKb(g.id));
  X.notes.push(name + " скасував"); X.dnotes.push(name + " не зможе");
  return true;
}

// Організатор відмічає, що гравець не зможе (меню адміна → «Не зможе»)
function markNo(X, g, pid) {
  const inv = X.P.inv[pid];
  if (inGame(g, pid) || (inv && inv.ans === "yes")) { out(X, g, pid, "", "admin"); return; }
  inv.ans = "no"; delete inv.laterUntil; delete inv.nobot;
  const t = target(X, pid, null); // відкрите запрошення гравця закриваємо й пишемо йому окремо (без бота — нічого)
  if (t) edit(X, t, say(X, "skipped"), backKb(g.id));
  toP(X, pid, say(X, "adminNo", gameVars(X.C, g, pid)), backKb(g.id));
  unqueue(X.P, pid); // організатор каже «не зможе» — з черги теж прибираємо
  const invd = fillSlots(X, g);
  X.head.push(`❌ ${nameOf(X.C, pid)} — не зможе (відмітив організатор)` + arrow(invd));
  X.notes.push(nameOf(X.C, pid) + " не зможе");
}
// Поточна гра: гра опитування, а якщо її немає чи вона зіграна/скасована — найближча запланована
function current(X) {
  let g = game(X);
  if (!g || played(g) || g.x) g = X.D.games.filter((x) => !played(x) && !x.x && x.date >= X.C.T.date).sort((a, b) => (a.date < b.date ? -1 : 1))[0];
  return g || null;
}

// ---------- обробники подій ----------
const HANDLERS = {
  start: (X, ev) => start(X, !!ev.auto),
  end(X) {
    if (!X.P || !X.P.open) { X.head.push("ℹ️ Збір зараз не йде. Почати: /poll"); return; }
    const g = game(X);
    X.P.open = false; X.P.closedAt = X.now; delete X.P.wait;
    X.head.push(`🏁 Збір завершено${g ? ` (${count(g)}/${need(X.C)})` : ""}`);
    X.notes.push("опитування закрито");
  },
  cb(X, ev) {
    const [a, gid] = String(ev.data || "").split("|");
    if (/^(adm|bc):/.test(a)) return admin.cb(X, ev, HOOK);
    if (/^st:/.test(a)) return stats.cb(X, ev, edit); // статистика — будь-кому, без змін стану
    if (/^lv:/.test(a)) return lion.cb(X, ev, HOOK); // 🦁 лев матчу — голос
    if (/^vd:/.test(a)) return vote.draftCb(X, ev, HOOK); // 🗳 опитування організатора: чернетка
    if (/^vp:/.test(a)) return vote.cb(X, ev, HOOK); // 🗳 голос, 🔄, закриття
    if (a === "w") { const wg = X.D.games.find((x) => x.id === gid); X.weather = { chat: ev.chat, date: wg && !played(wg) ? wg.date : null, ...(X.as ? { as: X.as } : {}) }; return; }
    if (!X.pid) { X.answer.text = "Я тебе ще не знаю 🙂 Натисни /start"; return; }
    const g = game(X);
    if (!X.P || !X.P.open || X.P.game !== gid || !g) { X.answer.text = say(X, "closed"); return; }
    const m = { chat: ev.chat, msg: ev.msg };
    if (a === "y") yes(X, g, X.pid, m);
    else if (a === "n") no(X, g, X.pid, m);
    else if (a === "l") later(X, g, X.pid, m);
    else if (LATER[a]) laterSet(X, g, X.pid, LATER[a], m);
    else if (a === "c") changed(X, g, X.pid, m);
    else if (a === "r") comeBack(X, g, X.pid, m);
    const iv = X.P.inv[X.pid];
    // id повідомлення з кнопками: після y/n/c/r/l — завжди оновлюємо, після інших дій — лише якщо його ще немає
    if (iv && ev.msg != null && (["y", "n", "c", "r", "l"].includes(a) || iv.msg == null)) iv.msg = ev.msg;
  },
  in(X, ev) {
    const g = game(X), pid = X.pid;
    if (!pid) return;
    if (X.P && X.P.wait) { delete X.P.wait[pid]; if (!Object.keys(X.P.wait).length) delete X.P.wait; } // людина повертається — причину не чекаємо
    if (!X.P || !X.P.open || !g) return reply(X, ev.chat, say(X, "noPoll"));
    comeBack(X, g, pid, null);
  },
  ask(X, ev) {
    const g = game(X), pid = X.pid;
    if (!pid) return;
    if (!X.P || !X.P.open || !g) return reply(X, ev.chat, say(X, "noPoll"));
    const inv = X.P.inv[pid];
    if (!inGame(g, pid) && !(inv && inv.ans === "yes")) return decline(X, g, pid, ev.chat); // не в грі — причину не питаємо
    (X.P.wait ??= {})[pid] = X.now;
    reply(X, ev.chat, say(X, "askReason"));
  },
  out(X, ev) {
    const pid = X.pid;
    if (!pid) return;
    if (X.P && X.P.wait) { delete X.P.wait[pid]; if (!Object.keys(X.P.wait).length) delete X.P.wait; }
    const g = game(X);
    if (!X.P || !X.P.open || !g) return reply(X, ev.chat, say(X, "closed"));
    out(X, g, pid, ev.reason || "", "cmd");
  },
  who(X, ev) {
    const g = current(X);
    reply(X, ev.chat, g ? whoText(X.C, g, X.P) : say(X, "noPoll"));
  },
  bctext: (X, ev) => admin.text(X, ev, HOOK),
  bccancel: (X, ev) => (X.pid && X.pid === X.C.S.org ? admin.cancel(X, ev) : reply(X, ev.chat, say(X, "adminOnly"))),
  vdtext: (X, ev) => vote.text(X, ev),
  vdcancel: (X, ev) => (X.pid && X.pid === X.C.S.org ? vote.cancel(X, ev) : reply(X, ev.chat, say(X, "adminOnly"))),
  votemsg: (X, ev) => vote.delivered(X, ev),
  testreset(X) {
    if (!testOn(X.C)) { X.head.push("ℹ️ /testreset працює лише в режимі тесту"); return; }
    const gid = X.P && X.P.game;
    if (!gid) { X.head.push("ℹ️ Збору немає — нема що скидати"); return; }
    delete X.tg.poll; X.P = null;
    delete X.tg.sent[gid];
    lion.reset(X, gid);
    achbot.reset(X);
    X.head.push(`🧹 Тест скинуто: збір і прапорці надсилання гри ${gid}. Склад у data.json не чіпав — чернетку гри видали на сайті сам`);
    X.notes.push("тест скинуто");
  },
  sync() {}, // усе робить reconcile/fillSlots/announceCheck у step
  lion: (X) => lion.maintain(X, HOOK), // після підсумку гри: закрити протерміноване голосування «Лев матчу», почати нове
  lionmsg: (X, ev) => lion.delivered(X, ev, HOOK),
  ach: (X) => achbot.maintain(X, HOOK), // 🏅 після підсумку гри й «Лева матчу»: сказати про нові досягнення (перший раз — тихо)
  // Запрошення й нагадування розіслано: запамʼятати id повідомлень (їх редагують /out, /in, меню адміна); не дійшло — 📵
  invmsg(X, ev) {
    if (!X.P || X.P.game !== ev.game) return;
    for (const [pid, id] of Object.entries(ev.sent || {})) {
      const inv = X.P.inv[pid];
      if (inv && (inv.ans == null || inv.msg == null)) inv.msg = id; // хто вже відповів кнопкою — id не чіпаємо
    }
    for (const pid of ev.failed || []) { const inv = X.P.inv[pid]; if (inv && inv.ans == null && !inv.nobot) markNobot(X, pid); }
    X.notes.push("запрошення доставлено");
  },
  // Усе тут — за розкладом. Не в день гри: чекає кінця тихих годин, мовчазним — одне нагадування через 3 год.
  // У день гри: тихі години не діють; з poll.dayFrom мовчазним (ans null) — нагадування кожні poll.dayEvery хв,
  // поки не відповіли, організатор не відмітив (меню адміна, сайт) або склад не зібрано; «пізніше» теж чекає dayFrom.
  tick(X) {
    vote.maintain(X, HOOK); // 🗳 опитування організатора: закрити через 7 днів, закрите — прибрати
    const q = quiet(X);
    if (!q && S(X).poll.auto) autoStart(X);
    const g = game(X);
    if (!X.P || !X.P.open || !g) return;
    const day = isGameDay(X.C, g), p = S(X).poll;
    if (day ? X.C.T.time < p.dayFrom : q) return;
    const now = X.C.now.getTime(), every = p.dayEvery * 60e3;
    const from = now - (mins(X.C.T.time) - mins(p.dayFrom)) * 60e3; // dayFrom сьогодні, мс
    const reminded = [];
    for (const [pid, inv] of Object.entries(X.P.inv)) {
      if (inGame(g, pid)) continue;
      const name = nameOf(X.C, pid);
      if (inv.ans === "later" && inv.laterUntil && Date.parse(inv.laterUntil) <= now) {
        inv.ans = null; inv.at = X.now; delete inv.laterUntil;
        if (invite(X, g, pid, "pollInvite")) X.head.push(`🕐 ${name} — перепитав`); else markNobot(X, pid);
        X.notes.push(name + " перепитано");
      } else if (day) {
        if (inv.ans != null || inv.nobot || count(g) >= need(X.C)) continue; // склад зібрано — не смикаємо
        // перше нагадування — о dayFrom (або через dayEvery після запрошення), далі — кожні dayEvery
        const last = Math.max(Date.parse(inv.at), inv.remindedAt ? Date.parse(inv.remindedAt) : 0, from - every);
        if (now - last < every - SLACK) continue;
        inv.remindedAt = X.now;
        if (invite(X, g, pid, "pollRemind")) reminded.push(name); else markNobot(X, pid);
      } else if (inv.ans == null && !inv.nobot && !inv.remindedAt && now - Date.parse(inv.at) >= REMIND_AFTER_H * H) {
        inv.remindedAt = X.now;
        if (invite(X, g, pid, "pollRemind")) X.head.push(`⏳ ${name} не відповів ${REMIND_AFTER_H} год — нагадав`); else markNobot(X, pid);
        X.notes.push(name + " нагадано");
      }
    }
    if (reminded.length) { X.head.push(`⏳ День гри, нагадав: ${reminded.join(", ")}`); X.notes.push("нагадано " + reminded.join(", ")); }
  },
};

// Що потрібно admin.js від опитування (меню адміна)
const HOOK = { start: (X) => start(X, false), end: (X) => HANDLERS.end(X), game, current, markNo, toP, edit, ach: (X) => achbot.maintain(X, HOOK), voteMenu: (X, ev) => vote.menu(X, ev) };

function start(X, auto) {
  const C = X.C, date = pollDate(C), N = need(C);
  const same = X.D.games.filter((g) => g.date === date);
  const bad = same.find((g) => g.x || played(g));
  if (bad) { if (!auto) X.head.push(`ℹ️ Гра ${dmon(date)} уже ${bad.x ? "скасована" : "зіграна"} — збір не починаю`); return; }
  let g = same[0];
  if (!g) {
    let id = "g" + date.replace(/-/g, "");
    while (X.D.games.some((x) => x.id === id)) id += "b";
    g = { id, date, c: [], y: [], b: [], gy: 0, gb: 0 };
    X.D.games.push(g);
    X.D.games.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
    X.dnotes.push("нова гра " + date);
  }
  if (X.P && X.P.game === g.id && X.P.open) { X.head.push(`ℹ️ Збір уже йде: ${count(g)}/${N}`); return; }
  if (X.P && X.P.game === g.id) { X.P.open = true; delete X.P.closedAt; delete X.P.empty; }
  else X.P = X.tg.poll = { game: g.id, open: true, startedAt: X.now, announced: (g.ann && g.ann.gather) || null, short: false, queueFront: [], inv: {} };
  const invd = fillSlots(X, g);
  X.head.unshift(`🚀 Збір на ${dmon(date)}${auto ? " (автоматично)" : ""}: є ${count(g)}/${N}` + (invd.length ? `, запрошено ${invd.length}: ${invd.join(", ")}` : ""));
  X.notes.unshift("старт опитування " + date);
}
// Автозапуск: з poll.day poll.time перед грою (поза тихими годинами), один раз на гру
function autoStart(X) {
  const C = X.C, date = pollDate(C), p = S(X).poll;
  const from = addDays(date, -((5 - p.day + 7) % 7));
  if (C.T.date < from || (C.T.date === from && C.T.time < p.time)) return;
  const same = X.D.games.filter((g) => g.date === date);
  if (same.some((g) => g.x || played(g))) return;
  const gid = (same[0] && same[0].id) || "g" + date.replace(/-/g, "");
  if (X.P && X.P.game === gid) return;
  start(X, true);
}
