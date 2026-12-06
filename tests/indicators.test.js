// indicators.js against the research detectors (fixture written by ascm/scripts/replay_indicator_fixtures.py).
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../assets/js/data.js");
const I = require("../assets/js/indicators.js");
const FX = require("./fixtures/indicators.json");

const WINDOWS = FX.windows.map((w) => ({ name: w.name, bars: D.decodeMonth(w.chunk), want: w.expected }));
function near(a, b) { return a === b || (a != null && b != null && Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b))); }
function expand(runs, n) {
  const out = new Array(n).fill(null);
  runs.forEach((r, k) => { const end = k + 1 < runs.length ? runs[k + 1][0] : n; for (let i = r[0]; i < end; i++) out[i] = r[1]; });
  return out;
}

for (const w of WINDOWS) {
  test(w.name + ": session levels match sweep_fade at every bar close", () => {
    const days = I.sessionDays(w.bars), index = I.dayIndex(days);
    const want = {};
    for (const key of ["pdh", "pdl", "ah", "al", "midnight"]) want[key] = expand(w.want.levels[key], w.bars.length);
    for (let i = 0; i < w.bars.length; i++) {
      const got = I.levelsAtClose(days, index, w.bars, 300, i);
      for (const key in want) assert.equal(got[key], want[key][i], key + " at bar " + i);
    }
  });

  test(w.name + ": fair value gaps match the detectors, fills included", () => {
    assert.deepEqual(I.fvgs(w.bars), w.want.fvg);
  });

  for (const n of [1, 2]) {
    test(w.name + ": swings and breaks at strength " + n, () => {
      const s = I.structure(w.bars, n);
      assert.deepEqual(s.swings, w.want.swings[n]);
      const sorted = s.breaks.slice().sort((a, b) => a.idx - b.idx || a.swing - b.swing || (a.dir < b.dir ? -1 : 1));
      assert.deepEqual(sorted, w.want.breaks[n]);
    });
  }

  test(w.name + ": EMA and VWAP", () => {
    for (const n of [20, 50]) {
      const got = I.ema(w.bars, n), e = w.want.ema[n];
      e.idx.forEach((i, k) => assert.ok(near(got[i], e.val[k]), "EMA " + n + " at " + i));
      assert.equal(got.length, w.bars.length);
    }
    const v = I.vwap(w.bars);
    w.want.vwap.idx.forEach((i, k) => assert.ok(near(v[i], w.want.vwap.val[k]), "VWAP at " + i));
  });
}

test("nothing an indicator reports changes when later bars arrive", () => {
  const bars = WINDOWS[1].bars;
  const full = { f: I.fvgs(bars), s: I.structure(bars, 2), e: I.ema(bars, 20), v: I.vwap(bars) };
  const days = I.sessionDays(bars), index = I.dayIndex(days);
  for (const k of [50, 333, 900, 1444, 2000, bars.length - 2]) {
    const part = bars.slice(0, k + 1);
    assert.deepEqual(I.fvgs(part),
      full.f.filter((g) => g.idx + 1 <= k).map((g) => Object.assign({}, g, { filled: g.filled > k ? -1 : g.filled })));
    const s = I.structure(part, 2);
    assert.deepEqual(s.swings, full.s.swings.filter((x) => x.idx + 2 <= k));
    assert.deepEqual(s.breaks, full.s.breaks.filter((x) => x.idx <= k));
    assert.deepEqual(I.ema(part, 20), full.e.slice(0, k + 1));
    assert.deepEqual(I.vwap(part), full.v.slice(0, k + 1));
    const pd = I.sessionDays(part), pi = I.dayIndex(pd);
    // Bar k itself is left out: the day it closes into, and a 00:00 open, belong to bar k + 1.
    for (let i = Math.max(0, k - 400); i < k; i++) {
      assert.deepEqual(I.levelsAtClose(pd, pi, part, 300, i), I.levelsAtClose(days, index, bars, 300, i), "bar " + i + " of " + k);
    }
  }
});

