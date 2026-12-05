// 🦁 Лев матчу — голосування за найкращого гравця після гри. Чиста логіка поверх poll.step (як admin.js):
// X — внутрішній контекст кроку (data.json і tg.json пишуться одним комітом, повідомлення — лише після коміту),
// H — потрібні помічники опитування (toP), щоб не було циклічного імпорту з poll.js.
//
// Стан — tg.json lion = {gid, at, until, ids:[хто голосує], votes:{voter: candidate}, msg?:{pid: message_id}}; одночасно — одне голосування.
// Результат — у data.json: games[].lion = [pid…] (порожній масив — голосували, лева немає), games[].lv = голосів у лева.
//
// Події (poll.step):
//   lion    — після підсумку гри (index.js: /notify sync|played і cron, одразу після postGame): закрити протерміноване,
//             почати нове для свіжої гри (старе активне — спершу закрити)
//   lionmsg — index.js розіслав бюлетені: {gid, sent:{pid: message_id}, failed:[pid]} — запамʼятати id повідомлень
//             (щоб наприкінці відредагувати невикористані), тих, кому не дійшло, прибрати з голосування
//   cb «lv:<gid>:<pid>» — голос (без «|»: у режимі тесту третя частина через «|» — id гравця, від імені якого голосує адмін)
import { nameOf, chatFor, played, kyiv, dmon, dayDiff, inTestScope, POSTGAME_DAYS } from "./core.js";

export const LION_MIN = 60; // скільки хвилин триває голосування
export const LION_LATE_H = 3; // почати можна лише поки підсумок гри свіжий (від першого pg) — щоб не почати через дні
export const VOTED = "✅ Голос враховано";
export const CLOSED = "Голосування завершено";

const plural = (n, f) => { const a = n % 10, b = n % 100; return f[a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? 1 : 2]; };
export const votesWord = (n) => n + " " + plural(n, ["голос", "голоси", "голосів"]);
const andList = (a) => (a.length < 2 ? a.join("") : a.slice(0, -1).join(", ") + " і " + a.at(-1));
const byName = (C) => (a, b) => String(nameOf(C, a)).localeCompare(String(nameOf(C, b)), "uk") || (a < b ? -1 : a > b ? 1 : 0);

// Справжні гравці гри (y ∪ b, без гостей)
export const realIds = (g) => [...new Set([...(g.y || []), ...(g.b || [])])];
// Хто голосує: справжні гравці з ботом (у режимі тесту — усі: chatFor веде до адміна), організатор теж, якщо грав
export const votersOf = (C, g) => realIds(g).filter((pid) => chatFor(C, pid));
// За кого можна голосувати: інші справжні гравці гри, за імʼям
export const candidatesOf = (C, g, voter) => realIds(g).filter((pid) => pid !== voter).sort(byName(C));

export function resultText(names, n) {
  if (!names.length) return "🦁 Цього разу без лева — ніхто не проголосував";
  if (names.length === 1) return `🦁 Лев матчу — ${names[0]} (${votesWord(n)})`;
  return `🦁 Леви матчу — ${andList(names)} (по ${votesWord(n)})`;
}
// Підсумок голосів: лев(и) — максимум голосів (нічия — кілька), 0 голосів — без лева
export function tally(C, votes) {
  const cnt = {};
  for (const c of Object.values(votes || {})) cnt[c] = (cnt[c] || 0) + 1;
  const max = Math.max(0, ...Object.values(cnt));
  return { lions: max ? Object.keys(cnt).filter((p) => cnt[p] === max).sort(byName(C)) : [], n: max };
}

const kbOf = (C, g, voter) => {
  const btns = candidatesOf(C, g, voter).map((pid) => ({ text: nameOf(C, pid), callback_data: `lv:${g.id}:${pid}` }));
  const rows = [];
  for (let i = 0; i < btns.length; i += 2) rows.push(btns.slice(i, i + 2));
  return { inline_keyboard: rows };
};
const active = (X) => X.tg.lion || null;
const due = (X, L) => X.C.now.getTime() >= Date.parse(L.until);
const allVoted = (L) => L.ids.every((pid) => L.votes[pid]);
const gameOf = (X, gid) => X.D.games.find((g) => g.id === gid) || null;

// Гра, для якої треба почати голосування: зіграна (рахунок, не x), свіжа (як у postGame), ще без lion і без голосування,
// підсумок гри вже розіслано (є pg у sent) не раніше LION_LATE_H тому, ≥ 2 справжніх гравців і хоч один голосує.
// Кілька — найсвіжіша.
function eligible(X) {
  const C = X.C, now = C.now.getTime(), L = active(X);
  const ok = X.D.games.filter((g) => {
    if (!played(g) || Array.isArray(g.lion) || (L && L.gid === g.id) || !inTestScope(C, g)) return false;
    const age = dayDiff(g.date, C.T.date);
    if (age < 0 || age > POSTGAME_DAYS) return false;
    const pg = Object.values(X.tg.sent[g.id] || {}).map((x) => Date.parse(x && x.pg)).filter((t) => isFinite(t));
    if (!pg.length || now - Math.min(...pg) > LION_LATE_H * 3600e3) return false;
    return realIds(g).length >= 2 && votersOf(C, g).length > 0;
  });
  return ok.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1)).at(-1) || null;
}

