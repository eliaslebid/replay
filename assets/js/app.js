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

  /* --- cost model (client-side port of smc_trading.backtest.costs) -------- */
  var SPREAD_KZ = 1.0;   // pips, inside a killzone (thin, liquid)
  var SPREAD_OFF = 2.5;  // pips, outside one
  var STOP_SLIP = 0.5;   // extra pips given up when a stop triggers
  var ACCOUNT = 100000;  // notional practice account, USD
  var SESSION_BARS = 2880; // 10 trading days of M5 per loaded session
  /* klinecharts 9.8.10 fits the price axis to every bar it holds, not to the
     visible window, so handing it the whole history squashes the candles into
     a few percent of the pane. Keep the charted series to a scroll-back window
     and trim it as replay advances; `S.display` still holds the full fold. */
  var CHART_BARS = 340;
  var CHART_SLACK = 160;
  var STORE_JOURNAL = "smcreplay.journal.v1";
  var STORE_SESSION = "smcreplay.session.v1";

  var S = {
    inst: null, tf: null, tfSec: 300,
    context: [],   // M5 bars before the session start, for higher-timeframe context
    bars: [],      // M5 bars from the session start onward — the replay clock
    display: [],   // `bars` revealed so far, folded into the display timeframe
    cursor: 0,
    dir: "long",
    trade: null, closed: null,
    journal: [],
    timer: null,
    overlays: { zones: [], marks: [], drawings: [] },
    lines: { entry: null, sl: null, tp: null },
    lastZone: null,
  };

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

  function store(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) { /* private mode */ }
  }
  function recall(key, fallback) {
    try {
      var raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : fallback;
    } catch (e) { return fallback; }
  }

  /* --- pessimistic exit pricing ------------------------------------------ */
  function exitPrice(sideSign, level, inKz, isStop) {
    var half = (inKz ? SPREAD_KZ : SPREAD_OFF) / 2;
    var adverse = (half + (isStop ? STOP_SLIP : 0)) * pip();
    return level - sideSign * adverse;
  }

  /* Settle the trade over every M5 bar after placement, with costs. Whether
     and when the order filled comes from ReplayFill — the same function the
     live replay uses — so the booked trade is the one you watched. */
  function priceTrade(t) {
    var side = t.dir === "long" ? 1 : -1;
    var st = F.resolve(t, S.bars, S.bars.length - 1);
    if (st.status === "pending" || st.status === "cancelled") return null;
    var risk = Math.abs(st.fillPrice - t.sl);
    if (!risk) return null;
    var i = st.status === "closed" ? st.exitIdx : S.bars.length - 1;
    var b = S.bars[i];
    var level = st.status === "closed" ? st.exitLevel : b.close;
    var exit = exitPrice(side, level, !!b.session, st.reason === "stop");
    return {
      r: (side * (exit - st.fillPrice)) / risk,
      reason: st.status === "closed" ? st.reason : "open",
      exitTime: b.time,
      fillTime: S.bars[st.fillIdx].time,
      fill: st.fillPrice,
    };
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
  }

  /* --- trade bracket -------------------------------------------------------- */
  function removeBracket() {
    Object.keys(S.lines).forEach(function (k) {
      if (S.lines[k]) { chart.removeOverlay(S.lines[k]); S.lines[k] = null; }
    });
  }

  function priceLine(key, value, color, draggable) {
    var b = curBar();
    if (!b) return null;
    return chart.createOverlay({
      name: "priceLine",
      lock: !draggable,
      points: [{ timestamp: b.time * 1000, value: value }],
      styles: { line: { color: color, style: draggable ? "dashed" : "solid" }, text: { backgroundColor: color, color: "#0b0e13" } },
      onPressedMoveEnd: function (e) {
        var v = e.overlay.points[0].value;
        $(key).value = fmt(v);
        // A live edit applies from the next bar on, never to bars already seen.
        if (S.trade && !S.closed) {
          var ed = { idx: S.cursor };
          ed[key] = v;
          (S.trade.edits = S.trade.edits || []).push(ed);
        }
        sizing();
        return false;
      },
    });
  }

  function redrawBracket() {
    removeBracket();
    var e = parseFloat($("entry").value), sl = parseFloat($("sl").value), tp = parseFloat($("tp").value);
    if (!(e && sl && tp) || !curBar()) return;
    var live = !!(S.trade && !S.closed);
    var pending = !!(S.trade && !S.trade.filled);
    S.lines.entry = priceLine("entry", e, pending ? "#8a93a3" : "#d9a441", false);
    S.lines.sl = priceLine("sl", sl, "#e0687a", !S.trade || live);
    S.lines.tp = priceLine("tp", tp, "#4cc286", !S.trade || live);
  }

  function mark(ts, value, text) {
    var id = chart.createOverlay({
      name: "simpleAnnotation", lock: true,
      points: [{ timestamp: Math.floor(ts / S.tfSec) * S.tfSec * 1000, value: value }],
      extendData: text,
    });
    if (id) S.overlays.marks.push(id);
  }

  /* --- data loading --------------------------------------------------------- */
  function monthOf(dateStr) { return dateStr.slice(0, 7); }

  async function loadSession(symbol, dateStr, cursorAt) {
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
    S.trade = null; S.closed = null;

    clearOverlays(["zones", "marks", "drawings"]);
    removeBracket();
    render();

    ["next1", "next10", "play", "enter"].forEach(function (id) { $(id).disabled = false; });
    $("cancel").disabled = true;
    $("log").disabled = true;
    $("veil").hidden = true;

    setDefaults();
    tick();
    persistSession();
  }

  function persistSession() {
    if (!S.inst) return;
    store(STORE_SESSION, {
      symbol: S.inst.symbol, tf: S.tf, cursor: S.cursor,
      start: $("start").value,
    });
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
    var cash = ACCOUNT * riskPct;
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
      if (S.trade && !S.closed) stepTrade();
    }
    if (!S.trade) setDefaults();
    tick();
    persistSession();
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

  /* --- trades ---------------------------------------------------------------- */
  function enterTrade() {
    var b = curBar();
    if (!b) return;
    var entry = parseFloat($("entry").value), sl = parseFloat($("sl").value), tp = parseFloat($("tp").value);
    if (!(entry && sl && tp) || entry === sl) { toast("Set an entry, stop and target first."); return; }
    var long = S.dir === "long";
    if ((long && sl >= entry) || (!long && sl <= entry)) { toast("A " + S.dir + " stop must sit on the losing side of entry."); return; }
    if ((long && tp <= entry) || (!long && tp >= entry)) { toast("A " + S.dir + " target must sit on the winning side of entry."); return; }

    var type = F.orderType(S.dir, entry, b.close, pip());
    if (type === "market") entry = b.close; // "at the close" means the close
    if (type === "stop" && ((long && sl >= b.close) || (!long && sl <= b.close))) {
      toast("That stop order's stop is already through the current price."); return;
    }

    S.trade = {
      symbol: S.inst.symbol, dir: S.dir, type: type, entry: entry, sl: sl, tp: tp,
      placedIdx: S.cursor, entryTime: b.time, filled: type === "market",
      risk: parseFloat($("risk").value) || 1,
      plannedRR: Math.abs(tp - entry) / Math.abs(entry - sl),
    };
    S.closed = null;
    $("entry").value = fmt(entry);
    $("logmsg").textContent = "";
    redrawBracket();
    if (type === "market") mark(b.time, entry, S.dir.toUpperCase());
    else toast(orderLabel(S.trade) + " placed at " + fmt(entry) + " — waiting for price.");
    $("cancel").disabled = false;
    $("enter").disabled = true;
    $("log").disabled = true;
    tick();
  }

  function orderLabel(t) {
    var side = t.dir === "long" ? "Buy" : "Sell";
    return t.type === "market" ? side : side + " " + t.type;
  }

  function clearTrade() {
    S.trade = null; S.closed = null;
    removeBracket();
    $("cancel").disabled = true;
    $("enter").disabled = false;
    $("log").disabled = true;
    setDefaults();
    tick();
  }

  /* Live replay step — the same ReplayFill walk as the logged price, up to
     the bar on screen. The live R is indicative (no costs); the logged number
     comes from priceTrade(). */
  function stepTrade() {
    var t = S.trade;
    var st = F.resolve(t, S.bars, S.cursor);
    if (!t.filled && st.fillIdx >= 0) {
      t.filled = true;
      t.fillPrice = st.fillPrice;
      mark(S.bars[st.fillIdx].time, st.fillPrice, "FILL " + S.dir.toUpperCase());
      redrawBracket();
    }
    if (st.status === "cancelled") {
      toast(orderLabel(t) + " cancelled — a bar closed beyond the stop before it filled.");
      clearTrade();
      return;
    }
    if (st.status !== "closed") return;
    var r = ((st.exitLevel - st.fillPrice) / Math.abs(st.fillPrice - t.sl)) * (t.dir === "long" ? 1 : -1);
    S.closed = { reason: st.reason, r: r, exitTime: S.bars[st.exitIdx].time };
    mark(S.bars[st.exitIdx].time, st.exitLevel, (r > 0 ? "+" : "") + r.toFixed(1) + "R");
    stopAuto();
    $("log").disabled = false;
  }

  function logTrade() {
    if (!S.trade) return;
    var priced = priceTrade(S.trade);
    if (!priced) { $("logmsg").textContent = "Could not price that trade."; return; }
    S.journal.push({
      symbol: S.trade.symbol, dir: S.trade.dir, type: S.trade.type,
      entry: priced.fill, fillTime: priced.fillTime,
      sl: S.trade.sl, tp: S.trade.tp, entryTime: S.trade.entryTime,
      exitTime: priced.exitTime, reason: priced.reason, r: priced.r,
      risk: S.trade.risk, plannedRR: S.trade.plannedRR, digits: digits(),
      edits: (S.trade.edits || []).length,
    });
    store(STORE_JOURNAL, S.journal);
    renderJournal();
    clearTrade();
    $("logmsg").textContent =
      "Logged " + (priced.r >= 0 ? "+" : "") + priced.r.toFixed(3) + "R (" + priced.reason + ") — spread and slippage included.";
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
    tb.innerHTML = S.journal.map(function (t, i) {
      var cls = t.r > 0 ? "pos" : "neg";
      return "<tr><td class='l'>" + (i + 1) + "</td><td class='l'>" + t.symbol +
        "</td><td class='l'>" + t.dir + "</td><td class='" + cls + "'>" +
        (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "</td><td>" + t.reason + "</td></tr>";
    }).join("");
    $("logempty").hidden = S.journal.length > 0;

    var s = statsFor(S.journal);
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
    if (!S.journal.length) { toast("Nothing to export yet."); return; }
    var head = ["n", "symbol", "direction", "order_type", "placed_time_utc", "fill_time_utc", "entry", "stop", "target",
      "exit_time_utc", "exit_reason", "r_multiple", "risk_pct", "planned_rr"];
    var lines = [head.join(",")];
    S.journal.forEach(function (t, i) {
      lines.push([
        i + 1, t.symbol, t.dir, t.type || "market", iso(t.entryTime), iso(t.fillTime || t.entryTime),
        t.entry.toFixed(t.digits || 5), t.sl.toFixed(t.digits || 5), t.tp.toFixed(t.digits || 5),
        iso(t.exitTime), t.reason, t.r.toFixed(4), t.risk, (t.plannedRR || 0).toFixed(2),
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
    toast("Exported " + S.journal.length + " trades.");
  }

  function shareLink() {
    if (!S.inst) return;
    var url = location.origin + location.pathname +
      "?sym=" + S.inst.symbol + "&tf=" + S.tf + "&from=" + $("start").value + "&at=" + S.cursor;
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

    if (!S.trade) { $("posinfo").textContent = "No open trade."; return; }
    var t = S.trade;
    var html = "<b>" + orderLabel(t).toUpperCase() + "</b> " + t.symbol + " @ " +
      fmt(t.filled ? t.fillPrice || t.entry : t.entry) +
      "<br>stop " + fmt(F.resolve(t, S.bars, S.cursor).sl) + " · target " + fmt((F.resolve(t, S.bars, S.cursor).targets[0] || { price: t.tp }).price) + "<br>";
    if (!t.filled) {
      html += "pending — fills when a later bar trades through " + fmt(t.entry);
    } else if (S.closed) {
      html += "closed <span class='" + (S.closed.r > 0 ? "pos" : "neg") + "'>" +
        (S.closed.r > 0 ? "+" : "") + S.closed.r.toFixed(2) + "R</span> (" + S.closed.reason +
        ") — log it to book the priced fill";
    } else {
      var fp = t.fillPrice || t.entry;
      var run = ((b.close - fp) / Math.abs(fp - t.sl)) * (t.dir === "long" ? 1 : -1);
      html += "open · running <span class='" + (run >= 0 ? "pos" : "neg") + "'>" +
        (run >= 0 ? "+" : "") + run.toFixed(2) + "R</span>";
    }
    $("posinfo").innerHTML = html;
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
    if (!S.trade) setDefaults();
  }

  function armTool(btn) {
    document.querySelectorAll(".rail button[data-tool]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b === btn));
    });
  }

  /* --- boot ---------------------------------------------------------------------- */
  async function boot() {
    S.journal = recall(STORE_JOURNAL, []);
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
    var saved = recall(STORE_SESSION, null);
    var symbol = params.get("sym") || (saved && saved.symbol) || manifest.instruments[0].symbol;
    var tfId = params.get("tf") || (saved && saved.tf) || "5m";
    var inst = D.instrument(symbol) || manifest.instruments[0];
    symbol = inst.symbol;
    var from = params.get("from") || (saved && saved.start) || defaultDate(inst);
    var at = params.get("at") ? parseInt(params.get("at"), 10) : (saved && saved.cursor);

    symSel.value = symbol;
    tfSel.value = tfId;
    S.tf = tfId;
    S.tfSec = D.timeframe(tfId).seconds;
    $("start").value = from;
    $("start").min = inst.start;
    $("start").max = inst.end;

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
  $("enter").onclick = enterTrade;
  $("cancel").onclick = clearTrade;
  $("log").onclick = logTrade;
  $("export").onclick = exportCsv;
  $("share").onclick = shareLink;

  $("reset").onclick = function () {
    if (!S.journal.length) { toast("The journal is already empty."); return; }
    if (!confirm("Clear all " + S.journal.length + " logged trades? This cannot be undone.")) return;
    S.journal = [];
    store(STORE_JOURNAL, S.journal);
    renderJournal();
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
    persistSession();
  };

  $("speed").onchange = function () {
    if (S.timer) { stopAuto(); toggleAuto(); }
  };

  ["entry", "sl", "tp", "risk"].forEach(function (id) {
    $(id).oninput = function () {
      sizing();
      if (!S.trade) redrawBracket();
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
    else if (k === "enter") { if (!$("enter").disabled) enterTrade(); }
  });

  window.addEventListener("resize", function () { chart.resize(); });

  window.__replay = { chart: chart, S: S, D: D };
  boot();
})();
