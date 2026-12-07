/* ==========================================================================
   SMC Replay — the settings dialog of a TradingView indicator: TradingView's
   Inputs tab rebuilt from the indicator's input list (ReplayTvSchema) with the
   app's own controls. Every edit is reported at once as a complete, cleaned
   values object; Cancel and Escape report the original values back.
   ========================================================================== */
(function (root) {
  "use strict";
  var S = typeof module !== "undefined" && module.exports ? require("./tvschema.js") : root.ReplayTvSchema;

  /* The dialog's rows: inputs in list order, those sharing `group` and `inline` on one line. */
  function rows(id) {
    var out = [], prev = null;
    S.byId(id).inputs.forEach(function (x) {
      if (prev && x.inline && prev.inline === x.inline && prev.group === x.group) out[out.length - 1].inputs.push(x.id);
      else out.push({ group: x.group || "", inputs: [x.id] });
      prev = x;
    });
    return out;
  }

  /* What an unnamed inline input is, after the row's named one: "Border width", "Border style". */
  function role(x) {
    if (x.type === "color") return "colour";
    if (x.type === "integer" || x.type === "float") return "width";
    var o = x.options || [];
    if (o.indexOf("Solid") >= 0) return "style";
    if (o.indexOf("Border") >= 0) return "mode";
    if (o.indexOf("Wicks") >= 0) return "source";
    return "value";
  }

  function hex2(n) { return (n < 16 ? "0" : "") + n.toString(16); }

  var dlg = null, st = null;   // st: { id, cur, orig, onChange, onDone } while the dialog is open

  function el(tag, attrs, text) {
    var e = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (k) { e.setAttribute(k, attrs[k]); });
    if (text != null) e.textContent = text;
    return e;
  }
  function ctlId(x) { return "tv-" + st.id + "-" + x.id; }

  /* One input's controls, appended to `row`; `base` names unnamed inputs. */
  function addInput(row, x, base) {
    var id = ctlId(x), named = x.name && x.name !== "-", aria = named ? null : base + " " + (x.name === "-" ? "maximum" : role(x));
    var c;
    if (x.type === "bool") {
      var lab = el("label", { "class": "chk" });
      c = el("input", { type: "checkbox", id: id });
      lab.appendChild(c);
      lab.appendChild(document.createTextNode(" " + x.name));
      if (x.tooltip) lab.title = x.tooltip;
      row.appendChild(lab);
    } else {
      if (named) row.appendChild(el("label", { "for": id }, x.name));
      else if (x.name === "-") row.appendChild(el("span", { "aria-hidden": "true" }, "-"));
      if (x.options) {
        c = el("select", { id: id });
        x.options.forEach(function (o) { c.appendChild(el("option", { value: String(o) }, String(o))); });
      } else if (x.type === "color") {
        c = el("input", { type: "color", id: id });
      } else if (x.type === "text") {
        c = el("input", { type: "text", id: id, maxlength: "200" });
      } else {
        c = el("input", { type: "number", id: id, step: x.type === "integer" ? "1" : "any" });
        if (x.min != null) c.min = x.min;
        if (x.max != null) c.max = x.max;
      }
      if (aria) c.setAttribute("aria-label", aria);
      if (x.tooltip) c.title = x.tooltip;
      row.appendChild(c);
      if (x.type === "color") {   // the opacity, with its unit, beside the colour
        var pct = el("span", { "class": "tvpct" });
        pct.appendChild(el("input", { type: "number", id: id + "-a", min: "0", max: "100", step: "1", "class": "tvalpha",
          "aria-label": (named ? x.name : base) + " opacity", title: "Opacity, %" }));
        pct.appendChild(el("span", { "class": "u", "aria-hidden": "true" }, "%"));
        row.appendChild(pct);
      }
    }
    c.dataset.k = x.id;
  }

  /* Puts the current values into every control. */
  function paint() {
    S.byId(st.id).inputs.forEach(function (x) {
      var c = document.getElementById(ctlId(x)), v = st.cur[x.id];
      if (x.type === "bool") c.checked = v;
      else if (x.type === "color") {
        var p = S.parseColor(v);
        c.value = "#" + hex2(p.r) + hex2(p.g) + hex2(p.b);
        document.getElementById(ctlId(x) + "-a").value = Math.round(p.a * 100);
      } else c.value = String(v);
    });
  }

  /* The value of the input behind control `c`, or undefined while a field holds nothing usable. */
  function read(c) {
    var x = S.byId(st.id).inputs.filter(function (i) { return i.id === c.dataset.k; })[0];
    if (x.type === "bool") return c.checked;
    if (x.type === "color") {
      var col = document.getElementById(ctlId(x)), a = document.getElementById(ctlId(x) + "-a");
      var p = S.parseColor(col.value), pct = a.value === "" ? NaN : Number(a.value);
      if (!p || !isFinite(pct)) return undefined;
      return S.rgba(p.r, p.g, p.b, Math.round(Math.max(0, Math.min(100, pct))) / 100);
    }
    if (x.type === "text") return c.value;
    if (c.value === "" || !isFinite(Number(c.value))) return undefined;
    return Number(c.value);
  }

  function emit() { st.cur = S.clean(st.id, st.cur); st.onChange(S.clean(st.id, st.cur)); }
  function setAll(values) { st.cur = S.clean(st.id, values); paint(); emit(); }

  function finish(done) {
    var s = st;
    st = null;
    if (dlg.open) dlg.close();
    if (done === null) s.onChange(S.clean(s.id, s.orig));
    s.onDone(done);
  }

  function build() {
    dlg = el("dialog", { id: "tvDlg", "class": "dlg tvdlg", "aria-labelledby": "tvTitle" });
    document.body.appendChild(dlg);
    dlg.addEventListener("input", function (e) {
      var c = e.target;
      if (/-a$/.test(c.id)) c = document.getElementById(c.id.slice(0, -2));   // an opacity field edits its colour
      var k = c.dataset && c.dataset.k;
      if (!st || !k) return;
      var v = read(c);
      if (v === undefined) return;
      st.cur[k] = v;
      emit();
    });
    /* A field left holding a value the input cannot take shows the value in force. */
    dlg.addEventListener("change", function () { if (st) paint(); });
    dlg.addEventListener("cancel", function (e) { e.preventDefault(); if (st) finish(null); });
  }

  /* opts: { id, values, onChange(values), onDone(values | null) } */
  function open(opts) {
    if (!dlg) build();
    var ind = S.byId(opts.id), orig = S.clean(opts.id, opts.values);
    st = { id: opts.id, orig: orig, cur: S.clean(opts.id, orig), onChange: opts.onChange, onDone: opts.onDone };
    dlg.textContent = "";
    var head = el("header"), shut = el("button", { type: "button", "class": "dlg-x", "data-close": "", "data-icon": "x", "aria-label": "Close", title: "Close (Esc)" });
    shut.innerHTML = root.Icons ? root.Icons.svg("x") : "";   // data-icon is filled at load only: a fixed icon, drawn here
    shut.onclick = function () { finish(null); };   // as Cancel
    head.appendChild(el("h2", { id: "tvTitle" }, ind.name));
    head.appendChild(shut);
    dlg.appendChild(head);
    var credit = el("p", { "class": "tvcredit" });
    credit.appendChild(el("a", { href: ind.url, target: "_blank", rel: "noopener" }, "Port of the TradingView indicator by " + ind.author));
    if (ind.note) credit.appendChild(document.createTextNode(". " + ind.note));
    dlg.appendChild(credit);

    var body = el("div", { "class": "dlg-body tvbody" }), group = "", byKey = {};
    ind.inputs.forEach(function (x) { byKey[x.id] = x; });
    rows(opts.id).forEach(function (r) {
      if (r.group && r.group !== group) body.appendChild(el("h3", null, r.group));
      group = r.group;
      var row = el("div", { "class": "srow" }), xs = r.inputs.map(function (k) { return byKey[k]; });
      var base = r.group;   // an unnamed input is named after the named input before it ("Weekly Open colour")
      var set = null;       // a named input and the unnamed ones after it stay on one line: a row wraps between sets
      xs.forEach(function (x) {
        if (x.name && x.name !== "-") base = x.name;
        if (!set || (x.name && x.name !== "-")) row.appendChild(set = el("span", { "class": "tvset" }));
        addInput(set, x, base);
      });
      body.appendChild(row);
    });
    dlg.appendChild(body);

    var acts = el("footer"), left = el("div", { "class": "tvleft" }), right = el("div", { "class": "dlg-acts" });
    var reset = el("button", { type: "button", id: "tvReset", "class": "btn-ghost" }, "Reset settings");
    reset.onclick = function () { setAll(S.defaults(st.id)); };
    left.appendChild(reset);
    if (Object.keys(S.PRESET[opts.id] || {}).length) {
      var pre = el("button", { type: "button", id: "tvPreset", "class": "btn-ghost", title: "The values the site's author uses on TradingView" }, "Apply site preset");
      pre.onclick = function () { setAll(S.preset(st.id)); };
      left.appendChild(pre);
    }
    var cancel = el("button", { type: "button", id: "tvCancel", "class": "btn-ghost" }, "Cancel");
    cancel.onclick = function () { finish(null); };
    var ok = el("button", { type: "button", id: "tvOk", "class": "btn-amber" }, "Ok");
    ok.onclick = function () { finish(S.clean(st.id, st.cur)); };
    right.appendChild(cancel);
    right.appendChild(ok);
    acts.appendChild(left);
    acts.appendChild(right);
    dlg.appendChild(acts);

    paint();
    if (!dlg.open) dlg.showModal();
    /* The focus starts on the body's first field, not on the close button, so Enter never cancels.
       After this task: the control kit swaps a first dropdown or colour for its button first. */
    setTimeout(function () {
      if (!st || !dlg.open) return;
      var first = [].filter.call(body.querySelectorAll("input, select, button"), function (n) {
        return !n.disabled && !n.classList.contains("ui-native") && n.offsetWidth > 0; })[0];
      if (first) first.focus();
    }, 0);
  }

  /* Closes the dialog without reporting anything. */
  function close() {
    st = null;
    if (dlg && dlg.open) dlg.close();
  }

  var api = { open: open, close: close, rows: rows };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayTvSettings = api;
})(this);
