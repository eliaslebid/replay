const test = require("node:test");
const assert = require("node:assert/strict");
const Tools = require("../assets/js/tools.js");
const LD = require("../assets/js/lightweight-charts-drawing.umd.js");

const names = Tools.names();
const pt = (i) => ({ time: 1700000000 + i * 300, price: 1 + i * 0.001 });

test("every tool is a kind of the vendored drawing library", () => {
  for (const n of names) assert.ok(LD.OVERLAY_SPECS[Tools.kind(n)], n + " -> " + Tools.kind(n));
});

test("every kind of the library is offered, except table, image, icon and sector", () => {
  const offered = new Set(names.map((n) => Tools.kind(n)));
  const missing = Object.keys(LD.OVERLAY_SPECS).filter((k) => !offered.has(k)).sort();
  assert.deepEqual(missing, ["font-icon", "image", "sector", "table"]);
});

test("the stored point count is what the library builds from the tool's clicks", () => {
  for (const n of names) {
    const kind = Tools.kind(n), spec = LD.OVERLAY_SPECS[kind];
    const built = LD.buildNewDrawing(kind, Array.from({ length: spec.pointCount }, (_, i) => pt(i))).points.length;
    const want = Tools.points(n);
    if (Tools.isPosition(n)) { assert.equal(want, 3, n); assert.equal(built, 2, n); continue; }   // stored as entry, stop, target
    if (want < 0) { assert.ok(built >= -want, n); continue; }                                      // free length: a minimum
    assert.equal(want, built, n);
    assert.ok(!spec.variableLength, n + " is free-length in the library but fixed here");
  }
});

test("enough() takes the exact count, more, and a minimum for free-length tools; nothing for an unknown name", () => {
  assert.equal(Tools.enough("segment", 1), false);
  assert.equal(Tools.enough("segment", 2), true);
  assert.equal(Tools.enough("longPosition", 2), false);
  assert.equal(Tools.enough("longPosition", 3), true);
  assert.equal(Tools.enough("brush", 1), false);
  assert.equal(Tools.enough("brush", 40), true);
  assert.equal(Tools.enough("<img src=x>", 5), false);
  assert.equal(Tools.enough("constructor", 5), false);
  assert.equal(Tools.enough("__proto__", 5), false);
});

test("the thirteen tools of 0.6.0 keep their stored names and kinds", () => {
  const old = { segment: "trend-line", rayLine: "ray", horizontalStraightLine: "horizontal-line", verticalStraightLine: "vertical-line",
    rectBox: "rectangle", fvgBox: "rectangle", fibonacciLine: "fib-retracement", textLabel: "text", priceRange: "price-range",
    dateRange: "date-range", datePriceRange: "date-and-price-range", longPosition: "long-position", shortPosition: "short-position" };
  for (const n of Object.keys(old)) assert.equal(Tools.kind(n), old[n], n);
  assert.equal(Tools.nameOf("rectangle"), "rectBox");      // a bare rectangle is a rectangle, not a zone
  assert.equal(Tools.nameOf("trend-line"), "segment");
  assert.equal(Tools.nameOf("parallel-channel"), "parallel-channel");
  assert.equal(Tools.nameOf("table"), null);
});

test("every tool sits in exactly one rail group, and the groups list nothing else", () => {
  const seen = [];
  for (const g of Tools.GROUPS) for (const s of g.sections) for (const n of s[1]) { seen.push(n); assert.equal(Tools.group(n), g.id, n); }
  assert.deepEqual(seen.slice().sort(), names.slice().sort());
  assert.equal(new Set(seen).size, seen.length);
});

test("labels are plain text; an unknown name is returned as it is (the caller escapes it)", () => {
  for (const n of names) assert.ok(/^[A-Za-z0-9 &/()-]+$/.test(Tools.label(n)), n + ": " + Tools.label(n));
  assert.equal(Tools.label("<b>x</b>"), "<b>x</b>");
  assert.equal(Tools.isText("note"), true);
  assert.equal(Tools.isText("segment"), false);
  assert.equal(Tools.isPosition("shortPosition"), true);
  assert.equal(Tools.isPosition("position-forecast"), false);
});
