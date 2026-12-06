// Chart settings: the colours of candle bodies, borders and wicks, each on or off, and
// colouring by the previous close. Kept for the browser, applied to every chart.
const { test, expect } = require("@playwright/test");

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
let errors;
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(() => { expect(errors).toEqual([]); });

async function open(page, q) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?" + (q || "sym=EURUSD&tf=5m&from=2025-03-03&at=600"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const look = (page) => R(page, () => window.__replay.chart.getStyles().candle);
const DEFAULT = { upColor: "#4cc286", downColor: "#e0687a", borderVisible: true, borderUpColor: "#4cc286", borderDownColor: "#e0687a",
  wickVisible: true, wickUpColor: "#4cc286", wickDownColor: "#e0687a" };

test("the toolbar button opens the settings; a colour shows on the chart at once, is kept across a reload, and Reset brings the defaults back", async ({ page }) => {
  await open(page);
  expect((await look(page)).bar).toEqual(DEFAULT);
  await expect(page.locator("#styleDlg")).toBeHidden();
  await page.click("#styleBtn");
  await expect(page.locator("#styleDlg")).toBeVisible();
  await expect(page.locator("#csBodyUp")).toHaveValue("#4cc286");
  await page.fill("#csBodyUp", "#26a69a");
  await page.fill("#csBodyDown", "#111111");
  await page.fill("#csBorderDown", "#222222");
  await page.fill("#csWickUp", "#ffffff");
  const mine = { ...DEFAULT, upColor: "#26a69a", downColor: "#111111", borderDownColor: "#222222", wickUpColor: "#ffffff" };
  expect((await look(page)).bar).toEqual(mine);
  await page.click("#styleClose");
  await expect(page.locator("#styleDlg")).toBeHidden();

  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect((await look(page)).bar).toEqual(mine);
  await page.click("#styleBtn");
  await expect(page.locator("#csBodyDown")).toHaveValue("#111111");
  await page.click("#styleReset");
  expect((await look(page)).bar).toEqual(DEFAULT);
  await expect(page.locator("#csBodyDown")).toHaveValue("#e0687a");
  await page.click("#styleClose");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect((await look(page)).bar).toEqual(DEFAULT);
});

test("body, borders and wick switch off one by one; a part that is off has its colours disabled", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  await page.uncheck("#csBodyOn");
  let bar = (await look(page)).bar;
  expect(bar.upColor).toBe("rgba(0,0,0,0)");
  expect(bar.downColor).toBe("rgba(0,0,0,0)");
  expect(bar.borderVisible).toBe(true);
  await expect(page.locator("#csBodyUp")).toBeDisabled();
  await expect(page.locator("#csBodyDown")).toBeDisabled();
  await page.uncheck("#csWickOn");
  await page.uncheck("#csBorderOn");
  bar = (await look(page)).bar;
  expect(bar.wickVisible).toBe(false);
  expect(bar.borderVisible).toBe(false);
  await page.check("#csBodyOn");
  await page.check("#csBorderOn");
  await page.check("#csWickOn");
  expect((await look(page)).bar).toEqual(DEFAULT);
  await expect(page.locator("#csBodyUp")).toBeEnabled();
});

test("coloured by the previous close, every bar takes the colour of its close against the close before it", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  await page.fill("#csBodyUp", "#00aa00");
  await page.fill("#csBodyDown", "#aa0000");
  const sample = () => R(page, () => {
    const c = window.__replay.chart, list = c.getDataList(), out = [];
    for (let i = list.length - 400; i < list.length; i++) out.push({ close: list[i].close, open: list[i].open, prev: list[i - 1].close, look: c.barLook(i) });
    return out;
  });
  // Off: the series colours apply, no bar carries its own.
  expect((await sample()).every((b) => b.look.color === null)).toBe(true);
  await page.check("#csPrevClose");
  const bars = await sample();
  for (const b of bars) expect(b.look.color).toBe(b.close >= b.prev ? "#00aa00" : "#aa0000");
  // The rule really differs from open-to-close on this data: some bar closes above its open and below the previous close, or the reverse.
  expect(bars.some((b) => (b.close >= b.open) !== (b.close >= b.prev))).toBe(true);
  // A bar revealed afterwards follows the same rule.
  await page.click("#styleClose");
  await page.click("#next1");
  const last = await R(page, () => { const c = window.__replay.chart, l = c.getDataList(), i = l.length - 1; return { close: l[i].close, prev: l[i - 1].close, look: c.barLook(i) }; });
  expect(last.look.color).toBe(last.close >= last.prev ? "#00aa00" : "#aa0000");
});

test("the style is the browser's: it reaches every chart of a layout and a stored style that is junk falls back to the defaults", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  await page.fill("#csBodyUp", "#123456");
  await page.click("#styleClose");
  await page.selectOption("#layoutSel", "2");
  await expect.poll(() => R(page, () => window.__replay.panes().length)).toBe(2);
  const both = await R(page, () => [0, 1].map((k) => window.__replay.paneChart(k).getStyles().candle.bar.upColor));
  expect(both).toEqual(["#123456", "#123456"]);
  await page.click("#styleBtn");
  await page.fill("#csBodyUp", "#654321");
  expect(await R(page, () => [0, 1].map((k) => window.__replay.paneChart(k).getStyles().candle.bar.upColor))).toEqual(["#654321", "#654321"]);
  await page.click("#styleClose");

  await R(page, () => localStorage.setItem("smcreplay.candles", JSON.stringify({ body: { on: "x", up: "<img src=x onerror=window.__xss=1>", down: 7 }, wick: null, prevClose: "yes" })));
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect((await look(page)).bar).toEqual(DEFAULT);
  expect((await look(page)).style.prevClose).toBe(false);
  expect(await R(page, () => window.__xss)).toBeUndefined();
});

test("right-clicking the chart offers the settings; trading and replay keys are inert while they are open", async ({ page }) => {
  await open(page);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5, { button: "right" });
  await page.click("#ctxmenu button[data-settings]");
  await expect(page.locator("#styleDlg")).toBeVisible();
  await expect(page.locator("#ctxmenu")).toBeHidden();
  const c0 = await R(page, () => window.__replay.S.cursor);
  await page.keyboard.press("n");
  await page.keyboard.press("ArrowRight");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0);
  await page.keyboard.press("Escape");
  await expect(page.locator("#styleDlg")).toBeHidden();
  await page.keyboard.press("n");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0 + 1);
});
