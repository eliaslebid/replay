// Drawing on the dollar-index pane: the rail's tools land on the pane that is pressed, the
// drawings are kept under the index's own symbol, and they come and go with the pane.
const { test, expect } = require("@playwright/test");
const { chartsReady } = require("./ready");
const { arm } = require("./arm");
const { panel } = require("./panel");
const { sync } = require("./layout");
const R = (page, fn, arg) => page.evaluate(fn, arg);
let errors;
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
});
test.afterEach(() => { expect(errors).toEqual([]); });
test.use({ viewport: { width: 1500, height: 900 } });

async function open(page, query) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("kept")) { localStorage.clear(); sessionStorage.setItem("kept", "1"); } });
  await page.goto("/app/?" + (query || "sym=EURUSD&tf=15m&from=2026-11-30&at=120"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await chartsReady(page);
}
const panes = (page) => R(page, () => window.__replay.panes());
async function dxyOn(page) {
  await page.click("#dxyBtn");
  await expect.poll(async () => (await panes(page))[0].refShown, { timeout: 15000 }).toBeGreaterThan(0);
  await box(page, "ref");
}
/* A part of pane k's chart ("ref", "candle_pane", "vol") as a page rectangle, once it is laid out. */
async function box(page, part, k) {
  const read = () => R(page, ([part, k]) => {
    const p = window.__replay.paneChart(k), size = p.getSize(part);
    const host = document.querySelectorAll("#panes .pane")[k].firstElementChild.getBoundingClientRect();
    return size && size.height > 0 ? { x: host.x, y: host.y + size.top, width: host.width, height: size.height } : null;
  }, [part, k || 0]);
  await expect.poll(async () => !!(await read())).toBe(true);
  return read();
}
/* Press at fractions of a part of the chart, spaced the way a person would. */
async function press(page, part, pts, k) {
  const b = await box(page, part, k);
  for (const [fx, fy] of pts) {
    await page.mouse.move(b.x + b.width * fx, b.y + b.height * fy);
    await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy);
    await page.waitForTimeout(500);
  }
}
async function draw(page, tool, part, pts) {
  await arm(page, tool);
  await press(page, part, pts);
}
const onRef = (page) => R(page, () => window.__replay.refDrawings());
const onMain = (page) => R(page, () => window.__replay.drawings());
const mountedRef = async (page, k) => (await panes(page))[k || 0].refDrawings;
/* Where a stored reference drawing's first point is on the page. */
async function at(page, id) {
  const b = await box(page, "ref");
  const px = await R(page, (id) => {
    const d = window.__replay.refDrawings().find((x) => x.id === id);
    return window.__replay.chart.convertToPixel([d.points[0]], true)[0];
  }, id);
  return { x: b.x + px.x, y: b.y + px.y };
}

test("a tool pressed on the DXY pane draws there, in the index's own prices, under the index's symbol", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.5]]);
  const list = await onRef(page);
  expect(list.length).toBe(1);
  expect(list[0].ref).toBe(true);
  expect(list[0].name).toBe("horizontalStraightLine");
  expect(list[0].points[0].value).toBeGreaterThan(100);   // a price of the index, not of EURUSD
  expect(list[0].points[0].value).toBeLessThan(110);
  expect(await onMain(page)).toEqual([]);
  expect(await mountedRef(page)).toBe(1);
  expect(await R(page, () => Object.keys(window.__replay.session.drawings).filter((k) => window.__replay.session.drawings[k].length))).toEqual(["DXY"]);
  await expect(page.locator("#tree li")).toHaveCount(1);
  await expect(page.locator("#tree li[data-ref] .tref")).toHaveText("DXY");
  // The tool was handed back to the cursor, as on the candles.
  expect(await R(page, () => window.__replay.chart.armed())).toBe(false);
});

