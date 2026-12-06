const { test, expect } = require("@playwright/test");
const R = (page, fn, arg) => page.evaluate(fn, arg);
const URL0 = "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=60";

async function openFresh(page, url) {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(url || URL0);
  await page.evaluate(() => localStorage.clear());
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  return errors;
}
const place = (page, dir) => R(page, (d) => {
  const r = window.__replay, p = r.S.bars[r.S.cursor].close, s = d === "long" ? 1 : -1, pip = r.S.inst.pip;
  return r.place({ dir: d, type: "market", entry: p, sl: p - s * 300 * pip, targets: [{ price: p + s * 600 * pip, pct: 1 }], lots: 1 });
}, dir);

test("positions on two symbols share one clock; switching the chart keeps the book", async ({ page }) => {
  const errors = await openFresh(page);
  await place(page, "long");
  await page.selectOption("#symbol", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  expect(await R(page, () => window.__replay.session.symbols)).toEqual(["EURUSD", "GBPUSD"]);
  expect(await R(page, () => window.__replay.session.book.orders.length)).toBe(1);
  await place(page, "short");
  await expect(page.locator("#positions [data-tab=open] .count")).toHaveText("2");
  await expect(page.locator("#watch li")).toHaveCount(2);

  const before = await R(page, () => window.__replay.session.clockTs);
  await page.click("#next10");
  const after = await R(page, () => {
    const r = window.__replay, st = r.state();
    return { clock: r.session.clockTs, bar: r.S.bars[r.S.cursor].time, open: st.open.map((x) => x.order.symbol).sort(),
      cursors: st.open.map((x) => x.bars[x.cursor].time), floating: st.floating };
  });
  expect(after.clock).toBe(before + 3000);
  expect(after.bar).toBe(after.clock);
  expect(after.open).toEqual(["EURUSD", "GBPUSD"]);
  expect(after.cursors).toEqual([after.clock, after.clock]);      // both resolved to the same time
  expect(after.floating).not.toBe(0);

  // Close both from the panel: the balance carries both results.
  for (const id of await R(page, () => window.__replay.session.book.orders.map((o) => o.id))) {
    await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  }
  await page.click("#next1");
  const end = await R(page, () => {
    const s = window.__replay.session;
    return { rows: s.journal.map((r) => r.symbol).sort(), sum: s.journal.reduce((a, r) => a + r.cash, 0), start: s.startBalance };
  });
  expect(end.rows).toEqual(["EURUSD", "GBPUSD"]);
  await expect(page.locator("#acct .bal")).toContainText((Math.round((end.start + end.sum) * 100) / 100).toLocaleString("en-US", { minimumFractionDigits: 2 }));
  expect(errors).toEqual([]);
});

test("Space cycles the watchlist, P plays, and a reload restores symbols and clock", async ({ page }) => {
  const errors = await openFresh(page);
  await page.selectOption("#symbol", "GBPUSD");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  await page.locator("#chart").click({ position: { x: 300, y: 200 } });
  await page.keyboard.press("Space");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("EURUSD");
  await page.keyboard.press("Shift+Space");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  await page.keyboard.press("p");
  await expect(page.locator("#play")).toHaveText("Pause");
  await page.keyboard.press("p");
  await expect(page.locator("#play")).toHaveText("Auto");
  await place(page, "long");
  await page.click("#next10");
  const saved = await R(page, () => ({ clock: window.__replay.session.clockTs, n: window.__replay.session.book.orders.length }));
  await page.goto("/app/");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  expect(await R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  expect(await R(page, () => window.__replay.session.clockTs)).toBe(saved.clock);
  expect(await R(page, () => window.__replay.state().open.length)).toBe(saved.n);
  expect(await R(page, () => Object.keys(window.__replay.SER()).sort())).toEqual(["EURUSD", "GBPUSD"]);
  expect(errors).toEqual([]);
});

test("a symbol with orders cannot be removed; an idle one can", async ({ page }) => {
  const errors = await openFresh(page);
  await place(page, "long");
  await page.selectOption("#symbol", "GBPUSD");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  await page.locator('#watch li[data-sym="EURUSD"] [data-act=rm]').click();
  await expect(page.locator("#toast")).toContainText("still has orders");
  await page.selectOption("#symbol", "USDJPY");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("USDJPY");
  await page.locator('#watch li[data-sym="GBPUSD"] [data-act=rm]').click();
  await expect(page.locator("#watch li")).toHaveCount(2);
  expect(errors).toEqual([]);
});

async function seed050(page, symbols, ix) {
  await page.evaluate(([syms, ix]) => {
    localStorage.clear();
    const s = { v: 2, id: "default", name: "Default", startBalance: 100000, symbol: "EURUSD", tf: "5m", start: "2025-03-03",
      cursor: ix.cursor, book: { orders: [{ id: 1, dir: "long", type: "market", entry: 1.04, sl: 1.0, targets: [], lots: 1,
        symbol: "EURUSD", pip: 0.0001, pipValue: 10, digits: 5, placedIdx: ix.placed, actions: [{ idx: ix.act, kind: "sl", value: 1.01 }] }], seq: 1 },
      journal: [], booked: {}, drawings: {}, prefs: { costs: "research", custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
    if (syms) s.symbols = syms;
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "default", ids: ["default"] }));
    localStorage.setItem("smcreplay.s.default", JSON.stringify(s));
  }, [symbols, ix]);
}

/* GBPUSD shares EURUSD's bar times; XAUUSD does not after its 22:00 UTC daily break,
   so there the indices sit past it and a conversion on the charted series would shift them. */
for (const [other, ix] of [["GBPUSD", { placed: 62, act: 65, cursor: 70 }], ["XAUUSD", { placed: 280, act: 285, cursor: 290 }]]) {
test("a 0.5.0 session opened with ?sym=" + other + " is converted against its own symbol's bars", async ({ page }) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL0);
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await seed050(page, [], ix);   // even with an empty symbol list, the saved symbol's series is loaded
  await page.goto("/app/?sym=" + other + "&from=2025-03-03");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const got = await R(page, (ix) => {
    const r = window.__replay, o = r.session.book.orders[0], E = r.SER().EURUSD.bars;
    return { charted: r.S.inst.symbol, placed: o.placedTs, tPlaced: E[ix.placed].time, act: o.actions[0], tAct: E[ix.act].time,
      clock: r.session.clockTs, tClock: E[ix.cursor].time, syms: r.session.symbols.slice().sort(), open: r.state().open.length };
  }, ix);
  expect(got.charted).toBe(other);
  expect(got.placed).toBe(got.tPlaced);
  expect(got.act).toEqual({ ts: got.tAct, kind: "sl", value: 1.01 });
  expect(got.clock).toBe(got.tClock);
  expect(got.syms).toEqual(["EURUSD", other]);
  expect(got.open).toBe(1);
  expect(errors).toEqual([]);
});
}

