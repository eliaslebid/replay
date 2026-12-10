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

/* --- swing terms (detection.terms) ---------------------------------------------------- */
const T = require("../assets/js/transform.js");
function rowsOf(block, kind) { const keys = FX.termKeys[kind]; return block[kind].map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i]]))); }
function folded(bars, unit) { return T.fold(bars, unit === "3600" ? 3600 : unit).map((b) => ({ time: b.time, high: b.high, low: b.low })); }

for (const w of WINDOWS) {
  test(w.name + ": the anchor candles fold as detection.terms folds them", () => {
    for (const unit of ["D", "3600"]) {
      assert.deepEqual(folded(w.bars, unit).map((b) => [b.time, b.high, b.low]), w.want.anchors[unit], unit);
    }
  });

  test(w.name + ": swing terms match detection.terms", () => {
    for (const key of Object.keys(w.want.terms)) {
      const [n, unit, from] = key.split(":");
      const start = from ? +from.slice(4) : 0;
      const got = I.terms(w.bars.slice(start), { strength: +n, anchorBars: unit === "none" ? null : folded(w.bars, unit) });
      assert.deepEqual(got.swings.filter((s) => s.term !== "short"), rowsOf(w.want.terms[key], "swings"), key);
      assert.deepEqual(got.breaks, rowsOf(w.want.terms[key], "breaks"), key + " breaks");
    }
  });
}

test("swing terms: a label never changes once it is known", () => {
  const bars = WINDOWS[0].bars;
  for (const [n, unit] of [[1, "3600"], [2, "D"]]) {
    const full = I.terms(bars, { strength: n, anchorBars: folded(bars, unit) });
    for (const k of [120, 700, 1333, 2100, bars.length - 2]) {
      const part = bars.slice(0, k + 1);
      const got = I.terms(part, { strength: n, anchorBars: folded(part, unit) });
      const want = full.swings.filter((s) => s.term !== "short" && s.confirm <= k).map((s) => {
        if (s.nextAt === null || s.nextAt <= k) return s;
        const drop = { both: "rebalance", nested: null };
        const fix = (r) => (r in drop ? drop[r] : r);
        return Object.assign({}, s, { nextAt: null, weakRight: null, reason: fix(s.reason), ithReason: fix(s.ithReason) });
      });
      assert.deepEqual(got.swings.filter((s) => s.term !== "short"), want, n + ":" + unit + " at " + k);
      assert.deepEqual(got.breaks, full.breaks.filter((b) => b.idx <= k));
    }
  }
});

test("the structure overlay draws terms as marks: a swing that knows when it was taken, a tick where, a tag while it stands; no lines", () => {
  const bars = WINDOWS[0].bars.slice(0, 1500), end = bars[bars.length - 1].time;
  const anchorBars = folded(bars, "3600");
  const plain = I.run("structure", bars, { strength: 1 });
  const list = I.run("structure", bars, { strength: 1, terms: true, anchorBars });
  const ids = list.map((o) => o.id);
  assert.equal(new Set(ids).size, ids.length);
  list.forEach((o) => [o.from, o.to, o.time, o.taken].forEach((t) => { if (t != null) assert.ok(t <= end); }));
  const labels = list.filter((o) => o.k === "swing");
  assert.equal(labels.length, plain.filter((o) => o.k === "swing").length);
  // A term swing: its code (never a "w": weak is a field), the term, and the tone of the term alone.
  const marks = labels.filter((o) => o.term);
  assert.ok(marks.length > 0);
  marks.forEach((o) => {
    assert.match(o.text, /^(IT|LT)[HL]( · (HH|HL|LH|LL))?$/);
    assert.equal(o.text.slice(0, 2), o.term === "long" ? "LT" : "IT");
    assert.equal(o.tone, o.term === "long" ? "termLong" : "term");
    assert.equal(typeof o.weak, "boolean");
  });
  assert.ok(marks.some((o) => o.weak) && marks.some((o) => !o.weak));
  assert.ok(marks.some((o) => / · (HH|LH)$/.test(o.text)));
  assert.ok(labels.filter((o) => !o.term).every((o) => o.tone == null && o.taken == null));
  assert.ok(list.some((o) => o.k === "break" && /^(BOS|MSS) · (IT|LT)[HL]$/.test(o.text)));
  // No term draws a line: neither to the candle that took it nor to the last one.
  assert.ok(!list.some((o) => (o.k === "level" || o.k === "break") && /^(tl|tb):/.test(o.id)));
  assert.ok(!list.some((o) => /\u2715/.test(o.text || "")));
  // Taken: the swing carries the time, and a tick is drawn there unless a BOS / MSS already ends on it.
  const of = (o) => marks.find((m) => m.time === o.from && m.side === o.side);
  const taken = list.filter((o) => o.k === "termtaken");
  assert.ok(taken.length > 0);
  taken.forEach((o) => {
    assert.match(o.text, /^(IT|LT)[HL]$/);
    assert.ok(o.from < o.to && /^term(Long)?$/.test(o.tone));
    assert.equal(of(o).taken, o.to);
    assert.equal(of(o).price, o.price);
  });
  assert.ok(marks.some((m) => m.taken != null && !taken.some((o) => of(o) === m)));
  // Standing: every LTH / LTL and the last six ITHs and ITLs, each from a swing nothing has taken.
  const levels = list.filter((o) => o.k === "termlevel");
  assert.ok(levels.length > 0);
  levels.forEach((o) => {
    assert.match(o.text, /^(IT|LT)[HL]$/);
    assert.equal(o.to, end);
    assert.equal(of(o).taken, undefined);
    assert.equal(of(o).weak, o.weak);
    assert.equal(of(o).tone, o.tone);
  });
  for (const side of ["H", "L"]) assert.ok(levels.filter((o) => o.text === "IT" + side).length <= 6);
  assert.deepEqual(plain, I.run("structure", bars, { strength: 1, terms: false, anchorBars }));
  // Without the swings indicator: the term swings only, no HH / LH, no BOS / MSS, every taken level its own tick.
  const only = I.run("structure", bars, { strength: 1, terms: true, anchorBars, termsOnly: true });
  assert.ok(only.every((o) => !/HH|HL|LH|LL|BOS|MSS/.test(o.text || "")));
  const alone = only.filter((o) => o.k === "swing");
  assert.equal(alone.length, marks.length);
  assert.ok(alone.every((o) => o.term));
  assert.equal(only.filter((o) => o.k === "termtaken").length, alone.filter((o) => o.taken != null).length);
  assert.deepEqual(only.filter((o) => o.k === "termlevel"), levels);
});
