const { test, expect } = require("@playwright/test");

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
async function open(page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const volPane = (page) => R(page, () => !!window.__replay.chart.getIndicatorByPaneId("vol", "VOL"));

test("the volume pane toggles and persists", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  expect(await volPane(page)).toBe(false);
  await page.click("#volBtn");
  expect(await volPane(page)).toBe(true);
  expect(await R(page, () => window.__replay.chart.getDataList().slice(-1)[0].volume > 0)).toBe(true);
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await volPane(page)).toBe(true);
  await page.click("#volBtn");
  expect(await volPane(page)).toBe(false);
  expect(errors).toEqual([]);
});

test("the snapshot downloads a PNG named after symbol, timeframe and bar time", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#snap")]);
  expect(dl.suggestedFilename()).toMatch(/^EURUSD_5m_\d{8}-\d{4}\.png$/);
  expect(dl.suggestedFilename()).toBe(await R(page, () => window.__replay.snapshotName()));
  expect(errors).toEqual([]);
});

test("the timezone changes labels, not data", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const t0 = await R(page, () => window.__replay.S.bars[0].time);
  await expect(page.locator("#clock")).toContainText("UTC");
  await page.selectOption("#tz", "America/New_York");
  expect(await R(page, () => window.__replay.chart.getTimezone())).toBe("America/New_York");
  await expect(page.locator("#clock")).toContainText(/E[SD]T/);
  expect(await R(page, () => window.__replay.S.bars[0].time)).toBe(t0);
  expect(errors).toEqual([]);
});

test("log and percent scales apply", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.selectOption("#scale", "log");
  expect(await R(page, () => window.__replay.chart.getStyles().yAxis.type)).toBe("log");
  await page.selectOption("#scale", "percentage");
  expect(await R(page, () => window.__replay.chart.getStyles().yAxis.type)).toBe("percentage");
  expect(errors).toEqual([]);
});

test("the light theme switches tokens and persists", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(errors).toEqual([]);
});

test("switching the theme keeps the chosen chart type", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.selectOption("#ctype", "bars");
  expect(await R(page, () => window.__replay.chart.getStyles().candle.type)).toBe("ohlc");
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await R(page, () => window.__replay.chart.getStyles().candle.type)).toBe("ohlc");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.chart.getStyles().candle.type)).toBe("ohlc");
  expect(errors).toEqual([]);
});

test("? opens the shortcuts sheet and Esc closes it", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.keyboard.press("?");
  await expect(page.locator("#keysDlg")).toBeVisible();
  await expect(page.locator("#keysDlg")).toContainText("Undo");
  await page.keyboard.press("Escape");
  await expect(page.locator("#keysDlg")).toBeHidden();
  expect(errors).toEqual([]);
});
