/* ==========================================================================
   SMC Replay — the TradingView ports as one registry: the stored settings
   (ReplayTvSchema.prefs) and a pane's context in, the chart specs and the
   watermark model out. Each switched-on engine runs with its own values;
   timeframe gating lives in the engines.
   ========================================================================== */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var F = node ? require("./tvfractals.js") : root.ReplayTvFractals;
  var Ss = node ? require("./tvsessions.js") : root.ReplayTvSessions;
  var Rg = node ? require("./tvranges.js") : root.ReplayTvRanges;
  var W = node ? require("./tvwatermark.js") : root.ReplayTvWatermark;

  /* The engines that return specs, in the menu's order. Their ids start with the indicator id. */
  var ENGINES = {
    fractals: function (ctx, v) { return F.run(ctx, v); },
    ampm: function (ctx, v) { return Ss.run("ampm", ctx, v); },
    sessions: function (ctx, v) { return Ss.run("sessions", ctx, v); },
    ranges: function (ctx, v) { return Rg.run(ctx, v); }
  };

  /* Drawn: switched on and not hidden. */
  function on(prefs, id) { return !!(prefs[id] && prefs[id].on === true && prefs[id].hidden !== true); }

  /* { specs, watermark }: the specs of every switched-on, visible engine, the watermark model or null. */
  function run(prefs, ctx) {
    var out = { specs: [], watermark: null };
    if (!prefs || !ctx) return out;
    if (on(prefs, "watermark")) out.watermark = W.model(ctx, prefs.watermark.v);
    Object.keys(ENGINES).forEach(function (id) {
      if (on(prefs, id)) out.specs = out.specs.concat(ENGINES[id](ctx, prefs[id].v));
    });
    return out;
  }

  var api = { run: run };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTvInd = api;
})(this);
