const test = require("node:test");
const assert = require("node:assert/strict");
const T = require("../assets/js/transform.js");
const D = require("../assets/js/data.js");

const u = (s) => Date.parse(s) / 1000;
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16);

test("D folds 17:00 ET → 17:00 ET across the March switch", () => {
  assert.equal(iso(T.bucketStart(u("2025-03-07T21:55Z"), "D")), "2025-03-06T22:00");   // Fri 16:55 EST
  assert.equal(iso(T.bucketStart(u("2025-03-09T21:00Z"), "D")), "2025-03-09T21:00");   // Sun 17:00 EDT open
  assert.equal(iso(T.bucketStart(u("2025-03-10T20:55Z"), "D")), "2025-03-09T21:00");
  assert.equal(iso(T.bucketStart(u("2025-03-10T21:00Z"), "D")), "2025-03-10T21:00");
});

test("D folds across the November switch", () => {
  assert.equal(iso(T.bucketStart(u("2025-10-31T20:55Z"), "D")), "2025-10-30T21:00");   // Fri 16:55 EDT
  assert.equal(iso(T.bucketStart(u("2025-11-02T22:00Z"), "D")), "2025-11-02T22:00");   // Sun 17:00 EST open
  assert.equal(iso(T.bucketStart(u("2025-11-03T21:55Z"), "D")), "2025-11-02T22:00");
});

test("W starts on the Sunday 17:00 ET open", () => {
  assert.equal(iso(T.bucketStart(u("2025-03-12T10:00Z"), "W")), "2025-03-09T21:00");
  assert.equal(iso(T.bucketStart(u("2025-03-07T21:55Z"), "W")), "2025-03-02T22:00");
  assert.equal(iso(T.bucketStart(u("2025-10-31T20:55Z"), "W")), "2025-10-26T21:00");
  assert.equal(iso(T.bucketStart(u("2025-11-02T22:00Z"), "W")), "2025-11-02T22:00");
});

test("M follows FX days", () => {
  assert.equal(iso(T.bucketStart(u("2025-02-28T21:55Z"), "M")), "2025-01-31T22:00");   // Fri 16:55 EST: still February
  assert.equal(iso(T.bucketStart(u("2025-03-02T22:00Z"), "M")), "2025-02-28T22:00");   // Sunday open: March
  assert.equal(iso(T.bucketStart(u("2025-03-31T21:00Z"), "M")), "2025-03-31T21:00");   // Mon 17:00 EDT: April
});

test("numeric units anchor to the UTC epoch", () => {
  assert.equal(iso(T.bucketStart(u("2025-03-03T10:40Z"), 2700)), "2025-03-03T10:30");
  assert.equal(iso(T.bucketStart(u("2025-03-03T13:05Z"), 43200)), "2025-03-03T12:00");
});

const bar = (t, o, h, l, c, extra) => Object.assign({ time: t, open: o, high: h, low: l, close: c, session: 0 }, extra || {});

test("fold builds OHLC, sums volume, keeps the first session tag", () => {
  const bars = [bar(u("2025-03-04T21:55Z"), 1, 2, 0.5, 1.5, { volume: 1 }),
    bar(u("2025-03-04T22:00Z"), 1.5, 3, 1, 2, { volume: 2, session: 1 }),
    bar(u("2025-03-05T08:00Z"), 2, 2.5, 0.8, 1.2, { volume: 3, session: 2 })];
  const out = T.fold(bars, "D");
  assert.equal(out.length, 2);
  assert.deepEqual(out[1], { time: u("2025-03-04T22:00Z"), open: 1.5, high: 3, low: 0.8, close: 1.2, session: 1, volume: 5 });
  assert.notEqual(out[0], bars[0]);   // fresh objects: callers mutate the forming candle
});

test("aggregate passes M5 through and delegates folds", () => {
  const bars = [bar(0, 1, 1, 1, 1)];
  assert.equal(D.aggregate(bars, 300), bars);
  assert.equal(D.aggregate(bars, "D").length, 1);
});

test("Heikin Ashi seeds with (o+c)/2 and chains", () => {
  const ha = T.heikinAshi([bar(1, 1, 3, 0.5, 2), bar(2, 2, 4, 1.5, 3)]);
  assert.deepEqual([ha[0].open, ha[0].high, ha[0].low, ha[0].close], [1.5, 3, 0.5, 1.625]);
  assert.deepEqual([ha[1].open, ha[1].high, ha[1].low, ha[1].close], [1.5625, 4, 1.5, 2.625]);
});

test("Heikin Ashi uses only bars up to each point (no look-ahead)", () => {
  const bars = [bar(1, 1, 3, 0.5, 2), bar(2, 2, 4, 1.5, 3), bar(3, 3, 3.5, 2, 2.2)];
  const full = T.heikinAshi(bars);
  assert.equal(full.length, bars.length);
  assert.deepEqual(T.heikinAshi(bars.slice(0, 2)), full.slice(0, 2));
  assert.deepEqual(T.haStep(full[1], bars[2]), full[2]);
});
