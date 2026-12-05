// Elo (спільний блок ST в index.html → src/st.js): формула, порядок ігор, гості, рейтинг за період.
// Усі очікувані числа пораховані вручну (K = 24, E = 1/(1+10^((Rсуп−Rком)/400)), G за різницею мʼячів).
import test from "node:test";
import assert from "node:assert/strict";
import { ST } from "../src/st.js";

const g = (id, date, y, b, sy, sb, extra) => ({ id, date, y, b, gy: 0, gb: 0, ...(sy != null ? { sy, sb } : {}), ...extra });
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 1e-3, `${msg || ""} ${a} ≈ ${b}`);

test("множник різниці мʼячів G: 0–1 → 1, 2 → 1.5, 3+ → (11+різниця)/8", () => {
  assert.equal(ST.eloG(0), 1);
  assert.equal(ST.eloG(1), 1);
  assert.equal(ST.eloG(-1), 1);
  assert.equal(ST.eloG(2), 1.5);
  assert.equal(ST.eloG(3), 1.75);
  assert.equal(ST.eloG(-5), 2);
  assert.equal(ST.eloExp(1000, 1000), 0.5);
});

test("перемога 1:0 рівних команд: +12 / −12; нічия рівних — 0", () => {
  const E = ST.elo([g("g1", "2026-01-02", ["p1", "p2"], ["p3", "p4"], 1, 0)]);
  assert.equal(E.r.p1, 1012); // 24·1·(1−0.5)
  assert.equal(E.r.p2, 1012);
  assert.equal(E.r.p3, 988);
  assert.deepEqual(E.h.p1, [{ date: "2026-01-02", gid: "g1", rating: 1012, delta: 12 }]);
  const D = ST.elo([g("g1", "2026-01-02", ["p1"], ["p2"], 2, 2)]);
  assert.equal(D.r.p1, 1000);
  assert.equal(D.r.p2, 1000);
});

test("поразка з різницею 3: −21 (G = 1.75); різниця 2: ±18; різниця 5: ±24", () => {
  assert.equal(ST.elo([g("g1", "2026-01-02", ["p1"], ["p2"], 0, 3)]).r.p1, 979);
  assert.equal(ST.elo([g("g1", "2026-01-02", ["p1"], ["p2"], 4, 2)]).r.p1, 1018);
  assert.equal(ST.elo([g("g1", "2026-01-02", ["p1"], ["p2"], 1, 6)]).r.p2, 1024);
});

test("нічия нерівних: сильніша команда втрачає, слабша отримує", () => {
  // після g1: p1 = 1012, p2 = 988. g2 — нічия: E(p1) = 1/(1+10^(−24/400)) = 0.534484 → Δ = 24·(0.5−0.534484) = −0.827615
  const E = ST.elo([g("g1", "2026-01-02", ["p1"], ["p2"], 1, 0), g("g2", "2026-01-09", ["p1"], ["p2"], 3, 3)]);
  near(E.r.p1, 1012 - 0.827615);
  near(E.r.p2, 988 + 0.827615);
  near(E.h.p1[1].delta, -0.827615, "delta в історії");
});

test("гості — середній рейтинг справжніх гравців гри; гостям рейтинг не ведеться", () => {
  // g1: p1,p2 = 1012; p3,p4 = 988. g2: жовті = p1 + 1 гість, сині = p3, p4.
  // середнє справжніх = (1012+988+988)/3 = 996 → жовті (1012+996)/2 = 1004, сині 988;
  // E = 1/(1+10^(−16/400)) = 0.523010 → жовті 1:0: Δ = 24·0.476990 = 11.44777
  const E = ST.elo([
    g("g1", "2026-01-02", ["p1", "p2"], ["p3", "p4"], 1, 0),
    g("g2", "2026-01-09", ["p1"], ["p3", "p4"], 1, 0, { gy: 1 }),
  ]);
  near(E.r.p1, 1012 + 11.44777);
  near(E.r.p3, 988 - 11.44777);
  assert.equal(E.r.p2, 1012, "хто не грав — без змін");
  assert.deepEqual(Object.keys(E.r).sort(), ["p1", "p2", "p3", "p4"]);
  // лише гості з одного боку: сила гостей = середнє справжніх (1000) — як рівна гра
  assert.equal(ST.elo([g("g1", "2026-01-02", ["p1"], [], 1, 0, { gb: 1 })]).r.p1, 1012);
});

test("порядок: дата, потім id — результат не залежить від порядку в data.json", () => {
  const a = g("g2026a", "2026-01-02", ["p1"], ["p2"], 1, 0);
  const b = g("g2026b", "2026-01-02", ["p1"], ["p3"], 0, 4);
  const c = g("g2025", "2025-12-26", ["p2"], ["p3"], 2, 2);
  const ref = ST.elo([c, a, b]);
  for (const order of [[a, b, c], [b, a, c], [c, b, a], [b, c, a]]) assert.deepEqual(ST.elo(order), ref);
  // «a» (менший id) іде перед «b»: інакше p1 мав би інший рейтинг
  assert.deepEqual(ref.h.p1.map((x) => x.gid), ["g2026a", "g2026b"]);
  assert.notEqual(ST.elo([b, { ...a, id: "g2026c" }]).r.p1, ref.r.p1);
});

