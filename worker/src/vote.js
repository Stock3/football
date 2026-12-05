// 🗳 Опитування організатора: довільне питання з варіантами («Збираємось посидіти 27.12?»). Чиста логіка поверх poll.step
// (як admin.js і lion.js): X — внутрішній контекст кроку (tg.json пишеться одним комітом, повідомлення — лише після коміту),
// H — помічники опитування (toP, edit), щоб не було циклічного імпорту з poll.js.
//
// Створення (лише організатор): ⚙️ Адмін → «🗳 Опитування» (adm:vote) → tg.voteDraft:
//   q    — чекаємо питання (наступне звичайне повідомлення адміна; core.onMessage → подія vdtext);
//   opts — [Стандартні: ✅ Буду / ❌ Не буду / 🤔 Не знаю] (vd:std) або [Свої варіанти] (vd:own);
//   own  — чекаємо свої варіанти: кожен з нового рядка, 2–6, кожен ≤ 40 символів (інакше — пояснення й ще раз);
//   aud  — [Усі підключені] (vd:all) / [Обрати] (vd:sel);
//   sel  — перемикачі ⬜/☑️ Імʼя (vd:t:<pid>) + [Готово (N)] (vd:done; N = 0 — підказка замість переходу);
//   preview — питання, варіанти, «Отримають N: імена» → [📤 Надіслати] (vd:ok:<id>) / [✖️ Скасувати] (vd:x).
//   /cancel і «✖️ Скасувати» — на будь-якому кроці. Чернетка живе годину від останньої дії (core.voteDraftActive).
//   Чернетка окремо від tg.bc і poll.wait: звичайний текст забирає те, що почалось пізніше (core.onMessage).
// Опитування — tg.vote = {id, q, opts[], ids[], ans:{pid: індекс}, msg:{pid: message_id}, adm?: message_id, at, closedAt?}; одне за раз.
//   Кожному з ids — «🗳 <питання>» + кнопка на кожен варіант «vp:<id>:<i>». Голос можна змінювати, поки опитування відкрите:
//   повідомлення гравця стає «Твій вибір» + розклад з іменами + ті самі кнопки (вибір позначено) + [🔄 Оновити] («vp:<id>:r»).
//   Повідомлення інших гравців не оновлюються — лише своїм голосом або 🔄.
//   Організатору — одне «живе» повідомлення з розкладом і «Не відповіли» [🔄 Оновити «vp:<id>:a»] [🔒 Закрити «vp:<id>:c»],
//   його редагуємо на кожен голос. «🔒 Закрити» → підтвердження («vp:<id>:cy»).
//   Подія votemsg (index.js після розсилки): {id, sent:{pid: message_id}, failed:[pid], adm} — запамʼятати id повідомлень,
//   кому не дійшло — прибрати з ids (і сказати організатору).
// Закриття — кнопкою (з підтвердженням) або само через VOTE_DAYS днів (cron, поза тихими годинами): повідомлення гравців стають
//   підсумком без кнопок, кожному — одне нове «🗳 Опитування завершено: …» з розкладом; живе повідомлення організатора — підсумок
//   з «Не відповіли». Старі кнопки — «Опитування завершено». Закрите tg.vote прибирається через KEEP_DAYS днів або з новим опитуванням.
// callback_data — «vd:…» / «vp:…» без «|» (у режимі тесту друга частина через «|» — id гравця, як adm:/bc:/st:/lv:).
// Імена в розкладі — nameOf (імʼя, не players[].call).
import { fill, nameOf, chatFor, adminChat, inQuiet } from "./core.js";
import { audience } from "./admin.js";

export const STD = ["✅ Буду", "❌ Не буду", "🤔 Не знаю"];
export const Q_MAX = 300; // символів у питанні
export const OPT_MAX = 40; // символів у варіанті
export const OPT_MIN_N = 2, OPT_MAX_N = 6;
export const VOTE_DAYS = 7; // відкрите опитування закривається саме
export const KEEP_DAYS = 3; // закрите опитування ще стільки лежить у tg.json (старі кнопки відповідають «завершено»)
export const CLOSED = "Опитування завершено";

