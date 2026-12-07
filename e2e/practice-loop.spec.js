const { test, expect } = require("@playwright/test");
const { panel } = require("./panel");

async function open(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  return errors;
}
const R = (page, fn, arg) => page.evaluate(fn, arg);

test("two positions at once, both visible in the positions panel", async ({ page }) => {
  const errors = await open(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.001, targets: [{ price: p + 0.002, pct: 1 }], lots: 1 }), px);
  await R(page, (p) => window.__replay.place({ dir: "short", type: "limit", entry: p + 0.0008, sl: p + 0.0018, targets: [{ price: p - 0.0012, pct: 1 }], lots: 1 }), px);
  await expect(page.locator("#positions [data-tab=open] .count")).toHaveText("1");
  await expect(page.locator("#positions [data-tab=pending] .count")).toHaveText("1");
  expect(errors).toEqual([]);
});

test("balance = start + booked journal cash, to the cent", async ({ page }) => {
  await open(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.0005, targets: [{ price: p + 0.0005, pct: 1 }], lots: 1 }), px);
  for (let k = 0; k < 40; k++) await page.click("#next10");
  const { bal, start, sum } = await R(page, () => {
    const s = window.__replay.session;
    return { bal: window.__replay.state().realized + s.startBalance, start: s.startBalance,
      sum: s.journal.filter((r) => !r.legacy).reduce((a, r) => a + r.cash, 0) };
  });
  expect(Math.abs(bal - (start + sum))).toBeLessThan(0.005);
  expect(await R(page, () => window.__replay.session.journal.filter((r) => !r.legacy).length)).toBe(1);
  await expect(page.locator("#acct .bal")).toContainText((Math.round(bal * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }));
});

// Fresh storage once, then plain navigations so the saved session survives reloads.
async function openFresh(page, url) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  return errors;
}
const URL0 = "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60";

test("reload with another ?sym while a position is open keeps the saved session", async ({ page }) => {
  const errors = await openFresh(page, URL0);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [{ price: p + 0.01, pct: 1 }], lots: 1 }), px);
  await page.click("#next10");
  const cursor = await R(page, () => window.__replay.S.cursor);
  expect(cursor).toBe(70);

  await page.goto("/app/?sym=GBPUSD&tf=5m&from=2025-04-01&at=20");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#toast")).toContainText("You have open orders in EURUSD 2025-03-03");
  await expect(page.locator("#symbol")).toHaveValue("EURUSD");
  await expect(page.locator("#start")).toHaveValue("2025-03-03");
  await expect(page.locator("#positions [data-tab=open] .count")).toHaveText("1");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(cursor);
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(1);

  // Same session, lower ?at=: forward-only time, the cursor is not rewound.
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=0");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.cursor)).toBe(cursor);
  await expect(page.locator("#positions [data-tab=open] .count")).toHaveText("1");
  expect(errors).toEqual([]);
});

test("typing a date without Load does not retarget the saved session", async ({ page }) => {
  await openFresh(page, URL0);
  await page.fill("#start", "2025-04-07");
  await page.click("#next1");
  expect(await R(page, () => window.__replay.session.start)).toBe("2025-03-03");
});

test("closing a position by click during Auto books it exactly once", async ({ page }) => {
  const errors = await open(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.02, targets: [{ price: p + 0.02, pct: 1 }], lots: 1 }), px);
  await page.click("#play");
  await expect(page.locator("#play")).toHaveText("Pause");
  await page.waitForTimeout(800);          // a few auto steps rebuild the row
  await page.locator("#positions [data-a=close]").click();
  await expect.poll(() => R(page, () => window.__replay.state().open.length)).toBe(0);
  await page.waitForTimeout(800);          // more bars must not book it again
  const rows = await R(page, () => window.__replay.session.journal.filter((r) => !r.legacy));
  expect(rows.length).toBe(1);
  expect(rows[0].reason).toBe("close");
  await expect(page.locator("#play")).toHaveText("Auto");   // booking stopped autoplay
  expect(errors).toEqual([]);
});

