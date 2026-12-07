/* Wall clock of a named zone, both directions, for the session and range engines.
   DST via Intl; every zone used (Tokyo, Berlin, London, New York) is a whole number
   of hours from UTC, so the wall clock is cached per zone and UTC hour. */
(function (root) {
  "use strict";
  var DAY = 86400;
  var fmts = {};
  var cache = {};
  function hourParts(hourKey, zone) {
    var key = zone + "|" + hourKey, base = cache[key];
    if (!base) {
      var fmt = fmts[zone] || (fmts[zone] = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" }));
      var p = {};
      fmt.formatToParts(new Date(hourKey * 3600 * 1000)).forEach(function (x) { p[x.type] = x.value; });
      var y = parseInt(p.year, 10), mo = parseInt(p.month, 10), d = parseInt(p.day, 10), h = parseInt(p.hour, 10);
      var wall = Date.UTC(y, mo - 1, d, h) / 1000;
      base = cache[key] = { y: y, mo: mo, d: d, h: h, dow: new Date(wall * 1000).getUTCDay(), off: wall - hourKey * 3600 };
    }
    return base;
  }

  /* { y, mo, d, h, mi, dow } of the zone's wall clock at ts; dow 0 = Sunday. */
  function parts(ts, zone) {
    var hourKey = Math.floor(ts / 3600), b = hourParts(hourKey, zone);
    return { y: b.y, mo: b.mo, d: b.d, h: b.h, mi: Math.floor((ts - hourKey * 3600) / 60), dow: b.dow };
  }
  /* Seconds east of UTC at ts. */
  function offset(ts, zone) { return hourParts(Math.floor(ts / 3600), zone).off; }

  /* UTC seconds of a wall time; d (and h, mi) may overflow. A repeated wall time
     (autumn change) gives its first instance; a skipped one (spring change) is read
     with the offset before the change, as Date does. */
  function utc(y, mo, d, h, mi, zone) {
    var wall = Date.UTC(y, mo - 1, d, h, mi) / 1000;
    var before = wall - offset(wall - DAY, zone), after = wall - offset(wall + DAY, zone);
    var first = Math.min(before, after), second = Math.max(before, after);
    if (first + offset(first, zone) === wall) return first;
    if (second + offset(second, zone) === wall) return second;
    return before;
  }

  /* Whole days since 1970-01-01 of the zone's wall-clock date at ts, and back. */
  function day(ts, zone) { var p = hourParts(Math.floor(ts / 3600), zone); return Date.UTC(p.y, p.mo - 1, p.d) / 1000 / DAY; }
  function ymd(n) {
    var t = new Date(n * DAY * 1000);
    return { y: t.getUTCFullYear(), mo: t.getUTCMonth() + 1, d: t.getUTCDate() };
  }

  var api = { parts: parts, offset: offset, utc: utc, day: day, ymd: ymd };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayZones = api;
})(this);
