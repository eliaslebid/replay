/* ==========================================================================
   SMC Replay — the indicator legend in the top-left corner of a chart pane,
   after TradingView's: one row per indicator on the chart (its name, its values
   at the candle under the crosshair, and on hover or focus the eye, settings,
   bin and "more" buttons), and a chevron that folds the list to a count.

   rows(prefs)                     the session's prefs → [{ id, name, kind, hidden, preset }]
   values(id, specs, time, digits) a row's values at the candle `time`, from the specs drawn
   create(host, on)                one pane's legend, in `host`; `on` holds the callbacks
     { eye(id), settings(id), remove(id), more(id, button, open), collapse() }
     → { setRows(rows), setValues(id, vals), setCollapsed(bool), setTop(px | null), state() }
   The legend lives in the pane's element and goes with it.
   The DOM only: app.js decides what each action does.
   ========================================================================== */
(function (root) {
  "use strict";
  var TV = typeof module !== "undefined" && module.exports ? require("./tvschema.js") : root.ReplayTvSchema;

  /* The app's own indicators in the Indicators menu's order. Sub-options are settings, not rows. */
  var APP = [["asia", "Asia range"], ["pdhl", "Prior day high / low"], ["midnight", "Midnight open"],
    ["fvg", "Fair value gaps"], ["structure", "Swings, BOS and MSS"], ["terms", "Term levels (ITH / LTH)"],
    ["ema", "EMA"], ["vwap", "VWAP"], ["smt", "SMT divergence (DXY)"]];

  /* One row per indicator that is on. */
  function rows(prefs) {
    var out = [];
    if (!prefs || !prefs.ind || !prefs.tv) return out;
    var ind = prefs.ind, hid = ind.hidden || {};
    APP.forEach(function (a) {
      var id = a[0];
      if (ind[id] !== true) return;
      out.push({ id: id, name: id === "ema" ? "EMA " + ind.emaLen : a[1], kind: "app", hidden: hid[id] === true, preset: false });
    });
    TV.LIST.forEach(function (x) {
      var p = prefs.tv[x.id];
      if (!p || p.on !== true) return;
      out.push({ id: x.id, name: x.name, kind: "tv", hidden: p.hidden === true,
        preset: Object.keys(TV.PRESET[x.id] || {}).length > 0 });
    });
    return out;
  }

  /* The values a row shows at the candle opening at `time`, printed with `digits` decimals:
     EMA and VWAP their line's value there; WICK.ED Fractals 1 or 0 for a down-fractal mark
     on that candle, then the same for an up-fractal, as TradingView prints them. Nothing
     for an indicator that is not a plot, or a candle the plot has no value at. */
  function values(id, specs, time, digits) {
    var i;
    if (id === "ema" || id === "vwap") {
      for (i = 0; i < specs.length; i++) {
        var s = specs[i];
        if (s.k !== "line" || s.id !== id) continue;
        for (var j = s.points.length - 1; j >= 0; j--) {
          if (s.points[j][0] === time) return [Number(s.points[j][1]).toFixed(digits)];
          if (s.points[j][0] < time) break;
        }
        return [];
      }
      return [];
    }
    if (id === "fractals") {
      var dn = 0, up = 0;
      for (i = 0; i < specs.length; i++) {
        if (specs[i].k !== "tvmark") continue;
        if (specs[i].id === "fractals:dn:" + time) dn = 1;
        else if (specs[i].id === "fractals:up:" + time) up = 1;
      }
      return [dn.toFixed(digits), up.toFixed(digits)];
    }
    return [];
  }

  /* --- the DOM ------------------------------------------------------------------- */
  /* The app's icon set (icons.js): eye, eyeoff, settings, trash, more, chev. */
  function icon(name) { return root.Icons.svg(name); }

  function button(cls, act, html) {
    var b = document.createElement("button");
    b.type = "button";
    b.className = cls;
    b.dataset.act = act;
    b.innerHTML = html;
    return b;
  }

  function create(host, on) {
    var el = document.createElement("div"), list = document.createElement("div");
    el.className = "indlegend";
    el.hidden = true;
    list.className = "ilrows";
    var toggle = button("iltoggle", "collapse", icon("chev") + '<span class="ilcount"></span>');
    el.appendChild(list);
    el.appendChild(toggle);
    host.appendChild(el);
    var byId = Object.create(null), collapsed = false, count = 0;

    function makeRow(id) {
      var r = document.createElement("div");
      r.className = "ilrow";
      r.dataset.id = id;
      r.innerHTML = '<span class="ilname"></span><span class="ilvals"></span><span class="ilacts"></span>';
      var acts = r.lastChild;
      acts.appendChild(button("ileye", "eye", icon("eye")));
      acts.appendChild(button("", "settings", icon("settings")));
      acts.appendChild(button("", "remove", icon("trash")));
      acts.appendChild(button("", "more", icon("more")));
      acts.lastChild.setAttribute("aria-haspopup", "menu");
      acts.lastChild.setAttribute("aria-expanded", "false");
      return r;
    }
    /* Update a row in place, so a button that has the focus keeps it. */
    function fill(r, row) {
      var sig = (row.hidden ? "1" : "0") + row.name;
      if (r.sig === sig) return;   // redrawn every step: touch the row only when it changed
      r.sig = sig;
      var b = r.querySelectorAll("button");
      r.querySelector(".ilname").textContent = row.name;
      r.classList.toggle("off", row.hidden);
      if (row.hidden) r.querySelector(".ilvals").textContent = "";
      b[0].innerHTML = icon(row.hidden ? "eyeoff" : "eye");
      b[0].setAttribute("aria-label", (row.hidden ? "Show " : "Hide ") + row.name);
      b[0].title = row.hidden ? "Show" : "Hide";
      b[1].setAttribute("aria-label", "Settings of " + row.name);
      b[1].title = "Settings";
      b[2].setAttribute("aria-label", "Remove " + row.name);
      b[2].title = "Remove";
      b[3].setAttribute("aria-label", "More actions for " + row.name);
      b[3].title = "More";
    }
    function chrome() {
      el.hidden = count === 0;
      el.classList.toggle("collapsed", collapsed);
      list.hidden = collapsed;
      toggle.setAttribute("aria-expanded", String(!collapsed));
      toggle.setAttribute("aria-label", collapsed ? "Show the indicator legend" : "Hide the indicator legend");
      toggle.title = collapsed ? "Show indicator legend" : "Hide indicator legend";
      toggle.lastChild.textContent = collapsed ? String(count) : "";
    }

    function setRows(rows) {
      var keep = Object.create(null);
      rows.forEach(function (row, i) {
        var r = byId[row.id] || (byId[row.id] = makeRow(row.id));
        keep[row.id] = true;
        fill(r, row);
        if (list.children[i] !== r) list.insertBefore(r, list.children[i] || null);
      });
      Object.keys(byId).forEach(function (id) {
        if (keep[id]) return;
        if (byId[id].parentNode) list.removeChild(byId[id]);
        delete byId[id];
      });
      count = rows.length;
      chrome();
    }
    function setValues(id, vals) {
      var r = byId[id];
      if (!r) return;
      var text = r.classList.contains("off") ? "" : vals.join(" ");
      var cell = r.querySelector(".ilvals");
      if (cell.textContent !== text) cell.textContent = text;
    }
    function setCollapsed(c) { collapsed = !!c; chrome(); }
    /* Where the legend starts, in px from the top of its host; null: where the stylesheet puts it.
       Either way it ends 6px short of the host's bottom (the rows are clipped, never the chevron). */
    function setTop(px) {
      el.style.top = px == null ? "" : px + "px";
      el.style.maxHeight = px == null ? "" : "calc(100% - " + (px + 6) + "px)";
    }

    el.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-act]");
      if (!b) return;
      if (b.dataset.act === "collapse") { on.collapse(); return; }
      var id = b.closest(".ilrow").dataset.id;
      if (b.dataset.act === "more") on.more(id, b);
      else on[b.dataset.act](id);
    });
    /* A right-click on a row opens its menu; nowhere on the legend is it the chart's order menu. */
    el.addEventListener("contextmenu", function (e) {
      e.preventDefault();
      e.stopPropagation();
      var r = e.target.closest(".ilrow");
      if (r) on.more(r.dataset.id, r.querySelector('button[data-act="more"]'), true);
    });
    el.addEventListener("dblclick", function (e) {
      var n = e.target.closest(".ilname");
      if (n) on.settings(n.parentNode.dataset.id);
    });

    return {
      setRows: setRows, setValues: setValues, setCollapsed: setCollapsed, setTop: setTop,
      /* The rows as shown: { id, name, hidden, values }. */
      state: function () {
        return Array.prototype.map.call(list.children, function (r) {
          var t = r.querySelector(".ilvals").textContent;
          return { id: r.dataset.id, name: r.querySelector(".ilname").textContent, hidden: r.classList.contains("off"),
            values: t ? t.split(" ") : [] };
        });
      },
    };
  }

  var api = { rows: rows, values: values, create: create };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayIndLegend = api;
})(this);
