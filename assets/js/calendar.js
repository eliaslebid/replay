/* New York clock for jumps and FX-day keys. DST via Intl; offsets cached per
   UTC hour (offsets only change on hour boundaries). */
(function (root) {
  "use strict";
  var fmt = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
  var cache = {};
  function parts(ts) {
    var hourKey = Math.floor(ts / 3600);
    var base = cache[hourKey];
    if (!base) {
      var p = {};
      fmt.formatToParts(new Date(hourKey * 3600 * 1000)).forEach(function (x) { p[x.type] = x.value; });
      base = cache[hourKey] = { y: p.year, mo: p.month, d: p.day, h: parseInt(p.hour, 10) };
    }
    return { y: base.y, mo: base.mo, d: base.d, h: base.h, mi: Math.floor((ts % 3600) / 60) };
  }
  function etMinutes(ts) { var p = parts(ts); return p.h * 60 + p.mi; }
  function fxDayKey(ts) { var p = parts(ts + 7 * 3600); return p.y + "-" + p.mo + "-" + p.d; }

  var TESTS = {
    dayOpen: function (b, a) { return fxDayKey(b.time) !== fxDayKey(a.time); },
    asia: function (b, a) { return etMinutes(b.time) >= 1140 && (etMinutes(a.time) < 1140 || fxDayKey(b.time) !== fxDayKey(a.time)); },
    london: function (b, a) { return b.session === 1 && a.session !== 1; },
    ny: function (b, a) { return b.session === 2 && a.session !== 2; },
  };
  function nextJump(bars, from, kind) {
    if (kind === "session") {
      var c = ["asia", "london", "ny"].map(function (k) { return nextJump(bars, from, k); })
        .filter(function (i) { return i >= 0; });
      return c.length ? Math.min.apply(null, c) : -1;
    }
    var t = TESTS[kind];
    for (var i = from + 1; i < bars.length; i++) if (t(bars[i], bars[i - 1])) return i;
    return -1;
  }

  /* The Europe/Prague calendar day, for the prop daily reset. Prague is always a whole
     number of hours from UTC, so the day is cached per UTC hour. */
  var pfmt = new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Prague", hourCycle: "h23",
    year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" });
  var pcache = {};
  function pragueDayKey(ts) {
    var hourKey = Math.floor(ts / 3600), key = pcache[hourKey];
    if (!key) {
      var p = {};
      pfmt.formatToParts(new Date(hourKey * 3600 * 1000)).forEach(function (x) { p[x.type] = x.value; });
      key = pcache[hourKey] = p.year + "-" + p.month + "-" + p.day;
    }
    return key;
  }

  var api = { etMinutes: etMinutes, etParts: parts, fxDayKey: fxDayKey, nextJump: nextJump, pragueDayKey: pragueDayKey };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayCalendar = api;
})(this);
