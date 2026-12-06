const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const S = require("../assets/js/stats.js");
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "stats.json"), "utf8"));
const ts = (iso) => Date.parse(iso) / 1000;
// mulberry32 from seed 1 (0.6270739405881613 is its published first value), and the 1000-path final band of ROWS.
const PINNED_RNG = [0.6270739405881613, 0.002735721180215478, 0.5274470399599522];
const PINNED_FINAL = { p5: -0.9500000000000002, p50: 5.5, p95: 12.5 };
const near = (a, b, eps) => assert.ok(Math.abs(a - b) < (eps || 1e-9), a + " vs " + b);

// Ten trades on Monday 2025-03-03 (New York is UTC-5). r, cash, side, killzone tag, placed (UTC).
const SPEC = [
  [2, 200, "long", "LO", "2025-03-03T08:00:00Z"], [-1, -100, "long", "LO", "2025-03-03T09:00:00Z"],
  [-1, -100, "short", "LO", "2025-03-03T10:00:00Z"], [1, 100, "short", "LO", "2025-03-03T11:00:00Z"],
  [0.05, 5, "long", "NY", "2025-03-03T12:00:00Z"], [3, 300, "long", "NY", "2025-03-03T13:00:00Z"],
  [-1, -100, "short", "NY", "2025-03-03T14:00:00Z"], [2, 200, "short", null, "2025-03-03T15:00:00Z"],
  [-0.5, -50, "long", null, "2025-03-04T00:30:00Z"], [1, 100, "short", null, "2025-03-04T01:30:00Z"],
];
const ROWS = SPEC.map((x, i) => ({
  id: i + 1, symbol: i < 7 ? "EURUSD" : "GBPUSD", dir: x[2], r: x[0], cash: x[1], session: x[3],
  placedTime: ts(x[4]), fillTime: null, exitTime: ts(x[4]) + 1800, mfeR: Math.max(x[0], 0) + 0.5, maeR: -0.4,
  costs: i === 9 ? "off" : "research", model: i % 2 ? "OFC" : null, tags: i === 0 ? ["a", "b"] : i === 1 ? ["a"] : [],
  ambiguousBars: i === 2 ? 1 : 0,
}));

test("summary", () => {
  const s = S.summary(ROWS);
  assert.equal(s.n, 10);
  assert.equal(s.wins, 5);
  assert.equal(s.losses, 4);
  assert.equal(s.breakevens, 1);
  near(s.winRate, 50);
  near(s.totalR, 5.55);
  near(s.expectancyR, 0.555);
  near(s.netCash, 555);
  near(s.expectancyCash, 55.5);
  near(s.avgWinR, 1.8);
  near(s.avgLossR, 0.875);
  near(s.profitFactor, 9.05 / 3.5);
  assert.equal(s.maxR, 3);
  assert.equal(s.minR, -1);
  assert.equal(s.maxWinStreak, 2);       // rows 4 and 6; the breakeven between them does not break it
  assert.equal(s.maxLossStreak, 2);
  near(s.maxDDR, 2);
  near(s.avgDurationSec, 1800);
  assert.deepEqual(s.presets, ["off", "research"]);
  assert.equal(s.mixedPresets, true);
  assert.equal(s.ambiguous, 1);
  assert.equal(S.summary([]), null);
});

test("with a zero threshold a win is any r above 0 (the journal box)", () => {
  const s = S.summary(ROWS, { beThreshold: 0 });
  assert.equal(s.wins, 6);
  assert.equal(s.losses, 4);
  assert.equal(s.breakevens, 0);
  const pf = S.summary([{ r: 1 }, { r: 2 }]).profitFactor;
  assert.equal(pf, Infinity);
});

test("legacy rows count in R but not in cash", () => {
  const s = S.summary([{ r: 1, cash: 100 }, { r: 1, cash: 999, legacy: true, costs: "research-v1" }]);
  near(s.totalR, 2);
  near(s.netCash, 100);
  assert.deepEqual(s.presets, ["research", "research-v1"]);
});

test("keys", () => {
  assert.equal(S.keys.killzone(ROWS[0]), "LO");
  assert.equal(S.keys.killzone(ROWS[7]), "other");    // 10:00 New York, no killzone tag
  assert.equal(S.keys.killzone(ROWS[8]), "Asia");     // 19:30 New York
  assert.equal(S.keys.weekday(ROWS[0]), "Mon");
  assert.equal(S.keys.weekday(ROWS[9]), "Mon");       // 20:30 New York is still Monday
  assert.equal(S.keys.hour(ROWS[0]), "03");
  assert.equal(S.keys.hour(ROWS[8]), "19");
  assert.equal(S.keys.month(ROWS[0]), "2025-03");
  assert.equal(S.keys.preset(ROWS[9]), "off");
  assert.deepEqual(S.keys.tag(ROWS[0]), ["a", "b"]);
  assert.deepEqual(S.keys.tag(ROWS[5]), ["—"]);
});

