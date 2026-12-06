// A failed month fetch must not poison the cache: a later retry has to see the bars.
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../assets/js/data.js");

const PAYLOAD = { bars: 1, tf: 300, digits: 5, t: [1], o: [110000], h: [110010], l: [109990], c: [110005], z: "1" };

test("a failed month is fetched once more, then rejects, and is never cached", async () => {
  const saved = global.fetch;
  let calls = 0;
  try {
    global.fetch = () => { calls += 1; return Promise.reject(new Error("offline")); };
    await assert.rejects(D.loadChunk("EURUSD", "2025-03"), /could not load EURUSD\/2025-03/);
    assert.equal(calls, 2);
    calls = 0;
    global.fetch = () => { calls += 1; return Promise.resolve({ ok: false, status: 503, json: () => Promise.resolve({}) }); };
    await assert.rejects(D.loadChunk("EURUSD", "2025-03"), /could not load/);
    assert.equal(calls, 2);
    global.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(PAYLOAD) });
    const bars = await D.loadChunk("EURUSD", "2025-03");
    assert.equal(bars.length, 1);
    assert.equal(bars[0].close, 1.10005);
  } finally {
    global.fetch = saved;
  }
});

test("a month whose first fetch fails loads on the retry", async () => {
  const saved = global.fetch;
  let calls = 0;
  try {
    global.fetch = () => {
      calls += 1;
      return calls === 1 ? Promise.reject(new Error("connection reset"))
        : Promise.resolve({ ok: true, json: () => Promise.resolve(PAYLOAD) });
    };
    const bars = await D.loadChunk("GBPUSD", "2025-03");
    assert.equal(calls, 2);
    assert.equal(bars.length, 1);
  } finally {
    global.fetch = saved;
  }
});

test("decodeMonth emits volume when the payload has v", () => {
  const p = Object.assign({}, PAYLOAD, { bars: 3, t: [1, 1, 1], o: [110000, 1, 1], h: [110010, 1, 1],
    l: [109990, 1, 1], c: [110005, 1, 1], z: "111", vd: 2, v: [5985, -5895, 39346] });
  const bars = D.decodeMonth(p);
  assert.deepEqual(bars.map((b) => b.volume), [59.85, 0.9, 394.36]);
});

test("a payload without v has no volume key", () => {
  const bars = D.decodeMonth(PAYLOAD);
  assert.equal("volume" in bars[0], false);
});

test("aggregate sums volume into the folded bar", () => {
  const bars = [0, 1, 2].map((k) => ({ time: 900 * 10 + k * 300, open: 1, high: 1, low: 1, close: 1, session: 0, volume: k + 1 }));
  const out = D.aggregate(bars, 900);
  assert.equal(out.length, 1);
  assert.equal(out[0].volume, 6);
});

test("volumeDigits follows the chunk's vd", async () => {
  const saved = global.fetch;
  try {
    global.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(Object.assign({}, PAYLOAD, { v: [39338], vd: 5 })) });
    assert.equal(D.volumeDigits("XAUUSD"), 0);
    await D.loadChunk("XAUUSD", "2025-03");
    assert.equal(D.volumeDigits("XAUUSD"), 5);
  } finally {
    global.fetch = saved;
  }
});

