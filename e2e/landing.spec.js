const { test, expect } = require("@playwright/test");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const CAST = ["torch", "bench", "peek", "camera", "gardener", "sprayer"];
const LINES = ["The next bar is dark.", "Afterwards, everyone knew.", "No peeking.", "Lose in private.", "Win from loss.", "Your turn."];

// The walk is drawn by software in CI, so it gets a smaller window and more time than the rest of the suite.
test.describe.configure({ timeout: 150000 });
test.use({ viewport: { width: 1024, height: 640 } });

// Everything the page asked for and everything that went wrong while it loaded.
function watch(page) {
  const seen = { errors: [], failed: [], hosts: new Set(), rasters: [], urls: [] };
  page.on("pageerror", (e) => seen.errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") seen.errors.push(m.text()); });
  page.on("requestfailed", (r) => seen.failed.push(r.url()));
  page.on("response", (r) => {
    if (r.status() >= 400) seen.failed.push(r.status() + " " + r.url());
    const type = r.headers()["content-type"] || "";
    if (type.startsWith("image/") && !type.startsWith("image/svg")) seen.rasters.push(r.url());
  });
  page.on("request", (r) => { const u = new URL(r.url()); seen.urls.push(u.pathname); if (u.protocol.startsWith("http")) seen.hosts.add(u.host); });
  return seen;
}

// Open the landing and wait until the walk has drawn its first frame.
async function enter(page, url = "/") {
  await page.goto(url);
  await expect(page.locator("html")).toHaveClass(/\bready\b/, { timeout: 90000 });
}

// Walk to a room (0 to 5) the way a visitor does: by scrolling down.
async function walkTo(page, room) {
  await page.evaluate((k) => {
    const walk = document.getElementById("walk");
    window.scrollTo({ top: walk.getBoundingClientRect().top + scrollY + ((walk.offsetHeight - innerHeight) * k) / 5, behavior: "instant" });
  }, room);
  await expect.poll(() => page.locator("#walk").getAttribute("data-s"), { timeout: 60000 }).toBe(room.toFixed(3));
}

// Share of the picture that is not black, read in the frame it was drawn in.
function lit(page) {
  return page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => {
    const c = document.createElement("canvas"); c.width = 96; c.height = 60;
    const x = c.getContext("2d"); x.drawImage(document.getElementById("gl"), 0, 0, 96, 60);
    const d = x.getImageData(0, 0, 96, 60).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 90) n++;
    done(n / (d.length / 4));
  }))));
}

