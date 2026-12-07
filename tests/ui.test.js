const test = require("node:test");
const assert = require("node:assert");
const UI = require("../assets/js/ui.js");

test("monthGrid: six weeks, Monday first, days outside the data are disabled", () => {
  const g = UI.monthGrid(2025, 2, "2025-03-03", "2025-03-28");
  assert.strictEqual(g.length, 42);
  assert.deepStrictEqual(g[0], { iso: "2025-02-24", day: 24, inMonth: false, disabled: true });
  assert.deepStrictEqual(g[5], { iso: "2025-03-01", day: 1, inMonth: true, disabled: true });
  assert.deepStrictEqual(g[7], { iso: "2025-03-03", day: 3, inMonth: true, disabled: false });
  assert.strictEqual(g[32].iso, "2025-03-28");
  assert.strictEqual(g[32].disabled, false);
  assert.strictEqual(g[33].disabled, true);
  assert.strictEqual(g[41].iso, "2025-04-06");
  assert.ok(UI.monthGrid(2024, 1, "", "").every((c) => !c.disabled));
  assert.strictEqual(UI.monthGrid(2024, 1, "", "").filter((c) => c.inMonth).length, 29);
});

test("dates: labels, parsing, formatting", () => {
  assert.strictEqual(UI.dateLabel("2025-03-03"), "Mon 3 Mar 2025");
  assert.strictEqual(UI.dateLabel("2023-07-05"), "Wed 5 Jul 2023");
  assert.strictEqual(UI.dateLabel(""), "");
  assert.strictEqual(UI.dateLabel("03.03.2025"), "");
  assert.deepStrictEqual(UI.parseIso("2025-12-31"), { y: 2025, m: 11, d: 31 });
  assert.strictEqual(UI.parseIso("nope"), null);
  assert.strictEqual(UI.isoDate(2025, 0, 9), "2025-01-09");
});

test("hex: three and six digits, rgb(), and nothing else", () => {
  assert.strictEqual(UI.hex("#ABC"), "#aabbcc");
  assert.strictEqual(UI.hex("4cc286"), "#4cc286");
  assert.strictEqual(UI.hex(" #E0687A "), "#e0687a");
  assert.strictEqual(UI.hex("rgb(76, 194, 134)"), "#4cc286");
  assert.strictEqual(UI.hex("rgba(0 0 0 / 50%)"), "#000000");
  assert.strictEqual(UI.hex("rgb(300, 0, 0)"), null);
  assert.strictEqual(UI.hex("red"), null);
  assert.strictEqual(UI.hex("#12345"), null);
  assert.strictEqual(UI.hex(null), null);
});

test("nextIndex skips disabled items and wraps", () => {
  const items = [{}, { disabled: true }, {}, {}];
  assert.strictEqual(UI.nextIndex(items, 0, 1), 2);
  assert.strictEqual(UI.nextIndex(items, 3, 1), 0);
  assert.strictEqual(UI.nextIndex(items, 2, -1), 0);
  assert.strictEqual(UI.nextIndex(items, 0, -1), 3);
  assert.strictEqual(UI.nextIndex(items, -1, 1), 0);
  assert.strictEqual(UI.nextIndex([{ disabled: true }], 0, 1), -1);
  assert.strictEqual(UI.nextIndex([], 0, 1), -1);
});

test("typeAhead finds the next label with the prefix, after the current item", () => {
  const items = [{ label: "Research" }, { label: "Light" }, { label: "Medium" }, { label: "Left", disabled: true }, { label: "London" }];
  assert.strictEqual(UI.typeAhead(items, -1, "l"), 1);
  assert.strictEqual(UI.typeAhead(items, 1, "l"), 4);
  assert.strictEqual(UI.typeAhead(items, 4, "L"), 1);
  assert.strictEqual(UI.typeAhead(items, 0, "me"), 2);
  assert.strictEqual(UI.typeAhead(items, 0, "z"), -1);
  assert.strictEqual(UI.typeAhead(items, 0, ""), -1);
});

test("place: under the anchor, over it when there is no room, never outside the window", () => {
  assert.deepStrictEqual(UI.place({ left: 100, top: 40, bottom: 70 }, 200, 300, 1000, 800, 6), { left: 100, top: 76, up: false });
  assert.deepStrictEqual(UI.place({ left: 100, top: 700, bottom: 730 }, 200, 300, 1000, 800, 6), { left: 100, top: 394, up: true });
  assert.deepStrictEqual(UI.place({ left: 900, top: 40, bottom: 70 }, 200, 300, 1000, 800, 6), { left: 792, top: 76, up: false });
  assert.deepStrictEqual(UI.place({ left: -20, top: 40, bottom: 70 }, 200, 300, 1000, 800, 6), { left: 8, top: 76, up: false });
  // Too tall for either side: it stays below and is pulled up to fit.
  assert.deepStrictEqual(UI.place({ left: 100, top: 200, bottom: 230 }, 200, 700, 1000, 800, 6), { left: 100, top: 92, up: false });
});

