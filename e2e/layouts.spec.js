const { test, expect } = require("@playwright/test");
const { arm } = require("./arm");
const { chartsReady } = require("./ready");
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
  await page.goto("/app/?" + (query || "sym=EURUSD&tf=5m&from=2025-03-04&at=900"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
}
const panes = (page) => R(page, () => window.__replay.panes());
/* Choose a layout and wait until every chart has its size and has painted: a new pane sizes
   itself on a later frame while the others shrink, so acting at once reads a settling scale. */
async function layout(page, n) {
  await page.selectOption("#layoutSel", n);
  await expect(page.locator("#panes.n" + n + " .pane")).toHaveCount(+n);
  await chartsReady(page);
}

test("two charts on one clock: a step moves both", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  await page.selectOption("#paneTf1", "1h");
  const before = await panes(page);
  expect(before.map((p) => [p.symbol, p.tf])).toEqual([["EURUSD", "5m"], ["EURUSD", "1h"]]);
  for (let k = 0; k < 13; k++) await page.click("#next1");
  const after = await panes(page), now = await R(page, () => window.__replay.session.clockTs);
  expect(after[0].lastTime).toBe(now);
  expect(after[1].lastTime).toBe(Math.floor(now / 3600) * 3600);
  expect(after[0].cursor).toBe(before[0].cursor + 13);
  expect(after[1].displayLen).toBeGreaterThan(before[1].displayLen);
});

test("an order line shows in every pane that charts its symbol", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 });
  });
  let list = await panes(page);
  expect(list[0].lines).toBeGreaterThan(0);
  expect(list[1].lines).toBe(list[0].lines);
  await page.selectOption("#paneSym1", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  list = await panes(page);
  expect(list[1].symbol).toBe("GBPUSD");
  expect(list[1].lines).toBe(0);
  expect(list[0].lines).toBeGreaterThan(0);
});

test("a drawing shows on the other pane only while drawing sync is on", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  // A horizontal line on pane 0, placed the way e2e/drawings.spec.js places one: the
  // drawing is recorded a tick after its click.
  await arm(page, "horizontalStraightLine");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(() => R(page, () => window.__replay.drawings().length)).toBe(1);
  expect((await panes(page)).map((p) => p.drawings)).toEqual([1, 1]);
  await sync(page, "syncDraw");
  await expect(page.locator("#syncDraw")).toHaveAttribute("aria-pressed", "false");
  expect((await panes(page)).map((p) => p.drawings)).toEqual([1, 0]);
  await sync(page, "syncDraw");
  expect((await panes(page)).map((p) => p.drawings)).toEqual([1, 1]);
});

test("clicking a pane makes it active and the top bar follows it", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await page.selectOption("#paneTf1", "15m");
  await page.locator("#chart1").click({ position: { x: 80, y: 80 } });
  await expect(page.locator('.pane[data-k="1"]')).toHaveClass(/active/);
  await expect(page.locator("#tf")).toHaveValue("15m");
  expect(await R(page, () => [window.__replay.S.tf, window.__replay.session.layout.active, window.__replay.session.tf])).toEqual(["15m", 1, "15m"]);
  await page.selectOption("#tf", "30m");
  expect((await panes(page)).map((p) => p.tf)).toEqual(["5m", "30m"]);
});

test("timeframe sync and symbol sync drive every pane", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await sync(page, "syncTf");
  expect((await panes(page)).map((p) => p.tf)).toEqual(["5m", "5m"]);
  await page.selectOption("#tf", "1h");
  expect((await panes(page)).map((p) => p.tf)).toEqual(["1h", "1h"]);
  await sync(page, "syncTf");
  await sync(page, "syncSym");
  await page.selectOption("#symbol", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect((await panes(page)).map((p) => p.symbol)).toEqual(["GBPUSD", "GBPUSD"]);
});

test("four charts render, and the layout survives a reload", async ({ page }) => {
  await open(page);
  await layout(page, "4");
  await expect(page.locator("#panes.n4 .pane")).toHaveCount(4);
  const list = await panes(page);
  expect(list.map((p) => p.tf)).toEqual(["5m", "15m", "1h", "4h"]);
  expect(list.every((p) => p.displayLen > 0)).toBe(true);
  await page.click("#next10");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await chartsReady(page);
  await expect(page.locator("#layoutSel")).toHaveValue("4");
  expect((await panes(page)).map((p) => p.tf)).toEqual(["5m", "15m", "1h", "4h"]);
});

