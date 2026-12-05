// 📊 Підсумки сезону — текст повідомлення (чисто). Розрахунок — ST.seasonSummary (спільний блок /*ST*/ з index.html),
// досягнення — блок ACH (передається аргументом, щоб блоки лишались самодостатніми).
// Надсилає лише організатор з меню адміна (admin.js: adm:sum…). Сезон — календарний рік дат ігор, але в текстах — лише «сезон».
// Повідомлення — HTML (усе динамічне через hesc), імена — nameOf (не call), рівні — усі, після трьох — «+N».
import { ST } from "./st.js";
import { ACH } from "./ach.js";
import { hesc, nameOf } from "./core.js";

const plural = (n, f) => { const a = n % 10, b = n % 100; return f[a === 1 && b !== 11 ? 0 : a >= 2 && a <= 4 && (b < 10 || b >= 20) ? 1 : 2]; };
const GOALS = ["гол", "голи", "голів"];
const B = (s) => `<b>${s}</b>`;
const dm = (d) => `${String(d).slice(8, 10)}.${String(d).slice(5, 7)}`;
const MEDAL = ["🥇", "🥈", "🥉"];
export const MAX = 4096; // межа Telegram на повідомлення

// сезони з зіграними іграми, від найновішого
export const seasons = (C) => ST.years(C.data.games.filter(ST.played)).reverse();
// сезон ще не завершено: рік сезону — поточний (за Києвом) або пізніший
export const unfinished = (C, season) => String(season) >= C.T.date.slice(0, 4);

// імена за абеткою (екрановані); понад три — «+N»
function names(C, ids) {
  const n = ids.map((id) => nameOf(C, id)).sort((a, b) => a.localeCompare(b, "uk")).map(hesc);
  return n.length > 3 ? n.slice(0, 3).join(", ") + ` +${n.length - 3}` : n.join(", ");
}
const more = (list, f) => list.slice(0, 3).map(f).join(", ") + (list.length > 3 ? ` +${list.length - 3}` : "");
// місця 1–3: «🥇 Ден — 40»; val — значення групи
const places = (C, groups, val) => groups.map((g) => `${MEDAL[g.place - 1]} ${names(C, g.items.map((x) => x.id))} — ${val(g.items)}`);
const pct = (v) => Math.round(v * 100) + "%";

export function text(C, season) {
  const o = ST.seasonSummary(C.data.games, C.data.players, String(season), ACH);
  const L = [`📊 ${B("Підсумки сезону " + hesc(season))}`, ""];
  if (!o.n) return [...L, "У цьому сезоні ще немає зіграних ігор"].join("\n");
  const block = (lines) => { if (lines.length) L.push(...lines, ""); };
  const score = (x) => `${dm(x.date)} · ${B(x.sy + ":" + x.sb)}`;

  block([
    `📅 Ігор зіграно: ${B(o.n)}`,
    `⚽ Голів: ${B(o.goals)} · ${B(o.avg.toFixed(1).replace(".", ","))} за гру`,
    `🟡 vs 🔵 — перемоги ${B(o.yw)} : ${B(o.bw)} · нічиїх ${B(o.dr)}`,
    `⚽ Голи 🟡 ${B(o.gy)} : ${B(o.gb)} 🔵`,
  ]);
  block([
    ...(o.top.length && o.top[0].t > 0 ? [`🔥 Найрезультативніша гра: ${more(o.top, score)} (${o.top[0].t} ${plural(o.top[0].t, GOALS)})`] : []),
    ...(o.rout.length ? [`💥 Найбільший розгром: ${more(o.rout, score)} (різниця ${o.rout[0].m})`] : []),
  ]);
  const top = (head, groups, val) => (groups.length ? [head, ...places(C, groups, val)] : []);
  block(top(`👟 ${B("Найбільше ігор")}`, o.games, (it) => it[0].v));
  block(top(`🏆 ${B("Найкращий % перемог")} <i>(від ${o.mg} ${plural(o.mg, ["гри", "ігор", "ігор"])})</i>`, o.pct,
    (it) => pct(it[0].v) + (it.length === 1 ? ` (${it[0].w}/${it[0].g})` : "")));
  block([
    ...top(`📈 ${B("Лідери Elo на кінець сезону")}`, o.elo, (it) => it[0].v),
    ...(o.gain.length ? [`🚀 Найбільший приріст Elo: ${names(C, o.gain.map((x) => x.id))} ${B("+" + o.gain[0].v)}`] : []),
  ]);
  block(top(`🦁 ${B("Найбільше левів")}`, o.lions, (it) => it[0].v));
  block(top(`🏅 ${B("Найбільше досягнень за сезон")}`, o.ach, (it) => it[0].v));
  block([
    ...(o.streak.length ? [`📏 Найдовша серія перемог: ${B(o.streak[0].v)} — ` +
      more(o.streak.slice().sort((a, b) => nameOf(C, a.id).localeCompare(nameOf(C, b.id), "uk")), (x) => `${hesc(nameOf(C, x.id))} (${dm(x.from)}–${dm(x.to)})`)] : []),
    ...(o.pair.length ? [`🤝 Найкраща пара <i>(від ${o.pairMin} ігор разом)</i>: ` +
      more(o.pair, (q) => `${[nameOf(C, q.a), nameOf(C, q.b)].sort((a, b) => a.localeCompare(b, "uk")).map(hesc).join(" і ")} — ${q.w}/${q.g} (${pct(q.v)})`)] : []),
  ]);
  block([
    ...(o.novices.length ? [`🌱 Новачки сезону: ${o.novices.map((id) => nameOf(C, id)).sort((a, b) => a.localeCompare(b, "uk")).map(hesc).join(", ")}`] : []),
    `👥 Різних гравців за сезон: ${B(o.players)}`,
  ]);
  return L.join("\n").trim();
}

// Перегляд для організатора: текст так, як його побачать гравці, + позначка незавершеного сезону й отримувачі
export function preview(C, season, ids) {
  const head = text(C, season), mark = unfinished(C, season) ? "<i>(сезон ще не завершено)</i>\n" : "";
  const who = ids.map((id) => nameOf(C, id)).map(hesc).join(", ");
  const full = `${head}\n\n— — —\n${mark}Отримають ${ids.length}: ${who}`;
  return full.length <= MAX ? full : `${head}\n\n— — —\n${mark}Отримають ${ids.length}`;
}
