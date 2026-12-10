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

test("the SMT specs of a held level: where its label sits, the gap as a mid-to-mid rect, the live line with its end, the links", () => {
  const k = C.keys(900, "UTC"), times = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => u("2026-11-30T04:00Z") + i * 900);
  const g = C.layoutComputed([
    { k: "smtgap", id: "a:gap", dir: "bear", from: times[1], to: times[4], top: 104.065, bottom: 104.039, faded: false },
    { k: "smt", id: "a", dir: "bear", price: 104.039, from: times[1], to: times[4], text: "low not taken \u00b7 missed by 0.026", clock: null, place: "below", faded: false },
    { k: "smtlive", id: "a:live", dir: "bear", price: 104.039, from: times[4], to: times[7] + 60, cap: "ring", faded: false },
    { k: "smtlink", id: "a:link", dir: "bear", time: times[4] + 300, faded: false },
  ], k.toKey, times, 900, (key) => "at " + key);
  assert.deepEqual(g.rects, [{ id: "a:gap", from: times[1], to: times[4], top: 104.065, bottom: 104.039, tone: "down", open: true, text: "", mid: true, faded: false }]);
  assert.deepEqual(g.segments, [
    { id: "a", from: times[1], to: times[4], price: 104.039, text: "low not taken \u00b7 missed by 0.026", tone: "down", place: "below", mid: true, faded: false },
    { id: "a:live", from: times[4], to: times[7], price: 104.039, text: "", tone: "down", place: "above", mid: true, dash: true, cap: "ring", faded: false },
  ]);
  assert.deepEqual(g.links, [{ id: "a:link", time: times[4], tone: "down", faded: false }]);
});

