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
  s.journal = [{ r: 1, cash: 10, exitTime: 1741000000, notes: "x" }];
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

test("import rejects a journal row whose numbers are not numbers", () => {
  const good = St.fresh("EURUSD", "x2", "Good");
  const row = { r: 1, cash: 100, exitTime: 1741000000, placedTime: 1740990000, fillTime: null, mfeR: 1.5, maeR: -0.4, tags: ["a"] };
  const bad = [null, "row", [], Object.assign({}, row, { r: "3" }), Object.assign({}, row, { r: null }), Object.assign({}, row, { r: NaN }),
    Object.assign({}, row, { exitTime: "2025-03-03" }), Object.assign({}, row, { exitTime: undefined }),
    Object.assign({}, row, { cash: "100" }), Object.assign({}, row, { placedTime: "x" }), Object.assign({}, row, { fillTime: {} }),
    Object.assign({}, row, { mfeR: "1" }), Object.assign({}, row, { maeR: true }), Object.assign({}, row, { tags: "sweep" }),
    Object.assign({}, row, { notes: 5 }), Object.assign({}, row, { notes: ["a"] }), Object.assign({}, row, { notes: {} })];
  for (const b of bad) {
    const st = mem();
    const text = JSON.stringify({ format: "smcreplay.session", version: 1, session: Object.assign({}, good, { journal: [row, b] }) });
    assert.throws(() => Se.importJson(st, text), /session file/i, JSON.stringify(b));
    assert.equal(st._m.size, 0);
  }
  const st = mem();                       // null optional numbers and absent tags are fine
  const ok = Object.assign({}, row, { cash: null, fillTime: null, mfeR: null, maeR: null, notes: null });
  delete ok.tags;
  assert.equal(Se.importJson(st, JSON.stringify({ format: "smcreplay.session", version: 1, session: Object.assign({}, good, { journal: [ok] }) })).journal.length, 1);
});