test("stepping leaves the panel DOM and order lines alone when nothing changed", async ({ page }) => {
  await open(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await R(page, (p) => window.__replay.place({ dir: "long", type: "limit", entry: p - 0.05, sl: p - 0.051, targets: [{ price: p - 0.04, pct: 1 }], lots: 1 }), px);
  await page.click("#positions [data-tab=pending]");
  await R(page, () => {
    document.querySelector("#ptable table").__tag = 1;
    window.__replay.__lines = JSON.stringify(window.__replay.S.lines);
  });
  await page.click("#next10");
  expect(await R(page, () => [!!document.querySelector("#ptable table").__tag, JSON.stringify(window.__replay.S.lines) === window.__replay.__lines])).toEqual([true, true]);
});

test("ticket: 50/50 ladder books two legs", async ({ page }) => {
  await open(page);
  await page.fill("#slValue", "8");
  await page.click("#addLeg");
  await page.locator("#legs .leg").nth(0).locator(".lv").fill("1");
  await page.locator("#legs .leg").nth(1).locator(".lv").fill("2");
  await page.click("#enter");
  const placed = await R(page, () => window.__replay.session.book.orders[0]);
  expect(placed.targets.map((t) => t.pct)).toEqual([0.5, 0.5]);
  const risk = Math.abs(placed.entry - placed.sl);
  expect(Math.abs(placed.targets[0].price - (placed.entry + risk))).toBeLessThan(1e-9);
  expect(Math.abs(placed.targets[1].price - (placed.entry + 2 * risk))).toBeLessThan(1e-9);
  for (let k = 0; k < 60; k++) await page.click("#next10");
  const legs = await R(page, () => {
    const st = window.__replay.state();
    const all = st.closed.concat(st.open);
    return all.length ? all[0].res.legs.map((l) => l.reason) : [];
  });
  expect(legs.length).toBeGreaterThan(0);
  if (legs.includes("partial")) expect(legs[0]).toBe("partial");
});

test("ticket: auto-BE arms and books a BE exit or a target", async ({ page }) => {
  await open(page);
  await page.fill("#slValue", "6");
  await page.check("#beOn");
  await page.click("#enter");
  const placedBe = await R(page, () => window.__replay.session.book.orders[0]);
  expect(placedBe.be).not.toBeNull();
  expect(Math.abs(placedBe.be.trigger - (placedBe.entry + Math.abs(placedBe.entry - placedBe.sl)))).toBeLessThan(1e-9);
  expect(placedBe.be.offsetPips).toBe(0);
  for (let k = 0; k < 60; k++) await page.click("#next10");
  const res = await R(page, () => {
    const st = window.__replay.state();
    const x = st.closed.concat(st.open)[0];
    return { armed: x.res.beArmedIdx, reason: x.res.reason, fill: x.res.rawFill, exit: x.res.exitLevel };
  });
  if (res.armed >= 0 && /be/.test(res.reason || "")) expect(Math.abs(res.exit - res.fill)).toBeLessThan(1e-9);
});

test("quick bar: one-click buy at the quantity box size", async ({ page }) => {
  await open(page);
  await page.fill("#qLots", "0.5");
  await page.click("#qBuy");
  const lots = await R(page, () => window.__replay.state().open[0].order.lots);
  expect(lots).toBe(0.5);
});

test("ticket rejects a long limit above price", async ({ page }) => {
  await open(page);
  await page.click('#typeseg button[data-type="limit"]');
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  await page.fill("#entry", String((px + 0.002).toFixed(5)));
  await expect(page.locator("#ticketError")).toContainText("below");
});

test("ticket: tags and model are stored on the placed order", async ({ page }) => {
  await open(page);
  await page.fill("#slValue", "8");
  await page.fill("#tags", "a,b");
  await page.selectOption("#model", "OFC");
  await page.click("#enter");
  const o = await R(page, () => window.__replay.session.book.orders[0]);
  expect(o.tags).toEqual(["a", "b"]);
  expect(o.model).toBe("OFC");
});

test("cost preset is snapshotted per order and shown in the journal", async ({ page }) => {
  await open(page);
  await panel(page, "account");
  await page.selectOption("#costPreset", "off");
  await page.click("#qBuy");
  await page.locator('#positions tr[data-id] button[data-a="close"]').click();
  await expect(page.locator("#tradelog tr").first()).toContainText("off");
  await page.selectOption("#costPreset", "research");
  await page.click("#qSell");
  await page.locator('#positions tr[data-id] button[data-a="close"]').click();
  await panel(page, "journal");
  await expect(page.locator("#mixedWarn")).toBeVisible();
});

test("starting balance is editable only while flat", async ({ page }) => {
  await open(page);
  await panel(page, "account");
  await page.fill("#startBal", "50000");
  await page.locator("#startBal").blur();
  await expect(page.locator("#acct .bal")).toContainText("50,000.00");
  await page.click("#qBuy");
  await expect(page.locator("#startBal")).toBeDisabled();
});
