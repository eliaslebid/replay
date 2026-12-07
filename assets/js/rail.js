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
    return '<svg viewBox="0 0 28 28" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  }
  /* An anchor point: a ring whose inside is the bar behind it. */
  function ring(x, y) { return '<circle cx="' + x + '" cy="' + y + '" r="2.2" fill="var(--ink-2)"/>'; }
  var SHADE = ' fill="currentColor" fill-opacity=".22" stroke="none"';
  /* The tools that have a picture of their own; every other tool shows its group's. */
  var TOOL_ICON = {
    segment: svg('<path d="M7.6 20.4L20.4 7.6"/>' + ring(6, 22) + ring(22, 6)),
    rayLine: svg('<path d="M7.6 20.4L23 5"/><path d="M17.5 5H23v5.5"/>' + ring(6, 22)),
    horizontalStraightLine: svg('<path d="M3 14h8.8M16.2 14H25"/>' + ring(14, 14)),
    verticalStraightLine: svg('<path d="M14 3v8.8M14 16.2V25"/>' + ring(14, 14)),
    rectBox: svg('<path d="M8.2 8h11.6M8.2 20h11.6M6 10.2v7.6M22 10.2v7.6"/>' + ring(6, 8) + ring(22, 8) + ring(6, 20) + ring(22, 20)),
    fvgBox: svg('<rect x="4" y="10" width="20" height="8"' + SHADE + '/><path d="M4 10h20M4 18h20"/>'),
    fibonacciLine: svg('<path d="M4 6h20M4 11.5h20M4 17h20M4 22.5h20" stroke-width="1.1"/><path d="M7.5 21L20.5 7.5" stroke-dasharray="2 2.4"/>'),
    textLabel: svg('<path d="M7 8V6.5h14V8M14 6.5v15M10.5 21.5h7"/>'),
    priceRange: svg('<path d="M8 5h12M8 23h12M14 6.5v15M10.5 10L14 6.5l3.5 3.5M10.5 18l3.5 3.5 3.5-3.5"/>'),
    dateRange: svg('<path d="M5 8v12M23 8v12M6.5 14h15M10 10.5L6.5 14l3.5 3.5M18 10.5l3.5 3.5-3.5 3.5"/>'),
    datePriceRange: svg('<rect x="5" y="5" width="18" height="18" stroke-dasharray="2 2.4" stroke-width="1.1"/><path d="M8 20L20 8M14.5 8H20v5.5"/>'),
    longPosition: svg('<rect x="5" y="5" width="18" height="9"' + SHADE + '/><rect x="5" y="5" width="18" height="18"/><path d="M5 14h18M14 11.5V7.2M11.8 9.2L14 7l2.2 2.2"/>'),
    shortPosition: svg('<rect x="5" y="14" width="18" height="9"' + SHADE + '/><rect x="5" y="5" width="18" height="18"/><path d="M5 14h18M14 16.5v4.3M11.8 18.8L14 21l2.2-2.2"/>'),
    "parallel-channel": svg('<path d="M5 17L19 5M9 23l14-12"/>' + ring(5, 17) + ring(19, 5) + ring(9, 23)),
    "xabcd-pattern": svg('<path d="M4.5 20l5-10.5 5 7.5 4.5-10 4.5 6.5"/>' + ring(4.5, 20) + ring(9.5, 9.5) + ring(14.5, 17) + ring(19, 7) + ring(23.5, 13.5)),
    brush: svg('<path d="M6 22c2.2-.6 3.2-2.4 3.2-4.6l9-9a2.2 2.2 0 013.2 3.2l-9 9c-2.2 0-4.2.6-6.4 1.4z"/><path d="M16.4 10.2l3.2 3.2"/>'),
  };
  /* A group's picture. */
  var ICON = {
    lines: TOOL_ICON.segment, fib: TOOL_ICON.fibonacciLine, shapes: TOOL_ICON.rectBox, text: TOOL_ICON.textLabel,
    patterns: TOOL_ICON["xabcd-pattern"],
    measure: svg('<path d="M5 19L19 5l4 4L9 23z"/><path d="M9 15l2 2M12 12l2 2M15 9l2 2"/>'),
    position: TOOL_ICON.longPosition,
  };
  function face(name) { return TOOL_ICON[name] || ICON[Tools.group(name)] || ""; }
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
            '" title="' + esc(g.label) + '" aria-label="' + esc(g.label) + '"></button>') + "</div>";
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
          (TOOL_ICON[n] ? ">" + TOOL_ICON[n] : ' class="word">' + esc(label)) + "</button>";
      }).join("");
      favbar.hidden = !list.length;
      if (opts.onFavs) opts.onFavs(list.length);
    }
    function drawFly() {
      if (!open) { fly.hidden = true; fly.innerHTML = ""; return; }
      var g = Tools.GROUPS.filter(function (x) { return x.id === open; })[0], fav = favs();
      fly.innerHTML = g.sections.map(function (s) {
        return '<h4 class="mh">' + esc(s[0]) + "</h4>" + s[1].map(function (n) {
          var label = Tools.label(n), on = fav.indexOf(n) >= 0;
          return '<div class="frow"><button role="menuitem" data-pick="' + esc(n) + '"' + (held[g.id] === n ? ' aria-current="true"' : "") + ">" +
            '<span class="fface">' + face(n) + "</span>" + esc(label) + "</button>" +
            '<button data-star="' + esc(n) + '" aria-pressed="' + on + '" title="' + (on ? "Remove from favourites" : "Add to favourites") +
            '" aria-label="' + (on ? "Remove " : "Add ") + esc(label) + (on ? " from favourites" : " to favourites") + '">' + root.Icons.svg("star") + "</button></div>";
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

  /* face(name): a tool's picture (its own, else its group's; "" for an unknown name). Static markup only. */
  root.ReplayRail = { mount: mount, face: face };
})(this);
