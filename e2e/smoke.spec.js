const { test, expect } = require("@playwright/test");

// Collects console errors; every journey asserts none occurred.
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}

test("app loads, replays, and placing an order raises no errors", async ({ page }) => {
  const errors = watchErrors(page);
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const before = await page.evaluate(() => window.__replay.S.cursor);
  await page.click("#next1");
  const preEnter = await page.evaluate(() => window.__replay.S.cursor);
  expect(preEnter).toBe(before + 1);
  await page.click("#enter");
  await page.click("#next10");
  // Read after the click so the error check runs once the replay has settled.
  expect(await page.evaluate(() => window.__replay.S.cursor)).toBe(preEnter + 10);
  expect(errors).toEqual([]);
});
