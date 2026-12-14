// Тести опитування «хто йде», підсумку гри з оплатою, тихих годин і формату погоди — чисті функції без мережі.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import * as poll from "../src/poll.js";
import { ST } from "../src/st.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const DEF = core.parseDef(HTML);
const NOW = new Date("2026-11-12T09:00:00Z"); // четвер, 11:00 у Києві; гра — пт 13 листопада о 21:00
const GID = "g20261113";
const at = (h, m = 0) => new Date(NOW.getTime() + h * 3600e3 + m * 60e3);

// 12 активних (p13 — неактивний). Черга за prio: p12, p11, p1, p2 … (решта без prio — за імʼям).
// Бота немає в p5. Організатор (адмін) — p1, чат 101.
const NAMES = ["Аня", "Борис", "Вова", "Гліб", "Дана", "Еля", "Женя", "Зоя", "Іра", "Їжак", "Йосип", "Кіра", "Леся"];
function fixture() {
  return {
    v: 1,
    settings: { payFrom: "2026-11-01", org: "p1", card: "1234567812345678", remind: { on: false, quiet: { from: "22:00", to: "09:00" } } },
    players: NAMES.map((n, i) => ({ id: "p" + (i + 1), name: n, active: i < 12 })).map((p) => (p.id === "p12" ? { ...p, prio: 1 } : p.id === "p11" ? { ...p, prio: 2 } : p.id === "p1" ? { ...p, prio: 3 } : p)),
    games: [{ id: "g1", date: "2026-11-06", y: ["p1", "p2"], b: ["p3", "p4"], gy: 0, gb: 0, sy: 5, sb: 3 }],
  };
}
const chat = (pid) => 100 + +pid.slice(1);
const allChats = () => Object.fromEntries(NAMES.map((n, i) => "p" + (i + 1)).filter((p) => p !== "p5").map((p) => [p, { id: chat(p), u: "" }]));
const world = (o = {}) => ({ data: o.data || fixture(), tg: o.tg || { chats: allChats() }, now: o.now || NOW });
const ctxOf = (W, now) => core.context({ data: W.data, DEF, tg: W.tg, now: now || W.now, site: "https://site/", rand: () => 0 });
// крок як у index.js: стан записано → повідомлення «надіслано»
function go(W, ev, now) {
  const r = poll.step(ctxOf(W, now), ev);
  if (r.data) W.data = r.data;
  if (r.tg) W.tg = r.tg;
  return r;
}
const msg = (W, text, pid, now) => core.onMessage(ctxOf(W, now), { text, chat: { id: chat(pid), type: "private" }, from: {} });
// повідомлення з командою опитування → крок
function say(W, text, pid, now) { const m = msg(W, text, pid, now); return m.poll ? go(W, m.poll, now) : m; }
let cbn = 0;
const press = (W, pid, a, now) => go(W, { t: "cb", id: "q" + ++cbn, chat: chat(pid), msg: 77, data: a + "|" + GID }, now);
const markNo = (W, pid, now) => go(W, { t: "cb", id: "q" + ++cbn, chat: chat("p1"), msg: 77, data: "adm:no:" + pid }, now);
const P = (W) => W.tg.poll;
const G = (W) => W.data.games.find((g) => g.id === P(W).game);
const adm = (r) => (r.msgs.find((m) => m.admin) || {}).text || "";
const to = (r, pid) => r.msgs.filter((m) => m.chat === chat(pid) && !m.admin);
const invited = (W) => Object.keys(P(W).inv);
const Q = ["p12", "p11", "p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"]; // черга
function startFull(W) { say(W, "/poll", "p1"); for (const p of invited(W)) if (p !== "p5") press(W, p, "y"); }

// ---------- старт ----------
test("/poll: створює чернетку гри на пʼятницю, запрошує 10 за пріоритетом; без бота — тримає місце, організатору 📵", () => {
  const W = world();
  const r = say(W, "/poll", "p1");
  const g = W.data.games.find((x) => x.id === GID);
  assert.deepEqual({ ...g }, { id: GID, date: "2026-11-13", c: [], y: [], b: [], gy: 0, gb: 0 });
  assert.equal(P(W).open, true);
  assert.deepEqual(invited(W), Q.slice(0, 10));
  assert.equal(P(W).inv.p5.nobot, true);
  const inv = r.msgs.filter((m) => m.inv);
  assert.equal(inv.length, 9);
  assert.deepEqual(inv[0].kb.inline_keyboard.flat().map((b) => b.text), ["✅ Буду", "❌ Не зможу", "🕐 Скажу пізніше", "🌦 Погода"]);
  assert.deepEqual(inv[0].kb.inline_keyboard.flat().map((b) => b.callback_data), ["y|" + GID, "n|" + GID, "l|" + GID, "w|" + GID]);
  assert.match(inv[0].text, /Кіра, пʼятниця, 13 листопада, о 21:00.*0\/10/);
  assert.match(adm(r), /^🚀 Збір на 13 листопада: є 0\/10, запрошено 10: Кіра, Йосип, Аня/);
  assert.match(adm(r), /📵 Дана без бота — напиши йому сам/);
});
test("/poll: бере наявну чернетку, гості й «буде» рахуються, повторний /poll нікого не дублює", () => {
  const data = fixture();
  data.games.push({ id: "gX", date: "2026-11-13", c: ["p12"], y: ["p2"], b: [], gy: 1, gb: 1 });
  const W = world({ data });
  say(W, "/poll", "p1");
  assert.equal(P(W).game, "gX");
  assert.equal(W.data.games.length, 2);
  assert.deepEqual(invited(W), ["p11", "p1", "p3", "p4", "p5", "p6"]); // 10 − (2 гравці + 2 гості)
  const r = say(W, "/poll", "p1");
  assert.match(adm(r), /Збір уже йде: 4\/10/);
  assert.equal(r.msgs.filter((m) => m.inv).length, 0);
});
test("/poll і /endpoll — лише організатор; /stop працює як раніше", () => {
  const W = world();
  for (const c of ["/poll", "/endpoll"]) {
    const r = msg(W, c, "p2");
    assert.equal(r.poll, undefined);
    assert.equal(r.msgs[0].text, "Ця команда лише для організатора");
  }
  assert.deepEqual(msg(W, "/stop", "p2").ops, [{ op: "unlink", pid: "p2" }]);
  say(W, "/poll", "p1");
  const r = say(W, "/endpoll", "p1");
  assert.match(adm(r), /🏁 Збір завершено \(0\/10\)/);
  assert.equal(P(W).open, false);
  const late = press(W, "p12", "y");
  assert.equal(late.answer.text, "Опитування вже закрито");
  assert.equal(late.data, null);
});

