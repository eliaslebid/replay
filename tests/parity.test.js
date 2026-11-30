// The replay engine must price every case exactly like smc_trading.backtest.execution.
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../assets/js/fill.js");
const C = require("../assets/js/costs.js");
const { cases } = require("./fixtures/parity.json");

const model = C.model(C.snapshot("research"), 0.0001);
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, what + ": " + a + " != " + b);

for (const c of cases) {
  test("parity: " + c.name, () => {
    const s = F.resolve(c.order, c.bars, c.bars.length - 1, model);
    const e = c.expected;
    assert.equal(s.status, e.status === "open" ? "open" : e.status, "status");
    assert.equal(s.fillIdx, e.fillIdx, "fillIdx");
    if (e.fillPrice != null) near(s.fillPrice, e.fillPrice, 1e-9, "fillPrice");
    assert.equal(s.exitIdx, e.exitIdx, "exitIdx");
    if (e.reason) assert.equal(s.reason, e.reason, "reason");
    assert.deepEqual(groupLots(s.legs), e.legs.map((l) => [l.idx, l.lots]), "legs");
    near(s.realizedCash, e.realizedCash, 1e-6, "cash");
    near(s.r, e.r, 1e-6, "r");
  });
}

// Python reports lots leaving per bar; JS logs one leg per target. Sum per bar.
function groupLots(legs) {
  const by = new Map();
  for (const l of legs) by.set(l.idx, F.round2((by.get(l.idx) || 0) + l.lots));
  return [...by.entries()];
}
