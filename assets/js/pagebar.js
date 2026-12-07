/* ==========================================================================
   The header of the full-page screens (sessions, analytics): its icons and
   the theme button. The pages open in the current session's prefs.theme (the
   workspace's own preference) and never write it: a flip here holds for this
   visit only. A write would bump the session's revision and lock a workspace
   open in another tab.
   ========================================================================== */
(function () {
  "use strict";
  var St = window.ReplayStore, bar = document.querySelector(".pagebar"), btn = document.getElementById("themeBtn");
  var storage = (function () {
    try { return window.localStorage; } catch (e) { return null; }
  })();
  if (!bar) return;
  var light = !!(St && storage && St.theme(storage) === "light");

  function paint() {
    document.documentElement.setAttribute("data-theme", light ? "light" : "dark");
    if (!btn) return;
    btn.setAttribute("aria-pressed", String(light));
    btn.title = light ? "Dark theme" : "Light theme";
    btn.innerHTML = window.Icons ? window.Icons.svg(light ? "moon" : "sun") : "";
  }
  if (window.Icons) window.Icons.fill(bar);
  paint();
  if (btn) btn.addEventListener("click", function () {
    light = !light;
    paint();
  });
})();
