/* ==========================================================================
   Journal statistics. Pure functions over journal rows; the analytics page
   and the app's journal box both read from here, so they cannot disagree.
   minTRL is a port of smc_trading.validation.stats.min_track_record_length,
   pinned against Python by tests/stats.test.js.
   ========================================================================== */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var K = node ? require("./calendar.js") : root.ReplayCalendar;
  var WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  var NONE = "—";

  function placed(t) { return t.placedTime != null ? t.placedTime : t.entryTime; }
  function two(n) { return (n < 10 ? "0" : "") + n; }

  /* --- grouping keys ------------------------------------------------------- */
  var keys = {
    session: function (t) { return t.sessionId; },
    symbol: function (t) { return t.symbol; },
    side: function (t) { return t.dir; },
    model: function (t) { return t.model; },
    tag: function (t) { return t.tags && t.tags.length ? t.tags : [NONE]; },
    preset: function (t) { return t.legacy ? "research-v1" : (t.costs || "research"); },
    /* London and New York come from the bar the order was placed on; Asia is 19:00-24:00 New York. */
    killzone: function (t) {
      if (t.session === "LO" || t.session === "NY") return t.session;
      var ts = placed(t);
      return ts != null && K.etMinutes(ts) >= 1140 ? "Asia" : "other";
    },
    weekday: function (t) {
      var ts = placed(t);
      if (ts == null) return NONE;
      var p = K.etParts(ts);
      return WEEKDAYS[new Date(Date.UTC(+p.y, +p.mo - 1, +p.d)).getUTCDay()];
    },
    hour: function (t) { var ts = placed(t); return ts == null ? NONE : two(K.etParts(ts).h); },
    month: function (t) { return new Date(t.exitTime * 1000).toISOString().slice(0, 7); },
  };
  function label(v) { return v == null || v === "" ? NONE : String(v); }

  function filter(rows, f) {
    var names = Object.keys(f || {}).filter(function (k) { return f[k] != null && f[k] !== "" && keys[k]; });
    return rows.filter(function (t) {
      return names.every(function (k) {
        var have = keys[k](t), want = String(f[k]);
        return Array.isArray(have) ? have.indexOf(want) !== -1 : label(have) === want;
      });
    });
  }
  function collect(sessions) {
    var out = [];
    sessions.forEach(function (s) {
      (s.journal || []).forEach(function (t, i) {
        var c = {};
        Object.keys(t).forEach(function (k) { if (k !== "__proto__") c[k] = t[k]; });   // an imported row must not swap the copy's prototype
        c.sessionId = s.id; c.sessionName = s.name; c.index = i;
        out.push(c);
      });
    });
    return out;
  }

  /* --- performance --------------------------------------------------------- */
  function summary(rows, opts) {
    var be = opts && opts.beThreshold != null ? opts.beThreshold : 0.1;
    var n = rows.length;
    if (!n) return null;
    var s = { n: n, wins: 0, losses: 0, breakevens: 0, totalR: 0, netCash: 0, maxR: -Infinity, minR: Infinity,
      maxWinStreak: 0, maxLossStreak: 0, maxDDR: 0, ambiguous: 0,
      ambiguousByClock: { m5: 0, m1: 0 } };
    var gw = 0, gl = 0, winR = 0, lossR = 0, cashN = 0, ws = 0, ls = 0, dur = 0, durN = 0, peak = 0, presets = Object.create(null);
    rows.forEach(function (t) {
      var r = t.r;
      s.totalR += r;
      if (r > 0) gw += r; else gl -= r;
      if (r > be) { s.wins += 1; winR += r; ws += 1; ls = 0; }
      else if (r < -be) { s.losses += 1; lossR -= r; ls += 1; ws = 0; }
      else s.breakevens += 1;
      if (ws > s.maxWinStreak) s.maxWinStreak = ws;
      if (ls > s.maxLossStreak) s.maxLossStreak = ls;
      if (r > s.maxR) s.maxR = r;
      if (r < s.minR) s.minR = r;
      if (s.totalR > peak) peak = s.totalR;
      if (peak - s.totalR > s.maxDDR) s.maxDDR = peak - s.totalR;
      if (!t.legacy && t.cash != null) { s.netCash += t.cash; cashN += 1; }
      var a = t.fillTime != null ? t.fillTime : placed(t);
      if (a != null && t.exitTime != null) { dur += t.exitTime - a; durN += 1; }
      presets[keys.preset(t)] = true;
      s.ambiguous += t.ambiguousBars || 0;
      s.ambiguousByClock[t.clock === "m1" ? "m1" : "m5"] += t.ambiguousBars || 0;
    });
    s.winRate = (s.wins / n) * 100;
    s.expectancyR = s.totalR / n;
    s.expectancyCash = cashN ? s.netCash / cashN : 0;
    s.avgWinR = s.wins ? winR / s.wins : 0;
    s.avgLossR = s.losses ? lossR / s.losses : 0;
    s.profitFactor = gl > 0 ? gw / gl : (gw > 0 ? Infinity : 0);
    s.avgDurationSec = durN ? dur / durN : 0;
    s.presets = Object.keys(presets).sort();
    s.mixedPresets = s.presets.length > 1;
    return s;
  }

  function byKey(rows, keyFn, opts) {
    var groups = Object.create(null), order = [];   // keys are user text: "constructor" and "__proto__" are ordinary names
    rows.forEach(function (t) {
      var k = keyFn(t);
      (Array.isArray(k) ? k : [k]).forEach(function (one) {
        var name = label(one);
        if (!groups[name]) { groups[name] = []; order.push(name); }
        groups[name].push(t);
      });
    });
    return order.map(function (name) {
      var s = summary(groups[name], opts);
      return { key: name, n: s.n, winRate: s.winRate, totalR: s.totalR, expectancyR: s.expectancyR, netCash: s.netCash };
    });
  }

  /* --- equity and risk ----------------------------------------------------- */
  function equity(rows, start) {
    var sorted = rows.slice().sort(function (a, b) { return a.exitTime - b.exitTime; });
    var cash = start || 0, r = 0, first = null;
    sorted.forEach(function (t) {
      var p = placed(t) != null ? placed(t) : t.exitTime;
      if (first === null || p < first) first = p;
    });
    var out = [{ t: first, cash: cash, r: 0 }];
    sorted.forEach(function (t) {
      if (!t.legacy) cash += t.cash || 0;
      r += t.r;
      out.push({ t: t.exitTime, cash: cash, r: r });
    });
    return out;
  }
  /* Drawdown from the running peak of `field`. Recovery time runs from the peak to the
     first point back at or above it; a drawdown still open at the end is `underwater`. */
  function drawdown(points, field) {
    var peak = -Infinity, peakT = null, since = null, inDD = false;
    var out = { max: 0, maxPct: 0, avg: 0, longestRecoverySec: 0, underwater: false, underwaterSec: 0 };
    var sum = 0;
    points.forEach(function (p) {
      var v = p[field];
      if (v >= peak) {
        if (inDD && since != null && p.t != null) out.longestRecoverySec = Math.max(out.longestRecoverySec, p.t - since);
        inDD = false; peak = v; peakT = p.t;
        return;
      }
      if (!inDD) { inDD = true; since = peakT; }
      var d = peak - v;
      sum += d;
      if (d > out.max) out.max = d;
      if (peak > 0 && (d / peak) * 100 > out.maxPct) out.maxPct = (d / peak) * 100;
    });
    out.avg = points.length ? sum / points.length : 0;
    out.underwater = inDD;
    var last = points[points.length - 1];
    if (inDD && since != null && last && last.t != null) out.underwaterSec = last.t - since;
    return out;
  }
  function calendar(rows) {
    var out = {};
    rows.forEach(function (t) {
      var k = K.fxDayKey(t.exitTime), d = out[k] || (out[k] = { n: 0, cash: 0, r: 0 });
      d.n += 1; d.r += t.r;
      if (!t.legacy) d.cash += t.cash || 0;
    });
    return out;
  }

  /* --- excursion ----------------------------------------------------------- */
  function histogram(values, lo, hi, bins) {
    var out = [], w = (hi - lo) / bins;
    for (var i = 0; i < bins; i++) out.push({ lo: lo + i * w, hi: lo + (i + 1) * w, n: 0 });
    values.forEach(function (v) {
      if (v == null || isNaN(v)) return;
      out[Math.max(0, Math.min(bins - 1, Math.floor((v - lo) / w)))].n += 1;
    });
    return out;
  }
  function leftOnTable(rows) {
    var n = 0, total = 0;
    rows.forEach(function (t) {
      if (t.mfeR == null) return;
      n += 1;
      total += Math.max(0, t.mfeR - t.r);
    });
    return { n: n, totalR: total, meanR: n ? total / n : 0 };
  }

  /* --- sample-size honesty (Bailey & Lopez de Prado) ------------------------ */
  function moments(x) {
    var a = x.filter(function (v) { return typeof v === "number" && !isNaN(v); }), n = a.length, i;
    if (n < 2) return { n: n, mean: n ? a[0] : NaN, std: NaN, skew: NaN, kurt: NaN };
    var mu = 0;
    for (i = 0; i < n; i++) mu += a[i];
    mu /= n;
    var m2 = 0, m3 = 0, m4 = 0;
    for (i = 0; i < n; i++) { var d = a[i] - mu; m2 += d * d; m3 += d * d * d; m4 += d * d * d * d; }
    var ss = m2;
    m2 /= n; m3 /= n; m4 /= n;
    if (m2 <= 0) return { n: n, mean: mu, std: 0, skew: NaN, kurt: NaN };
    return { n: n, mean: mu, std: Math.sqrt(ss / (n - 1)), skew: m3 / Math.pow(m2, 1.5), kurt: m4 / (m2 * m2) };
  }
  var A = [-3.969683028665376e01, 2.209460984245205e02, -2.759285104469687e02, 1.383577518672690e02, -3.066479806614716e01, 2.506628277459239e00];
  var B = [-5.447609879822406e01, 1.615858368580409e02, -1.556989798598866e02, 6.680131188771972e01, -1.328068155288572e01];
  var C = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e00, -2.549732539343734e00, 4.374664141464968e00, 2.938163982698783e00];
  var D = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e00, 3.754408661907416e00];
  /* Inverse standard normal CDF, Acklam's approximation (the same one Python uses). */
  function normalPpf(p) {
    if (p <= 0) return -Infinity;
    if (p >= 1) return Infinity;
    var q, r;
    if (p < 0.02425) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) /
        ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
    }
    if (p > 1 - 0.02425) {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((C[0] * q + C[1]) * q + C[2]) * q + C[3]) * q + C[4]) * q + C[5]) /
        ((((D[0] * q + D[1]) * q + D[2]) * q + D[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return ((((((A[0] * r + A[1]) * r + A[2]) * r + A[3]) * r + A[4]) * r + A[5]) * q) /
      (((((B[0] * r + B[1]) * r + B[2]) * r + B[3]) * r + B[4]) * r + 1);
  }
  /* Trades needed before the per-trade Sharpe is distinguishable from `bench`.
     Infinity when the sample Sharpe is at or below it; NaN when undefined. */
  function minTRL(rs, bench, confidence) {
    var b = bench || 0, m = moments(rs);
    if (m.n < 3 || !m.std || isNaN(m.std)) return NaN;
    var sr = m.mean / m.std;
    if (sr <= b) return Infinity;
    var denom = 1 - m.skew * sr + ((m.kurt - 1) / 4) * sr * sr;
    if (denom <= 0 || isNaN(denom)) return NaN;
    var z = normalPpf(confidence == null ? 0.95 : confidence);
    return 1 + denom * Math.pow(z / (sr - b), 2);
  }

  /* mulberry32: a small seeded generator, so a Monte Carlo run can be reproduced. */
  function rng(seed) {
    var a = seed >>> 0;
    return function () {
      a = (a + 0x6D2B79F5) >>> 0;
      var t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function quantile(arr, f) {
    var s = arr.slice().sort(function (x, y) { return x - y; });
    return s[Math.floor(f * (s.length - 1))];
  }
  /* Bootstrap the R sequence: `n` paths of the same length drawn with replacement.
     Bands are the 5/50/95% cumulative R after each trade. */
  function monteCarlo(rs, n, seed) {
    var len = rs.length, paths = n || 1000;
    if (!len) return null;
    var rand = rng(seed == null ? 1 : seed), cols = [], finals = [], dds = [], k, p;
    for (k = 0; k < len; k++) cols.push(new Array(paths));
    for (p = 0; p < paths; p++) {
      var cum = 0, peak = 0, dd = 0;
      for (k = 0; k < len; k++) {
        cum += rs[Math.floor(rand() * len)];
        cols[k][p] = cum;
        if (cum > peak) peak = cum;
        if (peak - cum > dd) dd = peak - cum;
      }
      finals.push(cum); dds.push(dd);
    }
    function col(f) { return cols.map(function (c) { return quantile(c, f); }); }
    return { n: paths, steps: len, p5: col(0.05), p50: col(0.5), p95: col(0.95),
      final: { p5: quantile(finals, 0.05), p50: quantile(finals, 0.5), p95: quantile(finals, 0.95) },
      maxDD: { p50: quantile(dds, 0.5), p95: quantile(dds, 0.95) },
      probLoss: finals.filter(function (v) { return v < 0; }).length / paths };
  }

  /* Per rule of one strategy: the trades taken with it ticked against those without. */
  function byRule(rows, strategy) {
    var mine = rows.filter(function (t) { return t.strategyId === strategy.id && t.checks; });
    function cell(list) {
      var s = summary(list);
      return s ? { n: s.n, winRate: s.winRate, expectancyR: s.expectancyR } : { n: 0, winRate: 0, expectancyR: 0 };
    }
    return strategy.rules.map(function (rule) {
      return { id: rule.id, text: rule.text, required: !!rule.required,
        ticked: cell(mine.filter(function (t) { return !!t.checks[rule.id]; })),
        unticked: cell(mine.filter(function (t) { return !t.checks[rule.id]; })) };
    });
  }

  var api = { keys: keys, filter: filter, collect: collect, summary: summary, byKey: byKey, equity: equity,
    drawdown: drawdown, calendar: calendar, histogram: histogram, leftOnTable: leftOnTable,
    moments: moments, normalPpf: normalPpf, minTRL: minTRL, rng: rng, monteCarlo: monteCarlo, byRule: byRule, NONE: NONE };
  if (node) module.exports = api;
  else root.ReplayStats = api;
})(this);
