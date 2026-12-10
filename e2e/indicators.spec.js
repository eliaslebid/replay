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

test("term levels: ITH / LTH marks and standing levels as IND.terms gives them, an anchor setting, remembered", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=1h&from=2025-03-04&at=900");
  await turnOn(page, ["indStructure", "indTerms"]);
  const got = await R(page, () => {
    const r = window.__replay, o = r.ind(), bars = r.S.display.slice(-1500), p = r.session.prefs.ind;
    const anchor = window.ReplayTransform.fold(r.S.context.concat(r.S.bars.slice(0, r.S.cursor + 1)), "D");
    const want = window.ReplayIndicators.run("structure", bars, { strength: p.swing, terms: true, anchorBars: anchor });
    return { same: JSON.stringify(want.map((x) => x.id + x.text).sort()) === JSON.stringify(o.map((x) => x.id + x.text).sort()),
      labels: o.filter((x) => x.k === "swing").map((x) => x.text), levels: o.filter((x) => x.k === "termlevel").map((x) => x.text) };
  });
  expect(got.same).toBe(true);
  expect(got.labels.some((t) => /^ITH/.test(t))).toBe(true);
  expect(got.labels.some((t) => /^ITL/.test(t))).toBe(true);
  expect(got.labels.some((t) => /^LT[HL]/.test(t))).toBe(true);
  expect(got.levels.length).toBeGreaterThan(0);
  await page.click("#indBtn");
  await page.selectOption("#indTermsAnchor", "1w");
  await page.keyboard.press("Escape");
  expect(await R(page, () => window.__replay.session.prefs.ind.termsAnchor)).toBe("1w");
  await page.reload();
  await expect(page.locator("#veil")).toBeHidden({ timeout: 30000 });
  await page.click("#indBtn");
  await expect(page.locator("#indTerms")).toBeChecked();
  await expect(page.locator("#indTermsAnchor")).toHaveValue("1w");
  // Term levels stand alone: with the swings off, only the term marks, taken ticks and standing levels remain.
  await page.uncheck("#indStructure");
  await expect(page.locator("#indTerms")).toBeEnabled();
  await page.keyboard.press("Escape");
  const alone = await R(page, () => window.__replay.ind().map((x) => x.k + ":" + (x.text || "")));
  expect(alone.some((t) => /^swing:(IT|LT)[HL]$/.test(t))).toBe(true);
  expect(alone.some((t) => /HH|HL|LH|LL|BOS|MSS/.test(t))).toBe(false);
  await page.click("#indBtn");
  await page.uncheck("#indTerms");
  await expect(page.locator("#indTermsAnchor")).toBeDisabled();
  await page.keyboard.press("Escape");
  expect(await R(page, () => window.__replay.ind().length)).toBe(0);
});

test("term levels are off by default and never ahead of the clock", async ({ page }) => {
  await open(page);
  await turnOn(page, ["indStructure"]);
  expect(await R(page, () => window.__replay.ind().some((x) => /^(IT|LT)[HL]/.test(x.text || "")))).toBe(false);
  await turnOn(page, ["indTerms"]);
  for (let k = 0; k < 3; k++) {
    const late = await R(page, () => {
      const now = window.__replay.session.clockTs;
      return window.__replay.ind().filter((o) => [o.from, o.to, o.time, o.taken].some((t) => t != null && t > now)).length;
    });
    expect(late).toBe(0);
    await page.click("#next10");
  }
});

