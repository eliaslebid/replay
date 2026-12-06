// The control kit: the app's own controls stand in for every browser default.
const { test, expect } = require("@playwright/test");
const { tipOf } = require("./tip");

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
  const remote = [];
  page.on("request", (r) => { if (!r.url().startsWith("http://localhost")) remote.push(r.url()); });
  for (const path of PAGES) {
    await open(page, path);
    await R(page, () => document.fonts.ready);
    expect(await R(page, () => [...document.fonts].some((f) => f.family.replace(/"/g, "") === "JetBrains Mono" && f.status === "loaded"))).toBe(true);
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

test("no browser dropdown, date field or colour well is on show, on any of the three pages", async ({ page }) => {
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

test("a select added to the page after it loaded is enhanced too", async ({ page }) => {
  await open(page);
  await R(page, () => { const s = document.createElement("select"); s.id = "late"; s.innerHTML = "<option>one</option><option>two</option>"; document.querySelector(".panel").appendChild(s); });
  await expect(page.locator('.ui-select[data-for="late"]')).toHaveText("one");
  expect(await R(page, () => document.getElementById("late").classList.contains("ui-native"))).toBe(true);
});

test("the layout control from the bug report is a picker: three pictogram tiles and the sync switches, no native list", async ({ page }) => {
  await open(page);
  const btn = page.locator("#layoutBtn"), pop = page.locator(".ui-pop #layoutPop");
  const pathOf = () => btn.locator("#layoutIc svg path").getAttribute("d");
  await expect(btn).toBeVisible();
  await expect(page.locator('.ui-select[data-for="layoutSel"]')).toHaveCount(0);   // no kit dropdown, no native list: the select is only the value holder
  expect(await R(page, () => document.getElementById("layoutSel").classList.contains("ui-native"))).toBe(true);
  expect(await pathOf()).toBe(await R(page, () => Icons.PATHS.l1));
  await expect(btn).toHaveAttribute("aria-haspopup", "dialog");
  await expect(btn).toHaveAttribute("aria-label", "Chart layout: 1 chart");
  await expect(page.locator("#layoutPop")).toBeHidden();
  const home = () => R(page, () => { const e = document.getElementById("layoutPop"); return { parent: e.parentNode.classList.contains("chartwrap"), next: e.nextElementSibling ? e.nextElementSibling.id : null, prev: e.previousElementSibling.id }; });
  const homeBefore = await home();
  expect(homeBefore.parent).toBe(true);
  await btn.click();
  await expect(pop).toBeVisible();
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  const tiles = pop.locator("[data-layout]");
  await expect(tiles).toHaveCount(3);
  await expect(page.locator(".ui-pop [role=option]")).toHaveCount(0);   // not a dropdown list
  // The words of the old dropdown stay reachable for assistive technology; the captions are the visible ones.
  await expect(tiles).toHaveText(["Single", "Split", "Grid"]);
  expect(await tiles.evaluateAll((t) => t.map((b) => b.getAttribute("aria-label")))).toEqual(["1 chart", "2 charts", "4 charts"]);
  await expect(page.getByRole("button", { name: "4 charts" })).toHaveCount(1);
  expect(await tiles.evaluateAll((t) => t.map((b) => b.querySelectorAll(".pic i").length))).toEqual([4, 4, 4]);
  expect(await tiles.evaluateAll((t) => t.map((b) => b.getAttribute("aria-pressed")))).toEqual(["true", "false", "false"]);
  // Three across, the one in use outlined in amber.
  const g = await tiles.evaluateAll((t) => t.map((b) => { const r = b.getBoundingClientRect(); return { top: Math.round(r.top), left: r.left, w: r.width, edge: getComputedStyle(b).borderTopColor }; }));
  expect(new Set(g.map((x) => x.top)).size).toBe(1);
  expect(g[0].left).toBeLessThan(g[1].left);
  expect(g[1].left).toBeLessThan(g[2].left);
  expect(g[0].edge).not.toBe(g[1].edge);
  expect(g[1].edge).toBe(g[2].edge);
  // One chart: the sync rows are hidden and a muted line says why.
  await expect(page.locator("#syncBox")).toBeHidden();
  await expect(pop.locator("#syncNote")).toContainText("2 or 4 charts");
  // Grid: four panes, the pictogram changes, the popover stays open and the switches show.
  await pop.locator('[data-layout="4"]').click();
  await expect(page.locator("#panes.n4 .pane")).toHaveCount(4);
  expect(await R(page, () => document.getElementById("layoutSel").value)).toBe("4");
  expect(await pathOf()).toBe(await R(page, () => Icons.PATHS.l4));
  await expect(btn).toHaveAttribute("aria-label", "Chart layout: 4 charts");
  await expect(pop).toBeVisible();
  expect(await tiles.evaluateAll((t) => t.map((b) => b.getAttribute("aria-pressed")))).toEqual(["false", "false", "true"]);
  await expect(page.locator("#syncBox")).toBeVisible();
  await expect(pop.locator("#syncNote")).toBeHidden();
  const rows = pop.locator("#syncBox button");
  await expect(rows).toHaveText(["Symbol", "Timeframe", "Crosshair", "Drawings"]);
  expect(await rows.evaluateAll((r) => r.map((b) => b.getBoundingClientRect().height))).toEqual([32, 32, 32, 32]);
  // A switch is a pressed-state button drawn as a switch at the right of its row.
  const sw = await rows.first().evaluate((b) => { const k = b.querySelector(".sw"), r = b.getBoundingClientRect(), s = k.getBoundingClientRect(); return { fromRight: r.right - s.right, w: s.width, role: b.getAttribute("aria-pressed") }; });
  expect(sw.role).toBe("false");
  expect(sw.w).toBeGreaterThan(20);
  expect(sw.fromRight).toBeLessThan(14);
  // A click flips the state in the page and in the session.
  const syncSym = () => R(page, () => window.__replay.session.layout.sync.symbol);
  expect(await syncSym()).toBe(false);
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#syncSym")).toHaveAttribute("aria-pressed", "true");
  expect(await syncSym()).toBe(true);
  await rows.first().click();
  await expect(rows.first()).toHaveAttribute("aria-pressed", "false");
  expect(await syncSym()).toBe(false);
  // Escape closes it and the focus returns to the layout button; the switches stay in the document for app.js to write.
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(btn).toBeFocused();
  await expect(btn).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#layoutPop")).toBeHidden();
  expect(await home()).toEqual(homeBefore);   // kept: back in the same place, not rebuilt
  expect(await R(page, () => document.getElementById("layoutPop").hasAttribute("hidden"))).toBe(true);
  for (const id of ["syncSym", "syncTf", "syncCross", "syncDraw"]) await expect(page.locator("#" + id)).toBeAttached();
  // It opens again with its content intact, and the button toggles it.
  await btn.click();
  await expect(pop).toBeVisible();
  await btn.click();
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await btn.click();
  await expect(pop).toBeVisible();
  await page.mouse.click(300, 400);   // outside: on the chart
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(page.locator("#panes.n4 .pane")).toHaveCount(4);
});

test("the layout picker follows a value set from outside, and opens with the focus on the layout in use", async ({ page }) => {
  await open(page);
  await page.selectOption("#layoutSel", "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  const btn = page.locator("#layoutBtn");
  expect(await btn.locator("#layoutIc svg path").getAttribute("d")).toBe(await R(page, () => Icons.PATHS.l2));
  await btn.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator('.ui-pop #layoutPop [data-layout="2"]')).toBeFocused();
  await expect(page.locator('#layoutPop [data-layout="2"]')).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator('#layoutPop [data-layout="4"]')).toBeFocused();
  expect(await R(page, () => window.__replay.S.cursor)).toBeGreaterThan(0);   // Enter and Space belonged to the picker, not to the replay
  const before = await R(page, () => window.__replay.S.cursor);
  await page.keyboard.press("Space");   // presses the focused tile: a grid
  await expect(page.locator("#panes.n4 .pane")).toHaveCount(4);
  expect(await R(page, () => window.__replay.S.cursor)).toBe(before);
  await page.keyboard.press("Escape");
  await expect(btn).toBeFocused();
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

test("the session date is a button and a month: days outside the data cannot be picked", async ({ page }) => {
  await open(page);
  const btn = page.locator('.ui-date[data-for="start"]');
  await expect(btn).toHaveText("Mon 3 Mar 2025");
  await btn.click();
  const cal = page.locator(".ui-pop .ui-cal");
  await expect(cal.locator(".ui-cal-title")).toHaveText("March 2025");
  await expect(cal.locator(".ui-day.is-on")).toHaveText("3");
  const range = await R(page, () => ({ min: document.getElementById("start").min, max: document.getElementById("start").max }));
  expect(await cal.locator(".ui-day:not(:disabled)").evaluateAll((n, r) => n.every((b) => b.dataset.iso >= r.min && b.dataset.iso <= r.max), range)).toBe(true);
  await cal.locator('.ui-day[data-iso="2025-03-11"]').click();
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(page.locator("#start")).toHaveValue("2025-03-11");
  await expect(btn).toHaveText("Tue 11 Mar 2025");
  await btn.click();
  await page.locator('.ui-nav[aria-label="Previous month"]').click();
  await expect(page.locator(".ui-cal-title")).toHaveText("February 2025");
  await page.keyboard.press("Escape");
  await page.fill("#start", "2025-04-07");               // the test API still drives the real field
  await expect(btn).toHaveText("Mon 7 Apr 2025");
});

test("a colour is a swatch and a palette; the page hears the change", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  const sw = page.locator('.ui-color[data-for="csBodyUp"]');
  await sw.click();
  const pal = page.locator("#styleDlg .ui-pop .ui-pal");
  await expect(pal.locator(".ui-sw")).toHaveCount(24);
  await pal.locator('.ui-sw[data-c="#74aceb"]').click();
  await expect(page.locator("#csBodyUp")).toHaveValue("#74aceb");
  expect(await R(page, () => JSON.parse(localStorage.getItem("smcreplay.candles")).body.up)).toBe("#74aceb");
  await sw.click();
  await page.fill("#styleDlg .ui-hex", "#ABC");
  await page.keyboard.press("Enter");
  await expect(page.locator("#csBodyUp")).toHaveValue("#aabbcc");
  await expect(page.locator("#styleDlg")).toHaveAttribute("open", "");   // Enter in the palette does not close the dialog
});

test("Escape inside the palette closes the palette only; a second Escape closes chart settings", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  await page.locator('.ui-color[data-for="csBodyUp"]').click();
  await expect(page.locator("#styleDlg .ui-pal")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(page.locator("#styleDlg")).toHaveAttribute("open", "");
  await expect(page.locator('.ui-color[data-for="csBodyUp"]')).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#styleDlg")).not.toHaveAttribute("open", "");
});

test("Space and Enter on the date and colour buttons open them and leave the page's shortcuts alone", async ({ page }) => {
  await open(page);
  const snap = () => R(page, () => ({ sym: window.__replay.S.inst.symbol, cursor: window.__replay.S.cursor,
    open: window.__replay.state().open.length, pending: window.__replay.state().pending.length }));
  const before = await snap();
  const btn = page.locator('.ui-date[data-for="start"]');
  await btn.focus();
  await page.keyboard.press("Space");
  await expect(page.locator(".ui-pop .ui-cal")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(page.locator(".ui-pop .ui-cal")).toBeVisible();
  expect(await snap()).toEqual(before);
  await page.keyboard.press("Escape");
  await page.click("#styleBtn");
  const sw = page.locator('.ui-color[data-for="csBodyUp"]');
  await sw.focus();
  await page.keyboard.press("Space");
  await expect(page.locator(".ui-pop .ui-pal")).toBeVisible();
  expect(await snap()).toEqual(before);
});

test("a date and a colour keep their label as their name; the native inputs are out of the accessibility tree", async ({ page }) => {
  await open(page);
  await expect(page.locator('.ui-date[data-for="start"]')).toHaveAttribute("aria-label", /^Session start date: /);
  await expect(page.locator("#start")).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator("#csBodyUp")).toHaveAttribute("aria-hidden", "true");
  await expect(page.locator('.ui-color[data-for="csBodyUp"]')).toHaveAttribute("aria-label", /^Body colour of a rising candle: #/);
  await open(page, "/app/sessions/");
  await expect(page.locator('.ui-date[data-for="newStart"]')).toHaveAttribute("aria-label", /^Start date: /);
  await page.locator('label[for="newStart"]').click();
  await expect(page.locator('.ui-date[data-for="newStart"]')).toBeFocused();
});

/* ---- the calendar's keyboard ------------------------------------------------ */
const focusOn = (page) => R(page, () => { const a = document.activeElement; return { day: a.classList.contains("ui-day"), iso: a.dataset.iso || null }; });
async function press(page, key, iso) {
  await page.keyboard.press(key);
  const f = await focusOn(page);
  expect(f.day, "focus is on a day after " + key).toBe(true);   // never on body
  if (iso) expect(f.iso, "after " + key).toBe(iso);
}
const setStart = (page, iso) => R(page, (v) => { document.getElementById("start").value = v; }, iso);
const rangeOf = (page) => R(page, () => ({ min: document.getElementById("start").min, max: document.getElementById("start").max }));

test("the calendar's arrows move a day and a week; Enter picks the focused day", async ({ page }) => {
  await open(page);
  const btn = page.locator('.ui-date[data-for="start"]');
  await btn.click();
  expect((await focusOn(page)).iso).toBe("2025-03-03");
  await press(page, "ArrowRight", "2025-03-04");
  await press(page, "ArrowDown", "2025-03-11");
  await press(page, "ArrowLeft", "2025-03-10");
  await press(page, "ArrowUp", "2025-03-03");
  await press(page, "ArrowRight", "2025-03-04");
  await page.keyboard.press("Enter");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(page.locator("#start")).toHaveValue("2025-03-04");
  await expect(btn).toHaveText("Tue 4 Mar 2025");
  await expect(btn).toBeFocused();
});

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const monthTitle = (iso) => MONTH_NAMES[+iso.slice(5, 7) - 1] + " " + iso.slice(0, 4);
const addDays = (iso, n) => new Date(Date.parse(iso + "T00:00:00Z") + n * 864e5).toISOString().slice(0, 10);
/* The last month end, and the last year end, whose next day is also in the data. */
function crossings(min, max) {
  let month = null, year = null;
  for (let d = min; addDays(d, 1) <= max; d = addDays(d, 1)) {
    const n = addDays(d, 1);
    if (n.slice(8) !== "01") continue;
    month = { last: d, first: n };
    if (n.slice(5, 7) === "01") year = { last: d, first: n };
  }
  return { month, year };
}

test("the calendar's arrows cross a month and a year", async ({ page }) => {
  await open(page);
  const { min, max } = await rangeOf(page);
  const { month, year } = crossings(min, max);
  expect(month, "the data holds a month end with a next day").not.toBeNull();
  expect(year, "the data holds a year end with a next day").not.toBeNull();
  expect(addDays(year.first, -31) >= min, "a month before the year end is in the data").toBe(true);
  const btn = page.locator('.ui-date[data-for="start"]');
  await setStart(page, month.last);
  await btn.click();
  await expect(page.locator(".ui-cal-title")).toHaveText(monthTitle(month.last));
  await press(page, "ArrowRight", month.first);
  await expect(page.locator(".ui-cal-title")).toHaveText(monthTitle(month.first));
  await press(page, "ArrowLeft", month.last);
  await expect(page.locator(".ui-cal-title")).toHaveText(monthTitle(month.last));
  await page.keyboard.press("Escape");
  await setStart(page, year.last);
  await btn.click();
  await expect(page.locator(".ui-cal-title")).toHaveText(monthTitle(year.last));
  await press(page, "ArrowRight", year.first);
  await expect(page.locator(".ui-cal-title")).toHaveText(monthTitle(year.first));
  await press(page, "ArrowLeft", year.last);
  await expect(page.locator(".ui-cal-title")).toHaveText(monthTitle(year.last));
  await press(page, "PageDown", year.first);
  await expect(page.locator(".ui-cal-title")).toHaveText(monthTitle(year.first));
  await press(page, "PageUp", year.last.slice(0, 8) + "01");
});

test("the calendar stops at the last day of the data and at the first", async ({ page }) => {
  await open(page);
  const { min, max } = await rangeOf(page);
  const btn = page.locator('.ui-date[data-for="start"]');
  const title = page.locator(".ui-cal-title");
  const next = page.locator('.ui-nav[aria-label="Next month"]'), prev = page.locator('.ui-nav[aria-label="Previous month"]');
  await setStart(page, max);
  await btn.click();
  const shown = await title.textContent();
  await expect(next).toBeDisabled();
  await expect(prev).toBeEnabled();
  for (const k of ["ArrowRight", "ArrowDown", "PageDown"]) await press(page, k, max);
  await expect(title).toHaveText(shown);
  await expect(next).toBeDisabled();
  await page.keyboard.press("Escape");
  await setStart(page, min);
  await btn.click();
  const first = await title.textContent();
  await expect(prev).toBeDisabled();
  await expect(next).toBeEnabled();
  for (const k of ["ArrowLeft", "ArrowUp", "PageUp"]) await press(page, k, min);
  await expect(title).toHaveText(first);
  await expect(prev).toBeDisabled();
  await press(page, "ArrowRight", addDays(min, 1));   // the way back in still works
});

test("a month step by the buttons into the edge month keeps a day in focus", async ({ page }) => {
  await open(page);
  const { max } = await rangeOf(page);
  await setStart(page, max.slice(0, 8) + "01");
  await page.locator('.ui-date[data-for="start"]').click();
  await page.keyboard.press("PageUp");
  await page.keyboard.press("PageDown");
  expect(await focusOn(page)).toEqual({ day: true, iso: max.slice(0, 8) + "01" });
  await page.locator('.ui-nav[aria-label="Previous month"]').click();
  expect((await focusOn(page)).day).toBe(true);
  await page.locator('.ui-nav[aria-label="Next month"]').click();
  expect((await focusOn(page)).day).toBe(true);
  await expect(page.locator(".ui-cal-title")).toContainText(max.slice(0, 4));
});

test("a tooltip is the app's own, with the shortcut as a key; the system bubble has nothing to show", async ({ page }) => {
  await open(page);
  const btn = page.locator("#undoBtn");
  await btn.hover();
  const tip = page.locator(".ui-tip");
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText("Undo the last drawing change⌘Z");
  await expect(tip.locator("kbd")).toHaveText("⌘Z");
  expect(await btn.getAttribute("title")).toBeNull();
  expect(await tipOf(btn)).toBe("Undo the last drawing change (⌘Z)");
  await page.mouse.move(700, 400);
  await expect(tip).toHaveCount(0);
  expect(await btn.getAttribute("title")).toBe("Undo the last drawing change (⌘Z)");
});

test("a title changed under the pointer is held too", async ({ page }) => {
  await open(page);
  const m = page.locator("#magnet");
  await m.click();
  expect(await m.getAttribute("title")).toBeNull();
  expect(await tipOf(m)).toBe("Magnet: weak (click to cycle)");
});

test("checkboxes, sliders and the file button wear the app's styles", async ({ page }) => {
  await open(page);
  expect(await R(page, () => getComputedStyle(document.getElementById("qBrackets")).appearance)).toBe("none");
  await open(page, "/app/analytics/");
  expect(await R(page, () => getComputedStyle(document.getElementById("simStop")).appearance)).toBe("none");
  await open(page, "/app/sessions/");
  expect(await R(page, () => getComputedStyle(document.getElementById("newProp")).appearance)).toBe("none");
  expect(await R(page, () => getComputedStyle(document.getElementById("importFile")).fontFamily)).toMatch(/JetBrains Mono/);
});

test("nested titles: every titled ancestor is held, the nearest one's text shows, each comes back when the pointer leaves it", async ({ page }) => {
  await open(page);
  const btn = page.locator("#hideBal"), acct = page.locator("#acct"), tip = page.locator(".ui-tip");
  const btnTitle = await btn.getAttribute("title"), acctTitle = await acct.getAttribute("title");
  expect(acctTitle).toMatch(/^equity \$/);
  await btn.hover();
  await expect(tip).toHaveText(btnTitle);
  expect(await btn.getAttribute("title")).toBeNull();
  expect(await acct.getAttribute("title")).toBeNull();
  await page.locator("#acct .bal").hover();
  await expect(tip).toHaveText(acctTitle);
  expect(await btn.getAttribute("title")).toBe(btnTitle);
  expect(await acct.getAttribute("title")).toBeNull();
  expect(await tipOf(acct)).toBe(acctTitle);
  await page.mouse.move(700, 400);
  await expect(tip).toHaveCount(0);
  expect(await btn.getAttribute("title")).toBe(btnTitle);
  expect(await acct.getAttribute("title")).toBe(acctTitle);
});

test("a title the page clears while the element is held is not brought back", async ({ page }) => {
  await open(page);
  const tip = page.locator(".ui-tip");
  for (const clear of [(n) => n.removeAttribute("title"), (n) => { n.title = ""; }]) {
    const btn = page.locator("#undoBtn");
    await btn.hover();
    await expect(tip).toBeVisible();
    await btn.evaluate(clear);
    await expect(tip).toHaveCount(0);
    await expect.poll(() => btn.evaluate((n) => n.hasAttribute("data-tip") || n.hasAttribute("data-tip-held"))).toBe(false);
    await page.mouse.move(700, 400);
    expect(await btn.evaluate((n) => n.getAttribute("title") || "")).toBe("");
    await page.mouse.move(700, 400);
    await btn.evaluate((n) => n.setAttribute("title", "Undo the last drawing change (⌘Z)"));   // for the next round
  }
});

test("an element removed from the page while held leaves no tip and no error", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await open(page);
  await page.locator("#undoBtn").hover();
  await expect(page.locator(".ui-tip")).toBeVisible();
  await page.locator("#undoBtn").evaluate((n) => n.remove());
  await page.mouse.move(700, 400);
  await page.mouse.move(710, 410);
  await expect(page.locator(".ui-tip")).toHaveCount(0);
  expect(errors).toEqual([]);
});

const { answerNext } = require("./ask");
const { arm } = require("./arm");

test("confirm and prompt are the app's own dialogs and resolve like the browser's did", async ({ page }) => {
  await open(page);
  let native = 0;
  page.on("dialog", (d) => { native++; d.dismiss(); });

  const yes = R(page, () => window.UI.confirm({ title: "Clear all 3 logged trades?", text: "This cannot be undone.", ok: "Clear journal", danger: true }));
  const dlg = page.locator("dialog.ui-ask[open]");
  await expect(dlg.locator("h2")).toHaveText("Clear all 3 logged trades?");
  await expect(dlg.locator('[data-ask="ok"]')).toHaveText("Clear journal");
  await expect(dlg.locator('[data-ask="cancel"]')).toBeFocused();      // a destructive question rests on "no"
  await dlg.locator('[data-ask="ok"]').click();
  expect(await yes).toBe(true);
  await expect(page.locator("dialog.ui-ask")).toHaveCount(0);

  const no = R(page, () => window.UI.confirm({ title: "Sure?" }));
  await expect(page.locator("dialog.ui-ask[open]")).toBeVisible();
  await page.keyboard.press("Escape");
  expect(await no).toBe(false);

  const text = R(page, () => window.UI.prompt({ title: "Label text", value: "Note" }));
  await expect(page.locator(".ui-ask-input")).toBeFocused();
  await expect(page.locator(".ui-ask-input")).toHaveValue("Note");
  await page.keyboard.type("NY open sweep");                            // the old text was selected
  const bar = await R(page, () => window.__replay.S.cursor);
  await page.keyboard.press("Enter");
  expect(await text).toBe("NY open sweep");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(bar);      // typing "N" in the field never stepped the replay

  await answerNext(page, false);
  expect(await R(page, () => window.UI.prompt({ title: "Label text", value: "x" }))).toBeNull();
  expect(native).toBe(0);
});

test("the journal reset asks in the app's dialog", async ({ page }) => {
  await open(page);
  await R(page, () => { window.__replay.session.journal.push({ id: "t1", r: 1, pnl: 10, sym: "EURUSD", dir: "long" }); });
  await page.click("#reset");
  await expect(page.locator("dialog.ui-ask[open] h2")).toContainText("Clear all 1 logged trade");
  await page.locator('dialog.ui-ask [data-ask="cancel"]').click();
  expect(await R(page, () => window.__replay.session.journal.length)).toBe(1);
});

test("the replay stands still while the journal reset asks, and carries on after the answer", async ({ page }) => {
  await open(page);
  await R(page, () => { window.__replay.session.journal.push({ id: "t1", r: 1, pnl: 10, sym: "EURUSD", dir: "long" }); });
  await page.selectOption("#speed", "60");
  await page.click("#play");
  await expect(page.locator("#play")).toHaveText("Pause");
  await page.click("#reset");
  await expect(page.locator("dialog.ui-ask[open]")).toBeVisible();
  const bar = await R(page, () => window.__replay.S.cursor);
  await page.waitForTimeout(800);
  expect(await R(page, () => window.__replay.S.cursor)).toBe(bar);
  await expect(page.locator("#play")).toHaveText("Pause");
  await page.locator('dialog.ui-ask [data-ask="cancel"]').click();
  await expect.poll(() => R(page, () => window.__replay.S.cursor), { timeout: 3000 }).toBeGreaterThan(bar);
  expect(await R(page, () => window.__replay.session.journal.length)).toBe(1);
  await page.click("#play");
  await expect(page.locator("#play")).not.toHaveText("Pause");
});

test("the replay stands still while the label prompt is open, and the label keeps the bar it was drawn on", async ({ page }) => {
  await open(page);
  await page.selectOption("#speed", "60");
  await page.click("#play");
  await expect(page.locator("#play")).toHaveText("Pause");
  await arm(page, "textLabel");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.3);
  await expect(page.locator("dialog.ui-ask[open]")).toBeVisible();
  const open_ = await R(page, () => ({ cursor: window.__replay.S.cursor, time: window.__replay.S.bars[window.__replay.S.cursor].time }));
  await page.waitForTimeout(800);
  expect(await R(page, () => window.__replay.S.cursor)).toBe(open_.cursor);
  await expect(page.locator(".ui-ask-input")).toBeFocused();   // the chart's click does not keep the focus
  await page.keyboard.type("held");
  await page.keyboard.press("Enter");
  await expect.poll(() => R(page, () => window.__replay.drawings().length)).toBe(1);
  const d = await R(page, () => window.__replay.drawings()[0]);
  expect(d.extendData).toBe("held");
  expect(d.madeAt).toBe(open_.time);
  await page.click("#play");
  await expect(page.locator("#play")).not.toHaveText("Pause");
});

for (const vp of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1600, height: 950 }]) {
  test("nothing spills sideways at " + vp.width + " wide, on any page, in either theme", async ({ page }) => {
    await page.setViewportSize(vp);
    for (const path of PAGES) {
      await open(page, path);
      for (const theme of ["dark", "light"]) {
        await R(page, (t) => document.documentElement.setAttribute("data-theme", t), theme);
        const wide = await R(page, () => [...document.querySelectorAll(".topbar, .rangebar, #replaybar, #positions .phead, .panel, .pagemain")]
          .filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className));
        expect(wide).toEqual([]);
        expect(await R(page, () => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
    }
  });
}

/* A bar that wraps does not spill sideways, so the guard above cannot see it: each of the four stays one row tall. */
for (const vp of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1600, height: 950 }]) {
  test("the toolbar, the range bar, the replay bar and the positions head each stay on one row at " + vp.width + " wide, in either theme, with a trade open", async ({ page }) => {
    await page.setViewportSize(vp);
    await open(page);
    const ROWS = [{ bar: ".topbar", rows: 1 }, { bar: ".rangebar", rows: 1 }, { bar: "#replaybar", rows: 1 }, { bar: "#positions .phead", rows: 1 }];
    const heights = () => R(page, () => [".topbar", ".rangebar", "#replaybar", "#positions .phead"].map((s) => {
      const bar = document.querySelector(s), min = parseFloat(getComputedStyle(bar).minHeight);
      return { bar: s, rows: Math.round(bar.getBoundingClientRect().height / min) };
    }));
    for (const theme of ["dark", "light"]) {
      await R(page, (t) => document.documentElement.setAttribute("data-theme", t), theme);
      expect(await heights()).toEqual(ROWS);
    }
    await R(page, () => { const r = window.__replay, p = r.S.bars[r.S.cursor].close;
      r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 }); });
    await page.click("#next1");
    await expect(page.locator("#acct .eq")).not.toHaveText("");
    expect(await heights()).toEqual(ROWS);
    expect(await R(page, () => { const e = document.querySelector("#acct .eq"); return e.scrollWidth <= e.clientWidth + 1; }), "the open P&L is not cut off").toBe(true);
  });
}

/* ---- polish from the phase's reviews ---------------------------------------- */
test("Tab inside the calendar closes it and the focus goes back to its button", async ({ page }) => {
  await open(page);
  const sel = page.locator('.ui-select[data-for="tz"]');
  await sel.focus();
  await page.keyboard.press("Enter");
  await expect(page.locator(".ui-pop [role=listbox]")).toBeVisible();
  await page.keyboard.press("Tab");            // the list does the same
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(sel).toBeFocused();
  const btn = page.locator('.ui-date[data-for="start"]');
  await btn.click();
  await expect(page.locator(".ui-pop .ui-cal")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(btn).toBeFocused();
  await btn.press("Space");
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(btn).toBeFocused();
});

test("the palette's swatches are one tab stop and move by arrows; Tab goes to the hex field, then closes", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  await R(page, () => { document.getElementById("csBodyUp").value = "#3fc088"; });   // the first swatch
  const sw = page.locator('.ui-color[data-for="csBodyUp"]');
  await sw.click();
  const at = () => R(page, () => [...document.querySelectorAll(".ui-sw")].indexOf(document.activeElement));
  expect(await R(page, () => [...document.querySelectorAll(".ui-sw")].filter((b) => b.tabIndex === 0).length)).toBe(1);
  expect(await at()).toBe(0);
  const seen = [];
  for (const k of ["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "ArrowUp", "ArrowLeft"]) { await page.keyboard.press(k); seen.push(await at()); }
  expect(seen).toEqual([1, 9, 8, 0, 0, 0]);   // a row is eight; the edges hold
  expect(await R(page, () => [...document.querySelectorAll(".ui-sw")].filter((b) => b.tabIndex === 0).length)).toBe(1);
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowDown");
  expect(await at()).toBe(16);
  await page.keyboard.press("ArrowDown");
  expect(await at()).toBe(16);                // the last row: down stays
  await page.keyboard.press("Tab");
  await expect(page.locator(".ui-hex")).toBeFocused();
  await expect(page.locator(".ui-pop .ui-pal")).toBeVisible();
  await page.keyboard.press("Tab");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(sw).toBeFocused();
  await expect(page.locator("#styleDlg")).toHaveAttribute("open", "");
  await sw.press("Space");
  await page.keyboard.press("Shift+Tab");
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(sw).toBeFocused();
  await sw.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");          // a swatch picks with Enter
  await expect(page.locator("#csBodyUp")).toHaveValue("#2fa7a0");
});

test("the selected day shows the focus ring and stays amber under the pointer", async ({ page }) => {
  await open(page);
  await page.locator('.ui-date[data-for="start"]').focus();
  await page.keyboard.press("Enter");          // opened from the keyboard: the focus is visible
  const on = page.locator(".ui-day.is-on");
  const amber = await R(page, () => { const s = document.createElement("i"); s.style.color = "var(--am)"; document.body.appendChild(s); const c = getComputedStyle(s).color; s.remove(); return c; });
  const look = () => on.evaluate((n) => { const c = getComputedStyle(n); return { bg: c.backgroundColor, ring: c.boxShadow }; });
  expect(await on.evaluate((n) => n === document.activeElement)).toBe(true);
  const focused = await look();
  expect(focused.bg).toBe(amber);
  expect(focused.ring).not.toBe("none");
  await page.keyboard.press("ArrowRight");     // focus leaves it
  const idle = await look();
  expect(idle.bg).toBe(amber);
  expect(idle.ring).toBe("none");
  await on.hover();
  expect((await look()).bg).toBe(amber);
});

test("the calendar, the palette and the dropdown are named; days carry their full date; separators are presentation", async ({ page }) => {
  await open(page);
  await page.locator('.ui-date[data-for="start"]').click();
  const pop = page.locator(".ui-pop");
  await expect(pop).toHaveAttribute("role", "dialog");
  await expect(pop).toHaveAttribute("aria-label", "Choose a date");
  await expect(pop.locator('.ui-day[data-iso="2025-03-11"]')).toHaveAttribute("aria-label", "Tue 11 Mar 2025");
  expect(await pop.locator(".ui-day").evaluateAll((n) => n.every((b) => b.getAttribute("aria-label") === window.UI.dateLabel(b.dataset.iso)))).toBe(true);
  await page.keyboard.press("Escape");
  await page.click("#styleBtn");
  await page.locator('.ui-color[data-for="csBodyUp"]').click();
  await expect(pop).toHaveAttribute("role", "dialog");
  await expect(pop).toHaveAttribute("aria-label", "Choose a colour");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await page.locator('.ui-select[data-for="model"]').click();
  await expect(page.locator(".ui-pop [role=listbox]")).toHaveAttribute("aria-label", await R(page, () => document.getElementById("model").labels[0].textContent.trim()));
  await page.keyboard.press("Escape");
  await R(page, () => window.UI.menu(document.getElementById("undoBtn"), [{ heading: "Group" }, { label: "One" }, { sep: true }, { label: "Two" }]));
  await expect(page.locator(".ui-pop .ui-head")).toHaveAttribute("role", "presentation");
  await expect(page.locator(".ui-pop .ui-sep")).toHaveAttribute("role", "presentation");
});

test("an element with a title shows its tip when the keyboard focuses it, and loses it on Escape and on blur", async ({ page }) => {
  await open(page);
  const tip = page.locator(".ui-tip");
  await page.locator("#styleBtn").focus();
  await page.keyboard.press("Tab");
  const here = await R(page, () => { const a = document.activeElement; return { id: a.id, tip: a.getAttribute("data-tip") }; });
  expect(here.tip, "the focused element had a title, and the kit now holds it").toBeTruthy();
  await expect(tip).toBeVisible();
  await expect(tip).toHaveText(new RegExp("^" + here.tip.replace(/\s*\(([^()]{1,8})\)$/, "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  expect(await R(page, (id) => document.getElementById(id).getAttribute("title"), here.id)).toBeNull();
  await page.keyboard.press("Escape");
  await expect(tip).toHaveCount(0);
  await page.keyboard.press("Shift+Tab");     // back to the one before: its tip, and the first one's title is back
  await expect(tip).toBeVisible();
  expect(await R(page, (id) => document.getElementById(id).getAttribute("title"), here.id)).toBe(here.tip);
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");           // the second hop: the tip of the one before is gone with the blur
  await expect(tip).toHaveCount(1);
  await page.mouse.click(700, 400);           // a click elsewhere: focus leaves, nothing is left held
  await expect(tip).toHaveCount(0);
  expect(await R(page, () => document.querySelectorAll("[data-tip-held]").length)).toBe(0);
});

test("a click's focus needs no tip of its own, and the pointer's tip survives a blur elsewhere", async ({ page }) => {
  await open(page);
  await page.locator("#styleBtn").focus();
  await page.keyboard.press("Tab");
  await page.mouse.move(700, 400);
  await page.locator("#undoBtn").hover();
  await expect(page.locator(".ui-tip")).toHaveText("Undo the last drawing change⌘Z");
  await page.locator("#undoBtn").click();     // a mouse click focuses it, no second tip
  await expect(page.locator(".ui-tip")).toHaveCount(0);
  await page.mouse.move(700, 400);
  expect(await page.locator("#undoBtn").getAttribute("title")).toBe("Undo the last drawing change (⌘Z)");
});

test("a press on the backdrop of a question cancels it, as Escape does; a press inside does not", async ({ page }) => {
  await open(page);
  const yes = R(page, () => window.UI.confirm({ title: "Sure?" }));
  const dlg = page.locator("dialog.ui-ask[open]");
  await expect(dlg).toBeVisible();
  await dlg.locator("h2").click();
  await expect(dlg).toBeVisible();
  await page.mouse.click(4, 4);
  expect(await yes).toBe(false);
  await expect(page.locator("dialog.ui-ask")).toHaveCount(0);
  const text = R(page, () => window.UI.prompt({ title: "Label text", value: "keep" }));
  await expect(page.locator(".ui-ask-input")).toBeVisible();
  await page.locator(".ui-ask-input").click();
  await expect(page.locator("dialog.ui-ask[open]")).toBeVisible();
  await page.mouse.click(4, 4);
  expect(await text).toBeNull();
});

test("every icon-only element with a title has a name of its own, on all three pages and in the states that make more", async ({ page }) => {
  const bare = () => R(page, () => [...document.querySelectorAll("[title], [data-tip]")]
    .filter((n) => n.id !== "tv-attr-logo" && !n.textContent.trim() && !n.getAttribute("aria-label") && !(n.labels && n.labels.length))   // the chart library's own attribution link is not ours
    .map((n) => n.outerHTML.slice(0, 120)));
  await open(page);
  expect(await bare()).toEqual([]);
  await R(page, () => { const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 });
    r.place({ dir: "long", type: "limit", entry: p - 0.002, sl: p - 0.005, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 }); });
  await page.click("#next1");
  expect(await bare()).toEqual([]);
  await page.click('.rail button[data-flyout]');
  expect(await bare()).toEqual([]);
  await page.keyboard.press("Escape");
  await arm(page, "horizontalStraightLine");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(() => R(page, () => window.__replay.drawings().length)).toBe(1);
  await expect(page.locator(".drawbar")).toBeVisible();
  expect(await bare()).toEqual([]);
  await page.selectOption("#layoutSel", "2");
  await page.click("#indBtn");
  expect(await bare()).toEqual([]);
  for (const path of ["/app/sessions/", "/app/analytics/"]) {
    await open(page, path);
    expect(await bare()).toEqual([]);
  }
});

test("in the light theme the coloured buttons and links stay legible, and no link is the browser's blue", async ({ page }) => {
  await open(page);
  await R(page, () => document.documentElement.setAttribute("data-theme", "light"));
  await page.waitForTimeout(400);   // the buttons ease their colours
  const worst = await R(page, () => {
    const parse = (c) => c.match(/[\d.]+/g).map(Number);
    const lum = (c) => { const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
    const bg = (n) => { for (let e = n; e; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] > 0) { if (c.length < 4 || c[3] === 1) return c; } } return [252, 251, 248]; };
    return ["#qBuy", "#qSell", "#play", "#next1", "#enter", ".hint a", "#hideBal"].map((q) => {
      const n = document.querySelector(q), cs = getComputedStyle(n), a = lum(parse(cs.color)), b = lum(bg(n));
      return { q, ratio: (Math.max(a, b) + .05) / (Math.min(a, b) + .05), color: cs.color };
    });
  });
  for (const w of worst) { expect(w.ratio, w.q + " " + w.color).toBeGreaterThan(3); if (w.q === ".hint a") expect(w.color).not.toBe("rgb(0, 0, 238)"); }
});

/* ---- the toolbar: brand, session, pinned timeframes ---------------------------- */
test("the chart-type button is an icon with the chevron: no visible text, a name that says the type, and the icon follows the pick", async ({ page }) => {
  await open(page);
  const btn = page.locator('.ui-select[data-for="ctype"]');
  const pathOf = () => btn.locator(".ui-ic:not(.ui-chev) svg path").getAttribute("d");
  await expect(btn).toBeVisible();
  expect(await btn.evaluate((b) => [...b.querySelectorAll(".ui-label")].every((l) => l.offsetWidth === 0))).toBe(true);   // the word is not on show
  expect(await btn.evaluate((b) => b.innerText.trim())).toBe("");
  expect(await pathOf()).toBe(await R(page, () => Icons.PATHS.candles));
  await expect(btn).toHaveAttribute("aria-label", "Chart type: Candles");
  await btn.click();
  await page.locator('.ui-pop [role=option]', { hasText: "Line" }).click();
  expect(await R(page, () => document.getElementById("ctype").value)).toBe("line");
  expect(await pathOf()).toBe(await R(page, () => Icons.PATHS.line));
  await expect(btn).toHaveAttribute("aria-label", "Chart type: Line");
  await expect(page.locator("#layoutBtn #layoutIc svg path")).toHaveAttribute("d", await R(page, () => Icons.PATHS.l1));
});

// One row in every layout: the sync switches live in the layout picker, not in the bar.
for (const clk of ["m5", "m1"]) {
 for (const n of [1, 2, 4]) {
  for (const vp of [{ width: 1280, height: 800 }, { width: 1400, height: 900 }, { width: 1440, height: 900 }, { width: 1600, height: 950 }]) {
    test("the toolbar is one row with " + (n === 1 ? "one chart" : n + " charts") + " at " + vp.width + " wide on the " + clk.toUpperCase() + " clock, and carries the session and the statistics", async ({ page }) => {
      await page.setViewportSize(vp);
      await open(page, "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=" + clk);
      await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
      if (n > 1) {
        await page.selectOption("#layoutSel", String(n));
        await expect(page.locator("#panes.n" + n + " .pane")).toHaveCount(n);
        await expect(page.locator("#syncBox")).toBeHidden();   // the switches are in the picker, which is closed
      }
      const g = await R(page, () => {
        const bar = document.querySelector(".topbar");
        const kids = [...bar.children].filter((e) => e.offsetWidth > 0 && getComputedStyle(e).position !== "absolute");
        const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
        return { n: kids.length, sw: bar.scrollWidth, cw: bar.clientWidth, h: bar.getBoundingClientRect().height,
          off: Math.max.apply(null, kids.map((e) => Math.abs(mid(e) - mid(kids[0])))),
          // the free space in the row is what the spacer got (the span between the first and last child always fills the bar)
          slack: bar.querySelector(".grow").getBoundingClientRect().width,
          panelhead: document.querySelectorAll(".panelhead").length };
      });
      expect(g.n).toBeGreaterThan(12);
      expect(g.off, "every child on the bar's centre line").toBeLessThanOrEqual(2);   // the children differ in height, so the centre line stands for "top within 2px"
      expect(g.h).toBeLessThanOrEqual(42);
      expect(g.sw).toBeLessThanOrEqual(g.cw + 1);
      // The next phase takes about 28px from the chart column: the tightest layout keeps 36px for it.
      const need = vp.width === 1280 && clk === "m1" ? 36 : 8;
      expect(g.slack).toBeGreaterThanOrEqual(need);
      expect(g.panelhead).toBe(0);
      for (const sel of ["#sessLink", 'a[href="analytics/"]', "a.mark"]) {
        await expect(page.locator(".topbar " + sel)).toBeVisible();
      }
      // At 1400 and above the words are on show; below it the icons stand for them, with the names kept.
      const words = await R(page, () => ({ ind: document.querySelector("#indBtn .tlab").offsetWidth > 0, stats: document.querySelector(".statslink .tlab").offsetWidth > 0,
        indName: document.getElementById("indBtn").getAttribute("aria-label"), statsName: document.querySelector(".statslink").getAttribute("aria-label") }));
      expect(words.ind).toBe(vp.width >= 1400);
      expect(words.stats).toBe(vp.width >= 1400);
      expect(words.indName).toBe("Indicators");
      expect(words.statsName).toBe("Stats");
      expect(await R(page, () => document.getElementById("sessLink").title)).toContain("Default");
    });
  }
 }
}

for (const clk of ["m5", "m1"]) {
  test("at 1000 wide the toolbar wraps and every control stays inside it and reachable, on the " + clk.toUpperCase() + " clock", async ({ page }) => {
    await page.setViewportSize({ width: 1000, height: 900 });
    await open(page, "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=" + clk);
    await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
    const g = await R(page, () => {
      const bar = document.querySelector(".topbar"), b = bar.getBoundingClientRect(), p = document.querySelector(".panel").getBoundingClientRect();
      const kids = [...bar.children].filter((e) => e.offsetWidth > 0 && getComputedStyle(e).position !== "absolute");
      return { outside: kids.filter((e) => { const r = e.getBoundingClientRect(); return r.left < b.left - 1 || r.right > b.right + 1 || r.bottom > b.bottom + 1; }).map((e) => e.id || e.className),
        n: kids.length, barRight: b.right, panelLeft: p.left, h: b.height, chartTop: document.querySelector("#panes").getBoundingClientRect().top, barBottom: b.bottom };
    });
    expect(g.n).toBeGreaterThan(12);
    expect(g.outside).toEqual([]);
    expect(g.barRight).toBeLessThanOrEqual(g.panelLeft + 1);   // the toolbar does not run under the side panel
    expect(g.h).toBeGreaterThan(40);                           // it did wrap
    expect(g.chartTop).toBeGreaterThanOrEqual(g.barBottom - 0.5);   // and the chart row follows its real height
    await expect(page.locator("#keysBtn")).toBeVisible();
    await page.click("#keysBtn");
    await expect(page.locator("#keysDlg")).toBeVisible();
  });
}

/* ---- the replay bar, the quick order and the positions head --------------------- */
const UI_KEY = "smcreplay.ui";
const stored = (page) => R(page, (k) => localStorage.getItem(k), UI_KEY);
const rect = (page, sel) => R(page, (q) => { const r = document.querySelector(q).getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom }; }, sel);
/* Press the grip and let go `dx, dy` away; `to` puts the pointer at a point of the window instead. */
async function dragGrip(page, dx, dy, to) {
  const g = await page.locator("#replaybar .rb-grip").boundingBox();
  const x = g.x + g.width / 2, y = g.y + g.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(to ? to.x : x + dx, to ? to.y : y + dy, { steps: 8 });
  await page.mouse.up();
}
async function reload(page) {
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}

test("the replay bar moves by its grip, stays on the charts, keeps its place across a reload and goes home on a double-click", async ({ page }) => {
  await open(page);
  expect(await stored(page)).toBeNull();
  await expect(page.locator("#replaybar .rb-grip")).toHaveAttribute("aria-label", "Move the replay bar");
  const home = await rect(page, "#replaybar");
  await dragGrip(page, -200, -150);
  const moved = await rect(page, "#replaybar");
  expect(moved.x).toBeCloseTo(home.x - 200, 0);
  expect(moved.y).toBeCloseTo(home.y - 150, 0);
  expect(JSON.parse(await stored(page)).replay).toEqual({ dx: -200, dy: -150 });

  // Far out, either way: it stops at the edge of the charts.
  const vp = page.viewportSize();
  await dragGrip(page, 0, 0, { x: 2, y: 2 });
  let panes = await rect(page, "#panes"), bar = await rect(page, "#replaybar");
  expect(Math.abs(bar.x - panes.x)).toBeLessThanOrEqual(1);
  expect(Math.abs(bar.y - panes.y)).toBeLessThanOrEqual(1);
  await dragGrip(page, 0, 0, { x: vp.width - 2, y: vp.height - 2 });
  bar = await rect(page, "#replaybar");
  expect(Math.abs(bar.r - panes.r)).toBeLessThanOrEqual(1);
  expect(Math.abs(bar.b - panes.b)).toBeLessThanOrEqual(1);

  await dragGrip(page, -300, -100);
  const kept = await rect(page, "#replaybar");
  await reload(page);
  const back = await rect(page, "#replaybar");
  expect(back.x).toBeCloseTo(kept.x, 0);
  expect(back.y).toBeCloseTo(kept.y, 0);

  await page.locator("#replaybar .rb-grip").dblclick();
  const again = await rect(page, "#replaybar");
  expect(again.x).toBeCloseTo(home.x, 0);
  expect(again.y).toBeCloseTo(home.y, 0);
  await reload(page);
  const after = await rect(page, "#replaybar");
  expect(after.x).toBeCloseTo(home.x, 0);
  expect(after.y).toBeCloseTo(home.y, 0);
  // The controls still work where it was put.
  const c0 = await R(page, () => window.__replay.S.cursor);
  await page.click("#next1");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0 + 1);
});

test("nothing is written to smcreplay.ui by loading, stepping or playing: only a drag or a collapse writes it", async ({ page }) => {
  await open(page);
  await page.click("#next1");
  await page.click("#play");
  await page.click("#play");
  await page.click("#hideBal");
  await reload(page);
  expect(await stored(page)).toBeNull();
  await page.click("#posToggle");
  expect(JSON.parse(await stored(page))).toEqual({ pos: false });
});

test("the collapse button folds the positions table away and back, and the choice survives a reload", async ({ page }) => {
  await open(page);
  const tog = page.locator("#posToggle");
  await expect(tog).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#positions .ptable")).toBeVisible();
  const open0 = await rect(page, "#positions"), panes0 = await rect(page, "#panes");
  await tog.click();
  await expect(tog).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#positions")).toHaveClass(/\bis-collapsed\b/);
  await expect(page.locator("#positions .ptable")).toBeHidden();
  for (const sel of ["#positions .ptabs", "#acct .bal", "#hideBal", "#posToggle"]) await expect(page.locator(sel)).toBeVisible();
  const shut = await rect(page, "#positions"), panes1 = await rect(page, "#panes");
  expect(shut.b - shut.y).toBeLessThan(open0.b - open0.y);
  expect(panes1.b).toBeGreaterThan(panes0.b);   // the charts take the room
  expect(JSON.parse(await stored(page)).pos).toBe(false);
  await reload(page);
  await expect(tog).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("#positions .ptable")).toBeHidden();
  await tog.click();
  await expect(tog).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#positions")).not.toHaveClass(/\bis-collapsed\b/);
  await expect(page.locator("#positions .ptable")).toBeVisible();
  await reload(page);
  await expect(page.locator("#positions .ptable")).toBeVisible();
});

test("the quick order shows the bid under SELL and the ask under BUY, a spread apart around the close", async ({ page }) => {
  await open(page);
  const q = await R(page, () => {
    const r = window.__replay, b = r.S.bars[r.S.cursor];
    return { bid: document.getElementById("qBid").textContent, ask: document.getElementById("qAsk").textContent, close: b.close,
      sell: document.getElementById("qSell").textContent, buy: document.getElementById("qBuy").textContent };
  });
  expect(q.sell).toContain("SELL");
  expect(q.buy).toContain("BUY");
  const bid = parseFloat(q.bid), ask = parseFloat(q.ask);
  expect(bid).toBeLessThanOrEqual(q.close);
  expect(ask).toBeGreaterThanOrEqual(q.close);
  expect(ask).toBeGreaterThan(bid);
  expect(Math.abs((bid + ask) / 2 - q.close)).toBeLessThan(0.00002);
  await page.click("#next1");
  const c1 = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  expect(Math.abs((parseFloat(await page.locator("#qBid").textContent()) + parseFloat(await page.locator("#qAsk").textContent())) / 2 - c1)).toBeLessThan(0.00002);
});

// The drawing and order specs click the chart between these fractions; neither overlay may sit there.
for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 800 }]) {
  for (const n of [1, 2, 4]) {
    test("the middle of the chart is free of the replay bar and the quick order with " + n + " chart" + (n > 1 ? "s" : "") + " at " + vp.width + "x" + vp.height, async ({ page }) => {
      await page.setViewportSize(vp);
      await open(page);
      if (n > 1) {
        await page.selectOption("#layoutSel", String(n));
        await expect(page.locator("#panes.n" + n + " .pane")).toHaveCount(n);
      }
      await expect.poll(() => R(page, () => window.__replay.panes().every((p) => p.ready)), { timeout: 20000 }).toBe(true);
      const hits = await R(page, () => {
        const r = document.getElementById("chart").getBoundingClientRect(), panes = document.getElementById("panes"), out = [];
        for (let fx = 0.25; fx <= 0.7501; fx += 0.05) {
          for (let fy = 0.1; fy <= 0.8001; fy += 0.05) {
            const el = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
            if (!el || !panes.contains(el) || el.closest("#replaybar, #quicktrade")) out.push([+fx.toFixed(2), +fy.toFixed(2), el && (el.id || el.className)]);
          }
        }
        return out;
      });
      expect(hits).toEqual([]);
      // and both are on screen, over the charts
      for (const sel of ["#replaybar", "#quicktrade"]) await expect(page.locator(sel)).toBeVisible();
    });
  }
}

