// The workspace laid out as a trading terminal: a toolbar with the symbol, a row of
// timeframes and the chart settings; the chart, with the replay bar and the quick order
// floating on it; a range bar; positions with the balance in their head.
const { test, expect } = require("@playwright/test");
const { arm } = require("./arm");

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
let errors;
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(() => { expect(errors).toEqual([]); });

async function open(page, q) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?" + (q || "sym=EURUSD&tf=5m&from=2025-03-03&at=600"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const tfButtons = (page) => R(page, () => [...document.querySelectorAll("#tfbar button")].map((b) => ({
  id: b.dataset.tf, text: b.textContent, on: b.getAttribute("aria-pressed") === "true", shown: b.offsetWidth > 0 })));

const M5_ALL = ["5m", "10m", "15m", "30m", "45m", "1h", "2h", "3h", "4h", "12h", "1d", "1w", "1M"];
const shownTf = async (page) => (await tfButtons(page)).filter((b) => b.shown);

test("the toolbar pins 5m, 15m, 1h, 4h and D; the arrow holds every timeframe; the one in use is pressed", async ({ page }) => {
  await open(page);
  const list = await tfButtons(page);
  // Every timeframe of the clock has a button in the markup, in list order; the pinned ones and the pressed one show.
  expect(list.map((b) => b.id)).toEqual(M5_ALL);
  expect((await shownTf(page)).map((b) => b.id)).toEqual(["5m", "15m", "1h", "4h", "1d"]);
  expect((await shownTf(page)).map((b) => b.text)).toEqual(["5m", "15m", "1h", "4h", "D"]);
  expect(list.filter((b) => b.on).map((b) => b.id)).toEqual(["5m"]);
  // The same thirteen sit behind the arrow, in order.
  expect(await R(page, () => [...document.getElementById("tf").options].map((o) => o.value))).toEqual(M5_ALL);

  await page.click('#tfbar button[data-tf="1h"]');
  expect(await R(page, () => window.__replay.S.tf)).toBe("1h");
  await expect(page.locator('#tfbar button[data-tf="1h"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator('#tfbar button[data-tf="5m"]')).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator("#tf")).toHaveValue("1h");
  await expect(page.locator("#chart .chartlegend .ltitle")).toHaveText("EURUSD · H1");
  // An hour of M5 bars is one candle: the series got shorter.
  const bars = await R(page, () => ({ charted: window.__replay.chart.getDataList().length, m5: window.__replay.S.context.length + window.__replay.S.cursor + 1 }));
  expect(bars.charted).toBeLessThan(bars.m5 / 6);

  // The list drives the buttons too, and the choice is kept across a reload.
  await page.selectOption("#tf", "1d");
  await expect(page.locator('#tfbar button[data-tf="1d"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#chart .chartlegend .ltitle")).toHaveText("EURUSD · D1");
  await page.goto("/app/");   // no ?tf= in the link: the session's own timeframe
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator('#tfbar button[data-tf="1d"]')).toHaveAttribute("aria-pressed", "true");
});

test("a session on the M1 clock pins 1m as well, and the arrow holds all sixteen", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=m1");
  const list = await tfButtons(page);
  expect(list.map((b) => b.text).slice(0, 4)).toEqual(["1m", "2m", "3m", "5m"]);
  expect(list.length).toBe(16);
  expect((await shownTf(page)).map((b) => b.id)).toEqual(["1m", "5m", "15m", "1h", "4h", "1d"]);
  expect(await R(page, () => [...document.getElementById("tf").options].map((o) => o.value))).toEqual(list.map((b) => b.id));
  await page.click('#tfbar button[data-tf="1m"]');
  expect(await R(page, () => window.__replay.S.tf)).toBe("1m");
  await expect(page.locator("#chart .chartlegend .ltitle")).toHaveText("EURUSD · M1");
});

test("at 1440 wide the toolbar and the range bar are one row each, the column reads toolbar, chart, range, positions, and the replay bar and the quick order float on the chart", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await open(page, "sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=m1");   // the M1 clock: the widest toolbar and step list
  const g = await R(page, () => {
    const box = (sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom, h: r.height, left: r.left, right: r.right, w: r.width }; };
    const inside = (sel, bar) => [...document.querySelectorAll(sel)].every((el) => {
      const r = el.getBoundingClientRect(), b = document.querySelector(bar).getBoundingClientRect();
      return r.width === 0 || (r.left >= b.left - 0.5 && r.right <= b.right + 0.5);
    });
    // one row: every child that shows sits on the first one's centre line
    const mid = (e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; };
    const kids = [...document.querySelectorAll("#replaybar > *")].filter((e) => e.offsetWidth > 0);
    return { top: box(".topbar"), rail: box(".rail"), chart: box("#panes"), range: box("#rangebar"), pos: box("#positions"), play: box("#replaybar"),
      quick: box("#quicktrade"), panel: box(".panel"), dock: box("#dock"), h: window.innerHeight, w: window.innerWidth,
      playOff: Math.max.apply(null, kids.map((e) => Math.abs(mid(e) - mid(kids[0])))),
      fit: inside(".topbar > *", ".topbar") && inside("#rangebar > *", "#rangebar") && inside("#replaybar > *", "#replaybar") && inside("#quicktrade > *", "#quicktrade") };
  });
  expect(g.top.h).toBeLessThanOrEqual(42);
  expect(g.range.h).toBeLessThanOrEqual(38);
  expect(g.play.h).toBeLessThanOrEqual(46);
  expect(g.playOff, "the replay bar is one row").toBeLessThanOrEqual(2);
  expect(g.fit).toBe(true);
  expect(g.top.top).toBe(0);
  expect(g.chart.top).toBeGreaterThanOrEqual(g.top.bottom - 0.5);
  expect(g.rail.top).toBeGreaterThanOrEqual(g.top.bottom - 0.5);
  expect(g.rail.right).toBeLessThanOrEqual(g.chart.left + 0.5);
  // the range bar directly under the charts, the positions under it and ending at the window's bottom
  expect(Math.abs(g.range.top - g.chart.bottom)).toBeLessThanOrEqual(0.5);
  expect(g.pos.top).toBeGreaterThanOrEqual(g.range.bottom - 0.5);
  expect(g.pos.bottom).toBeLessThanOrEqual(g.h + 0.5);
  expect(g.pos.bottom).toBeGreaterThanOrEqual(g.h - 0.5);
  // the replay bar inside the charts' rectangle, centred on it, 30px above its bottom
  expect(g.play.left).toBeGreaterThanOrEqual(g.chart.left - 0.5);
  expect(g.play.right).toBeLessThanOrEqual(g.chart.right + 0.5);
  expect(g.play.top).toBeGreaterThanOrEqual(g.chart.top - 0.5);
  expect(g.play.bottom).toBeLessThanOrEqual(g.chart.bottom + 0.5);
  expect(Math.abs((g.play.left + g.play.right) / 2 - (g.chart.left + g.chart.right) / 2)).toBeLessThanOrEqual(2);
  expect(Math.abs(g.chart.bottom - g.play.bottom - 30)).toBeLessThanOrEqual(1);
  // the quick order inside the charts' rectangle at its top-left, under the legend
  expect(g.quick.left).toBeGreaterThanOrEqual(g.chart.left - 0.5);
  expect(g.quick.top).toBeGreaterThanOrEqual(g.chart.top - 0.5);
  expect(g.quick.left - g.chart.left).toBeLessThanOrEqual(16);
  expect(g.quick.top - g.chart.top).toBeLessThanOrEqual(60);
  expect(g.quick.right).toBeLessThanOrEqual(g.chart.left + g.chart.w / 2);
  expect(g.quick.bottom).toBeLessThanOrEqual(g.chart.top + g.chart.h / 2);
  expect(g.panel.left).toBeGreaterThanOrEqual(g.chart.right - 0.5);
  expect(g.dock.left).toBeGreaterThanOrEqual(g.panel.right - 0.5);   // the dock to the right of the panel, inside the window
  expect(g.dock.right).toBeLessThanOrEqual(g.w + 0.5);
  expect(g.dock.w).toBeGreaterThan(30);
  expect(g.chart.h).toBeGreaterThan(500);
});

