const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../assets/js/costs.js");
const PIP = 0.0001;
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, a + " != " + b);

test("research preset equals CostModel() defaults", () => {
  const m = C.model(C.snapshot("research"), PIP);
  near(m.entryPrice(1, 1.1, true, false), 1.1 + 0.5 * PIP);          // half of 1.0 spread
  near(m.entryPrice(1, 1.1, true, true), 1.1 + (0.5 + 0.3) * PIP);   // + market slip
  near(m.entryPrice(-1, 1.1, false, false), 1.1 - 1.25 * PIP);       // off-peak half of 2.5
  near(m.exitPrice(1, 1.2, true, true), 1.2 - (0.5 + 0.5) * PIP);    // stop slip
  near(m.exitPrice(-1, 1.2, false, false), 1.2 + 1.25 * PIP);
  assert.equal(m.commission(2), 0);
});

test("off preset is frictionless", () => {
  const m = C.model(C.snapshot("off"), PIP);
  assert.equal(m.entryPrice(1, 1.1, false, true), 1.1);
  assert.equal(m.exitPrice(-1, 1.1, false, true), 1.1);
});

test("custom preset carries commission per lot per side", () => {
  const snap = C.snapshot("custom", { spreadKz: 0.2, spreadOff: 0.2, marketSlip: 0, stopSlip: 0, commission: 3.5 });
  assert.equal(snap.name, "custom");
  assert.equal(C.model(snap, PIP).commission(2), 7);
});

test("snapshot is a plain JSON-safe object", () => {
  const s = C.snapshot("light");
  assert.deepEqual(JSON.parse(JSON.stringify(s)), s);
  assert.equal(s.marketSlip, 1);
  assert.equal(s.stopSlip, 2);
});
