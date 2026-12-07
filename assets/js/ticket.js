/* Order ticket — pure draft validation/building + DOM mounting.

   validate(draft, close, pip) -> {ok, error}
   buildOrder(draft, ctx)      -> an order for ReplayOrders.add, or throws with a message
   mount(ctx)                  -> {refresh, drawChecklist, setDraftFromLevels, setDir, resetDefaults}  (DOM)

   draft = {dir, type, entry, sizeMode, sizeValue, riskBase, sl: {mode, value},
            legs: [{mode, value, pct}], be: null|{mode, value, offsetPips}, tags, model, session}
   ctx   = {close, pip, pipValue, startBalance, balance}   (mount takes {live(), place, drawDraft, strategy()}) */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var A = node ? require("./account.js") : root.ReplayAccount;
  var F = node ? require("./fill.js") : root.ReplayFill;

  function expectedType(d, close, pip) { return F.orderType(d.dir, d.entry, close, pip); }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  function validate(d, close, pip) {
    if (d.type !== "market") {
      if (!isFinite(d.entry)) return { ok: false, error: "Enter an entry price." };
      var t = expectedType(d, close, pip);
      if (t === "market") return { ok: false, error: "Entry is at the current price — use Market." };
      if (t !== d.type) return { ok: false, error: "A " + d.dir + " " + d.type + " must sit " +
        ((d.dir === "long") === (d.type === "limit") ? "below" : "above") + " the current price." };
    }
    var total = d.legs.reduce(function (a, l) { return a + l.pct; }, 0);
    if (d.legs.length && Math.abs(total - 100) > 1e-9) return { ok: false, error: "Take-profit legs must total 100% (now " + total + "%)." };
    return { ok: true, error: null };
  }

  /* Lots are whole hundredths; floor so a typed 0.019 never rounds up into extra risk. */
  function floorLots(v) { return Math.floor(v * 100 + 1e-9) / 100; }

  /* Estimated loss at the stop and the ladder-weighted profit, in cash and R. */
  function estimate(o, ctx) {
    var pips = function (a) { return Math.abs(a - o.entry) / ctx.pip; };
    var loss = A.cashFor(pips(o.sl), o.lots, ctx.pipValue);
    var profit = o.targets.reduce(function (a, t) { return a + t.pct * A.cashFor(pips(t.price), o.lots, ctx.pipValue); }, 0);
    return { loss: loss, profit: profit, r: loss > 0 ? profit / loss : 0 };
  }

  /* The required rules a strategy still has unticked. */
  function gate(strategy, checks) {
    var missing = [];
    ((strategy && strategy.rules) || []).forEach(function (r) {
      if (r.required && !(checks && checks[r.id])) missing.push(r.text);
    });
    return { ok: !missing.length, missing: missing };
  }

  function buildOrder(d, ctx) {
    var v = validate(d, ctx.close, ctx.pip);
    if (!v.ok) throw new Error(v.error);
    var long = d.dir === "long";
    var entry = d.type === "market" ? ctx.close : d.entry;
    if (d.sl.mode === "cash" && d.sizeMode !== "lots") {
      throw new Error("A $ stop needs the size in lots (risk sizing would be circular).");
    }
    var probeLots = 1;
    var sl = A.levelFrom(d.sl.mode, d.sl.value, entry, d.dir, "sl", ctx.pip, probeLots, ctx.pipValue);
    if (!(Math.abs(entry - sl) > ctx.pip * 0.1)) throw new Error("Set a stop away from the entry.");
    var sizeValue = d.sizeValue;
    if (d.sizeMode === "lots") {
      sizeValue = floorLots(d.sizeValue);
      if (!(sizeValue >= 0.01)) throw new Error("Size must be at least 0.01 lots.");
    }
    var size = A.sizeOrder({ mode: d.sizeMode, value: sizeValue, base: d.riskBase, startBalance: ctx.startBalance,
      balance: ctx.balance, entry: entry, sl: sl, pip: ctx.pip, pipValue: ctx.pipValue });
    if (!(size.lots > 0)) throw new Error("That size rounds to 0 lots.");
    if (d.sl.mode === "cash") {   // $ stops depend on the lots just computed
      sl = A.levelFrom("cash", d.sl.value, entry, d.dir, "sl", ctx.pip, size.lots, ctx.pipValue);
    }
    if (long ? sl >= entry : sl <= entry) throw new Error("A " + d.dir + " stop must sit " + (long ? "below" : "above") + " the entry.");
    if (d.type !== "market" && (long ? sl >= ctx.close : sl <= ctx.close)) {
      throw new Error("That stop is already through the current price.");
    }
    var risk = Math.abs(entry - sl);
    var targets = d.legs.map(function (l, k) {
      var price = l.mode === "r" ? entry + (long ? 1 : -1) * risk * l.value
        : A.levelFrom(l.mode, l.value, entry, d.dir, "tp", ctx.pip, size.lots, ctx.pipValue);
      if (!isFinite(price)) throw new Error("Enter a value for TP" + (k + 1) + ".");
      if (long ? price <= entry : price >= entry) throw new Error("TP" + (k + 1) + " must sit " + (long ? "above" : "below") + " the entry.");
      return { price: price, pct: l.pct / 100 };
    });
    var be = null;
    if (d.be) {
      if (!isFinite(d.be.value) || !(d.be.value > 0)) throw new Error("Breakeven trigger must be above 0R.");
      var trig = d.be.mode === "r" ? entry + (long ? 1 : -1) * risk * d.be.value
        : A.levelFrom(d.be.mode, d.be.value, entry, d.dir, "tp", ctx.pip, size.lots, ctx.pipValue);
      be = { trigger: trig, offsetPips: d.be.offsetPips || 0 };
    }
    return { dir: d.dir, type: d.type, entry: entry, sl: sl, targets: targets, lots: size.lots, be: be,
      tags: d.tags || [], model: d.model || null, session: d.session || null,
      checks: d.checks || null, strategyId: d.strategyId || null };
  }

  function mount(ctx) {
    var $ = function (id) { return document.getElementById(id); };
    var st = { dir: "long", type: "market", legs: [{ mode: "r", value: 2, pct: 100 }] };
    var armed = false;      // a first click on an unticked required rule only arms "Place anyway"

    function strat() { return ctx.strategy ? ctx.strategy() : null; }
    function checks() {
      var out = {};
      $("checklist").querySelectorAll("input[data-rule]").forEach(function (c) { out[c.dataset.rule] = c.checked; });
      return out;
    }
    function disarm() { armed = false; $("enter").textContent = "Place order"; }
    function clearChecks() {
      $("checklist").querySelectorAll("input[data-rule]").forEach(function (c) { c.checked = false; });
    }
    function drawChecklist() {
      var s = strat();
      $("checklist").hidden = !s;
      $("checklist").innerHTML = !s ? "" : "<p class='clname'>" + esc(s.name) + "</p>" + s.rules.map(function (r) {
        return "<label class='chk'><input type='checkbox' data-rule='" + esc(r.id) + "' /> " + esc(r.text) +
          (r.required ? " <span class='req'>required</span>" : "") + "</label>";
      }).join("");
      $("checklist").querySelectorAll("input").forEach(function (c) { c.onchange = disarm; });
      disarm();
    }

    var MODES = [["r", "R"], ["pips", "pips"], ["price", "price"], ["cash", "$"]];
    function legRow(l, k) {
      var n = "TP" + (k + 1), x = root.Icons.svg("x");   // icons.js loads before this file
      return "<div class='leg' data-k='" + k + "' data-pct='" + esc(l.pct) + "'><span class='tpn'>" + n + "</span>" +
        "<div class='fld lvf'><input class='lv' value='" + esc(isNaN(l.value) ? "" : l.value) + "' inputmode='decimal' aria-label='" + n + " value' />" +
        "<select class='lm' data-ui='seg' aria-label='" + n + " mode'>" +
        MODES.map(function (m) { return "<option value='" + m[0] + "'" + (m[0] === l.mode ? " selected" : "") + ">" + m[1] + "</option>"; }).join("") +
        "</select></div><div class='fld lpf'><input class='lp' value='" + esc(l.pct) + "' inputmode='decimal' aria-label='" + n + " percent' /><span class='u'>%</span></div>" +
        (k ? "<button type='button' class='rm' aria-label='Remove leg' title='Remove " + n + "'>" + x + "</button>" : "") +
        "<span class='chips'>" + [25, 50, 75, 100].map(function (p) { return "<button type='button' class='chip' data-p='" + p + "'>" + p + "%</button>"; }).join("") + "</span></div>";
    }
    function drawLegs() {
      $("legs").innerHTML = st.legs.map(legRow).join("");
      $("legs").querySelectorAll(".leg").forEach(function (row) {
        var k = +row.dataset.k;
        row.querySelector(".lv").oninput = function () { st.legs[k].value = parseFloat(this.value); refresh(); };
        row.querySelector(".lm").onchange = function () { st.legs[k].mode = this.value; refresh(); };
        row.querySelector(".lp").oninput = function () { st.legs[k].pct = parseFloat(this.value) || 0; row.setAttribute("data-pct", String(st.legs[k].pct)); refresh(); };
        row.querySelectorAll(".chip").forEach(function (c) { c.onclick = function () { st.legs[k].pct = +c.dataset.p; drawLegs(); refresh(); }; });
        var rm = row.querySelector(".rm");
        if (rm) rm.onclick = function () { st.legs.splice(k, 1); drawLegs(); refresh(); };
      });
    }
    function draft() {
      return {
        dir: st.dir, type: st.type, entry: parseFloat($("entry").value),
        sizeMode: $("sizeMode").value, sizeValue: parseFloat($("sizeValue").value) || 0, riskBase: $("riskBase").value,
        sl: { mode: $("slMode").value, value: parseFloat($("slValue").value) },
        legs: st.legs.map(function (l) { return { mode: l.mode, value: l.value, pct: l.pct }; }),
        be: $("beOn").checked ? { mode: "r", value: parseFloat($("beValue").value), offsetPips: parseFloat($("beOffset").value) || 0 } : null,
        tags: $("tags").value.split(",").map(function (s) { return s.trim(); }).filter(Boolean),
        model: $("model").value || null,
        checks: strat() ? checks() : null, strategyId: strat() ? strat().id : null,
      };
    }
    /* The risk / reward card: a bar split in the ratio of the loss at the stop to the ladder-weighted
       profit, each with its pips and money, then the lots. Display only: the numbers are the estimate's. */
    function money(v) { return "$" + v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
    function card(o, c, riskPips, est) {
      var rewPips = o.targets.reduce(function (a, t) { return a + t.pct * Math.abs(t.price - o.entry) / c.pip; }, 0);
      var tp = o.targets.length;
      // shares of the bar that always sum to 1, so it fills its width whatever the amounts
      var sum = est.loss + (tp ? est.profit : 0), rs = tp && sum > 0 ? est.loss / sum : 1;
      return "<div class='rrbar' aria-hidden='true'><i class='r' style='flex:" + esc(rs) + " 1 0'></i>" +
        (tp ? "<i class='w' style='flex:" + esc(1 - rs) + " 1 0'></i>" : "") + "</div>" +
        "<div class='g2'><div class='rk'><span>Risk · " + esc(riskPips.toFixed(1)) + " pips</span><b class='dn'>−" + esc(money(est.loss)) + "</b></div>" +
        "<div class='rw'><span>" + (tp ? "Reward · " + esc(rewPips.toFixed(1)) + " pips" : "Reward") + "</span>" +
        (tp ? "<b class='up'>+" + esc(money(est.profit)) + " <small>" + esc(est.r.toFixed(2)) + "R</small></b>" : "<b class='t3'>no target</b>") + "</div></div>" +
        "<div class='szl'><span><b>" + esc(o.lots.toFixed(2)) + " lots</b></span><span>" + esc(tp + " TP" + (o.be ? " · BE" : "")) + "</span></div>";
    }
    function refresh() {
      disarm();
      var c = ctx.live();
      if (!c) return;
      $("entry").readOnly = st.type === "market";
      if (st.type === "market") $("entry").value = c.close.toFixed(c.digits);
      try {
        var o = buildOrder(draft(), c);
        var riskPips = Math.abs(o.entry - o.sl) / c.pip;
        var est = estimate(o, c);
        $("sizing").innerHTML = card(o, c, riskPips, est);
        $("ticketError").textContent = "";
        ctx.drawDraft(o);
      } catch (e) {
        $("sizing").innerHTML = "";
        $("ticketError").textContent = e.message;
        ctx.drawDraft(null);
      }
    }
    function seg(id, key, attr) {
      document.querySelectorAll("#" + id + " button").forEach(function (b) {
        b.onclick = function () {
          st[key] = b.dataset[attr];
          document.querySelectorAll("#" + id + " button").forEach(function (x) { x.setAttribute("aria-pressed", String(x === b)); });
          refresh();
        };
      });
    }
    seg("dirseg", "dir", "dir");
    seg("typeseg", "type", "type");
    ["entry", "sizeValue", "slValue", "tags", "beValue", "beOffset"].forEach(function (id) { $(id).oninput = refresh; });
    ["sizeMode", "slMode", "riskBase", "beOn", "model"].forEach(function (id) { $(id).onchange = refresh; });
    $("addLeg").onclick = function () {
      var each = Math.floor(100 / (st.legs.length + 1));
      st.legs.forEach(function (l) { l.pct = each; });
      st.legs.push({ mode: "r", value: st.legs.length + 2, pct: 100 - each * st.legs.length });
      drawLegs(); refresh();
    };
    $("enter").onclick = function () {
      var c = ctx.live();
      if (!c) return;
      var o;
      try { o = buildOrder(draft(), c); } catch (e) { $("ticketError").textContent = e.message; return; }
      var g = gate(strat(), checks());
      if (!g.ok && !armed) {
        armed = true;
        $("enter").textContent = "Place anyway (" + g.missing.length + " required unticked)";
        return;
      }
      var placed;
      try { placed = ctx.place(o); } catch (e) { $("ticketError").textContent = e.message; return; }
      if (placed === null) return;      // refused (the session failed its prop rules): keep the ticks
      disarm();
      clearChecks();
    };
    function quick(dir) {
      var c = ctx.live(), lots = floorLots(parseFloat($("qLots").value) || 0);
      if (!c) return;
      if (!(lots >= 0.01)) { $("ticketError").textContent = "Size must be at least 0.01 lots."; return; }
      if (!gate(strat(), checks()).ok) {
        $("ticketError").textContent = "Tick the required rules first, or use Place anyway in the ticket.";
        return;
      }
      $("ticketError").textContent = "";
      var stop = c.defaultStopPips * c.pip, sign = dir === "long" ? 1 : -1;
      var id = ctx.place({ dir: dir, type: "market", entry: c.close, lots: lots,
        sl: c.close - sign * stop, targets: $("qBrackets").checked ? [{ price: c.close + sign * 2 * stop, pct: 1 }] : [],
        checks: strat() ? checks() : null, strategyId: strat() ? strat().id : null });
      if (id !== null) clearChecks();
    }
    document.querySelectorAll("#riskQuick button[data-risk]").forEach(function (b) {
      b.onclick = function () { $("sizeMode").value = "pct"; $("sizeValue").value = b.dataset.risk; refresh(); };
    });
    $("qBuy").onclick = function () { quick("long"); };
    $("qSell").onclick = function () { quick("short"); };
    $("slMode").value = "pips";
    drawLegs();
    return {
      refresh: refresh,
      drawChecklist: drawChecklist,
      /* Called when a session loads: the stop follows the instrument's recent range. */
      resetDefaults: function () {
        var c = ctx.live();
        if (!c) return;
        $("slMode").value = "pips";
        $("slValue").value = String(c.defaultStopPips);
        refresh();
      },
      setDraftFromLevels: function (lv) {
        var c = ctx.live();
        if (!c) return;
        st.dir = lv.dir;
        st.type = F.orderType(lv.dir, lv.entry, c.close, c.pip);
        $("entry").value = lv.entry.toFixed(c.digits);
        $("slMode").value = "price"; $("slValue").value = lv.sl.toFixed(c.digits);
        st.legs = [{ mode: "price", value: +lv.tp.toFixed(c.digits), pct: 100 }];
        document.querySelectorAll("#dirseg button").forEach(function (x) { x.setAttribute("aria-pressed", String(x.dataset.dir === st.dir)); });
        document.querySelectorAll("#typeseg button").forEach(function (x) { x.setAttribute("aria-pressed", String(x.dataset.type === st.type)); });
        drawLegs(); refresh();
      },
      setDir: function (dir) { document.querySelector('#dirseg button[data-dir="' + dir + '"]').click(); },
    };
  }

  var api = { validate: validate, buildOrder: buildOrder, estimate: estimate, gate: gate, mount: mount };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTicket = api;
})(this);
