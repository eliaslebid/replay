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

test("the light theme swaps the tokens; the old names are gone from the three pages", async ({ page }) => {
  await open(page);
  await page.click("#themeBtn");
  const v = (name) => R(page, (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);
  expect(await v("--c0")).toBe("#fcfbf8");
  expect(await v("--am")).toBe("#8b5f10");
  for (const path of PAGES) {
    if (path) await open(page, path);
    for (const old of ["--ink", "--ink-2", "--ink-3", "--line", "--line-soft", "--text", "--text-2", "--text-3", "--amber", "--amber-lift", "--down", "--serif", "--sans", "--mono"]) {
      expect(await v(old), (path || "/app/") + " " + old).toBe("");
    }
  }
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
  expect(await tiles.evaluateAll((t) => t.map((b) => b.getAttribute("aria-label")))).toEqual(["Single: 1 chart", "Split: 2 charts", "Grid: 4 charts"]);
  await expect(page.getByRole("button", { name: "Grid: 4 charts" })).toHaveCount(1);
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
  await expect(pal.locator(".ui-pal-grid .ui-sw")).toHaveCount(24);   // and the current colour (#4cc286) ahead of them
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
const { panel } = require("./panel");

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
  await panel(page, "journal");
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
  await panel(page, "journal");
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
      // The panel (320px) and its dock (44px) leave the chart column 28px narrower than the old panel did: 8px of slack is the floor everywhere.
      expect(g.slack).toBeGreaterThanOrEqual(8);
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

test("the status bar's buttons have its own metrics, and a pressed one is amber on its tint", async ({ page }) => {
  await open(page);
  await page.click('#scaleBtns button[data-scale="log"]');
  await expect(page.locator('#scaleBtns button[data-scale="log"]')).toHaveAttribute("aria-pressed", "true");
  await page.mouse.move(5, 5);
  const am = await token(page, "--am"), amBg = await R(page, () => { const e = document.createElement("i"); e.style.color = "var(--am-bg)"; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; });
  await expect.poll(() => R(page, () => { const c = getComputedStyle(document.querySelector('#scaleBtns button[data-scale="log"]')); return [c.color, c.backgroundColor]; })).toEqual([am, amBg]);
  const m = await R(page, () => [document.querySelector("#rangebar .ranges button"), document.querySelector("#rangebar .ui-date"), document.querySelector('#scaleBtns button[data-scale="log"]')]
    .map((e) => { const c = getComputedStyle(e); return { tag: e.tagName, size: c.fontSize, pad: c.paddingLeft + " " + c.paddingRight, h: e.getBoundingClientRect().height }; }));
  for (const x of m) expect(x).toEqual({ tag: "BUTTON", size: "12px", pad: "7px 7px", h: 24 });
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

// The quick buttons place market orders: the quote over each is the price that order fills at (fill.js opens a
// market order on its placement bar at the order's entry, the close, through the cost model with the market flag).
for (const side of ["buy", "sell"]) {
  test("the quote over " + side.toUpperCase() + " is the price a quick " + side + " fills at, in the positions table and in the book", async ({ page }) => {
    await open(page);
    await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
    const quote = await page.locator(side === "buy" ? "#qAsk" : "#qBid").textContent();
    await page.click(side === "buy" ? "#qBuy" : "#qSell");
    await expect.poll(() => R(page, () => window.__replay.state().open.length)).toBe(1);
    const g = await R(page, () => {
      const r = window.__replay, x = r.state().open[0], t = document.querySelector("#positions .ptable table");
      const col = [...t.querySelectorAll("tr:first-child th")].findIndex((th) => th.textContent.trim() === "Fill");
      return { book: x.res.fillPrice.toFixed(r.S.inst.digits), dir: x.order.dir, cell: t.querySelector("tr[data-id]").children[col].textContent.trim() };
    });
    expect(g.dir).toBe(side === "buy" ? "long" : "short");
    expect(g.book).toBe(quote);
    expect(g.cell).toBe(quote);
  });
}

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

/* ---- replay bar / quick order: review fixes ------------------------------------------ */
const box = (page, sel) => R(page, (q) => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left, y: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; }, sel);
const meets = (a, b) => a.x < b.r && b.x < a.r && a.y < b.b && b.y < a.b;
async function layoutN(page, n) {
  await page.selectOption("#layoutSel", String(n));
  await expect(page.locator("#panes.n" + n + " .pane")).toHaveCount(n);
  await expect.poll(() => R(page, () => window.__replay.panes().every((p) => p.ready)), { timeout: 20000 }).toBe(true);
}

test("at 800 wide with four charts chosen, the quick order is still one row under the chart", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await layoutN(page, 4);
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.locator("#panes .pane")).toHaveCount(1);
  for (const w of [800, 520]) {
    await page.setViewportSize({ width: w, height: 900 });
    // A resize that lands during a load leaves the multi-chart class on until the next relayout: the row must not depend on it.
    for (const multi of [false, true]) {
    await R(page, (m) => document.querySelector(".chartwrap").classList.toggle("multi", m), multi);
    const g = await R(page, () => {
      const q = document.getElementById("quicktrade"), kids = [...q.children].map((e) => e.getBoundingClientRect());
      return { pos: getComputedStyle(q).position, dir: getComputedStyle(q).flexDirection, tops: kids.map((r) => r.top), sw: q.scrollWidth, cw: q.clientWidth,
        qTop: q.getBoundingClientRect().top, panesBottom: document.getElementById("panes").getBoundingClientRect().bottom,
        page: document.scrollingElement.scrollWidth <= document.scrollingElement.clientWidth };
    });
    expect(g.pos).toBe("static");
    expect(g.dir).toBe("row");
    expect(Math.max(...g.tops) - Math.min(...g.tops)).toBeLessThanOrEqual(2);
    expect(g.sw).toBeLessThanOrEqual(g.cw + 1);
    expect(g.qTop).toBeGreaterThanOrEqual(g.panesBottom - 0.5);
    expect(g.page).toBe(true);
    }
  }
});

test("the quick order clears the legend, the favourites strip and the pane heads, and stays out of the chart's middle", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  const clear = async (what) => {
    const q = await box(page, "#quicktrade"), lg = await box(page, "#chart .chartlegend");
    expect(q.y, what + ": under the legend").toBeGreaterThanOrEqual(lg.b);
    for (const sel of ["#chart .chartlegend", "#favbar", ".pane:first-child .panehead"]) {
      const o = await box(page, sel);
      if (o && o.w && o.h) expect(meets(q, o), what + ": " + sel).toBe(false);
    }
    return q;
  };
  await clear("one chart");
  // Indicators and the DXY pane do not add rows to the legend over the strip.
  await page.click("#indBtn");
  for (const id of ["#indEma", "#indVwap"]) { await page.locator(id).check(); await expect(page.locator(id)).toBeChecked(); }
  await page.keyboard.press("Escape");
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ind)).toBeGreaterThanOrEqual(2);
  await expect(page.locator("#dxyBtn")).toBeEnabled({ timeout: 20000 });
  await page.click("#dxyBtn");
  await expect(page.locator("#dxyBtn")).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => R(page, () => window.__replay.panes()[0].refShown), { timeout: 20000 }).toBeGreaterThan(0);
  await clear("one chart with indicators and the DXY pane");
  await layoutN(page, 4);
  const q4 = await clear("four charts");
  expect(q4.y).toBeGreaterThanOrEqual((await box(page, ".pane:first-child .panehead")).b);
  await layoutN(page, 1);
  // A favourite tool: the strip shows, the legend moves under it, the quick order under both.
  await R(page, () => localStorage.setItem("smcreplay.favtools", JSON.stringify(["horizontalStraightLine", "textLabel"])));
  await reload(page);
  await expect(page.locator("#favbar")).toBeVisible();
  const qf = await clear("one chart with favourites");
  expect(qf.y).toBeGreaterThanOrEqual((await box(page, "#favbar")).b);
  await layoutN(page, 4);
  await clear("four charts with favourites");
});

for (const sym of ["EURUSD", "XAUUSD", "USDJPY"]) {
test("the quick order keeps fixed quote cells and its right edge well left of a quarter of the chart at 1280, on " + sym, async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, "/app/?sym=" + sym + "&tf=5m&from=2025-03-03&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol + ":" + window.__replay.panes()[0].ready)).toBe(sym + ":true");
  const g = await R(page, () => {
    const q = document.getElementById("quicktrade").getBoundingClientRect(), c = document.getElementById("chart").getBoundingClientRect();
    const cell = (id) => { const e = document.getElementById(id), s = getComputedStyle(e); return { w: e.getBoundingClientRect().width, num: s.fontVariantNumeric, align: s.textAlign, of: s.overflow, len: e.textContent.length }; };
    return { right: q.right, limit: c.left + c.width * 0.25 - 12, bid: cell("qBid"), ask: cell("qAsk"), ch: (() => { const s = document.createElement("span"); s.style.font = "500 12px " + getComputedStyle(document.body).fontFamily; s.style.position = "absolute"; s.textContent = "00000000"; document.body.appendChild(s); const w = s.getBoundingClientRect().width; s.remove(); return w; })() };
  });
  expect(g.right).toBeLessThanOrEqual(g.limit);
  for (const c of [g.bid, g.ask]) {
    expect(c.num).toContain("tabular-nums");
    expect(c.align).toBe("right");
    expect(c.of).toBe("hidden");
    expect(c.len).toBeLessThanOrEqual(8);                 // the longest quote of the instrument fits the cell
    expect(Math.abs(c.w - g.ch)).toBeLessThanOrEqual(0.5);   // a fixed eight characters, not a floor
  }
  // a longer quote neither widens the strip nor moves its right edge
  const q0 = await box(page, "#quicktrade");
  await R(page, () => { document.getElementById("qBid").textContent = "12345.6789"; document.getElementById("qAsk").textContent = "98765.4321"; });
  const q1 = await box(page, "#quicktrade");
  expect(Math.abs(q1.w - q0.w)).toBeLessThanOrEqual(0.5);
  expect(Math.abs(q1.r - q0.r)).toBeLessThanOrEqual(0.5);
});
}

test("the quotes are a dash before the bars, the active chart's bid and ask from the cost model, and follow the symbol and the active pane", async ({ page }) => {
  // Before any bar: hold the data back and look.
  let release, hit = 0;
  const held = new Promise((r) => { release = r; });
  await page.route("**/data/EURUSD/**", async (route) => { hit++; await held; await route.continue(); });
  await page.addInitScript(() => { if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); } });
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  await expect.poll(() => hit, "the bars were asked for and are being held").toBeGreaterThan(0);
  await expect(page.locator("#qBid")).toHaveText("—");
  await expect(page.locator("#qAsk")).toHaveText("—");
  release();
  await page.unroute("**/data/EURUSD/**");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  // The bid and the ask are what the session's cost model gives for the bar, to the digit.
  const want = () => R(page, () => {
    const r = window.__replay, S = r.S, b = S.bars[S.cursor], prefs = r.session.prefs;
    const name = (prefs.costsBySymbol || {})[S.inst.symbol] || prefs.costs;
    const m = r.Co.model(r.Co.snapshot(name, prefs.custom), S.inst.pip), kz = !!b.session;
    // a market sell's and a market buy's fill on this bar
    return { bid: m.entryPrice(-1, b.close, kz, true).toFixed(S.inst.digits), ask: m.entryPrice(1, b.close, kz, true).toFixed(S.inst.digits), close: b.close };
  });
  const have = () => R(page, () => ({ bid: document.getElementById("qBid").textContent, ask: document.getElementById("qAsk").textContent }));
  let w = await want();
  expect(await have()).toEqual({ bid: w.bid, ask: w.ask });
  await page.click("#next1");
  w = await want();
  expect(await have()).toEqual({ bid: w.bid, ask: w.ask });
  const eur = w.close;
  // Another symbol on the chart: the quotes move to its prices.
  const onSymbols = (want) => expect.poll(() => R(page, () => { const r = window.__replay, l = r.panes(); return l.map((p) => p.symbol).join(",") + ":" + r.S.inst.symbol + ":" + l.every((p) => p.ready); }), { timeout: 30000 }).toBe(want);
  await page.selectOption("#symbol", "GBPUSD");
  await onSymbols("GBPUSD:GBPUSD:true");
  w = await want();
  expect(await have()).toEqual({ bid: w.bid, ask: w.ask });
  expect(Math.abs(w.close - eur)).toBeGreaterThan(0.05);
  // Two charts with different symbols: the quotes follow the active one.
  await page.selectOption("#symbol", "EURUSD");
  await onSymbols("EURUSD:EURUSD:true");
  await layoutN(page, 2);
  await page.selectOption("#paneSym1", "GBPUSD");
  await expect.poll(() => R(page, () => window.__replay.panes().map((p) => p.symbol + (p.ready ? "" : "?")).join(",")), { timeout: 30000 }).toBe("EURUSD,GBPUSD");
  for (const k of [1, 0, 1]) {
    await R(page, (i) => window.__replay.activate(i), k);
    w = await want();
    expect(await R(page, () => window.__replay.S.inst.symbol)).toBe(k ? "GBPUSD" : "EURUSD");
    expect(await have()).toEqual({ bid: w.bid, ask: w.ask });
  }
});

const inside = (b, p) => b.x >= p.x - 1 && b.y >= p.y - 1 && b.r <= p.r + 1 && b.b <= p.b + 1;
test("a stored place far off the charts is brought back onto them; a broken record is ignored", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); localStorage.setItem("smcreplay.ui", JSON.stringify({ replay: { dx: 99999, dy: -99999 } })); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect.poll(async () => inside(await box(page, "#replaybar"), await box(page, "#panes"))).toBe(true);
  // Garbage: the page loads and the bar is at home.
  await R(page, () => localStorage.setItem("smcreplay.ui", "{not json"));
  await reload(page);
  const b = await box(page, "#replaybar"), p = await box(page, "#panes");
  expect(errors).toEqual([]);
  expect(b.x + b.w / 2).toBeCloseTo(p.x + p.w / 2, -1);
  expect(p.b - b.b).toBeCloseTo(30, -1);
});

test("dragged to the right edge at 1600 wide, the replay bar stays on the charts when the window narrows", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 950 });
  await open(page);
  await dragGrip(page, 0, 0, { x: 1595, y: 400 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect.poll(async () => inside(await box(page, "#replaybar"), await box(page, "#panes"))).toBe(true);
});

test("the grip moves the bar by the arrow keys, stored like a drag, without stepping the replay; Home puts it back", async ({ page }) => {
  await open(page);
  const grip = page.locator("#replaybar .rb-grip");
  await expect(grip).toHaveAttribute("title", "Drag, or use the arrow keys; double-click or Home to put it back");
  const home = await box(page, "#replaybar"), c0 = await R(page, () => window.__replay.S.cursor);
  await grip.focus();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowUp");
  let b = await box(page, "#replaybar");
  expect(b.x).toBeCloseTo(home.x - 32, 0);
  expect(b.y).toBeCloseTo(home.y - 16, 0);
  await page.keyboard.press("ArrowRight");
  b = await box(page, "#replaybar");
  expect(b.x).toBeCloseTo(home.x - 16, 0);
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0);   // → is also "next bar": not here
  expect(JSON.parse(await stored(page)).replay).toEqual({ dx: -16, dy: -16 });
  // Clamped at the charts' edge.
  for (let i = 0; i < 80; i++) await page.keyboard.press("ArrowDown");
  b = await box(page, "#replaybar");
  expect(b.b).toBeLessThanOrEqual((await box(page, "#panes")).b + 1);
  await page.keyboard.press("Home");
  b = await box(page, "#replaybar");
  expect(b.x).toBeCloseTo(home.x, 0);
  expect(b.y).toBeCloseTo(home.y, 0);
  expect(JSON.parse(await stored(page)).replay).toBeUndefined();
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0);
  // With Shift held the grip lets the keys through: ⇧← is the page's "step back", and the bar stays.
  await expect(grip).toBeFocused();
  await page.keyboard.press("Shift+ArrowLeft");
  await expect.poll(() => R(page, () => window.__replay.S.cursor)).toBe(c0 - 1);
  await page.keyboard.press("Shift+ArrowUp");
  b = await box(page, "#replaybar");
  expect(b.x).toBeCloseTo(home.x, 0);
  expect(b.y).toBeCloseTo(home.y, 0);
  expect(JSON.parse(await stored(page)).replay).toBeUndefined();
});

test("a drag ignores a second pointer and ends when the capture is lost", async ({ page }) => {
  await open(page);
  const home = await box(page, "#replaybar");
  const moved = await R(page, () => {
    const g = document.querySelector("#replaybar .rb-grip"), r = g.getBoundingClientRect(), x = r.left + 5, y = r.top + 5;
    const ev = (type, id, dx, dy) => g.dispatchEvent(new PointerEvent(type, { pointerId: id, button: 0, clientX: x + dx, clientY: y + dy, bubbles: true }));
    const left = () => document.getElementById("replaybar").getBoundingClientRect().left;
    ev("pointerdown", 1, 0, 0);
    ev("pointermove", 2, -300, -200);   // another finger
    const a = left();
    ev("pointerdown", 2, -10, -10);     // a second finger presses the grip: it does not take the drag over
    ev("pointermove", 2, -200, -150);
    const b = left();
    ev("pointermove", 1, -20, -10);
    ev("pointerup", 2, -200, -150);     // the other finger lets go: the drag goes on
    ev("pointermove", 1, -50, -40);
    const c = left();
    ev("lostpointercapture", 1, -50, -40);
    ev("pointermove", 1, -120, -90);    // after the capture is gone: no longer dragging
    return { afterOther: a, afterSecondDown: b, afterForeignUp: c, end: left() };
  });
  expect(moved.afterOther).toBeCloseTo(home.x, 0);
  expect(moved.afterSecondDown).toBeCloseTo(home.x, 0);
  expect(moved.afterForeignUp).toBeCloseTo(home.x - 50, 0);
  expect(moved.end).toBeCloseTo(home.x - 50, 0);
  expect(JSON.parse(await stored(page)).replay).toEqual({ dx: -50, dy: -40 });
});

test("the replay bar is kept on the charts when its own size changes", async ({ page }) => {
  await open(page);
  await dragGrip(page, 0, 0, { x: 1100, y: 500 });   // as far right as it goes
  const p = await box(page, "#panes");
  // The bar grows (a longer label in it): it moves back in.
  await R(page, () => { document.querySelector("#replaybar .rb-sq").style.width = "200px"; });
  await expect.poll(async () => (await box(page, "#replaybar")).r).toBeLessThanOrEqual(p.r + 1);
});

test("a click on a tab of the folded positions unfolds them on that tab", async ({ page }) => {
  await open(page);
  await page.click("#posToggle");
  await expect(page.locator("#positions .ptable")).toBeHidden();
  await page.click('#positions .ptabs [data-tab="closed"]');
  await expect(page.locator("#positions .ptable")).toBeVisible();
  await expect(page.locator("#posToggle")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('#positions .ptabs [data-tab="closed"]')).toHaveAttribute("aria-selected", "true");
  expect(JSON.parse(await stored(page)).pos).toBe(true);
});

test("the selected positions tab has no fill in either theme, only the underline", async ({ page }) => {
  await open(page);
  for (const theme of ["dark", "light"]) {
    await R(page, (t) => document.documentElement.setAttribute("data-theme", t), theme);
    await page.mouse.move(5, 5);
    const am = await token(page, "--am");
    // The colours ease over a moment after the theme changes.
    await expect.poll(() => R(page, () => { const t = document.querySelector('#positions .ptabs [aria-selected="true"]'), c = getComputedStyle(t); return [c.backgroundColor, c.borderBottomColor]; }), theme)
      .toEqual(["rgba(0, 0, 0, 0)", am]);
  }
});

/* ---- the right panel: four panels behind a dock ---------------------------------------- */
// Every id of the old side panel, in the view it now lives in (the banners stay above the views).
const VIEW_IDS = {
  order: ["watchBox", "watch", "dirseg", "typeseg", "entry", "sizeValue", "sizeMode", "riskQuick", "slValue", "slMode", "riskBase", "legs", "addLeg",
    "beOn", "beValue", "beOffset", "tags", "model", "checklist", "sizing", "ticketError", "enter"],
  drawings: ["tree", "treeEmpty"],
  journal: ["reset", "mixedWarn", "stats", "tradelog", "logempty", "export", "share"],
  account: ["startBal", "costPreset", "customCosts", "cSpreadKz", "cSpreadOff", "cMkt", "cStop", "cComm", "propBox", "propDailyFloor", "propMaxFloor", "propTargetAt"],
};
const dockBtn = (page, name) => page.locator('#dock button[data-panel="' + name + '"]');
const view = (page, name) => page.locator('.panel .pview[data-panel="' + name + '"]');
const uiPanel = async (page) => { const v = JSON.parse((await stored(page)) || "{}"); return "panel" in v ? v.panel : undefined; };

