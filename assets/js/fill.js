/* ==========================================================================
   Order / position engine — the one piece that must not flatter you.

   Port of smc_trading.backtest.execution (Position.resolve_bar,
   resolve_stop_only, the event engine's fill order), extended with the
   replay's manual actions. Rules:
     - market orders fill at the placement bar's close; resolution starts on
       the next bar;
     - limit/stop orders fill only on a LATER bar that trades through them;
       a stop order gapping through fills at the open;
     - on a pending order's fill bar only the stop may trigger;
     - a pending order whose bar closes beyond the stop is cancelled;
     - a bar spanning the stop and the next target books the stop;
     - targets are a ladder of {price, pct-of-initial}; the last leg takes
       the remainder; legs round like Python round(x, 2);
     - level actions (sl/targets/be) placed on bar i apply from bar i+1;
       market actions (close/cancel) execute at bar i's close, after that
       bar's stop/targets; a BE armed on bar i applies from bar i+1.
   Pure functions over plain bars ({open, high, low, close, session}).
   ========================================================================== */
(function (root) {
  "use strict";

  var MARKET_TOL_PIPS = 0.05;
  var ZERO = {
    name: "none",
    entryPrice: function (side, level) { return level; },
    exitPrice: function (side, level) { return level; },
    commission: function () { return 0; },
  };

  function orderType(dir, entry, refClose, pip) {
    var d = entry - refClose;
    if (Math.abs(d) < MARKET_TOL_PIPS * pip) return "market";
    var below = d < 0;
    if (dir === "long") return below ? "limit" : "stop";
    return below ? "stop" : "limit";
  }

  /** Python round(x, 2): correctly rounded on the exact double, ties to even. */
  function round2(x) {
    var neg = x < 0;
    var s = Math.abs(x).toFixed(40);
    var dot = s.indexOf(".");
    var frac = s.slice(dot + 1);
    var n = parseInt(s.slice(0, dot) + frac.slice(0, 2), 10);
    var rest = frac.slice(2);
    var up;
    if (rest.charAt(0) > "5") up = true;
    else if (rest.charAt(0) < "5") up = false;
    else up = /[1-9]/.test(rest.slice(1)) ? true : n % 2 === 1;
    if (up) n += 1;
    return (neg ? -n : n) / 100;
  }

  /** Accept the v1 shape ({tp, edits}) and fill defaults. */
  function normalize(o) {
    var targets = o.targets ? o.targets.slice() : (o.tp != null ? [{ price: o.tp, pct: 1 }] : []);
    var acts = (o.actions || []).slice();
    (o.edits || []).forEach(function (e) {
      if (e.sl != null) acts.push({ idx: e.idx, kind: "sl", value: e.sl });
      if (e.tp != null) acts.push({ idx: e.idx, kind: "targets", value: [{ price: e.tp, pct: 1 }] });
    });
    acts.sort(function (a, b) { return a.idx - b.idx; });
    return {
      dir: o.dir, type: o.type, entry: o.entry, placedIdx: o.placedIdx,
      lots: o.lots || 1, pip: o.pip || 0.0001, pipValue: o.pipValue || 10,
      sl: o.sl, targets: targets, be: o.be || null,
      level: acts.filter(function (a) { return a.kind === "sl" || a.kind === "targets" || a.kind === "be"; }),
      market: acts.filter(function (a) { return a.kind === "close" || a.kind === "cancel"; }),
    };
  }

  function resolve(o, bars, to, costs) {
    var n = normalize(o);
    var C = costs || ZERO;
    var side = n.dir === "long" ? 1 : -1;
    var lots0 = n.lots;
    var s = {
      status: "pending", fillIdx: -1, rawFill: null, fillPrice: null, riskRaw: 0,
      legs: [], remainingLots: lots0, realizedCash: 0, r: 0,
      exitIdx: -1, reason: null, exitLevel: null,
      mfeR: 0, maeR: 0, ambiguousBars: 0, beArmedIdx: -1,
      sl: n.sl, targets: n.targets.slice(),
    };
    var be = n.be, beStop = null, armNext = false, riskCash = 0, li = 0, onBe = false;
    var actSlIdx = -1;   // the bar a manually moved stop first takes effect on

    function applyLevel(i) {
      if (armNext) {
        // A BE stop only ever tightens: never overwrite a stop the user already moved past it.
        var better = side > 0 ? beStop > s.sl : beStop < s.sl;
        if (better) { s.sl = beStop; onBe = true; }
        armNext = false;
      }
      while (li < n.level.length && n.level[li].idx < i) {
        var a = n.level[li++];
        if (a.kind === "sl") { s.sl = a.value; onBe = false; actSlIdx = i; }
        else if (a.kind === "targets") s.targets = a.value.slice();
        else be = a.value;
      }
    }
    function stopHit(b) { return side > 0 ? b.low <= s.sl : b.high >= s.sl; }
    function reached(b, p) { return side > 0 ? b.high >= p : b.low <= p; }
    function touched(b) {
      if (n.type === "limit") return side > 0 ? b.low <= n.entry : b.high >= n.entry;
      return side > 0 ? b.high >= n.entry : b.low <= n.entry;
    }
    function fillLevel(b) {
      if (n.type !== "stop") return n.entry;
      return side > 0 ? Math.max(b.open, n.entry) : Math.min(b.open, n.entry);
    }
    function open(i, level, isMarket) {
      s.status = "open";
      s.fillIdx = i;
      s.rawFill = level;
      s.fillPrice = C.entryPrice(side, level, !!bars[i].session, isMarket);
      s.realizedCash -= C.commission(lots0);
      s.riskRaw = Math.abs(level - s.sl);
      riskCash = (Math.abs(s.fillPrice - s.sl) / n.pip) * n.pipValue * lots0;
    }
    function leg(i, level, lots, reason, isStop) {
      var px = C.exitPrice(side, level, !!bars[i].session, isStop);
      var cash = ((side * (px - s.fillPrice)) / n.pip) * n.pipValue * lots - C.commission(lots);
      s.realizedCash += cash;
      s.remainingLots = round2(s.remainingLots - lots);
      s.legs.push({ idx: i, level: level, price: px, lots: lots, reason: reason, cash: cash });
    }
    function finish(i, reason, level) {
      var partial = s.legs.some(function (l) { return l.reason === "partial" || l.reason === "close"; });
      s.status = "closed";
      s.exitIdx = i;
      s.exitLevel = level;
      s.reason = (reason === "stop" || reason === "be") && partial ? "partial+" + reason : reason;
      s.r = riskCash ? s.realizedCash / riskCash : 0;
      return s;
    }
    function excursion(i, b, exitReason, exitLevel) {
      if (i === s.fillIdx || !s.riskRaw) return;
      var fav = side > 0 ? b.high - s.rawFill : s.rawFill - b.low;
      var adv = side > 0 ? b.low - s.rawFill : s.rawFill - b.high;
      if (exitReason === "stop") {
        fav = -Infinity;
        adv = side > 0 ? exitLevel - s.rawFill : s.rawFill - exitLevel;
      } else if (exitReason === "target") {
        fav = side > 0 ? exitLevel - s.rawFill : s.rawFill - exitLevel;
      }
      s.mfeR = Math.max(s.mfeR, fav / s.riskRaw);
      s.maeR = Math.min(s.maeR, adv / s.riskRaw);
    }
    function marketActions(i, b) {
      for (var k = 0; k < n.market.length; k++) {
        var a = n.market[k];
        if (a.idx !== i) continue;
        if (a.kind === "cancel" && s.status === "pending") {
          s.status = "cancelled"; s.exitIdx = i; s.reason = "cancelled";
          return true;
        }
        if (a.kind === "close" && s.status === "open") {
          var q = a.value === "all" ? s.remainingLots : Math.min(round2(a.value), s.remainingLots);
          if (q > 0) leg(i, b.close, q, "close", false);
          if (s.remainingLots <= 1e-9) { finish(i, "close", b.close); return true; }
        }
      }
      return false;
    }

    if (n.type === "market") open(n.placedIdx, n.entry, true);
    var last = Math.min(to, bars.length - 1);
    // Market actions on the placement bar run at its close, before any later bar.
    if (n.placedIdx <= last && marketActions(n.placedIdx, bars[n.placedIdx])) return s;
    for (var i = n.placedIdx + 1; i <= last; i++) {
      var b = bars[i];
      applyLevel(i);
      if (s.status === "pending") {
        if (touched(b)) {
          open(i, fillLevel(b), false);
          if (stopHit(b)) { leg(i, s.sl, s.remainingLots, "stop", true); return finish(i, "stop", s.sl); }
          if (marketActions(i, b)) return s;
          continue;
        }
        if (side > 0 ? b.close < s.sl : b.close > s.sl) {
          s.status = "cancelled"; s.exitIdx = i; s.reason = "invalidated";
          return s;
        }
        if (marketActions(i, b)) return s;
        continue;
      }
      var next = s.targets[0];
      var sh = stopHit(b);
      var th = !!next && reached(b, next.price);
      if (sh && th) s.ambiguousBars++;
      if (sh) {
        var why = onBe ? "be" : "stop";
        // A manually moved stop the bar already opens through cannot fill at the stop:
        // it exits at the open, the first price actually traded (pessimistic).
        var gapped = actSlIdx === i && (side > 0 ? b.open <= s.sl : b.open >= s.sl);
        var lvl = gapped ? b.open : s.sl;
        excursion(i, b, "stop", lvl);
        leg(i, lvl, s.remainingLots, why, true);
        return finish(i, why, lvl);
      }
      if (th) {
        while (s.targets.length && reached(b, s.targets[0].price)) {
          var t = s.targets[0];
          var lastLeg = s.targets.length === 1;
          var q = lastLeg ? s.remainingLots : Math.min(round2(lots0 * t.pct), s.remainingLots);
          leg(i, t.price, q, lastLeg ? "target" : "partial", false);
          s.targets.shift();
          if (s.remainingLots <= 1e-9 || !s.targets.length) {
            excursion(i, b, "target", t.price);
            return finish(i, "target", t.price);
          }
        }
      }
      excursion(i, b, null, null);
      if (be && s.beArmedIdx < 0 && reached(b, be.trigger)) {
        s.beArmedIdx = i;
        beStop = s.rawFill + side * (be.offsetPips || 0) * n.pip;
        armNext = true;
      }
      if (marketActions(i, b)) return s;
    }
    if (s.status === "open" || s.status === "pending") {
      applyLevel(last + 1);
      s.r = riskCash ? s.realizedCash / riskCash : 0;
    }
    return s;
  }

  var api = { orderType: orderType, resolve: resolve, round2: round2, MARKET_TOL_PIPS: MARKET_TOL_PIPS };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayFill = api;
})(this);
