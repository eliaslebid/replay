// The indicator legend in the top-left corner of every chart pane, after TradingView's: a row per
// indicator on the chart with its values and the eye / settings / bin / more buttons, and a chevron.
const { test, expect } = require("@playwright/test");
const { chartsReady } = require("./ready");
const { arm } = require("./arm");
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
  await chartsReady(page);
}
async function reload(page) {
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await chartsReady(page);
}
/* Check (or uncheck) boxes in the Indicators menu: app ids as they are (indFvg), ports as tv:<id>. */
async function menu(page, ids, on = true) {
  await page.click("#indBtn");
  for (const id of ids) {
    const sel = id.startsWith("tv:") ? "#tvOn-" + id.slice(3) : "#" + id;
    if (on) await page.check(sel); else await page.uncheck(sel);
  }
  await page.keyboard.press("Escape");
  await expect(page.locator("#indMenu")).toBeHidden();
}
const legend = (page, k) => R(page, (k) => window.__replay.legend(k), k);
const ids = async (page, k) => (await legend(page, k)).map((r) => r.id);
const pane = (page, k = 0) => page.locator('.pane[data-k="' + k + '"] .indlegend');
const btn = (page, name, k = 0) => pane(page, k).getByRole("button", { name, exact: true });
const tvCount = (page, prefix) => R(page, (p) => window.__replay.tv().filter((o) => o.id.startsWith(p + ":")).length, prefix);
const gaps = (page) => R(page, () => window.__replay.ind().filter((o) => o.k === "gap").length);
const opacity = (loc) => loc.evaluate((el) => getComputedStyle(el).opacity);
async function away(page) { await page.mouse.move(5, 895); }

test("rows follow the Indicators menu: its order, app indicators and ports together; none on, no legend", async ({ page }) => {
  await open(page);
  await expect(pane(page)).toBeHidden();
  expect(await legend(page)).toEqual([]);
  await menu(page, ["indEma", "tv:fractals", "indFvg", "tv:ranges"]);
  await expect(pane(page)).toBeVisible();
  const rows = await legend(page);
  expect(rows.map((r) => r.id)).toEqual(["fvg", "ema", "fractals", "ranges"]);
  expect(rows.map((r) => r.name)).toEqual(["Fair value gaps", "EMA 20", "WICK.ED Fractals", "BTA Trading Ranges"]);
  await expect(pane(page).locator(".ilname")).toHaveText(["Fair value gaps", "EMA 20", "WICK.ED Fractals", "BTA Trading Ranges"]);
  // the buttons' tooltips are the kit's (from their title), as on the chrome around them
  await btn(page, "Settings of EMA 20").hover();
  await expect(page.locator(".ui-tip")).toHaveText("Settings");
  await away(page);
  // the EMA row reads its length
  await page.click("#indBtn");
  await page.fill("#indEmaLen", "50");
  await page.keyboard.press("Escape");
  expect((await legend(page))[1].name).toBe("EMA 50");
  await menu(page, ["indEma", "tv:fractals", "indFvg"], false);
  expect(await ids(page)).toEqual(["ranges"]);
  await menu(page, ["tv:ranges"], false);
  await expect(pane(page)).toBeHidden();
});

