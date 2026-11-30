const test = require("node:test");
const assert = require("node:assert/strict");
const K = require("../assets/js/calendar.js");
const ts = (s) => Date.parse(s) / 1000;

test("ET minutes respect DST", () => {
  assert.equal(K.etMinutes(ts("2025-01-15T12:00:00Z")), 7 * 60);   // EST, UTC-5
  assert.equal(K.etMinutes(ts("2025-07-15T11:00:00Z")), 7 * 60);   // EDT, UTC-4
});
test("FX day rolls at 17:00 New York", () => {
  assert.equal(K.fxDayKey(ts("2025-07-15T20:59:00Z")), "2025-07-15"); // 16:59 EDT
  assert.equal(K.fxDayKey(ts("2025-07-15T21:00:00Z")), "2025-07-16"); // 17:00 EDT
});
test("jumps find the next session starts", () => {
  const t0 = ts("2025-07-15T19:00:00Z"); // 15:00 EDT
  const bars = [];
  for (let k = 0; k < 24 * 12; k++) {
    const t = t0 + k * 300, m = K.etMinutes(t);
    bars.push({ time: t, session: m >= 120 && m < 300 ? 1 : m >= 420 && m < 660 ? 2 : 0 });
  }
  const at = (i) => new Date(bars[i].time * 1000).toISOString().slice(11, 16);
  assert.equal(at(K.nextJump(bars, 0, "dayOpen")), "21:00");  // 17:00 EDT
  assert.equal(at(K.nextJump(bars, 0, "asia")), "23:00");     // 19:00 EDT
  assert.equal(at(K.nextJump(bars, 0, "london")), "06:00");   // 02:00 EDT
  assert.equal(at(K.nextJump(bars, 0, "ny")), "11:00");       // 07:00 EDT
  assert.equal(K.nextJump(bars, 0, "session"), K.nextJump(bars, 0, "asia"));
});
