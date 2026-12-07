const { test, expect } = require("@playwright/test");
const { panel } = require("./panel");
const R = (page, fn, arg) => page.evaluate(fn, arg);
function watchErrors(page) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  return errors;
}
async function open(page, query) {
  await page.addInitScript(() => { if (!sessionStorage.getItem("kept")) { localStorage.clear(); sessionStorage.setItem("kept", "1"); } });
  await page.goto("/app/?" + query);
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
}
let errors;
test.beforeEach(({ page }) => { errors = watchErrors(page); });
test.afterEach(() => { expect(errors).toEqual([]); });

test("a new session runs on the M1 clock", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-03");
  const s = await R(page, () => {
    const r = window.__replay;
    return { clock: r.session.clock, base: r.base(), cursor: r.S.cursor, gap: r.S.bars[1].time - r.S.bars[0].time,
      ctxGap: r.S.context[r.S.context.length - 1].time - r.S.context[r.S.context.length - 2].time,
      first: r.S.bars[0].time, ctxLast: r.S.context[r.S.context.length - 1].time };
  });
  expect(s.clock).toBe("m1");
  expect(s.base).toBe(60);
  expect(s.cursor).toBe(304);
  expect(s.gap).toBe(60);
  expect(s.ctxGap % 300).toBe(0);
  expect(s.first).toBeGreaterThanOrEqual(Date.UTC(2025, 2, 3) / 1000);
  expect(s.ctxLast).toBeLessThan(Date.UTC(2025, 2, 3) / 1000);
  await expect(page.locator("#clockBadge")).toHaveText("M1 clock");
  await expect(page.locator("#tf option")).toHaveCount(16);
  await expect(page.locator("#stepSel option")).toHaveCount(5);
  await expect(page.locator("#stepSel option").first()).toHaveText("step: 1m");
});

test("a link with a bar index and no clock stays on M5", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  expect(await R(page, () => [window.__replay.session.clock, window.__replay.base(), window.__replay.S.cursor])).toEqual(["m5", 300, 600]);
  await expect(page.locator("#clockBadge")).toHaveText("M5 clock");
  await expect(page.locator("#tf option")).toHaveCount(13);
  await expect(page.locator("#stepSel option")).toHaveCount(2);
});

test("clk=m5 forces the M5 clock on a new session", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-03&clk=m5");
  expect(await R(page, () => [window.__replay.session.clock, window.__replay.S.cursor])).toEqual(["m5", 60]);
});

test("a 1m chart steps one minute at a time", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-03");
  await page.selectOption("#tf", "1m");
  const before = await R(page, () => ({ t: window.__replay.session.clockTs, last: window.__replay.S.display[window.__replay.S.display.length - 1].time }));
  expect(before.last).toBe(before.t);
  await page.click("#next1");
  const after = await R(page, () => ({ t: window.__replay.session.clockTs, c: window.__replay.S.cursor,
    last: window.__replay.S.display[window.__replay.S.display.length - 1].time, bar: window.__replay.S.bars[window.__replay.S.cursor].time }));
  expect(after.c).toBe(305);
  expect(after.t).toBe(after.bar);
  expect(after.last).toBe(after.t);
});

test("the 5m step moves five M1 bars and leaves whole 5m candles", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-03");
  await page.selectOption("#tf", "5m");
  await page.selectOption("#stepSel", "300");
  await page.click("#next1");
  const s = await R(page, () => {
    const r = window.__replay, last = r.S.display[r.S.display.length - 1];
    return { c: r.S.cursor, lastTime: last.time, barTime: r.S.bars[r.S.cursor].time };
  });
  expect(s.c).toBe(309);
  expect(s.lastTime % 300).toBe(0);
  expect(s.barTime - s.lastTime).toBeLessThan(300);
});

test("the 5m candle on screen is the fold of its M1 bars", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-03");
  await page.click("#next10");
  const ok = await R(page, () => {
    const r = window.__replay, last = r.S.display[r.S.display.length - 1];
    const part = r.S.bars.slice(0, r.S.cursor + 1).filter((b) => b.time >= last.time);
    return last.open === part[0].open && last.close === part[part.length - 1].close &&
      last.high === Math.max.apply(null, part.map((b) => b.high)) && last.low === Math.min.apply(null, part.map((b) => b.low));
  });
  expect(ok).toBe(true);
});

