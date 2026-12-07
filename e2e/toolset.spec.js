// The whole tool set: every tool of every rail group can be drawn, is stored under its own
// name and comes back after a reload; the flyouts, the favourites and the toolbar of the
// selected drawing.
const { test, expect } = require("@playwright/test");
const { answerAll } = require("./ask");
const { tipOf } = require("./tip");
const { arm } = require("./arm");
const { chartsReady } = require("./ready");

function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
let errors;
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(() => { expect(errors).toEqual([]); });

async function open(page) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=200");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await chartsReady(page);
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const stored = (page) => R(page, () => window.__replay.drawings());

/* Draw `tool` with the gestures its kind takes: one click per point, a double-click to end a
   free-length tool, a press-and-drag for the brushes. Points zigzag left to right. */
async function drawTool(page, tool) {
  const spec = await R(page, (t) => {
    const s = window.LightweightChartsDrawing.OVERLAY_SPECS[window.ReplayTools.kind(t)];
    return { clicks: s.pointCount, free: !!s.variableLength, kind: s.kind };
  }, tool);
  const box = await page.locator("#chart").boundingBox();
  const at = (i) => [box.x + box.width * (0.16 + 0.075 * i), box.y + box.height * (i % 2 ? 0.36 : 0.62)];
  await arm(page, tool);
  if (spec.kind === "brush" || spec.kind === "highlighter") {
    await page.mouse.move(...at(0)); await page.mouse.down();
    for (let i = 1; i <= 4; i++) await page.mouse.move(...at(i), { steps: 4 });
    await page.mouse.up();
  } else if (spec.free) {
    for (let i = 0; i < 3; i++) { await page.mouse.click(...at(i)); await page.waitForTimeout(120); }
    await page.mouse.dblclick(...at(3));
  } else {
    for (let i = 0; i < spec.clicks; i++) { await page.mouse.click(...at(i)); await page.waitForTimeout(120); }
  }
  await page.waitForTimeout(150);
}

const GROUPS = ["lines", "fib", "shapes", "text", "patterns", "measure", "position"];
for (const group of GROUPS) {
  test("every tool of the " + group + " group draws, is stored under its name and survives a reload", async ({ page }) => {
    test.setTimeout(120000);
    await open(page);
    await answerAll(page, "A note");
    const tools = await R(page, (g) => window.ReplayTools.GROUPS.filter((x) => x.id === g)[0].sections
      .reduce((all, s) => all.concat(s[1]), []), group);
    expect(tools.length).toBeGreaterThan(0);
    for (const tool of tools) {
      await drawTool(page, tool);
      const list = await stored(page);
      expect(list.map((d) => d.name), "after " + tool).toEqual(tools.slice(0, tools.indexOf(tool) + 1));
    }
    const before = await stored(page);
    for (const d of before) {
      expect(d.points.every((p) => Number.isFinite(p.timestamp) && Number.isFinite(p.value)), d.name).toBe(true);
      expect(await R(page, (n) => window.ReplayTools.enough(n.name, n.count), { name: d.name, count: d.points.length }), d.name).toBe(true);
    }
    await page.reload();
    await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
    await chartsReady(page);
    const after = await stored(page);
    expect(after).toEqual(before);
    // Every one is back on the chart, at the points it was stored with.
    const live = await R(page, () => window.__replay.drawings().map((d) => {
      const ov = window.__replay.chart.getOverlayById(d.id);
      return ov ? { name: ov.name, same: JSON.stringify(ov.points) === JSON.stringify(d.points), extra: JSON.stringify(ov.extendData) === JSON.stringify(d.extendData) } : null;
    }));
    expect(live).toEqual(tools.map((name) => ({ name, same: true, extra: true })));
    await expect(page.locator("#tree li")).toHaveCount(tools.length);
  });
}