test("eye: the shapes go, the row stays dimmed with its crossed eye showing, a reload keeps it; eye again draws it", async ({ page }) => {
  await open(page);
  await menu(page, ["indFvg", "tv:ranges"]);
  expect(await gaps(page)).toBeGreaterThan(0);
  expect(await tvCount(page, "ranges")).toBeGreaterThan(0);
  await btn(page, "Hide Fair value gaps").click();
  await btn(page, "Hide BTA Trading Ranges").click();
  expect(await gaps(page)).toBe(0);
  expect(await tvCount(page, "ranges")).toBe(0);
  expect((await legend(page)).map((r) => [r.id, r.hidden])).toEqual([["fvg", true], ["ranges", true]]);
  await expect(pane(page).locator(".ilrow.off")).toHaveCount(2);
  await away(page);
  // without hover: the crossed eye shows, the other buttons do not
  expect(await opacity(btn(page, "Show Fair value gaps"))).toBe("1");
  expect(await opacity(btn(page, "Settings of Fair value gaps"))).toBe("0");
  expect(await opacity(btn(page, "Show BTA Trading Ranges"))).toBe("1");
  expect(await opacity(btn(page, "More actions for BTA Trading Ranges"))).toBe("0");
  // keyboard focus within a row shows its buttons
  await page.keyboard.press("Shift");
  await btn(page, "Settings of BTA Trading Ranges").focus();
  expect(await opacity(btn(page, "More actions for BTA Trading Ranges"))).toBe("1");
  expect(await opacity(btn(page, "Settings of Fair value gaps"))).toBe("0");
  await page.locator("#indBtn").focus();
  // still on in the menu
  expect(await R(page, () => [window.__replay.session.prefs.ind.fvg, window.__replay.session.prefs.tv.ranges.on])).toEqual([true, true]);
  await reload(page);
  expect((await legend(page)).map((r) => [r.id, r.hidden])).toEqual([["fvg", true], ["ranges", true]]);
  expect(await gaps(page)).toBe(0);
  expect(await tvCount(page, "ranges")).toBe(0);
  await btn(page, "Show Fair value gaps").click();
  await btn(page, "Show BTA Trading Ranges").click();
  expect(await gaps(page)).toBeGreaterThan(0);
  expect(await tvCount(page, "ranges")).toBeGreaterThan(0);
  expect((await legend(page)).every((r) => !r.hidden)).toBe(true);
});

test("bin: the row goes, the menu's box is unchecked, and a port keeps its edited settings", async ({ page }) => {
  await open(page);
  await menu(page, ["indFvg", "tv:fractals"]);
  // edit the port's settings through its row
  await btn(page, "Settings of WICK.ED Fractals").click();
  await expect(page.locator("#tvDlg")).toBeVisible();
  await page.fill("#tv-fractals-in_0", "4");
  await page.click("#tvOk");
  await expect(page.locator("#tvDlg")).toBeHidden();
  await btn(page, "Hide WICK.ED Fractals").click();
  await btn(page, "Remove WICK.ED Fractals").click();
  await btn(page, "Remove Fair value gaps").click();
  await expect(pane(page)).toBeHidden();
  expect(await tvCount(page, "fractals")).toBe(0);
  expect(await gaps(page)).toBe(0);
  await page.click("#indBtn");
  await expect(page.locator("#indFvg")).not.toBeChecked();
  await expect(page.locator("#tvOn-fractals")).not.toBeChecked();
  await page.check("#tvOn-fractals");
  await page.keyboard.press("Escape");
  const p = await R(page, () => window.__replay.session.prefs.tv.fractals);
  expect(p.v.in_0).toBe(4);
  expect(p.hidden).toBe(false);   // removing cleared the hidden flag
  expect(await legend(page)).toEqual([expect.objectContaining({ id: "fractals", hidden: false })]);
  expect(await tvCount(page, "fractals")).toBeGreaterThan(0);
});

test("settings: a port's row opens its dialog; an app indicator's opens the menu on its checkbox; so does a double-click on the name", async ({ page }) => {
  await open(page);
  await menu(page, ["indEma", "tv:ranges"]);
  await btn(page, "Settings of BTA Trading Ranges").click();
  await expect(page.locator("#tvDlg")).toBeVisible();
  await expect(page.locator("#tvDlg h2")).toHaveText("BTA Trading Ranges");
  await page.click("#tvCancel");
  await expect(page.locator("#tvDlg")).toBeHidden();
  await btn(page, "Settings of EMA 20").click();
  await expect(page.locator("#indMenu")).toBeVisible();
  await expect(page.locator("#indEma")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator("#indMenu")).toBeHidden();
  await pane(page).locator('.ilrow[data-id="ema"] .ilname').dblclick();
  await expect(page.locator("#indMenu")).toBeVisible();
  await expect(page.locator("#indEma")).toBeFocused();
  await page.keyboard.press("Escape");
  await pane(page).locator('.ilrow[data-id="ranges"] .ilname').dblclick();
  await expect(page.locator("#tvDlg")).toBeVisible();
  await page.click("#tvCancel");
});

