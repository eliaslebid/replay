/* ==========================================================================
   Account maths — sizing and $/pips/price conversions. Pure.
   Mirrors smc_trading.backtest.ftmo.lots_for_risk: round DOWN to 0.01 lots so
   rounding never over-risks.
   ========================================================================== */
(function (root) {
  "use strict";
  var STEP = 0.01, MAX_LOTS = 100;

  function lotsForRisk(riskCash, stopPips, pipValue) {
    if (!(stopPips > 0) || !(pipValue > 0) || !(riskCash > 0)) return 0;
    var raw = riskCash / (stopPips * pipValue);
    var lots = Math.floor(raw / STEP + 1e-9) * STEP;
    return Math.round(Math.min(lots, MAX_LOTS) * 100) / 100;
  }
  function riskCash(mode, value, balanceRef) {
    return mode === "pct" ? (balanceRef * value) / 100 : value;
  }
  function pipsBetween(a, b, pip) { return Math.abs(a - b) / pip; }
  function cashFor(pips, lots, pipValue) { return pips * pipValue * lots; }
  function levelFrom(mode, value, ref, dir, kind, pip, lots, pipValue) {
    if (mode === "price") return value;
    var sign = (dir === "long" ? 1 : -1) * (kind === "sl" ? -1 : 1);
    var pips = mode === "pips" ? value : value / (lots * pipValue);
    return ref + sign * pips * pip;
  }
  function sizeOrder(p) {
    var stopPips = pipsBetween(p.entry, p.sl, p.pip);
    if (p.mode === "lots") {
      return { lots: p.value, riskCash: Math.round(cashFor(stopPips, p.value, p.pipValue) * 100) / 100 };
    }
    var ref = p.base === "current" ? p.balance : p.startBalance;
    var cash = riskCash(p.mode, p.value, ref);
    return { lots: lotsForRisk(cash, stopPips, p.pipValue), riskCash: cash };
  }

  /* The account balance: start + every booked (non-legacy) journal row + cash already
     realized by partials of positions still open. The header and risk-of-current
     sizing both read this, so they cannot disagree after a Load or a Reset. */
  function balance(startBalance, journal, open) {
    var booked = journal.reduce(function (a, r) { return r.legacy ? a : a + (r.cash || 0); }, 0);
    var partials = (open || []).reduce(function (a, x) { return a + x.res.realizedCash; }, 0);
    return startBalance + booked + partials;
  }

  var api = { balance: balance, lotsForRisk: lotsForRisk, riskCash: riskCash, pipsBetween: pipsBetween,
    cashFor: cashFor, levelFrom: levelFrom, sizeOrder: sizeOrder };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayAccount = api;
})(this);
