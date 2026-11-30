const { test, expect } = require("@playwright/test");

async function open(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  return errors;
}
const R = (page, fn, arg) => page.evaluate(fn, arg);

test("two positions at once, both visible in the positions panel", async ({ page }) => {
  const errors = await open(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.001, targets: [{ price: p + 0.002, pct: 1 }], lots: 1 }), px);
  await R(page, (p) => window.__replay.place({ dir: "short", type: "limit", entry: p + 0.0008, sl: p + 0.0018, targets: [{ price: p - 0.0012, pct: 1 }], lots: 1 }), px);
  await expect(page.locator("#positions [data-tab=open] .count")).toHaveText("1");
  await expect(page.locator("#positions [data-tab=pending] .count")).toHaveText("1");
  expect(errors).toEqual([]);
});

test("balance = start + booked journal cash, to the cent", async ({ page }) => {
  await open(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.0005, targets: [{ price: p + 0.0005, pct: 1 }], lots: 1 }), px);
  for (let k = 0; k < 40; k++) await page.click("#next10");
  const { bal, start, sum } = await R(page, () => {
    const s = window.__replay.session;
    return { bal: window.__replay.state().realized + s.startBalance, start: s.startBalance,
      sum: s.journal.filter((r) => !r.legacy).reduce((a, r) => a + r.cash, 0) };
  });
  expect(Math.abs(bal - (start + sum))).toBeLessThan(0.005);
  await expect(page.locator("#acct .bal")).toContainText((Math.round(bal * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }));
});
