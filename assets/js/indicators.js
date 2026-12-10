/* ==========================================================================
   Indicators, computed from the bars revealed so far and nothing else.

   Each one is a port of a research detector and is held to it by
   tests/fixtures/indicators.json (written by ascm/scripts/replay_indicator_fixtures.py):
   session levels from sweep_fade.session_levels, fair value gaps from the SIBI / BISI
   detectors, swings and BOS / MSS from MarketStructureDetector, swing terms (STH / ITH /
   LTH) from detection.terms. The trading day here is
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

  /* --- swing terms: STH / ITH / LTH --------------------------------------------------
     A port of ascm detection/terms.py (spec: ascm docs/superpowers/specs/2026-12-07-swing-
     terms-design.md). Every fractal swing is short term; an ITH also has a lower STH on each
     side (nested, known when the next STH is) or trades into a gap of the chart that nothing
     had entered since it formed (rebalance, known with the swing); an LTH does the same to a
     gap of the anchor candles (`anchorBars`, folded from a longer unit). Highs are computed
     as they are; lows as the same computation on -low. */
  function rawGaps(H, L) {
    var out = [];
    for (var g = 1; g < H.length - 1; g++) {
      if (L[g + 1] > H[g - 1]) out.push({ g: g, dir: "bull", bottom: H[g - 1], top: L[g + 1], known: g + 1 });
      else if (L[g - 1] > H[g + 1]) out.push({ g: g, dir: "bear", bottom: H[g + 1], top: L[g - 1], known: g + 1 });
    }
    return out;
  }
  function firstHit(x, start, v, strict) {
    for (var j = Math.max(start, 0); j < x.length; j++) if (strict ? x[j] > v : x[j] >= v) return j;
    return -1;
  }
  // First index with a[i] >= v (`after`: > v), as numpy's searchsorted left (right).
  function bound(a, v, after) {
    var lo = 0, hi = a.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (after ? a[mid] <= v : a[mid] < v) lo = mid + 1; else hi = mid; }
    return lo;
  }
  function depthOf(p, c) {
    var ce = (c.bottom + c.top) / 2;
    return p < ce ? "touch" : p < c.top ? "ce" : "full";
  }
  // Gap of record for swing bar s: entered first within [s - n, s], known by bar s - 1, formed last.
  function creditOf(cands, n) {
    var byEntry = Object.create(null);
    cands.forEach(function (c) { if (c.entry >= 0) (byEntry[c.entry] = byEntry[c.entry] || []).push(c); });
    return function (s) {
      var best = null;
      for (var e = s - n; e <= s; e++) {
        (byEntry[e] || []).forEach(function (c) { if (c.known <= s - 1 && (!best || c.g > best.g)) best = c; });
      }
      return best;
    };
  }
  function terms(bars, params) {
    var p = params || {}, n = p.strength || 1, A = p.anchorBars || null, i;
    var H = [], L = [], NL = [], times = [];
    for (i = 0; i < bars.length; i++) { H.push(bars[i].high); L.push(bars[i].low); NL.push(-bars[i].low); times.push(bars[i].time); }
    var gaps = rawGaps(H, L), aGaps = null, aTimes = null, aH = null, aNL = null;
    if (A) {
      aTimes = A.map(function (b) { return b.time; });
      aH = A.map(function (b) { return b.high; });
      aNL = A.map(function (b) { return -b.low; });
      aGaps = rawGaps(aH, A.map(function (b) { return b.low; }));
    }
    var swings = [], breaks = [];
    [["high", H, "bear", 1, aH], ["low", NL, "bull", -1, aNL]].forEach(function (S) {
      var side = S[0], x = S[1], want = S[2], sign = S[3], ax = S[4];
      function span(gp) { return sign > 0 ? [gp.bottom, gp.top] : [-gp.top, -gp.bottom]; }
      var chart = [];
      gaps.forEach(function (gp) {
        if (gp.dir !== want) return;
        var bt = span(gp);
        chart.push({ g: gp.g, bottom: bt[0], top: bt[1], known: gp.known, entry: firstHit(x, gp.known + 1, bt[0]) });
      });
      var anchor = [];
      (aGaps || []).forEach(function (gp) {
        if (gp.dir !== want || gp.g + 2 >= aTimes.length) return;
        var bt = span(gp), known = bound(times, aTimes[gp.g + 2], false) - 1;
        if (known < 0 && times.length) {
          // Known before the first chart bar: entered on an anchor candle closed by then?
          var last = bound(aTimes, times[0], true) - 2, hit = false;
          for (var j = gp.g + 2; j <= last; j++) if (ax[j] >= bt[0]) { hit = true; break; }
          if (hit) { anchor.push({ g: gp.g, bottom: bt[0], top: bt[1], known: known, entry: -2 }); return; }
        }
        anchor.push({ g: gp.g, bottom: bt[0], top: bt[1], known: known, entry: firstHit(x, known + 1, bt[0]) });
      });
      var idx = [];
      for (i = n; i < x.length - n; i++) {
        var top = true;
        for (var k = 1; k <= n && top; k++) if (!(x[i] > x[i - k] && x[i] > x[i + k])) top = false;
        if (top) idx.push(i);
      }
      var chartOf = creditOf(chart, n), anchorOf = creditOf(anchor, n);
      idx.forEach(function (s, k) {
        var pr = x[s], prev = k > 0 ? x[idx[k - 1]] : null, nxt = k + 1 < idx.length ? x[idx[k + 1]] : null;
        var nested = prev !== null && nxt !== null && prev < pr && nxt < pr;
        var gap = chartOf(s), agap = anchorOf(s), nextAt = nxt !== null ? idx[k + 1] + n : null;
        var ith = nested && gap ? "both" : nested ? "nested" : gap ? "rebalance" : null;
        var r = { idx: s, side: side, price: pr * sign, term: "short", reason: null, ithReason: ith, depth: null,
          weakLeft: null, weakRight: null, confirm: s + n, nextAt: nextAt, gap: gap ? gap.g : null,
          anchorGap: agap ? aTimes[agap.g] : null };
        if (agap) { r.term = "long"; r.reason = "htf_rebalance"; r.depth = depthOf(pr, agap); }
        else if (ith) { r.term = "intermediate"; r.reason = ith; r.depth = gap ? depthOf(pr, gap) : null; r.confirm = gap ? s + n : nextAt; }
        if (agap || gap) {
          r.weakLeft = prev === null ? null : !(pr > prev);
          if (nxt !== null) r.weakRight = !(pr > nxt);
        }
        swings.push(r);
        if (r.term !== "short") {
          var hit = firstHit(x, r.confirm + 1, pr, true);
          if (hit >= 0) breaks.push({ swing: s, term: r.term, side: side, idx: hit });
        }
      });
    });
    swings.sort(function (a, b) { return a.idx - b.idx || (a.side === "high" ? -1 : 1); });
    breaks.sort(function (a, b) { return a.idx - b.idx || a.swing - b.swing || (a.side < b.side ? -1 : a.side > b.side ? 1 : 0); });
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

     Whether there is an event, and its levels, is read up to its sweep candle and nothing
     after, so that never changes once the candle has closed. Each event also says how the
     index stood to its level: `refSide` ("low" or "high", the side of the index that held),
     `near` and `nearTime` (the closest the index came to the level between the swing's
     window and the sweep candle), and what became of the level afterwards, which later
     candles can still fill in: `takenAt` (the first index candle after the sweep that trades
     through it) or `lostAt` (the first candle past a jump: the level is not followed across a
     roll). Both are null while the level still holds.

     No event when the index has no candle at the sweep or around the swing (it is shut
     three hours a day), or when one of `jumps` (times the index reopened on another futures
     contract; `seconds` is the candle length) falls between the swing's window and the end of
     the sweep candle: a level from before a roll says nothing about prices after it. */
  function smt(lead, follow, params) {
    var p = params || {}, n = p.strength || 2, inverse = p.inverse !== false, span = p.span || 100;
    var jumps = p.jumps || [], len = p.seconds || 0, at = {}, out = [], i, j;
    for (i = 0; i < follow.length; i++) at[follow[i].time] = follow[i];
    function sweep(a, side) {
      var up = side === "high", price = up ? lead[a].high : lead[a].low, t = -1, k, f, v;
      for (k = a + 1; k < lead.length && k <= a + span; k++) {
        if (up ? lead[k].high > price : lead[k].low < price) { t = k; break; }
      }
      if (t < 0 || !at[lead[t].time]) return;
      for (k = 0; k < jumps.length; k++) if (jumps[k] > lead[a - n].time && jumps[k] < lead[t].time + len) return;
      var wantLow = up === inverse, level = null, levelTime = null;
      for (k = a - n; k <= a + n; k++) {
        f = at[lead[k].time];
        if (!f) continue;
        v = wantLow ? f.low : f.high;
        if (level === null || (wantLow ? v < level : v > level)) { level = v; levelTime = f.time; }
      }
      if (level === null) return;
      var near = null, nearTime = null;
      for (k = a + n + 1; k <= t; k++) {
        f = at[lead[k].time];
        if (!f) continue;
        v = wantLow ? f.low : f.high;
        if (wantLow ? v < level : v > level) return;   // the index took its level too
        if (near === null || (wantLow ? v < near : v > near)) { near = v; nearTime = f.time; }
      }
      // After the mark: the level is followed until an index candle trades through it, or to the next roll.
      var takenAt = null, lostAt = null, roll = null;
      for (k = 0; k < jumps.length; k++) if (jumps[k] >= lead[t].time + len && (roll === null || jumps[k] < roll)) roll = jumps[k];
      for (k = t + 1; k < lead.length; k++) {
        if (roll !== null && lead[k].time + len > roll) { lostAt = lead[k].time; break; }
        f = at[lead[k].time];
        if (f && (wantLow ? f.low < level : f.high > level)) { takenAt = f.time; break; }
      }
      out.push({ idx: t, swing: a, side: side, dir: up ? "bear" : "bull", price: price, time: lead[a].time,
        at: lead[t].time, level: level, levelTime: levelTime, refSide: wantLow ? "low" : "high",
        near: near, nearTime: nearTime, takenAt: takenAt, lostAt: lostAt });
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
  /* What to draw for smt() events. `opts`: { follow (default true), now (the time of the
     newest candle), digits (the index's decimals, default 3) }.

     On the price pane: the swept level from the swing to the sweep candle, labelled with the
     side that was taken, and a vertical link at the sweep candle. On the index pane: the level
     that held, from the candle that set it, labelled with the side and by how much the index
     missed it; the gap between the level and the index's closest approach; and the same link.
     With `follow`, the held level runs on from the sweep candle to `now` for as long as it
     holds; once the index takes it the line ends there, the label gives the time (`clock`,
     which the chart writes in its own zone) and every part of the mark is `faded`. A level
     lost to a roll ends at that candle and fades too. Labels sit on the outer side of their
     level: above a high, below a low. */
  function smtSpecs(events, opts) {
    var o = opts || {}, follow = o.follow !== false, digits = o.digits == null ? 3 : o.digits, main = [], ref = [];
    events.forEach(function (e) {
      var id = "smt:" + e.time + ":" + e.side, taken = follow && e.takenAt != null, lost = follow && !taken && e.lostAt != null;
      var faded = taken || lost, gap = Math.abs(e.near - e.level);
      main.push({ k: "smt", id: id, text: "SMT \u00b7 " + e.side + " taken", dir: e.dir, price: e.price, from: e.time, to: e.at,
        place: e.side === "high" ? "above" : "below", faded: faded });
      main.push({ k: "smtlink", id: id + ":link", dir: e.dir, time: e.at, faded: faded });
      if (gap > 0) {
        ref.push({ k: "smtgap", id: id + ":gap", dir: e.dir, from: e.levelTime, to: e.at,
          top: Math.max(e.near, e.level), bottom: Math.min(e.near, e.level), faded: faded });
      }
      ref.push({ k: "smt", id: id, dir: e.dir, price: e.level, from: e.levelTime, to: e.at,
        text: taken ? e.refSide + " taken" : e.refSide + " not taken \u00b7 " + (gap > 0 ? "missed by " + gap.toFixed(digits) : "touched"),
        clock: taken ? e.takenAt : null, place: e.refSide === "low" ? "below" : "above", faded: faded });
      var end = taken ? e.takenAt : lost ? e.lostAt : o.now;
      if (follow && end != null && end >= e.at) {
        ref.push({ k: "smtlive", id: id + ":live", dir: e.dir, price: e.level, from: e.at, to: end,
          cap: taken ? "cross" : lost ? null : "ring", faded: faded });
      }
      ref.push({ k: "smtlink", id: id + ":link", dir: e.dir, time: e.at, faded: faded });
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
      var s = structure(bars, p.strength || 2), held = Object.create(null), gone = Object.create(null);
      if (p.terms) {
        var tm = terms(bars, { strength: p.strength || 2, anchorBars: p.anchorBars });
        tm.swings.forEach(function (r) { if (r.term !== "short") held[r.idx + ":" + r.side] = r; });
        tm.breaks.forEach(function (b) { gone[b.swing + ":" + b.side] = b; });
      }
      // ITH / ITL / LTH / LTL. A term is drawn as marks, never as a line: the swing (`term`, and
      // `weak` when the swing that rebalanced is not beyond a neighbouring STH; `taken` once a
      // candle has traded through it), a tick on that candle ("termtaken") and, while the level
      // stands, its tag on the price scale ("termlevel").
      var code = function (r) { return (r.term === "long" ? "LT" : "IT") + (r.side === "high" ? "H" : "L"); };
      var weak = function (r) { return !!(r.weakLeft || r.weakRight); };
      var toneOf = function (r) { return r.term === "long" ? "termLong" : "term"; };
      // `termsOnly`: the term levels without the swings indicator — no HH / LH labels, no BOS / MSS.
      var only = !!p.termsOnly;
      s.swings.forEach(function (x) {
        var r = held[x.idx + ":" + x.type];
        if (only && !r) return;
        var spec = { k: "swing", id: "sw:" + bars[x.idx].time + ":" + x.type, side: x.type, time: bars[x.idx].time,
          price: x.price, text: x.label || "" };
        if (r) {
          spec.text = code(r) + (x.label && !only ? " · " + x.label : "");
          spec.tone = toneOf(r);
          spec.term = r.term;
          spec.weak = weak(r);
          var t = gone[x.idx + ":" + x.type];
          if (t) spec.taken = bars[t.idx].time;
        }
        out.push(spec);
      });
      var shown = Object.create(null);
      (only ? [] : s.breaks).forEach(function (b) {
        var key = b.swing + ":" + (b.dir === "bull" ? "high" : "low"), r = held[key], t = gone[key];
        var text = b.kind;
        if (r && t && t.idx === b.idx) { text += " · " + code(r); shown[key] = true; }   // e.g. "MSS · ITL"
        out.push({ k: "break", id: "br:" + bars[b.swing].time + ":" + b.dir, text: text, dir: b.dir, price: b.price,
          from: bars[b.swing].time, to: bars[b.idx].time });
      });
      // Where a term was taken, unless a BOS / MSS of the swing already ends on that candle, and
      // the levels still standing: every LTH / LTL, and the last six ITHs and ITLs on each side.
      var standing = { high: [], low: [] };
      Object.keys(held).forEach(function (key) {
        var r = held[key], t = gone[key], from = bars[r.idx].time;
        if (t) {
          if (!shown[key]) {
            out.push({ k: "termtaken", id: "tb:" + from + ":" + r.side, text: code(r), tone: toneOf(r), side: r.side,
              price: r.price, from: from, to: bars[t.idx].time });
          }
        } else standing[r.side].push(r);
      });
      ["high", "low"].forEach(function (side) {
        var list = standing[side].sort(function (a, b) { return a.idx - b.idx; }), its = 0;
        for (var j = list.length - 1; j >= 0; j--) {
          var r = list[j];
          if (r.term !== "long" && ++its > 6) continue;
          out.push({ k: "termlevel", id: "tl:" + bars[r.idx].time + ":" + side, text: code(r), tone: toneOf(r), weak: weak(r), side: side,
            from: bars[r.idx].time, to: end, price: r.price });
        }
      });
      return out;
    }
    var values = name === "ema" ? ema(bars, p.length || 20) : vwap(bars), points = [];
    for (i = 0; i < bars.length; i++) if (values[i] != null) points.push([bars[i].time, values[i]]);
    if (points.length) out.push({ k: "line", id: name, name: name === "ema" ? "EMA " + (p.length || 20) : "VWAP", points: points });
    return out;
  }

  var api = { tradingDay: tradingDay, sessionDays: sessionDays, dayIndex: dayIndex, levelsAtClose: levelsAtClose,
    fvgs: fvgs, structure: structure, terms: terms, ema: ema, vwap: vwap, smt: smt, smtSpecs: smtSpecs, NAMES: NAMES, run: run };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayIndicators = api;
})(this);