test("an action on a symbol whose bars lag the clock is refused until they load", async ({ page }) => {
  const errors = await openFresh(page);
  await page.selectOption("#symbol", "GBPUSD");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  await place(page, "long");
  await page.selectOption("#symbol", "EURUSD");
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("EURUSD");
  // Simulate GBPUSD's background extension still in flight: its loaded bars stop before the clock.
  const id = await R(page, () => {
    const r = window.__replay, g = r.SER().GBPUSD.bars, k = g.findIndex((b) => b.time > r.session.clockTs);
    window.__tail = g.splice(k - 1);          // keep bars up to two before the clock
    r.D.loadChunk = () => new Promise(() => {});
    return r.session.book.orders[0].id;
  });
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  await expect(page.locator("#toast")).toContainText("Still loading GBPUSD bars");
  expect(await R(page, () => window.__replay.session.book.orders[0].actions.length)).toBe(0);
  // Once the bars are in, the same close goes through at the clock.
  await R(page, () => { const g = window.__replay.SER().GBPUSD.bars; window.__tail.forEach((b) => g.push(b)); });
  await R(page, (i) => window.__replay.act(i, "close", "all"), id);
  const a = await R(page, () => window.__replay.session.book.orders[0].actions[0]);
  expect(a.ts).toBe(await R(page, () => window.__replay.session.clockTs));
  expect(errors).toEqual([]);
});