// ---------- відповіді ----------
test("✅ Буду: у склад (c), інвайт → «Ти в грі» з «Передумав», відповідь з {count}/{need}, звіт організатору", () => {
  const W = world(); say(W, "/poll", "p1");
  const r = press(W, "p12", "y");
  assert.deepEqual(G(W).c, ["p12"]);
  assert.equal(P(W).inv.p12.ans, "yes");
  assert.equal(r.edits[0].text, "Ти в грі ✅ (1/10)");
  assert.deepEqual(r.edits[0].kb.inline_keyboard.flat().map((b) => b.callback_data), ["c|" + GID, "w|" + GID]);
  assert.match(to(r, "p12")[0].text, /1\/10/);
  assert.equal(adm(r), "✅ Кіра — буде (1/10)");
  assert.ok(r.answer && r.answer.id);
  assert.equal(press(W, "p12", "y").answer.text, "Ти вже в грі ✅");
  assert.deepEqual(G(W).c, ["p12"]);
});
test("❌ Не зможу: сумна/смішна відповідь, організатору звіт, запрошено наступного", () => {
  const W = world(); say(W, "/poll", "p1");
  const r = press(W, "p2", "n");
  assert.equal(P(W).inv.p2.ans, "no");
  assert.equal(to(r, "p2")[0].text, DEF.pollNo[0].replace("{name}", "Борис"));
  assert.equal(r.edits[0].text, "Ти пропускаєш цю гру ❌");
  assert.equal(adm(r), "❌ Борис — не зможе → запрошено: Іра"); // p9 — наступний у черзі
  assert.equal(P(W).inv.p9.ans, null);
});
test("🕐 Скажу пізніше: вибір часу, перепит у вказаний час (±15 хв), за замовчуванням 2 год", () => {
  const W = world(); say(W, "/poll", "p1");
  let r = press(W, "p3", "l");
  assert.deepEqual(r.edits[0].kb.inline_keyboard.flat().map((b) => b.text), ["10 хв", "30 хв", "1 год", "2 год"]);
  assert.match(adm(r), /🕐 Вова — відповість пізніше/);
  assert.equal(P(W).inv.p3.laterUntil, at(2).toISOString());
  r = press(W, "p3", "l60");
  assert.equal(r.edits[0].text, "Добре, перепитаю через 1 год 🕐");
  assert.equal(adm(r), "🕐 Вова — відповість через 1 год");
  assert.equal(go(W, { t: "tick" }, at(0, 45)).msgs.length, 0);
  r = go(W, { t: "tick" }, at(1, 5));
  assert.equal(to(r, "p3").length, 1);
  assert.equal(to(r, "p3")[0].kb.inline_keyboard[0][0].callback_data, "y|" + GID);
  assert.equal(P(W).inv.p3.ans, null);
  assert.match(adm(r), /Вова — перепитав/);
  // за замовчуванням — 2 год
  press(W, "p4", "l");
  assert.equal(to(go(W, { t: "tick" }, at(1, 50)), "p4").length, 0);
  assert.equal(to(go(W, { t: "tick" }, at(2, 5)), "p4").length, 1);
  // «пізніше» тримає місце: нових запрошень не було
  assert.equal(invited(W).length, 10);
});
test("мовчить 3 год → одне нагадування (без бота — ні), далі нічого автоматично", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p12", "y");
  assert.equal(go(W, { t: "tick" }, at(2, 50)).msgs.length, 0);
  const r = go(W, { t: "tick" }, at(3, 5));
  const got = r.msgs.filter((m) => m.inv).map((m) => m.pid).sort();
  assert.deepEqual(got, Q.slice(1, 10).filter((p) => p !== "p5").sort());
  assert.match(r.msgs.find((m) => m.pid === "p11").text, /ще чекаю відповідь/);
  assert.match(adm(r), /⏳ Йосип не відповів 3 год — нагадав/);
  assert.equal(go(W, { t: "tick" }, at(6)).msgs.length, 0);
  assert.equal(go(W, { t: "tick" }, at(9)).msgs.length, 0);
});
test("🌦 Погода: прогноз окремим повідомленням на дату гри, кнопки запрошення лишаються активні", () => {
  const W = world(); say(W, "/poll", "p1");
  const before = JSON.stringify(W.tg);
  const r = press(W, "p2", "w");
  assert.deepEqual(r.weather, { chat: chat("p2"), date: "2026-11-13" });
  assert.equal(r.edits.length, 0);
  assert.equal(r.tg, null);
  assert.equal(JSON.stringify(W.tg), before);
  assert.equal(press(W, "p2", "y").edits[0].text, "Ти в грі ✅ (1/10)");
});

