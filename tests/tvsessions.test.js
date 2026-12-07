const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../assets/js/tvsessions.js");
const Z = require("../assets/js/zones.js");
const { defaults } = require("../assets/js/tvschema.js");

const NY = "America/New_York";
const H = 3600;
const T = (iso) => Date.parse(iso) / 1000;
const hourOf = (ts) => new Date(ts * 1000).getUTCHours();
const minOf = (ts) => new Date(ts * 1000).getUTCMinutes();

// Forex weekend closure: Friday 17:00 – Sunday 17:00 New York.
function closed(ts) {
  const p = Z.parts(ts, NY);
  return (p.dow === 5 && p.h >= 17) || p.dow === 6 || (p.dow === 0 && p.h < 17);
}
// Bars every `step` seconds over [from, to), weekend skipped, deterministic prices.
function bars(from, to, step) {
  const out = [];
  for (let t = from, i = 0; t < to; t += step, i++) {
    if (closed(t)) continue;
    const high = 1.08 + ((i * 7) % 50) / 1e4, low = high - 0.002 - ((i * 3) % 20) / 1e4;
    out.push({ time: t, open: low + ((i * 11) % 20) / 1e4, high, low, close: low + ((i * 13) % 20) / 1e4 });
  }
  return out;
}
// Base bars folded into candles of `sec` seconds (UTC-aligned buckets).
function fold(base, sec) {
  const out = [];
  for (const b of base) {
    const t = Math.floor(b.time / sec) * sec, c = out[out.length - 1];
    if (c && c.time === t) { c.high = Math.max(c.high, b.high); c.low = Math.min(c.low, b.low); c.close = b.close; }
    else out.push({ time: t, open: b.open, high: b.high, low: b.low, close: b.close });
  }
  return out;
}
const ctxOf = (candles, base, tfSec, intraday = true) => ({ candles, base: base || candles, tfSec, intraday, symbol: "EURUSD", mintick: 1e-5, forex: true });
const vals = (kind, over) => Object.assign(defaults(kind), over || {});
const ofKind = (specs, k, part) => specs.filter((s) => s.k === k && s.id.indexOf(part) >= 0);
const hiOf = (cs, a, b) => Math.max(...cs.filter((c) => c.time >= a && c.time < b).map((c) => c.high));
const loOf = (cs, a, b) => Math.min(...cs.filter((c) => c.time >= a && c.time < b).map((c) => c.low));

/* ---------------- sessions ---------------- */

const weekH1 = (from, to) => bars(T(from), T(to), H);

function hours(specs, key) {
  return ofKind(specs, "tvbox", ":" + key + ":").map((b) => [hourOf(b.from), hourOf(b.to)]);
}
function allSame(pairs, want) {
  assert.ok(pairs.length >= 4, "expected boxes, got " + pairs.length);
  for (const p of pairs) assert.deepEqual(p, want);
}

test("TABLES lists five sessions per kind with their first input", () => {
  assert.deepEqual(S.TABLES.sessions.map((s) => [s.key, s.label, s.base]),
    [["asia", "Asia", 14], ["frankfurt", "Frankfurt", 24], ["prenewyork", "London", 34], ["london", "London", 44], ["newyork", "NY", 54]]);
  assert.deepEqual(S.TABLES.ampm.map((s) => [s.key, s.label, s.base]),
    [["am", "AM", 14], ["amott", "AM OTT", 24], ["lunch", "Lunch", 34], ["pm", "PM", 44], ["pmott", "PM OTT", 54]]);
});

test("session hours in UTC follow each zone's DST (26–30 October 2026)", () => {
  const cs = weekH1("2026-10-26T00:00Z", "2026-10-31T00:00Z");
  const out = S.run("sessions", ctxOf(cs, cs, H), vals("sessions"));
  allSame(hours(out, "asia"), [23, 7]);
  allSame(hours(out, "frankfurt"), [7, 8]);
  allSame(hours(out, "prenewyork"), [8, 12]);
  allSame(hours(out, "newyork"), [12, 20]);
  assert.equal(out.filter((s) => s.id.indexOf(":london:") >= 0).length, 0, "London is off by default");
  for (const b of ofKind(out, "tvbox", ":asia:")) assert.equal(b.to - b.from, 8 * H);
});

