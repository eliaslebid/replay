const { test, expect } = require("@playwright/test");
const { answerNext } = require("./ask");
const { panel } = require("./panel");
const R = (page, fn, arg) => page.evaluate(fn, arg);

async function oneTrade(page) {
  const id = await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 });
  });
  await page.click("#next1");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await page.click("#next1");
}
const shotSize = (page, i) => R(page, async (k) => {
  const r = window.__replay, b = await r.shots.get(r.shots.key(r.session.id, r.session.journal[k]));
  return b ? { size: b.size, type: b.type } : null;
}, i);

test("closing a trade stores a snapshot; notes and tags persist; the dialog walks the journal", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await oneTrade(page);
  await oneTrade(page);
  await expect(page.locator("#tradelog tr.jrow")).toHaveCount(2);
  await expect.poll(() => shotSize(page, 0)).not.toBeNull();
  const shot = await shotSize(page, 0);
  expect(shot.type).toBe("image/png");
  expect(shot.size).toBeGreaterThan(2000);
  expect(await R(page, async () => {
    const r = window.__replay, b = await r.shots.get(r.shots.key(r.session.id, r.session.journal[0]));
    const bmp = await createImageBitmap(b);
    return bmp.width;
  })).toBeLessThanOrEqual(960);

  await panel(page, "journal");
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tradeDlg")).toBeVisible();
  await expect(page.locator("#tdTitle")).toContainText("#1 EURUSD long");
  await expect(page.locator("#tdShot")).toBeVisible();
  await expect(page.locator("#tdShot")).toHaveAttribute("src", /^blob:/);
  await expect(page.locator("#tdPrev")).toBeDisabled();
  // Hotkeys are off while the dialog is open, even with focus on one of its buttons.
  const cursor = await R(page, () => window.__replay.S.cursor);
  await page.locator("#tdNext").focus();
  await page.keyboard.press("n");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("b");
  expect(await R(page, () => window.__replay.S.cursor)).toBe(cursor);
  await expect(page.locator('#dirseg button[data-dir="long"]')).toHaveAttribute("aria-pressed", "true");
  await page.fill("#tdNotes", "took it late, b s e n");
  await page.fill("#tdTags", "late, london ,");
  await page.locator("#tdTags").blur();
  await page.click("#tdNext");
  await expect(page.locator("#tdTitle")).toContainText("#2");
  await expect(page.locator("#tdNotes")).toHaveValue("");
  await expect(page.locator("#tdNext")).toBeDisabled();
  await page.click("#tdClose");
  await expect(page.locator("#tradelog tr.jrow").first().locator("svg.ic")).toHaveCount(1);   // the notes mark (the pencil icon)

  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await panel(page, "journal");
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tdNotes")).toHaveValue("took it late, b s e n");
  await expect(page.locator("#tdTags")).toHaveValue("late, london");
  expect(await R(page, () => window.__replay.session.journal[0].tags)).toEqual(["late", "london"]);
  await expect(page.locator("#tdShot")).toBeVisible();
  expect(errors).toEqual([]);
});

test("notes with markup stay text; Enter on a focused row opens it without placing an order; the CSV carries tags and notes", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await oneTrade(page);
  const evil = '"><img src=x onerror="window.__xss=1">';
  await panel(page, "journal");
  await page.locator("#tradelog tr.jrow").first().focus();
  const orders = await R(page, () => window.__replay.session.book.orders.length);
  await page.keyboard.press("Enter");
  await expect(page.locator("#tradeDlg")).toBeVisible();
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(orders);
  await page.fill("#tdNotes", evil + ', and a "quote"\nsecond line');
  await page.fill("#tdTags", 'x;y, say "hi", ' + "<b>t</b>, @at");
  await page.locator("#tdTags").blur();
  await page.click("#tdClose");
  await expect(page.locator("#tradelog img")).toHaveCount(0);
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tdNotes")).toHaveValue(evil + ', and a "quote"\nsecond line');
  await expect(page.locator("#tradeDlg img[onerror]")).toHaveCount(0);
  expect(await R(page, () => window.__xss)).toBeUndefined();
  await page.click("#tdClose");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
  const csv = require("fs").readFileSync(await dl.path(), "utf8");
  // A trade without a stored snapshot says so instead of showing a broken image.
  await R(page, () => window.__replay.shots.removeSession(window.__replay.session.id));
  await R(page, () => window.__replay.openTrade(0));
  await expect(page.locator("#tdNoShot")).toBeVisible();
  await expect(page.locator("#tdShot")).toBeHidden();
  await page.click("#tdClose");
  expect(csv.split("\n")[0]).toMatch(/,tags,notes$/);
  expect(csv).toContain('"x;y;say ""hi"";<b>t</b>;@at"');
  expect(csv).toContain('"""><img src=x onerror=""window.__xss=1"">, and a ""quote""\nsecond line"');
  expect(errors).toEqual([]);
});