test("going back to one chart disposes the others", async ({ page }) => {
  await open(page);
  await layout(page, "4");
  await page.locator("#chart2").click({ position: { x: 80, y: 80 } });
  await layout(page, "1");
  await expect(page.locator("#panes.n1 .pane")).toHaveCount(1);
  expect(await R(page, () => [window.__replay.panes().length, window.__replay.session.layout.active])).toEqual([1, 0]);
  await page.click("#next1");
  await expect(page.locator("#layoutSel")).toHaveValue("1");
});

test("indicators are drawn in each pane from its own candles", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await page.selectOption("#paneTf1", "15m");
  await page.click("#indBtn");
  await page.check("#indFvg");
  await page.keyboard.press("Escape");
  const list = await panes(page);
  expect(list[0].ind).toBeGreaterThan(0);
  expect(list[1].ind).toBeGreaterThan(0);
  expect(list[0].ind).not.toBe(list[1].ind);
});

test("on a narrow screen there is one chart and no layout picker", async ({ page }) => {
  await page.setViewportSize({ width: 700, height: 900 });
  await open(page);
  await expect(page.locator("#layoutSel")).toBeHidden();
  await expect(page.locator("#layoutBtn")).toBeHidden();
  expect((await panes(page)).length).toBe(1);
});

test("the crosshair is mirrored on the other pane while crosshair sync is on", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  const box = await page.locator("#chart").boundingBox();
  // The pointer moves inside the poll: each move sends the mirror again.
  let nudge = 0;
  await expect.poll(async () => {
    nudge = 1 - nudge;
    await page.mouse.move(box.x + box.width * 0.6 + nudge, box.y + box.height * 0.5);
    return R(page, () => window.__replay.panes()[1].crosshairTs);
  }).not.toBeNull();
  await sync(page, "syncCross");
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.5);
  await page.mouse.move(5, 5);
  await expect.poll(() => R(page, () => window.__replay.panes()[1].crosshairTs)).toBeNull();
});

// A pending long limit with a stop and a target: entry, stop and target lines, all in view.
async function pendingOrder(page) {
  await R(page, () => {
    const r = window.__replay, c = r.S.bars[r.S.cursor].close, e = c - 0.0004;
    r.place({ dir: "long", type: "limit", entry: e, sl: e - 0.0006, targets: [{ price: e + 0.0010, pct: 1 }], lots: 1 });
  });
  return R(page, () => { const o = window.__replay.session.book.orders[0]; return [o.entry, o.sl, o.targets[0].price]; });
}
const book = (page) => R(page, () => JSON.stringify(window.__replay.session.book));
// The page y of price `v` on pane k's chart.
async function yOn(page, k, v) {
  const box = await page.locator(k ? "#chart" + k : "#chart").boundingBox();
  const y = await R(page, ([k, v]) => {
    const r = window.__replay;
    return r.paneChart(k).convertToPixel([{ timestamp: r.session.clockTs * 1000, value: v }])[0].y;
  }, [k, v]);
  expect(y).toBeGreaterThan(10);
  expect(y).toBeLessThan(box.height - 40);
  return { x: box.x + box.width * 0.3, y: box.y + y };
}
async function press(page, pt) {
  await page.mouse.move(pt.x, pt.y); await page.mouse.down(); await page.mouse.up();
  await page.waitForTimeout(200);
}

test("the press that makes a pane active never moves an order line", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  const levels = await pendingOrder(page), before = await book(page);
  for (const v of levels) {
    await R(page, () => window.__replay.activate(0));
    await press(page, await yOn(page, 1, v));
    await expect(page.locator('.pane[data-k="1"]')).toHaveClass(/active/);
    expect(await book(page)).toBe(before);
  }
  // A second press on the now-active pane drags the stop as usual.
  const pt = await yOn(page, 1, levels[1]);
  await page.mouse.move(pt.x, pt.y); await page.mouse.down();
  await page.mouse.move(pt.x, pt.y + 25, { steps: 5 }); await page.mouse.up();
  await page.waitForTimeout(200);
  expect(await R(page, () => window.__replay.state().pending[0].res.sl)).toBeLessThan(levels[1]);
});