test("overlays never reach past the last bar they were given, and their ids are unique", () => {
  const bars = WINDOWS[0].bars.slice(0, 1500), end = bars[bars.length - 1].time;
  assert.deepEqual(I.NAMES, ["asia", "pdhl", "midnight", "fvg", "structure", "ema", "vwap"]);
  for (const name of I.NAMES) {
    const list = I.run(name, bars, { strength: 2, length: 20 });
    assert.ok(list.length > 0, name);
    list.forEach((o) => {
      assert.equal(typeof o.id, "string");
      [o.from, o.to, o.time].forEach((t) => { if (t != null) assert.ok(t <= end, name); });
      if (o.from != null && o.to != null) assert.ok(o.from <= o.to, name);
      if (o.points) o.points.forEach((p) => assert.ok(p[0] <= end));
    });
    assert.equal(new Set(list.map((o) => o.id)).size, list.length, name + " ids are unique");
  }
  assert.throws(() => I.run("nope", bars), /unknown indicator/);
  assert.deepEqual(I.run("fvg", []), []);
});

test("prior-day levels are the previous trading day's extremes, drawn across the day", () => {
  const bars = WINDOWS[0].bars, days = I.sessionDays(bars);
  const list = I.run("pdhl", bars, { days: 2 });
  assert.equal(list.length, 4);
  const today = days[days.length - 1], yesterday = days[days.length - 2];
  const pdh = list.filter((o) => o.id === "pdh:" + today.d)[0];
  assert.equal(pdh.k, "level");
  assert.equal(pdh.text, "PDH");
  assert.equal(pdh.price, yesterday.high);
  assert.equal(pdh.from, bars[today.first].time);
  assert.equal(pdh.to, bars[today.last].time);
});

test("filled gaps are hidden unless asked for; an open gap runs to the last bar", () => {
  const bars = WINDOWS[0].bars, all = I.fvgs(bars), end = bars[bars.length - 1].time;
  const open = I.run("fvg", bars), every = I.run("fvg", bars, { showFilled: true });
  assert.equal(open.length, all.filter((g) => g.filled < 0).length);
  assert.equal(every.length, all.length);
  assert.ok(open.every((o) => o.k === "gap" && o.open && o.to === end && o.top > o.bottom));
  const closed = every.filter((o) => !o.open)[0], g = all.filter((x) => x.filled >= 0)[0];
  assert.equal(closed.to, bars[g.filled].time);
  assert.equal(closed.from, bars[g.idx - 1].time);
});

test("the Asia box covers 19:00-24:00 New York; its levels run on through the day", () => {
  const bars = WINDOWS[1].bars, days = I.sessionDays(bars), d = days[days.length - 2];
  const list = I.run("asia", bars, { days: 2 });
  const box = list.filter((o) => o.id === "asia:" + d.d)[0];
  assert.equal(box.k, "box");
  assert.equal(box.top, d.asiaHigh);
  assert.equal(box.bottom, d.asiaLow);
  assert.equal(box.from, bars[d.asiaFirst].time);
  const hi = list.filter((o) => o.id === "asiaH:" + d.d)[0];
  assert.equal(hi.price, d.asiaHigh);
  assert.equal(hi.from, bars[d.asiaLast].time);
  assert.equal(hi.to, bars[d.last].time);
});

test("the trading day rolls at 18:00 New York, in winter and in summer", () => {
  const at = (iso) => I.tradingDay(Date.parse(iso) / 1000);
  assert.equal(at("2025-01-07T22:59:00Z"), at("2025-01-07T15:00:00Z"));       // 17:59 EST
  assert.equal(at("2025-01-07T23:00:00Z"), at("2025-01-07T15:00:00Z") + 1);   // 18:00 EST
  assert.equal(at("2025-07-08T21:59:00Z"), at("2025-07-08T15:00:00Z"));       // 17:59 EDT
  assert.equal(at("2025-07-08T22:00:00Z"), at("2025-07-08T15:00:00Z") + 1);   // 18:00 EDT
});
