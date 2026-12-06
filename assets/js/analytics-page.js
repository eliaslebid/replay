/* ==========================================================================
   The analytics page: every journal in this browser, filtered and summarised.
   All numbers come from ReplayStats and all charts from ReplaySvg; this file
   only reads storage, builds the filters and writes markup.
   ========================================================================== */
(function () {
  "use strict";
  var Se = window.ReplaySessions, S = window.ReplayStats, G = window.ReplaySvg;
  var Sim = window.ReplaySim, D = window.ReplayData;
  var $ = function (id) { return document.getElementById(id); };
  var storage = (function () {
    try { return window.localStorage; } catch (e) { return { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} }; }
  })();
  var MINUS = "−";
  var WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  var KILLZONES = ["LO", "NY", "Asia", "other"];
  /* filter select id -> ReplayStats.keys name */
  var FILTERS = { fSession: "session", fSymbol: "symbol", fSide: "side", fModel: "model", fTag: "tag",
    fKillzone: "killzone", fWeekday: "weekday", fHour: "hour", fPreset: "preset" };
  var sessions = [], rows = [], view = [], names = Object.create(null), clocks = Object.create(null), generation = 0;

  function esc(s) { return G.esc(s).replace(/'/g, "&#39;"); }
  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }
  function sign(v) { return v > 0 ? "+" : v < 0 ? MINUS : ""; }
  function fmtR(v) { return sign(v) + Math.abs(v).toFixed(2); }
  function fmtMoney(v) {
    return sign(v) + "$" + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtPlain(v) { return "$" + Math.round(v).toLocaleString("en-US"); }
  function cls(v) { return v > 0 ? "pos" : v < 0 ? "neg" : ""; }
  function fmtDur(sec) {
    var m = Math.round(sec / 60), d = Math.floor(m / 1440), h = Math.floor((m % 1440) / 60);
    m = m % 60;
    if (d) return d + "d " + h + "h";
    return h ? h + "h " + (m < 10 ? "0" : "") + m + "m" : m + "m";
  }
  function fmtPf(v) { return v === Infinity ? "∞" : v.toFixed(2); }
  function cell(label, value, c) {
    return '<div><dt class="cap">' + esc(label) + "</dt><dd" + (c ? ' class="' + c + '"' : "") + ">" + value + "</dd></div>";
  }

  /* --- filters --------------------------------------------------------------- */
  function valuesOf(keyName) {
    var seen = Object.create(null), out = [];   // values are free text: "constructor" must not read as seen
    rows.forEach(function (t) {
      var k = S.keys[keyName](t);
      (Array.isArray(k) ? k : [k]).forEach(function (one) {
        var v = one == null || one === "" ? S.NONE : String(one);
        if (!seen[v]) { seen[v] = true; out.push(v); }
      });
    });
    if (keyName === "weekday") return WEEKDAYS.filter(function (d) { return seen[d]; }).concat(out.filter(function (v) { return WEEKDAYS.indexOf(v) === -1; }));
    if (keyName === "killzone") return KILLZONES.filter(function (d) { return seen[d]; });
    return out.sort();
  }
  function fillFilters() {
    Object.keys(FILTERS).forEach(function (id) {
      var sel = $(id), first = sel.options[0].outerHTML;
      var vals = valuesOf(FILTERS[id]);
      if (id === "fSession") {
        vals = vals.sort(function (a, b) { return String(names[a]).localeCompare(String(names[b])); });
      }
      sel.innerHTML = first + vals.map(function (v) {
        return '<option value="' + esc(v) + '">' + esc(id === "fSession" ? names[v] || v : v) + "</option>";
      }).join("");
    });
  }
  function current() {
    var f = {};
    Object.keys(FILTERS).forEach(function (id) { f[FILTERS[id]] = $(id).value; });
    return f;
  }

  /* --- sections ---------------------------------------------------------------- */
  function renderSummary(s) {
    $("summary").innerHTML =
      cell("Total R", fmtR(s.totalR), cls(s.totalR)) +
      cell("Win rate", s.winRate.toFixed(1) + "%") +
      cell("Profit factor", fmtPf(s.profitFactor)) +
      cell("Expectancy R", fmtR(s.expectancyR), cls(s.expectancyR)) +
      cell("Trades", s.n) +
      cell("Breakevens", s.breakevens) +
      cell("Expectancy $", fmtMoney(s.expectancyCash), cls(s.expectancyCash)) +
      cell("Avg win / loss R", s.avgWinR.toFixed(2) + " / " + s.avgLossR.toFixed(2)) +
      cell("Best / worst R", fmtR(s.maxR) + " / " + fmtR(s.minR)) +
      cell("Streaks", s.maxWinStreak + "W / " + s.maxLossStreak + "L") +
      cell("Avg duration", fmtDur(s.avgDurationSec)) +
      cell("Net $", fmtMoney(s.netCash), cls(s.netCash));
  }

  /* The balance line starts from the chosen session's balance; across several
     sessions there is no single account, so it is the running net $ instead. */
  function startBalance(f) {
    var id = f.session || (sessions.length === 1 ? sessions[0].id : null);
    for (var i = 0; id && i < sessions.length; i++) if (sessions[i].id === id) return sessions[i].startBalance || 0;
    return 0;
  }
  function renderEquity(view, base) {
    var pts = S.equity(view, base);
    var labelCash = base > 0 ? "Account balance ($)" : "Net $ (all sessions, running)";
    $("equity").innerHTML =
      '<figure class="card"><figcaption class="cap">' + esc(labelCash) + "</figcaption>" +
      G.line([{ values: pts.map(function (p) { return p.cash; }) }], { label: labelCash, width: 900, height: 200 }) + "</figure>" +
      '<figure class="card"><figcaption class="cap">Cumulative R</figcaption>' +
      G.line([{ values: pts.map(function (p) { return p.r; }) }], { label: "Cumulative R", width: 900, height: 200 }) + "</figure>";
  }

  function groupBlock(id, keyFn, order) {
    var g = S.byKey(view, keyFn);
    if (order) g.sort(function (a, b) { return order(a.key) - order(b.key); });
    var chart = G.bars(g.map(function (x) { return { label: x.key, value: x.totalR }; }), { label: "Total R by " + id.slice(2).toLowerCase(), width: 420, height: 150 });
    var table = '<table><thead><tr><th class="l">Group</th><th>Trades</th><th>Win %</th><th>Exp R</th></tr></thead><tbody>' +
      g.map(function (x) {
        return '<tr><td class="l">' + esc(x.key) + "</td><td>" + x.n + "</td><td>" + x.winRate.toFixed(0) + "%</td>" +
          '<td class="' + cls(x.expectancyR) + '">' + fmtR(x.expectancyR) + "</td></tr>";
      }).join("") + "</tbody></table>";
    $(id).innerHTML = chart + table;
  }
  function rank(list) { return function (k) { var i = list.indexOf(k); return i === -1 ? list.length : i; }; }

  function renderMonthly() {
    var g = S.byKey(view, S.keys.month).sort(function (a, b) { return a.key < b.key ? -1 : 1; });
    $("monthly").innerHTML = '<table><thead><tr><th class="l">Month</th><th>Trades</th><th>Win %</th><th>Total R</th><th>Net $</th></tr></thead><tbody>' +
      g.map(function (x) {
        return '<tr><td class="l">' + esc(x.key) + "</td><td>" + x.n + "</td><td>" + x.winRate.toFixed(0) + "%</td>" +
          '<td class="' + cls(x.totalR) + '">' + fmtR(x.totalR) + '</td><td class="' + cls(x.netCash) + '">' + fmtMoney(x.netCash) + "</td></tr>";
      }).join("") + "</tbody></table>";
  }

  function renderCalendar() {
    var cal = S.calendar(view);
    $("calendar").innerHTML = Object.keys(cal).sort().map(function (k) {
      var d = cal[k], c = cls(d.cash !== 0 ? d.cash : d.r), parts = k.split("-");
      return '<div class="day ' + c + '" data-day="' + esc(k) + '"><span class="dd">' + esc(parts[2] + "." + parts[1] + "." + parts[0].slice(2)) +
        '</span><b>' + fmtMoney(d.cash) + "</b><span>" + plural(d.n, "trade", "trades") + "</span></div>";
    }).join("");
  }

  function niceCeil(v) { return Math.max(1, Math.ceil(v)); }
  function renderExcursion() {
    var mfe = [], mae = [];
    view.forEach(function (t) {
      if (typeof t.mfeR === "number") mfe.push(t.mfeR);
      if (typeof t.maeR === "number") mae.push(t.maeR);
    });
    $("mfeHist").innerHTML = G.histogram(S.histogram(mfe, 0, niceCeil(Math.max.apply(null, mfe.concat([0]))), 10), { label: "Distribution of MFE in R", width: 420, height: 140 });
    $("maeHist").innerHTML = G.histogram(S.histogram(mae, -niceCeil(-Math.min.apply(null, mae.concat([0]))), 0, 10), { label: "Distribution of MAE in R", width: 420, height: 140 });
    var lot = S.leftOnTable(view);
    $("leftOnTable").textContent = lot.n
      ? "On average " + lot.meanR.toFixed(2) + "R more was available than was taken."
      : "No excursion data was recorded for these trades.";
  }

  function renderDrawdown(pts, s, base) {
    var dd = S.drawdown(pts, "cash"), lines = [];
    if (dd.max > 0) {
      lines.push("Max drawdown: <b>" + fmtPlain(dd.max) + "</b>" + (base > 0 ? " (" + dd.maxPct.toFixed(2) + "%)" : ""));
      lines.push("Average drawdown: <b>" + fmtPlain(dd.avg) + "</b>");
    } else {
      lines.push("No drawdown in $: the balance never fell below an earlier high.");
    }
    lines.push("Max drawdown in R: <b>" + s.maxDDR.toFixed(2) + "R</b>");
    lines.push("Longest recovery: <b>" + (dd.longestRecoverySec ? fmtDur(dd.longestRecoverySec) : "none") + "</b>");
    if (dd.underwater) lines.push("Still under water for <b>" + fmtDur(dd.underwaterSec) + "</b>");
    $("drawdown").innerHTML = lines.join("<br />");
  }

  /* --- Monte Carlo --------------------------------------------------------- */
  function fmtR1(v) { return sign(v) + Math.abs(v).toFixed(1) + "R"; }
  function renderMonteCarlo() {
    var n = view.length;
    if (n < 5) {
      $("mc").innerHTML = G.band(null, { label: "Monte Carlo cumulative R", width: 900, height: 220 });
      $("mcText").textContent = "At least 5 trades are needed.";
      return;
    }
    var seed = parseInt($("mcSeed").value, 10);
    if (!(seed >= 1)) seed = 1;
    var ordered = view.slice().sort(function (a, b) { return a.exitTime - b.exitTime; });
    var mc = S.monteCarlo(ordered.map(function (t) { return t.r; }), 1000, seed);
    $("mc").innerHTML = G.band(mc, { label: "Monte Carlo cumulative R, 5th to 95th percentile and median", width: 900, height: 220 });
    $("mcText").textContent = mc.n.toLocaleString("en-US") + " reshuffles of these " + n + " trades: 5% end below " + fmtR1(mc.final.p5) +
      ", half above " + fmtR1(mc.final.p50) + ", 5% above " + fmtR1(mc.final.p95) + ". " + Math.round(mc.probLoss * 100) +
      "% of paths end at a loss. Median worst drawdown " + mc.maxDD.p50.toFixed(1) + "R.";
  }

  /* --- checklist review ---------------------------------------------------- */
  /* The strategies that appear in the filtered rows. One deleted since is listed by its id, with
     the rules found in the rows' own ticks shown by id. */
  function reviewStrategies() {
    var saved = Object.create(null), found = Object.create(null), order = [];
    Se.strategies(storage).forEach(function (x) { saved[x.id] = x; });
    view.forEach(function (t) {
      if (typeof t.strategyId !== "string" || !t.strategyId) return;
      if (!found[t.strategyId]) { found[t.strategyId] = Object.create(null); order.push(t.strategyId); }
      Object.keys(t.checks || {}).forEach(function (k) { found[t.strategyId][k] = true; });
    });
    return order.map(function (id) {
      if (saved[id]) return saved[id];
      return { id: id, name: id + " (deleted)", rules: Object.keys(found[id]).sort().map(function (k) { return { id: k, text: k, required: false }; }) };
    }).sort(function (a, b) { return String(a.name).localeCompare(String(b.name)); });
  }
  function reviewCell(c) {
    if (!c.n) return "0";
    return c.n + " · " + c.winRate.toFixed(0) + "% · <span class=\"" + cls(c.expectancyR) + "\">" + fmtR(c.expectancyR) + "R</span>";
  }
  function renderReview() {
    var list = reviewStrategies();
    $("reviewSection").hidden = !list.length;
    if (!list.length) return;
    var sel = $("fStrategy"), keep = sel.value;
    sel.innerHTML = list.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + "</option>"; }).join("");
    sel.value = list.some(function (x) { return x.id === keep; }) ? keep : list[0].id;
    var strat = list.filter(function (x) { return x.id === sel.value; })[0];
    $("review").innerHTML = '<table><thead><tr><th class="l">Rule</th><th>Required</th><th>Ticked: n / win % / exp R</th>' +
      "<th>Not ticked: n / win % / exp R</th></tr></thead><tbody>" +
      S.byRule(view, strat).map(function (x) {
        return '<tr><td class="l">' + esc(x.text) + "</td><td>" + (x.required ? "yes" : "no") + "</td><td>" + reviewCell(x.ticked) +
          "</td><td>" + reviewCell(x.unticked) + "</td></tr>";
      }).join("") + "</tbody></table>";
  }

  /* --- simulators ----------------------------------------------------------- */
  var initPromise = null;
  /* `tf` is "1m" for a row traded on the M1 clock (sim.js passes it); anything else is M5. */
  function loadBars(symbol, months, tf) {
    if (!initPromise) {
      initPromise = D.init();
      initPromise.catch(function () { initPromise = null; });     // a failed load must not be cached: the next run retries
    }
    return initPromise.then(function () {
      var inst = D.instrument(symbol), have = inst ? inst.months : [];
      return Promise.all(months.filter(function (m) { return have.indexOf(m) !== -1; }).map(function (m) { return D.loadChunk(symbol, m, tf); }));
    }).then(function (parts) { return [].concat.apply([], parts); });
  }
  /* No look-ahead: a row is re-priced only on bars its session has replayed. A session saved
     by 0.5.0 and not opened since has no clock; its last journal exit stands in for it. */
  function sessionClock(s) {
    if (typeof s.clockTs === "number" && isFinite(s.clockTs)) return s.clockTs;
    var last = null;
    (s.journal || []).forEach(function (t) { if (isFinite(t.exitTime) && (last === null || t.exitTime > last)) last = t.exitTime; });
    return last;
  }
  function clockOf(row) { var c = clocks[row.sessionId]; return c == null ? null : c; }
  function signed(v) { return (v < 0 ? MINUS : "+") + Math.abs(v).toFixed(2) + "R"; }
  function simText(out, how) {
    var tail = out.skipped + " skipped (no order data), " + out.unresolved + " still open at the session's clock or the end of the re-run window, " +
      out.cancelled + " never filled with these levels.";
    if (!out.n) return "No trades could be re-priced. " + tail;
    return "Re-priced " + plural(out.n, "trade", "trades") + " with " + how + ": " + signed(out.simR) + " instead of " + signed(out.baseR) +
      " (" + signed(out.simR - out.baseR) + "). " + tail;
  }
  /* A filter change clears both outputs and orphans any run still in flight. */
  function clearSim() {
    generation += 1;
    ["simStopOut", "simRROut"].forEach(function (id) { $(id).textContent = ""; });
  }
  function wireSim(prefix, change, how) {
    var input = $(prefix), run = $(prefix + "Run"), outEl = $(prefix + "Out");
    input.addEventListener("input", function () { $(prefix + "Val").textContent = prefix === "simStop" ? input.value + "%" : Number(input.value).toFixed(1) + "R"; outEl.textContent = ""; });
    run.addEventListener("click", function () {
      var token = generation, v = Number(input.value), label = run.textContent;
      run.disabled = true;
      run.textContent = "re-pricing…";
      Sim.run(view, loadBars, change(v), clockOf).then(function (out) {
        if (token === generation) outEl.textContent = simText(out, how(v));
      }, function () {
        if (token === generation) outEl.textContent = "The bars could not be loaded.";
      }).then(function () { run.disabled = false; run.textContent = label; });
    });
  }

  /* Which clock the ambiguous bars were on: an M5 bar spans five minutes the M1 clock can order. */
  function ambiguousText(n, by) {
    var m5 = (by && by.m5) || 0, m1 = (by && by.m1) || 0;
    var which = m5 && m1 ? "M5 clock: " + m5 + ", M1 clock: " + m1 : m1 ? "M1 clock" : "M5 clock";
    return plural(n, "bar", "bars") + " spanned both the stop and a target (" + which + "); " +
      (n === 1 ? "it was" : "each was") + " booked as the stop.";
  }
  function renderHonesty(s) {
    var m = s.n < 3 ? NaN : S.minTRL(view.map(function (t) { return t.r; }));
    var text;
    if (s.n < 3) text = "Not enough trades to say.";
    else if (m === Infinity) text = "No edge to confirm: expectancy per unit of volatility is at or below zero.";
    else if (isNaN(m)) text = "Not enough variation in the results to say.";
    else text = plural(s.n, "trade", "trades") + " logged; about " + Math.ceil(m) + " needed before this edge is distinguishable from zero (95%).";
    $("minTrl").textContent = text;
    $("mixed").hidden = !s.mixedPresets;
    $("mixed").textContent = s.mixedPresets ? "Mixed cost presets (" + s.presets.join(", ") + ") — compare like with like." : "";
    $("ambiguous").hidden = !s.ambiguous;
    $("ambiguous").textContent = s.ambiguous ? ambiguousText(s.ambiguous, s.ambiguousByClock) : "";
    $("legacyNote").hidden = !view.some(function (t) { return t.legacy; });
  }

  function render() {
    var f = current();
    view = S.filter(rows, f);
    clearSim();
    $("count").textContent = plural(view.length, "trade", "trades");
    var none = view.length === 0;
    $("noTrades").hidden = !none;
    $("sections").hidden = none;
    $("filters").hidden = !rows.length;     // with no journal at all there is nothing to filter
    if (none) {
      $("noTradesText").textContent = rows.length
        ? "No trades match these filters."
        : "No trades yet. Close a trade in a replay session and it will show up here.";
      $("noTradesLink").hidden = !!rows.length;
      return;
    }
    var s = S.summary(view), base = startBalance(f);
    renderSummary(s);
    renderEquity(view, base);
    groupBlock("byKillzone", S.keys.killzone, rank(KILLZONES));
    groupBlock("byWeekday", S.keys.weekday, rank(WEEKDAYS));
    groupBlock("byHour", S.keys.hour, function (k) { return k === S.NONE ? 99 : Number(k); });
    groupBlock("bySide", S.keys.side);
    groupBlock("byModel", S.keys.model);
    groupBlock("byTag", S.keys.tag);
    renderMonthly();
    renderCalendar();
    renderExcursion();
    renderDrawdown(S.equity(view, base), s, base);
    renderMonteCarlo();
    renderReview();
    renderHonesty(s);
  }

  function boot() {
    if (window.Icons) window.Icons.fill($("noTrades"));
    sessions = Se.list(storage).map(function (r) { return Se.get(storage, r.id); }).filter(Boolean);
    sessions.forEach(function (s) { names[s.id] = s.name; clocks[s.id] = sessionClock(s); });
    rows = S.collect(sessions);
    fillFilters();
    Object.keys(FILTERS).forEach(function (id) { $(id).addEventListener("change", render); });
    $("fStrategy").addEventListener("change", renderReview);
    $("mcSeed").addEventListener("input", function () { if (view.length) renderMonteCarlo(); });
    wireSim("simStop", function (v) { return { stopScale: v / 100 }; }, function (v) { return "the stop at " + v + "% of its distance"; });
    wireSim("simRR", function (v) { return { rr: v }; }, function (v) { return "a single target at " + v.toFixed(1) + "R"; });
    $("fReset").addEventListener("click", function () {
      Object.keys(FILTERS).forEach(function (id) { $(id).value = ""; });
      render();
    });
    render();
  }
  boot();
})();
