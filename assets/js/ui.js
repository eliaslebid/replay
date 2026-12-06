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

  var api = { MONTHS: MONTHS, DAYS: DAYS, monthGrid: monthGrid, dateLabel: dateLabel, parseIso: parseIso, isoDate: isoDate,
    hex: hex, nextIndex: nextIndex, typeAhead: typeAhead, place: place, splitKey: splitKey };

  if (root.document) dom(api);

  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.UI = api;

  /* ---- the DOM layer ------------------------------------------------------ */
  function dom(api) {
    var doc = root.document;
    var VALUE = Object.getOwnPropertyDescriptor(root.HTMLSelectElement.prototype, "value");
    var INDEX = Object.getOwnPropertyDescriptor(root.HTMLSelectElement.prototype, "selectedIndex");
    var open = null;   // the one open popover: { el, anchor, onClose }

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

    /* ---- popover ---------------------------------------------------------- */
    function closePopover(refocus) {
      var p = open;
      if (!p) return;
      open = null;
      if (p.el.parentNode) p.el.parentNode.removeChild(p.el);
      p.anchor.setAttribute("aria-expanded", "false");
      if (p.onClose) p.onClose();
      if (refocus) p.anchor.focus();
    }
    function popover(anchor, content, opts) {
      var pop = el("div", "ui-pop" + (opts && opts.cls ? " " + opts.cls : "")), r, at;
      closePopover(false);
      pop.appendChild(content);
      // Inside a modal dialog the popover must live in the dialog, or it would sit under it.
      (anchor.closest("dialog[open]") || doc.body).appendChild(pop);
      r = anchor.getBoundingClientRect();
      pop.style.minWidth = Math.round(r.width) + "px";
      at = api.place(r, pop.offsetWidth, pop.offsetHeight, root.innerWidth, root.innerHeight, 6);
      pop.style.left = at.left + "px";
      pop.style.top = at.top + "px";
      open = { el: pop, anchor: anchor, onClose: opts && opts.onClose };
      anchor.setAttribute("aria-expanded", "true");
      return pop;
    }
    doc.addEventListener("pointerdown", function (e) {
      if (open && !open.el.contains(e.target) && !open.anchor.contains(e.target)) closePopover(false);
    }, true);
    doc.addEventListener("keydown", function (e) {
      if (e.key !== "Escape" || !open) return;
      e.preventDefault();
      e.stopPropagation();   // a menu first: the page's own Escape handling waits its turn
      closePopover(true);
    }, true);
    doc.addEventListener("scroll", function (e) { if (open && !open.el.contains(e.target)) closePopover(false); }, true);
    root.addEventListener("resize", function () { closePopover(false); });

    /* ---- list: the body of every menu and dropdown ------------------------- */
    function list(items, onPick, role) {
      var box = el("div", "ui-list"), rows = [], data = [], typed = "", typedAt = 0;
      box.setAttribute("role", role || "menu");
      items.forEach(function (it) {
        var b;
        if (it.sep) { box.appendChild(el("div", "ui-sep")); return; }
        if (it.heading) { box.appendChild(el("div", "ui-head", it.heading)); return; }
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
        else if (e.key === "Tab") { closePopover(true); return; }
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
    function select(sel) {
      var btn, lab;
      if (sel._ui || sel.multiple || sel.hasAttribute("data-ui-native")) return;
      btn = el("button", "ui-select");
      lab = el("span", "ui-label");
      btn.type = "button";
      btn.setAttribute("aria-haspopup", "listbox");
      btn.setAttribute("aria-expanded", "false");
      if (sel.id) btn.setAttribute("data-for", sel.id);
      if (sel.getAttribute("data-ui")) btn.className += " ui-" + sel.getAttribute("data-ui");   // data-ui="arrow": the chevron alone
      btn.appendChild(lab);
      btn.appendChild(ic("chev")).classList.add("ui-chev");
      sel.parentNode.insertBefore(btn, sel.nextSibling);
      sel.classList.add("ui-native");
      sel.tabIndex = -1;
      sel.setAttribute("aria-hidden", "true");
      if (sel.labels) Array.prototype.forEach.call(sel.labels, function (l) {
        l.addEventListener("click", function (e) { e.preventDefault(); btn.focus(); });
      });
      function paint() {
        var o = sel.options[INDEX.get.call(sel)], name = sel.getAttribute("aria-label") || (sel.labels && sel.labels[0] ? sel.labels[0].textContent.trim() : "");
        lab.textContent = o ? o.textContent : "";
        btn.disabled = sel.disabled;
        btn.hidden = sel.hidden;
        if (sel.title) btn.title = sel.title; else btn.removeAttribute("title");
        btn.setAttribute("aria-label", name ? name + ": " + lab.textContent : lab.textContent);
      }
      function show() {
        var items = [], group = null, sel0 = INDEX.get.call(sel), i, o, l;
        if (open && open.anchor === btn) { closePopover(true); return; }
        for (i = 0; i < sel.options.length; i++) {
          o = sel.options[i];
          if (o.hidden) continue;
          if (o.parentNode.tagName === "OPTGROUP" && o.parentNode !== group) { group = o.parentNode; items.push({ heading: group.label }); }
          items.push({ label: o.textContent, index: i, checked: i === sel0, disabled: o.disabled, icon: o.getAttribute("data-icon") });
        }
        l = list(items, function (it) {
          closePopover(true);
          if (it.index === INDEX.get.call(sel)) return;
          sel.selectedIndex = it.index;
          fire(sel);
        }, "listbox");
        popover(btn, l.el, { cls: "ui-menu" });
        l.focus(Math.max(0, items.filter(function (it) { return !it.heading; }).map(function (it) { return it.index; }).indexOf(sel0)));
      }
      shadow(sel, "value", VALUE, paint);
      shadow(sel, "selectedIndex", INDEX, paint);
      sel.addEventListener("input", paint);
      sel.addEventListener("change", paint);
      new MutationObserver(paint).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true,
        attributeFilter: ["disabled", "hidden", "selected", "label", "title", "aria-label"] });
      btn.addEventListener("click", show);
      btn.addEventListener("keydown", function (e) {
        // Space and Enter belong to the button (they open the list): the page's own Space shortcut stays out of it.
        if (e.key === " " || e.key === "Enter") e.stopPropagation();
        if ((e.key === "ArrowDown" || e.key === "ArrowUp") && !(open && open.anchor === btn)) { e.preventDefault(); e.stopPropagation(); show(); }
      });
      sel._ui = { button: btn, paint: paint };
      paint();
    }

    /* ---- enhance what is there, and what arrives ---------------------------- */
    var NATIVE = "select", upgrades = [];   // [selector, fn] for the other native controls (Task 5)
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

    api.popover = popover;
    api.closePopover = closePopover;
    api.list = list;
    api.menu = menu;
    api.select = select;
    api.auto = auto;
    if (doc.body) auto(); else doc.addEventListener("DOMContentLoaded", auto);
  }
})(this);