// ---------- передумав і черга ----------
test("«Передумав» після «Буду» — як /out; після «Не зможу»: є місце → у грі, повний склад → перший у черзі", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p2", "y");
  let r = press(W, "p2", "c");
  assert.deepEqual(G(W).c, []);
  assert.match(adm(r), /^🚫 Борис скасував → запрошено: /);
  assert.equal(to(r, "p2")[0].text, "Добре, викреслив. Якщо щось зміниться — пиши 🙂");
  // склад повний (місце Бориса вже тримає новий запрошений) → чекає в черзі за prio (не день гри)
  r = press(W, "p2", "c");
  assert.equal(r.answer.text, "Вже повний склад");
  assert.equal(r.edits[0].text, DEF.say.full);
  assert.deepEqual(P(W).queueFront, []);
  assert.ok(P(W).inv.p2.req);
  assert.match(adm(r), /Борис хоче грати, але склад повний — у черзі за пріоритетом/);
  // хтось відмовився → Борис (prio вище за ще не запрошених) отримує місце
  r = press(W, "p3", "n");
  assert.match(adm(r), /❌ Вова — не зможе → запрошено: Борис$/);
  assert.equal(P(W).inv.p2.ans, null);
  assert.equal(P(W).inv.p2.req, undefined);
  // «Передумав» після «Не зможу», коли місце є
  const W2 = world(); say(W2, "/poll", "p1");
  press(W2, "p3", "n"); // місце Вови тепер у наступного; звільнимо ще одне через /endpoll? ні — через «не зможу» останнього в черзі
  for (const p of ["p9", "p10"]) press(W2, p, "n"); // черга вичерпується: 12 активних, 3 відмовились
  assert.ok(poll.count(G(W2)) + Object.values(P(W2).inv).filter((x) => x.ans == null).length < 10);
  r = press(W2, "p3", "c");
  assert.deepEqual(G(W2).c, ["p3"]);
  assert.match(adm(r), /✅ Вова — буде/);
});
test("/out: питає причину → причина організатору, наступного запрошено; /skip — без причини; неактивний не в складі — «Тебе й так немає»", () => {
  const W = world(); say(W, "/poll", "p1");
  assert.equal(say(W, "/out", "p13").msgs[0].text, "Тебе й так немає в списку");
  assert.equal(P(W).inv.p13, undefined);
  press(W, "p2", "y"); press(W, "p3", "y");
  let r = say(W, "/out", "p2");
  assert.equal(r.msgs[0].text, DEF.say.askReason);
  assert.ok(P(W).wait.p2);
  assert.deepEqual(G(W).c, ["p2", "p3"]); // ще не вийшов
  r = say(W, "захворів, вибачте", "p2");
  assert.deepEqual(G(W).c, ["p3"]);
  assert.equal(P(W).inv.p2.reason, "захворів, вибачте");
  assert.match(adm(r), /^🚫 Борис скасував: захворів, вибачте → запрошено: /);
  assert.equal(P(W).wait, undefined);
  say(W, "/out", "p3");
  r = say(W, "/skip", "p3");
  assert.match(adm(r), /^🚫 Вова скасував → запрошено: /);
  // поки бот чекає причину, «погода …» — теж причина, а не прогноз
  press(W, "p4", "y"); say(W, "/out", "p4");
  assert.equal(msg(W, "погода погана", "p4").poll.reason, "погода погана");
});
test("/who: групи з кількістю й іменами", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p12", "y"); press(W, "p11", "n"); press(W, "p2", "l");
  const t = say(W, "/who", "p3").msgs[0].text;
  assert.equal(t.split("\n")[0], "⚽ Пʼятниця, 13 листопада, 21:00 — 1/10");
  assert.match(t, /✅ Буде \(1\): Кіра/);
  assert.match(t, /❌ Не зможе \(1\): Йосип/);
  assert.match(t, /🕐 Скаже пізніше \(1\): Борис/);
  assert.match(t, /⏳ Не відповів \(7\): /);
  assert.match(t, /📵 Без бота \(1\): Дана/);
  assert.match(msg(W, "/who", "p13").poll ? "ok" : "", /ok/);
});
test("«Не зможе» в меню адміна: відмічає «не зможе» за гравця без бота й запрошує наступного", () => {
  const W = world(); say(W, "/poll", "p1");
  const r = markNo(W, "p5");
  assert.equal(P(W).inv.p5.ans, "no");
  assert.match(adm(r), /❌ Дана — не зможе \(відмітив організатор\) → запрошено: /);
});

// ---------- 10 / мінус один / знову 10 ----------
test("набралось 10 → «Збір є» всім у грі; після цього хтось вийшов → «Халепа» всім + запрошення; знову 10 → «склад» всім", () => {
  const data = fixture(); data.games.push({ id: GID, date: "2026-11-13", c: [], y: [], b: [], gy: 1, gb: 0 }); // 1 гість + 9 гравців
  const W = world({ data, tg: { chats: { ...allChats(), p5: { id: 105, u: "" } } } });
  say(W, "/poll", "p1");
  let r;
  for (const p of invited(W)) r = press(W, p, "y");
  assert.equal(poll.count(G(W)), 10);
  const gather = r.msgs.filter((m) => !m.admin && /футбол буде/.test(m.text));
  assert.equal(gather.length, 9);
  assert.equal(G(W).ann.gather, P(W).announced);
  assert.match(adm(r), /🎉 Зібрано 10\/10 — розіслано «Збір є»/);
  // мінус один після оголошення
  r = press(W, "p2", "c");
  const short = r.msgs.filter((m) => /Халепа/.test(m.text));
  assert.equal(short.length, 8);
  assert.equal(short[0].text, "😬 Халепа, нас тепер 9: Борис скасував. Шукаємо ще одного");
  assert.ok(!short.some((m) => m.chat === chat("p2")));
  assert.match(adm(r), /🚫 Борис скасував → запрошено: Зоя/);
  assert.equal(P(W).short, true);
  // знову 10
  r = press(W, "p8", "y");
  const back = r.msgs.filter((m) => /^✅ Знову 10, склад:/.test(m.text));
  assert.equal(back.length, 9);
  assert.equal(P(W).short, false);
  assert.match(adm(r), /✅ Знову 10\/10 — усім надіслано склад/);
});
test("вихід ДО «Збір є» — лише організатору й запрошення наступного, решті нічого", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p12", "y"); press(W, "p11", "y");
  const r = press(W, "p12", "c");
  assert.deepEqual(r.msgs.filter((m) => !m.admin && !m.inv).map((m) => m.pid), ["p12"]); // лише підтвердження самому
  assert.match(adm(r), /🚫 Кіра скасував → запрошено: /);
});
test("черга закінчилась → організатору один раз «⚠️ Черга закінчилась»", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p2", "n"); press(W, "p3", "n");
  const r = press(W, "p4", "n");
  assert.match(adm(r), /⚠️ Черга закінчилась, є 0\/10/);
  assert.ok(!adm(press(W, "p6", "n")).includes("⚠️"));
});

