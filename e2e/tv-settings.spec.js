// The TradingView indicators' settings dialog, generated from each script's input list.
const { test, expect } = require("@playwright/test");
const R = (page, fn, arg) => page.evaluate(fn, arg);
let errors;
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
});
test.afterEach(() => { expect(errors).toEqual([]); });
async function open(page, query) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("kept")) { localStorage.clear(); sessionStorage.setItem("kept", "1"); } });
  await page.goto("/app/?" + (query || "sym=EURUSD&tf=5m&from=2025-03-04&at=900"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
}
/* Opens the dialog for `id` with its defaults; every onChange lands in window.__tvLog, onDone in window.__tvDone. */
async function settings(page, id) {
  await R(page, (id) => {
    window.__tvLog = [];
    window.__tvDone = undefined;
    ReplayTvSettings.open({ id, values: ReplayTvSchema.defaults(id),
      onChange: (v) => window.__tvLog.push(v), onDone: (v) => { window.__tvDone = v; } });
  }, id);
  await expect(page.locator("#tvDlg")).toBeVisible();
}
const last = (page) => R(page, () => window.__tvLog[window.__tvLog.length - 1]);

test("the dialog shows the indicator's name, credit, note and its inputs as TradingView lays them out", async ({ page }) => {
  await open(page);
  await settings(page, "ranges");
  const dlg = page.locator("#tvDlg");
  await expect(dlg.locator("h2")).toHaveText("BTA Trading Ranges");
  const credit = dlg.locator("a", { hasText: "Port of the TradingView indicator by beyondtechnicalanalysis" });
  await expect(credit).toHaveAttribute("href", "https://www.tradingview.com/u/beyondtechnicalanalysis/#published-scripts");
  await expect(dlg).toContainText("Reimplemented from the indicator's observed behaviour; not the author's code.");
  await expect(dlg.locator("h3")).toHaveText(["History", "Asia", "CBDR", "Flout", "Prioritization"]);
  await expect(page.locator("#tv-ranges-in_12")).toHaveAttribute("type", "number");
  await expect(page.locator("#tv-ranges-in_12")).toHaveValue("4");
  expect(await page.locator("#tv-ranges-in_2").evaluate((el) => el.tagName)).toBe("SELECT");
  expect(await page.locator("#tv-ranges-in_2 option").allTextContents()).toEqual(["Border", "Highs & Lows", "All"]);
  await expect(page.locator("#tv-ranges-in_4")).toHaveAttribute("type", "color");
  await expect(page.locator("#tv-ranges-in_4")).toHaveValue("#000000");
  await expect(page.locator("#tv-ranges-in_4-a")).toHaveValue("100");
  await expect(page.locator("#tv-ranges-in_5-a")).toHaveValue("5");
});

test("every edit reports the whole cleaned values object at once", async ({ page }) => {
  await open(page);
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  expect((await last(page)).in_12).toBe(1);
  await page.uncheck("#tv-ranges-in_19");
  expect((await last(page)).in_19).toBe(false);
  await page.locator("#tv-ranges-in_6").fill("#d904b5");
  await page.fill("#tv-ranges-in_6-a", "40");
  const v = await last(page);
  expect(v.in_6).toBe("rgba(217,4,181,0.4)");
  expect(v.in_12).toBe(1);
  expect(Object.keys(v).length).toBe(61);
  await page.selectOption("#tv-ranges-in_7", "3");
  expect((await last(page)).in_7).toBe(3);
});

test("Cancel and Escape put the original values back and report nothing; Ok reports the edit", async ({ page }) => {
  await open(page);
  const orig = await R(page, () => ReplayTvSchema.defaults("ranges"));
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  await page.click("#tvCancel");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await last(page)).toEqual(orig);
  expect(await R(page, () => window.__tvDone)).toBeNull();

  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "2");
  await page.keyboard.press("Escape");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await last(page)).toEqual(orig);
  expect(await R(page, () => window.__tvDone)).toBeNull();

  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "3");
  await page.click("#tvOk");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await R(page, () => window.__tvDone)).toEqual({ ...orig, in_12: 3 });
});

test("Reset restores the script's defaults and the preset applies the site author's values", async ({ page }) => {
  await open(page);
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "7");
  await page.uncheck("#tv-ranges-in_1");
  await page.click("#tvReset");
  expect(await last(page)).toEqual(await R(page, () => ReplayTvSchema.defaults("ranges")));
  await expect(page.locator("#tv-ranges-in_12")).toHaveValue("4");
  await expect(page.locator("#tv-ranges-in_1")).toBeChecked();
  await expect(page.locator("#tvPreset")).toHaveAttribute("title", "The values the site's author uses on TradingView");
  await page.click("#tvPreset");
  expect(await last(page)).toEqual(await R(page, () => ReplayTvSchema.preset("ranges")));
  await expect(page.locator("#tv-ranges-in_12")).toHaveValue("1");
  await expect(page.locator("#tv-ranges-in_19")).not.toBeChecked();
  await expect(page.locator("#tv-ranges-in_6")).toHaveValue("#d904b5");
  await expect(page.locator("#tv-ranges-in_6-a")).toHaveValue("40");
  await page.click("#tvCancel");

  await settings(page, "ampm");
  await expect(page.locator("#tvPreset")).toHaveCount(0);
  await expect(page.locator("#tvReset")).toBeVisible();
});

