/* ==========================================================================
   SMC Replay — the control kit. It puts the app's own controls in place of the
   browser's: every <select>, date input and colour input stays in the page as
   the value holder, hidden, with a button and a popover beside it. Code and
   tests keep reading and writing the real element.

   The first half is pure (tested in node); dom() below it needs a document.
   ========================================================================== */
(function (root) {
  "use strict";

  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  var DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

  function pad(n) { return (n < 10 ? "0" : "") + n; }
  function isoDate(y, m, d) { return y + "-" + pad(m + 1) + "-" + pad(d); }
  function parseIso(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? "" : s));
    return m ? { y: +m[1], m: +m[2] - 1, d: +m[3] } : null;
  }
  /* Six weeks around a month, Monday first. */
  function monthGrid(y, m, min, max) {
    var lead = (new Date(Date.UTC(y, m, 1)).getUTCDay() + 6) % 7, out = [], i, t, iso;
    for (i = 0; i < 42; i++) {
      t = new Date(Date.UTC(y, m, 1 - lead + i));
      iso = isoDate(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
      out.push({ iso: iso, day: t.getUTCDate(), inMonth: t.getUTCMonth() === m, disabled: (!!min && iso < min) || (!!max && iso > max) });
    }
    return out;
  }
  function daysIn(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  /* Does the month hold at least one day inside [min, max]? An empty bound is no bound. */
  function monthInRange(y, m, min, max) {
    return !(max && isoDate(y, m, 1) > max) && !(min && isoDate(y, m, daysIn(y, m)) < min);
  }
  function clampIso(iso, min, max) {
    if (min && iso < min) return min;
    if (max && iso > max) return max;
    return iso;
  }
  /* The enabled day of a month nearest to iso (the enabled days of a month are one run), or "" when none is. */
  function nearestDay(y, m, iso, min, max) {
    var lo = clampIso(isoDate(y, m, 1), min, ""), hi = clampIso(isoDate(y, m, daysIn(y, m)), "", max);
    if (!monthInRange(y, m, min, max) || lo > hi) return "";
    return clampIso(iso, lo, hi);
  }
  function dateLabel(iso) {
    var p = parseIso(iso);
    if (!p) return "";
    return DAYS[(new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay() + 6) % 7] + " " + p.d + " " + MONTHS[p.m].slice(0, 3) + " " + p.y;
  }
  function hex(c) {
    var s = String(c == null ? "" : c).trim().toLowerCase(), m;
    if ((m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s))) return "#" + m[1] + m[1] + m[2] + m[2] + m[3] + m[3];
    if ((m = /^#?([0-9a-f]{6})$/.exec(s))) return "#" + m[1];
    if ((m = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})/.exec(s))) {
      if (+m[1] > 255 || +m[2] > 255 || +m[3] > 255) return null;
      return "#" + [m[1], m[2], m[3]].map(function (v) { var h = (+v).toString(16); return h.length < 2 ? "0" + h : h; }).join("");
    }
    return null;
  }
  function nextIndex(items, from, step) {
    var n = items.length, k, i;
    for (k = 1; k <= n; k++) {
      i = ((from + step * k) % n + n) % n;
      if (!items[i].disabled) return i;
    }
    return -1;
  }
  function typeAhead(items, from, prefix) {
    var n = items.length, p = String(prefix).toLowerCase(), k, i;
    if (!p) return -1;
    for (k = 1; k <= n; k++) {
      i = ((from + k) % n + n) % n;
      if (!items[i].disabled && String(items[i].label || "").toLowerCase().indexOf(p) === 0) return i;
    }
    return -1;
  }
  function place(anchor, w, h, vw, vh, gap) {
    var left = Math.min(Math.max(8, anchor.left), Math.max(8, vw - w - 8));
    var below = anchor.bottom + gap, above = anchor.top - gap - h;
    var up = below + h > vh - 8 && above >= 8;
    var top = up ? above : Math.max(8, Math.min(below, vh - h - 8));
    return { left: Math.round(left), top: Math.round(top), up: up };
  }
  function splitKey(title) {
    var s = String(title == null ? "" : title), m = /^(.*\S)\s+\(([^()]{1,8})\)$/.exec(s);
    return m ? { text: m[1], key: m[2] } : { text: s, key: "" };
  }

  /* The share of the way from `from` to `to` that `value` has gone, as a percent with one decimal,
     clamped to 0..100; 0 when the figures make no sense. */
  function share(value, from, to) {
    var span = to - from, v = (value - from) / span;
    if (!isFinite(v) || !(span !== 0)) return 0;
    return Math.round(Math.min(1, Math.max(0, v)) * 1000) / 10;
  }
  /* The prop rules' three bars, in percent: how much of the day's room and of the overall room
     equity has used, and how far balance has come towards the target (prop.js passes on balance).
     f = { start, dayRef, dailyFloor, maxFloor, target (null: none), equity, balance } */
  function propBars(f) {
    return {
      daily: share(f.equity, f.dayRef, f.dailyFloor),
      max: share(f.equity, f.start, f.maxFloor),
      target: f.target == null ? null : share(f.balance, f.start, f.target),
    };
  }

  var api = { MONTHS: MONTHS, DAYS: DAYS, monthGrid: monthGrid, dateLabel: dateLabel, parseIso: parseIso, isoDate: isoDate,
    monthInRange: monthInRange, clampIso: clampIso, nearestDay: nearestDay, hex: hex, nextIndex: nextIndex, typeAhead: typeAhead, place: place, splitKey: splitKey,
    propBars: propBars };

  if (root.document) dom(api);

  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.UI = api;

  /* ---- the DOM layer ------------------------------------------------------ */
  function dom(api) {
    var doc = root.document;
    var VALUE = Object.getOwnPropertyDescriptor(root.HTMLSelectElement.prototype, "value");
    var INDEX = Object.getOwnPropertyDescriptor(root.HTMLSelectElement.prototype, "selectedIndex");
    var open = null;   // the open popover: { el, anchor, onClose, parent } (parent: see popover())

    function el(tag, cls, text) {
      var e = doc.createElement(tag);
      if (cls) e.className = cls;
      if (text != null) e.textContent = text;
      return e;
    }
    function ic(name) {
      var s = el("span", "ui-ic");
      s.innerHTML = root.Icons ? root.Icons.svg(name) : "";
      return s;
    }
    function fire(node) {
      node.dispatchEvent(new Event("input", { bubbles: true }));
      node.dispatchEvent(new Event("change", { bubbles: true }));
    }
    /* A value assigned by code fires no event: shadow the property on this one element. */
    function shadow(node, prop, desc, after) {
      Object.defineProperty(node, prop, { configurable: true, enumerable: true,
        get: function () { return desc.get.call(node); },
        set: function (v) { desc.set.call(node, v); after(); } });
    }

    /* What every kit button shares: the native control leaves the accessibility tree and its labels
       point at the button; Space and Enter belong to the button, the page's own shortcuts stay out. */
    function claim(native, btn) {
      native.setAttribute("aria-hidden", "true");
      if (native.labels) Array.prototype.forEach.call(native.labels, function (l) {
        l.addEventListener("click", function (e) { e.preventDefault(); btn.focus(); });
      });
      btn.addEventListener("keydown", function (e) {
        if (e.key === " " || e.key === "Enter") e.stopPropagation();
      });
    }
    function nameOf(native) {
      return native.getAttribute("aria-label") || (native.labels && native.labels[0] ? native.labels[0].textContent.trim() : "");
    }

    /* ---- popover ---------------------------------------------------------- */
    function closePopover(refocus) {
      var p = open;
      if (!p) return;
      open = p.parent || null;   // a nested popover closes alone: its parent stays open
      if (p.home) {   // kept content goes back where it came from, hidden again
        p.content.hidden = true;
        if (p.home.parentNode) p.home.parentNode.replaceChild(p.content, p.home);
      }
      if (p.el.parentNode) p.el.parentNode.removeChild(p.el);
      p.anchor.setAttribute("aria-expanded", "false");
      if (!open) gone.disconnect();
      if (p.onClose) p.onClose();
      if (refocus && p.anchor.isConnected) p.anchor.focus();
    }
    /* A popover lives as long as its control: when an anchor leaves the page, its popover (and any
       nested in it) closes, so a pick can never reach a control that is gone. */
    var gone = new root.MutationObserver(function () {
      var p, cut = null;
      for (p = open; p; p = p.parent) if (!p.anchor.isConnected) cut = p;
      if (cut) while (open && open !== cut.parent) closePopover(false);
    });
    function popover(anchor, content, opts) {
      var pop = el("div", "ui-pop" + (opts && opts.cls ? " " + opts.cls : "")), r, at, home = null, parent = null;
      /* Nesting (a dropdown in the indicators panel): a popover whose anchor sits inside the open one
         is its child, shown above it, and closes alone (Escape, a pick, a press in the parent).
         Any other popover replaces whatever is open, as always. */
      if (open && open.el.contains(anchor)) parent = open;
      else while (open) closePopover(false);
      if (opts && opts.keep && content.parentNode) {   // keep: a marker holds the content's place until the popover closes
        home = doc.createComment("popover");
        content.parentNode.replaceChild(home, content);
        content.hidden = false;
      }
      pop.appendChild(content);
      // Inside a modal dialog the popover must live in the dialog, or it would sit under it.
      (anchor.closest("dialog[open]") || doc.body).appendChild(pop);
      r = anchor.getBoundingClientRect();
      pop.style.minWidth = Math.round(r.width) + "px";
      at = api.place(r, pop.offsetWidth, pop.offsetHeight, root.innerWidth, root.innerHeight, 6);
      pop.style.left = at.left + "px";
      pop.style.top = at.top + "px";
      open = { el: pop, anchor: anchor, onClose: opts && opts.onClose, home: home, content: content, parent: parent };
      anchor.setAttribute("aria-expanded", "true");
      gone.observe(doc.body, { childList: true, subtree: true });
      return pop;
    }
    doc.addEventListener("pointerdown", function (e) {
      while (open && !open.el.contains(e.target) && !open.anchor.contains(e.target)) closePopover(false);   // up the nesting until the press is inside
    }, true);
    doc.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !open) return;
      e.preventDefault();
      e.stopPropagation();   // a menu first: the page's own Escape handling waits its turn
      closePopover(true);
    }, true);
    doc.addEventListener("scroll", function (e) { while (open && !open.el.contains(e.target)) closePopover(false); }, true);
    root.addEventListener("resize", function () { while (open) closePopover(false); });

    /* ---- list: the body of every menu and dropdown ------------------------- */
    function list(items, onPick, role) {
      var box = el("div", "ui-list"), rows = [], data = [], typed = "", typedAt = 0;
      box.setAttribute("role", role || "menu");
      items.forEach(function (it) {
        var b;
        if (it.sep) { b = el("div", "ui-sep"); b.setAttribute("role", "presentation"); box.appendChild(b); return; }
        if (it.heading) { b = el("div", "ui-head", it.heading); b.setAttribute("role", "presentation"); box.appendChild(b); return; }
        b = el("button", "ui-item" + (it.checked ? " is-on" : "") + (it.danger ? " is-danger" : ""));
        b.type = "button";
        b.tabIndex = -1;
        b.disabled = !!it.disabled;
        b.setAttribute("role", role === "listbox" ? "option" : "menuitem");
        if (role === "listbox") b.setAttribute("aria-selected", String(!!it.checked));
        b.setAttribute("data-i", String(rows.length));
        if (it.icon) b.appendChild(ic(it.icon));
        b.appendChild(el("span", "ui-label", it.label));
        if (it.hint) b.appendChild(el("span", "ui-hint", it.hint));
        if (it.key) b.appendChild(el("kbd", "ui-key", it.key));
        if (role === "listbox") b.appendChild(ic(it.checked ? "check" : "")).classList.add("ui-check");
        rows.push(b);
        data.push(it);
        box.appendChild(b);
      });
      function at() { return rows.indexOf(doc.activeElement); }
      function focus(i) { if (i >= 0 && rows[i]) rows[i].focus(); }
      box.addEventListener("click", function (e) {
        var b = e.target.closest ? e.target.closest(".ui-item") : null;
        if (b && !b.disabled) onPick(data[+b.getAttribute("data-i")]);
      });
      box.addEventListener("keydown", function (e) {
        var cur = at(), now = Date.now(), i;
        if (e.key === "ArrowDown") focus(api.nextIndex(data, cur, 1));
        else if (e.key === "ArrowUp") focus(api.nextIndex(data, cur < 0 ? 0 : cur, -1));
        else if (e.key === "Home") focus(api.nextIndex(data, -1, 1));
        else if (e.key === "End") focus(api.nextIndex(data, 0, -1));
        else if (e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closePopover(true); return; }   // closed, and the focus rests on its button
        else if (e.key && e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) {
          typed = now - typedAt > 600 ? e.key : typed + e.key;
          typedAt = now;
          i = api.typeAhead(data, typed.length > 1 ? cur - 1 : cur, typed);
          focus(i);
        } else if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); return; }   // the focused button takes it
        else return;
        e.preventDefault();
        e.stopPropagation();   // the page's shortcuts (N, P, B, S, Space…) stay out of an open list
      });
      return { el: box, focus: focus };
    }
    function menu(anchor, items) {
      var l;
      if (open && open.anchor === anchor) { closePopover(true); return; }
      l = list(items, function (it) { closePopover(true); if (it.onPick) it.onPick(); }, "menu");
      popover(anchor, l.el, { cls: "ui-menu" });
      l.focus(api.nextIndex(items.filter(function (it) { return !it.sep && !it.heading; }), -1, 1));
    }

    /* ---- select ------------------------------------------------------------ */
    /* The button repaints when code sets value or selectedIndex, on input / change, when the options
       or their attributes change and when the form resets. Setting option.selected is not heard:
       code that does it calls sel._ui.paint() after. */
    function optionsSig(sel) {
      return Array.prototype.map.call(sel.options, function (o) {
        return o.value + "\u0001" + o.label + "\u0001" + o.hidden + "\u0001" + o.disabled; }).join("\u0002");
    }
    function select(sel) {
      var btn, lab, slot = null, chip = null, shown = null;
      if (sel._ui || sel.multiple || sel.hasAttribute("data-ui-native")) return;
      if (sel.getAttribute("data-ui") === "seg") { segmented(sel); return; }   // data-ui="seg": every option on show, one pressed
      btn = el("button", "ui-select");
      lab = el("span", "ui-label");
      btn.type = "button";
      btn.setAttribute("aria-haspopup", "listbox");
      btn.setAttribute("aria-expanded", "false");
      if (sel.id) btn.setAttribute("data-for", sel.id);
      if (sel.getAttribute("data-ui") === "icon") {   // data-ui="icon": the chosen option's icon and the chevron, no text
        btn.className += " ui-icononly";
        slot = el("span", "ui-ic");
        btn.appendChild(slot);
      } else if (sel.getAttribute("data-ui")) btn.className += " ui-" + sel.getAttribute("data-ui");   // data-ui="arrow": the chevron alone
      if (sel.getAttribute("data-ui") === "chip") chip = btn.appendChild(el("span", "ui-name"));   // data-ui="chip": its name, muted, before the value
      btn.appendChild(lab);
      btn.appendChild(ic("chev")).classList.add("ui-chev");
      sel.parentNode.insertBefore(btn, sel.nextSibling);
      sel.classList.add("ui-native");
      sel.tabIndex = -1;
      claim(sel, btn);
      function paint() {
        var o = sel.options[INDEX.get.call(sel)], name = nameOf(sel);
        // Options rebuilt under an open list: its rows would pick by stale indices, so it closes.
        if (open && open.anchor === btn && optionsSig(sel) !== shown) closePopover(open.el.contains(doc.activeElement));
        lab.textContent = o ? o.label : "";
        if (slot) slot.innerHTML = o && root.Icons ? root.Icons.svg(o.getAttribute("data-icon")) : "";
        btn.disabled = sel.disabled;
        btn.hidden = sel.hidden;
        if (chip) { chip.textContent = name; btn.classList.toggle("is-on", INDEX.get.call(sel) > 0); }   // a chip is amber off its first option
        if (sel.title) btn.title = sel.title; else btn.removeAttribute("title");
        btn.setAttribute("aria-label", name ? name + ": " + lab.textContent : lab.textContent);
      }
      function show() {
        var items = [], group = null, sel0 = INDEX.get.call(sel), name = nameOf(sel), i, o, l, rows, at;
        if (open && open.anchor === btn) { closePopover(true); return; }
        for (i = 0; i < sel.options.length; i++) {
          o = sel.options[i];
          if (o.hidden) continue;
          if (o.parentNode.tagName === "OPTGROUP" && o.parentNode !== group) { group = o.parentNode; items.push({ heading: group.label }); }
          items.push({ label: o.label, index: i, checked: i === sel0, disabled: o.disabled, icon: o.getAttribute("data-icon") });
        }
        l = list(items, function (it) {
          closePopover(true);
          if (it.index === INDEX.get.call(sel)) return;
          sel.selectedIndex = it.index;
          fire(sel);
        }, "listbox");
        if (name) l.el.setAttribute("aria-label", name);
        popover(btn, l.el, { cls: "ui-menu" });
        shown = optionsSig(sel);
        // The focus goes to the chosen row, or the next enabled one when that cannot take it.
        rows = items.filter(function (it) { return !it.heading; });
        at = rows.map(function (it) { return it.index; }).indexOf(sel0);
        if (at < 0 || rows[at].disabled) at = api.nextIndex(rows, at, 1);
        l.focus(at);
      }
      shadow(sel, "value", VALUE, paint);
      shadow(sel, "selectedIndex", INDEX, paint);
      sel.addEventListener("input", paint);
      sel.addEventListener("change", paint);
      new MutationObserver(paint).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["disabled", "hidden", "selected", "label", "title", "aria-label"] });
      btn.addEventListener("click", show);
      btn.addEventListener("keydown", function (e) {
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !(open && open.anchor === btn)) { e.preventDefault(); e.stopPropagation(); show(); }
      });
      sel._ui = { button: btn, paint: paint };
      paint();
    }
    /* A short choice drawn whole: a radio group, one button per option, the chosen one pressed. Same
       contract as the dropdown: the select holds the value, code that sets it repaints, a pick fires
       input + change, disabled follows. One tab stop; the arrows move the choice. */
    function segmented(sel) {
      var box = el("div", "ui-seg"), btns = [], sig = null;
      box.setAttribute("role", "radiogroup");
      if (sel.id) box.setAttribute("data-for", sel.id);
      sel.parentNode.insertBefore(box, sel.nextSibling);
      sel.classList.add("ui-native");
      sel.tabIndex = -1;
      sel.setAttribute("aria-hidden", "true");
      if (sel.labels) Array.prototype.forEach.call(sel.labels, function (l) {
        l.addEventListener("click", function (e) { e.preventDefault(); if (btns[INDEX.get.call(sel)]) btns[INDEX.get.call(sel)].focus(); });
      });
      function build() {
        var i, o, b;
        box.textContent = "";
        btns = [];
        for (i = 0; i < sel.options.length; i++) {
          o = sel.options[i];
          b = el("button", null, o.label);
          b.type = "button";
          b.setAttribute("role", "radio");
          b.setAttribute("data-value", o.value);
          b.setAttribute("data-i", String(i));
          if (o.hidden) b.hidden = true;
          btns.push(b);
          box.appendChild(b);
        }
      }
      function paint() {
        var cur = INDEX.get.call(sel), name = nameOf(sel), s = Array.prototype.map.call(sel.options, function (o) {
          return o.value + "\u0001" + o.label + "\u0001" + o.hidden; }).join("\u0002");
        if (s !== sig) { sig = s; build(); }
        btns.forEach(function (b, i) {
          b.setAttribute("aria-checked", String(i === cur));
          b.tabIndex = i === cur || (cur < 0 && i === 0) ? 0 : -1;
          b.disabled = sel.disabled || sel.options[i].disabled;
        });
        box.hidden = sel.hidden;
        if (name) box.setAttribute("aria-label", name); else box.removeAttribute("aria-label");
        if (sel.title) box.title = sel.title; else box.removeAttribute("title");
      }
      function pick(i) {
        if (!btns[i] || btns[i].disabled) return;
        if (i !== INDEX.get.call(sel)) { sel.selectedIndex = i; fire(sel); }
        btns[i].focus();
      }
      box.addEventListener("click", function (e) {
        var b = e.target.closest ? e.target.closest("button[data-i]") : null;
        if (b && box.contains(b)) pick(+b.getAttribute("data-i"));
      });
      box.addEventListener("keydown", function (e) {
        var i = btns.indexOf(doc.activeElement), n = btns.length, k, j, step = 0;
        if (e.key === " " || e.key === "Enter") { e.stopPropagation(); return; }   // the focused radio takes it, not the page
        if (e.key === "ArrowRight" || e.key === "ArrowDown") step = 1;
        else if (e.key === "ArrowLeft" || e.key === "ArrowUp") step = -1;
        else if (e.key === "Home") { i = -1; step = 1; }
        else if (e.key === "End") { i = n; step = -1; }
        else return;
        e.preventDefault();
        e.stopPropagation();   // the replay's arrow keys stay out
        for (k = 1; k <= n; k++) {
          j = e.key === "Home" || e.key === "End" ? i + step * k : ((i + step * k) % n + n) % n;
          if (j < 0 || j >= n) break;
          if (!btns[j].disabled && !btns[j].hidden) { pick(j); return; }
        }
      });
      shadow(sel, "value", VALUE, paint);
      shadow(sel, "selectedIndex", INDEX, paint);
      sel.addEventListener("input", paint);
      sel.addEventListener("change", paint);
      new MutationObserver(paint).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["disabled", "hidden", "selected", "label", "title", "aria-label"] });
      sel._ui = { button: box, paint: paint };
      paint();
    }

    /* ---- enhance what is there, and what arrives ---------------------------- */
    var NATIVE = "select", upgrades = [];   // [selector, fn] for the other native controls
    function upgrade(node) {
      var i;
      if (node.tagName === "SELECT") { select(node); return; }
      for (i = 0; i < upgrades.length; i++) if (node.matches(upgrades[i][0])) { upgrades[i][1](node); return; }
    }
    function extend(selector, fn) { NATIVE += ", " + selector; upgrades.push([selector, fn]); }
    function enhance(scope) {
      var n = scope.querySelectorAll(NATIVE), i;
      for (i = 0; i < n.length; i++) upgrade(n[i]);
    }
    /* A form's reset puts its controls back without an event a control can hear: once it has run,
       every kit control of the form repaints. */
    doc.addEventListener("reset", function (e) {
      var f = e.target;
      setTimeout(function () {
        if (e.defaultPrevented || !f.elements) return;
        Array.prototype.forEach.call(f.elements, function (n) { if (n._ui) n._ui.paint(); });
      }, 0);
    }, true);
    function auto() {
      enhance(doc);
      new MutationObserver(function (muts) {
        var i, k, a;
        for (i = 0; i < muts.length; i++) for (k = 0; k < muts[i].addedNodes.length; k++) {
          a = muts[i].addedNodes[k];
          if (a.nodeType !== 1) continue;
          if (a.matches(NATIVE)) upgrade(a); else enhance(a);
        }
      }).observe(doc.body, { childList: true, subtree: true });
    }

    /* ---- date -------------------------------------------------------------- */
    var IVALUE = Object.getOwnPropertyDescriptor(root.HTMLInputElement.prototype, "value");
    function date(inp) {
      var btn, lab;
      if (inp._ui || inp.hasAttribute("data-ui-native")) return;
      btn = el("button", "ui-date");
      lab = el("span", "ui-label");
      btn.type = "button";
      btn.setAttribute("aria-haspopup", "dialog");
      btn.setAttribute("aria-expanded", "false");
      if (inp.id) btn.setAttribute("data-for", inp.id);
      btn.appendChild(ic("cal"));
      btn.appendChild(lab);
      inp.parentNode.insertBefore(btn, inp.nextSibling);
      inp.classList.add("ui-native");
      inp.tabIndex = -1;
      claim(inp, btn);
      function paint() {
        lab.textContent = api.dateLabel(IVALUE.get.call(inp)) || "Pick a date";
        btn.disabled = inp.disabled;
        btn.hidden = inp.hidden;
        btn.setAttribute("aria-label", (nameOf(inp) || "Date") + ": " + lab.textContent);
      }
      function show() {
        var cur, y, m, box, pop, now;
        if (open && open.anchor === btn) { closePopover(true); return; }
        now = new Date();   // today where the user is, not in UTC
        cur = api.parseIso(inp.value) || api.parseIso(inp.max) || { y: now.getFullYear(), m: now.getMonth(), d: now.getDate() };
        cur = api.parseIso(api.clampIso(api.isoDate(cur.y, cur.m, cur.d), inp.min, inp.max)) || cur;   // a value outside the data opens on the nearest month with days
        y = cur.y; m = cur.m;
        box = el("div", "ui-cal");
        box.tabIndex = -1;
        function draw(focusIso) {
          var head = el("div", "ui-cal-head"), prev = el("button", "ui-nav"), next = el("button", "ui-nav"), grid = el("div", "ui-cal-grid"), f;
          box.textContent = "";
          prev.type = next.type = "button";
          prev.setAttribute("aria-label", "Previous month");
          next.setAttribute("aria-label", "Next month");
          prev.appendChild(ic("left"));
          next.appendChild(ic("right"));
          prev.disabled = !api.monthInRange(m ? y : y - 1, m ? m - 1 : 11, inp.min, inp.max);
          next.disabled = !api.monthInRange(m < 11 ? y : y + 1, m < 11 ? m + 1 : 0, inp.min, inp.max);
          prev.onclick = function () { step(-1); };
          next.onclick = function () { step(1); };
          head.appendChild(el("span", "ui-cal-title", api.MONTHS[m] + " " + y));
          head.appendChild(prev);
          head.appendChild(next);
          api.DAYS.forEach(function (d) { grid.appendChild(el("span", "ui-dow", d.slice(0, 2))); });
          api.monthGrid(y, m, inp.min, inp.max).forEach(function (c) {
            var b = el("button", "ui-day" + (c.inMonth ? "" : " is-out") + (c.iso === inp.value ? " is-on" : ""), String(c.day));
            b.type = "button";
            b.tabIndex = -1;
            b.disabled = c.disabled;
            b.setAttribute("data-iso", c.iso);
            b.setAttribute("aria-label", api.dateLabel(c.iso));
            b.setAttribute("aria-pressed", String(c.iso === inp.value));   // the chosen day says so, not by its colour alone
            grid.appendChild(b);
          });
          box.appendChild(head);
          box.appendChild(grid);
          // A day always takes focus: the one asked for, else the nearest enabled day of the month.
          f = grid.querySelector('.ui-day[data-iso="' + api.nearestDay(y, m, focusIso, inp.min, inp.max) + '"]:not(:disabled)') || grid.querySelector(".ui-day:not(.is-out):not(:disabled)");
          (f || box).focus();
        }
        function step(n) {
          var ny = y, nm = m + n;
          if (nm < 0) { nm = 11; ny--; } else if (nm > 11) { nm = 0; ny++; }
          if (!api.monthInRange(ny, nm, inp.min, inp.max)) return;   // the months of the data are the only ones there are
          y = ny; m = nm;
          draw(api.isoDate(y, m, 1));
        }
        box.addEventListener("click", function (e) {
          var b = e.target.closest ? e.target.closest(".ui-day") : null, iso;
          if (!b || b.disabled) return;
          iso = b.getAttribute("data-iso");
          closePopover(true);
          if (iso === IVALUE.get.call(inp)) return;   // the day it already holds: no change, as the browser's own
          inp.value = iso;
          fire(inp);
        });
        box.addEventListener("keydown", function (e) {
          var d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], b = doc.activeElement, ends = e.key === "Home" || e.key === "End", p, t, iso;
          if (e.key === "PageUp" || e.key === "PageDown") { e.preventDefault(); e.stopPropagation(); step(e.key === "PageUp" ? -1 : 1); return; }
          if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); return; }
          if (e.key === "Tab") { e.preventDefault(); e.stopPropagation(); closePopover(true); return; }
          if ((!d && !ends) || !b || !b.getAttribute("data-iso")) return;
          e.preventDefault();
          e.stopPropagation();
          p = api.parseIso(b.getAttribute("data-iso"));
          if (ends) {   // Home / End: the week's Monday / Sunday, or the nearest day of the data inside the week
            d = (new Date(Date.UTC(p.y, p.m, p.d)).getUTCDay() + 6) % 7;
            d = e.key === "Home" ? -d : 6 - d;
          }
          t = new Date(Date.UTC(p.y, p.m, p.d + d));
          iso = api.isoDate(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate());
          if (ends) { iso = api.clampIso(iso, inp.min, inp.max); p = api.parseIso(iso); t = new Date(Date.UTC(p.y, p.m, p.d)); }
          if (api.clampIso(iso, inp.min, inp.max) !== iso) return;   // outside the data: focus stays where it is
          y = t.getUTCFullYear(); m = t.getUTCMonth();
          draw(iso);
        });
        draw(inp.value);                       // once for its size…
        pop = popover(btn, box, { cls: "ui-cal-pop" });
        pop.setAttribute("role", "dialog");
        pop.setAttribute("aria-label", "Choose a date");
        draw(inp.value);                       // …and once in the page, so the day takes focus
      }
      shadow(inp, "value", IVALUE, paint);
      inp.addEventListener("input", paint);
      inp.addEventListener("change", paint);
      new MutationObserver(paint).observe(inp, { attributes: true, attributeFilter: ["disabled", "hidden", "value", "min", "max", "aria-label"] });
      btn.addEventListener("click", show);
      inp._ui = { button: btn, paint: paint };
      paint();
    }

    /* ---- colour ------------------------------------------------------------ */
    var SWATCHES = ["#3fc088", "#2fa7a0", "#74aceb", "#8f8cf0", "#c77fe0", "#e8697d", "#e98a4b", "#e2ab43",
      "#1f8a5e", "#1c7772", "#3f78bd", "#5f5bd0", "#9a4fb8", "#c2384a", "#c2622a", "#b58424",
      "#e7eaf0", "#a5adba", "#7f8898", "#5b6473", "#3b4350", "#242c39", "#161b24", "#090c11"];
    function color(inp) {
      var btn, sw;
      if (inp._ui || inp.hasAttribute("data-ui-native")) return;
      btn = el("button", "ui-color");
      sw = el("i");
      btn.type = "button";
      btn.setAttribute("aria-haspopup", "dialog");
      btn.setAttribute("aria-expanded", "false");
      if (inp.id) btn.setAttribute("data-for", inp.id);
      btn.appendChild(sw);
      inp.parentNode.insertBefore(btn, inp.nextSibling);
      inp.classList.add("ui-native");
      inp.tabIndex = -1;
      claim(inp, btn);
      function paint() {
        var v = IVALUE.get.call(inp);
        sw.style.background = v;
        btn.disabled = inp.disabled;
        if (inp.title) btn.title = inp.title; else btn.removeAttribute("title");
        btn.setAttribute("aria-label", (nameOf(inp) || "Colour") + ": " + v);
      }
      function set(c) {
        if (api.hex(IVALUE.get.call(inp)) === c) return;   // the colour it already holds: no change, as the browser's own
        inp.value = c;
        fire(inp);
      }
      function swatch(c, on) {
        var b = el("button", "ui-sw" + (on ? " is-on" : ""));
        b.type = "button";
        b.style.background = c;
        b.setAttribute("aria-label", on ? c + ", current" : c);   // the current one says so, not by its ring alone
        b.setAttribute("data-c", c);
        return b;
      }
      function show() {
        var box, grid, field, now, pop, sws, at, cur = null;
        if (open && open.anchor === btn) { closePopover(true); return; }
        box = el("div", "ui-pal");
        grid = el("div", "ui-pal-grid");
        field = el("input", "ui-hex");
        now = api.hex(inp.value);
        /* The palette always shows the current colour: one that is not among the swatches comes
           first, on a row of its own, chosen. */
        if (now && SWATCHES.indexOf(now) < 0) {
          cur = el("div", "ui-pal-now");
          cur.appendChild(swatch(now, true));
          cur.lastChild.setAttribute("aria-label", now + ", current");
          cur.appendChild(el("span", "ui-pal-note", "Current"));
        }
        SWATCHES.forEach(function (c) { grid.appendChild(swatch(c, c === now)); });
        sws = box.getElementsByClassName("ui-sw");   // live: the current one (if any), then the grid
        at = 0;
        function move(i, key) {   // the swatch an arrow key goes to from swatch i, or -1 to stay
          var off = cur ? 1 : 0, g = i - off, d = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -8, ArrowDown: 8 }[key], to;
          if (cur && i === 0) return key === "ArrowRight" || key === "ArrowDown" ? 1 : -1;
          to = g + d;
          if (to >= 0 && to < SWATCHES.length) return to + off;
          if (cur && (key === "ArrowUp" || (key === "ArrowLeft" && g === 0))) return 0;
          return -1;
        }
        function rove(i) {   // the swatches are one tab stop: the one that holds the focus
          var k;
          for (k = 0; k < sws.length; k++) sws[k].tabIndex = k === i ? 0 : -1;
          at = i;
          sws[i].focus();
        }
        field.value = inp.value;
        field.maxLength = 7;
        field.spellcheck = false;
        field.setAttribute("aria-label", "Hex colour");
        function onClick(e) {
          var c = e.target.getAttribute ? e.target.getAttribute("data-c") : null;
          if (c) { closePopover(true); set(c); }
        }
        function onKey(e) {
          var to;
          if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); return; }
          if (e.key === "Tab" && e.shiftKey) { e.preventDefault(); e.stopPropagation(); closePopover(true); return; }
          if (!{ ArrowLeft: 1, ArrowRight: 1, ArrowUp: 1, ArrowDown: 1 }[e.key]) return;
          e.preventDefault();
          e.stopPropagation();
          to = move(at, e.key);
          if (to >= 0) rove(to);
        }
        [cur, grid].forEach(function (n) { if (n) { n.addEventListener("click", onClick); n.addEventListener("keydown", onKey); } });
        field.addEventListener("keydown", function (e) {
          var c;
          if (e.key === "Escape") return;      // the kit's Escape handler closes the palette
          e.stopPropagation();
          if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); closePopover(true); return; }
          if (e.key !== "Enter") return;
          e.preventDefault();                  // Enter must not submit the dialog's form
          c = api.hex(field.value);
          if (c) { closePopover(true); set(c); }
        });
        if (cur) box.appendChild(cur);
        box.appendChild(grid);
        box.appendChild(field);
        Array.prototype.forEach.call(sws, function (b, i) { if (b.classList.contains("is-on")) at = i; });
        pop = popover(btn, box, { cls: "ui-pal-pop" });
        pop.setAttribute("role", "dialog");
        pop.setAttribute("aria-label", "Choose a colour");
        rove(at);
      }
      shadow(inp, "value", IVALUE, paint);
      inp.addEventListener("input", paint);
      inp.addEventListener("change", paint);
      new MutationObserver(paint).observe(inp, { attributes: true, attributeFilter: ["disabled", "title", "aria-label"] });
      btn.addEventListener("click", show);
      inp._ui = { button: btn, paint: paint };
      paint();
    }

    extend("input[type=date]", date);
    extend("input[type=color]", color);
    api.date = date;
    api.color = color;
    /* ---- tooltips -----------------------------------------------------------
       While the pointer is inside an element its title is moved to data-tip, so the system bubble
       cannot show: every titled element on the chain from the pointer up is held, the tip is the
       nearest one's, and a title goes back only when the pointer has left that element. */
    var tip = null, tipFor = null, tipShown = "", tipTimer = null, tipWatch = null, pointer = null;
    var held = [], chain = [];
    var rm = root.Element.prototype.removeAttribute;
    /* A held title still speaks: what the title gave the element stays in the accessibility tree.
       An element with no name of its own (no aria-label, labelledby, label or text) keeps the title
       as its name; any other keeps it as its description. data-tip-aria says which one is ours. */
    function named(t) {
      return !!(t.getAttribute("aria-label") || t.getAttribute("aria-labelledby") || (t.labels && t.labels.length) || (t.textContent || "").trim());
    }
    function speak(t, s) {
      var own = t.getAttribute("data-tip-aria");
      if (!own) {
        if (!named(t)) own = "aria-label";
        else if (!t.hasAttribute("aria-description") && !t.hasAttribute("aria-describedby")) own = "aria-description";
        else return;
        t.setAttribute("data-tip-aria", own);
      }
      t.setAttribute(own, s);
    }
    function unspeak(t) {
      var own = t.getAttribute("data-tip-aria");
      if (!own) return;
      if (t.getAttribute(own) === t.getAttribute("data-tip")) rm.call(t, own);   // only what we wrote
      rm.call(t, "data-tip-aria");
    }
    function hold(t) {
      var s = t.getAttribute("title");
      if (!s) return;
      t.setAttribute("data-tip", s);
      t.setAttribute("data-tip-held", "1");
      rm.call(t, "title");
      speak(t, s);
      if (held.indexOf(t) < 0) held.push(t);
      /* Removing an attribute that is not there is no mutation, so a page that clears a held title
         with removeAttribute can only be heard by listening on the element itself. */
      if (!Object.prototype.hasOwnProperty.call(t, "removeAttribute")) t.removeAttribute = function (name) {
        var r = rm.apply(this, arguments);
        if (String(name).toLowerCase() === "title") { unhold(this); retarget(); watch(); }
        return r;
      };
    }
    function unhold(t) {
      var i = held.indexOf(t);
      if (i >= 0) held.splice(i, 1);
      delete t.removeAttribute;
      unspeak(t);
      rm.call(t, "data-tip-held");
      rm.call(t, "data-tip");
    }
    function restore(t) {   // the pointer has left t: its title comes back
      var s = t.getAttribute("data-tip");
      if (t.hasAttribute("data-tip-held") && !t.getAttribute("title")) t.setAttribute("title", s);
      unhold(t);
    }
    function dropTip() {
      clearTimeout(tipTimer);
      if (tip && tip.parentNode) tip.parentNode.removeChild(tip);
      tip = null;
    }
    function showTip() {
      var t = tipFor, s = t && t.getAttribute("data-tip"), parts, r, at;
      if (!s || !doc.body.contains(t)) return;
      parts = api.splitKey(s);
      tipShown = s;
      tip = el("div", "ui-tip");
      tip.setAttribute("role", "tooltip");
      tip.appendChild(el("span", null, parts.text));
      if (parts.key) tip.appendChild(el("kbd", "ui-key", parts.key));
      (t.closest("dialog[open]") || doc.body).appendChild(tip);
      r = t.getBoundingClientRect();
      at = api.place({ left: r.left + r.width / 2 - tip.offsetWidth / 2, top: r.top, bottom: r.bottom }, tip.offsetWidth, tip.offsetHeight, root.innerWidth, root.innerHeight, 8);
      tip.style.left = at.left + "px";
      tip.style.top = at.top + "px";
    }
    function retarget() {   // the tip belongs to the nearest held element above the pointer
      var n = pointer && pointer.isConnected ? pointer.closest("[data-tip]") : null;
      if (n !== tipFor) {
        dropTip();
        tipFor = n;
        if (n) tipTimer = setTimeout(showTip, 350);
      } else if (tip && n && n.getAttribute("data-tip") !== tipShown) {
        dropTip();
        showTip();
      }
    }
    /* One observer, alive only while something is held. Our own writes are discarded by the
       disconnect, so whatever it reports is the page's: a new title is held, a cleared one is let go. */
    function watch() {
      var i;
      if (tipWatch) tipWatch.disconnect();
      if (!held.length && !tipFor) { tipWatch = null; chain = []; return; }
      if (!tipWatch) tipWatch = new MutationObserver(function (records) {
        var seen = [], k, t;
        for (k = 0; k < records.length; k++) {
          t = records[k].target;
          if (seen.indexOf(t) >= 0) continue;
          seen.push(t);
          if (t.getAttribute("title")) hold(t);
          else if (t.hasAttribute("data-tip-held")) unhold(t);
        }
        retarget();
        watch();
      });
      for (i = 0; i < chain.length; i++) tipWatch.observe(chain[i], { attributes: true, attributeFilter: ["title"] });
    }
    /* The tip follows the user's attention: the element under the pointer, or the one the keyboard
       has focused. What either of them is on is held; a title goes back when neither is on it. */
    var hover = null, focused = null;
    function within(n, t) { return !!t && n.contains(t); }
    function attend(t) {
      var a, i;
      pointer = t;
      for (i = held.length - 1; i >= 0; i--) if (!held[i].contains(t)) restore(held[i]);   // also drops what left the page
      chain = [];
      for (a = t; a && a.nodeType === 1; a = a.parentNode) { chain.push(a); hold(a); }
      retarget();
      watch();
    }
    function release() {
      var i, keep = hover || focused;
      for (i = held.length - 1; i >= 0; i--) if (!within(held[i], hover) && !within(held[i], focused)) restore(held[i]);
      pointer = keep;
      if (tipFor && !within(tipFor, keep)) { dropTip(); tipFor = null; }
      watch();
    }
    doc.addEventListener("mouseover", function (e) { hover = e.target; attend(hover); });
    doc.addEventListener("mouseout", function (e) { hover = e.relatedTarget; release(); });
    doc.addEventListener("focusin", function (e) {
      var t = e.target;
      focused = t.matches && t.matches(":focus-visible") ? t : null;   // a click's focus needs no tip: the pointer has it
      if (focused) attend(focused);
    });
    doc.addEventListener("focusout", function () { focused = null; release(); });
    doc.addEventListener("pointerdown", dropTip, true);
    doc.addEventListener("keydown", dropTip, true);

    /* ---- confirm, prompt ----------------------------------------------------- */
    function ask(o, withField) {
      while (open) closePopover(false);   // a question is modal: nothing it would cover stays open under it
      return new Promise(function (resolve) {
        var d = el("dialog", "ui-ask"), form = el("form"), acts = el("div", "ui-ask-acts"), field = null, done = false;
        var no = el("button", "btn-ghost", o.cancel || "Cancel"), yes = el("button", o.danger ? "btn-danger" : "btn-amber", o.ok || "OK");
        function finish(v) {
          if (done) return;
          done = true;
          d.close();
          if (d.parentNode) d.parentNode.removeChild(d);
          resolve(v);
        }
        form.method = "dialog";
        no.type = "button";
        yes.type = "submit";
        no.setAttribute("data-ask", "cancel");
        yes.setAttribute("data-ask", "ok");
        form.appendChild(el("h2", null, o.title || ""));
        if (o.text) form.appendChild(el("p", null, o.text));
        if (withField) {
          field = el("input", "ui-ask-input");
          field.value = o.value == null ? "" : String(o.value);
          field.maxLength = o.maxLength || 200;
          field.setAttribute("aria-label", o.title || "Text");
          form.appendChild(field);
        }
        acts.appendChild(no);
        acts.appendChild(yes);
        form.appendChild(acts);
        d.appendChild(form);
        form.addEventListener("submit", function (e) { e.preventDefault(); finish(withField ? field.value : true); });
        no.addEventListener("click", function () { finish(withField ? null : false); });
        d.addEventListener("cancel", function (e) { e.preventDefault(); finish(withField ? null : false); });   // Escape
        d.addEventListener("keydown", function (e) { e.stopPropagation(); });   // the page's shortcuts stay out
        d.addEventListener("pointerdown", function (e) { if (e.target === d) finish(withField ? null : false); });   // the backdrop: as Escape
        doc.body.appendChild(d);
        d.showModal();
        function rest() { if (field) { field.focus(); field.select(); } else (o.danger ? no : yes).focus(); }
        rest();
        // A question asked from a pointer event (a label just placed on the chart) loses the focus to the
        // click's own default action, which runs after the handler: take it back once that has run.
        setTimeout(function () { if (!done && !d.contains(doc.activeElement)) rest(); }, 0);
      });
    }
    api.confirm = function (o) { return ask(o || {}, false); };
    api.prompt = function (o) { return ask(o || {}, true); };

    api.popover = popover;
    api.closePopover = closePopover;
    api.list = list;
    api.menu = menu;
    api.select = select;
    api.auto = auto;
    if (doc.body) auto(); else doc.addEventListener("DOMContentLoaded", auto);
  }
})(this);
