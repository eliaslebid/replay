const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../assets/js/chartkit.js");
const T = require("../assets/js/transform.js");

const u = (s) => Date.parse(s) / 1000;
const iso = (t) => new Date(t * 1000).toISOString().slice(0, 16);

test("UTC intraday keys are the bar times themselves", () => {
  const k = C.keys(300, "UTC");
  assert.equal(k.toKey(u("2025-03-03T16:35Z")), u("2025-03-03T16:35Z"));
  assert.equal(k.fromKey(u("2025-03-03T16:35Z")), u("2025-03-03T16:35Z"));
});

test("an intraday key is the wall clock of the display zone, on both sides of a clock change", () => {
  const ny = C.keys(300, "America/New_York"), prg = C.keys(3600, "Europe/Prague");
  assert.equal(iso(ny.toKey(u("2025-03-03T16:35Z"))), "2025-03-03T11:35");   // EST, UTC-5
  assert.equal(iso(ny.toKey(u("2025-03-10T16:35Z"))), "2025-03-10T12:35");   // EDT, UTC-4
  assert.equal(iso(prg.toKey(u("2025-03-03T16:00Z"))), "2025-03-03T17:00");  // CET
  assert.equal(iso(prg.toKey(u("2025-07-03T16:00Z"))), "2025-07-03T18:00");  // CEST
});

test("keys round-trip to the real time for every trading M5 bar of a year, in every offered zone", () => {
  for (const zone of ["UTC", "America/New_York", "Europe/London", "Europe/Prague"]) {
    const k = C.keys(300, zone);
    let prev = -Infinity;
    for (let t = u("2025-01-01T22:00Z"); t < u("2026-01-01T00:00Z"); t += 300) {
      const day = new Date(t * 1000).getUTCDay(), hour = new Date(t * 1000).getUTCHours();
      // FX is shut from Friday 22:00 UTC to Sunday 21:00 UTC at the widest: no bars there.
      if (day === 6 || (day === 5 && hour >= 22) || (day === 0 && hour < 21)) continue;
      const key = k.toKey(t);
      assert.equal(k.fromKey(key), t, zone + " " + iso(t));
      assert.ok(key > prev, zone + " keys ascend at " + iso(t));
      prev = key;
    }
  }
});

test("a D1 / W1 / MN candle is keyed by the UTC midnight of the FX day it trades", () => {
  const day = T.bucketStart(u("2025-03-04T10:00Z"), "D");    // opens Mon 3 Mar 17:00 New York
  assert.equal(iso(day), "2025-03-03T22:00");
  assert.equal(iso(C.keys("D", "UTC").toKey(day)), "2025-03-04T00:00");
  const week = T.bucketStart(u("2025-03-12T10:00Z"), "W");   // opens Sun 9 Mar 17:00 New York (EDT)
  assert.equal(iso(week), "2025-03-09T21:00");
  assert.equal(iso(C.keys("W", "UTC").toKey(week)), "2025-03-10T00:00");
  const month = T.bucketStart(u("2025-03-12T10:00Z"), "M");
  assert.equal(iso(month), "2025-02-28T22:00");
  assert.equal(iso(C.keys("M", "UTC").toKey(month)), "2025-03-01T00:00");
});

test("a time inside a D1 candle keeps its offset into the candle and round-trips, in winter and summer", () => {
  const k = C.keys("D", "America/New_York");   // the display zone does not move D1 candles
  for (const s of ["2025-01-15T09:35Z", "2025-07-15T09:35Z", "2025-03-10T20:55Z", "2025-11-03T03:00Z"]) {
    const t = u(s), b = T.bucketStart(t, "D"), key = k.toKey(t);
    assert.equal(key - k.toKey(b), t - b, s);
    assert.equal(k.fromKey(key), t, s);
  }
});

test("labels: month for MN, day for D1 and W1, date and time for intraday", () => {
  const key = u("2025-03-04T00:00Z");
  assert.equal(C.keyLabel(key, "M"), "2025-03");
  assert.equal(C.keyLabel(key, "D"), "2025-03-04");
  assert.equal(C.keyLabel(key, "W"), "2025-03-04");
  assert.equal(C.keyLabel(u("2025-03-03T11:35Z"), 300), "2025-03-03 11:35");
});

test("a two-point drawing maps to keyed points and back unchanged", () => {
  const k = C.keys(300, "America/New_York");
  const points = [{ timestamp: u("2025-03-03T15:00Z") * 1000, value: 1.04 }, { timestamp: u("2025-03-03T16:00Z") * 1000, value: 1.05 }];
  const shape = C.toShape("segment", points, k, 300);
  assert.equal(shape.style, null);
  assert.deepEqual(shape.points.map((p) => iso(p.time)), ["2025-03-03T10:00", "2025-03-03T11:00"]);
  assert.deepEqual(C.fromShape("segment", { points: shape.points, style: {} }, k), points);
});

