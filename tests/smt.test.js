// SMT divergence: the pair takes a swing, the dollar index does not take its matching extreme.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const D = require("../assets/js/data.js");
const T = require("../assets/js/transform.js");
const I = require("../assets/js/indicators.js");

/* Flat candles 900 s apart; `shape` maps a candle index to { high, low } overrides. */
function candles(n, mid, half, shape) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const s = (shape && shape[i]) || {};
    const high = s.high != null ? s.high : mid + half, low = s.low != null ? s.low : mid - half;
    out.push({ time: i * 900, open: mid, high: high, low: low, close: mid });
  }
  return out;
}
/* The pair: a swing high of 1.1050 at candle 5, taken by candle 12 at 1.1060. */
const PAIR_HIGH = () => candles(20, 1.1, 0.001, { 5: { high: 1.105 }, 12: { high: 1.106 } });
/* The pair: a swing low of 1.0950 at candle 5, taken by candle 12 at 1.0940. */
const PAIR_LOW = () => candles(20, 1.1, 0.001, { 5: { low: 1.095 }, 12: { low: 1.094 } });
const only = (events, side) => events.filter((e) => e.side === side);

test("the pair takes a high and the index holds its low: a bearish SMT", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 12: { low: 103.95 } });
  assert.deepEqual(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high"), [{
    idx: 12, swing: 5, side: "high", dir: "bear", price: 1.105, time: 5 * 900, at: 12 * 900, level: 103.9, levelTime: 5 * 900,
    refSide: "low", near: 103.95, nearTime: 12 * 900, takenAt: null, lostAt: null,
  }]);
});

test("the pair takes a low and the index holds its high: a bullish SMT", () => {
  const dxy = candles(20, 104, 0.02, { 6: { high: 104.1 }, 12: { high: 104.05 } });
  assert.deepEqual(only(I.smt(PAIR_LOW(), dxy, { strength: 2 }), "low"), [{
    idx: 12, swing: 5, side: "low", dir: "bull", price: 1.095, time: 5 * 900, at: 12 * 900, level: 104.1, levelTime: 6 * 900,
    refSide: "high", near: 104.05, nearTime: 12 * 900, takenAt: null, lostAt: null,
  }]);
});

test("the index takes its level too: symmetric, nothing is marked", () => {
  const atSweep = candles(20, 104, 0.02, { 5: { low: 103.9 }, 12: { low: 103.89 } });
  const before = candles(20, 104, 0.02, { 5: { low: 103.9 }, 9: { low: 103.85 } });
  assert.deepEqual(only(I.smt(PAIR_HIGH(), atSweep, { strength: 2 }), "high"), []);
  assert.deepEqual(only(I.smt(PAIR_HIGH(), before, { strength: 2 }), "high"), []);
});

test("touching the level exactly is not taking it", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 12: { low: 103.9 } });
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high").length, 1);
});

test("the index taking its level after the sweep candle does not undo the mark: the mark says when", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 15: { low: 103.5 }, 17: { low: 103.4 } });
  const got = only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high");
  assert.equal(got.length, 1);
  assert.equal(got[0].takenAt, 15 * 900);   // the first candle through it, not the deepest
  assert.equal(got[0].lostAt, null);
});

test("the closest approach is the index's nearest extreme between the swing's window and the sweep", () => {
  // Lows after the window (candles 8 to 12): 103.98 everywhere, 103.93 at 9, 103.96 at the sweep.
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 7: { low: 103.91 }, 9: { low: 103.93 }, 12: { low: 103.96 } });
  const got = only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high")[0];
  assert.deepEqual([got.near, got.nearTime], [103.93, 9 * 900]);   // candle 7 is inside the window: it set no level and is not an approach
  const touch = candles(20, 104, 0.02, { 5: { low: 103.9 }, 10: { low: 103.9 } });
  assert.equal(only(I.smt(PAIR_HIGH(), touch, { strength: 2 }), "high")[0].near, 103.9);   // touching: a gap of nothing
});

test("a touch after the mark is still not a take, and a candle the index is shut for is skipped", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 14: { low: 103.9 }, 16: { low: 103.8 }, 18: { low: 103.7 } })
    .filter((b) => b.time !== 16 * 900);
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high")[0].takenAt, 18 * 900);
});

