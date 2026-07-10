// SMC Replay — free static FX bar-replay practice tool (no backend).
// Chart: klinecharts (Apache-2.0). Data: pre-baked historical EURUSD M5 with
// killzone tags. Trade pricing runs fully client-side and is deliberately
// PESSIMISTIC: you cross the spread on exits, stops slip against you, and a
// bar spanning both stop and target books the stop first.
(function () {
  "use strict";
  const PIP = 0.0001, ACCOUNT = 100000, PIP_VALUE = 10;
  // Cost model (mirrors the research backtester): session-aware spread + slip.
  const SPREAD_KZ = 1.0, SPREAD_OFF = 2.5, STOP_SLIP = 0.5;
  const SESSION = { 0: null, 1: "lo", 2: "ny" };
  const $ = (id) => document.getElementById(id);

  const S = {
    all: [], bars: [], cursor: 0, dir: "long", trade: null, closed: null,
    logged: [], timer: null, zones: [], lastZone: null,
    lines: { entry: null, sl: null, tp: null }, marks: [], drawings: [],
  };

  const fmt = (p) => p.toFixed(5);
  const kbar = (b) => ({
    timestamp: b.time * 1000, open: b.open, high: b.high, low: b.low, close: b.close,
  });

  // ---- pessimistic exit pricing (client-side port of the cost model) --------
  function exitPrice(sideSign, level, inKz, isStop) {
    const half = (inKz ? SPREAD_KZ : SPREAD_OFF) / 2.0;
    const adverse = (half + (isStop ? STOP_SLIP : 0)) * PIP;
    return level - sideSign * adverse;
  }
  // Resolve a manual trade against everything after the entry bar.
  function priceTrade(t) {
    const side = t.dir === "long" ? 1 : -1;
    const risk = Math.abs(t.entry - t.sl);
    const startIdx = S.all.findIndex((b) => b.time > t.entryTime);
    if (startIdx < 0 || risk === 0) return null;
    for (let i = startIdx; i < S.all.length; i++) {
      const b = S.all[i], inKz = !!b.session;
      const slHit = side > 0 ? b.low <= t.sl : b.high >= t.sl;
      const tpHit = side > 0 ? b.high >= t.tp : b.low <= t.tp;
      if (slHit) { // stop-first on ambiguity
        const px = exitPrice(side, t.sl, inKz, true);
        return { r: (side * (px - t.entry)) / risk, reason: "stop", exitTime: b.time };
      }
      if (tpHit) {
        const px = exitPrice(side, t.tp, inKz, false);
        return { r: (side * (px - t.entry)) / risk, reason: "target", exitTime: b.time };
      }
    }
    const last = S.all[S.all.length - 1];
    const px = exitPrice(side, last.close, !!last.session, false);
    return { r: (side * (px - t.entry)) / risk, reason: "open", exitTime: last.time };
  }

  // ---- custom overlays -------------------------------------------------------
  klinecharts.registerOverlay({
    name: "sessionZone",
    totalStep: 3,
    lock: true,
    needDefaultPointFigure: false,
    needDefaultXAxisFigure: false,
    needDefaultYAxisFigure: false,
    createPointFigures: ({ coordinates, bounding, overlay }) => {
      if (coordinates.length < 2) return [];
      const x0 = Math.min(coordinates[0].x, coordinates[1].x);
      const x1 = Math.max(coordinates[0].x, coordinates[1].x);
      const color = overlay.extendData === "ny"
        ? "rgba(80,140,220,.07)" : "rgba(217,164,65,.07)";
      return [{
        type: "rect",
        attrs: { x: x0, y: 0, width: Math.max(x1 - x0, 1), height: bounding.height },
        styles: { style: "fill", color },
        ignoreEvent: true,
      }];
    },
  });
  klinecharts.registerOverlay({
    name: "fvgBox",
    totalStep: 3,
    createPointFigures: ({ coordinates }) => {
      if (coordinates.length < 2) return [];
      const [a, b] = coordinates;
      return [{
        type: "rect",
        attrs: {
          x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
          width: Math.abs(b.x - a.x), height: Math.abs(b.y - a.y),
        },
        styles: {
          style: "stroke_fill", color: "rgba(217,164,65,.14)",
          borderColor: "#d9a441", borderSize: 1,
        },
      }];
    },
  });

  // ---- chart ------------------------------------------------------------------
  const chart = klinecharts.init("chart", { timezone: "UTC" });
  chart.setStyles({
    grid: { horizontal: { color: "#1a202a" }, vertical: { color: "#1a202a" } },
    candle: {
      bar: {
        upColor: "#4cc286", downColor: "#e0687a",
        upBorderColor: "#4cc286", downBorderColor: "#e0687a",
        upWickColor: "#4cc286", downWickColor: "#e0687a",
      },
      priceMark: { high: { color: "#9aa1ac" }, low: { color: "#9aa1ac" } },
      tooltip: { showRule: "follow_cross", showType: "standard" },
    },
    xAxis: { axisLine: { color: "#242b34" }, tickText: { color: "#9aa1ac" }, tickLine: { color: "#242b34" } },
    yAxis: { axisLine: { color: "#242b34" }, tickText: { color: "#9aa1ac" }, tickLine: { color: "#242b34" } },
    crosshair: {
      horizontal: { line: { color: "#3a4350" }, text: { backgroundColor: "#242b34" } },
      vertical: { line: { color: "#3a4350" }, text: { backgroundColor: "#242b34" } },
    },
    overlay: {
      point: { color: "#d9a441", borderColor: "rgba(217,164,65,.35)" },
      line: { color: "#d9a441" },
      text: { color: "#e7e9ee", backgroundColor: "#d9a441" },
    },
  });
  if (chart.setPriceVolumePrecision) chart.setPriceVolumePrecision(5, 0);

  // ---- drawing toolbar -----------------------------------------------------------
  const toolButtons = document.querySelectorAll("#tools button[data-tool]");
  function armTool(btn) {
    toolButtons.forEach((b) => b.classList.remove("armed"));
    btn.classList.add("armed");
  }
  toolButtons.forEach((btn) => {
    btn.onclick = () => {
      armTool(btn);
      const tool = btn.dataset.tool;
      if (tool === "cursor") return;
      const id = chart.createOverlay({
        name: tool,
        onDrawEnd: () => {
          armTool(document.querySelector('#tools button[data-tool="cursor"]'));
          return false;
        },
      });
      if (id) S.drawings.push(id);
    };
  });
  $("clearDrawings").onclick = () => {
    S.drawings.forEach((id) => chart.removeOverlay(id));
    S.drawings = [];
  };

  // ---- trade bracket ---------------------------------------------------------------
  function removeBracket() {
    Object.keys(S.lines).forEach((k) => {
      if (S.lines[k]) { chart.removeOverlay(S.lines[k]); S.lines[k] = null; }
    });
  }
  function priceLine(key, value, color, draggable) {
    const b = curBar();
    return chart.createOverlay({
      name: "priceLine",
      lock: !draggable,
      points: [{ timestamp: b.time * 1000, value }],
      styles: {
        line: { color, style: draggable ? "dashed" : "solid" },
        text: { backgroundColor: color, color: "#0e1116" },
      },
      onPressedMoveEnd: (e) => {
        const v = e.overlay.points[0].value;
        $(key).value = fmt(v);
        sizing();
        if (S.trade && !S.closed) S.trade[key] = v;
        return false;
      },
    });
  }
  function drawBracket(draggableStops) {
    removeBracket();
    const e = parseFloat($("entry").value), sl = parseFloat($("sl").value),
      tp = parseFloat($("tp").value);
    if (!(e && sl && tp)) return;
    S.lines.entry = priceLine("entry", e, "#d9a441", false);
    S.lines.sl = priceLine("sl", sl, "#e0687a", draggableStops);
    S.lines.tp = priceLine("tp", tp, "#4cc286", draggableStops);
  }

  function mark(ts, value, text) {
    const id = chart.createOverlay({
      name: "simpleAnnotation",
      lock: true,
      points: [{ timestamp: ts * 1000, value }],
      extendData: text,
    });
    if (id) S.marks.push(id);
  }

  // ---- session shading ----------------------------------------------------------------
  function zoneAdd(bar) {
    if (!bar.session) { S.lastZone = null; return; }
    const ts = bar.time * 1000;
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
    const id = chart.createOverlay({
      name: "sessionZone",
      lock: true,
      extendData: bar.session,
      points: [{ timestamp: ts, value: bar.close }, { timestamp: ts, value: bar.close }],
    });
    if (id) { S.lastZone = { id, session: bar.session, start: ts }; S.zones.push(id); }
  }

  // ---- data -------------------------------------------------------------------------------
  async function fetchAll() {
    if (S.all.length) return;
    $("clock").textContent = "loading data…";
    const res = await fetch("data/eurusd_5m.json");
    const payload = await res.json();
    S.all = payload.bars.map((r) => ({
      time: r[0], open: r[1], high: r[2], low: r[3], close: r[4], session: SESSION[r[5]],
    }));
  }

  async function loadBars() {
    stopAuto();
    await fetchAll();
    const startTs = Date.parse($("start").value + "T00:00:00Z") / 1000;
    const from = S.all.findIndex((b) => b.time >= startTs);
    if (from < 0) { $("clock").textContent = "no bars after that date"; return; }
    S.bars = S.all.slice(from, from + 1500);
    S.cursor = Math.min(60, S.bars.length - 1);
    S.trade = null; S.closed = null; S.lastZone = null;
    removeBracket();
    [...S.zones, ...S.marks, ...S.drawings].forEach((id) => chart.removeOverlay(id));
    S.zones = []; S.marks = []; S.drawings = [];
    const visible = S.bars.slice(0, S.cursor + 1);
    chart.applyNewData(visible.map(kbar));
    visible.forEach(zoneAdd);
    ["next1", "next10", "play", "enter"].forEach((id) => ($(id).disabled = false));
    setDefaults(); tick();
  }

  function curBar() { return S.bars[S.cursor]; }

  function setDefaults() {
    const b = curBar(); if (!b) return;
    const sign = S.dir === "long" ? 1 : -1;
    $("entry").value = fmt(b.close);
    $("sl").value = fmt(b.close - sign * 6 * PIP);
    $("tp").value = fmt(b.close + sign * 12 * PIP);
    sizing();
  }

  function sizing() {
    const e = parseFloat($("entry").value), sl = parseFloat($("sl").value),
      tp = parseFloat($("tp").value), riskPct = (parseFloat($("risk").value) || 1) / 100;
    if (!(e && sl && tp) || e === sl) { $("sizing").textContent = ""; return; }
    const stopPips = Math.abs(e - sl) / PIP;
    const rr = Math.abs(tp - e) / Math.abs(e - sl);
    const riskCash = ACCOUNT * riskPct;
    const lots = Math.max(Math.floor(riskCash / (stopPips * PIP_VALUE) / 0.01) * 0.01, 0);
    $("sizing").innerHTML =
      `stop <b>${stopPips.toFixed(1)}p</b> · plan <b>${rr.toFixed(2)}R</b> · ` +
      `<b>${lots.toFixed(2)}</b> lots · risk <b>$${riskCash.toFixed(0)}</b>`;
  }
  ["entry", "sl", "tp", "risk"].forEach((id) => ($(id).oninput = () => {
    sizing();
    if (S.trade && !S.closed) return;
    if (S.lines.entry) drawBracket(true);
  }));

  // ---- replay control -------------------------------------------------------------------------
  function next(n) {
    for (let k = 0; k < n; k++) {
      if (S.cursor >= S.bars.length - 1) { stopAuto(); break; }
      S.cursor++;
      const b = curBar();
      chart.updateData(kbar(b));
      zoneAdd(b);
      if (S.trade && !S.closed) checkClose(S.cursor);
    }
    if (!S.trade) setDefaults();
    tick();
  }
  function stopAuto() { if (S.timer) { clearInterval(S.timer); S.timer = null; $("play").textContent = "Auto"; } }
  function toggleAuto() {
    if (S.timer) return stopAuto();
    $("play").textContent = "Pause";
    S.timer = setInterval(() => next(1), 350);
  }

  // ---- trades ----------------------------------------------------------------------------------
  function enterTrade() {
    const b = curBar();
    S.trade = {
      dir: S.dir,
      entry: parseFloat($("entry").value),
      sl: parseFloat($("sl").value),
      tp: parseFloat($("tp").value),
      entryTime: b.time, entryIndex: S.cursor,
      risk: parseFloat($("risk").value) || 1,
    };
    S.closed = null;
    $("logmsg").textContent = "";
    drawBracket(true);
    mark(b.time, S.trade.entry, S.dir.toUpperCase());
    $("cancel").disabled = false; $("enter").disabled = true; $("log").disabled = true;
    tick();
  }
  function clearTrade() {
    S.trade = null; S.closed = null;
    removeBracket();
    $("cancel").disabled = true; $("enter").disabled = false; $("log").disabled = true;
    setDefaults(); tick();
  }
  function checkClose(i) {
    const t = S.trade, b = S.bars[i], long = t.dir === "long";
    const slHit = long ? b.low <= t.sl : b.high >= t.sl;
    const tpHit = long ? b.high >= t.tp : b.low <= t.tp;
    let reason = null;
    if (slHit) reason = "stop";
    else if (tpHit) reason = "target";
    if (!reason) return;
    const exit = reason === "stop" ? t.sl : t.tp;
    const r = ((exit - t.entry) / Math.abs(t.entry - t.sl)) * (long ? 1 : -1);
    S.closed = { reason, exitIndex: i, r };
    mark(b.time, exit, `${r > 0 ? "+" : ""}${r.toFixed(1)}R`);
    $("log").disabled = false;
  }

  function logTrade() {
    const priced = priceTrade(S.trade);
    if (!priced) { $("logmsg").textContent = "could not price trade"; return; }
    S.logged.push({ dir: S.trade.dir, r: priced.r, reason: priced.reason });
    renderLog();
    clearTrade();
    $("logmsg").textContent =
      `logged R=${priced.r.toFixed(3)} (${priced.reason}) · spread+slippage included`;
  }

  function renderLog() {
    const tb = $("tradelog");
    tb.innerHTML = S.logged.map((l, i) => {
      const cls = l.r > 0 ? "r-pos" : "r-neg";
      return `<tr><td class="l">${i + 1}</td><td class="l">${l.dir}</td>` +
        `<td class="${cls}">${l.r > 0 ? "+" : ""}${l.r.toFixed(2)}</td><td>${l.reason}</td></tr>`;
    }).join("");
    const rs = S.logged.map((l) => l.r);
    if (rs.length) {
      const wins = rs.filter((r) => r > 0).length;
      const tot = rs.reduce((a, b) => a + b, 0);
      $("summary").innerHTML = `<b>${rs.length}</b> trades · win <b>${((wins / rs.length) * 100).toFixed(0)}%</b> · total <b>${tot >= 0 ? "+" : ""}${tot.toFixed(1)}R</b>`;
    }
  }

  function tick() {
    const b = curBar();
    const d = new Date(b.time * 1000).toISOString().replace("T", " ").slice(0, 16);
    $("clock").innerHTML = `bar <b>${S.cursor + 1}</b>/${S.bars.length} · ${d} UTC · ${b.session ? b.session.toUpperCase() : "—"}`;
    if (!S.trade) { $("posinfo").textContent = "No open trade."; return; }
    const t = S.trade;
    let s = `<b>${t.dir.toUpperCase()}</b> @ ${fmt(t.entry)}<br>SL ${fmt(t.sl)} · TP ${fmt(t.tp)}<br>`;
    if (S.closed) {
      const cls = S.closed.r > 0 ? "r-pos" : "r-neg";
      s += `closed <span class="${cls}">${S.closed.r > 0 ? "+" : ""}${S.closed.r.toFixed(2)}R</span> (${S.closed.reason})`;
    } else {
      const cur = ((b.close - t.entry) / Math.abs(t.entry - t.sl)) * (t.dir === "long" ? 1 : -1);
      s += `open · running ${cur >= 0 ? "+" : ""}${cur.toFixed(2)}R`;
    }
    $("posinfo").innerHTML = s;
  }

  // ---- wire up -----------------------------------------------------------------------------------
  $("load").onclick = loadBars;
  $("next1").onclick = () => next(1);
  $("next10").onclick = () => next(10);
  $("play").onclick = toggleAuto;
  $("enter").onclick = enterTrade;
  $("cancel").onclick = clearTrade;
  $("log").onclick = logTrade;
  document.querySelectorAll("#dirseg button").forEach((btn) => {
    btn.onclick = () => {
      S.dir = btn.dataset.dir;
      document.querySelectorAll("#dirseg button").forEach((b) => (b.className = ""));
      btn.className = S.dir === "long" ? "active-long" : "active-short";
      if (!S.trade) setDefaults();
    };
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT") return;
    if (e.key.toLowerCase() === "n") next(1);
  });
  window.__replay = { chart, S };
  loadBars();
})();
