const { test, expect } = require("@playwright/test");
const R = (page, fn, arg) => page.evaluate(fn, arg);

/* A session written straight into storage (no import check): every string the workspace
   puts into markup carries a payload. Nothing may run and nothing may be injected. */
test("a hostile stored session renders as text: no element or handler is injected", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/sessions/");
  await page.evaluate(() => {
    localStorage.clear();
    const t = (iso) => Date.parse(iso) / 1000;
    const order = (o) => Object.assign({ symbol: "EURUSD", entry: 1.04, sl: 1.0, lots: 1, pip: 0.0001, pipValue: 10, digits: 5,
      placedTs: t("2025-03-03T05:00:00Z"), targets: [], actions: [] }, o);
    const s = { v: 2, id: "hostile", name: "<img src=x onerror=window.__xss=0>", startBalance: 100000, symbols: ["EURUSD"],
      symbol: "EURUSD", tf: "5m", start: "2025-03-03", clockTs: t("2025-03-03T06:00:00Z"),
      book: { seq: 2, orders: [
        // The engine reads any dir but "long" as short, and any type but market/limit as a stop.
        order({ id: "1' onmouseover='window.__xss=1", dir: "<img src=x onerror=window.__xss=2>", type: "market", sl: 1.2 }),
        order({ id: 2, dir: "long", type: "<img src=x onerror=window.__xss=3>", entry: 1.2, sl: 1.0 }),
      ] },
      journal: [], booked: {}, prop: null, propState: null, status: null, statusReason: null, strategyId: null,
      drawings: { EURUSD: [{ id: "d1' autofocus onfocus='window.__xss=4", name: "<img src=x onerror=window.__xss=5>",
        points: [], lock: "x' autofocus onfocus='window.__xss=6", visible: true, madeAt: null },
        { id: "d2", name: "segment", points: [{ timestamp: t("2025-03-03T05:00:00Z") * 1000, value: 1.04 }, { timestamp: t("2025-03-03T05:30:00Z") * 1000, value: 1.05 }],
          lock: "x' autofocus onfocus='window.__xss=7", visible: "y' onfocus='window.__xss=8", madeAt: null }] },
      prefs: { costs: "research" } };
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "hostile", ids: ["hostile"] }));
    localStorage.setItem("smcreplay.s.hostile", JSON.stringify(s));
  });
  await page.goto("/app/");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const st = await R(page, () => { const x = window.__replay.state(); return { open: x.open.length, pending: x.pending.length }; });
  expect(st).toEqual({ open: 1, pending: 1 });
  await expect(page.locator("#positions tbody tr, #positions tr[data-id]")).not.toHaveCount(0);
  await expect(page.locator("#tree li")).toHaveCount(2);
  const check = () => R(page, () => ({
    xss: window.__xss,
    imgs: document.querySelectorAll("#positions img, #tree img, #watch img, #tradelog img").length,
    handlers: document.querySelectorAll("[onerror],[onfocus],[onmouseover],[autofocus]").length,
  }));
  expect(await check()).toEqual({ xss: undefined, imgs: 0, handlers: 0 });
  await page.locator('#positions .ptabs button[data-tab="pending"]').click();
  await expect(page.locator("#positions td", { hasText: "onerror" })).toHaveCount(1);
  expect(await check()).toEqual({ xss: undefined, imgs: 0, handlers: 0 });
  await page.locator("#positions tr[data-id]").first().hover();
  await page.waitForTimeout(200);
  expect(await check()).toEqual({ xss: undefined, imgs: 0, handlers: 0 });
  expect(errors).toEqual([]);
});
