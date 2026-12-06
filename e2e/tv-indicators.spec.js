// The five TradingView ports in the indicator menu: switched on, drawn, configured, remembered.
const { test, expect } = require("@playwright/test");
const { chartsReady } = require("./ready");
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
async function reload(page) {
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
}
async function turnOn(page, ids) {
  await page.click("#indBtn");
  for (const id of ids) await page.check("#tvOn-" + id);
  await page.keyboard.press("Escape");
}
/* The kinds of the active pane's tv specs whose id starts with `prefix`. */
const kinds = (page, prefix) => R(page, (p) => Array.from(new Set(window.__replay.tv()
  .filter((o) => o.id.startsWith(p + ":")).map((o) => o.k))).sort(), prefix);
const count = (page, prefix, k) => R(page, ([p, k]) => window.__replay.tv()
  .filter((o) => o.id.startsWith(p + ":") && o.k === k).length, [prefix, k]);
const settings = async (page, id) => {
  await page.click("#indBtn");
  await page.click("#tvSet-" + id);
  await expect(page.locator("#tvDlg")).toBeVisible();
  await expect(page.locator("#indMenu")).toBeHidden();
};

test("the menu lists the five ports with a checkbox and a settings button each", async ({ page }) => {
  await open(page);
  await page.click("#indBtn");
  const rows = await R(page, () => window.ReplayTvSchema.LIST.map((x) => x.id));
  expect(rows).toEqual(["watermark", "fractals", "ampm", "sessions", "ranges"]);
  for (const id of rows) {
    await expect(page.locator("#tvOn-" + id)).not.toBeChecked();
    await expect(page.locator("#tvSet-" + id)).toHaveAttribute("aria-label",
      "Settings of " + await R(page, (id) => window.ReplayTvSchema.byId(id).name, id));
  }
  await expect(page.locator("#indMenu .hint")).toContainText("sessions draw up to H4 and ranges up to H1");
  expect(await R(page, () => window.__replay.tv().length)).toBe(0);
  expect(await R(page, () => window.__replay.tvWatermark())).toBeNull();
});

const DRAWS = { fractals: ["tvmark"], sessions: ["tvbox", "tvtext"], ampm: ["tvbox", "tvtext"], ranges: ["tvbox", "tvtext"] };
for (const id of Object.keys(DRAWS)) {
  test(id + ": switching it on draws it, a reload keeps it, switching it off removes it", async ({ page }) => {
    await open(page);
    await turnOn(page, [id]);
    const want = (got) => DRAWS[id].every((k) => got.includes(k));
    expect(want(await kinds(page, id))).toBe(true);
    await reload(page);
    expect(want(await kinds(page, id))).toBe(true);
    await page.click("#indBtn");
    await expect(page.locator("#tvOn-" + id)).toBeChecked();
    await page.uncheck("#tvOn-" + id);
    expect(await kinds(page, id)).toEqual([]);
    expect(await R(page, () => window.__replay.session.prefs.tv)).toMatchObject({ [id]: { on: false } });
  });
}

test("watermark: switching it on draws its tables, a reload keeps it, switching it off removes it", async ({ page }) => {
  await open(page);
  await turnOn(page, ["watermark"]);
  const drawn = () => R(page, () => ({ model: window.__replay.tvWatermark(), cells: window.__replay.chart.watermarkCount(),
    specs: window.__replay.tv().length }));
  // The chart lays the cells out when it paints, on a later frame.
  const cells = () => expect.poll(() => R(page, () => window.__replay.chart.watermarkCount()));
  let d = await drawn();
  expect(d.model.tables.length).toBe(2);
  expect(d.model.tables[1].cells[1].text).toBe("EURUSD | 5M");
  expect(d.specs).toBe(0);
  await cells().toBeGreaterThan(0);
  await reload(page);
  await chartsReady(page);
  d = await drawn();
  expect(d.model).not.toBeNull();
  await cells().toBeGreaterThan(0);
  await page.click("#indBtn");
  await page.uncheck("#tvOn-watermark");
  d = await drawn();
  expect(d.model).toBeNull();
  await cells().toBe(0);
});

test("the gear opens the dialog: edits apply at once, Cancel restores, Ok is kept", async ({ page }) => {
  await open(page);
  await turnOn(page, ["ranges"]);
  const lines = () => count(page, "ranges", "tvline");
  const before = await lines();
  expect(before).toBeGreaterThan(0);
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  const edited = await lines();
  expect(edited).toBeLessThan(before);
  await page.click("#tvCancel");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await lines()).toBe(before);
  expect(await R(page, () => window.__replay.session.prefs.tv.ranges.v.in_12)).toBe(4);
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  await page.click("#tvOk");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await lines()).toBe(edited);
  await reload(page);
  expect(await lines()).toBe(edited);
  expect(await R(page, () => window.__replay.session.prefs.tv.ranges.v.in_12)).toBe(1);
});

