/* ==========================================================================
   Order book — every order of the live replay, resolved to the cursor.
   The book stores intent (orders + their actions); everything else is
   derived by ReplayFill.resolve, so the screen and the journal cannot drift.
   ========================================================================== */
(function (root) {
  "use strict";
  var node = typeof module !== "undefined" && module.exports;
  var F = node ? require("./fill.js") : root.ReplayFill;
  var C = node ? require("./costs.js") : root.ReplayCosts;

  function create() { return { orders: [], seq: 0 }; }
  function model(o) { return C.model(o.costs || C.snapshot("research"), o.pip || 0.0001); }
  function add(book, order) {
    book.seq += 1;
    order.id = book.seq;
    order.actions = [];
    book.orders.push(order);
    return order.id;
  }
  function get(book, id) {
    for (var i = 0; i < book.orders.length; i++) if (book.orders[i].id === id) return book.orders[i];
    throw new Error("unknown order " + id);
  }
  /* Every manual edit (BE button, line drags, a dragged resting entry) goes through
     here first. Returns an error message, or null when the edit is allowed. A level
     already at or through the current close would book a price the market never
     offered on the next bar, so it is refused; use Close instead. */
  function checkAction(o, r, close, kind, value) {
    var long = o.dir === "long", side = long ? 1 : -1;
    var below = long ? "below" : "above", above = long ? "above" : "below";
    var targets = kind === "targets" ? value : r.targets;
    if (r.status === "open") {
      if (kind === "be") {
        return side * (close - r.rawFill) > 0 ? null : "Breakeven is only available once the trade is in profit.";
      }
      if (kind === "sl" && side * (close - value) <= 0) return "That stop is through the current price — use Close.";
      if (kind === "targets") {
        for (var i = 0; i < value.length; i++) {
          if (side * (value[i].price - close) <= 0) return "That target is through the current price — use Close.";
        }
      }
      return null;
    }
    if (kind === "be") return "Breakeven is only available once the trade is in profit.";
    if (r.status !== "pending") return "That order is no longer live.";
    var entry = kind === "entry" ? value : o.entry;
    var sl = kind === "sl" ? value : r.sl;
    if (kind === "entry") {
      var t = F.orderType(o.dir, entry, close, o.pip || 0.0001);
      if (t === "market") return "Entry is at the current price — use Market.";
    }
    if (side * (entry - sl) <= 0) return "A " + o.dir + " stop must sit " + below + " the entry.";
    if (side * (close - sl) <= 0) return "That stop is already through the current price.";
    for (var k = 0; k < targets.length; k++) {
      if (side * (targets[k].price - entry) <= 0) return "TP" + (k + 1) + " must sit " + above + " the entry.";
    }
    return null;
  }
  function cache(book) {
    if (!book._done) Object.defineProperty(book, "_done", { value: {}, enumerable: false, writable: true });
    return book._done;
  }
  /* The last bar at or before `ts`, or -1. Orders store times; indices are derived per symbol. */
  function idxAt(bars, ts) {
    var lo = 0, hi = bars.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (bars[mid].time <= ts) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }
  /* A copy of the order with the bar indices the fill engine works in. */
  function indexed(o, bars) {
    var c = {};
    Object.keys(o).forEach(function (k) { c[k] = o[k]; });
    c.placedIdx = idxAt(bars, o.placedTs);
    c.actions = (o.actions || []).map(function (a) { return { idx: idxAt(bars, a.ts), kind: a.kind, value: a.value }; });
    return c;
  }
  function resolveOrder(o, bars, to) { return F.resolve(indexed(o, bars), bars, to, model(o)); }
  function act(book, id, ts, kind, value) {
    get(book, id).actions.push({ ts: ts, kind: kind, value: value });
    delete cache(book)[id];
  }
  function resolveAt(book, o, bars, cursor) {
    var hit = cache(book)[o.id];
    if (hit && hit.bars === bars && hit.res.exitIdx <= cursor) return hit.res;
    var r = resolveOrder(o, bars, cursor);
    if ((r.status === "closed" || r.status === "cancelled") && r.exitIdx <= cursor) cache(book)[o.id] = { bars: bars, res: r };
    return r;
  }
  /* The whole book at one clock time. Every row carries the bars of its own symbol and
     that symbol's index at the clock, so nothing downstream needs "the" bar array. */
  function stateAt(book, barsBySymbol, clockTs) {
    var out = { open: [], pending: [], closed: [], cancelled: [], realized: 0, floating: 0, floorTs: 0, unloaded: [] };
    book.orders.forEach(function (o) {
      if (o.placedTs > clockTs) return;
      var bars = barsBySymbol[o.symbol];
      var cursor = bars && bars.length ? idxAt(bars, clockTs) : -1;
      if (cursor < 0 || idxAt(bars, o.placedTs) < 0) {
        if (out.unloaded.indexOf(o.symbol) === -1) out.unloaded.push(o.symbol);
        return;
      }
      var r = resolveAt(book, o, bars, cursor);
      out.floorTs = Math.max(out.floorTs, o.placedTs);
      var row = { order: o, res: r, bars: bars, cursor: cursor };
      if (r.status === "pending") return out.pending.push(row);
      if (r.status === "cancelled") {
        out.floorTs = Math.max(out.floorTs, bars[r.exitIdx].time);
        return out.cancelled.push(row);
      }
      out.realized += r.realizedCash;
      if (r.status === "open") {
        var b = bars[cursor], m = model(o), side = o.dir === "long" ? 1 : -1;
        var px = m.exitPrice(side, b.close, !!b.session, false);
        out.floating += ((side * (px - r.fillPrice)) / (o.pip || 0.0001)) * (o.pipValue || 10) * r.remainingLots -
          m.commission(r.remainingLots);
        out.open.push(row);
      } else {
        out.floorTs = Math.max(out.floorTs, bars[r.exitIdx].time);
        out.closed.push(row);
      }
    });
    return out;
  }
  /* Floating P&L of the open positions at their worst prices since `sinceTs` (exclusive):
     each one marked at the lowest low (long) or highest high (short) its own symbol printed,
     net of exit costs. The worst prices need not have coincided; summing them is the
     pessimistic reading a prop floor is checked against. A market fill starts counting on
     the bar after it; a resting order's fill bar counts. */
  function floatingLow(state, sinceTs) {
    var sum = 0;
    state.open.forEach(function (x) {
      var o = x.order, r = x.res, m = model(o), side = o.dir === "long" ? 1 : -1;
      var pipv = (o.pipValue || 10) / (o.pip || 0.0001);
      function mark(b, level) {
        var px = m.exitPrice(side, level, !!b.session, false);
        return side * (px - r.fillPrice) * pipv * r.remainingLots - m.commission(r.remainingLots);
      }
      var first = Math.max(idxAt(x.bars, sinceTs) + 1, o.type === "market" ? r.fillIdx + 1 : r.fillIdx);
      var worst = null;
      for (var i = first; i <= x.cursor; i++) {
        var v = mark(x.bars[i], side > 0 ? x.bars[i].low : x.bars[i].high);
        if (worst === null || v < worst) worst = v;
      }
      if (worst === null) worst = mark(x.bars[x.cursor], x.bars[x.cursor].close);
      sum += worst;
    });
    return sum;
  }
  function canStepBack(state, targetTs) {
    return !state.open.length && !state.pending.length && targetTs >= state.floorTs;
  }
  function eventsOf(r) {
    var ev = [];
    if (r.fillIdx >= 0) ev.push(r.fillIdx);
    r.legs.forEach(function (l) { ev.push(l.idx); });
    if (r.exitIdx >= 0) ev.push(r.exitIdx);
    if (r.beArmedIdx >= 0) ev.push(r.beArmedIdx);
    return ev;
  }
  function nextEventTs(book, barsBySymbol, fromTs, toTs, excludeId) {
    var best = -1;
    book.orders.forEach(function (o) {
      if (o.id === excludeId || o.placedTs > fromTs) return;
      var bars = barsBySymbol[o.symbol];
      var to = bars && bars.length ? idxAt(bars, toTs) : -1;
      if (to < 0) return;
      eventsOf(resolveOrder(o, bars, to)).forEach(function (i) {
        var t = bars[i].time;
        if (t > fromTs && t <= toTs && (best < 0 || t < best)) best = t;
      });
    });
    return best;
  }
  function journalRow(o, r, bars, clock) {
    var exitTime = bars[r.exitIdx].time;
    return {
      id: o.id, key: o.id + "@" + exitTime, symbol: o.symbol, dir: o.dir, type: o.type,
      placedTime: o.placedTs,
      fillTime: r.fillIdx >= 0 ? bars[r.fillIdx].time : null,
      exitTime: exitTime,
      entry: r.fillPrice, sl: o.sl, targets: o.targets, lots: o.lots,
      r: r.r, cash: r.realizedCash, reason: r.reason,
      legs: r.legs.map(function (l) { return { time: bars[l.idx].time, price: l.price, lots: l.lots, reason: l.reason, cash: l.cash }; }),
      mfeR: r.mfeR, maeR: r.maeR, ambiguousBars: r.ambiguousBars,
      costs: (o.costs && o.costs.name) || "research",
      tags: o.tags || [], model: o.model || null, session: o.session || null,
      digits: o.digits || 5, clock: clock === "m1" ? "m1" : "m5", actions: o.actions.length,
      strategyId: o.strategyId || null, checks: o.checks || null, notes: "",
      sim: { entry: o.entry, pip: o.pip || 0.0001, pipValue: o.pipValue || 10, be: o.be || null,
        costs: o.costs || C.snapshot("research") },
    };
  }
  /* 0.4.0/0.5.0 stored bar indices into the session's single series. Convert them to
     times against that series; an index past its end clamps to the last bar. */
  function migrate(book, bars) {
    var n = 0, last = bars.length - 1;
    book.orders.forEach(function (o) {
      if (o.placedTs == null && o.placedIdx != null) {
        o.placedTs = bars[Math.min(o.placedIdx, last)].time;
        delete o.placedIdx;
        n += 1;
      }
      (o.actions || []).forEach(function (a) {
        if (a.ts == null && a.idx != null) { a.ts = bars[Math.min(a.idx, last)].time; delete a.idx; }
      });
    });
    return n;
  }

  /* True when `cursor` is the last loaded bar of `bars` and that bar is older than the
     clock: the series has not caught up yet (a later bar would already be loaded in a
     market break), so an action stamped now would use a stale bar. */
  function lagging(bars, cursor, clockTs) {
    return cursor === bars.length - 1 && bars[cursor].time < clockTs;
  }

  var api = { lagging: lagging, floatingLow: floatingLow, create: create, add: add, act: act, get: get, idxAt: idxAt, stateAt: stateAt, resolveOrder: resolveOrder,
    canStepBack: canStepBack, nextEventTs: nextEventTs, journalRow: journalRow, checkAction: checkAction, migrate: migrate };
  if (node) module.exports = api;
  else root.ReplayOrders = api;
})(this);
