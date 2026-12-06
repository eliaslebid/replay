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
  }]);
});

test("the pair takes a low and the index holds its high: a bullish SMT", () => {
  const dxy = candles(20, 104, 0.02, { 6: { high: 104.1 }, 12: { high: 104.05 } });
  assert.deepEqual(only(I.smt(PAIR_LOW(), dxy, { strength: 2 }), "low"), [{
    idx: 12, swing: 5, side: "low", dir: "bull", price: 1.095, time: 5 * 900, at: 12 * 900, level: 104.1, levelTime: 6 * 900,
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

test("the index taking its level after the sweep candle does not undo the mark", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 13: { low: 103.5 } });
  assert.equal(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high").length, 1);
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

test("nothing reported changes when later candles arrive", () => {
  const pair = walk(400, 1.1, 0.002, 7);
  const dxy = walk(400, 104, 0.15, 11).filter((b, i) => i % 37 > 3);   // shut for a few candles now and then
  for (const n of [1, 2, 3]) {
    const full = I.smt(pair, dxy, { strength: n, seconds: 900 });
    assert.ok(full.length > 3, "the walk yields marks at strength " + n);
    for (let k = 0; k < pair.length; k += 7) {
      const part = I.smt(pair.slice(0, k + 1), dxy.filter((b) => b.time <= pair[k].time), { strength: n, seconds: 900 });
      assert.deepEqual(part, full.filter((e) => e.idx <= k), "strength " + n + ", candles to " + k);
    }
  }
});

test("the overlay specs: the swept level on the price pane, the held level on the index pane", () => {
  const dxy = candles(20, 104, 0.02, { 5: { low: 103.9 }, 12: { low: 103.95 } });
  const specs = I.smtSpecs(only(I.smt(PAIR_HIGH(), dxy, { strength: 2 }), "high"));
  assert.deepEqual(specs.main, [{ k: "smt", id: "smt:4500:high", text: "SMT", dir: "bear", price: 1.105, from: 4500, to: 10800 }]);
  assert.deepEqual(specs.ref, [{ k: "smt", id: "smt:4500:high", text: "SMT", dir: "bear", price: 103.9, from: 4500, to: 10800 }]);
});

/* The shipped data: EURUSD and the dollar index on M15, 27-30 November 2026. */
function shipped(symbol) {
  const file = path.join(__dirname, "..", "data", symbol, "2026-11.json");
  const from = Date.parse("2026-11-27T00:00:00Z") / 1000, to = Date.parse("2026-12-01T00:00:00Z") / 1000;
  return T.fold(D.decodeMonth(JSON.parse(fs.readFileSync(file, "utf8"))).filter((b) => b.time >= from && b.time < to), 900);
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
});
