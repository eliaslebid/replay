const test = require("node:test");
const assert = require("node:assert/strict");
const S = require("../assets/js/tvschema.js");

const inp = (id, inId) => S.byId(id).inputs.find((x) => x.id === inId);

test("the five indicators, in order, with their input counts", () => {
  assert.deepEqual(S.LIST.map((x) => x.id), ["watermark", "fractals", "ampm", "sessions", "ranges"]);
  assert.deepEqual(S.LIST.map((x) => x.inputs.length), [19, 4, 64, 64, 61]);
  S.LIST.forEach((x) => {
    const ids = x.inputs.map((i) => i.id);
    assert.equal(new Set(ids).size, ids.length, x.id + " has duplicate input ids");
    assert.ok(x.name && x.author && /^https:\/\/www\.tradingview\.com\//.test(x.url), x.id);
    x.inputs.forEach((i) => {
      assert.ok(["bool", "integer", "float", "text", "color"].includes(i.type), x.id + " " + i.id);
      assert.ok(!/^\s|\s$/.test(i.name), x.id + " " + i.id + " name not trimmed: " + JSON.stringify(i.name));
    });
  });
  assert.equal(S.byId("sessions").note, "Reimplemented from the indicator's observed behaviour; not the author's code.");
  assert.equal(S.byId("watermark").note, "");
  assert.equal(S.byId("nope"), null);
});

test("spot checks against TradingView's input lists", () => {
  assert.equal(inp("sessions", "in_44").defval, false);
  assert.equal(inp("sessions", "in_44").group, "London");
  assert.deepEqual(inp("sessions", "in_15").options, ["Border", "Highs & Lows", "All"]);
  assert.deepEqual(inp("sessions", "in_19").options, [1, 2, 3]);
  assert.equal(inp("ranges", "in_12").name, "Level");
  assert.equal(inp("ranges", "in_12").defval, 4);
  assert.deepEqual(["in_56", "in_57", "in_58", "in_59", "in_60"].map((k) => inp("ranges", k).defval), [15, 40, 20, 40, 40]);
  assert.match(inp("ranges", "in_55").tooltip, /prioritization/);
  const groups = [];
  S.byId("ampm").inputs.forEach((i) => { if (!groups.includes(i.group) && i.group !== "History" && i.group !== "Opens") groups.push(i.group); });
  assert.deepEqual(groups, ["AM", "AM OTT", "Lunch", "PM", "PM OTT"]);
  assert.equal(inp("watermark", "in_0").name, "Tittle");
  assert.equal(inp("watermark", "in_0").defval, "AG FX TRADING");
  assert.deepEqual(inp("watermark", "in_10").options, ["tiny", "small", "normal", "large", "huge", "auto"]);
  assert.equal(inp("watermark", "in_10").defval, "large");
  assert.equal(inp("watermark", "in_18").defval, "rgba(33,150,243,0)");
  assert.equal(inp("watermark", "in_12").defval, "rgba(0,0,0,0.7)");
  assert.equal(inp("fractals", "in_0").min, 2);
  assert.deepEqual(inp("fractals", "style_1"), { id: "style_1", name: "Up fractal", type: "color", defval: "rgba(255,255,255,0.75)", group: "Style" });
});

test("defaults are the inputs' defvals", () => {
  const d = S.defaults("ranges");
  assert.equal(Object.keys(d).length, 61);
  assert.equal(d.in_12, 4);
  assert.equal(d.in_0, false);
});

test("clean: unknown keys dropped, missing keys defaulted, bad values fall back", () => {
  const d = S.defaults("sessions");
  assert.deepEqual(S.clean("sessions", { junk: 1 }), d);
  assert.deepEqual(S.clean("sessions", null), d);
  assert.deepEqual(S.clean("sessions", "junk"), d);
  assert.equal(S.clean("sessions", { in_44: "yes" }).in_44, false);
  assert.equal(S.clean("sessions", { in_44: 1 }).in_44, false);
  assert.equal(S.clean("sessions", { in_44: true }).in_44, true);
  assert.equal(S.clean("sessions", { in_1: false }).in_1, false);
  assert.equal(S.clean("sessions", { in_19: 7 }).in_19, 1);
  assert.equal(S.clean("sessions", { in_19: "2" }).in_19, 2);
  assert.equal(S.clean("sessions", { in_19: "" }).in_19, 1);
  assert.equal(S.clean("sessions", { in_15: "Nope" }).in_15, "Border");
  assert.equal(S.clean("sessions", { in_15: "All" }).in_15, "All");
  assert.equal(S.clean("fractals", { in_0: 1 }).in_0, 2);
  assert.equal(S.clean("fractals", { in_0: 3.6 }).in_0, 4);
  assert.equal(S.clean("fractals", { in_1: 5 }).in_1, "3");
  assert.equal(S.clean("ranges", { in_56: "abc" }).in_56, 15);
  assert.equal(S.clean("ranges", { in_56: 12.5 }).in_56, 12.5);
  assert.equal(S.clean("ranges", { in_56: Infinity }).in_56, 15);
  assert.equal(S.clean("watermark", { in_7: 250 }).in_7, 100);
  assert.equal(S.clean("sessions", { in_3: "#ff9800" }).in_3, "rgba(255,152,0,1)");
  assert.equal(S.clean("sessions", { in_3: "rgba(1, 2, 3, .5)" }).in_3, "rgba(1,2,3,0.5)");
  assert.equal(S.clean("sessions", { in_3: "red" }).in_3, d.in_3);
  assert.equal(S.clean("sessions", { in_3: "rgba(300,0,0,1)" }).in_3, d.in_3);
  assert.equal(S.clean("watermark", { in_0: "x".repeat(500) }).in_0, "x".repeat(200));
  assert.equal(S.clean("watermark", { in_0: 42 }).in_0, "AG FX TRADING");
});

test("prefs: all five present, off unless stored as true", () => {
  const p = S.prefs(null);
  assert.deepEqual(Object.keys(p), ["watermark", "fractals", "ampm", "sessions", "ranges"]);
  S.LIST.forEach((x) => {
    assert.equal(p[x.id].on, false);
    assert.deepEqual(p[x.id].v, S.defaults(x.id));
  });
  const q = S.prefs({ ranges: { on: true, v: { in_12: 1 } } });
  assert.equal(q.ranges.on, true);
  assert.equal(q.ranges.v.in_12, 1);
  assert.equal(S.prefs({ ranges: { on: "true" } }).ranges.on, false);
  assert.deepEqual(S.prefs("junk"), p);
  assert.deepEqual(S.prefs({ ranges: "junk" }).ranges, p.ranges);
});

test("the preset is the defaults with the user's TradingView values on top", () => {
  const diff = (id) => { const a = S.preset(id), d = S.defaults(id); return Object.keys(d).filter((k) => a[k] !== d[k]).sort(); };
  const sessionsKeys = ["in_1", "in_3", "in_5", "in_7", "in_9", "in_11", "in_13", "in_4", "in_6", "in_8", "in_10", "in_12",
    "in_17", "in_19", "in_20", "in_21", "in_24", "in_34", "in_44", "in_49", "in_50", "in_59", "in_60", "in_61"];
  assert.deepEqual(diff("sessions"), sessionsKeys.slice().sort());
  const s = S.preset("sessions");
  assert.equal(s.in_3, "rgba(109,129,150,0.5)");
  assert.equal(s.in_17, "rgba(255,235,59,0.05)");
  assert.equal(s.in_19, 2);
  assert.equal(s.in_44, true);
  assert.deepEqual(diff("ranges"), ["in_4", "in_6", "in_7", "in_8", "in_9", "in_10", "in_12", "in_19"].sort());
  assert.equal(S.preset("ranges").in_6, "rgba(217,4,181,0.4)");
  assert.deepEqual(diff("watermark"), ["in_0", "in_1"]);
  assert.equal(S.preset("watermark").in_1, "AND 100% PATIENCE");
  assert.deepEqual(diff("fractals"), ["style_0", "style_1"]);
  assert.equal(S.preset("fractals").style_0, "rgba(0,0,0,0.07)");
  assert.deepEqual(S.preset("ampm"), S.defaults("ampm"));
  S.LIST.forEach((x) => assert.deepEqual(S.clean(x.id, S.preset(x.id)), S.preset(x.id), x.id));
  // a copy each time: changing one does not change the next
  S.preset("ampm").in_0 = "changed";
  assert.equal(S.preset("ampm").in_0, false);
});

test("colour helpers", () => {
  assert.deepEqual(S.parseColor("rgba(217,4,181,0.4)"), { r: 217, g: 4, b: 181, a: 0.4 });
  assert.deepEqual(S.parseColor("#FF9800"), { r: 255, g: 152, b: 0, a: 1 });
  assert.equal(S.parseColor("red"), null);
  assert.equal(S.parseColor(null), null);
  assert.equal(S.parseColor("rgba(1,2,3,1.5)"), null);
  assert.equal(S.rgba(217, 4, 181, 0.4), "rgba(217,4,181,0.4)");
});

test("the ranges Level inputs are capped at 0–10, the watermark cell size at 0–100", () => {
  ["in_12", "in_30", "in_48"].forEach((k) => {
    assert.equal(inp("ranges", k).min, 0, k);
    assert.equal(inp("ranges", k).max, 10, k);
    assert.equal(S.clean("ranges", { [k]: 1e15 })[k], 10, k);
    assert.equal(S.clean("ranges", { [k]: -3 })[k], 0, k);
    assert.equal(S.clean("ranges", { [k]: 7 })[k], 7, k);
  });
  assert.equal(S.prefs({ ranges: { on: true, v: { in_12: 1e15 } } }).ranges.v.in_12, 10);
  ["in_7", "in_8"].forEach((k) => {
    assert.equal(S.clean("watermark", { [k]: 1e9 })[k], 100, k);
    assert.equal(S.clean("watermark", { [k]: -1 })[k], 0, k);
  });
});

test("a port's hidden flag is kept only when stored as true; old data is visible", () => {
  assert.equal(S.prefs(null).ranges.hidden, false);
  assert.equal(S.prefs({ ranges: { on: true, v: {} } }).ranges.hidden, false);
  assert.equal(S.prefs({ ranges: { on: true, hidden: true } }).ranges.hidden, true);
  for (const junk of ["true", 1, null, {}, false]) assert.equal(S.prefs({ ranges: { hidden: junk } }).ranges.hidden, false, String(junk));
});
