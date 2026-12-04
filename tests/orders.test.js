const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../assets/js/orders.js");
const C = require("../assets/js/costs.js");
const bar = (o, h, l, c, z) => ({ time: 0, open: o, high: h, low: l, close: c, session: z === undefined ? 1 : z });
const off = C.snapshot("off");
const T0 = 1740992400;
const mk = (o) => Object.assign({ symbol: "X", dir: "long", lots: 1, pip: 0.0001, pipValue: 10, costs: off, targets: [] }, o);

const BARS = [
  bar(1.1, 1.1, 1.1, 1.1),
  bar(1.1, 1.1012, 1.0995, 1.101),   // 1
  bar(1.101, 1.1021, 1.1005, 1.102), // 2
  bar(1.102, 1.1025, 1.0985, 1.099), // 3
  bar(1.099, 1.0995, 1.0985, 1.099), // 4
];
BARS.forEach((b, k) => { b.time = T0 + 300 * k; });
const X = { X: BARS };

test("two orders at once: a market long and a resting short limit", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedTs: BARS[0].time, sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  O.add(b, mk({ dir: "short", type: "limit", entry: 1.1024, placedTs: BARS[0].time, sl: 1.103, targets: [{ price: 1.0995, pct: 1 }] }));
  const s1 = O.stateAt(b, X, BARS[1].time);
  assert.equal(s1.open.length, 1);
  assert.equal(s1.pending.length, 1);
  const s3 = O.stateAt(b, X, BARS[3].time);
  assert.equal(s3.closed.length, 1);   // the long hit its target on bar 2
  assert.equal(s3.open.length, 1);     // the short filled on bar 3; its fill bar is stop-only
  const s4 = O.stateAt(b, X, BARS[4].time);
  assert.equal(s4.closed.length, 2);   // short target 1.0995 reached on bar 4 (low 1.0985)
  assert.ok(s4.realized > 0);
});

test("floating P&L marks open lots at the cursor close", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedTs: BARS[0].time, sl: 1.099, lots: 2, targets: [{ price: 1.104, pct: 1 }] }));
  const s = O.stateAt(b, X, BARS[1].time);
  assert.ok(Math.abs(s.floating - 2 * 10 * 10) < 1e-6);   // +10 pips x 2 lots x $10
});

test("floor and step-back: blocked while open, blocked below the last exit", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedTs: BARS[0].time, sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  const open = O.stateAt(b, X, BARS[1].time);
  assert.equal(O.canStepBack(open, BARS[0].time), false);           // position open
  const flat = O.stateAt(b, X, BARS[4].time);
  assert.equal(flat.floorTs, BARS[2].time);                            // exited on bar 2
  assert.equal(O.canStepBack(flat, BARS[3].time), true);
  assert.equal(O.canStepBack(flat, BARS[2].time), true);             // to 2 = floor, allowed
  assert.equal(O.canStepBack(flat, BARS[1].time), false);            // would land inside the trade
});

test("nextEventTs finds the first fill/leg/close after `from`", () => {
  const b = O.create();
  O.add(b, mk({ type: "market", entry: 1.1, placedTs: BARS[0].time, sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  assert.equal(O.nextEventTs(b, X, BARS[0].time, BARS[4].time), BARS[2].time);
  assert.equal(O.nextEventTs(b, X, BARS[2].time, BARS[4].time), -1);
});

test("journal row carries r, cash, legs, preset and excursions", () => {
  const b = O.create();
  const id = O.add(b, mk({ type: "market", entry: 1.1, placedTs: BARS[0].time, sl: 1.099, targets: [{ price: 1.102, pct: 1 }], symbol: "EURUSD" }));
  const st = O.stateAt(b, { EURUSD: BARS }, BARS[4].time);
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
  const id = O.add(b, mk({ type: "market", entry: 1.1, placedTs: BARS[0].time, sl: 1.099, targets: [{ price: 1.104, pct: 1 }] }));
  O.act(b, id, BARS[1].time, "sl", 1.1);
  assert.deepEqual(b.orders[0].actions, [{ ts: BARS[1].time, kind: "sl", value: 1.1 }]);
  assert.throws(() => O.act(b, 999, BARS[1].time, "sl", 1));
});
