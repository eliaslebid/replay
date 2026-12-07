// node e2e/shots.js <outDir> [port] [mode] — pictures of the app's main states, for a before / after set.
// The release set (0.9.0) is the default run plus every mode into one folder, then the pages:
//   for m in "" menus dialogs panels indicators symbol mainmerge mainmerge2 integration fixes; do node e2e/shots.js <dir> <port> $m; done
//   node e2e/shots-pages.js <dir> <port>
const { chromium } = require("@playwright/test");
const out = process.argv[2] || "shots", base = "http://localhost:" + (process.argv[3] || 4190);
(async () => {
  require("fs").mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const page = await (await browser.newContext({ viewport: { width: 1600, height: 950 } })).newPage();
  const shot = (name) => page.screenshot({ path: out + "/" + name + ".png" });
  const full = (name) => page.screenshot({ path: out + "/" + name + ".png", fullPage: true });
  const crop = (name, sel, pad) => page.locator(sel).boundingBox().then((b) => page.screenshot({ path: out + "/" + name + ".png",
    clip: { x: Math.max(0, b.x - pad), y: Math.max(0, b.y - pad), width: b.width + 2 * pad, height: b.height + 2 * pad } }));
  const app = async (query) => {
    await page.goto(base + "/app/?" + (query || "sym=EURUSD&tf=5m&from=2025-03-03&at=600"));
    await page.waitForSelector("#veil", { state: "hidden" });
    await page.waitForFunction(() => window.__replay.panes().every((p) => p.ready));
    await page.waitForTimeout(800);
  };
  // Open a view of the side panel (a no-op when it shows already).
  const pv = async (name) => { if (!(await page.locator('.pview[data-panel="' + name + '"]').isVisible())) await page.click('#dock button[data-panel="' + name + '"]'); };
  const next = async (n) => { for (let i = 0; i < n; i++) await page.keyboard.press("n"); await page.waitForTimeout(300); };

  // `node e2e/shots.js <dir> <port> panels`: only the Drawings, Journal and Account views (70-…).
  if (process.argv[4] === "panels") { await panelViews(); await browser.close(); return; }
  // `node e2e/shots.js <dir> <port> indicators`: only the indicators panel (90-…).
  if (process.argv[4] === "indicators") { await indicatorsPanel(); await browser.close(); return; }
  async function indicatorsPanel() {
    const open = async () => { await page.click("#indBtn"); await page.waitForSelector(".ui-ind #indMenu"); await page.waitForTimeout(150); };
    const fresh = async () => { await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app(); };
    await page.setViewportSize({ width: 1600, height: 950 });
    await fresh();
    await open(); await shot("90-indicators-none");
    for (const id of ["#indAsia", "#indFvg", "#indStructure", "#indEma"]) await page.check(id);
    await page.waitForTimeout(300); await shot("91-indicators-four-on");
    await page.fill("#indSearch", "ema"); await page.waitForTimeout(100); await shot("92-indicators-search-ema");
    await page.keyboard.press("Escape"); await page.waitForTimeout(150); await shot("93-indicators-chip-closed");
    await page.click("#themeBtn"); await page.waitForTimeout(300);
    await open(); await shot("94-indicators-light"); await page.keyboard.press("Escape");
    await page.click("#themeBtn");
    await page.setViewportSize({ width: 1280, height: 800 }); await app();
    await open(); await shot("95-indicators-1280"); await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 800, height: 900 }); await app();
    await open(); await shot("96-indicators-800"); await page.keyboard.press("Escape");
    // an instrument without volume: VWAP is off, with its reason
    await page.setViewportSize({ width: 1600, height: 950 });
    for (const glob of ["**/data/EURUSD/**/*.json", "**/data/EURUSD/*.json"]) {
      await page.route(glob, async (route) => { const res = await route.fetch(), body = await res.json(); delete body.v; delete body.vd; await route.fulfill({ response: res, json: body }); });
    }
    await fresh();
    await open(); await page.hover("#indVwap"); await page.waitForTimeout(700); await shot("97-indicators-no-volume");
    await page.unrouteAll({ behavior: "ignoreErrors" });
  }
  // `node e2e/shots.js <dir> <port> dialogs`: chart settings, the shortcuts and the trade entry (100-…),
  // dark and light, at 1600×950 and 1280×720.
  if (process.argv[4] === "dialogs") { await dialogs(); await browser.close(); return; }
  async function dialogs() {
    const book = async () => {
      const id = await page.evaluate(() => { const r = window.__replay, p = r.S.bars[r.S.cursor].close;
        return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 }); });
      await next(3);
      await page.evaluate((i) => window.__replay.act(i, "close", "all"), id);
      await next(1);
    };
    const shotReady = () => page.waitForFunction(async () => { const r = window.__replay; return !!(await r.shots.get(r.shots.key(r.session.id, r.session.journal[0]))); });
    for (const vp of [{ width: 1600, height: 950, tag: "" }, { width: 1280, height: 720, tag: "-1280" }]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app();
      await book(); await shotReady();
      for (const theme of ["dark", "light"]) {
        if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
        const t = theme + vp.tag;
        await page.click("#styleBtn"); await page.waitForTimeout(150); await shot("100-settings-" + t);
        await page.click('.ui-color[data-for="csBodyUp"]'); await page.waitForTimeout(150); await shot("101-settings-palette-" + t);
        await page.keyboard.press("Escape"); await page.click("#styleClose");
        await page.click('#dock button[data-panel="order"]'); await page.waitForTimeout(300);
        await page.click("#styleBtn"); await page.waitForTimeout(150); await shot("102-settings-panel-closed-" + t);
        await page.click("#styleClose"); await page.click('#dock button[data-panel="order"]'); await page.waitForTimeout(300);
        await page.click("#keysBtn"); await page.waitForTimeout(150); await shot("103-shortcuts-" + t); await page.keyboard.press("Escape");
        await page.evaluate(() => window.__replay.openTrade(0)); await page.waitForSelector("#tdShot:not([hidden])"); await page.waitForTimeout(200);
        await shot("104-trade-" + t); await page.keyboard.press("Escape");
      }
      await page.evaluate(() => window.__replay.shots.removeSession(window.__replay.session.id));
      await page.waitForFunction(async () => { const r = window.__replay; return !(await r.shots.get(r.shots.key(r.session.id, r.session.journal[0]))); });
      await page.waitForTimeout(300);
      await page.evaluate(() => window.__replay.openTrade(0)); await page.waitForSelector("#tdNoShot:not([hidden])"); await page.waitForTimeout(150);
      await shot("105-trade-no-snapshot-light" + vp.tag); await page.keyboard.press("Escape");
      await page.click("#themeBtn"); await page.waitForTimeout(300);
      await page.evaluate(() => window.__replay.openTrade(0)); await page.waitForSelector("#tdNoShot:not([hidden])"); await page.waitForTimeout(150);
      await shot("105-trade-no-snapshot-dark" + vp.tag); await page.keyboard.press("Escape");
    }
  }
  // `node e2e/shots.js <dir> <port> menus`: the chart's menu, the tool flyout, the favourites strip, the drawing bar,
  // toasts (110-…), dark and light; the trade entry at 1280×720 (116-…).
  if (process.argv[4] === "menus") { await menus(); await browser.close(); return; }
  async function menus() {
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app();
    for (const theme of ["dark", "light"]) {
      if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
      const box = await page.locator("#chart").boundingBox();
      await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.8, { button: "right" }); await page.waitForTimeout(150);
      await shot("110-ctxmenu-" + theme); await crop("110z-ctxmenu-" + theme, "#ctxmenu", 40);
      await page.keyboard.press("Escape");
      await page.click('.rail button[data-flyout="lines"]'); await page.waitForTimeout(100);
      if ((await page.getAttribute('#flyout button[data-star="rayLine"]', "aria-pressed")) !== "true") await page.click('#flyout button[data-star="rayLine"]');
      await page.hover('#flyout button[data-pick="horizontalStraightLine"]'); await page.waitForTimeout(150);
      await shot("111-flyout-" + theme); await crop("111z-flyout-" + theme, "#flyout", 60);
      await page.keyboard.press("Escape");
      await page.click('.rail button[data-flyout="patterns"]'); await page.click('#flyout button[data-star="abcd-pattern"]'); await page.keyboard.press("Escape");
      await page.waitForTimeout(150); await crop("112-favbar-" + theme, "#favbar", 40);
      await page.click('.rail button[data-flyout="patterns"]'); await page.click('#flyout button[data-star="abcd-pattern"]'); await page.keyboard.press("Escape");
      // a rectangle, selected: its bar, then each dropdown and the palette
      await page.click('.rail button[data-flyout="shapes"]'); await page.click('#flyout button[data-pick="rectBox"]');
      await page.mouse.click(box.x + box.width * 0.35, box.y + box.height * 0.4); await page.waitForTimeout(200);
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6); await page.waitForTimeout(200);
      await page.mouse.click(box.x + box.width * 0.42, box.y + box.height * 0.4); await page.waitForTimeout(200);
      await shot("113-drawbar-" + theme); await crop("113z-drawbar-" + theme, ".drawbar", 30);
      await page.click('.drawbar button[data-pal="color"]'); await page.waitForTimeout(150);
      await page.locator(".drawbar").boundingBox().then((b) => page.screenshot({ path: out + "/113p-drawbar-palette-" + theme + ".png", clip: { x: b.x - 30, y: b.y - 20, width: b.width + 60, height: b.height + 190 } }));
      await page.click('.drawbar button[data-pal="color"]');
      await page.click('.drawbar .ui-select[aria-label="Line width"], .drawbar [data-set="width"] + .ui-select').catch(() => {});
      await page.waitForTimeout(200); await shot("113w-drawbar-width-" + theme);
      await page.keyboard.press("Escape"); await page.waitForTimeout(100);
      await page.click("#clearDrawings"); await page.waitForTimeout(250); await crop("114-toast-" + theme, "#toast", 30);
      await page.waitForTimeout(3600);
      await page.click('#dock button[data-panel="journal"]'); await page.click("#export"); await page.waitForTimeout(250); await crop("115-toast-warn-" + theme, "#toast", 30);
      await page.waitForTimeout(3600);
      await page.click('#dock button[data-panel="order"]').catch(() => {});
    }
    // the trade entry at 1280×720 with a snapshot
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app();
    const id = await page.evaluate(() => { const r = window.__replay, p = r.S.bars[r.S.cursor].close;
      return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 }); });
    await next(3); await page.evaluate((i) => window.__replay.act(i, "close", "all"), id); await next(1);
    await page.waitForFunction(async () => { const r = window.__replay; return !!(await r.shots.get(r.shots.key(r.session.id, r.session.journal[0]))); });
    for (const theme of ["dark", "light"]) {
      if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
      await page.evaluate(() => window.__replay.openTrade(0)); await page.waitForSelector("#tdShot:not([hidden])"); await page.waitForTimeout(250);
      await shot("116-trade-1280-" + theme); await page.keyboard.press("Escape");
    }
  }
  // `node e2e/shots.js <dir> <port> mainmerge`: main's 0.8.x features in the redesign (A0-…).
  if (process.argv[4] === "mainmerge") { await mainMerge(); await browser.close(); return; }
  async function mainMerge() {
    const open = async () => { await page.click("#indBtn"); await page.waitForSelector(".ui-ind #indMenu"); await page.waitForTimeout(200); };
    const fresh = async (q) => { await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app(q); };
    const theme = async () => { await page.click("#themeBtn"); await page.waitForTimeout(300); };
    const gear = async (id) => { await open(); await page.click("#tvSet-" + id); await page.waitForSelector("#tvDlg[open]"); await page.waitForTimeout(400); };
    await page.setViewportSize({ width: 1600, height: 950 });
    await fresh();
    await open(); await shot("A0-panel-dark");
    await page.locator("#indList").evaluate((n) => { n.closest(".ui-pop").scrollTop = 1e4; }); await page.waitForTimeout(100); await shot("A1-panel-dark-scrolled");
    await page.check("#indStructure"); await page.check("#indTerms"); await page.check("#tvOn-fractals");
    await page.locator("#indList").evaluate((n) => { n.closest(".ui-pop").scrollTop = 0; }); await page.waitForTimeout(300); await shot("A2-panel-swings-terms-on");
    await page.keyboard.press("Escape"); await page.waitForTimeout(300); await shot("A3-chart-terms-on");
    await theme(); await open(); await shot("A4-panel-light"); await page.keyboard.press("Escape"); await theme();
    await page.setViewportSize({ width: 1280, height: 800 }); await app();
    await open(); await shot("A5-panel-1280"); await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 800, height: 900 }); await app();
    await open(); await shot("A6-panel-800"); await page.keyboard.press("Escape");
    // the settings of two ports: ranges (colours and dropdowns), watermark (texts and dropdowns)
    await page.setViewportSize({ width: 1600, height: 950 }); await fresh();
    await gear("ranges"); await shot("B0-ranges-dark");
    await page.click('#tvDlg .ui-color[data-for="tv-ranges-in_6"]'); await page.waitForTimeout(250); await shot("B1-ranges-palette");
    await page.keyboard.press("Escape"); await page.waitForTimeout(150);
    await page.click('#tvDlg .ui-select[data-for="tv-ranges-in_7"]'); await page.waitForTimeout(250); await shot("B2-ranges-dropdown");
    await page.keyboard.press("Escape"); await page.waitForTimeout(150);
    await page.locator("#tvDlg .dlg-body").evaluate((n) => { n.scrollTop = 1e4; }); await page.waitForTimeout(100); await shot("B3-ranges-scrolled");
    await page.click("#tvCancel");
    await theme(); await gear("ranges"); await shot("B4-ranges-light");
    await page.click('#tvDlg .ui-select[data-for="tv-ranges-in_2"]'); await page.waitForTimeout(250); await shot("B5-ranges-light-dropdown");
    await page.keyboard.press("Escape"); await page.click("#tvCancel"); await theme();
    await page.click('#dock button[data-panel="order"]'); await page.waitForTimeout(300);
    await gear("watermark"); await shot("B6-watermark-panel-collapsed");
    await page.click('#tvDlg .ui-color[data-for="tv-watermark-in_9"]'); await page.waitForTimeout(250); await shot("B7-watermark-palette");
    await page.keyboard.press("Escape"); await page.click("#tvCancel");
    await page.click('#dock button[data-panel="order"]'); await page.waitForTimeout(300);
    await page.setViewportSize({ width: 800, height: 900 }); await app(); await gear("sessions"); await shot("B8-sessions-800"); await page.click("#tvCancel");
    // a drawing on the dollar-index pane, in the Drawings list
    await page.setViewportSize({ width: 1600, height: 950 });
    await fresh("sym=EURUSD&tf=15m&from=2026-11-30&at=120");
    await page.click("#dxyBtn");
    await page.waitForFunction(() => window.__replay.panes()[0].refShown > 0);
    await page.waitForTimeout(600);
    const b = await page.evaluate(() => { const p = window.__replay.paneChart(0), s = p.getSize("ref"), h = document.querySelector("#panes .pane").firstElementChild.getBoundingClientRect();
      return { x: h.x, y: h.y + s.top, width: h.width, height: s.height }; });
    await pv("drawings");
    await require("./arm").arm(page, "horizontalStraightLine");
    await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5); await page.waitForTimeout(500);
    await require("./arm").arm(page, "horizontalStraightLine");
    const c = await page.locator("#chart").boundingBox();
    await page.mouse.click(c.x + c.width * 0.4, c.y + c.height * 0.3); await page.waitForTimeout(500);
    await shot("C0-drawings-dxy"); await theme(); await shot("C1-drawings-dxy-light"); await theme();
  }
  // `node e2e/shots.js <dir> <port> mainmerge2`: 0.8.5's term-levels row and its anchor list (D0-…).
  if (process.argv[4] === "mainmerge2") { await mainMerge2(); await browser.close(); return; }
  async function mainMerge2() {
    const open = async () => { await page.click("#indBtn"); await page.waitForSelector(".ui-ind #indMenu"); await page.waitForTimeout(200); };
    const list = async () => { await page.click('#indMenu .ui-select[data-for="indTermsAnchor"]'); await page.waitForSelector(".ui-pop [role=listbox]"); await page.waitForTimeout(200); };
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app();
    await open(); await page.check("#indTerms"); await page.waitForTimeout(300); await shot("D0-terms-on-m5");
    await list(); await shot("D1-anchor-list-m5"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await app("sym=EURUSD&tf=4h&from=2025-03-03&at=100");
    await open(); await list(); await shot("D2-anchor-list-h4"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await page.click("#themeBtn"); await page.waitForTimeout(300);
    await open(); await shot("D3-panel-light"); await list(); await shot("D4-anchor-list-light"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await open(); await page.click("#tvSet-ranges"); await page.waitForSelector("#tvDlg[open]"); await page.waitForTimeout(400); await shot("D5-tvdlg-light");
    await page.click("#tvCancel"); await page.click("#themeBtn"); await page.waitForTimeout(300);
    await open(); await page.click("#tvSet-watermark"); await page.waitForSelector("#tvDlg[open]"); await page.waitForTimeout(400); await page.hover("#tvDlg .dlg-x"); await page.waitForTimeout(700); await shot("D6-tvdlg-close");
  }
  // `node e2e/shots.js <dir> <port> integration`: the surfaces both redesign branches touched, after their merge (I0-…).
  if (process.argv[4] === "integration") { await integration(); await browser.close(); return; }
  async function integration() {
    const open = async () => { await page.click("#indBtn"); await page.waitForSelector(".ui-ind #indMenu"); await page.waitForTimeout(200); };
    const fresh = async (q) => { await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app(q); };
    const theme = async () => { await page.click("#themeBtn"); await page.waitForTimeout(300); };
    await page.setViewportSize({ width: 1600, height: 950 });
    await fresh();
    // the indicators panel, dark, light, with the anchor list open
    await open(); for (const id of ["#indFvg", "#indTerms", "#indEma", "#tvOn-fractals"]) await page.check(id); await page.waitForTimeout(300);
    await shot("I0-indicators-dark");
    await page.click('#indMenu .ui-select[data-for="indTermsAnchor"]'); await page.waitForSelector(".ui-pop [role=listbox]"); await page.waitForTimeout(200);
    await shot("I1-indicators-anchor-list-dark"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
    await theme(); await open(); await shot("I2-indicators-light");
    await page.click('#indMenu .ui-select[data-for="indTermsAnchor"]'); await page.waitForSelector(".ui-pop [role=listbox]"); await page.waitForTimeout(200);
    await shot("I3-indicators-anchor-list-light"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await theme();
    // the TradingView settings with a palette whose current colour is not a swatch
    await open(); await page.click("#tvSet-sessions"); await page.waitForSelector("#tvDlg[open]"); await page.waitForTimeout(400);
    await shot("I4-tvdlg-dark");
    await page.locator("#tvDlg .ui-color").first().click(); await page.waitForTimeout(250); await shot("I5-tvdlg-palette-dark");
    console.log("ghost footer buttons", JSON.stringify(await page.evaluate(() => {
      const st = (el) => { const s = getComputedStyle(el); return [s.color, s.borderTopColor, s.backgroundColor, s.height, s.fontSize, s.borderTopLeftRadius].join(" | "); };
      return { tvCancel: st(document.getElementById("tvCancel")), tvOk: st(document.getElementById("tvOk")) };
    })));
    await page.keyboard.press("Escape"); await page.click("#tvCancel");
    await theme(); await open(); await page.click("#tvSet-sessions"); await page.waitForSelector("#tvDlg[open]"); await page.waitForTimeout(400);
    await page.locator("#tvDlg .ui-color").first().click(); await page.waitForTimeout(250); await shot("I6-tvdlg-palette-light");
    await page.keyboard.press("Escape"); await page.click("#tvCancel"); await theme();
    // chart settings, with its ghost button measured beside the TradingView one
    await page.click("#styleBtn"); await page.waitForTimeout(200); await shot("I7-chart-settings");
    console.log("styleReset", JSON.stringify(await page.evaluate(() => { const s = getComputedStyle(document.getElementById("styleReset")); return [s.color, s.borderTopColor, s.backgroundColor, s.height, s.fontSize, s.borderTopLeftRadius].join(" | "); })));
    await page.click("#styleClose");
    // the trade entry
    const id = await page.evaluate(() => { const r = window.__replay, p = r.S.bars[r.S.cursor].close;
      return r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 }); });
    await next(3); await page.evaluate((i) => window.__replay.act(i, "close", "all"), id); await next(1);
    await page.waitForFunction(async () => { const r = window.__replay; return !!(await r.shots.get(r.shots.key(r.session.id, r.session.journal[0]))); });
    await page.evaluate(() => window.__replay.openTrade(0)); await page.waitForSelector("#tdShot:not([hidden])"); await page.waitForTimeout(250);
    await shot("I8-trade-entry"); await page.keyboard.press("Escape");
    // the context menu, the tool flyout, a warning toast
    const box = await page.locator("#chart").boundingBox();
    await page.mouse.click(box.x + box.width * 0.55, box.y + box.height * 0.8, { button: "right" }); await page.waitForTimeout(150);
    await shot("I9-ctxmenu"); await page.keyboard.press("Escape");
    await page.click('.rail button[data-flyout="lines"]'); await page.waitForTimeout(150); await shot("I10-flyout"); await page.keyboard.press("Escape");
    await fresh(); await pv("journal"); await page.click("#export"); await page.waitForTimeout(250); await shot("I11-toast-warn");
    await page.waitForTimeout(3600);
    // the Drawings panel with a drawing on the DXY pane
    await fresh("sym=EURUSD&tf=15m&from=2026-11-30&at=120");
    await page.click("#dxyBtn");
    await page.waitForFunction(() => window.__replay.panes()[0].refShown > 0);
    await page.waitForTimeout(600);
    const b = await page.evaluate(() => { const p = window.__replay.paneChart(0), s = p.getSize("ref"), h = document.querySelector("#panes .pane").firstElementChild.getBoundingClientRect();
      return { x: h.x, y: h.y + s.top, width: h.width, height: s.height }; });
    await pv("drawings");
    await require("./arm").arm(page, "horizontalStraightLine");
    await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5); await page.waitForTimeout(500);
    await shot("I12-drawings-dxy");
    // the Sessions page with the rename dialog
    await page.goto(base + "/app/sessions/"); await page.evaluate(() => localStorage.clear()); await page.reload();
    await page.waitForFunction(() => document.querySelector("#newSymbols input[name=sym]:checked"));
    await page.fill("#newName", "Alpha"); await page.fill("#newStart", "2025-03-03"); await page.click("#createBtn");
    await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Alpha" }) }).locator("[data-act=rename]").click();
    await page.waitForSelector("#renameDlg[open]"); await page.waitForTimeout(200); await shot("I13-sessions-rename");
    console.log("renameCancel", JSON.stringify(await page.evaluate(() => { const s = getComputedStyle(document.getElementById("renameCancel")); return [s.color, s.borderTopColor, s.backgroundColor, s.height, s.fontSize, s.borderTopLeftRadius].join(" | "); })));
  }
  // `node e2e/shots.js <dir> <port> fixes`: the closing task's corrections (R0-…): the drawing bar under the
  // legend and clear of the quick order (one chart with favourites, four charts), the symbol search's focus
  // edge, a prop account with no target, a trade sent to Notion, in both themes.
  if (process.argv[4] === "fixes") { await fixes(); await browser.close(); return; }
  async function fixes() {
    const fresh = async (q) => { await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app(q); };
    const rect = async (host) => {
      await require("./arm").arm(page, "rectBox");
      const b = await page.locator(host).boundingBox();
      for (const [fx, fy] of [[0.45, 0.5], [0.6, 0.7]]) { await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy); await page.waitForTimeout(150); }
      await page.mouse.click(b.x + b.width * 0.5, b.y + b.height * 0.5); await page.waitForTimeout(250);
    };
    for (const theme of ["dark", "light"]) {
      await page.setViewportSize({ width: 1280, height: 800 });
      await page.goto(base + "/app/"); await page.evaluate(() => { localStorage.clear(); localStorage.setItem("smcreplay.favtools", JSON.stringify(["horizontalStraightLine", "textLabel"])); });
      await app(); if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
      await rect("#chart"); await shot("R0-drawbar-favourites-1280-" + theme);
      await page.keyboard.press("Escape");
      await page.selectOption("#layoutSel", "4"); await page.waitForTimeout(1500);
      await rect("#panes .pane.active > div:first-child"); await shot("R1-drawbar-four-1280-" + theme);
      await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(600);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.selectOption("#layoutSel", "2"); await page.waitForTimeout(1500);
      await rect("#panes .pane.active > div:first-child"); await shot("R2-drawbar-two-1440-" + theme);
      await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(600);
      await page.click("#symbolBtn"); await page.waitForTimeout(150); await crop("R3-symbol-focus-" + theme, "#symbolDlg", 10); await page.keyboard.press("Escape");
      // a trade sent to Notion: the button reads "Sent to Notion" after a drawn check
      await page.route("**/replay/notion", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ written: true, url: "https://notion.so/x" }) }));
      await page.evaluate(() => { const r = window.__replay, p = r.S.bars[r.S.cursor].close;
        const id = r.place({ dir: "long", type: "market", entry: p, sl: p - 0.003, targets: [{ price: p + 0.006, pct: 1 }], lots: 1 });
        window.__id = id; });
      await next(2); await page.evaluate(() => window.__replay.act(window.__id, "close", "all")); await next(1);
      await page.evaluate(() => window.__replay.setRelay(true));
      await pv("journal"); await page.locator("#tradelog tr.jrow").first().click(); await page.click("#tdNotion");
      await page.waitForFunction(() => /Sent to Notion/.test(document.getElementById("tdNotion").textContent)); await page.mouse.move(5, 5);
      await page.waitForTimeout(300); await shot("R4-notion-sent-" + theme); await page.keyboard.press("Escape");
      await page.unrouteAll({ behavior: "ignoreErrors" });
      // a prop account with no profit target
      await page.goto(base + "/app/sessions/"); await page.evaluate(() => localStorage.clear()); await page.reload();
      await page.waitForSelector("#newSymbols input[name=sym]");
      await page.fill("#newName", "No target"); await page.fill("#newStart", "2025-03-03");
      await page.check("#newProp"); await page.fill("#propDaily", "5"); await page.fill("#propMax", "10"); await page.fill("#propTarget", "0");
      await page.click("#createBtn");
      await page.locator("article.sess", { has: page.locator(".sname", { hasText: "No target" }) }).locator("[data-act=open]").click();
      await page.waitForSelector("#veil", { state: "hidden" }); await page.waitForTimeout(800);
      if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
      await pv("account"); await page.mouse.move(700, 400); await page.waitForTimeout(300);
      await page.locator(".panel").screenshot({ path: out + "/R5-prop-no-target-" + theme + ".png" });
    }
  }
  // `node e2e/shots.js <dir> <port> symbol`: only the symbol search (80-…).
  if (process.argv[4] === "symbol") { await symbolSearch(); await browser.close(); return; }
  async function symbolSearch() {
    const open = async () => { await page.click("#symbolBtn"); await page.waitForSelector("#symbolDlg[open]"); await page.waitForTimeout(150); };
    await page.setViewportSize({ width: 1600, height: 950 });
    await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app();
    await open(); await shot("80-symbol-search");
    await page.keyboard.type("gb"); await page.waitForTimeout(100); await shot("81-symbol-search-gb");
    await page.keyboard.press("ArrowDown"); await page.keyboard.press("Enter");
    await page.waitForFunction(() => window.__replay.S.inst.symbol === "GBPUSD" && window.__replay.panes().every((p) => p.ready));
    await page.waitForTimeout(600);
    await open(); await page.keyboard.press("ArrowDown"); await shot("82-symbol-search-watchlist");
    await page.keyboard.press("Escape");
    await page.click("#themeBtn"); await page.waitForTimeout(300);
    await open(); await shot("83-symbol-search-light"); await page.keyboard.press("Escape");
    await page.click("#themeBtn");
    await page.setViewportSize({ width: 800, height: 900 }); await app();
    await open(); await shot("84-symbol-search-800"); await page.keyboard.press("Escape");
  }
  async function panelViews() {
    const pshot = (name) => page.locator(".panel").screenshot({ path: out + "/" + name + ".png" });
    const fresh = async (theme) => {
      await page.goto(base + "/app/"); await page.evaluate(() => localStorage.clear()); await app();
      if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
    };
    const draw = async (tool, pts) => {
      const held = page.locator('.rail button[data-tool="' + tool + '"]');
      if (await held.count()) await held.click();
      else { await page.click('.rail button[data-flyout="' + (await page.evaluate((t) => window.ReplayTools.group(t), tool)) + '"]'); await page.click('#flyout button[data-pick="' + tool + '"]'); }
      const b = await page.locator("#chart").boundingBox();
      for (const [fx, fy] of pts) { await page.mouse.click(b.x + b.width * fx, b.y + b.height * fy); await page.waitForTimeout(600); }
    };
    // five trades, long and short in turn, closed after a few bars: wins and losses
    const trades = async (n) => {
      for (let i = 0; i < n; i++) {
        const id = await page.evaluate((k) => {
          const r = window.__replay, p = r.S.bars[r.S.cursor].close, long = k % 2 === 0;
          return r.place({ dir: long ? "long" : "short", type: "market", entry: p, sl: long ? p - 0.002 : p + 0.002, targets: [], lots: 1 });
        }, i);
        await next(2 + i * 3);
        await page.evaluate((x) => window.__replay.act(x, "close", "all"), id);
        await next(1);
      }
    };
    for (const [w, h] of [[1280, 800], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const theme of ["dark", "light"]) {
        const tag = w + "-" + theme;
        await fresh(theme);
        await pv("drawings"); await page.mouse.move(700, 400); await pshot("70-drawings-empty-" + tag);
        await pv("journal"); await pshot("72-journal-empty-" + tag);
        await pv("account"); await pshot("74-account-research-" + tag);
        await page.selectOption("#costPreset", "custom"); await page.waitForTimeout(150); await pshot("75-account-custom-" + tag);
        await page.selectOption("#costPreset", "research");
        await draw("segment", [[0.35, 0.4], [0.55, 0.3]]);
        await draw("fvgBox", [[0.4, 0.55], [0.55, 0.62]]);
        await draw("fibonacciLine", [[0.45, 0.7], [0.6, 0.35]]);
        await page.keyboard.press("Escape");
        await pv("drawings");
        await page.locator("#tree li").nth(1).locator('button[data-act="visible"]').click();
        await page.locator("#tree li").nth(2).locator('button[data-act="lock"]').click();
        await page.locator("#tree li").nth(0).hover(); await page.waitForTimeout(150);
        await pshot("71-drawings-three-" + tag);
        await trades(5);
        await pv("journal"); await page.locator("#tradelog tr.jrow").nth(2).hover(); await page.waitForTimeout(150);
        await pshot("73-journal-five-" + tag);
        if (w === 1440 && theme === "dark") await shot("73w-journal-window");
        if (theme === "light") await page.click("#themeBtn");
      }
    }
    // a prop session, with a trade so the bars have moved
    for (const [w, h] of [[1280, 800], [1440, 900]]) {
      await page.setViewportSize({ width: w, height: h });
      for (const theme of ["dark", "light"]) {
        await page.goto(base + "/app/sessions/"); await page.evaluate(() => localStorage.clear()); await page.reload();
        await page.fill("#newName", "Challenge"); await page.fill("#newStart", "2025-03-03");
        await page.check("#newProp"); await page.fill("#propDaily", "5"); await page.fill("#propMax", "10"); await page.fill("#propTarget", "10");
        await page.click("#createBtn");
        await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Challenge" }) }).locator("[data-act=open]").click();
        await page.waitForSelector("#veil", { state: "hidden" }); await page.waitForTimeout(600);
        if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
        await page.evaluate(() => { const r = window.__replay, p = r.S.bars[r.S.cursor].close;
          r.place({ dir: "long", type: "market", entry: p, sl: p - 0.01, targets: [], lots: 40 }); });
        await next(3);
        await pv("account"); await page.mouse.move(700, 400); await pshot("76-account-prop-" + w + "-" + theme);
        if (theme === "light") await page.click("#themeBtn");
      }
    }
  }

  await app(); await shot("01-workspace");
  await page.click("#layoutBtn"); await shot("02-layout-menu");
  await page.click('#layoutPop [data-layout="4"]'); await page.waitForTimeout(1500); await shot("02b-layout-menu-four"); await page.keyboard.press("Escape");
  await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(800);
  await page.click('.ui-select[data-for="tf"]'); await shot("03-timeframes"); await page.keyboard.press("Escape");
  await page.click('.ui-date[data-for="start"]'); await shot("04-date"); await page.keyboard.press("Escape");
  await page.click("#indBtn"); await shot("05-indicators"); await page.keyboard.press("Escape");
  await page.click("#symbolBtn"); await shot("05b-symbol-search"); await page.keyboard.press("Escape");
  await page.click("#styleBtn"); await shot("06-chart-settings");
  await page.click('.ui-color[data-for="csBodyUp"]'); await shot("07-colour-palette"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await page.click('.ui-select[data-for="model"]'); await shot("08-ticket-model"); await page.keyboard.press("Escape");
  await page.hover("#undoBtn"); await page.waitForTimeout(500); await shot("09-tooltip"); await page.mouse.move(700, 400);

  // A position, then the same position closed from the table: the journal now holds one trade.
  await page.click("#qBuy"); await next(6); await shot("10-position");
  await page.click('.ptable button[data-a="close"]'); await next(3);

  await pv("journal"); await page.click("#reset"); await page.waitForSelector("dialog.ui-ask[open]"); await shot("11-confirm"); await page.keyboard.press("Escape");

  const tool = "textLabel";
  const group = await page.evaluate((t) => window.ReplayTools.group(t), tool);
  if (!(await page.locator('.rail button[data-tool="' + tool + '"]').count())) {
    await page.click('.rail button[data-flyout="' + group + '"]');
    await page.click('#flyout button[data-pick="' + tool + '"]');
  } else await page.click('.rail button[data-tool="' + tool + '"]');
  const box = await page.locator("#chart").boundingBox();
  await page.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.3);
  await page.waitForSelector("dialog.ui-ask[open]"); await shot("12-label-prompt"); await page.keyboard.press("Escape");

  await page.selectOption("#layoutSel", "4"); await page.waitForTimeout(1500); await shot("13-four-charts"); await page.selectOption("#layoutSel", "1");
  await page.click("#themeBtn"); await page.waitForTimeout(400); await shot("14-light");
  await page.click('.ui-date[data-for="start"]'); await shot("15-light-date"); await page.keyboard.press("Escape");
  await page.click("#layoutBtn"); await shot("16-light-menu");
  await page.click('#layoutPop [data-layout="2"]'); await page.waitForTimeout(1200); await shot("16b-light-menu-split"); await page.keyboard.press("Escape");
  await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(800);
  await page.click("#styleBtn"); await page.click('.ui-color[data-for="csBodyUp"]'); await shot("17-light-palette"); await page.keyboard.press("Escape"); await page.keyboard.press("Escape");
  await pv("journal"); await page.click("#reset"); await page.waitForSelector("dialog.ui-ask[open]"); await shot("18-light-confirm"); await page.keyboard.press("Escape"); await pv("order");
  await page.click("#themeBtn");

  await page.goto(base + "/app/sessions/"); await page.waitForTimeout(600); await full("19-sessions");
  await page.goto(base + "/app/analytics/"); await page.waitForTimeout(600); await full("20-analytics");
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light")); await page.waitForTimeout(300); await full("21-analytics-light");
  await page.goto(base + "/app/sessions/"); await page.evaluate(() => document.documentElement.setAttribute("data-theme", "light")); await page.waitForTimeout(600); await full("22-sessions-light");
  await page.evaluate(() => document.documentElement.setAttribute("data-theme", "dark"));

  await page.setViewportSize({ width: 1280, height: 800 }); await app(); await shot("23-1280");

  // The dollar index on its own pane: a session that has it.
  await page.setViewportSize({ width: 1600, height: 950 });
  await app("sym=EURUSD&tf=15m&from=2026-11-30&at=120");
  await page.waitForFunction(() => !document.getElementById("dxyBtn").disabled);
  await page.click("#dxyBtn");
  await page.waitForFunction(() => window.__replay.panes()[0].refShown > 0);
  await page.waitForTimeout(800); await shot("24-dxy");

  // The toolbar at the widths it is tuned for: one chart on the M1 clock (the widest), and four charts (it may wrap).
  for (const w of [1280, 1440, 1600]) {
    await page.setViewportSize({ width: w, height: 900 });
    await app("sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=m1"); await shot("25-toolbar-" + w);
  }
  await page.setViewportSize({ width: 1280, height: 900 }); await app("sym=EURUSD&tf=5m&from=2025-03-03&at=600&clk=m1");
  await page.selectOption("#layoutSel", "4"); await page.waitForTimeout(1500); await shot("26-toolbar-four-1280");
  await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(800);

  // The quick order under the favourites strip, with one chart and with four.
  await page.setViewportSize({ width: 1600, height: 950 });
  await page.evaluate(() => localStorage.setItem("smcreplay.favtools", JSON.stringify(["horizontalStraightLine", "textLabel"])));
  await app(); await shot("27-favourites");
  await page.selectOption("#layoutSel", "4"); await page.waitForTimeout(1500); await shot("28-favourites-four");
  await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(800);
  await page.evaluate(() => localStorage.removeItem("smcreplay.favtools"));

  // The positions folded to their head, and the replay bar moved by its grip; then both put back.
  await app(); await page.click("#posToggle"); await page.waitForTimeout(400);
  const g = await page.locator("#replaybar .rb-grip").boundingBox();
  await page.mouse.move(g.x + g.width / 2, g.y + g.height / 2); await page.mouse.down();
  await page.mouse.move(g.x + g.width / 2 - 300, g.y + g.height / 2 - 220, { steps: 6 }); await page.mouse.up();
  await shot("29-collapsed-moved");
  await page.click("#posToggle"); await page.locator("#replaybar .rb-grip").dblclick();
  await page.click("#themeBtn"); await page.click("#qSell"); await next(4); await shot("30-light-position"); await page.click("#themeBtn");

  // Under 900 wide the replay bar and the quick order are rows of their own under the chart.
  await page.setViewportSize({ width: 820, height: 1000 }); await app(); await full("31-narrow");

  // The status bar and the account table: an open position and a resting order, at each width, in both themes.
  const book = async () => {
    await page.evaluate(() => {
      const r = window.__replay, p = r.S.bars[r.S.cursor].close;
      r.place({ dir: "long", type: "market", entry: p, sl: p - 0.002, targets: [{ price: p + 0.004, pct: 1 }], lots: 1 });
      r.place({ dir: "short", type: "limit", entry: p + 0.003, sl: p + 0.004, targets: [{ price: p - 0.002, pct: 1 }], lots: 1 });
    });
    await next(2);
  };
  for (const w of [1600, 1280, 800, 390]) {
    await page.setViewportSize({ width: w, height: w < 900 ? 900 : 900 });
    for (const theme of ["dark", "light"]) {
      await page.evaluate(() => localStorage.clear());
      await app(); if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
      await book();
      const snap = w < 900 ? full : shot;
      await snap("40-book-" + w + "-" + theme);
      await page.click('#positions .ptabs [data-tab="pending"]'); await page.mouse.move(5, 5); await page.waitForTimeout(250);
      await page.locator("#positions").screenshot({ path: out + "/41-pending-" + w + "-" + theme + ".png" });
      if (theme === "light") await page.click("#themeBtn");
    }
  }
  // Four charts with a position, and the DXY pane, at 1600 in both themes.
  await page.setViewportSize({ width: 1600, height: 950 });
  for (const theme of ["dark", "light"]) {
    await page.evaluate(() => localStorage.clear());
    await app(); if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
    await book(); await page.selectOption("#layoutSel", "4"); await page.waitForTimeout(1500); await shot("42-four-book-" + theme);
    await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(600);
    await app("sym=EURUSD&tf=15m&from=2026-11-30&at=120");
    await page.waitForFunction(() => !document.getElementById("dxyBtn").disabled);
    if (!(await page.locator("#dxyBtn[aria-pressed=true]").count())) await page.click("#dxyBtn");
    await page.waitForFunction(() => window.__replay.panes()[0].refShown > 0); await page.waitForTimeout(800);
    await shot("43-dxy-" + theme);
    await page.click("#dxyBtn");
    // The popups: the chart's menu, a tool group's flyout, the indicators.
    await app();
    const c = await page.locator("#chart").boundingBox();
    await page.mouse.click(c.x + c.width * 0.5, c.y + c.height * 0.4, { button: "right" }); await page.waitForTimeout(200); await shot("44-ctxmenu-" + theme); await page.keyboard.press("Escape");
    await page.mouse.click(c.x + 5, c.y + c.height - 5);
    const fly = page.locator(".rail button.rmore").first();
    await fly.click(); await page.waitForTimeout(200); await shot("45-flyout-" + theme); await page.keyboard.press("Escape");
    await page.click("#indBtn"); await page.waitForTimeout(200); await shot("46-indicators-" + theme); await page.keyboard.press("Escape");
    if (theme === "light") await page.click("#themeBtn");
  }
  // The side panel: each of its four views and the panel collapsed, at 1600 and 1280, in both themes,
  // with a closed trade, a drawing and a resting order so the views are not empty; then 800 wide, stacked.
  for (const w of [1600, 1280]) {
    await page.setViewportSize({ width: w, height: 900 });
    for (const theme of ["dark", "light"]) {
      await page.evaluate(() => localStorage.clear());
      await app(); if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
      await page.click("#qBuy"); await next(3); await page.click('.ptable button[data-a="close"]'); await next(1);
      await book();
      for (const name of ["order", "drawings", "journal", "account"]) { await pv(name); await page.mouse.move(5, 5); await page.waitForTimeout(250); await shot("50-panel-" + name + "-" + w + "-" + theme); }
      await page.click('#dock button[data-panel="account"]'); await page.mouse.move(700, 400); await page.waitForTimeout(500); await shot("51-panel-collapsed-" + w + "-" + theme);
      await pv("order"); await page.selectOption("#layoutSel", "4"); await page.waitForTimeout(1500); await shot("52-panel-four-" + w + "-" + theme);
      await page.selectOption("#layoutSel", "1"); await page.waitForTimeout(600);
      if (theme === "light") await page.click("#themeBtn");
    }
  }
  await page.setViewportSize({ width: 800, height: 900 });
  for (const theme of ["dark", "light"]) {
    await page.evaluate(() => localStorage.clear());
    await app(); if (theme === "light") { await page.click("#themeBtn"); await page.waitForTimeout(300); }
    await book(); await full("53-panel-stacked-800-" + theme);
    if (theme === "light") await page.click("#themeBtn");
  }
  // The order ticket: a market buy, a limit sell with two targets, an error, a strategy's checklist; light; 1280.
  const panelShot = (name) => page.locator(".panel").screenshot({ path: out + "/" + name + ".png" });
  const ticketStates = async (tag) => {
    await app(); await pv("order"); await page.mouse.move(5, 5);
    await page.click('#dirseg button[data-dir="long"]'); await page.fill("#slValue", "12"); await page.waitForTimeout(250);
    await shot("60-ticket-market-buy-" + tag); await panelShot("60p-ticket-market-buy-" + tag);
    await page.click('#dirseg button[data-dir="short"]'); await page.click('#typeseg button[data-type="limit"]');
    const px = await page.evaluate(() => { const r = window.__replay; return { c: r.S.bars[r.S.cursor].close, pip: r.S.inst.pip, d: r.S.inst.digits }; });
    await page.fill("#entry", (px.c + 15 * px.pip).toFixed(px.d));
    await page.click("#addLeg"); await page.locator("#legs .leg").nth(1).locator(".ui-seg [data-value=pips]").click(); await page.locator("#legs .leg").nth(1).locator(".lv").fill("40");
    await page.check("#beOn"); await page.fill("#tags", "nyo,fvg"); await page.mouse.move(5, 5); await page.waitForTimeout(250);
    await shot("61-ticket-limit-sell-two-legs-" + tag); await panelShot("61p-ticket-limit-sell-two-legs-" + tag);
    await page.fill("#entry", (px.c - 15 * px.pip).toFixed(px.d)); await page.waitForTimeout(250);
    await panelShot("62p-ticket-error-" + tag);
  };
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() => localStorage.clear());
  await ticketStates("dark-1440");
  await page.click("#themeBtn"); await page.waitForTimeout(300); await ticketStates("light-1440"); await page.click("#themeBtn");
  await page.setViewportSize({ width: 1280, height: 800 }); await ticketStates("dark-1280");
  await page.setViewportSize({ width: 1440, height: 900 });
  // a session with a strategy: its checklist sits in the ticket
  await page.goto(base + "/app/sessions/"); await page.evaluate(() => localStorage.clear()); await page.reload();
  await page.fill("#stratName", "London sweep"); await page.fill("#stratRules", "* Sweep of the Asia low\nFVG entry\n* Killzone"); await page.click("#stratSave");
  await page.waitForSelector("#newSymbols input[name=sym]:checked");
  await page.fill("#newName", "Checked"); await page.fill("#newStart", "2025-03-03");
  await page.selectOption("#newStrategy", { label: "London sweep" }); await page.click("#createBtn");
  await page.locator("article.sess", { has: page.locator(".sname", { hasText: "Checked" }) }).locator("[data-act=open]").click();
  await page.waitForSelector("#veil", { state: "hidden" }); await page.waitForTimeout(800);
  await page.fill("#slValue", "12"); await page.mouse.move(5, 5); await page.waitForTimeout(250);
  await shot("63-ticket-checklist"); await panelShot("63p-ticket-checklist");
  await page.click("#enter"); await page.waitForTimeout(200); await panelShot("64p-ticket-checklist-armed");
  await browser.close();
})().catch((e) => { console.error(e); process.exit(1); });
