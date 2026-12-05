// ✏️ Профіль гравця з Telegram Mini App (profile.html на сайті): чисті функції, без мережі (мережа — index.js, GET/POST /profile).
//
// 1. verifyInitData — перевірка Telegram WebApp initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app):
//    secret = HMAC_SHA256(ключ "WebAppData", TG_TOKEN); hash = hex(HMAC_SHA256(ключ secret, data_check_string)),
//    data_check_string — усі поля, крім hash, «ключ=значення» за абеткою через \n. Порівняння — crypto.subtle.verify (сталий час).
//    auth_date старший за 24 год — відмова. initData і токени ніколи не логуються.
// 2. pidOf — user.id → гравець через tg.json chats (привʼязаний приватний чат: id чату = id користувача).
// 3. sanitize — перевірка й очищення кожного поля; порожнє — поле прибирається; невідомі ключі ігноруються.
// 4. apply — записати лише редаговані поля одного гравця у свіжий data.json (решта полів і гравців — без змін).
export const MAX_AGE_S = 24 * 3600;
export const FIELDS = ["call", "num", "pos", "foot", "h", "bd", "quote", "phone"];
// Коди позицій — як POS в index.html (тест перевіряє, що списки збігаються з index.html і profile.html)
export const POS = ["gk", "lb", "rb", "cb", "cm", "dm", "am", "st", "lw", "rw"];
export const LIM = { call: 30, quote: 120, phone: 20 };

const enc = new TextEncoder();
const hexBytes = (h) => (/^[0-9a-f]{64}$/i.test(h) ? new Uint8Array(h.match(/../g).map((x) => parseInt(x, 16))) : null);
const hmacKey = (raw, usage) => crypto.subtle.importKey("raw", raw, { name: "HMAC", hash: "SHA-256" }, false, [usage]);

// → {ok:true, user, authDate} або {ok:false, reason} (reason — для тестів; користувачу — загальний текст)
export async function verifyInitData(initData, botToken, nowMs) {
  if (typeof initData !== "string" || !initData || initData.length > 8192) return { ok: false, reason: "empty" };
  if (!botToken) return { ok: false, reason: "no-token" };
  let params;
  try { params = new URLSearchParams(initData); } catch { return { ok: false, reason: "parse" }; }
  const hash = params.get("hash") || "", sig = hexBytes(hash);
  if (!sig) return { ok: false, reason: "hash" };
  const pairs = [];
  for (const [k, v] of params) if (k !== "hash") pairs.push(k + "=" + v);
  pairs.sort();
  const secret = await crypto.subtle.sign("HMAC", await hmacKey(enc.encode("WebAppData"), "sign"), enc.encode(botToken));
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret, "verify"), sig, enc.encode(pairs.join("\n")));
  if (!ok) return { ok: false, reason: "hash" };
  const authDate = Number(params.get("auth_date"));
  const now = Math.floor((nowMs ?? Date.now()) / 1000);
  if (!Number.isFinite(authDate) || authDate <= 0 || now - authDate > MAX_AGE_S || authDate - now > 300) return { ok: false, reason: "expired" };
  let user = null;
  try { user = JSON.parse(params.get("user") || "null"); } catch {}
  if (!user || typeof user !== "object" || !Number.isSafeInteger(user.id)) return { ok: false, reason: "user" };
  return { ok: true, user, authDate };
}

// Гравець, у якого бот привʼязаний до приватного чату цього користувача (і який є в data.json)
export function pidOf(tg, data, userId) {
  const chats = (tg && tg.chats) || {};
  const pid = Object.keys(chats).find((k) => chats[k] && chats[k].id === userId);
  return pid && ((data && data.players) || []).some((p) => p.id === pid) ? pid : null;
}

// Поточні значення для форми (лише редаговані поля)
export function fieldsOf(p) {
  const o = {};
  for (const k of FIELDS) if (p[k] != null && p[k] !== "" && !(Array.isArray(p[k]) && !p[k].length)) o[k] = Array.isArray(p[k]) ? [...p[k]] : p[k];
  return o;
}

const clean = (s) => s.replace(/[\u0000-\u001F\u007F\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
const len = (s) => [...s].length;
const same = (a, b) => (Array.isArray(a) || Array.isArray(b) ? JSON.stringify(a || []) === JSON.stringify(b || []) : String(a ?? "") === String(b ?? ""));
function validDate(s, today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.toISOString().slice(0, 10) === s && +m[1] >= 1900 && s <= today;
}

// body — те, що прислала форма; cur — поточний запис гравця; today — «YYYY-MM-DD» (Київ).
// → {set:{поле: значення}, del:[поля], errors:{поле: текст}}. Поле, якого немає в body, не змінюється.
// Значення, що збігається зі збереженим (напр. організатор колись вписав довшу цитату), лишається як є — без перевірки.
export function sanitize(body, cur, today) {
  const set = {}, del = [], errors = {};
  if (!body || typeof body !== "object" || Array.isArray(body)) return { set, del, errors: { _: "Некоректний запит" } };
  cur = cur || {};
  for (const k of FIELDS) {
    if (!(k in body)) continue;
    let v = body[k];
    if (v == null) v = "";
    if (k === "pos") {
      if (typeof v === "string") v = v ? [v] : [];
      if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) { errors.pos = "Некоректні позиції"; continue; }
      v = [...new Set(v.map((x) => x.trim()).filter(Boolean))];
      if (same(v, cur.pos)) continue;
      if (v.some((x) => !POS.includes(x))) errors.pos = "Невідома позиція";
      else if (v.length > 2) errors.pos = "Не більше двох позицій";
      else if (v.length) set.pos = v; else del.push("pos");
      continue;
    }
    if (typeof v === "number" && (k === "num" || k === "h")) v = String(v);
    if (typeof v !== "string") { errors[k] = "Некоректне значення"; continue; }
    v = clean(v);
    if (v && same(v, cur[k])) continue;
    if (!v) { if (cur[k] != null) del.push(k); continue; }
    if (k === "call") { if (len(v) > LIM.call) errors.call = `Не більше ${LIM.call} символів`; else set.call = v; }
    else if (k === "quote") { if (len(v) > LIM.quote) errors.quote = `Не більше ${LIM.quote} символів`; else set.quote = v; }
    else if (k === "num") { if (/^\d{1,2}$/.test(v)) set.num = +v; else errors.num = "Ціле число від 0 до 99"; }
    else if (k === "h") { if (/^\d{3}$/.test(v) && +v >= 120 && +v <= 230) set.h = +v; else errors.h = "Від 120 до 230 см"; }
    else if (k === "foot") { if (v === "l" || v === "r") set.foot = v; else errors.foot = "Ліва або права"; }
    else if (k === "bd") { if (validDate(v, today)) set.bd = v; else errors.bd = "Перевір дату народження"; }
    else if (k === "phone") { if (len(v) <= LIM.phone && /^\+?[\d ]+$/.test(v) && /\d/.test(v)) set.phone = v; else errors.phone = "Лише цифри, пробіли й + на початку, до 20 символів"; }
  }
  return { set, del, errors };
}

// Новий data.json: у гравця pid змінено лише set/del (інші поля, порядок ключів, інші гравці й ігри — як були).
// null — гравця немає.
export function apply(data, pid, r) {
  const D = JSON.parse(JSON.stringify(data));
  const p = (D.players || []).find((x) => x.id === pid);
  if (!p) return null;
  for (const k of r.del) delete p[k];
  for (const [k, v] of Object.entries(r.set)) p[k] = v;
  return D;
}
