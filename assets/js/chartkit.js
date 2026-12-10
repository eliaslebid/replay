/* ==========================================================================
   SMC Replay — the chart.

   TradingView Lightweight Charts draws the candles; lightweight-charts-drawing
   draws and edits the drawings. This file is the only place that talks to
   either: app.js works in the app's own terms (bars with real UTC times in
   seconds, drawings as { id, name, points: [{ timestamp (ms), value }] }).

   Two things here are not obvious:

   1. Chart time is not real time. Lightweight Charts has no time zone and puts
      its axis ticks on UTC boundaries, so every bar is keyed by a display time:
      the wall clock of the chosen zone for intraday bars, the UTC midnight of the
      FX day for D1 / W1 / MN candles (whose real time is 17:00 New York the
      evening before). `keys()` maps both ways; nothing outside this file sees a key.
   2. Order lines are not drawings. They are the library's price lines plus a small
      drag handler, so the drawing tools can never select, clone or delete one.
   ========================================================================== */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var T = node ? require("./transform.js") : root.ReplayTransform;
  var K = node ? require("./calendar.js") : root.ReplayCalendar;
  var Tools = node ? require("./tools.js") : root.ReplayTools;

  /* --- display time ---------------------------------------------------------- */
  var zoneFmt = {}, zoneOff = {};
  /* Seconds to add to UTC for the wall clock of `zone` at `ts`; cached per UTC hour. */
  function zoneOffset(ts, zone) {
    if (!zone || zone === "UTC") return 0;
    var hour = Math.floor(ts / 3600), cache = zoneOff[zone] || (zoneOff[zone] = {});
    if (cache[hour] === undefined) {
      var f = zoneFmt[zone] || (zoneFmt[zone] = new Intl.DateTimeFormat("en-US", { timeZone: zone, hourCycle: "h23",
        year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" }));
      var p = {};
      f.formatToParts(new Date(hour * 3600 * 1000)).forEach(function (x) { p[x.type] = x.value; });
      cache[hour] = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute) / 1000 - hour * 3600;
    }
    return cache[hour];
  }
  /* UTC midnight of the FX day that the 17:00 New York boundary `bucket` opens. */
  function fxMidnight(bucket) {
    var key = K.fxDayKey(bucket + 1);
    return Date.UTC(+key.slice(0, 4), +key.slice(5, 7) - 1, +key.slice(8, 10)) / 1000;
  }
  /* The two mappings for a fold unit (seconds, or "D" | "W" | "M") and a display zone.
     `fromKey` is exact wherever `toKey` is one-to-one, which is everywhere except the
     hour a zone repeats when its clocks go back. */
  function keys(unit, zone) {
    var fold = typeof unit !== "number";
    function toKey(ts) {
      if (!fold) return ts + zoneOffset(ts, zone);
      var b = T.bucketStart(ts, unit);
      return ts + (fxMidnight(b) - b);
    }
    function fromKey(key) {
      if (!fold) {
        var guess = key - zoneOffset(key, zone);
        return key - zoneOffset(guess, zone);
      }
      // 17:00 New York is 21:00 or 22:00 UTC, so a candle's key runs 3 h or 2 h ahead of its time.
      var a = key - 10800, b = key - 7200;
      return toKey(a) === key ? a : b;
    }
    return { toKey: toKey, fromKey: fromKey, fold: fold };
  }
  function pad(n) { return (n < 10 ? "0" : "") + n; }
  /* The text of a key: the month of an MN candle, the day of a D1 / W1 one, else date and time. */
  function keyLabel(key, unit) {
    var d = new Date(key * 1000);
    var ym = d.getUTCFullYear() + "-" + pad(d.getUTCMonth() + 1);
    if (unit === "M") return ym;
    if (typeof unit !== "number") return ym + "-" + pad(d.getUTCDate());
    return ym + "-" + pad(d.getUTCDate()) + " " + pad(d.getUTCHours()) + ":" + pad(d.getUTCMinutes());
  }

  /* --- drawings: the app's names and points <-> the drawing library's kinds ----- */
  /* tools.js says which kind draws each stored name and how many points it has. */
  /* What the two box tools and the label look like; every other tool keeps the library's default. */
  var LOOK = {
    fvgBox: { color: "#d9a441", width: 1, fillBackground: true, backgroundColor: "#d9a441", transparency: 87 },
    rectBox: { color: "#98a0ad", width: 1, fillBackground: true, backgroundColor: "#98a0ad", transparency: 90 },
    textLabel: { color: "#14100a", fontSize: 12, fillBackground: true, backgroundColor: "#d9a441", transparency: 0 },
  };
  function isPosition(name) { return Tools.isPosition(name); }
  var MAX_POINTS = 20000;   // a long brush stroke is a few hundred
  function num(v) { return typeof v === "number" && isFinite(v); }
  /* A saved drawing with too few points for its tool, or with a point that is not two finite
     numbers, is listed in the tree but never handed to the drawing library. */
  function mountable(name, points) {
    if (!Array.isArray(points) || points.length > MAX_POINTS || !Tools.enough(name, points.length)) return false;
    return points.every(function (p) { return p && num(p.timestamp) && num(p.value); });
  }

  /* The part of a drawing's look the user can change. Only these fields are stored with a
     drawing (as `styles`), and only values of these shapes are ever given to the library. */
  var COLOR = /^(#[0-9a-fA-F]{3,8}|rgba?\([0-9., %]{1,40}\))$/;
  function isColor(v) { return typeof v === "string" && COLOR.test(v); }
  var LOOKS = {
    color: isColor, backgroundColor: isColor, textColor: isColor,
    width: function (v) { return v === 1 || v === 2 || v === 3 || v === 4; },
    lineStyle: function (v) { return v === "solid" || v === "dashed" || v === "dotted"; },
    transparency: function (v) { return num(v) && v >= 0 && v <= 100; },
  };
  function cleanStyles(s) {
    var out = null;
    if (s && typeof s === "object") Object.keys(LOOKS).forEach(function (key) {
      if (Object.prototype.hasOwnProperty.call(s, key) && LOOKS[key](s[key])) (out = out || {})[key] = s[key];
    });
    return out;
  }
  /* Lay the stored changes over a tool's own style. A tool drawn as a ladder of levels (channels,
     Fibonacci and Gann tools, pitchforks) colours each level itself, so the line colour, width
     and line style go onto every level as well. */
  function withLook(style, patch) {
    var key;
    if (!patch) return style;
    for (key in patch) style[key] = patch[key];
    if (Array.isArray(style.levels) && (patch.color || patch.width || patch.lineStyle)) {
      style.levels = style.levels.map(function (level) {
        var out = {}, f;
        for (f in level) out[f] = level[f];
        if (patch.color) out.color = patch.color;
        if (patch.width) out.width = patch.width;
        if (patch.lineStyle) out.style = patch.lineStyle;
        return out;
      });
    }
    return style;
  }
  /* What a tool records at placement besides its points: the point-model version of the round
     shapes, whether a polyline is closed, the candles a bars pattern copied, a ghost feed's seed.
     Stored in `extendData` (which is the text for a text tool). */
  function cleanExtras(x) {
    var out = null;
    if (!x || typeof x !== "object") return null;
    function put(key, v) { (out = out || {})[key] = v; }
    if (num(x.fmt)) put("fmt", x.fmt);
    if (typeof x.closed === "boolean") put("closed", x.closed);
    if (x.ghost && num(x.ghost.seed) && num(x.ghost.amplitude)) put("ghost", { seed: x.ghost.seed, amplitude: x.ghost.amplitude });
    var pat = x.pattern;
    if (pat && num(pat.base) && Array.isArray(pat.bars) && pat.bars.length <= MAX_POINTS &&
        pat.bars.every(function (b) { return Array.isArray(b) && b.length === 4 && b.every(num); })) {
      put("pattern", { base: pat.base, bars: pat.bars.map(function (b) { return b.slice(); }) });
    }
    return out;
  }
  /* Two tools cannot be drawn without what they recorded. */
  var NEEDS_EXTRA = { "bar-pattern": "pattern", "ghost-feed": "ghost" };

  /* App points -> library points and style patch. A position is stored as entry, stop and
     target; the library keeps the entry, the right edge of the box and two price offsets. */
  function toShape(name, points, k, barSec) {
    var pts = (points || []).map(function (p) { return { time: k.toKey(p.timestamp / 1000), price: p.value }; });
    if (!isPosition(name) || pts.length < 3) return { points: pts, style: null };
    var end = Math.max(pts[1].time, pts[2].time);
    if (!(end > pts[0].time)) end = pts[0].time + 20 * barSec;
    return { points: [pts[0], { time: end, price: pts[0].price }],
      style: { stopLevel: Math.abs(pts[0].price - pts[1].price), profitLevel: Math.abs(pts[2].price - pts[0].price) } };
  }
  function fromShape(name, d, k) {
    var pts = d.points.map(function (p) { return { timestamp: Math.round(k.fromKey(p.time) * 1000), value: p.price }; });
    if (!isPosition(name) || pts.length < 2) return pts;
    var sign = name === "longPosition" ? 1 : -1, entry = pts[0].value;
    return [pts[0], { timestamp: pts[1].timestamp, value: entry - sign * (d.style.stopLevel || 0) },
      { timestamp: pts[1].timestamp, value: entry + sign * (d.style.profitLevel || 0) }];
  }

  /* --- candle style: body, borders and wick, each on or off, each with a rising and a falling colour --- */
  var CANDLES = {
    body: { on: true, up: "#4cc286", down: "#e0687a" },
    border: { on: true, up: "#4cc286", down: "#e0687a" },
    wick: { on: true, up: "#4cc286", down: "#e0687a" },
    prevClose: false,   // rising means above the previous close, not above the bar's own open
  };
  var HEX = /^#[0-9a-fA-F]{6}$/;
  /* A stored style with every missing or malformed field taken from the default one. */
  function cleanCandles(x) {
    var out = { prevClose: !!(x && x.prevClose === true) };
    ["body", "border", "wick"].forEach(function (part) {
      var d = CANDLES[part], v = x && typeof x[part] === "object" && x[part] ? x[part] : {};
      out[part] = { on: typeof v.on === "boolean" ? v.on : d.on,
        up: typeof v.up === "string" && HEX.test(v.up) ? v.up : d.up,
        down: typeof v.down === "string" && HEX.test(v.down) ? v.down : d.down };
    });
    return out;
  }
  /* Whether a bar counts as rising under the style: against the previous close, or its own open. */
  function rising(style, bar, prev) {
    return style.prevClose && prev ? bar.close >= prev.close : bar.close >= bar.open;
  }
  function tint(hex, alpha) {
    var n = parseInt(hex.slice(1), 16);
    return "rgba(" + (n >> 16) + "," + ((n >> 8) & 255) + "," + (n & 255) + "," + alpha + ")";
  }

  /* --- computed overlays: indicator specs -> keyed geometry ----------------------- */
  /* The key of the candle that holds `key`: the last of the ascending `times` at or before
     it (the first candle when `key` is earlier than all of them). */
  function snapKey(times, key) {
    var lo = 0, hi = times.length - 1, ans = 0;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (times[mid] <= key) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return times[ans];
  }
  var LEVEL_TONE = { "Asia H": "asia", "Asia L": "asia", PDH: "pdhl", PDL: "pdhl", "00:00": "midnight" };
  /* The specs of ReplayIndicators.run (real UTC seconds) as what the chart draws, in keys:
     rects (boxes, gaps and SMT gaps), segments (levels, breaks and SMT levels), labels
     (swings, above a high and below a low), lines (EMA, VWAP) and links (the vertical at an
     SMT sweep candle). `toKey` is the chart's key mapping and `times` the keys of the charted
     candles; every time is drawn at the candle that contains it.
     A term level (ITH / LTH) is never a segment. It is `terms`: its swing as a mark (the
     fractal's triangle, with the candle that took it when one has), a tick on that candle, and
     a tag for the price scale while it stands; the three share `ref`, the level's candle and side.
     The TradingView kinds (tvbox, tvline, tvtext, tvmark) go into `tv`, placed at
     { key, ahead }: the candle at or after the time (TradingView's snap to the next bar), or,
     past the last candle, the last one and the whole candles beyond it (`step` = the key
     distance of one candle; by default that of the last two keys, or 1).
     `clockText(key, withDay)` writes a time for a label that names one (an SMT level's take),
     with its day when the take is on another day than the mark. */
  function layoutComputed(specs, toKey, times, step, clockText) {
    var out = { rects: [], segments: [], labels: [], lines: [], links: [], terms: { marks: [], ticks: [], tags: [] },
      tv: { boxes: [], lines: [], texts: [], marks: [] } };
    if (!times.length) return out;
    var lastKey = times[times.length - 1];
    if (!(step > 0)) step = times.length > 1 ? lastKey - times[times.length - 2] : 1;
    function at(t) { return snapKey(times, toKey(t)); }
    function ahead(t) {
      var key = toKey(t);
      if (key > lastKey) return { key: lastKey, ahead: Math.max(1, Math.round((key - lastKey) / step)) };
      var lo = 0, hi = times.length - 1;   // the first candle at or after `key`
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (times[mid] >= key) hi = mid; else lo = mid + 1;
      }
      return { key: times[lo], ahead: 0 };
    }
    (specs || []).forEach(function (s) {
      if (s.k === "tvbox") {
        out.tv.boxes.push({ id: s.id, from: ahead(s.from), to: ahead(s.to), top: Math.max(s.top, s.bottom), bottom: Math.min(s.top, s.bottom),
          fill: s.fill, stroke: s.stroke, width: s.width, dash: s.dash });
      } else if (s.k === "tvline") {
        out.tv.lines.push({ id: s.id, from: ahead(s.from), to: ahead(s.to), price: s.price, color: s.color, width: s.width, dash: s.dash });
      } else if (s.k === "tvtext") {
        out.tv.texts.push({ id: s.id, time: ahead(s.time), price: s.price, text: s.text, color: s.color, size: s.size });
      } else if (s.k === "tvmark") {
        out.tv.marks.push({ id: s.id, time: { key: at(s.time), ahead: 0 }, price: s.price, side: s.side, shape: s.shape, color: s.color });
      } else if (s.k === "box" || s.k === "gap") {
        out.rects.push({ id: s.id, from: at(s.from), to: at(s.to), top: Math.max(s.top, s.bottom), bottom: Math.min(s.top, s.bottom),
          tone: s.k === "box" ? s.tag : s.dir === "bull" ? "up" : "down", open: s.k === "gap" ? !!s.open : true,
          text: s.k === "box" && s.tag === "asia" ? "Asia" : "" });
      } else if (s.k === "level" || s.k === "break") {
        out.segments.push({ id: s.id, from: at(s.from), to: at(s.to), price: s.price, text: s.text || "",
          tone: s.k === "break" ? (s.dir === "bull" ? "up" : "down") : s.tone || LEVEL_TONE[s.text] || "midnight",
          place: s.k === "break" && s.dir === "bear" ? "below" : "above", mid: s.k === "break" });
      } else if (s.k === "smt") {
        // The swept (or held) level. Its label sits where the spec says, else above for a bearish
        // divergence and below for a bullish one; a spec with a `clock` has that time after its text.
        var ck = s.clock != null && clockText ? toKey(s.clock) : null;
        out.segments.push({ id: s.id, from: at(s.from), to: at(s.to), price: s.price,
          text: (s.text || "") + (ck != null ? " " + clockText(ck, Math.floor(ck / 86400) !== Math.floor(toKey(s.to) / 86400)) : ""),
          tone: s.dir === "bull" ? "up" : "down", place: s.place || (s.dir === "bull" ? "below" : "above"), mid: true, faded: !!s.faded });
      } else if (s.k === "smtlive") {
        // The held level after its mark: dashed, ending in a ring while it holds or a cross where it was taken.
        out.segments.push({ id: s.id, from: at(s.from), to: at(s.to), price: s.price, text: "",
          tone: s.dir === "bull" ? "up" : "down", place: "above", mid: true, dash: true, cap: s.cap || null, faded: !!s.faded });
      } else if (s.k === "smtgap") {
        out.rects.push({ id: s.id, from: at(s.from), to: at(s.to), top: Math.max(s.top, s.bottom), bottom: Math.min(s.top, s.bottom),
          tone: s.dir === "bull" ? "up" : "down", open: true, text: "", mid: true, faded: !!s.faded });
      } else if (s.k === "smtlink") {
        out.links.push({ id: s.id, time: at(s.time), tone: s.dir === "bull" ? "up" : "down", faded: !!s.faded });
      } else if (s.k === "swing" && s.term) {
        var mk = at(s.time);
        out.terms.marks.push({ id: s.id, ref: mk + ":" + s.side, time: mk, price: s.price, side: s.side, text: s.text || "", tone: s.tone || "term",
          long: s.term === "long", weak: !!s.weak, taken: s.taken != null ? at(s.taken) : null });
      } else if (s.k === "termtaken") {
        out.terms.ticks.push({ id: s.id, ref: at(s.from) + ":" + s.side, from: at(s.from), time: at(s.to), price: s.price, side: s.side, tone: s.tone || "term" });
      } else if (s.k === "termlevel") {
        out.terms.tags.push({ id: s.id, ref: at(s.from) + ":" + s.side, from: at(s.from), price: s.price, text: s.text || "", tone: s.tone || "term", weak: !!s.weak });
      } else if (s.k === "swing") {
        out.labels.push({ id: s.id, time: at(s.time), price: s.price, text: s.text || "", place: s.side === "high" ? "above" : "below",
          tone: s.tone || null });
      } else if (s.k === "line") {
        var pts = [];
        (s.points || []).forEach(function (p) {
          var key = at(p[0]), last = pts[pts.length - 1];
          if (last && last.time === key) last.value = p[1];
          else if (!last || key > last.time) pts.push({ time: key, value: p[1] });
        });
        out.lines.push({ id: s.id, name: s.name, points: pts });
      }
    });
    return out;
  }

  /* A term mark at pane y `py`: the triangle the fractals indicator draws (paintTv), so a term
     swing takes a fractal's place exactly. Its tip is 5 px beyond the price and points at it,
     it is as wide as a candle between 5 and 12 px (`bs`: the bar spacing) and 0.75 as high;
     a long term is 1.3 times the size. `textY` is the baseline of its code, past the base. */
  function termGeo(py, side, bs, long) {
    var w = Math.min(12, Math.max(5, bs)) * (long ? 1.3 : 1), h = 0.75 * w, s = side === "low" ? 1 : -1;
    var tip = py + 5 * s, base = tip + h * s;
    return { w: w, tip: tip, base: base, textY: s > 0 ? base + 12 : base - 4 };
  }
  /* How many candles a term's ledge runs before it has faded out. */
  var TERM_LEDGE = 4.5;
  /* The level (`ref`) whose painted box holds pane point (x, y), or null. */
  function termHit(boxes, x, y) {
    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if (x >= b.l && x <= b.r && y >= b.t && y <= b.b) return b.ref;
    }
    return null;
  }
  /* The heights `ys` of the tags on a price scale with those closer than `gap` pushed apart
     downwards, answered in the order given. */
  function spreadTags(ys, gap) {
    var order = ys.map(function (y, i) { return i; }).sort(function (a, b) { return ys[a] - ys[b] || a - b; }), out = ys.slice();
    for (var i = 1; i < order.length; i++) out[order[i]] = Math.max(out[order[i]], out[order[i - 1]] + gap);
    return out;
  }
  /* "#rrggbb" as rgba() with alpha `a`, and `t` of the way from one "#rrggbb" to another. */
  function rgb(hex) {
    var m = /^#([0-9a-f]{6})$/i.exec(hex || ""), n = m ? parseInt(m[1], 16) : 0x808080;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function fade(hex, a) { var c = rgb(hex); return "rgba(" + c[0] + "," + c[1] + "," + c[2] + "," + a + ")"; }
  function mix(from, to, t) {
    var a = rgb(from), b = rgb(to);
    return "#" + a.map(function (v, i) { return ("0" + Math.round(v + (b[i] - v) * t).toString(16)).slice(-2); }).join("");
  }

  /* How far past the pane a mark's or a text's anchor may sit and still reach into it:
     half a mark (at most 12 px wide), half a centred label of about 20 characters. */
  var MARK_MARGIN = 12, TEXT_MARGIN = 160;
  /* The font of TradingView's labels and tables. */
  var TV_FONT = "-apple-system, BlinkMacSystemFont, \"Trebuchet MS\", Roboto, Ubuntu, sans-serif";
  /* False for no colour and a fully transparent one (alpha 0 in rgba(), #rrggbb00, #rgb0). */
  function visible(color) {
    if (typeof color !== "string" || !color || color === "transparent") return false;
    var m = /^rgba\([^,]+,[^,]+,[^,]+,\s*([0-9.]+)\s*\)$/.exec(color);
    if (m) return parseFloat(m[1]) > 0;
    return !/^#([0-9a-f]{6}00|[0-9a-f]{3}0)$/i.test(color);
  }
  /* True when the x extent [x0, x1] (either order) lies wholly left of 0 or right of the
     pane's width, `margin` px included: paintTv skips such a shape. */
  function offPane(x0, x1, width, margin) {
    return Math.max(x0, x1) < -margin || Math.min(x0, x1) > width + margin;
  }
  /* A watermark table ({ pos, cells }, cells stacked top to bottom) in pane pixels. A cell is
     `widthPct` % of the pane wide or its text + 8 px (`measure(text, size)` -> px), and
     `heightPct` % high or its size + 9 px; every cell is as wide as the widest. The table sits
     9 px from the edges `pos` ("top_center", "bottom_right" …) anchors it to, centred otherwise.
     `tx` is where the text is anchored for its `align`, `ty` its vertical centre. */
  function tableLayout(table, paneW, paneH, measure) {
    var parts = String(table.pos || "top_center").split("_"), w = 0, h = 0;
    var sized = (table.cells || []).map(function (c) {
      var cw = c.widthPct > 0 ? paneW * c.widthPct / 100 : measure(c.text, c.size) + 8;
      var ch = c.heightPct > 0 ? paneH * c.heightPct / 100 : c.size + 9;
      w = Math.max(w, cw);
      h += ch;
      return ch;
    });
    var x = parts[1] === "left" ? 9 : parts[1] === "right" ? paneW - 9 - w : (paneW - w) / 2;
    var y = parts[0] === "top" ? 9 : parts[0] === "bottom" ? paneH - 9 - h : (paneH - h) / 2;
    var top = y;
    var cells = (table.cells || []).map(function (c, i) {
      var cy = top;
      top += sized[i];
      return { x: x, y: cy, w: w, h: sized[i], tx: c.align === "left" ? x + 4 : c.align === "right" ? x + w - 4 : x + w / 2,
        ty: cy + sized[i] / 2, align: c.align, text: c.text, color: c.color, size: c.size, bg: c.bg };
    });
    return { x: x, y: y, w: w, h: h, cells: cells };
  }

  /* --- the chart -------------------------------------------------------------- */
  var AMBER = "#d9a441", CLEAR = "rgba(0,0,0,0)";
  var SERIES_TYPE = { candles: "candle_solid", hollow: "candle_stroke", bars: "ohlc", line: "area", area: "area", ha: "candle_solid" };

  /* `env`: { pip(), rangeText(name, points) -> { price, date }, onZoneFallback(zone) }. */
  function create(el, env) {
    var L = root.LightweightCharts, LD = root.LightweightChartsDrawing;
    var unit = 300, barSec = 300, zone = "UTC", k = keys(unit, zone);
    var raw = [], keyed = [];                     // the charted bars: as given, and keyed for the chart
    var type = "candles", scale = "normal", palette = null, precision = { price: 5, volume: 0 };
    var alt = null, vol = null, volOn = false;
    // The reference series (the dollar index) in its own pane: as given, and keyed for the chart.
    var ref = null, refOn = false, refRaw = [], refKeyed = [], refOpts = { title: "", digits: 3 };
    var marks = [], zones = [], lastZone = null, lines = {}, lineSeq = 0, drag = null;
    var handlers = {}, muted = 0, pending = null;   // the app's drawing handlers; events muted; the armed tool { name }
    var refGridCache = null;                      // the reference bars on the candles' times (see refGrid)
    var interactive = true;                       // off: drawings and order lines take no input

    var chart = L.createChart(el, {
      autoSize: true,
      layout: { fontFamily: "'IBM Plex Mono', ui-monospace, 'SF Mono', Menlo, monospace", fontSize: 11 },
      crosshair: { mode: L.CrosshairMode.Normal },
      rightPriceScale: { scaleMargins: { top: 0.12, bottom: 0.1 } },
      timeScale: { timeVisible: true, secondsVisible: false, rightOffset: 14, barSpacing: 8, minBarSpacing: 0.5 },
      localization: { timeFormatter: function (key) { return keyLabel(key, unit); } },
    });
    var candle = chart.addSeries(L.CandlestickSeries, {});
    var markers = L.createSeriesMarkers(candle, []);

    function priceFormat(d) { return { type: "price", precision: d, minMove: 1 / Math.pow(10, d) }; }
    function keyBar(b) {
      return { time: k.toKey(b.time), open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
    }
    function ascending(list) {
      for (var i = 1; i < list.length; i++) if (!(list[i].time > list[i - 1].time)) return false;
      return true;
    }
    function hasKey(key) {
      var lo = 0, hi = keyed.length - 1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (keyed[mid].time === key) return true;
        if (keyed[mid].time < key) lo = mid + 1; else hi = mid - 1;
      }
      return false;
    }

    /* --- series ---------------------------------------------------------------- */
    function altPoint(b) { return type === "bars" ? b : { time: b.time, value: b.close }; }
    var candles = cleanCandles(null);
    function volPoint(b, i) {
      return { time: b.time, value: b.volume || 0, color: tint(rising(candles, b, keyed[i - 1]) ? candles.body.up : candles.body.down, 0.55) };
    }
    /* The fill of a candle body: none when the type hides the candles or the body is off, the
       chart's background for hollow candles, else the style's colour. */
    function bodyFill(color) {
      if (type === "bars" || type === "line" || type === "area" || !candles.body.on) return CLEAR;
      return type === "hollow" && palette ? palette.bg : color;
    }
    function candleLook() {
      var hidden = type === "bars" || type === "line" || type === "area";
      return {
        upColor: bodyFill(candles.body.up), downColor: bodyFill(candles.body.down),
        borderVisible: !hidden && candles.border.on, borderUpColor: candles.border.up, borderDownColor: candles.border.down,
        wickVisible: !hidden && candles.wick.on, wickUpColor: candles.wick.up, wickDownColor: candles.wick.down,
        priceLineVisible: !hidden, lastValueVisible: !hidden,
      };
    }
    /* Bar `i` as the candle series takes it. Coloured by the previous close, each bar carries
       its own colours; otherwise the series' rising and falling colours apply. */
    function candleItem(i) {
      var b = keyed[i], out = { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close };
      if (!candles.prevClose) return out;
      var up = rising(candles, b, keyed[i - 1]);
      out.color = bodyFill(up ? candles.body.up : candles.body.down);
      out.borderColor = up ? candles.border.up : candles.border.down;
      out.wickColor = up ? candles.wick.up : candles.wick.down;
      return out;
    }
    function altColors() { return { upColor: candles.body.up, downColor: candles.body.down }; }
    /* Bars, line and area are a second series over a transparent candle series, so the
       drawings, the order lines and the magnet stay on the same series whatever the type. */
    function syncSeries() {
      candle.applyOptions(candleLook());
      if (alt) { chart.removeSeries(alt); alt = null; }
      if (type === "bars") alt = chart.addSeries(L.BarSeries, altColors());
      else if (type === "line") alt = chart.addSeries(L.LineSeries, { color: AMBER, lineWidth: 2 });
      else if (type === "area") {
        alt = chart.addSeries(L.AreaSeries, { lineColor: AMBER, lineWidth: 2, topColor: "rgba(217,164,65,.2)", bottomColor: "rgba(217,164,65,.01)" });
      }
      if (!alt) return;
      alt.applyOptions({ priceFormat: priceFormat(precision.price) });
      alt.setSeriesOrder(0);   // under the candle series, whose drawings must stay on top
      alt.setData(keyed.map(altPoint));
    }
    /* The panes under the candles, in this order: volume, then the reference series. A pane
       is made by adding a series one index past the last, so when volume comes or goes while
       the reference is charted, the reference is taken out and added again below it. */
    function syncSubPanes() {
      var hadRef = !!ref, hadVol = !!vol, madeVol = false, madeRef = false, held = null;
      if (ref && (!refOn || volOn !== !!vol)) {
        held = closeRefLayer();   // its drawings, put back below when the series is only moved
        ref.detachPrimitive(refPrimitive);
        chart.removeSeries(ref);
        ref = null;
      }
      if (volOn && !vol) {
        vol = chart.addSeries(L.HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: priceFormat(precision.volume) }, 1);
        vol.setData(keyed.map(volPoint));
        madeVol = true;
      } else if (!volOn && vol) {
        chart.removeSeries(vol);
        vol = null;
      }
      if (refOn && !ref) {
        var opts = refLook();
        opts.priceFormat = priceFormat(refOpts.digits);
        ref = chart.addSeries(L.CandlestickSeries, opts, vol ? 2 : 1);
        ref.attachPrimitive(refPrimitive);
        ref.setData(refKeyed);
        openRefLayer(held);
        madeRef = true;
      }
      // Nothing came or went: the panes keep the sizes they have (the user may have dragged them).
      if (!madeRef && !madeVol && hadRef === !!ref && hadVol === !!vol) return;
      // Volume alone keeps its 90 px. With the reference (or just after it left) the panes are
      // given shares instead: a height set in pixels is worked out from the other panes'
      // current heights, which are not settled while panes are being added and removed.
      if (!ref && !hadRef) {
        if (madeVol && vol.getPane()) vol.getPane().setHeight(90);
        return;
      }
      var room = Math.max(240, el.clientHeight - chart.timeScale().height());
      var volShare = vol ? 90 / room : 0, refShare = ref ? 0.3 : 0;
      candle.getPane().setStretchFactor(1 - volShare - refShare);
      if (vol) vol.getPane().setStretchFactor(volShare);
      if (ref) ref.getPane().setStretchFactor(refShare);
    }

    /* --- the reference series ---------------------------------------------------------
       Candles of another market (the dollar index) on the chart's own time axis. They are
       keyed like the chart's candles, and one whose key the chart does not have is left
       out: the charted symbol defines the axis, so the hours the reference is shut stay
       empty and it never adds a time of its own. */
    function refLook() {
      return {
        upColor: candles.body.on ? candles.body.up : CLEAR, downColor: candles.body.on ? candles.body.down : CLEAR,
        borderVisible: candles.border.on, borderUpColor: candles.border.up, borderDownColor: candles.border.down,
        wickVisible: candles.wick.on, wickUpColor: candles.wick.up, wickDownColor: candles.wick.down,
        priceLineVisible: false, lastValueVisible: true,
      };
    }
    function keyRefBar(b) { return { time: k.toKey(b.time), open: b.open, high: b.high, low: b.low, close: b.close }; }
    function keyRef() {
      refKeyed = [];
      refGridCache = null;
      for (var i = 0; i < refRaw.length; i++) {
        var kb = keyRefBar(refRaw[i]), last = refKeyed[refKeyed.length - 1];
        if (hasKey(kb.time) && (!last || kb.time > last.time)) refKeyed.push(kb);
      }
    }
    /* Chart `list` (bars at the chart's own unit, real times) in the reference pane; null
       takes the pane away. `opts`: { title, digits }. */
    function setReference(list, opts) {
      refOn = !!list;
      refRaw = list ? list.slice() : [];
      if (opts) refOpts = { title: opts.title || "", digits: opts.digits == null ? 3 : opts.digits };
      keyRef();
      var had = !!ref;
      syncSubPanes();
      if (ref && had) {
        ref.applyOptions({ priceFormat: priceFormat(refOpts.digits) });
        ref.setData(refKeyed);
      }
      layoutRef();
    }
    /* The newest reference bar: the one still forming, or the next one. */
    function updateReference(bar) {
      if (!refOn) return;
      var last = refRaw[refRaw.length - 1];
      if (last && last.time === bar.time) refRaw[refRaw.length - 1] = bar;
      else if (!last || bar.time > last.time) refRaw.push(bar);
      else return;
      var kb = keyRefBar(bar), lk = refKeyed[refKeyed.length - 1];
      if (!hasKey(kb.time)) return;
      refGridCache = null;
      if (lk && lk.time === kb.time) refKeyed[refKeyed.length - 1] = kb;
      else if (!lk || kb.time > lk.time) refKeyed.push(kb);
      else return;
      if (ref) ref.update(kb);
    }
    /* What the reference pane's legend says: its title and the candle under the crosshair, else the last. */
    function refLegend() {
      var b = null, i;
      if (crossKey != null) for (i = refKeyed.length - 1; i >= 0 && refKeyed[i].time >= crossKey; i--) if (refKeyed[i].time === crossKey) { b = refKeyed[i]; break; }
      if (!b) b = refKeyed[refKeyed.length - 1];
      if (!b) return refOpts.title;
      var f = function (v) { return Number(v).toFixed(refOpts.digits); };
      return refOpts.title + "  O " + f(b.open) + "  H " + f(b.high) + "  L " + f(b.low) + "  C " + f(b.close);
    }

    /* --- data ------------------------------------------------------------------- */
    function rekey() {
      keyed = raw.map(keyBar);
      if (ascending(keyed)) return;
      // The zone repeats an hour inside these bars (clocks going back mid-session): the
      // chart cannot hold two bars at one time, so this window is charted in UTC.
      k = keys(unit, "UTC");
      keyed = raw.map(keyBar);
      if (env.onZoneFallback) env.onZoneFallback(zone);
    }
    function setData(list) {
      stale += 1;
      refGridCache = null;
      raw = list.slice();
      k = keys(unit, zone);
      rekey();
      chart.applyOptions({ timeScale: { timeVisible: !k.fold } });
      candle.setData(keyed.map(function (b, i) { return candleItem(i); }));
      if (alt) alt.setData(keyed.map(altPoint));
      if (vol) vol.setData(keyed.map(volPoint));
      if (refOn) { keyRef(); if (ref) ref.setData(refKeyed); }
      syncMarks();
      layoutComp();   // the indicators are keyed by the same unit and zone as the bars
      layoutRef();
      legend(null);
      if (wanted) applyCrosshair();   // a mirror asked for before these bars stays on them
    }
    function update(bar) {
      var kb = keyBar(bar), last = keyed[keyed.length - 1];
      // Only when the zone's clocks go back on this very bar: rebuild in UTC, drawings and bands with it.
      if (last && kb.time < last.time) { rebuild(function () { setData(raw.concat([bar])); }); return; }
      if (last && kb.time === last.time) { raw[raw.length - 1] = bar; keyed[keyed.length - 1] = kb; }
      else { raw.push(bar); keyed.push(kb); refGridCache = null; }
      candle.update(candleItem(keyed.length - 1));
      if (alt) alt.update(altPoint(kb));
      if (vol) vol.update(volPoint(kb, keyed.length - 1));
      legend(null);
    }
    function getDataList() {
      return raw.map(function (b) {
        return { timestamp: b.time * 1000, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
      });
    }

    /* --- legend: what is charted, and the bar under the crosshair (else the last one) --- */
    var legendEl = document.createElement("div"), legendTitle = document.createElement("span"), legendBar = document.createElement("span");
    legendEl.className = "chartlegend";
    legendTitle.className = "ltitle";
    legendBar.className = "lbar";
    legendEl.appendChild(legendTitle);
    legendEl.appendChild(legendBar);
    el.appendChild(legendEl);
    function legend(key) {
      var b = null, at = -1;
      if (key != null) for (var i = keyed.length - 1; i >= 0; i--) if (keyed[i].time === key) { b = keyed[i]; at = i; break; }
      if (!b) { at = keyed.length - 1; b = keyed[at]; }
      if (!b) { legendBar.textContent = ""; return; }
      var f = function (v) { return Number(v).toFixed(precision.price); };
      // The change is against the close before it, as a price and a percentage.
      var prev = at > 0 ? keyed[at - 1].close : b.open, chg = b.close - prev;
      legendBar.className = "lbar " + (b.close >= b.open ? "up" : "down");
      legendBar.textContent = keyLabel(b.time, unit) + "  O " + f(b.open) + "  H " + f(b.high) + "  L " + f(b.low) + "  C " + f(b.close) +
        "  " + (chg >= 0 ? "+" : "\u2212") + f(Math.abs(chg)) + " (" + (chg >= 0 ? "+" : "\u2212") + (prev ? Math.abs(chg / prev * 100) : 0).toFixed(2) + "%)" +
        (b.volume != null ? "  V " + Number(b.volume).toFixed(precision.volume) : "");
    }
    /* --- crosshair: reported in real time, and set from another chart's ----------- */
    var crossFn = null, echo = 0, crossKey = null;   // the key under this chart's crosshair, or null
    var wanted = null;   // the last setCrosshair request { ts, price }, until cleared or the pointer moves here
    chart.subscribeCrosshairMove(function (p) {
      crossKey = p && p.time !== undefined && p.point ? p.time : null;
      legend(p && p.time !== undefined ? p.time : null);
      if (ref && requestRef) requestRef();
      if (echo) return;
      wanted = null;   // the pointer is over this chart now
      // A term level under the pointer shows its line and price (paintTerms): over the candle pane only.
      var hit = p && p.point && !p.paneIndex ? termHit(termBoxes, p.point.x, p.point.y) : null;
      if (hit !== termHot) { termHot = hit; if (requestComp) requestComp(); }
      if (!crossFn) return;
      if (!p || p.time === undefined || !p.point) { crossFn(null, null); return; }
      // The price is read only over the candle pane; over the volume pane there is none.
      crossFn(k.fromKey(p.time), p.paneIndex ? null : priceAtY(p.point.y));
    });
    function clearCrosshair() {
      wanted = null;
      hideCrosshair();
    }
    function hideCrosshair() {
      echo += 1;
      try { chart.clearCrosshairPosition(); } finally { echo -= 1; }
      crossKey = null;
      legend(null);
    }
    /* Put the crosshair on the candle holding real time `ts` (seconds), at `price` (the
       candle's close when null). No candle there, or one scrolled out of view: none at all.
       Setting it does not fire this chart's own crosshair event (Lightweight Charts 5.3);
       the guard keeps it that way should a later version start to. The request is kept and
       applied again when the chart is next resized or given bars, so one sent before the
       chart has its size (a pane just added) is not lost. */
    function setCrosshair(ts, price) {
      if (ts == null) { clearCrosshair(); return; }
      wanted = { ts: ts, price: price };
      applyCrosshair();
    }
    function applyCrosshair() {
      var ts = wanted.ts, price = wanted.price;
      var key = k.toKey(T.bucketStart(ts, unit)), b = null;
      for (var i = keyed.length - 1; i >= 0 && keyed[i].time >= key; i--) if (keyed[i].time === key) { b = keyed[i]; break; }
      var x = b ? chart.timeScale().timeToCoordinate(key) : null;
      if (x == null || x < 0 || x > chart.timeScale().width()) { hideCrosshair(); return; }
      echo += 1;
      try { chart.setCrosshairPosition(price != null && isFinite(price) ? price : b.close, key, candle); }
      finally { echo -= 1; }
      crossKey = key;
      legend(key);
    }

    /* --- session shading: bands behind the candles --------------------------------- */
    var requestZones = null;
    var zonePrimitive = {
      attached: function (p) { requestZones = p.requestUpdate; },
      detached: function () { requestZones = null; },
      paneViews: function () {
        return [{
          zOrder: function () { return "bottom"; },
          renderer: function () {
            return { draw: function (target) {
              painted = stale;   // this paint shows the latest bars at the latest size
              target.useMediaCoordinateSpace(function (scope) {
                var ts = chart.timeScale(), half = ts.options().barSpacing / 2, ctx = scope.context;
                zones.forEach(function (z) {
                  var x0 = ts.timeToCoordinate(z.from), x1 = ts.timeToCoordinate(z.to);
                  if (x0 == null || x1 == null) return;
                  ctx.fillStyle = z.session === 2 ? "rgba(80,140,220,.075)" : "rgba(217,164,65,.075)";
                  ctx.fillRect(x0 - half, 0, Math.max(x1 - x0 + 2 * half, 1), scope.mediaSize.height);
                });
              });
            } };
          },
        }];
      },
    };
    candle.attachPrimitive(zonePrimitive);

    /* --- readiness: laid out and painted since the last bars or resize ----------------
       The chart sizes itself on a later resize-observer callback, and the drawings' hit
       tests and convertToPixel are only right once that size and the bars have been painted. */
    var stale = 0, painted = -1;
    chart.timeScale().subscribeSizeChange(function () {
      stale += 1;
      if (requestZones) requestZones();   // make sure a paint follows
      if (requestMark) requestMark();     // the watermark is laid out against the pane's size
      if (wanted) applyCrosshair();
    });
    function ready() {
      if (!keyed.length || painted !== stale) return false;
      var paneEl = candle.getPane() ? candle.getPane().getHTMLElement() : null;
      return !!paneEl && paneEl.getBoundingClientRect().height > 0 && chart.timeScale().width() > 0;
    }
    /* One revealed bar: extends the band of its session, or opens a new one. */
    function shade(bar) {
      if (!bar.session) { lastZone = null; return; }
      var key = k.toKey(bar.time);
      if (lastZone && lastZone.session === bar.session) lastZone.to = key;
      else { lastZone = { from: key, to: key, session: bar.session }; zones.push(lastZone); }
      if (requestZones) requestZones();
    }
    function clearShade() { zones = []; lastZone = null; if (requestZones) requestZones(); }

    /* --- computed overlays: the indicators ------------------------------------------
       Held in real time (`computed`) and laid out in keys (`comp`) by setData, so a new
       unit, zone or data set re-keys them. Rectangles, segments and labels are one
       primitive under the candles; EMA and VWAP are line series on the candle scale.
       None of it is a drawing: nothing here can be selected, dragged or listed. */
    var computed = [], comp = layoutComputed([], null, []), compLines = {}, requestComp = null;
    var LINE_COLOR = { ema: "#a98be0", vwap: "#4fb3c8" };
    function lightBg() {
      var m = palette && /^#([0-9a-f]{6})$/i.exec(palette.bg || "");
      if (!m) return false;
      var n = parseInt(m[1], 16);
      return ((n >> 16) & 255) * 0.299 + ((n >> 8) & 255) * 0.587 + (n & 255) * 0.114 > 150;
    }
    /* Stroke, fill and text colour of a tone, readable on either theme. */
    function tone(name, light) {
      var T2 = {
        asia: light ? ["rgba(46,104,186,.75)", "rgba(46,104,186,.08)", "#2e68ba"] : ["rgba(98,152,226,.7)", "rgba(98,152,226,.08)", "#7eaae6"],
        pdhl: light ? ["rgba(168,116,26,.85)", null, "#8a5e12"] : ["rgba(217,164,65,.8)", null, "#d9a441"],
        midnight: light ? ["rgba(75,83,97,.7)", null, "#4b5361"] : ["rgba(152,160,173,.65)", null, "#a6adb9"],
        // Swing terms: ITH / ITL and LTH / LTL (a weak one is the same hue, hollow: paintTerms).
        term: light ? ["rgba(37,110,178,.8)", null, "#1f63a3"] : ["rgba(102,170,236,.75)", null, "#6aaaea"],
        termLong: light ? ["rgba(150,52,142,.85)", null, "#8a2f82"] : ["rgba(214,120,206,.8)", null, "#d678ce"],
        up: light ? ["rgba(31,157,97,.85)", "rgba(31,157,97,.13)", "#1a7f4f"] : ["rgba(76,194,134,.85)", "rgba(76,194,134,.13)", "#4cc286"],
        down: light ? ["rgba(200,64,79,.85)", "rgba(200,64,79,.12)", "#a8323f"] : ["rgba(224,104,122,.85)", "rgba(224,104,122,.13)", "#e0687a"],
      };
      return T2[name] || T2.midnight;
    }
    /* Paint laid-out overlays (layoutComputed's rects, segments and labels) on the price scale of `series`. */
    function paintComp(target, geo, series) {
      target.useMediaCoordinateSpace(function (scope) {
        var ts = chart.timeScale(), half = ts.options().barSpacing / 2, ctx = scope.context, light = lightBg();
        var y = function (p) { return series.priceToCoordinate(p); };
        ctx.save();
        ctx.font = "10px 'IBM Plex Mono', ui-monospace, Menlo, monospace";
        ctx.textBaseline = "alphabetic";
        // Text is written last, by rank (session levels, then swings, then breaks); a label
        // that would overlap one already written is left out rather than printed over it.
        var texts = [], FADE = 0.5;   // a mark that no longer holds (an SMT level since taken) is drawn at half strength
        function text(rank, str, x, ty, align, color, alpha) { texts.push({ rank: rank, str: str, x: x, y: ty, align: align, color: color, alpha: alpha == null ? 1 : alpha }); }
        (geo.links || []).forEach(function (l) {
          var lx = ts.timeToCoordinate(l.time);
          if (lx == null) return;
          lx = Math.round(lx) + 0.5;
          ctx.globalAlpha = (l.faded ? FADE : 1) * 0.6;
          ctx.strokeStyle = tone(l.tone, light)[0];
          ctx.lineWidth = 1;
          ctx.setLineDash([2, 3]);
          ctx.beginPath(); ctx.moveTo(lx, 0); ctx.lineTo(lx, scope.mediaSize.height); ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        });
        geo.rects.forEach(function (r) {
          var x0 = ts.timeToCoordinate(r.from), x1 = ts.timeToCoordinate(r.to), y0 = y(r.top), y1 = y(r.bottom);
          if (x0 == null || x1 == null || y0 == null || y1 == null) return;
          // From candle edge to candle edge, or (`mid`) from one candle's middle to the other's.
          var c = tone(r.tone, light), left = r.mid ? x0 : x0 - half, w = Math.max(x1 - x0 + (r.mid ? 0 : 2 * half), 1), h = Math.max(y1 - y0, 1);
          ctx.globalAlpha = r.faded ? FADE : r.open ? 1 : 0.55;   // a filled gap is shown fainter than an open one
          ctx.fillStyle = c[1] || "rgba(0,0,0,0)";
          ctx.fillRect(left, y0, w, h);
          if (r.tone === "asia") { ctx.strokeStyle = c[0]; ctx.lineWidth = 1; ctx.strokeRect(left + 0.5, y0 + 0.5, w - 1, h - 1); }
          ctx.globalAlpha = 1;
          if (r.text) text(0, r.text, left + 3, y0 - 3, "left", c[2]);
        });
        geo.segments.forEach(function (s) {
          var x0 = ts.timeToCoordinate(s.from), x1 = ts.timeToCoordinate(s.to), py = y(s.price);
          if (x0 == null || x1 == null || py == null) return;
          var c = tone(s.tone, light), left = x0 - (s.mid ? 0 : half), right = x1 + (s.mid ? 0 : half);
          py = Math.round(py) + 0.5;
          var strength = s.faded ? FADE : 1;
          ctx.globalAlpha = strength;
          ctx.strokeStyle = c[0];
          ctx.lineWidth = 1;
          ctx.setLineDash(s.dash ? [4, 3] : s.mid ? [] : s.tone === "midnight" ? [2, 3] : [5, 4]);
          ctx.beginPath(); ctx.moveTo(left, py); ctx.lineTo(Math.max(right, left + 1), py); ctx.stroke();
          ctx.setLineDash([]);
          if (s.cap) {   // how the line ends: a ring while its level holds, a cross where it was taken
            ctx.lineWidth = 1.3;
            ctx.beginPath();
            if (s.cap === "ring") {
              ctx.arc(right, py, 3, 0, 2 * Math.PI);
              if (palette && palette.bg) { ctx.fillStyle = palette.bg; ctx.fill(); }
            } else {
              ctx.moveTo(right - 3.5, py - 3.5); ctx.lineTo(right + 3.5, py + 3.5);
              ctx.moveTo(right + 3.5, py - 3.5); ctx.lineTo(right - 3.5, py + 3.5);
            }
            ctx.stroke();
          }
          ctx.globalAlpha = 1;
          if (s.text) text(s.mid ? 2 : 0, s.text, s.mid ? (left + right) / 2 : right, s.place === "below" ? py + 11 : py - 3, s.mid ? "center" : "right", c[2], strength);
        });
        var labelInk = light ? "#4b5361" : "#a6adb9";
        geo.labels.forEach(function (l) {
          var x = ts.timeToCoordinate(l.time), py = y(l.price);
          if (x == null || py == null) return;
          var above = l.place === "above", ink = l.tone ? tone(l.tone, light)[2] : labelInk;
          ctx.fillStyle = ink;
          ctx.beginPath(); ctx.arc(x, above ? py - 4 : py + 4, l.tone ? 2 : 1.5, 0, 2 * Math.PI); ctx.fill();
          if (l.text) text(1, l.text, x, above ? py - 8 : py + 16, "center", ink);
        });
        // The code of a term mark, past its triangle (paintTerms draws that): fainter once the level is taken.
        ((geo.terms && geo.terms.marks) || []).forEach(function (m) {
          var x = ts.timeToCoordinate(m.time), py = y(m.price);
          if (x == null || py == null || !m.text) return;
          text(1, m.text, x, termGeo(py, m.side, 2 * half, m.long).textY, "center", tone(m.tone, light)[2], m.taken != null && termHot !== m.ref ? 0.5 : 1);
        });
        var taken = [];
        texts.sort(function (a, b) { return a.rank - b.rank; }).forEach(function (t) {
          var w = ctx.measureText(t.str).width, x0 = t.align === "left" ? t.x : t.align === "right" ? t.x - w : t.x - w / 2;
          var box = { l: x0 - 1, r: x0 + w + 1, t: t.y - 9, b: t.y + 2 };
          if (taken.some(function (o) { return box.l < o.r && box.r > o.l && box.t < o.b && box.b > o.t; })) return;
          taken.push(box);
          ctx.globalAlpha = t.alpha;
          ctx.fillStyle = t.color;
          ctx.textAlign = t.align;
          ctx.fillText(t.str, t.x, t.y);
        });
        ctx.globalAlpha = 1;
        ctx.restore();
      });
    }
    /* Paint layoutComputed's `tv` overlays with their own colours, widths and dashes. A position
       is a candle's centre plus whole bar spacings past it; a shape whose candle has no
       coordinate is skipped, and so is a fully transparent fill or stroke. */
    function paintTv(target, tv, series) {
      target.useMediaCoordinateSpace(function (scope) {
        var ts = chart.timeScale(), bs = ts.options().barSpacing, ctx = scope.context, W = scope.mediaSize.width;
        function X(pos) { var x = ts.timeToCoordinate(pos.key); return x == null ? null : x + pos.ahead * bs; }
        function Y(p) { return series.priceToCoordinate(p); }
        function stroke(color, width, dash) {
          var w = width || 1;
          ctx.strokeStyle = color;
          ctx.lineWidth = w;
          ctx.setLineDash(dash === "dotted" ? [w, 2 * w] : dash === "dashed" ? [4 * w, 3 * w] : []);
        }
        ctx.save();
        tv.boxes.forEach(function (b) {
          var x0 = X(b.from), x1 = X(b.to), y0 = Y(b.top), y1 = Y(b.bottom);
          if (x0 == null || x1 == null || y0 == null || y1 == null || offPane(x0, x1, W, 0)) return;
          if (visible(b.fill)) { ctx.fillStyle = b.fill; ctx.fillRect(x0, y0, x1 - x0, y1 - y0); }
          if (visible(b.stroke)) { stroke(b.stroke, b.width, b.dash); ctx.strokeRect(x0, y0, x1 - x0, y1 - y0); }
        });
        tv.lines.forEach(function (l) {
          var x0 = X(l.from), x1 = X(l.to), py = Y(l.price);
          if (x0 == null || x1 == null || py == null || !visible(l.color) || offPane(x0, x1, W, 0)) return;
          stroke(l.color, l.width, l.dash);
          ctx.beginPath(); ctx.moveTo(x0, py); ctx.lineTo(x1, py); ctx.stroke();
        });
        ctx.setLineDash([]);
        tv.marks.forEach(function (m) {
          var x = X(m.time), py = Y(m.price);
          if (x == null || py == null || !visible(m.color) || offPane(x, x, W, MARK_MARGIN)) return;
          // Its near edge 5 px beyond the price: the tip when it points at the price, else the flat side.
          var w = Math.min(12, Math.max(5, bs)), h = 0.75 * w, s = m.side === "below" ? 1 : -1, tip = py + 5 * s, base = tip + h * s;
          if ((m.shape === "triangleup") !== (s > 0)) { tip = base; base = py + 5 * s; }
          ctx.fillStyle = m.color;
          ctx.beginPath(); ctx.moveTo(x, tip); ctx.lineTo(x - w / 2, base); ctx.lineTo(x + w / 2, base); ctx.closePath(); ctx.fill();
        });
        ctx.textAlign = "center";
        ctx.textBaseline = "alphabetic";
        tv.texts.forEach(function (t) {
          var x = X(t.time), py = Y(t.price);
          if (x == null || py == null || !t.text || !visible(t.color) || offPane(x, x, W, TEXT_MARGIN)) return;
          ctx.font = t.size + "px " + TV_FONT;
          ctx.fillStyle = t.color;
          ctx.fillText(t.text, x, py - 4);
        });
        ctx.restore();
      });
    }
    /* --- term levels (ITH / LTH): marks, not lines ----------------------------------
       A term swing is the fractal's triangle in the hue of its term (larger for a long term,
       hollow when weak, faint once taken) with a ledge that fades out over TERM_LEDGE candles
       or stops at the candle that took it. That candle carries a tick closed by a cross at
       the level's price. A level still standing has no line: its tag is on the price scale
       (priceAxisViews below). The level under the pointer (`termHot`, from the boxes painted
       here) shows its dotted line and its price until the pointer leaves it. */
    var termHot = null, termBoxes = [], TAG_GAP = 19;
    function paper(light) { return palette && /^#[0-9a-f]{6}$/i.test(palette.bg || "") ? palette.bg : light ? "#ffffff" : "#0b0e13"; }
    function paintTerms(target, terms, series) {
      var boxes = [];
      if (terms.marks.length + terms.ticks.length) target.useMediaCoordinateSpace(function (scope) {
        var ts = chart.timeScale(), bs = ts.options().barSpacing, ctx = scope.context, W = scope.mediaSize.width, light = lightBg(), bg = paper(light);
        function X(key) { return ts.timeToCoordinate(key); }
        function Y(p) { return series.priceToCoordinate(p); }
        function ink(name) { return tone(name, light)[2]; }
        var tickHalf = Math.max(4, 0.4 * bs) + 2;   // a tick reaches just past its candle's body
        ctx.save();
        ctx.lineJoin = "round";
        // The level under the pointer: from its swing to the candle that took it, or to the edge while it stands.
        if (termHot) {
          var hm = terms.marks.filter(function (m) { return m.ref === termHot; })[0], ht = terms.ticks.filter(function (t) { return t.ref === termHot; })[0];
          var src = hm || ht;
          if (src) {
            var to = hm && hm.taken != null ? hm.taken : ht ? ht.time : null;
            var x0 = X(hm ? hm.time : ht.from), x1 = to != null ? X(to) : W, hy = Y(src.price);
            if (hy != null && x1 != null) {
              hy = Math.round(hy) + 0.5;
              ctx.strokeStyle = ink(src.tone);
              ctx.lineWidth = 1;
              ctx.setLineDash([2, 3]);
              ctx.beginPath(); ctx.moveTo(x0 == null ? 0 : x0, hy); ctx.lineTo(x1, hy); ctx.stroke();
              ctx.setLineDash([]);
              ctx.font = "10px 'IBM Plex Mono', ui-monospace, Menlo, monospace";
              ctx.textBaseline = "alphabetic";
              ctx.textAlign = to != null ? "left" : "right";
              var px = Number(src.price).toFixed(precision.price), tx = to != null ? x1 + tickHalf + 12 : W - 6, ty = to != null ? hy + 3.5 : hy - 5;
              ctx.strokeStyle = bg; ctx.lineWidth = 3; ctx.strokeText(px, tx, ty);
              ctx.fillStyle = ink(src.tone); ctx.fillText(px, tx, ty);
            }
          }
        }
        terms.marks.forEach(function (m) {
          var x = X(m.time), py = Y(m.price);
          if (x == null || py == null || offPane(x, x + TERM_LEDGE * bs, W, MARK_MARGIN)) return;
          var c = ink(m.tone), live = m.taken == null || termHot === m.ref, g = termGeo(py, m.side, bs, m.long);
          var end = x + TERM_LEDGE * bs, xt = m.taken != null ? X(m.taken) : null;
          if (xt != null) end = Math.min(end, xt);
          if (end > x) {
            var grad = ctx.createLinearGradient(x, 0, end, 0);
            grad.addColorStop(0, fade(c, 0.95));
            grad.addColorStop(1, fade(c, 0));
            ctx.globalAlpha = live ? 1 : 0.5;
            ctx.fillStyle = grad;
            ctx.fillRect(x, Math.round(py) - 0.25, end - x, 1.5);
          }
          ctx.globalAlpha = live ? 1 : 0.4;
          ctx.beginPath(); ctx.moveTo(x, g.tip); ctx.lineTo(x - g.w / 2, g.base); ctx.lineTo(x + g.w / 2, g.base); ctx.closePath();
          ctx.fillStyle = m.weak ? bg : c;
          ctx.fill();
          ctx.strokeStyle = c;
          ctx.lineWidth = 1.4;
          ctx.stroke();
          ctx.globalAlpha = 1;
          boxes.push({ ref: m.ref, l: x - 12, r: x + 12, t: Math.min(g.tip, g.textY - 10) - 2, b: Math.max(g.tip, g.textY) + 2 });
        });
        ctx.lineCap = "round";
        terms.ticks.forEach(function (t) {
          var x = X(t.time), py = Y(t.price);
          if (x == null || py == null || offPane(x, x, W, 3 * MARK_MARGIN)) return;
          var cx = x + tickHalf + 5;   // the cross, past the tick
          py = Math.round(py) + 0.5;
          ctx.strokeStyle = bg;      // a halo, so the tick reads over the candle it crosses
          ctx.lineWidth = 4.5;
          ctx.beginPath(); ctx.moveTo(x - tickHalf, py); ctx.lineTo(cx + 3, py); ctx.stroke();
          ctx.strokeStyle = ink(t.tone);
          ctx.lineWidth = 1.6;
          ctx.beginPath(); ctx.moveTo(x - tickHalf, py); ctx.lineTo(x + tickHalf, py);
          ctx.moveTo(cx - 3, py - 3); ctx.lineTo(cx + 3, py + 3); ctx.moveTo(cx + 3, py - 3); ctx.lineTo(cx - 3, py + 3);
          ctx.stroke();
          boxes.push({ ref: t.ref, l: x - tickHalf - 2, r: cx + 5, t: py - 6, b: py + 6 });
        });
        ctx.restore();
      });
      termBoxes = boxes;
    }
    var compPrimitive = {
      attached: function (p) { requestComp = p.requestUpdate; },
      detached: function () { requestComp = null; },
      paneViews: function () {
        return [{
          zOrder: function () { return "bottom"; },
          renderer: function () {
            return { draw: function (target) {
              if (!computed.length) return;
              paintComp(target, comp, candle);
              paintTv(target, comp.tv, candle);
            } };
          },
        }, {
          // With the candles, not under them: a taken tick crosses the candle that took the level.
          zOrder: function () { return "normal"; },
          renderer: function () { return { draw: function (target) { paintTerms(target, comp.terms, candle); } }; },
        }];
      },
      /* A standing term level is a tag on the price scale: its code and price in the term's hue,
         filled for a firm level and pale for a weak one. Tags that would overlap are spread
         apart (TAG_GAP: a tag's height); one moved off its price loses its tick. */
      priceAxisViews: function () {
        var light = lightBg(), bg = paper(light), tags = comp.terms.tags;
        var at = tags.map(function (t) { var py = candle.priceToCoordinate(t.price); return py == null ? -1000 : py; });
        var ys = spreadTags(at, TAG_GAP);
        return tags.map(function (t, i) {
          var c = tone(t.tone, light)[2];
          return {
            coordinate: function () { return ys[i]; },
            text: function () { return t.text + " " + Number(t.price).toFixed(precision.price); },
            textColor: function () { return t.weak ? c : bg; },
            backColor: function () { return t.weak ? mix(c, bg, 0.82) : c; },
            visible: function () { return true; },
            tickVisible: function () { return ys[i] === at[i]; },
          };
        });
      },
    };
    /* The watermark (ReplayTvWatermark.model: text tables), over the candles of the price pane. */
    var watermark = null, wmCells = 0, requestMark = null;
    var markPrimitive = {
      attached: function (p) { requestMark = p.requestUpdate; },
      detached: function () { requestMark = null; },
      paneViews: function () {
        return [{
          zOrder: function () { return "top"; },
          renderer: function () {
            return { draw: function (target) {
              if (!watermark) { wmCells = 0; return; }
              target.useMediaCoordinateSpace(function (scope) {
                var ctx = scope.context, size = scope.mediaSize, n = 0;
                function measure(text, px) { ctx.font = px + "px " + TV_FONT; return ctx.measureText(text).width; }
                ctx.save();
                ctx.textBaseline = "middle";
                (watermark.tables || []).forEach(function (table) {
                  tableLayout(table, size.width, size.height, measure).cells.forEach(function (c) {
                    if (visible(c.bg)) { ctx.fillStyle = c.bg; ctx.fillRect(c.x, c.y, c.w, c.h); }
                    if (c.text && visible(c.color)) {
                      ctx.font = c.size + "px " + TV_FONT;
                      ctx.fillStyle = c.color;
                      ctx.textAlign = c.align === "left" || c.align === "right" ? c.align : "center";
                      ctx.fillText(c.text, c.tx, c.ty);
                    }
                    n += 1;
                  });
                });
                ctx.restore();
                wmCells = n;
              });
            } };
          },
        }];
      },
    };
    candle.attachPrimitive(markPrimitive);
    /* Draw this watermark model in place of the one before; null takes it away. */
    function setWatermark(model) {
      watermark = model && Array.isArray(model.tables) ? model : null;
      if (!watermark) wmCells = 0;
      if (requestMark) requestMark();
    }
    /* The reference pane's overlays (the levels SMT marks there) and its legend, over its candles. */
    var refComputed = [], refComp = layoutComputed([], null, []), requestRef = null;
    var refPrimitive = {
      attached: function (p) { requestRef = p.requestUpdate; },
      detached: function () { requestRef = null; },
      paneViews: function () {
        return [{
          zOrder: function () { return "top"; },
          renderer: function () {
            return { draw: function (target) {
              if (!ref) return;
              if (refComputed.length) paintComp(target, refComp, ref);
              target.useMediaCoordinateSpace(function (scope) {
                var ctx = scope.context;
                ctx.save();
                ctx.font = "11px 'IBM Plex Mono', ui-monospace, Menlo, monospace";
                ctx.textBaseline = "alphabetic";
                ctx.textAlign = "left";
                ctx.fillStyle = palette ? palette.text : "#98a0ad";
                ctx.fillText(refLegend(), 8, 15);
                ctx.restore();
              });
            } };
          },
        }];
      },
    };
    /* A time for a label: the hour and minute on an intraday chart (after the month and day
       with `withDay`), the day (or month) on D1, W1 and MN. */
    function clockText(key, withDay) {
      var full = keyLabel(key, unit);
      return typeof unit === "number" ? full.slice(withDay ? 5 : 11) : unit === "M" ? full : full.slice(5);
    }
    function layoutRef() {
      refComp = refOn && refComputed.length ? layoutComputed(refComputed, k.toKey, keyed.map(function (b) { return b.time; }), barSec, clockText)
        : layoutComputed([], null, []);
      if (requestRef) requestRef();
    }
    /* Draw `specs` (ReplayIndicators.smtSpecs(...).ref) on the reference pane in place of what was there. */
    function setReferenceOverlays(specs) {
      refComputed = (specs || []).slice();
      layoutRef();
    }
    candle.attachPrimitive(compPrimitive);
    /* Lay the held specs out against the charted candles, and bring the line series in line. */
    function layoutComp() {
      if (!computed.length && !Object.keys(compLines).length) {   // nothing held: nothing to re-key
        var tv = comp.tv.boxes.length + comp.tv.lines.length + comp.tv.texts.length + comp.tv.marks.length;
        var tm = comp.terms.marks.length + comp.terms.ticks.length + comp.terms.tags.length;
        if (comp.rects.length + comp.segments.length + comp.labels.length + comp.links.length + tv + tm) { comp = layoutComputed([], null, []); if (requestComp) requestComp(); }
        return;
      }
      // One candle is `barSec` past the last: a unit's seconds, or a D1 / W1 / MN candle's nominal length.
      comp = layoutComputed(computed, k.toKey, keyed.map(function (b) { return b.time; }), barSec, clockText);
      var want = {};
      comp.lines.forEach(function (l) {
        want[l.id] = true;
        var s = compLines[l.id];
        if (!s) {
          s = compLines[l.id] = chart.addSeries(L.LineSeries, { color: LINE_COLOR[l.id] || AMBER, lineWidth: 1.5,
            priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false,
            priceFormat: priceFormat(precision.price), autoscaleInfoProvider: function () { return null; } });
          s.setSeriesOrder(0);   // under the candle series, whose order lines and drawings stay on top
        }
        s.setData(l.points);
      });
      Object.keys(compLines).forEach(function (id) {
        if (want[id]) return;
        chart.removeSeries(compLines[id]);
        delete compLines[id];
      });
      if (requestComp) requestComp();
    }
    /* Draw `specs` (ReplayIndicators.run overlays) in place of whatever was drawn before. */
    function setComputed(specs) {
      computed = (specs || []).slice();
      layoutComp();
    }

    /* --- exit marks ------------------------------------------------------------------ */
    function syncMarks() {
      var out = [];
      marks.forEach(function (m) {
        var key = k.toKey(T.bucketStart(m.ts, unit));
        if (!hasKey(key)) return;
        out.push({ time: key, position: "aboveBar", shape: "arrowDown", color: AMBER, text: m.text });
      });
      out.sort(function (a, b) { return a.time - b.time; });
      markers.setMarkers(out);
    }
    function mark(ts, value, text) { marks.push({ ts: ts, value: value, text: text }); syncMarks(); }
    function clearMarks() { marks = []; syncMarks(); }

    /* --- geometry ---------------------------------------------------------------------- */
    var coords = LD.makeCoords(chart, candle, function () { return keyed; });
    /* A pointer event in the pixels of a series' pane, or null when it is outside that pane. */
    function pointIn(series, e) {
      var pane = series ? series.getPane() : null, paneEl = pane ? pane.getHTMLElement() : null;
      if (!paneEl) return null;
      var size = chart.paneSize(pane.paneIndex()), r = paneEl.getBoundingClientRect();
      var x = e.clientX - chart.chartElement().getBoundingClientRect().left - chart.priceScale("left").width();
      var y = e.clientY - r.top;
      return x >= 0 && y >= 0 && x <= size.width && y <= size.height ? { x: x, y: y } : null;
    }
    function panePoint(e) { return pointIn(candle, e); }
    function priceAtY(y) {
      var v = candle.coordinateToPrice(y);
      return v != null && isFinite(v) ? v : null;
    }
    /* Points in the pixels of the candle pane, or with `onRef` of the reference pane (null fields without it). */
    function convertToPixel(points, onRef) {
      var c = onRef ? (refL ? refL.coords : null) : coords;
      return (points || []).map(function (p) {
        return c ? { x: c.timeToX(k.toKey(p.timestamp / 1000)), y: c.priceToY(p.value) } : { x: null, y: null };
      });
    }

    /* --- price lines: order levels and the ticket's bracket -------------------------------- */
    var STYLE = { solid: L.LineStyle.Solid, dashed: L.LineStyle.Dashed, dotted: L.LineStyle.Dotted };
    /* { value, color, style, draggable, onMoveStart(), onMoveEnd(value) } -> id */
    function addPriceLine(o) {
      var id = "pl" + (++lineSeq);
      lines[id] = { value: o.value, draggable: !!o.draggable, onMoveStart: o.onMoveStart, onMoveEnd: o.onMoveEnd,
        ref: candle.createPriceLine({ price: o.value, color: o.color, lineWidth: 1, lineStyle: STYLE[o.style] || 0, axisLabelVisible: true, title: "" }) };
      return id;
    }
    function removePriceLine(id) {
      var l = lines[id];
      if (!l) return;
      if (drag && drag.line === l) endDrag(false);
      candle.removePriceLine(l.ref);
      delete lines[id];
    }
    function lineAt(y) {
      var best = null, bestD = 7;
      Object.keys(lines).forEach(function (id) {
        var l = lines[id], ly = l.draggable ? candle.priceToCoordinate(l.value) : null;
        if (ly == null) return;
        var d = Math.abs(ly - y);
        if (d < bestD) { best = l; bestD = d; }
      });
      return best;
    }
    function endDrag(commit) {
      var d = drag;
      if (!d) return;
      drag = null;
      chart.applyOptions({ handleScroll: true, handleScale: true });
      // A press that never moved the line is a click, not an edit: nothing is committed.
      if (commit && d.line.value !== d.start && d.line.onMoveEnd) d.line.onMoveEnd(d.line.value);
    }

    /* --- drawings ----------------------------------------------------------------------
       Two layers, each a drawing manager bound to one series and so to that series' pane:
       `main` on the candles, always there, and `refL` on the reference series while its
       pane is charted. An overlay of the reference layer says `ref: true`; ids are unique
       across the two. The chart has one armed tool, held by the layer of the pane under the
       pointer, and one layer at a time holds a selection. */
    var keep = false, magnet = "off", refL = null;
    function quiet(fn) { muted += 1; try { return fn(); } finally { muted -= 1; } }
    function nameOf(d) { return d.group || Tools.nameOf(d.kind) || d.kind; }
    /* The library's default look of a tool, with the app's own for the three that have one. */
    function baseStyle(name, kind) {
      var out = {}, key, def = LD.defaultStyleFor(kind), look = LOOK[name];
      for (key in def) out[key] = def[key];
      if (look) for (key in look) out[key] = look[key];
      return out;
    }
    /* What the user changed about a drawing's look: the changeable fields that differ from the tool's own. */
    function stylesOf(name, d) {
      var base = baseStyle(name, d.kind), out = null;
      Object.keys(LOOKS).forEach(function (key) {
        var v = d.style[key];
        if (v !== undefined && v !== base[key] && LOOKS[key](v)) (out = out || {})[key] = v;
      });
      return out;
    }
    function overlayOf(layer, d) {
      if (!d) return null;
      var name = nameOf(d);
      var ov = { id: d.id, name: name, points: fromShape(name, d, k), lock: !!d.locked, visible: !d.hidden,
        extendData: Tools.isText(name) ? (d.text || null) : cleanExtras(d), styles: stylesOf(name, d) };
      if (layer.ref) ov.ref = true;
      return ov;
    }
    function each(fn) { fn(main); if (refL) fn(refL); }
    function layerOf(id) { return main.dm.get(id) ? main : refL && refL.dm.get(id) ? refL : null; }
    function getOverlayById(id) { var l = layerOf(id); return l ? overlayOf(l, l.dm.get(id)) : null; }
    /* The bars a layer's manager snaps to and counts by. They must line up with the time axis,
       which is the candles': the reference layer gets one bar per candle, the reference bar of
       that time or, where it has none (the hours it is shut), a flat one at its last close. */
    function refGrid() {
      if (refGridCache) return refGridCache;
      var out = [], j = 0, last = refKeyed.length ? refKeyed[0].open : 0;
      for (var i = 0; i < keyed.length; i++) {
        var t = keyed[i].time;
        while (j < refKeyed.length && refKeyed[j].time < t) j++;
        if (j < refKeyed.length && refKeyed[j].time === t) { out.push(refKeyed[j]); last = refKeyed[j].close; }
        else out.push({ time: t, open: last, high: last, low: last, close: last });
      }
      return (refGridCache = out);
    }

    /* Text the library would draw, in the app's words: pips and $ per lot on a price range,
       bars and time on a date range, pips and R on a position (index points on the reference
       pane, which has no pips). Anything else keeps its default. */
    function formatLabel(layer, label) {
      var pip = env.pip ? env.pip() : 0.0001;
      if (label.id === "stats-row" && /range$/.test(label.kind)) {
        var part = label.parts && label.parts[0] ? label.parts[0].id : "";
        if (part === "volume") return "";
        var d = label.drawingId === "__preview__" ? null : layer.dm.get(label.drawingId);
        var text = d && env.rangeText ? env.rangeText(nameOf(d), fromShape(nameOf(d), d, k), !!layer.ref) : null;
        if (text) return part === "price-range" ? text.price : text.date;
        return undefined;
      }
      function far(v) { return layer.ref ? Number(v).toFixed(refOpts.digits) : (v / pip).toFixed(1) + " pips"; }
      if (label.id === "position-target") return "Target " + far(label.distance);
      if (label.id === "position-stop") return "Stop " + far(label.distance);
      if (label.id === "position-middle") {
        return (label.kind === "long-position" ? "Long " : "Short ") + Number(label.ratio).toFixed(2) + "R";
      }
      return undefined;
    }

    function makeLayer(series, isRef) {
      var bars = isRef ? refGrid : function () { return keyed; };
      var layer = { ref: isRef, series: series, coords: LD.makeCoords(chart, series, bars), dm: null, dead: false };
      var gesture = {}, justAdded = null;
      var dm = layer.dm = new LD.DrawingManager(chart, series, {
        magnet: magnet,
        fontFamily: "'IBM Plex Sans', ui-sans-serif, system-ui, sans-serif",   // the library sizes its label boxes for a proportional face
        keyboard: false,   // app.js owns Escape and Delete, so a removal is always an undoable command
        bars: bars,
        timeInfo: function () { return { timeZone: "UTC", intraday: !k.fold }; },
        formatLabel: function (label) { return formatLabel(layer, label); },
      });
      dm.setStayInDrawingMode(keep);
      if (!interactive) dm.setInteractive(false);
      dm.on("add", function (d) {
        if (muted) return;
        // Placed with a tool, or cloned by Ctrl-drag. The name is read now (the tool is disarmed
        // right after) and written onto the drawing once the library has finished this press:
        // its own selection, tool and text-editor bookkeeping.
        var name = pending ? pending.name : nameOf(d), look = pending ? LOOK[name] : null;
        justAdded = d.id;
        Promise.resolve().then(function () {
          justAdded = null;
          var cur = dm.get(d.id), next = {}, key;
          if (!cur || layer.dead) return;
          for (key in cur) next[key] = cur[key];
          next.group = name;
          if (look) { next.style = {}; for (key in cur.style) next.style[key] = cur.style[key]; for (key in look) next.style[key] = look[key]; }
          quiet(function () { dm.update(next); });
          if (handlers.drawn) handlers.drawn(overlayOf(layer, dm.get(d.id)));
        });
      });
      dm.on("update", function (d, prev) {
        if (muted || gesture[d.id]) return;
        gesture[d.id] = true;
        if (handlers.moveStart) handlers.moveStart(overlayOf(layer, prev));
      });
      dm.on("gestureEnd", function () {
        var ids = Object.keys(gesture);
        gesture = {};
        ids.forEach(function (id) { var ov = overlayOf(layer, dm.get(id)); if (ov && handlers.moveEnd) handlers.moveEnd(ov); });
      });
      dm.on("remove", function (d) { if (!muted && handlers.removed) handlers.removed(overlayOf(layer, d)); });
      dm.on("selection", function (ids) {
        // A selection here ends the one in the other pane.
        var other = layer === main ? refL : main;
        if (ids.length && other && other.dm.selection().length) quiet(function () { other.dm.select([]); });
        if (muted || !handlers.selected) return;
        handlers.selected(ids.length === 1 ? overlayOf(layer, dm.get(ids[0])) : null);
      });
      dm.on("tool", function (kind) {
        if (muted) return;   // the tool changing hands between the layers, or going with a pane
        if (!kind) pending = null;
        if (handlers.tool) handlers.tool(kind ? (pending ? pending.name : Tools.nameOf(kind) || kind) : null);
      });
      dm.on("textEdit", function (d) {
        if (d.id === justAdded || !handlers.textEdit) return;   // a new label is asked for its text in `drawn`
        var ov = overlayOf(layer, dm.get(d.id));
        if (ov) handlers.textEdit(ov);
      });
      return layer;
    }
    var main = makeLayer(candle, false);

    /* The reference layer comes and goes with the reference series. When the series is only
       taken out to be put back lower (volume came or went), its drawings go with it: `closeRefLayer`
       hands back what `openRefLayer` mounts again. A tool the layer held goes to the candles. */
    function closeRefLayer() {
      var l = refL;
      if (!l) return null;
      var held = { list: l.dm.drawings().map(function (d) { return overlayOf(l, d); }), sel: l.dm.selection().slice() };
      var kind = l.dm.tool();
      refL = null;
      l.dead = true;
      quiet(function () { l.dm.destroy(); if (kind && pending) main.dm.setTool(kind); });
      return held;
    }
    function openRefLayer(held) {
      refL = makeLayer(ref, true);
      if (!held) return;
      held.list.forEach(createOverlay);
      quiet(function () { refL.dm.select(held.sel); });
    }

    /* The library shape of a stored drawing. `current` is the drawing being changed, whose
       style is kept; without it the style is the tool's own plus the stored changes. */
    function shapeOf(name, spec, current) {
      var kind = Tools.kind(name), shape = toShape(name, spec.points, k, barSec), style = {}, key;
      var from = current ? current.style : withLook(baseStyle(name, kind), cleanStyles(spec.styles));
      for (key in from) style[key] = from[key];
      if (shape.style) for (key in shape.style) style[key] = shape.style[key];
      return { kind: kind, points: shape.points, style: style };
    }
    function putExtras(d, name, extendData) {
      if (Tools.isText(name)) { d.text = extendData == null || typeof extendData === "object" ? "" : String(extendData); return; }
      var x = cleanExtras(extendData), key;
      if (x) for (key in x) d[key] = x[key];
    }
    /* { id, name, points, lock, visible, extendData, styles, ref } — `ref` puts it on the
       reference pane, which must be charted: without it the drawing is not mounted. */
    function createOverlay(spec) {
      var layer = spec.ref ? refL : main;
      if (!layer || !mountable(spec.name, spec.points) || layerOf(spec.id)) return null;
      var s = shapeOf(spec.name, spec);
      var d = { id: spec.id, kind: s.kind, points: s.points, style: s.style, group: spec.name,
        locked: !!spec.lock, hidden: spec.visible === false };
      putExtras(d, spec.name, spec.extendData);
      if (NEEDS_EXTRA[s.kind] && !d[NEEDS_EXTRA[s.kind]]) return null;
      quiet(function () { layer.dm.add(d); });
      return spec.id;
    }
    /* An id, or { groupId: "drawings" } for every drawing on both panes. */
    function removeOverlay(what) {
      if (what && typeof what === "object") {
        quiet(function () { each(function (l) { l.dm.setTool(null); l.dm.clear(); }); });
        pending = null;
        return;
      }
      var layer = layerOf(what);
      if (layer) quiet(function () { layer.dm.remove(what); });
    }
    /* { id, points?, lock?, visible?, extendData?, styles? } — `styles` replaces every stored change of look. */
    function overrideOverlay(patch) {
      var layer = layerOf(patch.id), d = layer ? layer.dm.get(patch.id) : null;
      if (!d) return;
      var name = nameOf(d), next = {}, key;
      for (key in d) next[key] = d[key];
      if (patch.points && mountable(name, patch.points)) { var s = shapeOf(name, patch, d); next.points = s.points; next.style = s.style; }
      if (patch.styles !== undefined) {
        // Back to the tool's own look in every changeable field (and its own levels), then the stored changes.
        var base = baseStyle(name, d.kind), style = {};
        for (key in next.style) style[key] = next.style[key];
        Object.keys(LOOKS).forEach(function (f) { if (base[f] !== undefined) style[f] = base[f]; else delete style[f]; });
        if (base.levels) style.levels = base.levels;
        next.style = withLook(style, cleanStyles(patch.styles));
      }
      if (patch.lock !== undefined) next.locked = !!patch.lock;
      if (patch.visible !== undefined) next.hidden = patch.visible === false;
      if (patch.extendData !== undefined) putExtras(next, name, patch.extendData);
      quiet(function () { layer.dm.update(next); });
    }
    /* Which layer holds the armed tool, if any. */
    function holder() { return main.dm.tool() ? main : refL && refL.dm.tool() ? refL : null; }
    function startTool(name) {
      if (!Tools.known(name)) return;
      pending = { name: name };
      quiet(function () { each(function (l) { l.dm.select([]); if (l !== main && l.dm.tool()) l.dm.setTool(null); }); });
      main.dm.setTool(Tools.kind(name));
    }
    function cancelTool() { pending = null; each(function (l) { if (l.dm.tool()) l.dm.setTool(null); }); }
    var MAGNET = { normal: "off", weak_magnet: "weak", strong_magnet: "strong" };

    /* Every key changes with the zone. Run `change` (which re-keys the bars) with the drawings
       and the session bands taken off first and put back at their real times after. */
    function rebuild(change) {
      var saved = [], selMain = main.dm.selection().slice(), selRef = refL ? refL.dm.selection().slice() : [];
      each(function (l) { saved = saved.concat(l.dm.drawings().map(function (d) { return overlayOf(l, d); })); });
      var bands = zones.map(function (z) { return { from: k.fromKey(z.from), to: k.fromKey(z.to), session: z.session }; });
      quiet(function () { each(function (l) { l.dm.clear(); }); });
      change();
      zones = bands.map(function (z) { return { from: k.toKey(z.from), to: k.toKey(z.to), session: z.session }; });
      lastZone = zones[zones.length - 1] || null;
      saved.forEach(createOverlay);
      quiet(function () { main.dm.select(selMain); if (refL && selRef.length) refL.dm.select(selRef); });
      if (requestZones) requestZones();
    }

    /* The topmost drawing of a layer whose line or handle is under a point of its pane. */
    function drawingAt(layer, pt) {
      var size = chart.paneSize(layer.series.getPane().paneIndex()), list = layer.dm.drawings(), sel = layer.dm.selection();
      for (var i = list.length - 1; i >= 0; i--) {
        var d = list[i], pts = [], ok = !d.hidden && !d.anchored;
        for (var j = 0; ok && j < d.points.length; j++) {
          var x = layer.coords.timeToX(d.points[j].time), y = layer.coords.priceToY(d.points[j].price);
          if (x == null || y == null) ok = false; else pts.push({ x: x, y: y });
        }
        if (!ok) continue;
        var hit = LD.hitTestKind(d, pts, pt, size.width, size.height, layer.coords, sel.indexOf(d.id) >= 0);
        if (hit && !hit.background) return d;
      }
      return null;
    }

    /* The armed tool goes to the layer of the pane under the pointer, so the next press
       draws there. It stays put while a drawing is half placed: a drawing lives in one pane.
       (`pending` is the manager's own list of the points placed so far; 0.11.2 has no accessor.) */
    function aim(e) {
      var from = pending && refL ? holder() : null;
      if (!from) return;
      var to = pointIn(ref, e) ? refL : pointIn(candle, e) ? main : null;
      if (!to || to === from || (from.dm.pending && from.dm.pending.length)) return;
      var kind = from.dm.tool();
      quiet(function () { from.dm.setTool(null); to.dm.setTool(kind); });
    }
    function onAim(e) { if (interactive && !e.buttons) aim(e); }

    /* Runs before the drawing library (which listens on a child element):
       - with a tool armed, the pane pressed takes it;
       - a press in one pane ends the selection in the other;
       - a press on a draggable order line starts dragging it and goes no further;
       - a press on an unselected drawing selects it first, so one press-and-drag moves it. */
    function onPointerDown(e) {
      // A press on anything laid over the chart (the legend, the drawing's toolbar) is not a press on it.
      if (!interactive || e.button !== 0 || !chart.chartElement().contains(e.target)) return;
      if (holder()) { aim(e); return; }
      var pt = panePoint(e), mouse = e.pointerType === "mouse" && !e.shiftKey && !e.ctrlKey && !e.metaKey, d;
      if (!pt) {
        var rp = refL ? pointIn(ref, e) : null;
        if (!rp) return;
        if (main.dm.selection().length) main.dm.select([]);
        d = mouse ? drawingAt(refL, rp) : null;
        if (d && refL.dm.selection().indexOf(d.id) < 0) refL.dm.select([d.id]);
        return;
      }
      if (refL && refL.dm.selection().length) refL.dm.select([]);
      var line = lineAt(pt.y);
      if (line) {
        e.stopPropagation();
        e.preventDefault();
        drag = { line: line, start: line.value };
        chart.applyOptions({ handleScroll: false, handleScale: false });
        if (line.onMoveStart) line.onMoveStart();
        return;
      }
      d = mouse ? drawingAt(main, pt) : null;
      if (d && main.dm.selection().indexOf(d.id) < 0) main.dm.select([d.id]);
    }
    function onDragMove(e) {
      if (!drag) return;
      var paneEl = candle.getPane().getHTMLElement();
      var v = paneEl ? priceAtY(e.clientY - paneEl.getBoundingClientRect().top) : null;
      if (v == null) return;
      drag.line.value = v;
      drag.line.ref.applyOptions({ price: v });
    }
    function onDragUp() { endDrag(true); }
    function onDragCancel() { endDrag(false); }
    function selection() { return main.dm.selection().concat(refL ? refL.dm.selection() : []); }
    /* A click on the drawing that is already selected changes no selection: say so anyway. */
    function onPointerUp() {
      if (!interactive) return;
      var ids = selection();
      if (ids.length === 1 && handlers.selected && !holder()) handlers.selected(getOverlayById(ids[0]));
    }
    el.addEventListener("pointerdown", onPointerDown, true);
    el.addEventListener("pointermove", onAim, true);
    el.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointermove", onDragMove);
    window.addEventListener("pointerup", onDragUp);
    window.addEventListener("pointercancel", onDragCancel);

    /* Remove the chart, its drawing layer, its legend and every listener added here. */
    var destroyed = false;
    function destroy() {
      if (destroyed) return;
      destroyed = true;
      el.removeEventListener("pointerdown", onPointerDown, true);
      el.removeEventListener("pointermove", onAim, true);
      el.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onDragUp);
      window.removeEventListener("pointercancel", onDragCancel);
      drag = null; crossFn = null; handlers = {};
      quiet(function () { each(function (l) { l.dead = true; l.dm.destroy(); }); });
      chart.remove();
      if (legendEl.parentNode) legendEl.parentNode.removeChild(legendEl);
    }

    return {
      setUnit: function (u, sec) { unit = u; barSec = sec || 300; },
      setTimezone: function (z) {
        if (z === zone) return;
        rebuild(function () { zone = z; setData(raw); });
      },
      getTimezone: function () { return zone; },
      setPrecision: function (price, volume) {
        precision = { price: price, volume: volume };
        candle.applyOptions({ priceFormat: priceFormat(price) });
        if (alt) alt.applyOptions({ priceFormat: priceFormat(price) });
        if (vol) vol.applyOptions({ priceFormat: priceFormat(volume) });
        Object.keys(compLines).forEach(function (id) { compLines[id].applyOptions({ priceFormat: priceFormat(price) }); });
      },
      getPriceVolumePrecision: function () { return { price: precision.price, volume: precision.volume }; },
      setData: setData,
      update: update,
      getDataList: getDataList,
      showLatest: function () { chart.timeScale().scrollToRealTime(); },
      /* What the legend names: the symbol and timeframe on this chart. */
      setTitle: function (text) { legendTitle.textContent = text || ""; },
      /* Show the last `days` days of bars up to the newest one (0: every bar). */
      showRange: function (days) {
        var n = keyed.length, ts = chart.timeScale();
        if (!n) return;
        if (!days) { ts.fitContent(); return; }
        var from = keyed[n - 1].time - days * 86400, lo = 0, hi = n - 1;
        while (lo < hi) { var mid = (lo + hi) >> 1; if (keyed[mid].time < from) lo = mid + 1; else hi = mid; }
        // By bar index, so the newest bar keeps the usual room to its right.
        ts.setVisibleLogicalRange({ from: lo - 0.5, to: n - 1 + ts.options().rightOffset });
      },
      /* The bars on screen, as [first index, last index] into the charted series. */
      visibleBars: function () {
        var r = chart.timeScale().getVisibleLogicalRange();
        return r ? [Math.max(0, Math.ceil(r.from)), Math.min(keyed.length - 1, Math.floor(r.to))] : null;
      },
      /* Fit the price scale to the bars on screen again after it was dragged. */
      autoScale: function () { candle.priceScale().applyOptions({ autoScale: true }); },
      setChartType: function (t) { type = SERIES_TYPE[t] ? t : "candles"; syncSeries(); },
      setScale: function (s) {
        scale = s;
        var mode = s === "log" ? L.PriceScaleMode.Logarithmic : s === "percentage" ? L.PriceScaleMode.Percentage : L.PriceScaleMode.Normal;
        candle.priceScale().applyOptions({ mode: mode });
      },
      setTheme: function (p) {
        palette = p;
        chart.applyOptions({
          layout: { background: { type: L.ColorType.Solid, color: p.bg }, textColor: p.text },
          grid: { vertLines: { color: p.grid }, horzLines: { color: p.grid } },
          crosshair: { vertLine: { color: p.cross, labelBackgroundColor: p.crossBg }, horzLine: { color: p.cross, labelBackgroundColor: p.crossBg } },
          rightPriceScale: { borderColor: p.axis }, timeScale: { borderColor: p.axis },
        });
        candle.applyOptions(candleLook());
        if (requestComp) requestComp();   // the indicator labels take the theme's ink
        if (requestRef) requestRef();
      },
      setVolume: function (on) { volOn = !!on; syncSubPanes(); },
      setReference: setReference, updateReference: updateReference, setReferenceOverlays: setReferenceOverlays,
      /* The reference candles charted (0 without the pane), the overlays on them, and the pane's legend text. */
      referenceCount: function () { return ref ? refKeyed.length : 0; },
      referenceOverlayCount: function () { return ref ? refComp.segments.length + refComp.rects.length + refComp.links.length : 0; },
      /* The reference pane's overlays as laid out for drawing (see layoutComputed); empty without the pane. */
      referenceLayout: function () { return ref ? refComp : layoutComputed([], null, []); },
      computedLayout: function () { return comp; },
      /* The term levels as painted: the level under the pointer, the boxes a pointer can be over
         ({ ref, l, r, t, b } in pane pixels) and the tags on the price scale. */
      termState: function () {
        return { hot: termHot, boxes: termBoxes.slice(),
          tags: comp.terms.tags.map(function (t) { return t.text + " " + Number(t.price).toFixed(precision.price); }) };
      },
      referenceLegend: function () { return ref ? refLegend() : ""; },
      /* The drawings mounted on the reference pane, and the pane ("ref" or "main") holding the armed tool (null: none). */
      referenceDrawingCount: function () { return refL ? refL.dm.drawings().length : 0; },
      toolPane: function () { var l = holder(); return l ? (l.ref ? "ref" : "main") : null; },
      /* What the settings resolve to, in the terms the settings use. */
      getStyles: function () {
        var look = candleLook();
        return { candle: { type: SERIES_TYPE[type], style: JSON.parse(JSON.stringify(candles)),
          bar: { upColor: look.upColor, downColor: look.downColor, borderVisible: look.borderVisible, borderUpColor: look.borderUpColor,
            borderDownColor: look.borderDownColor, wickVisible: look.wickVisible, wickUpColor: look.wickUpColor, wickDownColor: look.wickDownColor } },
          yAxis: { type: scale } };
      },
      /* Body, borders and wick: each on or off with a rising and a falling colour, and whether
         rising is measured against the previous close. Malformed fields fall back to the default. */
      setCandleStyle: function (style) {
        candles = cleanCandles(style);
        candle.applyOptions(candleLook());
        candle.setData(keyed.map(function (b, i) { return candleItem(i); }));
        if (alt && type === "bars") alt.applyOptions(altColors());
        if (vol) vol.setData(keyed.map(volPoint));
        if (ref) ref.applyOptions(refLook());
      },
      /* The colours bar `i` of the charted series is drawn with (null fields: the series' own). */
      barLook: function (i) { var it = keyed[i] ? candleItem(i) : null; return it ? { color: it.color || null, borderColor: it.borderColor || null, wickColor: it.wickColor || null } : null; },
      getIndicatorByPaneId: function (pane, name) { return pane === "vol" && name === "VOL" && vol ? { name: "VOL" } : null; },
      setComputed: setComputed,
      computedCount: function () { return computed.length; },
      setWatermark: setWatermark,
      /* The number of watermark cells drawn by the last paint (0 with none). */
      watermarkCount: function () { return wmCells; },
      shade: shade, clearShade: clearShade, mark: mark, clearMarks: clearMarks,
      addPriceLine: addPriceLine, removePriceLine: removePriceLine,
      createOverlay: createOverlay, removeOverlay: removeOverlay, overrideOverlay: overrideOverlay, getOverlayById: getOverlayById,
      /* The look of a mounted drawing as it is drawn now: { color, width, lineStyle, fill } (`fill` null when the tool has none). */
      styleOf: function (id) {
        var layer = layerOf(id), d = layer ? layer.dm.get(id) : null;
        if (!d) return null;
        var st = d.style, filled = st.backgroundColor !== undefined || st.fillBackground !== undefined;
        return { color: st.color, width: st.width, lineStyle: st.lineStyle, fill: filled ? (st.backgroundColor || st.color) : null };
      },
      startTool: startTool, cancelTool: cancelTool,
      armed: function () { return !!holder(); },
      setKeepDrawing: function (on) { keep = !!on; each(function (l) { l.dm.setStayInDrawingMode(keep); }); },
      setMagnet: function (mode) { magnet = MAGNET[mode] || "off"; each(function (l) { l.dm.setMagnet(magnet); }); },
      selection: selection,
      clearSelection: function () { main.dm.select([]); if (refL && refL.dm.selection().length) refL.dm.select([]); },
      on: function (h) { handlers = h || {}; },
      convertToPixel: convertToPixel,
      priceAtY: priceAtY,
      /* The crosshair text of the candle at a real time (ms). */
      labelOf: function (tsMs) { return keyLabel(k.toKey(tsMs / 1000), unit); },
      picture: function () { return chart.takeScreenshot().toDataURL("image/png"); },
      /* Top and height of a part of the chart inside its element: "candle_pane", "vol", "ref" or "x_axis_pane". */
      getSize: function (part) {
        var box = el.getBoundingClientRect(), axis = chart.timeScale().height();
        if (part === "x_axis_pane") return { top: box.height - axis, height: axis };
        var pane = part === "vol" ? (vol ? vol.getPane() : null) : part === "ref" ? (ref ? ref.getPane() : null) : candle.getPane();
        var paneEl = pane ? pane.getHTMLElement() : null;
        if (!paneEl) return null;
        var r = paneEl.getBoundingClientRect();
        return { top: r.top - box.top, height: r.height };
      },
      redraw: function () { each(function (l) { l.dm.redraw(); }); },
      /* fn(tsSeconds, price) as the pointer moves over the candles; both null when it leaves. */
      onCrosshair: function (fn) { crossFn = fn || null; },
      setCrosshair: setCrosshair,
      clearCrosshair: clearCrosshair,
      /* True once the chart has its size and has painted its bars since they last changed. */
      ready: ready,
      /* The real time (seconds) of the candle under this chart's crosshair, whether the
         pointer put it there or setCrosshair did; null when there is none. */
      crosshairTime: function () { return crossKey == null ? null : k.fromKey(crossKey); },
      /* Off, the chart takes no drawing or order-line input: the drawing library stops
         listening (dropping its selection and any half-placed drawing) and a press never
         starts a line drag. A chart is created interactive. */
      setInteractive: function (on) {
        on = !!on;
        if (on === interactive) return;
        interactive = on;
        if (!on) { cancelTool(); endDrag(false); }
        quiet(function () { each(function (l) { l.dm.setInteractive(on); }); });
      },
      destroy: destroy,
    };
  }

  var api = { create: create, keys: keys, keyLabel: keyLabel, toShape: toShape, fromShape: fromShape,
    mountable: mountable, cleanStyles: cleanStyles, cleanExtras: cleanExtras, cleanCandles: cleanCandles, rising: rising, CANDLES: CANDLES,
    layoutComputed: layoutComputed, tableLayout: tableLayout, offPane: offPane, termGeo: termGeo, termHit: termHit, spreadTags: spreadTags };
  if (node) module.exports = api;
  else root.ReplayChart = api;
})(this);
