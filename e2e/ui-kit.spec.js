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

test("the calendar's arrows cross a month and a year", async ({ page }) => {
  await open(page);
  const { min, max } = await rangeOf(page);
  test.skip(!(min <= "2025-03-31" && max >= "2025-04-01" && min <= "2024-12-31" && max >= "2025-01-01"), "the data range holds no such month end");
  const btn = page.locator('.ui-date[data-for="start"]');
  await setStart(page, "2025-03-31");
  await btn.click();
  await expect(page.locator(".ui-cal-title")).toHaveText("March 2025");
  await press(page, "ArrowRight", "2025-04-01");
  await expect(page.locator(".ui-cal-title")).toHaveText("April 2025");
  await press(page, "ArrowLeft", "2025-03-31");
  await expect(page.locator(".ui-cal-title")).toHaveText("March 2025");
  await page.keyboard.press("Escape");
  await setStart(page, "2024-12-31");
  await btn.click();
  await expect(page.locator(".ui-cal-title")).toHaveText("December 2024");
  await press(page, "ArrowRight", "2025-01-01");
  await expect(page.locator(".ui-cal-title")).toHaveText("January 2025");
  await press(page, "ArrowLeft", "2024-12-31");
  await expect(page.locator(".ui-cal-title")).toHaveText("December 2024");
  await press(page, "PageDown", "2025-01-01");
  await expect(page.locator(".ui-cal-title")).toHaveText("January 2025");
  await press(page, "PageUp", "2024-12-01");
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
  await press(page, "ArrowRight", min.slice(0, 8) + "02");   // the way back in still works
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
        const wide = await R(page, () => [...document.querySelectorAll(".topbar, .rangebar, .quickbar, .panel, .pagemain")]
          .filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.className));
        expect(wide).toEqual([]);
        expect(await R(page, () => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      }
    }
  });
}
