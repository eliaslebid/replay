const test = require("node:test");
const assert = require("node:assert/strict");
const St = require("../assets/js/store.js");
const Se = require("../assets/js/sessions.js");

function mem(seed) {
  const m = new Map(Object.entries(seed || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k), _m: m };
}
const OPTS = { name: "London", startBalance: 50000, symbols: ["EURUSD", "GBPUSD"], start: "2025-03-03",
  costs: "light", prop: { dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0.1 }, strategyId: "st1", now: 1700000000000 };

test("create stores a session without making it current", () => {
  const st = mem();
  const first = St.load(st);
  const s = Se.create(st, OPTS);
  assert.notEqual(s.id, first.id);
  assert.equal(s.name, "London");
  assert.equal(s.startBalance, 50000);
  assert.deepEqual(s.symbols, ["EURUSD", "GBPUSD"]);
  assert.equal(s.symbol, "EURUSD");
  assert.equal(s.start, "2025-03-03");
  assert.equal(s.prefs.costs, "light");
  assert.deepEqual(s.prop, { dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0.1 });
  assert.equal(s.strategyId, "st1");
  assert.equal(s.createdAt, 1700000000000);
  assert.equal(JSON.parse(st.getItem(St.INDEX)).current, first.id);
  assert.equal(Se.create(st, {}).name, "Session");
});

test("list summarises every session", () => {
  const st = mem();
  St.load(st);
  const s = Se.create(st, OPTS);
  s.journal = [{ r: 1, cash: 500 }, { r: -1, cash: -200 }, { r: 2, cash: 99, legacy: true }];
  St.save(st, s, true);
  const rows = Se.list(st);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].current, true);
  assert.equal(rows[1].id, s.id);
  assert.equal(rows[1].trades, 3);
  assert.equal(rows[1].net, 300);          // legacy rows carry no real cash
  assert.ok(rows[1].bytes > 0);
});

test("ids are unique", () => {
  const st = mem();
  const ids = new Set();
  for (let k = 0; k < 200; k++) ids.add(Se.create(st, {}).id);
  assert.equal(ids.size, 200);
});

test("rename and duplicate", () => {
  const st = mem();
  const s = Se.create(st, OPTS);
  s.journal = [{ r: 1, cash: 10 }];
  St.save(st, s, true);
  Se.rename(st, s.id, "  NY only ");
  assert.equal(Se.get(st, s.id).name, "NY only");
  assert.throws(() => Se.rename(st, s.id, "   "), /name/i);
  const d = Se.duplicate(st, s.id);
  assert.notEqual(d.id, s.id);
  assert.equal(d.name, "NY only copy");
  assert.deepEqual(d.journal, s.journal);
  d.journal.push({ r: 2 });
  St.save(st, d, true);
  assert.equal(Se.get(st, s.id).journal.length, 1);   // a deep copy
});

test("remove refuses the current session unless forced", () => {
  const st = mem();
  const a = St.load(st);
  const b = Se.create(st, OPTS);
  assert.throws(() => Se.remove(st, a.id), /open/i);
  Se.remove(st, b.id);
  assert.equal(st.getItem(St.PREFIX + b.id), null);
  assert.deepEqual(JSON.parse(st.getItem(St.INDEX)).ids, [a.id]);
  const c = Se.create(st, OPTS);
  Se.remove(st, a.id, true);
  assert.equal(JSON.parse(st.getItem(St.INDEX)).current, c.id);
  Se.remove(st, c.id, true);
  assert.equal(JSON.parse(st.getItem(St.INDEX)).current, null);
});

