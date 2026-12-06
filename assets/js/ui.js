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

  /* ---- the DOM layer: filled in by the tasks that follow ------------------ */
  function dom(api) {}
})(this);
