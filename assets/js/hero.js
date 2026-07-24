/* ==========================================================================
   SMC Replay — hero chart.

   Replays a real EURUSD session (10 March 2025, 06:00–16:00 UTC) bar by bar,
   the same way the app does. Prices are stored as pip offsets from BASE to
   keep the payload small; killzone shading uses the same tags the app ships.
   Honours prefers-reduced-motion by drawing the finished session instead.
   ========================================================================== */

(function () {
  "use strict";

  var BASE = 1.08351;
  // [barIndex, open, high, low, close, session] — prices in points from BASE
  var RAW = [[0,0,16,-8,0,1],[1,-1,40,-1,39,1],[2,38,59,34,46,1],[3,45,95,43,72,1],[4,72,88,39,40,1],[5,39,83,38,72,1],[6,71,82,54,57,1],[7,57,91,56,63,1],[8,61,68,21,54,1],[9,56,65,10,22,1],[10,20,30,-8,21,1],[11,21,33,-9,16,1],[12,23,67,-21,54,1],[13,53,87,-1,-1,1],[14,-2,28,-9,17,1],[15,18,30,-12,2,1],[16,3,3,-54,-47,1],[17,-49,-5,-52,-17,1],[18,-16,27,-46,-2,1],[19,-1,1,-42,-20,1],[20,-20,28,-28,28,1],[21,30,38,-130,-130,1],[22,-129,-113,-169,-125,1],[23,-124,-111,-244,-127,1],[24,-124,-110,-169,-125,1],[25,-125,-120,-182,-162,1],[26,-162,-160,-264,-244,1],[27,-239,-182,-251,-187,1],[28,-188,-178,-234,-220,1],[29,-221,-155,-221,-167,1],[30,-167,-135,-169,-142,1],[31,-141,-136,-194,-158,1],[32,-158,-131,-203,-175,1],[33,-175,-162,-209,-203,1],[34,-204,-172,-300,-280,1],[35,-278,-239,-298,-252,1],[36,-252,-191,-266,-204,0],[37,-204,-187,-255,-254,0],[38,-254,-188,-260,-188,0],[39,-187,-58,-189,-73,0],[40,-74,71,-79,50,0],[41,50,112,46,50,0],[42,49,102,44,76,0],[43,75,129,43,106,0],[44,105,105,52,68,0],[45,70,209,58,199,0],[46,197,215,160,176,0],[47,177,210,130,159,0],[48,166,239,153,193,0],[49,195,256,190,229,0],[50,229,249,170,247,0],[51,247,257,189,199,0],[52,198,289,182,289,0],[53,288,393,279,317,0],[54,317,354,281,300,0],[55,298,312,257,302,0],[56,303,304,233,243,0],[57,246,292,232,235,0],[58,235,283,215,277,0],[59,278,284,242,258,0],[60,258,292,-76,-49,2],[61,-51,140,-229,140,2],[62,138,147,63,69,2],[63,67,214,46,188,2],[64,187,199,165,193,2],[65,193,211,138,161,2],[66,161,163,129,148,2],[67,150,166,107,108,2],[68,109,174,96,150,2],[69,150,252,143,249,2],[70,251,254,196,208,2],[71,207,222,151,154,2],[72,154,195,111,121,2],[73,121,192,121,162,2],[74,161,163,99,139,2],[75,139,164,100,128,2],[76,127,177,118,147,2],[77,146,207,113,198,2],[78,199,248,178,229,2],[79,229,234,146,147,2],[80,148,200,135,188,2],[81,189,192,98,106,2],[82,105,143,104,108,2],[83,105,109,67,86,2],[84,87,92,35,48,2],[85,48,114,48,92,2],[86,92,156,91,115,2],[87,114,145,67,72,2],[88,73,115,55,111,2],[89,109,117,86,96,2],[90,95,106,55,67,2],[91,71,104,63,80,2],[92,82,104,47,63,2],[93,64,65,-11,17,2],[94,17,20,-19,-16,2],[95,-15,19,-15,-2,2],[96,-2,4,-38,-36,2],[97,-37,53,-37,37,2],[98,35,115,30,35,2],[99,35,64,0,27,2],[100,29,54,-16,54,2],[101,54,86,15,23,2],[102,23,41,-20,-9,2],[103,-9,19,-36,-1,2],[104,-2,80,-10,62,2],[105,63,90,28,61,2],[106,62,82,48,69,2],[107,70,103,70,99,2],[108,100,126,10,13,0],[109,12,27,-32,-31,0],[110,-28,-3,-41,-6,0],[111,-5,-5,-73,-32,0],[112,-32,10,-37,-16,0],[113,-18,54,-23,46,0],[114,46,56,-41,-41,0],[115,-40,-37,-83,-82,0],[116,-81,-54,-132,-114,0],[117,-115,-87,-145,-125,0],[118,-124,-37,-125,-39,0],[119,-37,26,-49,18,0]];

  var canvas = document.getElementById("heroChart");
  if (!canvas || !canvas.getContext) return;
  var ctx = canvas.getContext("2d");

  var bars = RAW.map(function (r) {
    return {
      i: r[0],
      open: BASE + r[1] / 100000,
      high: BASE + r[2] / 100000,
      low: BASE + r[3] / 100000,
      close: BASE + r[4] / 100000,
      session: r[5],
    };
  });

  var lo = Math.min.apply(null, bars.map(function (b) { return b.low; }));
  var hi = Math.max.apply(null, bars.map(function (b) { return b.high; }));
  var pad = (hi - lo) * 0.12;
  lo -= pad; hi += pad;

  var UP = "#4cc286", DOWN = "#e0687a", AMBER = "#d9a441";
  var shown = 0, timer = null, dpr = 1;

  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    var w = canvas.clientWidth || 640;
    var h = canvas.clientHeight || 340;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    draw();
  }

  function draw() {
    var w = canvas.clientWidth || 640;
    var h = canvas.clientHeight || 340;
    var padL = 8, padR = 62, padT = 14, padB = 20;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;
    var step = plotW / bars.length;
    var bw = Math.max(Math.min(step * 0.62, 9), 1.5);
    var y = function (p) { return padT + (hi - p) / (hi - lo) * plotH; };

    ctx.clearRect(0, 0, w, h);

    // killzone bands, drawn beneath everything
    var runStart = -1, runTag = 0;
    for (var s = 0; s <= bars.length; s++) {
      var tag = s < bars.length ? bars[s].session : 0;
      if (tag !== runTag) {
        if (runTag && runStart >= 0) {
          ctx.fillStyle = runTag === 2 ? "rgba(80,140,220,.10)" : "rgba(217,164,65,.09)";
          ctx.fillRect(padL + runStart * step, padT, (s - runStart) * step, plotH);
        }
        runTag = tag; runStart = s;
      }
    }

    // horizontal guides
    ctx.strokeStyle = "rgba(35,42,55,.85)";
    ctx.lineWidth = 1;
    for (var g = 0; g <= 4; g++) {
      var gy = Math.round(padT + (plotH / 4) * g) + 0.5;
      ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(padL + plotW, gy); ctx.stroke();
    }

    for (var i = 0; i < shown; i++) {
      var b = bars[i];
      var cx = padL + i * step + step / 2;
      var up = b.close >= b.open;
      ctx.strokeStyle = ctx.fillStyle = up ? UP : DOWN;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(Math.round(cx) + 0.5, y(b.high));
      ctx.lineTo(Math.round(cx) + 0.5, y(b.low));
      ctx.stroke();
      var top = y(Math.max(b.open, b.close));
      var bot = y(Math.min(b.open, b.close));
      ctx.fillRect(cx - bw / 2, top, bw, Math.max(bot - top, 1));
    }

    // last price marker
    if (shown > 0) {
      var last = bars[shown - 1];
      var ly = y(last.close);
      ctx.strokeStyle = "rgba(217,164,65,.45)";
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(padL, Math.round(ly) + 0.5);
      ctx.lineTo(padL + plotW, Math.round(ly) + 0.5); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = AMBER;
      var label = last.close.toFixed(5);
      ctx.font = "11px 'IBM Plex Mono', ui-monospace, monospace";
      var tw = ctx.measureText(label).width;
      ctx.fillRect(padL + plotW + 5, ly - 8, tw + 10, 16);
      ctx.fillStyle = "#14100a";
      ctx.fillText(label, padL + plotW + 10, ly + 3.5);
    }
  }

  function tick() {
    shown++;
    if (shown > bars.length) {
      clearInterval(timer); timer = null;
      setTimeout(function () { shown = 0; start(); }, 2600);
      return;
    }
    draw();
    var el = document.getElementById("heroCount");
    if (el) el.textContent = Math.min(shown, bars.length) + " / " + bars.length;
  }

  function start() {
    if (timer) clearInterval(timer);
    timer = setInterval(tick, 95);
  }

  var reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  window.addEventListener("resize", resize);
  resize();

  if (reduce) {
    shown = bars.length;
    draw();
    var el = document.getElementById("heroCount");
    if (el) el.textContent = bars.length + " / " + bars.length;
  } else {
    start();
  }
})();
