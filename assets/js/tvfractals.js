/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0.
   If a copy of the MPL was not distributed with this file, You can obtain one at
   https://mozilla.org/MPL/2.0/.

   Ported from the TradingView script "Williams Fractals" (WICK.ED Fractals) by Mit Nayi
   (mit-wick), https://www.tradingview.com/script/2o70sh19-WICK-ED-Fractals/. */

/* Bill Williams fractals as the script computes them: at every candle i the pivot is
   candle i - n, compared strictly with its neighbours (one each side for "3", two for
   "5"); a comparison with a missing candle is false. The mark is drawn on candle i - 2,
   the script's fixed offset=-2, whatever n is. */
(function (root) {
  "use strict";

  /* Whether candle c's `key` beats every neighbour at the offsets in `ds`; `beats` is the
     strict comparison (pivot, neighbour). */
  function pivot(cs, c, ds, key, beats) {
    if (c < 0 || c >= cs.length) return false;
    for (var j = 0; j < ds.length; j++) {
      var o = cs[c + ds[j]];
      if (!o || !beats(cs[c][key], o[key])) return false;
    }
    return true;
  }
  function above(p, o) { return o < p; }
  function below(p, o) { return o > p; }

  function run(ctx, values) {
    var cs = ctx.candles, n = values.in_0, out = [];
    var ds = values.in_1 === "5" ? [-2, -1, 1, 2] : values.in_1 === "3" ? [-1, 1] : null;
    if (!ds) return out;
    for (var i = 2; i < cs.length; i++) {
      var m = cs[i - 2];
      if (pivot(cs, i - n, ds, "high", above)) {
        out.push({ k: "tvmark", id: "fractals:dn:" + m.time, time: m.time, price: m.high,
          side: "above", shape: "triangledown", color: values.style_0 });
      }
      if (pivot(cs, i - n, ds, "low", below)) {
        out.push({ k: "tvmark", id: "fractals:up:" + m.time, time: m.time, price: m.low,
          side: "below", shape: "triangleup", color: values.style_1 });
      }
    }
    return out;
  }

  var api = { run: run };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTvFractals = api;
})(this);