test("export then import round-trips; a colliding id gets a new one", () => {
  const st = mem();
  const s = Se.create(st, OPTS);
  s.journal = [{ r: 1, cash: 10, notes: "x" }];
  s.drawings = { EURUSD: [{ id: "d1", name: "segment", points: [] }] };
  St.save(st, s, true);
  const text = Se.exportJson(Se.get(st, s.id));

  const twin = Se.importJson(st, text);              // the original still exists: collision
  assert.notEqual(twin.id, s.id);
  assert.equal(twin.name, "London (imported)");
  const a = Se.get(st, s.id), b = Se.get(st, twin.id);
  b.id = a.id; b.name = a.name;
  assert.deepEqual(b, a);

  Se.remove(st, s.id, true);
  Se.remove(st, twin.id, true);
  const back = Se.importJson(st, text);              // no collision: the id is kept
  assert.equal(back.id, s.id);
  assert.deepEqual(Se.get(st, back.id), a);
});

test("import rejects anything that is not a session file", () => {
  const st = mem();
  assert.throws(() => Se.importJson(st, "not json"), /session file/i);
  assert.throws(() => Se.importJson(st, JSON.stringify({ format: "other" })), /session file/i);
  assert.throws(() => Se.importJson(st, JSON.stringify({ format: "smcreplay.session", version: 1, session: { v: 1 } })), /session file/i);
});

test("quota counts the app's keys and warns past 4 MB", () => {
  const st = mem();
  const s = Se.create(st, OPTS);
  const small = Se.quota(st);
  assert.ok(small > 0 && small < 20000);
  assert.equal(Se.overQuota(st), false);
  s.journal = [{ notes: "x".repeat(2.2 * 1024 * 1024) }];
  St.save(st, s, true);
  assert.ok(Se.quota(st) > Se.QUOTA_WARN);
  assert.equal(Se.overQuota(st), true);
});

test("compact drops empty drawing lists and stale booked flags", () => {
  const s = St.fresh("EURUSD", "s1", "x");
  s.drawings = { EURUSD: [], GBPUSD: [{ id: "d" }] };
  s.book.orders = [{ id: 3 }];
  s.booked = { 1: true, 3: true };
  Se.compact(s);
  assert.deepEqual(Object.keys(s.drawings), ["GBPUSD"]);
  assert.deepEqual(s.booked, { 3: true });
});

test("import rejects a structurally broken session and stores nothing", () => {
  const good = St.fresh("EURUSD", "x1", "Good");
  const broken = [{ journal: "x" }, { book: null }, { book: {} }, { symbols: 5 }, { prefs: null }, { drawings: [] }];
  for (const patch of broken) {
    const st = mem();
    const text = JSON.stringify({ format: "smcreplay.session", version: 1, session: Object.assign({}, good, patch) });
    assert.throws(() => Se.importJson(st, text), /session file/i, JSON.stringify(patch));
    assert.equal(st._m.size, 0);
  }
});

test("import still accepts an older export that lacks the newer fields", () => {
  const st = mem();
  const old = { v: 2, id: "old1", name: "Old", startBalance: 5000, symbol: "GBPUSD", tf: "5m", start: "2025-03-03",
    cursor: 70, book: { orders: [], seq: 0 }, journal: [], booked: {}, prefs: { costs: "light" } };
  const s = Se.importJson(st, JSON.stringify({ format: "smcreplay.session", version: 1, session: old }));
  assert.equal(s.id, "old1");
  assert.deepEqual(s.symbols, ["GBPUSD"]);
  assert.deepEqual(s.drawings, {});
});

test("list skips an unreadable stored session and still lists the good ones", () => {
  const st = mem();
  St.load(st);
  const good = Se.create(st, OPTS);
  const bad = Se.create(st, OPTS);
  for (const patch of [{ journal: "x" }, { prefs: null }, { journal: null }]) {
    st.setItem(St.PREFIX + bad.id, JSON.stringify(Object.assign({}, bad, patch)));
    const ids = Se.list(st).map((r) => r.id);
    assert.ok(ids.includes(good.id), JSON.stringify(patch));
    assert.ok(!ids.includes(bad.id), JSON.stringify(patch));
  }
  Se.remove(st, bad.id);                 // and it can still be deleted
  assert.equal(st.getItem(St.PREFIX + bad.id), null);
});