const tops = (page) => page.evaluate(() => Array.from(document.querySelectorAll(".room")).map((s) => Math.round(s.getBoundingClientRect().top + scrollY)));
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test("the landing loads clean, asks no other host for anything and loads no photograph", async ({ page, baseURL }) => {
  const seen = watch(page);
  await enter(page);
  for (const room of [0, 2, 4, 5]) await walkTo(page, room);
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

test("with WebGL the page is a walk: scrolling goes from room to room and the picture stays put", async ({ page }) => {
  await enter(page);
  await expect(page.locator("html")).toHaveClass(/\bdepth\b/);
  const gl = page.locator("#gl");
  await expect(gl).toHaveCSS("position", "fixed");
  const box = await gl.boundingBox();
  expect(box.width).toBe(1024);
  await expect(page.locator(".room.on")).toHaveId("dark");
  expect(await lit(page)).toBeGreaterThan(0.03);                       // the torch has found the wall
  await walkTo(page, 2);
  await expect(page.locator(".room.on")).toHaveId("peek");
  await expect(page.locator(".room.on")).toHaveCount(1);
  expect((await gl.boundingBox()).y).toBe(box.y);                      // we moved, the view did not
  await expect(page.locator("#peek .lede")).toBeInViewport();
  await expect(page.locator("#dark .lede")).toBeHidden();
  await walkTo(page, 5);
  await expect(page.locator(".room.on")).toHaveId("turn");
  await expect(page.locator('#turn a[href="app/"]')).toBeInViewport();
});

test("the walk starts at night and ends in daylight, and the page's colours go with it", async ({ page }) => {
  await enter(page);
  await expect(page.locator("html")).not.toHaveClass(/\bday\b/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(6, 6, 7)");
  await walkTo(page, 5);
  await expect(page.locator("html")).toHaveClass(/\bday\b/);
  await expect(page.locator("body")).toHaveCSS("background-color", "rgb(244, 243, 239)");
  expect(await lit(page)).toBeGreaterThan(0.9);                        // paper, wall to wall
});

test("every room keeps its stencilled line for readers and its two sentences for everyone", async ({ page }) => {
  await enter(page);
  const heads = await page.evaluate(() => Array.from(document.querySelectorAll(".room h1, .room h2")).map((h) => h.textContent.replace(/\s+/g, " ").trim()));
  expect(heads).toEqual(LINES);
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("The next bar is dark.");   // off screen, still in the outline
  for (const room of [0, 3]) {
    await walkTo(page, room);
    const words = (await page.locator(".room.on .lede").innerText()).split(/\s+/).length;
    expect(words).toBeGreaterThan(14);
  }
});

test("“more” slides a room's detail out as a sheet, and Escape puts it back", async ({ page }) => {
  await enter(page);
  await walkTo(page, 1);
  const more = page.locator("#after .more"), sheet = page.locator("#after-more");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(sheet).toBeHidden();
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("html")).toHaveClass(/\bopened\b/);
  await expect(sheet.locator("h3")).toBeInViewport();
  await expect(sheet).toContainText("Hindsight never takes the losing entry.");
  await expect.poll(async () => { const b = await sheet.boundingBox(); return Math.round(b.x + b.width) + "," + Math.round(b.height); }).toBe("1024,640");   // it comes to rest against the right edge, top to bottom
  await expect(sheet.locator(".x")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(more).toHaveAttribute("aria-expanded", "false");
  await expect(sheet).toBeHidden();
  await expect(more).toBeFocused();
});

test("walking on puts an open detail away", async ({ page }) => {
  await enter(page);
  await walkTo(page, 2);
  await page.locator("#peek .more").click();
  await expect(page.locator("#peek-more .steps li")).toHaveCount(3);
  await expect(page.locator("#peek-more")).toBeVisible();
  await walkTo(page, 3);
  await expect(page.locator("#peek .more")).toHaveAttribute("aria-expanded", "false");
  await expect(page.locator("html")).not.toHaveClass(/\bopened\b/);
});

test("the details carry the real figures, the ladder and the cost rules", async ({ page }) => {
  await enter(page);
  expect(await page.locator("#stats dd").allTextContents()).toEqual(["6", "15.3M", "16", "6.9", "0"]);
  await expect(page.locator(".costs")).toContainText("1.0 pip inside a killzone, 2.5 pips outside one");
  await expect(page.locator(".costs")).toContainText("+ 0.5 pip additional slippage");
  await expect(page.locator(".costs")).toContainText("stop books first");
  await expect(page.locator("#rr .r-bar")).toHaveCount(12);
  await expect(page.locator("#rr .r-big")).toHaveText("+2.5R");
});

test("sound is off until it is asked for", async ({ page }) => {
  const seen = watch(page);
  await enter(page);
  const snd = page.locator("#snd");
  await expect(snd).toHaveAttribute("aria-pressed", "false");
  await snd.click();
  await expect(snd).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveClass(/\bsound\b/);
  await snd.click();
  await expect(snd).toHaveAttribute("aria-pressed", "false");
  expect(seen.errors).toEqual([]);
});

test("reduced motion gets the plain column: six rooms one under the other, every detail on the page", async ({ browser }) => {
  const context = await browser.newContext({ reducedMotion: "reduce" });
  const page = await context.newPage();
  const seen = watch(page);
  await page.goto("/");
  await page.waitForLoadState("networkidle");
  await expect(page.locator("html")).not.toHaveClass(/\bdepth\b/);
  await expect(page.locator("#gl")).toBeHidden();
  expect(seen.urls.filter((u) => u.endsWith("depth.js"))).toEqual([]);   // the walk's script is not even fetched
  const y = await tops(page);
  expect(y).toHaveLength(6);
  expect([...y].sort((a, b) => a - b)).toEqual(y);
  expect(new Set(y).size).toBe(6);
  await expect(page.locator("#dark h1")).toBeVisible();
  await expect(page.locator("#after-more")).toBeVisible();
  await expect(page.locator("#after .more")).toBeHidden();
  await expect(page.locator('#dark a[href="app/"]')).toBeVisible();
  expect(seen.errors).toEqual([]);
  await context.close();
});

test("the column shows the six drawings, each a traced file in two layers served by the site", async ({ page, request }) => {
  await page.goto("/?plain");
  await expect(page.locator("html")).not.toHaveClass(/\bdepth\b/);
  const pieces = await page.evaluate(() => Array.from(document.querySelectorAll("svg.art")).map((svg) => ({
    file: (svg.querySelector("use.k").getAttribute("href").match(/cast\/([a-z]+)\.svg#k$/) || [])[1],
    colour: (svg.querySelector("use.t").getAttribute("href").match(/cast\/([a-z]+)\.svg#t$/) || [])[1],
    named: svg.getAttribute("role") === "img" && !!svg.getAttribute("aria-label"),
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
  expect(fs.readdirSync(path.join(ROOT, "assets/img/cast")).sort()).toEqual(CAST.map((n) => n + ".svg").sort());   // and no drawing is shipped unused
  await page.locator("#idea").scrollIntoViewIfNeeded();
  await expect(page.locator("#idea")).toHaveClass(/\bin\b/);
  await expect(page.locator("#idea use.t")).toHaveCSS("fill", "rgb(25, 195, 182)");
  await expect(page.locator("#plainLink")).toHaveText("Walk-through version of this page");
  await expect(page.locator("#plainLink")).toHaveAttribute("href", "./");
});

test("without WebGL the page is the column", async ({ browser }) => {
  const context = await browser.newContext();
  await context.addInitScript(() => {
    const get = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (kind, ...rest) { return /^webgl/.test(kind) ? null : get.call(this, kind, ...rest); };
  });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/\bdepth\b/);
  await expect(page.locator("#dark h1")).toBeVisible();
  expect((await tops(page)).length).toBe(6);
  await context.close();
});

test("if the walk's script cannot be loaded, the page goes back to the column", async ({ page }) => {
  await page.route("**/assets/js/depth.js", (route) => route.abort());
  await page.goto("/");
  await expect(page.locator("html")).not.toHaveClass(/\bdepth\b/, { timeout: 15000 });
  await expect(page.locator("#gl")).toBeHidden();
  await expect(page.locator("#dark h1")).toBeVisible();
  await expect(page.locator("#after-more")).toBeVisible();
});

test("the bundle the page loads is the one the source builds", async () => {
  const esbuild = require("esbuild");
  const out = await esbuild.build({ entryPoints: [path.join(ROOT, "src/landing/main.js")], bundle: true, minify: true, format: "iife", target: "es2020", legalComments: "none", write: false, logLevel: "silent" });
  expect(out.outputFiles[0].text === fs.readFileSync(path.join(ROOT, "assets/js/depth.js"), "utf8"), "assets/js/depth.js is stale: run `npm run build`").toBe(true);
});

test("light is the default and dark follows the system", async ({ browser }) => {
  for (const [scheme, paper] of [["light", "rgb(255, 255, 255)"], ["dark", "rgb(11, 11, 12)"]]) {
    const context = await browser.newContext({ colorScheme: scheme });
    const page = await context.newPage();
    await page.goto("/?plain");
    await expect(page.locator("body")).toHaveCSS("background-color", paper);
    await page.goto("/docs/");
    await expect(page.locator("body")).toHaveCSS("background-color", paper);
    await context.close();
  }
});

test("a phone walks too: the rooms are laid out tall, the sheet comes up from below, and nothing scrolls sideways", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const seen = watch(page);
  await enter(page);
  await expect(page.locator("html")).toHaveClass(/\bdepth\b/);
  for (const room of [0, 2, 5]) {
    await walkTo(page, room);
    expect(await sideways(page), "landing at room " + room).toBeLessThanOrEqual(0);
    const say = await page.locator(".room.on .say").boundingBox();
    expect(say.x).toBe(0); expect(say.width).toBe(390);                 // the caption is the bottom of the screen
    expect(Math.round(say.y + say.height)).toBe(844);
  }
  await walkTo(page, 2);
  await page.locator("#peek .more").tap();
  const sheet = page.locator("#peek-more");
  await expect(sheet.locator("h3")).toBeInViewport();
  await expect.poll(async () => { const b = await sheet.boundingBox(); return Math.round(b.y + b.height); }).toBe(844);
  expect((await sheet.boundingBox()).y).toBeGreaterThan(160);           // the drawing keeps the top of the screen
  await sheet.locator(".x").tap();
  await expect(sheet).toBeHidden();
  expect(seen.errors).toEqual([]);
  for (const url of ["/?plain", "/docs/", "/changelog/", "/questions/"]) {
    await page.goto(url);
    expect(await sideways(page), url).toBeLessThanOrEqual(0);
  }
  await context.close();
});

test("the landing's links lead into the site", async ({ page }) => {
  await page.goto("/?plain");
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
  await page.goto("/?plain");
  await expect(page.locator(".foot-brand .win")).toHaveText("win");
  await expect(page.locator(".foot-brand")).toContainText("winfromloss");
});