// ---------- сайт ----------
test("сайт прибрав гравця, що сказав «Буду» → як /out без причини; додав вручну → рахується", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p12", "y"); press(W, "p11", "y");
  G(W).c = ["p11"]; // сайт прибрав Кіру
  let r = go(W, { t: "sync" });
  assert.match(adm(r), /🚫 Кіра скасував \(прибрано на сайті\) → запрошено: /);
  assert.equal(P(W).inv.p12.ans, "no");
  G(W).y = ["p2"]; // сайт додав Бориса (він тримав запрошення)
  r = go(W, { t: "sync" });
  assert.equal(P(W).inv.p2.ans, "yes");
  assert.equal(poll.count(G(W)), 2);
  assert.equal(go(W, { t: "sync" }).tg, null, "без змін — без запису");
});
test("закриття: рахунок, скасування, час гри; після — «Опитування вже закрито»", () => {
  for (const [edit, why, now] of [[(g) => { g.sy = 5; g.sb = 4; delete g.c; }, "внесено рахунок"], [(g) => { g.x = true; }, "гру скасовано"], [() => {}, "настав час гри", new Date("2026-11-13T19:00:00Z")]]) {
    const W = world(); say(W, "/poll", "p1");
    edit(G(W));
    const r = go(W, { t: "tick" }, now);
    assert.equal(P(W).open, false, why);
    assert.match(adm(r), new RegExp("🏁 Збір завершено: " + why));
    assert.equal(r.msgs.filter((m) => m.inv).length, 0);
    assert.equal(press(W, "p12", "y", now).answer.text, "Опитування вже закрито");
  }
  // у пʼятницю після гри /poll — уже на наступну пʼятницю
  const W = world({ now: new Date("2026-11-13T20:00:00Z") });
  say(W, "/poll", "p1");
  assert.equal(P(W).game, "g20261120");
});

// ---------- тихі години й автозапуск ----------
test("тихі години: нагадування й автозапуск чекають їх кінця; реакції на кнопки — одразу", () => {
  const data = fixture(); data.settings.poll = { auto: true, day: 4, time: "21:00" };
  const W = world({ data, now: new Date("2026-11-12T18:00:00Z") }); // чт 20:00
  assert.equal(go(W, { t: "tick" }).tg, null, "до 21:00");
  assert.equal(go(W, { t: "tick" }, new Date("2026-11-12T19:05:00Z")).tg?.poll?.game, GID, "чт 21:05 — запуск");
  // нагадування через 3 год припадає на 00:05 — тихо до 09:00
  assert.equal(go(W, { t: "tick" }, new Date("2026-11-12T22:10:00Z")).msgs.length, 0);
  const r = go(W, { t: "tick" }, new Date("2026-11-13T07:05:00Z")); // пт 09:05
  assert.ok(r.msgs.filter((m) => m.inv).length >= 8);
  // відповідь на кнопку о 23:30 — одразу
  const yes = press(W, "p12", "y", new Date("2026-11-12T21:30:00Z"));
  assert.ok(to(yes, "p12").length);
  // автозапуск у тихі години відкладається
  const data2 = fixture(); data2.settings.poll = { auto: true, day: 4, time: "23:00" };
  const W2 = world({ data2, data: data2, now: new Date("2026-11-12T21:30:00Z") }); // чт 23:30
  assert.equal(go(W2, { t: "tick" }).tg, null);
  assert.equal(go(W2, { t: "tick" }, new Date("2026-11-13T07:00:00Z")).tg?.poll?.open, true, "пт 09:00");
  // вимкнений автозапуск — нічого
  assert.equal(go(world(), { t: "tick" }).tg, null);
});
test("автозапуск один раз на гру: після /endpoll не перезапускається", () => {
  const data = fixture(); data.settings.poll = { auto: true };
  const W = world({ data });
  go(W, { t: "tick" }, at(0, 5));
  say(W, "/endpoll", "p1");
  assert.equal(go(W, { t: "tick" }, at(1)).tg, null);
});
test("тихі години для оплати: нагадування за розкладом чекають, ручне — ні", () => {
  const data = fixture(); data.settings.remind = { on: true, mode: "after", after: 1, times: ["08:00"], quiet: { from: "22:00", to: "09:00" }, every: 1, max: 3 };
  const tg = { chats: allChats() };
  assert.equal(core.reminders(core.context({ data, DEF, tg, now: new Date("2026-11-12T06:30:00Z") })).msgs.length, 0);
  assert.ok(core.reminders(core.context({ data, DEF, tg, now: new Date("2026-11-12T07:05:00Z") })).msgs.length > 0);
  assert.ok(core.reminders(core.context({ data, DEF, tg, now: new Date("2026-11-12T01:00:00Z") }), { manual: true }).msgs.length > 0);
});