test("an SMT level that was taken names the time in the chart's zone, and is faded", () => {
  const times = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => u("2026-11-30T12:00Z") + i * 900);
  const spec = [{ k: "smt", id: "a", dir: "bull", price: 104.275, from: times[0], to: times[3], text: "high taken", clock: times[4], place: "above", faded: true }];
  const hhmm = (key, withDay) => C.keyLabel(key, 900).slice(withDay ? 5 : 11);
  const utc = C.layoutComputed(spec, C.keys(900, "UTC").toKey, times, 900, hhmm);
  assert.deepEqual([utc.segments[0].text, utc.segments[0].faded, utc.segments[0].tone], ["high taken 13:00", true, "up"]);
  const ny = C.keys(900, "America/New_York"), nyTimes = times.map(ny.toKey);
  assert.equal(C.layoutComputed(spec, ny.toKey, nyTimes, 900, hhmm).segments[0].text, "high taken 08:00");
  // A take on a later day than the mark says which day.
  const next = [Object.assign({}, spec[0], { clock: times[4] + 86400 })];
  assert.equal(C.layoutComputed(next, C.keys(900, "UTC").toKey, times, 900, hhmm).segments[0].text, "high taken 12-01 13:00");
  // Without a way to write the time the label goes without it.
  assert.equal(C.layoutComputed(spec, C.keys(900, "UTC").toKey, times).segments[0].text, "high taken");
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

/* --- the TradingView overlays: positions may lie past the last candle ------------- */
const TV_TIMES = [100, 200, 300, 400], id = (t) => t;

test("a tv box snaps each end to the candle at or after it, and runs past the last candle by whole candles", () => {
  const box = (from, to) => ({ k: "tvbox", id: "b", from, to, top: 1, bottom: 2, fill: "rgba(1,2,3,0.5)", stroke: "rgba(4,5,6,1)", width: 2, dash: "dotted" });
  const g = C.layoutComputed([box(150, 300), box(150, 650), box(150, 401), box(50, 100)], id, TV_TIMES, 100);
  assert.equal(g.tv.boxes.length, 4);
  assert.deepEqual(g.tv.boxes[0], { id: "b", from: { key: 200, ahead: 0 }, to: { key: 300, ahead: 0 }, top: 2, bottom: 1,
    fill: "rgba(1,2,3,0.5)", stroke: "rgba(4,5,6,1)", width: 2, dash: "dotted" });
  assert.deepEqual(g.tv.boxes[1].to, { key: 400, ahead: 3 });   // 2.5 candles rounds to 3
  assert.deepEqual(g.tv.boxes[2].to, { key: 400, ahead: 1 });   // any time past the last candle is at least one ahead
  assert.deepEqual(g.tv.boxes[3].from, { key: 100, ahead: 0 }); // before the first candle: the first
  assert.deepEqual(g.tv.boxes[3].to, { key: 100, ahead: 0 });
});

test("tv lines and texts are placed by the same rule; a tv mark goes on the candle at or before its time", () => {
  const g = C.layoutComputed([
    { k: "tvline", id: "l", from: 250, to: 500, price: 1.5, color: "rgba(0,0,0,1)", width: 3, dash: "dashed" },
    { k: "tvtext", id: "t", time: 250, price: 1.6, text: "DO", color: "rgba(9,9,9,1)", size: 14 },
    { k: "tvtext", id: "t2", time: 500, price: 1.6, text: "PDH", color: "rgba(9,9,9,1)", size: 10 },
    { k: "tvmark", id: "m", time: 250, price: 1.7, side: "above", shape: "triangledown", color: "rgba(255,255,255,0.75)" },
  ], id, TV_TIMES, 100);
  assert.deepEqual(g.tv.lines, [{ id: "l", from: { key: 300, ahead: 0 }, to: { key: 400, ahead: 1 }, price: 1.5, color: "rgba(0,0,0,1)", width: 3, dash: "dashed" }]);
  assert.deepEqual(g.tv.texts, [
    { id: "t", time: { key: 300, ahead: 0 }, price: 1.6, text: "DO", color: "rgba(9,9,9,1)", size: 14 },
    { id: "t2", time: { key: 400, ahead: 1 }, price: 1.6, text: "PDH", color: "rgba(9,9,9,1)", size: 10 },
  ]);
  assert.deepEqual(g.tv.marks, [{ id: "m", time: { key: 200, ahead: 0 }, price: 1.7, side: "above", shape: "triangledown", color: "rgba(255,255,255,0.75)" }]);
});

test("without a step, one candle is the distance of the last two keys", () => {
  const g = C.layoutComputed([{ k: "tvline", id: "l", from: 100, to: 700, price: 1, color: "red", width: 1, dash: "solid" }], id, TV_TIMES);
  assert.deepEqual(g.tv.lines[0].to, { key: 400, ahead: 3 });
  const one = C.layoutComputed([{ k: "tvline", id: "l", from: 100, to: 103, price: 1, color: "red", width: 1, dash: "solid" }], id, [100]);
  assert.deepEqual(one.tv.lines[0].to, { key: 100, ahead: 3 });   // a single candle: a step of 1
});

test("tv specs leave the old kinds as they were, and a call without them has four empty tv lists", () => {
  const k = C.keys(300, "UTC"), times = M5("2025-03-04T00:00Z", 10);
  const old = [
    { k: "box", id: "asia:1", tag: "asia", from: times[1], to: times[4], top: 1.05, bottom: 1.04 },
    { k: "level", id: "pdh:1", text: "PDH", from: times[0], to: times[9], price: 1.0512 },
    { k: "swing", id: "a", side: "high", time: times[3], price: 1.06, text: "HH" },
    { k: "line", id: "ema", name: "EMA 20", points: times.map((t, i) => [t, 1 + i / 1000]) },
  ];
  const alone = C.layoutComputed(old, k.toKey, times);
  assert.deepEqual(alone.tv, { boxes: [], lines: [], texts: [], marks: [] });
  const mixed = C.layoutComputed(old.concat([{ k: "tvbox", id: "x", from: times[2], to: times[9] + 900, top: 1, bottom: 0, fill: "red", stroke: "red", width: 1, dash: "solid" }]),
    k.toKey, times, 300);
  for (const f of ["rects", "segments", "labels", "lines"]) assert.deepEqual(mixed[f], alone[f]);
  assert.equal(mixed.tv.boxes.length, 1);
  assert.deepEqual(C.layoutComputed([], null, []).tv, { boxes: [], lines: [], texts: [], marks: [] });
});

/* --- the watermark's tables ------------------------------------------------------- */
const tenPerChar = (text) => 10 * text.length;
const cell = (o) => Object.assign({ text: "AB", color: "rgba(0,0,0,1)", size: 20, align: "center", bg: "rgba(0,0,0,0)", widthPct: 0, heightPct: 0 }, o);

test("a table fits its text, sits 9 px from the edges it is anchored to, and is centred otherwise", () => {
  const top = C.tableLayout({ pos: "top_center", cells: [cell({})] }, 800, 400, tenPerChar);
  assert.deepEqual([top.x, top.y, top.w, top.h], [386, 9, 28, 29]);
  assert.deepEqual(top.cells[0], { x: 386, y: 9, w: 28, h: 29, tx: 400, ty: 23.5, align: "center", text: "AB", color: "rgba(0,0,0,1)", size: 20, bg: "rgba(0,0,0,0)" });
  const br = C.tableLayout({ pos: "bottom_right", cells: [cell({})] }, 800, 400, tenPerChar);
  assert.deepEqual([br.x, br.y], [800 - 9 - 28, 400 - 9 - 29]);
  const ml = C.tableLayout({ pos: "middle_left", cells: [cell({})] }, 800, 400, tenPerChar);
  assert.deepEqual([ml.x, ml.y], [9, (400 - 29) / 2]);
});

test("stacked cells share the widest width, align their text, and may take a share of the pane", () => {
  const t = C.tableLayout({ pos: "top_left", cells: [cell({ text: "ABCD", align: "right" }), cell({ text: "A", size: 10, align: "left" })] }, 800, 400, tenPerChar);
  assert.equal(t.w, 48);
  assert.equal(t.h, 29 + 19);
  assert.deepEqual(t.cells.map((c) => [c.x, c.y, c.w, c.h, c.tx, c.ty]), [[9, 9, 48, 29, 9 + 48 - 4, 23.5], [9, 38, 48, 19, 13, 47.5]]);
  const pct = C.tableLayout({ pos: "top_left", cells: [cell({ widthPct: 50, heightPct: 10 })] }, 800, 400, tenPerChar);
  assert.deepEqual([pct.w, pct.h, pct.cells[0].w, pct.cells[0].h], [400, 40, 400, 40]);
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

test("offPane: a tv shape is culled only when its whole x extent is outside the pane", () => {
  const W = 800;
  assert.equal(C.offPane(-300, -10, W, 0), true);      // entirely left
  assert.equal(C.offPane(810, 1200, W, 0), true);      // entirely right
  assert.equal(C.offPane(-300, 5, W, 0), false);       // reaches into the pane
  assert.equal(C.offPane(-50, 900, W, 0), false);      // spans the pane
  assert.equal(C.offPane(795, 2000, W, 0), false);
  assert.equal(C.offPane(1200, 810, W, 0), true);      // either order
  // a point (mark, text) with a margin: kept while it could still reach the edge
  assert.equal(C.offPane(-8, -8, W, 12), false);
  assert.equal(C.offPane(-20, -20, W, 12), true);
  assert.equal(C.offPane(W + 8, W + 8, W, 12), false);
  assert.equal(C.offPane(W + 20, W + 20, W, 12), true);
});

test("a term swing, its taken tick and its standing level are laid out as terms, never as a label or a line", () => {
  const times = [100, 200, 300, 400];
  const g = C.layoutComputed([
    { k: "swing", id: "sw:200:high", side: "high", time: 200, price: 1.2, text: "ITH · HH", tone: "term", term: "intermediate", weak: false, taken: 400 },
    { k: "swing", id: "sw:300:low", side: "low", time: 300, price: 1.1, text: "LL" },
    { k: "swing", id: "sw:110:high", side: "high", time: 110, price: 1.3, text: "LTH", tone: "termLong", term: "long", weak: true },
    { k: "termtaken", id: "tb:200:high", side: "high", text: "ITH", tone: "term", price: 1.2, from: 200, to: 400 },
    { k: "termlevel", id: "tl:110:high", side: "high", text: "LTH", tone: "termLong", weak: true, from: 110, to: 400, price: 1.3 },
    { k: "level", id: "d", text: "PDH", from: 100, to: 300, price: 1.4 },
  ], (t) => t, times);
  assert.deepEqual(g.labels.map((l) => [l.text, l.tone]), [["LL", null]]);
  assert.deepEqual(g.segments.map((s) => [s.id, s.tone]), [["d", "pdhl"]]);
  // `ref` names the level (its candle and side): the mark, the tick and the tag of one level share it.
  assert.deepEqual(g.terms.marks, [
    { id: "sw:200:high", ref: "200:high", time: 200, price: 1.2, side: "high", text: "ITH · HH", tone: "term", long: false, weak: false, taken: 400 },
    { id: "sw:110:high", ref: "100:high", time: 100, price: 1.3, side: "high", text: "LTH", tone: "termLong", long: true, weak: true, taken: null },
  ]);
  assert.deepEqual(g.terms.ticks, [{ id: "tb:200:high", ref: "200:high", from: 200, time: 400, price: 1.2, side: "high", tone: "term" }]);
  assert.deepEqual(g.terms.tags, [{ id: "tl:110:high", ref: "100:high", from: 100, price: 1.3, text: "LTH", tone: "termLong", weak: true }]);
  assert.deepEqual(C.layoutComputed([], null, []).terms, { marks: [], ticks: [], tags: [] });
});

test("a term mark is the fractal's triangle: the same place and size, larger for a long term, its code past the base", () => {
  // The fractals indicator (paintTv): 5 px beyond the price, as wide as a candle between 5 and 12 px, 0.75 as high.
  assert.deepEqual(C.termGeo(100, "high", 8, false), { w: 8, tip: 95, base: 89, textY: 85 });
  assert.deepEqual(C.termGeo(100, "low", 8, false), { w: 8, tip: 105, base: 111, textY: 123 });
  assert.equal(C.termGeo(100, "high", 40, false).w, 12);
  assert.equal(C.termGeo(100, "high", 2, false).w, 5);
  const it = C.termGeo(100, "low", 10, false), lt = C.termGeo(100, "low", 10, true);
  assert.ok(lt.w > it.w && lt.base > it.base && lt.tip === it.tip && lt.textY > it.textY);
});

test("the pointer is on a term level when it is inside one of its painted boxes", () => {
  const boxes = [{ ref: "a", l: 10, r: 30, t: 5, b: 25 }, { ref: "b", l: 25, r: 60, t: 40, b: 50 }];
  assert.equal(C.termHit(boxes, 20, 10), "a");
  assert.equal(C.termHit(boxes, 30, 25), "a");     // the edge counts
  assert.equal(C.termHit(boxes, 40, 45), "b");
  assert.equal(C.termHit(boxes, 40, 30), null);
  assert.equal(C.termHit([], 1, 1), null);
});

test("price-scale tags closer than a tag's height are pushed apart downwards, each kept at its place in the list", () => {
  assert.deepEqual(C.spreadTags([100, 300, 200], 18), [100, 300, 200]);   // far enough apart: left where they are
  assert.deepEqual(C.spreadTags([100, 105, 300], 18), [100, 118, 300]);
  assert.deepEqual(C.spreadTags([105, 100, 110], 18), [118, 100, 136]);   // spread by height on the scale, answered in the order given
  assert.deepEqual(C.spreadTags([50, 50], 18), [50, 68]);
  assert.deepEqual(C.spreadTags([], 18), []);
});
