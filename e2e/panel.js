// The side panel shows one of four views (Order, Drawings, Journal, Account) behind the dock.
// A spec that acts on a control in a view that may be closed opens it first through here.
const { expect } = require("@playwright/test");
async function panel(page, name) {
  const view = page.locator('.panel .pview[data-panel="' + name + '"]');
  if (!(await view.isVisible())) await page.click('#dock button[data-panel="' + name + '"]');
  await expect(view).toBeVisible();
}
module.exports = { panel };
