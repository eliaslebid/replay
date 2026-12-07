const { test, expect } = require("@playwright/test");
// Playwright scrolls a target into view before clicking it, so a control pushed below
// the window still "works" in every other spec. This one measures instead.
for (const vp of [{ width: 1440, height: 900 }, { width: 1000, height: 900 }]) {
  test("desktop " + vp.width + "x" + vp.height + ": the positions and the side panel end inside the window", async ({ page }) => {
    await page.setViewportSize(vp);
    await page.addInitScript(() => localStorage.clear());
    await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
    await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
    const m = await page.evaluate(() => ({
      h: window.innerHeight,
      pos: document.getElementById("positions").getBoundingClientRect().bottom,
      panel: document.querySelector(".panel").getBoundingClientRect().bottom,
      panelRight: document.querySelector(".panel").getBoundingClientRect().right,
      dock: document.getElementById("dock").getBoundingClientRect().toJSON(),
      w: window.innerWidth,
      chart: document.getElementById("chart").getBoundingClientRect().height,
    }));
    expect(m.pos).toBeLessThanOrEqual(m.h + 0.5);
    expect(m.panel).toBeLessThanOrEqual(m.h + 0.5);
    // the dock to the right of the panel, ending inside the window
    expect(m.dock.left).toBeGreaterThanOrEqual(m.panelRight - 0.5);
    expect(m.dock.right).toBeLessThanOrEqual(m.w + 0.5);
    expect(m.dock.bottom).toBeLessThanOrEqual(m.h + 0.5);
    expect(m.dock.width).toBeGreaterThan(30);
    expect(m.chart).toBeGreaterThan(300);
  });
}

test("the chart is pane 0 of one", async ({ page }) => {
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await expect(page.locator("#panes.n1 > .pane.active > #chart")).toHaveCount(1);
  const p = await page.evaluate(() => {
    const r = window.__replay, list = r.panes();
    return { n: list.length, first: list[0], same: r.S === window.__replay.S && r.S.cursor === list[0].cursor,
      chart: typeof r.chart.getDataList === "function" };
  });
  expect(p.n).toBe(1);
  expect(p.first).toMatchObject({ k: 0, active: true, symbol: "EURUSD", tf: "5m", cursor: 600 });
  expect(p.same).toBe(true);
  expect(p.chart).toBe(true);
});
