const { test, expect } = require("@playwright/test");
const R = (page, fn, arg) => page.evaluate(fn, arg);
const URL0 = "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60";

async function openFresh(page, url) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url || URL0);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  return errors;
}
const close = (page) => R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);

test("C1: BE is hidden while underwater and refused if forced; a stop dragged through price snaps back", async ({ page }) => {
  const errors = await openFresh(page);
  // Find a bar ahead whose close is below the one we buy at, then go there.
  const target = await R(page, () => {
    const S = window.__replay.S, p = S.bars[S.cursor].close;
    for (let i = S.cursor + 1; i < S.bars.length; i++) if (S.bars[i].close < p - 0.0003) return i;
    return -1;
  });
  expect(target).toBeGreaterThan(0);
  const px = await close(page);
  const id = await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.05, targets: [{ price: p + 0.05, pct: 1 }], lots: 1 }), px);
  await R(page, (t) => window.__replay.advanceTo(t, null), target);
  await expect(page.locator("#positions [data-a=be]")).toHaveCount(0);
  await R(page, (i) => window.__replay.act(i, "be", null), id);
  await expect(page.locator("#toast")).toContainText("in profit");
  expect(await R(page, () => window.__replay.session.book.orders[0].actions.length)).toBe(0);

  const now = await close(page);
  await R(page, ([i, v]) => window.__replay.onLineDrag(i, "sl", v), [id, now + 0.0005]);
  await expect(page.locator("#toast")).toContainText("That stop is through the current price — use Close.");
  expect(await R(page, () => window.__replay.session.book.orders[0].actions.length)).toBe(0);
  expect(await R(page, () => window.__replay.S.linesSig)).not.toBeNull();
  await R(page, ([i, v]) => window.__replay.onLineDrag(i, "tp0", v), [id, now - 0.0005]);
  await expect(page.locator("#toast")).toContainText("target is through the current price");
  expect(await R(page, () => window.__replay.session.book.orders[0].actions.length)).toBe(0);
  expect(errors).toEqual([]);
});

test("C1/minor 5: a dragged resting entry re-places with the order's own costs and is checked against its stop", async ({ page }) => {
  await openFresh(page);
  const px = await close(page);
  const off = await R(page, () => window.__replay.Co.snapshot("off"));
  const id = await R(page, ([p, c]) => window.__replay.place({ dir: "long", type: "limit", entry: p - 0.002, sl: p - 0.003,
    targets: [{ price: p + 0.002, pct: 1 }], lots: 1, costs: c }), [px, off]);
  await R(page, ([i, v]) => window.__replay.onLineDrag(i, "entry", v), [id, px - 0.0035]);
  await expect(page.locator("#toast")).toContainText("stop must sit below the entry");
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(1);
  await R(page, ([i, v]) => window.__replay.onLineDrag(i, "entry", v), [id, px - 0.0015]);
  const orders = await R(page, () => window.__replay.session.book.orders);
  expect(orders.length).toBe(2);
  expect(orders[1].costs.name).toBe("off");
  expect(orders[1].entry).toBeCloseTo(px - 0.0015, 9);
});

test("C2: reload past the initial window keeps the cursor and the order placed there", async ({ page }) => {
  const errors = await openFresh(page);
  const initial = await R(page, () => window.__replay.S.bars.length);
  await R(page, async (n) => { await window.__replay.ensureAhead(n); await window.__replay.advanceTo(n + 200, null); }, initial);
  const cursor = await R(page, () => window.__replay.S.cursor);
  expect(cursor).toBeGreaterThan(initial);
  const px = await close(page);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "limit", entry: p - 0.2, sl: p - 0.21, targets: [{ price: p + 0.2, pct: 1 }], lots: 1 }), px);
  await expect(page.locator("#positions [data-tab=pending] .count")).toHaveText("1");

  await page.goto(URL0);
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.cursor)).toBe(cursor);
  await expect(page.locator("#positions [data-tab=pending] .count")).toHaveText("1");
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(await R(page, (c) => window.__replay.S.bars[c].time, cursor));
  expect(errors).toEqual([]);
});

test("C2: a share link whose at= is beyond the initial window opens on that bar", async ({ page }) => {
  await openFresh(page);
  const initial = await R(page, () => window.__replay.S.bars.length);
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=" + (initial + 500));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.cursor)).toBe(initial + 500);
});

test("minor 3: ?at=abc is ignored instead of producing a NaN cursor", async ({ page }) => {
  const errors = await openFresh(page, "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=abc");
  const c = await R(page, () => window.__replay.S.cursor);
  expect(Number.isFinite(c)).toBe(true);
  await expect(page.locator("#clock")).toContainText("bar " + (c + 1));
  expect(errors).toEqual([]);
});

test("I3: risk-of-current sizing uses the header balance after Load", async ({ page }) => {
  await openFresh(page);
  const px = await close(page);
  const id = await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [{ price: p + 0.01, pct: 1 }], lots: 5 }), px);
  await page.click("#next10");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  const bal = await R(page, () => window.__replay.session.startBalance +
    window.__replay.session.journal.reduce((a, r) => a + r.cash, 0));
  expect(Math.abs(bal - 100000)).toBeGreaterThan(1);
  await page.fill("#start", "2025-04-07");
  await page.click("#load");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.selectOption("#sizeMode", "pct");
  await page.fill("#sizeValue", "1");
  await page.selectOption("#riskBase", "current");
  await page.selectOption("#slMode", "pips");
  await page.fill("#slValue", "10");
  const lots = Math.floor((bal * 0.01) / (10 * 10) / 0.01 + 1e-9) / 100;
  await expect(page.locator("#sizing")).toContainText(lots.toFixed(2) + " lots");
});

test("6a: quick risk buttons set % risk sizing", async ({ page }) => {
  await openFresh(page);
  await page.selectOption("#sizeMode", "lots");
  for (const v of ["0.25", "0.5", "1", "2"]) {
    await page.click("#riskQuick button[data-risk='" + v + "']");
    await expect(page.locator("#sizeMode")).toHaveValue("pct");
    await expect(page.locator("#sizeValue")).toHaveValue(v);
  }
});

test("6b: an order carries the placement bar's killzone tag into the journal", async ({ page }) => {
  await openFresh(page);
  const idx = await R(page, () => {
    const S = window.__replay.S;
    for (let i = S.cursor + 1; i < S.bars.length; i++) if (S.bars[i].session === 1) return i;
    return -1;
  });
  await R(page, (t) => window.__replay.advanceTo(t, null), idx);
  const px = await close(page);
  const id = await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1 }), px);
  expect(await R(page, () => window.__replay.session.book.orders[0].session)).toBe("LO");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  expect(await R(page, () => window.__replay.session.journal[0].session)).toBe("LO");
  // Off-session bar -> null; a ticket-supplied session wins.
  const off = await R(page, () => {
    const S = window.__replay.S;
    for (let i = S.cursor + 1; i < S.bars.length; i++) if (!S.bars[i].session) return i;
    return -1;
  });
  await R(page, (t) => window.__replay.advanceTo(t, null), off);
  const p2 = await close(page);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1 }), p2);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1, session: "NY" }), p2);
  expect(await R(page, () => window.__replay.session.book.orders.map((o) => o.session))).toEqual(["LO", null, "NY"]);
});
