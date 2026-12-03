const { test, expect } = require("@playwright/test");
const R = (page, fn, arg) => page.evaluate(fn, arg);

async function tradeAndOpen(page) {
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const id = await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.001, targets: [{ price: p + 0.002, pct: 1 }], lots: 2, model: "OFC" });
  });
  await page.click("#next1");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await page.click("#next1");
}

test("on a static host the relay is never asked and the button never shows", async ({ page }) => {
  const errors = [], asked = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  page.on("request", (q) => { if (q.url().indexOf("/notion") !== -1) asked.push(q.url()); });
  await tradeAndOpen(page);
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tradeDlg")).toBeVisible();
  await expect(page.locator("#tdNotion")).toBeHidden();
  expect(asked).toEqual([]);
  expect(errors).toEqual([]);
});

test("with the relay on, a row is posted once and marked as sent", async ({ page }) => {
  const bodies = [];
  await page.route("**/replay/notion", (route) => {
    bodies.push(route.request().postDataJSON());
    route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ written: true, url: "https://notion.so/x" }) });
  });
  await tradeAndOpen(page);
  await R(page, () => window.__replay.setRelay(true));
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tdNotion")).toBeVisible();
  await page.click("#tdNotion");
  await expect(page.locator("#toast")).toContainText("Sent to Notion");
  await expect(page.locator("#tdNotion")).toBeDisabled();
  expect(bodies.length).toBe(1);
  const row = await R(page, () => window.__replay.session.journal[0]);
  expect(bodies[0]).toEqual({ symbol: "EURUSD", dir: "long", placedTime: row.placedTime, r: row.r,
    plannedRR: 2, riskPct: 0.2, model: "OFC", session: row.session });
  expect(row.notion).toBe("https://notion.so/x");
});

test("a refusal is shown, and nothing is marked", async ({ page }) => {
  await page.route("**/replay/notion", (route) => route.fulfill({ status: 200, contentType: "application/json",
    body: JSON.stringify({ written: false, reason: "Set NOTION_BACKTEST_DB_ID in .env" }) }));
  await tradeAndOpen(page);
  await R(page, () => window.__replay.setRelay(true));
  await page.locator("#tradelog tr.jrow").first().click();
  await page.click("#tdNotion");
  await expect(page.locator("#toast")).toContainText("NOTION_BACKTEST_DB_ID");
  await expect(page.locator("#tdNotion")).toBeEnabled();
  expect(await R(page, () => window.__replay.session.journal[0].notion)).toBeUndefined();
});