test("byKey", () => {
  const side = S.byKey(ROWS, S.keys.side);
  assert.deepEqual(side.map((g) => [g.key, g.n]), [["long", 5], ["short", 5]]);
  near(side[0].totalR, 3.55);
  near(side[0].winRate, 40);
  near(side[1].totalR, 2);
  near(side[1].winRate, 60);
  assert.deepEqual(S.byKey(ROWS, S.keys.killzone).map((g) => [g.key, g.n]), [["LO", 4], ["NY", 3], ["other", 1], ["Asia", 2]]);
  assert.deepEqual(S.byKey(ROWS, S.keys.tag).map((g) => [g.key, g.n]), [["a", 2], ["b", 1], ["—", 8]]);
  assert.deepEqual(S.byKey(ROWS, S.keys.model).map((g) => [g.key, g.n]), [["—", 5], ["OFC", 5]]);
});

test("filter", () => {
  assert.equal(S.filter(ROWS, { side: "long" }).length, 5);
  assert.equal(S.filter(ROWS, { killzone: "Asia" }).length, 2);
  assert.equal(S.filter(ROWS, { preset: "off" }).length, 1);
  assert.equal(S.filter(ROWS, { tag: "a" }).length, 2);
  assert.equal(S.filter(ROWS, { side: "long", killzone: "LO" }).length, 2);
  assert.equal(S.filter(ROWS, { hour: "03" }).length, 1);
  assert.equal(S.filter(ROWS, { symbol: "", side: null }).length, 10);
  assert.equal(S.filter(ROWS, { symbol: "GBPUSD" }).length, 3);
});

test("collect tags rows with their session", () => {
  const rows = S.collect([{ id: "a", name: "A", journal: [{ r: 1 }] }, { id: "b", name: "B", journal: [{ r: 2 }, { r: 3 }] }]);
  assert.deepEqual(rows.map((t) => [t.sessionId, t.sessionName, t.index, t.r]), [["a", "A", 0, 1], ["b", "B", 0, 2], ["b", "B", 1, 3]]);
  assert.equal(S.filter(rows, { session: "b" }).length, 2);
});

test("equity and drawdown", () => {
  const eq = S.equity(ROWS.slice().reverse(), 1000);      // order in must not matter
  assert.deepEqual(eq.map((p) => p.cash), [1000, 1200, 1100, 1000, 1100, 1105, 1405, 1305, 1505, 1455, 1555]);
  assert.equal(eq[0].t, ROWS[0].placedTime);
  near(eq[10].r, 5.55);
  const dd = S.drawdown(eq, "cash");
  near(dd.max, 200);
  near(dd.maxPct, (200 / 1200) * 100);
  near(dd.avg, 645 / 11);
  assert.equal(dd.longestRecoverySec, 37800);             // 15:30 on the 3rd to 02:00 on the 4th
  assert.equal(dd.underwater, false);
  const open = S.drawdown(eq.slice(0, 4), "cash");
  assert.equal(open.underwater, true);
  assert.equal(open.underwaterSec, 7200);
});

test("calendar groups by the FX day of the exit", () => {
  const cal = S.calendar(ROWS);
  assert.deepEqual(Object.keys(cal).sort(), ["2025-03-03", "2025-03-04"]);
  assert.equal(cal["2025-03-03"].n, 8);
  near(cal["2025-03-03"].cash, 505);
  near(cal["2025-03-03"].r, 5.05);
  assert.equal(cal["2025-03-04"].n, 2);
  near(cal["2025-03-04"].cash, 50);
});

test("histogram and left on the table", () => {
  assert.deepEqual(S.histogram([-1, -1, 0, 2, 3, 99], -2, 4, 3).map((b) => b.n), [2, 1, 3]);
  assert.deepEqual(S.histogram([], 0, 1, 2).map((b) => b.n), [0, 0]);
  const lot = S.leftOnTable(ROWS);
  assert.equal(lot.n, 10);
  near(lot.totalR, 8.5);
  near(lot.meanR, 0.85);
});

for (const c of FX.cases) {
  test("minTRL matches Python: " + c.name, () => {
    const got = S.minTRL(c.rs);
    if (c.minTRL === "inf") assert.equal(got, Infinity);
    else if (c.minTRL === null) assert.ok(isNaN(got));
    else assert.ok(Math.abs(got - c.minTRL) / c.minTRL < 1e-9, got + " vs " + c.minTRL);
  });
}

test("minTRL edge cases and the normal quantile", () => {
  assert.ok(isNaN(S.minTRL([1, 2])));
  assert.ok(isNaN(S.minTRL([1, 1, 1])));
  assert.equal(S.minTRL([-1, -2, 0.5, -1]), Infinity);
  near(S.normalPpf(0.5), 0, 1e-9);
  near(S.normalPpf(0.95), 1.6448536269514722, 1e-7);
  near(S.normalPpf(0.01), -2.3263478740408408, 1e-7);
});

