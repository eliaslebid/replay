const { test, expect } = require("@playwright/test");
// With site data blocked, reading window.localStorage throws. The app then runs on an
// in-memory stub; it must stay usable and must not mistake "nothing stored" for
// "deleted in another tab".
test("the workspace stays usable when localStorage is blocked", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", { get() { throw new Error("blocked"); } });
  });
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const before = await page.evaluate(() => window.__replay.S.cursor);
  await page.click("#next1");
  await page.click("#next10");
  await page.click("#enter");
  await page.click("#next1");
  expect(await page.evaluate(() => window.__replay.S.cursor)).toBe(before + 12);
  expect(await page.evaluate(() => window.__replay.session.book.orders.length)).toBe(1);
  await expect(page.locator("#staleBanner")).toBeHidden();
  await expect(page.locator("#next1")).toBeEnabled();
  expect(errors).toEqual([]);
});
