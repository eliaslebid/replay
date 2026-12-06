// The reference instrument (the dollar index) in the data layer, and the rule that reveals its bars.
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../assets/js/data.js");

const MANIFEST = {
  timeframes: [{ id: "1m", label: "M1", seconds: 60, m1: true }, { id: "5m", label: "M5", seconds: 300 }],
  instruments: [{ symbol: "EURUSD", months: ["2025-03"], m1: true, m1_start: "2025-03-01" }],
  reference: [{ symbol: "DXY", name: "US Dollar Index", digits: 3, months: ["2025-03"], m1: true, m1_start: "2025-03-03",
    jumps: [1741910400] }],
};

test("without a manifest there is no reference instrument", () => {
  assert.equal(D.reference(), null);
  assert.equal(D.instrument("DXY"), null);
});

test("the reference instrument is found by symbol but is not one of the instruments", async () => {
  const saved = global.fetch;
  try {
    global.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(MANIFEST) });
    await D.init();
  } finally {
    global.fetch = saved;
  }
  assert.equal(D.reference().symbol, "DXY");
  assert.equal(D.instrument("DXY"), D.reference());
  assert.deepEqual(D.manifest.instruments.map((i) => i.symbol), ["EURUSD"]);
  assert.equal(D.hasM1("DXY", "2025-03-03"), true);
  assert.equal(D.hasM1("DXY", "2025-03-02"), false);
  // The session clock is asked about the session's symbols only; DXY never decides it.
  assert.equal(D.clockFor(["EURUSD"], "2025-03-01"), "m1");
});

const bars = (len, times) => times.map((t) => ({ time: t * 60 }));   // times in minutes

test("a bar is revealed once it has closed at the clock: equal bar lengths", () => {
  const m5 = bars(300, [0, 5, 10, 15]);
  assert.equal(D.closedIdx(m5, 300, 0, 300), 0);      // the clock's own bar
  assert.equal(D.closedIdx(m5, 300, 10 * 60, 300), 2);
  assert.equal(D.closedIdx(m5, 300, 60 * 60, 300), 3);  // past the end: the last bar
  assert.equal(D.closedIdx(m5, 300, -5 * 60, 300), -1); // before the first bar
  assert.equal(D.closedIdx([], 300, 0, 300), -1);
});

test("an M5 bar on a 1-minute clock shows when its five minutes are over", () => {
  const m5 = bars(300, [0, 5, 10]);
  for (const minute of [0, 1, 2, 3]) assert.equal(D.closedIdx(m5, 300, minute * 60, 60), -1, "minute " + minute);
  assert.equal(D.closedIdx(m5, 300, 4 * 60, 60), 0);   // 00:04 closes at 00:05, with the 00:00 M5 bar
  assert.equal(D.closedIdx(m5, 300, 8 * 60, 60), 0);
  assert.equal(D.closedIdx(m5, 300, 9 * 60, 60), 1);
});

test("across a gap the last bar before it stays the revealed one", () => {
  const m1 = bars(60, [0, 1, 2, 200, 201]);   // the index is shut between 00:02 and 03:20
  assert.equal(D.closedIdx(m1, 60, 100 * 60, 60), 2);
  assert.equal(D.closedIdx(m1, 60, 200 * 60, 60), 3);
});