test("Monte Carlo is deterministic per seed and ordered", () => {
  const rs = ROWS.map((t) => t.r);
  const a = S.monteCarlo(rs, 500, 42), b = S.monteCarlo(rs, 500, 42), c = S.monteCarlo(rs, 500, 43);
  assert.deepEqual(a, b);
  assert.notDeepEqual(a, c);
  assert.equal(a.n, 500);
  assert.equal(a.steps, 10);
  assert.equal(a.p5.length, 10);
  a.p5.forEach((v, k) => assert.ok(v <= a.p50[k] && a.p50[k] <= a.p95[k]));
  assert.ok(a.final.p5 <= a.final.p50 && a.final.p50 <= a.final.p95);
  assert.ok(a.probLoss >= 0 && a.probLoss <= 1);
  assert.ok(a.maxDD.p50 <= a.maxDD.p95);
  assert.equal(S.monteCarlo([], 100, 1), null);
});

test("Monte Carlo of a constant sequence has no spread", () => {
  const mc = S.monteCarlo([1, 1, 1, 1], 200, 7);
  assert.deepEqual(mc.p5, [1, 2, 3, 4]);
  assert.deepEqual(mc.p95, [1, 2, 3, 4]);
  assert.equal(mc.probLoss, 0);
  assert.equal(mc.maxDD.p95, 0);
});

test("the generator is pinned", () => {
  const next = S.rng(1);
  const first = [next(), next(), next()];
  first.forEach((v) => assert.ok(v >= 0 && v < 1));
  assert.deepEqual(first, PINNED_RNG);
  assert.deepEqual(S.monteCarlo(ROWS.map((t) => t.r), 1000, 1).final, PINNED_FINAL);
});

test("byRule compares ticked against unticked for one strategy", () => {
  const strat = { id: "s1", rules: [{ id: "a", text: "Sweep", required: true }, { id: "b", text: "FVG", required: false }] };
  const rows = [
    { r: 2, strategyId: "s1", checks: { a: true, b: true } }, { r: 1, strategyId: "s1", checks: { a: true, b: false } },
    { r: -1, strategyId: "s1", checks: { a: false, b: true } }, { r: -1, strategyId: "s1", checks: { a: true } },
    { r: 5, strategyId: "other", checks: { a: true } }, { r: 5, strategyId: "s1", checks: null },
  ];
  const out = S.byRule(rows, strat);
  assert.deepEqual(out.map((x) => [x.id, x.text, x.required, x.ticked.n, x.unticked.n]), [["a", "Sweep", true, 3, 1], ["b", "FVG", false, 2, 2]]);
  near(out[0].ticked.expectancyR, 2 / 3);
  near(out[0].ticked.winRate, (2 / 3) * 100);
  near(out[0].unticked.expectancyR, -1);
  near(out[1].ticked.expectancyR, 0.5);
  near(out[1].unticked.expectancyR, 0);
  assert.deepEqual(S.byRule([], strat)[0].ticked, { n: 0, winRate: 0, expectancyR: 0 });
});

test("grouping and the preset list treat user text as plain names, never as object members", () => {
  const names = ["constructor", "toString", "__proto__", "hasOwnProperty"];
  const row = (extra) => Object.assign({ r: 1, cash: 100, exitTime: ts("2025-03-03T09:00:00Z"), symbol: "EURUSD", dir: "long", costs: "research" }, extra);
  for (const name of names) {
    const rows = [row({ tags: [name], model: name, symbol: name }), row({ tags: [name, "x"], model: name, symbol: name }), row({ tags: [], model: null })];
    for (const [fn, want] of [[S.keys.tag, 2], [S.keys.model, 2], [S.keys.symbol, 2]]) {
      const g = S.byKey(rows, fn).filter((x) => x.key === name);
      assert.equal(g.length, 1, name);
      assert.equal(g[0].n, want, name);
    }
    const s = S.summary([row({ costs: name }), row({ costs: "research" })]);
    assert.deepEqual(s.presets, [name, "research"].sort(), name);
    assert.equal(s.mixedPresets, true);
  }
});

test("collect does not let an imported row's own __proto__ replace the copy's prototype", () => {
  const imported = JSON.parse('{"r": 1, "exitTime": 5, "__proto__": {"r": 99, "injected": true}}');
  const out = S.collect([{ id: "a", name: "A", journal: [imported] }])[0];
  assert.equal(out.r, 1);
  assert.equal(out.injected, undefined);
});

test("ambiguous bars are counted per clock", () => {
  const row = (extra) => Object.assign({ r: 1, cash: 100, exitTime: ts("2025-03-03T09:00:00Z"), symbol: "EURUSD", dir: "long", costs: "research" }, extra);
  const s = S.summary([row({ r: 1, ambiguousBars: 2, clock: "m1" }), row({ r: -1, ambiguousBars: 1 }),
    row({ r: 1, ambiguousBars: 3, clock: "m5" })]);
  assert.equal(s.ambiguous, 6);
  assert.deepEqual(s.ambiguousByClock, { m5: 4, m1: 2 });
});
