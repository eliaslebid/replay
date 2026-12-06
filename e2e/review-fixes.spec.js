// Phase 2 whole-branch review: drawings past the last bar (C1), drawings shown only
// from the bar they were made on (R1), layout (I2, M1), fold-unit stepping (I3),
// symbol switch (I5) and fold-unit date labels (I6).
const { test, expect } = require("@playwright/test");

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
  await page.goto("/app/?" + (q || "sym=EURUSD&tf=5m&from=2025-03-03&at=200"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
async function draw(page, tool, pts) {
  await page.click('.rail button[data-tool="' + tool + '"]');
  const box = await page.locator("#chart").boundingBox();
  for (const [fx, fy] of pts) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(600);
  }
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const cursor = (page) => R(page, () => window.__replay.S.cursor);

test("C1: points right of the last bar keep their time through save, reload and a timeframe switch", async ({ page }) => {
  await open(page);
  await draw(page, "rectBox", [[0.5, 0.4], [0.92, 0.55]]);
  await draw(page, "longPosition", [[0.88, 0.5]]);   // one click: the entry, right of the last bar
  // Precondition: the box's second corner and the position's right edge really are right of the last charted bar.
  const live = await R(page, () => {
    const r = window.__replay, list = r.chart.getDataList();
    return r.drawings().map((d) => ({ ts: r.chart.getOverlayById(d.id).points[1].timestamp, last: list[list.length - 1].timestamp }));
  });
  for (const l of live) expect(l.ts).toBeGreaterThan(l.last);

  const check = () => R(page, () => {
    const r = window.__replay, list = r.chart.getDataList(), last = list.length - 1, lastTs = list[last].timestamp;
    return r.drawings().map((d) => {
      const ov = r.chart.getOverlayById(d.id);
      const px = r.chart.convertToPixel(ov.points);
      return {
        name: d.name, stored: d.points,
        finite: d.points.every((p) => Number.isFinite(p.timestamp) && Number.isFinite(p.value)),
        right: ov.points[1].timestamp > lastTs,
        x0: px[0].x, x1: px[1].x,
      };
    });
  });
  const before = await check();
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const after = await check();
  expect(after.map((a) => a.name)).toEqual(["rectBox", "longPosition"]);
  for (const a of after) {
    expect(a.finite).toBe(true);
    expect(a.right).toBe(true);
    expect(Number.isFinite(a.x1 - a.x0)).toBe(true);
    expect(a.x1 - a.x0).toBeGreaterThan(20);   // not collapsed onto the left edge
  }
  expect(after.map((a) => a.stored)).toEqual(before.map((b) => b.stored));
  await page.selectOption("#tf", "15m");
  await page.selectOption("#tf", "5m");
  const back = await check();
  expect(back[0].stored).toEqual(before[0].stored);
  expect(back[0].right).toBe(true);
});

test("R1: a drawing is shown only from the bar it was made on", async ({ page }) => {
  await open(page);
  await draw(page, "segment", [[0.4, 0.4], [0.6, 0.3]]);
  const d = await R(page, () => window.__replay.drawings()[0]);
  expect(d.madeAt).toBe(await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].time));
  const onChart = () => R(page, (id) => { const o = window.__replay.chart.getOverlayById(id); return !!o && o.visible; }, d.id);
  const c0 = await cursor(page);
  for (let i = 0; i < 5; i++) await page.click("#prev1");
  expect(await cursor(page)).toBe(c0 - 5);
  await expect(page.locator("#tree li")).toHaveCount(0);
  expect(await onChart()).toBe(false);
  for (let i = 0; i < 5; i++) await page.click("#next1");
  await expect(page.locator("#tree li")).toHaveCount(1);
  expect(await onChart()).toBe(true);
  // An earlier date of the same symbol never shows it.
  await page.fill("#start", "2025-02-24");
  await page.click("#load");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.start)).toBe("2025-02-24");
  await expect(page.locator("#tree li")).toHaveCount(0);
  expect(await onChart()).toBe(false);
  expect(await R(page, () => window.__replay.session.drawings.EURUSD.length)).toBe(1);
});

