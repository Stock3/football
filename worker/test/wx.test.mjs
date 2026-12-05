// Погода (блок WX з index.html → src/wx.js, core.weatherReply): моделі, ансамбль, картка гри, таблиця 15–23.
// Фікстури fixtures/om-det.json і om-ens.json — справжні відповіді Open-Meteo на 7.12.2026 (Чернівці).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as core from "../src/core.js";
import { WX } from "../src/wx.js";

const dir = path.dirname(fileURLToPath(import.meta.url));
const HTML = fs.readFileSync(path.join(dir, "..", "..", "index.html"), "utf8");
const DEF = core.parseDef(HTML);
const DET = JSON.parse(fs.readFileSync(path.join(dir, "fixtures", "om-det.json"), "utf8"));
const ENS = JSON.parse(fs.readFileSync(path.join(dir, "fixtures", "om-ens.json"), "utf8"));
const D = "2026-12-11";
const NOW = new Date("2026-12-10T17:05:00Z"); // четвер, 19:05 у Києві

// ширина рядка на екрані телефона: емодзі — 2 клітинки, селектор варіанта U+FE0F — 0
const BMP2 = new Set([0x2600, 0x2601, 0x26c5, 0x26c8, 0x26a0, 0x2705, 0x2754]);
const width = (s) => [...s].reduce((n, ch) => { const c = ch.codePointAt(0); return n + (c === 0xfe0f ? 0 : c >= 0x1f000 || BMP2.has(c) ? 2 : 1); }, 0);

// синтетичні відповіді: базово кожна година дати й попереднього дня — суха хмарна (5°, відч. 2°, 3 м/с, пориви 6, 10 %)
const MID = { icon: "icon_eu", ecmwf: "ecmwf_ifs", ukmo: "ukmo_global_deterministic_10km", gfs: "gfs_seamless" };
const V = { t: "temperature_2m", app: "apparent_temperature", mm: "precipitation", snow: "snowfall", code: "weather_code", wind: "wind_speed_10m", gust: "wind_gusts_10m", pp: "precipitation_probability" };
function times(date = D) {
  const prev = new Date(Date.parse(date + "T00:00:00Z") - 864e5).toISOString().slice(0, 10), out = [];
  for (const d of [prev, date]) for (let i = 0; i < 24; i++) out.push(d + "T" + String(i).padStart(2, "0") + ":00");
  return out;
}
// f(model, hour, day) → поля, що відрізняються від бази ({t, mm, snow, …}; null — немає даних)
function det(f = () => ({}), date = D) {
  const time = times(date), h = { time };
  for (const [m, id] of Object.entries(MID)) for (const [k, name] of Object.entries(V)) {
    h[name + "_" + id] = time.map((x) => {
      const base = { t: 5, app: 2, mm: 0, snow: 0, code: 3, wind: 3, gust: 6, pp: 10 };
      const o = { ...base, ...f(m, +x.slice(11, 13), x.slice(0, 10)) };
      return o.t === null ? null : o[k];
    });
  }
  return { hourly: h };
}
// ансамбль з 10 членів (контрольний + 9): wet(hour) — скільки з них з опадами ≥ 0,1 мм; null — немає даних
function ens(wet = () => 0, date = D) {
  const time = times(date), h = { time };
  for (let j = 0; j < 10; j++) {
    const k = j ? "precipitation_member" + String(j).padStart(2, "0") + "_icon_seamless_eps" : "precipitation_icon_seamless_eps";
    h[k] = time.map((x) => { const n = x.slice(0, 10) === date ? wet(+x.slice(11, 13)) : 0; return n === null ? null : j < n ? 0.3 : 0.05; });
  }
  return { hourly: h };
}
const B = (f, e, time = "21:00", date = D) => WX.build(det(f, date), e === undefined ? ens() : e, date, time);
const ctx = (city = "Чернівці", time = "21:00") => core.context({ data: { v: 1, settings: { city, time }, players: [], games: [] }, DEF, tg: { chats: {} }, now: NOW, site: "" });

