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

const NATIVE = "select, input[type=date], input[type=color]";

test.fixme("no browser dropdown, date field or colour well is on show, on any of the three pages", async ({ page }) => {   // date and colour: Task 5
  for (const path of PAGES) {
    await open(page, path);
    const loose = await R(page, (sel) => [...document.querySelectorAll(sel)]
      .filter((n) => !n.classList.contains("ui-native") || n.getBoundingClientRect().width > 1)
      .map((n) => n.id || n.outerHTML.slice(0, 60)), NATIVE);
    expect(loose).toEqual([]);
  }
});

test("a dropdown is a button and a list: it opens, picks, tells the page and closes", async ({ page }) => {
  await open(page);
  const btn = page.locator('.ui-select[data-for="tz"]');
  await expect(btn).toHaveText("UTC");
  await btn.click();
  const list = page.locator(".ui-pop [role=listbox]");
  await expect(list.locator("[role=option]")).toHaveText(["UTC", "New York", "London", "Prague", "Local"]);
  await expect(list.locator('[aria-selected="true"]')).toHaveText("UTC");
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  await list.locator("[role=option]", { hasText: "Prague" }).click();
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(btn).toHaveText("Prague");
  await expect(page.locator("#tz")).toHaveValue("Europe/Prague");
  expect(await R(page, () => window.__replay.session.prefs.tz)).toBe("Europe/Prague");
});

test("the button follows a value set by code, by the test API and by a rebuilt option list", async ({ page }) => {
  await open(page);
  await page.selectOption("#tz", "Europe/London");
  await expect(page.locator('.ui-select[data-for="tz"]')).toHaveText("London");
  await R(page, () => { document.getElementById("tz").value = "local"; });
  await expect(page.locator('.ui-select[data-for="tz"]')).toHaveText("Local");
  await R(page, () => { const s = document.getElementById("model"); s.innerHTML = "<option value='a'>Alpha</option><option value='b' selected>Beta</option>"; });
  await expect(page.locator('.ui-select[data-for="model"]')).toHaveText("Beta");
});

test("a dropdown works from the keyboard and never steps the replay", async ({ page }) => {
  await open(page);
  const bar = await R(page, () => window.__replay.S.cursor);
  const btn = page.locator('.ui-select[data-for="speed"]');
  await btn.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".ui-pop [role=listbox]")).toBeVisible();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(page.locator("#speed")).toHaveValue("60");
  await expect(btn).toBeFocused();
  await btn.click();
  await page.keyboard.press("n");            // type-ahead inside the list, not "next bar"
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(btn).toBeFocused();
  expect(await R(page, () => window.__replay.S.cursor)).toBe(bar);
});

test("dropdowns made on the fly are enhanced too: the selected drawing's width", async ({ page }) => {
  await open(page);
  await R(page, () => { const s = document.createElement("select"); s.id = "late"; s.innerHTML = "<option>one</option><option>two</option>"; document.querySelector(".panel").appendChild(s); });
  await expect(page.locator('.ui-select[data-for="late"]')).toHaveText("one");
  expect(await R(page, () => document.getElementById("late").classList.contains("ui-native"))).toBe(true);
});

test("the layout dropdown from the bug report is the app's own list, with pictograms", async ({ page }) => {
  await open(page);
  await page.locator('.ui-select[data-for="layoutSel"]').click();
  const opts = page.locator(".ui-pop [role=option]");
  await expect(opts).toHaveText(["1 chart", "2 charts", "4 charts"]);
  await expect(opts.locator("svg.ic")).toHaveCount(4);   // three pictograms, and the check on the layout in use
  await opts.nth(1).click();
  expect(await R(page, () => window.__replay.panes().length)).toBe(2);
});

test("Space and Enter on a focused dropdown button open its list and leave the page's shortcuts alone", async ({ page }) => {
  await open(page);
  const snap = () => R(page, () => ({ sym: window.__replay.S.inst.symbol, cursor: window.__replay.S.cursor,
    open: window.__replay.state().open.length, pending: window.__replay.state().pending.length }));
  const before = await snap();
  const btn = page.locator('.ui-select[data-for="speed"]');
  await btn.focus();
  await page.keyboard.press("Space");
  await expect(page.locator(".ui-pop [role=listbox]")).toBeVisible();
  expect(await snap()).toEqual(before);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.locator(".ui-pop [role=listbox]")).toBeVisible();
  expect(await snap()).toEqual(before);
});

test("a dropdown keeps its label as its name; the native select is out of the accessibility tree", async ({ page }) => {
  await open(page);
  await expect(page.locator('.ui-select[data-for="model"]')).toHaveAttribute("aria-label", /^Model/);
  await expect(page.locator("#model")).toHaveAttribute("aria-hidden", "true");
  await page.locator('label[for="model"]').click();
  await expect(page.locator('.ui-select[data-for="model"]')).toBeFocused();
  await open(page, "/app/analytics/");
  await expect(page.locator('.ui-select[data-for="fSide"]')).toHaveAttribute("aria-label", /^Side/);
});
