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
  var F = window.ReplayFill;
  var $ = function (id) { return document.getElementById(id); };

  var SESSION_BARS = 2880; // 10 trading days of M5 per loaded session
  /* klinecharts 9.8.10 fits the price axis to every bar it holds, not to the
     visible window, so handing it the whole history squashes the candles into
     a few percent of the pane. Keep the charted series to a scroll-back window
     and trim it as replay advances; `S.display` still holds the full fold. */
  var CHART_BARS = 340;
  var CHART_SLACK = 160;

  var S = {
    inst: null, tf: null, tfSec: 300,
    context: [],   // M5 bars before the session start, for higher-timeframe context
    bars: [],      // M5 bars from the session start onward — the replay clock
    display: [],   // `bars` revealed so far, folded into the display timeframe
    cursor: 0,
    dir: "long",
    start: null,   // the date string of the session actually loaded (not the date input)
    timer: null,
    overlays: { zones: [], marks: [], drawings: [] },
    lines: {},     // order id -> [overlay ids] for live order lines
    draft: {},     // the ticket's bracket: {entry, sl, tp} overlay ids
    lastZone: null,
  };

  var O = window.ReplayOrders, St = window.ReplayStore, Co = window.ReplayCosts, P = window.ReplayPositions;
  var storage = (function () {
    try { return window.localStorage; } catch (e) { return { getItem: function () { return null; }, setItem: function () {} }; }
  })();
  var session = St.load(storage);
  var lastState = null;
  function save() { St.save(storage, session); }
  function costsSnap() { return Co.snapshot(session.prefs.costs, session.prefs.custom); }
  function state() { return O.stateAt(session.book, S.bars, S.cursor); }

  /* --- small helpers ------------------------------------------------------ */
  function digits() { return S.inst ? S.inst.digits : 5; }
  function pip() { return S.inst ? S.inst.pip : 0.0001; }
  function fmt(p) { return Number(p).toFixed(digits()); }
  function kbar(b) {
    return { timestamp: b.time * 1000, open: b.open, high: b.high, low: b.low, close: b.close };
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

  var chart = klinecharts.init("chart", { timezone: "UTC" });
  chart.setStyles({
    grid: { horizontal: { color: "#181e28" }, vertical: { color: "#181e28" } },
    candle: {
      bar: {
        upColor: "#4cc286", downColor: "#e0687a",
        upBorderColor: "#4cc286", downBorderColor: "#e0687a",
        upWickColor: "#4cc286", downWickColor: "#e0687a",
      },
      priceMark: { high: { color: "#98a0ad" }, low: { color: "#98a0ad" } },
      tooltip: { showRule: "follow_cross", showType: "standard" },
    },
    xAxis: { axisLine: { color: "#232a37" }, tickText: { color: "#98a0ad" }, tickLine: { color: "#232a37" } },
    yAxis: { axisLine: { color: "#232a37" }, tickText: { color: "#98a0ad" }, tickLine: { color: "#232a37" } },
    crosshair: {
      horizontal: { line: { color: "#3c4653" }, text: { backgroundColor: "#232a37" } },
      vertical: { line: { color: "#3c4653" }, text: { backgroundColor: "#232a37" } },
    },
    overlay: {
      point: { color: "#d9a441", borderColor: "rgba(217,164,65,.35)" },
      line: { color: "#d9a441" },
      text: { color: "#e8eaef", backgroundColor: "#d9a441" },
    },
  });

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
    var key = Math.floor(bar.time / S.tfSec) * S.tfSec;
    var last = list[list.length - 1];
    if (last && last.time === key) {
      if (bar.high > last.high) last.high = bar.high;
      if (bar.low < last.low) last.low = bar.low;
      last.close = bar.close;
      if (!last.session && bar.session) last.session = bar.session;
      return { bar: last, isNew: false };
    }
    var fresh = {
      time: key, open: bar.open, high: bar.high, low: bar.low,
      close: bar.close, session: bar.session,
    };
    list.push(fresh);
    return { bar: fresh, isNew: true };
  }

  /* The tail of `S.display` that the chart is actually holding. */
  function charted() {
    return S.display.slice(-CHART_BARS);
  }

  function applyCharted() {
    var slice = charted();
    chart.applyNewData(slice.map(kbar));
    clearOverlays(["zones"]);
    S.lastZone = null;
    if (shadingOn()) slice.forEach(zoneAdd);
    return slice;
  }

  function render() {
    var revealed = S.context.concat(S.bars.slice(0, S.cursor + 1));
    S.display = D.aggregate(revealed, S.tfSec).map(function (b) {
      return { time: b.time, open: b.open, high: b.high, low: b.low, close: b.close, session: b.session };
    });
    applyCharted();
    redrawBracket();
    S.linesSig = null;
    refresh();
  }

  /* --- draft bracket (the ticket) -------------------------------------------- */
  function removeBracket() {
    Object.keys(S.draft).forEach(function (k) {
      if (S.draft[k]) { chart.removeOverlay(S.draft[k]); S.draft[k] = null; }
    });
    S.draft = {};
  }

  function priceLine(key, value, color, draggable) {
    var b = curBar();
    if (!b) return null;
    return chart.createOverlay({
      name: "priceLine",
      lock: !draggable,
      points: [{ timestamp: b.time * 1000, value: value }],
      styles: { line: { color: color, style: draggable ? "dashed" : "solid" }, text: { backgroundColor: color, color: "#0b0e13" } },
      onPressedMoveStart: function () { dragging = true; return false; },
      onPressedMoveEnd: function (e) {
        dragging = false;
        $(key).value = fmt(e.overlay.points[0].value);
        sizing();
        return false;
      },
    });
  }

  function redrawBracket() {
    if (dragging) return;
    removeBracket();
    var e = parseFloat($("entry").value), sl = parseFloat($("sl").value), tp = parseFloat($("tp").value);
    if (!(e && sl && tp) || !curBar()) return;
    S.draft = {
      entry: priceLine("entry", e, "#d9a441", false),
      sl: priceLine("sl", sl, "#e0687a", true),
      tp: priceLine("tp", tp, "#4cc286", true),
    };
  }

  function mark(ts, value, text) {
    var id = chart.createOverlay({
      name: "simpleAnnotation", lock: true,
      points: [{ timestamp: Math.floor(ts / S.tfSec) * S.tfSec * 1000, value: value }],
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
    } else if (kind === "be") {
      kind = "sl";
      value = row.res.rawFill;
    }
    O.act(session.book, id, S.cursor, kind, value);
    refresh();
  }

  // Replaced by the replay controls (Task 1.10).
  function goClosed(id) { toast("Go to position closed arrives with the replay controls."); }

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
    session.symbol = S.inst.symbol;
    session.tf = S.tf;
    session.start = S.start;
    session.cursor = S.cursor;
    save();
  }

  function renderAccount(st) {
    var bal = session.startBalance + session.journal.filter(function (r) { return !r.legacy; })
      .reduce(function (a, r) { return a + r.cash; }, 0) +
      st.open.reduce(function (a, x) { return a + x.res.realizedCash; }, 0);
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
  document.addEventListener("pointerup", function () { setTimeout(function () { dragging = false; }, 0); });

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
    if (key === "sl") O.act(session.book, id, S.cursor, "sl", v);
    else if (key.indexOf("tp") === 0) {
      var k = parseInt(key.slice(2), 10);
      var ladder = r.res.targets.map(function (t, j) { return { price: j === k ? v : t.price, pct: t.pct }; });
      O.act(session.book, id, S.cursor, "targets", ladder);
    } else if (key === "entry" && r.res.status === "pending") {
      // Moving a resting entry = cancel + re-place at the new level, same brackets.
      O.act(session.book, id, S.cursor, "cancel", null);
      place({ dir: o.dir, type: F.orderType(o.dir, v, curBar().close, pip()) === "limit" ? "limit" : "stop",
        entry: v, sl: r.res.sl, targets: r.res.targets, lots: o.lots, be: o.be, tags: o.tags, model: o.model, session: o.session });
      return;
    }
    refresh();
  }

  /* --- data loading --------------------------------------------------------- */
  function monthOf(dateStr) { return dateStr.slice(0, 7); }

  async function loadSession(symbol, dateStr, cursorAt) {
    /* Loading another symbol or date (or restarting this one) drops the book, so
       refuse while orders are still live and leave the current view alone. */
    var switching = session.symbol !== symbol || session.start !== dateStr || cursorAt == null;
    if (S.bars.length && switching) {
      var live = state();
      if (live.open.length || live.pending.length) {
        toast("Close or cancel open orders before loading another date or symbol.");
        $("symbol").value = S.inst.symbol;
        $("start").value = S.start;
        $("start").min = S.inst.start;
        $("start").max = S.inst.end;
        return;
      }
    }
    stopAuto();
    $("veil").hidden = false;
    $("veil").textContent = "loading " + symbol + "…";

    S.inst = D.instrument(symbol);
    if (!S.inst) { $("veil").textContent = "unknown instrument"; return; }

    /* Without this the chart assumes two decimals and pads the price axis out
       to ten 0.01 ticks — on a pair that moves 14 pips a day the candles end up
       occupying about 5% of the pane. Precision is per instrument: 5 for the
       FX majors, 3 for USDJPY and gold. */
    chart.setPriceVolumePrecision(S.inst.digits, 0);

    var month = monthOf(dateStr);
    if (S.inst.months.indexOf(month) === -1) {
      $("veil").hidden = true;
      toast("No data for " + month + ". Coverage is " + S.inst.start + " to " + S.inst.end + ".");
      return;
    }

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
      return;
    }

    // Everything before the start date is context the trader is allowed to see;
    // that is ~2 months of M5, which is also ~40 daily candles on the D1 view.
    S.context = all.slice(0, from);
    S.bars = all.slice(from, from + SESSION_BARS + 3000); // extra tail so late trades can resolve
    S.cursor = Math.min(cursorAt != null ? cursorAt : 60, S.bars.length - 1);

    if (switching) {
      session.book = O.create(); session.booked = {};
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

    clearOverlays(["zones", "marks", "drawings"]);
    removeBracket();
    render();

    ["next1", "next10", "play", "enter"].forEach(function (id) { $(id).disabled = false; });
    $("veil").hidden = true;

    setDefaults();
    tick();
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

  function setDefaults() {
    var b = curBar();
    if (!b) return;
    var sign = S.dir === "long" ? 1 : -1;
    var stop = defaultStopPips();
    $("entry").value = fmt(b.close);
    $("sl").value = fmt(b.close - sign * stop * pip());
    $("tp").value = fmt(b.close + sign * stop * 2 * pip());
    sizing();
    redrawBracket();
  }

  function sizing() {
    var e = parseFloat($("entry").value), sl = parseFloat($("sl").value), tp = parseFloat($("tp").value);
    var riskPct = (parseFloat($("risk").value) || 1) / 100;
    if (!(e && sl && tp) || e === sl || !S.inst) { $("sizing").textContent = ""; return; }
    var stopPips = Math.abs(e - sl) / pip();
    var rr = Math.abs(tp - e) / Math.abs(e - sl);
    var cash = session.startBalance * riskPct;
    var pv = D.pipValue(S.inst, e);
    var lots = Math.max(Math.floor(cash / (stopPips * pv) / 0.01) * 0.01, 0);
    $("sizing").innerHTML =
      "stop <b>" + stopPips.toFixed(1) + "p</b> · plan <b>" + rr.toFixed(2) + "R</b> · " +
      "<b>" + lots.toFixed(2) + "</b> lots · risk <b>$" + cash.toFixed(0) + "</b>";
  }

  /* --- replay control -------------------------------------------------------- */
  function next(n) {
    for (var k = 0; k < n; k++) {
      if (S.cursor >= S.bars.length - 1 || S.cursor >= SESSION_BARS) { stopAuto(); break; }
      S.cursor++;
      var b = curBar();
      var folded = foldInto(S.display, b);
      // Let the charted window drift past the cap, then trim in one go, so we
      // are not re-applying the whole series on every single bar.
      if (folded.isNew && chart.getDataList().length >= CHART_BARS + CHART_SLACK) {
        applyCharted();
      } else {
        chart.updateData(kbar(folded.bar));
        if (shadingOn()) zoneAdd(folded.bar);
      }
    }
    setDefaults();
    refresh();
    tick();
  }

  function stopAuto() {
    if (S.timer) { clearInterval(S.timer); S.timer = null; $("play").textContent = "Auto"; }
  }
  function toggleAuto() {
    if (S.timer) return stopAuto();
    if ($("next1").disabled) return;
    $("play").textContent = "Pause";
    S.timer = setInterval(function () { next(1); }, parseInt($("speed").value, 10));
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
      return "<tr><td class='l'>" + (i + 1) + "</td><td class='l'>" + t.symbol +
        "</td><td class='l'>" + t.dir + "</td><td class='" + cls + "'>" +
        (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "</td><td>" + t.reason + "</td></tr>";
    }).join("");
    $("logempty").hidden = session.journal.length > 0;

    var s = statsFor(session.journal);
    if (!s) { $("stats").innerHTML = ""; return; }
    var pf = s.profitFactor === Infinity ? "∞" : s.profitFactor.toFixed(2);
    $("stats").innerHTML =
      statCell("Trades", s.n) +
      statCell("Win rate", s.winRate.toFixed(0) + "%") +
      statCell("Total R", (s.total >= 0 ? "+" : "") + s.total.toFixed(1), s.total >= 0 ? "pos" : "neg") +
      statCell("Expectancy", (s.expectancy >= 0 ? "+" : "") + s.expectancy.toFixed(2) + "R", s.expectancy >= 0 ? "pos" : "neg") +
      statCell("Profit factor", pf) +
      statCell("Max DD", "−" + s.maxDD.toFixed(1) + "R");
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
    var shown = Math.min(S.cursor + 1, SESSION_BARS);
    $("clock").innerHTML =
      "bar <b>" + shown + "</b>/" + Math.min(S.bars.length, SESSION_BARS) +
      " · <b>" + iso(b.time) + "</b> UTC · " +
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

  function setDir(dir) {
    S.dir = dir;
    document.querySelectorAll("#dirseg button").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.dir === dir));
    });
    setDefaults();
  }

  function armTool(btn) {
    document.querySelectorAll(".rail button[data-tool]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === btn));
    });
  }

  /* --- boot ---------------------------------------------------------------------- */
  async function boot() {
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
    var at = params.get("at") ? parseInt(params.get("at"), 10) : (saved && saved.cursor);

    S.tf = tfId;
    S.tfSec = D.timeframe(tfId).seconds;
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

  /* --- wiring --------------------------------------------------------------------- */
  $("load").onclick = function () { loadSession($("symbol").value, $("start").value); };
  $("random").onclick = randomDate;
  $("next1").onclick = function () { next(1); };
  $("next10").onclick = function () { next(10); };
  $("play").onclick = toggleAuto;
  $("enter").onclick = function () {
    var b = curBar();
    if (!b) return;
    var e = parseFloat($("entry").value), sl = parseFloat($("sl").value), tp = parseFloat($("tp").value);
    if (!(e && sl && tp) || e === sl) { toast("Set an entry, stop and target first."); return; }
    var long = S.dir === "long";
    if ((long && sl >= e) || (!long && sl <= e)) { toast("A " + S.dir + " stop must sit on the losing side of entry."); return; }
    if ((long && tp <= e) || (!long && tp >= e)) { toast("A " + S.dir + " target must sit on the winning side of entry."); return; }
    var type = F.orderType(S.dir, e, b.close, pip());
    if (type === "stop" && ((long && sl >= b.close) || (!long && sl <= b.close))) {
      toast("That stop order's stop is already through the current price."); return;
    }
    var A = window.ReplayAccount;
    var size = A.sizeOrder({ mode: "pct", value: parseFloat($("risk").value) || 1, base: "initial",
      startBalance: session.startBalance, entry: e, sl: sl, pip: pip(), pipValue: D.pipValue(S.inst, e) });
    if (!(size.lots > 0)) { toast("Risk too small for the minimum lot size."); return; }
    place({ dir: S.dir, type: type, entry: e, sl: sl, targets: [{ price: tp, pct: 1 }], lots: size.lots });
  };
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
    if (S.bars.length) { render(); tick(); }
    session.tf = S.tf;
    save();
  };

  $("speed").onchange = function () {
    if (S.timer) { stopAuto(); toggleAuto(); }
  };

  ["entry", "sl", "tp", "risk"].forEach(function (id) {
    $(id).oninput = function () {
      sizing();
      redrawBracket();
    };
  });

  document.querySelectorAll("#dirseg button").forEach(function (btn) {
    btn.onclick = function () { setDir(btn.dataset.dir); };
  });

  document.querySelectorAll(".rail button[data-tool]").forEach(function (btn) {
    btn.onclick = function () {
      armTool(btn);
      var tool = btn.dataset.tool;
      if (tool === "cursor") return;
      var id = chart.createOverlay({
        name: tool,
        onDrawEnd: function () {
          armTool(document.querySelector('.rail button[data-tool="cursor"]'));
          return false;
        },
      });
      if (id) S.overlays.drawings.push(id);
    };
  });

  $("clearDrawings").onclick = function () { clearOverlays(["drawings"]); };

  document.addEventListener("keydown", function (e) {
    var tag = (e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (k === "n" || e.key === "ArrowRight") { e.preventDefault(); next(1); }
    else if (k === " " || e.key === "Spacebar") { e.preventDefault(); toggleAuto(); }
    else if (k === "b") { setDir("long"); }
    else if (k === "s") { setDir("short"); }
    else if (k === "r") { randomDate(); }
    else if (k === "enter") { if (!$("enter").disabled) $("enter").onclick(); }
  });

  window.addEventListener("resize", function () { chart.resize(); });

  if (window.ResizeObserver) new ResizeObserver(function () { chart.resize(); }).observe($("chart"));

  window.__replay = { chart: chart, S: S, D: D, session: session, state: state, place: place, act: act };
  boot();
})();