test("more: the right items per row; preset and reset apply and persist; Escape closes only the menu; replay keys do nothing", async ({ page }) => {
  await open(page);
  await menu(page, ["indEma", "tv:ampm", "tv:ranges"]);
  const items = () => page.locator(".ui-menu [role=menuitem]");
  await btn(page, "More actions for BTA Trading Ranges").click();
  await expect(page.locator(".ui-menu")).toBeVisible();
  await expect(items()).toHaveText(["Settings…", "Reset settings", "Apply site preset", "Hide", "Remove"]);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-menu")).toBeHidden();
  await btn(page, "More actions for BTA Trading Indicies AM / PM").click();
  await expect(items()).toHaveText(["Settings…", "Reset settings", "Hide", "Remove"]);
  // a click elsewhere closes it
  await page.click("#clock");
  await expect(page.locator(".ui-menu")).toBeHidden();
  await btn(page, "More actions for EMA 20").click();
  await expect(items()).toHaveText(["Settings…", "Hide", "Remove"]);
  await page.keyboard.press("Escape");

  // Apply site preset: the Asia level 4 → 1, fewer lines, kept through a reload
  const lines = () => R(page, () => window.__replay.tv().filter((o) => o.id.startsWith("ranges:") && o.k === "tvline").length);
  const before = await lines();
  await btn(page, "More actions for BTA Trading Ranges").click();
  await items().filter({ hasText: "Apply site preset" }).click();
  await expect(page.locator(".ui-menu")).toBeHidden();
  expect(await lines()).toBeLessThan(before);
  await reload(page);
  expect(await R(page, () => window.__replay.session.prefs.tv.ranges.v)).toEqual(await R(page, () => window.ReplayTvSchema.preset("ranges")));
  expect(await lines()).toBeLessThan(before);
  // Reset settings: the script's defaults, kept through a reload
  await btn(page, "More actions for BTA Trading Ranges").click();
  await items().filter({ hasText: "Reset settings" }).click();
  expect(await lines()).toBe(before);
  await reload(page);
  expect(await R(page, () => window.__replay.session.prefs.tv.ranges.v)).toEqual(await R(page, () => window.ReplayTvSchema.defaults("ranges")));

  // Escape with a tool armed: the menu goes, the tool stays
  await arm(page, "horizontalStraightLine");
  expect(await R(page, () => window.__replay.chart.armed())).toBe(true);
  await btn(page, "More actions for EMA 20").click();
  await expect(page.locator(".ui-menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ui-menu")).toBeHidden();
  expect(await R(page, () => window.__replay.chart.armed())).toBe(true);
  await page.keyboard.press("Escape");
  expect(await R(page, () => window.__replay.chart.armed())).toBe(false);

  // the replay keys do nothing while it is open
  const at = await R(page, () => [window.__replay.session.clockTs, window.__replay.S.inst.symbol]);
  await btn(page, "More actions for EMA 20").click();
  await expect(page.locator(".ui-menu")).toBeVisible();
  // (Space and Enter press the focused item, natively, so they are not among them)
  for (const k of ["n", "ArrowRight", "Shift+ArrowLeft", "j", "r", "p", "b"]) await page.keyboard.press(k);
  await page.waitForTimeout(300);
  expect(await R(page, () => [window.__replay.session.clockTs, window.__replay.S.inst.symbol])).toEqual(at);
  await expect(page.locator(".ui-menu")).toBeVisible();
  await page.keyboard.press("Escape");

  // Hide and Remove from the menu
  await btn(page, "More actions for EMA 20").click();
  await items().filter({ hasText: "Hide" }).click();
  expect((await legend(page)).find((r) => r.id === "ema").hidden).toBe(true);
  await btn(page, "More actions for EMA 20").click();
  await expect(items().filter({ hasText: "Show" })).toHaveCount(1);
  await items().filter({ hasText: "Remove" }).click();
  expect(await ids(page)).toEqual(["ampm", "ranges"]);
});

test("chevron: folds the list to the count, a reload keeps it folded, it unfolds", async ({ page }) => {
  await open(page);
  await menu(page, ["indFvg", "indEma", "tv:ranges"]);
  const chev = pane(page).locator(".iltoggle");
  await expect(chev).toHaveAttribute("aria-expanded", "true");
  await chev.click();
  await expect(chev).toHaveAttribute("aria-expanded", "false");
  await expect(pane(page).locator(".ilrow").first()).toBeHidden();
  await expect(chev).toHaveText("3");
  await reload(page);
  await expect(chev).toHaveAttribute("aria-expanded", "false");
  await expect(pane(page).locator(".ilrow").first()).toBeHidden();
  await expect(chev).toHaveText("3");
  await chev.click();
  await expect(chev).toHaveAttribute("aria-expanded", "true");
  await expect(pane(page).locator(".ilrow")).toHaveCount(3);
  await expect(pane(page).locator(".ilrow").first()).toBeVisible();
  await expect(chev).toHaveText("");
});

