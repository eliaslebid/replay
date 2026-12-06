const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../assets/js/orders.js");
const C = require("../assets/js/costs.js");
const off = C.snapshot("off");
const T0 = 1740992400;                       // 2025-03-03 09:00 UTC
const at = (i) => T0 + 300 * i;
const bar = (i, o, h, l, c) => ({ time: at(i), open: o, high: h, low: l, close: c, session: 1 });
const mk = (o) => Object.assign({ dir: "long", lots: 1, pip: 0.0001, pipValue: 10, costs: off, targets: [] }, o);

// A trades every 5 minutes. B has no bars at slots 2 and 3 (a gap A does not have).
const A = [bar(0, 1.1, 1.1, 1.1, 1.1), bar(1, 1.1, 1.1005, 1.0995, 1.1), bar(2, 1.1, 1.1005, 1.0995, 1.1),
  bar(3, 1.1, 1.1005, 1.0995, 1.1), bar(4, 1.1, 1.1025, 1.0995, 1.102), bar(5, 1.102, 1.1025, 1.1015, 1.102)];
const B = [bar(0, 2, 2, 2, 2), bar(1, 2, 2.0005, 1.9995, 2), bar(4, 2, 2.0025, 1.9995, 2.002), bar(5, 2.002, 2.0025, 2.0015, 2.002)];
const MAP = { A: A, B: B };

test("idxAt is the last bar at or before a time", () => {
  assert.equal(O.idxAt(B, at(0) - 1), -1);
  assert.equal(O.idxAt(B, at(0)), 0);
  assert.equal(O.idxAt(B, at(1)), 1);
  assert.equal(O.idxAt(B, at(3)), 1);          // inside B's gap
  assert.equal(O.idxAt(B, at(4)), 2);
  assert.equal(O.idxAt(B, at(99)), 3);
  assert.equal(O.idxAt([], at(1)), -1);
});

