/* ==========================================================================
   Prop-firm rules — a port of smc_trading.backtest.ftmo.FTMOGuard.

   Floors are tested against the worst intrabar equity. The daily floor
   re-anchors at 00:00 Europe/Prague on max(balance, equity) of the bar
   before; the max-loss floor is static against the initial balance. The
   state is plain JSON so a session can persist it. Parity with Python is
   pinned by tests/prop.test.js.
   ========================================================================== */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var K = node ? require("./calendar.js") : root.ReplayCalendar;
  var DAILY = "DAILY_BREACH", OVERALL = "OVERALL_BREACH", PASSED = "PASSED";
  var LABELS = {}, REASONS = {};
  LABELS[DAILY] = "Failed — daily loss"; REASONS[DAILY] = "daily loss";
  LABELS[OVERALL] = "Failed — max loss"; REASONS[OVERALL] = "max loss";
  LABELS[PASSED] = "Passed — profit target reached"; REASONS[PASSED] = "profit target";

  function create(cfg) {
    var c0 = cfg.initial;
    return {
      c0: c0, dailyLossPct: cfg.dailyLossPct, maxLossPct: cfg.maxLossPct, targetPct: cfg.targetPct || 0,
      maxFloor: c0 * (1.0 - cfg.maxLossPct),
      day: null, dayStartRef: c0, dailyFloor: c0 - cfg.dailyLossPct * c0,
      prevBalance: c0, prevEquity: c0, minEquity: c0,
      status: null, statusTs: null, lastTs: null,
    };
  }

  /* bar = { ts, balance, equity, equityLow }: balance and equity at the bar's close,
     equityLow the worst equity inside it. */
  function onBar(s, bar) {
    if (s.status || (s.lastTs != null && bar.ts <= s.lastTs)) return { status: s.status, rolled: false };
    var key = K.pragueDayKey(bar.ts), rolled = key !== s.day;
    if (rolled) {
      s.day = key;
      s.dayStartRef = Math.max(s.prevBalance, s.prevEquity);
      s.dailyFloor = s.dayStartRef - s.dailyLossPct * s.c0;
    }
    if (bar.equityLow < s.minEquity) s.minEquity = bar.equityLow;
    if (bar.equityLow <= s.maxFloor) s.status = OVERALL;
    else if (bar.equityLow <= s.dailyFloor) s.status = DAILY;
    else if (s.targetPct > 0 && bar.balance - s.c0 >= s.targetPct * s.c0) s.status = PASSED;
    if (s.status) s.statusTs = bar.ts;
    s.prevBalance = bar.balance;
    s.prevEquity = bar.equity;
    s.lastTs = bar.ts;
    return { status: s.status, rolled: rolled };
  }
  function label(status) { return LABELS[status] || ""; }
  function reason(status) { return REASONS[status] || null; }
  function failed(status) { return status === DAILY || status === OVERALL; }

  var api = { create: create, onBar: onBar, label: label, reason: reason, failed: failed,
    DAILY: DAILY, OVERALL: OVERALL, PASSED: PASSED };
  if (node) module.exports = api;
  else root.ReplayProp = api;
})(this);