/* Move the pointer onto the candle opening at `time` on the active chart. */
async function hoverCandle(page, time) {
  const box = await page.locator("#chart").boundingBox();
  const px = await R(page, (t) => {
    const c = window.__replay.S.display.find((b) => b.time === t);
    return window.__replay.chart.convertToPixel([{ timestamp: t * 1000, value: (c.high + c.low) / 2 }])[0];
  }, time);
  await page.mouse.move(box.x + px.x, box.y + px.y);
  await expect.poll(() => R(page, () => window.__replay.panes()[0].crosshairTs)).toBe(time);
}

test("values: the fractals' two numbers and the EMA at the crosshair candle, the last candle without one", async ({ page }) => {
  await open(page);
  await menu(page, ["indEma", "tv:fractals"]);
  const at = (rows, id) => rows.find((r) => r.id === id).values;
  // no crosshair: the last candle, which a fractal mark (two candles back) can never be on
  await away(page);
  let rows = await legend(page);
  expect(at(rows, "fractals")).toEqual(["0.00000", "0.00000"]);
  const lastEma = await R(page, () => { const p = window.__replay.ind().find((o) => o.id === "ema").points; return p[p.length - 1][1].toFixed(5); });
  expect(at(rows, "ema")).toEqual([lastEma]);
  // a candle with a down-fractal triangle, on screen
  const t = await R(page, () => {
    const r = window.__replay, v = r.chart.visibleBars(), d = r.S.display, marks = r.tv();
    for (let i = v[1] - 3; i > v[0] + 2; i--) {
      const time = d[i].time;
      if (marks.some((o) => o.id === "fractals:dn:" + time) && !marks.some((o) => o.id === "fractals:up:" + time)) return time;
    }
    return null;
  });
  expect(t).not.toBeNull();
  await hoverCandle(page, t);
  rows = await legend(page);
  expect(at(rows, "fractals")).toEqual(["1.00000", "0.00000"]);
  const ema = await R(page, (t) => window.__replay.ind().find((o) => o.id === "ema").points.find((p) => p[0] === t)[1].toFixed(5), t);
  expect(at(rows, "ema")).toEqual([ema]);
  // an unmarked candle on screen, the nearest to that one: back to 0 0
  const bare = await R(page, (t) => {
    const r = window.__replay, v = r.chart.visibleBars(), d = r.S.display, marks = r.tv();
    const at = d.findIndex((b) => b.time === t);
    for (let k = 1; k < 20; k++) for (const i of [at + k, at - k]) {
      if (i <= v[0] || i >= v[1]) continue;
      if (!marks.some((o) => o.id.endsWith(":" + d[i].time))) return d[i].time;
    }
    return null;
  }, t);
  expect(bare).not.toBeNull();
  await hoverCandle(page, bare);
  expect(at(await legend(page), "fractals")).toEqual(["0.00000", "0.00000"]);
  // hidden: no values
  await btn(page, "Hide WICK.ED Fractals").click();
  expect(at(await legend(page), "fractals")).toEqual([]);
});

test("the legend does not swallow the chart: beside a row a drag pans and an armed tool draws", async ({ page }) => {
  await open(page);
  await menu(page, ["indEma"]);
  const row = await pane(page).locator(".ilrow").boundingBox();
  const x = row.x + row.width + 40, y = row.y + row.height / 2;
  const before = await R(page, () => window.__replay.chart.visibleBars());
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 120, y, { steps: 8 });
  await page.mouse.move(x + 240, y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => R(page, () => window.__replay.chart.visibleBars()[0])).toBeLessThan(before[0]);
  await arm(page, "horizontalStraightLine");
  await page.mouse.click(x, y);
  await page.waitForTimeout(250);
  expect(await R(page, () => window.__replay.drawings().length)).toBe(1);
});

