const test = require("node:test");
const assert = require("node:assert/strict");
const L = require("../assets/js/indlegend.js");
const St = require("../assets/js/store.js");
const Sch = require("../assets/js/tvschema.js");

function prefs(ind, tv) {
  const p = { ind: St.indPrefs(ind || {}), tv: Sch.prefs(null) };
  Object.keys(tv || {}).forEach((id) => Object.assign(p.tv[id], tv[id]));
  return p;
}

test("nothing on: no rows", () => {
  assert.deepEqual(L.rows(prefs()), []);
  assert.deepEqual(L.rows(null), []);
  // sub-options alone are not indicators
  assert.deepEqual(L.rows(prefs({ fvgFilled: true, smtFollow: true, swing: 4 })), []);
});

test("every indicator on: the menu's order, app ones then the ports, under their own names", () => {
  const all = { asia: true, pdhl: true, midnight: true, fvg: true, structure: true, terms: true, ema: true, vwap: true, smt: true, emaLen: 50 };
  const tv = {};
  Sch.LIST.forEach((x) => { tv[x.id] = { on: true }; });
  const r = L.rows(prefs(all, tv));
  assert.deepEqual(r.map((x) => x.name), ["Asia range", "Prior day high / low", "Midnight open", "Fair value gaps",
    "Swings, BOS and MSS", "Term levels (ITH / LTH)", "EMA 50", "VWAP", "SMT divergence (DXY)",
    "AG FX - Watermark", "WICK.ED Fractals", "BTA Trading Indicies AM / PM", "BTA Trading Sessions / Opens", "BTA Trading Ranges"]);
  assert.deepEqual(r.map((x) => x.id), ["asia", "pdhl", "midnight", "fvg", "structure", "terms", "ema", "vwap", "smt",
    "watermark", "fractals", "ampm", "sessions", "ranges"]);
  assert.deepEqual(r.map((x) => x.kind), Array(9).fill("app").concat(Array(5).fill("tv")));
  assert.ok(r.every((x) => x.hidden === false));
  // a preset only where the site has one (not AM / PM), never on the app's own
  assert.deepEqual(r.filter((x) => x.preset).map((x) => x.id), ["watermark", "fractals", "sessions", "ranges"]);
});

test("EMA reads its length; term levels are a row of their own, with or without the swings", () => {
  assert.deepEqual(L.rows(prefs({ ema: true })).map((x) => x.name), ["EMA 20"]);
  assert.deepEqual(L.rows(prefs({ ema: true, emaLen: 9 })).map((x) => x.name), ["EMA 9"]);
  assert.deepEqual(L.rows(prefs({ terms: true })).map((x) => x.id), ["terms"]);
  assert.deepEqual(L.rows(prefs({ structure: true, terms: true })).map((x) => x.id), ["structure", "terms"]);
  assert.deepEqual(L.rows(prefs({ structure: true, terms: true, hidden: { structure: true } })).map((x) => [x.id, x.hidden]),
    [["structure", true], ["terms", false]]);
});

test("hidden flags come from the prefs, app and port alike", () => {
  const r = L.rows(prefs({ fvg: true, ema: true, hidden: { fvg: true } }, { ranges: { on: true, hidden: true }, fractals: { on: true } }));
  assert.deepEqual(r.map((x) => [x.id, x.hidden]), [["fvg", true], ["ema", false], ["fractals", false], ["ranges", true]]);
  // a hidden flag on an indicator that is off makes no row
  assert.deepEqual(L.rows(prefs({ hidden: { asia: true } }, { ampm: { hidden: true } })), []);
});

test("values: EMA and VWAP at the candle, fractals as 0/1 pairs, in the instrument's decimals", () => {
  const specs = [
    { k: "line", id: "ema", name: "EMA 20", points: [[100, 1.081234], [200, 1.08256789]] },
    { k: "line", id: "vwap", name: "VWAP", points: [[100, 1.07], [200, 1.075]] },
    { k: "tvmark", id: "fractals:dn:100", time: 100, shape: "triangledown" },
    { k: "tvmark", id: "fractals:up:200", time: 200, shape: "triangleup" },
  ];
  assert.deepEqual(L.values("ema", specs, 200, 5), ["1.08257"]);
  assert.deepEqual(L.values("ema", specs, 100, 5), ["1.08123"]);
  assert.deepEqual(L.values("vwap", specs, 100, 3), ["1.070"]);
  assert.deepEqual(L.values("ema", specs, 300, 5), []);   // no value at that candle
  assert.deepEqual(L.values("fractals", specs, 100, 5), ["1.00000", "0.00000"]);
  assert.deepEqual(L.values("fractals", specs, 200, 5), ["0.00000", "1.00000"]);
  assert.deepEqual(L.values("fractals", specs, 300, 2), ["0.00", "0.00"]);
  assert.deepEqual(L.values("fvg", specs, 100, 5), []);   // not a plot
  assert.deepEqual(L.values("ema", [], 100, 5), []);
});
