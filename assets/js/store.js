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
  var TV = typeof module !== "undefined" && module.exports ? require("./tvschema.js") : root.ReplayTvSchema;

  function read(st, key) {
    try { var raw = st.getItem(key); return raw == null ? null : JSON.parse(raw); } catch (e) { return null; }
  }
  function write(st, key, val) {
    try { st.setItem(key, JSON.stringify(val)); return true; } catch (e) { return false; }
  }
  function fresh(symbol, id, name) {
    return {
      v: 2, id: id || "default", name: name || "Default", rev: 0, startBalance: 100000, createdAt: null,
      symbols: symbol ? [symbol] : [], symbol: symbol || null, tf: "5m", start: null, clockTs: null, clock: null,
      layout: layoutOf(null, symbol || null, "5m"),
      book: { orders: [], seq: 0 }, journal: [], booked: {},
      drawings: {},
      prop: null, propState: null, status: null, statusReason: null, strategyId: null,
      prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock",
        ind: indPrefs(null), tv: TV.prefs(null), legendCollapsed: false },
    };
  }
  /* The indicator panel's settings, from whatever was stored: a toggle is on only when it
     is `true`, except those kept on unless switched off; the swing strength is a whole
     number in 1-5, the EMA length one in 2-400; the term levels' anchor goes through anchorPref.
     `hidden` holds the indicators kept on the chart but not drawn
     (the legend's eye): top-level keys set to `true`, nothing else. */
  var IND_ON = ["asia", "pdhl", "midnight", "fvg", "fvgFilled", "structure", "terms", "ema", "vwap", "smt"];
  var IND_KEPT_ON = ["smtFollow"];   // on unless switched off
  var IND_NUM = { swing: [1, 5, 2], emaLen: [2, 400, 20] };
  var IND_TOP = ["asia", "pdhl", "midnight", "fvg", "structure", "terms", "ema", "vwap", "smt"];
  var IND_PICK = {};
  /* The term levels' anchor: "auto" or a timeframe id ("15m", "4h", "1d", "1w", "1M"; the
     app checks it against the manifest). 0.8.2 stored D / W / M. */
  var ANCHOR_OLD = { D: "1d", W: "1w", M: "1M" };
  function anchorPref(v) {
    if (ANCHOR_OLD[v]) return ANCHOR_OLD[v];
    return typeof v === "string" && /^\d{1,3}[mhdwM]$/.test(v) ? v : "auto";
  }
  function indPrefs(x) {
    var src = x && typeof x === "object" ? x : {}, out = {};
    IND_ON.forEach(function (k) { out[k] = src[k] === true; });
    IND_KEPT_ON.forEach(function (k) { out[k] = src[k] !== false; });
    Object.keys(IND_NUM).forEach(function (k) {
      var r = IND_NUM[k], v = Math.round(Number(src[k]));
      out[k] = src[k] == null || src[k] === "" || !isFinite(v) ? r[2] : Math.min(r[1], Math.max(r[0], v));
    });
    Object.keys(IND_PICK).forEach(function (k) { out[k] = IND_PICK[k].indexOf(src[k]) >= 0 ? src[k] : IND_PICK[k][0]; });
    out.termsAnchor = anchorPref(src.termsAnchor);
    var hid = src.hidden && typeof src.hidden === "object" ? src.hidden : {};
    out.hidden = {};
    IND_TOP.forEach(function (k) { if (hid[k] === true) out.hidden[k] = true; });
    return out;
  }
  /* The chart layout: 1, 2 or 4 panes on one clock, each { symbol, tf }; `active` is the
     pane the top bar, the ticket and the tools work on. Whatever was stored is brought back
     into shape: an unknown count is 1, the pane list is padded (the first pane's symbol at
     the next of 5m, 15m, 1h, 4h not yet shown) or trimmed to the count, and `active` points
     at a pane that exists. Without a stored layout, the one pane is `symbol` at `tf`. */
  var LAYOUT_N = [1, 2, 4], LAYOUT_TFS = ["5m", "15m", "1h", "4h"];
  var SYNC = { symbol: false, tf: false, crosshair: true, drawings: true };
  function layoutOf(x, symbol, tf) {
    var src = x && typeof x === "object" ? x : null;
    var n = src && LAYOUT_N.indexOf(src.n) >= 0 ? src.n : 1;
    var panes = (src && Array.isArray(src.panes) ? src.panes : []).filter(function (p) {
      return p && typeof p === "object";
    }).slice(0, n).map(function (p) {
      return { symbol: typeof p.symbol === "string" ? p.symbol : null, tf: typeof p.tf === "string" ? p.tf : "5m" };
    });
    if (!panes.length) panes.push({ symbol: symbol || null, tf: typeof tf === "string" ? tf : "5m" });
    while (panes.length < n) panes.push({ symbol: panes[0].symbol, tf: nextTf(panes) });
    var active = src && typeof src.active === "number" && src.active % 1 === 0 && src.active >= 0 && src.active < n ? src.active : 0;
    var sync = {}, given = src && src.sync && typeof src.sync === "object" ? src.sync : {};
    Object.keys(SYNC).forEach(function (k) { sync[k] = typeof given[k] === "boolean" ? given[k] : SYNC[k]; });
    return { n: n, active: active, panes: panes, sync: sync };
  }
  /* The first of 5m, 15m, 1h, 4h no pane shows (5m when all are). */
  function nextTf(panes) {
    var shown = panes.map(function (p) { return p.tf; });
    return LAYOUT_TFS.filter(function (t) { return shown.indexOf(t) < 0; })[0] || LAYOUT_TFS[0];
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
    var f = fresh(), layout = s.layout;
    Object.keys(f).forEach(function (k) { if (s[k] === undefined) s[k] = f[k]; });
    if (!s.symbols.length && s.symbol) s.symbols = [s.symbol];
    Object.keys(f.prefs).forEach(function (k) { if (s.prefs[k] === undefined || (k === "costsBySymbol" && !s.prefs[k])) s.prefs[k] = f.prefs[k]; });
    s.prefs.ind = indPrefs(s.prefs.ind);
    s.prefs.tv = TV.prefs(s.prefs.tv);
    s.prefs.legendCollapsed = s.prefs.legendCollapsed === true;
    s.layout = layoutOf(layout, s.symbol, s.tf);
    // The clock is fixed when a session starts. One saved before 0.7.0 was traded on M5.
    if (s.clock !== "m1" && s.clock !== "m5") s.clock = s.clockTs != null || s.cursor != null ? "m5" : null;
    s.rev = revOf(s);
    return s;
  }
  /* The revision counter of a stored session: every save bumps it, so a tab that holds an
     older copy can tell that someone else wrote the session since it read it. */
  function revOf(s) { return typeof s.rev === "number" && s.rev >= 0 && s.rev % 1 === 0 ? s.rev : 0; }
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
    var before = s.rev;
    s.rev = revOf(s) + 1;
    var ok = write(st, PREFIX + s.id, s);
    if (!ok) s.rev = before;    // nothing stored: the copy still matches the record
    var idx = read(st, INDEX) || { current: null, ids: [] };
    if (!idx.ids) idx.ids = [];
    if (idx.ids.indexOf(s.id) === -1) idx.ids.push(s.id);
    if (!keepCurrent || !idx.current) idx.current = s.id;
    return write(st, INDEX, idx) && ok;
  }

  /* True when the stored record of `s` is gone or carries another rev than `s`: writing `s`
     now would undo what another tab (or the sessions page) changed, or resurrect a deleted session. */
  function stale(st, s) {
    var cur = read(st, PREFIX + s.id);
    return !cur || typeof cur !== "object" || revOf(cur) !== revOf(s);
  }

  /* The theme of the session the app would open, read without creating or writing anything
     (the sessions and analytics pages only need the colours). No session: dark. */
  function theme(st) {
    var idx = read(st, INDEX);
    var id = idx && (idx.current || (Array.isArray(idx.ids) && idx.ids[0]));
    var s = id ? read(st, PREFIX + id) : null;
    return s && s.prefs && s.prefs.theme === "light" ? "light" : "dark";
  }

  var api = { INDEX: INDEX, PREFIX: PREFIX, load: load, save: save, stale: stale, theme: theme, fresh: fresh, backfill: backfill, indPrefs: indPrefs, layoutOf: layoutOf, nextTf: nextTf, read: read, write: write };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayStore = api;
})(this);
