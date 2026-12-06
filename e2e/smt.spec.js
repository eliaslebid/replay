// The dollar index pane and SMT divergence, on EURUSD M15, 30 November 2026: the London high
// takes the 04:45 high at 09:00 while the index holds its low.
const { test, expect } = require("@playwright/test");
const { chartsReady } = require("./ready");
const R = (page, fn, arg) => page.evaluate(fn, arg);
let errors;
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
});
test.afterEach(() => { expect(errors).toEqual([]); });
test.use({ viewport: { width: 1500, height: 900 } });

const u = (s) => Date.parse(s) / 1000;
const SWING = u("2026-11-30T04:45:00Z"), SWEEP = u("2026-11-30T09:00:00Z"), MARK = "smt:" + SWING + ":high";
// at= counts M5 bars from 00:00 on the 30th: 96 is 08:00, 120 is 10:00.
async function open(page, query) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("kept")) { localStorage.clear(); sessionStorage.setItem("kept", "1"); } });
  await page.goto("/app/?" + (query || "sym=EURUSD&tf=15m&from=2026-11-30&at=120"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await chartsReady(page);
}
const panes = (page) => R(page, () => window.__replay.panes());
const shown = (page, k) => async () => (await panes(page))[k || 0].refShown;
async function dxyOn(page) {
  await page.click("#dxyBtn");
  await expect.poll(shown(page), { timeout: 15000 }).toBeGreaterThan(0);
}
async function smtOn(page) {
  await page.click("#indBtn");
  await page.check("#indSmt");
  await page.keyboard.press("Escape");
}
/* The parts of the active chart, once the index pane has been laid out (the chart makes a
   pane's element on a later frame than the series). */
async function parts(page) {
  const read = () => R(page, () => { const c = window.__replay.chart;
    return { vol: c.getSize("vol"), ref: c.getSize("ref"), candle: c.getSize("candle_pane"), n: c.referenceCount() }; });
  await expect.poll(async () => { const t = await read(); return !!t.ref && t.ref.height > 0; }).toBe(true);
  return read();
}
const smtMarks = (page) => R(page, () => window.__replay.ind().filter((o) => o.k === "smt"));

test("the DXY button shows the dollar index in its own pane under the candles, and takes it away", async ({ page }) => {
  await open(page);
  await expect(page.locator("#dxyBtn")).toBeEnabled();
  await expect(page.locator("#dxyBtn")).toHaveAttribute("aria-pressed", "false");
  expect((await panes(page))[0].refShown).toBe(0);
  expect(await R(page, () => window.__replay.chart.getSize("ref"))).toBeNull();

  await dxyOn(page);
  await expect(page.locator("#dxyBtn")).toHaveAttribute("aria-pressed", "true");
  const size = await parts(page);
  expect(size.ref.height).toBeGreaterThan(80);
  expect(size.ref.top).toBeGreaterThanOrEqual(size.candle.top + size.candle.height - 1);
  expect(await R(page, () => window.__replay.chart.referenceLegend())).toMatch(/^DXY · M15 {2}O 104\.\d{3} {2}H 104\.\d{3} {2}L 104\.\d{3} {2}C 104\.\d{3}$/);

  await page.click("#dxyBtn");
  await expect.poll(shown(page)).toBe(0);
  expect(await R(page, () => window.__replay.chart.getSize("ref"))).toBeNull();
  expect(await R(page, () => window.__replay.ref())).toBeNull();   // nothing needs it: it is dropped
});

test("the index moves on the session clock, never ahead of it, and steps back with it", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  const snap = () => R(page, () => {
    const r = window.__replay, v = r.S, d = v.ref.display;
    return { clock: r.session.clockTs, bar: v.ref.bars[v.ref.cursor].time, base: v.ref.base, candle: d[d.length - 1].time,
      pairCandle: v.display[v.display.length - 1].time, len: d.length, charted: r.chart.referenceCount() };
  });
  const a = await snap();
  expect(a.base).toBe(300);
  expect(a.bar).toBe(a.clock);            // the index trades at 10:00: its newest bar is the clock's
  expect(a.candle).toBe(a.pairCandle);    // folded into the same M15 candle
  for (let k = 0; k < 3; k++) {
    await page.click("#next10");
    const b = await snap();
    expect(b.bar).toBe(b.clock);
    expect(b.candle).toBe(b.pairCandle);
    expect(b.charted).toBeGreaterThan(a.charted);
  }
  const before = await snap();
  await page.click("#prev1");
  const after = await snap();
  expect(after.clock).toBe(before.clock - 300);
  expect(after.bar).toBe(after.clock);
  // Every candle in the pane is one of the chart's own candles: the index adds no time of its own.
  expect(after.charted).toBeLessThanOrEqual(after.len);
});

