// Take a drawing tool in hand the way a user does: the rail button when the tool is the one
// its group holds, otherwise the group's flyout and the tool's row in it.
async function arm(page, tool) {
  const held = page.locator('.rail button[data-tool="' + tool + '"]');
  if (await held.count()) { await held.click(); return; }
  const group = await page.evaluate((t) => window.ReplayTools.group(t), tool);
  await page.click('.rail button[data-flyout="' + group + '"]');
  await page.click('#flyout button[data-pick="' + tool + '"]');
}
module.exports = { arm };