test("each order resolves on its own symbol's bars up to the shared clock", () => {
  const b = O.create();
  O.add(b, mk({ symbol: "A", type: "market", entry: 1.1, placedTs: at(1), sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  O.add(b, mk({ symbol: "B", type: "market", entry: 2, placedTs: at(1), sl: 1.999, targets: [{ price: 2.002, pct: 1 }] }));
  const s3 = O.stateAt(b, MAP, at(3));
  assert.equal(s3.open.length, 2);
  assert.equal(s3.open[0].cursor, 3);          // A is on its bar 3
  assert.equal(s3.open[1].cursor, 1);          // B has not printed since its bar 1
  assert.equal(s3.open[1].bars, B);
  const s4 = O.stateAt(b, MAP, at(4));
  assert.equal(s4.closed.length, 2);           // both targets are reached at slot 4
  assert.equal(s4.closed[1].res.exitIdx, 2);   // B's own index for slot 4
  assert.ok(Math.abs(s4.realized - (200 + 200)) < 1e-6);   // +20 pips each, 1 lot, $10 a pip
  assert.equal(s4.floorTs, at(4));
});

test("an order placed later than the clock is not there yet", () => {
  const b = O.create();
  O.add(b, mk({ symbol: "A", type: "market", entry: 1.1, placedTs: at(3), sl: 1.099 }));
  const s = O.stateAt(b, MAP, at(2));
  assert.equal(s.open.length + s.pending.length + s.closed.length, 0);
  assert.equal(s.floorTs, 0);
});

test("an order whose symbol has no bars loaded is reported, not resolved", () => {
  const b = O.create();
  O.add(b, mk({ symbol: "Z", type: "market", entry: 1.1, placedTs: at(1), sl: 1.099 }));
  const s = O.stateAt(b, MAP, at(3));
  assert.deepEqual(s.unloaded, ["Z"]);
  assert.equal(s.open.length, 0);
});

test("actions are stored by time and apply from that symbol's next bar", () => {
  const b = O.create();
  const id = O.add(b, mk({ symbol: "B", type: "market", entry: 2, placedTs: at(1), sl: 1.999, targets: [{ price: 2.01, pct: 1 }] }));
  O.act(b, id, at(1), "targets", [{ price: 2.002, pct: 1 }]);
  assert.deepEqual(O.get(b, id).actions, [{ ts: at(1), kind: "targets", value: [{ price: 2.002, pct: 1 }] }]);
  const s = O.stateAt(b, MAP, at(4));
  assert.equal(s.closed.length, 1);            // the moved target is live on B's next bar (slot 4)
  assert.equal(s.closed[0].res.reason, "target");
});

test("a close at the clock executes at that symbol's current close", () => {
  const b = O.create();
  const id = O.add(b, mk({ symbol: "B", type: "market", entry: 2, placedTs: at(1), sl: 1.99, targets: [] }));
  O.act(b, id, at(4), "close", "all");
  const s = O.stateAt(b, MAP, at(4));
  assert.equal(s.closed[0].res.reason, "close");
  assert.ok(Math.abs(s.closed[0].res.realizedCash - 200) < 1e-6);   // 2.000 -> 2.002
});

test("step-back is refused while anything is live, and never below the floor", () => {
  const b = O.create();
  O.add(b, mk({ symbol: "A", type: "market", entry: 1.1, placedTs: at(1), sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  assert.equal(O.canStepBack(O.stateAt(b, MAP, at(2)), at(1)), false);   // open
  const done = O.stateAt(b, MAP, at(5));
  assert.equal(done.floorTs, at(4));
  assert.equal(O.canStepBack(done, at(4)), true);
  assert.equal(O.canStepBack(done, at(3)), false);
});

test("nextEventTs finds the earliest event on any symbol", () => {
  const b = O.create();
  O.add(b, mk({ symbol: "B", type: "market", entry: 2, placedTs: at(1), sl: 1.999, targets: [{ price: 2.002, pct: 1 }] }));
  const lim = O.add(b, mk({ symbol: "A", type: "limit", entry: 1.0996, placedTs: at(0), sl: 1.098, targets: [{ price: 1.103, pct: 1 }] }));
  assert.equal(O.nextEventTs(b, MAP, at(0), at(5), null), at(1));     // A's limit fills at slot 1
  assert.equal(O.nextEventTs(b, MAP, at(1), at(5), null), at(4));     // B's target at slot 4
  assert.equal(O.nextEventTs(b, MAP, at(1), at(3), null), -1);
  assert.equal(O.nextEventTs(b, MAP, at(0), at(3), lim), -1);
});

test("journal rows carry times and what the simulators need", () => {
  const b = O.create();
  const o = mk({ symbol: "B", type: "market", entry: 2, placedTs: at(1), sl: 1.999, targets: [{ price: 2.002, pct: 1 }],
    be: { trigger: 2.001, offsetPips: 0 }, strategyId: "st1", checks: { a: true } });
  O.add(b, o);
  const x = O.stateAt(b, MAP, at(4)).closed[0];
  const row = O.journalRow(x.order, x.res, x.bars);
  assert.equal(row.placedTime, at(1));
  assert.equal(row.fillTime, at(1));
  assert.equal(row.exitTime, at(4));
  assert.equal(row.key, "1@" + at(4));
  assert.deepEqual(row.sim, { entry: 2, pip: 0.0001, pipValue: 10, be: { trigger: 2.001, offsetPips: 0 }, costs: off });
  assert.equal(row.strategyId, "st1");
  assert.deepEqual(row.checks, { a: true });
  assert.equal(row.notes, "");
});

test("the closed-order cache is tied to the bars it was computed on", () => {
  const b = O.create();
  O.add(b, mk({ symbol: "A", type: "market", entry: 1.1, placedTs: at(1), sl: 1.099, targets: [{ price: 1.102, pct: 1 }] }));
  assert.equal(O.stateAt(b, MAP, at(5)).closed[0].res.exitIdx, 4);
  const shifted = A.slice(1);                  // the same bars from a later start: every index moves by one
  assert.equal(O.stateAt(b, { A: shifted }, at(5)).closed[0].res.exitIdx, 3);
});

test("migrate turns 0.5.0 bar indices into times, once", () => {
  const b = { orders: [{ id: 1, symbol: "A", placedIdx: 1, actions: [{ idx: 3, kind: "sl", value: 1.0995 }] },
    { id: 2, symbol: "A", placedTs: at(2), actions: [] }], seq: 2 };
  assert.equal(O.migrate(b, A), 1);
  assert.equal(b.orders[0].placedTs, at(1));
  assert.equal("placedIdx" in b.orders[0], false);
  assert.deepEqual(b.orders[0].actions, [{ ts: at(3), kind: "sl", value: 1.0995 }]);
  assert.equal(O.migrate(b, A), 0);
  const far = { orders: [{ id: 1, symbol: "A", placedIdx: 99, actions: [] }], seq: 1 };
  O.migrate(far, A);
  assert.equal(far.orders[0].placedTs, at(5));   // clamped to the last bar that exists
});

test("lagging: the last loaded bar is older than the clock; a market break is not", () => {
  assert.equal(O.lagging(B, O.idxAt(B, at(3)), at(3)), false);        // B's gap: its next bar is loaded
  const short = B.slice(0, 2);                                          // B loaded only up to slot 1
  assert.equal(O.lagging(short, O.idxAt(short, at(3)), at(3)), true);
  assert.equal(O.lagging(short, O.idxAt(short, at(1)), at(1)), false); // caught up with the clock
});

test("floatingLow marks open positions at their worst price since a time", () => {
  const b = O.create();
  O.add(b, mk({ symbol: "A", type: "market", entry: 1.1, placedTs: at(0), sl: 1.09, targets: [] }));
  const s = O.stateAt(b, MAP, at(3));
  // Bars 1..3 of A dip to 1.0995: 5 pips against, 1 lot, $10 a pip.
  assert.ok(Math.abs(O.floatingLow(s, at(0)) - -50) < 1e-6);
  // Nothing printed after slot 3 yet: fall back to the mark at the close (flat).
  assert.ok(Math.abs(O.floatingLow(s, at(3)) - 0) < 1e-6);
  // A short is marked at the highs.
  const b2 = O.create();
  O.add(b2, mk({ symbol: "A", dir: "short", type: "market", entry: 1.1, placedTs: at(0), sl: 1.11, targets: [] }));
  assert.ok(Math.abs(O.floatingLow(O.stateAt(b2, MAP, at(4)), at(3)) - -250) < 1e-6);   // slot 4 high 1.1025
});

test("a journal row records the clock it was priced on", () => {
  const bars = [{ time: 60 }, { time: 120 }];
  const o = { id: 1, symbol: "EURUSD", dir: "long", type: "market", placedTs: 60, sl: 1, targets: [], lots: 1, actions: [] };
  const r = { exitIdx: 1, fillIdx: 0, fillPrice: 1.1, r: 1, realizedCash: 10, reason: "target", legs: [], mfeR: 1, maeR: 0, ambiguousBars: 0 };
  assert.equal(O.journalRow(o, r, bars, "m1").clock, "m1");
  assert.equal(O.journalRow(o, r, bars).clock, "m5");
});
