// A failed month fetch must not poison the cache: a later retry has to see the bars.
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../assets/js/data.js");

const PAYLOAD = { bars: 1, tf: 300, digits: 5, t: [1], o: [110000], h: [110010], l: [109990], c: [110005], z: "1" };

test("loadChunk does not cache a failed fetch", async () => {
  const saved = global.fetch;
  try {
    global.fetch = () => Promise.reject(new Error("offline"));
    assert.deepEqual(await D.loadChunk("EURUSD", "2025-03"), []);
    global.fetch = () => Promise.resolve({ ok: false, json: () => Promise.resolve({}) });
    assert.deepEqual(await D.loadChunk("EURUSD", "2025-03"), []);
    global.fetch = () => Promise.resolve({ ok: true, json: () => Promise.resolve(PAYLOAD) });
    const bars = await D.loadChunk("EURUSD", "2025-03");
    assert.equal(bars.length, 1);
    assert.equal(bars[0].close, 1.10005);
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
