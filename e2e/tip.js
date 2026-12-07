// An element's tooltip text. The control kit moves `title` to `data-tip` while the pointer is on
// the element, so a test that has just clicked it must read both.
async function tipOf(locator) {
  return locator.evaluate((n) => n.getAttribute("title") || n.getAttribute("data-tip") || "");
}
module.exports = { tipOf };