test("погода: запити — моделі ICON-EU, ECMWF HRES, UKMO + запасна GFS; ансамблі ICON і ECMWF; усі змінні", () => {
  const u = WX.urls({ lat: 48.29, lon: 25.94 });
  assert.match(u.det, /^https:\/\/api\.open-meteo\.com\/v1\/forecast\?latitude=48\.29&longitude=25\.94&/);
  assert.match(u.det, /models=icon_eu,ecmwf_ifs,ukmo_global_deterministic_10km,gfs_seamless/);
  for (const v of ["temperature_2m", "apparent_temperature", "precipitation", "rain", "snowfall", "weather_code", "wind_speed_10m", "wind_gusts_10m", "precipitation_probability"]) assert.ok(u.det.includes(v), v);
  assert.match(u.det, /wind_speed_unit=ms/);
  assert.match(u.ens, /^https:\/\/ensemble-api\.open-meteo\.com\/v1\/ensemble\?.*models=icon_seamless_eps,ecmwf_ifs025_ensemble&hourly=precipitation/);
  assert.match(WX.urls({ lat: 1, lon: 2 }, { det: "http://x", ens: "http://y" }).ens, /^http:\/\/y\/v1\/ensemble/);
});

test("погода: справжня фікстура — 9 годин 15–23, медіана 3 високоточних моделей, % з ансамблю", () => {
  const r = WX.build(DET, ENS, "2026-12-07", "21:00");
  assert.deepEqual(r.rows.map((x) => x.hour), [15, 16, 17, 18, 19, 20, 21, 22, 23]);
  assert.deepEqual(r.used, ["ICON-EU", "ECMWF", "UKMO"], "три основні є — GFS не потрібна");
  assert.ok(r.ens && r.rows.every((x) => x.ens));
  // % о 21:00, порахований з сирих членів ансамблю
  const h = ENS.hourly, i = h.time.indexOf("2026-12-07T21:00");
  const vals = Object.keys(h).filter((k) => k.startsWith("precipitation")).map((k) => h[k][i]).filter((v) => v != null);
  assert.equal(r.rows[6].pp, Math.round(vals.filter((v) => v >= 0.1).length * 100 / vals.length));
  // температура о 21:00: −0,8 / −0,2 / −0,6 → −0,6 (GFS −0,4 не враховано)
  assert.equal(r.rows[6].t, -0.6);
  assert.deepEqual(WX.card(r), ["🕘 Гра 21:00–22:30 ☁️", "🌡 −1°, відчувається −5°", "✅ На гру сухо · " + r.game.pp + "%", "💨 4 м/с, пориви до 8"]);
});

test("погода: ансамбль недоступний — ймовірність з моделей (медіана), відповідь усе одно є", () => {
  const r = WX.build(DET, null, "2026-12-07", "21:00");
  assert.equal(r.ens, false);
  assert.equal(r.rows[3].pp, 6, "18:00: ICON 10, ECMWF 1, UKMO 6 → 6");
  const t = core.weatherReply(ctx(), DET, "2026-12-07", null);
  assert.match(t, /<pre>/);
  // ансамбль без даних на годину (null у всіх членів) — теж з моделей
  assert.equal(B(() => ({ pp: 40 }), ens(() => null)).rows[0].pp, 40);
  assert.equal(B(() => ({}), ens((h) => (h === 21 ? 7 : 0))).rows[6].pp, 70);
});

