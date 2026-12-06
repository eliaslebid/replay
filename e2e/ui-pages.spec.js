// The two full-page screens: a shared header, the Sessions page's cards, side card and drop zone.
const { test, expect } = require("@playwright/test");

async function open(page, path) {
  await page.addInitScript(() => {
    if (!sessionStorage.getItem("e2e")) { localStorage.clear(); sessionStorage.setItem("e2e", "1"); }
  });
  await page.goto(path || "/app/?sym=EURUSD&tf=5m&from=2025-03-03&at=600");
  if (!path) await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
}
const R = (page, fn, arg) => page.evaluate(fn, arg);
const loaded = (page) => expect(page.locator("#newSymbols input[name=sym]").first()).toBeChecked();   // the instrument list is in
async function newSession(page, name) {
  await loaded(page);
  await page.fill("#newName", name);
  await page.fill("#newStart", "2025-03-03");
  await page.click("#createBtn");
  await expect(page.locator("#sessList .sname", { hasText: name })).toBeVisible();
}
const card = (page, name) => page.locator("article.sess", { has: page.locator(".sname", { hasText: name }) });

for (const [path, current] of [["/app/sessions/", "Sessions"], ["/app/analytics/", "Analytics"]]) {
  test("the " + current + " page has the shared header: the mark home, three tabs with this one current, a theme button", async ({ page }) => {
    await open(page, path);
    const bar = page.locator("header.pagebar");
    await expect(bar.locator("a.mark")).toHaveAttribute("href", "../");
    await expect(bar.locator("a.mark")).toHaveAttribute("id", "toApp");
    await expect(bar.locator("a.mark svg")).toHaveCount(1);
    await expect(bar).toContainText("SMC Replay");
    const tabs = bar.locator("a.tab");
    await expect(tabs).toHaveText(["Workspace", "Sessions", "Analytics"]);
    expect(await tabs.evaluateAll((a) => a.map((n) => n.getAttribute("href")))).toEqual(["../", "../sessions/", "../analytics/"]);
    await expect(bar.locator('a.tab[aria-current="page"]')).toHaveText(current);
    await expect(bar.locator("a.tab[aria-current]")).toHaveCount(1);
    const on = bar.locator('a.tab[aria-current="page"]');
    const am = await R(page, () => getComputedStyle(document.documentElement).getPropertyValue("--am").trim());
    const rgb = await R(page, (c) => { const d = document.createElement("i"); d.style.color = c; document.body.appendChild(d); const v = getComputedStyle(d).color; d.remove(); return v; }, am);
    expect(await on.evaluate((n) => getComputedStyle(n).borderBottomColor)).toBe(rgb);
    await expect(bar.locator("#themeBtn")).toHaveAttribute("aria-label", "Theme");
    await expect(bar.locator("#themeBtn svg")).toHaveCount(1);
  });
}