const MANIFEST = {
  timeframes: [{ id: "1m", label: "M1", seconds: 60, m1: true }, { id: "5m", label: "M5", seconds: 300 },
    { id: "1h", label: "H1", seconds: 3600 }],
  instruments: [
    { symbol: "EURUSD", months: ["2025-02", "2025-03", "2025-04", "2025-05", "2025-06", "2025-07"], m1: true, m1_start: "2025-03-01" },
    { symbol: "XAUUSD", months: ["2025-03"] },
    // M5 reaches July, M1 stops in May (a refresh whose M1 step failed).
    { symbol: "GBPUSD", months: ["2025-02", "2025-03", "2025-04", "2025-05", "2025-06", "2025-07"], m1: true,
      m1_start: "2025-03-01", m1_end: "2025-05" },
  ],
};
function routed(routes, seen, fallback) {
  return (url) => {
    if (seen) seen.push(url.replace(/^.*data\//, ""));
    const hit = Object.keys(routes).find((k) => url.endsWith(k));
    const body = hit ? routes[hit] : fallback;
    return Promise.resolve(body ? { ok: true, json: () => Promise.resolve(body) } : { ok: false, status: 404, json: () => Promise.resolve({}) });
  };
}

test("M1 months load from the m1 folder and are cached apart from M5", async () => {
  const saved = global.fetch, seen = [];
  const m1 = Object.assign({}, PAYLOAD, { tf: 60, t: [29000000] });
  try {
    global.fetch = routed({ "EURUSD/m1/2025-04.json": m1, "EURUSD/2025-04.json": PAYLOAD }, seen);
    const a = await D.loadChunk("EURUSD", "2025-04", "1m");
    const b = await D.loadChunk("EURUSD", "2025-04");
    assert.equal(a[0].time, 29000000 * 60);
    assert.equal(b[0].time, 300);
    await D.loadChunk("EURUSD", "2025-04", "1m");
    await D.loadChunk("EURUSD", "2025-04", "5m");
    assert.deepEqual(seen, ["EURUSD/m1/2025-04.json", "EURUSD/2025-04.json"]);
  } finally {
    global.fetch = saved;
  }
});

test("the clock is M1 only when every symbol has M1 from the start date", async () => {
  const saved = global.fetch;
  try {
    global.fetch = routed({ "manifest.json": MANIFEST });
    await D.init();
  } finally {
    global.fetch = saved;
  }
  assert.equal(D.hasM1("EURUSD", "2025-03-01"), true);
  assert.equal(D.hasM1("EURUSD", "2025-02-28"), false);
  assert.equal(D.hasM1("XAUUSD", "2025-03-10"), false);
  assert.equal(D.hasM1("NOPE", "2025-03-10"), false);
  assert.equal(D.clockFor(["EURUSD"], "2025-03-10"), "m1");
  assert.equal(D.clockFor(["EURUSD", "XAUUSD"], "2025-03-10"), "m5");
  assert.equal(D.clockFor([], "2025-03-10"), "m5");
  assert.equal(D.baseSeconds("m1"), 60);
  assert.equal(D.baseSeconds("m5"), 300);
  assert.equal(D.baseSeconds(null), 300);
  assert.equal(D.tfOf("m1"), "1m");
  assert.equal(D.tfOf("m5"), "5m");
  assert.deepEqual(D.timeframes("m5").map((t) => t.id), ["5m", "1h"]);
  assert.deepEqual(D.timeframes("m1").map((t) => t.id), ["1m", "5m", "1h"]);
});

test("M1 stops at m1_end: the clock, the next month and the window all respect it", () => {
  // EURUSD has no m1_end: covered through its last M5 month, as before.
  assert.equal(D.hasM1("EURUSD", "2025-07-20"), true);
  assert.equal(D.nextMonth("EURUSD", "2025-06", "1m"), "2025-07");
  assert.equal(D.hasM1("GBPUSD", "2025-05-31"), true);
  assert.equal(D.hasM1("GBPUSD", "2025-06-02"), false);
  assert.equal(D.clockFor(["GBPUSD"], "2025-06-02"), "m5");
  assert.equal(D.clockFor(["EURUSD", "GBPUSD"], "2025-04-02"), "m1");
  assert.equal(D.nextMonth("GBPUSD", "2025-05", "1m"), null);
  assert.equal(D.nextMonth("GBPUSD", "2025-04", "1m"), "2025-05");
  assert.equal(D.nextMonth("GBPUSD", "2025-05"), "2025-06");
  assert.equal(D.nextMonth("GBPUSD", "2025-05", "5m"), "2025-06");
});

test("a 404 for a month the manifest does not list is an empty month; a listed one is an error", async () => {
  const saved = global.fetch, seen = [];
  try {
    global.fetch = routed({}, seen);
    assert.deepEqual(await D.loadChunk("GBPUSD", "2025-06", "1m"), []);   // past m1_end
    assert.deepEqual(await D.loadChunk("GBPUSD", "2025-09"), []);         // past the M5 months
    assert.deepEqual(seen, ["GBPUSD/m1/2025-06.json", "GBPUSD/2025-09.json"]);
    await assert.rejects(D.loadChunk("GBPUSD", "2025-04", "1m"), /could not load GBPUSD\/m1\/2025-04/);
  } finally {
    global.fetch = saved;
  }
});

test("loadWindow takes exactly the months asked for, at the asked timeframe", async () => {
  const saved = global.fetch, seen = [];
  try {
    global.fetch = routed({}, seen, PAYLOAD);
    await D.loadWindow("EURUSD", "2025-06", 0, 1, "1m");   // back 0: May is not asked for
    await D.loadWindow("EURUSD", "2025-02", 2, 0);         // months the instrument lacks are skipped
    await D.loadWindow("GBPUSD", "2025-05", 0, 1, "1m");   // June is past GBPUSD's m1_end
    assert.deepEqual(seen, ["EURUSD/m1/2025-06.json", "EURUSD/m1/2025-07.json", "EURUSD/2025-02.json",
      "GBPUSD/m1/2025-05.json"]);
  } finally {
    global.fetch = saved;
  }
});

test("aggregate leaves bars at the base unit alone and folds everything else", () => {
  const m1 = [0, 60, 120, 300].map((t) => ({ time: t, open: 1, high: 2, low: 0, close: 1, session: 0 }));
  assert.equal(D.aggregate(m1, 60, 60), m1);
  assert.equal(D.aggregate(m1, 300, 60).length, 2);
  assert.equal(D.aggregate(m1, 300), m1);
});
