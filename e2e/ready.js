// A chart sizes itself on a resize-observer callback after it is created or its pane is
// resized, and paints its bars on a later animation frame. Until then a click misses the
// drawings and convertToPixel reads a scale that is still settling. Wait for every pane's
// `ready` (see paneInfo in assets/js/app.js) before acting on a chart that was just
// opened, reloaded or laid out again.
const { expect } = require("@playwright/test");
async function chartsReady(page) {
  await expect.poll(() => page.evaluate(() => {
    const list = window.__replay.panes();
    return list.length > 0 && list.every((p) => p.ready);
  }), { timeout: 10000 }).toBe(true);
}
module.exports = { chartsReady };
