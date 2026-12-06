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
  await expect(page.locator("#mc polygon.band")).toHaveCount(1);
  await expect(page.locator("#mcText")).toContainText("1,000 reshuffles of these 12 trades");
  const mcText = await page.locator("#mcText").textContent();
  expect(mcText).toMatch(/half above [+−]\d/);                       // R values are signed like the rest of the page
  await page.locator("#mcSeed").fill("2");
  await expect(page.locator("#mcText")).not.toHaveText(mcText);
  await page.locator("#mcSeed").fill("1");
  await expect(page.locator("#mcText")).toHaveText(mcText);        // the same seed gives the same band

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

test("markup in a session name, symbol, tag or model is shown as text, never run", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const evil = '"><img src=x onerror="window.__xss=1">';
  await page.addInitScript((evil) => {
    const row = { id: 1, key: "1@1741000000", symbol: evil, dir: "long", type: "market", placedTime: 1740990000, fillTime: 1740990000,
      exitTime: 1741000000, entry: 1.05, sl: 1.049, targets: [], lots: 1, r: 1, cash: 100, reason: "target", legs: [], mfeR: 1, maeR: -0.2,
      ambiguousBars: 0, costs: "research", tags: [evil], model: evil, session: null, digits: 5, actions: 0 };
    const proto = Object.assign({}, row, { id: 2, key: "2@1741003600", exitTime: 1741003600, r: -1, cash: -100, tags: ["constructor"], model: "toString" });
    const s = { v: 2, id: "evil", name: evil, startBalance: 10000, symbols: [evil], symbol: evil, tf: "5m", start: "2025-03-03",
      clockTs: null, book: { orders: [], seq: 1 }, journal: [row, proto], booked: {}, drawings: {},
      prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "evil", ids: ["evil"] }));
    localStorage.setItem("smcreplay.s.evil", JSON.stringify(s));
  }, evil);
  await page.goto("/app/analytics/");
  await expect(page.locator("#count")).toHaveText("2 trades");
  await expect(page.locator("img")).toHaveCount(0);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined();
  for (const id of ["#fSession", "#fSymbol", "#fTag", "#fModel"]) {
    await expect(page.locator(id + " option", { hasText: evil })).toHaveCount(1);
  }
  // A tag named like an Object.prototype member is a real filter option, and filters to its one trade.
  await expect(page.locator('#fTag option[value="constructor"]')).toHaveCount(1);
  await page.selectOption("#fTag", "constructor");
  await expect(page.locator("#count")).toHaveText("1 trade");
  // render() ran to its end: the by-tag block lists the name, and the last section has its text.
  await expect(page.locator("#byTag")).toContainText("constructor");
  await expect(page.locator("#minTrl")).not.toHaveText("");
  await page.selectOption("#fTag", "");
  await expect(page.locator("#byModel")).toContainText("toString");
  expect(errors).toEqual([]);
});

test("the ambiguous line names the clock each ambiguous bar was on", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    const t0 = Date.parse("2025-03-03T08:00:00Z") / 1000;
    const row = (i, extra) => Object.assign({
      id: i, key: i + "@" + (t0 + i * 3600 + 1800), symbol: "EURUSD", dir: "long", type: "market",
      placedTime: t0 + i * 3600, fillTime: t0 + i * 3600, exitTime: t0 + i * 3600 + 1800, entry: 1.05, sl: 1.049,
      targets: [{ price: 1.052, pct: 1 }], lots: 1, r: -1, cash: -100, reason: "stop", legs: [], mfeR: 0.5, maeR: -1,
      costs: "research", tags: [], model: null, session: "LO", digits: 5, actions: 0,
    }, extra);
    const journal = [row(1, { clock: "m1", ambiguousBars: 2 }), row(2, { ambiguousBars: 1 })];   // the second as 0.6.0 wrote it
    const s = { v: 2, id: "clk", name: "Clocks", startBalance: 10000, symbols: ["EURUSD"], symbol: "EURUSD", tf: "5m",
      start: "2025-03-03", clockTs: null, book: { orders: [], seq: 2 }, journal: journal, booked: {}, drawings: {},
      prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "clk", ids: ["clk"] }));
    localStorage.setItem("smcreplay.s.clk", JSON.stringify(s));
  });
  await page.goto("/app/analytics/");
  await expect(page.locator("#ambiguous")).toContainText("3 bars");
  await expect(page.locator("#ambiguous")).toContainText("M5 clock: 1");
  await expect(page.locator("#ambiguous")).toContainText("M1 clock: 2");
  expect(errors).toEqual([]);
});