test("a flyout lists its group; picking a tool puts it on the rail and it is still there after a reload", async ({ page }) => {
  await open(page);
  await expect(page.locator("#flyout")).toBeHidden();
  await page.click('.rail button[data-flyout="lines"]');
  await expect(page.locator("#flyout")).toBeVisible();
  await expect(page.locator("#flyout button[data-pick]")).toHaveCount(17);
  await expect(page.locator('#flyout button[data-pick="segment"]')).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  await expect(page.locator("#flyout")).toBeHidden();
  await page.click('.rail button[data-flyout="lines"]');
  await page.click('#flyout button[data-pick="pitchfork"]');
  await expect(page.locator("#flyout")).toBeHidden();
  const held = page.locator('.rail .rgroup[data-group="lines"] button[data-tool]');
  await expect(held).toHaveAttribute("data-tool", "pitchfork");
  await expect(held).toHaveAttribute("aria-pressed", "true");
  expect(await tipOf(held)).toBe("Pitchfork");
  await expect(page.locator('.rail button[data-tool="cursor"]')).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");            // lets go of the tool
  await expect(held).toHaveAttribute("aria-pressed", "false");
  await expect(page.locator('.rail button[data-tool="cursor"]')).toHaveAttribute("aria-pressed", "true");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await chartsReady(page);   // a cached reload drops the veil before the chart has painted
  await expect(page.locator('.rail .rgroup[data-group="lines"] button[data-tool]')).toHaveAttribute("data-tool", "pitchfork");
  // A click outside closes an open flyout without arming anything.
  await page.click('.rail button[data-flyout="fib"]');
  await expect(page.locator("#flyout")).toBeVisible();
  await page.click("#clock");
  await expect(page.locator("#flyout")).toBeHidden();
  expect(await R(page, () => window.__replay.chart.armed())).toBe(false);
});

test("a star in the flyout makes a favourite: a named chip that arms the tool and survives a reload", async ({ page }) => {
  await open(page);
  await page.click('.rail button[data-flyout="patterns"]');
  await page.click('#flyout button[data-star="abcd-pattern"]');
  await expect(page.locator('#flyout button[data-star="abcd-pattern"]')).toHaveAttribute("aria-pressed", "true");
  const chip = page.locator('#favbar button[data-fav="abcd-pattern"]');
  await expect(chip).toBeVisible();
  await expect(chip).toHaveText("ABCD pattern");
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await chartsReady(page);   // a cached reload drops the veil before the chart has painted
  await page.click('#favbar button[data-fav="abcd-pattern"]');
  await expect(page.locator('.rail .rgroup[data-group="patterns"] button[data-tool]')).toHaveAttribute("data-tool", "abcd-pattern");
  await expect(page.locator('.rail .rgroup[data-group="patterns"] button[data-tool]')).toHaveAttribute("aria-pressed", "true");
  expect(await R(page, () => window.__replay.chart.armed())).toBe(true);
  // The star again takes it off the strip.
  await page.click('.rail button[data-flyout="patterns"]');
  await page.click('#flyout button[data-star="abcd-pattern"]');
  await expect(page.locator("#favbar")).toBeHidden();
});

async function drawLine(page) {
  await arm(page, "segment");
  const box = await page.locator("#chart").boundingBox();
  for (const [fx, fy] of [[0.3, 0.6], [0.55, 0.35]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(200);
  }
  // On the line, halfway: selects it.
  await page.mouse.click(box.x + box.width * 0.425, box.y + box.height * 0.475);
  await page.waitForTimeout(150);
}
const look = (page) => R(page, () => { const r = window.__replay, d = r.drawings()[0]; return { stored: d.styles, live: r.chart.styleOf(d.id) }; });

test("the selected drawing's toolbar changes its colour, width and line style; each change is stored and undoable", async ({ page }) => {
  await open(page);
  await expect(page.locator(".drawbar")).toHaveCount(0);
  await drawLine(page);
  const bar = page.locator(".drawbar");
  await expect(bar).toBeVisible();
  await expect(bar.locator(".dname")).toHaveText("Trend line");
  await expect(bar.locator('button[data-pal="backgroundColor"]')).toHaveCount(0);   // a line has no fill
  const first = await look(page);
  expect(first.stored).toBeNull();

  await bar.locator('button[data-pal="color"]').click();
  await bar.locator('.dpal button[data-c="#f23645"]').click();
  expect((await look(page)).stored).toEqual({ color: "#f23645" });
  expect((await look(page)).live.color).toBe("#f23645");
  await bar.locator('select[data-set="width"]').selectOption("3");
  await bar.locator('select[data-set="lineStyle"]').selectOption("dashed");
  expect((await look(page)).stored).toEqual({ color: "#f23645", width: 3, lineStyle: "dashed" });
  expect((await look(page)).live).toMatchObject({ color: "#f23645", width: 3, lineStyle: "dashed" });
  await expect(bar).toBeVisible();   // the drawing stays selected through its own changes

  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await chartsReady(page);   // a cached reload drops the veil before the chart has painted
  expect((await look(page)).stored).toEqual({ color: "#f23645", width: 3, lineStyle: "dashed" });
  expect((await look(page)).live).toMatchObject({ color: "#f23645", width: 3, lineStyle: "dashed" });

  // Undo history is per visit: change once more and take it back.
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.425, box.y + box.height * 0.475);
  await bar.locator('select[data-set="width"]').selectOption("1");
  expect((await look(page)).live.width).toBe(1);
  await page.keyboard.press("Meta+z");
  expect((await look(page)).stored).toEqual({ color: "#f23645", width: 3, lineStyle: "dashed" });
  expect((await look(page)).live.width).toBe(3);
});

