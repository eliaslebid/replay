const test = require("node:test");
const assert = require("node:assert/strict");
const O = require("../assets/js/orders.js");
const F = require("../assets/js/fill.js");
const C = require("../assets/js/costs.js");
const Sim = require("../assets/js/sim.js");
const T0 = 1740992400;
const at = (i) => T0 + 300 * i;
const bar = (i, o, h, l, c) => ({ time: at(i), open: o, high: h, low: l, close: c, session: 1 });
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + " vs " + b);

// Long from 1.1000, stop 20 pips, target 40 pips. Slot 2 dips 12 pips; slot 3 reaches the target.
const BARS = [bar(0, 1.1, 1.1, 1.1, 1.1), bar(1, 1.1, 1.1002, 1.0998, 1.1), bar(2, 1.1, 1.1005, 1.0988, 1.1),
  bar(3, 1.1, 1.1045, 1.0998, 1.104)];
function rowFor(costs) {
  const b = O.create();
  O.add(b, { symbol: "X", dir: "long", type: "market", entry: 1.1, placedTs: at(1), sl: 1.098, lots: 1, pip: 0.0001, pipValue: 10,
    costs: costs, targets: [{ price: 1.104, pct: 1 }] });
  const x = O.stateAt(b, { X: BARS }, at(3)).closed[0];
  return O.journalRow(x.order, x.res, x.bars);
}

test("re-pricing an untouched trade as placed reproduces its journal result", () => {
  for (const name of ["off", "research", "medium"]) {
    const row = rowFor(C.snapshot(name));
    const got = Sim.reprice(row, BARS, {});
    assert.equal(got.status, "closed");
    near(got.r, row.r);
    near(got.cash, row.cash);
    assert.equal(got.exitTime, row.exitTime);
  }
});

test("a tighter stop is hit where the original survived, exactly as the engine says", () => {
  const row = rowFor(C.snapshot("off"));
  near(row.r, 2);
  const got = Sim.reprice(row, BARS, { stopScale: 0.5 });        // stop 10 pips: slot 2 takes it out
  assert.equal(got.reason, "stop");
  near(got.r, -1);
  assert.equal(got.exitTime, at(2));
  const direct = F.resolve({ dir: "long", type: "market", entry: 1.1, placedIdx: 1, sl: 1.1 - 0.002 * 0.5, lots: 1, pip: 0.0001,
    pipValue: 10, targets: [{ price: 1.104, pct: 1 }] }, BARS, 3, C.model(C.snapshot("off"), 0.0001));
  near(got.r, direct.r);
  near(got.cash, direct.realizedCash);
  near(Sim.reprice(row, BARS, { stopScale: 1 }).r, 2);
});

test("a different target is one leg at k times the original risk", () => {
  const row = rowFor(C.snapshot("off"));
  const one = Sim.reprice(row, BARS, { rr: 1 });                 // 1.1020 is reached on slot 3
  assert.equal(one.reason, "target");
  near(one.r, 1);
  const three = Sim.reprice(row, BARS, { rr: 3 });               // 1.1060 is not reached in these bars
  assert.equal(three.status, "open");
});

test("rows the engine cannot re-run are skipped", () => {
  assert.equal(Sim.orderFromRow({ r: 1, legacy: true, sim: {} }), null);
  assert.equal(Sim.orderFromRow({ r: 1 }), null);
  const row = rowFor(C.snapshot("off"));
  assert.equal(Sim.reprice(row, BARS.slice(2), {}), null);       // the placement bar is not in the window
});

test("months spans the trade plus extra, across a year end", () => {
  const ts = (iso) => Date.parse(iso) / 1000;
  assert.deepEqual(Sim.months({ placedTime: ts("2025-01-31T10:00:00Z"), exitTime: ts("2025-02-01T10:00:00Z") }, 1), ["2025-01", "2025-02", "2025-03"]);
  assert.deepEqual(Sim.months({ placedTime: ts("2024-12-30T10:00:00Z"), exitTime: ts("2024-12-31T10:00:00Z") }, 1), ["2024-12", "2025-01"]);
  assert.deepEqual(Sim.months({ placedTime: ts("2025-05-05T10:00:00Z"), exitTime: ts("2025-05-05T12:00:00Z") }, 0), ["2025-05"]);
});

