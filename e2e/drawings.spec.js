const { test, expect } = require("@playwright/test");
const { answerNext } = require("./ask");
const { arm } = require("./arm");
const { panel } = require("./panel");

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
// Every journey asserts no console errors.
let errors;
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(() => { expect(errors).toEqual([]); });
// Clear storage once per test, not on every navigation, so reload keeps what was drawn.
async function open(page, sym) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?sym=" + (sym || "EURUSD") + "&tf=5m&from=2025-03-03&at=200");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
// Space the clicks the way a person would; a finished drawing is recorded a tick after its last click.
async function draw(page, tool, pts) {
  await arm(page, tool);
  const box = await page.locator("#chart").boundingBox();
  for (const [fx, fy] of pts) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(600);
  }
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const names = (page) => R(page, () => window.__replay.drawings().map((d) => d.name));
const mounted = (page) => R(page, () => window.__replay.drawings()
  .filter((d) => window.__replay.chart.getOverlayById(d.id)).length);

test("three drawings survive a reload", async ({ page }) => {
  await open(page);
  await draw(page, "segment", [[0.4, 0.4], [0.6, 0.3]]);
  await draw(page, "fvgBox", [[0.45, 0.55], [0.6, 0.65]]);
  await draw(page, "fibonacciLine", [[0.5, 0.7], [0.65, 0.35]]);
  expect(await names(page)).toEqual(["segment", "fvgBox", "fibonacciLine"]);
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await names(page)).toEqual(["segment", "fvgBox", "fibonacciLine"]);
  expect(await mounted(page)).toBe(3);
  await expect(page.locator("#tree li")).toHaveCount(3);
});

test("⌘Z removes the last drawing and ⇧⌘Z restores it", async ({ page }) => {
  await open(page);
  await draw(page, "segment", [[0.4, 0.4], [0.6, 0.3]]);
  await draw(page, "horizontalStraightLine", [[0.5, 0.5]]);
  await page.keyboard.press("Meta+z");
  expect(await names(page)).toEqual(["segment"]);
  expect(await mounted(page)).toBe(1);
  await page.keyboard.press("Meta+Shift+z");
  expect(await names(page)).toEqual(["segment", "horizontalStraightLine"]);
  expect(await mounted(page)).toBe(2);
});

test("hide, lock and remove from the tree", async ({ page }) => {
  await open(page);
  await draw(page, "segment", [[0.4, 0.4], [0.6, 0.3]]);
  const id = await R(page, () => window.__replay.drawings()[0].id);
  await panel(page, "drawings");
  await page.click('#tree li button[data-act="visible"]');
  expect(await R(page, (i) => window.__replay.chart.getOverlayById(i).visible, id)).toBe(false);
  await page.click('#tree li button[data-act="visible"]');
  expect(await R(page, (i) => window.__replay.chart.getOverlayById(i).visible, id)).toBe(true);
  await page.click('#tree li button[data-act="lock"]');
  expect(await R(page, (i) => window.__replay.chart.getOverlayById(i).lock, id)).toBe(true);
  expect(await R(page, () => window.__replay.drawings()[0].lock)).toBe(true);
  await page.click('#tree li button[data-act="remove"]');
  expect(await names(page)).toEqual([]);
  expect(await R(page, (i) => window.__replay.chart.getOverlayById(i), id)).toBeNull();
});

test("dragging an unlocked line records a modify that undo reverts; a locked line does not move", async ({ page }) => {
  await open(page);
  await draw(page, "horizontalStraightLine", [[0.5, 0.5]]);
  const box = await page.locator("#chart").boundingBox();
  const y = box.y + box.height * 0.5, x = box.x + box.width * 0.5;
  const v0 = await R(page, () => window.__replay.drawings()[0].points[0].value);
  const drag = async () => {
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x, y + 30, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(300);
  };
  await drag();
  const v1 = await R(page, () => window.__replay.drawings()[0].points[0].value);
  expect(v1).not.toBe(v0);
  await page.keyboard.press("Meta+z");
  expect(await R(page, () => window.__replay.drawings()[0].points[0].value)).toBe(v0);
  await panel(page, "drawings");
  await page.click('#tree li button[data-act="lock"]');
  await drag();
  expect(await R(page, () => window.__replay.drawings()[0].points[0].value)).toBe(v0);
});

test("each symbol shows its own drawings", async ({ page }) => {
  await open(page);
  await draw(page, "segment", [[0.4, 0.4], [0.6, 0.3]]);
  await page.selectOption("#symbol", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await names(page)).toEqual([]);
  expect(await R(page, () => window.__replay.chart.getOverlayById(window.__replay.session.drawings.EURUSD[0].id))).toBeNull();
  await page.selectOption("#symbol", "EURUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await names(page)).toEqual(["segment"]);
  // A symbol switch keeps the session clock (bar 200, where the segment was made),
  // so the segment is back on the chart at once.
  expect(await R(page, () => window.__replay.S.cursor)).toBe(200);
  expect(await mounted(page)).toBe(1);
  // It still shows only from the bar it was made on.
  await page.click("#prev1");
  expect(await mounted(page)).toBe(0);
  await page.click("#next1");
  expect(await mounted(page)).toBe(1);
});

test("a position saved by 0.6.0 as three clicked points still mounts, with its entry, stop and target", async ({ page }) => {
  await open(page);
  const t = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor - 40].time * 1000);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  // Entry, stop and target as the old three-click tool stored them (stop and target at later bars).
  const old = { id: "legacy1", name: "longPosition", styles: null, lock: false, visible: true, extendData: null, madeAt: null,
    points: [{ timestamp: t, value: px }, { timestamp: t + 20 * 300000, value: px - 0.001 }, { timestamp: t + 30 * 300000, value: px + 0.002 }] };
  await R(page, (d) => {
    const key = "smcreplay.s." + window.__replay.session.id, s = JSON.parse(localStorage.getItem(key));
    s.drawings = { EURUSD: [d] };
    s.rev = (s.rev || 0);
    localStorage.setItem(key, JSON.stringify(s));
  }, old);
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const ov = await R(page, () => window.__replay.chart.getOverlayById("legacy1"));
  expect(ov.name).toBe("longPosition");
  expect(ov.points[0]).toEqual(old.points[0]);
  expect(ov.points[1].value).toBeCloseTo(px - 0.001, 9);
  expect(ov.points[2].value).toBeCloseTo(px + 0.002, 9);
  expect(ov.points[1].timestamp).toBe(t + 30 * 300000);   // the box runs to the later of the two old clicks
  expect(await R(page, () => window.__replay.drawings()[0].points)).toEqual(old.points);   // nothing is rewritten on load
});

test("double-clicking a label edits its text as one undoable change", async ({ page }) => {
  await open(page);
  await answerNext(page, "First");
  await draw(page, "textLabel", [[0.45, 0.3]]);
  expect(await R(page, () => window.__replay.drawings()[0].extendData)).toBe("First");
  const box = await page.locator("#chart").boundingBox();
  await answerNext(page, "Second");
  await page.mouse.dblclick(box.x + box.width * 0.45 + 10, box.y + box.height * 0.3 + 10);   // the box hangs below-right of its anchor
  await page.waitForTimeout(300);
  expect(await R(page, () => window.__replay.drawings()[0].extendData)).toBe("Second");
  expect(await R(page, () => window.__replay.chart.getOverlayById(window.__replay.drawings()[0].id).extendData)).toBe("Second");
  await page.keyboard.press("Meta+z");
  expect(await R(page, () => window.__replay.drawings()[0].extendData)).toBe("First");
});