test("the watermark's text inputs and size selects", async ({ page }) => {
  await open(page);
  await settings(page, "watermark");
  await expect(page.locator("#tv-watermark-in_0")).toHaveAttribute("type", "text");
  await expect(page.locator("#tv-watermark-in_0")).toHaveValue("AG FX TRADING");
  await page.fill("#tv-watermark-in_0", "PLAN THE TRADE");
  expect((await last(page)).in_0).toBe("PLAN THE TRADE");
  expect(await page.locator("#tv-watermark-in_10").evaluate((el) => el.tagName)).toBe("SELECT");
  expect(await page.locator("#tv-watermark-in_10 option").allTextContents()).toEqual(["tiny", "small", "normal", "large", "huge", "auto"]);
  await expect(page.locator("#tv-watermark-in_10")).toHaveValue("large");
});

test("every control has an accessible name, in every indicator's dialog", async ({ page }) => {
  await open(page);
  for (const id of ["watermark", "fractals", "ampm", "sessions", "ranges"]) {
    await settings(page, id);
    const nameless = await page.locator("#tvDlg input, #tvDlg select").evaluateAll((els) => els.filter((el) =>
      !(el.labels && el.labels.length) && !el.getAttribute("aria-label") && !el.getAttribute("aria-labelledby")).map((el) => el.id));
    expect(nameless).toEqual([]);
    await page.click("#tvCancel");
  }
  await settings(page, "sessions");
  await expect(page.getByRole("spinbutton", { name: "Daily Open opacity" })).toHaveCount(1);
  await expect(page.locator("#tv-sessions-in_5")).toHaveAttribute("aria-label", "Weekly Open colour");
  await expect(page.locator("#tv-sessions-in_19")).toHaveAttribute("aria-label", "Border width");
  await expect(page.locator("#tv-sessions-in_20")).toHaveAttribute("aria-label", "Border style");
});

test("rows follow TradingView's inline groups", async ({ page }) => {
  await open(page);
  const rows = await R(page, () => ReplayTvSettings.rows("sessions"));
  const rowOf = (inputId) => rows.find((r) => r.inputs.includes(inputId));
  expect(rowOf("in_18").inputs).toEqual(["in_18", "in_19", "in_20"]);
  expect(rowOf("in_2").inputs).toEqual(["in_2", "in_3", "in_4", "in_5"]);
  expect(rowOf("in_18").group).toBe("Asia");
  expect(rowOf("in_0").inputs).toEqual(["in_0"]);
  expect(rows.flatMap((r) => r.inputs).length).toBe(64);
  // the same inline id in a later group is a new row
  expect(rowOf("in_24").inputs).toEqual(["in_24", "in_25"]);
});

test("the ranges Level field is limited to 0–10", async ({ page }) => {
  await open(page);
  await settings(page, "ranges");
  await expect(page.locator("#tv-ranges-in_12")).toHaveAttribute("min", "0");
  await expect(page.locator("#tv-ranges-in_12")).toHaveAttribute("max", "10");
  await page.fill("#tv-ranges-in_12", "1000000000000000");
  expect((await last(page)).in_12).toBe(10);
  await page.fill("#tv-ranges-in_30", "-3");
  expect((await last(page)).in_30).toBe(0);
  await page.click("#tvCancel");
});

test("an Opens row breaks only between sets, never inside one", async ({ page }) => {
  await open(page);
  await settings(page, "sessions");
  const top = async (sel) => (await page.locator(sel).boundingBox()).y;
  const t4 = await top("#tv-sessions-in_4");
  // the Weekly Open checkbox, its colour and its opacity on one line
  expect(Math.abs((await top("#tv-sessions-in_5")) - t4)).toBeLessThan(12);
  expect(Math.abs((await top("#tv-sessions-in_5-a")) - t4)).toBeLessThan(12);
  for (const k of ["in_10", "in_12"]) {
    const tk = await top("#tv-sessions-" + k);
    const n = String(Number(k.slice(3)) + 1);
    expect(Math.abs((await top("#tv-sessions-in_" + n)) - tk)).toBeLessThan(12);
    expect(Math.abs((await top("#tv-sessions-in_" + n + "-a")) - tk)).toBeLessThan(12);
  }
  await page.click("#tvCancel");
});