for (const width of [1440, 1300]) {
  test("at " + width + " wide a timeframe picked from the arrow shows as one more button in list order, and a pinned one hides it again", async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page);
    expect((await shownTf(page)).map((b) => b.id)).toEqual(["5m", "15m", "1h", "4h", "1d"]);
    await page.selectOption("#tf", "45m");
    expect(await R(page, () => window.__replay.S.tf)).toBe("45m");
    await expect(page.locator('#tfbar button[data-tf="45m"]')).toHaveAttribute("aria-pressed", "true");
    expect((await shownTf(page)).map((b) => b.id)).toEqual(["5m", "15m", "45m", "1h", "4h", "1d"]);
    expect((await shownTf(page)).filter((b) => b.on).map((b) => b.id)).toEqual(["45m"]);
    await page.selectOption("#tf", "1h");
    await expect(page.locator('#tfbar button[data-tf="1h"]')).toHaveAttribute("aria-pressed", "true");
    expect((await shownTf(page)).map((b) => b.id)).toEqual(["5m", "15m", "1h", "4h", "1d"]);
  });

  test("at " + width + " wide on the M1 clock the toolbar shows 1m, 5m, 15m, 1h, 4h and D, and an unpinned pick joins them in list order", async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, "sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=m1");
    expect((await shownTf(page)).map((b) => b.id)).toEqual(["1m", "5m", "15m", "1h", "4h", "1d"]);
    await page.selectOption("#tf", "3m");
    expect((await shownTf(page)).map((b) => b.id)).toEqual(["1m", "3m", "5m", "15m", "1h", "4h", "1d"]);
    await page.selectOption("#tf", "5m");
    expect((await shownTf(page)).map((b) => b.id)).toEqual(["1m", "5m", "15m", "1h", "4h", "1d"]);
  });
}

