/* ==========================================================================
   The sessions page: create, open, rename, duplicate, export, import and
   delete named sessions. All state lives in localStorage via ReplaySessions.
   ========================================================================== */
(function () {
  "use strict";
  var St = window.ReplayStore, Se = window.ReplaySessions, D = window.ReplayData, Co = window.ReplayCosts;
  var $ = function (id) { return document.getElementById(id); };
  var storage = (function () {
    try { return window.localStorage; } catch (e) { return { getItem: function () { return null; }, setItem: function () {}, removeItem: function () {} }; }
  })();
  var manifest = null;
  var renaming = null;
  var editing = null;       // {id, rules} while a saved strategy is loaded into the form

  function esc(s) {
    return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
  }
  function money(v) {
    var abs = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return (v < 0 ? "-$" : "+$") + abs;
  }
  function plain(v) { return "$" + Number(v).toLocaleString("en-US", { maximumFractionDigits: 0 }); }
  function cents(v) { return (v < 0 ? "-$" : "$") + Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }
  function icon(name) { return window.Icons ? window.Icons.svg(name) : ""; }
  // The theme is applied, and switched, by pagebar.js.

  /* --- the form ------------------------------------------------------------ */
  function defaultDate(inst) {
    // Middle of coverage, day 05: the same rule as the app's own default.
    return inst.months[Math.floor(inst.months.length / 2)] + "-05";
  }
  function chosen() {
    return Array.prototype.slice.call(document.querySelectorAll('#newSymbols input[name="sym"]:checked'))
      .map(function (b) { return b.value; });
  }
  function syncDateRange() {
    var insts = chosen().map(function (s) { return D.instrument(s); }).filter(Boolean);
    if (!insts.length) return;
    var min = insts.map(function (i) { return i.start; }).sort().pop();
    var max = insts.map(function (i) { return i.end; }).sort()[0];
    $("newStart").min = min;
    $("newStart").max = max;
  }
  function syncProp() {
    var on = $("newProp").checked;
    ["propDaily", "propMax", "propTarget"].forEach(function (id) { $(id).disabled = !on; });
  }
  function fillForm() {
    $("newSymbols").innerHTML = manifest.instruments.map(function (i, k) {
      // A chip over the checkbox: the box stays the control and covers the chip; the chip shows its state.
      return '<label class="chip"><input type="checkbox" name="sym" value="' + esc(i.symbol) + '"' + (k === 0 ? " checked" : "") + " />" + esc(i.symbol) + "</label>";
    }).join("");
    $("newCosts").innerHTML = Object.keys(Co.PRESETS).filter(function (k) { return k !== "custom"; }).map(function (k) {
      return '<option value="' + esc(k) + '">' + esc(Co.PRESETS[k].label) + "</option>";
    }).join("");
    $("newStart").value = defaultDate(manifest.instruments[0]);
    syncDateRange();
    syncProp();
  }
  function pct(id) { var t = String($(id).value).trim(); return t === "" ? NaN : Number(t); }

  function readForm() {
    var name = $("newName").value.trim();
    if (!name) return { error: "Give the session a name." };
    var balance = Number(String($("newBalance").value).trim());
    if (!isFinite(balance) || !(balance > 0)) return { error: "The starting balance must be above 0." };
    var symbols = chosen();
    if (!symbols.length) return { error: "Pick at least one instrument." };
    var date = $("newStart").value;
    if (!date) return { error: "Pick a start date." };
    for (var i = 0; i < symbols.length; i++) {
      var inst = D.instrument(symbols[i]);
      if (!inst || date < inst.start || date > inst.end || inst.months.indexOf(date.slice(0, 7)) === -1) {
        return { error: symbols[i] + " has data from " + (inst ? inst.start + " to " + inst.end : "—") + "; pick a start date inside that range." };
      }
    }
    var prop = null;
    if ($("newProp").checked) {
      var daily = pct("propDaily"), max = pct("propMax"), target = pct("propTarget");
      if (!(daily > 0 && daily <= 100)) return { error: "Daily loss must be above 0 and at most 100." };
      if (!(max > 0 && max <= 100)) return { error: "Max loss must be above 0 and at most 100." };
      if (!(target >= 0)) return { error: "The profit target must be 0 or more." };
      prop = { dailyLossPct: daily / 100, maxLossPct: max / 100, targetPct: target / 100 };
    }
    return { opts: { name: name, startBalance: balance, symbols: symbols, start: date, costs: $("newCosts").value, prop: prop,
      strategyId: $("newStrategy").value || null } };
  }
  function create() {
    var r = readForm();
    $("newError").textContent = r.error || "";
    if (r.error) return;
    try { Se.create(storage, r.opts); } catch (e) { $("newError").textContent = e.message; return; }
    $("newName").value = "";
    render();
  }

  /* --- the list ------------------------------------------------------------ */
  /* The running net $ trade by trade, from zero, as a 120x36 line; numbers only. Legacy rows add
     nothing, as in the Net figure. Fewer than two trades: no line. */
  function spark(id, net) {
    var s = Se.get(storage, id), j = s && Array.isArray(s.journal) ? s.journal : [], v = [0], lo = 0, hi = 0, i, c;
    if (j.length < 2) return "";
    for (i = 0; i < j.length; i++) {
      c = v[i] + (j[i].legacy ? 0 : Number(j[i].cash) || 0);
      v.push(c);
      if (c < lo) lo = c;
      if (c > hi) hi = c;
    }
    if (hi === lo) hi = lo + 1;
    return '<svg class="spark ' + (net < 0 ? "dn" : "up") + '" viewBox="0 0 120 36" width="120" height="36" aria-hidden="true" focusable="false">' +
      '<polyline points="' + v.map(function (x, k) {
        return (Math.round(k / (v.length - 1) * 1180) / 10) + "," + (Math.round((2 + (hi - x) / (hi - lo) * 32) * 10) / 10);
      }).join(" ") + '" /></svg>';
  }
  function card(r) {
    var meta = [];
    if (r.symbols.length) meta.push(esc(r.symbols.join(", ")));
    // The clock is set when the session first opens: M1 or M5 for good.
    var clk = r.clock === "m1" || r.clock === "m5" ? ' <span class="clk">' + r.clock.toUpperCase() + "</span>" : "";
    meta.push(esc(r.start || "no start date") + clk);
    meta.push(r.trades + (r.trades === 1 ? " trade" : " trades"));
    meta.push('<span class="' + (r.net < 0 ? "neg" : r.net > 0 ? "pos" : "") + '">' + money(r.net) + "</span>");
    meta.push("from " + plain(r.startBalance));
    var checklist = null;
    var strategyOpts = '<option value="">No checklist</option>' + Se.strategies(storage).map(function (x) {
      if (x.id === r.strategyId) checklist = x.name;
      return '<option value="' + esc(x.id) + '"' + (x.id === r.strategyId ? " selected" : "") + ">" + esc(x.name) + "</option>";
    }).join("");
    var tone = r.status === "failed" ? " dn" : r.status === "passed" ? " up" : "";
    var badge = r.status ? '<span class="tag badge ' + esc(r.status) + tone + '">Prop · ' + esc(r.status) + "</span>" : "";
    var cur = r.current ? '<span class="tag am">Current</span>' : "";
    function fig(cap, val, cls) { return '<div><span class="cap">' + cap + "</span><b" + (cls ? ' class="' + cls + '"' : "") + ">" + val + "</b></div>"; }
    return '<article class="card sess" data-id="' + esc(r.id) + '"' + (r.current ? ' aria-current="true"' : "") + ">" +
      '<div class="sesshead"><h3 class="sname">' + esc(r.name) + "</h3>" + cur + badge + spark(r.id, r.net) + "</div>" +
      '<p class="smeta">' + meta.join(" · ") + "</p>" +
      '<div class="stats">' +
      fig("Trades", String(r.trades)) +
      fig("Net", money(r.net), r.net < 0 ? "neg" : r.net > 0 ? "pos" : "") +
      fig("Balance", cents(r.startBalance + r.net)) +
      fig("Checklist", checklist == null ? "None" : esc(checklist), checklist == null ? "word none" : "word") +
      "</div>" +
      '<label class="sstrat">Checklist <select data-act="strategy" aria-label="Checklist for ' + esc(r.name) + '">' + strategyOpts + "</select></label>" +
      '<div class="sessact">' +
      '<button data-act="open" class="btn' + (r.current ? " pri" : "") + '" type="button">Open</button>' +
      '<button data-act="rename" class="btn ghost" type="button">Rename</button>' +
      '<button data-act="duplicate" class="btn ghost" type="button">Duplicate</button>' +
      '<button data-act="export" class="btn ghost" type="button">' + icon("download") + "Export</button>" +
      '<span class="grow"></span>' +
      '<button data-act="delete" class="btn quiet-danger" type="button">Delete</button>' +
      "</div></article>";
  }
  function render() {
    var rows = Se.list(storage);
    $("sessList").innerHTML = rows.length ? rows.map(card).join("") :
      '<p class="empty card">No sessions yet. Create one with the New session card.</p>';
    // The meter fills towards the point where the page starts warning (Se.QUOTA_WARN).
    var q = Se.quota(storage), full = Math.min(100, Math.round(q / Se.QUOTA_WARN * 100)), over = Se.overQuota(storage);
    $("quota").textContent = (q / (1024 * 1024)).toFixed(1) + " MB used";
    $("quotaMeter").setAttribute("aria-valuenow", String(full));
    $("quotaMeter").firstChild.style.width = Math.max(full, q > 0 ? 1 : 0) + "%";
    $("quotaMeter").classList.toggle("over", over);
    $("quotaWarn").hidden = !over;
  }

  /* --- strategies ------------------------------------------------------------ */
  function renderStrategies() {
    var list = Se.strategies(storage);
    $("stratList").innerHTML = list.length ? list.map(function (s) {
      return '<article class="card strat" data-id="' + esc(s.id) + '"><div class="sesshead"><h3 class="stname">' + esc(s.name) + "</h3>" +
        '<span class="grow"></span><button data-act="edit" class="btn sm ghost" type="button">Edit</button>' +
        '<button data-act="delete" class="btn sm quiet-danger" type="button">Delete</button></div>' +
        '<ul class="rules">' + s.rules.map(function (r) {
          return '<li class="rule' + (r.required ? " is-req" : "") + '"><span class="tick" aria-hidden="true">' + (r.required ? icon("check") : "") + "</span>" +
            "<span>" + esc(r.text) + "</span>" + (r.required ? '<span class="tag am req">Required</span>' : "") + "</li>";
        }).join("") + "</ul></article>";
    }).join("") : '<p class="empty">No strategies yet. Add one below.</p>';
    var pick = $("newStrategy"), keep = pick.value;
    pick.innerHTML = '<option value="">No checklist</option>' + list.map(function (s) {
      return '<option value="' + esc(s.id) + '">' + esc(s.name) + "</option>";
    }).join("");
    pick.value = list.some(function (s) { return s.id === keep; }) ? keep : "";
  }
  function clearStrategyForm() {
    editing = null;
    $("stratName").value = "";
    $("stratRules").value = "";
    $("stratError").textContent = "";
    $("stratSave").textContent = "Save strategy";
  }
  function saveStrategy() {
    try {
      Se.saveStrategy(storage, { id: editing ? editing.id : undefined, name: $("stratName").value,
        rules: Se.parseRules($("stratRules").value, editing ? editing.rules : null) });
    } catch (e) {
      $("stratError").textContent = e.message;
      return;
    }
    clearStrategyForm();
    renderStrategies();
    render();
  }
  function onStrategyAction(ev) {
    var btn = ev.target.closest("button[data-act]");
    var art = btn && btn.closest("article.strat");
    var s = art && Se.strategy(storage, art.getAttribute("data-id"));
    if (!s) return;
    if (btn.getAttribute("data-act") === "edit") {
      editing = { id: s.id, rules: s.rules };
      $("stratName").value = s.name;
      $("stratRules").value = Se.rulesText(s);
      $("stratError").textContent = "";
      $("stratSave").textContent = "Update strategy";
      $("stratName").focus();
    } else {
      UI.confirm({ title: "Delete the strategy “" + s.name + "”?", text: "Sessions that use it lose their checklist; trades already taken keep their ticks.", ok: "Delete strategy", danger: true }).then(function (yes) {
        if (!yes) return;
        Se.removeStrategy(storage, s.id);
        Se.list(storage).forEach(function (r) { if (r.strategyId === s.id) setStrategy(r.id, null); });
        if (editing && editing.id === s.id) clearStrategyForm();
        renderStrategies();
        render();
      });
    }
  }
  function setStrategy(id, strategyId) {
    var s = Se.get(storage, id);
    if (!s) return;
    s.strategyId = strategyId || null;
    St.save(storage, s, true);
  }

  function slug(name) {
    return String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "session";
  }
  function download(id) {
    var s = Se.get(storage, id);
    if (!s) return;
    var blob = new Blob([Se.exportJson(s)], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "smc-replay-" + slug(s.name) + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
  }

  function onAction(ev) {
    var btn = ev.target.closest("button[data-act]");
    if (!btn) return;
    var art = btn.closest("article.sess");
    var id = art && art.getAttribute("data-id");
    if (!id) return;
    var act = btn.getAttribute("data-act");
    if (act === "open") {
      Se.setCurrent(storage, id);
      location.href = "../";
    } else if (act === "rename") {
      var s = Se.get(storage, id);
      if (!s) return;
      renaming = id;
      $("renameInput").value = s.name;
      $("renameError").textContent = "";
      $("renameDlg").showModal();
      $("renameInput").select();
    } else if (act === "duplicate") {
      $("importError").textContent = "";
      try { Se.duplicate(storage, id); } catch (e) { $("importError").textContent = e.message; return; }
      render();
    } else if (act === "export") {
      download(id);
    } else if (act === "delete") {
      var t = Se.get(storage, id);
      if (!t) return;
      UI.confirm({ title: "Delete “" + t.name + "”?", text: "Its " + t.journal.length + (t.journal.length === 1 ? " trade goes" : " trades go") + " with it. This cannot be undone.", ok: "Delete session", danger: true }).then(function (yes) {
        if (!yes) return;
        Se.remove(storage, id, true);
        if (window.ReplayShots) window.ReplayShots.removeSession(id).catch(function () {});
        render();
      });
    }
  }

  function renameOk() {
    try {
      Se.rename(storage, renaming, $("renameInput").value);
    } catch (e) {
      $("renameError").textContent = e.message;
      return;
    }
    $("renameDlg").close();
    render();
  }

  async function onImport() {
    var input = $("importFile");
    var file = input.files && input.files[0];
    $("importError").textContent = "";
    if (!file) return;
    try {
      Se.importJson(storage, await file.text());
      render();
    } catch (e) {
      $("importError").textContent = e.message;
    }
    input.value = "";
  }

  /* The drop zone hands a dropped file to the file input, as if it had been picked there. */
  function wireDrop() {
    var zone = document.querySelector("label.dropzone"), input = $("importFile");
    if (!zone) return;
    if (window.Icons) window.Icons.fill(zone);
    function over(on) { zone.classList.toggle("is-over", on); }
    function files(ev) { return !!(ev.dataTransfer && Array.prototype.indexOf.call(ev.dataTransfer.types || [], "Files") !== -1); }
    // A file dropped anywhere else on the page would replace the page with the file: a near miss loses the form.
    window.addEventListener("dragover", function (ev) { if (files(ev)) ev.preventDefault(); });
    window.addEventListener("drop", function (ev) { if (files(ev)) ev.preventDefault(); });
    zone.addEventListener("dragenter", function (ev) { if (!files(ev)) return; ev.preventDefault(); over(true); });
    zone.addEventListener("dragover", function (ev) { if (!files(ev)) return; ev.preventDefault(); ev.dataTransfer.dropEffect = "copy"; over(true); });
    zone.addEventListener("dragleave", function (ev) { if (!zone.contains(ev.relatedTarget)) over(false); });
    zone.addEventListener("drop", function (ev) {
      ev.preventDefault();
      over(false);
      var files = ev.dataTransfer && ev.dataTransfer.files;
      if (!files || !files.length) return;
      try { input.files = files; } catch (e) { return; }
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  async function boot() {
    render();
    renderStrategies();
    $("sessList").addEventListener("click", onAction);
    $("sessList").addEventListener("change", function (ev) {
      var sel = ev.target.closest("select[data-act=strategy]");
      var art = sel && sel.closest("article.sess");
      if (art) setStrategy(art.getAttribute("data-id"), sel.value);
    });
    $("stratList").addEventListener("click", onStrategyAction);
    $("stratSave").onclick = saveStrategy;
    $("stratCancel").onclick = clearStrategyForm;
    $("createBtn").onclick = create;
    $("newProp").onchange = syncProp;
    $("newSymbols").addEventListener("change", syncDateRange);
    $("renameOk").onclick = renameOk;
    $("renameCancel").onclick = function () { $("renameDlg").close(); };
    if (window.Icons) window.Icons.fill($("renameDlg"));
    /* A primary press outside the dialog (on the backdrop) closes it, as the workspace's dialogs do. */
    $("renameDlg").addEventListener("pointerdown", function (e) {
      var r = this.getBoundingClientRect();
      if (e.button === 0 && e.target === this && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) this.close();
    });
    $("renameInput").addEventListener("keydown", function (ev) { if (ev.key === "Enter") { ev.preventDefault(); renameOk(); } });
    $("importFile").addEventListener("change", onImport);
    wireDrop();
    try {
      manifest = await D.init();
      fillForm();
    } catch (e) {
      $("newError").textContent = "Could not load the instrument list; sessions cannot be created right now.";
      $("createBtn").disabled = true;
    }
  }
  boot();
})();