test("погода: медіана з доступних моделей; основної бракує — до трьох доповнює GFS", () => {
  const at21 = (o) => (m, h) => (h === 21 ? o[m] || {} : {});
  // ICON без даних → ECMWF 4°, UKMO 8°, GFS 30° → 8° (медіана, не середнє)
  let r = B(at21({ icon: { t: null }, ecmwf: { t: 4 }, ukmo: { t: 8 }, gfs: { t: 30 } }));
  assert.equal(r.rows[6].t, 8);
  assert.deepEqual(r.rows[6].used, ["ECMWF", "UKMO", "GFS"]);
  assert.deepEqual(r.used, ["ICON-EU", "ECMWF", "UKMO", "GFS"], "у підвалі — усі, що дали хоч одну годину");
  // ICON і GFS без даних → медіана двох: (4 + 8) / 2
  r = B(at21({ icon: { t: null }, gfs: { t: null }, ecmwf: { t: 4 }, ukmo: { t: 8 } }));
  assert.equal(r.rows[6].t, 6);
  // усі основні є — GFS ігнорується, навіть з викидом
  r = B(at21({ icon: { t: 4 }, ecmwf: { t: 5 }, ukmo: { t: 6 }, gfs: { t: 40 } }));
  assert.equal(r.rows[6].t, 5);
  assert.deepEqual(r.used, ["ICON-EU", "ECMWF", "UKMO"]);
  // за горизонтом ICON-EU і UKMO (далекі дні) — ECMWF і GFS
  r = B((m) => (m === "icon" || m === "ukmo" ? { t: null } : {}));
  assert.deepEqual(r.used, ["ECMWF", "GFS"]);
  assert.equal(r.rows.length, 9);
  // ймовірність без ансамблю — медіана наявних; модель без ймовірності не заважає
  r = B(at21({ icon: { pp: null }, ecmwf: { pp: 40 }, ukmo: { pp: 60 } }), null);
  assert.equal(r.rows[6].pp, 50);
});

test("погода: сніг окремо від дощу (snowfall > 0 → сніг), іконки за weather_code", () => {
  const wet = (o) => (m, h) => (h >= 21 && h <= 22 ? { mm: 0.4, code: 61, ...o } : {});
  let r = B(wet({ snow: 0.3, t: 0, code: 71 }), ens(() => 4));
  assert.equal(r.game.kind, "snow");
  assert.equal(r.verdict, "snow");
  assert.equal(WX.verdictLine(r), "🌨 Сніг на гру: 0,8 мм · 40%");
  assert.equal(r.rows[6].icon, "🌨");
  r = B(wet({}), ens(() => 6));
  assert.equal(r.verdict, "rain");
  assert.equal(WX.verdictLine(r), "🌧 Дощ на гру: 0,8 мм · 60%");
  assert.equal(r.rows[6].icon, "🌧");
  // опади є, а код «хмарно» — іконка за опадами; код дощу, а медіана сухо — без дощової іконки
  assert.equal(B(wet({ code: 3 })).rows[6].icon, "🌧");
  assert.equal(B((m, h) => (h === 16 ? { code: 61, mm: m === "icon" ? 0.5 : 0 } : {})).rows[1].icon, "☁️");
  const codes = { 0: "☀️", 1: "🌤", 2: "⛅", 3: "☁️", 45: "🌫", 51: "🌦", 63: "🌧", 81: "🌧", 73: "🌨", 95: "⛈" };
  for (const [c, e] of Object.entries(codes)) assert.equal(WX.icon(+c), e, "код " + c);
  // мряка: код 51–57 з опадами — 🌦
  assert.equal(B(wet({ code: 53 })).rows[6].icon, "🌦");
});

