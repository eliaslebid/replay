const { test, expect } = require("@playwright/test");
const { answerNext } = require("./ask");
const R = (page, fn, arg) => page.evaluate(fn, arg);

test("required rules gate the ticket; ticks reach the journal and the review", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.fill("#stratName", "London sweep");
  await page.fill("#stratRules", "* Sweep of the Asia low\nFVG entry");
  await page.click("#stratSave");
  await expect(page.locator("#stratList .stname")).toHaveText("London sweep");
  await expect(page.locator("#newSymbols input[name=sym]").first()).toBeChecked();   // the instrument list has loaded
  await page.fill("#newName", "Checked");
  await page.fill("#newStart", "2025-03-03");
  await page.selectOption("#newStrategy", { label: "London sweep" });
  await page.click("#createBtn");
  await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Checked" }) }).locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });

  await expect(page.locator("#checklist input[data-rule]")).toHaveCount(2);
  // Unticked required rule: the first click only arms.
  await page.click("#enter");
  await expect(page.locator("#enter")).toHaveText("Place anyway (1 required unticked)");
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(0);
  // Quick Buy refuses outright.
  await page.click("#qBuy");
  await expect(page.locator("#ticketError")).toContainText("Tick the required rules");
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(0);
  // A new bar disarms; two clicks place.
  await page.click("#next1");
  await expect(page.locator("#enter")).toHaveText("Place order");
  await page.click("#enter");
  await page.click("#enter");
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(1);
  // Ticked: one click places, and the boxes clear.
  await page.locator("#checklist input[data-rule]").first().check();
  await page.click("#enter");
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(2);
  await expect(page.locator("#checklist input[data-rule]").first()).not.toBeChecked();
  const checks = await R(page, () => window.__replay.session.book.orders.map((o) => Object.values(o.checks)));
  expect(checks).toEqual([[false, false], [true, false]]);

  // Close both and read the review.
  for (const id of await R(page, () => window.__replay.session.book.orders.map((o) => o.id))) {
    await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  }
  await page.click("#next1");
  expect(await R(page, () => window.__replay.session.journal.map((t) => !!t.checks))).toEqual([true, true]);
  await page.click('a[href="analytics/"]');
  await expect(page.locator("#review tbody tr")).toHaveCount(2);
  const first = page.locator("#review tbody tr").first();
  await expect(first).toContainText("Sweep of the Asia low");
  await expect(first.locator("td").nth(2)).toContainText("1");    // ticked: one trade
  await expect(first.locator("td").nth(3)).toContainText("1");    // not ticked: one trade
  expect(errors).toEqual([]);
});

test("a strategy is edited with its rule ids kept, and deleting it clears the sessions that used it", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.fill("#stratName", "<b>Raid</b>");
  await page.fill("#stratRules", "* Sweep <i>x</i>\nFVG");
  await page.click("#stratSave");
  await expect(page.locator("#stratList .stname")).toHaveText("<b>Raid</b>");   // escaped, not markup
  await expect(page.locator("#stratList b")).toHaveCount(0);
  const before = await R(page, () => JSON.parse(localStorage.getItem("smcreplay.strategies.v1"))[0].rules.map((r) => r.id));
  await page.click('#stratList [data-act="edit"]');
  await expect(page.locator("#stratRules")).toHaveValue("* Sweep <i>x</i>\nFVG");
  await page.fill("#stratRules", "FVG\n* Sweep <i>x</i>\nNews");
  await page.click("#stratSave");
  const after = await R(page, () => JSON.parse(localStorage.getItem("smcreplay.strategies.v1"))[0].rules.map((r) => r.id));
  expect(after.slice(0, 2)).toEqual([before[1], before[0]]);
  expect(after[2]).not.toBe(before[0]);
  expect(await R(page, () => JSON.parse(localStorage.getItem("smcreplay.strategies.v1")).length)).toBe(1);

  await expect(page.locator("#newSymbols input[name=sym]").first()).toBeChecked();
  await page.fill("#newName", "Uses it");
  await page.selectOption("#newStrategy", { label: "<b>Raid</b>" });
  await page.click("#createBtn");
  const sel = page.locator("article.sess", { has: page.locator(".sname", { hasText: "Uses it" }) }).locator("select[data-act=strategy]");
  await expect(sel.locator("option:checked")).toHaveText("<b>Raid</b>");
  await answerNext(page, true);
  await page.click('#stratList [data-act="delete"]');
  await expect(page.locator("#stratList article")).toHaveCount(0);
  await expect(sel.locator("option:checked")).toHaveText("No checklist");
  expect(errors).toEqual([]);
});