/* ---- the status bar, the account table and the narrow layout --------------------- */
// A token as the browser resolves it (rgb / rgba), to compare with a computed colour.
const token = (page, name) => R(page, (n) => {
  const s = document.createElement("i");
  s.style.color = "var(" + n + ")";
  document.body.appendChild(s);
  const c = getComputedStyle(s).color;
  s.remove();
  return c;
}, name);

for (const clk of ["m5", "m1"]) {
  for (const vp of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }, { width: 1600, height: 950 }]) {
    test("the status bar is one 32px row at " + vp.width + " wide on the " + clk.toUpperCase() + " clock, with the clock unclipped", async ({ page }) => {
      await page.setViewportSize(vp);
      await open(page, "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=" + clk);
      await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
      const g = await R(page, () => {
        const bar = document.getElementById("rangebar"), b = bar.getBoundingClientRect();
        const kids = [...bar.children].filter((e) => e.offsetWidth > 0 && getComputedStyle(e).position !== "absolute");
        const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
        const clock = document.getElementById("clock");
        return { n: kids.length, h: b.height, sw: bar.scrollWidth, cw: bar.clientWidth,
          off: Math.max.apply(null, kids.map((e) => Math.abs(mid(e) - mid(kids[0])))),
          outside: kids.filter((e) => { const r = e.getBoundingClientRect(); return r.left < b.left - 1 || r.right > b.right + 1; }).map((e) => e.id || e.className),
          clockW: clock.clientWidth, clockFull: clock.scrollWidth };
      });
      expect(g.n).toBeGreaterThanOrEqual(9);
      expect(g.h).toBeGreaterThanOrEqual(31);
      expect(g.h).toBeLessThanOrEqual(33);
      expect(g.off, "every child on the bar's centre line").toBeLessThanOrEqual(2);
      expect(g.sw).toBeLessThanOrEqual(g.cw + 1);
      expect(g.outside).toEqual([]);
      expect(g.clockFull).toBeLessThanOrEqual(g.clockW + 1);
      expect(g.clockW).toBeGreaterThan(150);
      // Random is the dice, named; its tooltip is kept.
      const rnd = page.locator("#random");
      await expect(rnd).toHaveAttribute("aria-label", "Random date");
      await expect(rnd).toHaveAttribute("title", /random date/i);
      expect(await rnd.evaluate((b) => b.innerText.trim())).toBe("");
      expect(await rnd.locator("svg path").getAttribute("d")).toBe(await R(page, () => Icons.PATHS.dice));
    });
  }
}

