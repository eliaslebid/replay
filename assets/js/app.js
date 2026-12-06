/* ==========================================================================
   SMC Replay — the replay engine.

   Everything runs in the browser: bars are static JSON, trades are priced
   locally, the journal lives in localStorage. There is no backend and no
   account, so nothing you do here leaves the machine.

   Pricing is deliberately pessimistic, mirroring the research backtester:
   you cross the spread on the way out, stops slip against you, and a bar
   that trades through both stop and target is booked as the stop. A replay
   tool that flatters you is worse than no replay tool.
   ========================================================================== */

(function () {
  "use strict";

  var D = window.ReplayData;
  var T = window.ReplayTransform;
  var F = window.ReplayFill;
  var K = window.ReplayCalendar;
  var $ = function (id) { return document.getElementById(id); };

  /* klinecharts 9.8.10 fits the price axis to every bar it holds, not to the
     visible window, so handing it the whole history squashes the candles into
     a few percent of the pane. Keep the charted series to a scroll-back window
     and trim it as replay advances; `S.display` still holds the full fold. */
  var CHART_BARS = 340;
  var CHART_SLACK = 160;

  var S = {
    inst: null, tf: null, tfSec: 300,
    unit: 300,     // the fold unit: seconds (UTC-anchored) or "D"|"W"|"M" (17:00 New York)
    chartType: "candles",
    ha: [],        // Heikin Ashi of `display`, kept only while chartType is "ha"
    context: [],   // M5 bars before the session start, for higher-timeframe context
    bars: [],      // M5 bars from the session start onward — the replay clock
    display: [],   // `bars` revealed so far, folded into the display timeframe
    cursor: 0,
    start: null,   // the date string of the session actually loaded (not the date input)
    timer: null,
    overlays: { zones: [], marks: [] },
    lines: {},     // order id -> [overlay ids] for live order lines
    draft: {},     // the ticket's preview lines: {entry, sl, tp: [ids]}
    lastZone: null,
    keepId: null,  // id of the re-armed (still empty) tool while keep-drawing is on
  };

  var O = window.ReplayOrders, St = window.ReplayStore, Co = window.ReplayCosts, P = window.ReplayPositions;
  var Dr = window.ReplayDrawings;
  var stack = Dr.createStack(200);
  var moving = {};          // overlay id -> drawing as it was when a drag started
  var DRAW_LABELS = { segment: "Trend line", rayLine: "Ray", horizontalStraightLine: "Horizontal line",
    fvgBox: "Zone", fibonacciLine: "Fibonacci", longPosition: "Long position", shortPosition: "Short position",
    rectBox: "Rectangle", verticalStraightLine: "Vertical line", textLabel: "Text", priceRange: "Price range",
    dateRange: "Date range", datePriceRange: "Date & price range" };
  var storage = (function () {
    try { return window.localStorage; } catch (e) { return { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} }; }
  })();
  var Se = window.ReplaySessions;
  var wanted = new URLSearchParams(location.search).get("s");
  var session = (wanted && St.load(storage, wanted)) || St.load(storage);
  if (wanted && session.id === wanted) Se.setCurrent(storage, wanted);
  $("sessLink").textContent = session.name;
  var lastState = null;
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  /* Optimistic concurrency: every save bumps the stored session's rev, so before writing, the
     workspace checks the record is still the one it loaded or last wrote. If another tab (the
     sessions page included) changed or deleted it, nothing is written and the workspace locks
     until a reload. Storage that keeps nothing (blocked) has nothing to guard. */
  var guarded = !!St.read(storage, St.PREFIX + session.id);
  var staleLocked = false;
  var LOCKED = ["next1", "next10", "prev1", "play", "jumpSel", "load", "random", "enter", "qBuy", "qSell"];
  function applyLock() { if (staleLocked) LOCKED.forEach(function (id) { $(id).disabled = true; }); }
  function checkStale() {
    if (staleLocked) return true;
    if (!guarded || !St.stale(storage, session)) return false;
    staleLocked = true;
    stopAuto();
    $("staleBanner").hidden = false;
    applyLock();
    return true;
  }
  window.addEventListener("storage", function (e) { if (e.key === null || e.key === St.PREFIX + session.id) checkStale(); });
  window.addEventListener("pageshow", function (e) { if (e.persisted) checkStale(); });
  var saveFailed = false;
  function save() {
    if (checkStale()) return;
    if (St.save(storage, session)) {
      saveFailed = false;
      // Armed only when the record can be read back: with site data blocked the stub
      // "saves" nothing, and an absent record must not read as "deleted in another tab".
      guarded = !!St.read(storage, St.PREFIX + session.id);
      return;
    }
    if (saveFailed) return;
    saveFailed = true;
    toast("Browser storage is full — export old sessions and delete them on the Sessions page.");
  }
  /* Every session symbol's bars: { inst, context, bars }. `bars` runs from the session
     start and is append-only, so the indices orders.js derives stay valid. S.inst,
     S.context and S.bars alias the charted symbol's entry. */
  var SER = Object.create(null);
  var epoch = 0;     // bumped whenever the session's series are replaced; stale awaits bail on it
  function barsMap() { var m = Object.create(null); Object.keys(SER).forEach(function (k) { m[k] = SER[k].bars; }); return m; }
  var PR = window.ReplayProp;
  function state() { return O.stateAt(session.book, barsMap(), session.clockTs); }
  /* The cost preset new orders on the charted symbol snapshot. */
  function costsName() {
    var by = session.prefs.costsBySymbol || {};
    return (S.inst && by[S.inst.symbol]) || session.prefs.costs;
  }
  function costsSnap() { return Co.snapshot(costsName(), session.prefs.custom); }

  /* --- small helpers ------------------------------------------------------ */
  function digits() { return S.inst ? S.inst.digits : 5; }
  function pip() { return S.inst ? S.inst.pip : 0.0001; }
  function fmt(p) { return Number(p).toFixed(digits()); }
  function kbar(b) {
    return { timestamp: b.time * 1000, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume };
  }
  function curBar() { return S.bars[S.cursor]; }
  function iso(ts) { return new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 16); }

  var toastTimer = null;
  function toast(msg) {
    var el = $("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 3200);
  }

  /* --- chart -------------------------------------------------------------- */
  klinecharts.registerOverlay({
    name: "sessionZone", totalStep: 3, lock: true,
    needDefaultPointFigure: false, needDefaultXAxisFigure: false, needDefaultYAxisFigure: false,
    createPointFigures: function (o) {
      if (o.coordinates.length < 2) return [];
      var x0 = Math.min(o.coordinates[0].x, o.coordinates[1].x);
      var x1 = Math.max(o.coordinates[0].x, o.coordinates[1].x);
      var color = o.overlay.extendData === 2 ? "rgba(80,140,220,.075)" : "rgba(217,164,65,.075)";
      return [{
        type: "rect",
        attrs: { x: x0, y: 0, width: Math.max(x1 - x0, 1), height: o.bounding.height },
        styles: { style: "fill", color: color }, ignoreEvent: true,
      }];
    },
  });
  klinecharts.registerOverlay({
    name: "fvgBox", totalStep: 3,
    createPointFigures: function (o) {
      if (o.coordinates.length < 2) return [];
      var a = o.coordinates[0], b = o.coordinates[1];
      return [{
        type: "rect",
        attrs: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) },
        styles: { style: "stroke_fill", color: "rgba(217,164,65,.13)", borderColor: "#d9a441", borderSize: 1 },
      }];
    },
  });

  function boxFigure(a, b, fill, border) {
    return { type: "rect",
      attrs: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y) },
      styles: { style: "stroke_fill", color: fill, borderColor: border, borderSize: 1 } };
  }
  function labelFigure(x, y, text) {
    return { type: "text", attrs: { x: x, y: y, text: text, align: "center", baseline: "bottom" },
      styles: { color: "#e8eaef", backgroundColor: "rgba(35,42,55,.9)", size: 11, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 },
      ignoreEvent: true };
  }
  function priceLabel(o) {
    var p = o.overlay.points;
    return Dr.priceRangeText(p[0].value, p[1].value, pip(), S.inst ? D.pipValue(S.inst, p[1].value) : 10);
  }
  /* A live point right of the last bar has only a dataIndex: resolve it the way it is saved.
     D1/W1/MN candles are not a fixed length, so there the bars are counted, not divided. */
  function dateLabel(o) {
    var p = Dr.serialize({ points: o.overlay.points }, chartRef()).points;
    var t0 = p[0].timestamp / 1000, t1 = p[1].timestamp / 1000;
    var n = typeof S.unit === "number" ? null
      : Dr.countCandles(S.display.map(function (b) { return b.time; }), t0, t1, S.tfSec);
    return Dr.dateRangeText(t0, t1, S.tfSec, n);
  }
  function rangeOverlay(name, label) {
    return {
      name: name, totalStep: 3,
      createPointFigures: function (o) {
        if (o.coordinates.length < 2) return [];
        var a = o.coordinates[0], b = o.coordinates[1];
        return [boxFigure(a, b, "rgba(80,140,220,.10)", "#508cdc"),
          labelFigure((a.x + b.x) / 2, Math.min(a.y, b.y) - 4, label(o))];
      },
    };
  }
  klinecharts.registerOverlay({
    name: "rectBox", totalStep: 3,
    createPointFigures: function (o) {
      if (o.coordinates.length < 2) return [];
      return [boxFigure(o.coordinates[0], o.coordinates[1], "rgba(152,160,173,.10)", "#98a0ad")];
    },
  });
  klinecharts.registerOverlay(rangeOverlay("priceRange", priceLabel));
  klinecharts.registerOverlay(rangeOverlay("dateRange", dateLabel));
  klinecharts.registerOverlay(rangeOverlay("datePriceRange", function (o) { return priceLabel(o) + " · " + dateLabel(o); }));
  klinecharts.registerOverlay({
    name: "textLabel", totalStep: 2,
    createPointFigures: function (o) {
      var c = o.coordinates[0];
      if (!c) return [];
      return [{ type: "text", attrs: { x: c.x, y: c.y, text: String(o.overlay.extendData || "Text"), align: "left", baseline: "middle" },
        styles: { color: "#14100a", backgroundColor: "#d9a441", size: 12, paddingLeft: 4, paddingRight: 4, paddingTop: 2, paddingBottom: 2 } }];
    },
  });


  /* --- long / short position tool ---------------------------------------------
     Three clicks: entry, stop, target. "Place order" prefills the ticket (never places). */
  /* Signed reward and risk: both must be positive for the stop to lose and the target to win. */
  function positionLevels(dir, p) {
    var sign = dir === "long" ? 1 : -1;
    var reward = sign * (p[2].value - p[0].value), risk = sign * (p[0].value - p[1].value);
    return { ok: reward > 0 && risk > 0, reward: reward, risk: risk };
  }
  function positionOverlay(dir) {
    var sign = dir === "long" ? 1 : -1;
    return {
      name: dir + "Position", totalStep: 4, needDefaultPointFigure: true,
      createPointFigures: function (o) {
        var c = o.coordinates;
        if (c.length < 2) return [];
        var x0 = c[0].x, x1 = Math.max(c[1].x, (c[2] || c[1]).x, x0 + 60);
        var pts = o.overlay.points, lv = pts[2] ? positionLevels(dir, pts) : null;
        var bad = lv && !lv.ok, grey = "rgba(152,160,173,.18)";
        var figs = [{ type: "rect", attrs: { x: x0, y: Math.min(c[0].y, c[1].y), width: x1 - x0, height: Math.abs(c[1].y - c[0].y) },
          styles: { style: "fill", color: bad ? grey : "rgba(224,104,122,.18)" } }];
        if (c[2]) figs.push({ type: "rect", attrs: { x: x0, y: Math.min(c[0].y, c[2].y), width: x1 - x0, height: Math.abs(c[2].y - c[0].y) },
          styles: { style: "fill", color: bad ? grey : "rgba(76,194,134,.18)" } });
        if (lv) {
          figs.push({ type: "text", attrs: { x: x0 + 4, y: c[0].y - 4,
            text: bad ? "invalid" : (sign > 0 ? "Long" : "Short") + " " + (lv.reward / lv.risk).toFixed(2) + "R" } });
        }
        return figs;
      },
      onDrawEnd: function (e) { showPlace(e.overlay); return false; },
      onSelected: function (e) { showPlace(e.overlay); return false; },
      onPressedMoveEnd: function (e) { showPlace(e.overlay); return false; },
    };
  }
  klinecharts.registerOverlay(positionOverlay("long"));
  klinecharts.registerOverlay(positionOverlay("short"));

  /* Pixel offset of the chart canvas inside .chartwrap (the menu and button live in the wrap). */
  function chartOffset() {
    var w = $("chart").parentNode.getBoundingClientRect(), c = $("chart").getBoundingClientRect();
    return { x: c.left - w.left, y: c.top - w.top };
  }
  function showPlace(ov) {
    var p = ov.points;
    if (!p || p.length < 3) return;
    var dir = ov.name === "longPosition" ? "long" : "short";
    if (!positionLevels(dir, p).ok) { $("posPlace").hidden = true; return; }
    var px = chart.convertToPixel([{ timestamp: p[0].timestamp, dataIndex: p[0].dataIndex, value: p[0].value }], { paneId: "candle_pane" })[0];
    if (!px || !isFinite(px.x) || !isFinite(px.y)) return;
    var off = chartOffset(), btn = $("posPlace");
    btn.style.left = (off.x + px.x) + "px";
    btn.style.top = Math.max(0, off.y + px.y - 28) + "px";
    btn.hidden = false;
    var lv = { dir: dir, entry: p[0].value, sl: p[1].value, tp: p[2].value };
    btn.onclick = function () {
      btn.hidden = true;
      ticket.setDraftFromLevels(lv);
    };
  }

  var chart = klinecharts.init("chart", { timezone: "UTC" });
  var PALETTES = {
    dark: { grid: "#181e28", axis: "#232a37", text: "#98a0ad", cross: "#3c4653", crossBg: "#232a37", crossText: "#e8eaef", bg: "#0b0e13" },
    light: { grid: "#e6e6df", axis: "#d4d4cc", text: "#4b5361", cross: "#9aa1ab", crossBg: "#d4d4cc", crossText: "#14171c", bg: "#f7f7f4" },
  };
  /* Colours only: candle.type and candle.area belong to applyChartType, so a theme switch keeps the chart type. */
  function chartStyles(theme) {
    var p = PALETTES[theme] || PALETTES.dark;
    return {
      grid: { horizontal: { color: p.grid }, vertical: { color: p.grid } },
      candle: {
        bar: { upColor: "#4cc286", downColor: "#e0687a", upBorderColor: "#4cc286", downBorderColor: "#e0687a",
          upWickColor: "#4cc286", downWickColor: "#e0687a" },
        priceMark: { high: { color: p.text }, low: { color: p.text } },
        tooltip: { showRule: "follow_cross", showType: "standard" },
      },
      xAxis: { axisLine: { color: p.axis }, tickText: { color: p.text }, tickLine: { color: p.axis } },
      yAxis: { axisLine: { color: p.axis }, tickText: { color: p.text }, tickLine: { color: p.axis } },
      crosshair: {
        horizontal: { line: { color: p.cross }, text: { color: p.crossText, backgroundColor: p.crossBg, borderColor: p.crossBg } },
        vertical: { line: { color: p.cross }, text: { color: p.crossText, backgroundColor: p.crossBg, borderColor: p.crossBg } },
      },
      overlay: {
        point: { color: "#d9a441", borderColor: "rgba(217,164,65,.35)" },
        line: { color: "#d9a441" },
        text: { color: "#14100a", backgroundColor: "#d9a441" },
      },
    };
  }
  chart.setStyles(chartStyles(session.prefs.theme));

  /* A D1/W1/MN candle's time is the 17:00 New York boundary that opens it, i.e. the
     evening before its first trading day; label it with the FX day (or month) it
     trades instead. Intraday keeps klinecharts' formatter and the display timezone. */
  var baseFormatDate = chart.getChartStore().getCustomApi().formatDate;
  chart.setCustomApi({
    formatDate: function (dateTimeFormat, timestamp, format, type) {
      var label = T.foldLabel(timestamp, S.unit, format);
      return label != null ? label : baseFormatDate(dateTimeFormat, timestamp, format, type);
    },
  });

  /* The chart overlay menu and Place-order button hold prices from one viewport/session;
     they are dropped whenever the chart is redrawn or the drawings go away. */
  function hideChartPopups() { $("posPlace").hidden = true; $("ctxmenu").hidden = true; }

  function clearOverlays(kinds) {
    kinds.forEach(function (kind) {
      S.overlays[kind].forEach(function (id) { chart.removeOverlay(id); });
      S.overlays[kind] = [];
    });
  }

  /* --- session shading ----------------------------------------------------- */
  /* Only meaningful on intraday timeframes; an H4 or D1 candle spans several
     sessions at once, so shading it would be a lie. */
  function shadingOn() { return S.tfSec <= 900; }

  function zoneAdd(bar) {
    if (!shadingOn() || !bar.session) { S.lastZone = null; return; }
    var ts = bar.time * 1000;
    if (S.lastZone && S.lastZone.session === bar.session) {
      chart.overrideOverlay({
        id: S.lastZone.id,
        points: [
          { timestamp: S.lastZone.start, value: bar.close },
          { timestamp: ts, value: bar.close },
        ],
      });
      return;
    }
    var id = chart.createOverlay({
      name: "sessionZone", lock: true, extendData: bar.session,
      points: [{ timestamp: ts, value: bar.close }, { timestamp: ts, value: bar.close }],
    });
    if (id) {
      S.lastZone = { id: id, session: bar.session, start: ts };
      S.overlays.zones.push(id);
    }
  }

  /* --- rendering ----------------------------------------------------------- */

  /* Fold one freshly revealed M5 bar into the display series, either opening a
     new higher-timeframe candle or extending the one still forming. */
  function foldInto(list, bar) {
    var key = T.bucketStart(bar.time, S.unit);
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

  /* The tail of `S.display` that the chart is actually holding. */
  function charted() {
    return series().slice(-CHART_BARS);
  }

  function applyCharted() {
    var slice = charted();
    chart.applyNewData(slice.map(kbar));
    clearOverlays(["zones"]);
    S.lastZone = null;
    if (shadingOn()) slice.forEach(zoneAdd);
    // Points beyond the bars are mounted by index, and the indices just moved.
    if (S.inst) mountAll();
    return slice;
  }

  function render() {
    hideChartPopups();
    var revealed = S.context.concat(S.bars.slice(0, S.cursor + 1));
    S.display = D.aggregate(revealed, S.unit).map(function (b) {
      return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, session: b.session, volume: b.volume };
    });
    S.ha = S.chartType === "ha" ? T.heikinAshi(S.display) : [];
    applyCharted();
    removeBracket();
    S.linesSig = null;
    refresh();
    if (ticket) ticket.refresh();
  }

  /* --- draft bracket (the ticket) -------------------------------------------- */
  function removeBracket() {
    ["entry", "sl"].forEach(function (k) {
      if (S.draft[k]) chart.removeOverlay(S.draft[k]);
    });
    (S.draft.tp || []).forEach(function (id) { if (id) chart.removeOverlay(id); });
    S.draft = {};
    S.draftSig = null;
  }

  function priceLineDraft(v, color) {
    return chart.createOverlay({
      name: "priceLine", lock: true,
      points: [{ timestamp: curBar().time * 1000, value: v }],
      styles: { line: { color: color, style: "dotted" }, text: { backgroundColor: color, color: "#0b0e13" } },
    });
  }

  /* The ticket's preview lines. Rebuilt only when a level or the bar changed, so
     a click on the ticket never races a redraw. */
  function drawDraft(o) {
    if (!o || !curBar()) { if (S.draftSig) removeBracket(); return; }
    var sig = [curBar().time, o.entry, o.sl].concat(o.targets.map(function (t) { return t.price; })).join(":");
    if (sig === S.draftSig) return;
    removeBracket();
    S.draftSig = sig;
    S.draft.entry = priceLineDraft(o.entry, "#8a93a3");
    S.draft.sl = priceLineDraft(o.sl, "#e0687a");
    S.draft.tp = o.targets.map(function (t) { return priceLineDraft(t.price, "#4cc286"); });
  }

  function mark(ts, value, text) {
    var id = chart.createOverlay({
      name: "simpleAnnotation", lock: true,
      points: [{ timestamp: T.bucketStart(ts, S.unit) * 1000, value: value }],
      extendData: text,
    });
    if (id) S.overlays.marks.push(id);
  }

  /* --- order book ------------------------------------------------------------- */
  function place(o) {
    var b = curBar();
    if (!b || checkStale()) return null;
    if (session.status === "failed") { toast("This session failed its prop rules — ordering is off."); return null; }
    o.placedTs = b.time;
    o.symbol = S.inst.symbol;
    o.pip = pip();
    o.pipValue = D.pipValue(S.inst, o.entry);
    o.digits = digits();
    o.costs = o.costs || costsSnap();
    // The killzone the order was placed in, unless the ticket supplied one.
    if (!o.session) o.session = ({ 1: "LO", 2: "NY" })[b.session] || null;
    if (o.type === "market") o.entry = b.close;
    var id = O.add(session.book, o);
    refresh();
    return id;
  }

  function act(id, kind, value) {
    if (checkStale()) return;
    var st = state(), row = null;
    st.open.concat(st.pending).forEach(function (x) { if (x.order.id === id) row = x; });
    if (!row) return;
    if (lagging(row)) return;
    var b = row.bars[row.cursor];   // the order's own symbol at the clock
    if (kind === "close") {
      if (value === "half") value = F.round2(row.res.remainingLots / 2) || "all";
    } else if (kind !== "cancel") {
      var err = O.checkAction(row.order, row.res, b.close, kind, value);
      if (err) return reject(err);
      if (kind === "be") { kind = "sl"; value = row.res.rawFill; }
    }
    O.act(session.book, id, b.time, kind, value);
    refresh();
  }
  /* A row whose series has not loaded up to the clock yet (the other symbols are extended
     in the background) would stamp a stale bar: refuse, and load the missing months.
     A symbol in a market break (its next bar already loaded) stays actionable. */
  function lagging(row) {
    var sym = row.order.symbol, last = row.bars[row.bars.length - 1];
    if (!O.lagging(row.bars, row.cursor, session.clockTs)) return false;
    if (!D.nextMonth(sym, iso(last.time).slice(0, 7))) return false;
    toast("Still loading " + sym + " bars — try again in a moment.");
    if (SER[sym]) safeExtend(SER[sym], session.clockTs).then(function () { refresh(); });
    return true;
  }
  /* A refused edit: say why and snap any dragged line back to its level. */
  function reject(msg) {
    toast(msg);
    S.linesSig = null;
    refresh();
  }

  var Sh = window.ReplayShots;
  /* The chart as it stands when the trade is booked. Only when the trade's own symbol is
     the one on screen; otherwise the picture would be of another instrument. */
  function snapshot(row) {
    if (!S.inst || row.symbol !== S.inst.symbol) return;
    var url;
    try { url = chart.getConvertPictureUrl(true, "png", (PALETTES[session.prefs.theme] || PALETTES.dark).bg); }
    catch (e) { return; }
    Sh.shrink(url).then(function (blob) { return Sh.put(Sh.key(session.id, row), blob); }).catch(function () {});
  }

  /* Book every newly closed order into the journal (once). refresh() does this on every
     redraw; a prop session also does it bar by bar, so the balance is current at each bar. */
  function bookClosed(st) {
    st.closed.forEach(function (x) {
      if (session.booked[x.order.id]) return;
      session.booked[x.order.id] = true;
      var row = O.journalRow(x.order, x.res, x.bars);
      session.journal.push(row);
      if (x.order.symbol === S.inst.symbol) {
        mark(x.bars[x.res.exitIdx].time, x.res.exitLevel, (x.res.r >= 0 ? "+" : "") + x.res.r.toFixed(1) + "R");
      }
      snapshot(row);   // after the exit label is drawn, so the picture carries it
      stopAuto();
    });
  }

  /* One clock step of the prop rules; `prevTs` is the clock before the step. True when
     this step latched a status (a session that already had one stays false). */
  function propStep(prevTs) {
    if (!session.prop || session.status) return false;
    if (!session.propState) {
      session.propState = PR.create({ initial: session.startBalance, dailyLossPct: session.prop.dailyLossPct,
        maxLossPct: session.prop.maxLossPct, targetPct: session.prop.targetPct });
    }
    var st = state();
    bookClosed(st);
    var bal = balanceOf(st), eq = bal + st.floating;
    var out = PR.onBar(session.propState, { ts: session.clockTs, balance: bal, equity: eq,
      equityLow: Math.min(eq, bal + O.floatingLow(st, prevTs)) });
    if (!out.status) return false;
    session.status = PR.failed(out.status) ? "failed" : "passed";
    session.statusReason = PR.reason(out.status);
    stopAuto();
    return true;
  }
  function renderProp() {
    var on = !!session.prop, ps = session.propState, failed = session.status === "failed";
    $("propBox").hidden = !on;
    $("propBanner").hidden = !session.status;
    $("propBanner").className = "banner " + (failed ? "bad" : "good");
    $("propBanner").textContent = !session.status ? "" :
      PR.label(ps && ps.status) || (failed ? "Failed — " + session.statusReason : "Passed — profit target reached");
    ["enter", "qBuy", "qSell"].forEach(function (id) { if (failed) $(id).disabled = true; });
    if (!on) return;
    var c0 = session.startBalance;
    var money = function (v) { return "$" + v.toLocaleString("en-US", { maximumFractionDigits: 2 }); };
    $("propDailyFloor").textContent = money(ps ? ps.dailyFloor : c0 - session.prop.dailyLossPct * c0);
    $("propMaxFloor").textContent = money(c0 * (1 - session.prop.maxLossPct));
    $("propTargetAt").textContent = session.prop.targetPct > 0 ? money(c0 * (1 + session.prop.targetPct)) : "none";
  }

  /* The single redraw entry point: recompute the book at the cursor, book any
     newly closed order into the journal, then redraw lines, panel, account. */
  function refresh() {
    if (!S.inst || !curBar()) return;
    lastState = state();
    bookClosed(lastState);
    drawOrderLines(lastState);
    P.render($("positions"), lastState, {
      fmt: function (p, o) {
        var d = o && typeof o.digits === "number" && o.digits >= 0 && o.digits <= 10 ? o.digits : digits();
        return Number(p).toFixed(d);
      }, iso: iso,
      onAction: act, onGoClosed: function (id) { goClosed(id); },
    });
    renderAccount(lastState);
    renderJournal();
    $("startBal").disabled = session.book.orders.length > 0 || !!(session.prop && session.propState);
    renderProp();
    session.symbol = S.inst.symbol;
    session.tf = S.tf;
    session.start = S.start;
    save();
    renderWatch();
    $("prev1").disabled = !canBack();
    $("prev1").title = canBack() ? "Step back (⇧←)" : session.prop ? "Step back is off in a session with prop rules" :
      "Step back is only available while flat, and never before your last order";
    applyLock();
  }

  function renderAccount(st) {
    var bal = balanceOf(st);
    var eq = bal + st.floating;
    var hide = session.prefs.hideBal;
    $("acct").querySelector(".bal").textContent = hide ? "$••••" :
      "$" + bal.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    $("acct").querySelector(".eq").textContent = hide || !st.open.length ? "" :
      " · open " + (st.floating >= 0 ? "+" : "−") + "$" + Math.abs(st.floating).toFixed(2);
    $("acct").title = hide ? "" : "equity $" + eq.toFixed(2);
  }

  /* Live lines for every open or pending order; the ticket's draft bracket is separate. */
  /* The lines are only rebuilt when a level actually changed: recreating them on
     every bar would drop a line mid-drag. Never touch them while one is held. */
  var dragging = false;
  function endDrag() { setTimeout(function () { dragging = false; }, 0); }
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);

  function lineSpecs(st) {
    var specs = [];
    st.open.concat(st.pending).forEach(function (x) {
      if (x.order.symbol !== S.inst.symbol) return;   // only the charted symbol has lines
      var o = x.order, r = x.res, live = r.status === "open";
      specs.push({ id: o.id, key: "entry", value: live ? r.fillPrice : o.entry, color: live ? "#d9a441" : "#8a93a3", draggable: !live });
      specs.push({ id: o.id, key: "sl", value: r.sl, color: "#e0687a", draggable: true });
      r.targets.forEach(function (t, k) { specs.push({ id: o.id, key: "tp" + k, value: t.price, color: "#4cc286", draggable: true }); });
    });
    return specs;
  }

  function drawOrderLines(st) {
    if (dragging) return;
    var specs = lineSpecs(st);
    var sig = specs.map(function (c) { return [c.id, c.key, c.value, c.draggable].join(":"); }).join("|");
    if (sig === S.linesSig) return;
    S.linesSig = sig;
    Object.keys(S.lines).forEach(function (k) { S.lines[k].forEach(function (id) { chart.removeOverlay(id); }); });
    S.lines = {};
    specs.forEach(function (c) {
      var ov = liveLine(c.id, c.key, c.value, c.color, c.draggable);
      if (ov) (S.lines[c.id] = S.lines[c.id] || []).push(ov);
    });
  }

  function liveLine(id, key, value, color, draggable) {
    var b = curBar();
    return chart.createOverlay({
      name: "priceLine", lock: !draggable,
      points: [{ timestamp: b.time * 1000, value: value }],
      styles: { line: { color: color, style: draggable ? "dashed" : "solid" }, text: { backgroundColor: color, color: "#0b0e13" } },
      onPressedMoveStart: function () { dragging = true; return false; },
      onPressedMoveEnd: function (e) { dragging = false; onLineDrag(id, key, e.overlay.points[0].value); return false; },
    });
  }

  function onLineDrag(id, key, v) {
    if (checkStale()) return reject("This session was changed in another tab — reload to continue.");
    var o = O.get(session.book, id);
    var r = lastState.open.concat(lastState.pending).filter(function (x) {
      return x.order.id === id && x.order.symbol === S.inst.symbol;
    })[0];
    if (!r) return;
    var kind = key === "sl" ? "sl" : key.indexOf("tp") === 0 ? "targets" : key;
    var value = v;
    if (kind === "targets") {
      var k = parseInt(key.slice(2), 10);
      value = r.res.targets.map(function (t, j) { return { price: j === k ? v : t.price, pct: t.pct }; });
    }
    if (kind === "entry" && r.res.status !== "pending") return reject("A filled entry cannot move.");
    // Moving an entry cancels the order and places a new one, which a failed session refuses: keep the order.
    if (kind === "entry" && session.status === "failed") return reject("This session failed its prop rules — ordering is off.");
    var err = O.checkAction(o, r.res, curBar().close, kind, value);
    if (err) return reject(err);
    if (kind === "entry") {
      // Moving a resting entry = cancel + re-place at the new level, same brackets and costs.
      O.act(session.book, id, curBar().time, "cancel", null);
      place({ dir: o.dir, type: F.orderType(o.dir, v, curBar().close, pip()) === "limit" ? "limit" : "stop",
        entry: v, sl: r.res.sl, targets: r.res.targets, lots: o.lots, be: o.be, costs: o.costs,
        tags: o.tags, model: o.model, session: o.session, checks: o.checks, strategyId: o.strategyId });
      return;
    }
    O.act(session.book, id, curBar().time, kind, value);
    refresh();
  }

  /* --- data loading --------------------------------------------------------- */
  function monthOf(dateStr) { return dateStr.slice(0, 7); }

  /* Point the symbol and date inputs back at the session on screen. */
  function restoreInputs() {
    if (!S.inst) return;
    $("symbol").value = S.inst.symbol;
    $("start").value = S.start;
    $("start").min = S.inst.start;
    $("start").max = S.inst.end;
  }

  /* One symbol's bars for a session that starts on `dateStr`, covering `untilTs` (a
     resumed clock) when given. Throws with a message fit for a toast. */
  async function loadSeries(symbol, dateStr, untilTs) {
    var bad = validSymbol(symbol, dateStr);
    if (bad) throw new Error(bad);
    var inst = D.instrument(symbol);
    var all = await D.loadWindow(symbol, monthOf(dateStr), 2, 2);
    var startTs = Date.parse(dateStr + "T00:00:00Z") / 1000, from = -1;
    for (var i = 0; i < all.length; i++) if (all[i].time >= startTs) { from = i; break; }
    if (from < 0) throw new Error("No " + symbol + " bars on or after " + dateStr + ".");
    // Everything before the start date is context the trader is allowed to see;
    // that is ~2 months of M5, which is also ~40 daily candles on the D1 view.
    var ser = { inst: inst, context: all.slice(0, from), bars: all.slice(from) };
    await extendSeries(ser, untilTs);
    return ser;
  }
  /* Append months until `ts` is covered with two days to spare. Append-only. ensureAhead
     may grow the same (charted) array meanwhile, so the end is re-read after each await. */
  async function extendSeries(ser, ts) {
    for (var k = 0; k < 36; k++) {
      var bars = ser.bars, last = bars[bars.length - 1].time;
      if (ts == null || last >= ts + 2 * 86400) return true;
      var nm = D.nextMonth(ser.inst.symbol, iso(last).slice(0, 7));
      if (!nm) return false;
      var more = await D.loadChunk(ser.inst.symbol, nm);
      var end = bars[bars.length - 1].time, added = 0;
      more.forEach(function (b) { if (b.time > end) { bars.push(b); added += 1; } });
      if (!added && end === last) return false;
    }
    return false;
  }
  /* extendSeries for the awaits that must not reject: a failed month is reported and
     the session carries on with the bars it has. */
  function safeExtend(ser, ts) {
    return extendSeries(ser, ts).catch(function (err) {
      if (S.inst) $("veil").hidden = true;
      toast("Could not load more " + ser.inst.symbol + " bars: " + (err && err.message ? err.message : err));
      return false;
    });
  }
  function extendOthers(ts) {
    return Promise.all(Object.keys(SER).map(function (k) {
      return extendSeries(SER[k], ts).catch(function () { return false; });
    }));
  }
  function validSymbol(sym, dateStr) {
    var inst = D.instrument(sym);
    if (!inst) return "Unknown instrument " + sym + ".";
    var month = monthOf(dateStr);
    if (inst.months.indexOf(month) === -1) {
      return "No " + sym + " data for " + month + ". Coverage is " + inst.start + " to " + inst.end + ".";
    }
    return null;
  }

  /* The prop guard's daily anchor and balance history cannot be replayed honestly, so once a
     session with prop rules has taken its first step its date, clock and balance are fixed. */
  function propStarted() { return !!(session.prop && session.propState); }
  var NO_PROP_RESTART = "A prop session cannot be restarted — create a new session for another date.";
  /* Open the session on `dateStr` with `chartSym` charted. `restart` (a new date, Load or
     Random) drops the book; otherwise the saved clock resumes. `at` is a share link's bar
     index into the charted symbol. Returns false, leaving the screen as it was, on refusal
     or failure. */
  async function openSession(dateStr, chartSym, at, restart) {
    if (checkStale()) { restoreInputs(); return false; }
    if (restart && propStarted()) {
      toast(NO_PROP_RESTART);
      restoreInputs();
      return false;
    }
    if (restart) {
      var live = state();
      if (live.open.length || live.pending.length) {
        toast("Close or cancel open orders before loading another date.");
        restoreInputs();
        return false;
      }
    }
    var bad = validSymbol(chartSym, dateStr);
    if (bad) { toast(bad); restoreInputs(); return false; }

    stopAuto();
    // Drop the shown drawings, their history and any armed tool before waiting, so
    // nothing done while the bars load can land in either symbol's list.
    unmountAll();
    stack.clear();
    moving = {};
    disarmTool();
    $("veil").hidden = false;
    $("veil").textContent = "loading " + chartSym + "…";
    var my = ++epoch;

    var syms = (session.symbols || []).slice();
    if (syms.indexOf(chartSym) === -1) syms.push(chartSym);
    // A 0.4.0/0.5.0 session's indices belong to its saved symbol: that series must be loaded.
    var legacySym = !restart && session.clockTs == null && session.symbol && D.instrument(session.symbol) ? session.symbol : null;
    if (legacySym && syms.indexOf(legacySym) === -1) syms.push(legacySym);
    var until = restart ? null : session.clockTs;
    var results = await Promise.all(syms.map(function (sym) {
      return loadSeries(sym, dateStr, until).then(function (ser) { return { ser: ser }; },
        function (err) { return { err: err }; });
    }));
    if (my !== epoch) return false;

    var loaded = {}, kept = [], dropped = [], fatal = null;
    syms.forEach(function (sym, k) {
      var res = results[k];
      if (!res.err) { loaded[sym] = res.ser; kept.push(sym); return; }
      var used = !restart && session.book.orders.some(function (o) { return o.symbol === sym; });
      if (sym === chartSym || used) { if (!fatal) fatal = res.err; }
      else dropped.push(sym);
    });
    if (fatal) {
      if (S.inst) $("veil").hidden = true;
      else $("veil").textContent = "could not load bars";
      toast(fatal.message);
      restoreInputs();
      if (S.inst) mountAll();
      return false;
    }
    if (dropped.length) toast("Removed " + dropped.join(", ") + " from this session: " + results[syms.indexOf(dropped[0])].err.message);

    // A session saved by 0.4.0/0.5.0: its cursor and orders are bar indices into the series
    // of the symbol it was saved on (session.symbol, not necessarily the one charted now).
    // Load the months they reach before anything else changes; if they do not all load,
    // converting would clamp the rest to the last loaded bar and save those wrong times
    // for good, so the open is abandoned and the stored session stays as it was.
    var legacy = null;
    if (!restart && session.clockTs == null) {
      legacy = loaded[legacySym] || loaded[chartSym];
      var need = session.cursor || 0;
      session.book.orders.forEach(function (o) {
        if (o.placedIdx != null) need = Math.max(need, o.placedIdx);
        (o.actions || []).forEach(function (a) { if (a.idx != null) need = Math.max(need, a.idx); });
      });
      while (need > legacy.bars.length - 1) {
        if (!(await safeExtend(legacy, legacy.bars[legacy.bars.length - 1].time))) break;
        if (my !== epoch) return false;
      }
      if (need > legacy.bars.length - 1) {
        if (S.inst) $("veil").hidden = true;
        else $("veil").textContent = "could not load bars";
        toast("Could not load the bars this session needs — it was left unchanged. Reload to try again.");
        restoreInputs();
        if (S.inst) mountAll();
        return false;
      }
    }

    SER = loaded;
    session.symbols = kept;
    S.inst = SER[chartSym].inst;
    S.context = SER[chartSym].context;
    S.bars = SER[chartSym].bars;
    /* Without this the chart assumes two decimals and pads the price axis out
       to ten 0.01 ticks — on a pair that moves 14 pips a day the candles end up
       occupying about 5% of the pane. Precision is per instrument: 5 for the
       FX majors, 3 for USDJPY and gold. Volume follows the feed's own decimals
       (gold's M5 volume is a fraction, which 0 decimals rounds away). */
    chart.setPriceVolumePrecision(S.inst.digits, D.volumeDigits(S.inst.symbol));
    var given = at != null && isFinite(at);

    if (restart) {
      var seq = session.book.seq;
      session.book = O.create(); session.book.seq = seq; session.booked = {};
      session.propState = null;
      delete session.cursor;   // a 0.5.0 cursor belongs to the dropped book
      var want = given ? at : 60;
      // A share link's at= can sit past the initial window: load the months it needs first.
      while (want > S.bars.length - 1) {
        if (!(await safeExtend(SER[chartSym], S.bars[S.bars.length - 1].time))) break;
        if (my !== epoch) return false;
      }
      session.clockTs = S.bars[Math.min(want, S.bars.length - 1)].time;
      await extendOthers(session.clockTs);
    } else {
      if (session.clockTs == null) {
        // Convert the indices once; their bars were loaded above.
        var lb = legacy.bars;
        O.migrate(session.book, lb);
        session.clockTs = lb[Math.min(session.cursor != null ? session.cursor : 60, lb.length - 1)].time;
        delete session.cursor;
        await extendOthers(session.clockTs);
      }
      // With prop rules the clock only moves through next(), which runs the guard on every bar:
      // a link's ?at= is ignored in both directions.
      if (given && !session.prop) {
        // Time is forward-only: never rewind past an order the book already placed or
        // closed (a lower ?at= is ignored), and not at all while one is live.
        while (at > S.bars.length - 1) {
          if (!(await safeExtend(SER[chartSym], S.bars[S.bars.length - 1].time))) break;
          if (my !== epoch) return false;
        }
        var target = S.bars[Math.min(at, S.bars.length - 1)].time;
        var now = state();
        var floor = now.open.length || now.pending.length ? Math.max(now.floorTs, session.clockTs) : now.floorTs;
        session.clockTs = Math.max(target, floor);
        await extendOthers(session.clockTs);
      }
    }
    if (my !== epoch) return false;

    S.cursor = Math.max(0, O.idxAt(S.bars, session.clockTs));
    S.start = session.start = dateStr;
    session.symbol = chartSym;
    lastState = null;
    dragging = false;
    Object.keys(S.lines).forEach(function (k) { S.lines[k].forEach(function (id) { chart.removeOverlay(id); }); });
    S.lines = {};
    S.linesSig = null;

    clearOverlays(["zones", "marks"]);
    unmountAll();
    stack.clear();
    removeBracket();
    S.shown = null;
    restoreInputs();
    syncCostSel();
    render();   // mounts this symbol's drawings (applyCharted)

    ["next1", "next10", "play", "enter", "qBuy", "qSell"].forEach(function (id) { $(id).disabled = false; });
    renderProp();
    applyLock();
    $("veil").hidden = true;

    ticket.resetDefaults();
    tick();
    applyVol();
    renderWatch();
    return true;
  }

  /* Chart another symbol of the session (adding it when new). The clock, the book and
     every other series stay as they are. */
  async function chartSymbol(sym) {
    if (S.inst && sym === S.inst.symbol) return;
    if (loading()) { restoreInputs(); return; }   // a session or another symbol is still loading
    if (!SER[sym]) {
      var bad = validSymbol(sym, S.start);
      if (bad) { toast(bad); restoreInputs(); return; }
      var my = epoch;
      stopAuto();   // the clock must not run on while the new symbol loads
      $("veil").hidden = false;
      $("veil").textContent = "loading " + sym + "…";
      var ser;
      try { ser = await loadSeries(sym, S.start, session.clockTs); }
      catch (err) { if (my === epoch) { $("veil").hidden = true; toast(err.message); restoreInputs(); } return; }
      if (my !== epoch) return;
      if (!SER[sym]) SER[sym] = ser;
      if (session.symbols.indexOf(sym) === -1) session.symbols.push(sym);
      $("veil").hidden = true;
      if (S.inst && sym === S.inst.symbol) return;
    }
    stopAuto(); unmountAll(); stack.clear(); moving = {}; disarmTool(); removeBracket();
    Object.keys(S.lines).forEach(function (k) { S.lines[k].forEach(function (id) { chart.removeOverlay(id); }); });
    S.lines = {}; S.linesSig = null; dragging = false;
    clearOverlays(["zones", "marks"]);
    S.inst = SER[sym].inst; S.context = SER[sym].context; S.bars = SER[sym].bars;
    S.cursor = Math.max(0, O.idxAt(S.bars, session.clockTs));
    chart.setPriceVolumePrecision(S.inst.digits, D.volumeDigits(S.inst.symbol));
    session.symbol = sym;
    restoreInputs();
    syncCostSel();
    S.shown = null;
    render();
    ticket.resetDefaults(); tick(); applyVol(); renderWatch();
  }
  function removeSymbol(sym) {
    if (S.inst && sym === S.inst.symbol) return toast("Chart another symbol first.");
    if (session.book.orders.some(function (o) { return o.symbol === sym; })) return toast(sym + " still has orders in this session.");
    delete SER[sym];
    session.symbols = session.symbols.filter(function (s) { return s !== sym; });
    save(); renderWatch();
  }
  function cycleSymbol(step) {
    if (!S.inst || loading()) return;
    var list = session.symbols, k = list.indexOf(S.inst.symbol);
    if (list.length > 1) chartSymbol(list[(k + step + list.length) % list.length]);
  }

  /* --- watchlist --------------------------------------------------------------- */
  /* The rows are rebuilt only when the symbols, the charted one or the order counts
     change; each bar only rewrites the prices, so a click never lands on a replaced row. */
  function renderWatch() {
    var count = Object.create(null);
    if (lastState) {
      lastState.open.forEach(function (x) { var c = count[x.order.symbol] = count[x.order.symbol] || { o: 0, p: 0 }; c.o += 1; });
      lastState.pending.forEach(function (x) { var c = count[x.order.symbol] = count[x.order.symbol] || { o: 0, p: 0 }; c.p += 1; });
    }
    var syms = session.symbols || [];
    var html = syms.map(function (sym) {
      var c = count[sym], n = [];
      if (c && c.o) n.push(c.o + " open");
      if (c && c.p) n.push(c.p + " pending");
      var cur = S.inst && S.inst.symbol === sym;
      return "<li data-sym='" + esc(sym) + "'><button class='wsym'" + (cur ? " aria-current='true'" : "") + ">" + esc(sym) +
        "</button><span class='wpx'></span><span class='wn'>" + n.join(" · ") + "</span>" +
        "<button data-act='rm' aria-label='Remove " + esc(sym) + "' title='Remove " + esc(sym) + "'>×</button></li>";
    }).join("");
    var el = $("watch");
    if (el._html !== html) { el._html = html; el.innerHTML = html; }
    el.querySelectorAll("li[data-sym]").forEach(function (li) {
      var ser = SER[li.dataset.sym], i = ser && session.clockTs != null ? O.idxAt(ser.bars, session.clockTs) : -1;
      li.querySelector(".wpx").textContent = i >= 0 ? Number(ser.bars[i].close).toFixed(ser.inst.digits) : "—";
    });
  }
  $("watch").addEventListener("click", function (e) {
    var li = e.target.closest("li[data-sym]");
    if (!li || loading()) return;
    if (e.target.closest("[data-act=rm]")) removeSymbol(li.dataset.sym);
    else if (e.target.closest(".wsym")) chartSymbol(li.dataset.sym);
  });

  /* --- sizing --------------------------------------------------------------- */

  /* A fixed pip default cannot serve six instruments: six pips is a sane
     EURUSD stop, a 60-cent stop on gold and six ticks on USDJPY. Size the
     default off recent M5 range instead, which lands back on ~6 pips for
     EURUSD and scales itself everywhere else. */
  function defaultStopPips() {
    var want = 96, sum = 0, count = 0;
    for (var i = S.cursor; i >= 0 && count < want; i--) {
      var b = S.bars[i];
      if (!b) break;
      sum += b.high - b.low;
      count++;
    }
    for (var j = S.context.length - 1; j >= 0 && count < want; j--) {
      sum += S.context[j].high - S.context[j].low;
      count++;
    }
    if (!count) return 6;
    return Math.max(2, Math.round((sum / count / pip()) * 3));
  }

  /* --- replay control -------------------------------------------------------- */
  /* With prop rules every symbol holding an open or pending order must have its bars up to
     `ts`: a lagging series would be marked at a stale bar, and once it loaded the floor check
     would skip the bars in between. Stop, say so, and load them. True when holding. */
  function holdForLag(ts) {
    var st = state(), lag = null;
    st.open.concat(st.pending).forEach(function (x) {
      var sym = x.order.symbol, last = x.bars[x.bars.length - 1];
      if (lag || !O.lagging(x.bars, O.idxAt(x.bars, ts), ts)) return;
      if (D.nextMonth(sym, iso(last.time).slice(0, 7))) lag = sym;   // the end of the data is not lag
    });
    if (!lag) return false;
    stopAuto();
    toast("Still loading " + lag + " bars — try again in a moment.");
    if (SER[lag]) safeExtend(SER[lag], ts).then(function () { refresh(); });
    return true;
  }
  function next(n) {
    if (checkStale()) return;
    hideChartPopups();
    ensureAhead(S.cursor + n, n); // fire and forget; no-op unless near the loaded end
    extendOthers(session.clockTs + (n + 1) * 300);   // fire and forget: the other symbols keep up with the clock
    for (var k = 0; k < n; k++) {
      if (S.cursor >= S.bars.length - 1) { stopAuto(); break; }
      if (session.prop && holdForLag(S.bars[S.cursor + 1].time)) break;
      S.cursor++;
      var b = curBar();
      var prevTs = session.clockTs;
      if (b.time > session.clockTs) session.clockTs = b.time;
      var folded = foldInto(S.display, b);
      var shown = folded.bar;
      if (S.chartType === "ha") {
        var len = S.ha.length;   // not `n`: that is next()'s step-count parameter
        if (folded.isNew) S.ha.push(T.haStep(len ? S.ha[len - 1] : null, folded.bar));
        else S.ha[len - 1] = T.haStep(len > 1 ? S.ha[len - 2] : null, folded.bar);
        shown = S.ha[S.ha.length - 1];
      }
      // Let the charted window drift past the cap, then trim in one go, so we
      // are not re-applying the whole series on every single bar.
      if (folded.isNew && chart.getDataList().length >= CHART_BARS + CHART_SLACK) {
        applyCharted();
      } else {
        chart.updateData(kbar(shown));
        if (shadingOn()) zoneAdd(folded.bar);
      }
      if (propStep(prevTs)) break;
    }
    syncShown();
    refresh();
    ticket.refresh();
    tick();
  }

  /* --- step size, step back, jumps, go-to-closed ------------------------------ */
  /* "step: chart TF" on D1/W1/MN moves candle to candle: those are not a fixed
     number of M5 bars (a week is ~1440, not 2016), so the bars are counted. */
  function foldSync() { return $("stepSel").value === "sync" && typeof S.unit !== "number"; }
  function stepBars() { return $("stepSel").value === "sync" ? Math.max(1, Math.round(S.tfSec / 300)) : 1; }
  function backBars() { return foldSync() ? (curBar() ? T.foldStep(S.bars, S.cursor, S.unit, -1) : 0) : stepBars(); }
  async function stepFwd() {
    if (!foldSync()) { next(stepBars()); return; }
    var bars = S.bars;
    var n = T.foldStep(bars, S.cursor, S.unit, 1);
    for (var tries = 0; n < 0 && tries < 3; tries++) {
      var more = await ensureAhead(bars.length + 1);
      if (S.bars !== bars) return;
      if (!more) break;
      n = T.foldStep(bars, S.cursor, S.unit, 1);
    }
    next(n > 0 ? n : Math.max(1, S.bars.length - 1 - S.cursor));   // no next candle: run to the end of the data
  }

  /* The prop guard cannot be rewound honestly (an earlier day's daily anchor is gone), so a
     session with prop rules never steps back. */
  function canBack() {
    if (session.prop) return false;
    var n = backBars();
    return !!lastState && n > 0 && S.cursor - n >= 0 && O.canStepBack(lastState, S.bars[S.cursor - n].time);
  }
  function stepBack() {
    if (checkStale()) return;
    if (!canBack()) {
      toast(session.prop ? "Step back is off in a session with prop rules." : lastState && (lastState.open.length || lastState.pending.length)
        ? "Step back is off while an order is open or pending."
        : backBars() > 0 ? "You can't rewind past your last order \u2014 those bars are already traded."
        : "There is no earlier candle in this session.");
      return;
    }
    S.cursor -= backBars();
    session.clockTs = curBar().time;
    render();
    tick();
  }
  // Load the next month when `idx` is within two trading days (plus two steps of
  // `n` bars) of the charted series' loaded end. Append-only: the indices orders.js
  // derives from stored times must stay valid. A Load/Random (or a symbol switch)
  // while the chunk is in flight swaps S.bars, so the stale chunk is dropped.
  async function ensureAhead(idx, n) {
    var margin = 2 * 288 + 2 * (n || 0);
    if (idx + margin < S.bars.length) return true;
    var bars = S.bars, sym = S.inst.symbol, my = epoch;
    var lastMonth = iso(bars[bars.length - 1].time).slice(0, 7);
    var nm = D.nextMonth(sym, lastMonth);
    if (!nm) return false;
    var more = await D.loadChunk(sym, nm);
    if (S.bars !== bars || my !== epoch) return false;
    var lastT = bars[bars.length - 1].time;
    more.forEach(function (b) { if (b.time > lastT) bars.push(b); });
    return more.length > 0;
  }
  // Advance to `target`, stopping early at the first order event so nothing is skipped.
  async function advanceTo(target, excludeId) {
    var bars = S.bars, my = epoch;
    await ensureAhead(target);
    if (S.bars !== bars || my !== epoch) return;   // a Load/Random or a symbol switch while we waited
    var to = Math.min(target, S.bars.length - 1), toTs = S.bars[to].time;
    await extendOthers(toTs);
    if (S.bars !== bars || my !== epoch) return;
    // The first event on any symbol stops the charted symbol at its first bar at or after it.
    var ev = O.nextEventTs(session.book, barsMap(), session.clockTs, toTs, excludeId);
    var stopAt = ev > 0 && ev < toTs ? O.idxAt(S.bars, ev - 1) + 1 : to;
    next(stopAt - S.cursor);
    if (stopAt < to) toast("Stopped: an order changed on the way.");
  }
  async function jump(kind) {
    var bars = S.bars;
    var at = K.nextJump(bars, S.cursor, kind);
    if (at < 0) {
      var more = await ensureAhead(bars.length + 1);
      if (S.bars !== bars) return;
      if (more) at = K.nextJump(bars, S.cursor, kind);
    }
    if (at < 0) { toast("No more data ahead."); return; }
    await advanceTo(at, null);
  }
  /* Run the clock to the bar a position closes on (on its own symbol), stopping
     first at an earlier event of another order. */
  async function goClosed(id) {
    var bars = S.bars, my = epoch;
    var o = O.get(session.book, id), ser = SER[o.symbol];
    if (!ser) return;
    for (var tries = 0; tries < 3; tries++) {
      var r = O.resolveOrder(o, ser.bars, ser.bars.length - 1);
      if (r.exitIdx >= 0) {
        var exitTs = ser.bars[r.exitIdx].time;
        if (exitTs <= session.clockTs) return;
        await safeExtend(SER[S.inst.symbol], exitTs);
        if (S.bars !== bars || my !== epoch) return;
        var ev = O.nextEventTs(session.book, barsMap(), session.clockTs, exitTs, id);
        if (ev > 0 && ev < exitTs) {
          await advanceTo(O.idxAt(S.bars, ev - 1) + 1, id);
          if (S.bars === bars && my === epoch) toast("Stopped early: another order changed first.");
          return;
        }
        return advanceTo(O.idxAt(S.bars, exitTs - 1) + 1, id);
      }
      var more = await safeExtend(ser, ser.bars[ser.bars.length - 1].time);
      if (S.bars !== bars || my !== epoch) return;
      if (!more) break;
    }
    toast("That position is still open at the end of the data.");
  }

  function stopAuto() {
    if (S.timer) { clearInterval(S.timer); S.timer = null; $("play").textContent = "Auto"; }
  }
  function toggleAuto() {
    if (S.timer) return stopAuto();
    if ($("next1").disabled || staleLocked) return;
    $("play").textContent = "Pause";
    S.timer = setInterval(function () { stepFwd(); }, parseInt($("speed").value, 10));
  }

  /* --- journal ---------------------------------------------------------------- */
  function statCell(label, value, cls) {
    return '<div><dt>' + label + '</dt><dd' + (cls ? ' class="' + cls + '"' : "") + ">" + value + "</dd></div>";
  }

  function renderJournal() {
    var tb = $("tradelog");
    tb.innerHTML = session.journal.map(function (t, i) {
      var cls = t.r > 0 ? "pos" : "neg";
      var cash = t.cash == null || t.legacy ? "—" : (t.cash >= 0 ? "+" : "−") + Math.abs(t.cash).toFixed(2);
      return "<tr class='jrow' tabindex='0' data-i='" + i + "'><td class='l'>" + (i + 1) + (t.notes ? " ✎" : "") + "</td><td class='l'>" + esc(t.symbol) +
        "</td><td class='l'>" + esc(t.dir) + "</td><td class='" + cls + "'>" +
        (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "</td><td class='" + cls + "'>" + cash +
        "</td><td>" + (t.mfeR || 0).toFixed(1) + "</td><td>" + esc(t.costs || "research") +
        "</td><td>" + esc(t.reason) + "</td></tr>";
    }).join("");
    var s = window.ReplayStats.summary(session.journal, { beThreshold: 0 });
    $("mixedWarn").hidden = !(s && s.mixedPresets);
    $("logempty").hidden = session.journal.length > 0;
    if (!s) { $("stats").innerHTML = ""; return; }
    var net = s.netCash;
    var pf = s.profitFactor === Infinity ? "∞" : s.profitFactor.toFixed(2);
    $("stats").innerHTML =
      statCell("Trades", s.n) +
      statCell("Win rate", s.winRate.toFixed(0) + "%") +
      statCell("Total R", (s.totalR >= 0 ? "+" : "") + s.totalR.toFixed(1), s.totalR >= 0 ? "pos" : "neg") +
      statCell("Expectancy", (s.expectancyR >= 0 ? "+" : "") + s.expectancyR.toFixed(2) + "R", s.expectancyR >= 0 ? "pos" : "neg") +
      statCell("Profit factor", pf) +
      statCell("Max DD", "−" + s.maxDDR.toFixed(1) + "R") +
      statCell("Net $", (net >= 0 ? "+" : "−") + "$" + Math.abs(net).toFixed(2), net >= 0 ? "pos" : "neg");
  }

  /* --- trade entry: notes, tags and the chart as it stood at the close ---------- */
  var shotUrl = null, shotFor = -1;
  function revokeShot() {
    if (shotUrl) URL.revokeObjectURL(shotUrl);
    shotUrl = null;
    $("tdShot").removeAttribute("src");
  }
  function showShot(blob) {
    revokeShot();
    if (blob) { shotUrl = URL.createObjectURL(blob); $("tdShot").src = shotUrl; }
    $("tdShot").hidden = !blob;
    $("tdNoShot").hidden = !!blob;
  }
  /* The Notion relay exists only when the research API serves this app at /replay/ on
     this machine. Anywhere else no request is made at all. */
  var relay = false;
  function probeRelay() {
    var local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    if (!local || location.pathname.indexOf("/replay/") !== 0) return;
    fetch("/replay/notion/health").then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { relay = !!(j && j.ok && j.configured); })
      .catch(function () {});
  }
  function notionRow(t) {
    var sim = t.sim, risk = sim ? Math.abs(sim.entry - t.sl) : 0;
    var last = t.targets && t.targets.length ? t.targets[t.targets.length - 1].price : null;
    return {
      symbol: t.symbol, dir: t.dir, placedTime: t.placedTime, r: t.r,
      plannedRR: sim && risk > 0 && last != null ? Math.round((Math.abs(last - sim.entry) / risk) * 100) / 100 : null,
      riskPct: sim && risk > 0 ? Math.round(((risk / sim.pip) * sim.pipValue * t.lots / session.startBalance) * 10000) / 100 : null,
      model: t.model || null, session: t.session || null,
    };
  }
  /* Rows whose Send is in flight. Kept here, not on the row, so save() never stores it. */
  var sending = [];
  function syncNotionBtn(t) {
    var b = $("tdNotion"), busy = !!t && sending.indexOf(t) !== -1;
    b.hidden = !(relay && t && !t.legacy);
    b.disabled = !!(t && t.notion) || busy;
    b.textContent = t && t.notion ? "Sent to Notion ✓" : busy ? "Sending…" : "Send to Notion";
  }
  function notionWhy(r, j) {
    if (j && j.reason) return j.reason;
    if (j && j.detail) return typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail);
    return "HTTP " + r.status;
  }
  $("tdNotion").onclick = function () {
    var i = shotFor, t = session.journal[i];
    if (!t || t.notion || sending.indexOf(t) !== -1) return;
    sending.push(t);
    syncNotionBtn(t);
    function done() {
      sending.splice(sending.indexOf(t), 1);
      if (shotFor === i) syncNotionBtn(t);
    }
    fetch("/replay/notion", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(notionRow(t)) })
      .then(function (r) {
        return r.json().then(function (j) { return { r: r, j: j }; }, function () { return { r: r, j: null }; });
      })
      .then(function (x) {
        if (x.r.ok && x.j && x.j.written) {
          t.notion = x.j.url || true;
          save();
          toast("Sent to Notion.");
        } else {
          toast("Notion: " + notionWhy(x.r, x.j));
        }
        done();
      }, function (err) {
        toast("Notion: " + String((err && err.message) || err));
        done();
      });
  };
  function openTrade(i) {
    var t = session.journal[i];
    if (!t) return;
    shotFor = i;
    var dollars = t.cash == null || t.legacy ? "—" : (t.cash >= 0 ? "+$" : "−$") + Math.abs(t.cash).toFixed(2);
    $("tdTitle").textContent = "#" + (i + 1) + " " + t.symbol + " " + t.dir + " · " + (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "R";
    $("tdFacts").textContent = "Placed " + clockText(t.placedTime != null ? t.placedTime : t.entryTime) +
      " · exit " + clockText(t.exitTime) + " (" + t.reason + ") · " +
      (t.lots != null ? t.lots + " lots · " : "") + (t.costs || "research") + " costs · MFE " + (t.mfeR || 0).toFixed(1) +
      "R · MAE " + (t.maeR || 0).toFixed(1) + "R · " + dollars;
    $("tdNotes").value = t.notes || "";
    $("tdTags").value = (t.tags || []).join(", ");
    $("tdPrev").disabled = i <= 0;
    $("tdNext").disabled = i >= session.journal.length - 1;
    syncNotionBtn(t);
    showShot(null);
    $("tdNoShot").hidden = true;   // not known yet; the lookup below decides
    if (!$("tradeDlg").open) $("tradeDlg").showModal();
    var ask = function () { return Sh ? Sh.get(Sh.key(session.id, t)) : Promise.reject(new Error("no snapshots")); };
    var show = function (blob) { if (shotFor === i && $("tradeDlg").open) showShot(blob || null); };
    ask().then(show, function () { show(null); });
  }
  $("tradelog").addEventListener("click", function (e) {
    var tr = e.target.closest && e.target.closest("tr.jrow");
    if (tr) openTrade(+tr.getAttribute("data-i"));
  });
  $("tradelog").addEventListener("keydown", function (e) {
    var tr = e.target.closest && e.target.closest("tr.jrow");
    if (tr && e.key === "Enter") { e.preventDefault(); openTrade(+tr.getAttribute("data-i")); }
  });
  $("tdNotes").addEventListener("input", function () {
    var t = session.journal[shotFor];
    if (!t) return;
    t.notes = this.value.slice(0, 4000);
    save();
    var cell = $("tradelog").querySelector("tr[data-i='" + shotFor + "'] td");
    if (cell) cell.textContent = (shotFor + 1) + (t.notes ? " ✎" : "");
  });
  /* Commit the tags field to the row on screen. Runs on change and again on close, so Esc
     in the field keeps what was typed. */
  function commitTags() {
    var t = session.journal[shotFor];
    if (!t) return;
    var tags = $("tdTags").value.split(",").map(function (x) { return x.trim().slice(0, 24); })
      .filter(function (x, k, all) { return x && all.indexOf(x) === k; }).slice(0, 12);
    $("tdTags").value = tags.join(", ");
    if (JSON.stringify(tags) === JSON.stringify(t.tags || [])) return;
    t.tags = tags;
    save();
    renderJournal();
  }
  $("tdTags").addEventListener("change", commitTags);
  $("tdPrev").onclick = function () { openTrade(shotFor - 1); };
  $("tdNext").onclick = function () { openTrade(shotFor + 1); };
  $("tradeDlg").addEventListener("close", function () { commitTags(); shotFor = -1; revokeShot(); });

  /* A quoted CSV text cell. A value a spreadsheet would read as a formula gets a leading '. */
  function csvText(v) {
    v = v == null ? "" : String(v);
    if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;
    return '"' + v.replace(/"/g, '""') + '"';
  }

  function exportCsv() {
    var rows = session.journal;
    if (!rows.length) { toast("Nothing to export yet."); return; }
    var head = ["n", "symbol", "direction", "order_type", "placed_time_utc", "fill_time_utc", "entry", "stop", "target",
      "exit_time_utc", "exit_reason", "r_multiple", "risk_pct", "planned_rr",
      "lots", "cash_usd", "costs", "mfe_r", "mae_r", "legs", "tags", "notes"];
    var lines = [head.join(",")];
    /* A missing or non-numeric value exports as an empty cell rather than throwing. */
    function num(v, d) { return typeof v === "number" && isFinite(v) ? (d == null ? String(v) : v.toFixed(d)) : ""; }
    function time(ts) { return typeof ts === "number" && isFinite(ts) ? iso(ts) : ""; }
    rows.forEach(function (t, i) {
      var d = typeof t.digits === "number" && t.digits >= 0 && t.digits <= 10 ? t.digits : 5;
      var placed = t.placedTime != null ? t.placedTime : t.entryTime;
      var tp = t.targets && t.targets.length && t.targets[t.targets.length - 1] ? t.targets[t.targets.length - 1].price : t.tp;
      lines.push([
        i + 1, csvText(t.symbol), csvText(t.dir), csvText(t.type || "market"), time(placed), time(t.fillTime || placed),
        num(t.entry, d), num(t.sl, d), num(tp, d),
        time(t.exitTime), csvText(t.reason), num(t.r, 4), num(t.risk), num(t.plannedRR || 0, 2),
        num(t.lots), num(t.cash, 2), csvText(t.costs), num(t.mfeR || 0, 2), num(t.maeR || 0, 2), Array.isArray(t.legs) ? t.legs.length : 0,
        csvText(Array.isArray(t.tags) ? t.tags.join(";") : ""), csvText(t.notes || ""),
      ].join(","));
    });
    var blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "smc-replay-journal.csv";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast("Exported " + rows.length + " trades.");
  }

  function shareLink() {
    if (!S.inst) return;
    var url = location.origin + location.pathname +
      "?sym=" + S.inst.symbol + "&tf=" + S.tf + "&from=" + S.start + "&at=" + S.cursor;
    function done() { toast("Link copied — it reopens this exact bar."); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { prompt("Copy this link:", url); });
    } else {
      prompt("Copy this link:", url);
    }
  }

  /* --- status line ------------------------------------------------------------ */
  function tick() {
    var b = curBar();
    if (!b) return;
    var names = { 1: "lo", 2: "ny" };
    var tag = names[b.session];
    $("clock").innerHTML =
      "bar <b>" + (S.cursor + 1) + "</b>" +
      " · <b>" + clockText(b.time) + "</b> · " +
      (tag ? '<span class="tag ' + tag + '">' + tag + "</span>" : '<span class="tag">off</span>');
  }

  /* --- controls ---------------------------------------------------------------- */
  function randomDate() {
    if (!S.inst) return;
    var months = S.inst.months;
    var m = months[Math.floor(Math.random() * (months.length - 2))];
    var day = 1 + Math.floor(Math.random() * 26);
    var picked = m + "-" + String(day).padStart(2, "0");
    $("start").value = picked;
    openSession(picked, S.inst.symbol, null, true);
  }

  function armTool(btn) {
    document.querySelectorAll(".rail button[data-tool]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === btn));
    });
  }

  /* --- boot ---------------------------------------------------------------------- */
  /* Account box: starting balance (only while no order exists) and the cost preset
     that new orders snapshot. Non-finite or negative input keeps the previous value. */
  function finiteNonNeg(str) {
    var t = String(str).trim();
    if (t === "") return null;
    var v = Number(t);
    return isFinite(v) && v >= 0 ? v : null;
  }

  function initAccountBox() {
    var sel = $("costPreset");
    sel.innerHTML = Object.keys(Co.PRESETS).map(function (k) {
      return "<option value=\"" + esc(k) + "\">" + esc(Co.PRESETS[k].label) + "</option>";
    }).join("");
    if (!Co.PRESETS[session.prefs.costs]) session.prefs.costs = "research";
    syncCostSel();
    $("startBal").value = session.startBalance;
    var c = session.prefs.custom || Co.snapshot("custom");
    [["cSpreadKz", "spreadKz"], ["cSpreadOff", "spreadOff"], ["cMkt", "marketSlip"], ["cStop", "stopSlip"], ["cComm", "commission"]]
      .forEach(function (p) {
        $(p[0]).value = c[p[1]];
        $(p[0]).onchange = function () {
          var v = finiteNonNeg(this.value);
          var cur = session.prefs.custom || Co.snapshot("custom");
          if (v == null) { this.value = cur[p[1]]; return; }
          session.prefs.custom = Co.snapshot("custom", session.prefs.custom);
          session.prefs.custom[p[1]] = v;
          save();
          ticket.refresh();
        };
      });
    sel.onchange = function () {
      // A preset chosen with a symbol on the chart is that symbol's; before any, the session default.
      if (S.inst) session.prefs.costsBySymbol[S.inst.symbol] = this.value;
      else session.prefs.costs = this.value;
      $("customCosts").hidden = this.value !== "custom";
      save();
      ticket.refresh();
    };
    $("startBal").onchange = function () {
      var v = Number(String(this.value).trim());
      if (session.book.orders.length || propStarted() || !isFinite(v) || !(v > 0)) { this.value = session.startBalance; return; }
      session.startBalance = v;
      save();
      refresh();
      ticket.refresh();
    };
  }

  /* The cost select shows the charted symbol's preset (or the session default). */
  function syncCostSel() {
    var name = costsName();
    $("costPreset").value = Co.PRESETS[name] ? name : "research";
    $("customCosts").hidden = $("costPreset").value !== "custom";
  }

  async function boot() {
    probeRelay();
    initAccountBox();
    renderJournal();

    var manifest;
    try {
      manifest = await D.init();
    } catch (err) {
      $("veil").textContent = "could not load the instrument manifest";
      $("clock").textContent = "data unavailable";
      return;
    }

    var symSel = $("symbol");
    symSel.innerHTML = manifest.instruments.map(function (i) {
      return '<option value="' + i.symbol + '">' + i.symbol + "</option>";
    }).join("");

    var tfSel = $("tf");
    tfSel.innerHTML = manifest.timeframes.filter(function (t) { return !t.m1; }).map(function (t) {
      return '<option value="' + t.id + '">' + t.label + "</option>";
    }).join("");

    // Priority: a shared link, then the last local session, then a sane default.
    var params = new URLSearchParams(location.search);
    var symbol = params.get("sym") || session.symbol || session.symbols[0] || manifest.instruments[0].symbol;
    var tfId = params.get("tf") || session.tf || "5m";
    var inst = D.instrument(symbol) || manifest.instruments[0];
    symbol = inst.symbol;
    var from = params.get("from") || session.start || defaultDate(inst);
    var atParam = parseInt(params.get("at"), 10);   // an invalid ?at= is ignored
    var at = isFinite(atParam) && atParam >= 0 ? atParam : null;

    S.tf = tfId;
    S.tfSec = D.timeframe(tfId).seconds;
    S.unit = T.unitOf(D.timeframe(tfId));
    tfSel.value = tfId;
    function show(sym, date) {
      var i = D.instrument(sym);
      symSel.value = sym;
      $("start").value = date;
      $("start").min = i.start;
      $("start").max = i.end;
    }

    /* Another date (or a session never opened) starts over. Symbols no longer do: a
       ?sym= of the same session is charted alongside the others on the same clock. */
    var restart = !session.start || session.start !== from || (session.clockTs == null && session.cursor == null);
    /* A started prop session keeps its date: a link to another one reopens it and says why. */
    if (restart && propStarted() && session.start) {
      var keep = D.instrument(session.symbol) ? session.symbol : symbol;
      show(keep, session.start);
      await openSession(session.start, keep, null, false);
      ticket.drawChecklist();
      toast(NO_PROP_RESTART);
      return;
    }
    /* A link or default that points at another date must not discard live orders
       saved in this session: reopen it and say why. */
    if (restart && session.start && session.book.orders.length && D.instrument(session.symbol)) {
      show(session.symbol, session.start);
      await openSession(session.start, session.symbol, null, false);
      ticket.drawChecklist();
      var live = state();
      if (live.open.length || live.pending.length) {
        toast("You have open orders in " + session.symbol + " " + session.start +
          " — close or cancel them before opening another session.");
        return;
      }
    }
    show(symbol, from);
    await openSession(from, symbol, at, restart);
    ticket.drawChecklist();
  }

  function defaultDate(inst) {
    // Middle of coverage: an arbitrary but reproducible starting point.
    var mid = inst.months[Math.floor(inst.months.length / 2)];
    return mid + "-05";
  }

  /* --- ticket ---------------------------------------------------------------- */
  var ticket = window.ReplayTicket.mount({
    live: function () {
      var b = curBar();
      if (!b || !S.inst) return null;
      return { close: b.close, pip: pip(), digits: digits(), pipValue: D.pipValue(S.inst, b.close),
        startBalance: session.startBalance, balance: balanceNow(), defaultStopPips: defaultStopPips() };
    },
    place: place,
    drawDraft: drawDraft,
    strategy: function () { return session.strategyId ? Se.strategy(storage, session.strategyId) : null; },
  });
  /* One balance for the header and for risk-of-current sizing. */
  function balanceOf(st) { return window.ReplayAccount.balance(session.startBalance, session.journal, st ? st.open : []); }
  function balanceNow() { return balanceOf(lastState); }

  /* --- chart type ------------------------------------------------------------------ */
  var CANDLE_TYPES = { candles: "candle_solid", hollow: "candle_stroke", bars: "ohlc", line: "area", area: "area", ha: "candle_solid" };
  function series() { return S.chartType === "ha" ? S.ha : S.display; }
  function applyChartType() {
    var t = CANDLE_TYPES[S.chartType] ? S.chartType : "candles";
    S.chartType = t;
    var fill = t === "line" ? "rgba(0,0,0,0)" : [{ offset: 0, color: "rgba(217,164,65,.01)" }, { offset: 1, color: "rgba(217,164,65,.2)" }];
    chart.setStyles({ candle: { type: CANDLE_TYPES[t], area: { lineColor: "#d9a441", lineSize: 1.5, backgroundColor: fill } } });
  }

  /* --- wiring --------------------------------------------------------------------- */
  /* The symbol select already charts its value; while that symbol is still loading, Load takes it over. */
  $("load").onclick = function () { openSession($("start").value, $("symbol").value || S.inst.symbol, null, true); };
  $("random").onclick = randomDate;
  $("next1").onclick = function () { stepFwd(); };
  $("next10").onclick = function () { next(10); };
  $("prev1").onclick = stepBack;
  $("jumpSel").onchange = function () { var k = this.value; this.value = ""; if (k) jump(k); };
  $("stepSel").value = session.prefs.step === "sync" ? "sync" : "clock";
  $("stepSel").onchange = function () { session.prefs.step = this.value; save(); };
  S.chartType = CANDLE_TYPES[session.prefs.chartType] ? session.prefs.chartType : "candles";
  applyChartType();
  $("ctype").value = S.chartType;
  $("ctype").onchange = function () {
    S.chartType = this.value;
    session.prefs.chartType = S.chartType;
    save();
    applyChartType();
    if (S.bars.length) render();
  };

  /* --- chart chrome: volume, scale, timezone, snapshot, theme, shortcuts ------------- */
  function hasVolume() { var b = curBar(); return !!b && b.volume != null; }
  function applyVol() {
    var on = !!session.prefs.vol && hasVolume();
    var has = !!chart.getIndicatorByPaneId("vol", "VOL");
    if (on && !has) chart.createIndicator("VOL", false, { id: "vol", height: 90 });
    if (!on && has) chart.removeIndicator("vol", "VOL");
    $("volBtn").setAttribute("aria-pressed", String(on));
    $("volBtn").disabled = !hasVolume();
  }
  $("volBtn").onclick = function () { session.prefs.vol = !session.prefs.vol; save(); applyVol(); };

  function applyScale() {
    var s = ["normal", "log", "percentage"].indexOf(session.prefs.scale) >= 0 ? session.prefs.scale : "normal";
    $("scale").value = s;
    chart.setStyles({ yAxis: { type: s } });
  }
  $("scale").onchange = function () { session.prefs.scale = this.value; save(); applyScale(); };

  var TZS = ["UTC", "America/New_York", "Europe/London", "Europe/Prague", "local"];
  function tzName() {
    var z = TZS.indexOf(session.prefs.tz) >= 0 ? session.prefs.tz : "UTC";
    return z === "local" ? Intl.DateTimeFormat().resolvedOptions().timeZone : z;
  }
  function applyTz() {
    $("tz").value = TZS.indexOf(session.prefs.tz) >= 0 ? session.prefs.tz : "UTC";
    chart.setTimezone(tzName());
    tick();
  }
  $("tz").onchange = function () { session.prefs.tz = this.value; save(); applyTz(); };
  /* "2025-03-03 10:40 EST" in the display zone; plain UTC keeps the old format. */
  function clockText(ts) {
    var z = tzName();
    if (z === "UTC") return iso(ts) + " UTC";
    var p = {};
    /* en-GB names Europe/* zones GMT/BST and CET/CEST; en-US would print GMT+1 and GMT+2. */
    new Intl.DateTimeFormat(z.indexOf("Europe/") === 0 ? "en-GB" : "en-US", { timeZone: z, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", timeZoneName: "short" }).formatToParts(new Date(ts * 1000))
      .forEach(function (x) { p[x.type] = x.value; });
    return p.year + "-" + p.month + "-" + p.day + " " + p.hour + ":" + p.minute + " " + p.timeZoneName;
  }

  function snapshotName() {
    var b = curBar(), d = new Date((b ? b.time : 0) * 1000).toISOString();
    return (S.inst ? S.inst.symbol : "chart") + "_" + S.tf + "_" + d.slice(0, 10).replace(/-/g, "") + "-" + d.slice(11, 16).replace(":", "") + ".png";
  }
  $("snap").onclick = function () {
    var a = document.createElement("a");
    a.href = chart.getConvertPictureUrl(true, "png", (PALETTES[session.prefs.theme] || PALETTES.dark).bg);
    a.download = snapshotName();
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  function applyTheme() {
    var light = session.prefs.theme === "light";
    document.documentElement.setAttribute("data-theme", light ? "light" : "dark");
    $("themeBtn").setAttribute("aria-pressed", String(light));
    $("themeBtn").title = light ? "Dark theme" : "Light theme";
    chart.setStyles(chartStyles(light ? "light" : "dark"));
  }
  $("themeBtn").onclick = function () { session.prefs.theme = session.prefs.theme === "light" ? "dark" : "light"; save(); applyTheme(); };

  function openKeys() { if (!$("keysDlg").open) $("keysDlg").showModal(); }
  $("keysBtn").onclick = openKeys;
  applyTheme(); applyScale(); applyTz();
  $("play").onclick = toggleAuto;
  $("hideBal").onclick = function () { session.prefs.hideBal = !session.prefs.hideBal; refresh(); };
  $("export").onclick = exportCsv;
  $("share").onclick = shareLink;

  $("reset").onclick = function () {
    if (checkStale()) return;
    // The balance is the start plus the journal: clearing it would hand a started prop
    // session its losses back while the rules keep running.
    if (propStarted()) { toast("The journal cannot be cleared in a prop session that has started."); return; }
    if (!session.journal.length) { toast("The journal is already empty."); return; }
    if (!confirm("Clear all " + session.journal.length + " logged trades? This cannot be undone.")) return;
    session.journal = [];
    if (Sh) Sh.removeSession(session.id).catch(function () {});
    refresh();
    toast("Journal cleared.");
  };

  $("symbol").onchange = function () { chartSymbol(this.value); };

  $("tf").onchange = function () {
    S.tf = this.value;
    S.tfSec = D.timeframe(this.value).seconds;
    S.unit = T.unitOf(D.timeframe(this.value));
    if (S.bars.length) { render(); tick(); }
    session.tf = S.tf;
    save();
  };

  $("speed").onchange = function () {
    if (S.timer) { stopAuto(); toggleAuto(); }
  };

  /* --- drawings: persisted per symbol, undoable ---------------------------------- */
  /* The charted window, for Dr.serialize / Dr.mountPoints: a point right of the last
     bar is index-only in klinecharts, so it is saved as a time at the nominal bar
     length and mounted back as an index. */
  function chartRef() {
    var list = chart.getDataList();
    if (!list.length) return null;
    return { firstTs: list[0].timestamp, lastTs: list[list.length - 1].timestamp,
      lastIdx: list.length - 1, barMs: S.tfSec * 1000 };
  }
  /* A drawing appears only from the replay bar it was made on (madeAt, seconds), so an
     earlier date of the same symbol never shows a level drawn with later bars in view. */
  function shownAt(d) { var b = curBar(); return d.madeAt == null || !b || d.madeAt <= b.time; }
  function shownList() { return drawList().filter(shownAt); }
  function drawList() {
    var k = S.inst ? S.inst.symbol : "_";
    return session.drawings[k] || (session.drawings[k] = []);
  }
  function findDrawing(id) { return drawList().filter(function (d) { return d.id === id; })[0] || null; }
  function setList(list) {
    session.drawings[S.inst.symbol] = list;
    S.shown = shownList().map(function (d) { return d.id; });
    save();
    renderTree();
  }

  function drawingHandlers(name) {
    var h = {
      onDrawEnd: function (e) { onDrawn(e.overlay); return false; },
      onPressedMoveStart: function (e) { moving[e.overlay.id] = findDrawing(e.overlay.id); return false; },
      onPressedMoveEnd: function (e) {
        var before = moving[e.overlay.id];
        delete moving[e.overlay.id];
        var after = Dr.serialize(e.overlay, chartRef());
        if (before) after.madeAt = before.madeAt;
        if (before && JSON.stringify(before.points) !== JSON.stringify(after.points)) {
          stack.push({ op: "modify", before: before, after: after });
          setList(Dr.apply(drawList(), { op: "modify", before: before, after: after }));
        }
        if (/Position$/.test(name)) showPlace(e.overlay);
        return false;
      },
    };
    if (/Position$/.test(name)) h.onSelected = function (e) { showPlace(e.overlay); return false; };
    return h;
  }
  function overlaySpec(d) {
    var spec = { id: d.id, name: d.name, groupId: "drawings", points: Dr.mountPoints(d.points, chartRef()), lock: !!d.lock, visible: d.visible !== false };
    if (d.styles) spec.styles = d.styles;
    if (d.extendData != null) spec.extendData = d.extendData;
    spec.mode = magnetMode();
    var h = drawingHandlers(d.name);
    Object.keys(h).forEach(function (k) { spec[k] = h[k]; });
    return spec;
  }
  /* (Re)mount the drawings shown at the cursor. Runs after every redraw of the charted
     window, since index-mounted points must be recomputed. When a drawing drops out
     because the cursor went back, the undo history goes too: it could otherwise
     remove or restore a drawing that is not on the chart. */
  function mountAll() {
    var list = drawList(), shown = list.filter(shownAt);
    var ids = shown.map(function (d) { return d.id; });
    if (S.shown && S.shown.some(function (id) { return ids.indexOf(id) < 0 && findDrawing(id); })) stack.clear();
    list.forEach(function (d) { chart.removeOverlay(d.id); });
    shown.forEach(function (d) { chart.createOverlay(overlaySpec(d)); });
    S.shown = ids;
    renderTree();
  }
  /* After a step forward: remount only when the set of shown drawings changed. */
  function syncShown() {
    if (!S.inst) return;
    var ids = shownList().map(function (d) { return d.id; });
    if (!S.shown || ids.join("|") !== S.shown.join("|")) mountAll();
  }
  function unmountAll() { hideChartPopups(); chart.removeOverlay({ groupId: "drawings" }); S.shown = null; }
  function disarmTool() {
    S.keepId = null;
    armTool(document.querySelector('.rail button[data-tool="cursor"]'));
  }

  /* Apply a command to the chart and the list without touching history (undo/redo use this). */
  function applyCmd(cmd) {
    hideChartPopups();
    if (cmd.op === "create") { if (shownAt(cmd.after)) chart.createOverlay(overlaySpec(cmd.after)); }
    else if (cmd.op === "remove") chart.removeOverlay(cmd.before.id);
    else chart.overrideOverlay({ id: cmd.after.id, points: Dr.mountPoints(cmd.after.points, chartRef()), lock: cmd.after.lock,
      visible: cmd.after.visible, extendData: cmd.after.extendData });
    setList(Dr.apply(drawList(), cmd));
  }
  function doCmd(cmd) { stack.push(cmd); applyCmd(cmd); }
  function loading() { return !$("veil").hidden; }
  function undo() { if (loading()) return; var c = stack.undo(); if (c) applyCmd(c); }
  function redo() { if (loading()) return; var c = stack.redo(); if (c) applyCmd(c); }

  function onDrawn(ov) {
    if (ov.name === "textLabel") {
      var txt = window.prompt("Label text", "Note");
      if (txt == null || !String(txt).trim()) { chart.removeOverlay(ov.id); armTool(document.querySelector('.rail button[data-tool="cursor"]')); return; }
      chart.overrideOverlay({ id: ov.id, extendData: String(txt).trim().slice(0, 80) });
      ov = chart.getOverlayById(ov.id);
    }
    var d = Dr.serialize(ov, chartRef());
    d.madeAt = curBar() ? curBar().time : null;
    stack.push({ op: "create", before: null, after: d });
    setList(Dr.apply(drawList(), { op: "create", before: null, after: d }));
    if (/Position$/.test(ov.name)) { armTool(document.querySelector('.rail button[data-tool="cursor"]')); showPlace(ov); return; }
    if (session.prefs.keepDrawing) { S.keepId = Dr.newId(); startTool(ov.name, S.keepId); }
    else armTool(document.querySelector('.rail button[data-tool="cursor"]'));
  }

  function startTool(tool, id) {
    var spec = { id: id || Dr.newId(), name: tool, groupId: "drawings", mode: magnetMode() };
    var h = drawingHandlers(tool);
    Object.keys(h).forEach(function (k) { spec[k] = h[k]; });
    chart.createOverlay(spec);
  }

  document.querySelectorAll(".rail button[data-tool]").forEach(function (btn) {
    btn.onclick = function () {
      if (S.keepId && !findDrawing(S.keepId)) chart.removeOverlay(S.keepId);
      S.keepId = null;
      armTool(btn);
      if (btn.dataset.tool !== "cursor") startTool(btn.dataset.tool);
    };
  });

  /* --- magnet, keep-drawing, favourites --------------------------------------------- */
  var MAGNETS = ["normal", "weak_magnet", "strong_magnet"];
  function magnetMode() { return MAGNETS.indexOf(session.prefs.magnet) >= 0 ? session.prefs.magnet : "normal"; }
  function renderMagnet() {
    var m = magnetMode();
    $("magnet").setAttribute("aria-pressed", String(m !== "normal"));
    $("magnet").title = "Magnet: " + { normal: "off", weak_magnet: "weak", strong_magnet: "strong" }[m] + " (click to cycle)";
    $("magnet").dataset.mode = m;
  }
  $("magnet").onclick = function () {
    session.prefs.magnet = MAGNETS[(MAGNETS.indexOf(magnetMode()) + 1) % 3];
    chart.overrideOverlay({ groupId: "drawings", mode: magnetMode() });
    save(); renderMagnet();
  };
  $("keepDraw").onclick = function () {
    session.prefs.keepDrawing = !session.prefs.keepDrawing;
    this.setAttribute("aria-pressed", String(!!session.prefs.keepDrawing));
    save();
  };
  $("keepDraw").setAttribute("aria-pressed", String(!!session.prefs.keepDrawing));
  renderMagnet();

  var FAV_KEY = "smcreplay.favtools";
  function favs() { try { return JSON.parse(storage.getItem(FAV_KEY)) || []; } catch (e) { return []; } }
  function renderFavs() {
    var list = favs();
    $("favbar").innerHTML = list.map(function (t) {
      var src = document.querySelector('.rail button[data-tool="' + t + '"]');
      return src ? "<button data-fav='" + esc(t) + "' title='" + esc(src.title) + "' aria-label='" + esc(src.title) + "'>" + src.textContent + "</button>" : "";
    }).join("");
    $("favbar").hidden = !list.length;
    document.querySelectorAll(".rail button[data-tool]").forEach(function (b) {
      b.classList.toggle("fav", list.indexOf(b.dataset.tool) >= 0);
    });
  }
  document.querySelectorAll(".rail button[data-tool]").forEach(function (btn) {
    if (btn.dataset.tool === "cursor") return;
    btn.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      var list = favs(), t = btn.dataset.tool, k = list.indexOf(t);
      if (k >= 0) list.splice(k, 1); else list.push(t);
      try { storage.setItem(FAV_KEY, JSON.stringify(list)); } catch (err) { /* private mode: session-only */ }
      renderFavs();
    });
  });
  $("favbar").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-fav]");
    if (b) document.querySelector('.rail button[data-tool="' + b.dataset.fav + '"]').click();
  });
  renderFavs();

  $("clearDrawings").onclick = function () {
    if (loading()) return;
    var list = shownList();   // a drawing made later in time is not on the chart, so it is not cleared
    if (!list.length) return;
    list.forEach(function (d) { doCmd({ op: "remove", before: d, after: null }); });
    toast("Removed " + list.length + " drawing" + (list.length > 1 ? "s" : "") + ". ⌘Z brings them back one at a time.");
  };

  /* --- object tree ------------------------------------------------------------------ */
  function renderTree() {
    var list = S.inst ? shownList() : [];
    $("tree").innerHTML = list.map(function (d, i) {
      var visible = d.visible !== false, lock = !!d.lock;   // stored data: only ever booleans in markup
      return "<li data-id='" + esc(d.id) + "'><span class='tname'>" + esc(DRAW_LABELS[d.name] || d.name) + " " + (i + 1) + "</span>" +
        "<button data-act='visible' aria-pressed='" + (!visible) + "' aria-label='" + (visible ? "Hide" : "Show") + "' title='" + (visible ? "Hide" : "Show") + "'>" + (visible ? "◉" : "○") + "</button>" +
        "<button data-act='lock' aria-pressed='" + lock + "' aria-label='" + (lock ? "Unlock" : "Lock") + "' title='" + (lock ? "Unlock" : "Lock") + "'>" + (lock ? "🔒" : "🔓") + "</button>" +
        "<button data-act='remove' aria-label='Remove' title='Remove'>×</button></li>";
    }).join("");
    $("treeEmpty").hidden = list.length > 0;
  }
  $("tree").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-act]");
    if (!b || loading()) return;
    var d = findDrawing(b.closest("li").dataset.id);
    if (!d || !shownAt(d)) return;
    if (b.dataset.act === "remove") { doCmd({ op: "remove", before: d, after: null }); return; }
    var after = JSON.parse(JSON.stringify(d));
    if (b.dataset.act === "lock") after.lock = !d.lock; else after.visible = d.visible === false;
    doCmd({ op: "modify", before: d, after: after });
  });

  document.addEventListener("keydown", function (e) {
    var tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if ($("keysDlg").open || $("tradeDlg").open) return;
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  });

  /* --- right-click at a price: prefill a limit/stop ticket (never places) -------- */
  function priceAtY(y) {
    var p = chart.convertFromPixel([{ x: 0, y: y }], { paneId: "candle_pane" });
    p = p && p[0];
    return p && isFinite(p.value) ? p.value : null;
  }
  $("chart").addEventListener("contextmenu", function (e) {
    e.preventDefault();
    var rect = $("chart").getBoundingClientRect();
    var price = priceAtY(e.clientY - rect.top);
    if (!price || !curBar()) return;
    var below = price < curBar().close;
    var items = below ? [["long", "Buy limit", false], ["short", "Sell stop", true]]
                      : [["short", "Sell limit", false], ["long", "Buy stop", true]];
    var m = $("ctxmenu");
    m.innerHTML = items.map(function (it, k) {   // fixed labels + a formatted number only
      return "<button role='menuitem' data-k='" + k + "'>" + it[1] + " @ " + fmt(price) + "</button>";
    }).join("");
    var off = chartOffset();
    m.style.left = (off.x + e.clientX - rect.left) + "px";
    m.style.top = (off.y + e.clientY - rect.top) + "px";
    m.hidden = false;
    m.querySelectorAll("button").forEach(function (b) {
      b.onclick = function () {
        m.hidden = true;
        var it = items[+b.dataset.k], sign = it[0] === "long" ? 1 : -1;
        // A stop order's entry is beyond the close, so its stop must clear the close too.
        var stop = defaultStopPips() * pip() + (it[2] ? Math.abs(price - curBar().close) : 0);
        ticket.setDraftFromLevels({ dir: it[0], entry: price, sl: price - sign * stop, tp: price + sign * 2 * stop });
      };
    });
  });
  document.addEventListener("click", function (e) { if (!$("ctxmenu").contains(e.target)) $("ctxmenu").hidden = true; });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    $("ctxmenu").hidden = true;
    if (S.keepId) {                    // drop the re-armed, still-empty tool and stop the loop
      if (!findDrawing(S.keepId)) chart.removeOverlay(S.keepId);
      S.keepId = null;
      armTool(document.querySelector('.rail button[data-tool="cursor"]'));
    }
  });
  // A stale Place-order button must not outlive the position it belongs to.
  $("chart").addEventListener("mousedown", function () { $("posPlace").hidden = true; }, true);
  $("chart").addEventListener("wheel", hideChartPopups, { passive: true });


  document.addEventListener("keydown", function (e) {
    var tag = (e.target.tagName || "").toLowerCase();
    if ($("keysDlg").open || $("tradeDlg").open) return;   // the sheet is modal: its Close button has focus, so Enter/Space must not trade
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (e.key === "?") { e.preventDefault(); openKeys(); }
    else if (e.key === "ArrowLeft" && e.shiftKey) { e.preventDefault(); stepBack(); }
    else if (k === "n" || e.key === "ArrowRight") { e.preventDefault(); stepFwd(); }
    else if (k === " " || e.key === "Spacebar") { e.preventDefault(); cycleSymbol(e.shiftKey ? -1 : 1); }
    else if (k === "p") { e.preventDefault(); toggleAuto(); }
    else if (k === "b") { ticket.setDir("long"); }
    else if (k === "s") { ticket.setDir("short"); }
    else if (k === "r") { randomDate(); }
    else if (k === "j") { jump("session"); }
    else if (k === "e") { (lastState ? lastState.open : []).forEach(function (x) { act(x.order.id, "close", "all"); }); }
    else if (k === "enter") {
      // On a focused button or link Enter already activates it natively (the Place button included);
      // acting here as well would fire its handler twice, or press a second button's action.
      if (tag === "button" || tag === "a" || (e.target.closest && e.target.closest("tr.jrow"))) return;
      if (!$("enter").disabled) { e.preventDefault(); $("enter").onclick(); }
    }
  });

  window.addEventListener("resize", function () { chart.resize(); });

  if (window.ResizeObserver) new ResizeObserver(function () { chart.resize(); }).observe($("chart"));

  window.__replay = { setRelay: function (v) { relay = !!v; }, notionRow: notionRow, shots: Sh, openTrade: openTrade, snapshotName: snapshotName, chart: chart, S: S, D: D, Co: Co, session: session, state: state, place: place, act: act,
    ensureAhead: ensureAhead, advanceTo: advanceTo, onLineDrag: onLineDrag,
    SER: function () { return SER; }, barsMap: barsMap, chartSymbol: chartSymbol, openSession: openSession,
    drawings: function () { return drawList(); }, undo: undo, redo: redo,
    rangeLabel: function (id) {   // the text the range overlays draw, via the same functions
      var ov = chart.getOverlayById(id);
      if (!ov) return null;
      var o = { overlay: ov };
      return ov.name === "dateRange" ? dateLabel(o)
        : ov.name === "datePriceRange" ? priceLabel(o) + " · " + dateLabel(o) : priceLabel(o);
    } };
  boot();
})();
