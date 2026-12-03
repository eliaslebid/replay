const { test, expect } = require("@playwright/test");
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
  page.once("dialog", (d) => d.accept());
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
