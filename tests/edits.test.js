// Manual edits (BE button, line drags, entry re-place) must never book a price the market did not offer.
const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../assets/js/orders.js");
const F = require("../assets/js/fill.js");
const C = require("../assets/js/costs.js");
const A = require("../assets/js/account.js");
const bar = (o, h, l, c, z) => ({ time: 0, open: o, high: h, low: l, close: c, session: z === undefined ? 1 : z });
const off = C.snapshot("off");
const T0 = 1740992400;
const timed = (bars) => { bars.forEach((b, k) => { b.time = T0 + 300 * k; }); return bars; };
const mk = (o) => Object.assign({ symbol: "X", dir: "long", lots: 1, pip: 0.0001, pipValue: 10, costs: off, targets: [] }, o);
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " != " + b);

// long market @1.1000; bar 1 closes underwater at 1.0993.
const BARS = timed([bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1002, 1.0991, 1.0993), bar(1.0993, 1.0995, 1.0985, 1.0985)]);
function openLong() {
  const b = O.create();
  const id = O.add(b, mk({ type: "market", entry: 1.1, placedTs: T0, sl: 1.098, targets: [{ price: 1.103, pct: 1 }] }));
  return { b, id, row: O.stateAt(b, { X: BARS }, BARS[1].time).open[0] };
}
function openShort() {
  const bars = timed([bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1009, 1.0998, 1.1007)]);
  const b = O.create();
  O.add(b, mk({ dir: "short", type: "market", entry: 1.1, placedTs: T0, sl: 1.102, targets: [{ price: 1.097, pct: 1 }] }));
  return { bars, row: O.stateAt(b, { X: bars }, bars[1].time).open[0] };
}

test("BE while underwater is rejected (long and short)", () => {
  const { row } = openLong();
  assert.match(O.checkAction(row.order, row.res, 1.0993, "be"), /profit/);
  const s = openShort();
  assert.match(O.checkAction(s.row.order, s.row.res, 1.1007, "be"), /profit/);
});

test("BE in profit is allowed", () => {
  const { row } = openLong();
  assert.equal(O.checkAction(row.order, row.res, 1.1005, "be"), null);
  const s = openShort();
  assert.equal(O.checkAction(s.row.order, s.row.res, 1.0995, "be"), null);
});

test("an open position's stop dragged through the current price is rejected", () => {
  const { row } = openLong();
  assert.match(O.checkAction(row.order, row.res, 1.0993, "sl", 1.0995), /through the current price — use Close/);
  assert.match(O.checkAction(row.order, row.res, 1.0993, "sl", 1.0993), /through the current price/);
  assert.equal(O.checkAction(row.order, row.res, 1.0993, "sl", 1.0985), null);
  const s = openShort();
  assert.match(O.checkAction(s.row.order, s.row.res, 1.1007, "sl", 1.1005), /through the current price/);
  assert.equal(O.checkAction(s.row.order, s.row.res, 1.1007, "sl", 1.101), null);
});

test("an open position's TP dragged through the current price is rejected", () => {
  const { row } = openLong();
  assert.match(O.checkAction(row.order, row.res, 1.0993, "targets", [{ price: 1.099, pct: 1 }]), /target.*through the current price/i);
  assert.equal(O.checkAction(row.order, row.res, 1.0993, "targets", [{ price: 1.1, pct: 1 }]), null);
  const s = openShort();
  assert.match(O.checkAction(s.row.order, s.row.res, 1.1007, "targets", [{ price: 1.101, pct: 1 }]), /through the current price/);
});

test("a resting order's stop must stay on the losing side of its entry", () => {
  const b = O.create();
  O.add(b, mk({ type: "limit", entry: 1.099, placedTs: T0, sl: 1.098, targets: [{ price: 1.101, pct: 1 }] }));
  O.add(b, mk({ dir: "short", type: "limit", entry: 1.101, placedTs: T0, sl: 1.102, targets: [{ price: 1.099, pct: 1 }] }));
  const st = O.stateAt(b, { X: timed([bar(1.1, 1.1, 1.1, 1.1)]) }, T0);
  const [L, Sh] = st.pending;
  assert.match(O.checkAction(L.order, L.res, 1.1, "sl", 1.0995), /stop must sit below the entry/);
  assert.equal(O.checkAction(L.order, L.res, 1.1, "sl", 1.0985), null);
  assert.match(O.checkAction(Sh.order, Sh.res, 1.1, "sl", 1.1005), /stop must sit above the entry/);
  assert.match(O.checkAction(L.order, L.res, 1.1, "targets", [{ price: 1.0985, pct: 1 }]), /above the entry/);
});

test("a dragged resting entry must stay between its stop and targets", () => {
  const b = O.create();
  O.add(b, mk({ type: "limit", entry: 1.099, placedTs: T0, sl: 1.098, targets: [{ price: 1.101, pct: 1 }] }));
  const p = O.stateAt(b, { X: timed([bar(1.1, 1.1, 1.1, 1.1)]) }, T0).pending[0];
  assert.match(O.checkAction(p.order, p.res, 1.1, "entry", 1.0975), /stop must sit below the entry/);
  assert.match(O.checkAction(p.order, p.res, 1.1, "entry", 1.1015), /above the entry/);
  assert.match(O.checkAction(p.order, p.res, 1.1, "entry", 1.1), /current price/);
  assert.equal(O.checkAction(p.order, p.res, 1.1, "entry", 1.0985), null);
});

test("fill: a stop set by an action that the next bar opens through exits at the open", () => {
  // Unchecked BE on bar 1 (stop 1.1000 while close is 1.0993): bar 2 opens at 1.0993.
  const o = mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.098, targets: [{ price: 1.103, pct: 1 }],
    actions: [{ idx: 1, kind: "sl", value: 1.1 }] });
  const s = F.resolve(o, BARS, 2);
  assert.equal(s.status, "closed");
  assert.equal(s.exitIdx, 2);
  near(s.exitLevel, 1.0993);
  assert.ok(s.r < -0.3);
  // short mirror
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1009, 1.0998, 1.1007), bar(1.1007, 1.1012, 1.1004, 1.101)];
  const so = mk({ dir: "short", type: "market", entry: 1.1, placedIdx: 0, sl: 1.102, targets: [],
    actions: [{ idx: 1, kind: "sl", value: 1.1 }] });
  near(F.resolve(so, bars, 2).exitLevel, 1.1007);
});

test("fill: an action stop that is not gapped still books at the stop", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.101, 1.0999, 1.1008), bar(1.1006, 1.1007, 1.0995, 1.1)];
  const o = mk({ type: "market", entry: 1.1, placedIdx: 0, sl: 1.098, targets: [], actions: [{ idx: 1, kind: "sl", value: 1.1002 }] });
  near(F.resolve(o, bars, 2).exitLevel, 1.1002);
});

test("balance: start + booked journal cash + open partials (one formula for header and sizing)", () => {
  const journal = [{ cash: 120 }, { cash: -40 }, { cash: 999, legacy: true }];
  const open = [{ res: { realizedCash: 15 } }];
  near(A.balance(10000, journal, open), 10095);
  near(A.balance(10000, [], []), 10000);
});
