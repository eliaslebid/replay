/* ==========================================================================
   Indicators, computed from the bars revealed so far and nothing else.

   Each one is a port of a research detector and is held to it by
   tests/fixtures/indicators.json (written by ascm/scripts/replay_indicator_fixtures.py):
   session levels from sweep_fade.session_levels, fair value gaps from the SIBI / BISI
   detectors, swings and BOS / MSS from MarketStructureDetector. The trading day here is
   the research one: it rolls at 18:00 New York, an hour after the chart's D1 candle.

   SMT divergence is the exception: it reads a second series (the dollar index) and has
   no research detector behind it; tests/smt.test.js is its specification.
   ========================================================================== */
(function (root) {
  "use strict";
  var K = typeof module !== "undefined" && module.exports ? require("./calendar.js") : root.ReplayCalendar;

  function etOrdinal(ts) { var p = K.etParts(ts); return Date.UTC(+p.y, +p.mo - 1, +p.d) / 86400000; }
  function tradingDay(ts) { return etOrdinal(ts) + (K.etMinutes(ts) >= 1080 ? 1 : 0); }

  /* One record per trading day present in `bars`: its range, its Asia session
     (19:00-24:00 New York, the evening that opens the day) and its 00:00 open. */
  function sessionDays(bars) {
    var days = [], cur = null;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i], d = tradingDay(b.time), m = K.etMinutes(b.time);
      if (!cur || cur.d !== d) {
        cur = { d: d, first: i, last: i, high: b.high, low: b.low, asiaFirst: -1, asiaLast: -1,
          asiaHigh: null, asiaLow: null, midnightIdx: -1, midnight: null };
        days.push(cur);
      } else {
        cur.last = i;
        if (b.high > cur.high) cur.high = b.high;
        if (b.low < cur.low) cur.low = b.low;
      }
      if (m >= 1140) {
        if (cur.asiaFirst < 0) { cur.asiaFirst = i; cur.asiaHigh = b.high; cur.asiaLow = b.low; }
        else {
          if (b.high > cur.asiaHigh) cur.asiaHigh = b.high;
          if (b.low < cur.asiaLow) cur.asiaLow = b.low;
        }
        cur.asiaLast = i;
      }
      if (m === 0 && cur.midnightIdx < 0) { cur.midnightIdx = i; cur.midnight = b.open; }
    }
    return days;
  }
  function dayIndex(days) {
    var index = {};
    for (var i = 0; i < days.length; i++) index[days[i].d] = i;
    return index;
  }
  /* What sweep_fade knows at the close of bar i (its open plus `barSec`). The tests use
     this to compare with the detector; the chart draws from run(). Given the whole
     series it reads the 00:00 open one bar early, exactly as the detector does. */
  function levelsAtClose(days, index, bars, barSec, i) {
    var c = bars[i].time + barSec, k = index[tradingDay(c)];
    var out = { pdh: null, pdl: null, ah: null, al: null, midnight: null };
    if (k === undefined) return out;
    if (k > 0) { out.pdh = days[k - 1].high; out.pdl = days[k - 1].low; }
    if (K.etMinutes(c) < 1080) { out.ah = days[k].asiaHigh; out.al = days[k].asiaLow; out.midnight = days[k].midnight; }
    return out;
  }

  /* Three-bar gaps. A gap is filled by the first later bar that trades through all of it. */
  function fvgs(bars) {
    var out = [];
    for (var i = 1; i < bars.length - 1; i++) {
      var a = bars[i - 1], c = bars[i + 1], g = null;
      if (c.low > a.high) g = { idx: i, dir: "bull", top: c.low, bottom: a.high, filled: -1 };
      else if (a.low > c.high) g = { idx: i, dir: "bear", top: a.low, bottom: c.high, filled: -1 };
      if (!g) continue;
      for (var j = i + 2; j < bars.length; j++) {
        if (g.dir === "bull" ? bars[j].low <= g.bottom : bars[j].high >= g.top) { g.filled = j; break; }
      }
      out.push(g);
    }
    return out;
  }

  /* Fractal swings (strictly beyond `strength` bars on each side), labelled against the
     previous swing of the same kind, and the first bar that breaks each one. A break in
     the direction of the trend at that swing is a BOS, against it an MSS. */
  function structure(bars, strength) {
    var n = strength || 1, swings = [], breaks = [], i, j;
    for (i = n; i < bars.length - n; i++) {
      var hi = true, lo = true;
      for (j = 1; j <= n; j++) {
        if (!(bars[i].high > bars[i - j].high && bars[i].high > bars[i + j].high)) hi = false;
        if (!(bars[i].low < bars[i - j].low && bars[i].low < bars[i + j].low)) lo = false;
      }
      if (hi) swings.push({ idx: i, type: "high", price: bars[i].high, label: null });
      if (lo) swings.push({ idx: i, type: "low", price: bars[i].low, label: null });
    }
    var prevHigh = null, prevLow = null, trend = null;
    swings.forEach(function (s) {
      if (s.type === "high") { if (prevHigh !== null) s.label = s.price > prevHigh ? "HH" : "LH"; prevHigh = s.price; }
      else { if (prevLow !== null) s.label = s.price > prevLow ? "HL" : "LL"; prevLow = s.price; }
    });
    swings.forEach(function (s) {
      if (s.label === "HH" || s.label === "HL") trend = "bull";
      else if (s.label === "LH" || s.label === "LL") trend = "bear";
      if (!trend) return;
      var up = s.type === "high";
      for (var k = s.idx + 1; k < bars.length; k++) {
        if (up ? bars[k].high > s.price : bars[k].low < s.price) {
          breaks.push({ idx: k, kind: trend === (up ? "bull" : "bear") ? "BOS" : "MSS", dir: up ? "bull" : "bear",
            price: s.price, swing: s.idx });
          break;
        }
      }
    });
    return { swings: swings, breaks: breaks };
  }

  function ema(bars, n) {
    var a = 2 / (n + 1), out = new Array(bars.length), prev = null;
    for (var i = 0; i < bars.length; i++) {
      prev = prev === null ? bars[i].close : a * bars[i].close + (1 - a) * prev;
      out[i] = prev;
    }
    return out;
  }
  /* Volume-weighted typical price since the trading day opened; null until volume prints. */
  function vwap(bars) {
    var out = new Array(bars.length), day = null, pv = 0, vol = 0;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i], d = tradingDay(b.time), v = b.volume || 0;
      if (d !== day) { day = d; pv = 0; vol = 0; }
      pv += ((b.high + b.low + b.close) / 3) * v;
      vol += v;
      out[i] = vol > 0 ? pv / vol : null;
    }
    return out;
  }

  /* SMT divergence. `lead` is the pair's candles and `follow` the dollar index's at the same
     timeframe, matched by candle time. For each fractal swing of the pair (as in structure()):
     the first later candle, within `span`, that trades through it is the sweep; the index's
     matching extreme is its lowest low (highest high) over the candles `strength` either side
     of the swing: the opposite side when the pair is quoted in USD (`inverse`), the same side
     otherwise. If the index has not traded through that level by the close of the sweep
     candle, the two have diverged: bearish for the pair when a high was swept, bullish when a
     low was. Touching the level is not taking it.

     An event reads nothing after its sweep candle, so it never changes once that candle has
     closed. No event when the index has no candle at the sweep or around the swing (it is shut
     three hours a day), or when one of `jumps` (times the index reopened on another futures
     contract; `seconds` is the candle length) falls between the swing's window and the end of
     the sweep candle: a level from before a roll says nothing about prices after it. */
  function smt(lead, follow, params) {
    var p = params || {}, n = p.strength || 2, inverse = p.inverse !== false, span = p.span || 100;
    var jumps = p.jumps || [], len = p.seconds || 0, at = {}, out = [], i, j;
    for (i = 0; i < follow.length; i++) at[follow[i].time] = follow[i];
    function sweep(a, side) {
      var up = side === "high", price = up ? lead[a].high : lead[a].low, t = -1, k, f;
      for (k = a + 1; k < lead.length && k <= a + span; k++) {
        if (up ? lead[k].high > price : lead[k].low < price) { t = k; break; }
      }
      if (t < 0 || !at[lead[t].time]) return;
      for (k = 0; k < jumps.length; k++) if (jumps[k] > lead[a - n].time && jumps[k] < lead[t].time + len) return;
      var wantLow = up === inverse, level = null, levelTime = null;
      for (k = a - n; k <= a + n; k++) {
        f = at[lead[k].time];
        if (!f) continue;
        var v = wantLow ? f.low : f.high;
        if (level === null || (wantLow ? v < level : v > level)) { level = v; levelTime = f.time; }
      }
      if (level === null) return;
      for (k = a + n + 1; k <= t; k++) {
        f = at[lead[k].time];
        if (f && (wantLow ? f.low < level : f.high > level)) return;   // the index took its level too
      }
      out.push({ idx: t, swing: a, side: side, dir: up ? "bear" : "bull", price: price, time: lead[a].time,
        at: lead[t].time, level: level, levelTime: levelTime });
    }
    for (i = n; i < lead.length - n; i++) {
      var hi = true, lo = true;
      for (j = 1; j <= n; j++) {
        if (!(lead[i].high > lead[i - j].high && lead[i].high > lead[i + j].high)) hi = false;
        if (!(lead[i].low < lead[i - j].low && lead[i].low < lead[i + j].low)) lo = false;
      }
      if (hi) sweep(i, "high");
      if (lo) sweep(i, "low");
    }
    return out.sort(function (x, y) { return x.idx - y.idx || x.swing - y.swing; });
  }
  /* What to draw for smt() events: on the price pane the swept level from the swing to the
     sweep candle, on the index pane the level it held, from the candle that set it. */
  function smtSpecs(events) {
    var main = [], ref = [];
    events.forEach(function (e) {
      var id = "smt:" + e.time + ":" + e.side;
      main.push({ k: "smt", id: id, text: "SMT", dir: e.dir, price: e.price, from: e.time, to: e.at });
      ref.push({ k: "smt", id: id, text: "SMT", dir: e.dir, price: e.level, from: e.levelTime, to: e.at });
    });
    return { main: main, ref: ref };
  }

  var NAMES = ["asia", "pdhl", "midnight", "fvg", "structure", "ema", "vwap"];

  /* What to draw for one indicator, from `bars` alone. Every overlay has a stable id. */
  function run(name, bars, params) {
    var p = params || {}, out = [], i;
    if (NAMES.indexOf(name) === -1) throw new Error("unknown indicator " + name);
    if (!bars.length) return out;
    var end = bars[bars.length - 1].time;
    if (name === "asia" || name === "pdhl" || name === "midnight") {
      var days = sessionDays(bars);
      for (i = Math.max(0, days.length - (p.days || 3)); i < days.length; i++) {
        var d = days[i], dayEnd = bars[d.last].time;
        if (name === "asia" && d.asiaFirst >= 0) {
          out.push({ k: "box", id: "asia:" + d.d, tag: "asia", from: bars[d.asiaFirst].time, to: bars[d.asiaLast].time,
            top: d.asiaHigh, bottom: d.asiaLow });
          if (d.last > d.asiaLast) {
            out.push({ k: "level", id: "asiaH:" + d.d, text: "Asia H", from: bars[d.asiaLast].time, to: dayEnd, price: d.asiaHigh });
            out.push({ k: "level", id: "asiaL:" + d.d, text: "Asia L", from: bars[d.asiaLast].time, to: dayEnd, price: d.asiaLow });
          }
        }
        if (name === "pdhl" && i > 0) {
          out.push({ k: "level", id: "pdh:" + d.d, text: "PDH", from: bars[d.first].time, to: dayEnd, price: days[i - 1].high });
          out.push({ k: "level", id: "pdl:" + d.d, text: "PDL", from: bars[d.first].time, to: dayEnd, price: days[i - 1].low });
        }
        if (name === "midnight" && d.midnightIdx >= 0) {
          out.push({ k: "level", id: "mid:" + d.d, text: "00:00", from: bars[d.midnightIdx].time, to: dayEnd, price: d.midnight });
        }
      }
      return out;
    }
    if (name === "fvg") {
      fvgs(bars).forEach(function (g) {
        if (g.filled >= 0 && !p.showFilled) return;
        out.push({ k: "gap", id: "fvg:" + bars[g.idx].time + ":" + g.dir, dir: g.dir, top: g.top, bottom: g.bottom,
          from: bars[g.idx - 1].time, to: g.filled >= 0 ? bars[g.filled].time : end, open: g.filled < 0 });
      });
      return out;
    }
    if (name === "structure") {
      var s = structure(bars, p.strength || 2);
      s.swings.forEach(function (x) {
        out.push({ k: "swing", id: "sw:" + bars[x.idx].time + ":" + x.type, side: x.type, time: bars[x.idx].time,
          price: x.price, text: x.label || "" });
      });
      s.breaks.forEach(function (b) {
        out.push({ k: "break", id: "br:" + bars[b.swing].time + ":" + b.dir, text: b.kind, dir: b.dir, price: b.price,
          from: bars[b.swing].time, to: bars[b.idx].time });
      });
      return out;
    }
    var values = name === "ema" ? ema(bars, p.length || 20) : vwap(bars), points = [];
    for (i = 0; i < bars.length; i++) if (values[i] != null) points.push([bars[i].time, values[i]]);
    if (points.length) out.push({ k: "line", id: name, name: name === "ema" ? "EMA " + (p.length || 20) : "VWAP", points: points });
    return out;
  }

  var api = { tradingDay: tradingDay, sessionDays: sessionDays, dayIndex: dayIndex, levelsAtClose: levelsAtClose,
    fvgs: fvgs, structure: structure, ema: ema, vwap: vwap, smt: smt, smtSpecs: smtSpecs, NAMES: NAMES, run: run };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayIndicators = api;
})(this);