// ---------- підсумок гри й баланс ----------
function pgFixture(sy, sb) {
  const data = fixture();
  data.games = [{ id: "g7", date: "2026-11-06", y: ["p1", "p2", "p3"], b: ["p4", "p6"], gy: 1, gb: 0, sy, sb, paid: ["p3"] }];
  data.players[2].top = [{ id: "t1", d: "2026-11-01", a: 200 }]; // Вова поповнив наперед
  return data;
}
const ctxNow = (data, tg, now = NOW) => core.context({ data, DEF, tg: tg || { chats: allChats() }, now, site: "", rand: () => 0 });
const BANK = "https://send.monobank.ua/jar/xyz";
const BTN = { inline_keyboard: [[{ text: "💳 Поповнити", web_app: { url: BANK } }]] };
test("підсумок гри: результат + списано й баланс; кнопка «💳 Поповнити» лише коли баланс < 0 (організатору теж); текст без посилання; paid не враховується", () => {
  const data = pgFixture(10, 8); data.settings.bank = BANK;
  const r = core.postGame(ctxNow(data), "g7");
  assert.deepEqual(r.msgs.map((m) => m.pid), ["p1", "p2", "p3", "p4", "p6"]); // p1 — організатор; p3 зі старим paid теж
  assert.equal(r.msgs[0].text, "🏆 Аня, класна гра — перемога 10:8!\nСписано 81 грн за гру 6 листопада · баланс -81 грн\n📈 Elo +18 → 1018");
  assert.equal(r.msgs[2].text, "🏆 Вова, класна гра — перемога 10:8!\nСписано 81 грн за гру 6 листопада · баланс 119 грн\n📈 Elo +18 → 1018");
  assert.match(r.msgs.find((m) => m.pid === "p4").text, /^💪 Гліб, сьогодні не пощастило, 8:10, наступного разу наша!\nСписано 81 грн за гру 6 листопада · баланс -81 грн\n📈 Elo −18 → 982$/);
  assert.match(core.postGame(ctxNow(pgFixture(4, 4)), "g7").msgs[0].text, /^🤝 Аня, нічия 4:4 — нікому не прикро!\nСписано 81 грн/);
  assert.deepEqual(r.msgs.map((m) => m.kb), [BTN, BTN, undefined, BTN, BTN], "кнопка — у мінусі (Вова з балансом 119 — без неї)");
  assert.ok(r.msgs.every((m) => !m.text.includes("monobank")));
  assert.deepEqual(r.msgs[0].ops, [{ op: "pg", gid: "g7", pid: "p1", at: NOW.toISOString() }]);
  // банки немає — кнопки немає ніде
  assert.ok(core.postGame(ctxNow(pgFixture(10, 8)), "g7").msgs.every((m) => !("kb" in m)));
});
test("підсумок гри: ціна зі знімка гри (pr); {jar} у збереженому тексті дає порожнє місце без порожніх рядків", () => {
  const data = pgFixture(10, 8);
  data.games[0].pr = 100; data.settings.price = 120; data.settings.bank = BANK;
  data.settings.postW = ["{name}: {score}, мінус {charge}, баланс {balance}"];
  let r = core.postGame(ctxNow(data), "g7");
  assert.equal(r.msgs[0].text, "Аня: 10:8, мінус 100, баланс -100\n📈 Elo +18 → 1018");
  assert.equal(r.msgs[2].text, "Вова: 10:8, мінус 100, баланс 100\n📈 Elo +18 → 1018");
  data.settings.postW = ["{name}: {score}\nбаланс {balance}\n{jar}\nдо зустрічі", "x"];
  r = core.postGame(ctxNow(data), "g7");
  assert.equal(r.msgs[0].text, "Аня: 10:8\nбаланс -100\nдо зустрічі\n📈 Elo +18 → 1018");
  data.settings.postW = ["{name}, баланс {balance} {jar}\n{jar}"];
  assert.equal(core.postGame(ctxNow(data), "g7").msgs[0].text, "Аня, баланс -100\n📈 Elo +18 → 1018");
});
test("старі тексти з {card}/{sum}/{debt} у data.json замінюються стандартними", () => {
  const data = pgFixture(10, 8);
  data.settings.postW = ["🏆 {name}, за гру {date}: {sum} грн на {card} {cardName}\n{bank}"];
  data.settings.reminders = ["{name}, борг {sum} грн за {debt}"];
  const C = ctxNow(data);
  assert.deepEqual(C.S.postW, DEF.postW);
  assert.deepEqual(C.S.reminders, DEF.reminders);
  assert.equal(core.postGame(C, "g7").msgs[0].text.split("\n")[1], "Списано 81 грн за гру 6 листопада · баланс -81 грн");
});
test("підсумок гри — ніколи двічі; без рахунку, скасовані й старі ігри — ні", () => {
  const data = pgFixture(10, 8), C = ctxNow(data);
  const r = core.postGame(C);
  const tg = core.applyOps(C.tg, r.msgs.flatMap((m) => m.ops), data, C.T.date);
  assert.equal(core.postGame(ctxNow(data, tg)).msgs.length, 0);
  assert.equal(core.postGame(ctxNow(data, tg), "g7").msgs.length, 0);
  assert.equal(core.postGame(ctxNow(pgFixture(10, 8), null, new Date("2026-11-20T10:00:00Z"))).msgs.length, 0, "старше 7 днів");
  const d2 = pgFixture(10, 8); delete d2.games[0].sy; delete d2.games[0].sb;
  assert.equal(core.postGame(ctxNow(d2)).msgs.length, 0);
  const d3 = pgFixture(10, 8); d3.games[0].x = true;
  assert.equal(core.postGame(ctxNow(d3)).msgs.length, 0, "скасована");
});
test("старий paid (і на запланованій грі) нічого не надсилає; організатор у мінусі отримує нагадування", () => {
  const data = fixture();
  data.games.push({ id: GID, date: "2026-11-13", c: ["p2", "p1"], y: [], b: [], gy: 0, gb: 0, paid: ["p2", "p1"] });
  const C = ctxNow(data);
  assert.equal(core.thanks(C).msgs.length, 0);
  const rm = core.reminders(C, { manual: true });
  assert.deepEqual(rm.msgs.map((m) => m.pid).sort(), ["p1", "p2", "p3", "p4"]); // p1 — організатор
  assert.match(rm.msgs.find((m) => m.pid === "p1").text, /^👋 Аня, баланс у мінусі \(-81 грн\), поповни, будь ласка/);
  assert.equal(rm.msgs.find((m) => m.pid === "p1").kb, undefined, "банки немає — без кнопки");
  data.settings.bank = BANK;
  assert.ok(core.reminders(ctxNow(data), { manual: true }).msgs.every((m) => m.kb && m.kb.inline_keyboard[0][0].web_app.url === BANK));
});

// погода (картка гри, таблиця 15–23, ансамбль) — worker/test/wx.test.mjs