test("the selected positions tab is underlined in amber and each tab carries a count chip", async ({ page }) => {
  await open(page);
  const am = await token(page, "--am");
  const tabs = page.locator("#positions .ptabs [role=tab]");
  await expect(tabs).toHaveCount(3);
  const snap = () => R(page, () => [...document.querySelectorAll("#positions .ptabs [role=tab]")].map((t) => {
    const c = getComputedStyle(t), n = getComputedStyle(t.querySelector(".count"));
    return { tab: t.dataset.tab, sel: t.getAttribute("aria-selected"), bb: c.borderBottomColor, bw: c.borderBottomWidth, bg: c.backgroundColor,
      chip: n.backgroundColor !== "rgba(0, 0, 0, 0)" && parseFloat(n.borderTopLeftRadius) > 0 };
  }));
  for (const pick of ["pending", "closed", "open"]) {
    await page.click('#positions .ptabs [data-tab="' + pick + '"]');
    await page.mouse.move(5, 5);
    // The colours ease over a moment: wait for the strip to settle.
    await expect.poll(async () => (await snap()).map((t) => [t.tab, t.sel, t.bb === am, t.chip]))
      .toEqual(["open", "pending", "closed"].map((k) => [k, String(k === pick), k === pick, true]));
    const sel = (await snap()).find((t) => t.tab === pick);
    expect(sel.bw).toBe("2px");
    expect(sel.bg).toBe("rgba(0, 0, 0, 0)");   // the underline marks it, not a fill
  }
});

