const { test, expect } = require("@playwright/test");
const { tipOf } = require("./tip");
const { panel } = require("./panel");
const R = (page, fn, arg) => page.evaluate(fn, arg);

async function propSession(page, daily, symbols) {
  await page.goto("/app/sessions/");
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await page.fill("#newName", "Challenge");
  await page.fill("#newStart", "2025-03-03");
  for (const s of symbols || []) await page.check('#newSymbols input[value="' + s + '"]');
  await page.check("#newProp");
  await page.fill("#propDaily", String(daily));
  await page.fill("#propMax", "10");
  await page.fill("#propTarget", "10");
  await page.click("#createBtn");
  await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Challenge" }) }).locator("[data-act=open]").click();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}

test("a daily-loss breach fails the session and locks ordering", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await propSession(page, 0.5);
  await panel(page, "account");
  await expect(page.locator("#propBox")).toBeVisible();
  await expect(page.locator("#propDailyFloor")).toHaveText("$99,500");
  await expect(page.locator("#propBanner")).toBeHidden();
  // 50 lots: the spread and slippage alone put the position more than $500 under water.
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 50 });
  });
  await page.click("#next1");
  await expect(page.locator("#propBanner")).toHaveText("Failed — daily loss");
  await expect(page.locator("#enter")).toBeDisabled();
  await expect(page.locator("#qBuy")).toBeDisabled();
  expect(await R(page, () => window.__replay.session.status)).toBe("failed");
  expect(await R(page, () => window.__replay.place({ dir: "long", type: "market", entry: 1, sl: 0.9, targets: [], lots: 1 }))).toBe(null);
  // Closing is still allowed, and the failure survives a reload.
  await R(page, () => window.__replay.act(window.__replay.session.book.orders[0].id, "close", "all"));
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#propBanner")).toHaveText("Failed — daily loss");
  await expect(page.locator("#enter")).toBeDisabled();
  await page.click("#sessLink");
  await expect(page.locator("article.sess .badge.failed")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("dragging a resting order's entry in a failed session is refused and the order survives", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await propSession(page, 0.5);
  const id = await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 50 });
    return r.place({ dir: "long", type: "limit", entry: p - 0.05, sl: p - 0.06, targets: [], lots: 0.01 });
  });
  await page.click("#next1");
  await expect(page.locator("#propBanner")).toHaveText("Failed — daily loss");
  const before = await R(page, (i) => {
    const r = window.__replay, o = r.session.book.orders.filter((x) => x.id === i)[0];
    return { n: r.session.book.orders.length, entry: o.entry, actions: o.actions.length, pending: r.state().pending.length };
  }, id);
  expect(before.pending).toBe(1);
  await R(page, (i) => { const r = window.__replay; r.onLineDrag(i, "entry", r.S.bars[r.S.cursor].close - 0.04); }, id);
  await expect(page.locator("#toast")).toContainText("failed its prop rules");
  const after = await R(page, (i) => {
    const r = window.__replay, o = r.session.book.orders.filter((x) => x.id === i)[0];
    return { n: r.session.book.orders.length, entry: o.entry, actions: o.actions.length, pending: r.state().pending.length };
  }, id);
  expect(after).toEqual(before);   // nothing cancelled, nothing re-placed
  expect(errors).toEqual([]);
});

test("a session inside its limits stays open; a breach inside a +10 step is not skipped", async ({ page }) => {
  await propSession(page, 5);
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1 });
  });
  await page.click("#next10");
  await expect(page.locator("#propBanner")).toBeHidden();
  await expect(page.locator("#enter")).toBeEnabled();
  expect(await R(page, () => window.__replay.session.propState.lastTs)).toBe(await R(page, () => window.__replay.session.clockTs));
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "short", type: "market", entry: p, sl: p + 0.02, targets: [], lots: 300 });   // costs alone exceed 5%
  });
  const before = await R(page, () => window.__replay.session.clockTs);
  await page.click("#next10");
  await expect(page.locator("#propBanner")).toContainText("Failed");
  // The clock stopped on the bar that breached, not ten bars on.
  const base = await R(page, () => window.__replay.base());
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(before + base);
  expect(await R(page, () => window.__replay.session.propState.statusTs)).toBe(before + base);
});

test("a latched session still steps by the full amount", async ({ page }) => {
  await propSession(page, 0.5);
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 50 });
  });
  await page.click("#next1");
  await expect(page.locator("#propBanner")).toHaveText("Failed — daily loss");
  await R(page, () => window.__replay.act(window.__replay.session.book.orders[0].id, "close", "all"));
  const before = await R(page, () => window.__replay.session.clockTs);
  await page.click("#next10");
  const base = await R(page, () => window.__replay.base());
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(before + 10 * base);   // ten clock bars, not one
  expect(await R(page, () => window.__replay.session.status)).toBe("failed");
});