test("a session saved by 0.5.0 is converted from bar indices to times", async ({ page }) => {
  await page.goto(URL0);
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });   // let the first boot finish saving
  await page.evaluate(() => {
    localStorage.clear();
    const s = { v: 2, id: "default", name: "Default", startBalance: 100000, symbol: "EURUSD", tf: "5m", start: "2025-03-03",
      cursor: 70, book: { orders: [{ id: 1, dir: "long", type: "market", entry: 1.04, sl: 1.0, targets: [], lots: 1,
        symbol: "EURUSD", pip: 0.0001, pipValue: 10, digits: 5, placedIdx: 62, actions: [{ idx: 65, kind: "sl", value: 1.01 }] }], seq: 1 },
      journal: [], booked: {}, drawings: {}, prefs: { costs: "research", custom: null, sizeMode: "pct", sizeValue: 1, riskBase: "initial", step: "clock" } };
    localStorage.setItem("smcreplay.sessions.v1", JSON.stringify({ current: "default", ids: ["default"] }));
    localStorage.setItem("smcreplay.s.default", JSON.stringify(s));
  });
  await page.goto("/app/");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  const got = await R(page, () => {
    const r = window.__replay, o = r.session.book.orders[0];
    return { cursor: r.S.cursor, clock: r.session.clockTs, t70: r.S.bars[70].time, placed: o.placedTs, t62: r.S.bars[62].time,
      act: o.actions[0], t65: r.S.bars[65].time, hasIdx: "placedIdx" in o, hasCursor: "cursor" in r.session, open: r.state().open.length };
  });
  expect(got.cursor).toBe(70);
  expect(got.clock).toBe(got.t70);
  expect(got.placed).toBe(got.t62);
  expect(got.act).toEqual({ ts: got.t65, kind: "sl", value: 1.01 });
  expect(got.hasIdx).toBe(false);
  expect(got.hasCursor).toBe(false);
  expect(got.open).toBe(1);
});

test("a 0.5.0 session whose bars fail to load is not converted, and stays stored as it was", async ({ page }) => {
  await page.goto(URL0);
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  // The cursor sits months past the initially loaded window (start month + 2 after).
  await seed050(page, [], { placed: 62, act: 65, cursor: 30000 });
  const stored = await R(page, () => localStorage.getItem("smcreplay.s.default"));
  let blocked = 0;
  await page.route("**/data/EURUSD/2025-06.json", (route) => { blocked += 1; route.abort(); });
  await page.goto("/app/");
  await expect(page.locator("#toast")).toContainText("left unchanged");
  await expect(page.locator("#veil")).toHaveText("could not load bars");
  expect(blocked).toBeGreaterThan(0);   // the failure was the month's request, not the end of the data
  const after = await R(page, () => JSON.parse(localStorage.getItem("smcreplay.s.default")));
  const o = after.book.orders[0];
  expect(o.placedIdx).toBe(62);
  expect("placedTs" in o).toBe(false);
  expect(o.actions[0]).toEqual({ idx: 65, kind: "sl", value: 1.01 });
  expect(after.cursor).toBe(30000);
  expect("clockTs" in after && after.clockTs != null).toBe(false);
  expect(JSON.parse(stored).cursor).toBe(30000);
});

test("in an M1 session a second symbol joins on 1-minute bars and the same clock time", async ({ page }) => {
  const errors = await openFresh(page, "/app/?sym=EURUSD&from=2025-03-03");
  expect(await R(page, () => window.__replay.session.clock)).toBe("m1");
  await page.selectOption("#symbol", "GBPUSD");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect.poll(() => R(page, () => window.__replay.S.inst.symbol)).toBe("GBPUSD");
  await page.click("#next10");
  const s = await R(page, () => {
    const r = window.__replay, ser = r.SER(), t = r.session.clockTs;
    return { syms: Object.keys(ser).sort(), bases: Object.keys(ser).sort().map((k) => ser[k].base),
      gaps: Object.keys(ser).sort().map((k) => ser[k].bars[1].time - ser[k].bars[0].time),
      at: Object.keys(ser).sort().map((k) => { const b = ser[k].bars; let i = b.length - 1; while (i > 0 && b[i].time > t) i--; return b[i].time; }),
      base: r.base(), t: t };
  });
  expect(s.syms).toEqual(["EURUSD", "GBPUSD"]);
  expect(s.bases).toEqual([60, 60]);
  expect(s.gaps).toEqual([60, 60]);
  expect(s.base).toBe(60);
  expect(s.at).toEqual([s.t, s.t]);
  expect(errors).toEqual([]);
});
