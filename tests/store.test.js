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

test("rev: backfilled to 0, bumped by every save, kept when the write fails", () => {
  const st = mem();
  const old = St.fresh("EURUSD", "s1", "Old"); delete old.rev;
  st.setItem(St.PREFIX + "s1", JSON.stringify(old));
  st.setItem(St.INDEX, JSON.stringify({ current: "s1", ids: ["s1"] }));
  const s = St.load(st, "s1");
  assert.equal(s.rev, 0);
  assert.equal(St.save(st, s), true);
  assert.equal(s.rev, 1);
  assert.equal(JSON.parse(st.getItem(St.PREFIX + "s1")).rev, 1);
  St.save(st, s, true);
  assert.equal(JSON.parse(st.getItem(St.PREFIX + "s1")).rev, 2);
  const real = st.setItem;
  st.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(St.save(st, s), false);
  assert.equal(s.rev, 2);                  // nothing was stored, so the copy still matches the record
  st.setItem = real;
  assert.equal(St.stale(st, s), false);
  for (const bad of [null, "3", 1.5, -1, NaN]) {
    const t = St.backfill(Object.assign(St.fresh(), { rev: bad }));
    assert.equal(t.rev, 0, String(bad));
  }
});

test("stale: the stored record is missing or carries another rev", () => {
  const st = mem();
  const s = St.fresh("EURUSD", "s1", "Mine");
  assert.equal(St.stale(st, s), true);     // never stored
  St.save(st, s);
  assert.equal(St.stale(st, s), false);
  const other = St.load(st, "s1");         // another tab's copy
  other.name = "Renamed";
  St.save(st, other, true);
  assert.equal(St.stale(st, s), true);
  assert.equal(St.stale(st, other), false);
  st._m.delete(St.PREFIX + "s1");          // deleted elsewhere
  assert.equal(St.stale(st, other), true);
  st.setItem(St.PREFIX + "s1", "{not json");
  assert.equal(St.stale(st, other), true);
});

test("backfill merges prefs key by key with the defaults", () => {
  const s = St.backfill(Object.assign(St.fresh(), { prefs: { costs: "light", theme: "light" } }));
  assert.equal(s.prefs.costs, "light");
  assert.equal(s.prefs.theme, "light");
  assert.equal(s.prefs.sizeMode, "pct");
  assert.equal(s.prefs.sizeValue, 1);
  assert.equal(s.prefs.riskBase, "initial");
  assert.equal(s.prefs.step, "clock");
  assert.equal(s.prefs.custom, null);
  assert.deepEqual(s.prefs.costsBySymbol, {});
  const t = St.backfill(Object.assign(St.fresh(), { prefs: { sizeValue: 0.5, costsBySymbol: { EURUSD: "off" } } }));
  assert.equal(t.prefs.sizeValue, 0.5);
  assert.deepEqual(t.prefs.costsBySymbol, { EURUSD: "off" });
  const fresh = St.fresh();
  fresh.prefs.costsBySymbol.X = "y";        // the defaults are not shared between sessions
  assert.deepEqual(St.fresh().prefs.costsBySymbol, {});
});

test("theme reads the current session's theme and never writes", () => {
  const st = mem();
  assert.equal(St.theme(st), "dark");                 // no index: dark, nothing stored
  assert.equal(st._m.size, 0);
  const s = St.fresh("EURUSD", "s1", "Light");
  s.prefs.theme = "light";
  St.save(st, s);
  const before = JSON.stringify([...st._m]);
  assert.equal(St.theme(st), "light");
  st.setItem(St.INDEX, JSON.stringify({ current: null, ids: ["s1"] }));
  assert.equal(St.theme(st), "light");                // no current: the first listed one
  st.setItem(St.INDEX, JSON.stringify({ current: "gone", ids: [] }));
  assert.equal(St.theme(st), "dark");
  st.setItem(St.INDEX, "{not json");
  assert.equal(St.theme(st), "dark");
  st.setItem(St.INDEX, JSON.stringify({ current: "s1", ids: ["s1"] }));
  st.setItem(St.PREFIX + "s1", JSON.stringify({ v: 2, id: "s1", prefs: null }));
  assert.equal(St.theme(st), "dark");
  assert.ok(before.length > 0);
  const blocked = { getItem: () => { throw new Error("SecurityError"); }, setItem: () => { throw new Error("no writes"); } };
  assert.equal(St.theme(blocked), "dark");
});

test("a session saved before 0.7.0 keeps the M5 clock; one never opened has none", () => {
  assert.equal(St.fresh().clock, null);
  assert.equal(St.backfill({ v: 2, id: "a", clockTs: 1741000000 }).clock, "m5");
  assert.equal(St.backfill({ v: 2, id: "b", cursor: 60 }).clock, "m5");
  assert.equal(St.backfill({ v: 2, id: "c" }).clock, null);
  assert.equal(St.backfill({ v: 2, id: "d", clock: "m1", clockTs: 1 }).clock, "m1");
  assert.equal(St.backfill({ v: 2, id: "e", clock: "h1", clockTs: 1 }).clock, "m5");
  assert.equal(St.backfill({ v: 2, id: "f", clock: "m1" }).clock, "m1");
});

