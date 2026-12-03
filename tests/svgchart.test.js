const test = require("node:test");
const assert = require("node:assert/strict");
const G = require("../assets/js/svgchart.js");
const count = (s, re) => (s.match(re) || []).length;

test("line draws one polyline per series", () => {
  const svg = G.line([{ values: [1, 2, 3], cls: "a" }, { values: [3, 1], cls: "b" }], { label: "Equity" });
  assert.ok(svg.indexOf("<svg") === 0 && svg.indexOf('aria-label="Equity"') > 0);
  assert.equal(count(svg, /<polyline/g), 2);
  assert.equal(svg.match(/<polyline class="ln a" points="([^"]+)"/)[1].split(" ").length, 3);
});

test("bars colours by sign and labels each bar", () => {
  const svg = G.bars([{ label: "LO", value: 2 }, { label: "<NY>", value: -1 }], { label: "By session" });
  assert.equal(count(svg, /<rect class="bar pos"/g), 1);
  assert.equal(count(svg, /<rect class="bar neg"/g), 1);
  assert.ok(svg.indexOf("&lt;NY&gt;") > 0 && svg.indexOf("<NY>") < 0);
});

test("histogram has a rect per bin", () => {
  assert.equal(count(G.histogram([{ lo: 0, hi: 1, n: 2 }, { lo: 1, hi: 2, n: 0 }, { lo: 2, hi: 3, n: 5 }], {}), /<rect class="bar"/g), 3);
});

test("no data is said, not drawn", () => {
  for (const svg of [G.line([], {}), G.line([{ values: [] }], {}), G.bars([], {}), G.histogram([], {})]) {
    assert.ok(svg.indexOf("No data") > 0);
    assert.equal(count(svg, /<polyline|<rect class="bar/g), 0);
  }
});

test("a flat series still renders finite coordinates", () => {
  const svg = G.line([{ values: [5, 5, 5] }], {});
  assert.equal(/NaN|Infinity/.test(svg), false);
});
