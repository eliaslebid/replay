/* ==========================================================================
   Session persistence (localStorage). The index holds many named
   sessions (phase 3); `current` is the one the app opens.
   v1 keys (smcreplay.journal.v1 / smcreplay.session.v1) are migrated once
   and left in place as a read-only backup.
   ========================================================================== */
(function (root) {
  "use strict";
  var INDEX = "smcreplay.sessions.v1", PREFIX = "smcreplay.s.";
  var V1_JOURNAL = "smcreplay.journal.v1", V1_SESSION = "smcreplay.session.v1";
  var LEGACY_ACCOUNT = 100000;

  function read(st, key) {
    try { var raw = st.getItem(key); return raw == null ? null : JSON.parse(raw); } catch (e) { return null; }
  }
  function write(st, key, val) {
    try { st.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function fresh(symbol, id, name) {
    return {
      v: 2, id: id || "default", name: name || "Default", startBalance: 100000, createdAt: null,
      symbols: symbol ? [symbol] : [], symbol: symbol || null, tf: "5m", start: null, clockTs: null,
      book: { orders: [], seq: 0 }, journal: [], booked: {},
      drawings: {},
      prop: null, propState: null, status: null, statusReason: null, strategyId: null,
      prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" },
    };
  }
  function migrate(st) {
    var s = fresh();
    var j = read(st, V1_JOURNAL) || [];
    s.journal = j.map(function (r) {
      var out = {};
      Object.keys(r).forEach(function (k) { out[k] = r[k]; });
      out.cash = Math.round(r.r * LEGACY_ACCOUNT * (r.risk || 1)) / 100;
      out.costs = "research-v1";
      out.legacy = true;
      return out;
    });
    var old = read(st, V1_SESSION);
    if (old) { s.symbol = old.symbol; s.symbols = old.symbol ? [old.symbol] : []; s.tf = old.tf || "5m"; s.cursor = old.cursor; s.start = old.start; }
    return s;
  }
  /* Sessions written by an older release gain the fields added since; nothing is dropped. */
  function backfill(s) {
    var f = fresh();
    Object.keys(f).forEach(function (k) { if (s[k] === undefined) s[k] = f[k]; });
    if (!s.symbols.length && s.symbol) s.symbols = [s.symbol];
    if (!s.prefs.costsBySymbol) s.prefs.costsBySymbol = {};
    return s;
  }
  function load(st, id) {
    var idx = read(st, INDEX);
    var want = id || (idx && (idx.current || (idx.ids && idx.ids[0])));
    if (want) {
      var s = read(st, PREFIX + want);
      if (s && s.v === 2) return backfill(s);
    }
    if (id) return null;
    var hasV1 = read(st, V1_JOURNAL) != null || read(st, V1_SESSION) != null;
    var out = hasV1 ? migrate(st) : fresh();
    save(st, out);
    return out;
  }
  function save(st, s, keepCurrent) {
    var ok = write(st, PREFIX + s.id, s);
    var idx = read(st, INDEX) || { current: null, ids: [] };
    if (!idx.ids) idx.ids = [];
    if (idx.ids.indexOf(s.id) === -1) idx.ids.push(s.id);
    if (!keepCurrent || !idx.current) idx.current = s.id;
    return write(st, INDEX, idx) && ok;
  }

  var api = { INDEX: INDEX, PREFIX: PREFIX, load: load, save: save, fresh: fresh, backfill: backfill, read: read, write: write };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayStore = api;
})(this);