test("run tallies base against simulated R", async () => {
  const row = rowFor(C.snapshot("off"));
  const asked = [];
  const load = (symbol, months) => { asked.push([symbol, months]); return Promise.resolve(BARS); };
  const out = await Sim.run([row, { r: 1, legacy: true }, Object.assign({}, row, { key: "k2" })], load, { stopScale: 0.5 });
  assert.equal(out.n, 2);
  assert.equal(out.skipped, 1);
  assert.equal(out.unresolved, 0);
  near(out.baseR, 4);
  near(out.simR, -2);
  assert.deepEqual(out.rows.map((x) => x.key), [row.key, "k2"]);
  assert.deepEqual(asked[0], ["X", ["2025-03"]]);
  const far = await Sim.run([row], load, { rr: 3 });
  assert.equal(far.unresolved, 1);
  assert.equal(far.n, 0);
  assert.deepEqual(asked[asked.length - 1], ["X", ["2025-03", "2025-04", "2025-05"]]);   // an RR run looks two months further
});

// A long buy-stop at 1.1010 with the stop at 1.0970. Slot 2 closes at 1.0975: above that stop, below a halved one (1.0990),
// so the tighter variant is cancelled as invalidated before the order fills. The original fills on slot 3 and wins on slot 4.
const STOP_BARS = [bar(0, 1.1, 1.1, 1.1, 1.1), bar(1, 1.1, 1.1005, 1.0995, 1.1), bar(2, 1.1, 1.1, 1.0975, 1.0975),
  bar(3, 1.0975, 1.1015, 1.0975, 1.101), bar(4, 1.101, 1.1055, 1.1008, 1.105)];
function stopRow() {
  const b = O.create();
  O.add(b, { symbol: "X", dir: "long", type: "stop", entry: 1.101, placedTs: at(1), sl: 1.097, lots: 1, pip: 0.0001, pipValue: 10,
    costs: C.snapshot("off"), targets: [{ price: 1.105, pct: 1 }] });
  const x = O.stateAt(b, { X: STOP_BARS }, at(4)).closed[0];
  return O.journalRow(x.order, x.res, x.bars);
}

test("a variant the engine cancels is counted apart, never as open or in the totals", async () => {
  const row = stopRow();
  near(row.r, 1);
  const got = Sim.reprice(row, STOP_BARS, { stopScale: 0.5 });
  assert.equal(got.status, "cancelled");
  const out = await Sim.run([row, Object.assign({}, row, { key: "k2" })], () => Promise.resolve(STOP_BARS), { stopScale: 0.5 });
  assert.equal(out.cancelled, 2);
  assert.equal(out.unresolved, 0);
  assert.equal(out.n, 0);
  near(out.baseR, 0);
  near(out.simR, 0);
  assert.deepEqual(out.rows.map((x) => x.status), ["cancelled", "cancelled"]);
  const same = await Sim.run([row], () => Promise.resolve(STOP_BARS), { stopScale: 1 });   // as placed it fills and wins
  assert.equal(same.n, 1);
  assert.equal(same.cancelled, 0);
  near(same.simR, 1);
});

test("no look-ahead: a run never reads bars past the session's clock", async () => {
  const row = rowFor(C.snapshot("off"));
  assert.equal(Sim.reprice(row, BARS, { rr: 1 }).reason, "target");      // reached on slot 3
  const capped = Sim.reprice(row, BARS, { rr: 1 }, at(2));                // the clock stands at slot 2
  assert.equal(capped.status, "open");
  assert.equal(Sim.reprice(row, BARS, { rr: 1 }, at(3)).reason, "target");
  assert.equal(Sim.reprice(row, BARS, { rr: 1 }, null).reason, "target");   // null: no cap
  assert.equal(Sim.reprice(row, BARS, {}, at(0)), null);                   // placed after the cap: nothing to re-run
  const clocks = [];
  const clockOf = (r) => { clocks.push(r.key); return r.key === "late" ? at(3) : at(2); };
  const out = await Sim.run([row, Object.assign({}, row, { key: "late" })], () => Promise.resolve(BARS), { rr: 1 }, clockOf);
  assert.deepEqual(out.rows.map((x) => x.status), ["open", "closed"]);
  assert.equal(out.unresolved, 1);
  assert.equal(out.n, 1);
  assert.deepEqual(clocks, [row.key, "late"]);
  const free = await Sim.run([row], () => Promise.resolve(BARS), { rr: 1 });   // no clockOf: as before
  assert.equal(free.n, 1);
});

test("the simulators load each row's bars at the clock it was traded on", async () => {
  const seen = [];
  const row = (clock) => ({ key: "k" + clock, symbol: "EURUSD", dir: "long", type: "market", sl: 1.09, targets: [], lots: 1, r: 1,
    placedTime: 1741000000, exitTime: 1741003600, clock: clock, sim: { entry: 1.1, pip: 0.0001, pipValue: 10, costs: C.snapshot("research") } });
  await Sim.run([row("m1"), row("m5"), row(undefined)], (sym, months, tf) => { seen.push(tf); return Promise.resolve([]); }, { stopScale: 1 }, null);
  assert.deepEqual(seen, ["1m", "5m", "5m"]);
});