test("a held level is not followed across a roll: it is lost at the first candle past the jump", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 17: { low: 103.5 } });
  const run = (jump) => only(I.smt(PAIR_HIGH(), dxy, { strength: 2, seconds: 900, jumps: [jump] }), "high")[0];
  assert.deepEqual([run(15 * 900).takenAt, run(15 * 900).lostAt], [null, 15 * 900]);          // the candle that opens on the jump
  assert.deepEqual([run(15 * 900 + 300).takenAt, run(15 * 900 + 300).lostAt], [null, 15 * 900]);   // the jump inside candle 15
  assert.deepEqual([run(18 * 900).takenAt, run(18 * 900).lostAt], [17 * 900, null]);          // taken before the roll
  assert.deepEqual([run(40 * 900).takenAt, run(40 * 900).lostAt], [17 * 900, null]);          // a roll that has not come yet
  assert.deepEqual([run(13 * 900).takenAt, run(13 * 900).lostAt], [null, 13 * 900]);          // the candle right after the sweep
});

test("a USD-base pair is compared on the same side: its high against the index's high", () => {
  const held = candles(20, 104, 0.02, { 5: { high: 104.1 }, 12: { high: 104.05 } });
  const taken = candles(20, 104, 0.02, { 5: { high: 104.1 }, 12: { high: 104.2 } });
  const got = only(I.smt(PAIR_HIGH(), held, { strength: 2, inverse: false }), "high");
  assert.equal(got.length, 1);
  assert.equal(got[0].dir, "bear");
  assert.equal(got[0].level, 104.1);
  assert.deepEqual(only(I.smt(PAIR_HIGH(), taken, { strength: 2, inverse: false }), "high"), []);
});

test("no mark while the index is shut at the sweep or around the swing", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 } });
  const shutAtSweep = dxy.filter((b) => b.time !== 12 * 900);
  const shutAtSwing = dxy.filter((b) => b.time < 3 * 900 || b.time > 7 * 900);
  assert.deepEqual(only(I.smt(PAIR_HIGH(), shutAtSweep, { strength: 2 }), "high"), []);
  assert.deepEqual(only(I.smt(PAIR_HIGH(), shutAtSwing, { strength: 2 }), "high"), []);
  // Shut for part of the stretch in between: the candles it has are the ones checked.
  const shutBetween = dxy.filter((b) => b.time < 8 * 900 || b.time > 10 * 900);
  assert.equal(only(I.smt(PAIR_HIGH(), shutBetween, { strength: 2 }), "high").length, 1);
});

test("a sweep further than the span from its swing is not looked at", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 } });
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, { strength: 2, span: 7 }), "high").length, 1);
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, { strength: 2, span: 6 }), "high").length, 0);
});

test("nothing is compared across a break the index jumped over (a futures roll)", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 } });
  const opts = (jump) => ({ strength: 2, seconds: 900, jumps: [jump] });
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, opts(9 * 900)), "high").length, 0);          // between swing and sweep
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, opts(12 * 900 + 300)), "high").length, 0);   // inside the sweep candle
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, opts(4 * 900)), "high").length, 0);          // inside the window around the swing
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, opts(3 * 900)), "high").length, 1);          // the window opens on it: all after
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, opts(13 * 900)), "high").length, 1);         // after the sweep candle
});

test("each swing is marked at most once, at the first candle that takes it", () => {
  const pair = candles(30, 1.1, 0.001, { 5: { high: 1.105 }, 12: { high: 1.106 }, 20: { high: 1.108 } });
  const dxy = candles(30, 104, 0.02, { 5: { low: 103.9 } });
  const got = only(I.smt(pair, dxy, { strength: 2 }), "high");
  assert.deepEqual(got.map((e) => [e.swing, e.idx]), [[5, 12], [12, 20]]);
});

/* A deterministic pseudo-random walk, so the prefix property is tried on many shapes. */
function walk(n, start, step, seed) {
  let x = seed, price = start;
  const rnd = () => { x = (x * 1103515245 + 12345) % 2147483648; return x / 2147483648; };
  const out = [];
  for (let i = 0; i < n; i++) {
    const open = price, close = open + (rnd() - 0.5) * step;
    out.push({ time: i * 900, open: open, high: Math.max(open, close) + rnd() * step * 0.5,
      low: Math.min(open, close) - rnd() * step * 0.5, close: close });
    price = close;
  }
  return out;
}

