/* ==========================================================================
   SMC Replay — the landing's motion.

   The page is one wall, and scrolling walks along it: the pinned view stays
   put while the wall slides sideways. A real session's price line is sprayed
   along the top of the wall and is drawn only as far as you have walked, so
   the page cannot show you what comes next either.

   Also here: the mark sprayed at the start of the wall, the R ladder, the
   camera that follows the pointer and the torch at the wall's night end.

   With reduced motion, a short window or no script, the wall is a plain
   column of the same stops and nothing is pinned.
   ========================================================================== */

(function () {
  "use strict";
  var RM = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches), root = document.documentElement;
  function $(id) { return document.getElementById(id); }
  function css(name) { return getComputedStyle(root).getPropertyValue(name).trim(); }
  /* Run `fn` when `el` is on screen. `out` runs when it leaves (and the watch goes on). */
  function onView(el, fn, out, t) {
    if (!el) return;
    if (!("IntersectionObserver" in window) || RM) { fn(); return; }
    var io = new IntersectionObserver(function (es) {
      es.forEach(function (e) { if (e.isIntersecting) { fn(); if (!out) io.unobserve(el); } else if (out) out(); });
    }, { threshold: t == null ? 0.3 : t });
    io.observe(el);
  }
  function mark(el) { return function () { el.classList.add("in"); }; }

  /* --- a spray can: paint builds up from puffs along a path, then runs ------------------- */
  function Sprayer(canvas, W, H) {
    var k = 2, ctx = canvas.getContext("2d"), seed = 3, queue = [], raf = 0;
    canvas.width = W * k; canvas.height = H * k; ctx.setTransform(k, 0, 0, k, 0, 0);
    function rnd() { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }
    function g() { return (rnd() + rnd() + rnd() - 1.5) / 1.5; }
    function dot(x, y, r, c, a) { ctx.globalAlpha = a; ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, r, 0, 6.2832); ctx.fill(); ctx.globalAlpha = 1; }
    function puff(x, y, r, c) {
      dot(x + g() * r * 0.1, y + g() * r * 0.1, r * 0.9, c, 0.93);
      for (var i = 0; i < 10; i++) dot(x + g() * r * 2, y + g() * r * 2, 0.3 + rnd() * 0.8, c, 0.2 + rnd() * 0.6);
    }
    var api = {
      clear: function () { cancelAnimationFrame(raf); queue = []; seed = 3; ctx.clearRect(0, 0, W, H); return api; },
      stroke: function (pts, r, c, per) {
        var atoms = [];
        for (var i = 1; i < pts.length; i++) {
          var a = pts[i - 1], b = pts[i], n = Math.max(1, Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / Math.max(1.2, r * 0.3)));
          for (var j = 0; j <= n; j++) (function (x, y) { atoms.push(function () { puff(x, y, r, c); }); })(a[0] + (b[0] - a[0]) * j / n, a[1] + (b[1] - a[1]) * j / n);
        }
        queue.push({ atoms: atoms, per: per || 3 }); return api;
      },
      fill: function (poly, r, c, per) {   // a convex shape, filled in passes from its base up
        var ys = poly.map(function (p) { return p[1]; }), y0 = Math.max.apply(null, ys), y1 = Math.min.apply(null, ys), pts = [], flip = false;
        for (var y = y0 - r * 0.6; y > y1 + r * 0.4; y -= r * 1.1) {
          var xs = [];
          for (var i = 0; i < poly.length; i++) { var a = poly[i], b = poly[(i + 1) % poly.length]; if (a[1] !== b[1] && (a[1] - y) * (b[1] - y) <= 0) xs.push(a[0] + (b[0] - a[0]) * (y - a[1]) / (b[1] - a[1])); }
          if (xs.length < 2) continue;
          var l = Math.min.apply(null, xs) + r * 0.7, rt = Math.max.apply(null, xs) - r * 0.7;
          if (rt < l) l = rt = (l + rt) / 2;
          pts.push(flip ? [rt, y] : [l, y], flip ? [l, y] : [rt, y]); flip = !flip;
        }
        return api.stroke(pts, r, c, per || 7);
      },
      drip: function (x, y, len, w, c) {
        var atoms = [], yy = y, v = 2.4;
        while (yy < y + len) { (function (py) { atoms.push(function () { dot(x, py, w / 2, c, 1); }); })(yy); yy += v; v = Math.max(0.35, v * 0.965); }
        atoms.push(function () { dot(x, y + len, w * 0.72, c, 1); });
        queue.push({ atoms: atoms, per: 2 }); return api;
      },
      mist: function (x, y, rx, ry, n, c) {
        var atoms = [];
        for (var i = 0; i < n; i++) atoms.push(function () { dot(x + g() * rx, y + g() * ry, 0.4 + rnd() * 1.2, c, 0.8); });
        queue.push({ atoms: atoms, per: 4 }); return api;
      },
      wait: function (frames) { var atoms = []; for (var i = 0; i < frames; i++) atoms.push(function () {}); queue.push({ atoms: atoms, per: 1 }); return api; },
      then: function (fn) { queue.push({ atoms: [fn], per: 1 }); return api; },
      finish: function () { cancelAnimationFrame(raf); queue.forEach(function (op) { op.atoms.forEach(function (a) { a(); }); }); queue = []; return api; },
      run: function () {
        cancelAnimationFrame(raf);
        if (RM) return api.finish();
        (function tick() {
          var op = queue[0];
          if (!op) return;
          for (var i = 0; i < op.per && op.atoms.length; i++) op.atoms.shift()();
          if (!op.atoms.length) queue.shift();
          raf = requestAnimationFrame(tick);
        })();
        return api;
      } };
    return api;
  }

  /* --- 01 hero: stamp the L, spray the turn, let it run ------------------------------------ */
  var piece = $("piece"), heroCan = Sprayer($("heroCan"), 440, 370);
  function paintHero() {   // the boy's scribbled cloud starts at x 272 of the piece: the sprayed paint runs out toward it
    var tag = $("heroTag"), tq = css("--turq");
    piece.classList.remove("go", "in"); tag.classList.remove("in"); void piece.offsetWidth; piece.classList.add("go", "in");
    heroCan.clear().wait(RM ? 0 : 70)
      .stroke([[154, 185.6], [198.5, 185.6], [198.5, 86]], 18.5, tq, 2)
      .fill([[198.5, 16], [144, 92], [253, 92]], 4.6, tq, 16)
      .mist(266, 84, 15, 12, 60, tq)
      .then(function () { tag.classList.add("in"); })
      .drip(186, 204, 26, 6, tq).drip(211, 202, 12, 4, tq).drip(243, 94, 16, 4, tq).run();
  }
  piece.addEventListener("click", paintHero);
  piece.addEventListener("keydown", function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); paintHero(); } });

  /* --- the R ladder: each trade a step from the running total ---------------------------------- */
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

  /* --- the walk: vertical scroll moves the wall sideways ------------------------------------------------
     CLOSES are the 120 five-minute closes of EURUSD on 10 March 2025, 06:00 to 16:00 UTC, in points
     from 1.08351 (the Dukascopy feed the app replays). The line is laid along the whole wall, one
     close per 1/119 of its length, and shown only up to "now", which travels from the left of the
     view to its right as the walk goes from start to end. */
  var CLOSES = [0,39,46,72,40,72,57,63,54,22,21,16,54,-1,17,2,-47,-17,-2,-20,28,-130,-125,-127,-125,-162,-244,-187,-220,-167,-142,-158,-175,-203,-280,-252,-204,-254,-188,-73,50,50,76,106,68,199,176,159,193,229,247,199,289,317,300,302,243,235,277,258,-49,140,69,188,193,161,148,108,150,249,208,154,121,162,139,128,147,198,229,147,188,106,108,86,48,92,115,72,111,96,67,80,63,17,-16,-2,-36,37,35,27,54,23,-9,-1,62,61,69,99,13,-31,-6,-32,-16,46,-41,-82,-114,-125,-39,18];
  (function () {
    var walk = $("walk"), pin = $("pin"), track = $("track"), tape = $("tape"), clip = $("tapeClip"), svg = $("tapeSvg"), line = $("tapeLine"), now = $("now"), dot = $("nowDot"), clock = $("nowClock");
    var K = 0.42, W = 0, V = 0, dist = 0, top = 0, ys = [], raf = 0, last = track.querySelector(".stop:last-of-type");
    var lo = Math.min.apply(null, CLOSES), hi = Math.max.apply(null, CLOSES);
    /* a stop has to fit one view: a short window gets the plain column instead (narrow ones need more height) */
    function walks() { return !RM && window.innerHeight >= (window.innerWidth <= 820 ? 700 : 620); }
    function measure() {
      var on = walks();
      root.classList.toggle("walks", on);
      if (!on) { walk.style.height = ""; track.style.transform = ""; return; }
      var mast = document.querySelector(".masthead"), sticky = mast && getComputedStyle(mast).position === "sticky";
      top = sticky ? mast.offsetHeight : 0;
      root.style.setProperty("--mast", top + "px");
      // twice: giving the page its height can bring in a scrollbar, which narrows the view and every stop sized by it
      for (var pass = 0; pass < 2; pass++) {
        V = pin.clientWidth; W = last.offsetLeft + last.offsetWidth; dist = Math.max(0, W - V);   // the wall ends where its last stop does
        walk.style.height = Math.round(pin.clientHeight + dist * K) + "px";
      }
      var th = tape.clientHeight, pad = 10, pts = [];
      ys = CLOSES.map(function (c) { return pad + (hi - c) / (hi - lo) * (th - 2 * pad); });
      ys.forEach(function (y, i) { pts.push((i / (CLOSES.length - 1) * W).toFixed(1) + "," + y.toFixed(1)); });
      svg.setAttribute("width", W); svg.setAttribute("height", th); svg.setAttribute("viewBox", "0 0 " + W + " " + th);
      line.setAttribute("points", pts.join(" "));
      Array.prototype.forEach.call(tape.querySelectorAll(".tick"), function (t) { t.style.left = (parseFloat(t.getAttribute("data-i")) / (CLOSES.length - 1) * W) + "px"; });
      step();
    }
    function step() {
      raf = 0;
      if (!root.classList.contains("walks")) return;
      var p = dist ? Math.max(0, Math.min(1, (top - walk.getBoundingClientRect().top) / (dist * K))) : 0, x = p * dist;
      track.style.transform = "translate3d(" + (-x).toFixed(1) + "px,0,0)";
      var nv = V * (0.12 + 0.76 * p), f = (x + nv) / W * (CLOSES.length - 1), i = Math.max(0, Math.min(CLOSES.length - 2, Math.floor(f))), y = ys[i] + (ys[i + 1] - ys[i]) * Math.min(1, f - i);
      clip.style.width = (x + nv).toFixed(1) + "px";
      now.style.transform = "translate3d(" + nv.toFixed(1) + "px,0,0)";
      now.classList.toggle("flip", nv > V - 130);
      dot.style.transform = "translate3d(0," + y.toFixed(1) + "px,0)";
      var m = 6 * 60 + Math.round(f) * 5;
      clock.textContent = ("0" + Math.floor(m / 60)).slice(-2) + ":" + ("0" + (m % 60)).slice(-2) + " UTC";
      walk.setAttribute("data-progress", p.toFixed(3));
    }
    function onScroll() { if (!raf) raf = requestAnimationFrame(step); }
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", measure);
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(measure);
    window.addEventListener("load", measure);
    measure();
  })();

  /* --- the night end of the wall, and what the torch finds on it ------------------------------------------------------------------- */
  (function () {
    var tq = "#40e0d0", ink = "#0b0b0c", chalk = "#f5f5f2", s = 9, o = [];
    function r() { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }
    function st(x, y, size, text, fill, extra) { return '<text x="' + x + '" y="' + y + '" font-size="' + size + '" fill="' + fill + '" style="font-family:var(--stencil);font-weight:900" ' + (extra || "") + ">" + text + "</text>"; }
    o.push('<g transform="translate(600,26) scale(1.62)"><path d="M143.8 82V185.6H203" fill="none" stroke="' + ink + '" stroke-width="37"/>' +
      '<g filter="url(#rough)"><path d="M203 185.6h55.5V82" fill="none" stroke="' + tq + '" stroke-width="37"/><path d="M258.5 22l-46 66h92z" fill="' + tq + '"/></g>' +
      '<rect x="243" y="204" width="6" height="30" rx="3" fill="' + tq + '"/><rect x="268" y="204" width="4" height="14" rx="2" fill="' + tq + '"/></g>');
    o.push(st(64, 112, 74, "TAKE THE L.", chalk, 'opacity=".9" textLength="300" lengthAdjust="spacingAndGlyphs"') + st(64, 186, 74, "BRING BACK", chalk, 'opacity=".9" textLength="300" lengthAdjust="spacingAndGlyphs"') +
      st(384, 186, 74, "THE W.", tq, 'filter="url(#rough2)" textLength="170" lengthAdjust="spacingAndGlyphs"'));
    o.push(st(1010, 96, 34, "WIN FROM LOSS", chalk, 'opacity=".65" transform="rotate(-4 1010 96)" textLength="170" lengthAdjust="spacingAndGlyphs"') + st(70, 490, 26, "−1R  −1R  +1.9R  −1R  +1.9R", chalk, 'opacity=".5"'));
    for (var k = 0; k < 150; k++) o.push('<circle cx="' + (r() * 1200).toFixed(0) + '" cy="' + (r() * 520).toFixed(0) + '" r="' + (0.6 + r() * 2).toFixed(1) + '" fill="' + (r() > 0.5 ? tq : ink) + '" opacity="' + (0.25 + r() * 0.5).toFixed(2) + '"/>');
    $("torchSvg").innerHTML = o.join("");
    var el = $("torch"), kid = $("kid"), cone = $("beamCone"), manual = false, live = false, t = 0;
    function place(x, y) {   // the light on the wall, and the beam to it from the torch's lens (722, 388 of the child's 807 × 1190)
      el.style.setProperty("--mx", x + "px"); el.style.setProperty("--my", y + "px");
      var b = el.getBoundingClientRect(), k = kid.getBoundingClientRect(), lx = k.left - b.left + k.width * 0.894, ly = k.top - b.top + k.height * 0.326;
      var dx = x - lx, dy = y - ly, d = Math.hypot(dx, dy) || 1, nx = -dy / d, ny = dx / d, r0 = k.width * 0.035, r1 = 205;
      cone.setAttribute("points", [lx + nx * r0, ly + ny * r0, x + nx * r1, y + ny * r1, x - nx * r1, y - ny * r1, lx - nx * r0, ly - ny * r0].map(function (v) { return v.toFixed(1); }).join(" "));
    }
    el.addEventListener("pointermove", function (e) { if (e.pointerType === "touch") return; var b = el.getBoundingClientRect(); manual = true; place(e.clientX - b.left, e.clientY - b.top); });
    el.addEventListener("pointerleave", function () { manual = false; });
    if (RM) { var rb = el.getBoundingClientRect(); place(rb.width * 0.72, rb.height * 0.42); return; }
    (function auto() {   // nobody holding the torch: it wanders
      if (live && !manual) { var b = el.getBoundingClientRect(); t += 0.008; place(b.width * (0.56 + 0.34 * Math.sin(t * 1.3)), b.height * (0.5 + 0.3 * Math.sin(t * 2.1 + 1))); }
      requestAnimationFrame(auto);
    })();
    onView(el, function () { live = true; }, function () { live = false; }, 0.05);
  })();

  /* --- the blind camera turns toward the pointer, a few degrees either way ---------------------------- */
  (function () {
    var cam = $("cam");
    if (!cam || RM) return;
    window.addEventListener("pointermove", function (e) {
      if (e.pointerType === "touch") return;
      var b = cam.getBoundingClientRect();
      if (b.bottom < -200 || b.top > window.innerHeight + 200) return;
      var a = Math.atan2(e.clientY - (b.top + b.height * 0.8), e.clientX - (b.left + b.width * 0.06)) * 180 / Math.PI;
      cam.style.setProperty("--aim", Math.max(-9, Math.min(9, a * 0.22)).toFixed(1) + "deg");
    }, { passive: true });
  })();

  /* --- wiring ------------------------------------------------------------------------------------------ */
  onView($("hero"), paintHero);
  /* every drawing comes on in one pass of the hand when the walk reaches it (the hero's boy with the hero) */
  Array.prototype.forEach.call(document.querySelectorAll(".art:not(.boy)"), function (el) { onView(el, mark(el), null, 0.35); });
  Array.prototype.forEach.call(document.querySelectorAll(".stop"), function (el) { onView(el, mark(el), null, 0.3); });

  /* the sprayed colour is read off the theme, so a theme change repaints what the can drew */
  if (window.matchMedia) {
    var scheme = window.matchMedia("(prefers-color-scheme: dark)");
    if (scheme.addEventListener) scheme.addEventListener("change", paintHero); else if (scheme.addListener) scheme.addListener(paintHero);
  }
})();
