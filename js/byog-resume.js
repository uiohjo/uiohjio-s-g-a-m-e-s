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
  var GAME_NAME = /\.(html?|zip)$/i;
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
  // Serialize remembered-game writes so they commit in order.
  var queue = Promise.resolve();
  function enqueue(fn) { queue = queue.then(fn, fn).catch(function () {}); return queue; }

  async function dbDelete() {
    var db = await openDb();
    if (!db) return;
    try { db.transaction(STORE, 'readwrite').objectStore(STORE).delete(KEY); } catch (e) { /* ignore */ }
  }

  async function dbPut(record) {
    var db = await openDb();
    if (!db) return;
    // Batch 4: resolve only once the write has committed, so the close-race
    // check below runs after it.
    return new Promise(function (resolve) {
      try {
        var tx = db.transaction(STORE, 'readwrite');
        tx.objectStore(STORE).put(record, KEY);
        tx.oncomplete = tx.onerror = tx.onabort = function () { resolve(); };
      } catch (e) { resolve(); }
    });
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
      if (!file || !(GAME_NAME.test(file.name) || (window.BYOGFolder && BYOGFolder.isFolderFile(file)))) return;
      var my = ++seq;
      var name = file.name;
      var tries = 0;
      file.arrayBuffer().then(function (bytes) {
        (function check() {
          if (my !== seq) return; // a newer selection superseded this one
          if (!error.hidden) return; // loader rejected it
          if (!iframe.hidden && filename.textContent === name) {
            // Batch 4: remember which selection this record belongs to, so a
            // close that happens while the write is in flight can undo it.
            enqueue(function () {
              if (my !== seq) return; // superseded or closed before the write started
              return Promise.resolve(dbPut({ name: name, type: file.type || 'text/html', bytes: bytes, saved: Date.now(), seq: my })).then(function () {
                // Closed while this write was in flight: undo it.
                if (my !== seq && iframe.hidden) {
                  return dbGet().then(function (rec) { if (rec && rec.seq === my && iframe.hidden) return dbDelete(); });
                }
              });
            });
            return;
          }
          if (++tries < 100) setTimeout(check, 100); // up to ~10s for big files
        })();
      }, function () { /* unreadable: don't remember */ });
    }, true);

    // Batch 4 race fix: if the game is closed while a "remember" write is still
    // pending or in flight, forget it again (unless a newer selection replaced it).
    window.addEventListener('byog:gameclosed', function () {
      var closedSeq = seq;
      seq++; // cancel pending remember checks for the closed game
      enqueue(function () {
        return dbGet().then(function (rec) {
          if (rec && rec.seq === closedSeq && iframe.hidden) return dbDelete();
        });
      });
    });

    // Restore on load.
    var userChose = false;
    input.addEventListener('change', function () { if (!restoring) userChose = true; }, true);

    dbGet().then(function (rec) {
      // Batch 10: optional setting to turn off reopening the last game.
      try { if (localStorage.getItem('byog-resume-enabled') === 'off') return; } catch (e) {}
      if (!rec || !rec.bytes || typeof rec.name !== 'string' || !(GAME_NAME.test(rec.name) || rec.type === 'application/x-byog-folder')) return;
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