test("a two-point drawing on the DXY pane is undone, redone, selected and deleted like any other", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "segment", "ref", [[0.45, 0.4], [0.6, 0.6]]);
  expect((await onRef(page)).map((d) => d.name)).toEqual(["segment"]);
  expect(await mountedRef(page)).toBe(1);
  await page.keyboard.press("Meta+z");
  expect(await onRef(page)).toEqual([]);
  expect(await mountedRef(page)).toBe(0);
  await page.keyboard.press("Meta+Shift+z");
  expect((await onRef(page)).length).toBe(1);
  expect(await mountedRef(page)).toBe(1);

  // A press on it selects it: the style bar shows, and a colour is stored with the drawing.
  const id = (await onRef(page))[0].id, p = await at(page, id);
  await page.mouse.click(p.x, p.y);
  expect(await R(page, () => window.__replay.chart.selection())).toEqual([id]);
  await expect(page.locator(".drawbar")).toBeVisible();
  await page.click('.drawbar [data-pal="color"]');
  await page.click('.dpal [data-c="#2962ff"]');
  expect((await onRef(page))[0].styles).toEqual({ color: "#2962ff" });
  expect(await R(page, (i) => window.__replay.chart.styleOf(i).color, id)).toBe("#2962ff");

  await page.mouse.click(p.x, p.y);
  await page.keyboard.press("Delete");
  expect(await onRef(page)).toEqual([]);
  expect(await mountedRef(page)).toBe(0);
  await expect(page.locator("#tree li")).toHaveCount(0);
});

test("dragging a DXY level records a modify that undo reverts; hide and lock work from the tree", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.5]]);
  const d0 = (await onRef(page))[0], p = await at(page, d0.id), b = await box(page, "ref");
  const x = b.x + b.width * 0.3;
  const drag = async () => {
    await page.mouse.move(x, p.y); await page.mouse.down();
    await page.mouse.move(x, p.y + 25, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(300);
  };
  await drag();
  const v1 = (await onRef(page))[0].points[0].value;
  expect(v1).toBeLessThan(d0.points[0].value);
  expect((await onRef(page))[0].ref).toBe(true);
  await page.keyboard.press("Meta+z");
  expect((await onRef(page))[0].points[0].value).toBe(d0.points[0].value);

  await panel(page, "drawings");
  await page.click('#tree li button[data-act="visible"]');
  expect(await R(page, (i) => window.__replay.chart.getOverlayById(i).visible, d0.id)).toBe(false);
  await page.click('#tree li button[data-act="visible"]');
  await page.click('#tree li button[data-act="lock"]');
  expect((await onRef(page))[0].lock).toBe(true);
  await drag();
  expect((await onRef(page))[0].points[0].value).toBe(d0.points[0].value);
});

test("the drawings go with the DXY pane and come back with it, also after a reload", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.4]]);
  await draw(page, "horizontalStraightLine", "candle_pane", [[0.5, 0.4]]);
  await expect(page.locator("#tree li")).toHaveCount(2);

  await page.click("#dxyBtn");
  await expect.poll(async () => (await panes(page))[0].refShown).toBe(0);
  expect(await mountedRef(page)).toBe(0);
  expect((await onRef(page)).length).toBe(1);               // kept, not deleted
  await expect(page.locator("#tree li")).toHaveCount(1);    // only what is on the chart is listed
  expect((await panes(page))[0].drawings).toBe(1);

  await dxyOn(page);
  expect(await mountedRef(page)).toBe(1);
  await expect(page.locator("#tree li")).toHaveCount(2);

  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await chartsReady(page);
  await expect.poll(() => mountedRef(page), { timeout: 15000 }).toBe(1);
  expect((await onRef(page)).length).toBe(1);
  expect((await onMain(page)).length).toBe(1);
  await expect(page.locator("#tree li")).toHaveCount(2);
});

test("a DXY drawing stays at its price when the volume pane comes and goes", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.5]]);
  const d = (await onRef(page))[0];
  await page.click("#volBtn");
  await box(page, "vol");
  expect(await mountedRef(page)).toBe(1);
  expect(await R(page, (i) => window.__replay.chart.getOverlayById(i), d.id)).toMatchObject({ id: d.id, ref: true, points: d.points });
  // Still editable where it now is.
  const p = await at(page, d.id);
  await page.mouse.click(p.x - 200, p.y);
  expect(await R(page, () => window.__replay.chart.selection())).toEqual([d.id]);
  await page.click("#volBtn");
  await expect.poll(() => R(page, () => window.__replay.chart.getSize("vol"))).toBeNull();
  expect(await mountedRef(page)).toBe(1);
  expect((await onRef(page))[0].points).toEqual(d.points);
});

