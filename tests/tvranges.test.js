const test = require("node:test");
const assert = require("node:assert/strict");
const R = require("../assets/js/tvranges.js");
const S = require("../assets/js/tvschema.js");

const u = (s) => Date.parse(s) / 1000;
const PIP = 0.0001, B = 1.08;
const vals = (over) => Object.assign(S.defaults("ranges"), over || {});
const ctx = (candles, over) => Object.assign(
  { candles, base: candles, tfSec: 300, intraday: true, symbol: "EURUSD", mintick: 0.00001, forex: true }, over || {});

// Flat M5 candles over [from, to); f(t) may return { open, high, low, close } for a bar.
function bars(from, to, f, step) {
  const out = [];
  for (let t = u(from); t < u(to); t += step || 300) {
    out.push(Object.assign({ time: t, open: B, high: B, low: B, close: B }, f ? f(t) : {}));
  }
  return out;
}
const boxes = (out) => out.filter((s) => s.k === "tvbox");
const titles = (out) => out.filter((s) => s.k === "tvtext" && / \(/.test(s.text)).map((s) => s.text);
const box = (out, label) => {
  const t = out.find((s) => s.k === "tvtext" && s.text.startsWith(label + " ("));
  return t && boxes(out).find((b) => b.from < t.time && b.to > t.time);
};
const near = (a, b) => Math.abs(a - b) < 1e-9;

// Thursday 3 December 2026 evening: CBDR 21:00-01:00 UTC, Asia 01:00-05:00, Flout 21:00-05:00.
const THU = bars("2026-12-03T21:00Z", "2026-12-04T06:00Z");

test("windows of Thursday 3 December's evening in UTC; defaults draw Asia and CBDR only", () => {
  const out = R.run(ctx(THU), vals());
  assert.equal(boxes(out).length, 2);
  const cb = box(out, "CBDR"), as = box(out, "Asia");
  assert.deepEqual([cb.from, cb.to], [u("2026-12-03T21:00Z"), u("2026-12-04T01:00Z")]);
  assert.deepEqual([as.from, as.to], [u("2026-12-04T01:00Z"), u("2026-12-04T05:00Z")]);
  const fl = box(R.run(ctx(THU), vals({ in_37: true })), "Flout");
  assert.deepEqual([fl.from, fl.to], [u("2026-12-03T21:00Z"), u("2026-12-04T05:00Z")]);
});

test("windows follow New York's clock: one hour earlier in UTC before 1 November", () => {
  const out = R.run(ctx(bars("2026-10-29T20:00Z", "2026-10-30T05:00Z")), vals());
  const cb = box(out, "CBDR");
  assert.deepEqual([cb.from, cb.to], [u("2026-10-29T20:00Z"), u("2026-10-30T00:00Z")]);
});

test("pips: forex in tenths of a tick with at most one decimal, others in ticks", () => {
  const fx = { mintick: 0.00001, forex: true };
  assert.equal(R.pips(1.08174, 1.08040, fx), 13.4);
  assert.equal(R.pips(150.278, 150.000, { mintick: 0.001, forex: true }), 27.8);
  assert.equal(R.pips(2625.105, 2600.000, { mintick: 0.001, forex: false }), 25105);
  assert.equal(R.pips(1.08170, 1.08040, fx), 13);
  assert.equal(String(R.pips(1.08170, 1.08040, fx)), "13");
});

// Thursday's evening with Asia's candles spanning 1.08040 / 1.08174.
const asiaAt = (hi, lo) => bars("2026-12-03T21:00Z", "2026-12-04T06:00Z", (t) =>
  t >= u("2026-12-04T01:00Z") && t < u("2026-12-04T05:00Z") ? { open: lo, high: hi, low: lo, close: hi } : { open: lo, high: lo, low: lo, close: lo });
const asiaOnly = (over) => vals(Object.assign({ in_19: false }, over));
const devs = (out) => out.filter((s) => s.k === "tvline" && s.id.indexOf(":dev:") >= 0);

test("titles carry the range in pips", () => {
  const out = R.run(ctx(asiaAt(1.08174, 1.08040)), vals({ in_37: true }));
  assert.deepEqual(titles(out).sort(), ["Asia (13.4)", "CBDR (0)", "Flout (13.4)"]);
  const t = out.find((s) => s.text === "Asia (13.4)");
  assert.equal(t.time, (u("2026-12-04T01:00Z") + u("2026-12-04T05:00Z")) / 2);
  assert.equal(t.price, 1.08174);
  assert.equal(t.color, vals().in_4);
  assert.equal(t.size, 14);
});

test("Level 1 draws the 0.5 and 1.0 deviations each side, labelled at the end", () => {
  const v = asiaOnly({ in_12: 1, in_14: "rgba(1,2,3,1)", in_15: "Dashed", in_17: "rgba(4,5,6,1)", in_18: "Solid" });
  const out = R.run(ctx(asiaAt(1.08174, 1.08040)), v);
  const start = u("2026-12-04T01:00Z"), end = u("2026-12-04T05:00Z");
  const want = [[1.08241, "rgba(1,2,3,1)", "dashed", "0.5"], [1.07973, "rgba(1,2,3,1)", "dashed", "-0.5"],
    [1.08308, "rgba(4,5,6,1)", "solid", "1"], [1.07906, "rgba(4,5,6,1)", "solid", "-1"]];
  const ls = devs(out);
  assert.equal(ls.length, 4);
  for (const [price, color, dash, text] of want) {
    const l = ls.find((x) => near(x.price, price));
    assert.ok(l, "line at " + price);
    assert.deepEqual({ from: l.from, to: l.to, color: l.color, width: l.width, dash: l.dash },
      { from: start, to: end, color, width: 1, dash });
    const tx = out.find((s) => s.k === "tvtext" && s.text === text);
    assert.ok(tx, "text " + text);
    assert.equal(tx.time, end);
    assert.ok(near(tx.price, price));
    assert.equal(tx.color, color);
    assert.equal(tx.size, 14);
  }
});

test("Level 4 (default) draws 16 deviation lines up to 4 and -4", () => {
  const out = R.run(ctx(asiaAt(1.08174, 1.08040)), asiaOnly());
  assert.equal(devs(out).length, 16);
  const texts = out.filter((s) => s.k === "tvtext").map((s) => s.text);
  for (const t of ["3.5", "-3.5", "4", "-4"]) assert.ok(texts.includes(t), t);
  assert.ok(devs(out).some((l) => near(l.price, 1.08174 + 4 * 0.00134)));
  assert.ok(devs(out).some((l) => near(l.price, 1.08040 - 3.5 * 0.00134)));
});

test("0.5 Deviations off leaves whole levels; Level 0 leaves none", () => {
  const whole = R.run(ctx(asiaAt(1.08174, 1.08040)), asiaOnly({ in_13: false }));
  assert.equal(devs(whole).length, 8);
  assert.ok(!whole.some((s) => s.k === "tvtext" && s.text === "0.5"));
  assert.equal(devs(R.run(ctx(asiaAt(1.08174, 1.08040)), asiaOnly({ in_12: 0 }))).length, 0);
});

test("Bodies use open and close; Wicks use highs and lows", () => {
  const cs = bars("2026-12-03T21:00Z", "2026-12-04T06:00Z", (t) =>
    t === u("2026-12-04T02:00Z") ? { open: 1.0810, high: 1.0830, low: 1.0790, close: 1.0820 } : {});
  const wick = box(R.run(ctx(cs), asiaOnly()), "Asia");
  assert.deepEqual([wick.top, wick.bottom], [1.0830, 1.0790]);
  const body = box(R.run(ctx(cs), asiaOnly({ in_3: "Bodies" })), "Asia");
  assert.deepEqual([body.top, body.bottom], [1.0820, B]);
});

test("modes: Border is the box, Highs & Lows two lines, All both, styled from the group", () => {
  const cs = asiaAt(1.08174, 1.08040);
  const v = (mode) => vals({ in_19: false, in_12: 0, in_2: mode, in_5: "rgba(9,9,9,0.1)", in_6: "rgba(8,8,8,1)", in_7: 2,
    in_8: "Dashed", in_9: "rgba(7,7,7,1)", in_10: 3, in_11: "Dotted" });
  const border = R.run(ctx(cs), v("Border"));
  assert.deepEqual(boxes(border).map((b) => ({ top: b.top, bottom: b.bottom, fill: b.fill, stroke: b.stroke, width: b.width, dash: b.dash })),
    [{ top: 1.08174, bottom: 1.08040, fill: "rgba(9,9,9,0.1)", stroke: "rgba(8,8,8,1)", width: 2, dash: "dashed" }]);
  assert.equal(border.filter((s) => s.k === "tvline").length, 0);
  const hl = R.run(ctx(cs), v("Highs & Lows"));
  assert.equal(boxes(hl).length, 0);
  assert.deepEqual(hl.filter((s) => s.k === "tvline").map((l) => [l.price, l.color, l.width, l.dash, l.from, l.to]).sort(),
    [[1.0804, "rgba(7,7,7,1)", 3, "dotted", u("2026-12-04T01:00Z"), u("2026-12-04T05:00Z")],
      [1.08174, "rgba(7,7,7,1)", 3, "dotted", u("2026-12-04T01:00Z"), u("2026-12-04T05:00Z")]]);
  assert.equal(titles(hl).length, 1);
  const all = R.run(ctx(cs), v("All"));
  assert.equal(boxes(all).length, 1);
  assert.equal(all.filter((s) => s.k === "tvline").length, 2);
});

test("Friday's CBDR is drawn while in progress and gone once Sunday trades; Thursday's stay", () => {
  const fri = bars("2026-12-03T21:00Z", "2026-12-04T21:35Z");
  const v = vals({ in_0: true, in_37: true, in_12: 0 });
  const live = R.run(ctx(fri), v);
  const starts = (out, label) => out.filter((s) => s.k === "tvtext" && s.text.startsWith(label + " (")).map((s) => s.time);
  const thuCb = (u("2026-12-03T21:00Z") + u("2026-12-04T01:00Z")) / 2, friCb = (u("2026-12-04T21:00Z") + u("2026-12-05T01:00Z")) / 2;
  const thuFl = (u("2026-12-03T21:00Z") + u("2026-12-04T05:00Z")) / 2, friFl = (u("2026-12-04T21:00Z") + u("2026-12-05T05:00Z")) / 2;
  assert.deepEqual(starts(live, "CBDR"), [thuCb, friCb]);
  assert.deepEqual(starts(live, "Flout"), [thuFl, friFl]);
  const sun = fri.concat(bars("2026-12-06T22:00Z", "2026-12-06T23:00Z"));
  const after = R.run(ctx(sun), v);
  assert.ok(!starts(after, "CBDR").includes(friCb));
  assert.ok(!starts(after, "Flout").includes(friFl));
  assert.ok(starts(after, "CBDR").includes(thuCb));
  assert.ok(starts(after, "Flout").includes(thuFl));
  assert.ok(starts(after, "Asia").length === 1);
});

test("a completed range needs a candle at its end", () => {
  const upTo = bars("2026-12-03T21:00Z", "2026-12-04T01:00Z");
  assert.ok(box(R.run(ctx(upTo), vals()), "CBDR"), "in progress at 00:55");
  const gap = upTo.concat(bars("2026-12-04T02:00Z", "2026-12-04T02:05Z"));
  const out = R.run(ctx(gap), vals());
  assert.equal(box(out, "CBDR"), undefined);
  assert.ok(box(out, "Asia"));
  const atEnd = upTo.concat(bars("2026-12-04T01:00Z", "2026-12-04T01:05Z"), bars("2026-12-04T02:00Z", "2026-12-04T02:05Z"));
  assert.ok(box(R.run(ctx(atEnd), vals()), "CBDR"));
});

test("History off keeps the latest drawn instance of each range; on keeps every evening", () => {
  const two = bars("2026-12-02T21:00Z", "2026-12-04T06:00Z");
  assert.equal(boxes(R.run(ctx(two), vals())).length, 2);
  const cb = box(R.run(ctx(two), vals()), "CBDR");
  assert.equal(cb.from, u("2026-12-03T21:00Z"));
  assert.equal(boxes(R.run(ctx(two), vals({ in_0: true }))).length, 4);
});

test("drawn on 1m to 1h only, and only intraday", () => {
  for (const tfSec of [60, 300, 900, 3600]) assert.ok(boxes(R.run(ctx(THU, { tfSec }), vals())).length, String(tfSec));
  assert.deepEqual(R.run(ctx(THU, { tfSec: 14400 }), vals()), []);
  assert.deepEqual(R.run(ctx(THU, { intraday: false }), vals()), []);
  assert.deepEqual(R.run(ctx([]), vals()), []);
});

// Thursday's evening with CBDR cb pips (from B up), Asia as pips (down from B + fl), Flout fl pips.
function sized(cb, as, fl, to) {
  return bars("2026-12-03T21:00Z", to || "2026-12-04T06:00Z", (t) => {
    if (t < u("2026-12-04T01:00Z")) return { open: B, low: B, high: B + cb * PIP, close: B + cb * PIP };
    if (t < u("2026-12-04T05:00Z")) return { open: B + fl * PIP, high: B + fl * PIP, low: B + (fl - as) * PIP, close: B + (fl - as) * PIP };
    return { open: B + PIP, high: B + PIP, low: B + PIP, close: B + PIP };
  });
}
const prio = (over) => vals(Object.assign({ in_55: true }, over));
const labels = (out) => titles(out).map((t) => t.split(" (")[0]).sort();

test("prioritization picks CBDR, else Asia, else Flout, else nothing", () => {
  assert.deepEqual(labels(R.run(ctx(sized(20, 10, 30)), prio())), ["CBDR"]);
  assert.deepEqual(labels(R.run(ctx(sized(50, 25, 60)), prio())), ["Asia"]);
  assert.deepEqual(labels(R.run(ctx(sized(10, 45, 60)), prio())), ["Flout"]);
  assert.deepEqual(labels(R.run(ctx(sized(10, 10, 30)), prio())), []);
});

test("prioritization limits are inclusive and override the Show toggles", () => {
  assert.deepEqual(labels(R.run(ctx(sized(15, 10, 30)), prio())), ["CBDR"]);
  assert.deepEqual(labels(R.run(ctx(sized(40, 10, 50)), prio())), ["CBDR"]);
  assert.deepEqual(labels(R.run(ctx(sized(50, 20, 60)), prio())), ["Asia"]);
  assert.deepEqual(labels(R.run(ctx(sized(10, 45, 60)), prio({ in_37: false, in_1: false, in_19: false }))), ["Flout"]);
  assert.deepEqual(labels(R.run(ctx(sized(20, 10, 30)), prio({ in_19: false }))), ["CBDR"]);
});

test("prioritization leaves the evening still in progress to the Show toggles", () => {
  const live = sized(50, 25, 60, "2026-12-04T03:00Z");
  assert.deepEqual(labels(R.run(ctx(live), prio())), ["Asia", "CBDR"]);
  assert.deepEqual(labels(R.run(ctx(live), prio({ in_37: true }))), ["Asia", "CBDR", "Flout"]);
});

// An evening (December, New York UTC-5) starting at 21:00 UTC on `day`, sized as in sized().
function sizedOn(day, cb, as, fl) {
  const s = u(day + "T21:00Z"), out = [];
  for (let t = s; t < s + 9 * 3600; t += 300) {
    const p = t < s + 4 * 3600 ? [B, B + cb * PIP, B, B + cb * PIP]
      : t < s + 8 * 3600 ? [B + fl * PIP, B + fl * PIP, B + (fl - as) * PIP, B + (fl - as) * PIP] : [B + PIP, B + PIP, B + PIP, B + PIP];
    out.push({ time: t, open: p[0], high: p[1], low: p[2], close: p[3] });
  }
  return out;
}

test("History off with prioritization: the latest evening's choice only, no older CBDR", () => {
  const cs = sizedOn("2026-12-02", 20, 10, 30).concat(sizedOn("2026-12-03", 50, 25, 60));
  const out = R.run(ctx(cs), prio());
  assert.deepEqual(labels(out), ["Asia"]);
  assert.equal(box(out, "Asia").from, u("2026-12-04T01:00Z"));
  assert.deepEqual(labels(R.run(ctx(cs), prio({ in_0: true }))), ["Asia", "CBDR"]);
});

test("History off with prioritization: an evening that chose nothing hides the older choices", () => {
  const cs = sizedOn("2026-12-02", 20, 10, 30).concat(sizedOn("2026-12-03", 10, 10, 30));
  assert.deepEqual(labels(R.run(ctx(cs), prio())), []);
  assert.deepEqual(labels(R.run(ctx(cs), prio({ in_0: true }))), ["CBDR"]);
});

test("ids are unique and stable", () => {
  const out = R.run(ctx(asiaAt(1.08174, 1.08040)), vals({ in_0: true, in_37: true, in_2: "All" }));
  const ids = out.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(R.run(ctx(asiaAt(1.08174, 1.08040)), vals({ in_0: true, in_37: true, in_2: "All" })).map((s) => s.id), ids);
});

test("left edge: a range whose window started before the first candle is left out", () => {
  // the 2 December evening seen from 22:00 UTC: CBDR and Flout lost their first hour, Asia is whole
  const cut = sizedOn("2026-12-02", 20, 25, 60).slice(12);
  assert.equal(cut[0].time, u("2026-12-02T22:00Z"));
  assert.deepEqual(labels(R.run(ctx(cut), vals({ in_0: true, in_37: true }))), ["Asia"]);
  // a window that opens on the evening's first candle keeps all three
  assert.deepEqual(labels(R.run(ctx(sizedOn("2026-12-02", 20, 25, 60)), vals({ in_0: true, in_37: true }))), ["Asia", "CBDR", "Flout"]);
});

test("left edge with prioritization: a cut evening is skipped whole, the next one still chooses", () => {
  const cut = sizedOn("2026-12-02", 20, 25, 60).slice(12);
  // intact, CBDR (20) would be chosen; cut, it must not hand the choice to Asia (25)
  assert.deepEqual(labels(R.run(ctx(cut), prio({ in_0: true }))), []);
  const cs = cut.concat(sizedOn("2026-12-03", 50, 25, 60));
  const out = R.run(ctx(cs), prio({ in_0: true }));
  assert.deepEqual(labels(out), ["Asia"]);
  assert.equal(box(out, "Asia").from, u("2026-12-04T01:00Z"));
});
