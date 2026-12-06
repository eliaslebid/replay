/* ==========================================================================
   SMC Replay — the tool rail.

   One button per group of tools (tools.js), holding the group's tool in hand;
   a flyout lists the rest. A favourites strip sits over the chart. The rail
   decides nothing about drawing: it tells app.js which tool was asked for
   (`onArm`) and is told which one is armed (`setArmed`).
   ========================================================================== */
(function (root) {
  "use strict";
  var Tools = root.ReplayTools;
  var FAV_KEY = "smcreplay.favtools", HELD_KEY = "smcreplay.railtools";

  function svg(body) {
    return '<svg viewBox="0 0 28 28" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }
  function dot(x, y) { return '<circle cx="' + x + '" cy="' + y + '" r="1.9" fill="currentColor" stroke="none"/>'; }
  /* A group's picture, used for every tool that has no glyph of its own. */
  var ICON = {
    lines: svg('<path d="M7.5 20.5l13-13"/>' + dot(6, 22) + dot(22, 6)),
    fib: svg('<path d="M5 7h18M5 12h18M5 17h18M5 22h18" stroke-width="1"/><path d="M8 21l12-13"/>'),
    shapes: svg('<rect x="6" y="8" width="16" height="12"/>' + dot(6, 8) + dot(22, 20)),
    text: svg('<path d="M8 8h12M14 8v13M11 21h6"/>'),
    patterns: svg('<path d="M5 20l5-10 5 7 4-10 4 6"/>' + dot(5, 20) + dot(10, 10) + dot(15, 17) + dot(19, 7) + dot(23, 13)),
    measure: svg('<path d="M5 19L19 5l4 4L9 23z"/><path d="M9 15l2 2M12 12l2 2M15 9l2 2"/>'),
    position: svg('<rect x="6" y="6" width="16" height="7" fill="currentColor" fill-opacity=".25"/><rect x="6" y="13" width="16" height="9"/><path d="M4 13h20"/>'),
  };
  /* The glyphs the thirteen original tools have always had. */
  var GLYPH = { segment: "╱", rayLine: "↗", horizontalStraightLine: "―", verticalStraightLine: "│", rectBox: "□", fvgBox: "▭",
    fibonacciLine: "𝑓", textLabel: "T", priceRange: "↕", dateRange: "↔", datePriceRange: "⤡", longPosition: "⬈", shortPosition: "⬊" };
  function face(name) { return GLYPH[name] || ICON[Tools.group(name)] || ""; }
  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }

  /* opts: { rail, groups, flyout, favbar (elements), storage, onArm(name | null), onFavs(count) } */
  function mount(opts) {
    var rail = opts.rail, box = opts.groups, fly = opts.flyout, favbar = opts.favbar, storage = opts.storage;
    var cursor = rail.querySelector('button[data-tool="cursor"]');
    var held = {}, armed = null, open = null;

    function read(key, fallback) { try { return JSON.parse(storage.getItem(key)) || fallback; } catch (e) { return fallback; } }
    function write(key, v) { try { storage.setItem(key, JSON.stringify(v)); } catch (e) { /* private mode: this visit only */ } }
    function favs() { return read(FAV_KEY, []).filter(function (n) { return Tools.known(n); }); }

    var saved = read(HELD_KEY, {});
    Tools.GROUPS.forEach(function (g) {
      var want = saved && saved[g.id];
      held[g.id] = Tools.known(want) && Tools.group(want) === g.id ? want : g.sections[0][1][0];
    });

    function drawGroups() {
      var fav = favs();
      // The buttons are rebuilt: keep the keyboard focus on the one that had it.
      var at = document.activeElement, row = at && box.contains(at) ? at.closest(".rgroup") : null;
      var focus = row ? '.rgroup[data-group="' + row.dataset.group + '"] ' + (at.classList.contains("rmore") ? ".rmore" : "button[data-tool]") : null;
      box.innerHTML = Tools.GROUPS.map(function (g) {
        var n = held[g.id], label = Tools.label(n), solo = g.sections.length === 1 && g.sections[0][1].length === 1;
        return '<div class="rgroup" data-group="' + g.id + '">' +
          '<button data-tool="' + esc(n) + '" aria-pressed="' + (armed === n) + '" class="' + (fav.indexOf(n) >= 0 ? "fav" : "") +
          '" title="' + esc(label) + '" aria-label="' + esc(label) + '">' + face(n) + "</button>" +
          (solo ? "" : '<button class="rmore" data-flyout="' + g.id + '" aria-haspopup="menu" aria-expanded="' + (open === g.id) +
            '" title="' + esc(g.label) + '" aria-label="' + esc(g.label) + '">▸</button>') + "</div>";
      }).join("");
      cursor.setAttribute("aria-pressed", String(armed == null));
      var again = focus ? box.querySelector(focus) : null;
      if (again) again.focus();
    }
    function drawFavs() {
      var list = favs();
      favbar.innerHTML = list.map(function (n) {
        var label = Tools.label(n);
        return '<button data-fav="' + esc(n) + '" title="' + esc(label) + '" aria-label="' + esc(label) + '"' +
          (GLYPH[n] ? ">" + GLYPH[n] : ' class="word">' + esc(label)) + "</button>";
      }).join("");
      favbar.hidden = !list.length;
      if (opts.onFavs) opts.onFavs(list.length);
    }
    function drawFly() {
      if (!open) { fly.hidden = true; fly.innerHTML = ""; return; }
      var g = Tools.GROUPS.filter(function (x) { return x.id === open; })[0], fav = favs();
      fly.innerHTML = g.sections.map(function (s) {
        return "<h4>" + esc(s[0]) + "</h4>" + s[1].map(function (n) {
          var label = Tools.label(n), on = fav.indexOf(n) >= 0;
          return '<div class="frow"><button role="menuitem" data-pick="' + esc(n) + '"' + (held[g.id] === n ? ' aria-current="true"' : "") + ">" +
            '<span class="fface">' + face(n) + "</span>" + esc(label) + "</button>" +
            '<button data-star="' + esc(n) + '" aria-pressed="' + on + '" title="' + (on ? "Remove from favourites" : "Add to favourites") +
            '" aria-label="' + (on ? "Remove " : "Add ") + esc(label) + (on ? " from favourites" : " to favourites") + '">' + (on ? "★" : "☆") + "</button></div>";
        }).join("");
      }).join("");
      fly.hidden = false;
      // Beside its group on the rail; under the rail when the rail lies along the top.
      var wrap = fly.offsetParent || document.body, w = wrap.getBoundingClientRect();
      var anchor = box.querySelector('.rgroup[data-group="' + open + '"]').getBoundingClientRect(), r = rail.getBoundingClientRect();
      var across = r.width > r.height;
      var left = across ? anchor.left - w.left : r.right - w.left + 4;
      var top = across ? r.bottom - w.top + 4 : anchor.top - w.top;
      fly.style.maxHeight = Math.max(160, w.height - 16) + "px";
      fly.style.left = Math.max(4, Math.min(left, w.width - fly.offsetWidth - 4)) + "px";
      fly.style.top = Math.max(4, Math.min(top, w.height - fly.offsetHeight - 4)) + "px";
    }
    function setOpen(id) { open = id; drawGroups(); drawFly(); }
    function hold(name) {
      var g = Tools.group(name);
      if (!g || held[g] === name) return;
      held[g] = name;
      write(HELD_KEY, held);
    }
    function toggleFav(name) {
      var list = favs(), k = list.indexOf(name);
      if (k >= 0) list.splice(k, 1); else list.push(name);
      write(FAV_KEY, list);
      drawGroups(); drawFavs(); drawFly();
    }
    function ask(name) { hold(name); setOpen(null); opts.onArm(name); }

    rail.addEventListener("click", function (e) {
      var more = e.target.closest("button[data-flyout]"), tool = e.target.closest("button[data-tool]");
      if (more) setOpen(open === more.dataset.flyout ? null : more.dataset.flyout);
      else if (tool) { setOpen(null); opts.onArm(tool.dataset.tool === "cursor" ? null : tool.dataset.tool); }
    });
    rail.addEventListener("contextmenu", function (e) {
      var tool = e.target.closest("button[data-tool]");
      if (!tool || tool.dataset.tool === "cursor") return;
      e.preventDefault();
      toggleFav(tool.dataset.tool);
    });
    fly.addEventListener("click", function (e) {
      var star = e.target.closest("button[data-star]"), pick = e.target.closest("button[data-pick]");
      if (star) toggleFav(star.dataset.star);
      else if (pick) ask(pick.dataset.pick);
    });
    fly.addEventListener("contextmenu", function (e) {
      var pick = e.target.closest("button[data-pick]");
      if (!pick) return;
      e.preventDefault();
      toggleFav(pick.dataset.pick);
    });
    favbar.addEventListener("click", function (e) {
      var b = e.target.closest("button[data-fav]");
      if (b) ask(b.dataset.fav);
    });
    document.addEventListener("pointerdown", function (e) {
      if (open && !fly.contains(e.target) && !(e.target.closest && e.target.closest("button[data-flyout]"))) setOpen(null);
    });
    document.addEventListener("keydown", function (e) { if (e.key === "Escape" && open) setOpen(null); });

    drawGroups();
    drawFavs();
    return {
      /* The tool now in hand (null for the cursor). Its group shows it. */
      setArmed: function (name) {
        armed = Tools.known(name) ? name : null;
        if (armed) hold(armed);
        drawGroups();
      },
      armed: function () { return armed; },
      close: function () { if (open) setOpen(null); },
    };
  }

  root.ReplayRail = { mount: mount };
})(this);
