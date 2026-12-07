const { test, expect } = require("@playwright/test");
const { answerNext } = require("./ask");
const fs = require("fs");
const R = (page, fn, arg) => page.evaluate(fn, arg);

async function newSession(page, name, symbols) {
  await page.fill("#newName", name);
  await page.fill("#newStart", "2025-03-03");
  for (const box of await page.locator("#newSymbols input[name=sym]").all()) await box.uncheck();
  for (const s of symbols) await page.check('#newSymbols input[value="' + s + '"]');
  await page.click("#createBtn");
  await expect(page.locator("#sessList .sname", { hasText: name })).toBeVisible();
}
const card = (page, name) => page.locator("article.sess", { has: page.locator(".sname", { hasText: name }) });

test("two sessions keep separate journals; export, delete and import restore one", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await newSession(page, "Alpha", ["EURUSD"]);
  await newSession(page, "Beta", ["GBPUSD"]);

  // Alpha: one closed trade.
  await card(page, "Alpha").locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#sessLink")).toHaveText("Alpha");
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe("EURUSD");
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  const id = await R(page, (p) => window.__replay.place({ dir: "long", type: "market", entry: p, sl: p - 0.002, targets: [{ price: p + 0.004, pct: 1 }], lots: 1 }), px);
  await page.click("#next1");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await page.click("#next1");
  expect(await R(page, () => window.__replay.session.journal.length)).toBe(1);

  // Beta is untouched.
  await page.click("#sessLink");
  await expect(card(page, "Alpha").locator(".smeta")).toContainText("1 trade");
  await card(page, "Beta").locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  expect(await R(page, () => window.__replay.session.journal.length)).toBe(0);

  // Export Alpha, delete it, import it back.
  await page.click("#sessLink");
  const [download] = await Promise.all([page.waitForEvent("download"), card(page, "Alpha").locator("[data-act=export]").click()]);
  const file = await download.path();
  expect(JSON.parse(fs.readFileSync(file, "utf8")).session.journal.length).toBe(1);
  await answerNext(page, true);
  await card(page, "Alpha").locator("[data-act=delete]").click();
  await expect(card(page, "Alpha")).toHaveCount(0);
  await page.setInputFiles("#importFile", file);
  await expect(card(page, "Alpha").locator(".smeta")).toContainText("1 trade");
  expect(errors).toEqual([]);
});

test("rename and duplicate; a bad import says why", async ({ page }) => {
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await newSession(page, "Alpha", ["EURUSD"]);
  await card(page, "Alpha").locator("[data-act=rename]").click();
  await page.fill("#renameInput", "Gamma");
  await page.click("#renameOk");
  await expect(card(page, "Gamma")).toHaveCount(1);
  await card(page, "Gamma").locator("[data-act=duplicate]").click();
  await expect(card(page, "Gamma copy")).toHaveCount(1);
  await page.setInputFiles("#importFile", { name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") });
  await expect(page.locator("#importError")).toContainText("not a session file");
  await page.fill("#newName", "");
  await page.click("#createBtn");
  await expect(page.locator("#newError")).not.toHaveText("");
});

const STALE = "This session was changed or deleted in another tab. Reload to continue.";
async function openAlpha(context) {
  const app = await context.newPage();
  await app.goto("/app/sessions/");
  await app.evaluate(() => localStorage.clear());
  await app.reload();
  await newSession(app, "Alpha", ["EURUSD"]);
  await card(app, "Alpha").locator("[data-act=open]").click();
  await expect(app.locator("#veil")).toBeHidden({ timeout: 20000 });
  await app.click("#next1");
  const list = await context.newPage();
  await list.goto("/app/sessions/");
  await expect(card(list, "Alpha")).toHaveCount(1);
  return { app, list, id: await R(app, () => window.__replay.session.id) };
}
const stored = (page, id) => R(page, (k) => JSON.parse(localStorage.getItem("smcreplay.s." + k)), id);

test("a rename in the sessions page is not undone by the workspace, which asks for a reload", async ({ context }) => {
  const { app, list, id } = await openAlpha(context);
  const errors = [];
  app.on("pageerror", (e) => errors.push(String(e)));
  await card(list, "Alpha").locator("[data-act=rename]").click();
  await list.fill("#renameInput", "Renamed");
  await list.click("#renameOk");
  await expect(card(list, "Renamed")).toHaveCount(1);
  const clock = await R(app, () => window.__replay.session.clockTs);
  await app.bringToFront();
  await app.keyboard.press("n");
  expect((await stored(app, id)).name).toBe("Renamed");
  await expect(app.locator("#staleBanner")).toBeVisible();
  await expect(app.locator("#staleBanner")).toHaveText(STALE);
  for (const b of ["#next1", "#next10", "#play", "#enter", "#qBuy", "#qSell"]) await expect(app.locator(b)).toBeDisabled();
  expect(await R(app, () => window.__replay.session.clockTs)).toBe(clock);
  // A change made in the workspace after that is not written either.
  await app.click("#themeBtn");
  expect((await stored(app, id)).name).toBe("Renamed");
  expect((await stored(app, id)).prefs.theme).not.toBe("light");
  await app.reload();
  await expect(app.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(app.locator("#sessLink")).toHaveText("Renamed");
  await expect(app.locator("#staleBanner")).toBeHidden();
  await expect(app.locator("#next1")).toBeEnabled();
  expect(errors).toEqual([]);
});

test("a session deleted in the sessions page is not resurrected by the workspace's next step", async ({ context }) => {
  const { app, list, id } = await openAlpha(context);
  await answerNext(list, true);
  await card(list, "Alpha").locator("[data-act=delete]").click();
  await expect(card(list, "Alpha")).toHaveCount(0);
  await app.bringToFront();
  await app.keyboard.press("n");
  await expect(app.locator("#staleBanner")).toHaveText(STALE);
  expect(await stored(app, id)).toBe(null);
  const idx = await R(app, () => JSON.parse(localStorage.getItem("smcreplay.sessions.v1")));
  expect(idx.ids).not.toContain(id);
  expect(idx.current).not.toBe(id);
});

test("visiting the sessions and analytics pages stores nothing", async ({ page }) => {
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#sessList article.sess")).toHaveCount(0);
  await page.goto("/app/analytics/");
  await expect(page.locator("#noTrades")).toBeVisible();
  expect(await R(page, () => localStorage.length)).toBe(0);
  expect(await R(page, () => document.documentElement.dataset.theme)).toBe("dark");
});

test("a session card shows the clock its session runs on", async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.clear();
    const s = { v: 2, id: "m1s", name: "Minutes", startBalance: 10000, symbols: ["EURUSD"], symbol: "EURUSD", tf: "1m",
      start: "2025-03-03", clockTs: 1741000000, clock: "m1", book: { orders: [], seq: 0 }, journal: [], booked: {}, drawings: {},
      prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "m1s", ids: ["m1s"] }));
    localStorage.setItem("smcreplay.s.m1s", JSON.stringify(s));
  });
  await page.goto("/app/sessions/");
  await expect(card(page, "Minutes").locator(".smeta .clk")).toHaveText("M1");
});
