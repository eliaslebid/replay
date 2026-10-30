/* ==========================================================================
   SMC Replay — order fills.

   One function decides what happened to an order, bar by bar, and both the
   live replay and the logged price call it, so the number you watch and the
   number you book can never disagree about *whether* or *when* you were in.

   Order type follows from where you put the entry relative to the close of the
   bar you placed it on:
     - at the close            -> market, filled at that close
     - better than the close   -> limit  (long below / short above)
     - worse than the close    -> stop   (long above / short below)

   A pending order fills only on a LATER bar that trades through the entry. On
   the fill bar the high/low cannot say what printed before the fill, so only
   the stop may trigger there — never the target. A pending order whose bar
   closes beyond the stop before it fills is cancelled: the setup is gone.

   Stop/target edits (dragging the bracket mid-trade) are recorded as
   {idx, sl?, tp?} and take effect from the bar AFTER the one they were made
   on, so moving a stop to breakeven can never re-write bars already seen.

   Pure functions over plain bar objects ({open, high, low, close}); no DOM.
   ========================================================================== */

(function (root) {
  "use strict";

  /** Entry within this many pips of the close counts as "at the close". */
  var MARKET_TOL_PIPS = 0.05;

  function orderType(dir, entry, refClose, pip) {
    var d = entry - refClose;
    if (Math.abs(d) < MARKET_TOL_PIPS * pip) return "market";
    var below = d < 0;
    if (dir === "long") return below ? "limit" : "stop";
    return below ? "stop" : "limit";
  }

  function touched(t, bar) {
    var long = t.dir === "long";
    if (t.type === "limit") return long ? bar.low <= t.entry : bar.high >= t.entry;
    return long ? bar.high >= t.entry : bar.low <= t.entry; // stop order
  }

  /** Fill price: the level, except a stop order that gaps through it fills at
      the open (you cannot buy below a price that never traded). A limit that
      gaps in your favour still fills at the level — conservative. */
  function fillPrice(t, bar) {
    if (t.type !== "stop") return t.entry;
    return t.dir === "long" ? Math.max(bar.open, t.entry) : Math.min(bar.open, t.entry);
  }

  /** Stop and target in force on bar i: the placed levels plus every edit
      made on a bar before i. */
  function levelsAt(t, i) {
    var lv = { sl: t.sl, tp: t.tp };
    (t.edits || []).forEach(function (e) {
      if (e.idx < i) {
        if (e.sl != null) lv.sl = e.sl;
        if (e.tp != null) lv.tp = e.tp;
      }
    });
    return lv;
  }

  function stopHit(t, bar, lv) { return t.dir === "long" ? bar.low <= lv.sl : bar.high >= lv.sl; }
  function targetHit(t, bar, lv) { return t.dir === "long" ? bar.high >= lv.tp : bar.low <= lv.tp; }

  /**
   * Walk bars[from..to] (inclusive) for an order placed on bar `t.placedIdx`.
   * Market orders are filled at placement; resolution starts on the next bar.
   *
   * Returns { status: "pending"|"open"|"closed"|"cancelled",
   *           fillIdx, fillPrice, exitIdx, reason, exitLevel }.
   */
  function resolve(t, bars, to) {
    var s = { status: "pending", fillIdx: -1, fillPrice: null, exitIdx: -1, reason: null, exitLevel: null };
    if (t.type === "market") {
      s.status = "open";
      s.fillIdx = t.placedIdx;
      s.fillPrice = t.entry;
    }
    var last = Math.min(to, bars.length - 1);
    for (var i = t.placedIdx + 1; i <= last; i++) {
      var b = bars[i];
      var lv = levelsAt(t, i);
      if (s.status === "pending") {
        if (touched(t, b)) {
          s.status = "open";
          s.fillIdx = i;
          s.fillPrice = fillPrice(t, b);
          if (stopHit(t, b, lv)) return close(s, i, "stop", lv.sl); // fill bar: stop only
          continue;
        }
        if (t.dir === "long" ? b.close < lv.sl : b.close > lv.sl) {
          s.status = "cancelled";
          s.exitIdx = i;
          s.reason = "invalidated";
          return s;
        }
        continue;
      }
      if (stopHit(t, b, lv)) return close(s, i, "stop", lv.sl); // stop first on a bar spanning both
      if (targetHit(t, b, lv)) return close(s, i, "target", lv.tp);
    }
    return s;
  }

  function close(s, i, reason, level) {
    s.status = "closed";
    s.exitIdx = i;
    s.reason = reason;
    s.exitLevel = level;
    return s;
  }

  var api = { orderType: orderType, resolve: resolve, levelsAt: levelsAt, MARKET_TOL_PIPS: MARKET_TOL_PIPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayFill = api;
})(this);
