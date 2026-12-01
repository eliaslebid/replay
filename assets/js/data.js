/* ==========================================================================
   SMC Replay — data layer.

   Loads the static manifest and the delta-encoded monthly chunks produced by
   scripts/build_replay_data.py, and folds the M5 base series into whatever
   timeframe the chart is showing. M5 always stays the replay clock: higher
   timeframes are a view, never a separate data source, so a bar can never
   disagree with the bars it is made of.
   ========================================================================== */

(function (root) {
  var api = (function () {
  "use strict";

  var BASE = "../data/"; // app lives at /app/, data at /data/
  var manifest = null;
  var chunks = new Map(); // "SYMBOL/YYYY-MM" -> bar array
  var inflight = new Map();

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

  function instrument(symbol) {
    if (!manifest) return null;
    for (var i = 0; i < manifest.instruments.length; i++) {
      if (manifest.instruments[i].symbol === symbol) return manifest.instruments[i];
    }
    return null;
  }

  function timeframe(id) {
    var list = (manifest && manifest.timeframes) || [];
    for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
    return { id: "5m", label: "M5", seconds: 300 };
  }

  /* --- chunk loading ----------------------------------------------------- */

  function monthKey(symbol, month) {
    return symbol + "/" + month;
  }

  async function loadChunk(symbol, month) {
    var key = monthKey(symbol, month);
    if (chunks.has(key)) return chunks.get(key);
    if (inflight.has(key)) return inflight.get(key);

    // Only a successful decode is cached; a failed fetch returns [] this time and
    // is retried on the next call instead of hiding the month for the whole visit.
    var job = fetch(BASE + symbol + "/" + month + ".json")
      .then(function (res) {
        if (!res.ok) return null;
        return res.json().then(decodeMonth);
      })
      .catch(function () {
        return null;
      })
      .then(function (bars) {
        inflight.delete(key);
        if (!bars) return [];
        chunks.set(key, bars);
        return bars;
      });
    inflight.set(key, job);
    return job;
  }

  /* The month after `month` that the instrument actually has, or null. */
  function nextMonth(symbol, month) {
    var inst = instrument(symbol);
    var nm = shiftMonth(month, 1);
    return inst && inst.months.indexOf(nm) !== -1 ? nm : null;
  }

  function shiftMonth(month, delta) {
    var parts = month.split("-");
    var d = new Date(Date.UTC(+parts[0], +parts[1] - 1 + delta, 1));
    return d.getUTCFullYear() + "-" + String(d.getUTCMonth() + 1).padStart(2, "0");
  }

  /* Load `month` plus neighbours: one behind for higher-timeframe context,
     two ahead so a trade opened late in the window can still resolve. */
  async function loadWindow(symbol, month, back, forward) {
    var inst = instrument(symbol);
    if (!inst) throw new Error("unknown instrument " + symbol);
    var wanted = [];
    for (var d = -(back || 1); d <= (forward === undefined ? 2 : forward); d++) {
      var m = shiftMonth(month, d);
      if (inst.months.indexOf(m) !== -1) wanted.push(m);
    }
    var loaded = await Promise.all(
      wanted.map(function (m) {
        return loadChunk(symbol, m);
      })
    );
    var bars = [];
    for (var i = 0; i < loaded.length; i++) bars = bars.concat(loaded[i]);
    return bars;
  }

  /* --- timeframe folding -------------------------------------------------- */

  /* Fold M5 bars into `seconds` buckets. Buckets are anchored to UTC, so a D1
     bar is a UTC day — stated plainly in the docs rather than silently
     approximating the 17:00 New York rollover. A partial trailing bucket is
     emitted: during replay the newest higher-timeframe bar is still forming,
     which is exactly what a live chart shows. */
  function aggregate(bars, seconds) {
    if (!seconds || seconds <= 300) return bars;
    var out = [];
    var cur = null;
    var bucket = null;
    for (var i = 0; i < bars.length; i++) {
      var b = bars[i];
      var key = Math.floor(b.time / seconds);
      if (key !== bucket) {
        if (cur) out.push(cur);
        bucket = key;
        cur = {
          time: key * seconds,
          open: b.open,
          high: b.high,
          low: b.low,
          close: b.close,
          session: b.session,
          volume: b.volume,
        };
      } else {
        if (b.high > cur.high) cur.high = b.high;
        if (b.low < cur.low) cur.low = b.low;
        cur.close = b.close;
        if (!cur.session && b.session) cur.session = b.session;
        if (b.volume != null) cur.volume = (cur.volume || 0) + b.volume;
      }
    }
    if (cur) out.push(cur);
    return out;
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
    timeframe: timeframe,
    loadWindow: loadWindow,
    aggregate: aggregate,
    pipValue: pipValue,
    decodeMonth: decodeMonth,
    shiftMonth: shiftMonth,
    nextMonth: nextMonth,
    loadChunk: loadChunk,
  };
  })();
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ReplayData = api;
})(this);
