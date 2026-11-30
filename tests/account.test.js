const test = require("node:test");
const assert = require("node:assert/strict");
const A = require("../assets/js/account.js");
const PIP = 0.0001;

test("lots for 1% of 100k on a 10-pip EURUSD stop is 10.00", () => {
  assert.equal(A.lotsForRisk(1000, 10, 10), 10);
});
test("lots round DOWN to the lot step and cap at 100", () => {
  assert.equal(A.lotsForRisk(1000, 15, 10), 6.66);
  assert.equal(A.lotsForRisk(1e7, 1, 10), 100);
  assert.equal(A.lotsForRisk(1000, 0, 10), 0);
});
test("risk cash by mode", () => {
  assert.equal(A.riskCash("pct", 0.5, 50000), 250);
  assert.equal(A.riskCash("cash", 300, 50000), 300);
});
test("stop and target from pips and cash sit on the correct side", () => {
  assert.equal(A.levelFrom("pips", 10, 1.1, "long", "sl", PIP).toFixed(5), "1.09900");
  assert.equal(A.levelFrom("pips", 10, 1.1, "short", "sl", PIP).toFixed(5), "1.10100");
  assert.equal(A.levelFrom("pips", 20, 1.1, "long", "tp", PIP).toFixed(5), "1.10200");
  // $200 on 2 lots at $10/pip = 10 pips
  assert.equal(A.levelFrom("cash", 200, 1.1, "short", "tp", PIP, 2, 10).toFixed(5), "1.09900");
  assert.equal(A.levelFrom("price", 1.2345, 1.1, "long", "tp", PIP), 1.2345);
});
test("sizeOrder against initial vs current balance", () => {
  const base = { mode: "pct", value: 1, startBalance: 100000, balance: 90000, entry: 1.1, sl: 1.099, pip: PIP, pipValue: 10 };
  assert.deepEqual(A.sizeOrder(Object.assign({ base: "initial" }, base)), { lots: 10, riskCash: 1000 });
  assert.deepEqual(A.sizeOrder(Object.assign({ base: "current" }, base)), { lots: 9, riskCash: 900 });
  assert.deepEqual(A.sizeOrder({ mode: "lots", value: 2.5, entry: 1.1, sl: 1.099, pip: PIP, pipValue: 10 }), { lots: 2.5, riskCash: 250 });
});
