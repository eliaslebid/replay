/* ==========================================================================
   Session persistence (localStorage). One session in phase 1; the index is
   already a list so phase 3's named sessions need no second migration.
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
  function fresh(symbol) {
    return {
      v: 2, id: "default", name: "Default", startBalance: 100000,
      symbol: symbol || null, tf: "5m", start: null, cursor: null,
      book: { orders: [], seq: 0 }, journal: [], booked: {},
      drawings: {},
      prefs: { costs: "research", custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" },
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
    if (old) { s.symbol = old.symbol; s.tf = old.tf || "5m"; s.cursor = old.cursor; s.start = old.start; }
    return s;
  }
  function load(st) {
    var idx = read(st, INDEX);
    if (idx && idx.current) {
      var s = read(st, PREFIX + idx.current);
      if (s && s.v === 2) { if (!s.drawings) s.drawings = {}; return s; }
    }
    var hasV1 = read(st, V1_JOURNAL) != null || read(st, V1_SESSION) != null;
    var out = hasV1 ? migrate(st) : fresh();
    save(st, out);
    return out;
  }
  function save(st, s) {
    write(st, PREFIX + s.id, s);
    var idx = read(st, INDEX) || { current: s.id, ids: [] };
    if (!idx.ids || !idx.ids.length) idx.ids = [];
    if (idx.ids.indexOf(s.id) === -1) idx.ids.push(s.id);
    idx.current = s.id;
    write(st, INDEX, idx);
  }

  var api = { INDEX: INDEX, PREFIX: PREFIX, load: load, save: save, fresh: fresh };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayStore = api;
})(this);
