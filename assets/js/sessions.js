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
  var OTHER_KEYS = ["smcreplay.strategies.v1", "smcreplay.favtools", "smcreplay.railtools", "smcreplay.candles", "smcreplay.ui",
    "smcreplay.journal.v1", "smcreplay.session.v1"];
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
  var FULL = "Browser storage is full — export old sessions and delete them.";
  /* Store a session or throw. A session that did not exist before leaves nothing half-written
     behind (its record, or an index entry pointing at one); an existing one keeps its old copy. */
  function persist(st, s, isNew) {
    if (St.save(st, s, true)) return s;
    if (isNew) {
      try {
        st.removeItem(St.PREFIX + s.id);
        var idx = index(st);
        idx.ids = idx.ids.filter(function (x) { return x !== s.id; });
        St.write(st, St.INDEX, idx);
      } catch (e) { /* storage is failing anyway; the list skips an unreadable entry */ }
    }
    throw new Error(FULL);
  }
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
          strategyId: s.strategyId, clock: s.clock, current: idx.current === id, bytes: raw ? raw.length * 2 : 0 };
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
    return persist(st, s, true);
  }
  function duplicate(st, id) {
    var s = clone(must(st, id));
    s.id = newId();
    s.name = s.name + " copy";
    s.createdAt = Date.now();
    return persist(st, s, true);
  }
  function rename(st, id, name) {
    var s = must(st, id), n = String(name || "").trim();
    if (!n) throw new Error("A session needs a name.");
    s.name = n.slice(0, 60);
    return persist(st, s, false);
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
    if (t.checks !== undefined && t.checks !== null && !isObj(t.checks)) return false;
    if (t.notes !== undefined && t.notes !== null && typeof t.notes !== "string") return false;
    if (t.strategyId !== undefined && t.strategyId !== null && typeof t.strategyId !== "string") return false;
    return OPTIONAL_NUMBERS.every(function (k) { return t[k] === undefined || t[k] === null || finite(t[k]); });
  }
  /* Orders and drawings are rendered into the workspace's markup and fed to the engine, so
     every field either is used as markup-free data of the right type or the file is refused.
     0.4.0/0.5.0 orders carry placedIdx and action idx instead of times. */
  function isInt(v) { return finite(v) && v % 1 === 0; }
  function wellTarget(t) { return isObj(t) && finite(t.price) && finite(t.pct); }
  function wellAction(a) { return isObj(a) && (finite(a.ts) || (a.ts == null && finite(a.idx))) && typeof a.kind === "string"; }
  function wellOrder(o) {
    if (!isObj(o) || !isInt(o.id) || (o.dir !== "long" && o.dir !== "short")) return false;
    if (["market", "limit", "stop"].indexOf(o.type) === -1 || typeof o.symbol !== "string") return false;
    if (!finite(o.entry) || !finite(o.sl) || !finite(o.lots)) return false;
    if (!finite(o.placedTs) && !(o.placedTs == null && finite(o.placedIdx))) return false;
    if (!Array.isArray(o.targets) || !o.targets.every(wellTarget)) return false;
    if (!Array.isArray(o.actions) || !o.actions.every(wellAction)) return false;
    return o.digits === undefined || (isInt(o.digits) && o.digits >= 0 && o.digits <= 10);
  }
  function wellDrawing(d) {
    if (!isObj(d) || typeof d.id !== "string" || typeof d.name !== "string" || !Array.isArray(d.points)) return false;
    return [d.lock, d.visible, d.ref].every(function (b) { return b === undefined || typeof b === "boolean"; });
  }
  function fraction(v, lo, hi) { return finite(v) && v > lo && v <= hi; }
  function wellProp(p) {
    return isObj(p) && fraction(p.dailyLossPct, 0, 1) && fraction(p.maxLossPct, 0, 1) && finite(p.targetPct) && p.targetPct >= 0 && p.targetPct <= 10;
  }
  function wellFormed(s) {
    if (s.id !== undefined && !(typeof s.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(s.id))) return false;
    if (s.journal !== undefined && !(Array.isArray(s.journal) && s.journal.every(wellRow))) return false;
    if (s.symbols !== undefined && !Array.isArray(s.symbols)) return false;
    if (s.book !== undefined && !(isObj(s.book) && Array.isArray(s.book.orders) && s.book.orders.every(wellOrder) &&
      finite(s.book.seq))) return false;
    if (s.prefs !== undefined && !isObj(s.prefs)) return false;
    if (s.drawings !== undefined && !(isObj(s.drawings) && Object.keys(s.drawings).every(function (k) {
      return Array.isArray(s.drawings[k]) && s.drawings[k].every(wellDrawing);
    }))) return false;
    if (s.prop !== undefined && s.prop !== null && !wellProp(s.prop)) return false;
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
    return persist(st, s, true);
  }

  /* --- strategies: a named checklist of rules, shared by the sessions that pick it --------- */
  var STRATS = "smcreplay.strategies.v1";
  function strategies(st) { var l = St.read(st, STRATS); return Array.isArray(l) ? l : []; }
  function strategy(st, id) {
    return strategies(st).filter(function (s) { return s.id === id; })[0] || null;
  }
  /* One rule per line; a leading "*" marks it required. A line whose text matches a rule
     in `previous` keeps that rule's id. */
  function parseRules(text, previous) {
    var old = Object.create(null), used = Object.create(null);   // rule text is free-form: "constructor" must not hit a prototype
    (previous || []).forEach(function (r) { old[r.text] = r.id; used[r.id] = true; });
    var n = 0;
    function fresh() { do { n += 1; } while (used["r" + n]); used["r" + n] = true; return "r" + n; }
    return String(text || "").split("\n").map(function (line) {
      var t = line.trim(), required = t.charAt(0) === "*";
      if (required) t = t.slice(1).trim();
      return t ? { text: t.slice(0, 120), required: required } : null;
    }).filter(Boolean).map(function (r) {
      var keep = old[r.text];
      if (keep) delete old[r.text];           // two identical lines must not share an id
      return { id: keep || fresh(), text: r.text, required: r.required };
    });
  }
  function rulesText(s) {
    return ((s && s.rules) || []).map(function (r) { return (r.required ? "* " : "") + r.text; }).join("\n");
  }
  function saveStrategy(st, s) {
    var name = String((s && s.name) || "").trim();
    if (!name) throw new Error("A strategy needs a name.");
    var rules = ((s && s.rules) || []).filter(function (r) { return r && r.text; });
    if (!rules.length) throw new Error("A strategy needs at least one rule.");
    var out = { id: s.id || "st" + newId(), name: name.slice(0, 60), rules: rules };
    var list = strategies(st).filter(function (x) { return x.id !== out.id; });
    list.push(out);
    St.write(st, STRATS, list);
    return out;
  }
  function removeStrategy(st, id) {
    St.write(st, STRATS, strategies(st).filter(function (s) { return s.id !== id; }));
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

  var api = { list: list, get: get, create: create, duplicate: duplicate, rename: rename, remove: remove,
    setCurrent: setCurrent, exportJson: exportJson, importJson: importJson, quota: quota, overQuota: overQuota,
    QUOTA_WARN: QUOTA_WARN, newId: newId, strategies: strategies, strategy: strategy,
    saveStrategy: saveStrategy, removeStrategy: removeStrategy, parseRules: parseRules, rulesText: rulesText };
  if (node) module.exports = api;
  else root.ReplaySessions = api;
})(this);
