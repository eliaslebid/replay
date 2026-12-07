const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../assets/js/tvfractals.js");

const DN = "rgba(255,0,0,1)", UP = "rgba(0,128,0,1)";
const vals = (n, bars) => ({ in_0: n, in_1: bars, style_0: DN, style_1: UP });
// Candles from highs and lows; the missing side is kept flat so it never marks.
const candles = (highs, lows) => (highs || lows).map((_, i) => {
  const high = highs ? highs[i] : 100, low = lows ? lows[i] : 0;
  return { time: 1000 + 300 * i, open: low, high, low, close: high };
});
const ctx = (cs) => ({ candles: cs });

test("3-bar down fractal appears once the bar n after it exists, on candle i - 2", () => {
  const cs = candles([1, 2, 3, 2, 1]);
  assert.deepEqual(F.run(ctx(cs.slice(0, 4)), vals(2, "3")), []);
  const out = F.run(ctx(cs), vals(2, "3"));
  assert.equal(out.length, 1);
  assert.deepEqual(
    { k: out[0].k, time: out[0].time, price: out[0].price, side: out[0].side, shape: out[0].shape, color: out[0].color },
    { k: "tvmark", time: 1600, price: 3, side: "above", shape: "triangledown", color: DN });
});

test("3-bar up fractal sits below candle 2 at its low", () => {
  const out = F.run(ctx(candles(null, [5, 4, 3, 4, 5])), vals(2, "3"));
  assert.equal(out.length, 1);
  assert.equal(out[0].shape, "triangleup");
  assert.equal(out[0].side, "below");
  assert.equal(out[0].time, 1600);
  assert.equal(out[0].price, 3);
  assert.equal(out[0].color, UP);
});

test("equal neighbours do not make a fractal (strict comparison)", () => {
  assert.deepEqual(F.run(ctx(candles([1, 3, 3, 2, 1])), vals(2, "3")), []);
});

test("5-bar fractal needs both neighbours on each side lower", () => {
  const a = candles([1, 2, 5, 3, 2]);
  assert.deepEqual(F.run(ctx(a.slice(0, 4)), vals(2, "5")), []);
  const out = F.run(ctx(a), vals(2, "5"));
  assert.equal(out.length, 1);
  assert.equal(out[0].time, 1600);
  assert.equal(out[0].price, 5);
  assert.equal(F.run(ctx(candles([3, 2, 5, 3, 2])), vals(2, "5")).length, 1);
  assert.deepEqual(F.run(ctx(candles([1, 6, 5, 3, 2])), vals(2, "5")), []);
});

test("the mark keeps the fixed offset of 2 whatever n is", () => {
  // n = 3: the pivot is candle 1, found at i = 4, drawn on candle 2 at candle 2's high.
  const out = F.run(ctx(candles([1, 3, 1, 1, 1])), vals(3, "3"));
  assert.equal(out.length, 1);
  assert.equal(out[0].time, 1000 + 300 * 2);
  assert.equal(out[0].price, 1);
  assert.equal(out[0].shape, "triangledown");
});

test("the first candles never throw or mark; ids are unique", () => {
  for (let k = 0; k <= 3; k++) {
    const cs = candles([9, 1, 9, 1].slice(0, k), [0, 8, 0, 8].slice(0, k));
    assert.deepEqual(F.run(ctx(cs), vals(2, "5")), []);
  }
  assert.deepEqual(F.run(ctx([]), vals(2, "3")), []);
  assert.deepEqual(F.run(ctx(candles([5, 4, 3])), vals(4, "3")), []);
  const zig = candles([1, 5, 1, 5, 1, 5, 1, 5, 1], [0, 4, 0, 4, 0, 4, 0, 4, 0]);
  const out = F.run(ctx(zig), vals(2, "3"));
  assert.equal(out.length, 6);
  assert.equal(new Set(out.map((m) => m.id)).size, out.length);
  // An outside bar is both fractals on the same candle; the two ids still differ.
  const both = F.run(ctx(candles([1, 5, 1, 1], [3, 0, 3, 3])), vals(2, "3"));
  assert.equal(both.length, 2);
  assert.equal(both[0].time, both[1].time);
  assert.notEqual(both[0].id, both[1].id);
});