test("nothing reported changes when later candles arrive, except that a held level gets its end", () => {
  const pair = walk(400, 1.1, 0.002, 7);
  const dxy = walk(400, 104, 0.15, 11).filter((b, i) => i % 37 > 3);   // shut for a few candles now and then
  const jumps = [150 * 900 + 300, 300 * 900];
  let taken = 0, lost = 0, live = 0;
  for (const n of [1, 2, 3]) {
    const full = I.smt(pair, dxy, { strength: n, seconds: 900, jumps: jumps });
    assert.ok(full.length > 3, "the walk yields marks at strength " + n);
    full.forEach((e) => { if (e.takenAt != null) taken++; else if (e.lostAt != null) lost++; else live++; });
    for (let k = 0; k < pair.length; k += 7) {
      const part = I.smt(pair.slice(0, k + 1), dxy.filter((b) => b.time <= pair[k].time), { strength: n, seconds: 900, jumps: jumps });
      // What the full run says, as it stood at candle k: an end later than that candle is not known yet.
      const then = full.filter((e) => e.idx <= k).map((e) => Object.assign({}, e, {
        takenAt: e.takenAt != null && e.takenAt <= pair[k].time ? e.takenAt : null,
        lostAt: e.lostAt != null && e.lostAt <= pair[k].time ? e.lostAt : null,
      }));
      assert.deepEqual(part, then, "strength " + n + ", candles to " + k);
    }
  }
  assert.ok(taken > 3 && lost > 0, "the walk has levels taken later (" + taken + ") and lost to a roll (" + lost + "); still live: " + live);
});

const ID = "smt:4500:high";
test("the overlay specs of a level that still holds: which side, the gap, the live line to the newest candle, the link", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 9: { low: 103.926 }, 12: { low: 103.95 } });
  const specs = I.smtSpecs(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high"), { now: 19 * 900, digits: 3 });
  assert.deepEqual(specs.main, [
    { k: "smt", id: ID, text: "SMT \u00b7 high taken", dir: "bear", price: 1.105, from: 4500, to: 10800, place: "above", faded: false },
    { k: "smtlink", id: ID + ":link", dir: "bear", time: 10800, faded: false },
  ]);
  assert.deepEqual(specs.ref, [
    { k: "smtgap", id: ID + ":gap", dir: "bear", from: 4500, to: 10800, top: 103.926, bottom: 103.9, faded: false },
    { k: "smt", id: ID, dir: "bear", price: 103.9, from: 4500, to: 10800, text: "low not taken \u00b7 missed by 0.026", clock: null, place: "below", faded: false },
    { k: "smtlive", id: ID + ":live", dir: "bear", price: 103.9, from: 10800, to: 19 * 900, cap: "ring", faded: false },
    { k: "smtlink", id: ID + ":link", dir: "bear", time: 10800, faded: false },
  ]);
});

test("the overlay specs of a level taken later: the line ends in a cross there, the label gives the time, every part fades", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 15: { low: 103.5 } });
  const specs = I.smtSpecs(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high"), { now: 19 * 900 });
  assert.ok(specs.main.concat(specs.ref).every((s) => s.faded === true));
  const by = (k) => specs.ref.find((s) => s.k === k);
  assert.deepEqual([by("smt").text, by("smt").clock], ["low taken", 15 * 900]);
  assert.deepEqual([by("smtlive").to, by("smtlive").cap], [15 * 900, "cross"]);
});

test("the overlay specs of a level lost to a roll: the line stops there with no end mark, faded, the label unchanged", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 } });
  const got = only(I.smt(PAIR_HIGH(), dxy, { strength: 2, seconds: 900, jumps: [15 * 900] }), "high");
  const specs = I.smtSpecs(got, { now: 19 * 900 });
  const live = specs.ref.find((s) => s.k === "smtlive"), label = specs.ref.find((s) => s.k === "smt");
  assert.deepEqual([live.to, live.cap, live.faded], [15 * 900, null, true]);
  assert.deepEqual([label.text, label.clock], ["low not taken \u00b7 missed by 0.080", null]);
});

test("the overlay specs without following: no live line, nothing fades, a taken level still reads as it did at its mark", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 15: { low: 103.5 } });
  const specs = I.smtSpecs(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high"), { follow: false, now: 19 * 900 });
  assert.deepEqual(specs.ref.map((s) => s.k), ["smtgap", "smt", "smtlink"]);
  assert.ok(specs.main.concat(specs.ref).every((s) => s.faded === false));
  assert.equal(specs.ref[1].text, "low not taken \u00b7 missed by 0.080");
});