test("the dock holds four panels with Order open; one view shows at a time and every id of the old panel is in its view", async ({ page }) => {
  await open(page);
  await expect(page.locator("nav#dock.dock")).toHaveAttribute("aria-label", "Side panels");
  const btns = page.locator("#dock button[data-panel]");
  await expect(btns).toHaveCount(4);
  const d = await btns.evaluateAll((bs) => bs.map((b) => ({ name: b.dataset.panel, title: b.getAttribute("title"), d: b.querySelector("svg path").getAttribute("d") })));
  expect(d.map((b) => b.name)).toEqual(["order", "drawings", "journal", "account"]);
  const paths = await R(page, () => ["ticket", "layers", "book", "wallet"].map((n) => Icons.PATHS[n]));
  expect(d.map((b) => b.d)).toEqual(paths);
  for (const b of d) expect(b.title).toBeTruthy();
  await expect(dockBtn(page, "order")).toHaveAttribute("aria-pressed", "true");
  for (const n of ["drawings", "journal", "account"]) await expect(dockBtn(page, n)).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator(".panel .pview:visible")).toHaveCount(1);
  await expect(view(page, "order")).toBeVisible();
  // each view: a header with its title and a close button
  const heads = await R(page, () => [...document.querySelectorAll(".panel .pview")].map((v) => ({ name: v.dataset.panel,
    first: v.firstElementChild.matches("header.phd"), title: v.querySelector(".phd h2").textContent.trim(),
    close: v.querySelectorAll('.phd button.pclose[aria-label="Close the panel"]').length })));
  expect(heads).toEqual([["order", "Order"], ["drawings", "Drawings"], ["journal", "Journal"], ["account", "Account"]].map(([name, title]) => ({ name, first: true, title, close: 1 })));
  const where = await R(page, (ids) => {
    const out = {};
    for (const n of Object.keys(ids)) for (const id of ids[n]) { const e = document.getElementById(id); out[id] = e ? (e.closest(".pview") || {}).dataset.panel || "none" : "missing"; }
    for (const id of ["staleBanner", "propBanner"]) { const e = document.getElementById(id); out[id] = e ? (e.parentElement.matches("aside.panel") ? "panel" : "elsewhere") : "missing"; }
    return out;
  }, VIEW_IDS);
  const want = { staleBanner: "panel", propBanner: "panel" };
  for (const n of Object.keys(VIEW_IDS)) for (const id of VIEW_IDS[n]) want[id] = n;
  expect(where).toEqual(want);
  await expect(page.locator("#enter")).toHaveText("Place order");
  // the disclaimer closes the Account view; the hints left the panel
  expect(await R(page, () => { const a = document.querySelector('.pview[data-panel="account"]'), p = a.querySelector(".pbody").lastElementChild;
    return { text: /Educational practice only/.test(p.textContent), links: [...p.querySelectorAll("a")].map((l) => l.getAttribute("href")), hints: document.querySelectorAll(".panel .hint").length }; }))
    .toEqual({ text: true, links: ["../docs/", "../"], hints: 1 });
  expect(await uiPanel(page)).toBeUndefined();   // nothing stored before a click
});

test("a click on a dock button switches the view; a second click collapses the panel, the chart takes its width, and the choice survives a reload", async ({ page }) => {
  await open(page);
  await dockBtn(page, "journal").click();
  await expect(view(page, "journal")).toBeVisible();
  await expect(view(page, "order")).toBeHidden();
  await expect(page.locator(".panel .pview:visible")).toHaveCount(1);
  await expect(dockBtn(page, "journal")).toHaveAttribute("aria-pressed", "true");
  await expect(dockBtn(page, "order")).toHaveAttribute("aria-pressed", "false");
  expect(await uiPanel(page)).toBe("journal");
  expect(await R(page, () => window.__replay.panelOpen())).toBe("journal");
  const size = () => R(page, () => ({ panes: document.getElementById("panes").getBoundingClientRect().width,
    panel: document.querySelector(".panel").getBoundingClientRect().width,
    canvas: Math.max.apply(null, [...document.querySelectorAll("#chart canvas")].map((c) => c.getBoundingClientRect().width)) }));
  const before = await size();
  expect(before.panel).toBeGreaterThan(300);
  await dockBtn(page, "journal").click();
  await expect(page.locator(".appmain.panel-closed")).toHaveCount(1);
  await expect(page.locator(".panel .pview:visible")).toHaveCount(0);
  await expect(dockBtn(page, "journal")).toHaveAttribute("aria-pressed", "false");
  expect(await R(page, () => window.__replay.panelOpen())).toBeNull();
  await expect.poll(async () => Math.abs((await size()).panes - before.panes - before.panel)).toBeLessThanOrEqual(2);
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
  await expect.poll(async () => (await size()).canvas).toBeGreaterThan(before.canvas + 200);
  expect(await uiPanel(page)).toBeNull();
  // the dock stays at the right edge
  expect(await R(page, () => document.getElementById("dock").getBoundingClientRect().right)).toBeLessThanOrEqual(1440 + 0.5);
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator(".appmain.panel-closed")).toHaveCount(1);
  await dockBtn(page, "account").click();
  await expect(view(page, "account")).toBeVisible();
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(view(page, "account")).toBeVisible();
  await expect(view(page, "order")).toBeHidden();
  await expect(dockBtn(page, "account")).toHaveAttribute("aria-pressed", "true");
  // the close button in the header collapses it too
  await view(page, "account").locator(".pclose").click();
  await expect(page.locator(".appmain.panel-closed")).toHaveCount(1);
  expect(await uiPanel(page)).toBeNull();
});

test("the replay bar stays on the charts when the panel collapses and opens again", async ({ page }) => {
  await open(page);
  await dragGrip(page, 0, 0, { x: 1100, y: 500 });   // as far right as it goes
  for (const step of ["close", "open"]) {
    await dockBtn(page, "order").click();
    await expect(page.locator(".appmain.panel-closed")).toHaveCount(step === "close" ? 1 : 0);
    await expect.poll(async () => { const p = await box(page, "#panes"), b = await box(page, "#replaybar"); return b.r <= p.r + 1 && b.x >= p.x - 1; }, step).toBe(true);
  }
});

test("the Order panel opens by itself when an order is started from the keyboard, the quick order or the chart's menu", async ({ page }) => {
  await open(page);
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
  const onJournal = async () => { await dockBtn(page, "journal").click(); await expect(view(page, "order")).toBeHidden(); await R(page, () => document.activeElement.blur()); };
  await onJournal();
  await page.keyboard.press("s");
  await expect(view(page, "order")).toBeVisible();
  await expect(page.locator('#dirseg button[data-dir="short"]')).toHaveAttribute("aria-pressed", "true");
  await onJournal();
  await page.keyboard.press("b");
  await expect(view(page, "order")).toBeVisible();
  await expect(page.locator('#dirseg button[data-dir="long"]')).toHaveAttribute("aria-pressed", "true");
  // the quick order with a size it refuses: the error shows in the ticket
  await onJournal();
  await page.fill("#qLots", "0");
  await page.click("#qBuy");
  await expect(view(page, "order")).toBeVisible();
  await expect(page.locator("#ticketError")).toHaveText("Size must be at least 0.01 lots.");
  await page.fill("#qLots", "1");
  // the chart's menu prefills a limit or stop order
  await onJournal();
  const c = await page.locator("#chart").boundingBox();
  await page.mouse.click(c.x + c.width * 0.5, c.y + c.height * 0.3, { button: "right" });
  await expect(page.locator("#ctxmenu")).toBeVisible();
  await page.locator("#ctxmenu button[data-k]").first().click();
  await expect(view(page, "order")).toBeVisible();
  await expect(page.locator('#typeseg button[data-type="market"]')).toHaveAttribute("aria-pressed", "false");
  // Enter places from the ticket: the ticket is shown
  await page.click('#typeseg button[data-type="market"]');
  await onJournal();
  await page.keyboard.press("Enter");
  await expect(view(page, "order")).toBeVisible();
  await expect.poll(() => R(page, () => window.__replay.state().open.length)).toBe(1);
});

test("at 800 wide the dock goes and the four panels stack under the chart, whatever was chosen", async ({ page }) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await open(page);
  for (const pick of [undefined, null, "journal"]) {
    if (pick !== undefined) { await R(page, (p) => localStorage.setItem("smcreplay.ui", JSON.stringify({ panel: p })), pick); await page.reload(); await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 }); }
    await expect(page.locator("#dock")).toBeHidden();
    await expect(page.locator(".panel .pview:visible")).toHaveCount(4);
    await expect(page.locator(".panel .pclose:visible")).toHaveCount(0);
    const g = await R(page, () => ({ tops: [...document.querySelectorAll(".panel .pview")].map((v) => v.getBoundingClientRect().top),
      wrap: document.querySelector(".chartwrap").getBoundingClientRect().bottom, sw: document.scrollingElement.scrollWidth, cw: document.scrollingElement.clientWidth }));
    for (let i = 1; i < 4; i++) expect(g.tops[i]).toBeGreaterThan(g.tops[i - 1]);
    expect(g.tops[0]).toBeGreaterThanOrEqual(g.wrap - 0.5);
    expect(g.sw).toBeLessThanOrEqual(g.cw);
  }
});

/* ---- the order ticket ------------------------------------------------------------------ */
const seg = (page, id) => page.locator('.ui-seg[data-for="' + id + '"]');
const sizingText = (page) => page.locator("#sizing").textContent();

test("the size, stop and target units are segmented controls inside their fields: a click picks, code moves the pressed segment, arrows step", async ({ page }) => {
  await open(page);
  for (const id of ["sizeMode", "slMode"]) {
    await expect(seg(page, id)).toHaveCount(1);
    await expect(seg(page, id)).toHaveAttribute("role", "radiogroup");
    await expect(page.locator('.ui-select[data-for="' + id + '"]')).toHaveCount(0);
    const vals = await R(page, (i) => [...document.getElementById(i).options].map((o) => o.value), id);
    expect(await seg(page, id).locator("button[role=radio]").evaluateAll((bs) => bs.map((b) => b.dataset.value))).toEqual(vals);
    // inside the field of its value
    expect(await R(page, (i) => document.querySelector('.ui-seg[data-for="' + i + '"]').closest(".fld").contains(document.getElementById(i === "sizeMode" ? "sizeValue" : "slValue")), id)).toBe(true);
  }
  await expect(seg(page, "sizeMode")).toHaveAttribute("aria-label", "Size mode");
  await expect(page.locator("#legs .leg .ui-seg")).toHaveCount(1);
  await expect(page.locator("#legs .ui-select")).toHaveCount(0);
  // a click changes the select's value and the readout
  await page.fill("#sizeValue", "1");
  const before = await sizingText(page);
  await seg(page, "sizeMode").locator('[data-value="lots"]').click();
  await expect(page.locator("#sizeMode")).toHaveValue("lots");
  await expect(seg(page, "sizeMode").locator('[data-value="lots"]')).toHaveAttribute("aria-checked", "true");
  await expect(page.locator("#sizing")).toContainText("1.00 lots");
  expect(await sizingText(page)).not.toBe(before);
  // code moves the pressed segment
  await page.selectOption("#sizeMode", "cash");
  await expect(seg(page, "sizeMode").locator('[data-value="cash"]')).toHaveAttribute("aria-checked", "true");
  await expect(seg(page, "sizeMode").locator('[aria-checked="true"]')).toHaveCount(1);
  await page.click("#riskQuick button[data-risk='0.5']");
  await expect(seg(page, "sizeMode").locator('[data-value="pct"]')).toHaveAttribute("aria-checked", "true");
  // arrows step the choice, and the replay does not step
  const cursor = await R(page, () => window.__replay.S.cursor);
  await seg(page, "slMode").locator('[aria-checked="true"]').focus();
  const from = await page.locator("#slMode").inputValue();
  await page.keyboard.press("ArrowRight");
  const opts = await R(page, () => [...document.getElementById("slMode").options].map((o) => o.value));
  await expect(page.locator("#slMode")).toHaveValue(opts[(opts.indexOf(from) + 1) % opts.length]);
  await expect(seg(page, "slMode").locator('[aria-checked="true"]')).toBeFocused();
  expect(await R(page, () => window.__replay.S.cursor)).toBe(cursor);
  // a leg's unit
  await page.selectOption("#slMode", "pips");
  await page.fill("#slValue", "10");
  await expect(page.locator("#sizing")).toContainText("lots");
  const leg0 = await sizingText(page);
  await page.locator("#legs .leg .ui-seg [data-value=pips]").click();
  await expect(page.locator("#legs .leg .lm")).toHaveValue("pips");
  await page.locator("#legs .leg .lv").fill("30");
  await expect.poll(() => sizingText(page)).not.toBe(leg0);
  // disabled follows the select
  await R(page, () => { document.getElementById("slMode").disabled = true; });
  await expect(seg(page, "slMode").locator("button").first()).toBeDisabled();
  await R(page, () => { document.getElementById("slMode").disabled = false; });
  await expect(seg(page, "slMode").locator("button").first()).toBeEnabled();
});

test("the side buttons show the bid under SELL and the ask under BUY, the spread in pips between them, and follow the replay", async ({ page }) => {
  await open(page);
  const read = () => R(page, () => ({ tBid: document.getElementById("tBid").textContent, tAsk: document.getElementById("tAsk").textContent,
    qBid: document.getElementById("qBid").textContent, qAsk: document.getElementById("qAsk").textContent,
    spread: document.getElementById("tSpread").textContent, pip: window.__replay.S.inst.pip,
    sell: !!document.querySelector('#dirseg button[data-dir="short"] #tBid'), buy: !!document.querySelector('#dirseg button[data-dir="long"] #tAsk'),
    sellText: document.querySelector('#dirseg button[data-dir="short"]').textContent, buyText: document.querySelector('#dirseg button[data-dir="long"]').textContent }));
  const a = await read();
  expect([a.sell, a.buy]).toEqual([true, true]);
  expect(a.sellText).toContain("SELL");
  expect(a.buyText).toContain("BUY");
  expect([a.tBid, a.tAsk]).toEqual([a.qBid, a.qAsk]);
  expect(parseFloat(a.tAsk)).toBeGreaterThan(parseFloat(a.tBid));
  expect(Math.abs((parseFloat(a.tAsk) - parseFloat(a.tBid)) / a.pip - parseFloat(a.spread))).toBeLessThan(0.051);
  expect(a.spread).toMatch(/^\d+\.\d$/);
  const close0 = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  let close1 = close0;
  for (let i = 0; i < 10 && close1 === close0; i++) { await page.click("#next1"); close1 = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close); }
  const b = await read();
  expect([b.tBid, b.tAsk]).toEqual([b.qBid, b.qAsk]);
  expect(b.tBid).not.toBe(a.tBid);
});

test("the submit takes the colour of the chosen side: red for SELL, green for BUY", async ({ page }) => {
  await open(page);
  const tok = (n) => R(page, (name) => { const e = document.createElement("i"); e.style.color = "var(" + name + ")"; document.body.appendChild(e); const c = getComputedStyle(e).color; e.remove(); return c; }, n);
  const bg = () => R(page, () => getComputedStyle(document.getElementById("enter")).backgroundColor);
  await page.click('#dirseg button[data-dir="short"]');
  await expect.poll(bg).toBe(await tok("--dn"));
  await page.click('#dirseg button[data-dir="long"]');
  await expect.poll(bg).toBe(await tok("--up"));
  await expect(page.locator("#enter")).toHaveText("Place order");
});

test("the entry steppers move a Limit entry by one pip and are off on Market", async ({ page }) => {
  await open(page);
  const steps = page.locator('.fld button[data-step]');
  await expect(steps).toHaveCount(2);
  for (const b of await steps.all()) await expect(b).toBeDisabled();
  await page.click('#typeseg button[data-type="limit"]');
  for (const b of await steps.all()) await expect(b).toBeEnabled();
  const info = await R(page, () => { const r = window.__replay; return { close: r.S.bars[r.S.cursor].close, pip: r.S.inst.pip, digits: r.S.inst.digits }; });
  await page.fill("#entry", (info.close - 20 * info.pip).toFixed(info.digits));
  await expect(page.locator("#ticketError")).toHaveText("");
  await R(page, () => { window.__inputs = 0; document.getElementById("entry").addEventListener("input", () => { window.__inputs++; }); });
  const e0 = parseFloat(await page.locator("#entry").inputValue());
  await page.click('.fld button[data-step="1"]');
  await expect(page.locator("#entry")).toHaveValue((e0 + info.pip).toFixed(info.digits));
  await page.click('.fld button[data-step="-1"]');
  await page.click('.fld button[data-step="-1"]');
  await expect(page.locator("#entry")).toHaveValue((e0 - info.pip).toFixed(info.digits));
  expect(await R(page, () => window.__inputs)).toBe(3);
  await page.click('#typeseg button[data-type="market"]');
  for (const b of await steps.all()) await expect(b).toBeDisabled();
});

test("the risk / reward card: a bar in the ratio of the risk to the reward, the pips and money of each, the R and the lots", async ({ page }) => {
  await open(page);
  await page.fill("#slValue", "10");
  await page.locator("#legs .leg .lv").fill("3");
  const card = await R(page, () => {
    const s = document.getElementById("sizing"), r = s.querySelector(".rrbar .r").getBoundingClientRect().width, w = s.querySelector(".rrbar .w").getBoundingClientRect().width;
    return { r, w, risk: s.querySelector(".rk b").textContent, rew: s.querySelector(".rw b").textContent, text: s.textContent };
  });
  // the money figure only: the reward also carries its R ("+$300.00 3.00R")
  const money = (t) => parseFloat(/\$([\d,]+\.\d\d)/.exec(t)[1].replace(/,/g, ""));
  expect(money("+$1,300.00 3.00R")).toBe(1300);
  const share = money(card.risk) / (money(card.risk) + money(card.rew));
  expect(Math.abs(card.r / (card.r + card.w) - share)).toBeLessThan(0.02);
  expect(Math.abs(share - 0.25)).toBeLessThan(0.02);
  expect(card.text).toMatch(/Risk/);
  expect(card.text).toMatch(/10\.0 pips/);
  expect(card.text).toMatch(/Reward/);
  expect(card.text).toMatch(/30\.0 pips/);
  expect(card.text).toMatch(/3\.00R/);
  expect(card.text).toMatch(/\d+\.\d\d lots/);
});

test("the risk-base dropdown picks the base and leaves the size alone; each quick-risk chip still sets the size", async ({ page }) => {
  await open(page);
  await page.selectOption("#sizeMode", "pct");
  await page.fill("#sizeValue", "1");
  const from = await page.locator("#riskBase").inputValue();
  await page.click('.ui-select[data-for="riskBase"]');
  const list = page.locator(".ui-pop [role=listbox]");
  await list.locator("[role=option]", { hasText: "current" }).click();
  await expect(page.locator("#riskBase")).toHaveValue("current");
  expect(from).not.toBe("current");
  await expect(page.locator("#sizeValue")).toHaveValue("1");
  await expect(page.locator("#sizeMode")).toHaveValue("pct");
  await expect(page.locator("#ticketError")).toHaveText("");
  await expect(page.locator("#riskQuick .ui-select, #riskQuick select")).toHaveCount(0);   // the dropdown is not one of the chips
  await expect(page.locator("#riskQuick button")).toHaveCount(4);
  await page.selectOption("#sizeMode", "lots");
  for (const r of ["0.25", "0.5", "1", "2"]) {
    await page.click("#riskQuick button[data-risk='" + r + "']");
    await expect(page.locator("#sizeValue")).toHaveValue(r);
    await expect(page.locator("#sizeMode")).toHaveValue("pct");
  }
});

test("the risk / reward bar fills its width for small amounts and keeps the ratio", async ({ page }) => {
  await open(page);
  await page.selectOption("#sizeMode", "lots");
  await page.fill("#sizeValue", "0.01");
  await page.selectOption("#slMode", "pips");
  await page.fill("#slValue", "3");
  await expect(page.locator("#sizing")).toContainText("0.01 lots");
  const g = await R(page, () => {
    const s = document.getElementById("sizing"), bar = s.querySelector(".rrbar"), r = bar.querySelector(".r").getBoundingClientRect(), w = bar.querySelector(".w").getBoundingClientRect();
    const cs = getComputedStyle(bar);
    return { inner: bar.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), gap: parseFloat(cs.columnGap) || 0, r: r.width, w: w.width,
      risk: s.querySelector(".rk b").textContent, rew: s.querySelector(".rw b").textContent };
  });
  const money = (t) => parseFloat(/\$([\d,]+\.\d\d)/.exec(t)[1].replace(/,/g, ""));
  expect(money(g.risk) + money(g.rew)).toBeLessThan(1);   // the case that used to shrink
  expect(Math.abs(g.r + g.w + g.gap - g.inner)).toBeLessThanOrEqual(1);
  const want = money(g.risk) / (money(g.risk) + money(g.rew));
  expect(Math.abs(g.r / (g.r + g.w) - want)).toBeLessThan(0.03);
});