test("session hours the week before and the week after", () => {
  const before = weekH1("2026-10-19T00:00Z", "2026-10-24T00:00Z");
  let out = S.run("sessions", ctxOf(before, before, H), vals("sessions"));
  allSame(hours(out, "frankfurt"), [6, 7]);
  allSame(hours(out, "prenewyork"), [7, 12]);
  const after = weekH1("2026-11-02T00:00Z", "2026-11-07T00:00Z");
  out = S.run("sessions", ctxOf(after, after, H), vals("sessions"));
  allSame(hours(out, "prenewyork"), [8, 13]);
  allSame(hours(out, "newyork"), [13, 21]);
});

test("box high/low covers start <= time < end; the candle at end is excluded", () => {
  const cs = weekH1("2026-10-26T00:00Z", "2026-10-31T00:00Z");
  // A spike on every candle that opens exactly at a New York session end (20:00 UTC).
  const spiked = cs.map((c) => (hourOf(c.time) === 20 ? Object.assign({}, c, { high: 9, low: 0.1 }) : c));
  const out = S.run("sessions", ctxOf(spiked, spiked, H), vals("sessions"));
  const boxes = ofKind(out, "tvbox", ":newyork:");
  assert.ok(boxes.length >= 4);
  for (const b of boxes) {
    assert.equal(b.top, hiOf(spiked, b.from, b.to));
    assert.equal(b.bottom, loOf(spiked, b.from, b.to));
    assert.ok(b.top < 9 && b.bottom > 0.1);
  }
});

test("modes: Border, Highs & Lows, All, with the group's styles", () => {
  const cs = weekH1("2026-10-27T00:00Z", "2026-10-28T00:00Z");
  const style = { in_56: "rgba(1,1,1,1)", in_57: "rgba(2,2,2,0.5)", in_58: "rgba(3,3,3,1)", in_59: 2, in_60: "Dashed",
    in_61: "rgba(4,4,4,1)", in_62: 3, in_63: "Dotted" };
  const run = (mode) => S.run("sessions", ctxOf(cs, cs, H), vals("sessions", Object.assign({ in_55: mode }, style)))
    .filter((s) => s.id.indexOf(":newyork:") >= 0);
  const kinds = (specs) => specs.map((s) => s.k).sort();

  const border = run("Border");
  assert.deepEqual(kinds(border), ["tvbox", "tvtext"]);
  const box = border.find((s) => s.k === "tvbox");
  assert.deepEqual([box.fill, box.stroke, box.width, box.dash], ["rgba(2,2,2,0.5)", "rgba(3,3,3,1)", 2, "dashed"]);

  const hl = run("Highs & Lows");
  assert.deepEqual(kinds(hl), ["tvline", "tvline", "tvtext"]);
  const lines = hl.filter((s) => s.k === "tvline");
  for (const l of lines) {
    assert.deepEqual([l.color, l.width, l.dash, l.from, l.to], ["rgba(4,4,4,1)", 3, "dotted", box.from, box.to]);
  }
  assert.deepEqual(lines.map((l) => l.price).sort(), [box.bottom, box.top].sort());

  assert.deepEqual(kinds(run("All")), ["tvbox", "tvline", "tvline", "tvtext"]);
  const ids = run("All").map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length, "ids are unique");
});

test("the title text sits at the midpoint on the high", () => {
  const cs = weekH1("2026-10-27T00:00Z", "2026-10-28T00:00Z");
  const out = S.run("sessions", ctxOf(cs, cs, H), vals("sessions", { in_34: true, in_36: "rgba(9,9,9,1)" }));
  const ny = ofKind(out, "tvtext", ":newyork:")[0], box = ofKind(out, "tvbox", ":newyork:")[0];
  assert.deepEqual({ time: ny.time, price: ny.price, text: ny.text, color: ny.color, size: ny.size },
    { time: (box.from + box.to) / 2, price: box.top, text: "NY", color: "rgba(0,0,0,1)", size: 14 });
  const ldn = ofKind(out, "tvtext", ":prenewyork:")[0];
  assert.equal(ldn.text, "London");
  assert.equal(ldn.color, "rgba(9,9,9,1)");
  const both = S.run("sessions", ctxOf(cs, cs, H), vals("sessions", { in_44: true }));
  assert.equal(ofKind(both, "tvtext", ":london:")[0].text, "London");
});