test("a DXY drawing is on the index pane under another pair too, and each pair keeps its own", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.5]]);
  await draw(page, "horizontalStraightLine", "candle_pane", [[0.5, 0.5]]);
  const id = (await onRef(page))[0].id;
  await R(page, () => window.__replay.chartSymbol("GBPUSD"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await chartsReady(page);
  await expect.poll(() => mountedRef(page), { timeout: 15000 }).toBe(1);
  expect((await panes(page))[0].symbol).toBe("GBPUSD");
  expect(await onMain(page)).toEqual([]);                        // EURUSD's line stayed with EURUSD
  expect((await onRef(page)).map((d) => d.id)).toEqual([id]);
  await expect(page.locator("#tree li")).toHaveCount(1);
});

test("a DXY drawing appears only from the bar it was made on", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await page.click("#next1");
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.5]]);
  expect(await mountedRef(page)).toBe(1);
  await page.click("#prev1");
  expect(await mountedRef(page)).toBe(0);
  expect((await onRef(page)).length).toBe(1);
  await page.click("#next1");
  expect(await mountedRef(page)).toBe(1);
});

test("in a two-chart layout a DXY drawing is on both index panes, locked on the passive one", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await page.selectOption("#layoutSel", "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  await chartsReady(page);
  await expect.poll(async () => (await panes(page))[1].refShown, { timeout: 15000 }).toBeGreaterThan(0);
  await box(page, "ref", 1);
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.5]]);
  const id = (await onRef(page))[0].id;
  expect([await mountedRef(page, 0), await mountedRef(page, 1)]).toEqual([1, 1]);
  expect(await R(page, (i) => [0, 1].map((k) => window.__replay.paneChart(k).getOverlayById(i).lock), id)).toEqual([false, true]);

  // With drawing sync off it is on the chart it was made on only.
  await sync(page, "syncDraw");
  expect([await mountedRef(page, 0), await mountedRef(page, 1)]).toEqual([1, 0]);
  await sync(page, "syncDraw");
  expect([await mountedRef(page, 0), await mountedRef(page, 1)]).toEqual([1, 1]);
});

test("the armed tool follows the pointer between the panes, and a half-placed drawing stays in its pane", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  const c = await box(page, "candle_pane"), r = await box(page, "ref");
  const tool = () => R(page, () => window.__replay.chart.toolPane());
  await arm(page, "segment");
  await page.mouse.move(c.x + c.width * 0.5, c.y + c.height * 0.5);
  expect(await tool()).toBe("main");
  await page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.5);
  expect(await tool()).toBe("ref");
  await page.mouse.move(c.x + c.width * 0.5, c.y + c.height * 0.5);
  expect(await tool()).toBe("main");

  // First point on the candles; a press on the index pane neither finishes it there nor starts another.
  await page.mouse.click(c.x + c.width * 0.4, c.y + c.height * 0.4);
  await page.waitForTimeout(300);
  await page.mouse.move(r.x + r.width * 0.5, r.y + r.height * 0.5);
  expect(await tool()).toBe("main");
  await page.mouse.click(r.x + r.width * 0.5, r.y + r.height * 0.5);
  await page.waitForTimeout(300);
  expect([(await onMain(page)).length, (await onRef(page)).length]).toEqual([0, 0]);
  await page.mouse.move(c.x + c.width * 0.6, c.y + c.height * 0.5);
  await page.mouse.click(c.x + c.width * 0.6, c.y + c.height * 0.5);
  await page.waitForTimeout(500);
  expect([(await onMain(page)).length, (await onRef(page)).length]).toEqual([1, 0]);
  expect((await onMain(page))[0].ref).toBeUndefined();
});

test("with keep-drawing on, one armed tool draws on both panes in turn", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await page.click("#keepDraw");
  await arm(page, "horizontalStraightLine");
  await press(page, "ref", [[0.5, 0.3]]);
  await press(page, "candle_pane", [[0.5, 0.3]]);
  await press(page, "ref", [[0.5, 0.7]]);
  expect([(await onMain(page)).length, (await onRef(page)).length]).toEqual([1, 2]);
  expect(await R(page, () => window.__replay.chart.armed())).toBe(true);
  await page.keyboard.press("Escape");
  expect(await R(page, () => window.__replay.chart.armed())).toBe(false);
});

