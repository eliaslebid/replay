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

  /* Above this many bars in one step the chart is given the series once, not bar by bar. */
  var BULK_STEP = 60;

  /* The chart panes (pane.js). Everything below works on the active one through two
     aliases: S, its state (symbol, timeframe, revealed bars, order lines), and chart,
     its ReplayChart. Both are set where the panes are made, under "chart". */
  var panes = [], active = 0, S = null, chart = null;
  function activePane() { return panes[active]; }
  /* Session state that belongs to no one chart. */
  var autoTimer = null;            // the auto-play interval
  var loadedStart = null;          // the date string of the session actually loaded (not the date input)
  var draft = {}, draftSig = null; // the ticket's preview lines on the active chart: {entry, sl, tp: [ids]}
  var keepId = null;               // set while keep-drawing holds a tool armed after a drawing

  var O = window.ReplayOrders, St = window.ReplayStore, Co = window.ReplayCosts, P = window.ReplayPositions;
  var Dr = window.ReplayDrawings;
  var stack = Dr.createStack(200);
  var moving = {};          // overlay id -> drawing as it was when a drag started
  var Tools = window.ReplayTools;
  var storage = (function () {
    try { return window.localStorage; } catch (e) { return { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} }; }
  })();
  var Se = window.ReplaySessions;
  var wanted = new URLSearchParams(location.search).get("s");
  var session = (wanted && St.load(storage, wanted)) || St.load(storage);
  if (wanted && session.id === wanted) Se.setCurrent(storage, wanted);
  $("sessLink").textContent = session.name;
  $("sessLink").title = "Sessions: " + session.name;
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
    toast("Browser storage is full — export old sessions and delete them on the Sessions page.", "warn");
  }
  /* Every session symbol's bars: { inst, context, bars, base }. `context` is always M5;
     `bars` runs from the session start at `base` seconds (60 on the M1 clock, 300 on M5)
     and is append-only, so the indices orders.js derives stay valid. S.inst, S.context
     and S.bars alias the charted symbol's entry. */
  var SER = Object.create(null);
  /* The reference series (the dollar index), in the same shape, or null. It is not a session
     symbol: it is never in SER, the book or the watchlist, and never decides the clock. */
  var REF = null, refJob = 0;
  /* The length in seconds of one clock bar. A session's clock never changes once started. */
  function base() { return D.baseSeconds(session.clock); }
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
  function curBar() { return S.bars[S.cursor]; }
  function iso(ts) { return new Date(ts * 1000).toISOString().replace("T", " ").slice(0, 16); }

  /* A journal row's first cell: its number, and the pencil when the trade has notes (fixed markup only). */
  function noteCell(i, t) {
    return (i + 1) + (t.notes ? " <span class='jnote' role='img' aria-label='Has notes' title='Has notes'>" + Icons.svg("pencil") + "</span>" : "");
  }

  var toastTimer = null;
  /* kind "warn": a refusal or a failure (an amber warning sign); otherwise news (a green check). */
  function toast(msg, kind) {
    var el = $("toast"), text = document.createElement("span");
    el.innerHTML = Icons.svg(kind === "warn" ? "warn" : "check");   // a fixed icon; the message only ever as text
    text.textContent = msg;
    el.appendChild(text);
    el.classList.toggle("warn", kind === "warn");
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 3200);
  }

  /* --- chart -------------------------------------------------------------- */
  /* The text of the range tools, from a drawing's stored points, on the pane view `v`. */
  function priceLabel(points, v) {
    v = v || S;
    var pp = v.inst ? v.inst.pip : 0.0001;
    return Dr.priceRangeText(points[0].value, points[1].value, pp, v.inst ? D.pipValue(v.inst, points[1].value) : 10);
  }
  /* D1/W1/MN candles are not a fixed length, so there the bars are counted, not divided. */
  function dateLabel(points, v) {
    v = v || S;
    var t0 = points[0].timestamp / 1000, t1 = points[1].timestamp / 1000;
    var n = typeof v.unit === "number" ? null
      : Dr.countCandles(v.display.map(function (b) { return b.time; }), t0, t1, v.tfSec);
    return Dr.dateRangeText(t0, t1, v.tfSec, n);
  }
  /* The same on the reference pane: index points and percent, as it has no pips or lots. */
  function refPriceLabel(points, v) {
    return Dr.pointRangeText(points[0].value, points[1].value, v.ref ? v.ref.inst.digits : 3);
  }

  /* --- long / short position tool ---------------------------------------------
     One click places it; the stop and target handles are dragged from there.
     "Place order" prefills the ticket (never places). */
  /* Signed reward and risk: both must be positive for the stop to lose and the target to win. */
  function positionLevels(dir, p) {
    var sign = dir === "long" ? 1 : -1;
    var reward = sign * (p[2].value - p[0].value), risk = sign * (p[0].value - p[1].value);
    return { ok: reward > 0 && risk > 0, reward: reward, risk: risk };
  }

  /* Pixel offset of the chart canvas inside .chartwrap (the menu and button live in the wrap). */
  function chartOffset() {
    var host = activePane().host;
    var w = host.closest(".chartwrap").getBoundingClientRect(), c = host.getBoundingClientRect();
    return { x: c.left - w.left, y: c.top - w.top };
  }
  function showPlace(ov) {
    var p = ov.points;
    // The dollar index is not traded here: a position drawn on its pane only measures.
    if (ov.ref) { $("posPlace").hidden = true; return; }
    if (!p || p.length < 3) return;
    var dir = ov.name === "longPosition" ? "long" : "short";
    if (!positionLevels(dir, p).ok) { $("posPlace").hidden = true; return; }
    var px = chart.convertToPixel([p[0]])[0];
    if (!px || px.x == null || px.y == null || !isFinite(px.x) || !isFinite(px.y)) return;
    var off = chartOffset(), btn = $("posPlace");
    btn.style.left = (off.x + px.x) + "px";
    btn.style.top = Math.max(0, off.y + px.y - 28) + "px";
    btn.hidden = false;
    var lv = { dir: dir, entry: p[0].value, sl: p[1].value, tp: p[2].value };
    btn.onclick = function () {
      btn.hidden = true;
      showOrder();
      ticket.setDraftFromLevels(lv);
    };
  }

  var PALETTES = {
    dark: { grid: "#181e28", axis: "#232a37", text: "#98a0ad", cross: "#3c4653", crossBg: "#232a37", bg: "#0b0e13" },
    light: { grid: "#e6e6df", axis: "#d4d4cc", text: "#4b5361", cross: "#9aa1ab", crossBg: "#6b7483", bg: "#f7f7f4" },
  };
  var zoneWarned = false;
  /* Make pane k: its element (pane 0's is in the page), its header and its chart, with the
     session's chart settings applied. It takes no drawing or order-line input until it is
     made the active pane. */
  function makePane(k) {
    var box = $("panes"), el = box.querySelector('.pane[data-k="' + k + '"]');
    if (!el) {
      el = document.createElement("div");
      el.className = "pane";
      el.dataset.k = String(k);
      var host = document.createElement("div");
      host.id = "chart" + k;
      host.tabIndex = -1;
      el.appendChild(host);
      box.appendChild(el);
    }
    var p = window.ReplayPane.create(el, {
      k: k,
      chart: {
        pip: function () { return p.view.inst ? p.view.inst.pip : 0.0001; },
        rangeText: function (name, points, onRef) {
          return points.length < 2 ? null
            : { price: onRef ? refPriceLabel(points, p.view) : priceLabel(points, p.view), date: dateLabel(points, p.view) };
        },
        onZoneFallback: function (zone) {
          if (zoneWarned) return;
          zoneWarned = true;
          toast("The clocks of " + zone + " go back inside these bars, so the chart axis stays in UTC here.", "warn");
        },
      },
      // The drawings are keyed by the same unit and zone as the bars.
      onCharted: function (q) { if (q.view.inst) mountAll(q); },
    });
    makeHead(p);
    setupChart(p);
    p.legend = LEG.create(p.host, legendHandlers);
    syncLegend(p);
    if (REF) { p.setReference(REF); p.view.refShown = !!session.prefs.dxy; }   // charted by its first render
    return p;
  }
  /* Pane k's header: its own symbol and timeframe (shown with more than one chart). */
  function makeHead(p) {
    var head = document.createElement("div"), n = p.k + 1;
    head.className = "panehead";
    head.innerHTML = "<select id='paneSym" + p.k + "' aria-label='Chart " + n + " instrument'></select>" +
      "<select id='paneTf" + p.k + "' aria-label='Chart " + n + " timeframe'></select>";
    p.el.appendChild(head);
    p.head = head;
    p.symSel = head.firstChild;
    p.tfSel = head.lastChild;
    p.symSel.onchange = function () { paneSymbol(p, this.value); };
    p.tfSel.onchange = function () { paneTimeframe(p, this.value); };
    fillHead(p);
  }
  var instruments = [];   // the manifest's symbols, once boot has read it
  function fillHead(p) {
    var v = p.view;
    p.symSel.innerHTML = instruments.map(function (s) { return '<option value="' + esc(s) + '">' + esc(s) + "</option>"; }).join("");
    p.tfSel.innerHTML = instruments.length ? tfOptions(D.timeframes(session.clock === "m1" ? "m1" : "m5")) : "";
    if (v.inst) p.symSel.value = v.inst.symbol;
    if (v.tf) p.tfSel.value = v.tf;
  }
  function syncHead(p) {
    if (p.view.inst) p.symSel.value = p.view.inst.symbol;
    if (p.view.tf) p.tfSel.value = p.view.tf;
  }
  /* The candle style is kept for this browser, not per session. */
  var CANDLE_KEY = "smcreplay.candles";
  function candleStyle() {
    var raw = null;
    try { raw = JSON.parse(storage.getItem(CANDLE_KEY)); } catch (e) { raw = null; }
    return window.ReplayChart.cleanCandles(raw);
  }
  /* The session's chart settings and the app's listeners, on a new pane's chart. */
  function setupChart(p) {
    var c = p.chart, host = p.host;
    p.applyTheme(PALETTES[session.prefs.theme === "light" ? "light" : "dark"]);
    p.applyTz(tzName());
    p.applyScale(scaleName());
    p.applyCandles(candleStyle());
    p.applyChartType(session.prefs.chartType);
    c.setKeepDrawing(session.prefs.keepDrawing);
    c.setMagnet(magnetMode());
    c.on(chartHandlers(p));
    c.onCrosshair(function (ts, price) { mirrorCrosshair(p, ts, price); legendAt(p); });
    c.setInteractive(false);
    // A press on a pane that is not the active one only makes it active: it stops here, so
    // the chart never takes it as the start of a line drag, a selection or a drawing.
    p.el.addEventListener("pointerdown", function (e) {
      if (p === activePane()) return;
      activate(panes.indexOf(p));
      e.stopPropagation();
    }, true);
    host.addEventListener("contextmenu", function (e) { chartMenu(p, e); });
    // A stale Place-order button must not outlive the position it belongs to.
    host.addEventListener("pointerdown", function () { $("posPlace").hidden = true; }, true);
    host.addEventListener("wheel", hideChartPopups, { passive: true });
  }

  /* The chart overlay menu and Place-order button hold prices from one viewport/session;
     they are dropped whenever the chart is redrawn or the drawings go away. */
  function hideChartPopups() { $("posPlace").hidden = true; $("ctxmenu").hidden = true; }

  /* --- rendering ----------------------------------------------------------- */
  /* A pane that is not the active one, redrawn at the clock: its candles, indicators,
     drawings (mounted by applyCharted), volume and order lines. */
  function renderPane(p) {
    if (p === activePane()) { render(); return; }
    var v = p.view;
    if (!v.inst) return;
    v.cursor = Math.max(0, O.idxAt(v.bars, session.clockTs));
    p.render();
    drawIndicators(p);
    applyPaneVol(p);
    v.linesSig = null;
    if (lastState) drawLines(p, lastState);
  }
  function renderOthers() { panes.forEach(function (p) { if (p !== activePane()) renderPane(p); }); }
  /* Fold a pane that is not the active one forward to the clock. A run of more than
     BULK_STEP bars charts once at the end, as the active pane's does. Returns the bars moved. */
  function advancePane(p) {
    var v = p.view;
    if (!v.inst || p === activePane()) return 0;
    var to = O.idxAt(v.bars, session.clockTs), moved = to - v.cursor, bulk = moved > BULK_STEP;
    if (moved <= 0) return 0;
    while (v.cursor < to) { v.cursor++; p.step(v.bars[v.cursor], bulk); }
    if (bulk) p.applyCharted();
    return moved;
  }

  /* The active pane redraws its chart from the cursor; the order lines and the panel follow. */
  function render() {
    hideChartPopups();
    activePane().render();
    drawIndicators(activePane());
    removeBracket();
    S.linesSig = null;
    refresh();
    if (ticket) ticket.refresh();
  }

  /* --- draft bracket (the ticket) -------------------------------------------- */
  function removeBracket() {
    ["entry", "sl"].forEach(function (k) {
      if (draft[k]) chart.removePriceLine(draft[k]);
    });
    (draft.tp || []).forEach(function (id) { if (id) chart.removePriceLine(id); });
    draft = {};
    draftSig = null;
  }

  function priceLineDraft(v, color) {
    return chart.addPriceLine({ value: v, color: color, style: "dotted" });
  }

  /* The ticket's preview lines. Rebuilt only when a level or the bar changed, so
     a click on the ticket never races a redraw. */
  function drawDraft(o) {
    if (!o || !curBar()) { if (draftSig) removeBracket(); return; }
    var sig = [curBar().time, o.entry, o.sl].concat(o.targets.map(function (t) { return t.price; })).join(":");
    if (sig === draftSig) return;
    removeBracket();
    draftSig = sig;
    draft.entry = priceLineDraft(o.entry, "#8a93a3");
    draft.sl = priceLineDraft(o.sl, "#e0687a");
    draft.tp = o.targets.map(function (t) { return priceLineDraft(t.price, "#4cc286"); });
  }


  /* --- order book ------------------------------------------------------------- */
  function place(o) {
    var b = curBar();
    if (!b || checkStale()) return null;
    if (session.status === "failed") { toast("This session failed its prop rules — ordering is off.", "warn"); return null; }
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
    if (!D.nextMonth(sym, iso(last.time).slice(0, 7), D.tfOf(session.clock))) return false;
    toast("Still loading " + sym + " bars — try again in a moment.", "warn");
    if (SER[sym]) safeExtend(SER[sym], session.clockTs).then(function () { refresh(); });
    return true;
  }
  /* A refused edit: say why and snap any dragged line back to its level. */
  function reject(msg) {
    toast(msg, "warn");
    S.linesSig = null;
    refresh();
  }

  var Sh = window.ReplayShots;
  /* The chart as it stands when the trade is booked. Only when the trade's own symbol is
     the one on screen; otherwise the picture would be of another instrument. */
  function snapshot(row) {
    if (!S.inst || row.symbol !== S.inst.symbol) return;
    var url;
    try { url = chart.picture(); }
    catch (e) { return; }
    Sh.shrink(url).then(function (blob) { return Sh.put(Sh.key(session.id, row), blob); }).catch(function () {});
  }

  /* Book every newly closed order into the journal (once). refresh() does this on every
     redraw; a prop session also does it bar by bar, so the balance is current at each bar. */
  function bookClosed(st) {
    st.closed.forEach(function (x) {
      if (session.booked[x.order.id]) return;
      session.booked[x.order.id] = true;
      var row = O.journalRow(x.order, x.res, x.bars, session.clock);
      session.journal.push(row);
      panes.forEach(function (p) {
        if (p.view.inst && x.order.symbol === p.view.inst.symbol) {
          p.mark(x.bars[x.res.exitIdx].time, x.res.exitLevel, (x.res.r >= 0 ? "+" : "") + x.res.r.toFixed(1) + "R");
        }
      });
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
    var bal = balanceOf(lastState), eq = bal + (lastState ? lastState.floating : 0);
    var bars = UI.propBars({ start: c0, dayRef: ps ? ps.dayStartRef : c0, dailyFloor: ps ? ps.dailyFloor : c0 - session.prop.dailyLossPct * c0,
      maxFloor: c0 * (1 - session.prop.maxLossPct), target: session.prop.targetPct > 0 ? c0 * (1 + session.prop.targetPct) : null, equity: eq, balance: bal });
    $("propTargetBar").hidden = bars.target == null;   // no target: the row reads "none" with no bar under it
    [["propDailyBar", bars.daily], ["propMaxBar", bars.max], ["propTargetBar", bars.target || 0]].forEach(function (b) {
      $(b[0]).setAttribute("aria-valuenow", String(b[1]));
      $(b[0]).firstElementChild.style.width = b[1] + "%";
    });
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
    session.start = loadedStart;
    recordLayout();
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
    var eye = hide ? "eyeoff" : "eye";
    if ($("hideBal").getAttribute("data-icon") !== eye) { $("hideBal").setAttribute("data-icon", eye); $("hideBal").innerHTML = Icons.svg(eye); }
    renderQuotes();
  }
  /* The quick order's quotes are what its market orders fill at: a market order opens on the bar it
     is placed on, at that bar's close, through the cost model with the market flag (fill.js, open()
     for type "market"), so half the spread and the market slippage, against the trader either way. */
  function renderQuotes() {
    var b = curBar();
    if (!b || !S.inst) { $("qBid").textContent = $("qAsk").textContent = $("tBid").textContent = $("tAsk").textContent = $("tSpread").textContent = "—"; return; }
    var m = Co.model(costsSnap(), pip()), kz = !!b.session;
    var bid = m.entryPrice(-1, b.close, kz, true).toFixed(digits()), ask = m.entryPrice(1, b.close, kz, true).toFixed(digits());
    $("qBid").textContent = $("tBid").textContent = bid;   // a quick sell; the ticket's SELL shows the same
    $("qAsk").textContent = $("tAsk").textContent = ask;   // a quick buy
    $("tSpread").textContent = ((parseFloat(ask) - parseFloat(bid)) / pip()).toFixed(1);
  }

  /* The ticket's entry steppers: one pip a press, then an input event so the ticket recomputes.
     Off while the type is Market (the entry is the close then). */
  function syncSteps() {
    var on = document.querySelector('#typeseg button[aria-pressed="true"]'), market = !on || on.dataset.type === "market";
    document.querySelectorAll(".ticket button[data-step]").forEach(function (b) { b.disabled = market; });
  }
  document.querySelectorAll(".ticket button[data-step]").forEach(function (b) {
    b.addEventListener("click", function () {
      var e = $("entry"), v = parseFloat(e.value), c = curBar();
      if (!isFinite(v)) { if (!c) return; v = c.close; }
      e.value = Math.max(pip(), v + +b.dataset.step * pip()).toFixed(digits());   // never below one pip
      e.dispatchEvent(new Event("input", { bubbles: true }));
    });
  });
  new MutationObserver(syncSteps).observe($("typeseg"), { subtree: true, attributes: true, attributeFilter: ["aria-pressed"] });
  syncSteps();
  /* A quick-risk chip is pressed while the size is that % risk. */
  function syncRisk() {
    var pct = $("sizeMode").value === "pct", v = parseFloat($("sizeValue").value);
    document.querySelectorAll("#riskQuick button[data-risk]").forEach(function (b) { b.setAttribute("aria-pressed", String(pct && +b.dataset.risk === v)); });
  }
  $("riskQuick").addEventListener("click", syncRisk);
  $("sizeValue").addEventListener("input", syncRisk);
  $("sizeMode").addEventListener("change", syncRisk);
  syncRisk();

  /* Live lines for every open or pending order; the ticket's draft bracket is separate. */
  /* The lines are only rebuilt when a level actually changed: recreating them on
     every bar would drop a line mid-drag. Never touch them while one is held. */
  var dragging = false;
  function endDrag() { setTimeout(function () { dragging = false; }, 0); }
  document.addEventListener("pointerup", endDrag);
  document.addEventListener("pointercancel", endDrag);

  /* The order lines of pane `p`: every open or pending order on the symbol it charts. */
  function lineSpecs(st, p) {
    var specs = [], sym = p.view.inst.symbol;
    st.open.concat(st.pending).forEach(function (x) {
      if (x.order.symbol !== sym) return;
      var o = x.order, r = x.res, live = r.status === "open";
      specs.push({ id: o.id, key: "entry", value: live ? r.fillPrice : o.entry, color: live ? "#d9a441" : "#8a93a3", draggable: !live });
      specs.push({ id: o.id, key: "sl", value: r.sl, color: "#e0687a", draggable: true });
      r.targets.forEach(function (t, k) { specs.push({ id: o.id, key: "tp" + k, value: t.price, color: "#4cc286", draggable: true }); });
    });
    return specs;
  }

  /* Every pane charting an order's symbol draws its lines; only the active pane's chart
     lets them be dragged (chartkit's setInteractive). */
  function drawOrderLines(st) { panes.forEach(function (p) { drawLines(p, st); }); }
  function drawLines(p, st) {
    var v = p.view;
    if (dragging || !v.inst) return;
    var specs = lineSpecs(st, p);
    var sig = specs.map(function (c) { return [c.id, c.key, c.value, c.draggable].join(":"); }).join("|");
    if (sig === v.linesSig) return;
    v.linesSig = sig;
    dropLines(p);
    specs.forEach(function (c) {
      var ov = liveLine(p, c.id, c.key, c.value, c.color, c.draggable);
      if (ov) (v.lines[c.id] = v.lines[c.id] || []).push(ov);
    });
  }

  /* Take the order lines off pane `p` (the active one when absent). */
  function dropLines(p) {
    p = p || activePane();
    var v = p.view;
    Object.keys(v.lines).forEach(function (k) { v.lines[k].forEach(function (id) { p.chart.removePriceLine(id); }); });
    v.lines = {};
  }
  function liveLine(p, id, key, value, color, draggable) {
    return p.chart.addPriceLine({
      value: value, color: color, style: draggable ? "dashed" : "solid", draggable: draggable,
      onMoveStart: function () { dragging = true; },
      onMoveEnd: function (v) { dragging = false; onLineDrag(id, key, v); },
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
    $("start").value = loadedStart;
    $("start").min = S.inst.start;
    $("start").max = S.inst.end;
  }

  /* One symbol's bars for a session on `clock` that starts on `dateStr`, covering
     `untilTs` (a resumed clock) when given. Throws with a message fit for a toast. */
  async function loadSeries(symbol, dateStr, untilTs, clock) {
    var bad = validSymbol(symbol, dateStr);
    if (bad) throw new Error(bad);
    var inst = D.instrument(symbol), month = monthOf(dateStr);
    var startTs = Date.parse(dateStr + "T00:00:00Z") / 1000;
    function before(b) { return b.time < startTs; }
    function after(b) { return b.time >= startTs; }
    // Everything before the start date is context the trader is allowed to see;
    // that is ~2 months of M5, which is also ~40 daily candles on the D1 view.
    var ser;
    if (clock === "m1") {
      var parts = await Promise.all([D.loadWindow(symbol, month, 2, 0), D.loadWindow(symbol, month, 0, 1, "1m")]);
      ser = { inst: inst, context: parts[0].filter(before), bars: parts[1].filter(after), base: D.baseSeconds("m1") };
    } else {
      var all = await D.loadWindow(symbol, month, 2, 2);
      ser = { inst: inst, context: all.filter(before), bars: all.filter(after), base: D.baseSeconds("m5") };
    }
    if (!ser.bars.length) throw new Error("No " + symbol + " bars on or after " + dateStr + ".");
    await extendSeries(ser, untilTs);
    return ser;
  }
  /* Append months until `ts` is covered with two days to spare. Append-only. ensureAhead
     may grow the same (charted) array meanwhile, so the end is re-read after each await. */
  async function extendSeries(ser, ts) {
    for (var k = 0; k < 36; k++) {
      var bars = ser.bars, last = bars[bars.length - 1].time;
      if (ts == null || last >= ts + 2 * 86400) return true;
      var tf = ser.base === 60 ? "1m" : "5m";   // an M1 series stops at the instrument's m1_end
      var nm = D.nextMonth(ser.inst.symbol, iso(last).slice(0, 7), tf);
      if (!nm) return false;
      var more = await D.loadChunk(ser.inst.symbol, nm, tf);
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
      toast("Could not load more " + ser.inst.symbol + " bars: " + (err && err.message ? err.message : err), "warn");
      return false;
    });
  }
  function extendOthers(ts) {
    var list = Object.keys(SER).map(function (k) { return SER[k]; });
    if (REF) list.push(REF);
    return Promise.all(list.map(function (ser) {
      return extendSeries(ser, ts).catch(function () { return false; });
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
     index into the charted symbol. `clk` ("m1" | "m5") forces a restarted session's clock;
     otherwise a link with `at` is M5 (every link before 0.7.0 counted M5 bars) and anything
     else follows the data. Returns false, leaving the screen as it was, on refusal
     or failure. */
  async function openSession(dateStr, chartSym, at, restart, clk) {
    if (checkStale()) { restoreInputs(); return false; }
    if (restart && propStarted()) {
      toast(NO_PROP_RESTART, "warn");
      restoreInputs();
      return false;
    }
    if (restart) {
      var live = state();
      if (live.open.length || live.pending.length) {
        toast("Close or cancel open orders before loading another date.", "warn");
        restoreInputs();
        return false;
      }
    }
    var bad = validSymbol(chartSym, dateStr);
    if (bad) { toast(bad, "warn"); restoreInputs(); return false; }

    stopAuto();
    // Drop the shown drawings, their history and any armed tool before waiting, so
    // nothing done while the bars load can land in either symbol's list.
    panes.forEach(unmountAll);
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
    var given = at != null && isFinite(at), otherClock = false;
    var clock = session.clock === "m1" ? "m1" : "m5";
    if (restart) {
      var fits = D.clockFor(syms, dateStr);
      clock = clk === "m1" || clk === "m5" ? clk : given ? "m5" : fits;
      if (clock === "m1" && fits === "m5") clock = "m5";   // forced M1 the data cannot serve
    } else {
      // A link made on the other clock counts bars this session does not have: its at= is ignored.
      var linkClock = clk === "m1" || clk === "m5" ? clk : given ? "m5" : null;
      otherClock = !!linkClock && linkClock !== clock;
      if (otherClock) given = false;
    }
    var until = restart ? null : session.clockTs;
    var results = await Promise.all(syms.map(function (sym) {
      return loadSeries(sym, dateStr, until, clock).then(function (ser) { return { ser: ser }; },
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
      toast(fatal.message, "warn");
      restoreInputs();
      if (S.inst) panes.forEach(mountAll);
      return false;
    }
    if (dropped.length) toast("Removed " + dropped.join(", ") + " from this session: " + results[syms.indexOf(dropped[0])].err.message, "warn");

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
        toast("Could not load the bars this session needs — it was left unchanged. Reload to try again.", "warn");
        restoreInputs();
        if (S.inst) panes.forEach(mountAll);
        return false;
      }
    }

    SER = loaded;
    REF = null;   // it belonged to the session date being replaced; syncRef() loads this one's below
    refJob += 1;
    panes.forEach(function (p) { p.setReference(null); });
    session.symbols = kept;
    activePane().setSeries(SER[chartSym], session.clockTs);   // the cursor is placed below, once the clock is known

    if (restart) {
      var seq = session.book.seq;
      session.book = O.create(); session.book.seq = seq; session.booked = {};
      session.propState = null;
      session.clock = clock;
      delete session.cursor;   // a 0.5.0 cursor belongs to the dropped book
      // Without a link the clock starts on M5 bar 60, or on M1 at the last minute of that bar,
      // so both clocks show the same complete 5-minute candle (60 on M5, 304 on M1).
      var per = D.baseSeconds("m5") / base(), want = given ? at : 60 * per + (per - 1);
      // A share link's at= can sit past the initial window: load the months it needs first.
      while (want > S.bars.length - 1) {
        if (!(await safeExtend(SER[chartSym], S.bars[S.bars.length - 1].time))) break;
        if (my !== epoch) return false;
      }
      session.clockTs = S.bars[Math.min(want, S.bars.length - 1)].time;
      await extendOthers(session.clockTs);
    } else {
      session.clock = clock;   // unchanged: the stored clock (store.js backfills M5 for older sessions)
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
    loadedStart = session.start = dateStr;
    session.symbol = chartSym;
    lastState = null;
    dragging = false;
    panes.forEach(function (p) {
      dropLines(p);
      p.view.linesSig = null;
      p.clearMarks();   // the session bands are redrawn by render()
      unmountAll(p);
    });
    stack.clear();
    removeBracket();
    restoreInputs();
    syncCostSel();
    fillClockControls();
    render();   // mounts this symbol's drawings (applyCharted)
    syncPassive(chartSym);

    ["next1", "next10", "play", "enter", "qBuy", "qSell"].forEach(function (id) { $(id).disabled = false; });
    renderProp();
    applyLock();
    $("veil").hidden = true;

    ticket.resetDefaults();
    tick();
    applyVol();
    renderWatch();
    if (otherClock) toast("That link was made on the other clock — open it in a new session.", "warn");
    syncRef();   // not awaited: the session is usable while the dollar index loads
    return true;
  }

  /* --- the reference series: the dollar index beside the session ------------------------
     Loaded when its pane or the SMT indicator is on, for the session's date and up to its
     clock, on the session's clock where it has those bars (M5 otherwise, revealed five
     minutes late by D.closedIdx). Every pane folds it to its own timeframe. */
  function refWanted() { return !!(session.prefs.dxy || session.prefs.ind.smt); }
  /* Why this session cannot show the reference, or null. */
  function refBlocked() {
    var inst = D.reference();
    if (!inst) return "This data set has no dollar index.";
    if (loadedStart && inst.months.indexOf(monthOf(loadedStart)) === -1) {
      return "No " + inst.symbol + " data for " + monthOf(loadedStart) + ". Coverage is " + inst.start + " to " + inst.end + ".";
    }
    return null;
  }
  /* Pane `p` with the reference it should have: attached or dropped, its sub-pane on or off, SMT
     redrawn. The drawings made on the sub-pane come and go with it. */
  function attachRef(p) {
    var had = refOn(p);
    p.setReference(REF);
    p.drawReference(!!REF && !!session.prefs.dxy);
    if (p.view.inst && had !== refOn(p)) mountAll(p);
    drawIndicators(p);
  }
  function refChrome() {
    var why = S && S.inst ? refBlocked() : "Load a session first.", btn = $("dxyBtn");
    btn.disabled = !!why;
    btn.setAttribute("aria-pressed", String(!why && !!session.prefs.dxy));
    btn.title = why || "Dollar index pane (Dukascopy DOLLAR.IDX/USD), on this chart's time axis";
    $("indSmt").disabled = !!why;
    if (why) $("indSmt").title = why; else $("indSmt").removeAttribute("title");
    paintIndRows();
  }
  /* Bring the reference in line with the settings: load it, show or hide its pane, or drop it. */
  async function syncRef() {
    var job = ++refJob;
    refChrome();
    if (!S.inst) return;
    if (!refWanted() || refBlocked()) {
      REF = null;
      panes.forEach(attachRef);
      return;
    }
    if (!REF) {
      var inst = D.reference(), my = epoch, ser;
      var clock = session.clock === "m1" && D.hasM1(inst.symbol, loadedStart) ? "m1" : "m5";
      try { ser = await loadSeries(inst.symbol, loadedStart, session.clockTs, clock); }
      catch (err) {
        if (job === refJob && my === epoch) toast("Could not load " + inst.symbol + ": " + (err && err.message ? err.message : err), "warn");
        return;
      }
      // Superseded: another session was opened, or the settings changed again while it loaded.
      if (job !== refJob || my !== epoch) return;
      REF = ser;
    }
    panes.forEach(attachRef);
  }

  /* Load a symbol into the session (as chartSymbol does) unless it is there already.
     True once SER holds it, with the veil left up after a load for the caller to drop
     once it has charted the symbol; false when refused or failed (said in a toast); null
     when a session load replaced everything meanwhile. */
  async function ensureSymbol(sym) {
    if (SER[sym]) return true;
    if (loading()) return false;   // a session or another symbol is still loading
    var bad = validSymbol(sym, loadedStart);
    if (bad) { toast(bad, "warn"); return false; }
    if (session.clock === "m1" && !D.hasM1(sym, loadedStart)) {
      toast(sym + " has no 1-minute bars for this date, and this session runs on the 1-minute clock.", "warn");
      return false;
    }
    var my = epoch;
    stopAuto();   // the clock must not run on while the new symbol loads
    $("veil").hidden = false;
    $("veil").textContent = "loading " + sym + "…";
    var ser;
    try { ser = await loadSeries(sym, loadedStart, session.clockTs, session.clock); }
    catch (err) { if (my === epoch) { $("veil").hidden = true; toast(err.message, "warn"); return false; } return null; }
    if (my !== epoch) return null;
    if (!SER[sym]) SER[sym] = ser;
    if (session.symbols.indexOf(sym) === -1) session.symbols.push(sym);
    return true;
  }

  /* Chart another symbol of the session on the active pane (adding it when new). The
     clock, the book and every other series stay as they are. With symbol sync on, every
     pane follows. */
  async function chartSymbol(sym) {
    if (S.inst && sym === S.inst.symbol) return;
    if (loading()) { restoreInputs(); return; }   // a session or another symbol is still loading
    var ok = await ensureSymbol(sym);
    if (ok === false) restoreInputs();
    if (!ok) return;
    $("veil").hidden = true;
    if (S.inst && sym === S.inst.symbol) return;
    stopAuto();
    setPane(activePane(), sym, null);
    if (session.layout.sync.symbol) panes.forEach(function (p) { if (p !== activePane()) setPane(p, sym, null); });
    refresh();
  }
  /* Show `sym` (already in SER) at timeframe `tf` (null: unchanged) on pane `p`. `force`
     re-reads the series even for the same symbol (a session load replaced SER). */
  function setPane(p, sym, tf, force) {
    var v = p.view, mine = p === activePane(), newSym = force || !v.inst || v.inst.symbol !== sym;
    if (tf) p.setTimeframe(tf);
    if (newSym) {
      unmountAll(p);
      dropLines(p);
      v.linesSig = null;
      p.clearMarks();
      p.setSeries(SER[sym], session.clockTs);
    }
    syncHead(p);
    if (!mine) { renderPane(p); return; }
    if (newSym) {
      stack.clear(); moving = {}; disarmTool(); removeBracket(); dragging = false;
      session.symbol = sym;
      restoreInputs();
      syncCostSel();
    }
    $("tf").value = S.tf;
    paintTf();
    session.tf = S.tf;
    render();
    tick();
    if (newSym) { ticket.resetDefaults(); applyVol(); renderWatch(); }
  }
  function removeSymbol(sym) {
    if (panes.some(function (p) { return p.view.inst && p.view.inst.symbol === sym; })) return toast("Chart another symbol first.", "warn");
    if (session.book.orders.some(function (o) { return o.symbol === sym; })) return toast(sym + " still has orders in this session.", "warn");
    delete SER[sym];
    session.symbols = session.symbols.filter(function (s) { return s !== sym; });
    save(); renderWatch();
  }
  function cycleSymbol(step) {
    if (!S.inst || loading()) return;
    var list = session.symbols, k = list.indexOf(S.inst.symbol);
    if (list.length > 1) chartSymbol(list[(k + step + list.length) % list.length]);
  }

  /* --- layouts: 1, 2 or 4 panes on one clock -------------------------------------
     session.layout.panes[k] is pane k's { symbol, tf }; panes[k] is its chart. Below
     900 px wide one pane is shown, the stored layout's active one, and the stored layout
     is left as it is. */
  var narrowMq = window.matchMedia("(max-width: 900px)");
  function shownCount() { return narrowMq.matches ? 1 : session.layout.n; }
  /* The layout slot a pane shows: its index, or the stored active slot when one pane
     stands in for a wider layout on a small screen. */
  function slotOf(p) { return panes.length === 1 ? session.layout.active : panes.indexOf(p); }
  /* The panes' symbols and timeframes into the stored layout (refresh() calls this). */
  function recordLayout() {
    panes.forEach(function (p) {
      if (p.view.inst) session.layout.panes[slotOf(p)] = { symbol: p.view.inst.symbol, tf: p.view.tf };
    });
    if (panes.length > 1) session.layout.active = active;
  }
  /* A timeframe the session's clock can show: `tf` itself, else 5m. */
  function clockTf(tf) {
    var list = D.timeframes(session.clock === "m1" ? "m1" : "m5");
    return list.some(function (t) { return t.id === tf; }) ? tf : "5m";
  }
  /* After a session load, every other pane takes its slot's symbol (when the session
     still has it; else `fallback`, the symbol just charted) and timeframe from the new
     series. With symbol or timeframe sync on, it takes the active pane's instead. */
  function syncPassive(fallback) {
    var sync = session.layout.sync;
    panes.forEach(function (p) {
      if (p === activePane()) return;
      var slot = session.layout.panes[slotOf(p)] || {};
      var sym = !sync.symbol && SER[slot.symbol] ? slot.symbol : fallback;
      setPane(p, sym, clockTf(sync.tf ? S.tf : slot.tf || "5m"), true);
    });
    fillHeads();
    layoutChrome();
  }
  function fillHeads() { panes.forEach(fillHead); }
  /* Point S and chart at pane k; only that chart takes drawing and order-line input. */
  function pointAt(k) {
    panes.forEach(function (p, j) {
      p.el.classList.toggle("active", j === k);
      p.chart.setInteractive(j === k);
    });
    active = k;
    S = activePane().view;
    chart = activePane().chart;
  }
  /* Make pane k the active one: an armed tool and the ticket's draft lines go first, the
     drawings are re-mounted (locked on the pane left, editable on this one), and the top
     bar, ticket and panel follow it. */
  function activate(k) {
    if (k === active || !panes[k] || loading()) return;
    disarmTool();
    removeBracket();
    hideChartPopups();
    var was = activePane();
    pointAt(k);
    stack.clear();
    moving = {};
    mountAll(was);
    mountAll(activePane());
    if (!S.inst) return;
    session.layout.active = k;
    restoreInputs();
    $("tf").value = S.tf;
    paintTf();
    syncCostSel();
    applyVol();
    syncIndMenu();
    ticket.resetDefaults();
    tick();
    refresh();
  }
  /* The page around the panes: the grid class, the layout picker's button and tiles, the sync switches. */
  function layoutChrome() {
    var n = panes.length, sync = session.layout.sync, ln = session.layout.n;
    $("panes").className = "n" + n;
    $("panes").closest(".chartwrap").classList.toggle("multi", n > 1);
    $("layoutSel").value = String(ln);
    $("layoutIc").innerHTML = Icons.svg("l" + ln);
    $("layoutBtn").setAttribute("aria-label", "Chart layout: " + ln + (ln === 1 ? " chart" : " charts"));
    Array.prototype.forEach.call($("layoutPop").querySelectorAll("[data-layout]"), function (t) {
      t.setAttribute("aria-pressed", String(parseInt(t.getAttribute("data-layout"), 10) === ln));
    });
    $("syncBox").hidden = n < 2;
    $("syncNote").hidden = n >= 2;
    placeLegends();
    [["syncSym", "symbol"], ["syncTf", "tf"], ["syncCross", "crosshair"], ["syncDraw", "drawings"]].forEach(function (b) {
      $(b[0]).setAttribute("aria-pressed", String(!!sync[b[1]]));
    });
  }
  /* Make the panes match the stored layout (or one pane on a small screen). Going up adds
     panes on the active pane's symbol at the next of 5m, 15m, 1h, 4h not yet shown; going
     down keeps the first panes and disposes of the rest. */
  function setLayout(n) {
    if ([1, 2, 4].indexOf(n) < 0 || narrowMq.matches || !S.inst || loading()) { layoutChrome(); return; }
    if (n !== session.layout.n) {
      if (active >= n) activate(0);
      session.layout.n = n;
      session.layout.panes = session.layout.panes.slice(0, n);
      while (session.layout.panes.length < n) {
        session.layout.panes.push({ symbol: S.inst.symbol, tf: St.nextTf(session.layout.panes) });
      }
    }
    relayout();
    refresh();
  }
  /* Create or dispose of panes until the page shows shownCount() of them, each on its slot. */
  function relayout() {
    var n = shownCount(), was = panes.length;
    if (n === was || !S.inst) { layoutChrome(); return; }
    var slots = session.layout.panes.map(function (x) { return { symbol: x.symbol, tf: x.tf }; });
    var base = S.inst.symbol;
    function show(p, slot) {
      slot = slot || { symbol: base, tf: "5m" };
      setPane(p, SER[slot.symbol] ? slot.symbol : base, clockTf(slot.tf), true);
    }
    disarmTool();
    removeBracket();
    hideChartPopups();
    if (n < was) {
      var cur = { symbol: S.inst.symbol, tf: S.tf }, moved = active >= n;
      if (moved) pointAt(0);
      panes.splice(n).forEach(function (p) { p.destroy(); p.el.remove(); });
      if (moved) show(activePane(), cur);   // one pane stands in for the stored active one
    } else {
      for (var k = was; k < n; k++) panes.push(makePane(k));
      var a = was === 1 ? session.layout.active : active, back = was === 1 && a !== 0;
      pointAt(a < n ? a : 0);
      // New panes take their slots; back from one stand-in pane, pane 0 takes its own again.
      panes.forEach(function (p, j) { if (j >= was || back) show(p, slots[j]); });
    }
    mountAll(activePane());
    layoutChrome();
    if (bar) bar.place();   // the panes changed size: the drawing bar finds its place again
  }
  $("layoutSel").onchange = function () { setLayout(parseInt(this.value, 10)); };
  /* The layout picker: the tiles and the sync switches in a popover that keeps its content (and
     so #syncSym… stay in the document, closed). The select above is its value holder. */
  function layoutPopOpen() { return $("layoutBtn").getAttribute("aria-expanded") === "true"; }
  function layoutPopKeys() {
    return Array.prototype.slice.call($("layoutPop").querySelectorAll("[data-layout], #syncBox:not([hidden]) button"));
  }
  $("layoutBtn").onclick = function () {
    if (layoutPopOpen()) { UI.closePopover(true); return; }
    UI.popover($("layoutBtn"), $("layoutPop"), { keep: true, cls: "ui-layout" });
    var on = $("layoutPop").querySelector('[data-layout][aria-pressed="true"]');
    if (on) on.focus();
  };
  $("layoutBtn").addEventListener("keydown", function (e) {
    if (e.key === " " || e.key === "Enter") e.stopPropagation();   // the button's own, not the replay's shortcuts
  });
  $("layoutPop").addEventListener("click", function (e) {
    var t = e.target.closest("[data-layout]");
    if (!t) return;
    $("layoutSel").value = t.getAttribute("data-layout");
    $("layoutSel").onchange();
  });
  $("layoutPop").addEventListener("keydown", function (e) {
    e.stopPropagation();   // the replay's shortcuts (N, Space, arrows…) stay out while the picker has the focus
    var keys = layoutPopKeys(), i = keys.indexOf(document.activeElement), tiles = keys.filter(function (b) { return b.hasAttribute("data-layout"); });
    if (e.key === "Tab" && ((!e.shiftKey && i === keys.length - 1) || (e.shiftKey && i === 0))) { e.preventDefault(); UI.closePopover(true); }
    else if ((e.key === "ArrowRight" || e.key === "ArrowLeft") && tiles.indexOf(document.activeElement) >= 0) {
      e.preventDefault();
      tiles[(tiles.indexOf(document.activeElement) + (e.key === "ArrowRight" ? 1 : tiles.length - 1)) % tiles.length].focus();
    }
  });
  narrowMq.addEventListener("change", function () { if (S && S.inst && !loading()) { relayout(); refresh(); } });

  /* --- sync between panes -------------------------------------------------------- */
  function setSync(key, on) {
    var sync = session.layout.sync;
    sync[key] = on;
    if (key === "symbol" && on && S.inst) {
      panes.forEach(function (p) { if (p !== activePane()) setPane(p, S.inst.symbol, null); });
    } else if (key === "tf" && on) {
      // A pane with no series yet (the first load is still running) has nothing to re-chart: it is skipped.
      panes.forEach(function (p) { if (p !== activePane() && p.view.inst && p.view.tf !== S.tf) setPane(p, p.view.inst.symbol, S.tf); });
    } else if (key === "crosshair" && !on) {
      panes.forEach(function (p) { p.chart.clearCrosshair(); });
    } else if (key === "drawings") {
      panes.forEach(mountAll);
    }
    layoutChrome();
    refresh();
  }
  $("syncSym").onclick = function () { setSync("symbol", !session.layout.sync.symbol); };
  $("syncTf").onclick = function () { setSync("tf", !session.layout.sync.tf); };
  $("syncCross").onclick = function () { setSync("crosshair", !session.layout.sync.crosshair); };
  $("syncDraw").onclick = function () { setSync("drawings", !session.layout.sync.drawings); };
  /* The pointer over pane `p` is at real time `ts` (null: it left): the other panes show
     their crosshair on the candle holding that time, at the same price on the same symbol. */
  function mirrorCrosshair(p, ts, price) {
    if (!session.layout.sync.crosshair || panes.length < 2) return;
    var sym = p.view.inst ? p.view.inst.symbol : null;
    panes.forEach(function (q) {
      if (q === p) return;
      if (ts == null) q.chart.clearCrosshair();
      else q.chart.setCrosshair(ts, q.view.inst && q.view.inst.symbol === sym ? price : null);
      legendAt(q);
    });
  }
  /* A pane header's symbol. With symbol sync on, every pane takes it (the active pane too). */
  async function paneSymbol(p, sym) {
    if (p === activePane() || session.layout.sync.symbol) { chartSymbol(sym); return; }
    if (p.view.inst && p.view.inst.symbol === sym) return;
    var ok = await ensureSymbol(sym);
    if (ok) {
      $("veil").hidden = true;
      if (panes.indexOf(p) >= 0) setPane(p, sym, null);
      refresh();
    }
    if (panes.indexOf(p) >= 0) syncHead(p);
  }
  /* A pane header's (or the top bar's, for the active pane) timeframe. With timeframe
     sync on, every pane takes it. */
  function paneTimeframe(p, tf) {
    var list = session.layout.sync.tf ? panes : [p];
    list.forEach(function (q) { if (q.view.inst) setPane(q, q.view.inst.symbol, tf); else q.setTimeframe(tf); });
    refresh();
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
      return "<li class='wchip" + (cur ? " on" : "") + "' data-sym='" + esc(sym) + "'><button type='button' class='wsym'" + (cur ? " aria-current='true'" : "") + ">" + esc(sym) +
        "</button><span class='wpx'></span>" + (n.length ? "<span class='wn' title='" + esc(n.join(" · ")) + "'>" + n.join(" · ") + "</span>" : "") +
        "<button type='button' data-act='rm' aria-label='Remove " + esc(sym) + "' title='Remove " + esc(sym) + "'>" + Icons.svg("x") + "</button></li>";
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
    else chartSymbol(li.dataset.sym);   // the whole chip charts its symbol
  });

  /* --- sizing --------------------------------------------------------------- */

  /* A fixed pip default cannot serve six instruments: six pips is a sane
     EURUSD stop, a 60-cent stop on gold and six ticks on USDJPY. Size the
     default off recent M5 range instead, which lands back on ~6 pips for
     EURUSD and scales itself everywhere else. On the M1 clock the revealed
     minutes are folded into 5-minute candles first, so the default does not
     shrink with the clock. */
  function defaultStopPips() {
    var want = 96, sum = 0, count = 0, m5 = D.baseSeconds("m5");
    var from = Math.max(0, S.cursor + 1 - want * (m5 / base()));
    var recent = T.fold(S.bars.slice(from, S.cursor + 1), m5);
    for (var i = recent.length - 1; i >= 0 && count < want; i--) {
      sum += recent[i].high - recent[i].low;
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
      if (D.nextMonth(sym, iso(last.time).slice(0, 7), D.tfOf(session.clock))) lag = sym;   // the end of the data is not lag
    });
    if (!lag) return false;
    stopAuto();
    toast("Still loading " + lag + " bars — try again in a moment.", "warn");
    if (SER[lag]) safeExtend(SER[lag], ts).then(function () { refresh(); });
    return true;
  }
  function next(n) {
    if (checkStale()) return;
    hideChartPopups();
    ensureAhead(S.cursor + n, n); // fire and forget; no-op unless near the loaded end
    // Fire and forget: the other symbols keep up with the clock, and a pane still waiting
    // for its bars catches up once they are in.
    var my = epoch;
    extendOthers(session.clockTs + (n + 1) * base()).then(function () { if (my === epoch) catchUp(); });
    // A long run (a jump, go-to-closed) charts once at the end instead of bar by bar.
    var bulk = n > BULK_STEP;
    for (var k = 0; k < n; k++) {
      if (S.cursor >= S.bars.length - 1) { stopAuto(); break; }
      if (session.prop && holdForLag(S.bars[S.cursor + 1].time)) break;
      S.cursor++;
      var b = curBar();
      var prevTs = session.clockTs;
      if (b.time > session.clockTs) session.clockTs = b.time;
      activePane().step(b, bulk);
      if (propStep(prevTs)) break;
    }
    if (bulk) activePane().applyCharted();
    panes.forEach(advancePane);      // the other panes, to the same clock
    panes.forEach(drawIndicators);   // once per call, not per bar
    syncShown();
    refresh();
    ticket.refresh();
    tick();
  }

  /* Panes whose bars arrived after the clock passed them fold forward to it. */
  function catchUp() {
    var moved = false;
    panes.forEach(function (p) { if (advancePane(p) > 0) { drawIndicators(p); moved = true; } });
    if (moved) syncShown();
  }

  /* --- step size, step back, jumps, go-to-closed ------------------------------ */
  /* "step: chart TF" on D1/W1/MN moves candle to candle: those are not a fixed
     number of clock bars (a week is ~1440 M5 bars, not 2016), so the bars are counted. */
  function foldSync() { return $("stepSel").value === "sync" && typeof S.unit !== "number"; }
  /* Clock bars per step: one for "clock", else the step (or the chart's candle) in bars. */
  function stepBars() {
    var v = $("stepSel").value;
    if (v === "clock") return 1;
    return Math.max(1, Math.round((v === "sync" ? S.tfSec : +v) / base()));
  }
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
        : "There is no earlier candle in this session.", "warn");
      return;
    }
    S.cursor -= backBars();
    session.clockTs = curBar().time;
    render();
    renderOthers();
    tick();
  }
  // Load the next month when `idx` is within two trading days (plus two steps of
  // `n` bars) of the charted series' loaded end. Append-only: the indices orders.js
  // derives from stored times must stay valid. A Load/Random (or a symbol switch)
  // while the chunk is in flight swaps S.bars, so the stale chunk is dropped.
  async function ensureAhead(idx, n) {
    var margin = 2 * 86400 / base() + 2 * (n || 0);
    if (idx + margin < S.bars.length) return true;
    var bars = S.bars, sym = S.inst.symbol, my = epoch;
    var lastMonth = iso(bars[bars.length - 1].time).slice(0, 7);
    var nm = D.nextMonth(sym, lastMonth, D.tfOf(session.clock));
    if (!nm) return false;
    var more;
    try { more = await D.loadChunk(sym, nm, D.tfOf(session.clock)); }
    catch (err) {   // a month that would not load: said once, and the clock stops at the bars it has
      if (my === epoch) toast("Could not load more " + sym + " bars: " + err.message, "warn");
      return false;
    }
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
    if (stopAt < to) toast("Stopped: an order changed on the way.", "warn");
  }
  async function jump(kind) {
    var bars = S.bars;
    var at = K.nextJump(bars, S.cursor, kind);
    if (at < 0) {
      var more = await ensureAhead(bars.length + 1);
      if (S.bars !== bars) return;
      if (more) at = K.nextJump(bars, S.cursor, kind);
    }
    if (at < 0) { toast("No more data ahead.", "warn"); return; }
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
          if (S.bars === bars && my === epoch) toast("Stopped early: another order changed first.", "warn");
          return;
        }
        return advanceTo(O.idxAt(S.bars, exitTs - 1) + 1, id);
      }
      var more = await safeExtend(ser, ser.bars[ser.bars.length - 1].time);
      if (S.bars !== bars || my !== epoch) return;
      if (!more) break;
    }
    toast("That position is still open at the end of the data.", "warn");
  }

  function stopAuto() {
    if (autoTimer) { clearInterval(autoTimer); autoTimer = null; playFace("Auto", "play"); }
  }
  /* The play button shows an icon; its word stays in the DOM for the name (and the tests). */
  function playFace(word, icon) {
    $("play").querySelector(".visually-hidden").textContent = word;
    $("play").querySelector(".rbi").innerHTML = Icons.svg(icon);
  }
  function toggleAuto() {
    if (autoTimer) return stopAuto();
    if ($("next1").disabled || staleLocked) return;
    playFace("Pause", "pause");
    autoTimer = setInterval(function () {
      // The browser's confirm() froze the page; the app's own question holds the replay the same way.
      if (document.querySelector("dialog.ui-ask[open]")) return;
      stepFwd();
    }, parseInt($("speed").value, 10));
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
      var cashCls = t.cash == null || t.legacy ? "" : t.cash >= 0 ? "pos" : "neg";
      // MFE and Costs stay in the row (the dialog and the specs read the row); the panel hides them.
      return "<tr class='jrow' tabindex='0' data-i='" + i + "'><td class='l'>" + noteCell(i, t) + "</td><td class='l' title='" + esc(t.symbol) + "'>" + esc(t.symbol) +
        "</td><td class='l'><span class='tag " + (t.dir === "short" ? "dn" : "up") + "'>" + esc(t.dir) + "</span></td><td class='" + cls + "'>" +
        (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "</td><td class='" + cashCls + "'>" + cash +
        "</td><td class='xc'>" + (t.mfeR || 0).toFixed(1) + "</td><td class='xc'>" + esc(t.costs || "research") +
        "</td><td title='" + esc(t.reason) + "'>" + esc(t.reason) + "</td></tr>";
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
      // Net: the R total, with the money under it (six cells: the grid is three by two)
      statCell("Net", (s.totalR >= 0 ? "+" : "") + s.totalR.toFixed(1) + "R" +
        "<small class='" + (net >= 0 ? "pos" : "neg") + "'>" + (net >= 0 ? "+" : "−") + "$" + Math.abs(net).toFixed(2) + "</small>", s.totalR >= 0 ? "pos" : "neg") +
      statCell("Avg R", (s.expectancyR >= 0 ? "+" : "") + s.expectancyR.toFixed(2) + "R", s.expectancyR >= 0 ? "pos" : "neg") +
      statCell("<abbr title='Profit factor'>PF</abbr>", pf) +
      statCell("Max DD", "−" + s.maxDDR.toFixed(1) + "R");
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
    if (t && t.notion) b.innerHTML = Icons.svg("check") + "Sent to Notion";   // the check is drawn, not a glyph
    else b.textContent = busy ? "Sending…" : "Send to Notion";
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
          toast("Notion: " + notionWhy(x.r, x.j), "warn");
        }
        done();
      }, function (err) {
        toast("Notion: " + String((err && err.message) || err), "warn");
        done();
      });
  };
  /* The trade's figures under the title: what the Journal table has no room for (MFE / MAE, the
     cost preset) with the rest. Every value goes in as text. */
  function paintFacts(t, dollars) {
    var dl = $("tdFacts"), legs = t.legs || [], d = t.digits || 5;
    var px = function (v) { return typeof v === "number" && isFinite(v) ? v.toFixed(d) : "—"; };
    var exitPx = legs.length ? legs[legs.length - 1].price : null;
    var figs = [
      ["Trade", t.symbol + " " + t.dir, ""],
      ["Entry → exit", px(t.entry) + " → " + px(exitPx) + (legs.length > 1 ? " (last of " + legs.length + ")" : ""), ""],
      ["R", (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "R", t.r > 0 ? "pos" : t.r < 0 ? "neg" : ""],
      ["$", dollars, t.cash == null || t.legacy ? "" : t.cash >= 0 ? "pos" : "neg"],
      ["MFE / MAE", t.mfeR == null && t.maeR == null ? "—" : (t.mfeR || 0).toFixed(1) + "R / " + (t.maeR || 0).toFixed(1) + "R", ""],   // "—": stored before the fields
      ["Costs", t.costs || "research", ""],
      ["Exit", t.reason, ""],
      ["Lots", t.lots != null ? String(t.lots) : "—", ""],
      ["Placed", clockText(t.placedTime != null ? t.placedTime : t.entryTime), ""],
      ["Closed", clockText(t.exitTime), ""]
    ];
    dl.textContent = "";
    figs.forEach(function (f) {
      var box = document.createElement("div"), dt = document.createElement("dt"), dd = document.createElement("dd");
      box.className = "fig";
      dt.textContent = f[0];
      dd.textContent = f[1];
      dd.title = f[1];   // the whole value, where the cell cuts it
      if (f[2] === "pos" || f[2] === "neg") dd.className = f[2];
      box.appendChild(dt);
      box.appendChild(dd);
      dl.appendChild(box);
    });
  }
  function openTrade(i) {
    var t = session.journal[i];
    if (!t) return;
    shotFor = i;
    var dollars = t.cash == null || t.legacy ? "—" : (t.cash >= 0 ? "+$" : "−$") + Math.abs(t.cash).toFixed(2);
    $("tdTitle").textContent = "#" + (i + 1) + " " + t.symbol + " " + t.dir + " · " + (t.r > 0 ? "+" : "") + t.r.toFixed(2) + "R";
    paintFacts(t, dollars);
    $("tdNotes").value = t.notes || "";
    $("tdTags").value = (t.tags || []).join(", ");
    $("tdPrev").disabled = i <= 0;
    $("tdNext").disabled = i >= session.journal.length - 1;
    syncNotionBtn(t);
    showShot(null);
    $("tdNoShot").hidden = true;   // not known yet; the lookup below decides
    if (!$("tradeDlg").open) { $("tradeDlg").showModal(); $("tdNotes").focus(); }   // the notes, not the close button in the header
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
    if (cell) cell.innerHTML = noteCell(shotFor, t);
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
    if (!rows.length) { toast("Nothing to export yet.", "warn"); return; }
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
      "?sym=" + S.inst.symbol + "&tf=" + S.tf + "&from=" + loadedStart + "&at=" + S.cursor + "&clk=" + session.clock;
    function done() { toast("Link copied — it reopens this exact bar."); }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { UI.prompt({ title: "Copy this link", value: url, ok: "Done", maxLength: 2000 }); });
    } else {
      UI.prompt({ title: "Copy this link", value: url, ok: "Done", maxLength: 2000 });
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
      syncCostFigs();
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
    syncCostFigs();
  }
  /* Not custom: the preset's numbers as a figure grid; custom: the five fields instead. */
  function syncCostFigs() {
    var name = $("costPreset").value, p = Co.PRESETS[name] || Co.PRESETS.research, custom = name === "custom";
    $("customCosts").hidden = !custom;
    $("costFigs").hidden = custom;
    var cell = function (label, v) { return "<div><dt>" + label + "</dt><dd>" + Number(v).toFixed(1) + "</dd></div>"; };   // fixed labels, numbers
    $("costFigs").innerHTML = cell("Killzone spread", p.spreadKz) + cell("Spread outside", p.spreadOff) +
      cell("Market slip", p.marketSlip) + cell("Stop slip", p.stopSlip) + (p.commission > 0 ? cell("Commission $/lot/side", p.commission) : "");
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
    instruments = manifest.instruments.map(function (i) { return i.symbol; });
    symSel.innerHTML = manifest.instruments.map(function (i) {
      return '<option value="' + i.symbol + '">' + i.symbol + "</option>";
    }).join("");
    paintSymbolBtn();

    var tfSel = $("tf");

    // Priority: a shared link, then the last local session, then a sane default.
    var params = new URLSearchParams(location.search);
    var symbol = params.get("sym") || session.symbol || session.symbols[0] || manifest.instruments[0].symbol;
    var tfId = params.get("tf") || session.tf || "5m";
    var inst = D.instrument(symbol) || manifest.instruments[0];
    symbol = inst.symbol;
    var from = params.get("from") || session.start || defaultDate(inst);
    var atParam = parseInt(params.get("at"), 10);   // an invalid ?at= is ignored
    var at = isFinite(atParam) && atParam >= 0 ? atParam : null;
    var clk = params.get("clk");                    // "m1" | "m5" forces a new session's clock

    // Every timeframe until the session's clock is known: openSession rebuilds the list for
    // that clock and falls back to 5m when it cannot show this one.
    tfSel.innerHTML = tfOptions(D.timeframes("m1"));
    activePane().setTimeframe(tfId);
    tfSel.value = tfId;
    paintTf();
    // The other panes' timeframes; their symbols are charted once the session has loaded.
    panes.forEach(function (p) {
      if (p !== activePane()) p.setTimeframe((session.layout.panes[slotOf(p)] || {}).tf || "5m");
    });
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
      toast(NO_PROP_RESTART, "warn");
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
          " — close or cancel them before opening another session.", "warn");
        return;
      }
    }
    show(symbol, from);
    await openSession(from, symbol, at, restart, clk);
    ticket.drawChecklist();
  }

  /* The row of timeframe buttons mirrors the list behind it: same timeframes, same choice. */
  var TF_SHORT = { "1d": "D", "1w": "W", "1M": "M" };
  /* The toolbar pins these (those the session's clock offers); the rest wait behind the arrow
     until picked. */
  var TF_PINNED = ["1m", "5m", "15m", "1h", "4h", "1d"];
  var tfSig = null;
  function paintTf() {
    var sel = $("tf"), bar = $("tfbar"), ids = [], k;
    for (k = 0; k < sel.options.length; k++) ids.push(sel.options[k].value);
    if (ids.join("|") !== tfSig) {
      tfSig = ids.join("|");
      bar.innerHTML = ids.map(function (id, n) {
        return '<button data-tf="' + esc(id) + '"' + (TF_PINNED.indexOf(id) >= 0 ? ' data-pin="1"' : "") + ' title="' + esc(sel.options[n].textContent) + '" aria-pressed="false">' + esc(TF_SHORT[id] || id) + "</button>";
      }).join("");
    }
    for (k = 0; k < bar.children.length; k++) {
      bar.children[k].setAttribute("aria-pressed", String(bar.children[k].dataset.tf === sel.value));
    }
  }
  $("tfbar").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-tf]"), sel = $("tf");
    if (!b || loading() || sel.value === b.dataset.tf) return;
    sel.value = b.dataset.tf;
    sel.onchange.call(sel);
  });
  function tfOptions(list) {
    return list.map(function (t) { return '<option value="' + t.id + '">' + t.label + "</option>"; }).join("");
  }
  var STEPS = {
    m5: [["clock", "step: 5m"], ["sync", "step: chart TF"]],
    m1: [["clock", "step: 1m"], ["120", "step: 2m"], ["180", "step: 3m"], ["300", "step: 5m"], ["sync", "step: chart TF"]],
  };
  /* The timeframes, the step sizes and the badge of the session's clock, rebuilt on every
     openSession. A timeframe the clock cannot show falls back to 5m, a step it lacks to "clock". */
  function fillClockControls() {
    var clock = session.clock === "m1" ? "m1" : "m5", list = D.timeframes(clock);
    if (!list.some(function (t) { return t.id === S.tf; })) {
      S.tf = "5m";
      session.tf = S.tf;
    }
    activePane().setTimeframe(S.tf);
    $("tf").innerHTML = tfOptions(list);
    $("tf").value = S.tf;
    paintTf();
    fillHeads();
    var steps = STEPS[clock];
    $("stepSel").innerHTML = steps.map(function (s) { return '<option value="' + s[0] + '">' + s[1] + "</option>"; }).join("");
    $("stepSel").value = steps.some(function (s) { return s[0] === session.prefs.step; }) ? session.prefs.step : "clock";
    $("clockBadge").textContent = clock === "m1" ? "M1 clock" : "M5 clock";
    $("clockBadge").title = clock === "m1" ? "Fills resolve on 1-minute bars." : "Fills resolve on 5-minute bars.";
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

  /* --- wiring --------------------------------------------------------------------- */
  /* The symbol select already charts its value; while that symbol is still loading, Load takes it over. */
  $("load").onclick = function () { openSession($("start").value, $("symbol").value || S.inst.symbol, null, true); };
  $("random").onclick = randomDate;
  $("next1").onclick = function () { stepFwd(); };
  $("next10").onclick = function () { next(10); };
  $("prev1").onclick = stepBack;
  $("jumpSel").onchange = function () { var k = this.value; this.value = ""; if (k) jump(k); };
  $("stepSel").onchange = function () { session.prefs.step = this.value; save(); };
  $("ctype").onchange = function () {
    session.prefs.chartType = this.value;
    save();
    var v = this.value;
    panes.forEach(function (p) { p.applyChartType(v); });
    if (S.bars.length) { render(); renderOthers(); }
  };

  /* --- chart chrome: volume, scale, timezone, snapshot, theme, shortcuts ------------- */
  function hasVolume() { var b = curBar(); return !!b && b.volume != null; }
  /* The volume pane, on every pane whose bars carry volume; the button follows the active one. */
  function applyPaneVol(p) { p.applyVol(!!session.prefs.vol && paneHasVolume(p.view)); }
  function applyVol() {
    var on = !!session.prefs.vol && hasVolume();
    panes.forEach(applyPaneVol);
    $("volBtn").setAttribute("aria-pressed", String(on));
    $("volBtn").disabled = !hasVolume();
  }
  $("volBtn").onclick = function () { session.prefs.vol = !session.prefs.vol; save(); applyVol(); };

  /* --- indicators: computed from each pane's revealed bars ----------------------------
     Gaps, structure, EMA and VWAP read the pane's last 1,500 display candles; the session
     levels read its revealed base bars (M5 context, then the clock's bars to the cursor) of
     the last seven days. Every input ends at the clock, so nothing drawn is ahead of it. */
  var IND = window.ReplayIndicators, IND_CANDLES = 1500, IND_DAYS = 7;
  /* The indicators panel, one row per indicator, in this order and under these group captions.
     A row: `key` (its switch's field in session.prefs.ind), `id` (the switch's checkbox), `name`,
     `dot` (a colour token, shown while it is on: the colour the chart draws it in, an --ind-* token
     of ui.css, or --t3 for an indicator drawn in several colours) and `params`, the row's own inputs, each with
     `key` and `id` likewise, `type` "checkbox", "number" (with `min`, `max`, `step`) or "select"
     (with `options`, [value, text] pairs, and `ui`, the kit's look: "seg" draws every option),
     `label` (the word on show), `name` (the full one, for the screen reader) and an optional
     `title`. A TradingView port's row says `tv` (its id in ReplayTvSchema) in place of `key`: its
     switch is session.prefs.tv[tv].on and a gear before the switch opens its settings. A new
     indicator is a new entry here: the panel, IND_BOXES, IND_NUMS and IND_SELS follow. */
  var TVS = window.ReplayTvSchema;
  var IND_ROWS = [
    { group: "Sessions", key: "asia", id: "indAsia", name: "Asia range", dot: "--ind-asia" },
    { group: "Sessions", key: "pdhl", id: "indPdhl", name: "Prior day high / low", dot: "--ind-pdhl" },
    { group: "Sessions", key: "midnight", id: "indMidnight", name: "Midnight open", dot: "--ind-midnight" },
    { group: "Price action", key: "fvg", id: "indFvg", name: "Fair value gaps", dot: "--t3",
      params: [{ key: "fvgFilled", id: "indFvgFilled", type: "checkbox", label: "filled", name: "Include filled gaps" }] },
    { group: "Price action", key: "structure", id: "indStructure", name: "Swings, BOS and MSS", dot: "--t3",
      params: [{ key: "swing", id: "indSwing", type: "number", min: 1, max: 5, step: 1, label: "strength", name: "Swing strength",
        title: "Also the swings the term levels are made of" }] },
    // the anchor's options are syncAnchorMenu's: Auto, then every timeframe from M5 up
    { group: "Price action", key: "terms", id: "indTerms", name: "Term levels (ITH / LTH)", dot: "--t3",
      params: [{ key: "termsAnchor", id: "indTermsAnchor", type: "select", label: "LTH", name: "LTH anchor",
        title: "The timeframe whose gaps make a long-term high or low", options: [["auto", "Auto"]] }] },
    { group: "Lines", key: "ema", id: "indEma", name: "EMA", dot: "--ind-ema",
      params: [{ key: "emaLen", id: "indEmaLen", type: "number", min: 2, max: 400, step: 1, label: "length", name: "EMA length" }] },
    { group: "Lines", key: "vwap", id: "indVwap", name: "VWAP", dot: "--ind-vwap" },
    { group: "Intermarket", key: "smt", id: "indSmt", name: "SMT divergence (DXY)", dot: "--t3",
      params: [{ key: "smtFollow", id: "indSmtFollow", type: "checkbox", label: "follow", name: "Follow held levels until taken" }] }
  ].concat(TVS.LIST.map(function (x) {   // each draws in colours of its own settings: a neutral dot
    return { group: "TradingView", tv: x.id, id: "tvOn-" + x.id, name: x.name, dot: "--t3" };
  }));
  var IND_BOXES = {}, IND_NUMS = {}, IND_SELS = {};   // pref field -> input id: switches and sub-options, numbers, choices
  IND_ROWS.forEach(function (r) {
    if (r.key) IND_BOXES[r.key] = r.id;
    (r.params || []).forEach(function (q) { (q.type === "number" ? IND_NUMS : q.type === "select" ? IND_SELS : IND_BOXES)[q.key] = q.id; });
  });
  /* The rows into #indList, once at boot: the inputs are in the document from the start, open or not. */
  (function renderIndRows() {
    var list = $("indList"), group = null;
    function node(tag, cls, text) { var n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
    IND_ROWS.forEach(function (r) {
      if (r.group !== group) { group = r.group; list.appendChild(node("div", "mh", group)); }
      var row = node("div", "irow"), name = node("label", "irow-name"), sw = node("input", "ui-switch"), dot = node("span", "dot");
      row.setAttribute("data-key", r.key || r.tv);
      row.setAttribute("data-group", r.group);
      row.style.setProperty("--dot", "var(" + r.dot + ")");
      dot.setAttribute("aria-hidden", "true");
      name.htmlFor = r.id;
      name.appendChild(dot);
      name.appendChild(node("span", "irow-text", r.name));
      row.appendChild(name);
      if (r.params) {
        var params = node("span", "irow-params");
        r.params.forEach(function (q) {
          var box = node("span", "irow-param"), inp = node(q.type === "select" ? "select" : "input"), lab = node("label", null, q.label);
          if (q.type === "select") {
            q.options.forEach(function (o) { var op = node("option", null, o[1]); op.value = o[0]; inp.appendChild(op); });
            if (q.ui) inp.setAttribute("data-ui", q.ui);
          } else inp.type = q.type;
          inp.id = q.id;
          inp.setAttribute("aria-label", q.name);
          if (q.title) inp.title = q.title;
          if (q.type === "number") { inp.min = q.min; inp.max = q.max; inp.step = q.step; }
          lab.htmlFor = q.id;
          lab.title = q.name;
          if (q.type === "checkbox") { box.appendChild(inp); box.appendChild(lab); } else { box.appendChild(lab); box.appendChild(inp); }
          params.appendChild(box);
        });
        row.appendChild(params);
      }
      if (r.tv) {   // the port's settings, before its switch
        var gear = node("button", "tvgear");
        gear.type = "button";
        gear.id = "tvSet-" + r.tv;
        gear.title = "Settings";
        gear.setAttribute("aria-label", "Settings of " + r.name);
        gear.innerHTML = Icons.svg("settings");
        row.appendChild(gear);
      }
      sw.type = "checkbox";
      sw.id = r.id;
      row.appendChild(sw);
      list.appendChild(row);
    });
  })();
  /* A row whose parameters leave its name too little room takes them onto a second line under the
     name (its switch stays on the name's line). Measured on open, when the panel is laid out. */
  function wrapIndRows() {
    IND_ROWS.forEach(function (r) {
      var row = $(r.id).parentNode, text = row.querySelector(".irow-text");
      if (!r.params || row.hidden) return;
      row.classList.remove("is-wrap");
      if (text.scrollWidth > text.clientWidth || row.scrollWidth > row.clientWidth) row.classList.add("is-wrap");
    });
  }
  function paneHasVolume(v) { var b = v.bars[v.cursor]; return !!b && b.volume != null; }
  /* The pane's revealed base bars from seven days before the clock bar up to it. */
  function recentBase(v) {
    var from = v.bars[v.cursor].time - IND_DAYS * 86400, i = v.cursor, j = v.context.length - 1;
    while (i >= 0 && v.bars[i].time >= from) i--;
    var head = v.bars.slice(i + 1, v.cursor + 1);
    if (i >= 0) return head;
    while (j >= 0 && v.context[j].time >= from) j--;
    return v.context.slice(j + 1).concat(head);
  }
  /* Term levels: the anchor timeframe of a pane and its anchor candles. The anchor is any
     timeframe of M5 and up that is longer than the chart's (the context is M5, so nothing
     shorter folds honestly). Auto, or a pick that is not longer than this chart: D1 up to
     H1, W1 up to H12, MN on D1 and W1; an MN chart has nothing longer, so no LTHs. The
     candles are folded from everything the pane has revealed (the M5 context, then the
     clock's bars to the cursor); the last is still forming, so it never closes and makes no
     gap the classifier would credit (see IND.terms). Kept per pane until the cursor moves. */
  function anchorTfs() { return D.timeframes("m5").filter(function (t) { return t.seconds >= 300; }); }
  function tfById(id) { return anchorTfs().filter(function (t) { return t.id === id; })[0] || null; }
  function autoTf(v) {
    var id = v.tfSec <= 3600 ? "1d" : v.tfSec <= 43200 ? "1w" : v.tfSec <= 604800 ? "1M" : null;
    var t = id && tfById(id);
    return t && t.seconds > v.tfSec ? t : null;
  }
  function anchorTf(v) {
    var pick = tfById(session.prefs.ind.termsAnchor);
    return pick && pick.seconds > v.tfSec ? pick : autoTf(v);
  }
  function anchorUnit(v) { var t = anchorTf(v); return t ? T.unitOf(t) : null; }
  function anchorBars(v) {
    var u = anchorUnit(v);
    if (!u) return null;
    var key = u + ":" + v.cursor + ":" + v.context.length + ":" + v.bars.length + ":" + (v.bars[0] ? v.bars[0].time : 0);
    if (v.anchorKey !== key) { v.anchorKey = key; v.anchorBars = T.fold(v.context.concat(v.bars.slice(0, v.cursor + 1)), u); }
    return v.anchorBars;
  }
  /* The overlay specs of every indicator that is on and not hidden (the legend's eye), for one
     pane. Session levels and VWAP belong to intraday charts: a D1, W1 or MN candle spans several
     sessions. Hidden swings with term levels shown draw the term levels alone. */
  function indicatorSpecs(p) {
    var v = p.view, ind = session.prefs.ind, out = [], on = {};
    if (!v.inst || !v.bars[v.cursor]) return out;
    Object.keys(ind).forEach(function (k) { on[k] = ind[k] === true && !ind.hidden[k]; });
    on.swing = ind.swing; on.emaLen = ind.emaLen;
    function add(name, bars, params) { out = out.concat(IND.run(name, bars, params)); }
    var candles = v.display.slice(-IND_CANDLES), intraday = typeof v.unit === "number";
    if (on.fvg) add("fvg", candles, { showFilled: on.fvgFilled });
    // Term levels go with the swings when both are on, and stand alone when only they are.
    if (on.structure || on.terms) {
      var sp = { strength: on.swing };
      if (on.terms) { sp.terms = true; sp.anchorBars = anchorBars(v); sp.termsOnly = !on.structure; }
      add("structure", candles, sp);
    }
    if (on.ema) add("ema", candles, { length: on.emaLen });
    if (on.vwap && intraday && paneHasVolume(v)) add("vwap", candles, {});
    if (intraday && (on.asia || on.pdhl || on.midnight)) {
      var base = recentBase(v);
      ["asia", "pdhl", "midnight"].forEach(function (name) { if (on[name]) add(name, base, {}); });
    }
    return out;
  }
  /* SMT divergence on one pane: its candles against the dollar index's at the same timeframe.
     `main` goes on the price pane, `ref` on the index pane. A pair quoted in USD mirrors the
     index; a USD-base pair moves with it. */
  function smtSpecs(p) {
    var v = p.view, none = { main: [], ref: [] };
    if (!session.prefs.ind.smt || session.prefs.ind.hidden.smt || !v.inst || !v.bars[v.cursor] || !v.ref || !v.ref.display.length) return none;
    var candles = v.display.slice(-IND_CANDLES);
    if (!candles.length) return none;
    // The index's candles from the first of those candles on (its history runs further back).
    var ref = v.ref.display, lo = 0, hi = ref.length;
    while (lo < hi) { var mid = (lo + hi) >> 1; if (ref[mid].time < candles[0].time) lo = mid + 1; else hi = mid; }
    return IND.smtSpecs(IND.smt(candles, ref.slice(lo), { strength: session.prefs.ind.swing, inverse: v.inst.quote === "USD",
      seconds: v.tfSec, jumps: v.ref.inst.jumps || [] }),
      { follow: session.prefs.ind.smtFollow !== false, now: candles[candles.length - 1].time, digits: v.ref.inst.digits });
  }
  /* --- the TradingView ports (ReplayTvInd): the same candles, plus every revealed base bar --- */
  var TVI = window.ReplayTvInd;
  /* The pane's revealed base bars (context, then the clock's bars up to the cursor), kept per
     pane: extended as the cursor moves on, rebuilt when the series changes or the cursor goes back. */
  function tvBase(p) {
    var v = p.view, c = p.tvBase;
    if (!c || c.context !== v.context || c.contextLen !== v.context.length || c.bars !== v.bars || c.cursor > v.cursor) {
      c = p.tvBase = { context: v.context, contextLen: v.context.length, bars: v.bars, cursor: v.cursor,
        list: v.context.concat(v.bars.slice(0, v.cursor + 1)) };
    }
    for (var i = c.cursor + 1; i <= v.cursor; i++) c.list.push(v.bars[i]);
    c.cursor = v.cursor;
    return c.list;
  }
  /* The engines' context (spec §5) for one pane, or null before it has bars. The candles
     reach back at least five days (7,200 on M1), so the previous evening's ranges and the
     earlier sessions are whole on the small timeframes too; 1,500 from M5 up. */
  var TV_DAYS = 5;
  function tvCtx(p) {
    var v = p.view, n = Math.max(IND_CANDLES, Math.ceil(TV_DAYS * 86400 / v.tfSec));
    if (!v.inst || !v.bars[v.cursor]) return null;
    return { candles: v.display.slice(-n), base: tvBase(p), tfSec: v.tfSec, intraday: typeof v.unit === "number",
      symbol: v.inst.symbol, mintick: Math.pow(10, -v.inst.digits), forex: v.inst.klass !== "metal" };
  }
  /* The values of an open settings dialog, { id, v }: drawn as if that port were on (but not as
     if it were shown: a hidden port stays hidden while it is edited), never stored, so a save
     while the dialog is open (an auto-play tick) keeps the settings in force. */
  var tvDraft = null;
  function tvPrefs() {
    if (!tvDraft) return session.prefs.tv;
    var out = {};
    TVS.LIST.forEach(function (x) { out[x.id] = session.prefs.tv[x.id]; });
    out[tvDraft.id] = { on: true, hidden: session.prefs.tv[tvDraft.id].hidden, v: tvDraft.v };
    return out;
  }
  function tvAny() { var tv = tvPrefs(); return TVS.LIST.some(function (x) { return tv[x.id].on; }); }
  /* Compute and draw one pane's indicators. A pane with none on and none drawn is left alone. */
  function drawIndicators(p) {
    var tv = tvAny() ? TVI.run(tvPrefs(), tvCtx(p)) : { specs: [], watermark: null };
    var smt = smtSpecs(p), specs = indicatorSpecs(p).concat(smt.main, tv.specs);
    if (specs.length || p.view.ind.length) p.setIndicators(specs);
    if (smt.ref.length || p.view.refInd.length) p.setRefOverlays(smt.ref);
    if (tv.watermark || p.tvWatermark) p.setWatermark(tv.watermark);
    p.tvWatermark = tv.watermark;
    if (p === activePane()) syncIndMenu();
    syncLegend(p);
  }
  /* The menu shows the settings; VWAP is off where the active pane's bars carry no volume. */
  function syncIndMenu() {
    var on = session.prefs.ind, vol = paneHasVolume(S);
    TVS.LIST.forEach(function (x) { $("tvOn-" + x.id).checked = session.prefs.tv[x.id].on; });
    Object.keys(IND_BOXES).forEach(function (k) { $(IND_BOXES[k]).checked = !!on[k]; });
    Object.keys(IND_NUMS).forEach(function (k) { if (document.activeElement !== $(IND_NUMS[k])) $(IND_NUMS[k]).value = on[k]; });
    syncAnchorMenu();
    $("indTermsAnchor").disabled = !on.terms;
    $("indVwap").disabled = !vol;
    if (vol) $("indVwap").removeAttribute("title"); else $("indVwap").title = "This instrument has no volume.";
    paintIndRows();
  }
  /* Each row shows its state (the dot takes its colour while on; a disabled switch greys the row),
     and the button's chip counts the indicators that are on and not disabled. */
  function paintIndRows() {
    var n = 0;
    IND_ROWS.forEach(function (r) {
      var sw = $(r.id), row = sw.parentNode;
      row.classList.toggle("is-on", sw.checked && !sw.disabled);
      row.classList.toggle("is-off", sw.disabled);
      if (sw.title) row.firstChild.title = sw.title; else row.firstChild.removeAttribute("title");   // the reason, on the name too
      if (sw.checked && !sw.disabled) n++;   // only what draws: VWAP without volume, SMT without the index do not
    });
    $("indCount").hidden = !n;
    $("indCount").textContent = n ? String(n) : "";
  }
  function indChanged() { save(); panes.forEach(drawIndicators); }
  /* The anchor list: Auto, then every timeframe from M5 up; those not longer than the active
     chart are greyed. "Auto" says what it picks here, and so does a pick this chart cannot use. */
  function syncAnchorMenu() {
    var sel = $("indTermsAnchor"), v = S, eff = autoTf(v), want = session.prefs.ind.termsAnchor;
    var html = '<option value="auto">Auto' + (eff ? " (" + eff.label + ")" : " (none)") + "</option>";
    anchorTfs().forEach(function (t) {
      html += '<option value="' + t.id + '"' + (t.seconds > v.tfSec ? "" : " disabled") + ">" + t.label + "</option>";
    });
    if (sel.innerHTML !== html) sel.innerHTML = html;
    // A pick this chart cannot use stays stored (a shorter chart uses it again) but reads Auto here.
    var pick = tfById(want), used = !!pick && pick.seconds > v.tfSec;
    sel.value = used ? want : "auto";
    sel.title = pick && !used
      ? pick.label + " is not longer than this chart, so Auto is used here."
      : "The timeframe whose gaps make a long-term high or low";
  }
  Object.keys(IND_SELS).forEach(function (k) {
    $(IND_SELS[k]).addEventListener("change", function () {
      var next = {}, v = this.value;
      Object.keys(session.prefs.ind).forEach(function (x) { next[x] = session.prefs.ind[x]; });
      next[k] = v;
      session.prefs.ind = St.indPrefs(next);
      indChanged();
    });
  });
  /* SMT is read off the dollar index, so switching it on shows the index pane with it (the
     pane can be switched off again); either way the index is loaded or dropped to match. */
  $("indSmt").addEventListener("change", function () {
    session.prefs.ind.smt = this.checked;
    if (this.checked) session.prefs.dxy = true;
    save();
    syncRef();
  });
  $("dxyBtn").onclick = function () { session.prefs.dxy = !session.prefs.dxy; save(); syncRef(); };
  Object.keys(IND_BOXES).forEach(function (k) {
    $(IND_BOXES[k]).addEventListener("change", function () {
      session.prefs.ind[k] = this.checked;
      if (!this.checked) delete session.prefs.ind.hidden[k];   // switched off is off the legend: on again, it is shown
      paintIndRows();
      indChanged();
    });
  });
  Object.keys(IND_NUMS).forEach(function (k) {
    var el = $(IND_NUMS[k]);
    // Applied as typed; a blank or partial entry waits, and leaving the field shows the clamped value.
    el.addEventListener("input", function () {
      if (this.value.trim() === "" || !isFinite(Number(this.value))) return;
      var next = {};
      Object.keys(session.prefs.ind).forEach(function (x) { next[x] = session.prefs.ind[x]; });
      next[k] = this.value;
      session.prefs.ind = St.indPrefs(next);
      indChanged();
    });
    el.addEventListener("change", function () { this.value = session.prefs.ind[k]; });
  });
  /* One row per TradingView port (in IND_ROWS): its switch and the gear that opens its settings. While the
     dialog is open the port is drawn with its values (tvDraft), on or not; Ok stores and saves
     them and switches the port on, Cancel drops them and leaves the stored settings as they were. */
  TVS.LIST.forEach(function (x) {
    $("tvOn-" + x.id).addEventListener("change", function () {
      session.prefs.tv[x.id].on = this.checked;
      if (!this.checked) session.prefs.tv[x.id].hidden = false;
      paintIndRows();
      indChanged();
    });
    $("tvSet-" + x.id).addEventListener("click", function () {
      closeIndMenu();
      tvDraft = { id: x.id, v: session.prefs.tv[x.id].v };
      panes.forEach(drawIndicators);
      ReplayTvSettings.open({ id: x.id, values: tvDraft.v,
        onChange: function (v) { if (tvDraft) { tvDraft.v = v; panes.forEach(drawIndicators); } },
        onDone: function (v) {
          tvDraft = null;
          if (!v) { panes.forEach(drawIndicators); return; }
          session.prefs.tv[x.id] = { on: true, hidden: session.prefs.tv[x.id].hidden, v: v };
          indChanged();
        } });
    });
  });
  /* The panel: a popover from #indBtn that keeps its content, so the inputs stay in the document
     closed (the layout picker's pattern). The search narrows the rows by name; a caption goes with
     its last row. */
  function indMenuOpen() { return $("indBtn").getAttribute("aria-expanded") === "true"; }
  function closeIndMenu() { if (indMenuOpen()) UI.closePopover(true); }
  function filterInd(q) {
    var any = false, seen = {};
    q = q.trim().toLowerCase();
    IND_ROWS.forEach(function (r) {
      var hit = !q || r.name.toLowerCase().indexOf(q) >= 0;
      $(r.id).parentNode.hidden = !hit;
      if (hit) { any = true; seen[r.group] = true; }
    });
    Array.prototype.forEach.call($("indList").querySelectorAll(".mh"), function (h) { h.hidden = !seen[h.textContent]; });
    $("indNone").hidden = any;
  }
  function indKeys() {
    return Array.prototype.filter.call($("indMenu").querySelectorAll("input"), function (n) { return n.offsetWidth > 0 && !n.disabled; });
  }
  $("indBtn").onclick = function () {
    if (indMenuOpen()) { UI.closePopover(true); return; }
    syncIndMenu();
    $("indSearch").value = "";
    filterInd("");
    UI.popover($("indBtn"), $("indMenu"), { keep: true, cls: "ui-ind" });
    wrapIndRows();
    $("indSearch").focus();
  };
  $("indBtn").addEventListener("keydown", function (e) {
    if (e.key === " " || e.key === "Enter") e.stopPropagation();   // the button's own, not the replay's shortcuts
  });
  $("indSearch").addEventListener("input", function () { filterInd(this.value); });
  $("indMenu").addEventListener("keydown", function (e) {
    e.stopPropagation();   // the replay's shortcuts (N, Space, arrows…) stay out while the panel has the focus
    var keys = indKeys(), i = keys.indexOf(document.activeElement);
    if (e.key === "Tab" && ((!e.shiftKey && i === keys.length - 1) || (e.shiftKey && i === 0))) { e.preventDefault(); UI.closePopover(true); }
    else if (e.key === "Enter" && document.activeElement && document.activeElement.type === "checkbox") { e.preventDefault(); document.activeElement.click(); }
  });

  /* --- the indicator legend (ReplayIndLegend): a row per indicator on the chart, on every pane ---
     The settings are the session's, so every pane shows the same rows and an action applies to
     all of them; the values follow each pane's own crosshair and candles. */
  var LEG = window.ReplayIndLegend;
  function syncLegend(p) {
    p.legendRows = LEG.rows(session.prefs);
    p.legend.setRows(p.legendRows);
    p.legend.setCollapsed(session.prefs.legendCollapsed);
    legendAt(p, true);
  }
  /* The rows' values at the candle under the pane's crosshair, else its last candle. A move
     within the same candle changes nothing, unless the indicators were redrawn (`force`). */
  function legendAt(p, force) {
    var v = p.view, d = v.display, ts = p.chart.crosshairTime(), c = d[d.length - 1];
    if (ts != null && d.length) {
      var lo = 0, hi = d.length - 1;   // the last candle opening at or before ts
      if (d[0].time > ts) c = null;
      else {
        while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (d[mid].time <= ts) lo = mid; else hi = mid - 1; }
        c = d[lo];
      }
    }
    var at = c ? c.time : null;
    if (!force && (at === p.legendTime || !p.legendRows || !p.legendRows.length)) return;
    p.legendTime = at;
    p.legendRows.forEach(function (r) {
      p.legend.setValues(r.id, r.hidden || !c || !v.inst ? [] : LEG.values(r.id, v.ind, c.time, v.inst.digits));
    });
  }
  function legendRow(id) { return LEG.rows(session.prefs).filter(function (r) { return r.id === id; })[0] || null; }
  function isTv(id) { return !!TVS.byId(id); }
  /* Eye: hidden indicators stay on (and in the legend) but are not drawn. */
  function legendEye(id) {
    hideLegendMenu();
    var r = legendRow(id);
    if (!r) return;
    if (r.kind === "tv") session.prefs.tv[id].hidden = !r.hidden;
    else if (r.hidden) delete session.prefs.ind.hidden[id];
    else session.prefs.ind.hidden[id] = true;
    indChanged();
  }
  /* A port's settings dialog (its gear in the menu); for the app's own, the menu on its checkbox. */
  function legendSettings(id) {
    hideLegendMenu();
    if (isTv(id)) { $("tvSet-" + id).click(); return; }
    if (!indMenuOpen()) $("indBtn").onclick.call($("indBtn"));
    $(IND_BOXES[id]).focus();
  }
  /* Bin: switched off through its menu checkbox, so everything that box does follows. */
  function legendRemove(id) {
    hideLegendMenu();
    var box = isTv(id) ? $("tvOn-" + id) : $(IND_BOXES[id]);
    box.checked = false;
    box.dispatchEvent(new Event("change"));
  }
  /* The ⋯ menu is the kit's (UI.menu): Escape, a press elsewhere, the arrow keys and Tab are its
     own. While it is open the replay keys and undo stay out (the keydown handlers below ask). */
  function legendMenuOpen() { return !!document.querySelector('.indlegend button[data-act="more"][aria-expanded="true"]'); }
  function hideLegendMenu() { if (legendMenuOpen()) UI.closePopover(false); }
  /* ⋯: Settings…, Reset settings (ports), Apply site preset (ports that have one), Hide / Show,
     Remove. A right-click on the row (`open`) leaves an open menu open; the ⋯ button toggles it. */
  function legendMore(id, b, open) {
    var r = legendRow(id);
    if (open && b.getAttribute("aria-expanded") === "true") return;
    if (!r) return;
    function apply(act) {   // the script's defaults or the site preset, applied and saved at once
      session.prefs.tv[id].v = act === "reset" ? TVS.defaults(id) : TVS.preset(id);
      indChanged();
    }
    var items = [{ label: "Settings…", icon: "settings", onPick: function () { legendSettings(id); } }];
    if (r.kind === "tv") items.push({ label: "Reset settings", icon: "undo", onPick: function () { apply("reset"); } });
    if (r.preset) items.push({ label: "Apply site preset", icon: "star", onPick: function () { apply("preset"); } });
    items.push({ sep: true },
      { label: r.hidden ? "Show" : "Hide", icon: r.hidden ? "eye" : "eyeoff", onPick: function () { legendEye(id); } },
      { label: "Remove", icon: "trash", onPick: function () { legendRemove(id); } });
    // A pick made with the pointer: the kit puts the focus back on ⋯ by code, which the Space rule
    // would take for the keyboard; it counts as the click it was. A pick by key keeps it as the kit's.
    items.forEach(function (it) {
      var pick = it.onPick;
      if (pick) it.onPick = function () { if (menuPressed) mouseFocus = b; pick(); };
    });
    UI.menu(b, items);
  }
  var menuPressed = false;   // the last press or key: a press on a kit menu (true) or a key (false)
  document.addEventListener("pointerdown", function (e) { menuPressed = !!(e.target.closest && e.target.closest(".ui-menu")); }, true);
  document.addEventListener("keydown", function () { menuPressed = false; }, true);
  /* The quick order strip floats over the first pane's top-left corner, under its legend line
     (lower with the pane heads and the favourites strip); there the indicator legend goes under the
     strip: legend line, quick order, indicator legend. Measured, so every layout is followed; where
     the strip is not over a pane (the other panes, the narrow layout, which puts it under the
     charts) the stylesheet's place under the legend line holds. */
  function placeLegends() {
    var q = $("quicktrade").getBoundingClientRect();
    panes.forEach(function (p) {
      if (!p.legend) return;
      var h = p.host.getBoundingClientRect();
      var over = q.width > 0 && q.left < h.right && q.right > h.left && q.top < h.bottom && q.bottom > h.top;
      p.legend.setTop(over ? Math.round(q.bottom - h.top + 4) : null);
    });
  }
  if (window.ResizeObserver) {
    var legObs = new ResizeObserver(placeLegends);
    legObs.observe($("panes"));
    legObs.observe($("quicktrade"));
  }
  var legendHandlers = {
    eye: legendEye, settings: legendSettings, remove: legendRemove, more: legendMore,
    collapse: function () {
      hideLegendMenu();
      session.prefs.legendCollapsed = !session.prefs.legendCollapsed;
      save();
      panes.forEach(syncLegend);
    },
  };

  function scaleName() { return ["normal", "log", "percentage"].indexOf(session.prefs.scale) >= 0 ? session.prefs.scale : "normal"; }
  function applyScale() {
    var s = scaleName();
    $("scaleBtns").querySelectorAll("button[data-scale]").forEach(function (b) {
      b.setAttribute("aria-pressed", String(b.dataset.scale === s));
    });
    panes.forEach(function (p) { p.applyScale(s); });
  }
  /* % and log are toggles: pressing the one that is on goes back to the linear scale. */
  $("scaleBtns").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-scale]");
    if (!b) return;
    session.prefs.scale = scaleName() === b.dataset.scale ? "normal" : b.dataset.scale;
    save();
    applyScale();
  });
  $("autoBtn").onclick = function () { panes.forEach(function (p) { p.chart.autoScale(); }); };
  /* 1D … All: how much of the charted series is on screen, on the active chart. */
  $("ranges").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-range]");
    if (b && S.inst) chart.showRange(+b.dataset.range);
  });

  var TZS = ["UTC", "America/New_York", "Europe/London", "Europe/Prague", "local"];
  function tzName() {
    var z = TZS.indexOf(session.prefs.tz) >= 0 ? session.prefs.tz : "UTC";
    return z === "local" ? Intl.DateTimeFormat().resolvedOptions().timeZone : z;
  }
  function applyTz() {
    $("tz").value = TZS.indexOf(session.prefs.tz) >= 0 ? session.prefs.tz : "UTC";
    var z = tzName();
    // A new zone re-keys each chart's candles; the indicators are drawn again with them.
    panes.forEach(function (p) { p.applyTz(z); drawIndicators(p); });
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
    a.href = chart.picture();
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
    $("themeBtn").innerHTML = Icons.svg(light ? "moon" : "sun");
    panes.forEach(function (p) { p.applyTheme(PALETTES[light ? "light" : "dark"]); drawIndicators(p); });
  }
  $("themeBtn").onclick = function () { session.prefs.theme = session.prefs.theme === "light" ? "dark" : "light"; save(); applyTheme(); };

  function openKeys() { if (!$("keysDlg").open) $("keysDlg").showModal(); }

  /* --- candle style: kept for this browser, not per session ----------------------------- */
  var CANDLE_FIELDS = [["body", "csBody"], ["border", "csBorder"], ["wick", "csWick"]];
  function paintCandleForm(style) {
    CANDLE_FIELDS.forEach(function (f) {
      var part = style[f[0]];
      $(f[1] + "On").checked = part.on;
      $(f[1] + "Up").value = part.up;
      $(f[1] + "Down").value = part.down;
      $(f[1] + "Up").disabled = $(f[1] + "Down").disabled = !part.on;
    });
    $("csPrevClose").checked = style.prevClose;
  }
  function setCandleStyle(style) {
    style = window.ReplayChart.cleanCandles(style);
    try { storage.setItem(CANDLE_KEY, JSON.stringify(style)); } catch (e) { /* private mode: this visit only */ }
    panes.forEach(function (p) { p.applyCandles(style); });
    paintCandleForm(style);
  }
  function readCandleForm() {
    var style = { prevClose: $("csPrevClose").checked };
    CANDLE_FIELDS.forEach(function (f) {
      style[f[0]] = { on: $(f[1] + "On").checked, up: $(f[1] + "Up").value, down: $(f[1] + "Down").value };
    });
    return style;
  }
  function openStyle() {
    paintCandleForm(candleStyle());
    if (!$("styleDlg").open) { $("styleDlg").showModal(); $("csBodyOn").focus(); }   // the first setting, not the close button in the header
  }
  $("styleBtn").onclick = openStyle;
  /* Every change shows on the chart at once: a colour while it is being picked, a switch when flipped. */
  $("styleDlg").addEventListener("input", function (e) { if (e.target.id && e.target.id.indexOf("cs") === 0) setCandleStyle(readCandleForm()); });
  $("styleReset").onclick = function () { setCandleStyle(null); };
  $("keysBtn").onclick = openKeys;
  /* A primary press outside chart settings, the shortcuts, the trade entry or the symbol search (on the backdrop) closes it.
     Not the TradingView settings (#tvDlg): there Cancel reverts every edit and Ok stores them, so a
     stray press must do neither. */
  ["styleDlg", "keysDlg", "tradeDlg", "symbolDlg"].forEach(function (id) {
    $(id).addEventListener("pointerdown", function (e) {
      var r = this.getBoundingClientRect();
      if (e.button === 0 && e.target === this && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) this.close();
    });
  });
  $("play").onclick = toggleAuto;

  /* --- the workspace's arrangement in this browser: where the replay bar was dragged and
     whether the positions are folded. Read once here; written only by a drag, a double-click
     on the grip or the fold button. */
  var UI_KEY = "smcreplay.ui";
  function readUi() {
    try { var v = JSON.parse(storage.getItem(UI_KEY)); return v && typeof v === "object" && !Array.isArray(v) ? v : {}; } catch (e) { return {}; }
  }
  function writeUi(key, value) {
    var v = readUi();
    if (value === undefined) delete v[key]; else v[key] = value;
    try { storage.setItem(UI_KEY, JSON.stringify(v)); } catch (e) { /* storage full or blocked: the arrangement is not kept */ }
  }
  var ui0 = readUi();
  /* The replay bar floats over the charts and is offset from its home by a drag; the offset
     shown is the wanted one kept on the charts (a smaller window or a taller table moves it in). */
  var rbWant = { dx: 0, dy: 0 }, rbAt = { dx: 0, dy: 0 };
  function placeReplayBar(dx, dy) {
    var bar = $("replaybar");
    if (!narrowMq.matches) {
      var p = $("panes").getBoundingClientRect(), r = bar.getBoundingClientRect();
      var left = r.left - rbAt.dx, top = r.top - rbAt.dy;   // where it sits with no offset
      if (p.width && r.width) {
        dx = Math.max(p.left - left, Math.min(p.right - left - r.width, dx));
        dy = Math.max(p.top - top, Math.min(p.bottom - top - r.height, dy));
      }
    }
    rbAt = { dx: Math.round(dx) || 0, dy: Math.round(dy) || 0 };
    bar.style.setProperty("--rb-dx", rbAt.dx + "px");
    bar.style.setProperty("--rb-dy", rbAt.dy + "px");
  }
  if (ui0.replay && isFinite(ui0.replay.dx) && isFinite(ui0.replay.dy)) {
    rbWant = { dx: Number(ui0.replay.dx), dy: Number(ui0.replay.dy) };
    placeReplayBar(rbWant.dx, rbWant.dy);
  }
  /* The charts change size with the window and the table; the bar with its contents (the step list follows the clock). */
  if (window.ResizeObserver) {
    var rbObs = new ResizeObserver(function () { placeReplayBar(rbWant.dx, rbWant.dy); });
    rbObs.observe($("panes"));
    rbObs.observe($("replaybar"));
  }
  (function () {
    var grip = document.querySelector("#replaybar .rb-grip"), drag = null;
    grip.addEventListener("pointerdown", function (e) {
      if (e.button !== 0 || narrowMq.matches || drag) return;
      e.preventDefault();
      if (grip.setPointerCapture) { try { grip.setPointerCapture(e.pointerId); } catch (err) { /* a synthetic pointer has nothing to capture */ } }
      drag = { id: e.pointerId, x: e.clientX, y: e.clientY, dx: rbAt.dx, dy: rbAt.dy, moved: false };
    });
    grip.addEventListener("pointermove", function (e) {
      if (!drag || e.pointerId !== drag.id) return;   // only the pointer that took hold of the grip moves it
      var dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (dx || dy) drag.moved = true;
      placeReplayBar(drag.dx + dx, drag.dy + dy);
    });
    function drop(e) {
      if (!drag || (e && e.pointerId !== drag.id)) return;
      var moved = drag.moved;
      drag = null;
      if (!moved) return;
      rbWant = { dx: rbAt.dx, dy: rbAt.dy };
      writeUi("replay", rbWant);
    }
    grip.addEventListener("pointerup", drop);
    grip.addEventListener("pointercancel", drop);
    grip.addEventListener("lostpointercapture", drop);
    function goHome() {
      rbWant = { dx: 0, dy: 0 };
      placeReplayBar(0, 0);
      writeUi("replay", undefined);
    }
    grip.addEventListener("dblclick", goHome);
    /* On the keyboard: the arrows move it 16px a press, kept on the charts and stored like a drag;
       Home puts it back. The keys stop here, so → does not also step the replay. */
    var STEPS = { ArrowLeft: [-16, 0], ArrowRight: [16, 0], ArrowUp: [0, -16], ArrowDown: [0, 16] };
    grip.addEventListener("keydown", function (e) {
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;   // ⇧← and the like are the page's own (step back)
      if (e.key === "Home") { e.preventDefault(); e.stopPropagation(); goHome(); return; }
      var d = STEPS[e.key];
      if (!d || narrowMq.matches) return;
      e.preventDefault();
      e.stopPropagation();
      placeReplayBar(rbAt.dx + d[0], rbAt.dy + d[1]);
      rbWant = { dx: rbAt.dx, dy: rbAt.dy };
      writeUi("replay", rbWant);
    });
  })();
  /* The positions fold to their head (tabs, balance); the charts take the room. */
  function foldPositions(shut) {
    $("positions").classList.toggle("is-collapsed", shut);
    $("posToggle").setAttribute("aria-expanded", String(!shut));
    $("posToggle").title = shut ? "Expand the panel" : "Collapse the panel";
  }
  if (ui0.pos === false) foldPositions(true);
  $("posToggle").onclick = function () {
    var shut = !$("positions").classList.contains("is-collapsed");
    foldPositions(shut);
    writeUi("pos", !shut);
  };
  /* The side panel shows one of its four views, or none (the charts take its width). The
     choice is kept per browser once the user has made one; Order is the first view. */
  var PANELS = ["order", "drawings", "journal", "account"], openPanel = "order";
  function showPanel(name, user) {
    if (PANELS.indexOf(name) < 0) name = null;
    openPanel = name;
    document.querySelectorAll(".panel .pview").forEach(function (v) { v.hidden = v.getAttribute("data-panel") !== name; });
    document.querySelectorAll("#dock button[data-panel]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.getAttribute("data-panel") === name)); });
    document.querySelector(".appmain").classList.toggle("panel-closed", !name);
    if (user) writeUi("panel", name);
  }
  /* An order the user starts from somewhere else (a key, the chart's menu, a position tool, Enter,
     the quick order's refusal) shows the ticket it went to. An error the replay brings to the ticket
     on its own changes nothing: the user is looking at another view on purpose. */
  function showOrder() { if (openPanel !== "order") showPanel("order", true); }
  if (ui0.panel === null || PANELS.indexOf(ui0.panel) >= 0) showPanel(ui0.panel, false);   // anything else: the first view
  $("dock").addEventListener("click", function (e) {
    var b = e.target.closest("button[data-panel]");
    if (b) showPanel(openPanel === b.getAttribute("data-panel") ? null : b.getAttribute("data-panel"), true);
  });
  $("dock").addEventListener("keydown", function (e) {
    if (e.key === " " || e.key === "Enter") e.stopPropagation();   // the button's own, not the replay's shortcuts
  });
  document.querySelectorAll(".panel .pclose").forEach(function (b) {
    b.onclick = function () {
      var name = b.closest(".pview").getAttribute("data-panel");
      showPanel(null, true);
      var d = document.querySelector('#dock button[data-panel="' + name + '"]');
      if (d && d.offsetParent) d.focus();   // the button that opens it again, not the hidden one
    };
  });
  // After ticket.js's own handler (registered earlier): a refused quick order shows its reason, every time.
  ["qBuy", "qSell"].forEach(function (id) {
    $(id).addEventListener("click", function () { if ($("ticketError").textContent && !loading()) showOrder(); });
  });
  /* A tab of the folded table means "show me this": it unfolds (positions.js switches the tab). */
  document.querySelector("#positions .ptabs").addEventListener("click", function (e) {
    if (!e.target.closest || !e.target.closest("[role=tab]") || !$("positions").classList.contains("is-collapsed")) return;
    foldPositions(false);
    writeUi("pos", true);
  });
  $("hideBal").onclick = function () { session.prefs.hideBal = !session.prefs.hideBal; refresh(); };
  $("export").onclick = exportCsv;
  $("share").onclick = shareLink;

  $("reset").onclick = function () {
    if (checkStale()) return;
    // The balance is the start plus the journal: clearing it would hand a started prop
    // session its losses back while the rules keep running.
    if (propStarted()) { toast("The journal cannot be cleared in a prop session that has started.", "warn"); return; }
    if (!session.journal.length) { toast("The journal is already empty.", "warn"); return; }
    var n = session.journal.length;
    UI.confirm({ title: "Clear all " + n + " logged " + (n === 1 ? "trade" : "trades") + "?", text: "The journal, its notes and its snapshots go with them. This cannot be undone.", ok: "Clear journal", cancel: "Keep the journal", danger: true }).then(function (yes) {
      if (!yes || checkStale() || propStarted()) return;   // another tab can change the session while the question is open
      session.journal = [];
      if (Sh) Sh.removeSession(session.id).catch(function () {});
      refresh();
      toast("Journal cleared.");
    });
  };

  $("symbol").onchange = function () { chartSymbol(this.value); };

  /* --- symbol search: a dialog over the hidden #symbol, which keeps the value ------------ */
  var SYM_NAMES = { EURUSD: "Euro / US Dollar", GBPUSD: "British Pound / US Dollar", AUDUSD: "Australian Dollar / US Dollar",
    USDCAD: "US Dollar / Canadian Dollar", USDJPY: "US Dollar / Japanese Yen", XAUUSD: "Gold / US Dollar" };
  /* The button shows #symbol's value whoever sets it: a pick, the test API, or code (restoreInputs). */
  function paintSymbolBtn() {
    var v = $("symbol").value;
    $("symbolLab").textContent = v;
    $("symbolBtn").setAttribute("aria-label", v ? "Symbol: " + v : "Symbol");
  }
  (function () {
    var sel = $("symbol"), proto = HTMLSelectElement.prototype;
    ["value", "selectedIndex"].forEach(function (prop) {
      var d = Object.getOwnPropertyDescriptor(proto, prop);
      Object.defineProperty(sel, prop, { configurable: true, enumerable: true,
        get: function () { return d.get.call(sel); },
        set: function (v) { d.set.call(sel, v); paintSymbolBtn(); } });
    });
    sel.addEventListener("input", paintSymbolBtn);
    sel.addEventListener("change", paintSymbolBtn);
  })();
  /* One row per instrument of the manifest: the symbol, its name, the last price at the replay
     clock when the session has its bars (else a dash: nothing is loaded for the list), and what a
     pick does: Open (on the active chart), Watchlist (in the session), Add. */
  function symbolRows() {
    var cur = S.inst ? S.inst.symbol : $("symbol").value, mine = session.symbols || [];
    $("symbolList").innerHTML = instruments.map(function (sym) {
      var ser = SER[sym], i = ser && session.clockTs != null ? O.idxAt(ser.bars, session.clockTs) : -1;
      var px = i >= 0 ? Number(ser.bars[i].close).toFixed(ser.inst.digits) : "—";
      var tag = sym === cur ? ["Open", "is-open"] : mine.indexOf(sym) >= 0 ? ["Watchlist", "is-watch"] : ["Add", ""];
      return "<button type='button' class='mi' role='option' tabindex='-1' aria-selected='" + (sym === cur) + "' data-sym='" + esc(sym) + "'>" +
        "<span class='sym-id'>" + esc(sym) + "</span><span class='sym-name'>" + esc(SYM_NAMES[sym] || "") + "</span>" +
        "<span class='sym-px'>" + px + "</span><span class='sym-tag " + tag[1] + "'>" + tag[0] + "</span></button>";
    }).join("");
    filterSymbols();
  }
  function shownSymbols() {
    return Array.prototype.filter.call($("symbolList").querySelectorAll("[role=option]"), function (b) { return !b.hidden; });
  }
  function filterSymbols() {
    var q = $("symbolSearch").value.trim().toLowerCase(), n = 0;
    $("symbolList").querySelectorAll("[role=option]").forEach(function (b) {
      var sym = b.dataset.sym, hit = !q || sym.toLowerCase().indexOf(q) >= 0 || (SYM_NAMES[sym] || "").toLowerCase().indexOf(q) >= 0;
      b.hidden = !hit;
      if (hit) n += 1;
    });
    $("symbolNone").hidden = n > 0;
  }
  function openSymbols() {
    var d = $("symbolDlg");
    if (d.open || !instruments.length) return;
    hideChartPopups();
    $("symbolSearch").value = "";
    symbolRows();
    d.showModal();
    $("symbolBtn").setAttribute("aria-expanded", "true");
    $("symbolSearch").focus();
  }
  function pickSymbol(sym) {
    var sel = $("symbol");
    $("symbolDlg").close();
    if (!sym || sym === sel.value) return;
    sel.value = sym;
    sel.dispatchEvent(new Event("change", { bubbles: true }));   // #symbol's onchange: chartSymbol
  }
  $("symbolBtn").onclick = openSymbols;
  $("symbolDlg").addEventListener("close", function () {
    $("symbolBtn").setAttribute("aria-expanded", "false");
    if (!document.activeElement || document.activeElement === document.body) $("symbolBtn").focus();
  });
  $("symbolSearch").addEventListener("input", filterSymbols);
  $("symbolList").addEventListener("click", function (e) {
    var b = e.target.closest("[role=option]");
    if (b) pickSymbol(b.dataset.sym);
  });
  $("symbolDlg").querySelector("[data-close]").onclick = function () { $("symbolDlg").close(); };
  /* The field keeps the focus while typing; the arrows walk the rows (the list's own keys:
     arrows, Home / End); a letter typed on a row goes back into the field. Every key stops here,
     so the page's shortcuts stay out; Escape still closes the dialog (its default action). */
  $("symbolDlg").addEventListener("keydown", function (e) {
    var rows = shownSymbols(), at = rows.indexOf(document.activeElement), field = $("symbolSearch"), to = null;
    e.stopPropagation();
    if (e.key === "ArrowDown") to = at < 0 ? 0 : Math.min(at + 1, rows.length - 1);
    else if (e.key === "ArrowUp") { if (at <= 0) { if (at === 0) { e.preventDefault(); field.focus(); } return; } to = at - 1; }
    else if ((e.key === "Home" || e.key === "End") && at >= 0) to = e.key === "Home" ? 0 : rows.length - 1;
    else if (e.key === "Enter" && e.target === field) { e.preventDefault(); if (rows.length) pickSymbol(rows[0].dataset.sym); return; }
    else if (at >= 0 && e.key && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) { field.focus(); return; }
    else return;
    e.preventDefault();
    if (rows[to]) rows[to].focus();
  });

  $("tf").onchange = function () { paneTimeframe(activePane(), this.value); paintTf(); };

  $("speed").onchange = function () {
    if (autoTimer) { stopAuto(); toggleAuto(); }
  };

  /* --- drawings: persisted per symbol, undoable ----------------------------------
     A drawing made on the dollar-index pane says `ref: true` and is kept under the index's
     own symbol, so it is on that pane whatever pair is charted above it. */
  /* A drawing appears only from the replay bar it was made on (madeAt, seconds), so an
     earlier date of the same symbol never shows a level drawn with later bars in view. */
  function shownAt(d) { return paneShows(activePane(), d); }
  /* Whether pane `p` has the reference sub-pane on its chart. */
  function refOn(p) { return !!(p.view.ref && p.view.refShown); }
  function refSym() { var r = D.reference(); return r ? r.symbol : null; }
  function refList() {
    var key = refSym();
    return key ? (session.drawings[key] || []).filter(function (d) { return d.ref; }) : [];
  }
  /* Whether drawing `d` (of the pane's symbol) is on pane `p` at its clock bar. */
  function visibleOn(p, d) {
    var b = p.view.bars[p.view.cursor];
    return d.madeAt == null || !b || d.madeAt <= b.time;
  }
  /* Whether pane `p` shows drawing `d` of its symbol: from the bar it was made on, and,
     with drawing sync off while several charts are on screen, only on the pane it was made
     on (0 when it does not say). One chart on screen shows them all: the sync toggles are
     hidden then, so nothing could bring the others back. */
  function paneShows(p, d) {
    if (d.ref && !refOn(p)) return false;   // no sub-pane to be on
    return visibleOn(p, d) && (session.layout.sync.drawings || panes.length === 1 || (d.pane || 0) === slotOf(p));
  }
  /* The drawings on pane `p`'s chart: its symbol's, then the reference pane's. */
  function paneDrawings(p) {
    var sym = p.view.inst ? p.view.inst.symbol : null;
    if (!sym) return [];
    return (session.drawings[sym] || []).filter(function (d) { return !d.ref; }).concat(refList())
      .filter(function (d) { return paneShows(p, d); });
  }
  function shownList() { return paneDrawings(activePane()); }
  /* The stored list drawing `d` belongs to (the charted symbol's when absent). */
  function listKey(d) { return d && d.ref ? refSym() : (S.inst ? S.inst.symbol : "_"); }
  function listOf(d) {
    var k = listKey(d);
    return session.drawings[k] || (session.drawings[k] = []);
  }
  function drawList() { return listOf(null); }
  function findDrawing(id) {
    function is(d) { return d.id === id; }
    return drawList().filter(function (d) { return !d.ref; }).filter(is)[0] || refList().filter(is)[0] || null;
  }
  /* Apply `cmd` to the list its drawing belongs to and show the result everywhere. */
  function commit(cmd) {
    var d = cmd.after || cmd.before, key = listKey(d);
    session.drawings[key] = Dr.apply(listOf(d), cmd);
    S.shown = shownList().map(function (x) { return x.id; });
    save();
    renderTree();
    // Every other pane that shows this list has the change, locked.
    panes.forEach(function (p) {
      if (p === activePane() || !p.view.inst) return;
      if (d.ref ? refOn(p) : p.view.inst.symbol === key) mountAll(p);
    });
  }

  function isPositionTool(name) { return Tools.isPosition(name); }
  /* The drawing events of pane `p`'s chart. Only the active chart takes input, so only
     its events act; a passive chart's are dropped. */
  function chartHandlers(p) {
    var h = {
      drawn: function (ov) { onDrawn(ov); },
      moveStart: function (ov) { moving[ov.id] = findDrawing(ov.id); },
      moveEnd: function (ov) {
        var before = moving[ov.id];
        delete moving[ov.id];
        var after = Dr.serialize(ov);
        if (before) { after.madeAt = before.madeAt; after.styles = before.styles; if (before.pane != null) after.pane = before.pane; }
        if (before && JSON.stringify(before.points) !== JSON.stringify(after.points)) {
          stack.push({ op: "modify", before: before, after: after });
          commit({ op: "modify", before: before, after: after });
        }
        if (isPositionTool(ov.name)) showPlace(ov);
      },
      selected: function (ov) {
        if (ov && isPositionTool(ov.name)) showPlace(ov);
        else $("posPlace").hidden = true;
        syncBar();
      },
      /* The chart dropped its tool (a drawing was finished, or Esc): the rail follows. */
      tool: function (name) {
        if (name) return;
        keepId = null;
        rail.setArmed(null);
      },
      /* A double-click on a label: edit its text, as one undoable change. */
      textEdit: function (ov) {
        var d = findDrawing(ov.id);
        if (!d || d.lock) return;
        var was = typeof d.extendData === "string" ? d.extendData : "";
        UI.prompt({ title: "Label text", value: was, ok: "Save", maxLength: 80 }).then(function (txt) {
          var now = findDrawing(ov.id);   // it may have been removed while the dialog was open
          if (!now || txt == null || !String(txt).trim() || String(txt).trim() === was) return;
          var after = JSON.parse(JSON.stringify(now));
          after.extendData = String(txt).trim().slice(0, 80);
          doCmd({ op: "modify", before: now, after: after });
        });
      },
    };
    var out = {};
    Object.keys(h).forEach(function (k) {
      out[k] = function () { if (p === activePane()) return h[k].apply(null, arguments); };
    });
    return out;
  }
  /* A drawing as the chart mounts it; `locked` for a pane that is not the active one. */
  function overlaySpec(d, locked) {
    return { id: d.id, name: d.name, points: d.points, lock: !!locked || !!d.lock, visible: d.visible !== false,
      extendData: d.extendData, styles: d.styles, ref: !!d.ref };
  }
  /* (Re)mount the drawings shown on pane `p` (the active one when absent) at its clock bar.
     Runs after every redraw of that chart, since the points are keyed with the bars. Only
     the active pane takes input: elsewhere every drawing is mounted locked. When a drawing
     drops out of the active pane because the clock went back, the undo history goes too:
     it could otherwise remove or restore a drawing that is not on the chart. */
  function mountAll(p) {
    p = p || activePane();
    var v = p.view, mine = p === activePane();
    if (!v.inst) return;
    var shown = paneDrawings(p), ids = shown.map(function (d) { return d.id; });
    if (mine && v.shown && v.shown.some(function (id) { return ids.indexOf(id) < 0 && findDrawing(id); })) stack.clear();
    // The active chart may hold an armed tool, which removing the whole group would drop.
    if (mine) drawList().concat(refList()).forEach(function (d) { p.chart.removeOverlay(d.id); });
    else p.chart.removeOverlay({ groupId: "drawings" });
    shown.forEach(function (d) { p.chart.createOverlay(overlaySpec(d, !mine)); });
    v.shown = ids;
    if (mine) { renderTree(); syncBar(); }
  }
  /* After a step forward: remount a pane only when the set of drawings it shows changed. */
  function syncShown() {
    panes.forEach(function (p) {
      if (!p.view.inst) return;
      var ids = paneDrawings(p).map(function (d) { return d.id; });
      if (!p.view.shown || ids.join("|") !== p.view.shown.join("|")) mountAll(p);
    });
  }
  /* Take every drawing off pane `p` (the active one when absent). */
  function unmountAll(p) {
    p = p || activePane();
    if (p === activePane()) { hideChartPopups(); bar.hide(); }
    p.chart.removeOverlay({ groupId: "drawings" });
    p.view.shown = null;
  }
  function disarmTool() {
    keepId = null;
    chart.cancelTool();
    rail.setArmed(null);
  }

  /* Apply a command to the chart and the list without touching history (undo/redo use this). */
  function applyCmd(cmd) {
    hideChartPopups();
    if (cmd.op === "create") { if (shownAt(cmd.after)) chart.createOverlay(overlaySpec(cmd.after)); }
    else if (cmd.op === "remove") chart.removeOverlay(cmd.before.id);
    else chart.overrideOverlay({ id: cmd.after.id, points: cmd.after.points, lock: cmd.after.lock,
      visible: cmd.after.visible, extendData: cmd.after.extendData, styles: cmd.after.styles || null });
    commit(cmd);
    syncBar();
  }
  function doCmd(cmd) { stack.push(cmd); applyCmd(cmd); }
  function loading() { return !$("veil").hidden; }
  function undo() { if (loading()) return; var c = stack.undo(); if (c) applyCmd(c); }
  function redo() { if (loading()) return; var c = stack.redo(); if (c) applyCmd(c); }
  $("undoBtn").onclick = undo;
  $("redoBtn").onclick = redo;

  /* A drawing the user just finished on the chart. */
  function onDrawn(ov) {
    if (!Tools.isText(ov.name)) { finishDrawn(ov); return; }
    var pane = chart;   // the answer comes later: the drawing stays with the chart it was made on
    UI.prompt({ title: "Label text", value: "Note", ok: "Save", maxLength: 80 }).then(function (txt) {
      if (txt == null || !String(txt).trim()) { pane.removeOverlay(ov.id); disarmTool(); return; }
      pane.overrideOverlay({ id: ov.id, extendData: String(txt).trim().slice(0, 80) });
      finishDrawn(pane.getOverlayById(ov.id));
    });
  }
  function finishDrawn(ov) {
    var d = Dr.serialize(ov);
    d.madeAt = curBar() ? curBar().time : null;
    // The layout slot it was made on, also when one chart stands in for the stored layout.
    if (session.layout.n > 1) d.pane = slotOf(activePane());
    stack.push({ op: "create", before: null, after: d });
    commit({ op: "create", before: null, after: d });
    // A position always hands back to the cursor, so its Place-order button can be used.
    if (isPositionTool(ov.name)) { disarmTool(); showPlace(ov); return; }
    // With keep-drawing on, the chart holds the tool armed for the next drawing.
    if (session.prefs.keepDrawing && chart.armed()) keepId = Dr.newId();
  }

  /* The rail asks for a tool (null: the cursor); the chart of the active pane takes it. */
  var rail = window.ReplayRail.mount({
    rail: document.querySelector(".rail"), groups: $("railGroups"), flyout: $("flyout"), favbar: $("favbar"), storage: storage,
    onArm: function (name) {
      disarmTool();
      if (!name) return;
      rail.setArmed(name);
      chart.startTool(name);
    },
    onFavs: function (count) {
      $("chart").classList.toggle("hasfav", count > 0);   // the chart legend moves under the strip
      placeLegends();                                     // the quick order with it, and the indicator legend under that
      if (bar) bar.place();                               // and the drawing bar with it
    },
  });

  /* The toolbar of the one selected drawing, on the active chart. Every change is a command. */
  function selectedDrawing() {
    var ids = S && S.inst ? chart.selection() : [];
    return ids.length === 1 ? findDrawing(ids[0]) : null;
  }
  var bar = window.ReplayStyleBar.mount({
    onStyle: function (patch) {
      var d = selectedDrawing();
      if (!d || d.lock || loading()) return;
      var after = JSON.parse(JSON.stringify(d)), key;
      after.styles = after.styles && typeof after.styles === "object" ? after.styles : {};
      for (key in patch) after.styles[key] = patch[key];
      doCmd({ op: "modify", before: d, after: after });
    },
    onLock: function () {
      var d = selectedDrawing();
      if (!d || loading()) return;
      var after = JSON.parse(JSON.stringify(d));
      after.lock = !d.lock;
      doCmd({ op: "modify", before: d, after: after });
    },
    onRemove: function () { removeSelected(); },
  });
  function syncBar() {
    var d = selectedDrawing(), look = d && shownAt(d) ? chart.styleOf(d.id) : null;
    if (!look) { bar.hide(); return; }
    bar.show(activePane().host, { id: d.id, label: Tools.label(d.name), color: look.color, width: look.width,
      lineStyle: look.lineStyle, fill: look.fill, lock: !!d.lock });
  }

  /* Delete / Backspace: every selected, unlocked drawing goes, each as an undoable command. */
  function removeSelected() {
    if (loading()) return false;
    var list = chart.selection().map(findDrawing).filter(function (d) { return d && !d.lock; });
    list.forEach(function (d) { doCmd({ op: "remove", before: d, after: null }); });
    return list.length > 0;
  }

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
    panes.forEach(function (p) { p.chart.setMagnet(magnetMode()); });
    save(); renderMagnet();
  };
  $("keepDraw").onclick = function () {
    session.prefs.keepDrawing = !session.prefs.keepDrawing;
    this.setAttribute("aria-pressed", String(!!session.prefs.keepDrawing));
    panes.forEach(function (p) { p.chart.setKeepDrawing(session.prefs.keepDrawing); });
    save();
  };
  $("keepDraw").setAttribute("aria-pressed", String(!!session.prefs.keepDrawing));
  renderMagnet();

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
      var label = esc(Tools.label(d.name)) + " " + (i + 1);
      // made on the dollar-index pane: the name, then the index's symbol as a tag
      var name = d.ref ? "<span class='tlabel'>" + label + "</span><span class='tref'>" + esc(refSym()) + "</span>" : label;
      var face = window.ReplayRail && Tools.known(d.name) ? ReplayRail.face(d.name) : "";   // fixed pictures, keyed by a known name
      return "<li data-id='" + esc(d.id) + "'" + (d.ref ? " data-ref='1'" : "") + (visible ? "" : " class='off'") + "><span class='ticon'>" + (face || Icons.svg("pencil")) + "</span>" +
        "<span class='tname'>" + name + "</span>" +
        "<button data-act='visible' aria-pressed='" + (!visible) + "' aria-label='" + (visible ? "Hide" : "Show") + "' title='" + (visible ? "Hide" : "Show") + "'>" + Icons.svg(visible ? "eye" : "eyeoff") + "</button>" +
        "<button data-act='lock' aria-pressed='" + lock + "' aria-label='" + (lock ? "Unlock" : "Lock") + "' title='" + (lock ? "Unlock" : "Lock") + "'>" + Icons.svg(lock ? "lock" : "unlock") + "</button>" +
        "<button data-act='remove' aria-label='Remove' title='Remove'>" + Icons.svg("trash") + "</button></li>";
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
    if (document.querySelector("dialog[open]") || legendMenuOpen()) return;
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "z") return;
    e.preventDefault();
    if (e.shiftKey) redo(); else undo();
  });

  /* --- right-click at a price: prefill a limit/stop ticket (never places) -------- */
  /* Right-click on a pane's chart (the press already made it the active one). */
  function chartMenu(p, e) {
    e.preventDefault();
    if (p !== activePane()) return;
    var rect = p.host.getBoundingClientRect(), pane = chart.getSize("candle_pane"), y = e.clientY - rect.top;
    // Orders are offered over the candles only: under them (volume, the dollar index) a height
    // is not a price of this symbol, and the menu holds the chart settings alone.
    var over = !!pane && y >= pane.top && y <= pane.top + pane.height;
    var price = over ? chart.priceAtY(y - pane.top) : null;
    if (over && (!price || !curBar())) return;
    var below = over && price < curBar().close;
    var items = !over ? [] : below ? [["long", "Buy limit", false], ["short", "Sell stop", true]]
                                   : [["short", "Sell limit", false], ["long", "Buy stop", true]];
    var m = $("ctxmenu");
    m.innerHTML = items.map(function (it, k) {   // fixed labels + a formatted number only: "Buy limit at 1.06120", the side as a tag
      var w = it[1].split(" ");
      return "<button class='mi' role='menuitem' data-k='" + k + "'><span class='tag " + (it[0] === "long" ? "up" : "dn") + "'>" + w[0] + "</span> " +
        "<span class='ctx-l'>" + w[1] + " at " + fmt(price) + "</span></button>";
    }).join("") + (over ? "<hr />" : "") + "<button class='mi' role='menuitem' data-settings='1'>" + Icons.svg("sliders") + "Chart settings…</button>";
    var off = chartOffset();
    m.style.left = (off.x + e.clientX - rect.left) + "px";
    m.style.top = (off.y + e.clientY - rect.top) + "px";
    m.hidden = false;
    m.querySelector("button[data-settings]").onclick = function () { m.hidden = true; openStyle(); };
    m.querySelectorAll("button[data-k]").forEach(function (b) {
      b.onclick = function () {
        m.hidden = true;
        var it = items[+b.dataset.k], sign = it[0] === "long" ? 1 : -1;
        // A stop order's entry is beyond the close, so its stop must clear the close too.
        var stop = defaultStopPips() * pip() + (it[2] ? Math.abs(price - curBar().close) : 0);
        showOrder();
        ticket.setDraftFromLevels({ dir: it[0], entry: price, sl: price - sign * stop, tp: price + sign * 2 * stop });
      };
    });
  }
  document.addEventListener("click", function (e) { if (!$("ctxmenu").contains(e.target)) $("ctxmenu").hidden = true; });
  document.addEventListener("keydown", function (e) {
    if (e.key !== "Escape") return;
    if (document.querySelector("dialog[open]")) return;   // Escape closes the top overlay only: the dialog, not the tool or the selection
    $("ctxmenu").hidden = true;
    if (indMenuOpen()) { closeIndMenu(); return; }   // a menu first; the tool and the selection stay
    // First the armed tool (and any half-placed drawing), then the selection.
    if (chart.armed()) disarmTool();
    else { chart.clearSelection(); $("posPlace").hidden = true; syncBar(); }
  });

  /* Which control, if any, holds focus only because the mouse pressed it. Space there is still the
     page's shortcut; Space on a control reached by Tab (or focused by code) is the control's own. */
  var OWN_SPACE = "button, summary, [role=button], [role=tab], [role=switch], [role=checkbox], [role=radio], [role=menuitem], [role=option]";
  var mouseFocus = null;
  document.addEventListener("pointerdown", function (e) {
    mouseFocus = e.target && e.target.closest ? e.target.closest(OWN_SPACE) : null;
  }, true);
  document.addEventListener("focusin", function (e) { if (e.target !== mouseFocus) mouseFocus = null; }, true);
  function keyFocused(el) { return el !== mouseFocus; }

  document.addEventListener("keydown", function (e) {
    var tag = (e.target.tagName || "").toLowerCase();
    if (document.querySelector("dialog[open]") || legendMenuOpen()) return;   // the sheet is modal: its Close button has focus, so Enter/Space must not trade
    // A legend button takes Space and Enter as any button does (above and below); Delete and
    // Backspace on one the keyboard is on must not take a drawing (after a click they do, as anywhere).
    var legBtn = e.target.closest && e.target.closest(".indlegend button");
    if ((e.key === "Delete" || e.key === "Backspace") && legBtn && keyFocused(legBtn)) return;
    if (tag === "input" || tag === "select" || tag === "textarea") return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var k = e.key.toLowerCase();
    if (e.key === "?") { e.preventDefault(); openKeys(); }
    else if (e.key === "/") { e.preventDefault(); openSymbols(); }
    else if (e.key === "ArrowLeft" && e.shiftKey) { e.preventDefault(); stepBack(); }
    else if (k === "n" || e.key === "ArrowRight") { e.preventDefault(); stepFwd(); }
    else if (k === " " || e.key === "Spacebar") {
      // Space presses a button, tab or switch the keyboard is on (as Enter does below): there the
      // shortcut gives way to the control's own Space. A button that merely kept focus after a
      // mouse click is not pressed again (a second Space must never place a second order); the
      // shortcut runs, as it always did.
      var own = e.target.closest && e.target.closest(OWN_SPACE);
      if (own && keyFocused(own)) return;
      e.preventDefault(); cycleSymbol(e.shiftKey ? -1 : 1);
    }
    else if (k === "p") { e.preventDefault(); toggleAuto(); }
    else if (k === "b") { showOrder(); ticket.setDir("long"); }
    else if (k === "s") { showOrder(); ticket.setDir("short"); }
    else if (k === "r") { randomDate(); }
    else if (k === "j") { jump("session"); }
    else if (k === "e") { (lastState ? lastState.open : []).forEach(function (x) { act(x.order.id, "close", "all"); }); }
    else if (e.key === "Delete" || e.key === "Backspace") { if (removeSelected()) e.preventDefault(); }
    else if (k === "enter") {
      // On a focused button or link Enter already activates it natively (the Place button included);
      // acting here as well would fire its handler twice, or press a second button's action.
      if (tag === "button" || tag === "a" || (e.target.closest && e.target.closest("tr.jrow"))) return;
      if (!$("enter").disabled) { e.preventDefault(); showOrder(); $("enter").onclick(); }
    }
  });

  /* Each pane as the tests see it. `lines` counts the order lines on its chart, `drawings`
     the drawings shown on it, `ind` its indicator overlays; `crosshairTs` is the time under
     its crosshair (null when it has none); `ready` is true once its chart has its size and
     has painted its bars (a test must not act on a chart before that). */
  function paneInfo(p) {
    var v = p.view, last = v.display[v.display.length - 1], lines = 0;
    Object.keys(v.lines).forEach(function (id) { lines += v.lines[id].length; });
    return { k: p.k, active: p === activePane(), symbol: v.inst ? v.inst.symbol : null, tf: v.tf, cursor: v.cursor,
      displayLen: v.display.length, lastTime: last ? last.time : null, lines: lines,
      drawings: v.shown ? v.shown.length : 0, ind: v.ind.length, crosshairTs: p.chart.crosshairTime(),
      // The dollar index: candles folded for this pane, candles charted in its sub-pane, overlays on it.
      ref: v.ref ? v.ref.display.length : 0, refShown: p.chart.referenceCount(), refInd: p.chart.referenceOverlayCount(),
      refDrawings: p.chart.referenceDrawingCount(),   // the drawings mounted on its sub-pane
      ready: v.display.length > 0 && p.chart.ready() };
  }
  window.__replay = { setRelay: function (v) { relay = !!v; }, notionRow: notionRow, shots: Sh, openTrade: openTrade, snapshotName: snapshotName,
    get chart() { return activePane().chart; }, get S() { return activePane().view; },
    get start() { return loadedStart; }, get keepId() { return keepId; },
    panes: function () { return panes.map(paneInfo); },
    panel: function (name) { showPanel(name, true); }, panelOpen: function () { return openPanel; },
    activate: function (k) { activate(k); },
    paneChart: function (k) { return panes[k] ? panes[k].chart : null; },
    ind: function () { return activePane().view.ind; },
    tv: function () { return activePane().view.ind.filter(function (o) { return o.k.indexOf("tv") === 0; }); },
    tvWatermark: function () { return activePane().tvWatermark || null; },
    /* Pane k's (default: the active pane's) indicator legend rows: { id, name, hidden, values }. */
    legend: function (k) { var p = k == null ? activePane() : panes[k]; return p ? p.legend.state() : null; },
    refInd: function () { return activePane().view.refInd; },
    indMounted: function () { return activePane().chart.computedCount(); },
    D: D, Co: Co, session: session, state: state, place: place, act: act,
    ensureAhead: ensureAhead, advanceTo: advanceTo, onLineDrag: onLineDrag,
    base: function () { return D.baseSeconds(session.clock); },
    SER: function () { return SER; }, ref: function () { return REF; }, barsMap: barsMap, chartSymbol: chartSymbol, openSession: openSession,
    drawings: function () { return drawList(); }, refDrawings: function () { return refList(); }, undo: undo, redo: redo,
    /* The price text a range tool draws for these points on the active chart: on its reference pane, or on the candles. */
    rangeText: function (points, onRef) { return onRef ? refPriceLabel(points, S) : priceLabel(points, S); },
    rangeLabel: function (id) {   // the text the range overlays draw, via the same functions
      var ov = chart.getOverlayById(id);
      if (!ov) return null;
      return ov.name === "dateRange" ? dateLabel(ov.points)
        : ov.name === "datePriceRange" ? priceLabel(ov.points) + " · " + dateLabel(ov.points) : priceLabel(ov.points);
    } };
  /* The panes the stored layout asks for (one on a small screen), the stored active one
     active, each with the session's chart settings. */
  (function () {
    var n = shownCount();
    for (var k = 0; k < n; k++) panes.push(makePane(k));
    pointAt(n > 1 ? session.layout.active : 0);
    $("ctype").value = S.chartType;
    applyTheme(); applyScale(); applyTz();
    layoutChrome();
  })();
  boot();
})();