test("two panes: both show the rows; hiding in one hides in both", async ({ page }) => {
  await open(page);
  await page.selectOption("#layoutSel", "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  await chartsReady(page);
  await menu(page, ["indFvg", "indEma"]);
  expect(await ids(page, 0)).toEqual(["fvg", "ema"]);
  expect(await ids(page, 1)).toEqual(["fvg", "ema"]);
  await btn(page, "Hide Fair value gaps", 1).click();
  for (const k of [0, 1]) {
    expect((await legend(page, k)).map((r) => r.hidden)).toEqual([true, false]);
    expect(await R(page, (k) => { window.__replay.activate(k); return window.__replay.ind().filter((o) => o.k === "gap").length; }, k)).toBe(0);
  }
  await expect(pane(page, 0).locator(".ilrow.off")).toHaveCount(1);
  await expect(pane(page, 1).locator(".ilrow.off")).toHaveCount(1);
});

/* Pane k's legend against what floats over the pane's top-left corner: its first row and its
   chevron are what a pointer there reaches (nothing covers them), and the legend starts below
   the pane's legend line and, where the quick order strip is over the pane, below the strip,
   directly under the lower of the two. */
async function placed(page, k = 0) {
  const leg = await pane(page, k).boundingBox();
  const line = await page.locator('.pane[data-k="' + k + '"] .chartlegend').boundingBox();
  const host = await page.locator('.pane[data-k="' + k + '"] .indlegend').evaluate((el) => el.parentNode.getBoundingClientRect().toJSON());
  const q = await page.locator("#quicktrade").boundingBox();
  const over = !!q && q.x < host.right && q.x + q.width > host.left && q.y < host.bottom && q.y + q.height > host.top;
  expect(leg.y).toBeGreaterThanOrEqual(line.y + line.height - 1);
  const above = over ? Math.max(line.y + line.height, q.y + q.height) : line.y + line.height;
  if (over) expect(leg.y).toBeGreaterThanOrEqual(q.y + q.height);
  expect(leg.y - above).toBeLessThan(12);   // directly under it
  for (const sel of [".ilrow .ilname", ".iltoggle"]) {
    const hit = await pane(page, k).locator(sel).first().evaluate((el) => {
      const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && el.contains(top);
    });
    expect(hit, sel + " on pane " + k).toBe(true);
  }
  return { over };
}

test("the legend sits under the chart legend line and the quick order strip: one chart, the favourites strip, two charts, the narrow layout", async ({ page }) => {
  await open(page);
  await menu(page, ["indEma"]);
  expect((await placed(page)).over).toBe(true);   // the strip is over the first chart: legend line, quick order, indicator legend
  // with the favourites strip the legend line, the quick order and the indicator legend move down together
  await page.click('.rail button[data-tool="fibonacciLine"]', { button: "right" });
  await expect(page.locator("#favbar")).toBeVisible();
  const strip = await page.locator("#favbar").boundingBox();
  expect((await placed(page)).over).toBe(true);
  expect((await pane(page).boundingBox()).y).toBeGreaterThanOrEqual(strip.y + strip.height);
  // two charts: the first under the strip (it stacks up there), the second under its own legend line
  await page.selectOption("#layoutSel", "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  await chartsReady(page);
  await expect(pane(page, 1)).toBeVisible();
  expect((await placed(page, 0)).over).toBe(true);
  expect((await placed(page, 1)).over).toBe(false);
  // the favourites strip off again
  await page.click('.rail button[data-tool="fibonacciLine"]', { button: "right" });
  await expect(page.locator("#favbar")).toBeHidden();
  expect((await placed(page, 0)).over).toBe(true);
  expect((await placed(page, 1)).over).toBe(false);
  // the narrow layout: one chart, the quick order under it, the indicator legend under the legend line
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.locator("#panes .pane")).toHaveCount(1);
  await chartsReady(page);
  await expect.poll(async () => (await placed(page)).over).toBe(false);
});

/* A horizontal line drawn and selected at mid-chart; returns nothing, the chart holds the selection. */
async function drawSelectedLine(page) {
  await arm(page, "horizontalStraightLine");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.waitForTimeout(250);
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.5);   // on the line: selects it
  await expect.poll(() => R(page, () => window.__replay.chart.selection().length)).toBe(1);
  expect(await R(page, () => window.__replay.drawings().length)).toBe(1);
}

