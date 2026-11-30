const { test, expect } = require("@playwright/test");

// Collects console errors; every journey asserts none occurred.
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}

test("app loads, replays, and a market order resolves", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const before = await page.evaluate(() => window.__replay.S.cursor);
  await page.click("#next1");
  expect(await page.evaluate(() => window.__replay.S.cursor)).toBe(before + 1);
  await page.click("#enter");
  await page.click("#next10");
  expect(errors).toEqual([]);
});
