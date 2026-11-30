const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../assets/js/fill.js");
const C = require("../assets/js/costs.js");
const PIP = 0.0001;
// bar(open, high, low, close, session=1)
const bar = (o, h, l, c, z) => ({ open: o, high: h, low: l, close: c, session: z === undefined ? 1 : z });
const order = (o) => Object.assign({ dir: "long", placedIdx: 0, lots: 1 }, o);
const near = (a, b, eps) => assert.ok(Math.abs(a - b) < (eps || 1e-9), a + " != " + b);

test("round2 matches Python round(x, 2) including ties-to-even on exact doubles", () => {
  assert.equal(F.round2(0.125), 0.12);   // exact tie -> even
  assert.equal(F.round2(0.375), 0.38);   // exact tie -> even
  assert.equal(F.round2(1.665), 1.67);   // 1.665 is 1.66500000000000003.. as a double
  assert.equal(F.round2(2.675), 2.67);   // 2.675 is 2.67499999.. as a double
  assert.equal(F.round2(1.666), 1.67);
  assert.equal(F.round2(3.33 * 0.5), 1.67);   // Python: round(3.33 * 0.5, 2) == 1.67
});

test("two-leg ladder books 50% at TP1 and the rest at TP2", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1021, 1.0999, 1.102), bar(1.102, 1.1041, 1.1015, 1.104)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, lots: 2,
    targets: [{ price: 1.102, pct: 0.5 }, { price: 1.104, pct: 0.5 }] });
  const s = F.resolve(o, bars, 2);
  assert.equal(s.status, "closed");
  assert.equal(s.legs.length, 2);
  assert.deepEqual(s.legs.map((l) => [l.idx, l.lots, l.reason]), [[1, 1, "partial"], [2, 1, "target"]]);
  near(s.realizedCash, 20 * 10 * 1 + 40 * 10 * 1, 1e-6);   // 20 pips + 40 pips at $10/pip/lot
  near(s.r, 600 / 200, 1e-9);                             // risk = 10 pips * 2 lots * $10
  assert.equal(s.reason, "target");
});

test("stop after a partial reports partial+stop", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1021, 1.0999, 1.102), bar(1.102, 1.102, 1.0985, 1.099)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, lots: 2,
    targets: [{ price: 1.102, pct: 0.5 }, { price: 1.104, pct: 0.5 }] });
  const s = F.resolve(o, bars, 2);
  assert.equal(s.reason, "partial+stop");
  near(s.realizedCash, 200 - 100, 1e-6);
});

test("BE arms on the trigger bar and moves the stop only from the next bar", () => {
  // trigger 1.101 touched on bar 1; bar 1 also dips to 1.0995 (above stop) -> still open.
  // bar 2 trades back to 1.1 -> BE stop at entry.
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1012, 1.0995, 1.1008), bar(1.1008, 1.1009, 1.0998, 1.1)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }],
    be: { trigger: 1.101, offsetPips: 0 } });
  const s = F.resolve(o, bars, 2);
  assert.equal(s.beArmedIdx, 1);
  assert.equal(s.status, "closed");
  assert.equal(s.exitIdx, 2);
  assert.equal(s.reason, "be");
  near(s.exitLevel, 1.1);
});

test("BE triggered and the old stop hit on the same bar books the old stop", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1012, 1.0985, 1.0999)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }],
    be: { trigger: 1.101, offsetPips: 0 } });
  const s = F.resolve(o, bars, 1);
  assert.equal(s.reason, "stop");
  assert.equal(s.beArmedIdx, -1);
});

test("close action executes at the close of its bar, after that bar's stop/targets", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1006, 1.0995, 1.1005), bar(1.1005, 1.101, 1.1, 1.1008)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, lots: 2, targets: [{ price: 1.104, pct: 1 }],
    actions: [{ idx: 1, kind: "close", value: 1 }] });
  const s = F.resolve(o, bars, 2);
  assert.equal(s.status, "open");
  assert.equal(s.legs[0].reason, "close");
  near(s.legs[0].level, 1.1005);
  near(s.remainingLots, 1);
});

