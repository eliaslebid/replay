// The control kit: the app's own controls stand in for every browser default.
const { test, expect } = require("@playwright/test");

async function open(page, path) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto(path || "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  if (!path) await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const PAGES = [null, "/app/sessions/", "/app/analytics/"];

test("the app is set in JetBrains Mono, served from its own folder, on all three pages", async ({ page }) => {
  for (const path of PAGES) {
    const remote = [];
    page.on("request", (r) => { if (!r.url().startsWith("http://localhost")) remote.push(r.url()); });
    await open(page, path);
    await R(page, () => document.fonts.ready);
    expect(await R(page, () => getComputedStyle(document.body).fontFamily)).toMatch(/^"?JetBrains Mono/);
    expect(await R(page, () => document.fonts.check('12px "JetBrains Mono"'))).toBe(true);
    expect(await R(page, () => getComputedStyle(document.documentElement).getPropertyValue("--c0").trim())).toBe("#090c11");
    expect(remote).toEqual([]);
  }
});

test("the light theme swaps the tokens and the old names follow", async ({ page }) => {
  await open(page);
  await page.click("#themeBtn");
  const v = (name) => R(page, (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  expect(await v("--c0")).toBe("#fcfbf8");
  expect(await v("--ink")).toBe("#fcfbf8");
  expect(await v("--amber")).toBe("#8f6210");
});

test("toolbar actions are drawn icons, not glyphs", async ({ page }) => {
  await open(page);
  for (const id of ["undoBtn", "redoBtn", "snap", "styleBtn", "themeBtn", "keysBtn"]) {
    const b = page.locator("#" + id);
    await expect(b.locator("svg.ic")).toHaveCount(1);
    expect((await b.textContent()).trim()).toBe("");
    expect(await b.getAttribute("aria-label")).toBeTruthy();
  }
});