test("a sole leg under 100% shows its share chips; 100 clears the error and hides them", async ({ page }) => {
  await open(page);
  await expect(page.locator("#legs .leg .chips")).toBeHidden();
  await page.click("#addLeg");
  await expect(page.locator("#legs .leg")).toHaveCount(2);
  await page.locator("#legs .leg").nth(1).locator(".rm").click();
  await expect(page.locator("#legs .leg")).toHaveCount(1);
  expect(await page.locator("#legs .leg .lp").inputValue()).not.toBe("100");
  await expect(page.locator("#ticketError")).not.toHaveText("");
  await expect(page.locator("#legs .leg .chips")).toBeVisible();
  await page.locator("#legs .leg .chip[data-p='100']").click();
  await expect(page.locator("#legs .leg .lp")).toHaveValue("100");
  await expect(page.locator("#ticketError")).toHaveText("");
  await expect(page.locator("#legs .leg .chips")).toBeHidden();
  // typed shares count too
  await page.locator("#legs .leg .lp").fill("60");
  await expect(page.locator("#legs .leg .chips")).toBeVisible();
  await page.locator("#legs .leg .lp").fill("100");
  await expect(page.locator("#legs .leg .chips")).toBeHidden();
});

test("the entry steppers step from the close when the entry is empty and never go below one pip", async ({ page }) => {
  await open(page);
  await page.click('#typeseg button[data-type="limit"]');
  const info = await R(page, () => { const r = window.__replay; return { close: r.S.bars[r.S.cursor].close, pip: r.S.inst.pip, digits: r.S.inst.digits }; });
  await page.fill("#entry", "");
  await page.click('.fld button[data-step="1"]');
  await expect(page.locator("#entry")).toHaveValue((info.close + info.pip).toFixed(info.digits));
  await page.fill("#entry", "");
  await page.click('.fld button[data-step="-1"]');
  await expect(page.locator("#entry")).toHaveValue((info.close - info.pip).toFixed(info.digits));
  await page.fill("#entry", (info.pip * 1.5).toFixed(info.digits + 1));
  await page.click('.fld button[data-step="-1"]');
  await expect(page.locator("#entry")).toHaveValue(info.pip.toFixed(info.digits));
  await page.click('.fld button[data-step="-1"]');
  await expect(page.locator("#entry")).toHaveValue(info.pip.toFixed(info.digits));
});

test("a segmented control: ArrowLeft, Home, End and wrap from the keyboard; it still works after the legs are drawn again", async ({ page }) => {
  await open(page);
  const opts = await R(page, () => [...document.getElementById("slMode").options].map((o) => o.value));
  await page.selectOption("#slMode", opts[0]);
  await seg(page, "slMode").locator('[aria-checked="true"]').focus();
  await page.keyboard.press("ArrowLeft");   // wraps to the last
  await expect(page.locator("#slMode")).toHaveValue(opts[opts.length - 1]);
  await page.keyboard.press("ArrowRight");  // wraps to the first
  await expect(page.locator("#slMode")).toHaveValue(opts[0]);
  await page.keyboard.press("End");
  await expect(page.locator("#slMode")).toHaveValue(opts[opts.length - 1]);
  await expect(seg(page, "slMode").locator('[aria-checked="true"]')).toBeFocused();
  await page.keyboard.press("Home");
  await expect(page.locator("#slMode")).toHaveValue(opts[0]);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  await expect(page.locator("#slMode")).toHaveValue(opts[0]);
  // the legs are drawn again when one is added: the first leg's control still picks
  await page.click("#addLeg");
  await expect(page.locator("#legs .leg .ui-seg")).toHaveCount(2);
  await page.locator("#legs .leg").first().locator(".ui-seg [data-value=price]").click();
  await expect(page.locator("#legs .leg").first().locator(".lm")).toHaveValue("price");
  await expect(page.locator("#legs .leg").first().locator('.ui-seg [data-value=price]')).toHaveAttribute("aria-checked", "true");
});

test("the Order panel fits 1440×900 without a vertical scroll with one target leg", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await expect(page.locator("#legs .leg")).toHaveCount(1);
  await expect(page.locator("#sizing .rrbar")).toHaveCount(1);
  const b = await R(page, () => { const e = document.querySelector('.pview[data-panel="order"] .pbody'); return { sh: e.scrollHeight, ch: e.clientHeight }; });
  expect(b.sh).toBeLessThanOrEqual(b.ch);
});

/* ---- the panels: what opens the Order view, and what stores the choice ------------------- */
const canvasW = (page) => R(page, () => Math.max.apply(null, [...document.querySelectorAll("#chart canvas")].map((c) => c.getBoundingClientRect().width)));

test("a quick order refused twice opens the Order panel both times, with the error on show", async ({ page }) => {
  await open(page);
  await page.fill("#qLots", "0");
  for (const n of [1, 2]) {
    await dockBtn(page, "order").click();   // collapse it
    await expect(page.locator(".appmain.panel-closed")).toHaveCount(1);
    await page.click("#qBuy");
    await expect(view(page, "order"), "refusal " + n).toBeVisible();
    await expect(page.locator("#ticketError")).toHaveText("Size must be at least 0.01 lots.");
  }
  await dockBtn(page, "journal").click();
  await page.click("#qSell");
  await expect(view(page, "order")).toBeVisible();
  expect(await uiPanel(page)).toBe("order");
});

test("an error the replay brings to the ticket does not switch the panel or store a choice", async ({ page }) => {
  await open(page);
  await dockBtn(page, "journal").click();
  await expect(view(page, "journal")).toBeVisible();
  const before = await stored(page);
  await R(page, () => { document.getElementById("slMode").value = "pips"; document.getElementById("slValue").value = "-5"; document.activeElement.blur(); });
  await page.keyboard.press("n");
  await expect(page.locator("#ticketError")).not.toHaveText("");
  await page.keyboard.press("n");
  await page.waitForTimeout(200);
  await expect(view(page, "journal")).toBeVisible();
  await expect(view(page, "order")).toBeHidden();
  expect(await stored(page)).toBe(before);
});

test("a position tool's Place order opens the Order panel", async ({ page }) => {
  await open(page);
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
  await require("./arm").arm(page, "longPosition");
  const b = await page.locator("#chart").boundingBox();
  await page.mouse.click(b.x + b.width * 0.7, b.y + b.height * 0.5);
  await expect(page.locator("#posPlace")).toBeVisible();
  await dockBtn(page, "journal").click();
  await expect(view(page, "order")).toBeHidden();
  await page.click("#posPlace");
  await expect(view(page, "order")).toBeVisible();
  await expect(page.locator("#slMode")).toHaveValue("price");
});

test("the chart settings sit at the chart's top right whether the panel is open or collapsed", async ({ page }) => {
  await open(page);
  for (const state of ["open", "closed"]) {
    if (state === "closed") await dockBtn(page, "order").click();
    await page.click("#styleBtn");
    await expect(page.locator("#styleDlg")).toBeVisible();
    const g = await R(page, () => ({ dlg: document.getElementById("styleDlg").getBoundingClientRect().right, chart: document.querySelector(".chartwrap").getBoundingClientRect().right }));
    expect(Math.abs(g.chart - 16 - g.dlg), state + " " + JSON.stringify(g)).toBeLessThanOrEqual(2);
    await page.click("#styleClose");
    await expect(page.locator("#styleDlg")).toBeHidden();
  }
});

test("opening the panel again gives the chart its old width back", async ({ page }) => {
  await open(page);
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
  const w0 = await canvasW(page);
  await dockBtn(page, "order").click();
  await expect.poll(() => canvasW(page)).toBeGreaterThan(w0 + 200);
  await dockBtn(page, "order").click();
  await expect.poll(async () => Math.abs((await canvasW(page)) - w0)).toBeLessThanOrEqual(2);
});

test("a stored panel other than Order survives a reload and a replay step", async ({ page }) => {
  await open(page);
  await dockBtn(page, "account").click();
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(view(page, "account")).toBeVisible();
  await R(page, () => document.activeElement.blur());
  await page.keyboard.press("n");
  await page.click("#next1");
  await page.waitForTimeout(200);
  await expect(view(page, "account")).toBeVisible();
  expect(await uiPanel(page)).toBe("account");
});

/* ---- the Drawings, Journal and Account panels --------------------------------------------- */
/* Close `n` more trades: long and short in turn down the journal, each closed a bar after it opened. */
async function closeTrades(page, n) {
  const before = await page.locator("#tradelog tr.jrow").count();
  for (let i = 0; i < n; i++) {
    const id = await R(page, (k) => {
      const r = window.__replay, p = r.S.bars[r.S.cursor].close, long = k % 2 === 0;
      return r.place({ dir: long ? "long" : "short", type: "market", entry: p, sl: long ? p - 0.003 : p + 0.003, targets: [], lots: 1 });
    }, before + i);
    await page.click("#next1");
    await R(page, (x) => window.__replay.act(x, "close", "all"), id);
    await page.click("#next1");
  }
  await expect(page.locator("#tradelog tr.jrow")).toHaveCount(before + n);
}
/* Each view's body: wider content than its box means a sideways scroll. */
const sideways = (page) => R(page, () => [...document.querySelectorAll(".panel .pview:not([hidden]) .pbody")]
  .filter((b) => b.scrollWidth > b.clientWidth).map((b) => b.closest(".pview").dataset.panel));

test("the Drawings view lists a drawing with its tool's icon and three icon buttons, each with a name", async ({ page }) => {
  await open(page);
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
  await panel(page, "drawings");
  await expect(page.locator("#treeEmpty")).toBeVisible();
  await expect(page.locator("#treeEmpty")).toHaveCSS("text-align", "center");
  await require("./arm").arm(page, "segment");
  const b = await page.locator("#chart").boundingBox();
  await page.mouse.click(b.x + b.width * 0.4, b.y + b.height * 0.4); await page.waitForTimeout(600);
  await page.mouse.click(b.x + b.width * 0.6, b.y + b.height * 0.3); await page.waitForTimeout(600);
  await expect(page.locator("#tree li")).toHaveCount(1);
  await expect(page.locator("#treeEmpty")).toBeHidden();
  const row = page.locator("#tree li").first();
  await expect(row.locator(".ticon svg")).toHaveCount(1);
  await expect(row.locator(".tname")).toHaveText(/\S/);
  const btns = await row.locator("button[data-act]").evaluateAll((bs) => bs.map((x) => ({ act: x.dataset.act, label: x.getAttribute("aria-label"), svg: x.querySelectorAll("svg").length, text: x.textContent.trim() })));
  expect(btns.map((x) => x.act)).toEqual(["visible", "lock", "remove"]);
  for (const x of btns) { expect(x.label).toBeTruthy(); expect(x.svg).toBe(1); expect(x.text).toBe(""); }
  expect(await sideways(page)).toEqual([]);
});

test("the Journal shows six figures in three columns, the side as a tag, and nothing sideways at 1280 or 1440 with five trades", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await closeTrades(page, 1);
  await panel(page, "journal");
  const g = await R(page, () => { const s = document.getElementById("stats"); return { cells: s.children.length, cols: getComputedStyle(s).gridTemplateColumns.split(" ").length }; });
  expect(g).toEqual({ cells: 6, cols: 3 });
  const tag = page.locator("#tradelog tr.jrow").first().locator("td .tag");
  await expect(tag).toHaveCount(1);
  await expect(tag).toHaveText(/long/i);
  await expect(tag).toHaveClass(/\bup\b/);
  // export, copy link and clear: icon buttons with words; clear sits under the other two
  for (const id of ["export", "share", "reset"]) await expect(page.locator("#" + id + " svg")).toHaveCount(1);
  await expect(page.locator("#reset")).toHaveText("Clear journal");
  const y = await R(page, () => ["export", "reset"].map((id) => document.getElementById(id).getBoundingClientRect().top));
  expect(y[1]).toBeGreaterThan(y[0]);
  await closeTrades(page, 4);
  await expect(page.locator("#tradelog tr.jrow").nth(1).locator("td .tag")).toHaveClass(/\bdn\b/);
  for (const w of [1280, 1440]) {
    await page.setViewportSize({ width: w, height: 900 });
    await page.waitForTimeout(100);
    expect(await sideways(page), "at " + w).toEqual([]);
    // the columns on show: #, Sym, Dir, R, $, Exit; MFE and Costs stay in the row for the code that reads them
    const shown = await R(page, () => [...document.querySelectorAll("#tradelog tr.jrow:first-child td")].map((td) => td.offsetWidth > 0));
    expect(shown, "at " + w).toEqual([true, true, true, true, true, false, false, true]);
  }
});

test("the Account view: the balance in a $ field, the preset's figures or the five custom fields, and no sideways scroll", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await panel(page, "account");
  await expect(page.locator(".fld:has(#startBal) .pre")).toHaveText("$");
  await expect(page.locator('button.ui-select[data-for="costPreset"]')).toBeVisible();
  await expect(page.locator("#costFigs > div")).toHaveCount(4);
  expect(await R(page, () => getComputedStyle(document.getElementById("costFigs")).gridTemplateColumns.split(" ").length)).toBe(2);
  await expect(page.locator("#costFigs")).toContainText("2.5");
  await expect(page.locator("#customCosts")).toBeHidden();
  await page.selectOption("#costPreset", "custom");
  await expect(page.locator("#customCosts")).toBeVisible();
  await expect(page.locator("#costFigs")).toBeHidden();
  for (const id of ["cSpreadKz", "cSpreadOff", "cMkt", "cStop", "cComm"]) await expect(page.locator(".fld #" + id)).toBeVisible();
  expect(await sideways(page)).toEqual([]);
  await page.selectOption("#costPreset", "medium");
  await expect(page.locator("#costFigs")).toContainText("8");
  await expect(page.locator("#customCosts")).toBeHidden();
});

test("in a prop session the Account view holds three rows with a bar each, and the figures of the old box", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/app/sessions/");
  await R(page, () => localStorage.clear());
  await page.reload();
  await page.fill("#newName", "Challenge");
  await page.fill("#newStart", "2025-03-03");
  await page.check("#newProp");
  await page.fill("#propDaily", "0.5");
  await page.fill("#propMax", "10");
  await page.fill("#propTarget", "10");
  await page.click("#createBtn");
  await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Challenge" }) }).locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await panel(page, "account");
  await expect(page.locator("#propDailyFloor")).toHaveText("$99,500");
  await expect(page.locator("#propMaxFloor")).toHaveText("$90,000");
  await expect(page.locator("#propTargetAt")).toHaveText("$110,000");
  // after a closed trade each row holds its figure and a bar drawn from it
  await closeTrades(page, 1);
  const bars = await R(page, () => [...document.querySelectorAll("#propBox .prow")].map((r) => {
    const bar = r.querySelector(".prog[role=progressbar] > i"), track = r.querySelector(".prog");
    return { figure: !!r.querySelector("#propDailyFloor, #propMaxFloor, #propTargetAt"), style: bar.style.width,
      w: bar.getBoundingClientRect().width / track.getBoundingClientRect().width, now: +track.getAttribute("aria-valuenow") };
  }));
  expect(bars.length).toBe(3);
  for (const b of bars) {
    expect(b.figure).toBe(true);
    expect(b.style).toMatch(/^\d+(\.\d+)?%$/);
    expect(b.w).toBeGreaterThanOrEqual(0);
    expect(b.w).toBeLessThanOrEqual(1);
    expect(b.now).toBeCloseTo(parseFloat(b.style), 5);
  }
  expect(await sideways(page)).toEqual([]);
});

/* ---- symbol search -------------------------------------------------------------- */
const SYMS = ["EURUSD", "GBPUSD", "AUDUSD", "USDCAD", "USDJPY", "XAUUSD"];
const symRows = (page) => R(page, () => [...document.querySelectorAll("#symbolList [role=option]")].filter((b) => b.offsetWidth > 0).map((b) => ({   // on show, not only marked
  sym: b.dataset.sym, name: b.querySelector(".sym-name").textContent, px: b.querySelector(".sym-px").textContent, tag: b.querySelector(".sym-tag").textContent })));
const clockOf = (page) => R(page, () => ({ clock: window.__replay.session.clockTs, cursor: window.__replay.S.cursor, sym: window.__replay.S.inst.symbol, start: window.__replay.start }));

test("the symbol control is a button that opens a search over every instrument; picking one charts it and adds it to the watchlist", async ({ page }) => {
  await open(page);
  await expect(page.locator('.ui-select[data-for="symbol"]')).toHaveCount(0);
  const btn = page.locator("#symbolBtn");
  await expect(btn).toHaveText("EURUSD");
  await expect(btn.locator("svg.ic")).toHaveCount(1);
  await btn.click();
  const dlg = page.locator("#symbolDlg");
  await expect(dlg).toBeVisible();
  expect(await R(page, () => document.getElementById("symbolDlg").matches("dialog.dlg[open]"))).toBe(true);
  await expect(page.locator("#symbolSearch")).toBeFocused();
  await expect(page.locator("#symbolList")).toHaveAttribute("role", "listbox");
  // every instrument of the manifest, in its order: the charted one is open with its price, the rest can be added
  const rows = await symRows(page);
  expect(rows.map((r) => r.sym)).toEqual(await R(page, () => [...document.querySelectorAll("#symbol option")].map((o) => o.value)));
  expect(rows.map((r) => r.sym)).toEqual(SYMS);
  expect(rows[0]).toMatchObject({ name: "Euro / US Dollar", tag: "Open" });
  expect(rows[0].px).toBe(await R(page, () => { const S = window.__replay.S; return Number(S.bars[S.cursor].close).toFixed(S.inst.digits); }));
  expect(rows[5]).toMatchObject({ sym: "XAUUSD", name: "Gold / US Dollar", px: "—", tag: "Add" });
  expect(rows.slice(1).every((r) => r.tag === "Add" && r.px === "—")).toBe(true);
  // a filter, then the keyboard
  await page.keyboard.type("gb");
  expect((await symRows(page)).map((r) => r.sym)).toEqual(["GBPUSD"]);
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('#symbolList [data-sym="GBPUSD"]')).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(dlg).toBeHidden();
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(btn).toHaveText("GBPUSD");
  await expect(page.locator("#symbol")).toHaveValue("GBPUSD");
  expect(await R(page, () => window.__replay.session.symbols)).toEqual(["EURUSD", "GBPUSD"]);
  await expect(page.locator("#watch li")).toHaveCount(2);
  // reopened: the field is empty again, EURUSD is in the watchlist with its price, GBPUSD is open
  await btn.click();
  await expect(page.locator("#symbolSearch")).toHaveValue("");
  const again = await symRows(page);
  expect(again.length).toBe(6);
  expect(again[0]).toMatchObject({ sym: "EURUSD", tag: "Watchlist" });
  expect(again[0].px).not.toBe("—");
  expect(again[1]).toMatchObject({ sym: "GBPUSD", tag: "Open" });
  expect(again[1].px).not.toBe("—");
  // Escape closes it without a change and without stepping the replay; the focus goes back to the button
  const before = await clockOf(page);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();
  await expect(btn).toBeFocused();
  expect(await clockOf(page)).toEqual(before);
  await expect(btn).toHaveText("GBPUSD");
});

