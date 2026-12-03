const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../assets/js/ticket.js");
const PIP = 0.0001;
const ctx = { close: 1.1, pip: PIP, pipValue: 10, startBalance: 100000, balance: 100000 };
const draft = (d) => Object.assign({ dir: "long", type: "market", entry: 1.1, sizeMode: "pct", sizeValue: 1,
  riskBase: "initial", sl: { mode: "pips", value: 10 }, legs: [{ mode: "pips", value: 20, pct: 100 }], be: null }, d);

test("explicit type must agree with the entry vs price", () => {
  assert.equal(T.validate(draft({ type: "limit", entry: 1.101 }), 1.1, PIP).ok, false);  // long limit above price
  assert.equal(T.validate(draft({ type: "stop", entry: 1.101 }), 1.1, PIP).ok, true);
  assert.equal(T.validate(draft({ type: "limit", entry: 1.099 }), 1.1, PIP).ok, true);
});
test("ladder percentages must total 100", () => {
  const d = draft({ legs: [{ mode: "pips", value: 10, pct: 50 }, { mode: "pips", value: 20, pct: 40 }] });
  assert.match(T.validate(d, 1.1, PIP).error, /100%/);
});
test("buildOrder converts pips/$ to prices, sizes by risk and builds a ladder", () => {
  const d = draft({ legs: [{ mode: "pips", value: 10, pct: 50 }, { mode: "pips", value: 20, pct: 50 }],
    be: { mode: "r", value: 1, offsetPips: 0.5 } });
  const o = T.buildOrder(d, ctx);
  assert.equal(o.sl.toFixed(5), "1.09900");
  assert.deepEqual(o.targets.map((t) => [t.price.toFixed(5), t.pct]), [["1.10100", 0.5], ["1.10200", 0.5]]);
  assert.equal(o.lots, 10);
  assert.equal(o.be.trigger.toFixed(5), "1.10100");   // 1R
  assert.equal(o.be.offsetPips, 0.5);
});
test("a stop is required", () => {
  assert.throws(() => T.buildOrder(draft({ sl: { mode: "pips", value: 0 } }), ctx), /stop/i);
});
test("a short ladder in R mode mirrors below the entry", () => {
  const d = draft({ dir: "short", legs: [{ mode: "r", value: 1, pct: 50 }, { mode: "r", value: 2, pct: 50 }] });
  const o = T.buildOrder(d, ctx);
  assert.equal(o.sl.toFixed(5), "1.10100");
  assert.deepEqual(o.targets.map((t) => t.price.toFixed(5)), ["1.09900", "1.09800"]);
});
test("a $ stop is resolved against the sized lots", () => {
  const d = draft({ sizeMode: "lots", sizeValue: 2, sl: { mode: "cash", value: 100 } });  // $100 / (2 lots * $10) = 5 pips
  const o = T.buildOrder(d, ctx);
  assert.equal(o.sl.toFixed(5), "1.09950");
});
test("a limit order keeps its entry; market uses the close", () => {
  const o = T.buildOrder(draft({ type: "limit", entry: 1.099 }), ctx);
  assert.equal(o.entry, 1.099);
  assert.equal(T.buildOrder(draft({ entry: 1.2 }), ctx).entry, 1.1);
});
test("estimate: a 50/50 ladder at 1R/2R plans 1.5R", () => {
  const d = draft({ legs: [{ mode: "r", value: 1, pct: 50 }, { mode: "r", value: 2, pct: 50 }] });
  const o = T.buildOrder(d, ctx);
  const e = T.estimate(o, ctx);
  assert.equal(e.loss.toFixed(2), "1000.00");
  assert.equal(e.profit.toFixed(2), "1500.00");   // 0.5*1000 + 0.5*2000
  assert.equal(e.r.toFixed(2), "1.50");
});
test("breakeven trigger must be above 0R and finite", () => {
  for (const v of [0, -1, NaN]) {
    assert.throws(() => T.buildOrder(draft({ be: { mode: "r", value: v, offsetPips: 0 } }), ctx), /Breakeven trigger must be above 0R\./);
  }
  assert.ok(T.buildOrder(draft({ be: { mode: "r", value: 0.5, offsetPips: 0 } }), ctx).be);
});
test("lots-mode size floors to 0.01 and rejects below it", () => {
  assert.throws(() => T.buildOrder(draft({ sizeMode: "lots", sizeValue: 0.005 }), ctx), /Size must be at least 0.01 lots\./);
  assert.throws(() => T.buildOrder(draft({ sizeMode: "lots", sizeValue: 0 }), ctx), /Size must be at least 0.01 lots\./);
  assert.equal(T.buildOrder(draft({ sizeMode: "lots", sizeValue: 0.019 }), ctx).lots, 0.01);
  assert.equal(T.buildOrder(draft({ sizeMode: "lots", sizeValue: 0.5 }), ctx).lots, 0.5);
});

test("gate lists the required rules left unticked", () => {
  const s = { id: "s1", rules: [{ id: "a", text: "Sweep", required: true }, { id: "b", text: "FVG", required: false }, { id: "c", text: "Bias", required: true }] };
  assert.deepEqual(T.gate(s, { a: true, b: false, c: false }), { ok: false, missing: ["Bias"] });
  assert.deepEqual(T.gate(s, { a: true, c: true }), { ok: true, missing: [] });
  assert.deepEqual(T.gate(s, null), { ok: false, missing: ["Sweep", "Bias"] });
  assert.deepEqual(T.gate(null, null), { ok: true, missing: [] });
});

test("the built order carries the checklist", () => {
  const withChecks = T.buildOrder(draft({ checks: { a: true, b: false }, strategyId: "s1" }), ctx);
  assert.deepEqual(withChecks.checks, { a: true, b: false });
  assert.equal(withChecks.strategyId, "s1");
  const plain = T.buildOrder(draft(), ctx);
  assert.equal(plain.checks, null);
  assert.equal(plain.strategyId, null);
});
