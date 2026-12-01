const { test, expect } = require("@playwright/test");

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
// Clear storage once per test, not on every navigation, so reload keeps what was drawn.
async function open(page, sym) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?sym=" + (sym || "EURUSD") + "&tf=5m&from=2025-03-03&at=200");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
// klinecharts swallows a click inside its ~500 ms double-click window: space the clicks.
async function draw(page, tool, pts) {
  await page.click('.rail button[data-tool="' + tool + '"]');
  const box = await page.locator("#chart").boundingBox();
  for (const [fx, fy] of pts) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(600);
  }
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const names = (page) => R(page, () => window.__replay.drawings().map((d) => d.name));

test("the six new tools draw and persist", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await draw(page, "rectBox", [[0.4, 0.4], [0.5, 0.5]]);
  await draw(page, "verticalStraightLine", [[0.55, 0.5]]);
  page.once("dialog", (d) => d.accept("Entry idea"));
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
  expect(errors).toEqual([]);
});

test("the price range label shows pips and $ for one lot", async ({ page }) => {
  await open(page);
  await draw(page, "priceRange", [[0.6, 0.6], [0.65, 0.4]]);
  const { v0, v1 } = await R(page, () => { const p = window.__replay.drawings()[0].points; return { v0: p[0].value, v1: p[1].value }; });
  const text = await R(page, ([a, b]) => window.ReplayDrawings.priceRangeText(a, b, 0.0001, 10), [v0, v1]);
  expect(text).toMatch(/^\+\d+\.\d pips · \$\d+\.\d\d \/lot$/);
});

test("cancelling the text prompt leaves no drawing", async ({ page }) => {
  await open(page);
  page.once("dialog", (d) => d.dismiss());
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
  await page.keyboard.press("Escape");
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
