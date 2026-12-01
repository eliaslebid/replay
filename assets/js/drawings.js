/* ==========================================================================
   Drawings: the persisted shape of a chart drawing and an undo/redo stack of
   create / modify / remove commands. Pure — app.js applies commands to the chart.
   ========================================================================== */
(function (root) {
  "use strict";
  var seq = 0;

  function clone(x) { return x == null ? x : JSON.parse(JSON.stringify(x)); }

  function serialize(ov) {
    return {
      id: ov.id,
      name: ov.name,
      points: (ov.points || []).map(function (p) { return { timestamp: p.timestamp, value: p.value }; }),
      styles: ov.styles == null ? null : clone(ov.styles),
      lock: !!ov.lock,
      visible: ov.visible !== false,
      extendData: ov.extendData == null ? null : clone(ov.extendData),
    };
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
  function dateRangeText(t0, t1, tfSec) {
    var secs = Math.abs(t1 - t0), bars = Math.round(secs / tfSec);
    var d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
    return bars + " bars · " + (d ? d + "d " : "") + h + "h " + m + "m";
  }

  var api = { serialize: serialize, apply: apply, createStack: createStack, newId: newId,
    priceRangeText: priceRangeText, dateRangeText: dateRangeText };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayDrawings = api;
})(this);
