// Shared by the specs that press a sync switch: the switches live in the layout picker, which is closed
// until the layout button opens it.
async function sync(page, id) {
  if (!(await page.locator("#layoutPop").isVisible())) await page.click("#layoutBtn");
  await page.click("#" + id);
}
module.exports = { sync };
