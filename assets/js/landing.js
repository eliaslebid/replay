/* ==========================================================================
   SMC Replay — the landing's motion.

   Everything that moves is drawn here: the mark sprayed on the hero wall, the
   stamped figures, the R ladder, the buffed chart, the line through the four
   steps, the poster replaying a real session, the pour and the torch. The
   photographs under the loud blocks are still plates; nothing here waits for
   one to load.

   prefers-reduced-motion gets every block in its finished state at once.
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

  /* --- 02 numbers count up as they are stamped ------------------------------------------------ */
  function countUp() {
    $("stats").classList.add("in");
    if (RM) return;
    Array.prototype.forEach.call(document.querySelectorAll("#stats b[data-n]"), function (b, i) {
      var to = parseFloat(b.getAttribute("data-n")), suf = b.getAttribute("data-s") || "", dec = String(to).indexOf(".") >= 0 ? 1 : 0, t0 = null;
      (function step(ts) {
        if (t0 == null) t0 = ts + i * 90;
        var p = Math.min(1, Math.max(0, (ts - t0) / 900)), e = 1 - Math.pow(1 - p, 3);
        b.textContent = (to * e).toFixed(dec) + suf;
        if (p < 1) requestAnimationFrame(step);
      })(performance.now());
    });
  }

  /* --- 03 the R ladder: each trade a step from the running total ---------------------------------- */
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

  /* --- 04 a finished chart for the roller to paint out ---------------------------------------------- */
  (function () {
    var s = 21, v = 62, pts = [];
    function rnd() { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }
    for (var x = 0; x <= 1000; x += 8) { v += (rnd() - 0.5) * 16 + (x < 300 ? 0.5 : x < 440 ? -1.6 : x < 700 ? -0.6 : 1.4) * -1 * (x < 440 ? -1 : 1) * 0.5; v = Math.max(12, Math.min(108, v)); pts.push(x + "," + v.toFixed(1)); }
    $("buffLine").setAttribute("points", pts.join(" "));
  })();

  /* --- 06 one sprayed line through the four steps ------------------------------------------------------ */
  var stepsCan = null;
  function paintSteps() {
    var wrap = $("stepsWrap"), W = wrap.clientWidth, tq = css("--turq");
    wrap.classList.remove("in"); void wrap.offsetWidth; wrap.classList.add("in");
    if (W < 500 || getComputedStyle($("stepsCan")).display === "none") return;
    stepsCan = Sprayer($("stepsCan"), W, 70);
    stepsCan.clear().wait(10).stroke([[6, 22], [W - 8, 22]], 3.6, tq, 9).drip(W * 0.31, 24, 26, 3.4, tq).drip(W * 0.58, 24, 14, 3, tq).drip(W * 0.86, 24, 34, 3.6, tq).run();
  }

  /* --- 06 the poster: EURUSD M5, 10 March 2025, 07:10–10:55 UTC, replayed bar by bar ----------------------
     Real bars from the Dukascopy feed: [open, high, low, close] in points from 1.08351.
     The session sells off to a low, bounces, makes a lower low, then breaks back up through the bounce. */
  var BARS = [[-2,28,-9,17],[18,30,-12,2],[3,3,-54,-47],[-49,-5,-52,-17],[-16,27,-46,-2],[-1,1,-42,-20],[-20,28,-28,28],[30,38,-130,-130],[-129,-113,-169,-125],[-124,-111,-244,-127],[-124,-110,-169,-125],[-125,-120,-182,-162],[-162,-160,-264,-244],[-239,-182,-251,-187],[-188,-178,-234,-220],[-221,-155,-221,-167],[-167,-135,-169,-142],[-141,-136,-194,-158],[-158,-131,-203,-175],[-175,-162,-209,-203],[-204,-172,-300,-280],[-278,-239,-298,-252],[-252,-191,-266,-204],[-204,-187,-255,-254],[-254,-188,-260,-188],[-187,-58,-189,-73],[-74,71,-79,50],[50,112,46,50],[49,102,44,76],[75,129,43,106],[105,105,52,68],[70,209,58,199],[197,215,160,176],[177,210,130,159],[166,239,153,193],[195,256,190,229],[229,249,170,247],[247,257,189,199],[198,289,182,289],[288,393,279,317],[317,354,281,300],[298,312,257,302],[303,304,233,243],[246,292,232,235],[235,283,215,277],[278,284,242,258]];
  var hi = Math.max.apply(null, BARS.map(function (b) { return b[1]; })), lo = Math.min.apply(null, BARS.map(function (b) { return b[2]; }));
  var CW = 540, CH = 250, STEP = 11.2;
  function X(n) { return 12 + n * STEP; }
  function Y(v) { return 18 + (hi - v) / (hi - lo) * (CH - 36); }
  function arg(from, to, col, sign) { var best = from; for (var n = from; n < to; n++) if (sign * BARS[n][col] > sign * BARS[best][col]) best = n; return best; }
  var L1 = arg(0, 13, 2, -1), HM = arg(L1, 20, 1, 1), L2 = arg(HM, 28, 2, -1);
  var PIV = [[0, BARS[0][0]], [L1, BARS[L1][2]], [HM, BARS[HM][1]], [L2, BARS[L2][2]]];
  function line(pts) { return pts.map(function (q, k) { return (k ? "L" : "M") + X(q[0]).toFixed(1) + " " + Y(q[1]).toFixed(1); }).join(""); }
  function draw(shown) {
    var s = ['<svg viewBox="0 0 ' + CW + " " + CH + '" role="img" aria-label="EURUSD five-minute candles revealed one at a time: a low, a lower low, then the break upward">'];
    var now = [shown - 1, BARS[shown - 1][3]], fall = PIV.filter(function (q) { return q[0] < shown - 1; });
    if (shown - 1 > L2) {
      s.push('<path class="c-fall" d="' + line(fall) + '"/><path class="c-rise" d="' + line([PIV[3], now]) + '"/>');
      s.push('<text class="c-tag" text-anchor="middle" x="' + X(L2) + '" y="' + (Y(BARS[L2][2]) + 14).toFixed(1) + '">LOSS</text>');
      if (now[1] > BARS[HM][1]) {   // above the last few bars' highs, so the word never sits on a candle
        var roof = now[1]; for (var q = Math.max(0, shown - 7); q < shown; q++) roof = Math.max(roof, BARS[q][1]);
        s.push('<text class="c-tag" text-anchor="end" x="' + (X(now[0]) + 3) + '" y="' + Math.max(10, Y(roof) - 7).toFixed(1) + '">WIN</text>');
      }
    } else s.push('<path class="c-fall" d="' + line(fall.concat([now])) + '"/>');
    for (var n = 0; n < shown; n++) {
      var b = BARS[n], up = b[3] >= b[0], top = Y(Math.max(b[0], b[3])), h = Math.max(1.5, Y(Math.min(b[0], b[3])) - top);
      s.push('<line class="c-wick" x1="' + X(n) + '" x2="' + X(n) + '" y1="' + Y(b[1]).toFixed(1) + '" y2="' + Y(b[2]).toFixed(1) + '"/>');
      s.push('<rect class="' + (up ? "c-up" : "c-dn") + '" x="' + (X(n) - 3.4).toFixed(1) + '" y="' + top.toFixed(1) + '" width="6.8" height="' + h.toFixed(1) + '"/>');
    }
    s.push('<line class="c-now" x1="' + X(shown) + '" x2="' + X(shown) + '" y1="0" y2="' + CH + '"/><circle class="c-next" cx="' + X(shown) + '" cy="' + Y(now[1]).toFixed(1) + '" r="5"/></svg>');
    $("demo").innerHTML = s.join("");
    $("count").textContent = shown + " / " + BARS.length;
  }
  var shown = 40, playing = false;
  draw(shown);
  if (!RM) setInterval(function () {
    if (!playing) return;
    shown = shown >= BARS.length - 1 ? 12 : shown + 1; draw(shown);
    var key = $("keyN"); key.classList.add("hit"); setTimeout(function () { key.classList.remove("hit"); }, 140);
  }, 700);

  /* --- 07 the pour leaves drips; so does the night wall above the footer ------------------------------- */
  (function () {
    var s = 5, out = "", out2 = "", k;
    function r() { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }
    for (k = 0; k < 11; k++) out += '<i style="left:' + (3 + k * 9 + r() * 5).toFixed(1) + "%;--w:" + (5 + r() * 7).toFixed(0) + "px;--h:" + (18 + r() * r() * 110).toFixed(0) + "px;--d:" + (r() * 0.9).toFixed(2) + 's"></i>';
    $("drips").innerHTML = out;
    for (k = 0; k < 7; k++) out2 += '<i style="left:' + (6 + k * 14 + r() * 6).toFixed(1) + "%;--w:" + (5 + r() * 6).toFixed(0) + "px;--h:" + (10 + r() * r() * 46).toFixed(0) + 'px"></i>';
    $("footTop").innerHTML = out2;
  })();

  /* --- 09 the wall the torch finds ------------------------------------------------------------------- */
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
    if (window.matchMedia) {   // a narrow screen shows the end of the wall that carries the mark
      var narrow = window.matchMedia("(max-width: 700px)"), frame = function () { $("torchSvg").setAttribute("preserveAspectRatio", narrow.matches ? "xMaxYMid slice" : "xMidYMid slice"); };
      frame(); if (narrow.addEventListener) narrow.addEventListener("change", frame);
    }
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

  /* --- 05 the blind camera turns toward the pointer, a few degrees either way ---------------------------- */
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
  /* every drawing comes on in one pass of the hand when it is scrolled to (the hero's boy with the hero) */
  Array.prototype.forEach.call(document.querySelectorAll(".art:not(.boy)"), function (el) { onView(el, mark(el), null, 0.35); });
  onView($("stats"), countUp, null, 0.6);
  onView($("idea"), mark($("idea")), null, 0.25);
  onView($("buff"), mark($("buff")), null, 0.4);
  onView($("three"), mark($("three")));
  Array.prototype.forEach.call(document.querySelectorAll("#feat > div"), function (d, n) { d.style.setProperty("--i", n % 2); onView(d, mark(d), null, 0.6); });
  onView($("stepsWrap"), paintSteps, null, 0.5);
  onView($("demo"), function () { playing = true; }, function () { playing = false; }, 0.4);
  onView($("method"), mark($("method")), null, 0.2);

  /* the sprayed colour is read off the theme, so a theme change repaints what the cans drew */
  if (window.matchMedia) {
    var scheme = window.matchMedia("(prefers-color-scheme: dark)"), repaint = function () { paintHero(); if (stepsCan) paintSteps(); };
    if (scheme.addEventListener) scheme.addEventListener("change", repaint); else if (scheme.addListener) scheme.addListener(repaint);
  }
})();