test("a position is stored as entry, stop, target and drawn as entry, right edge and two offsets", () => {
  const k = C.keys(300, "UTC"), t0 = u("2025-03-03T15:00Z") * 1000, t1 = u("2025-03-03T17:00Z") * 1000;
  const long = [{ timestamp: t0, value: 1.05 }, { timestamp: t1, value: 1.048 }, { timestamp: t1, value: 1.054 }];
  const s = C.toShape("longPosition", long, k, 300);
  assert.deepEqual(s.points, [{ time: t0 / 1000, price: 1.05 }, { time: t1 / 1000, price: 1.05 }]);
  assert.ok(Math.abs(s.style.stopLevel - 0.002) < 1e-12 && Math.abs(s.style.profitLevel - 0.004) < 1e-12);
  const back = C.fromShape("longPosition", { points: s.points, style: s.style }, k);
  assert.deepEqual(back.map((p) => p.timestamp), [t0, t1, t1]);
  assert.ok(Math.abs(back[1].value - 1.048) < 1e-12 && Math.abs(back[2].value - 1.054) < 1e-12);

  // A short puts the stop above and the target below.
  const short = C.fromShape("shortPosition", { points: s.points, style: { stopLevel: 0.002, profitLevel: 0.004 } }, k);
  assert.ok(short[1].value > 1.05 && short[2].value < 1.05);

  // Three clicks of the old tool could leave both levels at the entry's time: the box still gets a width.
  const flat = C.toShape("longPosition", long.map((p) => ({ timestamp: t0, value: p.value })), k, 300);
  assert.equal(flat.points[1].time, t0 / 1000 + 20 * 300);
});

/* --- computed overlays (the indicator panel) ---------------------------------- */
const M5 = (from, n) => Array.from({ length: n }, (_, i) => u(from) + 300 * i);

test("a box spans its two times and two prices, drawn at the candles that hold them", () => {
  const k = C.keys(300, "UTC"), times = M5("2025-03-04T00:00Z", 24);
  const g = C.layoutComputed([{ k: "box", id: "asia:1", tag: "asia", from: u("2025-03-04T00:10Z"), to: u("2025-03-04T01:00Z"),
    top: 1.05, bottom: 1.04 }], k.toKey, times);
  assert.equal(g.rects.length, 1);
  const r = g.rects[0];
  assert.deepEqual([iso(r.from), iso(r.to), r.top, r.bottom, r.tone, r.text], ["2025-03-04T00:10", "2025-03-04T01:00", 1.05, 1.04, "asia", "Asia"]);
  // A gap given bottom-first still has its top above its bottom; a filled one is not open.
  const gap = C.layoutComputed([{ k: "gap", id: "g", dir: "bear", from: times[2], to: times[5], top: 1.01, bottom: 1.02, open: false }], k.toKey, times).rects[0];
  assert.deepEqual([gap.top, gap.bottom, gap.tone, gap.open], [1.02, 1.01, "down", false]);
});

test("a level is a horizontal segment with its label; a break is labelled on the side it broke", () => {
  const k = C.keys(300, "America/New_York"), times = M5("2025-03-04T00:00Z", 24).map(k.toKey);
  const g = C.layoutComputed([
    { k: "level", id: "pdh:1", text: "PDH", from: u("2025-03-04T00:00Z"), to: u("2025-03-04T01:55Z"), price: 1.0512 },
    { k: "break", id: "br:1", text: "MSS", dir: "bear", from: u("2025-03-04T00:20Z"), to: u("2025-03-04T00:45Z"), price: 1.04 },
  ], k.toKey, times);
  assert.deepEqual(g.segments.map((s) => [iso(s.from), iso(s.to), s.price, s.text, s.tone, s.place]), [
    ["2025-03-03T19:00", "2025-03-03T20:55", 1.0512, "PDH", "pdhl", "above"],
    ["2025-03-03T19:20", "2025-03-03T19:45", 1.04, "MSS", "down", "below"],
  ]);
});

