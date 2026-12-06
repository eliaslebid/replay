/* BTA Trading Ranges (beyondtechnicalanalysis), reimplemented from the indicator's
   observed behaviour; not the author's code. The CBDR, Asia and Flout ranges of each
   New York evening, with their deviations and the prioritization that keeps one range
   per evening. Reads only the candles it is given. */
(function (root) {
  "use strict";
  var Z = typeof module !== "undefined" && module.exports ? require("./zones.js") : root.ReplayZones;
  var NY = "America/New_York", HOUR = 3600;

  /* The three ranges in prioritization order: label, first input of the group, window in
     New York hours of the evening, prioritization limits (inclusive; hi null = none). */
  var RANGES = [
    { key: "cbdr", label: "CBDR", base: 19, from: 16, to: 20, lo: "in_56", hi: "in_57" },
    { key: "asia", label: "Asia", base: 1, from: 20, to: 24, lo: "in_58", hi: "in_59" },
    { key: "flout", label: "Flout", base: 37, from: 16, to: 24, lo: "in_60", hi: null }
  ];

  /* The number in the title: ticks of the range, in tenths for forex (13.4, 27.8, 13). */
  function pips(high, low, ctx) {
    var ticks = Math.round((high - low) / ctx.mintick);
    return ctx.forex ? ticks / 10 : ticks;
  }

  /* Index of the first candle at or after t. */
  function firstAt(cs, t) {
    var lo = 0, hi = cs.length;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (cs[mid].time < t) lo = mid + 1; else hi = mid;
    }
    return lo;
  }

  /* The evenings that have a candle from 16:00 New York on, ascending, each with its
     wall date, midnight end and the indexes of its candles. */
  function evenings(cs) {
    var out = [], byDay = {};
    for (var i = 0; i < cs.length; i++) {
      var p = Z.parts(cs[i].time, NY);
      if (p.h < 16) continue;
      var d = Z.day(cs[i].time, NY), ev = byDay[d];
      if (!ev) {
        ev = byDay[d] = { y: p.y, mo: p.mo, d: p.d, idx: [] };
        ev.end = Z.utc(p.y, p.mo, p.d + 1, 0, 0, NY);
        out.push(ev);
      }
      ev.idx.push(i);
    }
    return out;
  }

  /* One range of one evening, or null when no candle is in its window. */
  function instance(cs, ev, r, values, ctx) {
    var start = Z.utc(ev.y, ev.mo, ev.d, r.from, 0, NY);
    var end = r.to === 24 ? ev.end : Z.utc(ev.y, ev.mo, ev.d, r.to, 0, NY);
    var bodies = values["in_" + (r.base + 2)] === "Bodies", high = -Infinity, low = Infinity, any = false;
    for (var j = 0; j < ev.idx.length; j++) {
      var c = cs[ev.idx[j]];
      if (c.time < start || c.time >= end) continue;
      any = true;
      high = Math.max(high, bodies ? Math.max(c.open, c.close) : c.high);
      low = Math.min(low, bodies ? Math.min(c.open, c.close) : c.low);
    }
    if (!any) return null;
    var after = firstAt(cs, end), last = cs[cs.length - 1].time;
    return { r: r, start: start, end: end, high: high, low: low, n: pips(high, low, ctx),
      complete: after < cs.length && cs[after].time < end + HOUR,
      live: last >= start && last < end };
  }

  function dash(style) { return String(style).toLowerCase(); }

  /* Box, high/low lines, title and deviations of one instance, styled from its group. */
  function draw(inst, values, out) {
    var r = inst.r, id = "ranges:" + r.key + ":" + inst.start;
    var v = function (o) { return values["in_" + (r.base + o)]; };
    var mode = v(1), from = inst.start, to = inst.end;
    if (mode === "Border" || mode === "All") {
      out.push({ k: "tvbox", id: id + ":box", from: from, to: to, top: inst.high, bottom: inst.low,
        fill: v(4), stroke: v(5), width: v(6), dash: dash(v(7)) });
    }
    if (mode === "Highs & Lows" || mode === "All") {
      out.push({ k: "tvline", id: id + ":hi", from: from, to: to, price: inst.high, color: v(8), width: v(9), dash: dash(v(10)) });
      out.push({ k: "tvline", id: id + ":lo", from: from, to: to, price: inst.low, color: v(8), width: v(9), dash: dash(v(10)) });
    }
    out.push({ k: "tvtext", id: id + ":title", time: (from + to) / 2, price: inst.high,
      text: r.label + " (" + inst.n + ")", color: v(3), size: 14 });
    var range = inst.high - inst.low;
    function dev(m, color, style) {
      [[inst.high + m * range, String(m)], [inst.low - m * range, "-" + m]].forEach(function (x) {
        out.push({ k: "tvline", id: id + ":dev:" + x[1], from: from, to: to, price: x[0], color: color, width: 1, dash: dash(style) });
        out.push({ k: "tvtext", id: id + ":devtext:" + x[1], time: to, price: x[0], text: x[1], color: color, size: 14 });
      });
    }
    for (var k = 1; k <= v(11); k++) {
      if (v(12)) dev(k - 0.5, v(13), v(14));
      if (v(15)) dev(k, v(16), v(17));
    }
  }

  /* Whether a complete instance's size is inside its prioritization limits. */
  function fits(inst, values) {
    var r = inst.r;
    return inst.complete && inst.n >= values[r.lo] && (r.hi === null || inst.n <= values[r.hi]);
  }

  /* As the original: with History off each range keeps one object, replaced by its next
     instance; the drawing filter (Show toggles, or prioritization) then hides some. */
  function run(ctx, values) {
    var cs = ctx.candles || [], out = [], kept = [];
    if (!ctx.intraday || !(ctx.tfSec <= 3600) || !cs.length) return out;
    /* A range a candle before the first given could belong to is partial: left out. Under
       prioritization the whole evening goes, so a cut CBDR cannot hand the choice to Asia. */
    var cut = function (start) { return start + ctx.tfSec <= cs[0].time; };
    evenings(cs).forEach(function (ev) {
      if (values.in_55 && cut(Z.utc(ev.y, ev.mo, ev.d, 16, 0, NY))) return;
      var insts = RANGES.map(function (r) {
        var inst = instance(cs, ev, r, values, ctx);
        return inst && cut(inst.start) ? null : inst;
      });
      /* Once the evening's midnight has traded, prioritization chooses at most one range. */
      var settled = values.in_55 && firstAt(cs, ev.end) < cs.length, chosen = null;
      for (var i = 0; settled && !chosen && i < insts.length; i++) {
        if (insts[i] && fits(insts[i], values)) chosen = insts[i];
      }
      insts.forEach(function (inst) {
        if (!inst || !(inst.complete || inst.live)) return;
        inst.settled = settled;
        inst.chosen = inst === chosen;
        kept.push(inst);
      });
    });
    if (!values.in_0) {
      var latest = {};
      kept.forEach(function (inst) { latest[inst.r.key] = inst; });
      kept = kept.filter(function (inst) { return latest[inst.r.key] === inst; });
    }
    kept.forEach(function (inst) {
      if (inst.settled ? inst.chosen : values["in_" + inst.r.base]) draw(inst, values, out);
    });
    return out;
  }

  var api = { run: run, pips: pips };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTvRanges = api;
})(this);
