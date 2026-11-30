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