test("with an open position and a resting order the side cells are tinted tags and the row actions are small named buttons", async ({ page }) => {
  await open(page);
  await page.click("#qBuy");
  for (let i = 0; i < 4; i++) await page.click("#next1");
  await expect(page.locator("#ptable tr[data-id] td.long")).toHaveCount(1);
  const upBg = await token(page, "--up-bg"), dnBg = await token(page, "--dn-bg");
  // The tint is on the cell or on its ::before (the cell's text is the tag's label).
  const tagOf = (sel) => R(page, (q) => {
    const td = document.querySelector(q), c = getComputedStyle(td), b = getComputedStyle(td, "::before");
    return { bg: c.backgroundColor, before: b.content !== "none" ? b.backgroundColor : null, upper: c.textTransform, fs: parseFloat(c.fontSize) };
  }, sel);
  const t = await tagOf("#ptable tr[data-id] td.long");
  expect([t.bg, t.before]).toContain(upBg);
  expect(t.upper).toBe("uppercase");
  expect(t.fs).toBeLessThanOrEqual(10.5);
  const acts = await R(page, () => [...document.querySelectorAll("#ptable tr[data-id] button[data-a]")].map((b) => {
    const c = getComputedStyle(b), r = b.getBoundingClientRect();
    return { a: b.dataset.a, name: (b.textContent.trim() || b.getAttribute("aria-label") || ""), h: r.height, bg: c.backgroundColor };
  }));
  expect(acts.map((a) => a.a)).toEqual(expect.arrayContaining(["half", "close", "goto"]));
  for (const a of acts) {
    expect(a.name, a.a).not.toBe("");
    expect(a.h, a.a).toBeLessThanOrEqual(26);
    if (a.a !== "close") expect(a.bg, a.a + " is a ghost").toBe("rgba(0, 0, 0, 0)");
  }
  // Numbers line up on the right; the heads are small capitals.
  const cells = await R(page, () => {
    const row = document.querySelector("#ptable tr[data-id]"), th = getComputedStyle(document.querySelector("#ptable th:nth-child(4)"));
    return { num: getComputedStyle(row.children[3]).textAlign, fs: parseFloat(getComputedStyle(row.children[3]).fontSize), thFs: parseFloat(th.fontSize), thUp: th.textTransform };
  });
  expect(cells.num).toBe("right");
  expect(cells.fs).toBe(12);
  expect(cells.thFs).toBe(10);
  expect(cells.thUp).toBe("uppercase");
  // A resting sell limit: its "sell limit" cell is a red tag, its Cancel a small named button.
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "short", type: "limit", entry: p + 0.05, sl: p + 0.051, targets: [{ price: p + 0.04, pct: 1 }], lots: 1 }), px);
  await page.click('#positions .ptabs [data-tab="pending"]');
  await expect(page.locator("#ptable tr[data-id] td.short")).toHaveCount(1);
  const s = await tagOf("#ptable tr[data-id] td.short");
  expect([s.bg, s.before]).toContain(dnBg);
  const cancel = await R(page, () => { const b = document.querySelector("#ptable button[data-a=cancel]"); return { name: b.textContent.trim(), h: b.getBoundingClientRect().height }; });
  expect(cancel.name).toBe("Cancel");
  expect(cancel.h).toBeLessThanOrEqual(26);
});