test("Ok on an indicator that is off switches it on; Cancel leaves it off", async ({ page }) => {
  await open(page);
  await settings(page, "fractals");
  await page.click("#tvCancel");
  expect(await R(page, () => window.__replay.session.prefs.tv.fractals.on)).toBe(false);
  expect(await R(page, () => window.__replay.tv().length)).toBe(0);
  await settings(page, "fractals");
  await page.click("#tvOk");
  expect(await R(page, () => window.__replay.session.prefs.tv.fractals.on)).toBe(true);
  expect(await count(page, "fractals", "tvmark")).toBeGreaterThan(0);
});

test("the site preset on sessions draws the opens and the prior day's high and low", async ({ page }) => {
  await open(page);
  await turnOn(page, ["sessions"]);
  await settings(page, "sessions");
  await page.click("#tvPreset");
  await page.click("#tvOk");
  const texts = await R(page, () => Array.from(new Set(window.__replay.tv().filter((o) => o.k === "tvtext").map((o) => o.text))));
  for (const t of ["DO", "WO", "MO", "NYM", "PDH", "PDL"]) expect(texts).toContain(t);
});

test("nothing is computed from bars after the cursor, step after step", async ({ page }) => {
  await open(page);
  await turnOn(page, ["sessions", "ranges", "fractals"]);
  for (let k = 0; k < 30; k++) {
    const bad = await R(page, () => {
      const d = window.__replay.S.display, last = d[d.length - 1].time, out = [];
      window.__replay.tv().forEach((o) => {
        if (o.k === "tvmark" && o.time > last) out.push(o.id);
        if (o.k !== "tvbox") return;
        let hi = -Infinity, lo = Infinity;
        d.forEach((c) => { if (c.time >= o.from && c.time < o.to) { hi = Math.max(hi, c.high); lo = Math.min(lo, c.low); } });
        if (o.top > hi + 1e-9 || o.bottom < lo - 1e-9) out.push(o.id);
      });
      return out;
    });
    expect(bad).toEqual([]);
    await page.click("#next1");
  }
  expect(await count(page, "sessions", "tvbox")).toBeGreaterThan(0);
});

test("timeframes: sessions up to H4, ranges up to H1, fractals everywhere", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=4h&from=2025-03-04&at=900");
  await turnOn(page, ["sessions", "ranges", "fractals"]);
  expect(await count(page, "sessions", "tvbox")).toBeGreaterThan(0);
  expect(await count(page, "ranges", "tvbox")).toBe(0);
  await page.selectOption("#tf", "1d");
  await expect.poll(() => R(page, () => window.__replay.S.tf)).toBe("1d");
  expect(await count(page, "sessions", "tvbox")).toBe(0);
  expect(await count(page, "ranges", "tvbox")).toBe(0);
  expect(await count(page, "fractals", "tvmark")).toBeGreaterThan(0);
});

test("two panes both draw, and a settings change redraws both", async ({ page }) => {
  await open(page);
  await page.selectOption("#layoutSel", "2");
  await expect(page.locator("#panes.n2 .pane")).toHaveCount(2);
  await chartsReady(page);
  await turnOn(page, ["ranges"]);
  const both = () => R(page, () => [0, 1].map((k) => {
    window.__replay.activate(k);
    return window.__replay.tv().filter((o) => o.k === "tvline").length;
  }));
  const before = await both();
  expect(before[0]).toBeGreaterThan(0);
  expect(before[1]).toBeGreaterThan(0);
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  const after = await both();
  expect(after[0]).toBeLessThan(before[0]);
  expect(after[1]).toBeLessThan(before[1]);
  await page.click("#tvOk");
});

test("while the dialog is open the replay keys do nothing behind it", async ({ page }) => {
  await open(page);
  await settings(page, "ranges");
  const at = await R(page, () => window.__replay.session.clockTs);
  const sym = await R(page, () => window.__replay.S.inst.symbol);
  // On a button: step. (Space there presses the button itself, natively.)
  await page.locator("#tvCancel").focus();
  for (const key of ["n", "ArrowRight"]) await page.keyboard.press(key);
  // On the credit link: Space (next symbol) too.
  await page.locator("#tvDlg a").first().focus();
  for (const key of ["n", "ArrowRight", "p", "Space"]) await page.keyboard.press(key);
  await page.waitForTimeout(300);   // an auto-play tick would have stepped by now
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(at);
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe(sym);
  await expect(page.locator("#play")).not.toHaveText("Pause");
  await expect(page.locator("#tvDlg")).toBeVisible();
  await page.click("#tvCancel");
});