test("the theme button flips the page; with no session it stores nothing, with one it stores the workspace's preference", async ({ page }) => {
  await open(page, "/app/sessions/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("#themeBtn")).toHaveAttribute("aria-pressed", "true");
  expect(await R(page, () => localStorage.length)).toBe(0);
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");

  await newSession(page, "Alpha");
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  expect(await R(page, () => { const i = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")); return JSON.parse(localStorage.getItem("smcreplay.s." + i.current)).prefs.theme; })).toBe("light");
  await page.goto("/app/analytics/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await expect(page.locator("#themeBtn")).toHaveAttribute("aria-pressed", "true");
  await page.click("#themeBtn");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.goto("/app/");
  await expect(page.locator("#veil")).toBeHidden({ timeout: 20000 });
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("visiting either page stores nothing and is dark", async ({ page }) => {
  for (const path of ["/app/sessions/", "/app/analytics/"]) {
    await open(page, path);
    await expect(page.locator("header.pagebar #themeBtn")).toBeVisible();
    expect(await R(page, () => localStorage.length)).toBe(0);
    expect(await R(page, () => document.documentElement.dataset.theme)).toBe("dark");
  }
});

for (const vp of [{ width: 1280, height: 900 }, { width: 390, height: 844 }]) {
  test("the new-session card sits " + (vp.width > 600 ? "right of" : "below") + " the list at " + vp.width + " wide, with no sideways scroll", async ({ page }) => {
    await page.setViewportSize(vp);
    await open(page, "/app/sessions/");
    await newSession(page, "Alpha");
    const g = await R(page, () => {
      const r = (q) => document.querySelector(q).getBoundingClientRect();
      return { list: r("#sessList"), side: r("#newCard"), sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth };
    });
    if (vp.width > 600) {
      expect(g.side.left).toBeGreaterThanOrEqual(g.list.right);
      expect(Math.abs(g.side.top - g.list.top)).toBeLessThan(60);
    } else {
      expect(g.side.top).toBeGreaterThanOrEqual(g.list.bottom);
    }
    expect(g.sw).toBeLessThanOrEqual(g.cw);
  });
}

test("the instruments are chips over checkboxes: checking one toggles it and the chip reads pressed", async ({ page }) => {
  await open(page, "/app/sessions/");
  await loaded(page);
  const box = page.locator('#newSymbols input[value="GBPUSD"]');
  const chip = page.locator("#newSymbols label.chip", { has: page.locator('input[value="GBPUSD"]') });
  await expect(box).toHaveAttribute("type", "checkbox");
  await expect(box).not.toBeChecked();
  const look = () => chip.evaluate((n) => ({ c: getComputedStyle(n).color, b: getComputedStyle(n).borderTopColor }));
  const off = await look();
  await page.check('#newSymbols input[value="GBPUSD"]');
  await expect(box).toBeChecked();
  const on = await look();
  const am = await R(page, () => { const d = document.createElement("i"); d.style.color = "var(--am)"; document.body.appendChild(d); const v = getComputedStyle(d).color; d.remove(); return v; });
  expect(on.b).toBe(am);
  expect(on.c).toBe(am);
  expect(off.b).not.toBe(am);
  await chip.click();
  await expect(box).not.toBeChecked();
});

test("the prop-firm limits are a switch that enables the three % inputs", async ({ page }) => {
  await open(page, "/app/sessions/");
  await loaded(page);
  await expect(page.locator("#newProp")).toHaveAttribute("role", "switch");
  for (const id of ["#propDaily", "#propMax", "#propTarget"]) {
    await expect(page.locator(id)).toBeDisabled();
    await expect(page.locator(id).locator("xpath=..")).toContainText("%");
  }
  await page.check("#newProp");
  for (const id of ["#propDaily", "#propMax", "#propTarget"]) await expect(page.locator(id)).toBeEnabled();
  await page.uncheck("#newProp");
  await expect(page.locator("#propDaily")).toBeDisabled();
});

test("dropping a session file on the drop zone imports it", async ({ page }) => {
  await open(page, "/app/sessions/");
  await newSession(page, "Alpha");
  const zone = page.locator('label.dropzone[for="importFile"]');
  await expect(zone).toContainText("Drop a session file here");
  await expect(zone).toContainText("Browse files");
  const text = await R(page, () => {
    const id = JSON.parse(localStorage.getItem("smcreplay.sessions.v1")).ids[0];
    return window.ReplaySessions.exportJson(window.ReplaySessions.get(localStorage, id));
  });
  await zone.evaluate((z, t) => {
    const dt = new DataTransfer();
    dt.items.add(new File([t], "alpha.json", { type: "application/json" }));
    z.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    z.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, text);
  await expect(card(page, "Alpha")).toHaveCount(2);
  await expect(page.locator("#importError")).toHaveText("");
});

test("a card shows four figures and a checklist; its Delete asks through the kit dialog", async ({ page }) => {
  await open(page, "/app/sessions/");
  await page.fill("#stratName", "London sweep");
  await page.fill("#stratRules", "* Sweep of the Asia low\nFVG entry");
  await page.click("#stratSave");
  await newSession(page, "Alpha");
  const c = card(page, "Alpha");
  await c.locator("select[data-act=strategy]").selectOption({ label: "London sweep" });
  await page.reload();
  const figs = c.locator(".stats > div");
  await expect(figs).toHaveCount(4);
  await expect(figs.locator(".cap")).toHaveText(["Trades", "Net", "Balance", "Checklist"]);
  await expect(figs.nth(0).locator("b")).toHaveText("0");
  await expect(figs.nth(2).locator("b")).toHaveText("$100,000.00");
  await expect(figs.nth(3).locator("b")).toHaveText("London sweep");
  await expect(c.locator("[data-act=open]")).toHaveClass(/\bpri\b/);   // the current session's Open is the primary
  await expect(c.locator("[data-act=export] svg")).toHaveCount(1);
  // The strategy card: rules as rows, the required one tagged.
  await expect(page.locator("#stratList .rule")).toHaveCount(2);
  await expect(page.locator("#stratList .req")).toHaveText(["Required"]);
  await c.locator("[data-act=delete]").click();
  await expect(page.locator("dialog.ui-ask[open]")).toBeVisible();
  await page.locator('dialog.ui-ask[open] [data-ask="cancel"]').click();
  await expect(c).toHaveCount(1);
});
