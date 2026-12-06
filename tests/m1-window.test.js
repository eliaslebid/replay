// The same order on the same market: ambiguous on M5 (stop booked), ordered on M1 (target).
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../assets/js/fill.js");
const C = require("../assets/js/costs.js");
const W = require("./fixtures/m1-window.json");

const model = C.model(C.snapshot("research"), 0.0001);

// The same call parity.test.js makes: fixture bars and order go to fill.js as stored.
function run(side) {
  const o = Object.assign({ placedIdx: 0 }, W.order);
  return F.resolve(o, W[side].bars, W[side].bars.length - 1, model);
}
function close(a, b) { return Math.abs(a - b) < 1e-6; }

for (const side of ["m5", "m1"]) {
  test("the " + side + " result matches the Python engine", () => {
    const r = run(side), e = W[side].expected;
    assert.equal(r.status, e.status);
    assert.equal(r.fillIdx, e.fillIdx);
    assert.equal(r.exitIdx, e.exitIdx);
    assert.equal(r.reason, e.reason);
    assert.ok(close(r.fillPrice, e.fillPrice), "fillPrice");
    assert.ok(close(r.realizedCash, e.realizedCash), "cash");
    assert.ok(close(r.r, e.r), "r");
  });
}

test("M5 calls the bar ambiguous and books the stop; M1 books the target", () => {
  const m5 = run("m5"), m1 = run("m1");
  assert.ok(m5.ambiguousBars >= 1, "M5 ambiguousBars " + m5.ambiguousBars);
  assert.ok(m5.r < 0);
  assert.equal(m1.ambiguousBars, 0);
  assert.ok(m1.r > 0);
});
