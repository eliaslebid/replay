/* ==========================================================================
   SMC Replay — the drawing tool catalogue.

   One row per tool: the name a drawing is stored under, the kind the drawing
   library draws it as, its label, and how many stored points it has. The rail,
   the drawings box and chartkit.js all read this; nothing else names a tool.

   The thirteen tools of 0.6.0 keep their stored names (segment, rayLine, …) so
   sessions saved then still load. Every later tool is stored under the
   library's own kind.
   ========================================================================== */
(function (root) {
  "use strict";

  /* name: [kind, label, points, flags]
     points: the stored point count; a negative number is a minimum (free-length tools).
     flags:  "t" the tool carries a text the user types; "p" a position (stored as entry, stop, target). */
  var T = {
    // lines
    segment: ["trend-line", "Trend line", 2], rayLine: ["ray", "Ray", 2],
    "info-line": ["info-line", "Info line", 2], "extended-line": ["extended-line", "Extended line", 2],
    "trend-angle": ["trend-angle", "Trend angle", 2],
    horizontalStraightLine: ["horizontal-line", "Horizontal line", 1], "horizontal-ray": ["horizontal-ray", "Horizontal ray", 1],
    verticalStraightLine: ["vertical-line", "Vertical line", 1], "cross-line": ["cross-line", "Cross line", 1],
    "parallel-channel": ["parallel-channel", "Parallel channel", 3], "regression-trend": ["regression-trend", "Regression trend", 2],
    "flat-top-bottom": ["flat-top-bottom", "Flat top / bottom", 3], "disjoint-channel": ["disjoint-channel", "Disjoint channel", 3],
    pitchfork: ["pitchfork", "Pitchfork", 3], "schiff-pitchfork": ["schiff-pitchfork", "Schiff pitchfork", 3],
    "modified-schiff-pitchfork": ["modified-schiff-pitchfork", "Modified Schiff pitchfork", 3],
    "inside-pitchfork": ["inside-pitchfork", "Inside pitchfork", 3],
    // Fibonacci and Gann
    fibonacciLine: ["fib-retracement", "Fibonacci retracement", 2],
    "trend-based-fib-extension": ["trend-based-fib-extension", "Trend-based Fib extension", 3],
    "fib-channel": ["fib-channel", "Fib channel", 3], "fib-time-zone": ["fib-time-zone", "Fib time zone", 2],
    "fib-speed-resistance-fan": ["fib-speed-resistance-fan", "Fib speed resistance fan", 2],
    "trend-based-fib-time": ["trend-based-fib-time", "Trend-based Fib time", 3],
    "fib-circles": ["fib-circles", "Fib circles", 2], "fib-spiral": ["fib-spiral", "Fib spiral", 2],
    "fib-speed-resistance-arcs": ["fib-speed-resistance-arcs", "Fib speed resistance arcs", 2],
    "fib-wedge": ["fib-wedge", "Fib wedge", 3], pitchfan: ["pitchfan", "Pitchfan", 3],
    "gann-box": ["gann-box", "Gann box", 2], "gann-square-fixed": ["gann-square-fixed", "Gann square fixed", 2],
    "gann-square": ["gann-square", "Gann square", 2], "gann-fan": ["gann-fan", "Gann fan", 2],
    // patterns
    "xabcd-pattern": ["xabcd-pattern", "XABCD pattern", 5], "cypher-pattern": ["cypher-pattern", "Cypher pattern", 5],
    "head-and-shoulders": ["head-and-shoulders", "Head and shoulders", 7], "abcd-pattern": ["abcd-pattern", "ABCD pattern", 4],
    "triangle-pattern": ["triangle-pattern", "Triangle pattern", 4], "three-drives-pattern": ["three-drives-pattern", "Three drives pattern", 7],
    "elliott-impulse": ["elliott-impulse", "Elliott impulse wave (12345)", 6],
    "elliott-correction": ["elliott-correction", "Elliott correction wave (ABC)", 4],
    "elliott-triangle": ["elliott-triangle", "Elliott triangle wave (ABCDE)", 6],
    "elliott-double-combo": ["elliott-double-combo", "Elliott double combo (WXY)", 4],
    "elliott-triple-combo": ["elliott-triple-combo", "Elliott triple combo (WXYXZ)", 6],
    "cyclic-lines": ["cyclic-lines", "Cyclic lines", 2], "time-cycles": ["time-cycles", "Time cycles", 2],
    "sine-line": ["sine-line", "Sine line", 2],
    // positions, forecasting, measuring
    longPosition: ["long-position", "Long position", 3, "p"], shortPosition: ["short-position", "Short position", 3, "p"],
    "position-forecast": ["position-forecast", "Forecast", 2], "bar-pattern": ["bar-pattern", "Bars pattern", 2],
    "ghost-feed": ["ghost-feed", "Ghost feed", -2],
    "anchored-vwap": ["anchored-vwap", "Anchored VWAP", 1],
    "fixed-range-volume-profile": ["fixed-range-volume-profile", "Fixed range volume profile", 2],
    "anchored-volume-profile": ["anchored-volume-profile", "Anchored volume profile", 1],
    priceRange: ["price-range", "Price range", 2], dateRange: ["date-range", "Date range", 2],
    datePriceRange: ["date-and-price-range", "Date & price range", 2],
    // shapes
    rectBox: ["rectangle", "Rectangle", 2], fvgBox: ["rectangle", "Zone", 2],
    "rotated-rectangle": ["rotated-rectangle", "Rotated rectangle", 3], circle: ["circle", "Circle", 2],
    ellipse: ["ellipse", "Ellipse", 3], triangle: ["triangle", "Triangle", 3], arc: ["arc", "Arc", 3],
    curve: ["curve", "Curve", 3], "double-curve": ["double-curve", "Double curve", 4],
    polyline: ["polyline", "Polyline", -2], path: ["path", "Path", -2],
    brush: ["brush", "Brush", -2], highlighter: ["highlighter", "Highlighter", -2],
    arrow: ["arrow", "Arrow", 2], "arrow-marker": ["arrow-marker", "Arrow marker", 2],
    "arrow-mark-up": ["arrow-mark-up", "Arrow mark up", 1], "arrow-mark-down": ["arrow-mark-down", "Arrow mark down", 1],
    // text and notes
    textLabel: ["text", "Text", 1, "t"], note: ["note", "Note", 2, "t"], "price-note": ["price-note", "Price note", 2, "t"],
    pin: ["pin", "Pin", 1, "t"], callout: ["callout", "Callout", 2, "t"], comment: ["comment", "Comment", 1, "t"],
    signpost: ["signpost", "Signpost", 1, "t"], "price-label": ["price-label", "Price label", 1], "flag-mark": ["flag-mark", "Flag mark", 1],
  };

  /* The rail: one button per group, the rest of the group in its flyout. The first tool of
     the first section is the one the button holds until another is picked. */
  var GROUPS = [
    { id: "lines", label: "Trend line tools", sections: [
      ["Lines", ["segment", "rayLine", "info-line", "extended-line", "trend-angle", "horizontalStraightLine", "horizontal-ray", "verticalStraightLine", "cross-line"]],
      ["Channels", ["parallel-channel", "regression-trend", "flat-top-bottom", "disjoint-channel"]],
      ["Pitchforks", ["pitchfork", "schiff-pitchfork", "modified-schiff-pitchfork", "inside-pitchfork"]] ] },
    { id: "fib", label: "Fibonacci and Gann tools", sections: [
      ["Fibonacci", ["fibonacciLine", "trend-based-fib-extension", "fib-channel", "fib-time-zone", "fib-speed-resistance-fan",
        "trend-based-fib-time", "fib-circles", "fib-spiral", "fib-speed-resistance-arcs", "fib-wedge", "pitchfan"]],
      ["Gann", ["gann-box", "gann-square-fixed", "gann-square", "gann-fan"]] ] },
    { id: "shapes", label: "Shapes and brushes", sections: [
      ["Shapes", ["rectBox", "fvgBox", "rotated-rectangle", "circle", "ellipse", "triangle", "arc", "curve", "double-curve", "polyline", "path"]],
      ["Brushes", ["brush", "highlighter"]],
      ["Arrows", ["arrow", "arrow-marker", "arrow-mark-up", "arrow-mark-down"]] ] },
    { id: "text", label: "Text and notes", sections: [
      ["Text and notes", ["textLabel", "note", "price-note", "pin", "callout", "comment", "signpost", "price-label", "flag-mark"]] ] },
    { id: "patterns", label: "Patterns", sections: [
      ["Chart patterns", ["xabcd-pattern", "cypher-pattern", "head-and-shoulders", "abcd-pattern", "triangle-pattern", "three-drives-pattern"]],
      ["Elliott waves", ["elliott-impulse", "elliott-correction", "elliott-triangle", "elliott-double-combo", "elliott-triple-combo"]],
      ["Cycles", ["cyclic-lines", "time-cycles", "sine-line"]] ] },
    { id: "measure", label: "Measuring and forecasting tools", sections: [
      ["Measurers", ["priceRange", "dateRange", "datePriceRange"]],
      ["Forecasting", ["position-forecast", "bar-pattern", "ghost-feed"]],
      ["Volume-based", ["anchored-vwap", "fixed-range-volume-profile", "anchored-volume-profile"]] ] },
    { id: "position", label: "Position tools", sections: [
      ["Positions", ["longPosition", "shortPosition"]] ] },
  ];

  var has = Object.prototype.hasOwnProperty;
  var NAME = {}, GROUP = {};   // kind -> the first name stored for it; name -> group id
  Object.keys(T).forEach(function (n) { if (!has.call(NAME, T[n][0])) NAME[T[n][0]] = n; });
  GROUPS.forEach(function (g) { g.sections.forEach(function (s) { s[1].forEach(function (n) { GROUP[n] = g.id; }); }); });

  function known(name) { return typeof name === "string" && has.call(T, name); }
  function row(name) { return known(name) ? T[name] : null; }
  /* Whether `count` stored points are enough for the tool. */
  function enough(name, count) {
    var r = row(name);
    if (!r) return false;
    return r[2] < 0 ? count >= -r[2] : count >= r[2];
  }

  var api = {
    GROUPS: GROUPS,
    known: known,
    names: function () { return Object.keys(T); },
    kind: function (name) { var r = row(name); return r ? r[0] : null; },
    label: function (name) { var r = row(name); return r ? r[1] : String(name); },
    points: function (name) { var r = row(name); return r ? r[2] : 0; },
    enough: enough,
    isText: function (name) { var r = row(name); return !!r && r[3] === "t"; },
    isPosition: function (name) { var r = row(name); return !!r && r[3] === "p"; },
    /* The name a library drawing of `kind` is stored under when it carries none of its own. */
    nameOf: function (kind) { return has.call(NAME, kind) ? NAME[kind] : null; },
    group: function (name) { return has.call(GROUP, name) ? GROUP[name] : null; },
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTools = api;
})(this);