test("a strategy with no rule or no name is refused", async ({ page }) => {
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.click("#stratSave");
  await expect(page.locator("#stratError")).toContainText("name");
  await page.fill("#stratName", "Empty");
  await page.click("#stratSave");
  await expect(page.locator("#stratError")).toContainText("rule");
});

test("strategy names and rule texts from storage are escaped on the review and the ticket", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.fill("#stratName", "<img src=x onerror=window.__pwn=1>");
  await page.fill("#stratRules", "* <b>bold</b> rule");
  await page.click("#stratSave");
  await expect(page.locator("#newSymbols input[name=sym]").first()).toBeChecked();
  await page.fill("#newName", "Hostile");
  await page.selectOption("#newStrategy", { index: 1 });
  await page.click("#createBtn");
  await page.evaluate(() => {
    const idx = JSON.parse(localStorage.getItem("smcreplay.sessions.v1"));
    const key = "smcreplay.s." + idx.ids[idx.ids.length - 1];
    const s = JSON.parse(localStorage.getItem(key));
    const st = JSON.parse(localStorage.getItem("smcreplay.strategies.v1"))[0];
    s.journal = [{ r: 1, cash: 100, exitTime: 1741000000, placedTime: 1740990000, strategyId: st.id, checks: { [st.rules[0].id]: true } }];
    localStorage.setItem(key, JSON.stringify(s));
  });
  await page.goto("/app/analytics/");
  await expect(page.locator("#review tbody tr")).toHaveCount(1);
  await expect(page.locator("#review td").first()).toHaveText("<b>bold</b> rule");
  await expect(page.locator("#fStrategy option")).toHaveText("<img src=x onerror=window.__pwn=1>");
  expect(await page.evaluate(() => [window.__pwn, document.querySelectorAll("#review b, #review img").length])).toEqual([undefined, 0]);
  expect(errors).toEqual([]);
});

async function openChecked(page) {
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.fill("#stratName", "London sweep");
  await page.fill("#stratRules", "* Sweep of the Asia low\nFVG entry");
  await page.click("#stratSave");
  await expect(page.locator("#newSymbols input[name=sym]").first()).toBeChecked();
  await page.fill("#newName", "Checked");
  await page.fill("#newStart", "2025-03-03");
  await page.selectOption("#newStrategy", { label: "London sweep" });
  await page.click("#createBtn");
  await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Checked" }) }).locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const orderCount = (page) => R(page, () => window.__replay.session.book.orders.length);

test("Enter on the focused Place button goes through the gate once", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await openChecked(page);
  await page.focus("#enter");
  await page.keyboard.press("Enter");                        // one keypress: arms, does not place
  await expect(page.locator("#enter")).toHaveText("Place anyway (1 required unticked)");
  expect(await orderCount(page)).toBe(0);
  await page.keyboard.press("Enter");                        // the second one confirms
  expect(await orderCount(page)).toBe(1);
  await expect(page.locator("#enter")).toHaveText("Place order");   // placed and disarmed, not re-armed
  // The hotkey with focus on the page still goes through the same gate.
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Enter");
  await expect(page.locator("#enter")).toHaveText("Place anyway (1 required unticked)");
  expect(await orderCount(page)).toBe(1);
  expect(errors).toEqual([]);
});

test("Enter places exactly one order, with or without focus on the button, and never from another button", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => localStorage.clear());
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.focus("#enter");
  await page.keyboard.press("Enter");
  expect(await orderCount(page)).toBe(1);
  await page.evaluate(() => document.activeElement.blur());
  await page.keyboard.press("Enter");                        // the hotkey from the page
  expect(await orderCount(page)).toBe(2);
  await page.focus("#next10");
  await page.keyboard.press("Enter");                        // another button: its own action only
  expect(await orderCount(page)).toBe(2);
  expect(errors).toEqual([]);
});

test("a resting order keeps its ticks when its entry is dragged", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await openChecked(page);
  const px = await R(page, () => window.__replay.S.bars[window.__replay.S.cursor].close);
  const sid = await R(page, () => window.__replay.session.strategyId);
  const id = await R(page, ([p, s]) => window.__replay.place({ dir: "long", type: "limit", entry: p - 0.002, sl: p - 0.004,
    targets: [{ price: p + 0.002, pct: 1 }], lots: 1, checks: { r1: true, r2: false }, strategyId: s }), [px, sid]);
  await R(page, ([i, v]) => window.__replay.onLineDrag(i, "entry", v), [id, px - 0.0015]);
  const orders = await R(page, () => window.__replay.session.book.orders);
  expect(orders.length).toBe(2);
  expect(orders[1].entry).toBeCloseTo(px - 0.0015, 9);
  expect(orders[1].checks).toEqual({ r1: true, r2: false });
  expect(orders[1].strategyId).toBe(sid);
  expect(errors).toEqual([]);
});