test("at 800 wide the page scrolls down, never sideways; the replay bar and the quick order sit under the chart and the panel follows", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await open(page);
  const g = await R(page, () => {
    const se = document.scrollingElement, r = (id) => document.querySelector(id).getBoundingClientRect();
    return { sh: se.scrollHeight, ch: se.clientHeight, sw: se.scrollWidth, cw: se.clientWidth,
      rbPos: getComputedStyle(document.getElementById("replaybar")).position, qtPos: getComputedStyle(document.getElementById("quicktrade")).position,
      panes: r("#panes"), rb: r("#replaybar"), qt: r("#quicktrade"), wrap: r(".chartwrap"), panel: r(".panel") };
  });
  expect(g.sh).toBeGreaterThan(g.ch);
  expect(g.sw).toBeLessThanOrEqual(g.cw);
  expect(g.rbPos).toBe("static");
  expect(g.qtPos).toBe("static");
  expect(g.rb.top).toBeGreaterThanOrEqual(g.panes.bottom - 0.5);
  expect(g.qt.top).toBeGreaterThanOrEqual(g.rb.bottom - 0.5);
  expect(g.rb.width).toBeGreaterThan(700);
  expect(g.panel.top).toBeGreaterThanOrEqual(g.wrap.bottom - 0.5);
  // the status bar wraps but stays inside the page
  const out = await R(page, () => {
    const bar = document.getElementById("rangebar"), b = bar.getBoundingClientRect();
    return [...bar.children].filter((e) => e.offsetWidth > 0).filter((e) => { const r = e.getBoundingClientRect(); return r.left < b.left - 1 || r.right > b.right + 1; }).map((e) => e.id || e.className);
  });
  expect(out).toEqual([]);
});

test("at 390 wide nothing runs off the side of the page", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  const g = await R(page, () => {
    const se = document.scrollingElement, wide = [];
    // The bars and heads of the page; the chart's own canvas and legend clip themselves, the rail and the table scroll inside their boxes.
    for (const e of document.querySelectorAll(".topbar > *, #rangebar > *, .phead, .phead *, #replaybar > *, #quicktrade > *, .panel > *")) {
      const r = e.getBoundingClientRect();
      if (r.width && e.offsetParent !== null && (r.right > window.innerWidth + 1 || r.left < -1) && !e.closest(".ui-native")) wide.push(e.id || String(e.getAttribute("class")) || e.tagName);
    }
    return { sw: se.scrollWidth, cw: se.clientWidth, wide: wide.slice(0, 8) };
  });
  expect(g.sw).toBeLessThanOrEqual(g.cw);
  expect(g.wide).toEqual([]);
});
