/* ==========================================================================
   Folding the M5 clock into display timeframes, and Heikin Ashi.
   Intraday units anchor to the UTC epoch. D / W / M anchor to the FX day, which
   rolls at 17:00 New York (DST-aware through ReplayCalendar.fxDayKey); a candle's
   time is that 17:00 boundary, not its first bar, so gaps cannot move it.
   ========================================================================== */
(function (root) {
  "use strict";
  var K = typeof module !== "undefined" && module.exports ? require("./calendar.js") : root.ReplayCalendar;
  var DAY = 86400;

  function ymd(key) { var p = key.split("-"); return Date.UTC(+p[0], +p[1] - 1, +p[2]) / 1000; }
  // 17:00 New York on the calendar day starting at UTC midnight `dayTs`.
  function at17(dayTs) { var t = dayTs + 21 * 3600; return K.etMinutes(t) === 1020 ? t : dayTs + 22 * 3600; }

  function bucketStart(ts, unit) {
    if (typeof unit === "number") return Math.floor(ts / unit) * unit;
    var key = K.fxDayKey(ts), day = ymd(key);
    if (unit === "D") return at17(day - DAY);
    if (unit === "W") { var dow = new Date(day * 1000).getUTCDay(); return at17(day - ((dow + 6) % 7) * DAY - DAY); }
    if (unit === "M") return at17(Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, 1) / 1000 - DAY);
    throw new Error("unknown fold unit " + unit);
  }

  function unitOf(tf) { return (tf && tf.fold) || (tf && tf.seconds) || 300; }

  function fold(bars, unit) {
    var out = [], cur = null, key = null;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i], k = bucketStart(b.time, unit);
      if (k !== key) {
        if (cur) out.push(cur);
        key = k;
        cur = { time: k, open: b.open, high: b.high, low: b.low, close: b.close, session: b.session };
        if (b.volume != null) cur.volume = b.volume;
      } else {
        if (b.high > cur.high) cur.high = b.high;
        if (b.low < cur.low) cur.low = b.low;
        cur.close = b.close;
        if (!cur.session && b.session) cur.session = b.session;
        if (b.volume != null) cur.volume = (cur.volume || 0) + b.volume;
      }
    }
    if (cur) out.push(cur);
    return out;
  }

  function haStep(prev, b) {
    var c = (b.open + b.high + b.low + b.close) / 4;
    var o = prev ? (prev.open + prev.close) / 2 : (b.open + b.close) / 2;
    var out = { time: b.time, open: o, high: Math.max(b.high, o, c), low: Math.min(b.low, o, c), close: c, session: b.session };
    if (b.volume != null) out.volume = b.volume;
    return out;
  }
  function heikinAshi(bars) {
    var out = [], prev = null;
    for (var i = 0; i < bars.length; i++) { prev = haStep(prev, bars[i]); out.push(prev); }
    return out;
  }

  /* Axis / tooltip / crosshair text for a D, W or M candle (time in ms): the FX day
     (or month) it trades, not the 17:00 New York boundary its timestamp sits on.
     `format` is the klinecharts pattern being asked for. Intraday units: null. */
  function foldLabel(tsMs, unit, format) {
    if (typeof unit === "number") return null;
    var key = K.fxDayKey(Math.floor(tsMs / 1000) + 1);
    var y = key.slice(0, 4), m = key.slice(5, 7), d = key.slice(8, 10);
    if (format === "YYYY") return y;
    if (unit === "M" || format === "YYYY-MM") return y + "-" + m;
    if (format === "HH:mm" || format === "MM-DD") return m + "-" + d;
    return key;
  }

  /* M5 bars from `cursor` to the first bar of the next (dir 1) or previous (dir -1)
     candle of a fold unit. Forward: -1 when the next candle is not loaded yet.
     Back: 0 when the session has no earlier candle. */
  function foldStep(bars, cursor, unit, dir) {
    var k = bucketStart(bars[cursor].time, unit), i;
    if (dir > 0) {
      for (i = cursor + 1; i < bars.length; i++) if (bucketStart(bars[i].time, unit) !== k) return i - cursor;
      return -1;
    }
    i = cursor;
    while (i > 0 && bucketStart(bars[i - 1].time, unit) === k) i--;
    if (i === 0) return 0;
    var k2 = bucketStart(bars[i - 1].time, unit), j = i - 1;
    while (j > 0 && bucketStart(bars[j - 1].time, unit) === k2) j--;
    return cursor - j;
  }

  /* The revealed series at a display unit. `context` is M5 and ends on a 5-minute
     boundary; `bars` may be M1. Below M5 the context is shown as it is (one candle per
     five minutes) and only `bars` are folded. */
  function display(context, bars, unit) {
    if (typeof unit === "number" && unit < 300) return context.concat(fold(bars, unit));
    return fold(context.concat(bars), unit);
  }

  var api = { bucketStart: bucketStart, unitOf: unitOf, fold: fold, display: display, haStep: haStep, heikinAshi: heikinAshi,
    foldLabel: foldLabel, foldStep: foldStep };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTransform = api;
})(this);
