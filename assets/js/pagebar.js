/* ==========================================================================
   The header of the full-page screens (sessions, analytics): its icons and
   the theme button. The theme is the workspace's own preference, the current
   session's prefs.theme. Visiting writes nothing; a flip is stored on that
   session when there is one, and holds for this visit when there is none.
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
  /* The session the workspace would open, as stored; nothing is created. */
  function store() {
    if (!St || !storage) return;
    var idx = St.read(storage, St.INDEX);
    var id = idx && (idx.current || (Array.isArray(idx.ids) && idx.ids[0]));
    var s = id ? St.read(storage, St.PREFIX + id) : null;
    if (!s || typeof s !== "object" || s.v !== 2) return;
    if (!s.prefs || typeof s.prefs !== "object") s.prefs = {};
    s.prefs.theme = light ? "light" : "dark";
    St.save(storage, s, true);
  }

  if (window.Icons) window.Icons.fill(bar);
  paint();
  if (btn) btn.addEventListener("click", function () {
    light = !light;
    paint();                              // the page shows the flip even when it cannot be kept
    try { store(); } catch (e) { /* storage blocked or full: the flip holds for this visit */ }
  });
})();
