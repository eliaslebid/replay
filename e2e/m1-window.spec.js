const { test, expect } = require("@playwright/test");
const W = require("../tests/fixtures/m1-window.json");
const R = (page, fn, arg) => page.evaluate(fn, arg);

async function trade(page, clock) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=" + W.symbol + "&from=" + W.date + "&clk=" + clock + "&at=" + W[clock].at);
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(W[clock].placedTs);
  expect(await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close)).toBe(W.order.entry);
  await R(page, (o) => window.__replay.place({ dir: o.dir, type: "market", entry: o.entry, sl: o.sl, targets: o.targets, lots: 1 }), W.order);
  for (let k = 0; k < 8; k++) {
    await page.click("#next10");
    if (await R(page, () => window.__replay.session.journal.length)) break;
  }
  expect(errors).toEqual([]);
  return R(page, () => window.__replay.session.journal[0]);
}

test("on the M5 clock the ambiguous bar is booked as the stop", async ({ page }) => {
  const row = await trade(page, "m5");
  expect(row.clock).toBe("m5");
  expect(row.r).toBeLessThan(0);
  expect(row.ambiguousBars).toBeGreaterThanOrEqual(1);
  expect(row.r).toBeCloseTo(W.m5.expected.r, 6);
});

test("on the M1 clock the same order books its target", async ({ page }) => {
  const row = await trade(page, "m1");
  expect(row.clock).toBe("m1");
  expect(row.r).toBeGreaterThan(0);
  expect(row.ambiguousBars).toBe(0);
  expect(row.r).toBeCloseTo(W.m1.expected.r, 6);
  expect(row.exitTime).toBe(W.m1.bars[W.m1.expected.exitIdx].t);
});
