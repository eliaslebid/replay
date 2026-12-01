const test = require("node:test");
const assert = require("node:assert/strict");
const Dr = require("../assets/js/drawings.js");

const ov = { id: "d1", name: "segment", points: [{ timestamp: 1000, value: 1.1, dataIndex: 3 }, { timestamp: 2000, value: 1.2 }],
  styles: null, lock: false, visible: true, extendData: null, extra: "ignored" };

test("serialize keeps only the persisted fields and drops dataIndex", () => {
  assert.deepEqual(Dr.serialize(ov), { id: "d1", name: "segment",
    points: [{ timestamp: 1000, value: 1.1 }, { timestamp: 2000, value: 1.2 }],
    styles: null, lock: false, visible: true, extendData: null, madeAt: null });
});

test("serialize keeps madeAt (the replay bar time the drawing was made at)", () => {
  assert.equal(Dr.serialize(Object.assign({}, ov, { madeAt: 1741000000 })).madeAt, 1741000000);
  assert.equal(JSON.parse(JSON.stringify(Dr.serialize(ov))).madeAt, null);
});

// The chart holds bars 0..9, the last at t = 10 000 000 ms, 5m bars.
const REF = { firstTs: 10000000 - 9 * 300000, lastTs: 10000000, lastIdx: 9, barMs: 300000 };

test("serialize gives a point right of the last bar an extrapolated timestamp", () => {
  const live = { id: "d2", name: "rectBox", points: [{ timestamp: 9700000, value: 1.1, dataIndex: 8 }, { dataIndex: 13, value: 1.2 }] };
  assert.deepEqual(Dr.serialize(live, REF).points, [{ timestamp: 9700000, value: 1.1 }, { timestamp: 11200000, value: 1.2 }]);
  // Left of the first bar extrapolates backwards the same way.
  assert.deepEqual(Dr.serialize({ points: [{ dataIndex: -2, value: 1 }] }, REF).points, [{ timestamp: REF.firstTs - 600000, value: 1 }]);
  // Without a reference an index-only point keeps no x, as before.
  assert.deepEqual(Dr.serialize(live).points[1], { timestamp: undefined, value: 1.2 });
});

test("mountPoints turns a stored time beyond the data back into a bar index", () => {
  const pts = [{ timestamp: 9700000, value: 1.1 }, { timestamp: 11200000, value: 1.2 }, { timestamp: REF.firstTs - 600000, value: 1 }];
  assert.deepEqual(Dr.mountPoints(pts, REF), [{ timestamp: 9700000, value: 1.1 }, { dataIndex: 13, value: 1.2 }, { dataIndex: -2, value: 1 }]);
  // The round trip is stable.
  const back = Dr.serialize({ points: Dr.mountPoints(pts, REF) }, REF).points;
  assert.deepEqual(back, pts);
  // An empty chart leaves points alone.
  assert.deepEqual(Dr.mountPoints(pts, null), pts);
});

test("apply(remove) drops only that drawing; an unknown op throws", () => {
  const a = { id: "a" }, b = { id: "b" };
  assert.deepEqual(Dr.apply([a, b], { op: "remove", before: a, after: null }), [b]);
  assert.deepEqual(Dr.apply([a, b], { op: "remove", before: { id: "zz" }, after: null }), [a, b]);
  assert.throws(() => Dr.apply([a], { op: "rename", before: a, after: a }), /unknown drawing op rename/);
});

test("dateRangeText takes a counted bar number for D1/W1/MN", () => {
  assert.equal(Dr.dateRangeText(0, 7 * 86400, 86400, 5), "5 bars · 7d 0h 0m");
  assert.equal(Dr.dateRangeText(0, 7 * 86400, 86400, "≈5"), "≈5 bars · 7d 0h 0m");
});

test("countCandles counts candle opens between two times, ≈ past the last candle", () => {
  const times = [0, 100, 200, 300];   // candle opens, seconds
  assert.equal(Dr.countCandles(times, 0, 300, 100), 3);
  assert.equal(Dr.countCandles(times, 300, 50, 100), 3);       // either direction: candle 0 to candle 3
  assert.equal(Dr.countCandles(times, 150, 250, 100), 1);
  assert.equal(Dr.countCandles(times, 100, 600, 100), "≈5");   // 200, 300 + three nominal beyond the last
});

test("serialize → JSON → apply(create) round-trips", () => {
  const d = JSON.parse(JSON.stringify(Dr.serialize(ov)));
  const list = Dr.apply([], { op: "create", before: null, after: d });
  assert.deepEqual(list, [d]);
});

test("undo of create is a remove; redo creates again", () => {
  const d = Dr.serialize(ov);
  const st = Dr.createStack(10);
  let list = Dr.apply([], { op: "create", before: null, after: d });
  st.push({ op: "create", before: null, after: d });
  const u = st.undo();
  assert.equal(u.op, "remove");
  list = Dr.apply(list, u);
  assert.deepEqual(list, []);
  const r = st.redo();
  assert.equal(r.op, "create");
  assert.deepEqual(Dr.apply(list, r), [d]);
  assert.equal(st.redo(), null);
});

test("undo of modify restores the old points", () => {
  const before = Dr.serialize(ov);
  const after = Object.assign({}, before, { points: [{ timestamp: 1000, value: 1.3 }, { timestamp: 2000, value: 1.4 }] });
  const st = Dr.createStack(10);
  let list = Dr.apply([before], { op: "modify", before: before, after: after });
  st.push({ op: "modify", before: before, after: after });
  list = Dr.apply(list, st.undo());
  assert.deepEqual(list[0].points, before.points);
});

test("a new push clears the redo side; the stack is capped", () => {
  const st = Dr.createStack(2);
  const d = (id) => ({ id, name: "segment", points: [], styles: null, lock: false, visible: true, extendData: null });
  st.push({ op: "create", before: null, after: d("a") });
  st.push({ op: "create", before: null, after: d("b") });
  st.push({ op: "create", before: null, after: d("c") });
  assert.deepEqual(st.size(), { undo: 2, redo: 0 });
  st.undo();
  st.push({ op: "create", before: null, after: d("x") });
  assert.deepEqual(st.size(), { undo: 2, redo: 0 });
});

test("pushed commands are copies, so later mutation cannot rewrite history", () => {
  const d = Dr.serialize(ov);
  const st = Dr.createStack(5);
  st.push({ op: "create", before: null, after: d });
  d.points[0].value = 9;
  assert.equal(st.undo().before.points[0].value, 1.1);
});

test("newId is unique", () => {
  assert.notEqual(Dr.newId(), Dr.newId());
});

test("priceRangeText gives signed pips and $ for one lot", () => {
  assert.equal(Dr.priceRangeText(1.1, 1.1012, 0.0001, 10), "+12.0 pips · $120.00 /lot");
  assert.equal(Dr.priceRangeText(1.1012, 1.1007, 0.0001, 10), "−5.0 pips · $50.00 /lot");
});

test("dateRangeText gives bars and duration in either direction", () => {
  assert.equal(Dr.dateRangeText(0, 7200, 300), "24 bars · 2h 0m");
  assert.equal(Dr.dateRangeText(90000, 0, 3600), "25 bars · 1d 1h 0m");
});
