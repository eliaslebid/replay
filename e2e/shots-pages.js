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

  // Analytics with a seeded journal (the one analytics.spec.js seeds): the top, each card in view,
  // a chip's list open, a chip chosen; at both widths and in both themes.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  await ctx.addInitScript(() => {
    const t0 = Date.parse("2025-03-03T08:00:00Z") / 1000;
    const rs = [2, -1, -1, 1, 0.05, 3, -1, 2, -0.5, 1, 1.5, -1, 1, -1, 2.5, -1];
    const journal = rs.map((r, i) => ({
      id: i + 1, key: (i + 1) + "@" + (t0 + i * 21600 + 1800), symbol: i < 8 ? "EURUSD" : "GBPUSD", dir: i % 2 ? "short" : "long",
      type: "market", placedTime: t0 + i * 21600, fillTime: t0 + i * 21600, exitTime: t0 + i * 21600 + 1800,
      entry: 1.05, sl: 1.049, targets: [{ price: 1.052, pct: 1 }], lots: 1, r: r, cash: r * 100, reason: r > 0 ? "target" : "stop",
      legs: [], mfeR: Math.max(r, 0) + 0.5, maeR: -0.4, ambiguousBars: i === 2 ? 1 : 0, costs: i >= 10 ? "off" : "research",
      tags: i === 0 ? ["sweep"] : [], model: i % 3 === 0 ? "OFC" : null, session: i < 4 ? "LO" : i < 7 ? "NY" : null, digits: 5, actions: 0,
    }));
    const s = { v: 2, id: "seed", name: "Seeded", startBalance: 10000, symbols: ["EURUSD", "GBPUSD"], symbol: "EURUSD", tf: "5m",
      start: "2025-03-03", clockTs: null, book: { orders: [], seq: 16 }, journal: journal, booked: {}, drawings: {},
      prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "seed", ids: ["seed"] }));
    localStorage.setItem("smcreplay.s.seed", JSON.stringify(s));
  });
  const ap = await ctx.newPage();
  const shot = (name) => ap.screenshot({ path: out + "/" + name + ".png" });
  for (const w of [1280, 390]) {
    for (const theme of ["dark", "light"]) {
      await ap.setViewportSize({ width: w, height: w > 600 ? 900 : 844 });
      await ap.goto(base + "/app/analytics/");
      await ap.evaluate((t) => document.documentElement.setAttribute("data-theme", t), theme);
      await ap.waitForTimeout(300);
      const tag = "-" + w + "-" + theme;
      await shot("an-top" + tag);
      for (const id of ["#equity", "#byKillzone", "#byModel", "#monthly", "#calendar", "#mfeHist", "#mc", "#simStop", "#minTrl"]) {
        await ap.locator(id).scrollIntoViewIfNeeded();
        await ap.waitForTimeout(100);
        await shot("an-" + id.slice(1) + tag);
      }
      await ap.evaluate(() => window.scrollTo(0, 0));
      await ap.click('.ui-select[data-for="fSymbol"]');
      await ap.waitForTimeout(200);
      await shot("an-chiplist" + tag);
      await ap.locator(".ui-pop [role=option]", { hasText: "GBPUSD" }).click();
      await ap.waitForTimeout(300);
      await shot("an-chipon" + tag);
    }
  }
  await ctx.close();
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
