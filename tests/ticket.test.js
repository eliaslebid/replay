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