test("splitKey reads a trailing shortcut out of a title", () => {
  assert.deepStrictEqual(UI.splitKey("Play/pause (P)"), { text: "Play/pause", key: "P" });
  assert.deepStrictEqual(UI.splitKey("Redo (⇧⌘Z)"), { text: "Redo", key: "⇧⌘Z" });
  assert.deepStrictEqual(UI.splitKey("Magnet: off (click to cycle)"), { text: "Magnet: off (click to cycle)", key: "" });
  assert.deepStrictEqual(UI.splitKey("Light theme"), { text: "Light theme", key: "" });
  assert.deepStrictEqual(UI.splitKey(""), { text: "", key: "" });
});

test("monthInRange: a month counts when one of its days is inside the data; an empty bound is no bound", () => {
  assert.strictEqual(UI.monthInRange(2025, 2, "2025-03-03", "2025-03-28"), true);
  assert.strictEqual(UI.monthInRange(2025, 1, "2025-03-03", "2025-03-28"), false);   // February ends before min
  assert.strictEqual(UI.monthInRange(2025, 3, "2025-03-03", "2025-03-28"), false);   // April starts after max
  assert.strictEqual(UI.monthInRange(2025, 1, "2025-02-28", "2025-03-28"), true);    // its last day is min
  assert.strictEqual(UI.monthInRange(2025, 3, "2025-03-03", "2025-04-01"), true);    // its first day is max
  assert.strictEqual(UI.monthInRange(2025, 11, "2025-03-03", "2026-01-05"), true);
  assert.strictEqual(UI.monthInRange(2026, 1, "2025-03-03", "2026-01-05"), false);
  assert.strictEqual(UI.monthInRange(1999, 0, "", ""), true);
  assert.strictEqual(UI.monthInRange(1999, 0, "2025-03-03", ""), false);
  assert.strictEqual(UI.monthInRange(2099, 0, "", "2025-03-28"), false);
});

test("clampIso and nearestDay: the enabled day of a month closest to a date", () => {
  assert.strictEqual(UI.clampIso("2025-03-01", "2025-03-03", "2025-03-28"), "2025-03-03");
  assert.strictEqual(UI.clampIso("2025-04-01", "2025-03-03", "2025-03-28"), "2025-03-28");
  assert.strictEqual(UI.clampIso("2025-03-10", "", ""), "2025-03-10");
  assert.strictEqual(UI.nearestDay(2025, 2, "2025-03-10", "2025-03-03", "2025-03-28"), "2025-03-10");
  assert.strictEqual(UI.nearestDay(2025, 2, "2025-03-01", "2025-03-03", "2025-03-28"), "2025-03-03");
  assert.strictEqual(UI.nearestDay(2025, 2, "2025-03-31", "2025-03-03", "2025-03-28"), "2025-03-28");
  assert.strictEqual(UI.nearestDay(2025, 3, "2025-04-01", "2025-03-03", "2025-03-28"), "");   // no enabled day in April
  assert.strictEqual(UI.nearestDay(2025, 1, "2025-02-01", "2025-02-28", "2025-03-28"), "2025-02-28");
  assert.strictEqual(UI.nearestDay(2024, 1, "2024-02-29", "", ""), "2024-02-29");
  assert.strictEqual(UI.nearestDay(2025, 2, "2025-02-27", "", ""), "2025-03-01");   // a date outside the month lands in it
});

test("propBars: how much of each floor's room equity has used, and how far balance is to the target", () => {
  const f = { start: 100000, dayRef: 100000, dailyFloor: 95000, maxFloor: 90000, target: 110000, equity: 100000, balance: 100000 };
  assert.deepStrictEqual(UI.propBars(f), { daily: 0, max: 0, target: 0 });
  // $1,000 under water: a fifth of the day's $5,000 and a tenth of the $10,000 overall
  assert.deepStrictEqual(UI.propBars({ ...f, equity: 99000, balance: 99000 }), { daily: 20, max: 10, target: 0 });
  // the daily floor re-anchors on the day's reference, the max floor does not
  assert.deepStrictEqual(UI.propBars({ ...f, dayRef: 102000, dailyFloor: 97000, equity: 101000, balance: 101000 }), { daily: 20, max: 0, target: 10 });
  // the target follows balance (prop.js passes on balance); floating profit does not fill it
  assert.strictEqual(UI.propBars({ ...f, equity: 108000, balance: 100000 }).target, 0);
  assert.strictEqual(UI.propBars({ ...f, balance: 104000, equity: 104000 }).target, 40);
  // past either end the bar is clamped
  assert.deepStrictEqual(UI.propBars({ ...f, equity: 80000, balance: 80000 }), { daily: 100, max: 100, target: 0 });
  assert.strictEqual(UI.propBars({ ...f, balance: 125000, equity: 125000 }).target, 100);
  // no target: no bar; nonsense in, an empty bar out
  assert.strictEqual(UI.propBars({ ...f, target: null }).target, null);
  assert.deepStrictEqual(UI.propBars({ ...f, equity: NaN, balance: NaN }), { daily: 0, max: 0, target: 0 });
  assert.deepStrictEqual(UI.propBars({ ...f, dailyFloor: 100000, maxFloor: 100000, target: 100000 }), { daily: 0, max: 0, target: 0 });
  // one decimal is enough for a 4px bar
  assert.strictEqual(UI.propBars({ ...f, equity: 99333, balance: 99333 }).daily, 13.3);
});