test("погода: вердикти вікна гри — сухо, дощ, сніг, можливі опади; вікно = час гри … +90 хв", () => {
  let r = B();
  assert.equal(WX.verdictLine(r), "✅ На гру сухо · 0%");
  assert.equal(r.time + "–" + r.end, "21:00–22:30");
  // дощ лише о 23:00 — після гри, на гру сухо
  r = B((m, h) => (h === 23 ? { mm: 2, code: 63 } : {}));
  assert.equal(r.verdict, "dry");
  // сухо за моделями, але ансамбль ≥ 50 % — «можливий»
  r = B(() => ({}), ens((h) => (h === 22 ? 6 : 1)));
  assert.equal(WX.verdictLine(r), "🌦 Можливий дощ на гру · 60%");
  r = B(() => ({ t: -2 }), ens(() => 5));
  assert.equal(WX.verdictLine(r), "🌨 Можливий сніг на гру · 50%");
  // гра о 19:30 → вікно 19:30–21:00: години 19 і 20
  r = B((m, h) => (h === 20 ? { mm: 1, code: 63 } : h === 21 ? { mm: 5, code: 63 } : {}), ens(), "19:30");
  assert.equal(r.time + "–" + r.end, "19:30–21:00");
  assert.equal(WX.verdictLine(r), "🌧 Дощ на гру: 1,0 мм · 0%");
  assert.equal(WX.card(r)[0], "🕖 Гра 19:30–21:00 🌧");
  // картка: температура й відчуття — медіана годин вікна, вітер — медіана, пориви — максимум
  r = B((m, h) => (h === 21 ? { t: 2, app: -3, wind: 6, gust: 9 } : h === 22 ? { t: 1, app: -4, wind: 5, gust: 11 } : {}));
  assert.deepEqual(WX.card(r).slice(1), ["🌡 +2°, відчувається −4°", "✅ На гру сухо · 0%", "💨 6 м/с, пориви до 11"]);
  // година гри поза прогнозом — картка без значень, таблиця є
  r = B((m, h) => (h >= 21 ? { t: null } : {}));
  assert.deepEqual(WX.card(r), ["🕘 Гра 21:00–22:30", "Прогнозу на час гри ще немає"]);
  assert.equal(r.rows.length, 6);
});

test("погода: «⚠️ Може бути слизько» — опади у вікні чи за 6 год і ≤ +1°, або сніг за 12 год і ≤ 0°", () => {
  const slip = (f) => B(f).slippery;
  const t0 = (t) => (h) => (h === 21 ? { t } : {});
  const rainAt = (hr, t) => (m, h) => ({ ...(h === hr ? { mm: 0.5, code: 61 } : {}), ...t0(t)(h) });
  assert.equal(slip(rainAt(15, 1)), true, "дощ за 6 год, +1° на початок гри");
  assert.equal(slip(rainAt(15, 2)), false, "+2° — не слизько");
  assert.equal(slip(rainAt(14, 0)), false, "дощ за 7 год — поза вікном");
  assert.equal(slip(rainAt(22, 1)), true, "дощ під час гри");
  assert.equal(slip(rainAt(23, -1)), false, "після гри не рахується");
  const snowAt = (hr, t) => (m, h) => ({ ...(h === hr ? { snow: 0.2, mm: 0.05 } : {}), ...t0(t)(h) });
  assert.equal(slip(snowAt(10, 0)), true, "сніг за 11 год, 0°");
  assert.equal(slip(snowAt(8, 0)), false, "сніг за 13 год");
  assert.equal(slip(snowAt(10, 1)), false, "сніг, але +1° — тане");
  // сніг учора ввечері для ранньої гри — ключі часу з попереднього дня
  assert.equal(B((m, h, d) => (d !== D && h === 23 ? { snow: 0.5, mm: 0.6 } : h === 9 ? { t: -1 } : {}), ens(), "09:00").slippery, true);
  const r = B(rainAt(20, 0));
  assert.equal(WX.card(r).at(-1), "⚠️ Може бути слизько");
});