test("import accepts old-format and legacy journal rows", () => {
  const st = mem();
  const old = { v: 2, id: "old2", name: "Old", startBalance: 5000, symbol: "EURUSD", tf: "5m", start: "2025-03-03", cursor: 70,
    book: { orders: [], seq: 2 }, booked: {}, prefs: { costs: "light" },
    journal: [{ id: 1, symbol: "EURUSD", dir: "long", entryTime: 1740990000, exitTime: 1740993000, entry: 1.05, sl: 1.049, r: 2, cash: 200, reason: "target" },
      { symbol: "EURUSD", dir: "short", r: -1, risk: 1, entryTime: 1, exitTime: 2, reason: "stop", cash: -10, costs: "research-v1", legacy: true }] };
  const s = Se.importJson(st, JSON.stringify({ format: "smcreplay.session", version: 1, session: old }));
  assert.equal(s.journal.length, 2);
  assert.equal(s.journal[1].legacy, true);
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

test("strategies: save, edit keeping rule ids, remove", () => {
  const st = mem();
  assert.deepEqual(Se.strategies(st), []);
  const a = Se.saveStrategy(st, { name: " London sweep ", rules: Se.parseRules("* Sweep of the Asia low\nFVG entry\n\n  \n*  HTF bias agrees") });
  assert.equal(a.name, "London sweep");
  assert.deepEqual(a.rules.map((r) => [r.text, r.required]), [["Sweep of the Asia low", true], ["FVG entry", false], ["HTF bias agrees", true]]);
  assert.equal(new Set(a.rules.map((r) => r.id)).size, 3);
  assert.equal(Se.rulesText(a), "* Sweep of the Asia low\nFVG entry\n* HTF bias agrees");

  const edited = Se.saveStrategy(st, { id: a.id, name: "London sweep", rules: Se.parseRules("FVG entry\n* Sweep of the Asia low\n* News checked", a.rules) });
  assert.equal(edited.id, a.id);
  assert.equal(edited.rules[0].id, a.rules[1].id);           // same text, same id, new position
  assert.equal(edited.rules[1].id, a.rules[0].id);
  assert.equal(a.rules.map((r) => r.id).indexOf(edited.rules[2].id), -1);   // a new rule gets a new id
  assert.equal(Se.strategies(st).length, 1);
  assert.deepEqual(Se.strategy(st, a.id), edited);

  assert.throws(() => Se.saveStrategy(st, { name: "", rules: a.rules }), /name/i);
  assert.throws(() => Se.saveStrategy(st, { name: "x", rules: [] }), /rule/i);
  Se.removeStrategy(st, a.id);
  assert.equal(Se.strategy(st, a.id), null);
});

test("parseRules gives two identical lines two ids", () => {
  const prev = [{ id: "r1", text: "Sweep", required: false }];
  const out = Se.parseRules("Sweep\nSweep", prev);
  assert.equal(out[0].id, "r1");
  assert.notEqual(out[1].id, "r1");
  assert.notEqual(out[1].id, out[0].id);
});

test("import rejects a journal row whose checklist has the wrong shape", () => {
  const good = St.fresh("EURUSD", "x3", "Good");
  const row = { r: 1, exitTime: 1741000000, checks: { a: true }, strategyId: "st1" };
  const bad = [Object.assign({}, row, { checks: "a" }), Object.assign({}, row, { checks: [true] }), Object.assign({}, row, { checks: 1 }),
    Object.assign({}, row, { strategyId: 5 }), Object.assign({}, row, { strategyId: {} }), Object.assign({}, row, { strategyId: ["st1"] })];
  for (const b of bad) {
    const st = mem();
    const text = JSON.stringify({ format: "smcreplay.session", version: 1, session: Object.assign({}, good, { journal: [row, b] }) });
    assert.throws(() => Se.importJson(st, text), /session file/i, JSON.stringify(b));
    assert.equal(st._m.size, 0);
  }
  const st = mem();                       // null, or absent, is fine
  const nulls = Object.assign({}, row, { checks: null, strategyId: null });
  const bare = { r: 1, exitTime: 1741000000 };
  assert.equal(Se.importJson(st, JSON.stringify({ format: "smcreplay.session", version: 1, session: Object.assign({}, good, { journal: [row, nulls, bare] }) })).journal.length, 3);
});

test("parseRules copes with rule texts that are property names", () => {
  const prev = [{ id: "r9", text: "valueOf", required: false }];
  const out = Se.parseRules("constructor\ntoString\nvalueOf\n__proto__", prev);
  assert.equal(out.length, 4);
  out.forEach((r) => assert.equal(typeof r.id, "string"));
  assert.equal(new Set(out.map((r) => r.id)).size, 4);
  assert.equal(out[2].id, "r9");
  assert.deepEqual(out.map((r) => r.text), ["constructor", "toString", "valueOf", "__proto__"]);
});

/* A storage whose setItem throws once `full` is set, as a browser does at its quota. */
function fullable() {
  const st = mem();
  st.full = false;
  const set = st.setItem;
  st.setItem = (k, v) => { if (st.full) throw new Error("QuotaExceededError"); set(k, v); };
  return st;
}
const FULL = /Browser storage is full — export old sessions and delete them\./;

test("create, duplicate, rename and import throw when storage is full, and leave nothing behind", () => {
  const st = fullable();
  const base = Se.create(st, OPTS);
  const file = Se.exportJson(base);
  const before = JSON.stringify([...st._m.entries()]);
  st.full = true;
  assert.throws(() => Se.create(st, { name: "Another" }), FULL);
  assert.throws(() => Se.duplicate(st, base.id), FULL);
  assert.throws(() => Se.rename(st, base.id, "Renamed"), FULL);
  assert.throws(() => Se.importJson(st, file), FULL);
  assert.equal(JSON.stringify([...st._m.entries()]), before);     // nothing written, nothing half-written
  assert.equal(Se.get(st, base.id).name, "London");
  assert.equal(Se.list(st).length, 1);
  st.full = false;
  assert.equal(Se.create(st, { name: "Fits now" }).name, "Fits now");
});

test("a save that fails after the record was written does not leave an index entry for it", () => {
  const st = mem();
  St.load(st);
  const set = st.setItem;
  st.setItem = (k, v) => { if (k === St.INDEX) throw new Error("QuotaExceededError"); set(k, v); };
  assert.throws(() => Se.create(st, { name: "Half" }), FULL);
  st.setItem = set;
  assert.equal(Se.list(st).length, 1);
  assert.equal([...st._m.keys()].filter((k) => k.indexOf(St.PREFIX) === 0).length, 1);
});
