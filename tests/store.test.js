const test = require("node:test");
const assert = require("node:assert/strict");
const St = require("../assets/js/store.js");

function mem(seed) {
  const m = new Map(Object.entries(seed || {}));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
}

test("fresh default session", () => {
  const s = St.load(mem());
  assert.equal(s.v, 2);
  assert.equal(s.startBalance, 100000);
  assert.deepEqual(s.book, { orders: [], seq: 0 });
  assert.equal(s.prefs.costs, "research");
});

test("migrates v1 journal and session without loss", () => {
  const v1j = [{ symbol: "EURUSD", dir: "long", r: 2, risk: 1, entryTime: 1, exitTime: 2, reason: "target" },
               { symbol: "GBPUSD", dir: "short", r: -1.29, risk: 0.5, entryTime: 3, exitTime: 4, reason: "stop" }];
  const st = mem({
    "smcreplay.journal.v1": JSON.stringify(v1j),
    "smcreplay.session.v1": JSON.stringify({ symbol: "GBPUSD", tf: "15m", cursor: 120, start: "2024-02-05" }),
  });
  const s = St.load(st);
  assert.equal(s.journal.length, 2);
  assert.equal(s.journal[0].cash, 2000);
  assert.equal(s.journal[1].cash, -645);
  assert.ok(s.journal.every((r) => r.legacy && r.costs === "research-v1"));
  assert.equal(s.symbol, "GBPUSD");
  assert.equal(s.cursor, 120);
  // the index now exists; v1 keys are left in place (read-only backup)
  assert.ok(st._m.has("smcreplay.sessions.v1"));
  assert.ok(st._m.has("smcreplay.journal.v1"));
});

test("save/load round-trip", () => {
  const st = mem();
  const s = St.load(st);
  s.book.orders.push({ id: 1, dir: "long", actions: [] });
  s.book.seq = 1;
  St.save(st, s);
  assert.deepEqual(St.load(st).book, s.book);
});

test("corrupt storage falls back to a fresh session", () => {
  const s = St.load(mem({ "smcreplay.sessions.v1": "{not json" }));
  assert.equal(s.id, "default");
});

test("blocked storage (getItem and setItem throw) degrades to a fresh session", () => {
  const blocked = {
    getItem: () => { throw new Error("SecurityError"); },
    setItem: () => { throw new Error("SecurityError"); },
  };
  const s = St.load(blocked);
  assert.equal(s.id, "default");
  assert.equal(s.v, 2);
});

test("a fresh session has an empty drawings map", () => {
  assert.deepEqual(St.fresh().drawings, {});
});

test("an older v2 session without drawings is backfilled on load", () => {
  const s = mem();
  const old = St.fresh(); delete old.drawings;
  s.setItem(St.PREFIX + "default", JSON.stringify(old));
  s.setItem(St.INDEX, JSON.stringify({ current: "default", ids: ["default"] }));
  assert.deepEqual(St.load(s).drawings, {});
});

test("fresh carries the 0.6.0 fields", () => {
  const s = St.fresh("EURUSD", "s1", "London");
  assert.equal(s.id, "s1");
  assert.equal(s.name, "London");
  assert.deepEqual(s.symbols, ["EURUSD"]);
  assert.equal(s.clockTs, null);
  assert.equal(s.prop, null);
  assert.equal(s.status, null);
  assert.equal(s.strategyId, null);
  assert.deepEqual(s.prefs.costsBySymbol, {});
  assert.equal("cursor" in s, false);
});

test("a 0.5.0 session is backfilled, not reset", () => {
  const old = { v: 2, id: "default", name: "Default", startBalance: 5000, symbol: "GBPUSD", tf: "15m",
    start: "2025-03-03", cursor: 70, book: { orders: [{ id: 1, placedIdx: 62, actions: [] }], seq: 1 },
    journal: [{ r: 1 }], booked: { 1: true }, prefs: { costs: "light" } };
  const st = mem({ "smcreplay.sessions.v1": JSON.stringify({ current: "default", ids: ["default"] }),
    "smcreplay.s.default": JSON.stringify(old) });
  const s = St.load(st);
  assert.equal(s.startBalance, 5000);
  assert.deepEqual(s.symbols, ["GBPUSD"]);
  assert.equal(s.cursor, 70);              // kept for the one-time conversion in app.js
  assert.equal(s.clockTs, null);
  assert.equal(s.book.orders[0].placedIdx, 62);
  assert.deepEqual(s.drawings, {});
  assert.deepEqual(s.prefs.costsBySymbol, {});
  assert.equal(s.prefs.costs, "light");
});

test("load by id; an unknown id is null; save can keep the current session", () => {
  const st = mem();
  const a = St.load(st);                           // creates "default" and makes it current
  const b = St.fresh("EURUSD", "s2", "Second");
  assert.equal(St.save(st, b, true), true);
  assert.equal(JSON.parse(st.getItem(St.INDEX)).current, a.id);
  assert.deepEqual(JSON.parse(st.getItem(St.INDEX)).ids, ["default", "s2"]);
  assert.equal(St.load(st, "s2").name, "Second");
  assert.equal(St.load(st, "nope"), null);
  St.save(st, b);
  assert.equal(JSON.parse(st.getItem(St.INDEX)).current, "s2");
});

test("with no current session the first listed one is loaded, never overwritten", () => {
  const st = mem();
  const keep = St.fresh("EURUSD", "default", "Mine");
  keep.startBalance = 777;
  St.save(st, keep);
  st.setItem(St.INDEX, JSON.stringify({ current: null, ids: ["default"] }));
  assert.equal(St.load(st).startBalance, 777);
});

test("save reports a failed write", () => {
  const st = mem();
  st.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(St.save(st, St.fresh()), false);
});
