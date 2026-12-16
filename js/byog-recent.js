/*
 * BYOG batch 3: "Close game" button + recent-games list.
 *
 * Recent games: every game the existing loader successfully shows (picker, drop,
 * reload-restore or a recent-list click; all go through the #game-file-input
 * "change" event) is stored in IndexedDB ("byog-recent"), keyed by the same
 * content hash the save support uses, keeping the 5 most recent. Clicking a
 * recent game feeds it back through the same input, so it loads through the
 * normal path and its saves come back.
 *
 * Close game: adds a "Close Game" button to the toolbar. It returns the player
 * to the empty bring-your-own state, unloads the game frame, and forgets the
 * remembered last game (byog-resume.js), so a reload stays on the empty state.
 * The recent list and all saves are kept.
 *
 * Additive only: no existing code is modified. Plain JS, no build step.
 */
(function () {
  'use strict';

  var DB_NAME = 'byog-recent';
  var STORE = 'games';
  var MAX_RECENT = 5;
  var GAME_NAME = /\.(html?|zip)$/i;

  function openDb() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = function () { req.result.createObjectStore(STORE, { keyPath: 'hash' }); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  async function getAll() {
    var db = await openDb();
    if (!db) return [];
    return new Promise(function (resolve) {
      try {
        var req = db.transaction(STORE, 'readonly').objectStore(STORE).getAll();
        req.onsuccess = function () {
          var list = (req.result || []).filter(function (g) { return g && typeof g.name === 'string' && g.bytes; });
          list.sort(function (a, b) { return (b.saved || 0) - (a.saved || 0); });
          resolve(list);
        };
        req.onerror = function () { resolve([]); };
      } catch (e) { resolve([]); }
    });
  }
  async function removeOne(hash) {
    var db = await openDb();
    if (!db) return;
    try { db.transaction(STORE, 'readwrite').objectStore(STORE).delete(hash); } catch (e) { /* ignore */ }
  }
  async function clearAll() {
    var db = await openDb();
    if (!db) return;
    try { db.transaction(STORE, 'readwrite').objectStore(STORE).clear(); } catch (e) { /* ignore */ }
  }

  async function remember(rec) {
    var db = await openDb();
    if (!db) return;
    var list = await getAll();
    var keep = {};
    keep[rec.hash] = true;
    var n = 1;
    list.forEach(function (g) { if (!keep[g.hash] && n < MAX_RECENT) { keep[g.hash] = true; n++; } });
    try {
      var tx = db.transaction(STORE, 'readwrite');
      var st = tx.objectStore(STORE);
      st.put(rec);
      list.forEach(function (g) { if (!keep[g.hash]) st.delete(g.hash); });
    } catch (e) { /* ignore */ }
  }
  async function forgetLastGame() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open('byog-last-game', 1);
        req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains('last')) req.result.createObjectStore('last'); };
        req.onsuccess = function () {
          var db = req.result;
          try {
            var tx = db.transaction('last', 'readwrite');
            tx.objectStore('last').delete('current');
            tx.oncomplete = tx.onerror = tx.onabort = function () { db.close(); resolve(); };
          } catch (e) { db.close(); resolve(); }
        };
        req.onerror = req.onblocked = function () { resolve(); };
      } catch (e) { resolve(); }
    });
  }
  function fallbackHash(bytes) {
    var b = new Uint8Array(bytes), h1 = 0x811c9dc5, h2 = 0x01000193 ^ b.length;
    for (var i = 0; i < b.length; i++) { h1 = Math.imul(h1 ^ b[i], 0x01000193) >>> 0; h2 = Math.imul(h2 + b[i], 0x9e3779b9) >>> 0; h2 ^= h2 >>> 13; }
    return 'len-' + b.length + '-' + h1.toString(16) + h2.toString(16);
  }
  async function hashOf(bytes) {
    if (window.BYOGSaves && BYOGSaves.hashBytes) { try { return await BYOGSaves.hashBytes(bytes); } catch (e) {} }
    return fallbackHash(bytes);
  }

  function loadFile(name, type, bytes) {
    var input = document.getElementById('game-file-input');
    try {
      var dt = new DataTransfer();
      dt.items.add(new File([bytes], name, { type: type || 'text/html' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    } catch (e) { return false; }
  }

  function init() {
    var input = document.getElementById('game-file-input');
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    var error = document.getElementById('game-load-error');
    var emptyState = document.getElementById('game-empty-state');
    var toolbar = document.getElementById('game-player-toolbar');
    var actions = toolbar && toolbar.querySelector('.game-toolbar-actions');
    var frame = document.getElementById('game-frame');
    if (!input || !iframe || !filename || !error || !emptyState || !toolbar || !actions || !frame) return;

    /* ---------- Recent list UI ---------- */
    var panel = document.createElement('div');
    panel.id = 'byog-recent';
    panel.className = 'byog-recent';
    panel.hidden = true;
    panel.setAttribute('aria-label', 'Recent games');
    var label = document.createElement('span');
    label.className = 'byog-recent-label';
    label.textContent = 'Recent';
    var listEl = document.createElement('div');
    listEl.className = 'byog-recent-list';
    panel.appendChild(label);
    panel.appendChild(listEl);
    frame.appendChild(panel);

    var currentHash = null;
    var announce = function () {};
    async function renderRecent(focusSelector) {
      var list = await getAll();
      listEl.textContent = '';
      list.forEach(function (g) {
        var item = document.createElement('span');
        item.className = 'byog-recent-item';
        var b = document.createElement('button');
        b.type = 'button';
        b.className = 'load-game-btn load-game-btn--compact byog-recent-btn';
        b.textContent = g.name;
        b.title = 'Play ' + g.name + ' (with its saves)';
        b.setAttribute('data-hash', g.hash);
        if (g.hash === currentHash && !iframe.hidden) b.setAttribute('aria-current', 'true');
        b.addEventListener('click', function () { loadFile(g.name, g.type, g.bytes); });
        var x = document.createElement('button');
        x.type = 'button';
        x.className = 'byog-recent-remove';
        x.textContent = '\u00d7';
        x.title = 'Remove ' + g.name + ' from Recent (its saves are kept)';
        x.setAttribute('aria-label', 'Remove ' + g.name + ' from Recent (its saves are kept)');
        x.setAttribute('data-remove', g.hash);
        x.addEventListener('click', async function () {
          var idx = list.indexOf(g);
          await removeOne(g.hash);
          announce('Removed ' + g.name + ' from Recent. Its saves are kept.');
          var remaining = await getAll();
          var next = remaining[Math.min(idx, remaining.length - 1)];
          renderRecent(next ? '.byog-recent-btn[data-hash="' + next.hash + '"]' : '#byog-recent-clear');
        });
        item.appendChild(b);
        item.appendChild(x);
        listEl.appendChild(item);
      });
      if (list.length) {
        var clr = document.createElement('button');
        clr.type = 'button';
        clr.id = 'byog-recent-clear';
        clr.className = 'byog-recent-clear';
        clr.textContent = 'Clear Recent';
        clr.title = 'Remove all games from Recent (saves are kept)';
        listEl.appendChild(clr);
        clr.addEventListener('click', async function () {
          if (!window.confirm('Clear the Recent games list? Your saved progress is kept.')) return;
          await clearAll();
          announce('Recent games list cleared. Saves are kept.');
          renderRecent();
          try { (iframe.hidden ? document.getElementById('load-game-btn') : document.getElementById('replace-game-btn')).focus(); } catch (e) {}
        });
      }
      panel.hidden = list.length === 0;
      if (focusSelector) {
        var f = panel.hidden ? null : panel.querySelector(focusSelector);
        try { (f || (iframe.hidden ? document.getElementById('load-game-btn') : document.getElementById('replace-game-btn'))).focus(); } catch (e) {}
      }
    }

    /* ---------- Track successfully loaded games ---------- */
    var seq = 0;
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file || !(GAME_NAME.test(file.name) || (window.BYOGFolder && BYOGFolder.isFolderFile(file)))) return;
      var my = ++seq;
      var name = file.name;
      var type = file.type;
      var tries = 0;
      file.arrayBuffer().then(async function (bytes) {
        var hash = await hashOf(bytes);
        (function check() {
          if (my !== seq) return;
          if (!error.hidden) return;
          if (!iframe.hidden && filename.textContent === name) {
            currentHash = hash;
            remember({ hash: hash, name: name, type: type || 'text/html', bytes: bytes, saved: Date.now() }).then(renderRecent);
            return;
          }
          if (++tries < 100) setTimeout(check, 100);
        })();
      }, function () {});
    }, true);

    /* ---------- Close game ---------- */
    var closeBtn = document.createElement('button');
    closeBtn.id = 'close-game-btn';
    closeBtn.className = 'load-game-btn load-game-btn--compact';
    closeBtn.type = 'button';
    closeBtn.title = 'Close this game and return to the start screen';
    closeBtn.textContent = 'Close Game';
    actions.appendChild(closeBtn);

    closeBtn.addEventListener('click', async function () {
      seq++; // cancel any pending "remember" checks
      try { window.dispatchEvent(new CustomEvent('byog:gameclosed')); } catch (e) {}
      try {
        var fsEl = document.fullscreenElement || document.webkitFullscreenElement;
        if (fsEl === frame) (document.exitFullscreen || document.webkitExitFullscreen).call(document);
      } catch (e) {}
      iframe.removeAttribute('src');
      iframe.hidden = true;
      toolbar.hidden = true;
      emptyState.hidden = false;
      filename.textContent = '';
      filename.title = '';
      error.hidden = true;
      currentHash = null;
      await forgetLastGame();
      renderRecent();
      try { document.getElementById('load-game-btn').focus(); } catch (e) {}
    });

    /* ---------- Batch 7: closing while a game is still loading ---------- */
    // A slow load (e.g. a big .zip) could finish after Close Game and show the
    // game again. Closing now cancels the in-flight load the same way a new
    // selection would (an empty "change" makes script.js bump its selection
    // counter), and any game page that still lands in the hidden frame is unloaded.
    var closedWhileHidden = false;
    input.addEventListener('change', function () {
      if (input.files && input.files[0]) closedWhileHidden = false;
    }, true);
    closeBtn.addEventListener('click', function () {
      closedWhileHidden = true;
      try {
        input.value = '';
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (e) { /* ignore */ }
    });
    iframe.addEventListener('load', function () {
      if (closedWhileHidden && iframe.hidden && iframe.getAttribute('src')) iframe.removeAttribute('src');
    });

    /* ---------- Screen-reader announcements + labels (batch 4) ---------- */
    var live = document.createElement('div');
    live.id = 'byog-live';
    live.className = 'byog-visually-hidden';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    frame.appendChild(live);
    announce = function (msg) {
      live.textContent = '';
      setTimeout(function () { live.textContent = msg; }, 50);
    };
    var setLabel = function (id, text) { var b = document.getElementById(id); if (b && !b.hasAttribute('aria-label')) b.setAttribute('aria-label', text); };
    setLabel('load-game-btn', 'Load a game from your device');
    setLabel('replace-game-btn', 'Load another game from your device');
    setLabel('fullscreen-game-btn', 'Toggle fullscreen for the game');
    panel.setAttribute('role', 'group');

    var announceSeq = 0;
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file || !(GAME_NAME.test(file.name) || (window.BYOGFolder && BYOGFolder.isFolderFile(file)))) return;
      var my = ++announceSeq, name = file.name, tries = 0;
      (function check() {
        if (my !== announceSeq) return;
        if (!error.hidden) { announce(error.textContent); return; }
        if (!iframe.hidden && filename.textContent === name) { announce('Loaded ' + name + '.'); return; }
        if (++tries < 100) setTimeout(check, 100);
      })();
    }, true);
    closeBtn.addEventListener('click', function () { announce('Game closed.'); });

    renderRecent();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
