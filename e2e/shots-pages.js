// node e2e/shots-pages.js <outDir> [port] — the Sessions and Analytics pages, empty and with data,
// at 1280 and 390 wide, dark and light.
const { chromium } = require("@playwright/test");
const out = process.argv[2] || "shots-pages", base = "http://localhost:" + (process.argv[3] || 4190);
(async () => {
  require("fs").mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage();
  const full = (name) => page.screenshot({ path: out + "/" + name + ".png", fullPage: true });
  const loaded = () => page.waitForFunction(() => document.querySelectorAll("#newSymbols input[name=sym]").length > 0);
  const go = async (path) => { await page.goto(base + path); if (path.indexOf("sessions") >= 0) await loaded(); await page.waitForTimeout(400); };
  // Every width and theme of the page as it stands. The theme button stores the flip only when a session exists,
  // so the light pass sets the attribute through the button and goes back to dark the same way.
  const pass = async (path, name) => {
    for (const w of [1280, 390]) {
      await page.setViewportSize({ width: w, height: w > 600 ? 900 : 844 });
      await go(path); await full(name + "-" + w + "-dark");
      await page.click("#themeBtn"); await page.waitForTimeout(300); await full(name + "-" + w + "-light");
      await page.click("#themeBtn"); await page.waitForTimeout(100);
    }
  };
  const session = async (name, symbols, opts) => {
    await page.fill("#newName", name);
    await page.fill("#newStart", "2025-03-03");
    for (const box of await page.locator("#newSymbols input[name=sym]").all()) await box.uncheck();
    for (const s of symbols) await page.check('#newSymbols input[value="' + s + '"]');
    await page.selectOption("#newStrategy", { label: (opts && opts.strategy) || "No checklist" });
    if (opts && opts.prop) await page.check("#newProp"); else await page.uncheck("#newProp");
    await page.click("#createBtn");
    await page.locator("#sessList .sname", { hasText: name }).waitFor();
  };

  await page.goto(base + "/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await pass("/app/sessions/", "sessions-empty");
  await pass("/app/analytics/", "analytics-empty");

  await go("/app/sessions/");
  await page.fill("#stratName", "London sweep");
  await page.fill("#stratRules", "* Asia high or low taken inside the London killzone\n* Market structure shift on the 5m\nEntry inside a fair value gap");
  await page.click("#stratSave");
  await session("London only", ["EURUSD"], { strategy: "London sweep", prop: true });
  await session("Gold, New York", ["XAUUSD"]);
  await session("Default majors", ["EURUSD", "GBPUSD"], { strategy: "London sweep" });
  await page.fill("#newName", "");
  await pass("/app/sessions/", "sessions-data");
  await pass("/app/analytics/", "analytics-data");
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