const kbOf = (rows) => ({ inline_keyboard: rows.map((r) => r.map(([text, data]) => ({ text, callback_data: data }))) });
const len = (s) => [...String(s)].length;
const byName = (C) => (a, b) => String(nameOf(C, a)).localeCompare(String(nameOf(C, b)), "uk") || (a < b ? -1 : a > b ? 1 : 0);
const names = (C, ids) => [...ids].sort(byName(C)).map((p) => nameOf(C, p)).join(", ");
const short = (q) => { const a = [...String(q).replace(/\s+/g, " ")]; return a.length > 40 ? a.slice(0, 39).join("") + "…" : a.join(""); };
const adminOnly = (X) => fill(X.C.S.say.adminOnly, {});
const note = (X, t) => X.notes.push(t);
const cancelKb = () => kbOf([[["✖️ Скасувати", "vd:x"]]]);

// ---------- вигляд ----------
// Розклад: кожен варіант у початковому порядку, «✅ Буду (5): Ден, Стас», порожній — «(0)»
export function breakdown(C, V) {
  return V.opts.map((o, i) => {
    const who = Object.keys(V.ans).filter((p) => V.ans[p] === i);
    return `${o} (${who.length})` + (who.length ? ": " + names(C, who) : "");
  }).join("\n");
}
const noAnswer = (V) => V.ids.filter((p) => V.ans[p] == null);
// Повідомлення гравця після голосу / 🔄 / закриття
export function playerText(C, V, pid) {
  const i = V.ans[pid];
  return `🗳 ${V.q}\n` + (i != null ? `Твій вибір: ${V.opts[i]}` : "Ти ще не відповів") + "\n\n" + breakdown(C, V) + (V.closedAt ? "\n\n🔒 Опитування завершено" : "");
}
// Живе повідомлення організатора: розклад і хто не відповів
export function adminText(C, V) {
  const no = noAnswer(V), n = V.ids.length - no.length;
  return `🗳 ${V.q}\n` + (V.closedAt ? "🔒 Опитування завершено · " : "") + `відповіли ${n} з ${V.ids.length}\n\n` + breakdown(C, V)
    + `\n\nНе відповіли (${no.length})` + (no.length ? ": " + names(C, no) : "");
}
export const finalText = (C, V) => `🗳 Опитування завершено: ${V.q}\n\n` + breakdown(C, V);
// Кнопки: бюлетень — по варіанту в рядку; після голосу — вибір позначено «• » і ще [🔄 Оновити]
export const ballotKb = (V) => kbOf(V.opts.map((o, i) => [[o, `vp:${V.id}:${i}`]]));
export const playerKb = (V, pid) => kbOf([...V.opts.map((o, i) => [[(V.ans[pid] === i ? "• " : "") + o, `vp:${V.id}:${i}`]]), [["🔄 Оновити", `vp:${V.id}:r`]]]);
export const adminKb = (V) => kbOf([[["🔄 Оновити", `vp:${V.id}:a`], ["🔒 Закрити", `vp:${V.id}:c`]]]);
const confirmKb = (V) => kbOf([[["🔒 Так, закрити", `vp:${V.id}:cy`], ["← Ні", `vp:${V.id}:a`]]]);

// Свої варіанти: рядок — варіант (пробіли згортаються, порожні рядки відкидаються); 2–6, кожен ≤ OPT_MAX символів, без повторів
export function parseOpts(text) {
  const opts = String(text || "").split(/\r?\n/).map((s) => s.replace(/\s+/g, " ").trim()).filter(Boolean);
  if (opts.length < OPT_MIN_N || opts.length > OPT_MAX_N) return { error: `Потрібно від ${OPT_MIN_N} до ${OPT_MAX_N} варіантів, а в тебе ${opts.length}.` };
  const long = opts.find((o) => len(o) > OPT_MAX);
  if (long) return { error: `Варіант «${short(long)}» задовгий: ${len(long)} символів, можна до ${OPT_MAX}.` };
  const dup = opts.find((o, i) => opts.findIndex((x) => x.toLowerCase() === o.toLowerCase()) !== i);
  if (dup) return { error: `Варіант «${dup}» повторюється.` };
  return { opts };
}
const OWN_HELP = `кожен з нового рядка, від ${OPT_MIN_N} до ${OPT_MAX_N}, кожен до ${OPT_MAX} символів`;