test("Escape in the dialog only cancels the dialog", async ({ page }) => {
  await open(page);
  await turnOn(page, ["ranges"]);
  await page.click(".rail .rgroup button[data-tool]");
  expect(await R(page, () => window.__replay.chart.armed())).toBe(true);
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  await page.keyboard.press("Escape");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await R(page, () => window.__replay.session.prefs.tv.ranges.v.in_12)).toBe(4);
  expect(await R(page, () => window.__replay.chart.armed())).toBe(true);
});

test("on M1 the ports read five days of candles: the previous evening's ranges are still drawn late the next day", async ({ page }) => {
  // the M1 clock at 03:00 UTC on Thursday 6 March 2025 (22:00 New York on Wednesday): 1,500 M1
  // candles would reach back only to 02:00 UTC on the 5th, inside Tuesday evening's Asia range
  await open(page, "sym=EURUSD&tf=1m&from=2025-03-04&clk=m1&at=3060");
  expect(await R(page, () => window.__replay.S.tf)).toBe("1m");
  expect(await R(page, () => new Date(window.__replay.session.clockTs * 1000).toISOString().slice(0, 13))).toBe("2025-03-06T03");
  await turnOn(page, ["ranges"]);
  await settings(page, "ranges");
  await page.check("#tv-ranges-in_0");   // History: every evening, not only the latest
  await page.click("#tvOk");
  const asia = Date.parse("2025-03-05T01:00Z") / 1000, cbdr = Date.parse("2025-03-04T21:00Z") / 1000;
  const ids = await R(page, () => window.__replay.tv().filter((o) => o.k === "tvbox").map((o) => o.id));
  expect(ids).toContain("ranges:asia:" + asia + ":box");
  expect(ids).toContain("ranges:cbdr:" + cbdr + ":box");
});

/* The session record as stored in localStorage. */
const stored = (page) => R(page, () => JSON.parse(localStorage.getItem(window.ReplayStore.PREFIX + window.__replay.session.id)));

test("the gear previews a switched-off indicator while the dialog is open; Cancel removes it and leaves it off", async ({ page }) => {
  await open(page);
  expect(await count(page, "fractals", "tvmark")).toBe(0);
  await settings(page, "fractals");
  expect(await count(page, "fractals", "tvmark")).toBeGreaterThan(0);
  expect(await R(page, () => window.__replay.session.prefs.tv.fractals.on)).toBe(false);
  await page.click("#tvCancel");
  await expect(page.locator("#tvDlg")).toBeHidden();
  expect(await count(page, "fractals", "tvmark")).toBe(0);
  expect(await R(page, () => window.__replay.session.prefs.tv.fractals.on)).toBe(false);
  expect((await stored(page)).prefs.tv.fractals.on).toBe(false);
});

test("the dialog's values stay out of the stored session until Ok, also when the replay steps", async ({ page }) => {
  await open(page);
  await turnOn(page, ["ranges"]);
  const before = await count(page, "ranges", "tvline");
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  expect(await count(page, "ranges", "tvline")).toBeLessThan(before);   // previewed
  expect(await R(page, () => window.__replay.session.prefs.tv.ranges.v.in_12)).toBe(4);
  expect((await stored(page)).prefs.tv.ranges.v.in_12).toBe(4);
  // a step of the replay saves the session; the draft is not in it
  const at = await R(page, () => window.__replay.session.clockTs);
  await R(page, () => window.__replay.advanceTo(window.__replay.S.cursor + 1));
  const now = await R(page, () => window.__replay.session.clockTs);
  expect(now).toBeGreaterThan(at);
  const rec = await stored(page);
  expect(rec.clockTs).toBe(now);
  expect(rec.prefs.tv.ranges.v.in_12).toBe(4);
  expect(await count(page, "ranges", "tvline")).toBeLessThan(before);   // still previewed after the step
  await page.click("#tvCancel");
  expect((await stored(page)).prefs.tv.ranges.v.in_12).toBe(4);
  // Ok writes the values and saves them
  await settings(page, "ranges");
  await page.fill("#tv-ranges-in_12", "1");
  await page.click("#tvOk");
  await expect(page.locator("#tvDlg")).toBeHidden();
  const ok = await stored(page);
  expect(ok.prefs.tv.ranges.v.in_12).toBe(1);
  expect(ok.prefs.tv.ranges.on).toBe(true);
});
