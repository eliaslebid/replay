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
  function cache(book) {
    if (!book._done) Object.defineProperty(book, "_done", { value: {}, enumerable: false, writable: true });
    return book._done;
  }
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
  function act(book, id, idx, kind, value) {
    get(book, id).actions.push({ idx: idx, kind: kind, value: value });
    delete cache(book)[id];
  }
  function resolveAt(book, o, bars, cursor) {
    var done = cache(book)[o.id];
    if (done && done.exitIdx <= cursor) return done;
    var r = F.resolve(o, bars, cursor, model(o));
    if ((r.status === "closed" || r.status === "cancelled") && r.exitIdx <= cursor) cache(book)[o.id] = r;
    return r;
  }
  function stateAt(book, bars, cursor) {
    var out = { open: [], pending: [], closed: [], cancelled: [], realized: 0, floating: 0, floorIdx: 0 };
    var b = bars[cursor];
    book.orders.forEach(function (o) {
      if (o.placedIdx > cursor) return;
      var r = resolveAt(book, o, bars, cursor);
      out.floorIdx = Math.max(out.floorIdx, o.placedIdx);
      var row = { order: o, res: r };
      if (r.status === "pending") return out.pending.push(row);
      if (r.status === "cancelled") {
        out.floorIdx = Math.max(out.floorIdx, r.exitIdx);
        return out.cancelled.push(row);
      }
      out.realized += r.realizedCash;
      if (r.status === "open") {
        var m = model(o), side = o.dir === "long" ? 1 : -1;
        var px = m.exitPrice(side, b.close, !!b.session, false);
        out.floating += ((side * (px - r.fillPrice)) / (o.pip || 0.0001)) * (o.pipValue || 10) * r.remainingLots -
          m.commission(r.remainingLots);
        out.open.push(row);
      } else {
        out.floorIdx = Math.max(out.floorIdx, r.exitIdx);
        out.closed.push(row);
      }
    });
    return out;
  }
  function canStepBack(state, cursor, step) {
    return !state.open.length && !state.pending.length && cursor - step >= state.floorIdx;
  }
  function eventsOf(r) {
    var ev = [];
    if (r.fillIdx >= 0) ev.push(r.fillIdx);
    r.legs.forEach(function (l) { ev.push(l.idx); });
    if (r.exitIdx >= 0) ev.push(r.exitIdx);
    if (r.beArmedIdx >= 0) ev.push(r.beArmedIdx);
    return ev;
  }
  function nextEvent(book, bars, from, to, excludeId) {
    var best = -1;
    book.orders.forEach(function (o) {
      if (o.id === excludeId || o.placedIdx > from) return;
      var r = F.resolve(o, bars, to, model(o));
      eventsOf(r).forEach(function (i) { if (i > from && i <= to && (best < 0 || i < best)) best = i; });
    });
    return best;
  }
  function journalRow(o, r, bars) {
    return {
      id: o.id, symbol: o.symbol, dir: o.dir, type: o.type,
      placedTime: bars[o.placedIdx].time,
      fillTime: r.fillIdx >= 0 ? bars[r.fillIdx].time : null,
      exitTime: bars[r.exitIdx].time,
      entry: r.fillPrice, sl: o.sl, targets: o.targets, lots: o.lots,
      r: r.r, cash: r.realizedCash, reason: r.reason,
      legs: r.legs.map(function (l) { return { time: bars[l.idx].time, price: l.price, lots: l.lots, reason: l.reason, cash: l.cash }; }),
      mfeR: r.mfeR, maeR: r.maeR, ambiguousBars: r.ambiguousBars,
      costs: (o.costs && o.costs.name) || "research",
      tags: o.tags || [], model: o.model || null, session: o.session || null,
      digits: o.digits || 5, actions: o.actions.length,
    };
  }

  var api = { create: create, add: add, act: act, get: get, stateAt: stateAt,
    canStepBack: canStepBack, nextEvent: nextEvent, journalRow: journalRow };
  if (node) module.exports = api;
  else root.ReplayOrders = api;
})(this);
