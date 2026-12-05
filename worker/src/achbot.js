// 🏅 Досягнення в боті: сповіщення про нові. Розрахунок — спільний із сайтом блок ACH (index.html → src/ach.js).
// Чиста логіка поверх poll.step (як lion.js): X — контекст кроку (tg.json пишеться комітом ДО відправки — тож повтор кроку
// не продублює повідомлення), H — помічники опитування (toP).
//
// Стан — tg.json ach = {pid: [id досягнень, про які вже сказано]}; achT — те саме для режиму тесту (реальний ach у тесті
// не чіпаємо, /testreset і вимкнення тесту achT прибирають).
// Події:
//   ach — index.js кличе після підсумку гри й «Лева матчу» (/notify sync|played і cron); також lion.close після закриття голосування.
// Перший запуск (tg.ach ще немає) — тихий: усе вже здобуте записується без повідомлень.
import { ACH } from "./ach.js";
import { chatFor, played, dayDiff, inTestScope, testOn, nameOf, POSTGAME_DAYS } from "./core.js";

export const TOTAL = ACH.LIST.length;
const line = (id) => `«${ACH.BY[id].name}» — ${ACH.BY[id].desc}`;
export function text(ids) {
  if (ids.length === 1) return "🏅 Нове досягнення: " + line(ids[0]);
  return "🏅 Нові досягнення:\n" + ids.map((id) => "• " + line(id)).join("\n");
}
export const profileKb = (C, pid) => (/^https?:\/\/\S+$/.test(C.site || "") ? { inline_keyboard: [[{ text: "🌐 Профіль", url: C.site + "#" + pid }]] } : undefined);


function baseline(X) {
  const all = ACH.all(X.D.games, X.D.players), ach = {};
  for (const [pid, list] of Object.entries(all)) if (list.length) ach[pid] = list.map((e) => e.id);
  X.tg.ach = ach;
  X.notes.push("досягнення: початковий стан");
}

export function maintain(X, H) {
  const C = X.C, test = testOn(C);
  if (!X.tg.ach || typeof X.tg.ach !== "object") return baseline(X);
  if (!test) delete X.tg.achT;
  // свіжі зіграні ігри (як у підсумку гри); у режимі тесту — лише гра опитування
  const games = X.D.games.filter((g) => { const a = dayDiff(g.date, C.T.date); return played(g) && inTestScope(C, g) && a >= 0 && a <= POSTGAME_DAYS; });
  if (!games.length) return;
  const fresh = new Set(games.map((g) => g.id)), told = [];
  const store = test ? (X.tg.achT ??= {}) : X.tg.ach;
  for (const pid of [...new Set(games.flatMap((g) => [...(g.y || []), ...(g.b || [])]))]) {
    const known = new Set([...(X.tg.ach[pid] || []), ...(test ? store[pid] || [] : [])]);
    const neu = ACH.earned(X.D.games, X.D.players, pid).filter((e) => !known.has(e.id));
    if (!neu.length) continue;
    // запамʼятати всі нові (і ті, що здобуті в давніх іграх — напр. виправили старий рахунок: про них мовчимо), без бота — теж
    store[pid] = [...(store[pid] || []), ...neu.map((e) => e.id)];
    const ids = neu.filter((e) => fresh.has(e.gid)).map((e) => e.id);
    if (ids.length && chatFor(C, pid) && H.toP(X, pid, text(ids), profileKb(C, pid))) told.push(nameOf(C, pid));
  }
  if (test && !Object.keys(store).length) delete X.tg.achT;
  if (told.length) X.notes.push("досягнення: " + told.join(", "));
  else if (JSON.stringify(X.tg.ach) !== JSON.stringify(X.C.tg.ach) || JSON.stringify(X.tg.achT) !== JSON.stringify(X.C.tg.achT)) X.notes.push("досягнення");
}

// /testreset: тестові позначки прибрати
export function reset(X) { delete X.tg.achT; }
