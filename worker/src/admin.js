// Меню адміна («⚙️ Адмін») і розсилка. Чиста логіка поверх poll.step: X — внутрішній контекст кроку, H — потрібні обробники опитування
// (передаються, щоб не було циклічного імпорту з poll.js).
//
// Розсилка — стан у tg.json (bc), окремо від причини /out (poll.wait):
//   «📣 Розсилка» → «Кому?» (all — усі підключені, game — учасники поточної гри c/y/b) → bc {step:"text"} →
//   наступне повідомлення адміна — текст → bc {step:"preview", text, ids, id} + перегляд «Отримають N: імена» [Надіслати][Скасувати] →
//   «Надіслати»: msgs усім з ids, bc прибрано. Повідомлення йдуть через deliver() (режим тесту — адміну з «👤 для Імʼя:»), тихі години не діють.
//   callback_data — «adm:…» / «bc:…» (без «|»: у режимі тесту третя частина через «|» — id гравця).
//
// 📊 Підсумки сезону (текст — summary.js, розрахунок — ST.seasonSummary): «📊 Підсумки сезону» (adm:sum) → кнопки сезонів
//   із зіграними іграми (adm:sum:<сезон>) → перегляд у тому ж повідомленні: текст, як його побачать гравці, «(сезон ще не завершено)»
//   лише тут, «Отримають N: імена» (усі підключені) [📤 Надіслати adm:sok:<id>][✖️ Скасувати adm:sx]; стан — tg.sum {season, ids, id, at}
//   (TTL годину, як bc). «Надіслати» — як розсилка: msgs з bc:true і клавіатурою внизу, спершу коміт без tg.sum (повтор не дублює).
import { fill, nameOf, gameIds, chatFor, testOn, adminKb, mainKb, BC_TTL } from "./core.js";
import * as summary from "./summary.js";

const kbOf = (rows) => ({ inline_keyboard: rows.map((r) => r.map(([text, data]) => ({ text, callback_data: data }))) });
export const AUD = { all: "Усім підключеним", game: "Учасникам гри" };
const names = (C, ids) => ids.map((id) => nameOf(C, id)).join(", ");

// Хто отримає: all — усі підключені (у режимі тесту — усі активні гравці: бот «пише» адмін), game — учасники гри g (c/y/b).
// nobot — ті, кому писати нікуди (лише для game: у «підключених» їх за означенням немає).
export function audience(C, kind, g) {
  const all = kind === "game" ? (g ? gameIds(g) : []) : C.data.players.filter((p) => (testOn(C) ? p.active !== false : !!C.tg.chats[p.id])).map((p) => p.id);
  const ids = [], nobot = [];
  for (const pid of all) (chatFor(C, pid) ? ids : nobot).push(pid);
  return { ids, nobot };
}
export const preview = (C, bc, nobot) =>
  `📣 Розсилка · ${AUD[bc.aud]}\n\n${bc.text}\n\nОтримають ${bc.ids.length}: ${names(C, bc.ids)}` + (nobot && nobot.length ? `\nБез бота (не отримають): ${names(C, nobot)}` : "");

// Кнопки «adm:…» і «bc:…» (лише організатор)
export function cb(X, ev, H) {
  const C = X.C, [a, b, c] = String(ev.data || "").split(":");
  const ans = (t) => { X.answer.text = t; };
  const edit = (text, kb) => X.edits.push({ chat: ev.chat, msg: ev.msg, text, kb: kb || null });
  if (!X.pid || X.pid !== C.S.org) return ans(fill(C.S.say.adminOnly, {}));
  const note = () => X.notes.push("розсилка");

  if (a === "adm") {
    if (b === "menu") return edit("⚙️ Адмін", adminKb());
    if (b === "poll") return H.start(X);
    if (b === "end") return H.end(X);
    if (b === "vote") return H.voteMenu(X, ev); // 🗳 опитування організатора (vote.js)
    if (b === "sum" || b === "sok" || b === "sx") return sum(X, ev, b, c, edit, ans, H);
    if (b === "bc") return edit("📣 Розсилка. Кому?", kbOf([[[AUD.all, "bc:all"], [AUD.game, "bc:game"]], [["Скасувати", "bc:x"]]]));
    if (b === "no") { // «Не зможе»: у грі (✅) і запрошені, що тримають місце (⏳ не відповів, 🕐 пізніше, 📵 без бота)
      const g = H.game(X);
      if (!X.P || !X.P.open || !g) return ans("Опитування зараз не йде");
      const list = () => {
        const inG = gameIds(g), rest = [];
        for (const pid of Object.keys(X.P.inv || {})) {
          const iv = X.P.inv[pid];
          if (inG.includes(pid) || !iv || iv.req) continue;
          if (iv.ans === "later") rest.push([pid, "🕐"]);
          else if (iv.ans == null) rest.push([pid, iv.nobot ? "📵" : "⏳"]);
        }
        return [...inG.map((pid) => [pid, "✅"]), ...rest];
      };
      let head = "Хто не зможе? Обери гравця:\n✅ у грі · ⏳ не відповів · 🕐 пізніше · 📵 без бота";
      if (c) {
        if (!list().some((x) => x[0] === c)) return ans("Уже неактуально");
        H.markNo(X, g, c);
        head = `✅ ${nameOf(C, c)} — відмічено. Ще когось?\n✅ у грі · ⏳ не відповів · 🕐 пізніше · 📵 без бота`;
      }
      const items = list();
      const rows = [];
      for (let i = 0; i < items.length; i += 2) rows.push(items.slice(i, i + 2).map(([id, ic]) => [ic + " " + nameOf(C, id), "adm:no:" + id]));
      rows.push([["← Назад", "adm:menu"]]);
      return edit(items.length ? head : "Нікого відмічати", kbOf(rows));
    }
    return;
  }

  // bc:all | bc:game | bc:ok:<id> | bc:x
  if (b === "x") { delete X.tg.bc; note(); return edit("Розсилку скасовано"); }
  if (b === "all" || b === "game") {
    if (b === "game") {
      const g = H.current(X);
      if (!audience(C, "game", g).ids.length) return ans(g ? "У грі нікого немає" : "Гри немає");
    }
    X.tg.bc = { step: "text", aud: b, at: X.now };
    note();
    return edit(`📣 Розсилка · ${AUD[b]}\nНадішли текст розсилки наступним повідомленням.\n/cancel — скасувати`, kbOf([[["Скасувати", "bc:x"]]]));
  }
  if (b === "ok") {
    const bc = X.tg.bc;
    if (!bc || bc.step !== "preview") return ans("Уже неактуально");
    if (bc.id !== c) return ans("Це застарілий перегляд — дивись останній");
    const ids = bc.ids.filter((pid) => chatFor(C, pid)); // хто встиг відключитись — вже без повідомлення
    // постійна клавіатура внизу — як у /start: ті, хто підключився до її появи, отримають її з розсилкою
    for (const pid of ids) H.toP(X, pid, bc.text, mainKb(pid === C.S.org, C), { bc: true });
    delete X.tg.bc; note();
    return edit(`📤 Розсилку надіслано: ${ids.length}\n${names(C, ids)}`);
  }
}