// Хто може отримати (і кого можна обрати): усі підключені; у режимі тесту — усі активні гравці (як розсилка «Усім підключеним»)
const candidates = (C) => audience(C, "all").ids.sort(byName(C));
const optsLine = (opts) => opts.join(" · ");
const audText = (D) => `🗳 ${D.q}\nВаріанти: ${optsLine(D.opts)}\n\nКому надіслати?`;
const audKb = () => kbOf([[["Усі підключені", "vd:all"], ["Обрати", "vd:sel"]], [["✖️ Скасувати", "vd:x"]]]);
function selView(C, D) {
  const sel = D.sel || [], rows = [];
  const btns = candidates(C).map((p) => [(sel.includes(p) ? "☑️ " : "⬜ ") + nameOf(C, p), "vd:t:" + p]);
  for (let i = 0; i < btns.length; i += 2) rows.push(btns.slice(i, i + 2));
  rows.push([[`Готово (${sel.length})`, "vd:done"], ["✖️ Скасувати", "vd:x"]]);
  return [`🗳 ${D.q}\n\nКому надіслати? Обери гравців (обрано ${sel.length}):`, kbOf(rows)];
}
const previewText = (C, D) => `🗳 Нове опитування\n\n${D.q}\n\nВаріанти:\n${D.opts.map((o) => "• " + o).join("\n")}\n\nОтримають ${D.ids.length}: ${names(C, D.ids)}`;

// ---------- створення ----------
// «🗳 Опитування» в меню адміна (вже перевірено, що це організатор): є відкрите — його результати з [Закрити], інакше — нова чернетка
export function menu(X, ev) {
  const C = X.C, V = X.tg.vote;
  const edit = (text, kb) => X.edits.push({ chat: ev.chat, msg: ev.msg, text, kb: kb || null });
  if (V && !V.closedAt) return edit(adminText(C, V), adminKb(V));
  X.tg.voteDraft = { step: "q", at: X.now };
  note(X, "чернетка опитування");
  edit("🗳 Нове опитування\nНапиши питання наступним повідомленням.\n/cancel — скасувати", cancelKb());
}

// Текст адміна на кроці q (питання) або own (свої варіанти)
export function text(X, ev) {
  const C = X.C, D = X.tg.voteDraft;
  const reply = (t, kb) => X.msgs.push({ chat: ev.chat, text: t, ...(kb ? { kb } : {}), ...(X.as ? { as: X.as } : {}) });
  if (!X.pid || X.pid !== C.S.org) return reply(adminOnly(X));
  if (!D || (D.step !== "q" && D.step !== "own")) return reply("Опитування вже неактуальне. Почни знову: ⚙️ Адмін → 🗳 Опитування");
  if (D.step === "q") {
    const q = String(ev.text || "").trim();
    if (!q) return reply("Напиши питання текстом", cancelKb());
    if (len(q) > Q_MAX) return reply(`Задовге питання: ${len(q)} символів, можна до ${Q_MAX}. Напиши коротше.\n/cancel — скасувати`, cancelKb());
    X.tg.voteDraft = { step: "opts", q, at: X.now };
    note(X, "чернетка опитування");
    return reply(`🗳 ${q}\n\nЯкі варіанти відповіді?`, kbOf([[["Стандартні: " + STD.join(" / "), "vd:std"]], [["✏️ Свої варіанти", "vd:own"]], [["✖️ Скасувати", "vd:x"]]]));
  }
  const r = parseOpts(ev.text);
  if (r.error) return reply(`${r.error}\nНадішли варіанти ще раз: ${OWN_HELP}.\n/cancel — скасувати`, cancelKb());
  X.tg.voteDraft = { step: "aud", q: D.q, opts: r.opts, at: X.now };
  note(X, "чернетка опитування");
  reply(audText(X.tg.voteDraft), audKb());
}

export function cancel(X, ev) {
  delete X.tg.voteDraft;
  note(X, "чернетка опитування");
  X.msgs.push({ chat: ev.chat, text: "Опитування скасовано", ...(X.as ? { as: X.as } : {}) });
}

