const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

// Everything the page asked for and everything that went wrong while it loaded.
function watch(page) {
  const seen = { errors: [], failed: [], hosts: new Set() };
  page.on("pageerror", (e) => seen.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") seen.errors.push(m.text()); });
  page.on("requestfailed", (r) => seen.failed.push(r.url()));
  page.on("response", (r) => { if (r.status() >= 400) seen.failed.push(r.status() + " " + r.url()); });
  page.on("request", (r) => { const u = new URL(r.url()); if (u.protocol.startsWith("http")) seen.hosts.add(u.host); });
  return seen;
}

// Share of a canvas's pixels that carry paint.
function painted(page, id) {
  return page.evaluate((cid) => {
    const c = document.getElementById(cid), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    let n = 0;
    for (let i = 3; i < d.length; i += 4) if (d[i] > 40) n++;
    return n / (d.length / 4);
  }, id);
}

async function scrollThrough(page) {
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y <= height; y += 500) { await page.evaluate((top) => window.scrollTo(0, top), y); await page.waitForTimeout(60); }
}

test("the landing loads clean and asks no other host for anything", async ({ page, baseURL }) => {
  const seen = watch(page);
  await page.goto("/");
  await scrollThrough(page);
  await page.waitForLoadState("networkidle");
  expect(seen.errors).toEqual([]);
  expect(seen.failed).toEqual([]);
  expect([...seen.hosts]).toEqual([new URL(baseURL).host]);   // the privacy claim: no third-party requests
});

test("the favicon is the Hard turn mark and follows the colour scheme", () => {
  const svg = fs.readFileSync(path.join(ROOT, "assets/favicon.svg"), "utf8");
  expect(svg).toContain("M7 10v14h8");            // the L: down, then across
  expect(svg).toContain("M15 24h7.5V10");         // the turn: on, then up
  expect(svg).toContain("prefers-color-scheme:dark");
  expect(svg).not.toContain("#4cc286");           // the three candles are gone
});

test("the hero stamps the L, sprays the turn and slams the tag", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#heroTag")).toHaveClass(/\bin\b/, { timeout: 15000 });
  await expect(page.locator("#heroTag")).toHaveText("Take the L. Bring back the W.");
  expect(await painted(page, "heroCan")).toBeGreaterThan(0.03);
  await expect(page.locator("#piece")).toHaveClass(/\bgo\b/);
});

test("reduced motion gets the finished page at once", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/");
  await page.waitForTimeout(300);
  expect(await painted(page, "heroCan")).toBeGreaterThan(0.03);
  await expect(page.locator("#heroTag")).toHaveCSS("opacity", "1");
  await expect(page.locator("#stats b").first()).toHaveCSS("opacity", "1");
  expect(await page.locator("#stats b").allTextContents()).toEqual(["6", "15.3M", "3.1M", "6.9", "16", "0"]);
  await context.close();
});

test("the figures count up to the real ones", async ({ page }) => {
  await page.goto("/");
  await page.locator("#stats").scrollIntoViewIfNeeded();
  await expect(page.locator("#stats b").nth(1)).not.toHaveText("15.3M", { timeout: 2000 });   // it does count
  await expect(page.locator("#stats b")).toHaveText(["6", "15.3M", "3.1M", "6.9", "16", "0"], { timeout: 6000 });
});

test("all six plates are on the page and load from the site", async ({ page }) => {
  await page.goto("/");
  await scrollThrough(page);
  const read = () => page.evaluate(() => Array.from(document.querySelectorAll("img.plate")).map((img) => ({
    src: (img.currentSrc || img.src).replace(/^.*\/assets\//, "assets/"), ok: img.complete && img.naturalWidth > 0, alt: img.getAttribute("alt"),
  })));
  // the ones below the fold are lazy: they start when scrolled near, so wait for the last of them
  await expect.poll(async () => (await read()).filter((p) => !p.ok).length, { timeout: 10000 }).toBe(0);
  const plates = await read();
  expect(plates.map((p) => p.src.replace(/-\d+\.webp$/, ""))).toEqual([
    "assets/img/plates/01-morning-wall", "assets/img/plates/02-second-coat", "assets/img/plates/03-the-buff",
    "assets/img/plates/04-the-peel", "assets/img/plates/05-the-pour", "assets/img/plates/06-torch",
  ]);
  expect(plates.filter((p) => !p.ok)).toEqual([]);
  expect(plates.filter((p) => p.alt !== "")).toEqual([]);     // decoration: every word on the page is live HTML
});

test("the poster replays the real session bar by bar", async ({ page }) => {
  await page.goto("/");
  await page.locator("#demo").scrollIntoViewIfNeeded();
  const first = await page.locator("#count").textContent();
  expect(first).toMatch(/^\d+ \/ 46$/);
  await expect(page.locator("#count")).not.toHaveText(first, { timeout: 4000 });
  expect(await page.locator("#demo rect").count()).toBeGreaterThan(8);
});

test("light is the default and dark follows the system", async ({ browser }) => {
  for (const [scheme, paper] of [["light", "rgb(255, 255, 255)"], ["dark", "rgb(11, 11, 12)"]]) {
    const context = await browser.newContext({ colorScheme: scheme });
    const page = await context.newPage();
    await page.goto("/");
    await expect(page.locator("body")).toHaveCSS("background-color", paper);
    await page.goto("/docs/");
    await expect(page.locator("body")).toHaveCSS("background-color", paper);
    await context.close();
  }
});

test("a phone gets the whole page without sideways scroll", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  for (const url of ["/", "/docs/", "/changelog/"]) {
    await page.goto(url);
    await scrollThrough(page);
    const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(over, url).toBeLessThanOrEqual(0);
  }
  await context.close();
});

test("the landing's links lead into the site", async ({ page }) => {
  await page.goto("/");
  const hrefs = await page.evaluate(() => Array.from(document.querySelectorAll("a[href]")).map((a) => a.getAttribute("href")));
  for (const want of ["app/", "docs/", "docs/#pricing", "blog/", "about/", "contact/", "changelog/", "terms/", "privacy/", "disclaimer/"]) {
    expect(hrefs, want).toContain(want);
  }
  expect(hrefs.filter((h) => h === "#" || h === "")).toEqual([]);
});

test("the generated pages wear the same brand", async ({ page }) => {
  const seen = watch(page);
  await page.goto("/docs/");
  await expect(page.locator(".masthead .brand svg.mk")).toBeVisible();
  const family = await page.evaluate(() => getComputedStyle(document.body).fontFamily);
  expect(family).toContain("Instrument Sans");
  await expect(page.locator(".foot-brand")).toContainText("winfromloss");
  await page.waitForLoadState("networkidle");
  expect(seen.errors).toEqual([]);
  expect(seen.failed).toEqual([]);
});

test("the credit names winfromloss with the win marked", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".foot-brand .win")).toHaveText("win");
  await expect(page.locator(".foot-brand")).toContainText("winfromloss");
});
