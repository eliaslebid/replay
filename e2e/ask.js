// Answers the control kit's confirm / prompt dialogs the way page.once("dialog") answered the
// browser's: register the answer first, then do the thing that asks.
function install(page, value, once) {
  return page.evaluate(([v, one]) => {
    const mo = new MutationObserver(() => {
      const d = document.querySelector("dialog.ui-ask[open]:not([data-answered])");
      if (!d) return;
      d.setAttribute("data-answered", "1");
      if (one) mo.disconnect();
      if (typeof v === "string") d.querySelector(".ui-ask-input").value = v;
      d.querySelector(v === false ? '[data-ask="cancel"]' : '[data-ask="ok"]').click();
    });
    mo.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["open"] });
  }, [value, once]);
}
const answerNext = (page, value) => install(page, value, true);
const answerAll = (page, value) => install(page, value, false);
module.exports = { answerNext, answerAll };
