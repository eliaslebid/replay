const { test, expect } = require("@playwright/test");
// Playwright scrolls a target into view before clicking it, so a control pushed below
// the window still "works" in every other spec. This one measures instead.
for (const vp of [{ width: 1440, height: 900 }, { width: 1000, height: 900 }]) {
  test("desktop " + vp.width + "x" + vp.height + ": the quick bar and the side panel end inside the window", async ({ page }) => {
    await page.setViewportSize(vp);
    await page.addInitScript(() => localStorage.clear());
    await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
    await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
    const m = await page.evaluate(() => ({
      h: window.innerHeight,
      quick: document.getElementById("quickbar").getBoundingClientRect().bottom,
      panel: document.querySelector(".panel").getBoundingClientRect().bottom,
      chart: document.getElementById("chart").getBoundingClientRect().height,
    }));
    expect(m.quick).toBeLessThanOrEqual(m.h + 0.5);
    expect(m.panel).toBeLessThanOrEqual(m.h + 0.5);
    expect(m.chart).toBeGreaterThan(300);
  });
}
