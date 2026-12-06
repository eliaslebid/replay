const { test, expect } = require("@playwright/test");
const { arm } = require("./arm");
// A position is one click: the entry. Its stop and target are handles dragged from there.
async function drawPosition(page, tool, dy) {
  await arm(page, tool);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.5 + (dy || 0));
  await page.waitForTimeout(300);
}
const position = (page) => page.evaluate(() => window.__replay.drawings().slice(-1)[0]);
async function open(page) {
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}

test("right-click at a price offers limit/stop orders at that price", async ({ page }) => {
  await open(page);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.8, { button: "right" });
  const menu = page.locator("#ctxmenu");
  await expect(menu).toBeVisible();
  await expect(menu.locator("button[data-k]")).toHaveCount(2);   // the two types valid at that price
  await expect(menu.locator("button[data-settings]")).toHaveText("Chart settings…");
  await expect(menu).toContainText("Buy limit");          // a click below price
  // Choosing an item only prefills the ticket; a misclick must never trade.
  await menu.locator("button", { hasText: "Buy limit" }).click();
  await expect(menu).toBeHidden();
  await expect(page.locator('#typeseg button[data-type="limit"]')).toHaveAttribute("aria-pressed", "true");
  expect(parseFloat(await page.inputValue("#entry"))).toBeGreaterThan(0);
  expect(await page.evaluate(() => window.__replay.session.book.orders.length)).toBe(0);
});

test("position tool → Place order prefills the ticket", async ({ page }) => {
  await open(page);
  await drawPosition(page, "longPosition");
  // The tool hands back to the cursor and the drawing is stored as entry, stop, target.
  expect(await page.getAttribute('.rail button[data-tool="cursor"]', "aria-pressed")).toBe("true");
  const d = await position(page);
  expect(d.name).toBe("longPosition");
  expect(d.points.length).toBe(3);
  expect(d.points[1].value).toBeLessThan(d.points[0].value);
  expect(d.points[2].value).toBeGreaterThan(d.points[0].value);
  await expect(page.locator("#posPlace")).toBeVisible();
  await page.click("#posPlace");
  await expect(page.locator("#slMode")).toHaveValue("price");
  const sl = parseFloat(await page.inputValue("#slValue"));
  const entry = parseFloat(await page.inputValue("#entry"));
  expect(sl).toBeLessThan(entry);
  expect(sl).toBeCloseTo(d.points[1].value, 5);
  expect(entry).toBeCloseTo(d.points[0].value, 5);
});

test("Place order button is dropped on Load and on Next", async ({ page }) => {
  await open(page);
  await drawPosition(page, "longPosition");
  await expect(page.locator("#posPlace")).toBeVisible();
  await page.click("#next1");
  await expect(page.locator("#posPlace")).toBeHidden();
  await drawPosition(page, "longPosition", 60);
  await expect(page.locator("#posPlace")).toBeVisible();
  await page.click("#load");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#posPlace")).toBeHidden();
});

test("a short position has its stop above and its target below, and offers Place order", async ({ page }) => {
  await open(page);
  await drawPosition(page, "shortPosition", -60);
  const d = await position(page);
  expect(d.name).toBe("shortPosition");
  expect(d.points[1].value).toBeGreaterThan(d.points[0].value);
  expect(d.points[2].value).toBeLessThan(d.points[0].value);
  await expect(page.locator("#posPlace")).toBeVisible();
  await page.click("#posPlace");
  expect(parseFloat(await page.inputValue("#slValue"))).toBeGreaterThan(parseFloat(await page.inputValue("#entry")));
});

test("Escape drops the selection and the Place order button; Delete removes the selected drawing, undoably", async ({ page }) => {
  await open(page);
  await drawPosition(page, "longPosition");
  await expect(page.locator("#posPlace")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator("#posPlace")).toBeHidden();
  expect(await page.evaluate(() => window.__replay.drawings().length)).toBe(1);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.7, box.y + box.height * 0.5);   // on the entry line: selects it again
  await expect(page.locator("#posPlace")).toBeVisible();
  await page.keyboard.press("Delete");
  expect(await page.evaluate(() => window.__replay.drawings().length)).toBe(0);
  await expect(page.locator("#posPlace")).toBeHidden();
  await page.keyboard.press("Meta+z");
  expect(await page.evaluate(() => window.__replay.drawings().length)).toBe(1);
});

test("right-click far above price → Buy stop prefills without a stop error", async ({ page }) => {
  await open(page);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.08, { button: "right" });
  const item = page.locator("#ctxmenu button", { hasText: "Buy stop" });
  await expect(item).toBeVisible();
  await item.click();
  await expect(page.locator('#typeseg button[data-type="stop"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#ticketError")).toHaveText("");
});

test("dragging an open order's stop line with the mouse moves the stop; the entry line of a filled order does not move", async ({ page }) => {
  await open(page);
  await page.evaluate(() => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.0012, targets: [{ price: p + 0.002, pct: 1 }], lots: 1 });
  });
  await page.click("#next1");
  const res = () => page.evaluate(() => { const x = window.__replay.state().open[0].res; return { sl: x.sl, fill: x.fillPrice }; });
  const yOf = (v) => page.evaluate((v) => {
    const r = window.__replay;
    return r.chart.convertToPixel([{ timestamp: r.S.bars[r.S.cursor].time * 1000, value: v }])[0].y;
  }, v);
  const box = await page.locator("#chart").boundingBox();
  const dragLine = async (v, dy) => {
    const x = box.x + box.width * 0.3, y = box.y + await yOf(v);
    await page.mouse.move(x, y); await page.mouse.down();
    await page.mouse.move(x, y + dy, { steps: 5 }); await page.mouse.up();
    await page.waitForTimeout(200);
  };
  const before = await res();
  await dragLine(before.sl, 25);                 // 25 px down: a lower, wider stop
  const after = await res();
  expect(after.sl).toBeLessThan(before.sl);
  expect(await page.evaluate(() => window.__replay.state().open.length)).toBe(1);
  await dragLine(after.fill, 25);                // the fill line is not draggable: the press pans nothing into the book
  expect((await res()).fill).toBe(after.fill);
  expect((await res()).sl).toBe(after.sl);
});