test("a term level is marks, not a line: a tag on the price scale while it stands, its line only under the pointer", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=1h&from=2025-03-04&at=900");
  await turnOn(page, ["indTerms"]);
  const laid = await R(page, () => {
    const r = window.__replay, g = r.chart.computedLayout();
    return { kinds: Array.from(new Set(r.ind().map((o) => o.k))).sort(), segments: g.segments.length,
      marks: g.terms.marks.length, ticks: g.terms.ticks.length, tags: g.terms.tags.length,
      taken: g.terms.marks.filter((m) => m.taken != null).length, weak: g.terms.marks.filter((m) => m.weak).length };
  });
  expect(laid.kinds).toEqual(["swing", "termlevel", "termtaken"]);
  expect(laid.segments).toBe(0);                 // nothing of a term is a line
  expect(laid.marks).toBeGreaterThan(0);
  expect(laid.ticks).toBe(laid.taken);           // without the swings indicator every taken level has its own tick
  expect(laid.tags).toBeGreaterThan(0);
  // What was painted: a box per mark and tick on screen, a tag per standing level, nothing under the pointer.
  await expect.poll(() => R(page, () => window.__replay.chart.termState().boxes.length)).toBeGreaterThan(0);
  const st = await R(page, () => window.__replay.chart.termState());
  expect(st.hot).toBe(null);
  expect(st.tags.length).toBe(laid.tags);
  expect(st.tags.every((t) => /^(IT|LT)[HL] \d\.\d{5}$/.test(t))).toBe(true);
  // The pointer on a mark names its level; off it, none.
  const box = await page.locator("#chart").boundingBox();
  const b = st.boxes.find((o) => o.l > 40 && o.r < box.width - 140 && o.t > 40 && o.b < box.height - 80) || st.boxes[0];
  await page.mouse.move(box.x + (b.l + b.r) / 2, box.y + (b.t + b.b) / 2);
  await expect.poll(() => R(page, () => window.__replay.chart.termState().hot)).toBe(b.ref);
  await page.mouse.move(box.x + (b.l + b.r) / 2 + 60, box.y + (b.t + b.b) / 2 + 60);
  await expect.poll(() => R(page, () => window.__replay.chart.termState().hot)).not.toBe(b.ref);
});

test("term levels work on every timeframe: any longer anchor, Auto where the pick is too short", async ({ page }) => {
  await open(page, "sym=EURUSD&tf=1h&from=2025-03-04&at=900");
  await turnOn(page, ["indStructure", "indTerms"]);
  const menu = () => R(page, () => {
    const sel = document.getElementById("indTermsAnchor");
    return { value: sel.value, auto: sel.options[0].textContent,
      enabled: Array.from(sel.options).filter((o) => !o.disabled).map((o) => o.value) };
  });
  const terms = () => R(page, () => window.__replay.ind().filter((o) => /^(IT|LT)[HL]/.test(o.text || "")).map((o) => o.text.slice(0, 3)));
  let m = await menu();
  expect(m.auto).toBe("Auto (D1)");
  expect(m.enabled).toEqual(["auto", "2h", "3h", "4h", "12h", "1d", "1w", "1M"]);
  // An intraday anchor: H4 gaps make the LTHs of an H1 chart.
  await page.click("#indBtn");
  await page.selectOption("#indTermsAnchor", "4h");
  await page.keyboard.press("Escape");
  expect((await terms()).some((t) => t.startsWith("LT"))).toBe(true);
  // Every chart timeframe draws ITHs; an H4 pick is too short for H4, D1 and W1, so Auto is used.
  for (const [tf, auto] of [["5m", "D1"], ["15m", "D1"], ["4h", "W1"], ["1d", "MN"], ["1w", "MN"]]) {
    await page.selectOption("#tf", tf);
    await page.click("#indBtn");
    m = await menu();
    await page.keyboard.press("Escape");
    expect(m.auto, tf).toBe("Auto (" + auto + ")");
    // W1 has only the ~10 candles of the loaded history, too few to be sure of an ITH.
    if (tf !== "1w") expect((await terms()).some((x) => x.startsWith("IT")), tf).toBe(true);
    if (tf === "1d" || tf === "1w") expect(m.value, tf).toBe("auto");
  }
  await page.selectOption("#tf", "1M");
  await page.click("#indBtn");
  expect((await menu()).auto).toBe("Auto (none)");
});