test("on a keyboard-focused legend button Space presses it and the replay keys and Delete do nothing; after a click Delete removes the drawing", async ({ page }) => {
  await open(page);
  await menu(page, ["indEma"]);
  await drawSelectedLine(page);
  const sym = await R(page, () => window.__replay.S.inst.symbol);
  const clock = await R(page, () => window.__replay.session.clockTs);
  await page.keyboard.press("Shift");
  await btn(page, "Hide EMA 20").focus();
  await page.keyboard.press("Space");
  expect((await legend(page))[0].hidden).toBe(true);
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe(sym);
  await expect(btn(page, "Show EMA 20")).toBeFocused();
  await page.keyboard.press("Delete");
  await page.keyboard.press("Backspace");
  expect(await R(page, () => window.__replay.drawings().length)).toBe(1);
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(clock);
  await page.keyboard.press("Enter");
  expect((await legend(page))[0].hidden).toBe(false);
  // after a mouse click on the eye, Delete is the page's again: the selected drawing goes
  await btn(page, "Hide EMA 20").click();
  await expect(btn(page, "Show EMA 20")).toBeFocused();
  expect(await R(page, () => window.__replay.chart.selection().length)).toBe(1);
  await page.keyboard.press("Delete");
  await expect.poll(() => R(page, () => window.__replay.drawings().length)).toBe(0);
});

test("a pick in the ⋯ menu: with the mouse the replay keys work at once; with the keys the focus is back on ⋯", async ({ page }) => {
  await open(page);
  await R(page, () => window.__replay.chartSymbol("GBPUSD"));   // a second symbol, for Space to go to
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await chartsReady(page);
  await menu(page, ["indEma"]);
  const more = btn(page, "More actions for EMA 20");
  // the mouse: Hide is picked, then n steps and Space charts the next symbol, never reopening the menu
  await more.click();
  await page.locator(".ui-menu [role=menuitem]", { hasText: "Hide" }).click();
  await expect(page.locator(".ui-menu")).toHaveCount(0);
  expect((await legend(page))[0].hidden).toBe(true);
  const c0 = await R(page, () => window.__replay.S.cursor);
  await page.keyboard.press("n");
  await expect.poll(() => R(page, () => window.__replay.S.cursor)).toBe(c0 + 1);
  await page.keyboard.press("Space");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("EURUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator(".ui-menu")).toHaveCount(0);
  // the keys: Tab onto ⋯, Enter opens, ↓ to Show, Enter picks; the focus is on ⋯ and shows
  await page.keyboard.press("Shift");
  await btn(page, "Show EMA 20").focus();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".ui-menu")).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(".ui-menu [role=menuitem]", { hasText: "Show" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".ui-menu")).toHaveCount(0);
  expect((await legend(page))[0].hidden).toBe(false);
  await expect(more).toBeFocused();
  expect(await more.evaluate((el) => el.matches(":focus-visible"))).toBe(true);
});

test("the legend never leaves its pane: four charts on a short window, seven indicators; the pane below takes its clicks", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 640 });
  await open(page);
  await page.selectOption("#layoutSel", "4");
  await expect(page.locator("#panes.n4 .pane")).toHaveCount(4);
  await chartsReady(page);
  await menu(page, ["indAsia", "indPdhl", "indMidnight", "indFvg", "indStructure", "indEma", "tv:ranges"]);
  for (const k of [0, 1, 2, 3]) {
    expect(await ids(page, k)).toHaveLength(7);
    const box = await pane(page, k).boundingBox();
    const host = await pane(page, k).evaluate((el) => el.parentNode.getBoundingClientRect().toJSON());
    expect(box.y + box.height, "legend of pane " + k).toBeLessThanOrEqual(host.bottom);
    // the rows are clipped, never the chevron: it is what a pointer on it reaches
    const hit = await pane(page, k).locator(".iltoggle").evaluate((el) => {
      const r = el.getBoundingClientRect(), top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return !!top && el.contains(top);
    });
    expect(hit, "chevron of pane " + k).toBe(true);
  }
  // just under the top-left pane's bottom edge, at the legend's left: the chart of the pane below
  const host2 = await pane(page, 2).evaluate((el) => el.parentNode.getBoundingClientRect().toJSON());
  const x = host2.left + 40, y = host2.top + 5;
  expect(await R(page, ([x, y]) => document.elementFromPoint(x, y).closest(".pane").dataset.k, [x, y])).toBe("2");
  await page.mouse.click(x, y);
  await expect.poll(() => R(page, () => window.__replay.panes()[2].active)).toBe(true);
});

