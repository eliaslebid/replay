const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const CAST = ["sprayer", "hindsight", "buffer", "gardener", "peek", "camera", "warden", "bench", "torch"];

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

// Walk to a share of the wall (0 = its start, 1 = its end) the way a visitor does: by scrolling down.
async function walkTo(page, share) {
  await page.evaluate((s) => {
    const walk = document.getElementById("walk"), pin = document.getElementById("pin");
    const mast = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--mast")) || 0;
    window.scrollTo({ top: walk.getBoundingClientRect().top + scrollY - mast + s * (walk.offsetHeight - pin.clientHeight), behavior: "instant" });
  }, share);
  await expect.poll(() => page.locator("#walk").getAttribute("data-progress")).toBe(share.toFixed(3));
}
const trackX = (page) => page.evaluate(() => new DOMMatrixReadOnly(getComputedStyle(document.getElementById("track")).transform).m41);

test("the landing loads clean, asks no other host for anything and loads no photograph", async ({ page, baseURL }) => {
  const seen = watch(page);
  await page.goto("/");
  for (const share of [0, 0.25, 0.5, 0.75, 1]) { await walkTo(page, share); await page.waitForTimeout(150); }
  await page.waitForLoadState("networkidle");
  expect(seen.errors).toEqual([]);
  expect(seen.failed).toEqual([]);
  expect([...seen.hosts]).toEqual([new URL(baseURL).host]);   // the privacy claim: no third-party requests
  expect(seen.rasters).toEqual([]);                          // every picture is vector
  expect(await page.evaluate(() => document.images.length)).toBe(0);
});

test("the favicon is the Hard turn mark and follows the colour scheme", () => {
  const svg = fs.readFileSync(path.join(ROOT, "assets/favicon.svg"), "utf8");
  expect(svg).toContain("M7 10v14h8");            // the L: down, then across
  expect(svg).toContain("M15 24h7.5V10");         // the turn: on, then up
  expect(svg).toContain("prefers-color-scheme:dark");
});

test("scrolling down walks along the wall instead of down the page", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("html")).toHaveClass(/\bwalks\b/);
  await walkTo(page, 0);
  expect(await trackX(page)).toBe(0);
  const pinTop = (await page.locator("#pin").boundingBox()).y;
  await walkTo(page, 0.5);
  const mid = await trackX(page);
  expect(mid).toBeLessThan(-1000);                                   // the wall has moved left: we walked right
  expect((await page.locator("#pin").boundingBox()).y).toBeCloseTo(pinTop, 0);   // and the view has not moved
  await walkTo(page, 1);
  const end = await trackX(page);
  expect(end).toBeLessThan(mid);
  const track = await page.evaluate(() => { const last = document.querySelector("#track .stop:last-of-type"); return last.offsetLeft + last.offsetWidth - document.getElementById("pin").clientWidth; });
  expect(Math.abs(-end - track)).toBeLessThanOrEqual(1);             // the far end of the wall is reached, to the pixel
  await expect(page.locator("#torch h2")).toBeInViewport();
});

test("the session's line is drawn only as far as you have walked, and the clock keeps its time", async ({ page }) => {
  await page.goto("/");
  await walkTo(page, 0);
  const drawn = () => page.evaluate(() => document.getElementById("tapeClip").getBoundingClientRect().width);
  const first = await drawn();
  await expect(page.locator("#nowClock")).toHaveText(/^06:\d\d UTC$/);
  await walkTo(page, 0.5);
  const half = await drawn();
  expect(half).toBeGreaterThan(first + 1000);
  await expect(page.locator("#nowClock")).toHaveText(/^1[01]:\d\d UTC$/);
  await walkTo(page, 1);
  expect(await drawn()).toBeGreaterThan(half + 1000);
  await expect(page.locator("#nowClock")).toHaveText(/^15:\d\d UTC$/);
  // 120 five-minute closes laid along the whole wall
  expect(await page.evaluate(() => document.getElementById("tapeLine").getAttribute("points").trim().split(" ").length)).toBe(120);
});