test("the dollar index is not a symbol: it cannot be charted, traded or added to the session", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  expect(await page.locator("#symbol option").allTextContents()).not.toContain("DXY");
  const s = await R(page, () => ({ symbols: window.__replay.session.symbols, ser: Object.keys(window.__replay.SER()),
    listed: window.__replay.D.manifest.instruments.map((i) => i.symbol), ref: window.__replay.ref().inst.symbol }));
  expect(s.symbols).toEqual(["EURUSD"]);
  expect(s.ser).toEqual(["EURUSD"]);
  expect(s.listed).not.toContain("DXY");
  expect(s.ref).toBe("DXY");
});

test("SMT marks the 04:45 high taken at 09:00 while the index held its low, on both panes", async ({ page }) => {
  await open(page);
  await smtOn(page);
  await expect.poll(async () => (await smtMarks(page)).map((o) => o.id), { timeout: 15000 }).toContain(MARK);
  const mark = (await smtMarks(page)).find((o) => o.id === MARK);
  expect(mark).toMatchObject({ dir: "bear", price: 1.09248, from: SWING, to: SWEEP, text: "SMT" });
  // Switching SMT on brought the index pane with it, and the held level is drawn there.
  await expect(page.locator("#dxyBtn")).toHaveAttribute("aria-pressed", "true");
  const p = (await panes(page))[0];
  expect(p.refShown).toBeGreaterThan(0);
  expect(p.refInd).toBeGreaterThan(0);
  const held = await R(page, (id) => window.__replay.S.refInd.find((o) => o.id === id), MARK);
  expect(held).toMatchObject({ dir: "bear", price: 104.039, to: SWEEP });

  // The pane can go while the marks stay on the candles.
  await page.click("#dxyBtn");
  await expect.poll(shown(page)).toBe(0);
  expect((await smtMarks(page)).map((o) => o.id)).toContain(MARK);
  expect((await panes(page))[0].refInd).toBe(0);
  // With SMT off as well, nothing is left and the index is dropped.
  await page.click("#indBtn");
  await page.uncheck("#indSmt");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await smtMarks(page)).length).toBe(0);
  expect(await R(page, () => window.__replay.ref())).toBeNull();
});

test("an SMT mark appears with the candle that takes the swing, not before", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=15m&from=2026-11-30&at=96");   // 08:00
  await smtOn(page);
  await expect.poll(shown(page), { timeout: 15000 }).toBeGreaterThan(0);
  let seen = false;
  for (let k = 0; k < 5; k++) {
    const st = await R(page, () => ({ now: window.__replay.session.clockTs,
      marks: window.__replay.ind().filter((o) => o.k === "smt").map((o) => ({ id: o.id, to: o.to })) }));
    for (const m of st.marks) expect(m.to).toBeLessThanOrEqual(st.now);
    const has = st.marks.some((m) => m.id === MARK);
    if (st.now < SWEEP) expect(has).toBe(false);
    if (st.now >= SWEEP + 900) expect(has).toBe(true);
    seen = seen || has;
    await page.click("#next10");
  }
  expect(seen).toBe(true);
});

