// The two full-page screens: a shared header, the Sessions page's cards, side card and drop zone.
const { test, expect } = require("@playwright/test");

async function open(page, path) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto(path || "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  if (!path) await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const loaded = (page) => expect(page.locator("#newSymbols input[name=sym]").first()).toBeChecked();   // the instrument list is in
async function newSession(page, name) {
  await loaded(page);
  await page.fill("#newName", name);
  await page.fill("#newStart", "2025-03-03");
  await page.click("#createBtn");
  await expect(page.locator("#sessList .sname", { hasText: name })).toBeVisible();
}
const card = (page, name) => page.locator("article.sess", { has: page.locator(".sname", { hasText: name }) });

for (const [path, current] of [["/app/sessions/", "Sessions"], ["/app/analytics/", "Analytics"]]) {
  test("the " + current + " page has the shared header: the mark home, three tabs with this one current, a theme button", async ({ page }) => {
    await open(page, path);
    const bar = page.locator("header.pagebar");
    await expect(bar.locator("a.mark")).toHaveAttribute("href", "../");
    await expect(bar.locator("a.mark")).toHaveAttribute("id", "toApp");
    await expect(bar.locator("a.mark svg")).toHaveCount(1);
    await expect(bar).toContainText("SMC Replay");
    const tabs = bar.locator("a.tab");
    await expect(tabs).toHaveText(["Workspace", "Sessions", "Analytics"]);
    expect(await tabs.evaluateAll((a) => a.map((n) => n.getAttribute("href")))).toEqual(["../", "../sessions/", "../analytics/"]);
    await expect(bar.locator('a.tab[aria-current="page"]')).toHaveText(current);
    await expect(bar.locator("a.tab[aria-current]")).toHaveCount(1);
    const on = bar.locator('a.tab[aria-current="page"]');
    const am = await R(page, () => getComputedStyle(document.documentElement).getPropertyValue("--am").trim());
    const rgb = await R(page, (c) => { const d = document.createElement("i"); d.style.color = c; document.body.appendChild(d); const v = getComputedStyle(d).color; d.remove(); return v; }, am);
    expect(await on.evaluate((n) => getComputedStyle(n).borderBottomColor)).toBe(rgb);
    await expect(bar.locator("#themeBtn")).toHaveAttribute("aria-label", "Theme");
    await expect(bar.locator("#themeBtn svg")).toHaveCount(1);
  });
}

test("the theme button flips the page for the visit and stores nothing; the pages open in the current session's theme", async ({ page }) => {
  await open(page, "/app/sessions/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("#themeBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await R(page, () => localStorage.length)).toBe(0);
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await newSession(page, "Alpha");
  const record = () => R(page, () => { const i = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")); return localStorage.getItem("smcreplay.s." + i.current); });
  const before = await record();
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await record()).toBe(before);
  await page.goto("/app/analytics/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");   // the session's theme, untouched
  // the workspace's own switch is what stores it; the pages follow
  await page.goto("/app/");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  for (const path of ["/app/sessions/", "/app/analytics/"]) {
    await page.goto(path);
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await expect(page.locator("#themeBtn")).toHaveAttribute("aria-pressed", "true");
  }
});

test("switching the theme on Sessions or Analytics leaves a workspace open in another page unlocked and the session record byte for byte", async ({ page, context }) => {
  await open(page, "/app/sessions/");
  await newSession(page, "Beta");
  await card(page, "Beta").locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click("#next1");
  const record = () => R(page, () => { const i = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")); return localStorage.getItem("smcreplay.s." + i.current); });
  const before = await record();
  const other = await context.newPage();
  for (const path of ["/app/sessions/", "/app/analytics/"]) {
    await other.goto(path);
    await other.click("#themeBtn");
    await expect(other.locator("html")).toHaveAttribute("data-theme", "light");
    await other.click("#themeBtn");
  }
  await page.waitForTimeout(300);   // a storage event, if any, has reached the workspace
  expect(await record()).toBe(before);
  await expect(page.locator("#next1")).toBeEnabled();
  await expect(page.locator("#staleBanner")).toBeHidden();
  await page.click("#next1");   // and it carries on
  await other.close();
});

test("visiting either page stores nothing and is dark", async ({ page }) => {
  for (const path of ["/app/sessions/", "/app/analytics/"]) {
    await open(page, path);
    await expect(page.locator("header.pagebar #themeBtn")).toBeVisible();
    expect(await R(page, () => localStorage.length)).toBe(0);
    expect(await R(page, () => document.documentElement.dataset.theme)).toBe("dark");
  }
});

for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test("the new-session card sits " + (vp.width > 600 ? "right of" : "below") + " the list at " + vp.width + " wide, with no sideways scroll", async ({ page }) => {
    await page.setViewportSize(vp);
    await open(page, "/app/sessions/");
    await newSession(page, "Alpha");
    const g = await R(page, () => {
      const r = (q) => document.querySelector(q).getBoundingClientRect();
      return { list: r("#sessList"), side: r("#newCard"), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
    });
    if (vp.width > 600) {
      expect(g.side.left).toBeGreaterThanOrEqual(g.list.right);
      expect(Math.abs(g.side.top - g.list.top)).toBeLessThan(60);
    } else {
      expect(g.side.top).toBeGreaterThanOrEqual(g.list.bottom);
    }
    expect(g.sw).toBeLessThanOrEqual(g.cw);
  });
}

test("the instruments are chips over checkboxes: checking one toggles it and the chip reads pressed", async ({ page }) => {
  await open(page, "/app/sessions/");
  await loaded(page);
  const box = page.locator('#newSymbols input[value="GBPUSD"]');
  const chip = page.locator("#newSymbols label.chip", { has: page.locator('input[value="GBPUSD"]') });
  await expect(box).toHaveAttribute("type", "checkbox");
  await expect(box).not.toBeChecked();
  const look = () => chip.evaluate((n) => ({ c: getComputedStyle(n).color, b: getComputedStyle(n).borderTopColor }));
  const off = await look();
  await page.check('#newSymbols input[value="GBPUSD"]');
  await expect(box).toBeChecked();
  const on = await look();
  const am = await R(page, () => { const d = document.createElement("i"); d.style.color = "var(--am)"; document.body.appendChild(d); const v = getComputedStyle(d).color; d.remove(); return v; });
  expect(on.b).toBe(am);
  expect(on.c).toBe(am);
  expect(off.b).not.toBe(am);
  await chip.click();
  await expect(box).not.toBeChecked();
});

test("the prop-firm limits are a switch that enables the three % inputs", async ({ page }) => {
  await open(page, "/app/sessions/");
  await loaded(page);
  await expect(page.locator("#newProp")).toHaveAttribute("role", "switch");
  for (const id of ["#propDaily", "#propMax", "#propTarget"]) {
    await expect(page.locator(id)).toBeDisabled();
    await expect(page.locator(id).locator("xpath=..")).toContainText("%");
  }
  await page.check("#newProp");
  for (const id of ["#propDaily", "#propMax", "#propTarget"]) await expect(page.locator(id)).toBeEnabled();
  await page.uncheck("#newProp");
  await expect(page.locator("#propDaily")).toBeDisabled();
});

test("dropping a session file on the drop zone imports it", async ({ page }) => {
  await open(page, "/app/sessions/");
  await newSession(page, "Alpha");
  const zone = page.locator('label.dropzone[for="importFile"]');
  await expect(zone).toContainText("Drop a session file here");
  await expect(zone).toContainText("Browse files");
  const text = await R(page, () => {
    const id = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")).ids[0];
    return window.ReplaySessions.exportJson(window.ReplaySessions.get(localStorage, id));
  });
  await zone.evaluate((z, t) => {
    const dt = new DataTransfer();
    dt.items.add(new File([t], "alpha.json", { type: "application/json" }));
    z.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    z.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, text);
  await expect(card(page, "Alpha")).toHaveCount(2);
  await expect(page.locator("#importError")).toHaveText("");
});

test("a card shows four figures and a checklist; its Delete asks through the kit dialog", async ({ page }) => {
  await open(page, "/app/sessions/");
  await page.fill("#stratName", "London sweep");
  await page.fill("#stratRules", "* Sweep of the Asia low\nFVG entry");
  await page.click("#stratSave");
  await newSession(page, "Alpha");
  const c = card(page, "Alpha");
  await c.locator("select[data-act=strategy]").selectOption({ label: "London sweep" });
  await page.reload();
  const figs = c.locator(".stats > div");
  await expect(figs).toHaveCount(4);
  await expect(figs.locator(".cap")).toHaveText(["Trades", "Net", "Balance", "Checklist"]);
  await expect(figs.nth(0).locator("b")).toHaveText("0");
  await expect(figs.nth(2).locator("b")).toHaveText("$100,000.00");
  await expect(figs.nth(3).locator("b")).toHaveText("London sweep");
  await expect(c.locator("[data-act=open]")).toHaveClass(/\bpri\b/);   // the current session's Open is the primary
  await expect(c.locator("[data-act=export] svg")).toHaveCount(1);
  // The strategy card: rules as rows, the required one tagged.
  await expect(page.locator("#stratList .rule")).toHaveCount(2);
  await expect(page.locator("#stratList .req")).toHaveText(["Required"]);
  await c.locator("[data-act=delete]").click();
  await expect(page.locator("dialog.ui-ask[open]")).toBeVisible();
  await page.locator('dialog.ui-ask[open] [data-ask="cancel"]').click();
  await expect(c).toHaveCount(1);
});

/* ---- the Analytics page: filter chips, figure tiles, chart cards ---------------------------- */
function seedJournal() {   // the journal analytics.spec.js seeds: 12 trades, two symbols, one tag, one day
  const t0 = Date.parse("2025-03-03T08:00:00Z") / 1000;
  const rs = [2, -1, -1, 1, 0.05, 3, -1, 2, -0.5, 1, 1.5, -1];
  const journal = rs.map((r, i) => ({
    id: i + 1, key: (i + 1) + "@" + (t0 + i * 3600 + 1800), symbol: i < 8 ? "EURUSD" : "GBPUSD", dir: i % 2 ? "short" : "long",
    type: "market", placedTime: t0 + i * 3600, fillTime: t0 + i * 3600, exitTime: t0 + i * 3600 + 1800,
    entry: 1.05, sl: 1.049, targets: [{ price: 1.052, pct: 1 }], lots: 1, r: r, cash: r * 100, reason: r > 0 ? "target" : "stop",
    legs: [], mfeR: Math.max(r, 0) + 0.5, maeR: -0.4, ambiguousBars: i === 2 ? 1 : 0, costs: i >= 10 ? "off" : "research",
    tags: i === 0 ? ["sweep"] : [], model: i % 3 === 0 ? "OFC" : null, session: i < 4 ? "LO" : i < 7 ? "NY" : null, digits: 5, actions: 0,
  }));
  const s = { v: 2, id: "seed", name: "Seeded", startBalance: 10000, symbols: ["EURUSD", "GBPUSD"], symbol: "EURUSD", tf: "5m",
    start: "2025-03-03", clockTs: null, book: { orders: [], seq: 12 }, journal: journal, booked: {}, drawings: {},
    prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
  localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "seed", ids: ["seed"] }));
  localStorage.setItem("smcreplay.s.seed", JSON.stringify(s));
}
async function analytics(page) {
  await page.addInitScript(seedJournal);
  await page.goto("/app/analytics/");
  await expect(page.locator("#count")).toHaveText("12 trades");
}
const FILTERS = ["fSession", "fSymbol", "fSide", "fModel", "fTag", "fKillzone", "fWeekday", "fHour", "fPreset"];
/* A token as the browser resolves it for one CSS property, to compare with a computed style. */
const token = (page, name, prop) => R(page, ([n, p]) => {
  const d = document.createElement("i");
  d.style[p] = "var(" + n + ")";
  document.body.appendChild(d);
  const v = getComputedStyle(d)[p];
  d.remove();
  return v;
}, [name, prop || "color"]);
const chip = (page, id) => page.locator('.ui-select[data-for="' + id + '"]');

test("the nine analytics filters are chips in one wrapping row with Reset at its end; their labels stay, out of sight", async ({ page }) => {
  await analytics(page);
  const row = page.locator("#filters");
  for (const id of FILTERS) {
    await expect(chip(page, id)).toHaveClass(/\bui-chip\b/);
    const label = page.locator('label[for="' + id + '"]');
    await expect(label).toHaveCount(1);
    await expect(chip(page, id).locator(".ui-name")).toHaveText((await label.textContent()).trim());
    expect(await label.evaluate((l) => l.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
    expect(await chip(page, id).evaluate((b, r) => r.contains(b), await row.elementHandle())).toBe(true);
  }
  await expect(row.locator(".ui-select:not(.ui-chip)")).toHaveCount(0);   // none is a plain dropdown
  await expect(chip(page, "fSide")).toHaveAttribute("aria-label", /^Side: /);
  expect(await row.evaluate((r) => [getComputedStyle(r).display, getComputedStyle(r).flexWrap])).toEqual(["flex", "wrap"]);
  expect(await row.evaluate((r) => { const v = [...r.children].filter((n) => getComputedStyle(n).position !== "absolute"); return v[v.length - 1].id; })).toBe("fReset");
  await expect(page.locator("#fReset")).toHaveText("Reset");
  // the count is an amber tag in the title row
  const count = page.locator("#count");
  await expect(count).toHaveClass(/\btag\b/);
  expect(await count.evaluate((c) => getComputedStyle(c).color)).toBe(await token(page, "--am"));
  expect(await count.evaluate((c) => c.parentElement.contains(document.querySelector("h1")))).toBe(true);
});

test("a chosen filter turns its chip amber and narrows the count; Reset clears every chip; selectOption still filters", async ({ page }) => {
  await analytics(page);
  const am = await token(page, "--am");
  const sym = chip(page, "fSymbol");
  await expect(page.locator(".ui-chip.is-on")).toHaveCount(0);
  const off = await sym.evaluate((b) => getComputedStyle(b).borderTopColor);
  expect(off).not.toBe(am);
  await sym.click();
  await page.locator(".ui-pop [role=option]", { hasText: "GBPUSD" }).click();
  await expect(page.locator("#count")).toHaveText("4 trades");
  await expect(sym).toHaveClass(/\bis-on\b/);
  await expect(sym).toContainText("GBPUSD");
  await expect.poll(() => sym.evaluate((b) => getComputedStyle(b).borderTopColor)).toBe(am);   // buttons ease their colours
  await expect(page.locator(".ui-chip.is-on")).toHaveCount(1);
  await page.click("#fReset");
  await expect(page.locator("#count")).toHaveText("12 trades");
  await expect(page.locator(".ui-chip.is-on")).toHaveCount(0);
  await page.selectOption("#fTag", "sweep");
  await expect(page.locator("#count")).toHaveText("1 trade");
  await expect(chip(page, "fTag")).toHaveClass(/\bis-on\b/);
});

for (const vp of [{ width: 1280, height: 900, cols: 4 }, { width: 390, height: 844, cols: 2 }]) {
  test("the summary is figure tiles, " + vp.cols + " a row at " + vp.width + " wide, the first four larger; nothing scrolls sideways", async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await analytics(page);
    const sum = page.locator("#summary");
    await expect(sum).toHaveClass(/\bstats\b/);
    expect(await sum.evaluate((s) => getComputedStyle(s).gridTemplateColumns.split(" ").length)).toBe(vp.cols);
    const size = (i) => sum.locator(":scope > div").nth(i).locator("dd").evaluate((d) => parseFloat(getComputedStyle(d).fontSize));
    expect(await size(0)).toBeGreaterThan(await size(4));
    expect(await size(3)).toBe(await size(0));
    expect(await R(page, () => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  });
}

test("the sections are cards with small uppercase captions; day tiles are tinted by sign; chart colours come from the tokens", async ({ page }) => {
  await analytics(page);
  const caps = page.locator("#sections .card h2.cap, #sections .card figcaption.cap");
  expect(await caps.count()).toBeGreaterThanOrEqual(12);
  for (const c of await caps.all()) {
    if (!(await c.isVisible())) continue;
    expect(await c.evaluate((n) => [getComputedStyle(n).fontSize, getComputedStyle(n).textTransform])).toEqual(["10px", "uppercase"]);
  }
  await expect(page.locator("#equity > figure.card")).toHaveCount(2);
  for (const id of ["#byKillzone", "#byTag", "#monthly", "#calendar", "#mfeHist", "#drawdown", "#mc", "#simStop"]) {
    expect(await page.locator(id).evaluate((n) => !!n.closest(".card")), id).toBe(true);
  }
  const day = page.locator("#calendar .day.pos");
  await expect(day).toHaveCount(1);
  expect(await day.evaluate((d) => getComputedStyle(d).backgroundColor)).toBe(await token(page, "--up-bg", "backgroundColor"));
  expect(await page.locator("#equity .ln").first().evaluate((n) => getComputedStyle(n).stroke)).toBe(await token(page, "--am"));
  expect(await page.locator("#byKillzone rect.bar.pos").first().evaluate((n) => getComputedStyle(n).fill)).toBe(await token(page, "--up"));
  expect(await page.locator("#byHour rect.bar.neg").first().evaluate((n) => getComputedStyle(n).fill)).toBe(await token(page, "--dn"));
  await expect(page.locator("#simStopRun")).toHaveClass(/\bbtn\b/);
  expect(await page.locator("#simStopVal").evaluate((n) => getComputedStyle(n).fontFamily)).toMatch(/JetBrains Mono/);
});

test("with no journal only the empty state shows, centred, with a link to the workspace", async ({ page }) => {
  await open(page, "/app/analytics/");
  const none = page.locator("#noTrades");
  await expect(none).toBeVisible();
  await expect(page.locator("#sections")).toBeHidden();
  await expect(page.locator("#filters")).toBeHidden();
  await expect(page.locator("#count")).toHaveText("0 trades");
  const link = none.locator('a[href="../"]');
  await expect(link).toBeVisible();
  expect(await none.evaluate((n) => getComputedStyle(n).textAlign)).toBe("center");
  const g = await none.evaluate((n) => { const r = n.getBoundingClientRect(), l = n.querySelector("a").getBoundingClientRect(); return { mid: r.left + r.width / 2, link: l.left + l.width / 2 }; });
  expect(Math.abs(g.mid - g.link)).toBeLessThan(2);
});

/* ---- the Sessions page: review fixes ---------------------------------------------------------- */
test("a file dropped outside the drop zone does not leave the page; only a file drag lights the zone", async ({ page }) => {
  await open(page, "/app/sessions/");
  await loaded(page);
  const url = page.url();
  const prevented = await R(page, () => {
    const dt = new DataTransfer();
    dt.items.add(new File(["{}"], "elsewhere.json", { type: "application/json" }));
    const over = new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true });
    const drop = new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true });
    document.body.dispatchEvent(over);
    document.body.dispatchEvent(drop);
    return [over.defaultPrevented, drop.defaultPrevented];
  });
  expect(prevented).toEqual([true, true]);   // the browser's default would open the file in the tab
  expect(page.url()).toBe(url);
  await expect(page.locator("article.sess")).toHaveCount(0);
  const zone = page.locator("label.dropzone");
  const lit = await zone.evaluate((z) => {
    const dt = new DataTransfer();
    dt.setData("text/plain", "just words");
    z.dispatchEvent(new DragEvent("dragenter", { dataTransfer: dt, bubbles: true, cancelable: true }));
    z.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    return z.classList.contains("is-over");
  });
  expect(lit).toBe(false);
  await newSession(page, "After the miss");   // the page still works
});

function seedThree() {   // one session with three closed trades: +2R, -1R, +0.5R at $100 a unit
  const t0 = Date.parse("2025-03-03T08:00:00Z") / 1000;
  const journal = [2, -1, 0.5].map((r, i) => ({
    id: i + 1, key: (i + 1) + "@" + (t0 + i * 3600 + 1800), symbol: "EURUSD", dir: "long", type: "market",
    placedTime: t0 + i * 3600, fillTime: t0 + i * 3600, exitTime: t0 + i * 3600 + 1800, entry: 1.05, sl: 1.049,
    targets: [{ price: 1.052, pct: 1 }], lots: 1, r: r, cash: r * 100, reason: r > 0 ? "target" : "stop", legs: [],
    mfeR: 1, maeR: -0.4, ambiguousBars: 0, costs: "research", tags: [], model: null, session: "LO", digits: 5, actions: 0,
  }));
  const s = { v: 2, id: "three", name: "Three trades", startBalance: 10000, symbols: ["EURUSD"], symbol: "EURUSD", tf: "5m",
    start: "2025-03-03", clockTs: null, book: { orders: [], seq: 3 }, journal: journal, booked: {}, drawings: {},
    prefs: { costs: "research", costsBySymbol: {}, custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
  if (!localStorage.getItem("smcreplay.s.three")) {
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "three", ids: ["three"] }));
    localStorage.setItem("smcreplay.s.three", JSON.stringify(s));
  }
}

test("a card with two or more trades shows an equity sparkline: trades + 1 points from zero, up-coloured when the net is up", async ({ page }) => {
  await page.addInitScript(seedThree);
  await page.goto("/app/sessions/");
  await loaded(page);
  const c = card(page, "Three trades");
  const spark = c.locator(".sesshead svg.spark");
  await expect(spark).toHaveCount(1);
  await expect(spark).toHaveAttribute("aria-hidden", "true");
  const pts = await spark.locator("polyline").getAttribute("points");
  expect(pts.trim().split(/\s+/)).toHaveLength(4);   // 0, +200, +100, +150: the start and one point per trade
  expect(await spark.locator("polyline").evaluate((n) => getComputedStyle(n).stroke)).toBe(await token(page, "--up"));
  const box = await spark.boundingBox();
  expect(Math.round(box.width)).toBe(120);
  expect(Math.round(box.height)).toBe(36);
  await newSession(page, "Fresh");
  await expect(card(page, "Fresh").locator("svg.spark")).toHaveCount(0);   // no trades: no sparkline, no empty box
});

test("the theme button's icon follows the flip and stays; a store that throws still leaves the page in the shown theme", async ({ page }) => {
  await open(page, "/app/sessions/");
  const d = () => page.locator("#themeBtn svg path").getAttribute("d");
  const paths = await R(page, () => ({ sun: window.Icons.PATHS.sun, moon: window.Icons.PATHS.moon }));
  expect(await d()).toBe(paths.sun);
  await page.click("#themeBtn");
  expect(await d()).toBe(paths.moon);
  await page.waitForTimeout(200);
  expect(await d()).toBe(paths.moon);
  await page.click("#themeBtn");
  expect(await d()).toBe(paths.sun);
  await newSession(page, "Alpha");
  await R(page, () => { window.ReplayStore.save = () => { throw new Error("blocked"); }; });
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("#themeBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await d()).toBe(paths.moon);
});

test("the file input is out of sight and the storage meter's width is a real percentage", async ({ page }) => {
  await open(page, "/app/sessions/");
  await loaded(page);
  expect(await page.locator("#importFile").evaluate((n) => n.getBoundingClientRect().width)).toBeLessThanOrEqual(1);
  const check = async () => {
    const w = await page.locator("#quotaMeter > *").first().evaluate((n) => n.style.width);
    expect(w).toMatch(/^\d+(\.\d+)?%$/);
    const v = parseFloat(w);
    expect(v).toBeGreaterThanOrEqual(0);
    expect(v).toBeLessThanOrEqual(100);
  };
  await check();
  await newSession(page, "Alpha");
  await check();
});

for (const w of [430, 470, 510, 1280]) {
  test("a card's four figures are " + (w < 560 ? "2 by 2" : "4 in a row") + " at " + w + " wide, never with an empty cell", async ({ page }) => {
    await page.setViewportSize({ width: w, height: 900 });
    await open(page, "/app/sessions/");
    await newSession(page, "Alpha");
    const cols = await card(page, "Alpha").locator(".stats").evaluate((s) => getComputedStyle(s).gridTemplateColumns.split(" ").length);
    expect(cols).toBe(w < 560 ? 2 : 4);
  });
}

test("the rename dialog is the shared dialog: header with a title and a named close, a body, a footer; the close button, Escape and a primary press on the backdrop dismiss it and keep a typed name out of the session", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await open(page, "/app/sessions/");
  await newSession(page, "Alpha");
  const dlg = page.locator("#renameDlg");
  const stored = () => R(page, () => { const i = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")); return JSON.parse(localStorage.getItem("smcreplay.s." + i.current)).name; });
  await card(page, "Alpha").locator("[data-act=rename]").click();
  await expect(dlg).toBeVisible();
  await expect(dlg).toHaveClass(/\bdlg\b/);
  await expect(dlg).not.toHaveClass(/\bkeys\b/);
  await expect(dlg.locator(":scope > header > h2")).toHaveText("Rename session");
  await expect(dlg.locator(":scope > header .dlg-x")).toHaveAttribute("aria-label", "Close");
  await expect(dlg.locator(":scope > header .dlg-x svg")).toHaveCount(1);
  await expect(dlg.locator(":scope > .dlg-body #renameInput")).toBeVisible();
  await expect(dlg.locator(":scope > footer #renameOk")).toBeVisible();
  await expect(dlg.locator(":scope > footer #renameCancel")).toBeVisible();
  expect(await dlg.evaluate((d) => { const s = getComputedStyle(d); return { bg: s.backgroundColor, r: s.borderTopLeftRadius }; }))
    .toEqual(await R(page, () => { const d = document.createElement("i"); d.style.color = "var(--pop)"; document.body.appendChild(d); const c = getComputedStyle(d).color; d.remove(); return { bg: c, r: "12px" }; }));
  await page.keyboard.press("Escape");
  await expect(dlg).toBeHidden();

  const box = async () => { const r = await dlg.boundingBox(); return { x: Math.max(4, r.x / 2), y: Math.min(700, r.y + r.height + 40) }; };
  for (const how of ["close", "escape", "backdrop", "cancel"]) {
    await card(page, "Alpha").locator("[data-act=rename]").click();
    await expect(dlg, how).toBeVisible();
    await page.fill("#renameInput", "Typed " + how);
    if (how === "close") await dlg.locator(".dlg-x").click();
    else if (how === "escape") await page.keyboard.press("Escape");
    else if (how === "cancel") await page.click("#renameCancel");
    else {
      const p = await box();
      await page.mouse.click(p.x, p.y, { button: "right" });
      await expect(dlg, "a right press leaves it open").toBeVisible();
      const head = await dlg.locator(":scope > header h2").boundingBox();
      await page.mouse.move(head.x + 4, head.y + 4);
      await page.mouse.down();
      await page.mouse.move(p.x, p.y, { steps: 4 });
      await page.mouse.up();
      await expect(dlg, "a press that starts inside leaves it open").toBeVisible();
      await page.mouse.click(p.x, p.y);
    }
    await expect(dlg, how).toBeHidden();
    await expect(card(page, "Alpha"), how).toHaveCount(1);
    expect(await stored(), how).toBe("Alpha");
  }
  await card(page, "Alpha").locator("[data-act=rename]").click();
  await expect(page.locator("#renameInput")).toHaveValue("Alpha");
  await page.fill("#renameInput", "Beta");
  await page.click("#renameOk");
  await expect(dlg).toBeHidden();
  expect(await stored()).toBe("Beta");
});
