// node --test tests/fill.test.js   — the fill model is the one piece that must not flatter you.
const test = require("node:test");
const assert = require("node:assert/strict");
const F = require("../assets/js/fill.js");

const PIP = 0.0001;
const bar = (open, high, low, close) => ({ open, high, low, close });
const order = (o) => Object.assign({ dir: "long", placedIdx: 0 }, o);

test("order type follows entry vs the placement close", () => {
  assert.equal(F.orderType("long", 1.1, 1.1, PIP), "market");
  assert.equal(F.orderType("long", 1.099, 1.1, PIP), "limit");
  assert.equal(F.orderType("long", 1.101, 1.1, PIP), "stop");
  assert.equal(F.orderType("short", 1.101, 1.1, PIP), "limit");
  assert.equal(F.orderType("short", 1.099, 1.1, PIP), "stop");
});

test("a limit away from price never fills if price never gets there (the old bug)", () => {
  // Long limit 20 pips under; price rallies straight to the 'target'.
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.103, 1.0995, 1.102), bar(1.102, 1.106, 1.101, 1.105)];
  const t = order({ type: "limit", entry: 1.098, sl: 1.097, tp: 1.104 });
  const s = F.resolve(t, bars, 2);
  assert.equal(s.status, "pending");
  assert.equal(s.fillIdx, -1);
});

test("a limit fills on the later bar that touches it, and resolves after", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1, 1.0985, 1.099), bar(1.099, 1.105, 1.0985, 1.104)];
  const t = order({ type: "limit", entry: 1.099, sl: 1.098, tp: 1.104 });
  const s = F.resolve(t, bars, 2);
  assert.equal(s.fillIdx, 1);
  assert.equal(s.status, "closed");
  assert.equal(s.reason, "target");
  assert.equal(s.exitIdx, 2);
});

test("fill bar: target is never credited, stop is", () => {
  // Fill bar spans entry AND target: not a win.
  const tgt = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.105, 1.0989, 1.1)];
  const t = order({ type: "limit", entry: 1.099, sl: 1.098, tp: 1.104 });
  assert.equal(F.resolve(t, tgt, 1).status, "open");
  // Fill bar spans entry AND stop: a loss on the spot.
  const stp = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1, 1.0975, 1.0985)];
  const s = F.resolve(t, stp, 1);
  assert.equal(s.status, "closed");
  assert.equal(s.reason, "stop");
  assert.equal(s.exitIdx, 1);
});

test("pending order is cancelled when a bar closes beyond the stop first", () => {
  // Long stop order above at 1.102, stop 1.099: price falls and closes under the stop untouched.
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1005, 1.0985, 1.0988)];
  const t = order({ type: "stop", entry: 1.102, sl: 1.099, tp: 1.108 });
  const s = F.resolve(t, bars, 1);
  assert.equal(s.status, "cancelled");
  assert.equal(s.reason, "invalidated");
});

test("stop order gapping through the entry fills at the open", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.103, 1.104, 1.1025, 1.1035)];
  const t = order({ type: "stop", entry: 1.102, sl: 1.1, tp: 1.11 });
  const s = F.resolve(t, bars, 1);
  assert.equal(s.fillPrice, 1.103);
});

test("market order fills at placement and resolves from the next bar, stop first", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.105, 1.0985, 1.1)];
  const t = order({ type: "market", entry: 1.1, sl: 1.099, tp: 1.104 });
  const s = F.resolve(t, bars, 1);
  assert.equal(s.fillIdx, 0);
  assert.equal(s.reason, "stop"); // bar spans both -> stop
});

test("resolve never reads past `to` (no future in the live view)", () => {
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.105, 1.1, 1.104)];
  const t = order({ type: "market", entry: 1.1, sl: 1.099, tp: 1.104 });
  assert.equal(F.resolve(t, bars, 1).status, "open");
  assert.equal(F.resolve(t, bars, 2).status, "closed");
});

test("a stop edit applies from the next bar only — it cannot rewrite seen bars", () => {
  // Long market at 1.100, stop 1.099. Bar 1 dips to 1.0995, bar 2 rallies.
  // Moving the stop to 1.1 (breakeven) while viewing bar 2 must NOT stop out on bar 1.
  const bars = [bar(1.1, 1.1, 1.1, 1.1), bar(1.1, 1.1005, 1.0995, 1.1003), bar(1.1003, 1.102, 1.1002, 1.1018),
    bar(1.1018, 1.1019, 1.0999, 1.1)];
  const t = order({ type: "market", entry: 1.1, sl: 1.099, tp: 1.106, edits: [{ idx: 2, sl: 1.1 }] });
  assert.equal(F.resolve(t, bars, 2).status, "open");
  const s = F.resolve(t, bars, 3);
  assert.equal(s.status, "closed");
  assert.equal(s.exitIdx, 3);
  assert.equal(s.exitLevel, 1.1); // stopped at breakeven, on the bar after the edit
});