test("indicator settings are backfilled and clamped", () => {
  const f = St.fresh().prefs.ind;
  assert.deepEqual(f, { asia: false, pdhl: false, midnight: false, fvg: false, fvgFilled: false, structure: false,
    terms: false, ema: false, vwap: false, smt: false, smtFollow: true, swing: 2, emaLen: 20, termsAnchor: "auto", hidden: {} });
  assert.deepEqual(St.backfill({ v: 2, id: "a" }).prefs.ind, f);
  const s = St.backfill({ v: 2, id: "b", prefs: { ind: { fvg: true, swing: 99, emaLen: 0 } } });
  assert.equal(s.prefs.ind.fvg, true);
  assert.equal(s.prefs.ind.asia, false);
  assert.equal(s.prefs.ind.swing, 5);
  assert.equal(s.prefs.ind.emaLen, 2);
  const anchor = (a) => St.backfill({ v: 2, id: "c", prefs: { ind: { termsAnchor: a } } }).prefs.ind.termsAnchor;
  assert.equal(anchor("4h"), "4h");
  assert.equal(anchor("1M"), "1M");
  assert.equal(anchor("W"), "1w");   // 0.8.2 stored D / W / M
  assert.equal(anchor("H4"), "auto");
  assert.equal(anchor(42), "auto");
  assert.equal(St.backfill({ v: 2, id: "c", prefs: { ind: "junk" } }).prefs.ind.swing, 2);
  // A session saved before SMT existed has it off; a stored `true` is kept.
  assert.equal(St.backfill({ v: 2, id: "d", prefs: { ind: { structure: true } } }).prefs.ind.smt, false);
  assert.equal(St.backfill({ v: 2, id: "e", prefs: { ind: { smt: true } } }).prefs.ind.smt, true);
  // Following held levels is on unless it was switched off.
  assert.equal(St.backfill({ v: 2, id: "f", prefs: { ind: { smt: true } } }).prefs.ind.smtFollow, true);
  assert.equal(St.backfill({ v: 2, id: "g", prefs: { ind: { smtFollow: false } } }).prefs.ind.smtFollow, false);
  assert.equal(St.backfill({ v: 2, id: "h", prefs: { ind: { smtFollow: "no" } } }).prefs.ind.smtFollow, true);
});

test("TradingView indicator settings: fresh, backfilled, cleaned, kept through a load", () => {
  const TS = require("../assets/js/tvschema.js");
  assert.deepEqual(St.fresh().prefs.tv, TS.prefs(null));
  assert.deepEqual(St.backfill({ v: 2, id: "a" }).prefs.tv, TS.prefs(null));
  assert.deepEqual(St.backfill({ v: 2, id: "b", prefs: { tv: "junk" } }).prefs.tv, TS.prefs(null));
  const g = St.backfill({ v: 2, id: "c", prefs: { tv: { ranges: { on: "yes", v: { in_12: "x", bogus: 1 } } } } }).prefs.tv;
  assert.deepEqual(g, TS.prefs(null));
  const st = mem();
  const s = St.load(st);
  s.prefs.tv.ranges.on = true;
  s.prefs.tv.ranges.v.in_12 = 1;
  St.save(st, s);
  const back = St.load(st, s.id);
  assert.equal(back.prefs.tv.ranges.on, true);
  assert.equal(back.prefs.tv.ranges.v.in_12, 1);
  assert.equal(back.prefs.tv.sessions.on, false);
});

test("the layout is backfilled from the saved symbol and timeframe, and kept consistent", () => {
  assert.deepEqual(St.fresh("EURUSD").layout, { n: 1, active: 0, panes: [{ symbol: "EURUSD", tf: "5m" }],
    sync: { symbol: false, tf: false, crosshair: true, drawings: true } });
  const old = St.backfill({ v: 2, id: "a", symbol: "GBPUSD", tf: "1h" });
  assert.deepEqual(old.layout.panes, [{ symbol: "GBPUSD", tf: "1h" }]);
  const odd = St.backfill({ v: 2, id: "b", symbol: "EURUSD", tf: "5m",
    layout: { n: 4, active: 7, panes: [{ symbol: "EURUSD", tf: "15m" }], sync: { tf: true } } });
  assert.equal(odd.layout.n, 4);
  assert.equal(odd.layout.panes.length, 4);
  assert.equal(odd.layout.active, 0);
  assert.deepEqual(odd.layout.sync, { symbol: false, tf: true, crosshair: true, drawings: true });
  assert.equal(St.backfill({ v: 2, id: "c", layout: { n: 3 } }).layout.n, 1);
});

test("indPrefs keeps the hidden indicators: top-level keys set to true, nothing else", () => {
  assert.deepEqual(St.indPrefs(null).hidden, {});
  assert.deepEqual(St.indPrefs({ fvg: true }).hidden, {});
  const h = St.indPrefs({ hidden: { fvg: true, ema: true, smt: true, vwap: "true", asia: 1, nope: true, fvgFilled: true, swing: true } }).hidden;
  assert.deepEqual(h, { fvg: true, ema: true, smt: true });
  assert.deepEqual(St.indPrefs({ hidden: "junk" }).hidden, {});
  assert.deepEqual(St.indPrefs({ hidden: [true] }).hidden, {});
  const all = ["asia", "pdhl", "midnight", "fvg", "structure", "terms", "ema", "vwap", "smt"];
  const both = {};
  all.forEach((k) => { both[k] = true; });
  assert.deepEqual(St.indPrefs({ hidden: both }).hidden, both);
});

test("the legend's collapsed flag: false unless stored as true; an old session loads expanded and visible", () => {
  assert.equal(St.fresh().prefs.legendCollapsed, false);
  const old = St.backfill(Object.assign(St.fresh(), { prefs: { costs: "light", ind: { fvg: true }, tv: { ranges: { on: true } } } }));
  assert.equal(old.prefs.legendCollapsed, false);
  assert.deepEqual(old.prefs.ind.hidden, {});
  assert.equal(old.prefs.tv.ranges.hidden, false);
  assert.equal(St.backfill(Object.assign(St.fresh(), { prefs: { legendCollapsed: true } })).prefs.legendCollapsed, true);
  assert.equal(St.backfill(Object.assign(St.fresh(), { prefs: { legendCollapsed: "yes" } })).prefs.legendCollapsed, false);
});
