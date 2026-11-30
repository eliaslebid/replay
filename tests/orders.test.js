const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../assets/js/orders.js");
const C = require("../assets/js/costs.js");
const bar = (o, h, l, c, z) => ({ time: 0, open: o, high: h, low: l, close: c, session: z === undefined ? 1 : z });
const off = C.snapshot("off");
const mk = (o) => Object.assign({ dir: "long", lots: 1, pip: 0.0001, pipValue: 10, costs: off, targets: [] }, o);

const BARS = [
  bar(1.1, 1.1, 1.1, 1.1),
  bar(1.1, 1.1012, 1.0995, 1.101),   // 1
  bar(1.101, 1.1021, 1.1005, 1.102), // 2
  bar(1.102, 1.1025, 1.0985, 1.099), // 3
  bar(1.099, 1.0995, 1.0985, 1.099), // 4
];

test("two orders at once: a market long and a resting short limit", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  O.add(b, mk({ dir: "short", type: "limit", entry: 1.1024, placedIdx: 0, sl: 1.103, targets: [{ price: 1.0995, pct: 1 }] }));
  const s1 = O.stateAt(b, BARS, 1);
  assert.equal(s1.open.length, 1);
  assert.equal(s1.pending.length, 1);
  const s3 = O.stateAt(b, BARS, 3);
  assert.equal(s3.closed.length, 1);   // the long hit its target on bar 2
  assert.equal(s3.open.length, 1);     // the short filled on bar 3; its fill bar is stop-only
  const s4 = O.stateAt(b, BARS, 4);
  assert.equal(s4.closed.length, 2);   // short target 1.0995 reached on bar 4 (low 1.0985)
  assert.ok(s4.realized > 0);
});

test("floating P&L marks open lots at the cursor close", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.099, lots: 2, targets: [{ price: 1.104, pct: 1 }] }));
  const s = O.stateAt(b, BARS, 1);
  assert.ok(Math.abs(s.floating - 2 * 10 * 10) < 1e-6);   // +10 pips x 2 lots x $10
});

test("floor and step-back: blocked while open, blocked below the last exit", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  const open = O.stateAt(b, BARS, 1);
  assert.equal(O.canStepBack(open, 1, 1), false);           // position open
  const flat = O.stateAt(b, BARS, 4);
  assert.equal(flat.floorIdx, 2);                            // exited on bar 2
  assert.equal(O.canStepBack(flat, 4, 1), true);
  assert.equal(O.canStepBack(flat, 3, 1), true);             // to 2 = floor, allowed
  assert.equal(O.canStepBack(flat, 2, 1), false);            // would land inside the trade
});

test("nextEvent finds the first fill/leg/close after `from`", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  assert.equal(O.nextEvent(b, BARS, 0, 4), 2);
  assert.equal(O.nextEvent(b, BARS, 2, 4), -1);
});

test("journal row carries r, cash, legs, preset and excursions", () => {
  const b = O.create();
  const id = O.add(b, mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.099, targets: [{ price: 1.102, pct: 1 }], symbol: "EURUSD" }));
  const st = O.stateAt(b, BARS, 4);
  const row = O.journalRow(st.closed[0].order, st.closed[0].res, BARS);
  assert.equal(row.id, id);
  assert.equal(row.costs, "off");
  assert.ok(Math.abs(row.r - 2) < 1e-9);
  assert.ok(Math.abs(row.cash - 200) < 1e-6);
  assert.equal(row.legs.length, 1);
  assert.ok(row.mfeR >= 1.2);
});

test("act() records a forward-only action", () => {
  const b = O.create();
  const id = O.add(b, mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.099, targets: [{ price: 1.104, pct: 1 }] }));
  O.act(b, id, 1, "sl", 1.1);
  assert.deepEqual(b.orders[0].actions, [{ idx: 1, kind: "sl", value: 1.1 }]);
  assert.throws(() => O.act(b, 999, 1, "sl", 1));
});