test("the range buttons set how much of the chart is on screen", async ({ page }) => {
  await open(page);
  const span = () => R(page, () => {
    const c = window.__replay.chart, v = c.visibleBars(), list = c.getDataList();
    return { first: v[0], last: v[1], n: list.length, hours: (list[v[1]].timestamp - list[v[0]].timestamp) / 3600000 };
  });
  // The chart applies a new range on its next frame.
  await page.click('#ranges button[data-range="1"]');
  await expect.poll(async () => (await span()).hours).toBeGreaterThan(20);
  const day = await span();
  expect(day.last).toBe(day.n - 1);
  expect(day.hours).toBeLessThanOrEqual(24);
  await page.click('#ranges button[data-range="5"]');
  await expect.poll(async () => (await span()).hours).toBeGreaterThan(4 * 24);
  expect((await span()).hours).toBeLessThanOrEqual(5 * 24);
  // All: as many bars as the narrowest candle allows (here more than the 1,440 of five days).
  await page.click('#ranges button[data-range="0"]');
  await expect.poll(async () => { const v = await span(); return v.last - v.first; }).toBeGreaterThan(1600);
  expect((await span()).last).toBe((await span()).n - 1);
});

test("the toolbar's undo and redo buttons do what ⌘Z and ⇧⌘Z do", async ({ page }) => {
  await open(page);
  await arm(page, "horizontalStraightLine");
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.waitForTimeout(250);
  const count = () => R(page, () => window.__replay.drawings().length);
  expect(await count()).toBe(1);
  await page.click("#undoBtn");
  expect(await count()).toBe(0);
  await page.click("#redoBtn");
  expect(await count()).toBe(1);
});

test("the replay controls sit in the replay bar and still drive the clock; the quick order is on the chart, the balance in the positions; the date, Load and the clock are in the range bar", async ({ page }) => {
  await open(page);
  for (const id of ["prev1", "play", "speed", "next1", "next10", "stepSel", "jumpSel"]) {
    expect(await R(page, (i) => !!document.getElementById(i).closest("#replaybar"), id), id).toBe(true);
  }
  for (const id of ["qBuy", "qSell", "qLots", "qBrackets"]) {
    expect(await R(page, (i) => !!document.getElementById(i).closest("#quicktrade"), id), id).toBe(true);
  }
  expect(await R(page, () => !!document.getElementById("acct").closest("#positions"))).toBe(true);
  expect(await R(page, () => document.getElementById("quickbar"))).toBeNull();
  for (const id of ["ranges", "start", "load", "random", "clock", "tz", "scaleBtns"]) {
    expect(await R(page, (i) => !!document.getElementById(i).closest("#rangebar"), id), id).toBe(true);
  }
  const c0 = await R(page, () => window.__replay.S.cursor);
  await page.click("#next1");
  await page.click("#next10");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0 + 11);
  await expect(page.locator("#clock")).toContainText("bar " + (c0 + 12));
});
