/* ==========================================================================
   Drawings: the persisted shape of a chart drawing and an undo/redo stack of
   create / modify / remove commands. Pure — app.js applies commands to the chart.
   A point is { timestamp (ms, real UTC), value }; a point right of the last bar is
   an ordinary later time, which chartkit.js places by the bar length. A drawing made on
   the reference pane says `ref: true`; its values are prices of the reference.
   ========================================================================== */
(function (root) {
  "use strict";
  var seq = 0;

  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

  function finite(x) { return typeof x === "number" && isFinite(x); }

  /* `madeAt` is the replay bar time (seconds) the drawing was made at: it is only
     shown from that bar on, so an earlier date never shows a level drawn later. */
  function serialize(ov) {
    var out = {
      id: ov.id,
      name: ov.name,
      points: (ov.points || []).map(function (p) { return { timestamp: p.timestamp, value: p.value }; }),
      styles: ov.styles == null ? null : clone(ov.styles),
      lock: !!ov.lock,
      visible: ov.visible !== false,
      extendData: ov.extendData == null ? null : clone(ov.extendData),
      madeAt: finite(ov.madeAt) ? ov.madeAt : null,
    };
    if (ov.ref === true) out.ref = true;   // made on the reference (dollar index) pane, not on the candles
    return out;
  }

  function apply(list, cmd) {
    if (cmd.op === "create") return list.concat([clone(cmd.after)]);
    if (cmd.op === "remove") return list.filter(function (d) { return d.id !== cmd.before.id; });
    if (cmd.op === "modify") return list.map(function (d) { return d.id === cmd.after.id ? clone(cmd.after) : d; });
    throw new Error("unknown drawing op " + cmd.op);
  }

  function inverse(c) {
    var op = c.op === "create" ? "remove" : c.op === "remove" ? "create" : "modify";
    return { op: op, before: clone(c.after), after: clone(c.before) };
  }

  function createStack(limit) {
    var cap = limit || 200, undos = [], redos = [];
    return {
      push: function (cmd) { undos.push(clone(cmd)); if (undos.length > cap) undos.shift(); redos = []; },
      undo: function () { var c = undos.pop(); if (!c) return null; redos.push(c); return inverse(c); },
      redo: function () { var c = redos.pop(); if (!c) return null; undos.push(c); return clone(c); },
      clear: function () { undos = []; redos = []; },
      size: function () { return { undo: undos.length, redo: redos.length }; },
    };
  }

  function newId() { seq += 1; return "d" + Date.now().toString(36) + seq.toString(36); }

  function priceRangeText(v0, v1, pip, pipValue1Lot) {
    var pips = Math.round(((v1 - v0) / pip) * 10) / 10;
    var cash = Math.abs(pips) * pipValue1Lot;
    return (pips >= 0 ? "+" : "−") + Math.abs(pips).toFixed(1) + " pips · $" + cash.toFixed(2) + " /lot";
  }
  /* A price range where there are no pips or lots (an index): the move in points and percent. */
  function pointRangeText(v0, v1, digits) {
    var d = v1 - v0, sign = d >= 0 ? "+" : "\u2212";
    return sign + Math.abs(d).toFixed(digits) + " (" + sign + (v0 ? Math.abs(d / v0 * 100) : 0).toFixed(2) + "%)";
  }
  /* `bars` overrides the nominal count (D1/W1/MN candles are not a fixed length). */
  function dateRangeText(t0, t1, tfSec, bars) {
    var secs = Math.abs(t1 - t0);
    if (bars == null) bars = Math.round(secs / tfSec);
    var d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
    return bars + " bars · " + (d ? d + "d " : "") + h + "h " + m + "m";
  }

  /* Candles between two times (seconds), given the ascending candle opens: the
     difference of the candles holding each end. Past either end of `times` the
     count is extrapolated at `tfSec` and returned as "≈n". */
  function countCandles(times, t0, t1, tfSec) {
    var approx = false, n = times.length;
    function idx(t) {
      if (!n) { approx = true; return Math.round(t / tfSec); }
      if (t < times[0]) { approx = true; return -Math.ceil((times[0] - t) / tfSec); }
      var lo = 0, hi = n - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (times[mid] <= t) lo = mid; else hi = mid - 1; }
      if (lo === n - 1 && t >= times[n - 1] + tfSec) { approx = true; return n - 1 + Math.floor((t - times[n - 1]) / tfSec); }
      return lo;
    }
    var k = Math.abs(idx(t1) - idx(t0));
    return approx ? "\u2248" + k : k;
  }

  var api = { serialize: serialize, apply: apply, createStack: createStack, newId: newId,
    priceRangeText: priceRangeText, pointRangeText: pointRangeText, dateRangeText: dateRangeText, countCandles: countCandles };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayDrawings = api;
})(this);