// Кнопки чернетки «vd:…» (лише організатор)
export function draftCb(X, ev, H) {
  const C = X.C, [, b, c] = String(ev.data || "").split("|")[0].split(":");
  const ans = (t) => { X.answer.text = t; };
  const edit = (text, kb) => X.edits.push({ chat: ev.chat, msg: ev.msg, text, kb: kb || null });
  if (!X.pid || X.pid !== C.S.org) return ans(adminOnly(X));
  const D = X.tg.voteDraft;
  if (b === "x") { if (D) { delete X.tg.voteDraft; note(X, "чернетка опитування"); } return edit("Опитування скасовано"); }
  const stale = () => ans("Уже неактуально");
  if (!D) return stale();
  const set = (patch) => { X.tg.voteDraft = { ...D, ...patch, at: X.now }; note(X, "чернетка опитування"); return X.tg.voteDraft; };
  const preview = (ids) => {
    // кнопка «Надіслати» належить саме цьому перегляду; id стане id опитування — не такий, як у попереднього (закритого)
    let id = C.now.getTime().toString(36);
    while (X.tg.vote && X.tg.vote.id === id) id += "b";
    const P = set({ step: "preview", ids, id });
    delete P.sel;
    edit(previewText(C, P), kbOf([[["📤 Надіслати", "vd:ok:" + P.id], ["✖️ Скасувати", "vd:x"]]]));
  };

  if (b === "std" || b === "own") {
    if (D.step !== "opts" && D.step !== "own") return stale();
    if (b === "std") { const P = set({ step: "aud", opts: [...STD] }); return edit(audText(P), audKb()); }
    set({ step: "own" });
    return edit(`🗳 ${D.q}\n\nНадішли свої варіанти наступним повідомленням — ${OWN_HELP}.\n/cancel — скасувати`, cancelKb());
  }
  if (b === "all") {
    if (D.step !== "aud" && D.step !== "sel") return stale();
    const ids = candidates(C);
    if (!ids.length) return ans("Нікому надсилати — ніхто не підключений");
    return preview(ids);
  }
  if (b === "sel") {
    if (D.step !== "aud") return stale();
    return edit(...selView(C, set({ step: "sel", sel: [] })));
  }
  if (b === "t") {
    if (D.step !== "sel") return stale();
    if (!candidates(C).includes(c)) return ans("Цього гравця немає серед підключених");
    const sel = (D.sel || []).includes(c) ? D.sel.filter((p) => p !== c) : [...(D.sel || []), c];
    return edit(...selView(C, set({ sel })));
  }
  if (b === "done") {
    if (D.step !== "sel") return stale();
    const cand = candidates(C), ids = cand.filter((p) => (D.sel || []).includes(p));
    if (!ids.length) return ans("Обери хоча б одного гравця");
    return preview(ids);
  }
  if (b === "ok") {
    if (D.step !== "preview") return stale();
    if (D.id !== c) return ans("Це застарілий перегляд — дивись останній");
    const V0 = X.tg.vote;
    if (V0 && !V0.closedAt) return ans("Уже йде інше опитування — спершу закрий його");
    return start(X, ev, D, H);
  }
}

function start(X, ev, D, H) {
  const C = X.C, ids = D.ids.filter((p) => chatFor(C, p)); // хто встиг відключитись — уже без повідомлення
  delete X.tg.voteDraft;
  const edit = (text) => X.edits.push({ chat: ev.chat, msg: ev.msg, text, kb: null });
  if (!ids.length) { note(X, "чернетка опитування"); return edit("Нікому надсилати — опитування скасовано"); }
  const V = (X.tg.vote = { id: D.id, q: D.q, opts: D.opts, ids, ans: {}, msg: {}, at: X.now }); // закрите попереднє — геть
  for (const pid of ids) H.toP(X, pid, `🗳 ${V.q}`, ballotKb(V), { vt: V.id });
  const A = adminChat(C);
  if (A != null) X.msgs.push({ chat: A, text: adminText(C, V), kb: adminKb(V), admin: true, vadm: V.id });
  edit(`📤 Опитування надіслано: ${ids.length}\n${names(C, ids)}`);
  note(X, `опитування «${short(V.q)}»: старт`);
}

// ---------- голосування ----------
// Живе повідомлення організатора — оновити (якщо вже знаємо його id)
const liveAdmin = (X, V) => { const A = adminChat(X.C); if (V.adm != null && A != null) X.edits.push({ chat: A, msg: V.adm, text: adminText(X.C, V), kb: V.closedAt ? null : adminKb(V) }); };

