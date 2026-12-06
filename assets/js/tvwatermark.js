/* ==========================================================================
   AG FX - Watermark (AGFXTRADING, open source on TradingView), as a model.

   model(ctx, values) turns the pane's context and the inputs in_0 … in_18 into
   two text tables, { pos, cells }, that the chart layer draws: the title and
   subtitle, and, when "Show Symbol Info" is on, the date and "<symbol> | <period>".
   ========================================================================== */
(function (root) {
  "use strict";
  var K = typeof module !== "undefined" && module.exports ? require("./calendar.js") : root.ReplayCalendar;

  var SIZE_PX = { tiny: 8, small: 10, normal: 14, large: 20, huge: 36, auto: 14 };
  var FRI_CLOSE = 17 * 60;   // the market closes Friday 17:00 New York and reopens Sunday 17:00

  /* timeframe.period as the script prints it: minutes + "M", or D / W / M. */
  function period(ctx) {
    if (ctx.intraday) return Math.round(ctx.tfSec / 60) + "M";
    if (ctx.tfSec < 604800) return "D";
    return ctx.tfSec === 604800 ? "W" : "M";
  }

  /* d/m/yyyy of the last candle's close in New York; inside the weekend closure,
     the Sunday that reopens the market (TradingView's time_close there). An MN candle
     (time: 17:00 on the previous month's last day) closes 17:00 on its own month's last day. */
  function closeDate(ctx) {
    var c = ctx.candles[ctx.candles.length - 1], t = c.time + ctx.tfSec, day, m;
    if (!ctx.intraday && ctx.tfSec > 604800) {
      var q = K.etParts(c.time + 7 * 86400);
      day = Date.UTC(+q.y, +q.mo, 0) / 86400000;
      m = FRI_CLOSE;
    } else {
      var p = K.etParts(t);
      day = Date.UTC(+p.y, +p.mo - 1, +p.d) / 86400000;
      m = K.etMinutes(t);
    }
    var dow = (day + 4) % 7;
    if ((dow === 5 && m >= FRI_CLOSE) || dow === 6 || (dow === 0 && m < FRI_CLOSE)) day += (7 - dow) % 7;
    var d = new Date(day * 86400000);
    return d.getUTCDate() + "/" + (d.getUTCMonth() + 1) + "/" + d.getUTCFullYear();
  }

  function cell(text, v, color, size, align) {
    return { text: text, color: color, size: SIZE_PX[size], align: align, bg: v.in_18, widthPct: v.in_7, heightPct: v.in_8 };
  }

  function model(ctx, v) {
    if (!ctx.candles || !ctx.candles.length) return { tables: [] };
    var tables = [{ pos: v.in_3 + "_" + v.in_4, cells: [
      cell(v.in_0, v, v.in_9, v.in_10, v.in_11),
      cell(v.in_1, v, v.in_12, v.in_13, v.in_14),
    ] }];
    if (v.in_2) tables.push({ pos: v.in_5 + "_" + v.in_6, cells: [
      cell(closeDate(ctx), v, v.in_15, v.in_16, v.in_17),
      cell(ctx.symbol + " | " + period(ctx), v, v.in_15, v.in_16, v.in_17),
    ] });
    return { tables: tables };
  }

  var api = { SIZE_PX: SIZE_PX, model: model };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTvWatermark = api;
})(this);
