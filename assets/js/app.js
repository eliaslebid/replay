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
  var saveFailed = false;
  function save() {
    if (St.save(storage, session)) { saveFailed = false; return; }
    if (saveFailed) return;
    saveFailed = true;
    toast("Browser storage is full — export old sessions and delete them on the Sessions page.");
  }
  function costsSnap() { return Co.snapshot(session.prefs.costs, session.prefs.custom); }
  function state() { return O.stateAt(session.book, S.bars, S.cursor); }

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
    if (!b) return null;
    o.placedIdx = S.cursor;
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
    var st = state(), row = null;
    st.open.concat(st.pending).forEach(function (x) { if (x.order.id === id) row = x; });
    if (!row) return;
    if (kind === "close") {
      if (value === "half") value = F.round2(row.res.remainingLots / 2) || "all";
    } else if (kind !== "cancel") {
      var err = O.checkAction(row.order, row.res, curBar().close, kind, value);
      if (err) return reject(err);
      if (kind === "be") { kind = "sl"; value = row.res.rawFill; }
    }
    O.act(session.book, id, S.cursor, kind, value);
    refresh();
  }
  /* A refused edit: say why and snap any dragged line back to its level. */
  function reject(msg) {
    toast(msg);
    S.linesSig = null;
    refresh();
  }

  /* The single redraw entry point: recompute the book at the cursor, book any
     newly closed order into the journal, then redraw lines, panel, account. */
  function refresh() {
    if (!S.inst || !curBar()) return;
    lastState = state();
    lastState.closed.forEach(function (x) {
      if (session.booked[x.order.id]) return;
      session.booked[x.order.id] = true;
      session.journal.push(O.journalRow(x.order, x.res, S.bars));
      mark(S.bars[x.res.exitIdx].time, x.res.exitLevel, (x.res.r >= 0 ? "+" : "") + x.res.r.toFixed(1) + "R");
      stopAuto();
    });
    drawOrderLines(lastState);
    P.render($("positions"), lastState, {
      fmt: fmt, iso: iso, bars: S.bars, cursor: S.cursor,
      onAction: act, onGoClosed: function (id) { goClosed(id); },
    });
    renderAccount(lastState);
    renderJournal();
    $("startBal").disabled = session.book.orders.length > 0;
    session.symbol = S.inst.symbol;
    session.tf = S.tf;
    session.start = S.start;
    session.cursor = S.cursor;
    save();
    $("prev1").disabled = !canBack();
    $("prev1").title = canBack() ? "Step back (⇧←)" : "Step back is only available while flat, and never before your last order";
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
    var o = O.get(session.book, id);
    var r = lastState.open.concat(lastState.pending).filter(function (x) { return x.order.id === id; })[0];
    if (!r) return;
    var kind = key === "sl" ? "sl" : key.indexOf("tp") === 0 ? "targets" : key;
    var value = v;
    if (kind === "targets") {
      var k = parseInt(key.slice(2), 10);
      value = r.res.targets.map(function (t, j) { return { price: j === k ? v : t.price, pct: t.pct }; });
    }
    if (kind === "entry" && r.res.status !== "pending") return reject("A filled entry cannot move.");
    var err = O.checkAction(o, r.res, curBar().close, kind, value);
    if (err) return reject(err);
    if (kind === "entry") {
      // Moving a resting entry = cancel + re-place at the new level, same brackets and costs.
      O.act(session.book, id, S.cursor, "cancel", null);
      place({ dir: o.dir, type: F.orderType(o.dir, v, curBar().close, pip()) === "limit" ? "limit" : "stop",
        entry: v, sl: r.res.sl, targets: r.res.targets, lots: o.lots, be: o.be, costs: o.costs,
        tags: o.tags, model: o.model, session: o.session });
      return;
    }
    O.act(session.book, id, S.cursor, kind, value);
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

  async function loadSession(symbol, dateStr, cursorAt) {
    /* Loading another symbol or date (or restarting this one) drops the book, so
       refuse while orders are still live and leave the current view alone. */
    var switching = session.symbol !== symbol || session.start !== dateStr || cursorAt == null;
    if (S.bars.length && switching) {
      var live = state();
      if (live.open.length || live.pending.length) {
        toast("Close or cancel open orders before loading another date or symbol.");
        restoreInputs();
        return;
      }
    }
    /* S.inst stays on the session being shown until the new bars are in: every
       drawing write is keyed by it, and an early return must leave it matching the chart. */
    var inst = D.instrument(symbol);
    if (!inst) { toast("Unknown instrument " + symbol + "."); restoreInputs(); return; }
    var month = monthOf(dateStr);
    if (inst.months.indexOf(month) === -1) {
      toast("No data for " + month + ". Coverage is " + inst.start + " to " + inst.end + ".");
      restoreInputs();
      return;
    }

    stopAuto();
    // Drop the shown drawings, their history and any armed tool before waiting, so
    // nothing done while the bars load can land in either symbol's list.
    unmountAll();
    stack.clear();
    moving = {};
    disarmTool();
    $("veil").hidden = false;
    $("veil").textContent = "loading " + symbol + "…";

    var all;
    try {
      all = await D.loadWindow(symbol, month, 2, 2);
    } catch (err) {
      $("veil").textContent = "could not load bars";
      return;
    }

    var startTs = Date.parse(dateStr + "T00:00:00Z") / 1000;
    var from = -1;
    for (var i = 0; i < all.length; i++) {
      if (all[i].time >= startTs) { from = i; break; }
    }
    if (from < 0) {
      $("veil").hidden = true;
      toast("No bars on or after " + dateStr + ".");
      restoreInputs();
      if (S.inst) mountAll();
      return;
    }

    S.inst = inst;
    /* Without this the chart assumes two decimals and pads the price axis out
       to ten 0.01 ticks — on a pair that moves 14 pips a day the candles end up
       occupying about 5% of the pane. Precision is per instrument: 5 for the
       FX majors, 3 for USDJPY and gold. Volume follows the feed's own decimals
       (gold's M5 volume is a fraction, which 0 decimals rounds away). */
    chart.setPriceVolumePrecision(inst.digits, D.volumeDigits(inst.symbol));

    // Everything before the start date is context the trader is allowed to see;
    // that is ~2 months of M5, which is also ~40 daily candles on the D1 view.
    S.context = all.slice(0, from);
    S.bars = all.slice(from); // later months are appended lazily by ensureAhead
    S.cursor = Math.min(cursorAt != null && isFinite(cursorAt) ? cursorAt : 60, S.bars.length - 1);
    // A saved cursor, a share link's at= or an order placed after the initial window
    // can sit past it: load the months they need first, or the clamp below would
    // rewind the clock and hide those orders.
    var need = cursorAt != null && isFinite(cursorAt) ? cursorAt : 0;
    if (!switching) {
      need = Math.max(need, session.cursor || 0);
      session.book.orders.forEach(function (o) { need = Math.max(need, o.placedIdx); });
    }
    for (var extra = 0; extra < 24 && need > S.bars.length - 1; extra++) {
      var bars0 = S.bars;
      var grew = await ensureAhead(need);
      if (S.bars !== bars0 || !grew) break;
    }
    S.cursor = Math.min(cursorAt != null && isFinite(cursorAt) ? cursorAt : 60, S.bars.length - 1);

    if (switching) {
      var seq = session.book.seq;
      session.book = O.create(); session.book.seq = seq; session.booked = {};
    } else if (session.cursor != null && S.bars.length) {
      // Same session reopened: time is forward-only, so never rewind past an
      // order the book already placed or closed (a lower ?at= is ignored).
      var saved = Math.min(session.cursor, S.bars.length - 1);
      var at = O.stateAt(session.book, S.bars, saved);
      // With an order open or resting, stepping back is not allowed at all.
      var floor = at.open.length || at.pending.length ? Math.max(at.floorIdx, saved) : at.floorIdx;
      S.cursor = Math.min(Math.max(S.cursor, floor), S.bars.length - 1);
    }
    S.start = dateStr;
    session.symbol = S.inst.symbol;
    session.start = dateStr;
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
    render();   // mounts this symbol's drawings (applyCharted)

    ["next1", "next10", "play", "enter", "qBuy", "qSell"].forEach(function (id) { $(id).disabled = false; });
    $("veil").hidden = true;

    ticket.resetDefaults();
    tick();
    applyVol();
  }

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
  function next(n) {
    hideChartPopups();
    ensureAhead(S.cursor + n, n); // fire and forget; no-op unless near the loaded end
    for (var k = 0; k < n; k++) {
      if (S.cursor >= S.bars.length - 1) { stopAuto(); break; }
      S.cursor++;
      var b = curBar();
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

  function canBack() { var n = backBars(); return !!lastState && n > 0 && O.canStepBack(lastState, S.cursor, n); }
  function stepBack() {
    if (!canBack()) {
      toast(lastState && (lastState.open.length || lastState.pending.length)
        ? "Step back is off while an order is open or pending."
        : backBars() > 0 ? "You can't rewind past your last order \u2014 those bars are already traded."
        : "There is no earlier candle in this session.");
      return;
    }
    S.cursor -= backBars();
    render();
    tick();
  }
  // Load the next month when `idx` is within two trading days (plus two steps of
  // `n` bars) of the loaded end. Append-only: placedIdx and every other stored
  // bar index must stay valid. A Load/Random while the chunk is in flight swaps
  // S.bars, so the stale chunk is dropped rather than appended to the new session.
  async function ensureAhead(idx, n) {
    var margin = 2 * 288 + 2 * (n || 0);
    if (idx + margin < S.bars.length) return true;
    var bars = S.bars, sym = S.inst.symbol;
    var lastMonth = iso(bars[bars.length - 1].time).slice(0, 7);
    var nm = D.nextMonth(sym, lastMonth);
    if (!nm) return false;
    var more = await D.loadChunk(sym, nm);
    if (S.bars !== bars) return false;
    var lastT = bars[bars.length - 1].time;
    more.forEach(function (b) { if (b.time > lastT) bars.push(b); });
    return more.length > 0;
  }
  // Advance to `target`, stopping early at the first order event so nothing is skipped.
  async function advanceTo(target, excludeId) {
    var bars = S.bars;
    await ensureAhead(target);
    if (S.bars !== bars) return;   // a Load/Random swapped the session while we waited
    var to = Math.min(target, S.bars.length - 1);
    var ev = O.nextEvent(session.book, S.bars, S.cursor, to, excludeId);
    var stopAt = ev > 0 && ev < to ? ev : to;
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
  async function goClosed(id) {
    var bars = S.bars;
    var o = O.get(session.book, id);
    for (var tries = 0; tries < 3; tries++) {
      if (S.bars !== bars) return;
      var r = F.resolve(o, S.bars, S.bars.length - 1, Co.model(o.costs || Co.snapshot("research"), o.pip || 0.0001));
      if (r.exitIdx > 0) {
        if (r.exitIdx <= S.cursor) return;
        var ev = O.nextEvent(session.book, S.bars, S.cursor, r.exitIdx, id);
        if (ev > 0 && ev < r.exitIdx) {
          await advanceTo(ev, id);
          if (S.bars === bars) toast("Stopped early: another order changed first.");
          return;
        }
        return advanceTo(r.exitIdx, id);
      }
      var more = await ensureAhead(S.bars.length + 1);
      if (S.bars !== bars) return;
      if (!more) break;
    }
    toast("That position is still open at the end of the data.");
  }

  function stopAuto() {
    if (S.timer) { clearInterval(S.timer); S.timer = null; $("play").textContent = "Auto"; }
  }
  function toggleAuto() {
    if (S.timer) return stopAuto();
    if ($("next1").disabled) return;
    $("play").textContent = "Pause";
    S.timer = setInterval(function () { stepFwd(); }, parseInt($("speed").value, 10));
  }

  /* --- journal ---------------------------------------------------------------- */
  function statsFor(rows) {
    var rs = rows.map(function (t) { return t.r; });
    var n = rs.length;
    if (!n) return null;
    var wins = rs.filter(function (r) { return r > 0; });
    var losses = rs.filter(function (r) { return r <= 0; });
    var total = rs.reduce(function (a, b) { return a + b; }, 0);
    var grossWin = wins.reduce(function (a, b) { return a + b; }, 0);
    var grossLoss = Math.abs(losses.reduce(function (a, b) { return a + b; }, 0));
    var peak = 0, equity = 0, dd = 0;
    for (var i = 0; i < n; i++) {
      equity += rs[i];
      if (equity > peak) peak = equity;
      if (peak - equity > dd) dd = peak - equity;
    }
    return {
      n: n,
      winRate: (wins.length / n) * 100,
      total: total,
      expectancy: total / n,
      avgWin: wins.length ? grossWin / wins.length : 0,
      avgLoss: losses.length ? grossLoss / losses.length : 0,
      profitFactor: grossLoss > 0 ? grossWin / grossLoss : (grossWin > 0 ? Infinity : 0),
      maxDD: dd,
    };
  }

  function statCell(label, value, cls) {
    return '<div><dt>' + label + '</dt><dd' + (cls ? ' class="' + cls + '"' : "") + ">" + value + "</dd></div>";
  }

  function renderJournal() {
    var tb = $("tradelog");
    tb.innerHTML = session.journal.map(function (t, i) {
      var cls = t.r > 0 ? "pos" : "neg";
      var cash = t.cash == null || t.legacy ? "—" : (t.cash >= 0 ? "+" : "−") + Math.abs(t.cash).toFixed(2);
      return "<tr><td class='l'>" + (i + 1) + "</td><td class='l'>" + esc(t.symbol) +
        "</td><td class='l'>" + esc(t.dir) + "</td><td class='" + cls + "'>" +
        (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "</td><td class='" + cls + "'>" + cash +
        "</td><td>" + (t.mfeR || 0).toFixed(1) + "</td><td>" + esc(t.costs || "research") +
        "</td><td>" + esc(t.reason) + "</td></tr>";
    }).join("");
    var presets = {};
    session.journal.forEach(function (r) { presets[r.legacy ? "research-v1" : (r.costs || "research")] = true; });
    $("mixedWarn").hidden = Object.keys(presets).length <= 1;
    $("logempty").hidden = session.journal.length > 0;

    var s = statsFor(session.journal);
    if (!s) { $("stats").innerHTML = ""; return; }
    var net = session.journal.filter(function (r) { return !r.legacy; })
      .reduce(function (a, r) { return a + (r.cash || 0); }, 0);
    var pf = s.profitFactor === Infinity ? "∞" : s.profitFactor.toFixed(2);
    $("stats").innerHTML =
      statCell("Trades", s.n) +
      statCell("Win rate", s.winRate.toFixed(0) + "%") +
      statCell("Total R", (s.total >= 0 ? "+" : "") + s.total.toFixed(1), s.total >= 0 ? "pos" : "neg") +
      statCell("Expectancy", (s.expectancy >= 0 ? "+" : "") + s.expectancy.toFixed(2) + "R", s.expectancy >= 0 ? "pos" : "neg") +
      statCell("Profit factor", pf) +
      statCell("Max DD", "−" + s.maxDD.toFixed(1) + "R") +
      statCell("Net $", (net >= 0 ? "+" : "−") + "$" + Math.abs(net).toFixed(2), net >= 0 ? "pos" : "neg");
  }

  function exportCsv() {
    var rows = session.journal;
    if (!rows.length) { toast("Nothing to export yet."); return; }
    var head = ["n", "symbol", "direction", "order_type", "placed_time_utc", "fill_time_utc", "entry", "stop", "target",
      "exit_time_utc", "exit_reason", "r_multiple", "risk_pct", "planned_rr",
      "lots", "cash_usd", "costs", "mfe_r", "mae_r", "legs"];
    var lines = [head.join(",")];
    rows.forEach(function (t, i) {
      var d = t.digits || 5;
      var placed = t.placedTime != null ? t.placedTime : t.entryTime;
      var tp = t.targets && t.targets.length ? t.targets[t.targets.length - 1].price : t.tp;
      lines.push([
        i + 1, t.symbol, t.dir, t.type || "market", iso(placed), iso(t.fillTime || placed),
        t.entry != null ? t.entry.toFixed(d) : "", t.sl.toFixed(d), tp != null ? tp.toFixed(d) : "",
        iso(t.exitTime), t.reason, t.r.toFixed(4), t.risk != null ? t.risk : "", (t.plannedRR || 0).toFixed(2),
        t.lots != null ? t.lots : "", t.cash.toFixed(2), t.costs, (t.mfeR || 0).toFixed(2), (t.maeR || 0).toFixed(2), (t.legs || []).length,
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
    loadSession(S.inst.symbol, picked);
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
    sel.value = session.prefs.costs;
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
    $("customCosts").hidden = sel.value !== "custom";
    sel.onchange = function () {
      session.prefs.costs = this.value;
      $("customCosts").hidden = this.value !== "custom";
      save();
      ticket.refresh();
    };
    $("startBal").onchange = function () {
      var v = Number(String(this.value).trim());
      if (session.book.orders.length || !isFinite(v) || !(v > 0)) { this.value = session.startBalance; return; }
      session.startBalance = v;
      save();
      refresh();
      ticket.refresh();
    };
  }

  async function boot() {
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
    tfSel.innerHTML = manifest.timeframes.map(function (t) {
      return '<option value="' + t.id + '">' + t.label + "</option>";
    }).join("");

    // Priority: a shared link, then the last local session, then a sane default.
    var params = new URLSearchParams(location.search);
    var saved = session;
    var symbol = params.get("sym") || (saved && saved.symbol) || manifest.instruments[0].symbol;
    var tfId = params.get("tf") || (saved && saved.tf) || "5m";
    var inst = D.instrument(symbol) || manifest.instruments[0];
    symbol = inst.symbol;
    var from = params.get("from") || (saved && saved.start) || defaultDate(inst);
    var atParam = parseInt(params.get("at"), 10);   // an invalid ?at= is ignored
    var at = isFinite(atParam) && atParam >= 0 ? atParam : (saved && saved.cursor);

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

    /* A link or default that points at another session must not discard live
       orders saved in this one: reopen the saved session and say why. */
    var differs = session.symbol && session.start && session.cursor != null && D.instrument(session.symbol) &&
      (session.symbol !== symbol || session.start !== from);
    if (differs && session.book.orders.length) {
      show(session.symbol, session.start);
      await loadSession(session.symbol, session.start, session.cursor);
      var live = state();
      if (live.open.length || live.pending.length) {
        toast("You have open orders in " + session.symbol + " " + session.start +
          " — close or cancel them before opening another session.");
        return;
      }
    }
    show(symbol, from);
    await loadSession(symbol, from, at);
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
  $("load").onclick = function () { loadSession($("symbol").value, $("start").value); };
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
    if (!session.journal.length) { toast("The journal is already empty."); return; }
    if (!confirm("Clear all " + session.journal.length + " logged trades? This cannot be undone.")) return;
    session.journal = [];
    refresh();
    toast("Journal cleared.");
  };

  $("symbol").onchange = function () {
    var inst = D.instrument(this.value);
    $("start").min = inst.start;
    $("start").max = inst.end;
    loadSession(this.value, $("start").value);
  };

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
    var spec = { id: d.id, name: d.name, groupId: "drawings", points: Dr.mountPoints(d.points, chartRef()), lock: d.lock, visible: d.visible };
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
      return "<li data-id='" + esc(d.id) + "'><span class='tname'>" + esc(DRAW_LABELS[d.name] || d.name) + " " + (i + 1) + "</span>" +
        "<button data-act='visible' aria-pressed='" + (!d.visible) + "' aria-label='" + (d.visible ? "Hide" : "Show") + "' title='" + (d.visible ? "Hide" : "Show") + "'>" + (d.visible ? "◉" : "○") + "</button>" +
        "<button data-act='lock' aria-pressed='" + d.lock + "' aria-label='" + (d.lock ? "Unlock" : "Lock") + "' title='" + (d.lock ? "Unlock" : "Lock") + "'>" + (d.lock ? "🔒" : "🔓") + "</button>" +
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
    if (b.dataset.act === "lock") after.lock = !d.lock; else after.visible = !d.visible;
    doCmd({ op: "modify", before: d, after: after });
  });

  document.addEventListener("keydown", function (e) {
    var tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if ($("keysDlg").open) return;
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
    if ($("keysDlg").open) return;   // the sheet is modal: its Close button has focus, so Enter/Space must not trade
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (e.key === "?") { e.preventDefault(); openKeys(); }
    else if (e.key === "ArrowLeft" && e.shiftKey) { e.preventDefault(); stepBack(); }
    else if (k === "n" || e.key === "ArrowRight") { e.preventDefault(); stepFwd(); }
    else if (k === " " || e.key === "Spacebar") { e.preventDefault(); toggleAuto(); }
    else if (k === "b") { ticket.setDir("long"); }
    else if (k === "s") { ticket.setDir("short"); }
    else if (k === "r") { randomDate(); }
    else if (k === "j") { jump("session"); }
    else if (k === "e") { (lastState ? lastState.open : []).forEach(function (x) { act(x.order.id, "close", "all"); }); }
    else if (k === "enter") { if (!$("enter").disabled) $("enter").onclick(); }
  });

  window.addEventListener("resize", function () { chart.resize(); });

  if (window.ResizeObserver) new ResizeObserver(function () { chart.resize(); }).observe($("chart"));

  window.__replay = { snapshotName: snapshotName, chart: chart, S: S, D: D, Co: Co, session: session, state: state, place: place, act: act,
    ensureAhead: ensureAhead, advanceTo: advanceTo, onLineDrag: onLineDrag,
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
