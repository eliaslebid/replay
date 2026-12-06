/* ==========================================================================
   SMC Replay — data layer.

   Loads the static manifest and the delta-encoded monthly chunks produced by
   scripts/build_replay_data.py, and folds the clock's base series into whatever
   timeframe the chart is showing. The clock is M1 where every symbol of the
   session has 1-minute bars, M5 otherwise. Higher timeframes are a view, never
   a separate data source, so a bar can never disagree with the bars it is made of.
   ========================================================================== */

(function (root) {
  var api = (function () {
  "use strict";
  var T = typeof module !== "undefined" && module.exports ? require("./transform.js") : root.ReplayTransform;

  // The app lives at /app/, its sub-pages at /app/<name>/; those set REPLAY_ROOT to "../../".
  var BASE = (typeof root.REPLAY_ROOT === "string" ? root.REPLAY_ROOT : "../") + "data/";
  var manifest = null;
  var chunks = new Map(); // "SYMBOL/YYYY-MM" (M5) or "SYMBOL/m1/YYYY-MM" -> bar array
  var inflight = new Map();
  var vdigits = {};       // symbol -> volume decimals of its chunks

  /* --- decoding ---------------------------------------------------------- */

  // Every column is stored as deltas against its own previous value.
  function undelta(seq) {
    var out = new Array(seq.length);
    var run = 0;
    for (var i = 0; i < seq.length; i++) {
      run += seq[i];
      out[i] = run;
    }
    return out;
  }

  function decodeMonth(payload) {
    var t = undelta(payload.t);
    var o = undelta(payload.o);
    var h = undelta(payload.h);
    var l = undelta(payload.l);
    var c = undelta(payload.c);
    var scale = Math.pow(10, payload.digits);
    var tf = payload.tf;
    var z = payload.z;
    var v = payload.v ? undelta(payload.v) : null;
    var vscale = Math.pow(10, payload.vd || 0);
    var bars = new Array(payload.bars);
    for (var i = 0; i < payload.bars; i++) {
      bars[i] = {
        time: t[i] * tf,
        open: o[i] / scale,
        high: h[i] / scale,
        low: l[i] / scale,
        close: c[i] / scale,
        session: z.charCodeAt(i) - 48, // 0 none, 1 London, 2 New York
      };
      if (v) bars[i].volume = Math.round((v[i] / vscale) * 1e5) / 1e5;
    }
    return bars;
  }

  /* --- manifest ---------------------------------------------------------- */

  async function init() {
    if (manifest) return manifest;
    var res = await fetch(BASE + "manifest.json");
    if (!res.ok) throw new Error("could not load the instrument manifest");
    manifest = await res.json();
    return manifest;
  }

  /* A tradable instrument or the reference one, by symbol. */
  function instrument(symbol) {
    if (!manifest) return null;
    var lists = [manifest.instruments, manifest.reference || []];
    for (var k = 0; k < lists.length; k++) {
      for (var i = 0; i < lists[k].length; i++) if (lists[k][i].symbol === symbol) return lists[k][i];
    }
    return null;
  }
  /* The reference instrument (the dollar index): charted beside a symbol for comparison,
     never traded, and not in `manifest.instruments`. Null when the data set has none. */
  function reference() {
    return (manifest && manifest.reference && manifest.reference[0]) || null;
  }

  function timeframe(id) {
    var list = (manifest && manifest.timeframes) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return { id: "5m", label: "M5", seconds: 300 };
  }

  /* --- chunk loading ----------------------------------------------------- */

  function monthKey(symbol, month, tf) {
    return symbol + "/" + (tf === "1m" ? "m1/" : "") + month;
  }

  /* Whether the instrument has an M1 file for `month` ("YYYY-MM"): from m1_start's month
     through m1_end, or through its last M5 month when the manifest has no m1_end (before
     0.7.0's last data refresh). A refresh whose M1 step failed leaves m1_end where it was. */
  function m1Month(inst, month) {
    if (!inst || !inst.m1 || !inst.m1_start || inst.months.indexOf(month) === -1) return false;
    return month >= inst.m1_start.slice(0, 7) && (!inst.m1_end || month <= inst.m1_end);
  }
  /* Whether the manifest lists `month` for the symbol at `tf` (true while it is not loaded). */
  function listed(symbol, month, tf) {
    if (!manifest) return true;
    var inst = instrument(symbol);
    if (tf === "1m") return m1Month(inst, month);
    return !!inst && inst.months.indexOf(month) !== -1;
  }

  var RETRY_MS = 400;
  function wait(ms) { return new Promise(function (done) { setTimeout(done, ms); }); }

  /* `tf` is "1m" for the M1 months; anything else is M5. A month the manifest does not list
     that is not there (404) is an empty month. Any other failure is fetched once more after
     a short wait, then rejects: a session never opens or runs on with a silent hole in its
     bars. Only a successful decode is cached, so a later call tries again. */
  async function loadChunk(symbol, month, tf) {
    var key = monthKey(symbol, month, tf);
    if (chunks.has(key)) return chunks.get(key);
    if (inflight.has(key)) return inflight.get(key);

    function attempt() {
      return fetch(BASE + key + ".json").then(function (res) {
        if (res.status === 404 && !listed(symbol, month, tf)) return null;
        if (!res.ok) throw new Error("HTTP " + res.status);
        return res.json().then(function (payload) {
          vdigits[symbol] = payload.vd || 0;
          return decodeMonth(payload);
        });
      });
    }
    var job = attempt()
      .catch(function () { return wait(RETRY_MS).then(attempt); })
      .then(function (bars) {
        inflight.delete(key);
        if (!bars) return [];
        chunks.set(key, bars);
        return bars;
      }, function (err) {
        inflight.delete(key);
        throw new Error("could not load " + key + " (" + (err && err.message ? err.message : err) + ")");
      });
    inflight.set(key, job);
    return job;
  }

  /* Decimal places of the feed volume (the chunk's `vd`): 2 for FX, 5 for gold. */
  function volumeDigits(symbol) { return vdigits[symbol] || 0; }

  /* The month after `month` that the instrument actually has at `tf` ("1m": an M1 month), or null. */
  function nextMonth(symbol, month, tf) {
    var nm = shiftMonth(month, 1);
    return listed(symbol, nm, tf) && instrument(symbol) ? nm : null;
  }

  function shiftMonth(month, delta) {
    var parts = month.split("-");
    var d = new Date(Date.UTC(+parts[0], +parts[1] - 1 + delta, 1));
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
  }

  /* Load `month` plus neighbours: one behind for higher-timeframe context,
     two ahead so a trade opened late in the window can still resolve. */
  async function loadWindow(symbol, month, back, forward, tf) {
    var inst = instrument(symbol);
    if (!inst) throw new Error("unknown instrument " + symbol);
    var wanted = [];
    for (var d = -(back == null ? 1 : back); d <= (forward === undefined ? 2 : forward); d++) {
      var m = shiftMonth(month, d);
      if (tf === "1m" ? m1Month(inst, m) : inst.months.indexOf(m) !== -1) wanted.push(m);
    }
    var loaded = await Promise.all(
      wanted.map(function (m) {
        return loadChunk(symbol, m, tf);
      })
    );
    var bars = [];
    for (var i = 0; i < loaded.length; i++) bars = bars.concat(loaded[i]);
    return bars;
  }

  /* --- timeframe folding -------------------------------------------------- */

  /* Fold the clock's bars into the display timeframe (see transform.js for the anchoring
     rules). `base` is the bars' own length in seconds (300 when omitted). A partial
     trailing bucket is emitted: during replay the newest higher-timeframe bar is still
     forming, exactly as a live chart shows it. */
  function aggregate(bars, unit, base) {
    if (!unit || unit === (base || 300)) return bars;
    return T.fold(bars, unit);
  }

  /* --- the clock ----------------------------------------------------------- */

  /* True when the instrument ships 1-minute bars for `dateStr` (YYYY-MM-DD): on or after
     m1_start and in a month no later than m1_end. */
  function hasM1(symbol, dateStr) {
    var inst = instrument(symbol);
    return !!(inst && inst.m1 && inst.m1_start && dateStr >= inst.m1_start &&
      (!inst.m1_end || dateStr.slice(0, 7) <= inst.m1_end));
  }
  /* One clock per session: M1 only when every symbol has it from the start date. */
  function clockFor(symbols, dateStr) {
    if (!symbols.length) return "m5";
    for (var i = 0; i < symbols.length; i++) if (!hasM1(symbols[i], dateStr)) return "m5";
    return "m1";
  }
  /* The last of `bars` (each `len` seconds long) that has closed by the close of the clock
     bar at `clockTs` (`clockLen` seconds long); -1 when none has. A series that is not the
     session's own (the reference instrument) is revealed by this rule, so a longer bar
     never shows before its last minute is over. */
  function closedIdx(bars, len, clockTs, clockLen) {
    var limit = clockTs + clockLen - len, lo = 0, hi = bars.length - 1, ans = -1;
    while (lo <= hi) {
      var mid = (lo + hi) >> 1;
      if (bars[mid].time <= limit) { ans = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return ans;
  }
  function baseSeconds(clock) { return clock === "m1" ? 60 : 300; }
  function tfOf(clock) { return clock === "m1" ? "1m" : "5m"; }
  /* The chart timeframes a session on `clock` can show: the sub-M5 ones need M1 bars. */
  function timeframes(clock) {
    var list = (manifest && manifest.timeframes) || [];
    return clock === "m1" ? list.slice() : list.filter(function (t) { return !t.m1; });
  }

  /* --- instrument maths --------------------------------------------------- */

  /* Value of one pip for one standard lot, in account currency (USD).
     For USD-quoted pairs it is constant; for USD-base pairs (USDJPY, USDCAD)
     it depends on the live rate, so pass the current price. */
  function pipValue(inst, price) {
    var raw = inst.pip * inst.contract;
    if (inst.quote === "USD") return raw;
    return price ? raw / price : raw;
  }

  return {
    init: init,
    get manifest() {
      return manifest;
    },
    instrument: instrument,
    reference: reference,
    closedIdx: closedIdx,
    timeframe: timeframe,
    loadWindow: loadWindow,
    aggregate: aggregate,
    hasM1: hasM1,
    clockFor: clockFor,
    baseSeconds: baseSeconds,
    tfOf: tfOf,
    timeframes: timeframes,
    pipValue: pipValue,
    decodeMonth: decodeMonth,
    shiftMonth: shiftMonth,
    nextMonth: nextMonth,
    loadChunk: loadChunk,
    volumeDigits: volumeDigits,
  };
  })();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayData = api;
})(this);