// Кнопки «vp:<id>:<i>» (голос), «vp:<id>:r» (🔄 гравця), «vp:<id>:a|c|cy» (організатор: 🔄, закрити, підтвердити)
export function cb(X, ev, H) {
  const C = X.C, [, id, k] = String(ev.data || "").split("|")[0].split(":");
  const V = X.tg.vote, m = { chat: ev.chat, msg: ev.msg };
  const ans = (t) => { X.answer.text = t; };
  const here = (text, kb) => X.edits.push({ chat: ev.chat, msg: ev.msg, text, kb: kb || null });
  if (!X.pid) return ans("Я тебе ще не знаю 🙂 Натисни /start");
  if (!V || V.id !== id || V.closedAt) return ans(CLOSED);
  if (k === "a" || k === "c" || k === "cy") {
    if (X.pid !== C.S.org) return ans(adminOnly(X));
    if (k === "a") { here(adminText(C, V), adminKb(V)); return ans("Оновлено"); }
    if (k === "c") return here(adminText(C, V) + "\n\nЗакрити опитування? Кожен учасник отримає підсумок.", confirmKb(V));
    close(X, H);
    if (ev.msg !== V.adm) here(adminText(C, V)); // закривали з іншого повідомлення (меню адміна) — і його в підсумок
    return ans("🔒 Опитування закрито");
  }
  if (!V.ids.includes(X.pid)) return ans("Це опитування не для тебе");
  if (ev.msg != null && V.msg[X.pid] !== ev.msg) V.msg[X.pid] = ev.msg; // щоб при закритті відредагувати саме його
  if (k === "r") { H.edit(X, m, playerText(C, V, X.pid), playerKb(V, X.pid)); return ans("Оновлено"); }
  if (!/^\d+$/.test(k || "") || +k >= V.opts.length) return;
  const i = +k, changed = V.ans[X.pid] !== i;
  if (changed) { V.ans[X.pid] = i; note(X, `опитування «${short(V.q)}»: голос`); }
  H.edit(X, m, playerText(C, V, X.pid), playerKb(V, X.pid));
  if (changed) liveAdmin(X, V);
  ans("Записав: " + V.opts[i]);
}

// ---------- закриття ----------
function close(X, H, auto) {
  const C = X.C, V = X.tg.vote;
  V.closedAt = X.now;
  for (const pid of V.ids) {
    const mid = V.msg[pid], ch = chatFor(C, pid);
    if (mid != null && ch) X.edits.push({ chat: ch.id, msg: mid, text: playerText(C, V, pid), kb: null, pid });
  }
  for (const pid of V.ids) H.toP(X, pid, finalText(C, V));
  liveAdmin(X, V);
  if (auto) X.tail.push(`🗳 Опитування «${short(V.q)}» закрито: минуло ${VOTE_DAYS} днів`);
  note(X, `опитування «${short(V.q)}»: закрито`);
}

// cron (tick): відкрите старше VOTE_DAYS — закрити (поза тихими годинами: це розклад, а не реакція); закрите старше KEEP_DAYS — прибрати
export function maintain(X, H) {
  const V = X.tg.vote;
  if (!V) return;
  const now = X.C.now.getTime();
  if (V.closedAt) {
    if (now - Date.parse(V.closedAt) >= KEEP_DAYS * 864e5) { delete X.tg.vote; note(X, "опитування прибрано"); }
    return;
  }
  if (now - Date.parse(V.at) >= VOTE_DAYS * 864e5 && !inQuiet(X.C.T.time, X.C.S.remind.quiet)) close(X, H, true);
}

// Подія votemsg: id розісланих повідомлень; кому не дійшло — геть з опитування (організатору — хто саме)
export function delivered(X, ev) {
  const C = X.C, V = X.tg.vote;
  if (!V || V.id !== ev.id || V.closedAt) return;
  for (const [pid, mid] of Object.entries(ev.sent || {})) if (V.ids.includes(pid) && mid != null && V.msg[pid] == null) V.msg[pid] = mid;
  const fresh = ev.adm != null && V.adm == null;
  if (fresh) V.adm = ev.adm;
  const gone = (ev.failed || []).filter((p) => V.ids.includes(p) && V.ans[p] == null);
  if (gone.length) {
    V.ids = V.ids.filter((p) => !gone.includes(p));
    X.tail.push("⚠️ Опитування не дійшло: " + names(C, gone));
  }
  // хтось устиг проголосувати, поки ми не знали id живого повідомлення, або список змінився — оновити його
  if (gone.length || (fresh && Object.keys(V.ans).length)) liveAdmin(X, V);
  note(X, `опитування «${short(V.q)}»: розіслано`);
}