test("/ opens the symbol search; letters typed in it never reach the page's shortcuts; a press on the backdrop closes it", async ({ page }) => {
  await open(page);
  const before = await clockOf(page);
  await page.locator("#chart").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("/");
  await expect(page.locator("#symbolDlg")).toBeVisible();
  await expect(page.locator("#symbolSearch")).toBeFocused();
  await page.keyboard.type("nbsepj? ");
  await expect(page.locator("#symbolSearch")).toHaveValue("nbsepj? ");
  expect(await symRows(page)).toEqual([]);
  await expect(page.locator("#keysDlg")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(page.locator("#symbolDlg")).toBeHidden();
  expect(await clockOf(page)).toEqual(before);
  await expect(page.locator("#play .visually-hidden")).toHaveText("Auto");   // P did not start the replay
  // a field that has the focus keeps its slash
  await page.locator("#tags").fill("");
  await page.locator("#tags").press("/");
  await expect(page.locator("#symbolDlg")).toBeHidden();
  await expect(page.locator("#tags")).toHaveValue("/");
  // the backdrop
  await page.locator("#symbolBtn").click();
  await page.mouse.click(8, 600);
  await expect(page.locator("#symbolDlg")).toBeHidden();
  expect(await clockOf(page)).toEqual(before);
  // and the sheet lists the key
  await page.click("#keysBtn");
  await expect(page.locator("#keysDlg tr", { hasText: "Symbol search" }).locator("kbd")).toHaveText("/");
});

test("the symbol button follows #symbol whoever sets it: the test API and code", async ({ page }) => {
  await open(page);
  await page.selectOption("#symbol", "AUDUSD");
  await expect(page.locator("#symbolBtn")).toHaveText("AUDUSD");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("AUDUSD");
  await R(page, () => { document.getElementById("symbol").value = "EURUSD"; });
  await expect(page.locator("#symbolBtn")).toHaveText("EURUSD");
  await expect(page.locator("#symbolBtn")).toHaveAttribute("aria-label", "Symbol: EURUSD");
});

/* ---- the indicators panel --------------------------------------------------------- */
const IND_INPUTS = { indAsia: "checkbox", indPdhl: "checkbox", indMidnight: "checkbox", indFvg: "checkbox", indFvgFilled: "checkbox",
  indStructure: "checkbox", indSwing: "number", indEma: "checkbox", indEmaLen: "number", indVwap: "checkbox", indSmt: "checkbox" };
const indRows = (page) => R(page, () => [...document.querySelectorAll("#indMenu .irow")].filter((r) => r.offsetWidth > 0)
  .map((r) => r.querySelector(".irow-name").textContent.trim()));
const indHeads = (page) => R(page, () => [...document.querySelectorAll("#indMenu .mh")].filter((h) => h.offsetWidth > 0).map((h) => h.textContent.trim()));
const TV_ROWS = ["AG FX - Watermark", "WICK.ED Fractals", "BTA Trading Indicies AM / PM", "BTA Trading Sessions / Opens", "BTA Trading Ranges"];
const ALL_ROWS = ["Asia range", "Prior day high / low", "Midnight open", "Fair value gaps", "Swings, BOS and MSS", "Term levels (ITH / LTH)", "EMA", "VWAP", "SMT divergence (DXY)"].concat(TV_ROWS);

test("the indicators panel: its eleven inputs are there before it opens; it opens under its button with groups, rows and switches; a switch draws and the chip counts", async ({ page }) => {
  await open(page);
  // every input of today, with its type and its bounds, before the panel was ever opened
  const inputs = await R(page, (ids) => Object.keys(ids).map((id) => { const n = document.getElementById(id);
    return n && [id, n.tagName, n.type, n.min, n.max, n.step]; }), IND_INPUTS);
  expect(inputs).toEqual(Object.keys(IND_INPUTS).map((id) => [id, "INPUT", IND_INPUTS[id],
    id === "indSwing" ? "1" : id === "indEmaLen" ? "2" : "", id === "indSwing" ? "5" : id === "indEmaLen" ? "400" : "", IND_INPUTS[id] === "number" ? "1" : ""]));
  await expect(page.locator("#indMenu")).toBeHidden();
  await expect(page.locator("#indCount")).toBeHidden();
  await expect(page.locator("#indBtn")).toHaveAttribute("aria-expanded", "false");
  await page.click("#indBtn");
  await expect(page.locator(".ui-pop.ui-ind #indMenu")).toBeVisible();
  await expect(page.locator("#indBtn")).toHaveAttribute("aria-expanded", "true");
  // under the button and inside the window
  const g = await R(page, () => { const b = document.getElementById("indBtn").getBoundingClientRect(), p = document.querySelector(".ui-pop.ui-ind").getBoundingClientRect();
    return { top: p.top, bottom: p.bottom, left: p.left, right: p.right, bb: b.bottom, vw: innerWidth, vh: innerHeight }; });
  expect(g.top).toBeGreaterThanOrEqual(g.bb);
  expect(g.left).toBeGreaterThanOrEqual(0);
  expect(g.right).toBeLessThanOrEqual(g.vw);
  expect(g.bottom).toBeLessThanOrEqual(g.vh);
  // the groups, the rows in today's order, each a dot, a name and its checkbox drawn as a switch at the right
  expect(await indHeads(page)).toEqual(["Sessions", "Price action", "Lines", "Intermarket", "TradingView"]);
  expect(await indRows(page)).toEqual(ALL_ROWS);
  const shape = await R(page, () => [...document.querySelectorAll("#indMenu .irow")].map((r) => {
    const sw = r.lastElementChild;
    return !!r.querySelector(".dot") && sw.matches("input[type=checkbox].ui-switch") && sw.getBoundingClientRect().right > r.getBoundingClientRect().right - 16; }));
  expect(shape).toEqual(ALL_ROWS.map(() => true));
  // the parameters sit in their rows
  for (const [row, id] of [["Fair value gaps", "indFvgFilled"], ["Swings, BOS and MSS", "indSwing"], ["EMA", "indEmaLen"]]) {
    await expect(page.locator("#indMenu .irow", { has: page.locator(".irow-name", { hasText: new RegExp("^" + row.replace(/[()]/g, "\\$&") + "$") }) }).locator("#" + id)).toBeVisible();
  }
  await expect(page.locator("#indMenu")).toContainText("revealed bars");
  // a switch turns the indicator on and draws it; the chip counts it
  await page.check("#indFvg");
  expect(await R(page, () => window.__replay.session.prefs.ind.fvg)).toBe(true);
  await expect.poll(() => R(page, () => window.__replay.ind().filter((o) => o.k === "gap").length)).toBeGreaterThan(0);
  await expect(page.locator("#indCount")).toBeVisible();
  await expect(page.locator("#indCount")).toHaveText(/^1\b/);
  // a click on the row's name flips its switch too
  await page.locator("#indMenu .irow-name", { hasText: "Midnight open" }).click();
  await expect(page.locator("#indMidnight")).toBeChecked();
  await expect(page.locator("#indCount")).toHaveText(/^2\b/);
  await page.locator("#indMenu .irow-name", { hasText: "Midnight open" }).click();
  await expect(page.locator("#indMidnight")).not.toBeChecked();
  await expect(page.locator("#indCount")).toHaveText(/^1\b/);
  // the button keeps its name
  await expect(page.locator("#indBtn")).toHaveAttribute("aria-label", "Indicators");
});

test("the indicators search filters the rows by name; Escape closes the panel, returns the focus, and the inputs keep their state", async ({ page }) => {
  await open(page);
  await page.click("#indBtn");
  await expect(page.locator("#indSearch")).toBeFocused();
  const before = await R(page, () => window.__replay.S.cursor);
  await page.keyboard.type("ema");
  await expect(page.locator("#indSearch")).toHaveValue("ema");
  expect(await indRows(page)).toEqual(["EMA"]);
  expect(await indHeads(page)).toEqual(["Lines"]);
  expect(await R(page, () => window.__replay.S.cursor)).toBe(before);   // the letters never reached the replay's shortcuts
  await page.fill("#indSearch", "zzz");
  expect(await indRows(page)).toEqual([]);
  await expect(page.locator("#indNone")).toBeVisible();
  await page.fill("#indSearch", "");
  expect(await indRows(page)).toEqual(ALL_ROWS);
  await expect(page.locator("#indNone")).toBeHidden();
  await page.check("#indStructure");
  await page.fill("#indSwing", "4");
  await page.check("#indFvgFilled");
  await page.fill("#indSearch", "swi");
  await page.keyboard.press("Escape");
  await expect(page.locator("#indMenu")).toBeHidden();
  await expect(page.locator("#indBtn")).toBeFocused();
  await expect(page.locator("#indBtn")).toHaveAttribute("aria-expanded", "false");
  // closed, the inputs are still in the document with their state
  expect(await R(page, () => [document.getElementById("indStructure").checked, document.getElementById("indSwing").value, document.getElementById("indFvgFilled").checked]))
    .toEqual([true, "4", true]);
  expect(await R(page, () => window.__replay.session.prefs.ind.swing)).toBe(4);
  // reopened: the search is empty again and every row is back
  await page.click("#indBtn");
  await expect(page.locator("#indSearch")).toHaveValue("");
  expect(await indRows(page)).toEqual(ALL_ROWS);
  await expect(page.locator("#indStructure")).toBeChecked();
  await expect(page.locator("#indSwing")).toHaveValue("4");
  // a press outside closes it; a second click on the button too
  const pop = await page.locator(".ui-pop.ui-ind").boundingBox(), chartBox = await page.locator("#chart").boundingBox();
  expect(chartBox.x + 60).toBeLessThan(pop.x);
  await page.mouse.click(chartBox.x + 60, chartBox.y + chartBox.height - 80);
  await expect(page.locator("#indMenu")).toBeHidden();
  await page.click("#indBtn");
  await expect(page.locator("#indMenu")).toBeVisible();
  await page.click("#indBtn");
  await expect(page.locator("#indMenu")).toBeHidden();
});

test("in the indicators panel VWAP is off with its reason on an instrument without volume", async ({ page }) => {
  for (const glob of ["**/data/EURUSD/**/*.json", "**/data/EURUSD/*.json"]) {
    await page.route(glob, async (route) => {
      const res = await route.fetch(), body = await res.json();
      delete body.v; delete body.vd;
      await route.fulfill({ response: res, json: body });
    });
  }
  await open(page);
  await page.click("#indBtn");
  await expect(page.locator("#indVwap")).toBeDisabled();
  expect(await tipOf(page.locator("#indVwap"))).toBe("This instrument has no volume.");
  await expect(page.locator("#indMenu .irow", { has: page.locator("#indVwap") })).toHaveClass(/is-off/);
});

test("the count chip on the indicators button adds no width to the toolbar", async ({ page }) => {
  for (const vp of [{ width: 1280, height: 800 }, { width: 1440, height: 900 }]) {
    await page.setViewportSize(vp);
    await open(page, "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=m1");
    await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
    const w = () => R(page, () => [document.getElementById("indBtn").getBoundingClientRect().width, document.querySelector(".topbar .grow").getBoundingClientRect().width]);
    const off = await w();
    await page.click("#indBtn");
    for (const id of ["#indAsia", "#indFvg", "#indEma"]) await page.check(id);
    await page.keyboard.press("Escape");
    await expect(page.locator("#indCount")).toHaveText(/^3\b/);
    expect(await w()).toEqual(off);
    // the chip sits on the button's corner, inside the bar
    const c = await R(page, () => { const b = document.getElementById("indBtn").getBoundingClientRect(), k = document.getElementById("indCount").getBoundingClientRect(), t = document.querySelector(".topbar").getBoundingClientRect();
      return { right: k.right - b.right, top: k.top - b.top, inBar: k.top >= t.top && k.bottom <= t.bottom }; });
    expect(c.inBar).toBe(true);
    expect(Math.abs(c.right)).toBeLessThanOrEqual(6);
    await R(page, () => localStorage.clear());
  }
});

/* ---- the indicators panel: the review's follow-ups ---------------------------------- */
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return "rgb(" + (n >> 16) + ", " + ((n >> 8) & 255) + ", " + (n & 255) + ")"; };
const dotOf = (page, id) => R(page, (i) => getComputedStyle(document.getElementById(i).closest(".irow").querySelector(".dot")).backgroundColor, id);

test("a line's dot in the indicators panel is the colour the chart draws the line in, in both themes", async ({ page }) => {
  // chartkit.js draws EMA and VWAP with LINE_COLOR = { ema: "#a98be0", vwap: "#4fb3c8" }, the same on either theme;
  // nothing exposes that constant, so its values are written here.
  const LINE_COLOR = { indEma: "#a98be0", indVwap: "#4fb3c8" };
  await open(page);
  await page.click("#indBtn");
  for (const id of Object.keys(LINE_COLOR)) await page.check("#" + id);
  for (const theme of ["dark", "light"]) {
    if (theme === "light") { await page.keyboard.press("Escape"); await page.click("#themeBtn"); await page.click("#indBtn"); }
    for (const [id, hex] of Object.entries(LINE_COLOR)) expect(await dotOf(page, id), theme + " " + id).toBe(rgb(hex));
  }
  // a row the chart draws in up and down colours (gaps, structure, SMT) has a neutral dot
  await page.check("#indFvg");
  expect(await dotOf(page, "indFvg")).toBe(await R(page, () => getComputedStyle(document.documentElement).getPropertyValue("--t3").trim()).then(rgb));
});

test("the count chip hides again when the last indicator goes off", async ({ page }) => {
  await open(page);
  await page.click("#indBtn");
  await page.check("#indFvg");
  await expect(page.locator("#indCount")).toHaveText("1");
  await expect(page.locator("#indCount")).toBeVisible();
  await page.uncheck("#indFvg");
  await expect(page.locator("#indCount")).toBeHidden();
  await expect(page.locator("#indCount")).toHaveText("");
});

test("without the dollar index the SMT row is off and says why on the whole row", async ({ page }) => {
  await page.route("**/data/manifest.json", async (route) => {
    const res = await route.fetch(), m = await res.json();
    delete m.reference;
    await route.fulfill({ response: res, json: m });
  });
  await open(page);
  await page.click("#indBtn");
  const row = page.locator("#indMenu .irow", { has: page.locator("#indSmt") });
  await expect(page.locator("#indSmt")).toBeDisabled();
  await expect(row).toHaveClass(/is-off/);
  await expect(row.locator(".irow-name")).toHaveAttribute("title", "This data set has no dollar index.");
  expect(await tipOf(row.locator(".irow-name"))).toBe("This data set has no dollar index.");
});

test("Escape with the indicators panel open closes the panel and leaves an armed tool armed; a second Escape lets the tool go", async ({ page }) => {
  await open(page);
  await require("./arm").arm(page, "rectBox");
  expect(await R(page, () => window.__replay.chart.armed())).toBeTruthy();
  await page.click("#indBtn");
  await expect(page.locator("#indMenu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#indMenu")).toBeHidden();
  expect(await R(page, () => window.__replay.chart.armed())).toBeTruthy();
  await page.keyboard.press("Escape");
  expect(await R(page, () => window.__replay.chart.armed())).toBeFalsy();
});

/* ---- dialogs: chart settings, shortcuts, the trade entry -------------------------------- */
async function bookTrade(page) {
  const id = await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 });
  });
  await page.click("#next1");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await page.click("#next1");
}
// Opens each of the three dialogs the way a user does; the trade entry needs a booked trade first.
const DIALOGS = {
  styleDlg: async (page) => page.click("#styleBtn"),
  keysDlg: async (page) => page.click("#keysBtn"),
  tradeDlg: async (page) => { await bookTrade(page); await dockBtn(page, "journal").click(); await page.locator("#tradelog tr.jrow").first().click(); },
};

test("chart settings, the shortcuts and the trade entry are one dialog style: a header with a title and a named close, a body that scrolls, inside the window at 1280×720", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  for (const [id, show] of Object.entries(DIALOGS)) {
    await show(page);
    const dlg = page.locator("#" + id);
    await expect(dlg).toBeVisible();
    await expect(dlg).toHaveClass(/\bdlg\b/);
    const head = dlg.locator(":scope > header");
    await expect(head.locator("h2"), id).toHaveCount(1);
    expect((await head.locator("h2").textContent()).trim().length, id).toBeGreaterThan(0);
    await expect(head.getByRole("button", { name: "Close" }), id).toHaveCount(1);
    await expect(dlg.locator(":scope > .dlg-body"), id).toHaveCount(1);
    await expect(dlg.locator(":scope > footer"), id).toHaveCount(1);
    const g = await R(page, (i) => { const d = document.getElementById(i), r = d.getBoundingClientRect(), b = d.querySelector(":scope > .dlg-body");
      return { top: r.top, bottom: r.bottom, h: r.height, vh: innerHeight, scroll: getComputedStyle(b).overflowY }; }, id);
    expect(g.top, id).toBeGreaterThanOrEqual(0);
    expect(g.bottom, id).toBeLessThanOrEqual(g.vh);
    expect(["auto", "scroll"], id).toContain(g.scroll);
    await head.getByRole("button", { name: "Close" }).click();
    await expect(dlg, id).toBeHidden();
  }
});

test("chart settings: Candles with three rows of a check and two swatches, the previous-close switch, Reset and Done; docked left of the panel with the chart undimmed", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  const dlg = page.locator("#styleDlg");
  await expect(dlg.locator(":scope > header h2")).toHaveText("Chart settings");
  await expect(dlg.locator(".dlg-body .cap")).toHaveText("Candles");
  const rows = dlg.locator(".srow");
  await expect(rows).toHaveCount(3);
  for (const [k, part] of [["Body", "Body"], ["Border", "Borders"], ["Wick", "Wick"]].entries()) {
    const row = rows.nth(k);
    await expect(row).toContainText(part[1]);
    await expect(row.locator("#cs" + part[0] + "On")).toHaveCount(1);
    await expect(row.locator(".ui-color")).toHaveCount(2);
  }
  await expect(page.locator("#csPrevClose")).toHaveClass(/ui-switch/);
  await expect(dlg.locator(":scope > footer #styleReset")).toHaveText("Reset to defaults");
  await expect(dlg.locator(":scope > footer #styleClose")).toHaveText("Done");
  for (const theme of ["dark", "light"]) {
    if (theme === "light") { await page.click("#styleClose"); await page.click("#themeBtn"); await page.click("#styleBtn"); }
    const g = await R(page, () => ({ dlg: document.getElementById("styleDlg").getBoundingClientRect().right, panel: document.querySelector(".panel").getBoundingClientRect().left,
      backdrop: getComputedStyle(document.getElementById("styleDlg"), "::backdrop").backgroundColor }));
    expect(g.dlg, theme).toBeLessThanOrEqual(g.panel);
    expect(g.backdrop, theme).toBe("rgba(0, 0, 0, 0)");
  }
});

test("the shortcuts sheet lists, by group, every key the page's key handler acts on", async ({ page }) => {
  await open(page);
  await page.click("#keysBtn");
  const dlg = page.locator("#keysDlg");
  await expect(dlg.locator(".keygrp h3")).toHaveText(["Replay", "Orders", "Drawing", "General"]);
  // From the keydown handlers in app.js: the main one (? / ⇧← N → Space ⇧Space P B S R J E Delete Backspace Enter),
  // the undo one (⌘Z, ⇧⌘Z) and the Escape one.
  const HANDLED = ["N", "→", "⇧←", "Space", "⇧Space", "P", "J", "R", "B", "S", "Enter", "E", "⌘Z", "⇧⌘Z", "Delete", "⌫", "Esc", "?", "/"];
  const listed = await R(page, () => [...document.querySelectorAll("#keysDlg .kc")].map((c) => [...c.querySelectorAll("kbd")].map((k) => k.textContent.trim()).join("")));
  expect([...listed].sort()).toEqual([...HANDLED].sort());
  // two columns of groups at the default width
  const cols = await R(page, () => new Set([...document.querySelectorAll("#keysDlg .keygrp")].map((g) => Math.round(g.getBoundingClientRect().left))).size);
  expect(cols).toBe(2);
});