test("an SMT level is a labelled segment: red above for a bearish divergence, green below for a bullish one", () => {
  const k = C.keys(900, "UTC"), times = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => u("2026-11-30T04:00Z") + i * 900);
  const g = C.layoutComputed([
    { k: "smt", id: "smt:1:high", text: "SMT", dir: "bear", price: 1.09248, from: times[3], to: times[6] },
    { k: "smt", id: "smt:2:low", text: "SMT", dir: "bull", price: 1.09, from: times[1] + 300, to: times[4] + 600 },
  ], k.toKey, times);
  assert.deepEqual(g.segments.map((s) => [s.from, s.to, s.price, s.text, s.tone, s.place, s.mid]), [
    [times[3], times[6], 1.09248, "SMT", "down", "above", true],
    [times[1], times[4], 1.09, "SMT", "up", "below", true],   // a time inside a candle is drawn at that candle
  ]);
});

test("a swing label sits above a high and below a low", () => {
  const k = C.keys(300, "UTC"), times = M5("2025-03-04T00:00Z", 10);
  const g = C.layoutComputed([
    { k: "swing", id: "a", side: "high", time: times[3], price: 1.06, text: "HH" },
    { k: "swing", id: "b", side: "low", time: times[6], price: 1.03, text: "HL" },
  ], k.toKey, times);
  assert.deepEqual(g.labels.map((l) => [l.time, l.price, l.text, l.place]), [[times[3], 1.06, "HH", "above"], [times[6], 1.03, "HL", "below"]]);
});

test("after a unit change the same specs are re-keyed to the candles of the new unit", () => {
  const bars = M5("2025-03-04T00:00Z", 24);   // 00:00-01:55 UTC: inside the D1 candle keyed 2025-03-04
  const specs = [{ k: "level", id: "l", text: "00:00", from: bars[5], to: bars[20], price: 1 },
    { k: "line", id: "ema", name: "EMA 20", points: bars.map((t, i) => [t, 1 + i / 1000]) }];
  const m5 = C.layoutComputed(specs, C.keys(300, "UTC").toKey, bars);
  assert.equal(m5.lines[0].points.length, 24);
  const h1Keys = C.keys(3600, "UTC"), h1 = C.layoutComputed(specs, h1Keys.toKey, [u("2025-03-04T00:00Z"), u("2025-03-04T01:00Z")]);
  assert.deepEqual([iso(h1.segments[0].from), iso(h1.segments[0].to)], ["2025-03-04T00:00", "2025-03-04T01:00"]);
  // One point per candle, the last value inside it: the EMA at the close of each hour.
  assert.deepEqual(h1.lines[0].points.map((p) => [iso(p.time), p.value]), [["2025-03-04T00:00", 1.011], ["2025-03-04T01:00", 1.023]]);
  const d = C.keys("D", "UTC"), day = d.toKey(T.bucketStart(bars[0], "D"));
  const d1 = C.layoutComputed(specs, d.toKey, [day]);
  assert.deepEqual([iso(d1.segments[0].from), iso(d1.segments[0].to)], ["2025-03-04T00:00", "2025-03-04T00:00"]);
  assert.equal(d1.lines[0].points.length, 1);
});

test("only the changeable look of a drawing is kept, and only well-formed values of it", () => {
  assert.deepEqual(C.cleanStyles({ color: "#f23645", width: 3, lineStyle: "dashed", backgroundColor: "rgba(41, 98, 255, .2)", transparency: 80 }),
    { color: "#f23645", width: 3, lineStyle: "dashed", backgroundColor: "rgba(41, 98, 255, .2)", transparency: 80 });
  assert.equal(C.cleanStyles(null), null);
  assert.equal(C.cleanStyles("red"), null);
  assert.equal(C.cleanStyles({}), null);
  // Wrong shapes and fields that are not the user's to set are dropped one by one.
  assert.deepEqual(C.cleanStyles({ color: "javascript:alert(1)", width: 99, lineStyle: "<img src=x>", transparency: -1, textColor: "#fff",
    stopLevel: 5, levels: [{ coeff: 1 }], fontFamily: "x" }), { textColor: "#fff" });
  assert.equal(C.cleanStyles({ color: "url(https://example.com/x.png)" }), null);
  assert.equal(C.cleanStyles(Object.create({ color: "#fff" })), null);   // inherited, not stored
});

