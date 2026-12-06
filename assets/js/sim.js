/* ==========================================================================
   "What if" simulators. A closed trade is re-priced from the order as it was
   placed, on the same bars, by ReplayFill.resolve — never from summary
   statistics. Manual edits made during the trade are not replayed.
   ========================================================================== */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var F = node ? require("./fill.js") : root.ReplayFill;
  var C = node ? require("./costs.js") : root.ReplayCosts;
  var O = node ? require("./orders.js") : root.ReplayOrders;

  function orderFromRow(row) {
    if (!row || row.legacy || !row.sim || row.sim.entry == null) return null;
    return {
      dir: row.dir, type: row.type || "market", entry: row.sim.entry, sl: row.sl,
      targets: (row.targets || []).map(function (t) { return { price: t.price, pct: t.pct }; }),
      lots: row.lots, pip: row.sim.pip, pipValue: row.sim.pipValue, be: row.sim.be || null,
      costs: row.sim.costs, actions: [],
    };
  }
  function apply(o, change) {
    var side = o.dir === "long" ? 1 : -1, risk = Math.abs(o.entry - o.sl);
    if (change && change.stopScale != null) o.sl = o.entry - side * risk * change.stopScale;
    if (change && change.rr != null) o.targets = [{ price: o.entry + side * risk * change.rr, pct: 1 }];
    return o;
  }
  /* `untilTs`: the owning session's clock. Bars after it have not been replayed yet, so they
     are cut before resolving and a trade still running there is reported as open. */
  function reprice(row, bars, change, untilTs) {
    var o = orderFromRow(row);
    if (!o) return null;
    if (untilTs != null) bars = bars.slice(0, O.idxAt(bars, untilTs) + 1);
    apply(o, change);
    o.placedIdx = O.idxAt(bars, row.placedTime);
    if (o.placedIdx < 0 || bars[o.placedIdx].time !== row.placedTime) return null;
    var r = F.resolve(o, bars, bars.length - 1, C.model(o.costs, o.pip));
    return { status: r.status, r: r.r, cash: r.realizedCash, reason: r.reason,
      exitTime: r.exitIdx >= 0 ? bars[r.exitIdx].time : null };
  }
  function months(row, extra) {
    var a = new Date(row.placedTime * 1000), b = new Date(row.exitTime * 1000), out = [];
    var end = b.getUTCFullYear() * 12 + b.getUTCMonth() + (extra || 0);
    for (var k = a.getUTCFullYear() * 12 + a.getUTCMonth(); k <= end; k++) {
      out.push(Math.floor(k / 12) + "-" + (k % 12 < 9 ? "0" : "") + (k % 12 + 1));
    }
    return out;
  }
  /* A further target can outlive the original exit, so an RR run loads two more months, but
     never re-prices past `clockOf(row)` (the row's session clock; null for no cap). */
  function run(rows, loadBars, change, clockOf) {
    var out = { n: 0, skipped: 0, unresolved: 0, cancelled: 0, baseR: 0, simR: 0, rows: [] };
    var extra = change && change.rr != null ? 2 : 0;
    return rows.reduce(function (chain, row) {
      return chain.then(function () {
        if (!orderFromRow(row)) { out.skipped += 1; return null; }
        return loadBars(row.symbol, months(row, extra), row.clock === "m1" ? "1m" : "5m").then(function (bars) {
          var res = reprice(row, bars, change, clockOf ? clockOf(row) : null);
          if (!res) { out.skipped += 1; return; }
          if (res.status !== "closed") {
            // A resting order the engine cancelled, or one that never reached its entry, never filled with these levels.
            if (res.status === "cancelled" || res.status === "pending") out.cancelled += 1; else out.unresolved += 1;
            out.rows.push({ key: row.key, r0: row.r, r1: null, status: res.status });
            return;
          }
          out.n += 1; out.baseR += row.r; out.simR += res.r;
          out.rows.push({ key: row.key, r0: row.r, r1: res.r, status: res.status });
        });
      });
    }, Promise.resolve()).then(function () { return out; });
  }

  var api = { orderFromRow: orderFromRow, reprice: reprice, months: months, run: run };
  if (node) module.exports = api;
  else root.ReplaySim = api;
})(this);