test("Reset clears the snapshots with the journal", async ({ page }) => {
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await oneTrade(page);
  await expect.poll(() => shotSize(page, 0)).not.toBeNull();
  const id = await R(page, () => window.__replay.session.id);
  expect(await R(page, (s) => window.__replay.shots.count(s), id)).toBe(1);
  await answerNext(page, true);
  await panel(page, "journal");
  await page.click("#reset");
  await expect(page.locator("#tradelog tr.jrow")).toHaveCount(0);
  await expect.poll(() => R(page, (s) => window.__replay.shots.count(s), id)).toBe(0);
});

test("deleting a session removes its snapshots", async ({ page }) => {
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await oneTrade(page);
  await expect.poll(() => shotSize(page, 0)).not.toBeNull();
  const id = await R(page, () => window.__replay.session.id);
  await page.click("#sessLink");
  await page.waitForURL(/sessions/);
  expect(await R(page, (s) => ReplayShots.count(s), id)).toBe(1);
  await answerNext(page, true);
  await page.locator("article.sess[data-id='" + id + "'] [data-act=delete]").click();
  await expect(page.locator("article.sess[data-id='" + id + "']")).toHaveCount(0);
  await expect.poll(() => R(page, (s) => ReplayShots.count(s), id)).toBe(0);
});

test("formula-looking notes and tags are written to the CSV with a leading quote; Esc in the tags field keeps the edit", async ({ page }) => {
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await oneTrade(page);
  await panel(page, "journal");
  await page.locator("#tradelog tr.jrow").first().click();
  await expect(page.locator("#tdNotes")).toHaveAttribute("maxlength", "4000");
  await page.fill("#tdNotes", "=1+1");
  await page.locator("#tdTags").fill("-up, ok");
  await page.keyboard.press("Escape");   // closes the dialog without a change event
  await expect(page.locator("#tradeDlg")).toBeHidden();
  expect(await R(page, () => window.__replay.session.journal[0].tags)).toEqual(["-up", "ok"]);
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
  const csv = require("fs").readFileSync(await dl.path(), "utf8");
  expect(csv).toContain(`,"'-up;ok","'=1+1"`);
});

test("the CSV export copes with a row without stop or cash and quotes every text column", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.evaluate(() => {
    const idx = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")), key = "smcreplay.s." + idx.current;
    const s = JSON.parse(localStorage.getItem(key)), ts = Date.parse("2025-03-03T09:00:00Z") / 1000;
    s.journal.push({ symbol: "=X", dir: "long", type: "market", placedTime: ts, exitTime: ts + 600, r: 1, cash: null,
      reason: "\tstop", costs: "+cmd", tags: ["@a"], notes: "\rb" });
    localStorage.setItem(key, JSON.stringify(s));
  });
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#tradelog tr.jrow")).toHaveCount(1);
  await panel(page, "journal");
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#export")]);
  const line = require("fs").readFileSync(await dl.path(), "utf8").split("\n")[1];
  expect(line.startsWith(`1,"'=X","long","market",2025-03-03 09:00,2025-03-03 09:00,,,,2025-03-03 09:10,"'\tstop",1.0000,`)).toBe(true);
  expect(line).toContain(`,"'+cmd",`);
  expect(line.endsWith(`,"'@a","'\rb"`)).toBe(true);
  expect(errors).toEqual([]);
});
