/* Positions / orders / history table. Rendering only; actions go back
   through ctx.onAction(id, kind, value) and ctx.onGoClosed(id). */
(function (root) {
  "use strict";
  var tab = "open";

  /* Orders come from storage, which an imported or hand-edited session controls: every
     stored string is escaped and every number coerced before it goes into markup. */
  function esc(v) {
    return String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function lots(v) { return Number(v).toFixed(2); }
  function dirClass(o) { return o.dir === "long" ? "long" : "short"; }

  function money(v) {
    var s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (v < 0 ? "−$" : "$") + s;
  }
  function rcell(r) { return '<td class="' + (r >= 0 ? "pos" : "neg") + '">' + (r >= 0 ? "+" : "") + r.toFixed(2) + "R</td>"; }

  function rowOpen(x, ctx) {
    var o = x.order, r = x.res, b = x.bars[x.cursor];
    var side = o.dir === "long" ? 1 : -1;
    var run = r.riskRaw ? (side * (b.close - r.rawFill)) / r.riskRaw : 0;
    // BE is offered only once the close is beyond the raw fill (ReplayOrders.checkAction).
    return "<tr data-id='" + Number(o.id) + "'><td class='l'>" + esc(o.symbol) + "</td><td class='l " + dirClass(o) + "'>" + esc(o.dir) +
      "</td><td>" + lots(r.remainingLots) + "</td><td>" + ctx.fmt(r.fillPrice, o) + "</td><td>" + ctx.fmt(r.sl, o) +
      "</td><td>" + (r.targets[0] ? ctx.fmt(r.targets[0].price, o) : "—") + "</td>" + rcell(run) +
      "<td>" + money(r.realizedCash) + "</td><td class='acts'>" +
      (run > 0 ? "<button data-a='be'>BE</button>" : "") + "<button data-a='half' title='Close half'>Half</button><button data-a='close'>Close</button>" +
      "<button data-a='goto' title='Go to where this position closes' aria-label='Go to where this position closes'>" + (root.Icons ? root.Icons.svg("goto") : "") + "</button></td></tr>";
  }
  function rowPending(x, ctx) {
    var o = x.order;
    return "<tr data-id='" + Number(o.id) + "'><td class='l'>" + esc(o.symbol) + "</td><td class='l " + dirClass(o) + "'>" +
      (o.dir === "long" ? "buy " : "sell ") + esc(o.type) + "</td><td>" + lots(o.lots) + "</td><td>" + ctx.fmt(o.entry, o) +
      "</td><td>" + ctx.fmt(x.res.sl, o) + "</td><td>" + (x.res.targets[0] ? ctx.fmt(x.res.targets[0].price, o) : "—") +
      "</td><td></td><td></td><td class='acts'><button data-a='cancel'>Cancel</button></td></tr>";
  }
  function rowClosed(x, ctx) {
    var o = x.order, r = x.res;
    return "<tr><td class='l'>" + esc(o.symbol) + "</td><td class='l " + dirClass(o) + "'>" + esc(o.dir) + "</td><td>" + lots(o.lots) +
      "</td><td>" + ctx.fmt(r.fillPrice, o) + "</td><td>" + ctx.iso(x.bars[r.exitIdx].time) + "</td><td>" + esc(r.reason) +
      "</td>" + rcell(r.r) + "<td>" + money(r.realizedCash) + "</td><td>" + r.mfeR.toFixed(1) + "/" + r.maeR.toFixed(1) + "R</td></tr>";
  }
  var HEAD = {
    open: "<tr><th class='l'>Sym</th><th class='l'>Side</th><th>Lots</th><th>Fill</th><th>Stop</th><th>Next TP</th><th>Run</th><th>Realized</th><th></th></tr>",
    pending: "<tr><th class='l'>Sym</th><th class='l'>Order</th><th>Lots</th><th>Entry</th><th>Stop</th><th>TP</th><th></th><th></th><th></th></tr>",
    closed: "<tr><th class='l'>Sym</th><th class='l'>Side</th><th>Lots</th><th>Fill</th><th>Exit</th><th>Why</th><th>R</th><th>$</th><th>MFE/MAE</th></tr>",
  };

  var latest = null;   // the newest {state, ctx}; handlers read it so a skipped rebuild never goes stale

  /* Buttons are handled by one delegated listener on pointerdown, so a press
     still lands when an Auto step replaced the row between mousedown and mouseup.
     A click with detail 0 is the keyboard (Enter/Space on a focused button). */
  function bind(el) {
    if (el._bound) return;
    el._bound = true;
    function fire(btn) {
      var tr = btn.closest("tr[data-id]");
      if (!tr || !latest) return;
      var id = parseInt(tr.dataset.id, 10), a = btn.dataset.a, ctx = latest.ctx;
      if (a === "goto") return ctx.onGoClosed(id);
      if (a === "half") return ctx.onAction(id, "close", "half");
      if (a === "close") return ctx.onAction(id, "close", "all");
      ctx.onAction(id, a, null);
    }
    el.addEventListener("pointerdown", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-a]");
      if (!btn || (e.button != null && e.button > 0)) return;
      e.preventDefault();
      fire(btn);
    });
    el.addEventListener("click", function (e) {
      var btn = e.target.closest && e.target.closest("button[data-a]");
      if (btn && e.detail === 0) fire(btn);
    });
  }

  function render(el, state, ctx) {
    latest = { state: state, ctx: ctx };
    bind(el);
    var lists = { open: state.open, pending: state.pending, closed: state.closed.slice().reverse() };
    el.querySelectorAll(".ptabs button").forEach(function (b) {
      b.querySelector(".count").textContent = String(lists[b.dataset.tab].length);
      b.setAttribute("aria-selected", String(b.dataset.tab === tab));
      b.onclick = function () { tab = b.dataset.tab; el._html = null; render(el, latest.state, latest.ctx); };
    });
    var fn = { open: rowOpen, pending: rowPending, closed: rowClosed }[tab];
    var body = lists[tab].map(function (x) { return fn(x, ctx); }).join("");
    var html = "<table>" + HEAD[tab] + body + "</table>" + (body ? "" : "<p class='empty'>Nothing here.</p>");
    if (el._html === html) return;      // nothing changed: leave the DOM (and any press in flight) alone
    el._html = html;
    el.querySelector(".ptable").innerHTML = html;
  }

  root.ReplayPositions = { render: render };
})(this);