test("a trade taken on M1 is journalled with its clock, and the share link carries it", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, "sym=EURUSD&from=2025-03-03");
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.0003, targets: [{ price: p + 0.0003, pct: 1 }], lots: 1 });
  });
  for (let k = 0; k < 40; k++) {
    await page.click("#next10");
    if (await R(page, () => window.__replay.session.journal.length)) break;
  }
  const row = await R(page, () => window.__replay.session.journal[0]);
  expect(row.clock).toBe("m1");
  expect(row.exitTime % 60).toBe(0);
  await panel(page, "journal");
  await page.click("#share");
  const url = await R(page, () => navigator.clipboard.readText());
  expect(url).toContain("clk=m1");
  expect(url).toContain("at=" + await R(page, () => window.__replay.S.cursor));
});

test("a session saved by 0.6.0 reopens on M5 with its clock time unchanged", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  const saved = await R(page, () => {
    const r = window.__replay;
    const raw = JSON.parse(localStorage.getItem("smcreplay.s." + r.session.id));
    delete raw.clock;                                   // as 0.6.0 wrote it
    localStorage.setItem("smcreplay.s." + r.session.id, JSON.stringify(raw));
    return raw.clockTs;
  });
  await page.goto("/app/");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect(await R(page, () => [window.__replay.session.clock, window.__replay.session.clockTs, window.__replay.base()])).toEqual(["m5", saved, 300]);
});

test("a link made on the other clock does not move a session that is already open", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-03");                       // an M1 session
  const before = await R(page, () => window.__replay.session.clockTs);
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");     // an M5 link to the same date
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  expect(await R(page, () => [window.__replay.session.clock, window.__replay.session.clockTs])).toEqual(["m1", before]);
});

test("the sub-M5 timeframes show the M5 context before the session start as it is", async ({ page }) => {
  await open(page, "sym=EURUSD&from=2025-03-03");
  await page.selectOption("#tf", "2m");
  const s = await R(page, () => {
    const r = window.__replay, start = r.S.bars[0].time;
    const before = r.S.display.filter((b) => b.time < start), after = r.S.display.filter((b) => b.time >= start);
    return { ctx: before.length === r.S.context.length, even: after.every((b) => b.time % 120 === 0) };
  });
  expect(s).toEqual({ ctx: true, even: true });
});

// A month that does not load is an error, not an empty month: one retry, then the open fails
// with its "could not load" path instead of running on a hole in the bars.
test("an M1 month that fails twice stops the open; one that fails once loads on the retry", async ({ page }) => {
  let fails = 2;
  await page.route("**/data/EURUSD/m1/2025-03.json", (route) => (fails-- > 0 ? route.abort() : route.continue()));
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&from=2025-03-03");
  await expect(page.locator("#veil")).toHaveText("could not load bars", { timeout: 30000 });
  await expect(page.locator("#toast")).toContainText("could not load EURUSD/m1/2025-03");
  // The third request goes through: a reload opens the session on M1 with no gap.
  fails = 1;
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  const s = await R(page, () => ({ clock: window.__replay.session.clock, first: window.__replay.S.bars[0].time }));
  expect(s.clock).toBe("m1");
  expect(s.first).toBe(Date.UTC(2025, 2, 3) / 1000);
  // The aborted requests are the only errors on the page.
  expect(errors.every((e) => /Failed to load resource/.test(e))).toBe(true);
  errors.length = 0;
});

// A refresh whose M1 step failed leaves m1_end behind the M5 months: a date past it runs on M5.
test("a start date past the instrument's m1_end opens on the M5 clock", async ({ page }) => {
  await page.route("**/data/manifest.json", async (route) => {
    const res = await route.fetch(), m = await res.json();
    m.instruments.forEach((i) => { if (i.symbol === "EURUSD") i.m1_end = "2025-02"; });
    await route.fulfill({ response: res, json: m });
  });
  await open(page, "sym=EURUSD&from=2025-03-03");
  expect(await R(page, () => [window.__replay.session.clock, window.__replay.base()])).toEqual(["m5", 300]);
  await expect(page.locator("#clockBadge")).toHaveText("M5 clock");
});
