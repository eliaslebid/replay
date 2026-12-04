/* Tiny SVG charts as markup strings: line, bars, histogram. No dependency, no DOM,
   so they are tested in node. Colours come from CSS (.svgc .ln, .bar.pos, .bar.neg). */
(function (root) {
  "use strict";
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }
  function n2(v) { return Math.round(v * 100) / 100; }
  function tick(v) {
    var a = Math.abs(v);
    return a >= 1000 ? String(Math.round(v)) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
  }
  function box(o, w, h) {
    o = o || {};
    return { w: o.width || w, h: o.height || h, l: 46, r: 8, t: 8, b: o.xLabels === false ? 8 : 20, label: o.label || "Chart" };
  }
  function head(g) {
    return '<svg class="svgc" viewBox="0 0 ' + g.w + " " + g.h + '" role="img" aria-label="' + esc(g.label) + '">';
  }
  function empty(g) {
    return head(g) + '<text class="none" x="' + g.w / 2 + '" y="' + g.h / 2 + '" text-anchor="middle">No data</text></svg>';
  }
  function range(values) {
    var lo = Math.min.apply(null, values), hi = Math.max.apply(null, values);
    if (lo === hi) { lo -= 1; hi += 1; }
    return { lo: lo, hi: hi };
  }
  function yAxis(g, lo, hi, y) {
    var out = '<text class="ax" x="' + (g.l - 4) + '" y="' + (g.t + 4) + '" text-anchor="end">' + tick(hi) + "</text>" +
      '<text class="ax" x="' + (g.l - 4) + '" y="' + (g.h - g.b) + '" text-anchor="end">' + tick(lo) + "</text>";
    if (lo < 0 && hi > 0) out += '<line class="zero" x1="' + g.l + '" x2="' + (g.w - g.r) + '" y1="' + n2(y(0)) + '" y2="' + n2(y(0)) + '" />';
    return out;
  }

  function line(series, o) {
    var g = box(o, 640, 180), all = [];
    (series || []).forEach(function (s) { all = all.concat(s.values || []); });
    if (!all.length) return empty(g);
    var rg = range(all), n = 0;
    series.forEach(function (s) { n = Math.max(n, s.values.length); });
    function x(i) { return g.l + (n > 1 ? i / (n - 1) : 0.5) * (g.w - g.l - g.r); }
    function y(v) { return g.t + ((rg.hi - v) / (rg.hi - rg.lo)) * (g.h - g.t - g.b); }
    var out = head(g) + yAxis(g, rg.lo, rg.hi, y);
    series.forEach(function (s) {
      if (!s.values.length) return;
      out += '<polyline class="ln' + (s.cls ? " " + esc(s.cls) : "") + '" points="' +
        s.values.map(function (v, i) { return n2(x(i)) + "," + n2(y(v)); }).join(" ") + '" />';
    });
    return out + "</svg>";
  }

  function bars(items, o) {
    var g = box(o, 640, 160);
    if (!items || !items.length) return empty(g);
    var rg = range(items.map(function (d) { return d.value; }).concat([0]));
    var slot = (g.w - g.l - g.r) / items.length, bw = Math.max(2, slot * 0.7);
    function y(v) { return g.t + ((rg.hi - v) / (rg.hi - rg.lo)) * (g.h - g.t - g.b); }
    var out = head(g) + yAxis(g, rg.lo, rg.hi, y);
    items.forEach(function (d, i) {
      var x = g.l + i * slot + (slot - bw) / 2, top = Math.min(y(d.value), y(0)), ht = Math.max(1, Math.abs(y(d.value) - y(0)));
      out += '<rect class="bar ' + (d.value >= 0 ? "pos" : "neg") + '" x="' + n2(x) + '" y="' + n2(top) + '" width="' + n2(bw) +
        '" height="' + n2(ht) + '"><title>' + esc(d.label) + ": " + tick(d.value) + "</title></rect>" +
        '<text class="ax" x="' + n2(x + bw / 2) + '" y="' + (g.h - 6) + '" text-anchor="middle">' + esc(d.label) + "</text>";
    });
    return out + "</svg>";
  }

  function histogram(bins, o) {
    var g = box(o, 640, 140);
    if (!bins || !bins.length) return empty(g);
    var max = Math.max.apply(null, bins.map(function (b) { return b.n; })) || 1;
    var slot = (g.w - g.l - g.r) / bins.length;
    var out = head(g) + '<text class="ax" x="' + (g.l - 4) + '" y="' + (g.t + 4) + '" text-anchor="end">' + max + "</text>";
    bins.forEach(function (b, i) {
      var ht = (b.n / max) * (g.h - g.t - g.b);
      out += '<rect class="bar" x="' + n2(g.l + i * slot + 1) + '" y="' + n2(g.h - g.b - ht) + '" width="' + n2(Math.max(1, slot - 2)) +
        '" height="' + n2(ht) + '"><title>' + tick(b.lo) + " to " + tick(b.hi) + ": " + b.n + "</title></rect>";
    });
    out += '<text class="ax" x="' + g.l + '" y="' + (g.h - 6) + '">' + tick(bins[0].lo) + "</text>" +
      '<text class="ax" x="' + (g.w - g.r) + '" y="' + (g.h - 6) + '" text-anchor="end">' + tick(bins[bins.length - 1].hi) + "</text>";
    return out + "</svg>";
  }

  function band(mc, o) {
    var g = box(o, 640, 180);
    if (!mc || !mc.p50 || !mc.p50.length) return empty(g);
    var rg = range(mc.p5.concat(mc.p95, [0])), n = mc.p50.length;
    function x(i) { return g.l + (n > 1 ? i / (n - 1) : 0.5) * (g.w - g.l - g.r); }
    function y(v) { return g.t + ((rg.hi - v) / (rg.hi - rg.lo)) * (g.h - g.t - g.b); }
    function pt(v, i) { return n2(x(i)) + "," + n2(y(v)); }
    var hull = mc.p95.map(pt).concat(mc.p5.map(pt).reverse());
    return head(g) + yAxis(g, rg.lo, rg.hi, y) + '<polygon class="band" points="' + hull.join(" ") + '" />' +
      '<polyline class="ln" points="' + mc.p50.map(pt).join(" ") + '" /></svg>';
  }

  var api = { line: line, bars: bars, histogram: histogram, band: band, esc: esc };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplaySvg = api;
})(this);