test("погода: ⚠️ лише коли моделі розходяться понад ансамбль — одна суха, інша ≥ 1 мм", () => {
  const flag = (a) => B((m, h) => (h === 16 ? { mm: a[["icon", "ecmwf", "ukmo"].indexOf(m)] ?? 0 } : {})).rows[1].warn;
  assert.equal(flag([0, 0, 1.2]), true);
  assert.equal(flag([0, 0, 0.8]), false, "розкид менше 1 мм — ансамблю досить");
  assert.equal(flag([0.3, 0.5, 1.4]), false, "усі мокрі");
  assert.equal(flag([0.05, 2, 2]), true, "сліди — це сухо");
  const t = core.weatherReply(ctx(), det((m, h) => (h === 16 && m === "ukmo" ? { mm: 3 } : {})), D, ens());
  assert.ok(t.endsWith("\n" + WX.LEGEND));
  assert.match(t, /\n16 +\+5° +\(\+2\) +0,0 +0% +3 ☁️ ⚠️\n/);
  assert.ok(!core.weatherReply(ctx(), det(), D, ens()).includes("⚠️"), "без ⚠️ — без легенди");
});

test("погода: відповідь бота — шапка, картка, <pre> 15–23 з шапкою колонок, підвал; рядки ≤ 32", () => {
  const f = (m, h) => (h >= 20 && h <= 22 ? { t: 1, app: -3, mm: 0.2, snow: 0.2, code: 71, wind: 6, gust: 11 } : h === 23 ? { t: -12, app: -19, wind: 12, gust: 20 } : {});
  const t = core.weatherReply(ctx(), det(f), D, ens(() => 4));
  const pre = t.match(/<pre>([\s\S]*)<\/pre>/)[1].split("\n"), out = t.replace(/<pre>[\s\S]*<\/pre>\n/, "").split("\n");
  assert.deepEqual(out, ["🌦 Погода · пт, 11.12 · Чернівці", "🕘 Гра 21:00–22:30 🌨", "🌡 +1°, відчувається −3°", "🌨 Сніг на гру: 0,4 мм · 40%",
    "💨 6 м/с, пориви до 11", "⚠️ Може бути слизько", "Оновлено 19:05 · ICON-EU, ECMWF, UKMO"]);
  assert.equal(pre[0], "год   ° відч.   мм ймов м/с");
  assert.equal(pre.length, 10);
  assert.equal(pre[7], "21  +1°  (−3)  0,2  40%   6 🌨");
  assert.equal(pre[9], "23 −12° (−19)  0,0  40%  12 ☁️");
  assert.ok(pre.slice(1).every((l, i) => l.startsWith(String(15 + i))));
  /* числові колонки — однакової ширини 27 у шапці й рядках (без емодзі), іконка — після них */
  const widths = new Set([pre[0], ...pre.slice(1).map((l) => l.slice(0, 27))].map(width));
  assert.deepEqual([...widths], [27], "таблиця вирівняна");
  assert.ok(pre.slice(1).every((l) => !/\p{Extended_Pictographic}/u.test(l.slice(0, 27)) && l[27] === " "), "іконка в кінці рядка");
  for (const l of out.slice(0, -1)) assert.ok(width(l) <= 32, l + " — " + width(l));
});

test("погода: HTML екранується; без даних — ввічливі відповіді", () => {
  const t = core.weatherReply(ctx("A<B&C"), det(), D, null);
  assert.equal(t.split("\n")[0], "🌦 Погода · пт, 11.12 · A&lt;B&amp;C");
  assert.match(core.weatherReply(ctx(), null, D, ens()), /недоступний/);
  assert.match(core.weatherReply(ctx(), det(() => ({}), "2026-12-18"), D, null), /Прогнозу на цю дату ще немає/);
  // без дати — найближча пʼятниця (11.12)
  assert.match(core.weatherReply(ctx(), det(), null, null), /^🌦 Погода · пт, 11\.12/);
});

test("погода: один рядок для картки запланованої гри на сайті", () => {
  assert.equal(WX.line(B()), "☁️ +5° · 0% · 3 м/с о 21:00");
  const r = B((m, h) => (h === 21 || h === 22 ? { mm: 0.6, code: 63, t: 1 } : {}), ens(() => 9));
  assert.equal(WX.line(r), "🌧 +1° · 1,2 мм · 90% · 3 м/с о 21:00 · слизько ⚠️");
});
