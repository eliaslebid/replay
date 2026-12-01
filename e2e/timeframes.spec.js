const { test, expect } = require("@playwright/test");
async function open(page, tf) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=" + (tf || "5m") + "&from=2025-03-03&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}

test("the timeframe list has 13 entries", async ({ page }) => {
  await open(page);
  await expect(page.locator("#tf option")).toHaveCount(13);
});

test("switching to 45m keeps the cursor and buckets on :00/:45/:30/:15", async ({ page }) => {
  await open(page);
  const c0 = await R(page, () => window.__replay.S.cursor);
  await page.selectOption("#tf", "45m");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0);
  const mins = await R(page, () => window.__replay.S.display.slice(-5).map((b) => (b.time / 60) % 45));
  expect(mins.every((m) => m === 0)).toBe(true);
});

test("a D1 candle opens at 21:00 or 22:00 UTC (17:00 New York)", async ({ page }) => {
  await open(page, "1d");
  const hours = await R(page, () => window.__replay.S.display.slice(-10).map((b) => new Date(b.time * 1000).getUTCHours()));
  expect(hours.length).toBeGreaterThan(5);
  for (const h of hours) expect([21, 22]).toContain(h);
});

test("W1 and MN load and step without errors", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page, "1w");
  await page.click("#next10");
  await page.selectOption("#tf", "1M");
  await page.click("#next10");
  expect(await R(page, () => window.__replay.S.display.length)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("Heikin Ashi is charted from revealed bars and follows each step", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.selectOption("#ctype", "ha");
  const chk = () => R(page, () => {
    const r = window.__replay, list = r.chart.getDataList(), ha = r.S.ha;
    const ohlc = (a) => JSON.stringify(a.map((b) => [b.open, b.high, b.low, b.close]));
    return {
      same: ha.length === r.S.display.length, close: list[list.length - 1].close, haClose: ha[ha.length - 1].close,
      exact: ohlc(ha) === ohlc(window.ReplayTransform.heikinAshi(r.S.display)),
    };
  });
  const cursor = () => R(page, () => window.__replay.S.cursor);
  const c0 = await cursor();
  let s = await chk();
  expect(s.same).toBe(true);
  expect(s.exact).toBe(true);
  expect(s.close).toBeCloseTo(s.haClose, 10);
  await page.click("#next1");
  expect(await cursor()).toBe(c0 + 1);
  s = await chk();
  expect(s.same).toBe(true);
  expect(s.exact).toBe(true);
  expect(s.close).toBeCloseTo(s.haClose, 10);
  await page.click("#next10");
  expect(await cursor()).toBe(c0 + 11);
  s = await chk();
  expect(s.same).toBe(true);
  expect(s.exact).toBe(true);
  expect(s.close).toBeCloseTo(s.haClose, 10);
  expect(errors).toEqual([]);
});

test("cycling every chart type raises no errors and keeps the chart populated", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  for (const t of ["hollow", "line", "area", "bars", "candles", "ha"]) {
    await page.selectOption("#ctype", t);
    expect(await R(page, () => window.__replay.chart.getDataList().length)).toBeGreaterThan(0);
  }
  await page.click("#next1");
  expect(await R(page, () => window.__replay.chart.getDataList().length)).toBeGreaterThan(0);
  expect(errors).toEqual([]);
});

test("chart type persists across a reload", async ({ page }) => {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.selectOption("#ctype", "bars");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#ctype")).toHaveValue("bars");
});
