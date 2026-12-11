const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

// Everything the page asked for and everything that went wrong while it loaded.
function watch(page) {
  const seen = { errors: [], failed: [], hosts: new Set(), rasters: [] };
  page.on("pageerror", (e) => seen.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") seen.errors.push(m.text()); });
  page.on("requestfailed", (r) => seen.failed.push(r.url()));
  page.on("response", (r) => {
    if (r.status() >= 400) seen.failed.push(r.status() + " " + r.url());
    const type = r.headers()["content-type"] || "";
    if (type.startsWith("image/") && !type.startsWith("image/svg")) seen.rasters.push(r.url());
  });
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
  expect(seen.rasters).toEqual([]);                          // and no photograph: every picture is vector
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
  await expect(page.locator("#heroTag")).toHaveText(/Take the L\.\s*Bring back the W\./);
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

test("every picture is a traced drawing in two layers, served by the site", async ({ page, request }) => {
  await page.goto("/");
  expect(await page.evaluate(() => document.images.length)).toBe(0);
  const pieces = await page.evaluate(() => Array.from(document.querySelectorAll("svg.art")).map((svg) => ({
    file: (svg.querySelector("use.k").getAttribute("href").match(/cast\/([a-z]+)\.svg#k$/) || [])[1],
    colour: (svg.querySelector("use.t").getAttribute("href").match(/cast\/([a-z]+)\.svg#t$/) || [])[1],
    named: svg.getAttribute("role") === "img" ? !!svg.getAttribute("aria-label") : svg.getAttribute("aria-hidden") === "true",
  })));
  expect(pieces.map((p) => p.file)).toEqual(["sprayer", "gardener", "buffer", "hindsight", "camera", "peek", "warden", "bench", "torch"]);
  expect(pieces.filter((p) => p.colour !== p.file)).toEqual([]);
  expect(pieces.filter((p) => !p.named)).toEqual([]);
  for (const p of pieces) {
    const res = await request.get("/assets/img/cast/" + p.file + ".svg");
    expect(res.status(), p.file).toBe(200);
    const body = await res.text();
    expect(body, p.file).toContain('<g id="k"');
    expect(body, p.file).toContain('<g id="t"');
    expect(body.length, p.file).toBeLessThan(110000);
  }
});

test("a drawing comes on when it is scrolled to, and its colour is the theme's", async ({ page }) => {
  await page.goto("/");
  const garden = page.locator("svg.garden");
  await expect(garden).not.toHaveClass(/\bin\b/);
  await garden.scrollIntoViewIfNeeded();
  await expect(garden).toHaveClass(/\bin\b/);
  await expect(garden.locator("use.t")).toHaveCSS("fill", "rgb(64, 224, 208)");
  const box = await garden.locator("use.k").boundingBox();
  expect(box.width).toBeGreaterThan(150);
});

test("the torch's beam follows the pointer", async ({ page }) => {
  await page.goto("/");
  const torch = page.locator("#torch");
  await torch.scrollIntoViewIfNeeded();
  const box = await torch.boundingBox();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.3);
  await expect.poll(() => torch.evaluate((el) => el.style.getPropertyValue("--mx"))).toBe(Math.round(box.width * 0.8) + "px");
  const points = (await page.locator("#beamCone").getAttribute("points")).split(" ").map(Number);
  expect(points).toHaveLength(8);
  expect(points.every(Number.isFinite)).toBe(true);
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
