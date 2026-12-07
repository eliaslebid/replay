// tvwatermark.js: the AG FX watermark as two text tables (spec §9).
const test = require("node:test");
const assert = require("node:assert/strict");
const W = require("../assets/js/tvwatermark.js");

const DEFAULTS = {
  in_0: "AG FX TRADING", in_1: "PATIENCE  |  DISCIPLINE  |  FEARLESS", in_2: true,
  in_3: "top", in_4: "center", in_5: "bottom", in_6: "center", in_7: 0, in_8: 0,
  in_9: "rgba(0,0,0,1)", in_10: "large", in_11: "center",
  in_12: "rgba(0,0,0,0.7)", in_13: "normal", in_14: "center",
  in_15: "rgba(0,0,0,0.7)", in_16: "normal", in_17: "center",
  in_18: "rgba(33,150,243,0)",
};
const ts = (iso) => Date.parse(iso) / 1000;
function ctx(lastIso, tfSec = 3600, extra = {}) {
  const t = ts(lastIso);
  return { candles: [{ time: t - tfSec, open: 1, high: 1, low: 1, close: 1 }, { time: t, open: 1, high: 1, low: 1, close: 1 }],
    tfSec, intraday: true, symbol: "EURUSD", ...extra };
}
const vals = (over = {}) => ({ ...DEFAULTS, ...over });

test("SIZE_PX is Pine's text sizes", () => {
  assert.deepEqual(W.SIZE_PX, { tiny: 8, small: 10, normal: 14, large: 20, huge: 36, auto: 14 });
});

test("defaults: the text table on top, the symbol table at the bottom", () => {
  const m = W.model(ctx("2026-12-03T14:00:00Z"), vals());
  const cell = (text, color, size) => ({ text, color, size, align: "center", bg: "rgba(33,150,243,0)", widthPct: 0, heightPct: 0 });
  assert.deepEqual(m, { tables: [
    { pos: "top_center", cells: [cell("AG FX TRADING", "rgba(0,0,0,1)", 20), cell("PATIENCE  |  DISCIPLINE  |  FEARLESS", "rgba(0,0,0,0.7)", 14)] },
    { pos: "bottom_center", cells: [cell("3/12/2026", "rgba(0,0,0,0.7)", 14), cell("EURUSD | 60M", "rgba(0,0,0,0.7)", 14)] },
  ] });
});

test("Show Symbol Info off leaves only the text table", () => {
  const m = W.model(ctx("2026-12-03T14:00:00Z"), vals({ in_2: false }));
  assert.equal(m.tables.length, 1);
  assert.equal(m.tables[0].cells[0].text, "AG FX TRADING");
});

test("positions, sizes, colours, alignment and cell size follow the inputs", () => {
  const m = W.model(ctx("2026-12-03T14:00:00Z"), vals({
    in_3: "middle", in_4: "left", in_5: "top", in_6: "right", in_7: 30, in_8: 12,
    in_9: "rgba(1,2,3,1)", in_10: "huge", in_11: "left", in_13: "tiny", in_14: "right",
    in_15: "rgba(4,5,6,0.5)", in_16: "small", in_17: "left", in_18: "rgba(7,8,9,1)",
  }));
  assert.equal(m.tables[0].pos, "middle_left");
  assert.equal(m.tables[1].pos, "top_right");
  const [title, sub] = m.tables[0].cells;
  assert.deepEqual([title.color, title.size, title.align], ["rgba(1,2,3,1)", 36, "left"]);
  assert.deepEqual([sub.size, sub.align], [8, "right"]);
  for (const c of m.tables[1].cells) assert.deepEqual([c.color, c.size, c.align], ["rgba(4,5,6,0.5)", 10, "left"]);
  for (const t of m.tables) for (const c of t.cells) {
    assert.equal(c.widthPct, 30);
    assert.equal(c.heightPct, 12);
    assert.equal(c.bg, "rgba(7,8,9,1)");
  }
});

test("period text", () => {
  const info = (tfSec, intraday) => W.model(ctx("2026-12-03T14:00:00Z", tfSec, { intraday }), vals()).tables[1].cells[1].text;
  assert.equal(info(300, true), "EURUSD | 5M");
  assert.equal(info(900, true), "EURUSD | 15M");
  assert.equal(info(14400, true), "EURUSD | 240M");
  assert.equal(info(86400, false), "EURUSD | D");
  assert.equal(info(604800, false), "EURUSD | W");
  assert.equal(info(2678400, false), "EURUSD | M");
});

test("date: the last candle's close in New York, the weekend closure shown as the Sunday reopen", () => {
  const date = (iso, tfSec = 3600) => W.model(ctx(iso, tfSec), vals()).tables[1].cells[0].text;
  assert.equal(date("2026-12-04T21:00:00Z"), "6/12/2026");   // Friday 16:00 NY, closes 17:00
  assert.equal(date("2026-12-04T15:00:00Z"), "4/12/2026");   // Friday 10:00 NY
  assert.equal(date("2026-12-06T23:00:00Z"), "6/12/2026");   // closes Sunday 19:00 NY
});

test("date on MN: 17:00 New York on the last day of the candle's own month, then the weekend rule", () => {
  // an MN candle's time is 17:00 New York on the previous month's last day
  const date = (iso) => W.model(ctx(iso, 2592000, { intraday: false }), vals()).tables[1].cells[0].text;
  assert.equal(date("2026-11-30T22:00:00Z"), "31/12/2026");   // December 2026: Thursday 31st
  assert.equal(date("2028-01-31T22:00:00Z"), "29/2/2028");    // February 2028 (leap): Tuesday 29th
  assert.equal(date("2027-01-31T22:00:00Z"), "28/2/2027");    // February 2027: Sunday 28th, the reopen itself
  assert.equal(date("2026-09-30T21:00:00Z"), "1/11/2026");    // October 2026 ends on a Saturday: the Sunday reopen
});

test("no candles gives no tables", () => {
  assert.deepEqual(W.model({ candles: [], tfSec: 3600, intraday: true, symbol: "EURUSD" }, vals()), { tables: [] });
});