test("the palette marks the current colour: one not among its swatches comes first, chosen", async ({ page }) => {
  await open(page);
  await page.click("#styleBtn");
  await expect(page.locator("#csBodyUp")).toHaveValue("#4cc286");   // the default, not a swatch of the kit
  await page.locator('.ui-color[data-for="csBodyUp"]').click();
  const pal = page.locator("#styleDlg .ui-pop .ui-pal");
  await expect(pal.locator(".ui-pal-grid .ui-sw")).toHaveCount(24);
  const first = pal.locator(".ui-sw").first();
  await expect(first).toHaveAttribute("data-c", "#4cc286");
  await expect(first).toHaveClass(/is-on/);
  await expect(first).toBeFocused();
  await expect(pal.locator(".ui-sw.is-on")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");   // into the grid, its first swatch
  expect(await R(page, () => document.activeElement.getAttribute("data-c"))).toBe("#3fc088");
  await page.keyboard.press("ArrowUp");      // and back
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  // A value that is a swatch: no extra one, that swatch is marked.
  await R(page, () => { document.getElementById("csBodyUp").value = "#74aceb"; });
  await page.locator('.ui-color[data-for="csBodyUp"]').click();
  await expect(pal.locator(".ui-sw")).toHaveCount(24);
  await expect(pal.locator(".ui-sw.is-on")).toHaveAttribute("data-c", "#74aceb");
});

test("the trade entry: its figures (side, entry → exit, R, $, MFE / MAE, costs, exit, times) under the title; snapshot, notes and tags; Previous, Next, Close in the footer", async ({ page }) => {
  await open(page);
  await DIALOGS.tradeDlg(page);
  const dlg = page.locator("#tradeDlg");
  await expect(page.locator("#tdTitle")).toContainText("#1 EURUSD long");
  const t = await R(page, () => window.__replay.session.journal[0]);
  const fig = async (label) => (await page.locator("#tdFacts .fig", { has: page.locator("dt", { hasText: new RegExp("^" + label + "$") }) }).locator("dd").textContent()).trim();
  expect(await fig("Trade")).toBe("EURUSD long");
  expect(await fig("Entry → exit")).toBe(t.entry.toFixed(t.digits) + " → " + t.legs[t.legs.length - 1].price.toFixed(t.digits));
  expect(await fig("R")).toBe((t.r > 0 ? "+" : "") + t.r.toFixed(2) + "R");
  expect(await fig("MFE / MAE")).toBe(t.mfeR.toFixed(1) + "R / " + t.maeR.toFixed(1) + "R");
  expect(await fig("Costs")).toBe(t.costs);
  expect(await fig("Exit")).toBe(t.reason);
  expect(await fig("Lots")).toBe(String(t.lots));
  expect(await fig("\\$")).toMatch(/^[+−]\$\d/);
  await expect(page.locator("#tdFacts")).toContainText("Placed");
  await expect(page.locator("#tdFacts")).toContainText("Closed");
  // the facts sit in the header area, above the part that scrolls
  expect(await R(page, () => document.getElementById("tdFacts").compareDocumentPosition(document.querySelector("#tradeDlg > .dlg-body")) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  await expect(dlg.locator(".dlg-body .fld #tdNotes")).toHaveCount(1);
  await expect(dlg.locator(".dlg-body .fld #tdTags")).toHaveCount(1);
  for (const id of ["tdPrev", "tdNext", "tdNotion", "tdClose"]) await expect(dlg.locator(":scope > footer #" + id)).toHaveCount(1);
  await expect(page.locator("#tdPrev")).toHaveText("Previous");
  await expect(page.locator("#tdPrev .ic")).toHaveCount(1);
  await expect(page.locator("#tdNext")).toHaveText("Next");
  await expect(page.locator("#tdNext .ic")).toHaveCount(1);
  await expect(page.locator("#tdNotes")).toBeFocused();   // as before: the notes take the focus
});

test("the indicators chip counts only indicators that draw: one switched on but off for the instrument is not counted", async ({ page }) => {
  await open(page);
  await page.click("#indBtn");
  await page.check("#indEma");
  await page.check("#indVwap");
  await expect(page.locator("#indCount")).toHaveText("2");
  await page.keyboard.press("Escape");
  for (const glob of ["**/data/EURUSD/**/*.json", "**/data/EURUSD/*.json"]) {
    await page.route(glob, async (route) => {
      const res = await route.fetch(), body = await res.json();
      delete body.v; delete body.vd;
      await route.fulfill({ response: res, json: body });
    });
  }
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click("#indBtn");
  await expect(page.locator("#indVwap")).toBeChecked();
  await expect(page.locator("#indVwap")).toBeDisabled();
  await expect(page.locator("#indCount")).toHaveText("1");
  await expect(page.locator("#indVwap").locator("xpath=..")).not.toHaveClass(/\bis-on\b/);   // its dot is not lit either
  await expect(page.locator("#indEma").locator("xpath=..")).toHaveClass(/\bis-on\b/);
});

/* --- menus and bars: the chart's menu, the tool flyout, the drawing bar, toasts ------------------- */
const inBox = (a, b) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5;
// A horizontal line through the middle of the chart, selected (its toolbar shows).
async function oneLine(page) {
  await arm(page, "horizontalStraightLine");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
  await expect.poll(() => R(page, () => window.__replay.drawings().length)).toBe(1);
}

test("the chart's menu: each order item is a side tag and its type at the price, then Chart settings… with its icon, in the kit's rows", async ({ page }) => {
  await open(page);
  const box = await page.locator("#chart").boundingBox();
  const menu = page.locator("#ctxmenu");
  for (const [fy, words] of [[0.85, ["Buy limit", "Sell stop"]], [0.12, ["Sell limit", "Buy stop"]]]) {
    await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * fy, { button: "right" });
    await expect(menu).toBeVisible();
    const items = menu.locator("button[data-k]");
    await expect(items).toHaveCount(2);
    for (let k = 0; k < 2; k++) {
      const it = items.nth(k), side = words[k].split(" ")[0];
      await expect(it).toHaveClass(/\bmi\b/);
      await expect(it.locator(".tag")).toHaveCount(1);
      await expect(it.locator(".tag")).toHaveText(side);
      await expect(it.locator(".tag")).toHaveClass(side === "Buy" ? /\bup\b/ : /\bdn\b/);
      await expect(it).toContainText(words[k]);                       // the words the order specs match
      expect((await it.textContent()).trim()).toMatch(/ at \d+\.\d{5}$/);   // and the price
    }
    await expect(menu.locator("button[data-settings]")).toHaveClass(/\bmi\b/);
    await expect(menu.locator("button[data-settings] svg.ic")).toHaveCount(1);
    await expect(menu.locator("button[data-settings]")).toHaveText("Chart settings…");
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
  }
});

test("the tool flyout: captions, and on each row a star that is an icon button saying whether it is pressed; a rail group's more control holds no character", async ({ page }) => {
  await open(page);
  const more = page.locator('.rail button[data-flyout="lines"]');
  expect(await more.textContent()).toBe("");
  expect(await R(page, () => getComputedStyle(document.querySelector('.rail button[data-flyout="lines"]'), "::after").content)).not.toBe("none");   // the corner mark, drawn
  await more.click();
  const fly = page.locator("#flyout");
  await expect(fly.locator(".mh").first()).toBeVisible();
  const star = fly.locator('button[data-star="segment"]');
  await expect(star.locator("svg.ic")).toHaveCount(1);
  expect((await star.textContent()).trim()).toBe("");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  const fill = () => R(page, () => getComputedStyle(document.querySelector('#flyout button[data-star="segment"] svg')).fill);
  expect(await fill()).toBe("none");
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "true");
  expect(await fill()).toBe(await token(page, "--am"));   // a favourite's star is filled amber
  await expect(page.locator('#favbar button[data-fav="segment"] svg')).toHaveCount(1);
});

test("the drawing bar sits inside the chart and its palette inside the window, swatches in the kit's look with the current colour marked", async ({ page }) => {
  for (const vp of [{ width: 1440, height: 900 }, { width: 1280, height: 720 }]) {
    await page.setViewportSize(vp);
    await open(page);
    await arm(page, "rectBox");
    const box = await page.locator("#chart").boundingBox();
    for (const [fx, fy] of [[0.3, 0.4], [0.5, 0.6]]) { await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy); await page.waitForTimeout(200); }
    await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);   // on its top edge
    const bar = page.locator(".drawbar");
    await expect(bar).toBeVisible();
    expect(inBox(await bar.boundingBox(), await page.locator("#chart").boundingBox()), JSON.stringify(vp)).toBe(true);
    for (const f of ["color", "backgroundColor"]) {
      await bar.locator('button[data-pal="' + f + '"]').click();
      const pal = bar.locator(".dpal");
      await expect(pal).toBeVisible();
      expect(inBox(await pal.boundingBox(), { x: 0, y: 0, width: vp.width, height: vp.height }), f).toBe(true);
      await expect(pal.locator("button[data-c].ui-sw")).toHaveCount(16);
      await pal.locator('button[data-c="#f23645"]').click();
      await expect(pal).toHaveCount(0);
      await bar.locator('button[data-pal="' + f + '"]').click();
      await expect(pal.locator(".ui-sw.is-on")).toHaveCount(1);
      await expect(pal.locator(".ui-sw.is-on")).toHaveAttribute("data-c", "#f23645");
      await bar.locator('button[data-pal="' + f + '"]').click();   // its own button closes it
      await expect(pal).toHaveCount(0);
    }
    await R(page, () => sessionStorage.removeItem("e2e"));   // the next open starts clean
  }
});

test("a toast is the kit's surface with a leading icon: a green check for news, an amber warning for a refusal; its text reads as before", async ({ page }) => {
  await open(page);
  await oneLine(page);
  await page.click("#clearDrawings");
  const t = page.locator("#toast");
  await expect(t).toHaveClass(/\bshow\b/);
  await expect(t).toHaveText("Removed 1 drawing. ⌘Z brings them back one at a time.");
  await expect(t.locator("svg.ic")).toHaveCount(1);
  await expect(t).not.toHaveClass(/\bwarn\b/);
  const look = () => R(page, () => { const el = document.getElementById("toast"), s = el.querySelector("svg");
    return { bg: getComputedStyle(el).backgroundColor, ic: getComputedStyle(s).color, d: s.querySelector("path").getAttribute("d") }; });
  let g = await look();
  expect(g.bg).toBe(await R(page, () => { const s = document.createElement("span"); s.style.background = "var(--pop)"; document.body.appendChild(s); const c = getComputedStyle(s).backgroundColor; s.remove(); return c; }));
  expect(g.ic).toBe(await token(page, "--up"));
  expect(g.d).toBe(await R(page, () => Icons.PATHS.check));
  await dockBtn(page, "journal").click();
  await page.click("#export");
  await expect(t).toHaveText("Nothing to export yet.");
  await expect(t).toHaveClass(/\bwarn\b/);
  await expect(t.locator("svg.ic")).toHaveCount(1);
  g = await look();
  expect(g.ic).toBe(await token(page, "--am"));
  expect(g.d).toBe(await R(page, () => Icons.PATHS.warn));
});

test("no text character stands in for an icon anywhere on the page: with a drawing selected, a trade with notes, the flyout, the context menu, the three dialogs and a toast", async ({ page }) => {
  await open(page);
  await bookTrade(page);
  await dockBtn(page, "journal").click();
  await page.locator("#tradelog tr.jrow").first().click();
  await page.fill("#tdNotes", "a note");
  await page.click("#tdClose");
  await expect(page.locator("#tradelog tr.jrow").first().locator("svg.ic")).toHaveCount(1);   // the notes mark
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#tradelog tr.jrow").first().locator("svg.ic")).toHaveCount(1);   // and when the row is drawn again
  const found = [];
  const walk = async (when) => found.push(...(await R(page, (w0) => {
    const bad = /[☆★▸◉◐◀▶✎✓✔✕✖]|🔒|🔓/u, out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = w.nextNode())) if (bad.test(n.nodeValue)) out.push(w0 + " " + n.parentElement.tagName + ": " + n.nodeValue.trim().slice(0, 40));
    return out;
  }, when)));
  await oneLine(page);
  await expect(page.locator(".drawbar")).toBeVisible();
  await page.click('.rail button[data-flyout="lines"]');
  await expect(page.locator("#flyout")).toBeVisible();
  await walk("flyout");
  await page.keyboard.press("Escape");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.85, { button: "right" });
  await expect(page.locator("#ctxmenu")).toBeVisible();
  await walk("context menu");
  await page.keyboard.press("Escape");
  for (const [id, openIt] of Object.entries(DIALOGS)) {
    if (id === "tradeDlg") { await page.locator("#tradelog tr.jrow").first().click(); } else await openIt(page);
    await expect(page.locator("#" + id)).toBeVisible();
    await walk(id);
    await page.keyboard.press("Escape");
    await expect(page.locator("#" + id)).toBeHidden();
  }
  await page.click("#clearDrawings");
  await expect(page.locator("#toast")).toHaveClass(/\bshow\b/);
  await walk("toast");
  expect(found).toEqual([]);
});

test("the trade entry at 1280×720 with a snapshot: the notes and the tags are in view when it opens, no scroll inside", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await bookTrade(page);
  await expect.poll(() => R(page, async () => { const r = window.__replay; return !!(await r.shots.get(r.shots.key(r.session.id, r.session.journal[0]))); })).toBe(true);
  await dockBtn(page, "journal").click();
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tdShot")).toBeVisible();
  await page.waitForFunction(() => { const i = document.getElementById("tdShot"); return i.complete && i.naturalWidth > 0; });
  const g = await R(page, () => {
    const body = document.querySelector("#tradeDlg > .dlg-body"), r = (id) => document.getElementById(id).getBoundingClientRect();
    return { body: body.getBoundingClientRect(), notes: r("tdNotes"), tags: r("tdTags"), shot: r("tdShot"), scrollTop: body.scrollTop };
  });
  expect(g.scrollTop).toBe(0);
  for (const k of ["notes", "tags"]) {
    expect(g[k].top, k).toBeGreaterThanOrEqual(g.body.top);
    expect(g[k].bottom, k).toBeLessThanOrEqual(g.body.bottom);
  }
  expect(g.shot.height).toBeGreaterThanOrEqual(140);   // the snapshot keeps its CSS minimum, there to read
  expect(g.shot.top).toBeGreaterThanOrEqual(g.body.top);
  expect(g.shot.bottom).toBeLessThanOrEqual(g.notes.top);
});

/* --- dialogs: the review's follow-ups (outside presses, Escape, the trade entry's facts) ------------- */
// A point on the backdrop: left of every dialog, halfway down the window.
const backdrop = (page) => R(page, () => ({ x: 6, y: Math.round(innerHeight / 2) }));

test("chart settings, the shortcuts and the trade entry close on a primary press on the backdrop, not on a right press, nor on a press that starts inside", async ({ page }) => {
  await open(page);
  for (const [id, show] of Object.entries(DIALOGS)) {
    const dlg = page.locator("#" + id), p = await backdrop(page);
    await show(page);
    await expect(dlg, id).toBeVisible();
    await page.mouse.click(p.x, p.y, { button: "right" });
    await expect(dlg, id + " right press").toBeVisible();
    const head = await dlg.locator(":scope > header h2").boundingBox();
    await page.mouse.move(head.x + 4, head.y + 4);
    await page.mouse.down();
    await page.mouse.move(p.x, p.y, { steps: 4 });
    await page.mouse.up();
    await expect(dlg, id + " drag out").toBeVisible();
    await page.mouse.click(p.x, p.y);
    await expect(dlg, id + " backdrop").toBeHidden();
  }
});

test("a press on chart settings' palette, where it sticks out of the dialog, picks the colour and leaves the dialog open", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page);
  await page.click("#styleBtn");
  await page.locator('.ui-color[data-for="csWickDown"]').click();
  const out = await R(page, () => {
    const d = document.getElementById("styleDlg").getBoundingClientRect();
    const sw = [...document.querySelectorAll("#styleDlg .ui-pop .ui-pal-grid .ui-sw")].find((b) => { const r = b.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2; return x < d.left || x > d.right || y < d.top || y > d.bottom; });
    if (!sw) return null;
    const r = sw.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, c: sw.dataset.c };
  });
  expect(out, "a swatch outside the dialog's box").not.toBeNull();
  await page.mouse.click(out.x, out.y);
  await expect(page.locator("#styleDlg")).toBeVisible();
  await expect(page.locator("#csWickDown")).toHaveValue(out.c);
});

test("the trade entry keeps notes and tags typed (the tags field still focused) when a backdrop press closes it, as the Close button does", async ({ page }) => {
  await open(page);
  await bookTrade(page);
  await bookTrade(page);
  await dockBtn(page, "journal").click();
  const stored = (i) => R(page, (k) => { const t = window.__replay.session.journal[k]; return { notes: t.notes, tags: t.tags }; }, i);
  for (const [i, how] of [[0, "backdrop"], [1, "close"]]) {
    await page.locator("#tradelog tr.jrow").nth(i).click();
    await page.fill("#tdNotes", "seen " + how);
    await page.locator("#tdTags").click();
    await page.keyboard.type("a, b ,c");
    await expect(page.locator("#tdTags")).toBeFocused();
    if (how === "close") await page.click("#tdClose");
    else { const p = await backdrop(page); await page.mouse.click(p.x, p.y); }
    await expect(page.locator("#tradeDlg")).toBeHidden();
    expect(await stored(i), how).toEqual({ notes: "seen " + how, tags: ["a", "b", "c"] });
  }
});

