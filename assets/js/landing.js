/* ==========================================================================
   SMC Replay — the landing's small script.

   The page is six rooms. By default they are a plain column. When the head
   script has put `depth` on the root (WebGL 2, motion allowed, no data
   saver, no `?plain`), this file loads assets/js/depth.js, which stands the
   same six rooms up as a walk into depth. If that script fails to load or
   to start, the page goes back to the column.

   Also here: the R ladder, and the column's drawings coming on as they are
   reached.
   ========================================================================== */

(function () {
  "use strict";
  var root = document.documentElement;
  function $(id) { return document.getElementById(id); }

  /* --- the R ladder: each trade a step from the running total -------------------------------- */
  (function () {
    var seq = [-1, -1, 1.9, -1, 1.9, -1, -1, 1.9, -1, 1.9, -1, 1.9], w = 660, step = 44, bw = 26, x0 = 46, total = 0;
    function ry(v) { return 150 - v * 48; }
    var o = ['<svg viewBox="0 0 ' + w + ' 300" role="img" aria-label="Twelve trades: seven losses of one R and five wins of 1.9 R, finishing at plus 2.5 R">'];
    o.push('<line class="r-zero" x1="8" x2="' + (w - 8) + '" y1="' + ry(0) + '" y2="' + ry(0) + '"/>');
    seq.forEach(function (r, k) {
      var a = total, b = total + r, x = x0 + k * step, top = ry(Math.max(a, b)), ht = Math.abs(ry(a) - ry(b));
      o.push('<rect class="r-bar ' + (r > 0 ? "r-win" : "r-loss") + '" style="--k:' + k + '" x="' + x + '" y="' + top.toFixed(1) + '" width="' + bw + '" height="' + ht.toFixed(1) + '" rx="2"/>');
      o.push('<text class="r-lab" style="--k:' + k + '" text-anchor="middle" x="' + (x + bw / 2) + '" y="' + (r > 0 ? top - 7 : top + ht + 14).toFixed(1) + '">' + (r > 0 ? "+1.9" : "−1") + "</text>");
      total = b;
    });
    var ex = x0 + seq.length * step + 2;
    o.push('<circle class="r-end" cx="' + ex + '" cy="' + ry(total).toFixed(1) + '" r="6"/><text class="r-big" x="' + (ex + 14) + '" y="' + (ry(total) + 5).toFixed(1) + '">+' + total.toFixed(1) + "R</text></svg>");
    $("rr").innerHTML = o.join("");
  })();

  /* --- the column: a room is finished when it is reached ------------------------------------------ */
  var rooms = Array.prototype.slice.call(document.querySelectorAll(".room"));
  function column() {
    if (!("IntersectionObserver" in window)) { rooms.forEach(function (r) { r.classList.add("in"); }); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { e.target.classList.add("in"); io.unobserve(e.target); } });
    }, { threshold: 0, rootMargin: "0px 0px -18% 0px" });
    rooms.forEach(function (r) { io.observe(r); });
  }

  /* --- the walk: load it, and take the page back if it does not start ----------------------------- */
  var plain = false, watch = 0;
  window.__landingPlain = function () {
    if (plain) return;
    plain = true; clearTimeout(watch);
    root.classList.remove("depth", "ready", "day", "opened", "sound");
    rooms.forEach(function (r) { r.classList.remove("on", "open"); r.classList.add("in"); });
    root.style.removeProperty("--lift");
  };

  var link = $("plainLink");
  if (!root.classList.contains("depth")) {
    plain = true; column();
    if (link && /[?&]plain\b/.test(location.search)) { link.textContent = "Walk-through version of this page"; link.setAttribute("href", "./"); }
    return;
  }
  var s = document.createElement("script");
  s.src = "assets/js/depth.js";
  s.onerror = window.__landingPlain;
  function onError(e) { if (e && e.filename && /depth\.js/.test(e.filename) && !root.classList.contains("ready")) window.__landingPlain(); }
  window.addEventListener("error", onError);
  watch = setTimeout(function () { if (!root.classList.contains("ready")) window.__landingPlain(); }, 30000);
  document.body.appendChild(s);
})();