test("close all on a bar where the stop already hit does nothing extra", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1, 1.0985, 1.0995)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }],
    actions: [{ idx: 1, kind: "close", value: "all" }] });
  const s = F.resolve(o, bars, 1);
  assert.equal(s.legs.length, 1);
  assert.equal(s.reason, "stop");
});

test("cancel removes a pending order before the next bar", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1, 1.0995, 1.0998), bar(1.0998, 1.1, 1.0985, 1.099)];
  const o = order({ type: "limit", entry: 1.099, sl: 1.098, targets: [{ price: 1.102, pct: 1 }],
    actions: [{ idx: 1, kind: "cancel", value: null }] });
  const s = F.resolve(o, bars, 2);
  assert.equal(s.status, "cancelled");
  assert.equal(s.reason, "cancelled");
  assert.equal(s.exitIdx, 1);
});

test("costs: research preset prices entry and stop exit like CostModel", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1, 1.0985, 1.0995, 0)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }] });
  const s = F.resolve(o, bars, 1, C.model(C.snapshot("research"), PIP));
  near(s.fillPrice, 1.1 + 0.8 * PIP);                 // KZ half spread 0.5 + market slip 0.3
  near(s.legs[0].price, 1.099 - (1.25 + 0.5) * PIP);  // off-peak half spread + stop slip
  near(s.r, (s.legs[0].price - s.fillPrice) / (s.fillPrice - 1.099), 1e-9);
});

test("MFE/MAE exclude the fill bar and cap the exit bar", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1007, 1.0996, 1.1005), bar(1.1005, 1.1006, 1.0985, 1.099)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }] });
  const s = F.resolve(o, bars, 2);
  near(s.mfeR, 0.7);    // bar 1 high 1.1007 = +7 pips on a 10-pip risk
  near(s.maeR, -1.0);   // exit bar capped at the stop, not the 1.0985 low
});

test("ambiguous bars are counted", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.105, 1.0985, 1.1)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }] });
  assert.equal(F.resolve(o, bars, 1).ambiguousBars, 1);
});

test("levels in force after `to` include actions placed at `to`", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1005, 1.0999, 1.1003)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }],
    actions: [{ idx: 1, kind: "sl", value: 1.1 }] });
  const s = F.resolve(o, bars, 1);
  assert.equal(s.status, "open");
  assert.equal(s.sl, 1.1);
});

test("market close 'all' at the placement bar exits at that bar's close", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1005, 1.0995, 1.1)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }],
    actions: [{ idx: 0, kind: "close", value: "all" }] });
  const s = F.resolve(o, bars, 1);
  assert.equal(s.status, "closed");
  assert.equal(s.legs.length, 1);
  assert.equal(s.legs[0].reason, "close");
  assert.equal(s.exitIdx, 0);
});

test("limit cancelled at the placement bar never fills, even if a later bar touches entry", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1, 1.0985, 1.099)];
  const o = order({ type: "limit", entry: 1.099, sl: 1.098, targets: [{ price: 1.102, pct: 1 }],
    actions: [{ idx: 0, kind: "cancel", value: null }] });
  const s = F.resolve(o, bars, 1);
  assert.equal(s.status, "cancelled");
  assert.equal(s.exitIdx, 0);
  assert.equal(s.fillIdx, -1);
});

test("BE arming never lowers a stop the user already raised above breakeven", () => {
  // Stop raised to 1.1005 on bar 1 (applies from bar 2). BE trigger 1.101 armed on bar 2
  // would set the stop to 1.1 (entry) — worse than 1.1005, so it must not be applied.
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1004, 1.1001, 1.1003),
    bar(1.1003, 1.1012, 1.1006, 1.101), bar(1.101, 1.1011, 1.1004, 1.1005)];
  const o = order({ type: "market", entry: 1.1, sl: 1.099, targets: [{ price: 1.104, pct: 1 }],
    be: { trigger: 1.101, offsetPips: 0 }, actions: [{ idx: 1, kind: "sl", value: 1.1005 }] });
  const s = F.resolve(o, bars, 3);
  assert.equal(s.beArmedIdx, 2);
  assert.equal(s.status, "closed");
  assert.equal(s.exitIdx, 3);
  assert.equal(s.exitLevel, 1.1005);
  assert.equal(s.reason, "stop");
});