test("Escape with a dialog open closes the dialog only: an armed tool stays armed and a selected drawing stays selected until the next Escape", async ({ page }) => {
  await open(page);
  const armed = () => R(page, () => !!window.__replay.chart.armed());
  await arm(page, "rectBox");
  for (const id of ["styleDlg", "keysDlg"]) {
    await page.click(id === "styleDlg" ? "#styleBtn" : "#keysBtn");
    await expect(page.locator("#" + id)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#" + id)).toBeHidden();
    expect(await armed(), id).toBe(true);
  }
  await page.keyboard.press("Escape");
  expect(await armed()).toBe(false);
  await oneLine(page);
  await page.keyboard.press("Escape");   // the line tool lets go; the new line is not selected yet
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.3, box.y + box.height * 0.45);
  await expect(page.locator(".drawbar")).toBeVisible();
  await bookTrade(page);
  for (const [id, show] of Object.entries(DIALOGS)) {
    if (id === "tradeDlg") { await dockBtn(page, "journal").click(); await page.locator("#tradelog tr.jrow").first().click(); }
    else await show(page);
    await expect(page.locator("#" + id)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator("#" + id)).toBeHidden();
    await expect(page.locator(".drawbar"), id).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(page.locator(".drawbar")).toBeHidden();
});

test("the trade entry's figures carry their full text as a title; a stored trade without MFE / MAE shows a dash, real zeros stay", async ({ page }) => {
  await open(page);
  await bookTrade(page);
  await bookTrade(page);
  await R(page, () => {
    const idx = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")), key = "smcreplay.s." + idx.current, s = JSON.parse(localStorage.getItem(key));
    delete s.journal[0].mfeR; delete s.journal[0].maeR;   // a trade stored before the fields existed
    s.journal[1].mfeR = 0; s.journal[1].maeR = 0;
    localStorage.setItem(key, JSON.stringify(s));
  });
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const fig = (label) => page.locator("#tdFacts .fig", { has: page.locator("dt", { hasText: new RegExp("^" + label + "$") }) }).locator("dd");
  await R(page, () => window.__replay.openTrade(0));
  await expect(fig("MFE / MAE")).toHaveText("—");
  const dds = await R(page, () => [...document.querySelectorAll("#tdFacts dd")].map((d) => [d.textContent, d.title]));
  expect(dds.length).toBeGreaterThan(0);
  for (const [text, title] of dds) expect(title).toBe(text);
  await page.keyboard.press("Escape");
  await R(page, () => window.__replay.openTrade(1));
  await expect(fig("MFE / MAE")).toHaveText("0.0R / 0.0R");
});

/* ---- main 0.8.1–0.8.4 in the redesign: term levels, held SMT levels, the TradingView ports ---- */
const rowOf = (page, id) => page.locator("#indMenu .irow", { has: page.locator("#" + id) });

test("the indicators panel holds term levels, held SMT levels and the five TradingView ports: switches at the right, searchable, counted", async ({ page }) => {
  await open(page);
  await page.click("#indBtn");
  expect(await R(page, () => window.ReplayTvSchema.LIST.map((x) => x.name))).toEqual(TV_ROWS);
  // the sub-options are parameters of their rows, with their full names for the screen reader
  await expect(rowOf(page, "indTerms").locator('.ui-select[data-for="indTermsAnchor"]')).toBeVisible();
  await expect(rowOf(page, "indStructure").locator(".irow-param")).toHaveCount(1);
  await expect(rowOf(page, "indStructure").locator("#indSwing")).toHaveAttribute("title", "Also the swings the term levels are made of");
  await expect(rowOf(page, "indSmt").locator("#indSmtFollow")).toBeVisible();
  await expect(page.getByRole("checkbox", { name: "Term levels (ITH / LTH)" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: /^LTH anchor: / })).toHaveCount(1);
  await expect(page.getByRole("checkbox", { name: "Follow held levels until taken" })).toHaveCount(1);
  await expect(rowOf(page, "indTerms").locator("label[for=indTermsAnchor]")).toHaveText("LTH");
  await expect(rowOf(page, "indSmt").locator("label[for=indSmtFollow]")).toHaveText("follow");
  // one TradingView row per port in main's order: dot, name, gear, switch at the right
  const tv = await R(page, () => window.ReplayTvSchema.LIST.map((x) => {
    const sw = document.getElementById("tvOn-" + x.id), row = sw.closest(".irow"), gear = document.getElementById("tvSet-" + x.id);
    const r = row.getBoundingClientRect(), s = sw.getBoundingClientRect(), g = gear.getBoundingClientRect();
    return { last: row.lastElementChild === sw, sw: sw.classList.contains("ui-switch"), right: r.right - s.right < 16, gearBefore: g.right <= s.left,
      inRow: row.contains(gear) && gear.classList.contains("tvgear"), title: gear.getAttribute("title"), label: gear.getAttribute("aria-label"),
      icon: gear.querySelectorAll("svg.ic").length, dot: row.style.getPropertyValue("--dot"), fits: r.right <= row.parentNode.getBoundingClientRect().right + 0.5 }; }));
  for (const [i, x] of tv.entries()) {
    expect(x).toEqual({ last: true, sw: true, right: true, gearBefore: true, inRow: true, title: "Settings", label: "Settings of " + TV_ROWS[i], icon: 1, dot: "var(--t3)", fits: true });
  }
  // nothing runs sideways in the panel
  expect(await R(page, () => { const l = document.getElementById("indList"); return l.scrollWidth - l.clientWidth; })).toBeLessThanOrEqual(0);
  // searchable by name, under its caption
  await page.fill("#indSearch", "fractals");
  expect(await indRows(page)).toEqual(["WICK.ED Fractals"]);
  expect(await indHeads(page)).toEqual(["TradingView"]);
  await page.fill("#indSearch", "bta");
  expect(await indRows(page)).toEqual(TV_ROWS.slice(2));
  await page.fill("#indSearch", "");
  // counted by the chip, with the panel's own switches; a parameter is not an indicator
  await page.check("#tvOn-fractals");
  expect(await R(page, () => window.__replay.session.prefs.tv.fractals.on)).toBe(true);
  await expect(page.locator("#indCount")).toHaveText(/^1\b/);
  await expect(rowOf(page, "tvOn-fractals")).toHaveClass(/is-on/);
  await page.check("#indSmt");
  await expect(page.locator("#indCount")).toHaveText(/^2\b/);
  await page.uncheck("#indSmtFollow");
  expect(await R(page, () => window.__replay.session.prefs.ind.smtFollow)).toBe(false);
  await expect(page.locator("#indCount")).toHaveText(/^2\b/);
  await page.keyboard.press("Escape");
  // reloaded, the chip counts what was stored
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#indCount")).toHaveText(/^2\b/);
});

test("the LTH anchor is a kit dropdown in the Term levels row that follows selectOption and upstream's option list; off while Term levels is off; a crowded row wraps its parameter under the name", async ({ page }) => {
  await open(page, "/app/?sym=EURUSD&tf=4h&from=2025-03-03&at=100");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click("#indBtn");
  const btn = page.locator('#indMenu .ui-select[data-for="indTermsAnchor"]');
  await expect(btn).toHaveText("Auto (W1)");
  // Term levels is off: the anchor is disabled; Swings has no say any more
  await expect(page.locator("#indTerms")).not.toBeChecked();
  await expect(page.locator("#indTerms")).toBeEnabled();
  await expect(btn).toBeDisabled();
  await page.check("#indTerms");
  await expect(btn).toBeEnabled();
  expect(await R(page, () => window.__replay.session.prefs.ind.terms)).toBe(true);
  // the native select drives the button, and the stored setting follows
  await page.selectOption("#indTermsAnchor", "1d");
  await expect(btn).toHaveText("D1");
  expect(await R(page, () => window.__replay.session.prefs.ind.termsAnchor)).toBe("1d");
  // the title upstream sets is the button's tooltip text
  await expect(page.locator("#indTermsAnchor")).toHaveAttribute("title", "The timeframe whose gaps make a long-term high or low");
  await expect(btn).toHaveAttribute("title", "The timeframe whose gaps make a long-term high or low");
  // the Term levels row is too full for one line: its parameter goes under the name, its switch stays on the name's line at the right
  const g = await R(page, () => {
    const row = document.getElementById("indTerms").closest(".irow"), name = row.querySelector(".irow-name").getBoundingClientRect();
    const sw = document.getElementById("indTerms").getBoundingClientRect(), dd = row.querySelector(".ui-select").getBoundingClientRect(), r = row.getBoundingClientRect();
    const text = row.querySelector(".irow-text");
    return { below: dd.top >= name.bottom - 1, swLine: Math.abs((sw.top + sw.bottom) / 2 - (name.top + name.bottom) / 2) < 3,
      swRight: r.right - sw.right < 16, ddIn: dd.right <= r.right + 0.5, whole: text.scrollWidth <= text.clientWidth };
  });
  expect(g).toEqual({ below: true, swLine: true, swRight: true, ddIn: true, whole: true });
  // a row with room keeps its parameter on its own line
  const fvg = await R(page, () => { const row = document.getElementById("indFvg").closest(".irow"), n = row.querySelector(".irow-name").getBoundingClientRect(),
    p = document.getElementById("indFvgFilled").getBoundingClientRect(); return Math.abs((p.top + p.bottom) / 2 - (n.top + n.bottom) / 2) < 3; });
  expect(fvg).toBe(true);
  await page.uncheck("#indTerms");
  await expect(btn).toBeDisabled();
});

/* The ranges dialog through the gear, with its values reset: the stored settings after an edit and Ok. */
async function tvEdit(page, edit) {
  await page.click("#indBtn");
  await page.click("#tvSet-ranges");
  await expect(page.locator("#tvDlg")).toBeVisible();
  await page.click("#tvReset");
  await edit();
  await page.click("#tvOk");
  await expect(page.locator("#tvDlg")).toBeHidden();
  return R(page, () => window.__replay.session.prefs.tv.ranges);
}

test("a TradingView gear opens its settings in the shared dialog look, docked at the chart's top right, with the kit's controls only", async ({ page }) => {
  await open(page);
  for (const state of ["open", "closed"]) {
    if (state === "closed") await dockBtn(page, "order").click();
    await page.click("#indBtn");
    await page.click("#tvSet-ranges");
    const dlg = page.locator("#tvDlg");
    await expect(dlg).toBeVisible();
    await expect(page.locator("#indMenu")).toBeHidden();
    await expect(dlg).toHaveClass(/\bdlg\b/);
    await expect(dlg.locator("> header h2")).toHaveText("BTA Trading Ranges");
    await expect(page.locator("#tvDlg h2")).toHaveCount(1);
    await expect(dlg.locator("> header .dlg-x")).toBeVisible();
    // the close button is the redesign's: an x icon, named, with its key in the tooltip
    await expect(dlg.locator("> header .dlg-x")).toHaveAttribute("aria-label", "Close");
    await expect(dlg.locator("> header .dlg-x")).toHaveAttribute("title", "Close (Esc)");
    await expect(dlg.locator("> header .dlg-x")).toHaveAttribute("data-icon", "x");
    await expect(dlg.locator("> header .dlg-x svg.ic")).toHaveCount(1);
    await expect(dlg.locator("> header .dlg-x kbd")).toHaveCount(0);
    // the focus starts in the body, on its first field, so Enter does not cancel
    expect(await R(page, () => { const a = document.activeElement, b = document.querySelector("#tvDlg .dlg-body");
      const first = [...b.querySelectorAll("input, button, select")].find((n) => !n.classList.contains("ui-native") && !n.disabled && n.offsetWidth > 0);
      return a === first && b.contains(a); })).toBe(true);
    await expect(dlg.locator(".tvcredit a")).toBeVisible();
    await expect(dlg.locator("> .dlg-body h3").first()).toHaveText("History");
    await expect(dlg.locator("> footer #tvReset")).toBeVisible();
    await expect(dlg.locator("> footer #tvPreset")).toBeVisible();
    await expect(dlg.locator("> footer .dlg-acts #tvCancel")).toHaveText("Cancel");
    await expect(dlg.locator("> footer .dlg-acts #tvOk")).toBeVisible();
    // only the body scrolls; the page is not dimmed
    const g = await R(page, () => { const d = document.getElementById("tvDlg"), b = d.querySelector(".dlg-body");
      return { dlg: d.getBoundingClientRect().right, top: d.getBoundingClientRect().top, bottom: d.getBoundingClientRect().bottom, vh: innerHeight,
        chart: document.querySelector(".chartwrap").getBoundingClientRect().right, scrolls: b.scrollHeight > b.clientHeight,
        overflow: getComputedStyle(b).overflowY, backdrop: getComputedStyle(d, "::backdrop").backgroundColor }; });
    expect(Math.abs(g.chart - 16 - g.dlg), state + " " + JSON.stringify(g)).toBeLessThanOrEqual(2);
    expect(g.bottom).toBeLessThanOrEqual(g.vh);
    expect(g.overflow).toBe("auto");
    expect(g.backdrop).toBe("rgba(0, 0, 0, 0)");
    // nothing native on show: no browser dropdown, no colour well, no default checkbox
    const loose = await R(page, (sel) => [...document.querySelectorAll("#tvDlg " + sel)]
      .filter((n) => !n.classList.contains("ui-native") || n.getBoundingClientRect().width > 1).map((n) => n.id), NATIVE);
    expect(loose).toEqual([]);
    expect(await R(page, () => [...document.querySelectorAll("#tvDlg input[type=checkbox]")].every((n) => getComputedStyle(n).appearance === "none"))).toBe(true);
    expect(await page.locator("#tvDlg .ui-select").count()).toBe(24);
    expect(await page.locator("#tvDlg .ui-color").count()).toBe(18);
    // an opacity sits tight beside its swatch, with its unit
    const a = await R(page, () => { const sw = document.querySelector('#tvDlg .ui-color[data-for="tv-ranges-in_6"]').getBoundingClientRect(),
      al = document.getElementById("tv-ranges-in_6-a"), r = al.getBoundingClientRect(), u = al.parentNode.querySelector(".u");
      return { gap: r.left - sw.right, mid: Math.abs((r.top + r.bottom) / 2 - (sw.top + sw.bottom) / 2), unit: u ? u.textContent : null, unitAfter: u ? u.getBoundingClientRect().left >= r.left : false }; });
    expect(a.gap).toBeGreaterThanOrEqual(0);
    expect(a.gap).toBeLessThanOrEqual(8);
    expect(a.mid).toBeLessThan(2);
    expect(a.unit).toBe("%");
    expect(a.unitAfter).toBe(true);
    await page.click("#tvDlg .dlg-x");
    await expect(page.locator("#tvDlg")).toBeHidden();
    expect(await R(page, () => window.__replay.session.prefs.tv.ranges.on)).toBe(false);   // the close button cancels
  }
});

test("in the TradingView settings a kit dropdown and a palette swatch store exactly what the native controls store", async ({ page }) => {
  await open(page);
  const native = await tvEdit(page, async () => {
    await page.selectOption("#tv-ranges-in_7", "3");
    await page.locator("#tv-ranges-in_6").fill("#c2384a");
  });
  expect(native.v.in_7).toBe(3);
  const kit = await tvEdit(page, async () => {
    const btn = page.locator('#tvDlg .ui-select[data-for="tv-ranges-in_7"]');
    await btn.click();
    const list = page.locator(".ui-pop [role=listbox]");
    await expect(list).toBeVisible();
    // the list is inside the dialog's top layer, so it shows above the dialog and takes the click
    expect(await R(page, () => { const p = document.querySelector(".ui-pop"), r = p.getBoundingClientRect();
      return !!p.closest("#tvDlg") && p.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })).toBe(true);
    await list.locator("[role=option]", { hasText: /^3$/ }).click();
    await expect(btn).toHaveText("3");
    const sw = page.locator('#tvDlg .ui-color[data-for="tv-ranges-in_6"]');
    await sw.click();
    const pal = page.locator(".ui-pal-pop");
    await expect(pal).toBeVisible();
    expect(await R(page, () => { const p = document.querySelector(".ui-pal-pop"), b = p.querySelector('[data-c="#c2384a"]').getBoundingClientRect();
      return !!p.closest("#tvDlg") && document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2) === p.querySelector('[data-c="#c2384a"]'); })).toBe(true);
    await pal.locator('[data-c="#c2384a"]').click();
    await expect(page.locator(".ui-pal-pop")).toHaveCount(0);
    await expect(page.locator("#tv-ranges-in_6")).toHaveValue("#c2384a");
  });
  expect(kit).toEqual(native);
});

test("a drawing made on the DXY pane carries the index's tag in the Drawings list, and its row still fits", async ({ page }) => {
  await page.setViewportSize({ width: 1500, height: 900 });
  await open(page, "/app/?sym=EURUSD&tf=15m&from=2026-11-30&at=120");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
  await page.click("#dxyBtn");
  await expect.poll(() => R(page, () => window.__replay.panes()[0].refShown), { timeout: 15000 }).toBeGreaterThan(0);
  const ref = async () => R(page, () => { const p = window.__replay.paneChart(0), s = p.getSize("ref"), h = document.querySelector("#panes .pane").firstElementChild.getBoundingClientRect();
    return s && s.height > 0 ? { x: h.x, y: h.y + s.top, width: h.width, height: s.height } : null; });
  await expect.poll(async () => !!(await ref())).toBe(true);
  const b = await ref();
  await panel(page, "drawings");
  await require("./arm").arm(page, "horizontalStraightLine");
  await page.mouse.move(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5);
  await expect(page.locator("#tree li")).toHaveCount(1);
  const row = page.locator("#tree li[data-ref]");
  await expect(row.locator(".tref")).toHaveText("DXY");
  const g = await row.evaluate((li) => { const r = li.getBoundingClientRect(), t = li.querySelector(".tref"), n = li.querySelector(".tname").getBoundingClientRect(), tr = t.getBoundingClientRect(),
    bs = [...li.querySelectorAll("button[data-act]")].map((x) => x.getBoundingClientRect()), s = getComputedStyle(t);
    return { buttonsIn: bs.length === 3 && bs.every((x) => x.right <= r.right + 0.5 && x.width >= 20), afterName: tr.left >= n.left, beforeButtons: tr.right <= bs[0].left,
      whole: t.scrollWidth <= t.clientWidth + 0.5, border: s.borderTopStyle }; });
  expect(g.buttonsIn).toBe(true);
  expect(g.afterName).toBe(true);
  expect(g.beforeButtons).toBe(true);
  expect(g.whole).toBe(true);
  expect(g.border).toBe("solid");
  expect(await sideways(page)).toEqual([]);
});

/* ---- 0.8.5: the anchor dropdown inside the indicators popover ---- */
async function anchorList(page) {
  await page.check("#indTerms");
  const btn = page.locator('#indMenu .ui-select[data-for="indTermsAnchor"]');
  await btn.click();
  await expect(page.locator(".ui-pop [role=listbox]")).toBeVisible();
  return btn;
}

test("the LTH anchor opens its list above the open indicators panel; the list is upstream's options, disabled ones greyed and not pickable", async ({ page }) => {
  await open(page, "/app/?sym=EURUSD&tf=4h&from=2025-03-03&at=100");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click("#indBtn");
  const btn = await anchorList(page);
  await expect(page.locator("#indMenu")).toBeVisible();
  await expect(page.locator("#indBtn")).toHaveAttribute("aria-expanded", "true");
  await expect(btn).toHaveAttribute("aria-expanded", "true");
  // the kit list is the native list, option for option, disabled for disabled
  const native = await R(page, () => [...document.getElementById("indTermsAnchor").options].map((o) => [o.textContent, o.disabled]));
  const kit = await R(page, () => [...document.querySelectorAll(".ui-pop [role=listbox] [role=option]")].map((o) => [o.textContent.trim(), o.disabled]));
  expect(kit).toEqual(native);
  expect(native[0][0]).toBe("Auto (W1)");
  expect(native.filter((o) => o[1]).length).toBeGreaterThan(3);   // M5 … H4 are not longer than H4
  // above the panel: the list takes the press at its middle
  expect(await R(page, () => { const pops = [...document.querySelectorAll(".ui-pop")], l = pops.find((p) => p.querySelector("[role=listbox]")), r = l.getBoundingClientRect();
    return pops.length === 2 && l.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); })).toBe(true);
  // a greyed option cannot be picked
  await page.locator(".ui-pop [role=option]", { hasText: /^H1$/ }).click({ force: true });
  await expect(page.locator(".ui-pop [role=listbox]")).toBeVisible();
  expect(await R(page, () => window.__replay.session.prefs.ind.termsAnchor)).toBe("auto");
  // picking stores it, closes the list, gives the focus back to the button, and the panel stays open
  await page.locator(".ui-pop [role=option]", { hasText: /^D1$/ }).click();
  await expect(page.locator(".ui-pop [role=listbox]")).toHaveCount(0);
  await expect(page.locator("#indMenu")).toBeVisible();
  await expect(btn).toBeFocused();
  await expect(btn).toHaveText("D1");
  expect(await R(page, () => window.__replay.session.prefs.ind.termsAnchor)).toBe("1d");
  // the list is rebuilt from the options upstream writes: a D1 chart greys D1 and reads Auto (MN)
  await page.keyboard.press("Escape");
  await page.selectOption("#tf", "1d");
  await expect.poll(() => R(page, () => window.__replay.panes()[0].ready)).toBe(true);
  await page.click("#indBtn");
  await expect(btn).toHaveText("Auto (MN)");
  await btn.click();
  await expect(page.locator(".ui-pop [role=option]").first()).toHaveText("Auto (MN)");
  await expect(page.locator(".ui-pop [role=option]", { hasText: /^D1$/ })).toBeDisabled();
  await expect(page.locator("#indTermsAnchor")).toHaveAttribute("title", "D1 is not longer than this chart, so Auto is used here.");
});

test("in the indicators panel Escape closes the anchor list first and the panel next; a press in the panel closes only the list; a press outside closes both", async ({ page }) => {
  await open(page);
  await page.click("#indBtn");
  const btn = await anchorList(page);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-pop [role=listbox]")).toHaveCount(0);
  await expect(page.locator("#indMenu")).toBeVisible();
  await expect(btn).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#indMenu")).toBeHidden();
  await expect(page.locator("#indBtn")).toBeFocused();
  // a press inside the panel, outside the list
  await page.click("#indBtn");
  await anchorList(page);
  await page.locator("#indMenu .ind-title").click();
  await expect(page.locator(".ui-pop [role=listbox]")).toHaveCount(0);
  await expect(page.locator("#indMenu")).toBeVisible();
  // a press outside both
  await btn.click();
  await expect(page.locator(".ui-pop [role=listbox]")).toBeVisible();
  const c = await page.locator("#chart").boundingBox();
  await page.mouse.click(c.x + 60, c.y + c.height - 80);
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(page.locator("#indMenu")).toBeHidden();
  await expect(page.locator("#indBtn")).toHaveAttribute("aria-expanded", "false");
  // a second popover elsewhere still replaces the first, as before
  await page.click("#indBtn");
  await page.locator('.ui-select[data-for="tz"]').click();
  await expect(page.locator("#indMenu")).toBeHidden();
  await expect(page.locator(".ui-pop")).toHaveCount(1);
});

test("the count chip counts only switches that are on and can be: VWAP stored on without volume is not counted", async ({ page }) => {
  for (const glob of ["**/data/EURUSD/**/*.json", "**/data/EURUSD/*.json"]) {
    await page.route(glob, async (route) => {
      const res = await route.fetch(), body = await res.json();
      delete body.v; delete body.vd;
      await route.fulfill({ response: res, json: body });
    });
  }
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) {
      localStorage.clear(); sessionStorage.setItem("e2e", "1");
    }
  });
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await R(page, () => { const r = window.__replay; r.session.prefs.ind.vwap = true; r.session.prefs.ind.fvg = true; });
  await page.click("#indBtn");
  await expect(page.locator("#indVwap")).toBeChecked();
  await expect(page.locator("#indVwap")).toBeDisabled();
  await expect(rowOf(page, "indVwap")).not.toHaveClass(/is-on/);
  await expect(rowOf(page, "indFvg")).toHaveClass(/is-on/);
  await expect(page.locator("#indCount")).toHaveText(/^1\b/);
});

test("Escape with a palette open in the TradingView settings closes the palette only; a second Escape cancels, the settings stay, the focus goes back", async ({ page }) => {
  await open(page);
  const before = await R(page, () => JSON.stringify(window.__replay.session.prefs.tv.ranges));
  await page.click("#indBtn");
  await page.click("#tvSet-ranges");
  await expect(page.locator("#tvDlg")).toBeVisible();
  await page.locator('#tvDlg .ui-color[data-for="tv-ranges-in_6"]').click();
  await expect(page.locator(".ui-pal-pop")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-pal-pop")).toHaveCount(0);
  await expect(page.locator("#tvDlg")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await R(page, () => JSON.stringify(window.__replay.session.prefs.tv.ranges))).toBe(before);
  // the gear closed the panel and the panel gave the focus to its button: it is there after the dialog
  await expect(page.locator("#indBtn")).toBeFocused();
});

/* ---- the merged surfaces follow one set of rules ---------------------------------------- */
test("a press outside the TradingView settings neither closes them nor reverts or commits an edit: Cancel and Ok decide", async ({ page }) => {
  await open(page);
  const stored = () => R(page, () => JSON.stringify(window.__replay.session.prefs.tv.ranges));
  const before = await stored();
  await page.click("#indBtn");
  await page.click("#tvSet-ranges");
  const dlg = page.locator("#tvDlg");
  await expect(dlg).toBeVisible();
  const field = dlg.locator('.dlg-body input[type="number"]:visible').first();
  const was = await field.inputValue(), to = String(+was > 0 ? +was - 1 : +was + 1);
  await field.fill(to);
  await field.dispatchEvent("change");
  // a primary press, a right press and a drag that ends outside, each on the chart beside the dialog
  const p = await backdrop(page);
  await page.mouse.click(p.x, p.y);
  await expect(dlg, "primary press outside").toBeVisible();
  await page.mouse.click(p.x, p.y, { button: "right" });
  await expect(dlg, "right press outside").toBeVisible();
  const head = await dlg.locator(":scope > header h2").boundingBox();
  await page.mouse.move(head.x + 4, head.y + 4); await page.mouse.down();
  await page.mouse.move(p.x, p.y, { steps: 4 }); await page.mouse.up();
  await expect(dlg, "drag out").toBeVisible();
  await expect(field).toHaveValue(to);   // the edit is still there
  expect(await stored()).toBe(before);                   // and not stored
  await page.click("#tvCancel");
  await expect(dlg).toBeHidden();
  expect(await stored()).toBe(before);
});

test("in the TradingView settings the palette shows the current colour first when it is not a swatch, and the arrow keys walk it", async ({ page }) => {
  await open(page);
  await page.click("#indBtn");
  await page.click("#tvSet-sessions");
  await expect(page.locator("#tvDlg")).toBeVisible();
  // a colour input of the dialog whose value is not among the kit's swatches (most TradingView colours are not)
  const btns = page.locator("#tvDlg .ui-color");
  const n = await btns.count();
  expect(n).toBeGreaterThan(0);
  let found = null;
  for (let i = 0; i < n && !found; i++) {
    const b = btns.nth(i);
    if (!(await b.isVisible())) continue;
    const id = await b.getAttribute("data-for"), v = await page.locator("#" + id).inputValue();
    await b.click();
    const pal = page.locator(".ui-pal-pop .ui-pal");
    await expect(pal).toBeVisible();
    const grid = await pal.locator(".ui-pal-grid .ui-sw").evaluateAll((s) => s.map((x) => x.getAttribute("data-c")));
    if (grid.indexOf(v) < 0) found = { id, v, grid };
    else { await page.keyboard.press("Escape"); await expect(pal).toHaveCount(0); }
  }
  expect(found, "a TradingView colour off the swatches").not.toBeNull();
  const pal = page.locator(".ui-pal-pop .ui-pal"), first = pal.locator(".ui-sw").first();
  await expect(first).toHaveAttribute("data-c", found.v);
  await expect(first).toHaveClass(/is-on/);
  await expect(first).toBeFocused();
  await expect(pal.locator(".ui-sw.is-on")).toHaveCount(1);
  await page.keyboard.press("ArrowRight");
  expect(await R(page, () => document.activeElement.getAttribute("data-c"))).toBe(found.grid[0]);
  await page.keyboard.press("ArrowRight");
  expect(await R(page, () => document.activeElement.getAttribute("data-c"))).toBe(found.grid[1]);
  await page.keyboard.press("ArrowLeft"); await page.keyboard.press("ArrowUp");
  await expect(first).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pal).toHaveCount(0);
  await expect(page.locator("#tvDlg")).toBeVisible();   // Escape closed the palette only
  await page.keyboard.press("Escape");
  await expect(page.locator("#tvDlg")).toBeHidden();
});