// ---------- старі дані ----------
test("старі дані без prio, poll, нових текстів — працюють", () => {
  const data = fixture();
  data.players.forEach((p) => delete p.prio);
  const W = world({ data });
  say(W, "/poll", "p1");
  assert.deepEqual(invited(W), ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8", "p9", "p10"]); // за імʼям
  const C = ctxOf(W);
  assert.deepEqual(C.S.poll, { auto: false, day: 4, time: "11:00", need: 10, dayFrom: "09:00", dayEvery: 30 });
  // старий poll у data.json без нових полів
  const d2 = fixture(); d2.settings.poll = { auto: true, day: 3, time: "10:00", need: 8 };
  assert.deepEqual(ctxOf(world({ data: d2 })).S.poll, { auto: true, day: 3, time: "10:00", need: 8, dayFrom: "09:00", dayEvery: 30 });
  assert.equal(C.S.say.closed, "Опитування вже закрито");
  assert.deepEqual(core.normState({ chats: {} }), { chats: {}, sent: {}, slots: [] });
});

// ---------- повернення в гру: «↩️ Повернутися в гру» і /in ----------
// Мала команда: активні p1 (організатор), p2, p3 — усі запрошені, черга порожня; p13 неактивний (його не запрошують), але бота має.
function smallWorld(need) {
  const data = fixture();
  data.players = data.players.filter((p) => ["p1", "p2", "p3", "p13"].includes(p.id));
  if (need) data.settings.poll = { need };
  const chats = Object.fromEntries(["p1", "p2", "p3", "p13"].map((p) => [p, { id: chat(p), u: "" }]));
  return world({ data, tg: { chats } });
}
const kbData = (m) => m.kb.inline_keyboard.flat().map((b) => [b.text, b.callback_data]);
const FULL_TEXT = "Вже повний склад, ти в черзі — напишу, якщо звільниться місце";

test("↩️ після «Передумав»: кнопка «Повернутися в гру» → знову «Буду» з {count}/{need}, звіт організатору", () => {
  const W = smallWorld(); say(W, "/poll", "p1");
  press(W, "p2", "y");
  const out = press(W, "p2", "c"); // «Передумав» після «Буду» = вихід зі складу
  assert.deepEqual(G(W).c, []);
  assert.equal(out.edits[0].text, "Ти пропускаєш цю гру ❌");
  assert.deepEqual(kbData(out.edits[0].kb ? { kb: out.edits[0].kb } : null), [["↩️ Повернутися в гру", "r|" + GID], ["🌦 Погода", "w|" + GID]]);
  const r = press(W, "p2", "r");
  assert.deepEqual(G(W).c, ["p2"]);
  assert.equal(P(W).inv.p2.ans, "yes");
  assert.equal(r.edits[0].text, "Ти в грі ✅ (1/10)");
  assert.deepEqual(r.edits[0].kb.inline_keyboard.flat().map((b) => b.callback_data), ["c|" + GID, "w|" + GID]);
  assert.match(to(r, "p2")[0].text, /1\/10/);
  assert.equal(adm(r), "↩️ Борис повернувся (1/10)");
  // стара кнопка «Повернутися» вдруге нічого не скасовує
  const again = press(W, "p2", "r");
  assert.deepEqual(G(W).c, ["p2"]);
  assert.equal(again.answer.text, "Ти вже в грі ✅");
});
test("↩️ після /out: запрошення редагується на «Повернутися в гру», а /in повертає й оновлює його", () => {
  const W = smallWorld(); say(W, "/poll", "p1");
  press(W, "p2", "y"); // повідомлення 77 запамʼятовується
  assert.equal(P(W).inv.p2.msg, 77);
  say(W, "/out", "p2");
  const o = say(W, "/skip", "p2");
  assert.deepEqual(G(W).c, []);
  assert.equal(o.edits.length, 1);
  assert.deepEqual({ chat: o.edits[0].chat, msg: o.edits[0].msg, text: o.edits[0].text }, { chat: chat("p2"), msg: 77, text: "Ти пропускаєш цю гру ❌" });
  assert.deepEqual(o.edits[0].kb.inline_keyboard.flat().map((b) => [b.text, b.callback_data]), [["↩️ Повернутися в гру", "r|" + GID], ["🌦 Погода", "w|" + GID]]);
  const r = say(W, "/in", "p2");
  assert.deepEqual(G(W).c, ["p2"]);
  assert.match(to(r, "p2")[0].text, /1\/10/);
  assert.equal(adm(r), "↩️ Борис повернувся (1/10)");
  assert.equal(r.edits[0].msg, 77);
  assert.equal(r.edits[0].text, "Ти в грі ✅ (1/10)");
});
test("/in: вільне місце — навіть для того, кого не запрошували; повторно — «Ти в грі»", () => {
  const W = smallWorld(); say(W, "/poll", "p1");
  assert.equal(P(W).inv.p13, undefined);
  const r = say(W, "/in", "p13");
  assert.deepEqual(G(W).c, ["p13"]);
  assert.equal(P(W).inv.p13.ans, "yes");
  assert.match(to(r, "p13")[0].text, /1\/10/);
  assert.equal(adm(r), "↩️ Леся повернувся (1/10)");
  const again = say(W, "/in", "p13");
  assert.deepEqual(G(W).c, ["p13"]);
  assert.equal(to(again, "p13")[0].text, "Ти в грі ✅ (1/10)");
});
test("/in не в день гри: склад повний → чекає в черзі за prio (не queueFront), відповідь і звіт; звільнилось місце — за prio", () => {
  const W = world(); startFull(W); // 9 у складі + Дана без бота тримає місце; не запрошені — p9 (Іра), p10 (Їжак)
  assert.equal(G(W).c.length, 9);
  const r = say(W, "/in", "p10"); // Їжак — далеко в черзі, його ще не запрошували
  assert.deepEqual({ ans: P(W).inv.p10.ans, req: !!P(W).inv.p10.req }, { ans: "no", req: true });
  assert.deepEqual(G(W).c.includes("p10"), false);
  assert.deepEqual(P(W).queueFront, []);
  assert.equal(to(r, "p10")[0].text, FULL_TEXT);
  assert.equal(adm(r), "↩️ Їжак хоче грати — у черзі за пріоритетом");
  assert.match(say(W, "/who", "p3").msgs[0].text, /🔁 Чекає місця \(1\): Їжак/);
  // повторний /in нічого не дублює
  say(W, "/in", "p10");
  assert.deepEqual(P(W).queueFront, []);
  // хтось скасував → місце за prio: Іра (вище в черзі, не просилась) раніше за Їжака
  say(W, "/out", "p2");
  let o = say(W, "/skip", "p2");
  assert.match(adm(o), /запрошено: Іра$/);
  assert.equal(P(W).inv.p10.ans, "no");
  // ще один скасував → тепер Їжак
  say(W, "/out", "p3");
  o = say(W, "/skip", "p3");
  assert.match(adm(o), /запрошено: Їжак$/);
  assert.equal(P(W).inv.p10.ans, null);
  assert.equal(P(W).inv.p10.req, undefined);
  assert.ok(to(o, "p10").some((m) => m.inv === "p10"));
});
test("↩️ кнопка «Повернутися» при повному складі (не день гри): у черзі за prio — перша, бо prio 1; повідомлення редагується", () => {
  const W = world(); startFull(W);
  press(W, "p12", "c"); // Кіра передумала й вийшла; її місце одразу запрошене наступному
  assert.equal(G(W).c.includes("p12"), false);
  const r = press(W, "p12", "r");
  assert.equal(G(W).c.includes("p12"), false);
  assert.ok(!P(W).queueFront.includes("p12"));
  assert.equal(r.answer.text, "Вже повний склад");
  assert.equal(r.edits[0].text, FULL_TEXT);
  assert.deepEqual(r.edits[0].kb.inline_keyboard.flat().map((b) => b.callback_data), ["r|" + GID, "w|" + GID]);
  assert.equal(adm(r), "↩️ Кіра хоче грати — у черзі за пріоритетом");
  // Кіра (prio 1) раніше за ще не запрошеного Їжака
  press(W, "p2", "c");
  assert.equal(P(W).inv.p12.ans, null);
});
test("/in без опитування й після його закриття — «Зараз опитування немає» / кнопка «закрито»; невідомому — підказка", () => {
  const W = smallWorld();
  assert.equal(say(W, "/in", "p2").msgs[0].text, "Зараз опитування немає");
  assert.match(say(W, "/in", "p99").msgs[0].text, /Я тебе ще не знаю/);
  say(W, "/poll", "p1"); press(W, "p2", "y"); say(W, "/endpoll", "p1");
  assert.equal(say(W, "/in", "p2").msgs[0].text, "Зараз опитування немає"); // закрите опитування — як відсутнє
  const b = press(W, "p2", "r");
  assert.equal(b.answer.text, "Опитування вже закрито");
  assert.equal(b.data, null);
});
test("/in під час очікування причини після /out: причина більше не чекається (наступний текст не викидає зі складу)", () => {
  const W = smallWorld(); say(W, "/poll", "p1"); press(W, "p2", "y");
  say(W, "/out", "p2");
  assert.ok(P(W).wait && P(W).wait.p2);
  say(W, "/in", "p2");
  assert.equal(P(W).wait, undefined);
  assert.deepEqual(G(W).c, ["p2"]);
  assert.equal(msg(W, "дякую", "p2").msgs[0].text.startsWith("Я вмію:"), true);
});
test("повернення після «Збір є» → знову N: усім у складі йде той самий текст «знову набралось»", () => {
  const W = smallWorld(3); say(W, "/poll", "p1");
  for (const p of ["p1", "p2", "p3"]) press(W, p, "y");
  assert.ok(P(W).announced, "«Збір є» уже розіслано");
  say(W, "/out", "p2");
  const left = say(W, "/skip", "p2");
  assert.equal(P(W).short, true);
  assert.deepEqual(to(left, "p1").map((m) => m.text.startsWith("😬 Халепа, нас тепер 2")), [true]);
  const r = say(W, "/in", "p2");
  assert.equal(P(W).short, false);
  const back = (pid) => to(r, pid).filter((m) => /^✅ Знову 3, склад: /.test(m.text));
  assert.equal(back("p1").length, 1); assert.equal(back("p3").length, 1); assert.equal(back("p2").length, 1);
  assert.match(back("p1")[0].text, /склад: Аня, Вова, Борис./); // порядок — як у data.json (спершу ті, хто лишився)
  assert.match(adm(r), /^↩️ Борис повернувся \(3\/3\)\n✅ Знову 3\/3 — усім надіслано склад$/);
});
test("/as Імʼя /in у режимі тесту: повернення від імені гравця, усе йде адміну", () => {
  const data = fixture(); data.settings.testMode = true;
  data.players = data.players.filter((p) => ["p1", "p2", "p3"].includes(p.id));
  const W = world({ data, tg: { chats: { p1: { id: chat("p1"), u: "" } } } });
  say(W, "/poll", "p1");
  assert.ok(P(W));
  say(W, "/as Борис Буду", "p1");
  const r = say(W, "/as Борис /in", "p1");
  assert.ok(r.msgs.every((m) => m.chat === chat("p1")));
  assert.deepEqual(G(W).c, ["p2"]);
  assert.match(to(r, "p2").map((m) => m.text).join("\n") + adm(r), /Ти в грі|1\/10/);
});

test("підсумок гри: рядок «📈 Elo» — перемога, поразка, нічия, гості; лише справжнім гравцям; без запису Elo — без рядка", () => {
  const elo = (data, pid) => core.postGame(ctxNow(data), "g7").msgs.find((m) => m.pid === pid).text.split("\n").at(-1);
  // pgFixture: 3 (жовті) + гість проти 2 (синіх); перед цим — g1 06.11 у fixture() не потрапляє (pgFixture замінює ігри)
  const w = pgFixture(10, 8), E = ST.elo(w.games), e = ST.eloGame(E, "g7");
  assert.equal(elo(w, "p1"), `📈 Elo ${ST.eloSign(e.y)} → ${Math.round(e.after.p1)}`);
  assert.equal(elo(w, "p4"), `📈 Elo ${ST.eloSign(e.b)} → ${Math.round(e.after.p4)}`);
  assert.ok(e.y > 0 && e.b < 0 && elo(w, "p4").includes("−"));
  const l = pgFixture(2, 6), el = ST.eloGame(ST.elo(l.games), "g7");
  assert.equal(elo(l, "p2"), `📈 Elo ${ST.eloSign(el.y)} → ${Math.round(el.after.p2)}`);
  assert.ok(el.y < 0);
  const d = pgFixture(4, 4);
  assert.match(elo(d, "p1"), /^📈 Elo (0|[+−]\d+) → \d+$/);
  // скільки повідомлень — стільки справжніх гравців; у гостя повідомлення немає
  assert.equal(core.postGame(ctxNow(w), "g7").msgs.filter((m) => /📈 Elo/.test(m.text)).length, 5);
  // скасована гра — запису Elo немає, рядка «📈» теж
  const n = pgFixture(10, 8); n.games[0].x = true;
  assert.ok(core.postGame(ctxNow(n), "g7").msgs.every((m) => !/📈/.test(m.text)));
});

// ---------- «❌ Не зможу» внизу чату (/out) за станом гравця ----------
const bottomNo = (W, pid, now) => say(W, "❌ Не зможу", pid, now);
const delivered = (W, sent) => go(W, { t: "invmsg", game: P(W).game, sent, failed: [] });
const snap = (W, r) => ({ data: W.data, tg: W.tg, msgs: r.msgs, edits: r.edits, note: r.note });

test("invmsg: запамʼятовує id запрошення тим, хто ще не відповів; чужа гра — нічого", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p3", "y"); // натиснув на msg 77
  const r = delivered(W, { p2: 555, p3: 556 });
  assert.equal(P(W).inv.p2.msg, 555);
  assert.equal(P(W).inv.p3.msg, 77);
  assert.equal(r.note, "запрошення доставлено");
  assert.equal(go(W, { t: "invmsg", game: "gZ", sent: { p4: 9 }, failed: [] }).tg, null);
});
test("/out запрошеного (без відповіді, «пізніше», nobot) = кнопка «❌ Не зможу» під запрошенням", () => {
  const states = {
    "без відповіді": () => "p2",
    "пізніше": (W) => { press(W, "p2", "l"); return "p2"; },
    // p5 запрошували без бота, а потім людина підключилась
    "nobot": (W) => { W.tg.chats.p5 = { id: chat("p5") }; return "p5"; },
  };
  for (const [name, prep] of Object.entries(states)) {
    const A = world(), B = world();
    for (const W of [A, B]) { say(W, "/poll", "p1"); delivered(W, { p2: 77, p5: 77 }); }
    const pid = prep(A); prep(B);
    const a = bottomNo(A, pid), b = press(B, pid, "n");
    assert.deepEqual(snap(A, a), snap(B, b), name);
    assert.equal(P(A).inv[pid].ans, "no", name);
    assert.equal(P(A).inv[pid].laterUntil, undefined, name);
    assert.equal(a.edits[0].text, DEF.say.skipped, name);
    assert.equal(a.edits[0].msg, 77, name);
    assert.deepEqual(a.edits[0].kb.inline_keyboard[0].map((x) => x.text), ["🔄 Передумав", "🌦 Погода"], name);
    assert.ok(to(a, pid).some((m) => DEF.pollNo.some((t) => m.text === t.replace("{name}", name === "nobot" ? "Дана" : "Борис"))), name);
    assert.match(adm(a), /— не зможе → запрошено: Іра/, name); // p9 — наступний у черзі
    assert.equal(P(A).wait, undefined, name + ": причину не питаємо");
  }
});
test("/out того, хто чекає місця: з черги прибрано, відповідь і звіт; місце йому вже не дістається", () => {
  const W = world(); startFull(W);
  say(W, "/in", "p9");
  assert.ok(P(W).inv.p9.req);
  const r = bottomNo(W, "p9");
  assert.equal(P(W).inv.p9.req, undefined);
  assert.equal(P(W).inv.p9.ans, "no");
  assert.equal(to(r, "p9")[0].text, "Записав: цього разу без тебе 👌");
  assert.equal(adm(r), "❌ Іра — більше не чекає місця");
  assert.equal(r.data, null);
  say(W, "/out", "p2");
  assert.match(adm(say(W, "/skip", "p2")), /запрошено: Їжак$/);
  // повторно — вже записано
  assert.equal(to(bottomNo(W, "p9"), "p9")[0].text, "Уже записав: не зможеш");
});
test("/out, коли вже «ні»: лише відповідь, стан не змінюється", () => {
  const W = world(); say(W, "/poll", "p1");
  press(W, "p2", "n");
  const r = bottomNo(W, "p2");
  assert.equal(to(r, "p2")[0].text, "Уже записав: не зможеш");
  assert.equal(r.msgs.length, 1);
  assert.equal(r.data, null);
  assert.equal(r.tg, null);
});
test("/out ще не запрошеного: «ні» наперед — у цьому зборі його не запрошують", () => {
  const W = world(); say(W, "/poll", "p1");
  assert.equal(P(W).inv.p9, undefined);
  const r = bottomNo(W, "p9");
  assert.deepEqual(P(W).inv.p9, { at: NOW.toISOString(), ans: "no" });
  assert.equal(to(r, "p9")[0].text, "Записав: цього разу без тебе 👌");
  assert.equal(adm(r), "❌ Іра — не зможе (ще не був запрошений)");
  assert.equal(r.msgs.filter((m) => m.inv).length, 0);
  assert.match(adm(press(W, "p2", "n")), /запрошено: Їжак$/); // Іру пропущено
  const last = press(W, "p3", "n");
  assert.match(adm(last), /Черга закінчилась/);
  assert.equal(last.msgs.filter((m) => m.inv).length, 0);
  assert.equal(P(W).inv.p9.ans, "no");
  assert.ok(poll.groups(G(W), P(W)).no.includes("p9"));
});
test("/out у грі (c/y/b чи «буде») — причина, як раніше; без опитування чи після закриття — без змін стану", () => {
  const W = world();
  assert.equal(bottomNo(W, "p2").msgs[0].text, DEF.say.noPoll);
  say(W, "/poll", "p1");
  press(W, "p2", "y");
  assert.equal(to(bottomNo(W, "p2"), "p2")[0].text, DEF.say.askReason);
  G(W).y = ["p9"]; // доданий на сайті, запису в опитуванні немає
  assert.equal(to(bottomNo(W, "p9"), "p9")[0].text, DEF.say.askReason);
  say(W, "/endpoll", "p1");
  for (const pid of ["p3", "p10"]) {
    const r = bottomNo(W, pid);
    assert.equal(r.msgs[0].text, DEF.say.noPoll);
    assert.equal(r.data, null);
    assert.equal(r.tg, null);
  }
});
test("«✅ Хочу грати» і «✅ Буду» для запрошеного без відповіді чи «пізніше»: той самий склад або черга", () => {
  const others = ["p12", "p11", "p1", "p3", "p4", "p6", "p7", "p8", "p9", "p10"];
  for (const later of [false, true]) for (const full of [false, true]) {
    const A = world(), B = world();
    for (const W of [A, B]) {
      say(W, "/poll", "p1");
      if (later) press(W, "p2", "l");
      if (full) G(W).c = [...others]; // склад добрали на сайті
    }
    say(A, "✅ Хочу грати", "p2");
    press(B, "p2", "y");
    const what = `later=${later} full=${full}`;
    const pick = (W) => { const { msg: _m, ...inv } = P(W).inv.p2; return { inv, c: G(W).c, queueFront: P(W).queueFront }; };
    assert.deepEqual(pick(A), pick(B), what);
    assert.equal(G(A).c.includes("p2"), !full, what);
    assert.equal(!!P(A).inv.p2.req, full, what);
  }
});
test("режим тесту: /as Імʼя «❌ Не зможу» — запрошений, ще не запрошений, у грі", () => {
  const data = fixture(); data.settings.testMode = true;
  const W = world({ data }); say(W, "/poll", "p1");
  delivered(W, { p2: 555 });
  let r = say(W, "/as Борис ❌ Не зможу", "p1");
  assert.equal(P(W).inv.p2.ans, "no");
  assert.deepEqual([r.edits[0].chat, r.edits[0].msg, r.edits[0].pid], [chat("p1"), 555, "p2"]);
  assert.ok(r.msgs.filter((m) => !m.admin).every((m) => m.chat === chat("p1")));
  r = say(W, "/as Їжак /out", "p1");
  assert.deepEqual([P(W).inv.p10.ans, r.msgs.find((m) => !m.admin).as], ["no", "p10"]);
  assert.match(adm(r), /Їжак — не зможе \(ще не був запрошений\)/);
  press(W, "p1", "y"); // організатор — сам
  r = say(W, "/out", "p1");
  assert.equal(r.msgs[0].text, DEF.say.askReason);
});
