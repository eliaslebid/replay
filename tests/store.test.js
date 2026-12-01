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