function start(X, g, H) {
  const C = X.C, until = new Date(C.now.getTime() + LION_MIN * 60e3).toISOString(), ids = votersOf(C, g);
  X.tg.lion = { gid: g.id, at: X.now, until, ids, votes: {} };
  const text = `🦁 Хто лев матчу? Голосування до ${kyiv(new Date(until)).time}`;
  for (const pid of ids) H.toP(X, pid, text, kbOf(C, g, pid), { lv: g.id });
  X.notes.push(`лев матчу: голосування ${dmon(g.date)}`);
}

// Закрити: результат у data.json (lion, lv), підсумок — лише тим, хто голосував (ids), невикористані бюлетені — «Голосування завершено»
function close(X, H) {
  const L = active(X), C = X.C;
  delete X.tg.lion;
  const g = gameOf(X, L.gid);
  if (!g) { X.notes.push("лев матчу: гру видалено"); return; }
  const r = tally(C, L.votes), names = r.lions.map((pid) => nameOf(C, pid));
  g.lion = r.lions;
  if (r.lions.length) g.lv = r.n; else delete g.lv;
  const text = resultText(names, r.n);
  for (const pid of L.ids) H.toP(X, pid, text);
  for (const pid of L.ids) {
    const mid = L.msg && L.msg[pid], ch = chatFor(C, pid);
    if (!L.votes[pid] && mid != null && ch) X.edits.push({ chat: ch.id, msg: mid, text: CLOSED, kb: null, pid });
  }
  const note = `лев матчу ${dmon(g.date)}: ` + (names.length ? names.join(", ") : "без лева");
  X.notes.push(note); X.dnotes.push(note);
  if (H.ach) H.ach(X); // 🏅 «Перший рик» тощо — у тому ж кроці (тим самим комітом)
}

// Подія lion: закрити протерміноване (або всі проголосували), почати нове; активне старе перед новим — закрити одразу
export function maintain(X, H) {
  let L = active(X);
  if (L && (due(X, L) || allVoted(L) || !gameOf(X, L.gid))) close(X, H);
  const g = eligible(X);
  if (!g) return;
  if (active(X)) close(X, H);
  start(X, g, H);
}

// Подія lionmsg: id розісланих бюлетенів; кому не дійшло — не голосує (інакше голосування чекало б їх до кінця)
export function delivered(X, ev, H) {
  const L = active(X);
  if (!L || L.gid !== ev.gid) return;
  for (const [pid, mid] of Object.entries(ev.sent || {})) if (L.ids.includes(pid) && mid != null) (L.msg ??= {})[pid] = mid;
  const gone = (ev.failed || []).filter((pid) => L.ids.includes(pid) && !L.votes[pid]);
  if (gone.length) { L.ids = L.ids.filter((pid) => !gone.includes(pid)); X.notes.push("лев матчу: не дійшло " + gone.map((p) => nameOf(X.C, p)).join(", ")); }
  if (due(X, L) || allVoted(L)) close(X, H);
}

// Кнопка «lv:<gid>:<pid>»: один голос, змінити не можна; за себе — не можна; після until — не приймаємо
export function cb(X, ev, H) {
  const [, gid, cand] = String(ev.data || "").split("|")[0].split(":");
  const L = active(X), m = { chat: ev.chat, msg: ev.msg };
  if (!X.pid) { X.answer.text = "Я тебе ще не знаю 🙂 Натисни /start"; return; }
  if (!L || L.gid !== gid || due(X, L)) { X.answer.text = CLOSED; return; }
  if (L.votes[X.pid]) { X.answer.text = "Ти вже проголосував"; return; }
  // бюлетень отримують лише учасники гри й без себе в списку — тож інше натискання (стара чи чужа кнопка) мовчки ігноруємо
  const g = gameOf(X, gid);
  if (!L.ids.includes(X.pid) || !g || cand === X.pid || !realIds(g).includes(cand)) return;
  L.votes[X.pid] = cand;
  H.edit(X, m, VOTED);
  X.answer.text = VOTED;
  X.notes.push("лев матчу: голос");
  if (allVoted(L)) close(X, H);
}

// /testreset: голосування тестової гри теж скинути (lion/lv у data.json не чіпаємо — як і склад)
export function reset(X, gid) { if (X.tg.lion && X.tg.lion.gid === gid) delete X.tg.lion; }
