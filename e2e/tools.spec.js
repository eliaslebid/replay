const { test, expect } = require("@playwright/test");
const { answerNext } = require("./ask");
const { arm } = require("./arm");

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
// Every journey asserts no console errors.
let errors;
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(() => { expect(errors).toEqual([]); });
// Clear storage once per test, not on every navigation, so reload keeps what was drawn.
async function open(page, sym) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?sym=" + (sym || "EURUSD") + "&tf=5m&from=2025-03-03&at=200");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
// Space the clicks the way a person would; a finished drawing is recorded a tick after its last click.
async function draw(page, tool, pts) {
  await arm(page, tool);
  const box = await page.locator("#chart").boundingBox();
  for (const [fx, fy] of pts) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(600);
  }
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const names = (page) => R(page, () => window.__replay.drawings().map((d) => d.name));

test("the six new tools draw and persist", async ({ page }) => {
  await open(page);
  await draw(page, "rectBox", [[0.4, 0.4], [0.5, 0.5]]);
  await draw(page, "verticalStraightLine", [[0.55, 0.5]]);
  await answerNext(page, "Entry idea");
  await draw(page, "textLabel", [[0.45, 0.3]]);
  await draw(page, "priceRange", [[0.6, 0.6], [0.65, 0.4]]);
  await draw(page, "dateRange", [[0.6, 0.7], [0.7, 0.7]]);
  await draw(page, "datePriceRange", [[0.62, 0.65], [0.72, 0.45]]);
  const want = ["rectBox", "verticalStraightLine", "textLabel", "priceRange", "dateRange", "datePriceRange"];
  expect(await names(page)).toEqual(want);
  expect(await R(page, () => window.__replay.drawings()[2].extendData)).toBe("Entry idea");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await names(page)).toEqual(want);
});

test("the range labels are the real overlay text: pips and $ per lot, bars and time", async ({ page }) => {
  await open(page);
  await draw(page, "priceRange", [[0.6, 0.6], [0.65, 0.4]]);
  await draw(page, "dateRange", [[0.6, 0.7], [0.7, 0.7]]);
  const r = await R(page, () => {
    const l = window.__replay.drawings();
    return { p: l[0].points, dp: l[1].points,
      price: window.__replay.rangeLabel(l[0].id), date: window.__replay.rangeLabel(l[1].id) };
  });
  // EURUSD: pip 0.0001, pip value 10 per lot (0.0001 x 100000, USD-quoted).
  const pips = Math.round(((r.p[1].value - r.p[0].value) / 0.0001) * 10) / 10;
  const want = (pips >= 0 ? "+" : "−") + Math.abs(pips).toFixed(1) + " pips · $" + (Math.abs(pips) * 10).toFixed(2) + " /lot";
  expect(r.price).toBe(want);
  expect(Math.abs(pips)).toBeGreaterThan(0);
  // 5m timeframe: 300 s per bar.
  const secs = Math.abs(r.dp[1].timestamp - r.dp[0].timestamp) / 1000;
  const d = Math.floor(secs / 86400), h = Math.floor((secs % 86400) / 3600), m = Math.floor((secs % 3600) / 60);
  expect(secs).toBeGreaterThan(0);
  expect(r.date).toBe(Math.round(secs / 300) + " bars · " + (d ? d + "d " : "") + h + "h " + m + "m");
});

test("cancelling the text prompt leaves no drawing", async ({ page }) => {
  await open(page);
  await answerNext(page, false);
  await draw(page, "textLabel", [[0.45, 0.3]]);
  expect(await names(page)).toEqual([]);
});

test("keep-drawing re-arms the tool; the magnet cycles and persists", async ({ page }) => {
  await open(page);
  await page.click("#keepDraw");
  await draw(page, "horizontalStraightLine", [[0.5, 0.4]]);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
  await page.waitForTimeout(600);
  expect(await names(page)).toEqual(["horizontalStraightLine", "horizontalStraightLine"]);
  const pending = await R(page, () => window.__replay.keepId);
  expect(pending).not.toBeNull();
  await page.keyboard.press("Escape");
  expect(await R(page, (id) => window.__replay.chart.getOverlayById(id), pending)).toBeNull();
  expect(await page.getAttribute('.rail button[data-tool="cursor"]', "aria-pressed")).toBe("true");
  expect(await R(page, () => window.__replay.keepId)).toBeNull();
  expect(await names(page)).toEqual(["horizontalStraightLine", "horizontalStraightLine"]);
  await page.click("#magnet");
  expect(await page.getAttribute("#magnet", "data-mode")).toBe("weak_magnet");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await page.getAttribute("#magnet", "data-mode")).toBe("weak_magnet");
});

test("right-clicking a tool makes it a favourite that survives a reload and arms the tool", async ({ page }) => {
  await open(page);
  await page.click('.rail button[data-tool="fibonacciLine"]', { button: "right" });
  await expect(page.locator('#favbar button[data-fav="fibonacciLine"]')).toBeVisible();
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click('#favbar button[data-fav="fibonacciLine"]');
  expect(await page.getAttribute('.rail button[data-tool="fibonacciLine"]', "aria-pressed")).toBe("true");
});
