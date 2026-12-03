const { test, expect } = require("@playwright/test");

function seed() {
  const t0 = Date.parse("2025-03-03T08:00:00Z") / 1000;
  const rs = [2, -1, -1, 1, 0.05, 3, -1, 2, -0.5, 1, 1.5, -1];
  const journal = rs.map((r, i) => ({
    id: i + 1, key: (i + 1) + "@" + (t0 + i * 3600 + 1800), symbol: i < 8 ? "EURUSD" : "GBPUSD", dir: i % 2 ? "short" : "long",
    type: "market", placedTime: t0 + i * 3600, fillTime: t0 + i * 3600, exitTime: t0 + i * 3600 + 1800,
    entry: 1.05, sl: 1.049, targets: [{ price: 1.052, pct: 1 }], lots: 1, r: r, cash: r * 100, reason: r > 0 ? "target" : "stop",
    legs: [], mfeR: Math.max(r, 0) + 0.5, maeR: -0.4, ambiguousBars: i === 2 ? 1 : 0, costs: i >= 10 ? "off" : "research",
    tags: i === 0 ? ["sweep"] : [], model: i % 3 === 0 ? "OFC" : null, session: i < 4 ? "LO" : i < 7 ? "NY" : null, digits: 5, actions: 0,
  }));
  const s = { v: 2, id: "seed", name: "Seeded", startBalance: 10000, symbols: ["EURUSD", "GBPUSD"], symbol: "EURUSD", tf: "5m",
    start: "2025-03-03", clockTs: null, book: { orders: [], seq: 12 }, journal: journal, booked: {}, drawings: {},
    prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
  localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "seed", ids: ["seed"] }));
  localStorage.setItem("smcreplay.s.seed", JSON.stringify(s));
}

test("filters change the counts and the honesty row tells the truth", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.addInitScript(seed);
  await page.goto("/app/analytics/");
  await expect(page.locator("#count")).toHaveText("12 trades");
  await expect(page.locator("#summary")).toContainText("+6.05");            // total R
  await expect(page.locator("#equity polyline")).toHaveCount(2);
  await expect(page.locator("#byKillzone rect.bar")).toHaveCount(3);        // LO, NY, other
  await expect(page.locator("#monthly tbody tr")).toHaveCount(1);
  await expect(page.locator("#calendar .day")).toHaveCount(1);
  await expect(page.locator("#mixed")).toContainText("off, research");
  await expect(page.locator("#ambiguous")).toContainText("1 bar");
  await expect(page.locator("#minTrl")).toContainText("12 trades logged");

  await page.selectOption("#fSymbol", "GBPUSD");
  await expect(page.locator("#count")).toHaveText("4 trades");
  await page.selectOption("#fSide", "long");
  await expect(page.locator("#count")).toHaveText("2 trades");
  await page.click("#fReset");
  await expect(page.locator("#count")).toHaveText("12 trades");

  await page.selectOption("#fPreset", "research");
  await expect(page.locator("#count")).toHaveText("10 trades");
  await expect(page.locator("#mixed")).toBeHidden();
  await page.click("#fReset");
  await page.selectOption("#fTag", "sweep");
  await expect(page.locator("#count")).toHaveText("1 trade");
  await expect(page.locator("#minTrl")).toContainText("Not enough trades");
  await page.click("#fReset");
  await page.selectOption("#fKillzone", "LO");
  await page.selectOption("#fModel", "OFC");
  await expect(page.locator("#count")).toHaveText("2 trades");
  expect(errors).toEqual([]);
});

test("no trades shows the empty state, and the app links here", async ({ page }) => {
  await page.goto("/app/analytics/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#noTrades")).toBeVisible();
  await expect(page.locator("#count")).toHaveText("0 trades");
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click('a[href="analytics/"]');
  await expect(page).toHaveURL(/\/app\/analytics\/$/);
});
