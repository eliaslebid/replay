/* ==========================================================================
   Named sessions over the store index. Pure: `st` is any storage-like object
   with getItem / setItem / removeItem. Export and import as a JSON file is
   the only "sync" there is; nothing leaves the browser.
   ========================================================================== */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var St = node ? require("./store.js") : root.ReplayStore;
  var FORMAT = "smcreplay.session";
  var OTHER_KEYS = ["smcreplay.strategies.v1", "smcreplay.favtools", "smcreplay.journal.v1", "smcreplay.session.v1"];
  var QUOTA_WARN = 4 * 1024 * 1024;
  var counter = 0;

  function newId() {
    counter += 1;
    return "s" + Date.now().toString(36) + counter.toString(36) + Math.floor(Math.random() * 46656).toString(36);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  function index(st) {
    var i = St.read(st, St.INDEX) || { current: null, ids: [] };
    if (!i.ids) i.ids = [];
    return i;
  }
  function get(st, id) { return St.load(st, id); }
  function must(st, id) {
    var s = get(st, id);
    if (!s) throw new Error("Unknown session " + id + ".");
    return s;
  }

  function list(st) {
    var idx = index(st);
    return idx.ids.map(function (id) {
      try {
        var raw = st.getItem(St.PREFIX + id);
        var s = get(st, id);
        if (!s) return null;
        var net = s.journal.reduce(function (a, r) { return r.legacy ? a : a + (r.cash || 0); }, 0);
        return { id: s.id, name: s.name, startBalance: s.startBalance, symbols: s.symbols.slice(), start: s.start,
          createdAt: s.createdAt, trades: s.journal.length, net: net, status: s.status, prop: s.prop,
          strategyId: s.strategyId, current: idx.current === id, bytes: raw ? raw.length * 2 : 0 };
      } catch (e) {
        return null;    // an unreadable session must not take the whole list down
      }
    }).filter(Boolean);
  }

  function create(st, o) {
    o = o || {};
    var syms = (o.symbols || []).slice();
    var s = St.fresh(syms[0] || null, newId(), String(o.name || "").trim() || "Session");
    s.symbols = syms;
    s.createdAt = o.now != null ? o.now : Date.now();
    if (o.startBalance > 0) s.startBalance = o.startBalance;
    if (o.start) s.start = o.start;
    if (o.costs) s.prefs.costs = o.costs;
    if (o.prop) s.prop = { dailyLossPct: o.prop.dailyLossPct, maxLossPct: o.prop.maxLossPct, targetPct: o.prop.targetPct || 0 };
    if (o.strategyId) s.strategyId = o.strategyId;
    St.save(st, s, true);
    return s;
  }
  function duplicate(st, id) {
    var s = clone(must(st, id));
    s.id = newId();
    s.name = s.name + " copy";
    s.createdAt = Date.now();
    St.save(st, s, true);
    return s;
  }
  function rename(st, id, name) {
    var s = must(st, id), n = String(name || "").trim();
    if (!n) throw new Error("A session needs a name.");
    s.name = n.slice(0, 60);
    St.save(st, s, true);
    return s;
  }
  function remove(st, id, force) {
    var idx = index(st);
    if (idx.current === id && !force) throw new Error("That session is open. Open another one first.");
    st.removeItem(St.PREFIX + id);
    idx.ids = idx.ids.filter(function (x) { return x !== id; });
    if (idx.current === id) idx.current = idx.ids[0] || null;
    St.write(st, St.INDEX, idx);
  }
  function setCurrent(st, id) {
    must(st, id);
    var idx = index(st);
    idx.current = id;
    St.write(st, St.INDEX, idx);
  }

  /* A field that is absent is filled by backfill (older exports); one that is present must have its shape. */
  function isObj(v) { return v !== null && typeof v === "object" && !Array.isArray(v); }
  function finite(v) { return typeof v === "number" && isFinite(v); }
  /* Every row feeds the journal box and the analytics page, so its numbers must be numbers. */
  var OPTIONAL_NUMBERS = ["cash", "placedTime", "fillTime", "mfeR", "maeR"];
  function wellRow(t) {
    if (!isObj(t) || !finite(t.r) || !finite(t.exitTime)) return false;
    if (t.tags !== undefined && t.tags !== null && !Array.isArray(t.tags)) return false;
    return OPTIONAL_NUMBERS.every(function (k) { return t[k] === undefined || t[k] === null || finite(t[k]); });
  }
  function wellFormed(s) {
    if (s.journal !== undefined && !(Array.isArray(s.journal) && s.journal.every(wellRow))) return false;
    if (s.symbols !== undefined && !Array.isArray(s.symbols)) return false;
    if (s.book !== undefined && !(isObj(s.book) && Array.isArray(s.book.orders))) return false;
    if (s.prefs !== undefined && !isObj(s.prefs)) return false;
    if (s.drawings !== undefined && !isObj(s.drawings)) return false;
    return true;
  }

  function exportJson(s) { return JSON.stringify({ format: FORMAT, version: 1, session: s }); }
  function importJson(st, text) {
    var doc = null;
    try { doc = JSON.parse(text); } catch (e) { doc = null; }
    if (!doc || doc.format !== FORMAT || !doc.session || doc.session.v !== 2 || !wellFormed(doc.session)) throw new Error("That is not a session file.");
    var s = St.backfill(clone(doc.session));
    if (!s.id || index(st).ids.indexOf(s.id) !== -1) {
      s.id = newId();
      s.name = s.name + " (imported)";
    }
    St.save(st, s, true);
    return s;
  }

  /* Bytes held by the app's own keys (UTF-16: two bytes per code unit). */
  function quota(st) {
    var keys = [St.INDEX].concat(OTHER_KEYS, index(st).ids.map(function (id) { return St.PREFIX + id; }));
    return keys.reduce(function (a, k) {
      var v = st.getItem(k);
      return v == null ? a : a + (k.length + v.length) * 2;
    }, 0);
  }
  function overQuota(st) { return quota(st) > QUOTA_WARN; }

  /* Drop what can be rebuilt or is empty. Never touches orders, journal rows or drawings in use. */
  function compact(s) {
    Object.keys(s.drawings || {}).forEach(function (k) { if (!s.drawings[k] || !s.drawings[k].length) delete s.drawings[k]; });
    var live = {};
    s.book.orders.forEach(function (o) { live[o.id] = true; });
    Object.keys(s.booked || {}).forEach(function (k) { if (!live[k]) delete s.booked[k]; });
    return s;
  }

  var api = { list: list, get: get, create: create, duplicate: duplicate, rename: rename, remove: remove,
    setCurrent: setCurrent, exportJson: exportJson, importJson: importJson, quota: quota, overQuota: overQuota,
    compact: compact, QUOTA_WARN: QUOTA_WARN, newId: newId };
  if (node) module.exports = api;
  else root.ReplaySessions = api;
})(this);
