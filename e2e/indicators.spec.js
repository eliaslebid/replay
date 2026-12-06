const { test, expect } = require("@playwright/test");
const { tipOf } = require("./tip");
const R = (page, fn, arg) => page.evaluate(fn, arg);
let errors;
test.beforeEach(({ page }) => {
  errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
});
test.afterEach(() => { expect(errors).toEqual([]); });
async function open(page, query) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("kept")) { localStorage.clear(); sessionStorage.setItem("kept", "1"); } });
  await page.goto("/app/?" + (query || "sym=EURUSD&tf=5m&from=2025-03-04&at=900"));
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
}
async function turnOn(page, ids) {
  await page.click("#indBtn");
  for (const id of ids) await page.check("#" + id);
  await page.keyboard.press("Escape");
}
const ALL = ["indAsia", "indPdhl", "indMidnight", "indFvg", "indStructure", "indEma", "indVwap"];

test("turning an indicator on draws it, and it is remembered", async ({ page }) => {
  await open(page);
  expect(await R(page, () => window.__replay.indMounted())).toBe(0);
  await turnOn(page, ["indFvg"]);
  expect(await R(page, () => window.__replay.ind().filter((o) => o.k === "gap").length)).toBeGreaterThan(0);
  expect(await R(page, () => window.__replay.indMounted())).toBeGreaterThan(0);
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await page.click("#indBtn");
  await expect(page.locator("#indFvg")).toBeChecked();
  expect(await R(page, () => window.__replay.indMounted())).toBeGreaterThan(0);
  await page.uncheck("#indFvg");
  expect(await R(page, () => window.__replay.indMounted())).toBe(0);
});

test("nothing drawn is ahead of the clock, before or after stepping", async ({ page }) => {
  await open(page);
  await turnOn(page, ALL);
  for (let k = 0; k < 4; k++) {
    const late = await R(page, () => {
      const now = window.__replay.session.clockTs, out = [];
      window.__replay.ind().forEach((o) => {
        [o.from, o.to, o.time].forEach((t) => { if (t != null && t > now) out.push(o.id); });
        (o.points || []).forEach((p) => { if (p[0] > now) out.push(o.id); });
      });
      return out;
    });
    expect(late).toEqual([]);
    await page.click("#next10");
  }
  const kinds = await R(page, () => Array.from(new Set(window.__replay.ind().map((o) => o.k))).sort());
  expect(kinds).toEqual(["box", "break", "gap", "level", "line", "swing"]);
});

test("the chart shows what the pure module returns for the candles on screen", async ({ page }) => {
  await open(page);
  await turnOn(page, ["indFvg", "indStructure"]);
  await page.click("#next10");
  const same = await R(page, () => {
    const r = window.__replay, bars = r.S.display.slice(-1500), p = r.session.prefs.ind;
    const want = window.ReplayIndicators.run("fvg", bars, { showFilled: p.fvgFilled })
      .concat(window.ReplayIndicators.run("structure", bars, { strength: p.swing })).map((o) => o.id).sort();
    return JSON.stringify(want) === JSON.stringify(r.ind().map((o) => o.id).sort());
  });
  expect(same).toBe(true);
});

test("the swing strength and the EMA length are applied", async ({ page }) => {
  await open(page);
  await turnOn(page, ["indStructure", "indEma"]);
  const a = await R(page, () => window.__replay.ind().filter((o) => o.k === "swing").length);
  await page.click("#indBtn");
  await page.fill("#indSwing", "4");
  await page.fill("#indEmaLen", "50");
  await page.keyboard.press("Escape");
  const b = await R(page, () => ({ swings: window.__replay.ind().filter((o) => o.k === "swing").length,
    line: window.__replay.ind().filter((o) => o.k === "line")[0].name, prefs: window.__replay.session.prefs.ind }));
  expect(b.swings).toBeLessThan(a);
  expect(b.line).toBe("EMA 50");
  expect(b.prefs.swing).toBe(4);
  expect(b.prefs.emaLen).toBe(50);
});

test("session levels and VWAP are left out on D1; gaps, structure and EMA stay", async ({ page }) => {
  await open(page);
  await turnOn(page, ALL);
  await page.selectOption("#tf", "1d");
  const kinds = await R(page, () => Array.from(new Set(window.__replay.ind().map((o) => o.k + ":" + (o.name || o.tag || o.text || "")))));
  expect(kinds.some((k) => k.startsWith("box:asia") || k === "level:PDH" || k === "line:VWAP" || k === "level:00:00")).toBe(false);
  expect(kinds.some((k) => k.startsWith("line:EMA"))).toBe(true);
});

test("VWAP is off for bars without volume", async ({ page }) => {
  await page.route("**/data/EURUSD/**/*.json", async (route) => {
    const res = await route.fetch(), body = await res.json();
    delete body.v; delete body.vd;
    await route.fulfill({ response: res, json: body });
  });
  await page.route("**/data/EURUSD/*.json", async (route) => {
    const res = await route.fetch(), body = await res.json();
    delete body.v; delete body.vd;
    await route.fulfill({ response: res, json: body });
  });
  await open(page);
  await page.click("#indBtn");
  await expect(page.locator("#indVwap")).toBeDisabled();
  expect(await tipOf(page.locator("#indVwap"))).toBe("This instrument has no volume.");
});

test("indicators follow a timeframe change, a symbol change and the M1 clock", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-04");
  await turnOn(page, ALL);
  await page.selectOption("#tf", "1m");
  await page.click("#next10");
  expect(await R(page, () => window.__replay.indMounted())).toBeGreaterThan(0);
  await page.selectOption("#tf", "15m");
  await page.selectOption("#symbol", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  expect(await R(page, () => window.__replay.indMounted())).toBeGreaterThan(0);
});

test("indicator overlays stay out of the object tree and cannot be selected", async ({ page }) => {
  await open(page);
  await turnOn(page, ["indFvg", "indPdhl"]);
  expect(await R(page, () => window.__replay.drawings().length)).toBe(0);
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  expect(await R(page, () => window.__replay.drawings().length)).toBe(0);
  expect(await R(page, () => window.__replay.chart.selection().length)).toBe(0);
});