test("скасовані, без рахунку й без гравців — не рахуються", () => {
  const E = ST.elo([
    g("g1", "2026-01-02", ["p1"], ["p2"], 5, 0, { x: true }),
    g("g2", "2026-01-09", ["p1"], ["p2"]),
    g("g3", "2026-01-16", [], [], 3, 0, { gy: 5, gb: 5 }),
  ]);
  assert.deepEqual(E, { r: {}, h: {}, g: {} });
  assert.equal(ST.eloCur(E, "p1"), 1000);
});

test("рейтинг на дату, зміна за сезон, місце з порогом", () => {
  const games = [
    g("g1", "2025-12-26", ["p1"], ["p2"], 1, 0), // p1 1012, p2 988
    g("g2", "2026-01-02", ["p1"], ["p2"], 0, 3), // E(p1) = 0.534484, G 1.75 → Δ = −42·0.534484 = −22.44833
    g("g3", "2026-01-09", ["p3"], ["p2"], 1, 0), // p3 вперше
  ];
  const E = ST.elo(games);
  assert.equal(ST.eloAt(E, "p1", "2025-12-31"), 1012);
  assert.equal(ST.eloAt(E, "p1", "2025-12-01"), 1000, "до першої гри — 1000");
  near(ST.eloAt(E, "p1", "2026-01-02"), 1012 - 22.44833, "ігри цього дня враховано");
  const s26 = ST.eloOf(E, "p1", "2026");
  near(s26.r, 989.55167);
  near(s26.d, -22.44833, "зміна = кінець − перед першою грою сезону");
  assert.equal(s26.n, 1);
  near(ST.eloOf(E, "p1", "all").d, -10.44833, "весь час — від 1000");
  assert.equal(ST.eloOf(E, "p1", "2024"), null);
  assert.equal(ST.eloOf(E, "p3", "2026").d, ST.eloOf(E, "p3", "2026").r - 1000, "перша гра стартує з 1000");
  // місце: за рейтингом на кінець періоду серед тих, хто зіграв ≥ mg
  assert.deepEqual(ST.eloRank(E, "2026", "p2", 2), { rk: 1, of: 1, mg: 2 });
  assert.deepEqual(ST.eloRank(E, "2026", "p1", 2), { rk: null, of: 1, mg: 2 });
  assert.equal(ST.eloRank(E, "2026", "p3", 1).rk, 1);
});

test("profile() несе Elo: поточний, за період, місце", () => {
  const games = [g("g1", "2026-01-02", ["p1", "p2"], ["p3", "p4"], 3, 0), g("g2", "2026-01-09", ["p1", "p3"], ["p2", "p4"], 1, 1)];
  const P = ST.profile(games, "p1", "2026", 3);
  assert.equal(P.elo.played, true);
  assert.equal(Math.round(P.elo.cur), Math.round(ST.eloCur(ST.elo(games), "p1")));
  assert.equal(P.elo.rank.mg, 3);
  assert.equal(ST.profile(games, "p9", "2026", 3).elo.played, false);
});

// ---------- зміна Elo за гру: ST.eloGame / eloSign, підсумок гри в боті, картка /stats, сайт ----------
test("eloGame: Δ команд (сині — протилежний), рейтинги після гри; запланована/скасована — null; eloSign", () => {
  const games = [g("g1", "2026-01-02", ["p1", "p2"], ["p3", "p4"], 3, 0), g("g2", "2026-01-09", ["p1", "p3"], ["p2", "p4"], 1, 1),
    g("g3", "2026-01-16", ["p1"], ["p2"]), g("g4", "2026-01-23", ["p1"], ["p2"], 2, 0, { x: true })];
  const E = ST.elo(games), e1 = ST.eloGame(E, "g1");
  near(e1.y, 21); near(e1.b, -21); // 24·1.75·0.5
  assert.deepEqual(Object.keys(e1.after).sort(), ["p1", "p2", "p3", "p4"]);
  near(e1.after.p1, 1021); near(e1.after.p4, 979);
  const e2 = ST.eloGame(E, "g2");
  near(e2.y + e2.b, 0, "завжди протилежні");
  near(e2.after.p1, E.h.p1[1].rating);
  assert.equal(ST.eloGame(E, "g3"), null);
  assert.equal(ST.eloGame(E, "g4"), null);
  assert.equal(ST.eloGame(null, "g1"), null);
  assert.deepEqual([12.4, 11.6, -7.6, -0.4, 0, 0.5].map(ST.eloSign), ["+12", "+12", "−8", "0", "0", "+1"]);
  // гості: Δ обчислено, after — лише справжні гравці
  const G = ST.elo([g("g1", "2026-01-02", ["p1"], ["p2", "p3"], 2, 1, { gy: 1 })]), eg = ST.eloGame(G, "g1");
  assert.deepEqual(Object.keys(eg.after).sort(), ["p1", "p2", "p3"]);
  near(eg.y, 12); near(eg.b, -12);
});

test("profile().last несе зміну Elo гравця за кожну гру", () => {
  const games = [g("g1", "2026-01-02", ["p1"], ["p2"], 1, 0), g("g2", "2026-01-09", ["p2"], ["p1"], 4, 1)];
  const P = ST.profile(games, "p1", "2026");
  assert.equal(P.last.length, 2);
  assert.equal(P.last[0].g.id, "g2");
  near(P.last[1].elo, 12);
  near(P.last[0].elo, ST.eloGame(ST.elo(games), "g2").b);
  assert.ok(P.last[0].elo < 0);
});