// 📊 Підсумки сезону: adm:sum (вибір сезону) | adm:sum:<сезон> (перегляд) | adm:sok:<id> (надіслати) | adm:sx (скасувати)
export const sumActive = (tg, now) => { const s = tg && tg.sum; return s && now - Date.parse(s.at) < BC_TTL ? s : null; };
function sum(X, ev, b, c, edit, ans, H) {
  const C = X.C, note = (t) => X.notes.push(t || "підсумки сезону");
  if (b === "sx") {
    if (X.tg.sum) { delete X.tg.sum; note(); }
    return edit("📊 Підсумки сезону — скасовано");
  }
  if (b === "sok") {
    const s = X.tg.sum;
    if (!s || s.id !== c) return ans("Уже неактуально");
    const ids = s.ids.filter((pid) => chatFor(C, pid)); // хто встиг відключитись — вже без повідомлення
    const t = summary.text(C, s.season);
    for (const pid of ids) H.toP(X, pid, t, mainKb(pid === C.S.org, C), { bc: true, sum: true, html: true });
    delete X.tg.sum; note(`підсумки сезону ${s.season} розіслано`);
    return edit(`📤 Підсумки сезону ${s.season} надіслано: ${ids.length}
${names(C, ids)}`);
  }
  const list = summary.seasons(C);
  if (!c) {
    if (!list.length) return ans("Ще немає зіграних ігор");
    const rows = [];
    for (let i = 0; i < list.length; i += 2) rows.push(list.slice(i, i + 2).map((y) => ["Сезон " + y, "adm:sum:" + y]));
    rows.push([["← Назад", "adm:menu"]]);
    return edit("📊 Підсумки сезону. Який сезон?", kbOf(rows));
  }
  if (!list.includes(c)) return ans("Уже неактуально");
  const { ids } = audience(C, "all");
  if (!ids.length) return ans("Нікому надсилати — ніхто не підключений");
  const id = C.now.getTime().toString(36); // кнопка «Надіслати» належить саме цьому перегляду
  X.tg.sum = { season: c, ids, id, at: X.now };
  note();
  X.edits.push({ chat: ev.chat, msg: ev.msg, text: summary.preview(C, c, ids), html: true,
    kb: kbOf([[["📤 Надіслати", "adm:sok:" + id], ["✖️ Скасувати", "adm:sx"]], [["← Інший сезон", "adm:sum"]]]) });
}

// Текст розсилки (наступне повідомлення адміна в кроці text/preview) → перегляд
export function text(X, ev, H) {
  const C = X.C, bc = X.tg.bc;
  const reply = (t, kb) => X.msgs.push({ chat: ev.chat, text: t, ...(kb ? { kb } : {}), ...(X.as ? { as: X.as } : {}) });
  if (!X.pid || X.pid !== C.S.org) return reply(fill(C.S.say.adminOnly, {}));
  if (!bc || (bc.step !== "text" && bc.step !== "preview")) return reply("Розсилка вже неактуальна. Почни знову: ⚙️ Адмін → 📣 Розсилка");
  const { ids, nobot } = audience(C, bc.aud, bc.aud === "game" ? H.current(X) : null);
  if (!ids.length) { delete X.tg.bc; return reply("Нікому надсилати — розсилку скасовано"); }
  const id = C.now.getTime().toString(36); // кнопка «Надіслати» належить саме цьому перегляду: новий текст робить старі кнопки неактуальними
  X.tg.bc = { step: "preview", aud: bc.aud, text: ev.text, ids, id, at: X.now };
  X.notes.push("розсилка");
  reply(preview(C, X.tg.bc, nobot), kbOf([[["📤 Надіслати", "bc:ok:" + id], ["Скасувати", "bc:x"]]]));
}

export function cancel(X, ev) {
  delete X.tg.bc;
  X.notes.push("розсилка");
  X.msgs.push({ chat: ev.chat, text: "Розсилку скасовано", ...(X.as ? { as: X.as } : {}) });
}
