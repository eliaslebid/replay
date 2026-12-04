const { test, expect } = require("@playwright/test");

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
// klinecharts swallows a click inside its ~500 ms double-click window: space the clicks.
async function draw(page, tool, pts) {
  await page.click('.rail button[data-tool="' + tool + '"]');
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