test("progressive: two candles into New York the box already spans to the session end", () => {
  const cs = weekH1("2026-10-26T00:00Z", "2026-10-26T14:00Z"); // last candles 12:00 and 13:00 UTC
  const out = S.run("sessions", ctxOf(cs, cs, H), vals("sessions"));
  const box = ofKind(out, "tvbox", ":newyork:")[0];
  assert.equal(box.from, T("2026-10-26T12:00Z"));
  assert.equal(box.to, T("2026-10-26T20:00Z"));
  const two = cs.slice(-2);
  assert.equal(box.top, Math.max(two[0].high, two[1].high));
  assert.equal(box.bottom, Math.min(two[0].low, two[1].low));
});

test("History › Sessions: off draws the latest instance only, on draws one per day", () => {
  const cs = weekH1("2026-10-26T00:00Z", "2026-10-31T00:00Z");
  const off = S.run("sessions", ctxOf(cs, cs, H), vals("sessions", { in_1: false }));
  for (const key of ["asia", "frankfurt", "prenewyork", "newyork"]) {
    const b = ofKind(off, "tvbox", ":" + key + ":");
    assert.equal(b.length, 1, key);
    assert.equal(ofKind(off, "tvtext", ":" + key + ":").length, 1, key);
  }
  assert.equal(ofKind(off, "tvbox", ":newyork:")[0].from, T("2026-10-30T12:00Z"));
  const on = S.run("sessions", ctxOf(cs, cs, H), vals("sessions", { in_1: true }));
  assert.equal(ofKind(on, "tvbox", ":newyork:").length, 5);
  // Monday's Asia began at 23:00 UTC on Sunday, before the first candle: left out as partial
  assert.equal(ofKind(on, "tvbox", ":asia:").length, 4);
});

test("timeframes: no session boxes on D1, boxes on H4", () => {
  const cs = weekH1("2026-10-26T00:00Z", "2026-10-31T00:00Z");
  const d1 = S.run("sessions", ctxOf(fold(cs, 86400), cs, 86400, false), vals("sessions"));
  assert.equal(d1.filter((s) => s.k === "tvbox").length, 0);
  assert.equal(d1.filter((s) => /:(asia|frankfurt|prenewyork|london|newyork):/.test(s.id)).length, 0);
  const h4 = S.run("sessions", ctxOf(fold(cs, 4 * H), cs, 4 * H), vals("sessions"));
  assert.ok(h4.filter((s) => s.k === "tvbox").length > 0);
});

test("ampm: the five New York sessions on M5 (4 December 2026, UTC−5)", () => {
  const cs = bars(T("2026-12-04T00:00Z"), T("2026-12-04T21:00Z"), 300);
  const out = S.run("ampm", ctxOf(cs, cs, 300), vals("ampm"));
  const want = { am: ["13:30", "17:00", "AM"], amott: ["15:00", "16:00", "AM OTT"], lunch: ["17:00", "18:00", "Lunch"],
    pm: ["18:00", "21:00", "PM"], pmott: ["18:30", "20:00", "PM OTT"] };
  const hm = (ts) => String(hourOf(ts)).padStart(2, "0") + ":" + String(minOf(ts)).padStart(2, "0");
  for (const key of Object.keys(want)) {
    const b = ofKind(out, "tvbox", ":" + key + ":");
    assert.equal(b.length, 1, key);
    assert.deepEqual([hm(b[0].from), hm(b[0].to), ofKind(out, "tvtext", ":" + key + ":")[0].text], want[key], key);
    assert.equal(b[0].top, hiOf(cs, b[0].from, b[0].to));
  }
});

/* ---------------- opens ---------------- */

// From the trading day labelled Friday 27 November (Thursday 17:00 New York) to Friday 4 December.
const BASE = bars(T("2026-11-26T22:00Z"), T("2026-12-04T12:00Z"), 300);
const OPENS = { in_2: true, in_4: true, in_6: true, in_8: true, in_10: true, in_12: true,
  in_3: "rgba(1,0,0,1)", in_5: "rgba(2,0,0,1)", in_7: "rgba(3,0,0,1)", in_9: "rgba(4,0,0,1)", in_11: "rgba(5,0,0,1)", in_13: "rgba(6,0,0,1)" };