test("step back is off in a prop session even when flat after a closed trade", async ({ page }) => {
  await propSession(page, 5);
  const id = await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1 });
  });
  await page.click("#next1");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await page.click("#next10");
  expect(await R(page, () => window.__replay.state().open.length)).toBe(0);
  // Flat and past the last close: without prop rules this would step back.
  await expect(page.locator("#prev1")).toBeDisabled();
  expect(await tipOf(page.locator("#prev1"))).toBe("Step back is off in a session with prop rules");
  const clock = await R(page, () => window.__replay.session.clockTs);
  await page.keyboard.press("Shift+ArrowLeft");
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(clock);
  await expect(page.locator("#toast")).toContainText("Step back is off in a session with prop rules.");
});

test("a link's ?at= never rewinds a resumed prop session", async ({ page }) => {
  await propSession(page, 5);
  await page.click("#next10");
  const clock = await R(page, () => window.__replay.session.clockTs);
  expect(await R(page, () => window.__replay.state().open.length)).toBe(0);   // flat: only the prop floor can hold it
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=10");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(clock);
});

const NO_RESTART = "A prop session cannot be restarted — create a new session for another date.";
const propSnap = (page) => R(page, () => {
  const r = window.__replay, ps = r.session.propState;
  return { clock: r.session.clockTs, start: r.session.start, dailyFloor: ps && ps.dailyFloor, lastTs: ps && ps.lastTs,
    startBalance: r.session.startBalance };
});

test("a started prop session cannot be restarted by Load, Random or a link to another date", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  await propSession(page, 5);
  await page.click("#next1");
  const before = await propSnap(page);
  expect(before.lastTs).toBe(before.clock);
  await expect(page.locator("#startBal")).toBeDisabled();
  for (const how of ["same date", "another date", "random"]) {
    if (how === "another date") await page.fill("#start", "2025-03-10");
    if (how === "random") await page.click("#random"); else await page.click("#load");
    await expect(page.locator("#toast")).toHaveText(NO_RESTART);
    expect(await propSnap(page), how).toEqual(before);
    await expect(page.locator("#start")).toHaveValue("2025-03-03");
    await expect(page.locator("#startBal")).toBeDisabled();
    await expect(page.locator("#veil")).toBeHidden();
  }
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-10");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("#toast")).toHaveText(NO_RESTART);
  expect(await propSnap(page)).toEqual(before);
  await expect(page.locator("#start")).toHaveValue("2025-03-03");
  await expect(page.locator("#startBal")).toBeDisabled();
  expect(errors).toEqual([]);
});

test("a prop session that has not taken its first step may still pick its date", async ({ page }) => {
  await propSession(page, 5);
  expect(await R(page, () => window.__replay.session.propState)).toBe(null);
  await page.fill("#start", "2025-03-10");
  await page.click("#load");
  await expect.poll(() => R(page, () => window.__replay.session.start)).toBe("2025-03-10");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await page.click("#next1");
  expect(await R(page, () => window.__replay.session.propState.lastTs)).toBe(await R(page, () => window.__replay.session.clockTs));
});

test("a forward ?at= is ignored on a resumed prop session with an open position", async ({ page }) => {
  await propSession(page, 5);
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1 });
  });
  await page.click("#next1");
  const before = await propSnap(page);
  await page.goto("/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=2000");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.state().open.length)).toBe(1);
  expect(await propSnap(page)).toEqual(before);
});

test("a prop session does not step while a symbol with a live order is still loading", async ({ page }) => {
  await propSession(page, 5, ["GBPUSD"]);
  await R(page, () => window.__replay.chartSymbol("GBPUSD"));
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1 });
  });
  await R(page, () => window.__replay.chartSymbol("EURUSD"));
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("EURUSD");
  // GBPUSD's series ends at the clock, as if its next month had not arrived yet.
  const clock = await R(page, () => {
    const r = window.__replay, g = r.SER().GBPUSD.bars, t = r.session.clockTs;
    let i = g.length - 1;
    while (g[i].time > t) i--;
    g.length = i + 1;
    return t;
  });
  await page.click("#next1");
  await expect(page.locator("#toast")).toHaveText("Still loading GBPUSD bars — try again in a moment.");
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(clock);
  // Once the bars are in, the step goes through.
  await expect.poll(() => R(page, () => {
    const g = window.__replay.SER().GBPUSD.bars;
    return g[g.length - 1].time > window.__replay.session.clockTs;
  })).toBe(true);
  await page.click("#next1");
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(clock + await R(page, () => window.__replay.base()));
});

test("Reset is refused once a prop session has started: the journal, and so the balance, stay", async ({ page }) => {
  await propSession(page, 5);
  const id = await R(page, () => {
    const r = window.__replay, p = r.S.bars[r.S.cursor].close;
    return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 1 });
  });
  await page.click("#next1");
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await page.click("#next1");
  expect(await R(page, () => window.__replay.session.journal.length)).toBe(1);
  const bal = await page.locator("#acct .bal").textContent();
  await panel(page, "journal");
  await page.click("#reset");
  await expect(page.locator("#toast")).toContainText("prop");
  await expect(page.locator("dialog.ui-ask")).toHaveCount(0);
  expect(await R(page, () => window.__replay.session.journal.length)).toBe(1);
  await expect(page.locator("#acct .bal")).toHaveText(bal);
});
