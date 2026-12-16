/*
 * BYOG batch 2: reopen the last loaded game after a page reload.
 *
 * When a game is loaded (file picker or drag-and-drop, both go through the
 * #game-file-input "change" event), its bytes and name are stored in IndexedDB
 * once the existing loader has actually shown it. On the next page load the
 * stored file is handed back to the same input and a "change" event is fired,
 * so it goes through the normal loading path, including save support (saves are
 * keyed by the file's content, so they come back too).
 *
 * Behaviour choices:
 *  - Only successfully loaded games are remembered; a rejected file (wrong
 *    extension, unreadable) leaves the remembered game as it was.
 *  - "Load Another Game" only opens the picker. Cancelling it keeps the current
 *    game remembered; picking a new valid game replaces it.
 *  - "Clear Saves" only deletes progress; the game itself is still reopened.
 *  - There is no "close game" control, so nothing else clears the memory.
 *
 * Additive only: no existing code is modified. Plain JS, no build step.
 */
(function () {
  'use strict';

  var DB_NAME = 'byog-last-game';
  var STORE = 'last';
  var KEY = 'current';
  var GAME_NAME = /\.html?$/i;
  var restoring = false;

  function openDb() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function () { req.result.createObjectStore(STORE); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  async function dbGet() {
    var db = await openDb();
    if (!db) return null;
    return new Promise(function (resolve) {
      try {
        var req = db.transaction(STORE, 'readonly').objectStore(STORE).get(KEY);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  async function dbPut(record) {
    var db = await openDb();
    if (!db) return;
    try { db.transaction(STORE, 'readwrite').objectStore(STORE).put(record, KEY); } catch (e) { /* ignore */ }
  }

  function init() {
    var input = document.getElementById('game-file-input');
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    var error = document.getElementById('game-load-error');
    if (!input || !iframe || !filename || !error) return;

    // Remember a game once the existing loader has displayed it.
    var seq = 0;
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file || !GAME_NAME.test(file.name)) return;
      var my = ++seq;
      var name = file.name;
      var tries = 0;
      file.arrayBuffer().then(function (bytes) {
        (function check() {
          if (my !== seq) return; // a newer selection superseded this one
          if (!error.hidden) return; // loader rejected it
          if (!iframe.hidden && filename.textContent === name) {
            dbPut({ name: name, type: file.type || 'text/html', bytes: bytes, saved: Date.now() });
            return;
          }
          if (++tries < 100) setTimeout(check, 100); // up to ~10s for big files
        })();
      }, function () { /* unreadable: don't remember */ });
    }, true);

    // Restore on load.
    var userChose = false;
    input.addEventListener('change', function () { if (!restoring) userChose = true; }, true);

    dbGet().then(function (rec) {
      if (!rec || !rec.bytes || typeof rec.name !== 'string' || !GAME_NAME.test(rec.name)) return;
      if (userChose || !iframe.hidden) return; // user already loaded something
      try {
        var file = new File([rec.bytes], rec.name, { type: rec.type || 'text/html' });
        var dt = new DataTransfer();
        dt.items.add(file);
        restoring = true;
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) { /* can't restore: leave the empty state */ }
      finally { restoring = false; }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
