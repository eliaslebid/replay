const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const P = require("../assets/js/prop.js");
const K = require("../assets/js/calendar.js");
const FX = JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", "prop.json"), "utf8"));
const ts = (iso) => Date.parse(iso) / 1000;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + " vs " + b);

for (const c of FX.cases) {
  test("matches FTMOGuard: " + c.name, () => {
    const s = P.create({ initial: c.initial, dailyLossPct: c.dailyLossPct, maxLossPct: c.maxLossPct, targetPct: c.targetPct });
    let status = null, index = -1;
    const rolls = [];
    c.bars.some((bar, i) => {
      const out = P.onBar(s, bar);
      if (out.rolled) rolls.push([i, s.dailyFloor]);
      if (out.status) { status = out.status; index = i; return true; }
      return false;
    });
    assert.equal(status, c.expected.status);
    assert.equal(index, c.expected.index);
    assert.equal(rolls.length, c.expected.rolls.length);
    rolls.forEach((r, k) => { assert.equal(r[0], c.expected.rolls[k][0]); near(r[1], c.expected.rolls[k][1]); });
  });
}

test("the Prague day rolls at local midnight on both sides of a DST change", () => {
  assert.equal(K.pragueDayKey(ts("2025-03-29T22:59:00Z")), "2025-03-29");   // CET, UTC+1
  assert.equal(K.pragueDayKey(ts("2025-03-29T23:00:00Z")), "2025-03-30");
  assert.equal(K.pragueDayKey(ts("2025-03-30T21:59:00Z")), "2025-03-30");   // CEST, UTC+2
  assert.equal(K.pragueDayKey(ts("2025-03-30T22:00:00Z")), "2025-03-31");
  assert.equal(K.pragueDayKey(ts("2025-10-26T22:59:00Z")), "2025-10-26");   // back on CET
  assert.equal(K.pragueDayKey(ts("2025-10-26T23:00:00Z")), "2025-10-27");
});

test("the daily floor anchors at max(balance, equity) of the previous bar", () => {
  const s = P.create({ initial: 100000, dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0 });
  P.onBar(s, { ts: ts("2025-01-06T22:00:00Z"), balance: 100000, equity: 100800, equityLow: 100500 });
  near(s.dailyFloor, 95000);
  const out = P.onBar(s, { ts: ts("2025-01-06T23:00:00Z"), balance: 100000, equity: 100700, equityLow: 100600 });
  assert.equal(out.rolled, true);
  near(s.dailyFloor, 95800);                 // 100800 - 5% of the initial 100000
  assert.equal(P.onBar(s, { ts: ts("2025-01-07T00:00:00Z"), balance: 100000, equity: 95900, equityLow: 95800 }).status, "DAILY_BREACH");
});

test("the overall floor wins over the daily one; statuses latch", () => {
  const s = P.create({ initial: 100000, dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0.1 });
  assert.equal(P.onBar(s, { ts: 1000, balance: 100000, equity: 100000, equityLow: 90000 }).status, "OVERALL_BREACH");
  assert.equal(P.onBar(s, { ts: 2000, balance: 120000, equity: 120000, equityLow: 120000 }).status, "OVERALL_BREACH");
  assert.equal(s.statusTs, 1000);
});

test("the target is on balance, after the breach test, and off at 0", () => {
  const s = P.create({ initial: 100000, dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0.1 });
  assert.equal(P.onBar(s, { ts: 1000, balance: 100000, equity: 111000, equityLow: 100000 }).status, null);   // equity alone does not pass
  assert.equal(P.onBar(s, { ts: 2000, balance: 110000, equity: 110000, equityLow: 110000 }).status, "PASSED");
  const off = P.create({ initial: 100000, dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0 });
  assert.equal(P.onBar(off, { ts: 1000, balance: 150000, equity: 150000, equityLow: 150000 }).status, null);
});

test("a bar at or before the last one seen is ignored", () => {
  const s = P.create({ initial: 100000, dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0 });
  P.onBar(s, { ts: 2000, balance: 100000, equity: 100000, equityLow: 100000 });
  assert.equal(P.onBar(s, { ts: 1000, balance: 100000, equity: 100000, equityLow: 1 }).status, null);
  assert.equal(s.lastTs, 2000);
});

test("labels", () => {
  assert.equal(P.label("DAILY_BREACH"), "Failed — daily loss");
  assert.equal(P.label("OVERALL_BREACH"), "Failed — max loss");
  assert.equal(P.label("PASSED"), "Passed — profit target reached");
  assert.equal(P.label(null), "");
  assert.equal(P.reason("DAILY_BREACH"), "daily loss");
});