test("a click on an order line that does not move it changes nothing", async ({ page }) => {
  await open(page);
  const levels = await pendingOrder(page), before = await book(page);
  for (const v of levels) {
    await press(page, await yOn(page, 0, v));
    expect(await book(page)).toBe(before);
  }
});

// F2: with drawing sync off, one chart on screen shows every drawing of its symbol.
test("on a narrow screen standing in for pane 1, a new drawing stays shown with drawing sync off", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await page.locator("#chart1").click({ position: { x: 80, y: 80 } });
  await expect(page.locator('.pane[data-k="1"]')).toHaveClass(/active/);
  await sync(page, "syncDraw");
  await expect(page.locator("#syncDraw")).toHaveAttribute("aria-pressed", "false");
  await page.setViewportSize({ width: 800, height: 900 });
  await expect(page.locator("#panes.n1 .pane")).toHaveCount(1);
  await chartsReady(page);
  await arm(page, "horizontalStraightLine");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(() => R(page, () => window.__replay.drawings().length)).toBe(1);
  expect(await R(page, () => window.__replay.drawings()[0].pane)).toBe(1);
  await page.click("#next1");
  expect((await panes(page)).map((p) => p.drawings)).toEqual([1]);
  await expect(page.locator("#tree li")).toHaveCount(1);
  // Wide again: the drawing is on pane 1, where it was made, and only there.
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  expect((await panes(page)).map((p) => p.drawings)).toEqual([0, 1]);
});

test("a drawing made on pane 1 with drawing sync off is shown after going back to one chart", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await sync(page, "syncDraw");
  await R(page, () => window.__replay.activate(1));
  await arm(page, "horizontalStraightLine");
  const box = await page.locator("#chart1").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.4);
  await expect.poll(() => R(page, () => window.__replay.drawings().length)).toBe(1);
  expect((await panes(page)).map((p) => p.drawings)).toEqual([0, 1]);
  await layout(page, "1");
  expect((await panes(page)).map((p) => p.drawings)).toEqual([1]);
  await expect(page.locator("#tree li")).toHaveCount(1);
  await page.click("#next1");
  expect((await panes(page)).map((p) => p.drawings)).toEqual([1]);
});

test("the timeframe sync toggle can be pressed while a stored layout is still loading", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  // Hold every bar chunk back so the reload's first load is still running when the toggle is pressed.
  await page.route(/\/data\/[A-Z]+\/.*\.json$/, async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.continue();
  });
  await page.reload();
  await expect(page.locator("#veil")).toBeVisible();
  expect(await R(page, () => window.__replay.panes().map((p) => p.symbol))).toEqual([null, null]);
  await R(page, () => document.getElementById("syncTf").click());
  await expect(page.locator("#syncTf")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect((await panes(page)).map((p) => p.symbol)).toEqual(["EURUSD", "EURUSD"]);
});

test("with symbol sync on, every chart charts the loaded symbol after Load", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await sync(page, "syncSym");
  await page.selectOption("#symbol", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect((await panes(page)).map((p) => p.symbol)).toEqual(["GBPUSD", "GBPUSD"]);
  await page.fill("#start", "2025-03-11");
  await page.click("#load");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect(await R(page, () => window.__replay.start)).toBe("2025-03-11");
  expect((await panes(page)).map((p) => p.symbol)).toEqual(["GBPUSD", "GBPUSD"]);
});

test("with symbol and timeframe sync on, a link to another symbol and date charts it on every chart", async ({ page }) => {
  await open(page);
  await layout(page, "2");
  await page.selectOption("#paneSym1", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await sync(page, "syncSym");
  await sync(page, "syncTf");
  expect((await panes(page)).map((p) => [p.symbol, p.tf])).toEqual([["EURUSD", "5m"], ["EURUSD", "5m"]]);
  await page.goto("/app/?sym=GBPUSD&tf=15m&from=2025-03-11");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect((await panes(page)).map((p) => [p.symbol, p.tf])).toEqual([["GBPUSD", "15m"], ["GBPUSD", "15m"]]);
});
