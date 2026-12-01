const test = require("node:test");
const assert = require("node:assert/strict");
const Dr = require("../assets/js/drawings.js");

const ov = { id: "d1", name: "segment", points: [{ timestamp: 1000, value: 1.1, dataIndex: 3 }, { timestamp: 2000, value: 1.2 }],
  styles: null, lock: false, visible: true, extendData: null, extra: "ignored" };

test("serialize keeps only the persisted fields and drops dataIndex", () => {
  assert.deepEqual(Dr.serialize(ov), { id: "d1", name: "segment",
    points: [{ timestamp: 1000, value: 1.1 }, { timestamp: 2000, value: 1.2 }],
    styles: null, lock: false, visible: true, extendData: null });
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
