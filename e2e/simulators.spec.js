const { test, expect } = require("@playwright/test");
const R = (page, fn, arg) => page.evaluate(fn, arg);

test("the simulators re-run the engine on the stored trade, and say so", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  // Three trades with a 10-pip stop and a 2R target; run each to its exit.
  for (let k = 0; k < 3; k++) {
    await R(page, (d) => {
      const r = window.__replay, p = r.S.bars[r.S.cursor].close, s = d ? 1 : -1;
      r.place({ dir: d ? "long" : "short", type: "market", entry: p, sl: p - s * 0.001, targets: [{ price: p + s * 0.002, pct: 1 }], lots: 1 });
    }, k % 2 === 0);
    for (let i = 0; i < 60 && (await R(page, () => window.__replay.state().open.length)); i++) await page.click("#next10");
    await page.click("#next10");
  }
  const rows = await R(page, () => window.__replay.session.journal);
  expect(rows.length).toBe(3);

  await page.click('a[href="analytics/"]');
  await expect(page.locator("#count")).toHaveText("3 trades");
  await expect(page.locator("#simNote")).toContainText("re-priced on the bars with the same engine");
  await expect(page.locator("#mcText")).toContainText("At least 5 trades");

  // What the page must report: the engine's own answer, computed here from the same inputs.
  const want = await R(page, async () => {
    const rows = ReplayStats.collect([ReplaySessions.get(localStorage, JSON.parse(localStorage.getItem("smcreplay.sessions.v1")).current)]);
    await ReplayData.init();
    const load = (sym, months) => Promise.all(months.map((m) => ReplayData.loadChunk(sym, m))).then((parts) => [].concat.apply([], parts));
    const stop = await ReplaySim.run(rows, load, { stopScale: 0.5 });
    const same = await ReplaySim.run(rows, load, { stopScale: 1 });
    const rr = await ReplaySim.run(rows, load, { rr: 1 });
    return { stop: stop.simR, same: same.simR, base: same.baseR, rr: rr.simR, n: same.n };
  });
  expect(want.n).toBe(3);
  expect(Math.abs(want.same - want.base)).toBeLessThan(1e-9);   // as placed == what the journal booked
  const sign = (v) => (v >= 0 ? "+" : "−") + Math.abs(v).toFixed(2) + "R";

  await page.locator("#simStop").fill("50");
  await page.click("#simStopRun");
  await expect(page.locator("#simStopOut")).toContainText("Re-priced 3 trades");
  await expect(page.locator("#simStopOut")).toContainText(sign(want.stop));
  await page.locator("#simRR").fill("1");
  await page.click("#simRRRun");
  await expect(page.locator("#simRROut")).toContainText(sign(want.rr));
  expect(errors).toEqual([]);
});