test("each chart of a layout has its own index pane, at its own timeframe", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await page.selectOption("#layoutSel", "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  await chartsReady(page);
  await expect.poll(shown(page, 1), { timeout: 15000 }).toBeGreaterThan(0);
  const list = await panes(page);
  expect(list.map((p) => p.tf)).toEqual(["15m", "5m"]);
  expect(list[1].ref).toBeGreaterThan(list[0].ref);   // more M5 candles than M15 ones
  const legends = await R(page, () => [0, 1].map((k) => window.__replay.paneChart(k).referenceLegend().split("  ")[0]));
  expect(legends).toEqual(["DXY · M15", "DXY · M5"]);
  await page.click("#next10");
  const moved = await panes(page);
  expect(moved[1].refShown).toBeGreaterThan(list[1].refShown);
});

test("volume sits above the index pane, whichever is switched on first", async ({ page }) => {
  await open(page);
  await dxyOn(page);
  await page.click("#volBtn");
  await expect.poll(() => R(page, () => !!window.__replay.chart.getSize("vol"))).toBe(true);
  let t = await parts(page);
  expect(t.vol.top).toBeLessThan(t.ref.top);
  expect(t.candle.top).toBeLessThan(t.vol.top);
  // Volume keeps about its 90 px, the index about three tenths of the chart, the candles the rest.
  expect(Math.abs(t.vol.height - 90)).toBeLessThan(15);
  expect(t.ref.height).toBeGreaterThan(150);
  expect(t.candle.height).toBeGreaterThan(t.ref.height);
  expect(t.n).toBeGreaterThan(0);
  await page.click("#volBtn");
  await expect.poll(() => R(page, () => window.__replay.chart.getSize("vol"))).toBeNull();
  t = await parts(page);
  expect(t.ref.height).toBeGreaterThan(80);
  expect(t.n).toBeGreaterThan(0);
});

test("both settings survive a reload", async ({ page }) => {
  await open(page);
  await smtOn(page);
  await expect.poll(shown(page), { timeout: 15000 }).toBeGreaterThan(0);
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await expect.poll(shown(page), { timeout: 15000 }).toBeGreaterThan(0);
  await expect(page.locator("#dxyBtn")).toHaveAttribute("aria-pressed", "true");
  await page.click("#indBtn");
  await expect(page.locator("#indSmt")).toBeChecked();
  expect((await smtMarks(page)).map((o) => o.id)).toContain(MARK);
});

test("on the 1-minute clock the index runs on its own 1-minute bars", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=1m&from=2026-11-30&clk=m1");
  await dxyOn(page);
  const s = await R(page, () => { const r = window.__replay, v = r.S; return { clock: r.session.clock, base: v.ref.base, bar: v.ref.bars[v.ref.cursor].time, now: r.session.clockTs }; });
  expect(s.clock).toBe("m1");
  expect(s.base).toBe(60);
  expect(s.bar).toBe(s.now);
  await page.click("#next1");
  const t = await R(page, () => { const r = window.__replay, v = r.S; return { bar: v.ref.bars[v.ref.cursor].time, now: r.session.clockTs }; });
  expect(t.now).toBe(s.now + 60);
  expect(t.bar).toBe(t.now);
});

test("a data set without the dollar index leaves both controls off, with the reason", async ({ page }) => {
  await page.route("**/data/manifest.json", async (route) => {
    const res = await route.fetch(), m = await res.json();
    delete m.reference;
    await route.fulfill({ response: res, json: m });
  });
  await open(page);
  await expect(page.locator("#dxyBtn")).toBeDisabled();
  await expect(page.locator("#dxyBtn")).toHaveAttribute("title", "This data set has no dollar index.");
  await page.click("#indBtn");
  await expect(page.locator("#indSmt")).toBeDisabled();
});
