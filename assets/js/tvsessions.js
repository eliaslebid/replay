/* BTA Trading Sessions / Opens and BTA Trading Indicies AM / PM, rebuilt from the
   indicators' observed behaviour (not the author's code): session boxes over the display
   candles and the DO / WO / MO / NYM / PDH / PDL lines over the base bars. One session
   table per indicator, the same code for both. Pure: run(kind, ctx, values) -> specs. */
(function (root) {
  "use strict";
  var Z = typeof module !== "undefined" && module.exports ? require("./zones.js") : root.ReplayZones;
  var NY = "America/New_York", TOKYO = "Asia/Tokyo", BERLIN = "Europe/Berlin", LONDON = "Europe/London";
  var HOUR = 3600, TEXT = 14;

  function at(zone, h, mi) { return { zone: zone, h: h, mi: mi }; }
  /* Five sessions per indicator; `base` is the id number of the group's first input
     (+0 Show, +1 mode, +2 Title, +3 Background, +4 Border colour, +5 width, +6 style,
     +7 H&L colour, +8 width, +9 style). The end is on the start zone's calendar date. */
  var TABLES = {
    sessions: [
      { key: "asia", label: "Asia", start: at(TOKYO, 8, 0), end: at(TOKYO, 16, 0), base: 14 },
      { key: "frankfurt", label: "Frankfurt", start: at(BERLIN, 8, 0), end: at(BERLIN, 9, 0), base: 24 },
      { key: "prenewyork", label: "London", start: at(LONDON, 8, 0), end: at(NY, 8, 0), base: 34 },
      { key: "london", label: "London", start: at(LONDON, 8, 0), end: at(LONDON, 16, 0), base: 44 },
      { key: "newyork", label: "NY", start: at(NY, 8, 0), end: at(NY, 16, 0), base: 54 }
    ],
    ampm: [
      { key: "am", label: "AM", start: at(NY, 8, 30), end: at(NY, 12, 0), base: 14 },
      { key: "amott", label: "AM OTT", start: at(NY, 10, 0), end: at(NY, 11, 0), base: 24 },
      { key: "lunch", label: "Lunch", start: at(NY, 12, 0), end: at(NY, 13, 0), base: 34 },
      { key: "pm", label: "PM", start: at(NY, 13, 0), end: at(NY, 16, 0), base: 44 },
      { key: "pmott", label: "PM OTT", start: at(NY, 13, 30), end: at(NY, 15, 0), base: 54 }
    ]
  };
  /* The opens: name and the ids of their toggle and colour inputs. */
  var OPENS = [["do", "DO", 2], ["wo", "WO", 4], ["mo", "MO", 6], ["nym", "NYM", 8], ["pdh", "PDH", 10], ["pdl", "PDL", 12]];

  function dash(style) { return String(style || "Solid").toLowerCase(); }

  /* First index in arr[lo, hi) whose time is >= t (hi when none). */
  function lower(arr, t, lo, hi) {
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (arr[mid].time < t) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  /* ---- sessions ---- */

  /* UTC start and end of session s on the start zone's calendar day n. */
  function bounds(s, n) {
    var d = Z.ymd(n);
    return { start: Z.utc(d.y, d.mo, d.d, s.start.h, s.start.mi, s.start.zone),
      end: Z.utc(d.y, d.mo, d.d, s.end.h, s.end.mi, s.end.zone) };
  }

  /* Instances of session s in the candles, oldest first: { start, end, high, low } over
     the candles with start <= time < end. An instance exists from its first candle and
     already spans to its end. */
  function instances(cs, s) {
    var list = [], cur = null, day = null, span = null;
    for (var i = 0; i < cs.length; i++) {
      var c = cs[i], n = Z.day(c.time, s.start.zone);
      if (n !== day) { day = n; span = bounds(s, n); }
      if (c.time < span.start || c.time >= span.end) continue;
      if (!cur || cur.start !== span.start) {
        cur = { start: span.start, end: span.end, high: c.high, low: c.low };
        list.push(cur);
      } else {
        if (c.high > cur.high) cur.high = c.high;
        if (c.low < cur.low) cur.low = c.low;
      }
    }
    return list;
  }

  function sessions(kind, ctx, v, out) {
    TABLES[kind].forEach(function (s) {
      var b = s.base;
      if (v["in_" + b] !== true) return;
      var mode = v["in_" + (b + 1)], list = instances(ctx.candles, s);
      /* An instance a candle before the first given could belong to is partial: left out. */
      list = list.filter(function (x) { return x.start + ctx.tfSec > ctx.candles[0].time; });
      if (v.in_1 !== true) list = list.slice(-1);
      list.forEach(function (x) {
        var id = kind + ":" + s.key + ":" + x.start;
        if (mode === "Border" || mode === "All") {
          out.push({ k: "tvbox", id: id + ":box", from: x.start, to: x.end, top: x.high, bottom: x.low,
            fill: v["in_" + (b + 3)], stroke: v["in_" + (b + 4)], width: v["in_" + (b + 5)], dash: dash(v["in_" + (b + 6)]) });
        }
        if (mode === "Highs & Lows" || mode === "All") {
          var line = { color: v["in_" + (b + 7)], width: v["in_" + (b + 8)], dash: dash(v["in_" + (b + 9)]) };
          out.push({ k: "tvline", id: id + ":hi", from: x.start, to: x.end, price: x.high, color: line.color, width: line.width, dash: line.dash });
          out.push({ k: "tvline", id: id + ":lo", from: x.start, to: x.end, price: x.low, color: line.color, width: line.width, dash: line.dash });
        }
        out.push({ k: "tvtext", id: id + ":t", time: (x.start + x.end) / 2, price: x.high, text: s.label,
          color: v["in_" + (b + 2)], size: TEXT });
      });
    });
  }

  /* ---- opens ---- */

  /* UTC start of the trading day (17:00 New York) that holds ts. */
  function dayStart(ts) {
    var p = Z.parts(ts, NY);
    return Z.utc(p.y, p.mo, p.h >= 17 ? p.d : p.d - 1, 17, 0, NY);
  }
  /* The Sunday 17:00 New York that starts ts's week. */
  function weekStart(ts) {
    var p = Z.parts(dayStart(ts), NY);
    return Z.utc(p.y, p.mo, p.d - p.dow, 17, 0, NY);
  }
  /* 17:00 New York before the first label date (start + 7 h) of ts's month. */
  function monthStart(ts) {
    var p = Z.parts(dayStart(ts) + 7 * HOUR, NY);
    return Z.utc(p.y, p.mo, 0, 17, 0, NY);
  }
  function midnight(ts) {
    var p = Z.parts(ts, NY);
    return Z.utc(p.y, p.mo, p.d, 0, 0, NY);
  }

  /* Periods in base[0, n), latest first, as { s: calendar start, i: first bar }. Walks back
     one period at a time with binary search; stops after the first period that starts
     before `limit`, and before any period that starts before base's first bar (it may be
     incomplete). `ok(s, i)` rejects a candidate (a date without a midnight bar). */
  function periods(base, n, startOf, limit, ok) {
    var list = [], j = n;
    while (j > 0) {
      var s = startOf(base[j - 1].time), i = lower(base, s, 0, j);
      if (s < base[0].time) break;
      if (!ok || ok(s, i)) {
        list.push({ s: s, i: i });
        if (s < limit) break;
      }
      j = i;
    }
    return list;
  }

  function opens(kind, ctx, v, out) {
    var cs = ctx.candles, base = ctx.base || [];
    if (!cs.length || !base.length) return;
    var last = cs[cs.length - 1], end = last.time + ctx.tfSec;
    var n = lower(base, end, 0, base.length);
    if (!n) return;
    var limit = v.in_0 === true ? cs[0].time : Infinity;

    /* The line of period k of a latest-first list: the current one runs one candle past
       the last; an earlier one ends at the last candle before the next period starts. */
    function line(name, text, color, list, k, from, price) {
      var to = end;
      if (k > 0) {
        if (list[k].s < limit) return;
        var ci = lower(cs, list[k - 1].s, 0, cs.length) - 1;
        if (ci < 0 || cs[ci].time < from) return;
        to = cs[ci].time;
      }
      var id = kind + ":" + name + ":" + from;
      out.push({ k: "tvline", id: id, from: from, to: to, price: price, color: color, width: 1, dash: "solid" });
      out.push({ k: "tvtext", id: id + ":t", time: to, price: price, text: text, color: color, size: TEXT });
    }
    function opensOf(name, text, color, startOf) {
      var list = periods(base, n, startOf, limit);
      list.forEach(function (p, k) { line(name, text, color, list, k, dayStart(base[p.i].time), base[p.i].open); });
    }

    OPENS.forEach(function (o) {
      var name = o[0], text = o[1], color = v["in_" + (o[2] + 1)];
      if (v["in_" + o[2]] !== true) return;
      if (name === "do") opensOf(name, text, color, dayStart);
      else if (name === "wo") opensOf(name, text, color, weekStart);
      else if (name === "mo") opensOf(name, text, color, monthStart);
      else if (name === "nym") {
        if (!ctx.intraday) return;
        var mids = periods(base, n, midnight, limit, function (s, i) { return base[i].time < s + HOUR; });
        mids.forEach(function (p, k) { line(name, text, color, mids, k, p.s, base[p.i].open); });
      } else {
        var days = periods(base, n, dayStart, limit);
        days.forEach(function (d, k) {
          var prev = periods(base, d.i, dayStart, Infinity)[0];
          if (!prev) return;
          var price = base[prev.i][name === "pdh" ? "high" : "low"];
          for (var i = prev.i + 1; i < d.i; i++) {
            price = name === "pdh" ? Math.max(price, base[i].high) : Math.min(price, base[i].low);
          }
          line(name, text, color, days, k, d.s, price);
        });
      }
    });
  }

  function run(kind, ctx, values) {
    var out = [];
    if (!TABLES[kind] || !ctx || !ctx.candles) return out;
    if (ctx.intraday && ctx.tfSec <= 14400) sessions(kind, ctx, values, out);
    if (ctx.tfSec <= 86400) opens(kind, ctx, values, out);
    return out;
  }

  var api = { TABLES: TABLES, run: run };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTvSessions = api;
})(this);