test("after a mouse click on a legend button the replay keys work at once: stepping, and Space as the page's shortcut", async ({ page }) => {
  await open(page);
  // a second symbol in the session, so Space (the next symbol) has somewhere to go
  await R(page, () => window.__replay.chartSymbol("GBPUSD"));
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await chartsReady(page);
  await menu(page, ["indEma"]);
  await btn(page, "Hide EMA 20").click();
  await expect(btn(page, "Show EMA 20")).toBeFocused();
  const c0 = await R(page, () => window.__replay.S.cursor);
  await page.keyboard.press("n");
  await expect.poll(() => R(page, () => window.__replay.S.cursor)).toBe(c0 + 1);
  await pane(page).locator(".iltoggle").click();
  await expect(pane(page).locator(".iltoggle")).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => R(page, () => window.__replay.S.cursor)).toBe(c0 + 2);
  // Space runs the shortcut (main's rule after a mouse click) and never presses the chevron again
  await page.keyboard.press("Space");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol), { timeout: 30000 }).toBe("EURUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(pane(page).locator(".iltoggle")).toHaveAttribute("aria-expanded", "false");
  expect((await legend(page))[0].hidden).toBe(true);
});

test("right-click on a row opens its own menu, never the order menu; the eye closes it; undo waits while it is open", async ({ page }) => {
  await open(page);
  await menu(page, ["indEma"]);
  await drawSelectedLine(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await pane(page).locator('.ilrow[data-id="ema"] .ilname').click({ button: "right" });
  await expect(page.locator(".ui-menu")).toBeVisible();
  await expect(page.locator("#ctxmenu")).toBeHidden();
  await expect(page.locator(".ui-menu [role=menuitem]")).toHaveText(["Settings…", "Hide", "Remove"]);
  // a second right-click keeps it open
  await pane(page).locator('.ilrow[data-id="ema"] .ilname').click({ button: "right" });
  await expect(page.locator(".ui-menu")).toBeVisible();
  await page.keyboard.press("Meta+z");
  await page.keyboard.press("Control+z");
  expect(await R(page, () => window.__replay.drawings().length)).toBe(1);
  await btn(page, "Hide EMA 20").click();
  await expect(page.locator(".ui-menu")).toBeHidden();
  expect((await legend(page))[0].hidden).toBe(true);
});

test("term levels are a row of their own: shown, hidden and removed apart from the swings; settings focus their box", async ({ page }) => {
  await open(page);
  const terms = () => R(page, () => window.__replay.ind().filter((o) => /^(IT|LT)[HL]/.test(o.text || "")).length);
  const swings = () => R(page, () => window.__replay.ind().filter((o) => o.k === "swing").length);
  await menu(page, ["indTerms"]);
  expect(await ids(page)).toEqual(["terms"]);
  expect(await terms()).toBeGreaterThan(0);
  await menu(page, ["indStructure"]);
  expect(await ids(page)).toEqual(["structure", "terms"]);
  // hiding the swings leaves the term levels drawn, and their row not dimmed
  await btn(page, "Hide Swings, BOS and MSS").click();
  expect((await legend(page)).map((r) => [r.id, r.hidden])).toEqual([["structure", true], ["terms", false]]);
  expect(await terms()).toBeGreaterThan(0);
  // hiding the term levels takes them off, whatever the swings do
  await btn(page, "Show Swings, BOS and MSS").click();
  const both = await swings();
  await btn(page, "Hide Term levels (ITH / LTH)").click();
  expect(await terms()).toBe(0);
  expect(await swings()).toBeGreaterThan(0);
  await btn(page, "Show Term levels (ITH / LTH)").click();
  expect(await swings()).toBe(both);
  // settings: the menu on the term levels' own box
  await btn(page, "Settings of Term levels (ITH / LTH)").click();
  await expect(page.locator("#indMenu")).toBeVisible();
  await expect(page.locator("#indTerms")).toBeFocused();
  await page.keyboard.press("Escape");
  // removing the swings keeps the term levels, and the other way round
  await btn(page, "Remove Swings, BOS and MSS").click();
  expect(await ids(page)).toEqual(["terms"]);
  expect(await terms()).toBeGreaterThan(0);
  await btn(page, "Remove Term levels (ITH / LTH)").click();
  await expect(pane(page)).toBeHidden();
  expect(await R(page, () => [window.__replay.session.prefs.ind.structure, window.__replay.session.prefs.ind.terms])).toEqual([false, false]);
});