/* ==========================================================================
   Release guards (0.9.0): what the whole redesign promises, checked after a full practice loop.
   ========================================================================== */
// Collects page errors and console errors from the moment it is called.
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push("pageerror: " + String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push("console: " + m.text()); });
  return errors;
}
// The practice loop as a user runs it: place from the quick order, step, close from the row, open the journal entry.
async function practiceLoop(page) {
  await page.click("#qBuy");
  for (let i = 0; i < 3; i++) await page.click("#next1");
  await expect(page.locator('#positions tr[data-id] button[data-a="close"]')).toHaveCount(1);
  await page.locator('#positions tr[data-id] button[data-a="close"]').click();
  await page.click("#next1");
  await dockBtn(page, "journal").click();
  await expect(page.locator("#tradelog tr.jrow")).toHaveCount(1);
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tradeDlg")).toBeVisible();
  await page.click("#tdClose");
  await expect(page.locator("#tradeDlg")).toBeHidden();
}
// Every button and link with no name: no text, no aria-label, no resolvable aria-labelledby, no title.
const UNNAMED = () => [...document.querySelectorAll("button, a")].filter((n) => {
  const by = (n.getAttribute("aria-labelledby") || "").split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)).filter(Boolean)
    .map((e) => e.textContent.trim()).join("");
  return !((n.getAttribute("aria-label") || "").trim() || by || n.textContent.trim() || (n.getAttribute("title") || "").trim() || n.getAttribute("data-tip"));
}).map((n) => n.outerHTML.slice(0, 120));
const LOOSE_NATIVE = (sel) => [...document.querySelectorAll(sel)]
  .filter((n) => !n.classList.contains("ui-native") || n.getBoundingClientRect().width > 1)
  .map((n) => n.id || n.outerHTML.slice(0, 60));

test("release: after a full practice loop no browser control is on show on the three pages, nothing logs an error, every button and link has a name", async ({ page }) => {
  const errors = watchErrors(page);
  await open(page);
  await practiceLoop(page);
  for (const path of [null, "/app/sessions/", "/app/analytics/"]) {
    if (path) { await page.goto(path); await page.waitForLoadState("load"); await page.waitForTimeout(300); }
    expect(await R(page, LOOSE_NATIVE, NATIVE), path || "/app/").toEqual([]);
    expect(await R(page, UNNAMED), path || "/app/").toEqual([]);
  }
  expect(errors).toEqual([]);
});

for (const vp of [{ width: 800, height: 900 }, { width: 390, height: 844 }]) {
  test("release: nothing spills sideways at " + vp.width + " wide, on any page, in either theme", async ({ page }) => {
    await page.setViewportSize(vp);
    for (const path of PAGES) {
      await open(page, path);
      for (const theme of ["dark", "light"]) {
        await R(page, (t) => document.documentElement.setAttribute("data-theme", t), theme);
        expect(await R(page, () => document.documentElement.scrollWidth - window.innerWidth), (path || "/app/") + " " + theme).toBeLessThanOrEqual(0);
        expect(await R(page, () => document.body.scrollWidth - window.innerWidth), (path || "/app/") + " " + theme).toBeLessThanOrEqual(0);
        // and no bar spills inside itself (a bar with a scroll of its own is not caught by the page's width)
        expect(await R(page, () => [...document.querySelectorAll(".topbar, .rangebar, #replaybar, .panel, .pagemain")]
          .filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className + " " + n.scrollWidth + ">" + n.clientWidth)), (path || "/app/") + " " + theme + " bars").toEqual([]);
      }
    }
  });
}

test("release: every text colour token meets 4.5:1 on every surface it sits on, in both themes", async ({ page }) => {
  await open(page);
  for (const theme of ["dark", "light"]) {
    await R(page, (t) => document.documentElement.setAttribute("data-theme", t), theme);
    const low = await R(page, () => {
      const probe = document.createElement("i");
      document.body.appendChild(probe);
      const rgb = (name) => {
        probe.style.color = "var(" + name + ")";
        return getComputedStyle(probe).color.match(/[\d.]+/g).slice(0, 3).map(Number);
      };
      const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const ratio = (a, b) => { const x = lum(rgb(a)), y = lum(rgb(b)); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
      const out = [];
      for (const t of ["--t1", "--t2", "--t3", "--am", "--up", "--dn", "--bl"]) {
        for (const s of ["--c0", "--c1", "--c2", "--pop"]) {
          const r = ratio(t, s);
          if (r < 4.5) out.push(t + " on " + s + ": " + r.toFixed(2));
        }
      }
      // --c3 is a hovered row or a pressed segment: the text on it is --t1 or --t2 (a muted --t3 hint goes --t2 there)
      for (const t of ["--t1", "--t2"]) { const r = ratio(t, "--c3"); if (r < 4.5) out.push(t + " on --c3: " + r.toFixed(2)); }
      // amber as a fill and its lift: the ink on both, and the lift as text (a link under the pointer, the strong magnet)
      for (const [t, s] of [["--am-ink", "--am"], ["--am-ink", "--am-lift"], ["--am-lift", "--c0"], ["--am-lift", "--c1"]]) {
        const r = ratio(t, s);
        if (r < 4.5) out.push(t + " on " + s + ": " + r.toFixed(2));
      }
      probe.remove();
      return out;
    });
    expect(low, theme).toEqual([]);
  }
});

/* ---- corrections from the reviews ---------------------------------------------------- */
test("an open position's go-to button says where it goes: to where the position closes", async ({ page }) => {
  await open(page);
  await page.click("#qBuy");
  await page.click("#next1");
  const go = page.locator('#positions tr[data-id] button[data-a="goto"]');
  await expect(go).toHaveCount(1);
  await expect(go).toHaveAttribute("aria-label", "Go to where this position closes");
  await expect(go.locator("svg.ic")).toHaveCount(1);
});

test("a prop account with no profit target shows none and no bar under it", async ({ page }) => {
  await page.goto("/app/sessions/");
  await R(page, () => localStorage.clear());
  await page.reload();
  await page.fill("#newName", "No target");
  await page.fill("#newStart", "2025-03-03");
  await page.check("#newProp");
  await page.fill("#propDaily", "2");
  await page.fill("#propMax", "8");
  await page.fill("#propTarget", "0");
  await page.click("#createBtn");
  await page.locator("article.sess", { has: page.locator(".sname", { hasText: "No target" }) }).locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await panel(page, "account");
  await expect(page.locator("#propTargetAt")).toHaveText("none");
  await expect(page.locator("#propTargetBar")).toBeHidden();
  await expect(page.locator("#propDailyBar")).toBeVisible();
  await expect(page.locator("#propMaxBar")).toBeVisible();
});

test("the prop bars are wired the right way round: one closed loss fills the daily bar four times as far as the max-loss bar", async ({ page }) => {
  await page.goto("/app/sessions/");
  await R(page, () => localStorage.clear());
  await page.reload();
  await page.fill("#newName", "Wiring");
  await page.fill("#newStart", "2025-03-03");
  await page.check("#newProp");
  await page.fill("#propDaily", "2");   // $2,000 of room today
  await page.fill("#propMax", "8");     // $8,000 of room overall
  await page.fill("#propTarget", "10");
  await page.click("#createBtn");
  await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Wiring" }) }).locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await panel(page, "account");
  // A loss of a known size: 10 lots, closed on the next bar, the stop far away.
  const id = await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    return r.place({ dir: "short", type: "market", entry: p, sl: p + 0.05, targets: [], lots: 10 });
  });
  await page.click("#next1");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await page.click("#next1");
  await expect.poll(() => R(page, () => window.__replay.session.journal.length)).toBe(1);
  const cash = await R(page, () => window.__replay.session.journal[0].cash);
  const loss = -cash;
  expect(loss).toBeGreaterThan(0);
  const now = (id) => R(page, (i) => +document.getElementById(i).getAttribute("aria-valuenow"), id);
  const pct = (room) => Math.round(Math.min(1, loss / room) * 1000) / 10;
  expect(await now("propDailyBar")).toBeCloseTo(pct(2000), 1);
  expect(await now("propMaxBar")).toBeCloseTo(pct(8000), 1);
  expect(await now("propTargetBar")).toBe(0);   // balance went the other way
});

test("the symbol search shows where the typing goes: an amber edge under its field while the field has the focus", async ({ page }) => {
  await open(page);
  await page.click("#symbolBtn");
  await expect(page.locator("#symbolSearch")).toBeFocused();
  const edge = () => R(page, () => getComputedStyle(document.querySelector("#symbolDlg > header")).borderBottomColor);
  expect(await edge()).toBe(await token(page, "--am"));
  await page.locator("#symbolDlg .dlg-x").focus();
  expect(await edge()).toBe(await token(page, "--ln"));
  await page.keyboard.press("Escape");
});

test("the layout tiles' names hold their captions", async ({ page }) => {
  await open(page);
  await page.click("#layoutBtn");
  const tiles = page.locator(".ui-pop #layoutPop [data-layout]");
  expect(await tiles.evaluateAll((t) => t.map((b) => b.getAttribute("aria-label")))).toEqual(["Single: 1 chart", "Split: 2 charts", "Grid: 4 charts"]);
  await expect(page.getByRole("button", { name: "Grid: 4 charts" })).toHaveCount(1);
  await page.keyboard.press("Escape");
});

test("a journal row's cut cells carry their full text as a title", async ({ page }) => {
  await open(page);
  await bookTrade(page);
  await dockBtn(page, "journal").click();
  const cells = await R(page, () => { const tr = document.querySelector("#tradelog tr.jrow"); return [tr.cells[1], tr.cells[tr.cells.length - 1]].map((c) => ({ text: c.textContent, title: c.getAttribute("title") })); });
  for (const c of cells) { expect(c.text.length).toBeGreaterThan(0); expect(c.title).toBe(c.text); }
});

for (const lay of [{ w: 1280, h: 800, n: 1 }, { w: 1440, h: 900, n: 1 }, { w: 1280, h: 800, n: 1, fav: true }, { w: 1440, h: 900, n: 1, fav: true },
  { w: 1440, h: 900, n: 2 }, { w: 1280, h: 800, n: 2 }, { w: 1440, h: 900, n: 4 }, { w: 1280, h: 800, n: 4 }]) {
  test("the drawing bar covers neither the legend line nor the quick order: " + lay.w + " wide, " + lay.n + " chart(s)" + (lay.fav ? ", favourites on" : ""), async ({ page }) => {
    await page.setViewportSize({ width: lay.w, height: lay.h });
    await open(page);
    if (lay.n > 1) await layoutN(page, lay.n);
    if (lay.fav) {   // the favourites strip on: the legend and the quick order move down under it
      await page.locator('.rail button[data-flyout="lines"]').click();
      await page.locator('#flyout button[data-star="segment"]').click();
      await page.keyboard.press("Escape");
      await expect(page.locator("#favbar")).toBeVisible();
    }
    await arm(page, "rectBox");
    const box = await page.locator("#panes .pane.active > div:first-child").boundingBox();
    for (const [fx, fy] of [[0.45, 0.5], [0.6, 0.7]]) { await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy); await page.waitForTimeout(150); }
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);   // on its top edge
    await expect(page.locator(".drawbar")).toBeVisible();
    const g = await R(page, () => {
      const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom }; };
      const bar = document.querySelector(".drawbar"), host = bar.parentNode;
      return { bar: r(bar), legend: r(host.querySelector(".chartlegend")), qt: r(document.getElementById("quicktrade")), host: r(host) };
    });
    expect(meets(g.bar, g.legend), "legend").toBe(false);
    expect(meets(g.bar, g.qt), "quick order").toBe(false);
    expect(inside(g.bar, g.host), "inside its chart").toBe(true);
  });
}

/* ==========================================================================
   The final review's findings — the kit (A1–A12).
   ========================================================================== */
// The accessibility tree as the browser exposes it: the node's computed name and description.
async function axOf(page, sel) {
  const cdp = await page.context().newCDPSession(page);
  const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
  const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: sel });
  const r = await cdp.send("Accessibility.getPartialAXTree", { nodeId, fetchRelatives: false });
  await cdp.detach();
  const n = r.nodes[0];
  return { name: (n.name && n.name.value) || "", desc: (n.description && n.description.value) || "" };
}
// A page with the kit and a scratch box to put controls in.
async function scratch(page, html) {
  await open(page, "/app/sessions/");
  await R(page, (h) => { const w = document.createElement("div"); w.id = "scratch"; w.innerHTML = h; document.body.prepend(w); }, html);
  await page.waitForTimeout(50);   // the kit enhances what arrives on its observer
}

test("a control keeps its accessible name and description while the kit holds its title as a tooltip: at rest, hovered and focused from the keyboard", async ({ page }) => {
  await open(page);
  await R(page, () => {   // an icon button named by its title alone
    const b = document.createElement("button");
    b.id = "axTitleOnly"; b.title = "Only a title"; b.style.cssText = "position:fixed;left:300px;top:300px;width:24px;height:24px;z-index:99";
    document.body.appendChild(b);
  });
  for (const sel of ["#next1", '.ui-select[data-for="riskBase"]', "#axTitleOnly"]) {
    const rest = await axOf(page, sel);
    expect(rest.name + rest.desc, sel + " at rest").not.toBe("");
    await page.hover(sel);
    expect(await R(page, (s) => document.querySelector(s).hasAttribute("data-tip-held"), sel), sel + " held").toBe(true);
    expect(await axOf(page, sel), sel + " hovered").toEqual(rest);
    await page.mouse.move(700, 450);
    expect(await axOf(page, sel), sel + " after the pointer left").toEqual(rest);
    await page.keyboard.press("Shift");
    await R(page, (s) => document.querySelector(s).focus(), sel);
    expect(await R(page, (s) => document.querySelector(s).matches(":focus-visible") && document.querySelector(s).hasAttribute("data-tip-held"), sel), sel + " focused and held").toBe(true);
    expect(await axOf(page, sel), sel + " focused").toEqual(rest);
    await R(page, () => document.activeElement.blur());
  }
  expect(await axOf(page, "#next1")).toEqual({ name: "Next bar", desc: "Reveal the next bar (N or →)" });
  expect((await axOf(page, "#axTitleOnly")).name).toBe("Only a title");
});

test("a form's reset repaints its dropdown, date and colour buttons", async ({ page }) => {
  await scratch(page, '<form><select id="zs" aria-label="zs"><option>a</option><option>b</option></select>' +
    '<input type="date" id="zd" value="2025-01-02" aria-label="zd"><input type="color" id="zc" value="#3fc088" aria-label="zc"></form>');
  const btns = () => R(page, () => ["zs", "zd", "zc"].map((id) => document.getElementById(id)._ui.button.getAttribute("aria-label")));
  const before = await btns();
  await R(page, () => { document.getElementById("zs").value = "b"; document.getElementById("zd").value = "2025-02-03"; document.getElementById("zc").value = "#ffffff"; });
  expect(await btns()).not.toEqual(before);
  await R(page, () => document.querySelector("#scratch form").reset());
  await expect.poll(btns).toEqual(before);
});

test("a list whose chosen option is disabled puts the focus on the next enabled row, and the keys work from there", async ({ page }) => {
  await scratch(page, '<select id="zs" aria-label="zs"><option disabled selected>a</option><option>b</option><option>c</option></select>');
  await page.locator('.ui-select[data-for="zs"]').click();
  await expect(page.locator(".ui-pop [role=option]:focus")).toHaveText("b");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".ui-pop [role=option]:focus")).toHaveText("c");
});

test("picking the day or the colour a control already holds fires no input and no change; another one fires each once", async ({ page }) => {
  await scratch(page, '<input type="date" id="zd" value="2025-01-15" aria-label="zd"><input type="color" id="zc" value="#3fc088" aria-label="zc">');
  await R(page, () => { window.__ev = []; for (const id of ["zd", "zc"]) for (const t of ["input", "change"]) document.getElementById(id).addEventListener(t, () => window.__ev.push(id + " " + t)); });
  await page.locator('.ui-date[data-for="zd"]').click();
  await page.locator('.ui-day[data-iso="2025-01-15"]').click();
  await page.locator('.ui-color[data-for="zc"]').click();
  await page.locator('.ui-pal-grid .ui-sw[data-c="#3fc088"]').click();
  await page.locator('.ui-color[data-for="zc"]').click();
  await page.locator(".ui-hex").fill("3FC088");
  await page.locator(".ui-hex").press("Enter");
  expect(await R(page, () => window.__ev)).toEqual([]);
  await page.locator('.ui-date[data-for="zd"]').click();
  await page.locator('.ui-day[data-iso="2025-01-16"]').click();
  await page.locator('.ui-color[data-for="zc"]').click();
  await page.locator('.ui-pal-grid .ui-sw[data-c="#74aceb"]').click();
  expect(await R(page, () => window.__ev)).toEqual(["zd input", "zd change", "zc input", "zc change"]);
});

test("a popover whose control leaves the page closes, and nothing fires on the control that is gone", async ({ page }) => {
  const errors = watchErrors(page);
  await scratch(page, '<select id="zs" aria-label="zs"><option>a</option><option>b</option></select>');
  await R(page, () => { window.__ch = 0; document.getElementById("zs").addEventListener("change", () => window.__ch++); });
  await page.locator('.ui-select[data-for="zs"]').click();
  await expect(page.locator(".ui-pop")).toHaveCount(1);
  await R(page, () => document.getElementById("scratch").remove());
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await page.keyboard.press("Enter");
  expect(await R(page, () => window.__ch)).toBe(0);
  expect(errors).toEqual([]);
});

test("an open list closes when its select's options are rebuilt; opened again it shows the new ones", async ({ page }) => {
  await scratch(page, '<select id="zs" aria-label="zs"><option>a</option><option>b</option></select>');
  await page.locator('.ui-select[data-for="zs"]').click();
  await expect(page.locator(".ui-pop [role=option]")).toHaveText(["a", "b"]);
  await R(page, () => { document.getElementById("zs").innerHTML = "<option>x</option><option>y</option><option>z</option>"; });
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await expect(page.locator('.ui-select[data-for="zs"]')).toBeFocused();
  await page.locator('.ui-select[data-for="zs"]').click();
  await expect(page.locator(".ui-pop [role=option]")).toHaveText(["x", "y", "z"]);
  await page.keyboard.press("Escape");
  // a value set by code while the list is open leaves it open
  await page.locator('.ui-select[data-for="zs"]').click();
  await R(page, () => { document.getElementById("zs").value = "y"; });
  await page.waitForTimeout(50);
  await expect(page.locator(".ui-pop")).toHaveCount(1);
});

test("a question asked over an open dropdown closes the dropdown: one Escape answers it", async ({ page }) => {
  await open(page);
  await page.locator('.ui-select[data-for="riskBase"]').click();
  await expect(page.locator(".ui-pop")).toHaveCount(1);
  const yes = R(page, () => window.UI.confirm({ title: "Sure?" }));
  await expect(page.locator("dialog.ui-ask[open]")).toBeVisible();
  await expect(page.locator(".ui-pop")).toHaveCount(0);
  await page.keyboard.press("Escape");
  expect(await yes).toBe(false);
});

