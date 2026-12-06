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

test("foldLabel prints the FX day / month a D, W or M candle belongs to", () => {
  const ms = (s) => Date.parse(s);
  // MN Feb 2025 opens 2025-01-31 22:00 UTC (17:00 New York): it is February.
  assert.equal(T.foldLabel(ms("2025-01-31T22:00Z"), "M", "YYYY-MM-DD HH:mm"), "2025-02");
  assert.equal(T.foldLabel(ms("2025-01-31T22:00Z"), "M", "MM-DD"), "2025-02");
  assert.equal(T.foldLabel(ms("2025-01-31T22:00Z"), "M", "YYYY"), "2025");
  // D1 for Monday 2025-03-10 opens Sunday 21:00 UTC (EDT).
  assert.equal(T.foldLabel(ms("2025-03-09T21:00Z"), "D", "YYYY-MM-DD HH:mm"), "2025-03-10");
  assert.equal(T.foldLabel(ms("2025-03-09T21:00Z"), "D", "HH:mm"), "03-10");
  assert.equal(T.foldLabel(ms("2025-03-09T21:00Z"), "D", "MM-DD"), "03-10");
  assert.equal(T.foldLabel(ms("2025-03-09T21:00Z"), "D", "YYYY-MM"), "2025-03");
  // W1 is labelled with the Monday it trades from.
  assert.equal(T.foldLabel(ms("2025-03-02T22:00Z"), "W", "YYYY-MM-DD HH:mm"), "2025-03-03");
  // Intraday units are not handled here.
  assert.equal(T.foldLabel(ms("2025-03-02T22:00Z"), 300, "HH:mm"), null);
});

test("foldStep counts M5 bars to the next / previous candle's first bar", () => {
  const bars = [];
  for (let t = u("2025-03-05T00:00Z"); t < u("2025-03-12T00:00Z"); t += 3600) bars.push({ time: t });
  const at = (s) => bars.findIndex((b) => b.time === u(s));
  const c = at("2025-03-06T10:00Z");   // inside the Thursday 2025-03-06 FX day (opened 03-05 22:00 UTC)
  // Forward: the next D candle opens 2025-03-06 22:00 UTC (EST).
  assert.equal(c + T.foldStep(bars, c, "D", 1), at("2025-03-06T22:00Z"));
  // Back: the first bar of the previous D candle (opened 2025-03-04 22:00, first loaded bar 03-05 00:00).
  assert.equal(c - T.foldStep(bars, c, "D", -1), at("2025-03-05T00:00Z"));
  // From the first bar of a candle, back lands on the previous candle's first bar.
  const d0 = at("2025-03-06T22:00Z");
  assert.equal(d0 - T.foldStep(bars, d0, "D", -1), at("2025-03-05T22:00Z"));
  // W: the next week opens Sunday 2025-03-09 21:00 UTC (EDT).
  assert.equal(c + T.foldStep(bars, c, "W", 1), at("2025-03-09T21:00Z"));
  // No boundary in the loaded bars: -1 (the caller loads more first).
  assert.equal(T.foldStep(bars, c, "M", 1), -1);
  // No previous candle at all: 0.
  assert.equal(T.foldStep(bars, 3, "W", -1), 0);
});

test("display folds M1 bars after an M5 context, and keeps the context as it is below M5", () => {
  const bar = (t, p) => ({ time: t, open: p, high: p + 1, low: p - 1, close: p, session: 0, volume: 1 });
  const context = [bar(0, 10), bar(300, 11)];
  const bars = [bar(600, 12), bar(660, 13), bar(720, 14), bar(900, 15)];
  const m5 = T.display(context, bars, 300);
  assert.deepEqual(m5.map((b) => b.time), [0, 300, 600, 900]);
  assert.equal(m5[2].open, 12);
  assert.equal(m5[2].close, 14);
  assert.equal(m5[2].high, 15);
  assert.equal(m5[2].volume, 3);
  assert.deepEqual(T.display(context, bars, 120).map((b) => b.time), [0, 300, 600, 720, 840]);
  assert.deepEqual(T.display(context, bars, 60).map((b) => b.time), [0, 300, 600, 660, 720, 900]);
  const h1 = T.display(context, bars, 3600);
  assert.equal(h1.length, 1);
  assert.equal(h1[0].open, 10);
  assert.equal(h1[0].close, 15);
  assert.equal(T.display(context, bars, "D").length, 1);
});
