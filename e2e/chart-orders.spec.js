const { test, expect } = require("@playwright/test");
async function open(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}

test("right-click at a price offers limit/stop orders at that price", async ({ page }) => {
  await open(page);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.8, { button: "right" });
  const menu = page.locator("#ctxmenu");
  await expect(menu).toBeVisible();
  await expect(menu.locator("button")).toHaveCount(2);   // the two types valid at that price
  await expect(menu).toContainText("Buy limit");          // a click below price
  // Choosing an item only prefills the ticket; a misclick must never trade.
  await menu.locator("button", { hasText: "Buy limit" }).click();
  await expect(menu).toBeHidden();
  await expect(page.locator('#typeseg button[data-type="limit"]')).toHaveAttribute("aria-pressed", "true");
  expect(parseFloat(await page.inputValue("#entry"))).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__replay.session.book.orders.length)).toBe(0);
});

test("position tool → Place order prefills the ticket", async ({ page }) => {
  await open(page);
  await page.click('.rail button[data-tool="longPosition"]');
  const box = await page.locator("#chart").boundingBox();
  const cx = box.x + box.width * 0.7, cy = box.y + box.height * 0.5;
  // klinecharts swallows a click that lands inside its ~500 ms click window (double-click
  // detection), so space the three clicks the way a person would.
  for (const y of [cy, cy + 40, cy - 80]) {
    await page.mouse.click(cx, y);
    await page.waitForTimeout(600);
  }
  await expect(page.locator("#posPlace")).toBeVisible();
  await page.click("#posPlace");
  await expect(page.locator("#slMode")).toHaveValue("price");
  const sl = parseFloat(await page.inputValue("#slValue"));
  const entry = parseFloat(await page.inputValue("#entry"));
  expect(sl).toBeLessThan(entry);
});
