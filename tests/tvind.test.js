const test = require("node:test");
const assert = require("node:assert/strict");
const I = require("../assets/js/tvind.js");
const Sch = require("../assets/js/tvschema.js");
const Z = require("../assets/js/zones.js");

const NY = "America/New_York";
const T = (iso) => Date.parse(iso) / 1000;
function closed(ts) {
  const p = Z.parts(ts, NY);
  return (p.dow === 5 && p.h >= 17) || p.dow === 6 || (p.dow === 0 && p.h < 17);
}
// Five trading days of M5 bars, weekend skipped, with a wave so fractals form.
function bars(from, to) {
  const out = [];
  for (let t = from, i = 0; t < to; t += 300, i++) {
    if (closed(t)) continue;
    const mid = 1.08 + 0.003 * Math.sin(i / 7) + ((i * 7) % 13) / 1e5;
    out.push({ time: t, open: mid - 0.0002, high: mid + 0.0005, low: mid - 0.0005, close: mid + 0.0002 });
  }
  return out;
}
const base = bars(T("2025-03-02T22:00:00Z"), T("2025-03-07T15:00:00Z"));
const ctx = { candles: base.slice(-1500), base, tfSec: 300, intraday: true, symbol: "EURUSD", mintick: 1e-5, forex: true };
function prefsWith(ids) {
  const p = Sch.prefs(null);
  ids.forEach((id) => { p[id].on = true; });
  return p;
}
const kinds = (specs) => Array.from(new Set(specs.map((s) => s.k))).sort();

test("with nothing switched on nothing is returned", () => {
  assert.deepEqual(I.run(Sch.prefs(null), ctx), { specs: [], watermark: null });
});

test("fractals alone return only marks", () => {
  const out = I.run(prefsWith(["fractals"]), ctx);
  assert.ok(out.specs.length > 0);
  assert.deepEqual(kinds(out.specs), ["tvmark"]);
  assert.equal(out.watermark, null);
});

test("the watermark returns a model and no specs", () => {
  const out = I.run(prefsWith(["watermark"]), ctx);
  assert.deepEqual(out.specs, []);
  assert.ok(out.watermark && out.watermark.tables.length > 0);
  assert.equal(out.watermark.tables[1].cells[1].text, "EURUSD | 5M");
});

test("each engine gets its own values", () => {
  const p = prefsWith(["fractals"]);
  const a = I.run(p, ctx).specs.length;
  p.fractals.v = Sch.clean("fractals", Object.assign({}, p.fractals.v, { in_0: 6 }));
  assert.ok(I.run(p, ctx).specs.length < a);
});

test("all five on: boxes, lines, texts and marks, with ids unique across the list", () => {
  const out = I.run(prefsWith(Sch.LIST.map((x) => x.id)), ctx);
  assert.deepEqual(kinds(out.specs), ["tvbox", "tvline", "tvmark", "tvtext"]);
  assert.ok(out.watermark);
  const ids = out.specs.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ["sessions", "ampm", "ranges", "fractals"]) {
    assert.ok(ids.some((x) => x.startsWith(id + ":")), id);
  }
});

test("no prefs or no context: nothing", () => {
  assert.deepEqual(I.run(null, ctx), { specs: [], watermark: null });
  assert.deepEqual(I.run(prefsWith(["fractals", "watermark"]), null), { specs: [], watermark: null });
});

test("a hidden port is not drawn: no specs, no watermark", () => {
  const p = prefsWith(["fractals", "watermark", "ranges"]);
  p.fractals.hidden = true;
  p.watermark.hidden = true;
  const out = I.run(p, ctx);
  assert.equal(out.watermark, null);
  assert.ok(!out.specs.some((s) => s.id.startsWith("fractals:")));
  assert.ok(out.specs.some((s) => s.id.startsWith("ranges:")));
});
