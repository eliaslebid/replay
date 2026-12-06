/* ==========================================================================
   SMC Replay — one chart pane.

   A pane is one ReplayChart and everything that belongs to one chart: the
   symbol and timeframe it shows, the revealed bars folded into that timeframe
   (and their Heikin Ashi), session shading, exit marks, and the chart's type,
   theme, time zone, volume pane and price scale. app.js keeps the session, the
   book, the clock, orders and drawings, and works on the active pane through
   `pane.view` (the object it calls S) and `pane.chart`. What belongs to the session
   rather than to one chart (the auto-play timer, the loaded date, the ticket's draft
   lines, tool state) is kept by app.js, never here.

   create(el, env) -> pane
     el   the .pane element; the chart goes in its first child, `pane.host` (made if absent)
     env  { k, chart: the ReplayChart env, onCharted(pane) after every full redraw }
   ========================================================================== */
(function (root) {
  "use strict";
  var T = root.ReplayTransform, D = root.ReplayData, O = root.ReplayOrders;

  var CHART_TYPES = { candles: 1, hollow: 1, bars: 1, line: 1, area: 1, ha: 1 };

  function create(el, env) {
    var host = el.firstElementChild;
    if (!host) {
      host = document.createElement("div");
      host.tabIndex = -1;
      el.appendChild(host);
    }
    var chart = root.ReplayChart.create(host, env.chart || {});

    var view = {
      inst: null, tf: null, tfSec: 300,
      unit: 300,     // the fold unit: seconds (UTC-anchored) or "D"|"W"|"M" (17:00 New York)
      chartType: "candles",
      ha: [],        // Heikin Ashi of `display`, kept only while chartType is "ha"
      context: [],   // M5 bars before the session start, for higher-timeframe context
      bars: [],      // the clock's bars (M1 or M5) from the session start onward
      display: [],   // `bars` revealed so far, folded into the display timeframe
      cursor: 0,
      lines: {},     // order id -> [price line ids] for live order lines
      linesSig: null,
      shown: null,   // ids of the drawings mounted on this chart
      ind: [],       // the indicator overlays on this chart (ReplayIndicators.run specs)
    };

    /* Only meaningful on intraday timeframes; an H4 or D1 candle spans several
       sessions at once, so shading it would be a lie. */
    function shadingOn() { return view.tfSec <= 900; }

    function series() { return view.chartType === "ha" ? view.ha : view.display; }

    /* Fold one freshly revealed clock bar into the display series, either opening a
       new higher-timeframe candle or extending the one still forming. */
    function foldInto(list, bar) {
      var key = T.bucketStart(bar.time, view.unit);
      var last = list[list.length - 1];
      if (last && last.time === key) {
        if (bar.high > last.high) last.high = bar.high;
        if (bar.low < last.low) last.low = bar.low;
        last.close = bar.close;
        if (!last.session && bar.session) last.session = bar.session;
        if (bar.volume != null) last.volume = (last.volume || 0) + bar.volume;
        return { bar: last, isNew: false };
      }
      var fresh = {
        time: key, open: bar.open, high: bar.high, low: bar.low,
        close: bar.close, session: bar.session, volume: bar.volume,
      };
      list.push(fresh);
      return { bar: fresh, isNew: true };
    }

    /* Chart the whole display series. D1/W1/MN candles and the display zone are a matter
       of how the chart keys its bars, so the unit goes with the data. */
    function applyCharted() {
      var list = series();
      chart.setUnit(view.unit, view.tfSec);
      chart.setTitle(view.inst ? view.inst.symbol + " \u00b7 " + D.timeframe(view.tf).label : "");
      chart.setData(list);
      chart.clearShade();
      if (shadingOn()) list.forEach(function (b) { chart.shade(b); });
      if (env.onCharted) env.onCharted(pane);   // the drawings are keyed by the same unit and zone
      return list;
    }

    /* Rebuild the display series from the bars revealed up to the cursor and chart it. */
    function render() {
      view.display = T.display(view.context, view.bars.slice(0, view.cursor + 1), view.unit).map(function (b) {
        return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, session: b.session, volume: b.volume };
      });
      view.ha = view.chartType === "ha" ? T.heikinAshi(view.display) : [];
      applyCharted();
      chart.showLatest();
    }

    /* Fold one revealed clock bar and update the chart with it. With `defer` the chart is
       left alone: a long run is charted once at the end with applyCharted(). */
    function step(bar, defer) {
      var folded = foldInto(view.display, bar), shown = folded.bar;
      if (view.chartType === "ha") {
        var len = view.ha.length;
        if (folded.isNew) view.ha.push(T.haStep(len ? view.ha[len - 1] : null, folded.bar));
        else view.ha[len - 1] = T.haStep(len > 1 ? view.ha[len - 2] : null, folded.bar);
        shown = view.ha[view.ha.length - 1];
      }
      if (defer) return;
      chart.update(shown);
      if (shadingOn()) chart.shade(folded.bar);
    }

    /* Show a symbol's series ({ inst, context, bars }) at clock time `clockTs` (null: the
       first bar). The instrument's precision goes with it: without it the chart assumes two
       decimals and pads the price axis out to ten 0.01 ticks — on a pair that moves 14 pips
       a day the candles end up occupying about 5% of the pane. Volume follows the feed's
       own decimals (gold's M5 volume is a fraction, which 0 decimals rounds away). */
    function setSeries(ser, clockTs) {
      view.inst = ser.inst;
      view.context = ser.context;
      view.bars = ser.bars;
      view.cursor = clockTs == null ? 0 : Math.max(0, O.idxAt(view.bars, clockTs));
      chart.setPrecision(view.inst.digits, D.volumeDigits(view.inst.symbol));
    }

    function setTimeframe(tfId) {
      var tf = D.timeframe(tfId);
      view.tf = tfId;
      view.tfSec = tf.seconds;
      view.unit = T.unitOf(tf);
    }

    /* The chart type; an unknown one is candles. Returns the type applied. */
    function applyChartType(type) {
      view.chartType = CHART_TYPES[type] ? type : "candles";
      chart.setChartType(view.chartType);
      return view.chartType;
    }

    var pane = {
      k: env.k || 0, el: el, host: host, chart: chart, view: view,
      setSeries: setSeries, setTimeframe: setTimeframe, render: render, step: step,
      series: series, applyCharted: applyCharted, applyChartType: applyChartType,
      applyTheme: function (palette) { chart.setTheme(palette); },
      applyTz: function (zone) { chart.setTimezone(zone); },
      applyVol: function (on) { chart.setVolume(on); },
      applyScale: function (mode) { chart.setScale(mode); },
      applyCandles: function (style) { chart.setCandleStyle(style); },
      mark: function (ts, value, text) { chart.mark(ts, value, text); },
      /* Draw these indicator overlays in place of the ones drawn before. */
      setIndicators: function (specs) { view.ind = specs || []; chart.setComputed(view.ind); },
      clearMarks: function () { chart.clearMarks(); },
      destroy: function () { chart.destroy(); },
    };
    return pane;
  }

  root.ReplayPane = { create: create };
})(this);
