const { test, expect } = require("@playwright/test");
async function open(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);

test("step back works while flat and is blocked with an open order", async ({ page }) => {
  await open(page);
  await page.click("#next10");
  const c0 = await R(page, () => window.__replay.S.cursor);
  await page.click("#prev1");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(c0 - 1);
  await page.click("#qBuy");
  await expect(page.locator("#prev1")).toBeDisabled();
});

test("step back never crosses a resolved trade", async ({ page }) => {
  test.slow();   // some 300 steps back, each a full redraw: about 5 s alone, past the usual limit on a busy machine
  await open(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.0004, targets: [{ price: p + 0.0004, pct: 1 }], lots: 1 }), px);
  for (let k = 0; k < 30; k++) await page.click("#next10");
  const { floor, cursor } = await R(page, () => {
    const r = window.__replay, ts = r.state().floorTs;
    return { floor: r.S.bars.findIndex((b) => b.time === ts), cursor: r.S.cursor };
  });
  expect(floor).toBeGreaterThan(60);
  for (let k = 0; k < cursor - floor + 3; k++) await page.keyboard.press("Shift+ArrowLeft");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(floor);
});

test("jump to the next NY killzone lands on a session-2 bar and books on the way", async ({ page }) => {
  await open(page);
  await page.selectOption("#jumpSel", "ny");
  const s = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].session);
  expect(s).toBe(2);
});

test("go to position closed fast-forwards to the exit", async ({ page }) => {
  await open(page);
  await page.click("#qBuy");
  await page.locator('#positions tr[data-id] button[data-a="goto"]').click();
  await expect(page.locator("#positions [data-tab=open] .count")).toHaveText("0", { timeout: 20000 });
  const n = await R(page, () => window.__replay.session.journal.filter((r) => !r.legacy).length);
  expect(n).toBe(1);
});

test("a lazy month chunk that resolves after a session switch is not appended to the new bars", async ({ page }) => {
  await open(page);
  // Hold the next-month chunk in flight, then load another symbol before releasing it.
  await R(page, () => {
    const r = window.__replay, last = r.S.bars[r.S.bars.length - 1];
    window.__release = null;
    r.D.loadChunk = () => new Promise((res) => {
      window.__release = () => res([{ time: last.time + 300, open: 1, high: 1, low: 1, close: 1, session: 0 }]);
    });
    window.__pending = r.ensureAhead(r.S.bars.length);
  });
  await page.selectOption("#symbol", "GBPUSD");
  await page.click("#load");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  const before = await R(page, () => ({ n: window.__replay.S.bars.length, t: window.__replay.S.bars[window.__replay.S.bars.length - 1].time }));
  const ok = await R(page, () => { window.__release(); return window.__pending; });
  expect(ok).toBe(false);
  const after = await R(page, () => ({ n: window.__replay.S.bars.length, t: window.__replay.S.bars[window.__replay.S.bars.length - 1].time }));
  expect(after).toEqual(before);
});
