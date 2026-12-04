/* Chart snapshots of closed trades, in IndexedDB (they are far too big for localStorage).
   One object store, keyed "<sessionId>:<row key>". Browser only. */
(function (root) {
  "use strict";
  var DB = "smcreplay-shots", STORE = "shots", MAX_W = 960;
  var opening = null;

  function open() {
    if (opening) return opening;
    opening = new Promise(function (resolve, reject) {
      if (!root.indexedDB) { reject(new Error("IndexedDB is unavailable")); return; }
      var req = root.indexedDB.open(DB, 1);
      req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error("IndexedDB failed to open")); };
    });
    opening.catch(function () { opening = null; });
    return opening;
  }
  function run(mode, fn) {
    return open().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(STORE, mode), req = fn(tx.objectStore(STORE));
        tx.oncomplete = function () { resolve(req ? req.result : undefined); };
        tx.onerror = tx.onabort = function () { reject(tx.error || new Error("IndexedDB write failed")); };
      });
    });
  }
  function range(sessionId) { return root.IDBKeyRange.bound(sessionId + ":", sessionId + ":￿"); }
  function key(sessionId, row) {
    return sessionId + ":" + (row.key || ((row.id != null ? row.id : "x") + "@" + row.exitTime));
  }
  function put(k, blob) { return run("readwrite", function (s) { return s.put(blob, k); }); }
  function get(k) { return run("readonly", function (s) { return s.get(k); }); }
  function count(sessionId) { return run("readonly", function (s) { return s.count(range(sessionId)); }); }
  function removeSession(sessionId) { return run("readwrite", function (s) { return s.delete(range(sessionId)); }); }

  function shrink(dataUrl) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var k = Math.min(1, MAX_W / img.width), c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(img.width * k));
        c.height = Math.max(1, Math.round(img.height * k));
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        c.toBlob(function (b) { if (b) resolve(b); else reject(new Error("snapshot failed")); }, "image/png");
      };
      img.onerror = function () { reject(new Error("snapshot failed")); };
      img.src = dataUrl;
    });
  }

  root.ReplayShots = { key: key, put: put, get: get, count: count, removeSession: removeSession, shrink: shrink, MAX_W: MAX_W };
})(this);
