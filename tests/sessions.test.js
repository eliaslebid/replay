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
  assert.equal(b.rev, a.rev + 1);                    // the import is one more save of the exported record
  b.id = a.id; b.name = a.name; b.rev = a.rev;
  assert.deepEqual(b, a);

  Se.remove(st, s.id, true);
  Se.remove(st, twin.id, true);
  const back = Se.importJson(st, text);              // no collision: the id is kept
  assert.equal(back.id, s.id);
  const c = Se.get(st, back.id);
  assert.equal(c.rev, a.rev + 1);
  c.rev = a.rev;
  assert.deepEqual(c, a);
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

test("quota counts every smcreplay key the app writes: the rail's held tools, the candle look and the layout too", () => {
  const st = mem();
  Se.create(st, OPTS);
  for (const k of ["smcreplay.favtools", "smcreplay.railtools", "smcreplay.candles", "smcreplay.ui", "smcreplay.strategies.v1"]) {
    const before = Se.quota(st), v = JSON.stringify({ pad: "x".repeat(1000) });
    st.setItem(k, v);
    assert.equal(Se.quota(st) - before, (k.length + v.length) * 2, k);
  }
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

/* A session as 0.6.0 writes it, with one order and one drawing. */
function richSession() {
  const s = St.fresh("EURUSD", "rich1", "Rich");
  s.prop = { dailyLossPct: 0.05, maxLossPct: 0.1, targetPct: 0.1 };
  s.book = { orders: [{ id: 1, symbol: "EURUSD", dir: "long", type: "limit", entry: 1.05, sl: 1.049, lots: 1,
    placedTs: 1740992400, targets: [{ price: 1.052, pct: 1 }], actions: [{ ts: 1740992700, kind: "sl", value: 1.0495 }],
    pip: 0.0001, pipValue: 10, digits: 5 }], seq: 1 };
  s.drawings = { EURUSD: [{ id: "d1", name: "segment", points: [{ timestamp: 1740992400000, value: 1.05 }], lock: false, visible: true }] };
  return s;
}
function fileOf(s) { return JSON.stringify({ format: "smcreplay.session", version: 1, session: s }); }

test("import accepts a well-formed session with orders and drawings", () => {
  const st = mem();
  assert.equal(Se.importJson(st, fileOf(richSession())).book.orders.length, 1);
});

test("import rejects hostile or malformed orders, drawings, prop and ids, and stores nothing", () => {
  const order = (patch) => (s) => { Object.assign(s.book.orders[0], patch); };
  const cases = {
    "id with markup": (s) => { s.id = "<img src=x onerror=alert(1)>"; },
    "id too long": (s) => { s.id = "a".repeat(65); },
    "id not a string": (s) => { s.id = 5; },
    "order null": (s) => { s.book.orders = [null]; },
    "order a string": (s) => { s.book.orders = ["x"]; },
    "order id a string": order({ id: "1" }),
    "order id fractional": order({ id: 1.5 }),
    "dir with markup": order({ dir: "<img src=x onerror=alert(1)>" }),
    "type unknown": order({ type: "iceberg" }),
    "symbol not a string": order({ symbol: 5 }),
    "entry not finite": order({ entry: "1.05" }),
    "sl missing": order({ sl: undefined }),
    "lots null": order({ lots: null }),
    "no placedTs or placedIdx": order({ placedTs: undefined }),
    "placedTs a string": order({ placedTs: "1740992400" }),
    "targets not an array": order({ targets: "1.052" }),
    "target price not finite": order({ targets: [{ price: "x", pct: 1 }] }),
    "target null": order({ targets: [null] }),
    "actions not an array": order({ actions: {} }),
    "action null": order({ actions: [null] }),
    "action without ts or idx": order({ actions: [{ kind: "sl", value: 1 }] }),
    "action kind not a string": order({ actions: [{ ts: 1740992700, kind: 3 }] }),
    "digits out of range": order({ digits: 200 }),
    "seq not finite": (s) => { s.book.seq = "1"; },
    "drawings entry not an array": (s) => { s.drawings.EURUSD = { id: "d1" }; },
    "drawing null": (s) => { s.drawings.EURUSD = [null]; },
    "drawing id not a string": (s) => { s.drawings.EURUSD[0].id = 7; },
    "drawing name not a string": (s) => { s.drawings.EURUSD[0].name = null; },
    "drawing points not an array": (s) => { s.drawings.EURUSD[0].points = "x"; },
    "drawing ref not a boolean": (s) => { s.drawings.EURUSD[0].ref = "DXY"; },
    "prop not an object": (s) => { s.prop = "x"; },
    "prop daily zero": (s) => { s.prop.dailyLossPct = 0; },
    "prop max above 1": (s) => { s.prop.maxLossPct = 5; },
    "prop target a string": (s) => { s.prop.targetPct = "0.1"; },
    "prop target above 10": (s) => { s.prop.targetPct = 11; },
    "prefs an array": (s) => { s.prefs = []; },
  };
  for (const name of Object.keys(cases)) {
    const s = richSession();
    cases[name](s);
    const st = mem();
    assert.throws(() => Se.importJson(st, fileOf(s)), /session file/i, name);
    assert.equal(st._m.size, 0, name);
  }
});

test("a lock or visible flag that is not a boolean is refused on import", () => {
  const s = richSession();
  s.drawings.EURUSD[0].lock = "x' autofocus onfocus='alert(2)";
  assert.throws(() => Se.importJson(mem(), fileOf(s)), /session file/i);
  const t = richSession();
  t.drawings.EURUSD[0].visible = "<b>";
  assert.throws(() => Se.importJson(mem(), fileOf(t)), /session file/i);
});

test("sessions exported by 0.4.0 and 0.5.0 still import", () => {
  const v040 = { v: 2, id: "old040", name: "0.4.0", startBalance: 100000, symbol: "EURUSD", tf: "5m", start: "2025-03-03",
    cursor: 90, journal: [], booked: {}, prefs: { costs: "research" },
    book: { seq: 1, orders: [{ id: 1, symbol: "EURUSD", dir: "short", type: "market", entry: 1.05, sl: 1.052, lots: 0.5,
      targets: [{ price: 1.046, pct: 0.5 }, { price: 1.044, pct: 0.5 }], placedIdx: 61, pip: 0.0001, pipValue: 10, digits: 5,
      costs: { name: "research" }, actions: [{ idx: 70, kind: "sl", value: 1.05 }, { idx: 80, kind: "close", value: "all" }] }] } };
  const v050 = Object.assign({}, v040, { id: "old050", name: "0.5.0", prefs: { costs: "light", theme: "light", chartType: "ha" },
    drawings: { EURUSD: [{ id: "d1", name: "fvgBox", points: [{ timestamp: 1740992400000, value: 1.05 }, { timestamp: 1740996000000, value: 1.051 }],
      styles: null, lock: true, visible: true, extendData: null, madeAt: 1740992400 }] } });
  for (const old of [v040, v050]) {
    const st = mem();
    const s = Se.importJson(st, fileOf(old));
    assert.equal(s.id, old.id);
    assert.equal(s.book.orders[0].placedIdx, 61);
    assert.equal(s.prefs.sizeMode, "pct");
  }
});