test("the overlay specs of a bullish mark sit on the other sides; a touch has no gap to draw; a mark on the newest candle has a ring on it", () => {
  const dxy = candles(13, 104, 0.02, { 6: { high: 104.1 }, 10: { high: 104.1 } });
  const specs = I.smtSpecs(only(I.smt(PAIR_LOW().slice(0, 13), dxy, { strength: 2 }), "low"), { now: 12 * 900 });
  assert.deepEqual([specs.main[0].text, specs.main[0].place], ["SMT \u00b7 low taken", "below"]);
  assert.deepEqual(specs.ref.map((s) => s.k), ["smt", "smtlive", "smtlink"]);
  assert.deepEqual([specs.ref[0].text, specs.ref[0].place], ["high not taken \u00b7 touched", "above"]);
  assert.deepEqual([specs.ref[1].from, specs.ref[1].to, specs.ref[1].cap], [12 * 900, 12 * 900, "ring"]);
});

/* The shipped data: EURUSD and the dollar index on M15, 27 November to 2 December 2026. */
function shipped(symbol) {
  const from = Date.parse("2026-11-27T00:00:00Z") / 1000, to = Date.parse("2026-12-03T00:00:00Z") / 1000;
  const bars = ["2026-11", "2026-12"].reduce((all, month) => all.concat(
    D.decodeMonth(JSON.parse(fs.readFileSync(path.join(__dirname, "..", "data", symbol, month + ".json"), "utf8")))), []);
  return T.fold(bars.filter((b) => b.time >= from && b.time < to), 900);
}

test("EURUSD M15, 30 November 2026: the London high takes the 04:45 high while the index holds 104.039", () => {
  const u = (s) => Date.parse(s) / 1000;
  const got = I.smt(shipped("EURUSD"), shipped("DXY"), { strength: 2, inverse: true, seconds: 900 });
  const hit = got.filter((e) => e.time === u("2026-11-30T04:45:00Z") && e.side === "high");
  assert.equal(hit.length, 1);
  assert.equal(hit[0].at, u("2026-11-30T09:00:00Z"));
  assert.equal(hit[0].dir, "bear");
  assert.equal(hit[0].price, 1.09248);
  assert.equal(hit[0].level, 104.039);
  // The index came no nearer than 104.065 (at 05:30) and had still not taken the level two days later.
  assert.deepEqual([hit[0].refSide, hit[0].near, hit[0].nearTime], ["low", 104.065, u("2026-11-30T05:30:00Z")]);
  assert.deepEqual([hit[0].takenAt, hit[0].lostAt], [null, null]);
  const live = I.smtSpecs(hit, { now: u("2026-12-02T23:45:00Z"), digits: 3 }).ref;
  assert.equal(live.find((s) => s.k === "smt").text, "low not taken \u00b7 missed by 0.026");
  assert.deepEqual(live.find((s) => s.k === "smtlive").cap, "ring");
});

test("EURUSD M15, 30 November 2026: the 11:15 low is taken at 12:45 and the index takes its high one candle later", () => {
  const u = (s) => Date.parse(s) / 1000;
  const got = I.smt(shipped("EURUSD"), shipped("DXY"), { strength: 2, inverse: true, seconds: 900 });
  const hit = got.filter((e) => e.time === u("2026-11-30T11:15:00Z") && e.side === "low");
  assert.equal(hit.length, 1);
  assert.deepEqual([hit[0].at, hit[0].price, hit[0].level, hit[0].refSide], [u("2026-11-30T12:45:00Z"), 1.0899, 104.275, "high"]);
  assert.deepEqual([hit[0].near, hit[0].takenAt], [104.266, u("2026-11-30T13:00:00Z")]);
  // At 12:45 it holds; from 13:00 on it reads as taken.
  const eur = shipped("EURUSD"), dxy = shipped("DXY"), cut = (list, t) => list.filter((b) => b.time <= t);
  const at1245 = I.smt(cut(eur, u("2026-11-30T12:45:00Z")), cut(dxy, u("2026-11-30T12:45:00Z")), { strength: 2, inverse: true, seconds: 900 })
    .filter((e) => e.time === hit[0].time && e.side === "low");
  assert.equal(at1245[0].takenAt, null);
});