const upTo = (base, t) => base.filter((b) => b.time < t);
const barAt = (base, t) => base.find((b) => b.time === t);
const opensRun = (base, over, tfSec = H, intraday = true, candles) =>
  S.run("sessions", ctxOf(candles || fold(base, tfSec), base, tfSec, intraday), vals("sessions", Object.assign({}, OPENS, over || {})));
const lines = (specs, name) => ofKind(specs, "tvline", ":" + name + ":");
const texts = (specs, name) => ofKind(specs, "tvtext", ":" + name + ":");

test("DO: the open of the first bar at 17:00 New York, to one candle past the last", () => {
  const cs = fold(BASE, H), out = opensRun(BASE, { in_0: false });
  const l = lines(out, "do");
  assert.equal(l.length, 1);
  const start = T("2026-12-03T22:00Z"), last = cs[cs.length - 1];
  assert.deepEqual({ from: l[0].from, to: l[0].to, price: l[0].price, color: l[0].color, width: l[0].width, dash: l[0].dash },
    { from: start, to: last.time + H, price: barAt(BASE, start).open, color: "rgba(1,0,0,1)", width: 1, dash: "solid" });
  const t = texts(out, "do");
  assert.equal(t.length, 1);
  assert.deepEqual({ time: t[0].time, price: t[0].price, text: t[0].text, color: t[0].color, size: t[0].size },
    { time: l[0].to, price: l[0].price, text: "DO", color: "rgba(1,0,0,1)", size: 14 });
});

test("WO is Sunday 17:00 New York's open, MO the open of Monday 30 November 17:00 for December", () => {
  const out = opensRun(BASE, { in_0: false });
  const wo = lines(out, "wo"), mo = lines(out, "mo");
  assert.equal(wo.length, 1);
  assert.equal(wo[0].from, T("2026-11-29T22:00Z"));
  assert.equal(wo[0].price, barAt(BASE, T("2026-11-29T22:00Z")).open);
  assert.equal(texts(out, "wo")[0].text, "WO");
  assert.equal(mo.length, 1);
  assert.equal(mo[0].from, T("2026-11-30T22:00Z"));
  assert.equal(mo[0].price, barAt(BASE, T("2026-11-30T22:00Z")).open);
  assert.equal(texts(out, "mo")[0].text, "MO");
});

test("PDH/PDL: the previous 17:00-to-17:00 day; on a Monday the previous day is Friday's", () => {
  let out = opensRun(BASE, { in_0: false });
  const a = T("2026-12-02T22:00Z"), b = T("2026-12-03T22:00Z");
  assert.equal(lines(out, "pdh")[0].price, hiOf(BASE, a, b));
  assert.equal(lines(out, "pdl")[0].price, loOf(BASE, a, b));
  assert.equal(lines(out, "pdh")[0].from, b);
  assert.equal(texts(out, "pdh")[0].text, "PDH");
  assert.equal(texts(out, "pdl")[0].text, "PDL");

  const monday = upTo(BASE, T("2026-11-30T03:00Z"));
  out = opensRun(monday, { in_0: false });
  const fa = T("2026-11-26T22:00Z"), fb = T("2026-11-27T22:00Z");
  assert.equal(lines(out, "pdh")[0].price, hiOf(BASE, fa, fb));
  assert.equal(lines(out, "pdl")[0].price, loOf(BASE, fa, fb));
  assert.equal(lines(out, "pdh")[0].from, T("2026-11-29T22:00Z"));
});

test("NYM: the 00:00 New York bar's open; on Sunday evening it still starts at Friday's midnight", () => {
  let out = opensRun(BASE, { in_0: false });
  let l = lines(out, "nym");
  assert.equal(l.length, 1);
  assert.equal(l[0].from, T("2026-12-04T05:00Z"));
  assert.equal(l[0].price, barAt(BASE, T("2026-12-04T05:00Z")).open);
  assert.equal(texts(out, "nym")[0].text, "NYM");
  out = opensRun(upTo(BASE, T("2026-11-29T23:00Z")), { in_0: false });
  l = lines(out, "nym");
  assert.equal(l.length, 1);
  assert.equal(l[0].from, T("2026-11-27T05:00Z"));
});