test("placement data: the point-model version, a closed polyline, a bars pattern, a ghost feed", () => {
  assert.deepEqual(C.cleanExtras({ fmt: 2 }), { fmt: 2 });
  assert.deepEqual(C.cleanExtras({ closed: true, junk: "x", text: "<b>" }), { closed: true });
  assert.deepEqual(C.cleanExtras({ ghost: { seed: 7, amplitude: 0.4, more: 1 } }), { ghost: { seed: 7, amplitude: 0.4 } });
  assert.deepEqual(C.cleanExtras({ pattern: { base: 1.05, bars: [[1, 2, 0.5, 1.5], [1.5, 2, 1, 1.2]] } }),
    { pattern: { base: 1.05, bars: [[1, 2, 0.5, 1.5], [1.5, 2, 1, 1.2]] } });
  assert.equal(C.cleanExtras({ pattern: { base: 1.05, bars: [[1, 2, "x", 1.5]] } }), null);
  assert.equal(C.cleanExtras({ pattern: { base: "1", bars: [] } }), null);
  assert.equal(C.cleanExtras({ ghost: { seed: 7 } }), null);
  assert.equal(C.cleanExtras("Entry idea"), null);
  assert.equal(C.cleanExtras(null), null);
});

test("a stored drawing is mountable only with enough finite points for a known tool", () => {
  const p = (t, v) => ({ timestamp: t, value: v });
  assert.equal(C.mountable("segment", [p(1, 1), p(2, 2)]), true);
  assert.equal(C.mountable("segment", [p(1, 1)]), false);
  assert.equal(C.mountable("head-and-shoulders", Array.from({ length: 7 }, (_, i) => p(i, i))), true);
  assert.equal(C.mountable("head-and-shoulders", Array.from({ length: 6 }, (_, i) => p(i, i))), false);
  assert.equal(C.mountable("brush", Array.from({ length: 300 }, (_, i) => p(i, i))), true);
  assert.equal(C.mountable("segment", [p(1, 1), p("2", 2)]), false);
  assert.equal(C.mountable("segment", [p(1, 1), p(2, NaN)]), false);
  assert.equal(C.mountable("segment", [p(1, 1), null]), false);
  assert.equal(C.mountable("<img src=x>", [p(1, 1), p(2, 2)]), false);
  assert.equal(C.mountable("segment", "not an array"), false);
  assert.equal(C.mountable("brush", Array.from({ length: 20001 }, (_, i) => p(i, i))), false);
});

test("a candle style is the default wherever a stored field is missing or malformed", () => {
  assert.deepEqual(C.cleanCandles(null), C.CANDLES);
  assert.deepEqual(C.cleanCandles("x"), C.CANDLES);
  const mine = { body: { on: false, up: "#26a69a", down: "#111111" }, border: { on: true, up: "#26a69a", down: "#111111" },
    wick: { on: false, up: "#ffffff", down: "#000000" }, prevClose: true };
  assert.deepEqual(C.cleanCandles(mine), mine);
  // One bad field does not cost the others.
  const mixed = C.cleanCandles({ body: { on: "yes", up: "red", down: "#ABCDEF" }, border: "x", wick: { up: "javascript:alert(1)" }, prevClose: "true" });
  assert.deepEqual(mixed.body, { on: true, up: C.CANDLES.body.up, down: "#ABCDEF" });
  assert.deepEqual(mixed.border, C.CANDLES.border);
  assert.deepEqual(mixed.wick, C.CANDLES.wick);
  assert.equal(mixed.prevClose, false);
  // The default is never handed out by reference.
  C.cleanCandles(null).body.up = "#000000";
  assert.equal(C.CANDLES.body.up, "#4cc286");
});

test("rising is the bar's own open, or the previous close when the style says so", () => {
  const prev = { open: 1.1, close: 1.2 }, gapDownUp = { open: 1.0, close: 1.1 };   // closes above its open, below the previous close
  assert.equal(C.rising({ prevClose: false }, gapDownUp, prev), true);
  assert.equal(C.rising({ prevClose: true }, gapDownUp, prev), false);
  assert.equal(C.rising({ prevClose: true }, gapDownUp, undefined), true);          // the first bar has no previous close
  assert.equal(C.rising({ prevClose: true }, { open: 1.3, close: 1.2 }, prev), true);  // equal to the previous close counts as rising
});

test("swing labels and levels carry a term tone through the layout", () => {
  const times = [100, 200, 300];
  const g = C.layoutComputed([
    { k: "swing", id: "a", side: "high", time: 200, price: 1.2, text: "ITH", tone: "term" },
    { k: "swing", id: "b", side: "low", time: 300, price: 1.1, text: "LL" },
    { k: "level", id: "c", text: "LTH", tone: "termLong", from: 100, to: 300, price: 1.3 },
    { k: "level", id: "d", text: "PDH", from: 100, to: 300, price: 1.4 },
  ], (t) => t, times);
  assert.deepEqual(g.labels.map((l) => l.tone), ["term", null]);
  assert.deepEqual(g.segments.map((s) => s.tone), ["termLong", "pdhl"]);
});