test("I2/M1: the volume pane and the time axis sit above the positions panel; the clock is readable", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  await page.click("#volBtn");
  // Lightweight Charts lays a new pane out on its next animation frame; until then it has no element.
  await expect.poll(() => R(page, () => window.__replay.chart.getSize("vol"))).not.toBeNull();
  const g = await R(page, () => {
    const c = document.getElementById("chart").getBoundingClientRect();
    const ch = window.__replay.chart, vol = ch.getSize("vol"), x = ch.getSize("x_axis_pane");
    const clock = document.getElementById("clock");
    return { volBottom: c.top + vol.top + vol.height, volH: vol.height, xBottom: c.top + x.top + x.height, xH: x.height,
      posTop: document.getElementById("positions").getBoundingClientRect().top,
      clockW: clock.clientWidth, clockFull: clock.scrollWidth };
  });
  expect(g.volH).toBeGreaterThan(40);
  expect(g.xH).toBeGreaterThan(10);
  expect(g.volBottom).toBeLessThanOrEqual(g.posTop + 1);
  expect(g.xBottom).toBeLessThanOrEqual(g.posTop + 1);
  expect(g.clockFull).toBeLessThanOrEqual(g.clockW + 1);
  expect(g.clockW).toBeGreaterThan(150);
});

test("I3: step = chart TF on W1 and MN lands on the first bar of the next candle, and back on the previous one's", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=1w&from=2025-03-03&at=600");
  await page.selectOption("#stepSel", "sync");
  const wk = (i, u) => R(page, ([i, u]) => window.ReplayTransform.bucketStart(window.__replay.S.bars[i].time, u), [i, u]);
  const c0 = await cursor(page), w0 = await wk(c0, "W");
  await page.click("#next1");
  await expect.poll(() => cursor(page)).not.toBe(c0);
  const c1 = await cursor(page), w1 = await wk(c1, "W");
  expect(w1).not.toBe(w0);
  expect(await wk(c1 - 1, "W")).toBe(w0);                   // the first bar of the new week
  expect(Math.abs(w1 - w0 - 7 * 86400)).toBeLessThanOrEqual(3600);
  await page.click("#prev1");
  expect(await cursor(page)).toBe(0);                       // the first bar of week w0 is the session's first bar
  await page.selectOption("#tf", "1M");
  const m0 = await wk(0, "M");
  await page.click("#next1");
  await expect.poll(() => cursor(page)).not.toBe(0);
  const c2 = await cursor(page);
  expect(await wk(c2, "M")).not.toBe(m0);
  expect(await wk(c2 - 1, "M")).toBe(m0);
});

test("I5: a symbol switch never writes drawings into the other symbol", async ({ page }) => {
  await open(page);
  await draw(page, "segment", [[0.4, 0.4], [0.6, 0.3]]);
  await page.keyboard.press("Meta+z");                     // redo side now holds the EURUSD segment
  expect(await R(page, () => window.__replay.session.drawings.EURUSD.length)).toBe(0);
  await page.click('.rail button[data-tool="rectBox"]');   // armed tool
  await page.route("**/data/GBPUSD/**", async (route) => { await new Promise((r) => setTimeout(r, 1200)); await route.continue(); });
  await page.selectOption("#symbol", "GBPUSD");
  await expect(page.locator("#veil")).toBeVisible();
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe("EURUSD");
  await page.keyboard.press("Meta+Shift+z");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  expect(await R(page, () => (window.__replay.session.drawings.GBPUSD || []).length)).toBe(0);
  expect(await R(page, () => window.__replay.session.drawings.EURUSD.length)).toBe(0);
  expect(await page.getAttribute('.rail button[data-tool="cursor"]', "aria-pressed")).toBe("true");
});

test("I6: D1/W1/MN candles are labelled with the FX day or month they trade; intraday is unchanged", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=1M&from=2025-03-03&at=600");
  // The text the chart shows for the last candle (crosshair and legend).
  const label = () => R(page, () => {
    const ch = window.__replay.chart, list = ch.getDataList(), ts = list[list.length - 1].timestamp;
    return { ts, text: ch.labelOf(ts), fx: window.ReplayCalendar.fxDayKey(ts / 1000 + 1) };
  });
  let l = await label();
  expect(new Date(l.ts).toISOString().slice(0, 16)).toBe("2025-02-28T22:00");   // the 17:00 New York boundary
  expect(l.text).toBe("2025-03");
  await page.selectOption("#tf", "1d");
  l = await label();
  expect(l.text).toBe(l.fx);
  expect(l.text).not.toBe(new Date(l.ts).toISOString().slice(0, 10));
  await page.selectOption("#tf", "5m");
  l = await label();
  expect(l.text).toBe(new Date(l.ts).toISOString().slice(0, 16).replace("T", " "));
});

test("M3: gold's volume keeps the feed's decimals instead of rounding to 0", async ({ page }) => {
  await open(page, "sym=XAUUSD&tf=5m&from=2025-03-03&at=600");
  const p = await R(page, () => window.__replay.chart.getPriceVolumePrecision());
  expect(p).toEqual({ price: 3, volume: 5 });
  await open(page, "sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  expect(await R(page, () => window.__replay.chart.getPriceVolumePrecision())).toEqual({ price: 5, volume: 2 });
});