test("History › Opens: every earlier day gets its DO line ending at the last candle before the next day", () => {
  const cs = fold(BASE, H), out = opensRun(BASE, { in_0: true });
  const starts = ["2026-11-26T22:00Z", "2026-11-29T22:00Z", "2026-11-30T22:00Z", "2026-12-01T22:00Z", "2026-12-02T22:00Z", "2026-12-03T22:00Z"].map(T);
  const l = lines(out, "do").sort((x, y) => x.from - y.from);
  assert.deepEqual(l.map((x) => x.from), starts);
  for (let i = 0; i < starts.length - 1; i++) {
    const end = cs.filter((c) => c.time < starts[i + 1]).pop().time;
    assert.equal(l[i].to, end);
    assert.equal(l[i].price, barAt(BASE, starts[i]).open);
    const t = texts(out, "do").find((x) => x.time === end);
    assert.ok(t, "text at the end of day " + i);
  }
  assert.equal(l[0].to, T("2026-11-27T21:00Z"), "Friday's line ends at its 16:00 New York candle");
  assert.equal(l[l.length - 1].to, cs[cs.length - 1].time + H);
  const ids = out.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);

  const off = opensRun(BASE, { in_0: false });
  for (const name of ["do", "wo", "mo", "nym", "pdh", "pdl"]) {
    assert.equal(lines(off, name).length, 1, name);
    assert.equal(texts(off, name).length, 1, name);
  }
});

test("a toggle off draws nothing for it", () => {
  const out = opensRun(BASE, { in_0: true, in_6: false, in_8: false });
  assert.equal(lines(out, "mo").length + texts(out, "mo").length, 0);
  assert.equal(lines(out, "nym").length + texts(out, "nym").length, 0);
  assert.ok(lines(out, "do").length > 0);
});

test("D1 draws DO/WO/MO/PDH/PDL but no NYM and no boxes; W1 draws nothing", () => {
  const d1 = fold(BASE, 86400);
  const out = opensRun(BASE, { in_0: false }, 86400, false, d1);
  for (const name of ["do", "wo", "mo", "pdh", "pdl"]) assert.equal(lines(out, name).length, 1, name);
  assert.equal(lines(out, "nym").length, 0);
  assert.equal(out.filter((s) => s.k === "tvbox").length, 0);
  const w1 = opensRun(BASE, { in_0: true }, 604800, false, fold(BASE, 604800));
  assert.deepEqual(w1, []);
});

test("nothing reads beyond the last bar given", () => {
  for (const tf of [300, H]) {
    const cs = fold(BASE, tf);
    const original = opensRun(BASE, { in_0: true }, tf, true, cs);
    const longer = BASE.concat(bars(T("2026-12-04T12:00Z"), T("2026-12-08T00:00Z"), 300));
    const again = opensRun(longer, { in_0: true }, tf, true, fold(longer, tf).slice(0, cs.length));
    assert.deepEqual(again, original);
  }
});

test("left edge: a session that started before the first candle is left out", () => {
  // H1 from 14:00 UTC on Monday 26 October: New York (12:00–20:00 UTC) is two hours in
  const cs = weekH1("2026-10-26T14:00Z", "2026-10-28T00:00Z");
  const ny = ofKind(S.run("sessions", ctxOf(cs, cs, H), vals("sessions", { in_1: true })), "tvbox", ":newyork:");
  assert.deepEqual(ny.map((b) => b.from), [T("2026-10-27T12:00Z")]);
  // History off: the only New York in the window is the cut one, so none is drawn
  const one = weekH1("2026-10-26T14:00Z", "2026-10-26T18:00Z");
  assert.equal(ofKind(S.run("sessions", ctxOf(one, one, H), vals("sessions", { in_1: false })), "tvbox", ":newyork:").length, 0);
});

test("left edge: an H4 session that starts inside the candle before the first is still drawn", () => {
  // Asia starts 23:00 UTC on the 26th; the window's first H4 candle is 00:00 UTC on the 27th
  const base = weekH1("2026-10-27T00:00Z", "2026-10-28T00:00Z");
  const cs = fold(base, 4 * H);
  const asia = ofKind(S.run("sessions", ctxOf(cs, base, 4 * H), vals("sessions", { in_1: true })), "tvbox", ":asia:");
  assert.ok(asia.some((b) => b.from === T("2026-10-26T23:00Z")));
});