test("the nine drawings stand along the wall, each a traced file in two layers served by the site", async ({ page, request }) => {
  await page.goto("/");
  const pieces = await page.evaluate(() => Array.from(document.querySelectorAll("svg.art")).map((svg) => ({
    file: (svg.querySelector("use.k").getAttribute("href").match(/cast\/([a-z]+)\.svg#k$/) || [])[1],
    colour: (svg.querySelector("use.t").getAttribute("href").match(/cast\/([a-z]+)\.svg#t$/) || [])[1],
    named: svg.getAttribute("role") === "img" ? !!svg.getAttribute("aria-label") : svg.getAttribute("aria-hidden") === "true",
  })));
  expect(pieces.map((p) => p.file)).toEqual(CAST);
  expect(pieces.filter((p) => p.colour !== p.file)).toEqual([]);
  expect(pieces.filter((p) => !p.named)).toEqual([]);
  for (const name of CAST) {
    const res = await request.get("/assets/img/cast/" + name + ".svg");
    expect(res.status(), name).toBe(200);
    const body = await res.text();
    expect(body, name).toContain('<g id="k"');
    expect(body, name).toContain('<g id="t"');
  }
});

test("a drawing comes on when the walk reaches it", async ({ page }) => {
  await page.goto("/");
  const kid = page.locator("#kid");
  await expect(kid).not.toHaveClass(/\bin\b/);
  await walkTo(page, 1);
  await expect(kid).toHaveClass(/\bin\b/);
  await expect(kid.locator("use.t")).toHaveCSS("fill", "rgb(64, 224, 208)");
  expect((await kid.locator("use.k").boundingBox()).width).toBeGreaterThan(80);
});

test("the start of the wall stamps the L, sprays the turn and slams the tag", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("#heroTag")).toHaveClass(/\bin\b/, { timeout: 15000 });
  await expect(page.locator("#heroTag")).toHaveText(/Take the L\.\s*Bring back the W\./);
  expect(await painted(page, "heroCan")).toBeGreaterThan(0.03);
});

test("the torch's beam follows the pointer at the night end of the wall", async ({ page }) => {
  await page.goto("/");
  await walkTo(page, 1);
  const torch = page.locator("#torch");
  const box = await torch.boundingBox();
  const x = Math.round(Math.min(box.x + box.width, 1440) - 300 - box.x), y = Math.round(box.height * 0.3);
  await page.mouse.move(box.x + x, box.y + y);
  await expect.poll(() => torch.evaluate((el) => el.style.getPropertyValue("--mx"))).toBe(x + "px");
  const points = (await page.locator("#beamCone").getAttribute("points")).split(" ").map(Number);
  expect(points).toHaveLength(8);
  expect(points.every(Number.isFinite)).toBe(true);
});

test("the wall carries the real figures and the cost rules", async ({ page }) => {
  await page.goto("/");
  expect(await page.locator("#stats dd").allTextContents()).toEqual(["6", "15.3M", "16", "6.9", "0"]);
  await expect(page.locator(".costs")).toContainText("1.0 pip inside a killzone, 2.5 pips outside one");
  await expect(page.locator(".costs")).toContainText("+ 0.5 pip additional slippage");
  await expect(page.locator(".costs")).toContainText("stop books first");
});

test("reduced motion gets the same stops as a plain column, finished", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/\bwalks\b/);
  expect(await page.evaluate(() => getComputedStyle(document.getElementById("track")).transform)).toBe("none");
  await expect(page.locator("#tape")).toBeHidden();
  expect(await painted(page, "heroCan")).toBeGreaterThan(0.03);
  await expect(page.locator("#heroTag")).toHaveCSS("opacity", "1");
  const tops = await page.evaluate(() => Array.from(document.querySelectorAll(".stop")).map((s) => Math.round(s.getBoundingClientRect().top + scrollY)));
  expect(tops).toHaveLength(8);
  expect([...tops].sort((a, b) => a - b)).toEqual(tops);          // one under the other
  expect(new Set(tops).size).toBe(8);
  await context.close();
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

test("a phone walks the wall too, and no page scrolls sideways", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html")).toHaveClass(/\bwalks\b/);
  for (const share of [0, 0.5, 1]) {
    await walkTo(page, share);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "landing at " + share).toBeLessThanOrEqual(0);
  }
  for (const url of ["/docs/", "/changelog/", "/questions/"]) {
    await page.goto(url);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), url).toBeLessThanOrEqual(0);
  }
  await context.close();
});

test("a window too short for a stop gets the column, not the walk", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 360, height: 600 } });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/\bwalks\b/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await context.close();
});

test("the landing's links lead into the site", async ({ page }) => {
  await page.goto("/");
  const hrefs = await page.evaluate(() => Array.from(document.querySelectorAll("a[href]")).map((a) => a.getAttribute("href")));
  for (const want of ["app/", "docs/", "docs/#pricing", "questions/", "blog/", "about/", "contact/", "changelog/", "terms/", "privacy/", "disclaimer/"]) {
    expect(hrefs, want).toContain(want);
  }
  expect(hrefs.filter((h) => h === "#" || h === "")).toEqual([]);
});

test("the questions have a page of their own", async ({ page }) => {
  const seen = watch(page);
  await page.goto("/questions/");
  await expect(page.locator("h1")).toBeVisible();
  for (const q of ["Is it really free?", "Where does the data come from?", "Do I need to know Smart Money Concepts to use it?",
    "Why is my logged result worse than what the chart showed?", "Can I lose my journal?", "Is this trading advice, or a broker?"]) {
    await expect(page.locator(".prose")).toContainText(q);
  }
  expect(seen.errors).toEqual([]);
  expect(seen.failed).toEqual([]);
});

test("the generated pages wear the same brand", async ({ page }) => {
  const seen = watch(page);
  await page.goto("/docs/");
  await expect(page.locator(".masthead .brand svg.mk")).toBeVisible();
  expect(await page.evaluate(() => getComputedStyle(document.body).fontFamily)).toContain("Instrument Sans");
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
