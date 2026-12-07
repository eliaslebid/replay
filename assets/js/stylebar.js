/* ==========================================================================
   SMC Replay — the toolbar of the selected drawing: line colour, fill colour,
   width, line style, lock, remove. It only reports what was asked; app.js
   turns each change into an undoable command.
   ========================================================================== */
(function (root) {
  "use strict";
  var PALETTE = ["#e8eaef", "#98a0ad", "#6b7483", "#14171c", "#e0687a", "#f23645", "#ff9800", "#d9a441",
    "#f2c46b", "#4cc286", "#089981", "#00bcd4", "#508cdc", "#2962ff", "#673ab7", "#e91e63"];
  var WIDTHS = [1, 2, 3, 4], LINES = ["solid", "dashed", "dotted"];

  /* opts: { onStyle(patch), onLock(), onRemove() } */
  function mount(opts) {
    var el = document.createElement("div"), shown = null, pal = null, now = {};
    el.className = "drawbar";
    el.setAttribute("role", "toolbar");
    el.setAttribute("aria-label", "Selected drawing");
    el.hidden = true;

    function closePalette() {
      if (pal) { pal.remove(); pal = null; }
      Array.prototype.forEach.call(el.querySelectorAll("button[data-pal]"), function (b) { b.setAttribute("aria-expanded", "false"); });
    }
    function openPalette(btn) {
      var field = btn.dataset.pal;
      closePalette();
      btn.setAttribute("aria-expanded", "true");
      pal = document.createElement("div");
      pal.className = "dpal";
      pal.setAttribute("role", "menu");
      pal.style.left = btn.offsetLeft + "px";
      PALETTE.forEach(function (c) {
        var b = document.createElement("button");
        b.setAttribute("role", "menuitem");
        b.setAttribute("aria-label", c);
        b.className = "ui-sw" + (String(now[field] || "").toLowerCase() === c ? " is-on" : "");   // the kit's swatch; the colour in use marked
        b.dataset.c = c;
        b.style.background = c;
        pal.appendChild(b);
      });
      pal.onclick = function (e) {
        var c = e.target.dataset && e.target.dataset.c, patch = {};
        if (!c) return;
        patch[field] = c;
        closePalette();
        opts.onStyle(patch);
      };
      el.appendChild(pal);
    }
    function swatch(field, title, color) {
      var b = document.createElement("button"), sw = document.createElement("span");
      b.dataset.pal = field;
      b.title = title;
      b.setAttribute("aria-label", title);
      b.setAttribute("aria-haspopup", "menu");
      sw.className = "sw" + (field === "backgroundColor" ? " fill" : "");
      sw.style.background = color;
      b.appendChild(sw);
      return b;
    }
    function select(field, title, values, value, text) {
      var s = document.createElement("select");
      s.dataset.set = field;
      s.title = title;
      s.setAttribute("aria-label", title);
      values.forEach(function (v) {
        var o = document.createElement("option");
        o.value = String(v);
        o.textContent = text(v);
        if (v === value) o.selected = true;
        s.appendChild(o);
      });
      return s;
    }
    function sep() { var i = document.createElement("i"); i.className = "dsep"; i.setAttribute("aria-hidden", "true"); return i; }
    function button(act, title, icon, pressed) {
      var b = document.createElement("button");
      b.dataset.act = act;
      b.title = title;
      b.setAttribute("aria-label", title);
      if (pressed != null) b.setAttribute("aria-pressed", String(pressed));
      b.innerHTML = root.Icons ? root.Icons.svg(icon) : "";
      return b;
    }

    el.addEventListener("click", function (e) {
      var p = e.target.closest("button[data-pal]"), a = e.target.closest("button[data-act]");
      if (p) { if (pal && pal.dataset.field === p.dataset.pal) closePalette(); else { openPalette(p); pal.dataset.field = p.dataset.pal; } }
      else if (a && a.dataset.act === "lock") opts.onLock();
      else if (a && a.dataset.act === "remove") opts.onRemove();
    });
    el.addEventListener("change", function (e) {
      var f = e.target.dataset && e.target.dataset.set, patch = {};
      if (!f) return;
      patch[f] = f === "width" ? +e.target.value : e.target.value;
      opts.onStyle(patch);
    });
    document.addEventListener("pointerdown", function (e) { if (pal && !el.contains(e.target)) closePalette(); });

    /* Under the chart's legend line, and clear of the quick order, which sits over the first
       chart's top-left: beside it when the row has room, under it when not. */
    function place(host) {
      var lg = host.querySelector(".chartlegend"), qt = document.getElementById("quicktrade"), h, q, b, left;
      el.style.top = (lg && lg.offsetHeight ? lg.offsetTop + lg.offsetHeight + 6 : 8) + "px";
      el.style.left = "";
      el.style.transform = "";
      if (!qt || !qt.offsetWidth) return;
      h = host.getBoundingClientRect(); q = qt.getBoundingClientRect(); b = el.getBoundingClientRect();
      if (!(b.left < q.right && q.left < b.right && b.top < q.bottom && q.top < b.bottom)) return;
      left = q.right - h.left + 8;
      if (left + b.width <= h.width - 8) { el.style.left = left + "px"; el.style.transform = "none"; }
      else el.style.top = (q.bottom - h.top + 6) + "px";
    }
    window.addEventListener("resize", function () { if (!el.hidden && el.parentNode) place(el.parentNode); });

    function fill(info) {
      closePalette();
      el.textContent = "";
      now = { color: info.color, backgroundColor: info.fill };
      var name = document.createElement("span");
      name.className = "dname";
      name.textContent = info.label;
      el.appendChild(name);
      el.appendChild(sep());
      var parts = [swatch("color", "Line colour", info.color)];
      if (info.fill != null) parts.push(swatch("backgroundColor", "Fill colour", info.fill));
      parts.push(select("width", "Line width", WIDTHS, info.width, function (v) { return v + " px"; }));
      parts.push(select("lineStyle", "Line style", LINES, info.lineStyle, function (v) { return v; }));
      parts.forEach(function (c) { c.disabled = !!info.lock; el.appendChild(c); });
      el.appendChild(sep());
      el.appendChild(button("lock", info.lock ? "Unlock" : "Lock", info.lock ? "lock" : "unlock", !!info.lock));
      el.appendChild(button("remove", "Remove", "trash", null)).disabled = !!info.lock;
    }

    return {
      el: el,
      /* info: { id, label, color, width, lineStyle, fill (null: the tool has none), lock }; host: the chart element it sits on. */
      show: function (host, info) {
        var key = JSON.stringify(info);
        if (el.parentNode !== host) host.appendChild(el);
        el.hidden = false;
        if (key !== shown) { shown = key; fill(info); }
        place(host);
      },
      hide: function () { closePalette(); el.hidden = true; shown = null; },
      /* Placed again where it is: the page calls it when the chart's top changes under it (the
         favourites strip, the layout). */
      place: function () { if (!el.hidden && el.parentNode) place(el.parentNode); },
      visible: function () { return !el.hidden; },
    };
  }

  root.ReplayStyleBar = { mount: mount };
})(this);