test("an option's label attribute is what the button and the list show", async ({ page }) => {
  await scratch(page, '<select id="zs" aria-label="zs"><option value="1" label="Short">A much longer text</option><option value="2">Two</option></select>' +
    '<select id="zg" aria-label="zg" data-ui="seg"><option value="a" label="A">Alpha</option><option value="b">Beta</option></select>');
  await expect(page.locator('.ui-select[data-for="zs"] .ui-label')).toHaveText("Short");
  await page.locator('.ui-select[data-for="zs"]').click();
  await expect(page.locator(".ui-pop [role=option]")).toHaveText(["Short", "Two"]);
  await page.keyboard.press("Escape");
  await expect(page.locator('.ui-seg[data-for="zg"] button')).toHaveText(["A", "Beta"]);
});

test("the date button follows hidden and the value attribute; the colour button drops a title its input lost", async ({ page }) => {
  await scratch(page, '<input type="date" id="zd" value="2025-01-02" aria-label="zd"><input type="color" id="zc" value="#3fc088" aria-label="zc" title="Line colour">');
  const date = page.locator('.ui-date[data-for="zd"]'), col = page.locator('.ui-color[data-for="zc"]');
  await expect(date).toBeVisible();
  await R(page, () => { document.getElementById("zd").hidden = true; });
  await expect(date).toBeHidden();
  await R(page, () => { document.getElementById("zd").hidden = false; document.getElementById("zd").setAttribute("value", "2025-03-04"); });
  await expect(date).toBeVisible();
  await expect(date).toHaveAttribute("aria-label", "zd: Tue 4 Mar 2025");
  await expect(col).toHaveAttribute("title", "Line colour");
  await R(page, () => document.getElementById("zc").removeAttribute("title"));
  await expect.poll(() => col.evaluate((b) => b.getAttribute("title") || b.getAttribute("data-tip"))).toBeNull();
});

test("the chosen day and the current swatch say so beyond their colour; Home and End go to the week's ends, inside the data", async ({ page }) => {
  await scratch(page, '<input type="date" id="zd" value="2025-01-15" min="2025-01-02" max="2025-02-20" aria-label="zd"><input type="color" id="zc" value="#3fc088" aria-label="zc">');
  await page.locator('.ui-date[data-for="zd"]').click();
  await expect(page.locator('.ui-day[aria-pressed="true"]')).toHaveCount(1);
  await expect(page.locator('.ui-day[aria-pressed="true"]')).toHaveAttribute("data-iso", "2025-01-15");
  const at = () => R(page, () => document.activeElement.getAttribute("data-iso"));
  expect(await at()).toBe("2025-01-15");       // a Wednesday
  await page.keyboard.press("Home");
  expect(await at()).toBe("2025-01-13");
  await page.keyboard.press("End");
  expect(await at()).toBe("2025-01-19");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");        // the week of the 5th: Monday the 30th of December is outside the data
  await page.keyboard.press("Home");
  expect(await at()).toBe("2025-01-02");
  await page.keyboard.press("Escape");
  await page.locator('.ui-color[data-for="zc"]').click();
  await expect(page.locator('.ui-pal-grid .ui-sw[data-c="#3fc088"]')).toHaveAttribute("aria-label", "#3fc088, current");
  await expect(page.locator('.ui-pal-grid .ui-sw[data-c="#74aceb"]')).toHaveAttribute("aria-label", "#74aceb");
  await page.keyboard.press("Escape");
});

test("a date with no value and no bounds opens on the month of today where the user is, not in UTC", async ({ browser }) => {
  const ctx = await browser.newContext({ timezoneId: "Pacific/Kiritimati" });   // UTC+14
  const page = await ctx.newPage();
  await page.goto("/app/sessions/");
  await page.clock.setFixedTime(new Date("2025-06-30T12:00:00Z"));   // already the 1st of July in Kiritimati
  await R(page, () => { const i = document.createElement("input"); i.type = "date"; i.id = "zd"; i.setAttribute("aria-label", "zd"); document.body.prepend(i); });
  await page.locator('.ui-date[data-for="zd"]').click();
  await expect(page.locator(".ui-cal-title")).toHaveText("July 2025");
  await ctx.close();
});

test("text on a hovered row's --c3 meets 4.5:1 in both themes: a list hint, a day outside the month, an indicator's parameter, the current tool", async ({ page }) => {
  await open(page);
  for (const theme of ["dark", "light"]) {
    await R(page, (t) => document.documentElement.setAttribute("data-theme", t), theme);
    const ratioOf = (sel) => R(page, (q) => {
      const parse = (c) => c.match(/[\d.]+/g).map(Number);
      const lum = (c) => { const f = (v) => { v /= 255; return v <= .03928 ? v / 12.92 : Math.pow((v + .055) / 1.055, 2.4); }; return .2126 * f(c[0]) + .7152 * f(c[1]) + .0722 * f(c[2]); };
      const n = document.querySelector(q);
      let bg = null;
      for (let e = n; e && !bg; e = e.parentElement) { const c = parse(getComputedStyle(e).backgroundColor); if (c.length < 4 || c[3] === 1) bg = c; }
      const a = lum(parse(getComputedStyle(n).color)), b = lum(bg);
      return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    }, sel);
    // a list row with a hint
    await R(page, () => window.UI.menu(document.getElementById("keysBtn"), [{ label: "Row", hint: "a hint" }, { label: "Other" }]));
    await page.locator(".ui-pop .ui-item", { hasText: "Row" }).hover();
    await page.waitForTimeout(250);
    expect(await ratioOf(".ui-pop .ui-item .ui-hint"), theme + " hint").toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");
    // a day of the next month in the calendar
    await page.locator('.ui-date[data-for="start"]').click();
    const out = page.locator(".ui-day.is-out:not(:disabled)").first();
    if (await out.count()) {
      await out.hover();
      await page.waitForTimeout(250);
      expect(await R(page, () => { const n = document.querySelector(".ui-day.is-out:hover"); return !!n; }), theme + " hovered day").toBe(true);
      expect(await ratioOf(".ui-day.is-out:hover"), theme + " day outside the month").toBeGreaterThanOrEqual(4.5);
    }
    await page.keyboard.press("Escape");
    // an indicator row with a parameter
    await page.click("#indBtn");
    const row = page.locator(".ui-ind .irow:not(.is-off)", { has: page.locator(".irow-param") }).first();
    await row.hover();
    await page.waitForTimeout(250);
    expect(await R(page, () => !!document.querySelector(".ui-ind .irow:hover .irow-param")), theme + " hovered row").toBe(true);
    expect(await ratioOf(".ui-ind .irow:hover .irow-param"), theme + " indicator parameter").toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");
    // the tool in use, hovered in its flyout
    await page.click('.rail button[data-flyout="lines"]');
    await page.locator('#flyout button[data-pick][aria-current="true"]').first().hover();
    await page.waitForTimeout(250);
    expect(await ratioOf('#flyout button[data-pick][aria-current="true"]'), theme + " current tool").toBeGreaterThanOrEqual(4.5);
    await page.keyboard.press("Escape");
  }
});

/* ==========================================================================
   The final review's findings — the workspace (B1–B5).
   ========================================================================== */
for (const clk of ["m5", "m1"]) {
  test("the range bar stays inside the chart column from 901 to 1279 wide, panel open or closed, on the " + clk.toUpperCase() + " clock; the ticket's risk / reward card takes its own presses", async ({ page }) => {
    await page.setViewportSize({ width: 1279, height: 700 });
    await open(page, "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=" + clk);
    await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
    for (const panelOpen of [true, false]) {
      if (panelOpen !== await R(page, () => !document.querySelector(".appmain").classList.contains("panel-closed"))) await dockBtn(page, "order").click();
      for (const width of [901, 960, 1100, 1200, 1279]) {
        await page.setViewportSize({ width, height: 700 });
        await page.waitForTimeout(150);
        const where = width + (panelOpen ? " panel open" : " panel closed");
        const g = await R(page, () => {
          const bar = document.getElementById("rangebar"), col = document.querySelector(".chartwrap").getBoundingClientRect();
          const panel = document.querySelector("aside.panel"), pr = panel.getBoundingClientRect(), shown = pr.width > 0;
          const bad = [];
          bar.querySelectorAll("*").forEach((n) => {
            if (n.closest(".ui-native")) return;   // the value holders: 1px, clipped, out of sight
            const r = n.getBoundingClientRect();
            if (!r.width || !r.height) return;
            const name = n.id || n.getAttribute("data-for") || n.className || n.tagName;
            if (r.left < col.left - 0.5 || r.right > col.right + 0.5) bad.push(name + " outside the column");
            if (shown && r.right > pr.left && r.left < pr.right && r.bottom > pr.top && r.top < pr.bottom) bad.push(name + " over the panel");
          });
          // presses across the panel at the range bar's height land in the panel
          const br = bar.getBoundingClientRect(), stray = [];
          if (shown) for (let y = br.top + 3; y < br.bottom; y += 6) for (let x = pr.left + 4; x < pr.right; x += 30) {
            const hit = document.elementFromPoint(x, y);
            if (hit && !hit.closest(".panel")) stray.push(Math.round(x) + "," + Math.round(y) + " " + (hit.id || hit.className));
          }
          return { bad, stray: stray.slice(0, 5), shown };
        });
        expect(g.shown, where).toBe(panelOpen);
        expect(g.bad, where).toEqual([]);
        expect(g.stray, where).toEqual([]);
        if (panelOpen) {
          await page.locator("#sizing").scrollIntoViewIfNeeded();
          const card = await R(page, () => {
            const r = document.getElementById("sizing").getBoundingClientRect(), out = [];
            for (const [fx, fy] of [[0.05, 0.2], [0.5, 0.5], [0.95, 0.8], [0.05, 0.8], [0.95, 0.2]]) {
              const hit = document.elementFromPoint(r.left + r.width * fx, r.top + r.height * fy);
              out.push(!!hit && !!hit.closest(".panel"));
            }
            return out;
          });
          expect(card, where + " risk / reward card").toEqual([true, true, true, true, true]);
        }
      }
    }
  });

  test("the toolbar never overflows its row nor reaches the panel at 1280 and up, whatever the session's name, on the " + clk.toUpperCase() + " clock", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await open(page, "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=" + clk);
    await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
    for (const name of ["Alpha", "London week 12", "EURUSD London open drills", "A session name long enough to run past every width we test it at"]) {
      await R(page, (n) => { const a = document.getElementById("sessLink"); a.textContent = n; a.title = "Sessions: " + n; }, name);
      for (const width of [1280, 1400, 1440, 1600]) {
        await page.setViewportSize({ width, height: 800 });
        await page.waitForTimeout(100);
        const where = name.length + " characters at " + width;
        const g = await R(page, () => {
          const bar = document.querySelector(".topbar"), b = bar.getBoundingClientRect(), p = document.querySelector("aside.panel").getBoundingClientRect();
          const kids = [...bar.children].filter((e) => e.offsetWidth > 0 && getComputedStyle(e).position !== "absolute");
          const link = document.getElementById("sessLink");
          return { over: bar.scrollWidth - bar.clientWidth, rows: Math.round(b.height / parseFloat(getComputedStyle(bar).minHeight)),
            outside: kids.filter((e) => { const r = e.getBoundingClientRect(); return r.right > b.right + 0.5 || r.right > p.left + 0.5; }).map((e) => e.id || e.className),
            keys: document.getElementById("keysBtn").getBoundingClientRect().right, panel: p.left,
            cut: link.scrollWidth > link.clientWidth, ellipsis: getComputedStyle(link).textOverflow };
        });
        expect(g.over, where).toBeLessThanOrEqual(0);
        expect(g.rows, where).toBe(1);
        expect(g.outside, where).toEqual([]);
        expect(g.keys, where).toBeLessThanOrEqual(g.panel + 0.5);
        if (g.cut) expect(g.ellipsis, where).toBe("ellipsis");
      }
      // the full name stays the link's text (its accessible name) and its tooltip
      await expect(page.locator("#sessLink")).toHaveText(name);
      expect(await tipOf(page.locator("#sessLink"))).toBe("Sessions: " + name);
    }
  });
}

test("Space on a focused button presses that button only; on the page it still steps through the watchlist", async ({ page }) => {
  await open(page);
  // two symbols in the watchlist, EURUSD charted: a stray shortcut would chart GBPUSD
  await R(page, () => window.__replay.chartSymbol("GBPUSD"));
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await R(page, () => window.__replay.chartSymbol("EURUSD"));
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("EURUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#watch li")).toHaveCount(2);
  const state = await clockOf(page);
  const space = async (sel) => { await page.locator(sel).first().focus(); await page.keyboard.press("Space"); await page.waitForTimeout(150); };

  await space("#symbolBtn");
  await expect(page.locator("#symbolDlg")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#symbolDlg")).toBeHidden();
  expect(await clockOf(page), "symbol button").toEqual(state);

  await space('.pview[data-panel="order"] .pclose');
  await expect(page.locator(".appmain")).toHaveClass(/panel-closed/);
  expect(await clockOf(page), "panel close").toEqual(state);
  await dockBtn(page, "order").click();

  await space("#posToggle");
  await expect(page.locator("#posToggle")).toHaveAttribute("aria-expanded", "false");
  await space("#posToggle");
  await expect(page.locator("#posToggle")).toHaveAttribute("aria-expanded", "true");
  expect(await clockOf(page), "positions fold").toEqual(state);

  await space('#watch li[data-sym="EURUSD"] .wsym');   // the charted chip: a click charts what is charted
  await page.waitForTimeout(300);
  expect(await clockOf(page), "watchlist chip").toEqual(state);

  await space('.ptabs [role=tab][data-tab="pending"]');
  await expect(page.locator('.ptabs [role=tab][data-tab="pending"]')).toHaveAttribute("aria-selected", "true");
  await page.locator('.ptabs [role=tab][data-tab="open"]').click();
  expect(await clockOf(page), "positions tab").toEqual(state);

  await space("#replaybar .rb-grip");
  expect(await clockOf(page), "replay bar grip").toEqual(state);

  await R(page, () => { window.__plays = 0; document.getElementById("play").addEventListener("click", () => window.__plays++); });
  await space("#play");
  expect(await R(page, () => window.__plays), "one press of play").toBe(1);
  await expect(page.locator("#play .visually-hidden")).toHaveText("Pause");
  await page.locator("#play").click();
  await expect(page.locator("#play .visually-hidden")).toHaveText("Auto");
  expect((await clockOf(page)).sym, "play").toBe("EURUSD");

  // with the focus on the page itself, Space is still the watchlist's next symbol
  await R(page, () => document.activeElement.blur());
  await page.keyboard.press("Space");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("GBPUSD");
});

test("Space after a mouse click on a button runs the shortcut and never presses the button again", async ({ page }) => {
  await open(page);
  await R(page, () => window.__replay.chartSymbol("GBPUSD"));
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  // a mouse click steps once and leaves the focus on the button; Space must not step again
  await page.locator("#next1").click();
  const after = await R(page, () => window.__replay.S.cursor);
  expect(await R(page, () => document.activeElement.id)).toBe("next1");
  await page.keyboard.press("Space");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("EURUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.cursor), "Space did not press Next again").toBe(after);
  // the order button: one click places one order, Space afterwards places none
  await page.locator("#enter").click();
  await page.waitForTimeout(300);
  const placed = await R(page, () => window.__replay.session.book.orders.length);
  expect(placed).toBeGreaterThan(0);
  await page.keyboard.press("Space");
  await page.waitForTimeout(600);
  expect(await R(page, () => window.__replay.session.book.orders.length), "no second order").toBe(placed);
  // reached with Tab instead, the same button is pressed by Space
  await page.locator("#next1").click();
  const c = await R(page, () => window.__replay.S.cursor);
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Tab");
  expect(await R(page, () => document.activeElement.id)).toBe("next1");
  await page.keyboard.press("Space");
  await expect.poll(() => R(page, () => window.__replay.S.cursor)).toBe(c + 1);
});

for (const vp of [{ width: 800, height: 900 }, { width: 390, height: 844 }]) {
  test("at " + vp.width + " wide the toolbar's timeframe dropdown shows the timeframe in use, whole", async ({ page }) => {
    await page.setViewportSize(vp);
    await open(page);
    const tf = page.locator('.topbar .ui-select[data-for="tf"]');
    const g = async () => tf.evaluate((b) => { const l = b.querySelector(".ui-label"), s = document.getElementById("tf");
      return { w: l.offsetWidth, cut: l.scrollWidth > l.clientWidth + 1, text: l.textContent, want: s.options[s.selectedIndex].label, inside: b.getBoundingClientRect().right <= innerWidth }; });
    let v = await g();
    expect(v.w).toBeGreaterThan(0);
    expect(v.cut).toBe(false);
    expect(v.text).toBe(v.want);
    expect(v.inside).toBe(true);
    await page.selectOption("#tf", "1h");
    v = await g();
    expect(v.text).toBe(v.want);
    expect(v.w).toBeGreaterThan(0);
  });
}

test("the symbol search closes on a primary press on the backdrop only: not on a right press, nor on a press that starts inside", async ({ page }) => {
  await open(page);
  const dlg = page.locator("#symbolDlg"), p = await backdrop(page);
  await page.click("#symbolBtn");
  await expect(dlg).toBeVisible();
  await page.mouse.click(p.x, p.y, { button: "right" });
  await expect(dlg, "right press").toBeVisible();
  const head = await dlg.locator(":scope > header").boundingBox();
  await page.mouse.move(head.x + 4, head.y + 4);
  await page.mouse.down();
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.mouse.up();
  await expect(dlg, "drag out").toBeVisible();
  await page.mouse.click(p.x, p.y);
  await expect(dlg, "backdrop").toBeHidden();
});

/* ---- small items from the sweep's review ---------------------------------------------- */
test("a journal row focused from the keyboard has the hovered row's tint as well as its outline", async ({ page }) => {
  await open(page);
  await bookTrade(page);
  await dockBtn(page, "journal").click();
  const row = page.locator("#tradelog tr.jrow").first();
  await row.hover();
  await page.waitForTimeout(200);
  const hovered = await row.evaluate((n) => getComputedStyle(n).backgroundColor);
  await page.mouse.move(700, 400);
  await page.keyboard.press("Shift");
  await row.evaluate((n) => n.focus());
  expect(await row.evaluate((n) => n.matches(":focus-visible"))).toBe(true);
  await page.waitForTimeout(200);
  expect(await row.evaluate((n) => getComputedStyle(n).backgroundColor)).toBe(hovered);
  expect(hovered).toBe(await token(page, "--c2"));
});

test("the drawing bar is placed again when the favourites strip comes and goes and when the layout changes", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page);
  await arm(page, "rectBox");
  const box = await page.locator("#panes .pane.active > div:first-child").boundingBox();
  for (const [fx, fy] of [[0.45, 0.5], [0.6, 0.7]]) { await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy); await page.waitForTimeout(150); }
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);   // on its top edge
  await expect(page.locator(".drawbar")).toBeVisible();
  const geo = () => R(page, () => {
    const r = (e) => { const b = e.getBoundingClientRect(); return { x: b.left, y: b.top, r: b.right, b: b.bottom }; };
    const bar = document.querySelector(".drawbar"), host = bar.parentNode, fav = document.getElementById("favbar");
    return { bar: r(bar), legend: r(host.querySelector(".chartlegend")), fav: fav.hidden ? null : r(fav), host: r(host), pane: r(host.closest(".pane") || host) };
  });
  for (const on of [true, false]) {   // the strip on, then off again
    await page.locator('.rail button[data-flyout="lines"]').click();
    await page.locator('#flyout button[data-star="segment"]').click();
    await page.locator('.rail button[data-flyout="lines"]').click();   // the flyout shut by its button: Escape would also drop the selection
    await expect(page.locator("#flyout")).toBeHidden();
    await expect(page.locator("#favbar")).toBeVisible({ visible: on });
    await expect(page.locator(".drawbar")).toBeVisible();
    await page.waitForTimeout(150);
    const g = await geo();
    expect(meets(g.bar, g.legend), "legend, favourites " + on).toBe(false);
    if (g.fav) expect(meets(g.bar, g.fav), "favourites strip").toBe(false);
    expect(inside(g.bar, g.host), "inside its chart, favourites " + on).toBe(true);
  }
  await page.selectOption("#layoutSel", "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  await page.waitForTimeout(300);
  // the layout change mounts the drawings again and drops the selection: the bar goes rather than stay where it was;
  // if it is on show, it is inside its pane and clear of the legend
  if (await page.locator(".drawbar").isVisible()) {
    const g = await geo();
    expect(inside(g.bar, g.pane), "inside its pane after 1 → 2 charts").toBe(true);
    expect(meets(g.bar, g.legend), "legend after 1 → 2 charts").toBe(false);
  } else expect(await R(page, () => window.__replay.chart.selection())).toEqual([]);
});
