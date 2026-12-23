/*
 * BYOG batch 8: storage indicator + "Manage storage".
 *
 * Shows roughly how much browser storage BYOG uses for its own data:
 *   - recent games      (IndexedDB "byog-recent")
 *   - remembered game   (IndexedDB "byog-last-game")
 *   - saved progress    (IndexedDB "byog-saves" + sessionStorage "byog-saves-session:*")
 * and lets the user clear stored games and/or saves, with confirmation.
 * Only BYOG's own databases and keys are touched; Spotify and other site
 * storage are never read or changed.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  // Never create a database that does not exist yet: opening a missing DB would
  // create it without its object store and break the feature that owns it.
  async function exists(name) {
    try {
      if (indexedDB.databases) {
        var list = await indexedDB.databases();
        return list.some(function (d) { return d.name === name; });
      }
    } catch (e) {}
    return false; // can't tell safely: skip rather than risk creating it
  }
  function openExisting(name) {
    return exists(name).then(function (ok) { return ok ? openRaw(name) : null; });
  }
  function openRaw(name) {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open(name);
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  function sizeOf(v) {
    try {
      if (v == null) return 0;
      if (v instanceof ArrayBuffer) return v.byteLength;
      if (typeof Blob !== 'undefined' && v instanceof Blob) return v.size;
      if (ArrayBuffer.isView(v)) return v.byteLength;
      if (typeof v === 'string') return v.length * 2;
      if (typeof v === 'object') return Object.keys(v).reduce(function (n, k) { return n + k.length * 2 + sizeOf(v[k]); }, 0);
      return 8;
    } catch (e) { return 0; }
  }
  async function dbStats(name, store) {
    var db = await openExisting(name);
    if (!db) return { bytes: 0, count: 0 };
    if (!db.objectStoreNames.contains(store)) { db.close(); return { bytes: 0, count: 0 }; }
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(store, 'readonly');
        var os = tx.objectStore(store);
        var vals = os.getAll(), keys = os.getAllKeys();
        tx.oncomplete = function () {
          var bytes = 0;
          (vals.result || []).forEach(function (v) { bytes += sizeOf(v); });
          (keys.result || []).forEach(function (k) { bytes += sizeOf(k); });
          db.close();
          resolve({ bytes: bytes, count: (vals.result || []).length });
        };
        tx.onerror = tx.onabort = function () { db.close(); resolve({ bytes: 0, count: 0 }); };
      } catch (e) { db.close(); resolve({ bytes: 0, count: 0 }); }
    });
  }
  async function dbClear(name, store) {
    var db = await openExisting(name);
    if (!db) return;
    if (!db.objectStoreNames.contains(store)) { db.close(); return; }
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(store, 'readwrite');
        tx.objectStore(store).clear();
        tx.oncomplete = tx.onerror = tx.onabort = function () { db.close(); resolve(); };
      } catch (e) { db.close(); resolve(); }
    });
  }
  function sessionKeys() {
    var keys = [];
    try {
      for (var i = 0; i < sessionStorage.length; i++) {
        var k = sessionStorage.key(i);
        if (k && k.indexOf('byog-saves-session:') === 0) keys.push(k);
      }
    } catch (e) {}
    return keys;
  }
  function sessionBytes() {
    var n = 0;
    sessionKeys().forEach(function (k) { try { n += (k.length + (sessionStorage.getItem(k) || '').length) * 2; } catch (e) {} });
    return n;
  }
  async function stats() {
    var recent = await dbStats('byog-recent', 'games');
    var last = await dbStats('byog-last-game', 'last');
    var saves = await dbStats('byog-saves', 'games');
    var sb = sessionBytes();
    return {
      games: recent.bytes + last.bytes,
      saves: saves.bytes + sb,
      total: recent.bytes + last.bytes + saves.bytes + sb,
      recentCount: recent.count,
      saveCount: saves.count
    };
  }
  // Also used by the desktop's Settings (js/byog-os-care.js). The page must reload after clearing: other scripts hold copies.
  window.BYOG_STORAGE = Object.freeze({
    sizeOf: sizeOf, stats: stats,
    clearGames: async function () { await dbClear('byog-recent', 'games'); await dbClear('byog-last-game', 'last'); },
    clearSaves: async function () { await dbClear('byog-saves', 'games'); sessionKeys().forEach(function (k) { try { sessionStorage.removeItem(k); } catch (e) {} }); }
  });
  function fmt(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB';
    return (bytes / 1048576).toFixed(1) + ' MB';
  }

  function init() {
    var frame = document.getElementById('game-frame');
    var input = document.getElementById('game-file-input');
    if (!frame || !input || !window.indexedDB) return;

    var bar = document.createElement('div');
    bar.id = 'byog-storage';
    bar.className = 'byog-storage';
    var text = document.createElement('span');
    text.className = 'byog-storage-text';
    var manage = document.createElement('button');
    manage.type = 'button';
    manage.id = 'byog-storage-manage';
    manage.className = 'byog-recent-clear';
    manage.textContent = 'Manage storage';
    manage.setAttribute('aria-expanded', 'false');
    manage.setAttribute('aria-controls', 'byog-storage-panel');
    bar.appendChild(text);
    bar.appendChild(manage);

    var panel = document.createElement('div');
    panel.id = 'byog-storage-panel';
    panel.className = 'byog-storage-panel';
    panel.hidden = true;
    var detail = document.createElement('p');
    detail.className = 'byog-storage-detail';
    var mkBtn = function (id, label, title) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = id;
      b.className = 'load-game-btn load-game-btn--compact';
      b.textContent = label;
      b.title = title;
      return b;
    };
    var clearGames = mkBtn('byog-storage-clear-games', 'Clear stored games', 'Remove recent games and the remembered last game (saves are kept)');
    var clearSaves = mkBtn('byog-storage-clear-saves', 'Clear all saves', 'Delete saved progress for every game');
    var clearAll = mkBtn('byog-storage-clear-all', 'Clear all BYOG data', 'Remove stored games and all saves');
    panel.appendChild(detail);
    panel.appendChild(clearGames);
    panel.appendChild(clearSaves);
    panel.appendChild(clearAll);
    frame.appendChild(bar);
    frame.appendChild(panel);

    var refreshTimer = null;
    async function refresh() {
      var s = await stats();
      text.textContent = 'BYOG storage: about ' + fmt(s.total);
      detail.textContent = 'Stored games (Recent + last game): about ' + fmt(s.games) +
        ' · Saved progress: about ' + fmt(s.saves) + ' in ' + s.saveCount + ' game' + (s.saveCount === 1 ? '' : 's') +
        '. Sizes are approximate.';
    }
    function scheduleRefresh() { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 800); }

    manage.addEventListener('click', function () {
      panel.hidden = !panel.hidden;
      manage.setAttribute('aria-expanded', String(!panel.hidden));
      if (!panel.hidden) refresh();
    });

    clearGames.addEventListener('click', async function () {
      if (!window.confirm('Remove all recent games and the remembered last game from this browser? Saved progress is kept.')) return;
      await dbClear('byog-recent', 'games');
      await dbClear('byog-last-game', 'last');
      location.reload();
    });
    clearSaves.addEventListener('click', async function () {
      if (!window.confirm('Delete saved progress for every game in this browser? Stored games are kept.')) return;
      await dbClear('byog-saves', 'games');
      sessionKeys().forEach(function (k) { try { sessionStorage.removeItem(k); } catch (e) {} });
      location.reload();
    });
    clearAll.addEventListener('click', async function () {
      if (!window.confirm('Clear all BYOG data in this browser (stored games and all saves)?')) return;
      await dbClear('byog-recent', 'games');
      await dbClear('byog-last-game', 'last');
      await dbClear('byog-saves', 'games');
      sessionKeys().forEach(function (k) { try { sessionStorage.removeItem(k); } catch (e) {} });
      location.reload();
    });

    input.addEventListener('change', scheduleRefresh);
    document.addEventListener('click', function (e) {
      if (e.target && e.target.closest && e.target.closest('#byog-recent, #close-game-btn, #clear-saves-btn')) scheduleRefresh();
    });
    window.addEventListener('byog:gameclosed', scheduleRefresh);
    refresh();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
