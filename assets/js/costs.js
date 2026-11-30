/* ==========================================================================
   Transaction costs — a port of smc_trading.backtest.costs.CostModel.

   Prices are mid. Every fill pays half the spread in the adverse direction;
   market entries add market slippage, stop exits add stop slippage. A limit
   never gets price improvement. All amounts are pips except commission
   ($ per lot per side). Parity with Python is pinned by tests/parity.test.js.
   ========================================================================== */
(function (root) {
  "use strict";

  var PRESETS = {
    research: { label: "Research", spreadKz: 1.0, spreadOff: 2.5, marketSlip: 0.3, stopSlip: 0.5, commission: 0 },
    off: { label: "Off (frictionless)", spreadKz: 0, spreadOff: 0, marketSlip: 0, stopSlip: 0, commission: 0 },
    light: { label: "Light", spreadKz: 1.0, spreadOff: 2.5, marketSlip: 1, stopSlip: 2, commission: 0 },
    medium: { label: "Medium", spreadKz: 1.0, spreadOff: 2.5, marketSlip: 3, stopSlip: 8, commission: 0 },
    custom: { label: "Custom", spreadKz: 1.0, spreadOff: 2.5, marketSlip: 0.3, stopSlip: 0.5, commission: 0 },
  };

  function snapshot(name, custom) {
    var base = PRESETS[name] || PRESETS.research;
    var s = {
      name: PRESETS[name] ? name : "research",
      label: base.label,
      spreadKz: base.spreadKz, spreadOff: base.spreadOff,
      marketSlip: base.marketSlip, stopSlip: base.stopSlip, commission: base.commission,
    };
    if (name === "custom" && custom) {
      ["spreadKz", "spreadOff", "marketSlip", "stopSlip", "commission"].forEach(function (k) {
        if (custom[k] != null) s[k] = Number(custom[k]);
      });
    }
    return s;
  }

  function model(p, pip) {
    function half(inKz) { return ((inKz ? p.spreadKz : p.spreadOff) / 2) * pip; }
    return {
      name: p.name,
      entryPrice: function (side, level, inKz, isMarket) {
        return level + side * (half(inKz) + (isMarket ? p.marketSlip * pip : 0));
      },
      exitPrice: function (side, level, inKz, isStop) {
        return level - side * (half(inKz) + (isStop ? p.stopSlip * pip : 0));
      },
      commission: function (lots) { return p.commission * lots; },
    };
  }

  var api = { PRESETS: PRESETS, snapshot: snapshot, model: model };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayCosts = api;
})(this);