test("a filled shape has a fill colour; lock turns the toolbar's controls off; remove takes the drawing away, undoably", async ({ page }) => {
  await open(page);
  await arm(page, "rectBox");
  const box = await page.locator("#chart").boundingBox();
  for (const [fx, fy] of [[0.3, 0.4], [0.5, 0.6]]) {
    await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy);
    await page.waitForTimeout(200);
  }
  await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);   // on its top edge
  const bar = page.locator(".drawbar");
  await expect(bar).toBeVisible();
  await bar.locator('button[data-pal="backgroundColor"]').click();
  await bar.locator('.dpal button[data-c="#4cc286"]').click();
  expect((await look(page)).stored).toEqual({ backgroundColor: "#4cc286" });
  expect((await look(page)).live.fill).toBe("#4cc286");

  await bar.locator('button[data-act="lock"]').click();
  expect(await R(page, () => window.__replay.drawings()[0].lock)).toBe(true);
  await expect(bar.locator('button[data-pal="color"]')).toBeDisabled();
  await expect(bar.locator('button[data-act="remove"]')).toBeDisabled();
  await page.keyboard.press("Delete");                       // a locked drawing stays
  expect((await stored(page)).length).toBe(1);
  await bar.locator('button[data-act="lock"]').click();
  await bar.locator('button[data-act="remove"]').click();
  expect((await stored(page)).length).toBe(0);
  await expect(bar).toBeHidden();
  await page.keyboard.press("Meta+z");
  expect((await stored(page)).length).toBe(1);
  expect((await look(page)).stored).toEqual({ backgroundColor: "#4cc286" });
});

test("a stored drawing with a hostile look, extra data or an unknown tool is listed but drawn with nothing of it", async ({ page }) => {
  await open(page);
  const t = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor - 40].time * 1000);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  const pts = [{ timestamp: t, value: px }, { timestamp: t + 20 * 300000, value: px + 0.001 }];
  await R(page, ([pts]) => {
    const key = "smcreplay.s." + window.__replay.session.id, s = JSON.parse(localStorage.getItem(key));
    const d = (o) => Object.assign({ lock: false, visible: true, madeAt: null, extendData: null, styles: null, points: pts }, o);
    s.drawings = { EURUSD: [
      d({ id: "h1", name: "segment", styles: { color: "javascript:alert(1)", width: 99, lineStyle: "<img src=x onerror=window.__xss=1>", levels: "x" } }),
      d({ id: "h2", name: "circle", extendData: { fmt: "2", closed: "yes", pattern: { base: "x", bars: "y" } } }),
      d({ id: "h3", name: "bar-pattern", extendData: { pattern: { base: 1, bars: [[1, 2, "3", 4]] } } }),   // cannot be drawn without its candles
      d({ id: "h4", name: "table" }),                                                                        // not a tool here
      d({ id: "h5", name: "note", extendData: { toString: "x" } }),
    ] };
    localStorage.setItem(key, JSON.stringify(s));
  }, [pts]);
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await chartsReady(page);   // a cached reload drops the veil before the chart has painted
  await expect(page.locator("#tree li")).toHaveCount(5);
  const r = await R(page, () => {
    const c = window.__replay.chart, on = (id) => !!c.getOverlayById(id);
    return { mounted: ["h1", "h2", "h3", "h4", "h5"].map(on), look: c.styleOf("h1"), stored: c.getOverlayById("h1").styles,
      circle: c.getOverlayById("h2").extendData, note: c.getOverlayById("h5").extendData, xss: window.__xss };
  });
  expect(r.mounted).toEqual([true, true, false, false, true]);
  expect(r.look).toMatchObject({ color: "#2962ff", width: 2, lineStyle: "solid" });   // the tool's own look
  expect(r.stored).toBeNull();
  expect(r.circle).toBeNull();
  expect(r.note).toBeNull();
  expect(r.xss).toBeUndefined();
  expect(await page.locator("#tree img").count()).toBe(0);
});
