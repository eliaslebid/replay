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

test("a display zone moves the axis, not the drawings: they stay on their bars and keep their stored times", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.click('.rail button[data-tool="segment"]');
  const box = await page.locator("#chart").boundingBox();
  for (const [fx, fy] of [[0.4, 0.4], [0.6, 0.3]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(300);
  }
  const snap = () => R(page, () => {
    const r = window.__replay, d = r.drawings()[0], ov = r.chart.getOverlayById(d.id), list = r.chart.getDataList();
    return { stored: d.points, live: ov.points, x: r.chart.convertToPixel(ov.points).map((p) => Math.round(p.x)),
      label: r.chart.labelOf(list[list.length - 1].timestamp), last: list[list.length - 1].timestamp };
  });
  const utc = await snap();
  expect(utc.label).toBe(new Date(utc.last).toISOString().slice(0, 16).replace("T", " "));
  for (const zone of ["America/New_York", "Europe/Prague"]) {
    await page.selectOption("#tz", zone);
    const z = await snap();
    expect(z.stored).toEqual(utc.stored);
    expect(z.live).toEqual(utc.stored);
    expect(z.x).toEqual(utc.x);
    expect(z.label).not.toBe(utc.label);        // the same candle, read on another wall clock
  }
  // 2025-03-03 is winter: New York is UTC-5.
  await page.selectOption("#tz", "America/New_York");
  expect((await snap()).label).toBe(new Date(utc.last - 5 * 3600 * 1000).toISOString().slice(0, 16).replace("T", " "));
  expect(errors).toEqual([]);
});

test("zone abbreviations read GMT/BST and CET/CEST, not GMT+N", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);   // 2025-03-03 is winter in both zones
  await page.selectOption("#tz", "Europe/London");
  await expect(page.locator("#clock")).toContainText(/\bGMT\b/);
  await expect(page.locator("#clock")).not.toContainText(/GMT\+/);
  await page.selectOption("#tz", "Europe/Prague");
  await expect(page.locator("#clock")).toContainText(/\bCET\b/);
  // A summer date: the same zones switch to BST and CEST.
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-07-01&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#clock")).toContainText(/\bCEST\b/);
  await page.selectOption("#tz", "Europe/London");
  await expect(page.locator("#clock")).toContainText(/\bBST\b/);
  expect(errors).toEqual([]);
});

test("timezone and scale survive a reload", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await page.selectOption("#tz", "Europe/London");
  await page.click('#scaleBtns button[data-scale="log"]');
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#tz")).toHaveValue("Europe/London");
  expect(await R(page, () => window.__replay.chart.getTimezone())).toBe("Europe/London");
  await expect(page.locator('#scaleBtns button[data-scale="log"]')).toHaveAttribute("aria-pressed", "true");
  expect(await R(page, () => window.__replay.chart.getStyles().yAxis.type)).toBe("log");
  expect(errors).toEqual([]);
});

test("log and percent scales are toggles: one at a time, and pressing the one that is on goes back to linear", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const scale = () => R(page, () => window.__replay.chart.getStyles().yAxis.type);
  const log = page.locator('#scaleBtns button[data-scale="log"]'), pct = page.locator('#scaleBtns button[data-scale="percentage"]');
  expect(await scale()).toBe("normal");
  await log.click();
  expect(await scale()).toBe("log");
  await expect(log).toHaveAttribute("aria-pressed", "true");
  await pct.click();
  expect(await scale()).toBe("percentage");
  await expect(log).toHaveAttribute("aria-pressed", "false");
  await expect(pct).toHaveAttribute("aria-pressed", "true");
  await pct.click();
  expect(await scale()).toBe("normal");
  await expect(pct).toHaveAttribute("aria-pressed", "false");
  await page.click("#autoBtn");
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

test("trading hotkeys are inert while the shortcuts sheet is open", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  const snap = () => R(page, () => ({ orders: window.__replay.session.book.orders.length, cursor: window.__replay.S.cursor }));
  const before = await snap();
  await page.keyboard.press("?");
  await expect(page.locator("#keysDlg")).toBeVisible();
  for (const k of ["n", "ArrowRight", "b", "s", "r", "j", "e"]) await page.keyboard.press(k);
  await page.keyboard.press("Enter");   // activates the focused Close button; must not also place an order
  await expect(page.locator("#keysDlg")).toBeHidden();
  expect(await snap()).toEqual(before);
  // P: a keydown while the sheet is open must not start auto play (nor Space switch symbol).
  await page.keyboard.press("?");
  await expect(page.locator("#keysDlg")).toBeVisible();
  await page.keyboard.press("p");
  await expect(page.locator("#keysDlg")).toBeVisible();
  await page.keyboard.press("Space");
  await expect(page.locator("#keysDlg")).toBeHidden();
  await expect(page.locator("#play")).toHaveText("Auto");
  expect(await snap()).toEqual(before);
  // With the sheet closed the same keys work again, and Esc closes the sheet natively.
  await page.keyboard.press("?");
  await page.keyboard.press("Escape");
  await expect(page.locator("#keysDlg")).toBeHidden();
  await page.keyboard.press("n");
  expect((await snap()).cursor).toBe(before.cursor + 1);
  expect(errors).toEqual([]);
});