test("selecting on one pane ends the selection on the other", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "horizontalStraightLine", "ref", [[0.5, 0.5]]);
  await draw(page, "horizontalStraightLine", "candle_pane", [[0.5, 0.5]]);
  const rid = (await onRef(page))[0].id, mid = (await onMain(page))[0].id;
  const sel = () => R(page, () => window.__replay.chart.selection());
  const c = await box(page, "candle_pane"), p = await at(page, rid);
  await page.mouse.click(p.x - 150, p.y);
  expect(await sel()).toEqual([rid]);
  await page.mouse.click(c.x + c.width * 0.3, c.y + c.height * 0.5);
  expect(await sel()).toEqual([mid]);
  await page.mouse.click(p.x - 150, p.y);
  expect(await sel()).toEqual([rid]);
  // A press on empty candles drops it as well.
  await page.mouse.click(c.x + c.width * 0.3, c.y + c.height * 0.2);
  expect(await sel()).toEqual([]);
  await expect(page.locator(".drawbar")).toBeHidden();
});

test("a position drawn on the DXY pane only measures: no Place order; on the candles the button is there", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "longPosition", "ref", [[0.5, 0.5]]);
  const d = (await onRef(page))[0];
  expect(d.name).toBe("longPosition");
  expect(d.points.length).toBe(3);
  await expect(page.locator("#posPlace")).toBeHidden();
  const p = await at(page, d.id);
  await page.mouse.click(p.x + 20, p.y);
  expect(await R(page, () => window.__replay.chart.selection())).toEqual([d.id]);
  await expect(page.locator("#posPlace")).toBeHidden();

  await draw(page, "longPosition", "candle_pane", [[0.5, 0.5]]);
  await expect(page.locator("#posPlace")).toBeVisible();
});

test("a right-click on the DXY pane offers the chart settings but no order; on the candles it offers both", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  const c = await box(page, "candle_pane"), r = await box(page, "ref");
  await page.mouse.click(r.x + r.width * 0.5, r.y + r.height * 0.5, { button: "right" });
  await expect(page.locator("#ctxmenu")).toBeVisible();
  await expect(page.locator("#ctxmenu button")).toHaveText(["Chart settings…"]);
  await page.keyboard.press("Escape");
  await page.mouse.click(c.x + c.width * 0.5, c.y + c.height * 0.5, { button: "right" });
  await expect(page.locator("#ctxmenu button")).toHaveCount(3);
  await expect(page.locator("#ctxmenu button").first()).toHaveText(/^(Buy|Sell) limit at 1\.\d{5}$/);   // the redesign's menu: a side tag, then "limit at <price>"
});

test("a range on the DXY pane is labelled in index points, on the candles in pips", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  const texts = await R(page, () => {
    const env = window.__replay, pts = [{ timestamp: 0, value: 104.5 }, { timestamp: 900000, value: 104.625 }];
    return [env.rangeText(pts, true), env.rangeText([{ timestamp: 0, value: 1.09 }, { timestamp: 900000, value: 1.091 }], false)];
  });
  expect(texts[0]).toBe("+0.125 (+0.12%)");
  expect(texts[1]).toMatch(/^\+10\.0 pips · \$/);
});

test("a DXY drawing keeps its points through a timeframe and a time-zone change", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await draw(page, "segment", "ref", [[0.45, 0.4], [0.6, 0.6]]);
  const d = (await onRef(page))[0];
  const mountedAs = () => R(page, (i) => window.__replay.chart.getOverlayById(i), d.id);
  await page.selectOption("#tz", "America/New_York");
  await chartsReady(page);
  expect(await mountedAs()).toMatchObject({ ref: true, points: d.points });
  await page.selectOption("#tf", "1h");
  await chartsReady(page);
  await expect.poll(() => mountedRef(page)).toBe(1);
  expect((await mountedAs()).ref).toBe(true);
  expect((await onRef(page))[0].points).toEqual(d.points);
  await page.selectOption("#tz", "UTC");
  await page.selectOption("#tf", "15m");
  await chartsReady(page);
  expect(await mountedAs()).toMatchObject({ ref: true, points: d.points });
});

test("the strong magnet snaps a DXY level to a price of an index candle", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await page.click("#magnet");
  await page.click("#magnet");
  await expect(page.locator("#magnet")).toHaveAttribute("data-mode", "strong_magnet");
  await draw(page, "horizontalStraightLine", "ref", [[0.6, 0.5]]);
  const v = (await onRef(page))[0].points[0].value;
  const prices = await R(page, () => {
    const out = [];
    window.__replay.S.ref.display.forEach((b) => out.push(b.open, b.high, b.low, b.close));
    return out;
  });
  expect(prices).toContain(v);
});
