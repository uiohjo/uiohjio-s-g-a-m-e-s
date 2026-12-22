/*
 * BYOG desktop: Windows-style game shortcuts (additive).
 *
 * The user can put a shortcut to one of their own games on the desktop. Opening it
 * loads that game through the Game Portal's own Load Game path (the sandboxed
 * iframe) and maximizes the Game Portal window so it fills the screen above the dock.
 * Shortcuts are only for games the user brings; there is no built-in game library.
 *
 * Each shortcut keeps its own copy of the game file, so removing a shortcut never
 * deletes the game anywhere else, and the shortcut keeps working if the game later
 * drops out of the Recent list. Copies live in this site's IndexedDB
 * ("byog-os-shortcuts"); games run in an opaque origin and cannot read it.
 *
 * Create a shortcut from:
 *   - Files: right-click an .html game, "Create desktop shortcut"
 *   - Game Portal: "Desktop shortcut" button in the game toolbar while a game runs
 *   - Desktop right-click menu: "New game shortcut" (pick a game file, or one of
 *     your recent games or games in Files)
 * Remove it with right-click (or long-press on a phone) > "Remove shortcut", or the
 * Delete key while it is selected.
 * Plain JS, no build step, no network, no generated media.
 */
(function () {
  'use strict';
  if (window.__byogOSGameShortcuts) return;

  var DB = 'byog-os-shortcuts', STORE = 'shortcuts';
  var list = [], db = null, H = null, current = null, pick = null;
  var els = {}; // id -> icon button
  var changeFns = []; // account sync (byog-os-sync.js) listens for added or removed shortcuts
  function changed() { changeFns.forEach(function (f) { try { f(); } catch (e) {} }); }

  function openDb() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      try {
        var req = indexedDB.open(DB, 1);
        req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE, { keyPath: 'id' }); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  function dbAll() {
    return openDb().then(function (d) {
      db = d;
      if (!d) return [];
      return new Promise(function (resolve) {
        try {
          var r = d.transaction(STORE, 'readonly').objectStore(STORE).getAll();
          r.onsuccess = function () { resolve((r.result || []).filter(function (s) { return s && s.id && s.name && s.bytes; })); };
          r.onerror = function () { resolve([]); };
        } catch (e) { resolve([]); }
      });
    });
  }
  function dbPut(s) { if (!db) return; try { db.transaction(STORE, 'readwrite').objectStore(STORE).put(s); } catch (e) {} }
  function dbDel(id) { if (!db) return; try { db.transaction(STORE, 'readwrite').objectStore(STORE).delete(id); } catch (e) {} }

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function label(name) { return String(name || 'Game').replace(/\.(html?|zip)$/i, '') || 'Game'; }
  function newId() { return 'sc' + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function sameBytes(a, b) {
    if (!a || !b || a.byteLength !== b.byteLength) return false;
    var x = new Uint8Array(a), y = new Uint8Array(b);
    for (var i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
    return true;
  }

  var GAME_ICON = '<path d="M7 7h10a5 5 0 0 1 5 5v1.5a3.5 3.5 0 0 1-6.3 2.1L14.6 14H9.4l-1.1 1.6A3.5 3.5 0 0 1 2 13.5V12a5 5 0 0 1 5-5z"/>';
  // Windows-style shortcut arrow badge: a small white square with a dark arrow.
  var ARROW = '<svg class="byog-os-shortcut-arrow" viewBox="0 0 16 16" aria-hidden="true"><rect x=".5" y=".5" width="15" height="15" rx="3" fill="#f4f4f8" stroke="#3a3d4d"/><path d="M4.5 11.5l7-7M7 4.5h4.5V9" fill="none" stroke="#1b1d2a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  // ---------- Desktop icons ----------
  function makeIcon(s) {
    var b = H.btn('byog-os-icon byog-os-shortcut');
    b.setAttribute('data-app', 'shortcut:' + s.id);
    b.setAttribute('data-shortcut', s.id);
    b.id = 'byog-os-shortcut-' + s.id;
    b.setAttribute('role', 'listitem');
    b.setAttribute('aria-label', 'Game shortcut: ' + label(s.name));
    b.title = label(s.name) + ' (game shortcut)';
    var ic = H.svg(GAME_ICON);
    ic.insertAdjacentHTML('beforeend', ARROW);
    b.appendChild(ic);
    b.appendChild(h('span', 'byog-os-icon-label', label(s.name)));
    b.addEventListener('pointerdown', function (e) { H.pointer(e.pointerType || 'mouse'); H.iconDrag(b, e); });
    b.addEventListener('contextmenu', function (e) {
      e.preventDefault(); e.stopPropagation(); H.selectIcon(b);
      H.showMenu(e.clientX, e.clientY, [
        { label: 'Open', fn: function () { H.selectIcon(null); launch(s); } },
        '-',
        { label: 'Remove shortcut', fn: function () { remove(s); } }
      ], label(s.name));
    });
    b.addEventListener('click', function (e) {
      if (b._dragEnd && Date.now() - b._dragEnd < 400) return;
      // Same as the other desktop icons: mouse click selects, double-click opens; touch, pen and keyboard open at once.
      if (H.pointer() !== 'mouse' || e.detail === 0 || H.narrow()) { H.selectIcon(null); launch(s); }
      else if (e.detail === 1) { if (!b.classList.contains('is-selected')) H.sfx('select'); H.selectIcon(b); }
    });
    b.addEventListener('dblclick', function () { if (b._dragEnd && Date.now() - b._dragEnd < 400) return; H.selectIcon(null); launch(s); });
    b.addEventListener('keydown', function (e) {
      if (e.key === 'Delete') { e.preventDefault(); remove(s); }
    });
    H.icons.appendChild(b);
    els[s.id] = b;
  }
  function render() {
    list.forEach(function (s) { if (!els[s.id]) makeIcon(s); });
    Object.keys(els).forEach(function (id) {
      if (!list.some(function (s) { return s.id === id; })) { els[id].remove(); delete els[id]; }
    });
    H.layoutIcons();
  }

  // ---------- Open ----------
  function launch(s) {
    if (!H.onDesktop()) return;
    var file;
    try { file = new File([s.bytes], s.name, { type: s.type || 'text/html' }); } catch (e) { file = null; }
    if (!file || !H.playFile(file, true)) { H.notify('Couldn\u2019t start the game', 'Open it from Game Portal with Load Game instead.', GAME_ICON); return; }
    fitGame(s.name, 0);
  }
  // Once the game shows, turn on the portal's own "Fit Screen" mode so the game fills the window.
  function fitGame(name, tries) {
    var ifr = document.getElementById('game-iframe'), nm = document.getElementById('game-file-name');
    if (ifr && !ifr.hidden && nm && nm.textContent === name) {
      var fb = document.getElementById('fit-screen-btn');
      if (fb && fb.getAttribute('aria-pressed') !== 'true') fb.click();
      return;
    }
    if (tries < 100) setTimeout(function () { fitGame(name, tries + 1); }, 100);
  }

  // ---------- Create / remove ----------
  function add(name, type, bytes, source) {
    return dbAll().then(function () {
      var dup = list.filter(function (s) { return s.name === name && sameBytes(s.bytes, bytes); })[0];
      if (dup) {
        H.notify('Already on the desktop', label(name) + ' already has a shortcut.', GAME_ICON);
        if (els[dup.id]) { H.selectIcon(els[dup.id]); }
        return dup;
      }
      var s = { id: newId(), name: name, type: type || 'text/html', bytes: bytes, created: Date.now() };
      list.push(s); dbPut(s);
      render();
      changed();
      H.notify('Shortcut added to the desktop', label(name) + (db ? '' : ' (this browser can\u2019t save it after a reload)'), GAME_ICON);
      return s;
    });
  }
  function addFile(file, source) {
    if (!file) return Promise.resolve(null);
    if (!/\.(html?|zip)$/i.test(file.name) && file.type !== 'application/x-byog-folder') {
      H.notify('Not a game file', 'Pick an .html game, a .zip game, or a game folder package.', GAME_ICON);
      return Promise.resolve(null);
    }
    return file.arrayBuffer().then(function (bytes) { return add(file.name, file.type, bytes, source); });
  }
  function remove(s) {
    list = list.filter(function (x) { return x.id !== s.id; });
    dbDel(s.id);
    render();
    changed();
    H.notify('Shortcut removed', label(s.name) + ' was removed from the desktop. The game itself was not deleted.', GAME_ICON);
  }

  // Games the user already brought: Recent list + .html games in Files.
  function recentGames() {
    return new Promise(function (resolve) {
      if (!window.indexedDB) { resolve([]); return; }
      try {
        var req = indexedDB.open('byog-recent');
        req.onsuccess = function () {
          var d = req.result;
          if (!d.objectStoreNames.contains('games')) { d.close(); resolve([]); return; }
          try {
            var r = d.transaction('games', 'readonly').objectStore('games').getAll();
            r.onsuccess = function () { d.close(); resolve((r.result || []).filter(function (g) { return g && g.name && g.bytes; }).sort(function (a, b) { return (b.saved || 0) - (a.saved || 0); })); };
            r.onerror = function () { d.close(); resolve([]); };
          } catch (e) { d.close(); resolve([]); }
        };
        req.onerror = function () { resolve([]); };
      } catch (e) { resolve([]); }
    });
  }
  function filesGames() {
    var FS = window.__byogOSFS;
    if (!FS) return [];
    return FS.all().filter(function (n) { return n.type !== 'dir' && /\.html?$/i.test(n.path); }).map(function (n) {
      var blob;
      try { blob = new Blob([/^data:/.test(n.data || '') ? '' : (n.data || '')], { type: 'text/html' }); } catch (e) { return null; }
      return { name: n.path.slice(n.path.lastIndexOf('/') + 1), path: n.path, blob: blob };
    }).filter(Boolean);
  }

  // ---------- Picker (desktop menu) ----------
  function closePicker() { if (pick) { pick.remove(); pick = null; } }
  function openPicker() {
    closePicker();
    var back = h('div', 'byog-os-scpick');
    back.setAttribute('role', 'dialog');
    back.setAttribute('aria-modal', 'true');
    back.setAttribute('aria-label', 'New game shortcut');
    var card = h('div', 'byog-os-scpick-card');
    card.appendChild(h('h3', '', 'New game shortcut'));
    card.appendChild(h('p', 'byog-os-scpick-sub', 'Pick one of your own games. Its shortcut goes on the desktop; opening it plays it full screen in Game Portal.'));
    var choose = H.btn('byog-os-btn', 'Choose a game file from your device');
    choose.id = 'byog-os-scpick-file';
    var inp = h('input'); inp.type = 'file'; inp.accept = '.html,.htm,.zip'; inp.hidden = true; inp.id = 'byog-os-scpick-input';
    choose.addEventListener('click', function () { inp.click(); });
    inp.addEventListener('change', function () {
      var f = inp.files && inp.files[0];
      if (f) addFile(f, 'device').then(closePicker);
    });
    card.appendChild(choose); card.appendChild(inp);
    var listWrap = h('div', 'byog-os-scpick-list');
    card.appendChild(listWrap);
    var cancel = H.btn('byog-os-btn byog-os-btn--ghost', 'Cancel');
    cancel.addEventListener('click', closePicker);
    var acts = h('div', 'byog-os-scpick-actions'); acts.appendChild(cancel); card.appendChild(acts);
    back.appendChild(card);
    back.addEventListener('pointerdown', function (e) { if (e.target === back) closePicker(); });
    back.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePicker(); } });
    document.body.appendChild(back);
    pick = back;
    choose.focus();

    function section(title, items) {
      if (!items.length) return;
      listWrap.appendChild(h('div', 'byog-os-scpick-head', title));
      items.forEach(function (it) {
        var b = H.btn('byog-os-scpick-item', it.label);
        b.addEventListener('click', function () { it.add().then(closePicker); });
        listWrap.appendChild(b);
      });
    }
    var cur = [];
    if (current && gameRunning()) cur.push({ label: label(current.name) + ' (running now)', add: function () { return addFile(current, 'portal'); } });
    section('Running in Game Portal', cur);
    var fg = filesGames();
    section('Games in Files', fg.map(function (g) {
      return { label: g.path, add: function () { return g.blob.arrayBuffer().then(function (b) { return add(g.name, 'text/html', b, 'files'); }); } };
    }));
    recentGames().then(function (rg) {
      if (pick !== back) return;
      section('Recent games', rg.map(function (g) {
        return { label: label(g.name), add: function () { return add(g.name, g.type, g.bytes, 'recent'); } };
      }));
      if (!listWrap.children.length) listWrap.appendChild(h('p', 'byog-os-scpick-sub', 'No games loaded yet. Choose a game file from your device.'));
    });
  }

  // ---------- Game Portal toolbar button ----------
  function gameRunning() {
    var ifr = document.getElementById('game-iframe');
    return !!ifr && !ifr.hidden;
  }
  function setupPortalButton() {
    var input = document.getElementById('game-file-input');
    var actions = document.querySelector('#game-player-toolbar .game-toolbar-actions');
    if (!input || !actions) return;
    // Remember the file that went through the portal's own loader (picker, drop, Recent, Files, reload-resume).
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (f) current = f;
    }, true);
    var b = H.btn('load-game-btn load-game-btn--compact byog-os-shortcut-btn', 'Desktop shortcut');
    b.id = 'byog-os-shortcut-btn';
    b.title = 'Put a shortcut to this game on the desktop';
    actions.insertBefore(b, actions.firstChild);
    b.addEventListener('click', function () {
      var shown = (document.getElementById('game-file-name') || {}).textContent || '';
      if (current && (!shown || current.name === shown)) { addFile(current, 'portal'); return; }
      // The game was reopened by reload-resume before this script saw it: take it from Recent by name.
      recentGames().then(function (rg) {
        var g = rg.filter(function (x) { return x.name === shown; })[0] || rg[0];
        if (g) add(g.name, g.type, g.bytes, 'portal');
        else H.notify('No game to make a shortcut for', 'Load a game first.', GAME_ICON);
      });
    });
  }

  window.__byogOSGameShortcuts = {
    // Called by byog-os.js once the desktop icons exist.
    attach: function (host) {
      H = host;
      setupPortalButton();
      dbAll().then(function (l) {
        list = l.sort(function (a, b) { return (a.created || 0) - (b.created || 0); });
        render();
      });
    },
    deskMenuItems: function () {
      return H ? [{ label: 'New game shortcut', fn: openPicker }] : [];
    },
    // Files: make a shortcut for an .html game node.
    fromFiles: function (node) {
      if (!H || !node) return;
      var name = node.path.slice(node.path.lastIndexOf('/') + 1);
      var data = node.data || '';
      var blob;
      if (/^data:/.test(data)) {
        var i = data.indexOf(','), meta = data.slice(5, i), raw = data.slice(i + 1);
        var bin = /;base64/.test(meta) ? atob(raw) : decodeURIComponent(raw), arr = new Uint8Array(bin.length);
        for (var j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j) & 255;
        blob = new Blob([/;base64/.test(meta) ? arr : bin], { type: 'text/html' });
      } else blob = new Blob([data], { type: 'text/html' });
      blob.arrayBuffer().then(function (bytes) { add(name, 'text/html', bytes, 'files'); });
    },
    list: function () { return list.map(function (s) { return { id: s.id, name: s.name }; }); },
    launchById: function (id) {
      var found = list.filter(function (s) { return s.id === id; })[0];
      if (found) { launch(found); return true; }
      return false;
    },
    // Account sync (byog-os-sync.js): read every shortcut with its game copy, and add or remove ones from another device.
    sync: {
      all: function () { return dbAll().then(function (l) { return db ? l : list.slice(); }); },
      put: function (s) {
        return dbAll().then(function () {
          if (!s || !s.id || !s.name || !s.bytes) return;
          list = list.filter(function (x) { return x.id !== s.id; }).concat([s]).sort(function (a, b) { return (a.created || 0) - (b.created || 0); });
          dbPut(s);
          if (H) render();
        });
      },
      del: function (id) {
        return dbAll().then(function () {
          list = list.filter(function (x) { return x.id !== id; });
          dbDel(id);
          if (H) render();
        });
      },
      onChange: function (f) { changeFns.push(f); }
    }
  };
  if (window.BYOGDesktop && window.BYOGDesktop.attachShortcuts) { try { window.BYOGDesktop.attachShortcuts(); } catch (e) {} }
})();
