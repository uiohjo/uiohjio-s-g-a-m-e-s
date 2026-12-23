/*
 * BYOG account features: cloud saves and the account game shelf.
 *
 * Cloud saves: while signed in, each game's saved progress (the localStorage
 * data that game-saves.js keeps in IndexedDB, keyed by the game file's content
 * hash) is also kept with the account on the accounts API. Opening the same
 * game file while signed in on another device or browser brings those saves in.
 * Local saves keep working exactly as before when nobody is signed in, and they
 * stay in this browser after signing out.
 *
 * Account shelf: while signed in, games loaded here are also kept with the
 * account (the game file itself, up to 1.5 MB each, 20 games), so they can be
 * opened again on another device without finding the file. Shown as
 * "Your account games" under the Recent list.
 *
 * Conflict rule for saves: each cloud copy has a revision number. If the cloud
 * copy changed on another device and this browser's copy did not change since
 * the last sync, the cloud copy is used. If only this browser's copy changed, it
 * is uploaded. If both changed, the newer one is used. "Clear Saves" while
 * signed in also clears the account copy.
 *
 * Does nothing while nobody is signed in, or if the API does not have these
 * features yet. Requests go through window.BYOGAccounts.request, which adds the
 * session (cookie on sueur.info, bearer token on GitHub Pages). Games run in the
 * sandboxed iframe and cannot reach this code or the session.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var API_URL = 'https://api.sueur.info';
  if (!API_URL || typeof fetch !== 'function') return;

  var SYNC_DELAY_MS = 1500;
  var START_TIMEOUT_MS = 4000;
  var SHELF_MAX_BYTES = 1500000;
  var META_PREFIX = 'byog-account-sync:';
  var OWNER_KEY = 'byog-account-sync-owner'; // account that last synced this browser's saves
  // Set when a different account signs in on a browser that another account synced:
  // saves already in this browser then are not uploaded to the new account.
  var held = null;          // hash -> JSON of the local saves at that moment
  var baselinePending = false;
  var HASH_RE = /^(s256-[0-9a-f]{64}|fnv-[0-9a-f]{1,8}[0-9a-f]{1,8}-\d{1,12})$/;
  var GAME_NAME = /\.(html?|zip)$/i;

  var user = null;          // signed-in username (lower case) or null
  var featuresOk = null;    // null = unknown, true/false once the API answered
  var pending = {};         // hash -> { entries, cleared, name }
  var timers = {};
  var shelfPanel, shelfList, shelfNote;

  function api() { return window.BYOGAccounts && typeof BYOGAccounts.request === 'function' ? BYOGAccounts : null; }
  function call(path, method, body) {
    var a = api();
    if (!a) return Promise.reject(new Error('accounts unavailable'));
    return a.request(path, method, body);
  }
  function withTimeout(promise, ms) {
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error('timeout')); }, ms);
      promise.then(function (v) { clearTimeout(t); resolve(v); }, function (e) { clearTimeout(t); reject(e); });
    });
  }

  /* ---------- sync metadata (per account, this browser) ---------- */
  function readMeta() {
    if (!user) return {};
    try { return JSON.parse(localStorage.getItem(META_PREFIX + user) || '{}') || {}; } catch (e) { return {}; }
  }
  function writeMeta(meta) {
    if (!user) return;
    try { localStorage.setItem(META_PREFIX + user, JSON.stringify(meta)); } catch (e) {}
  }
  function setMeta(hash, rev, entries) {
    var meta = readMeta();
    meta[hash] = { rev: rev, synced: JSON.stringify(entries || []) };
    writeMeta(meta);
  }
  function forgetMeta(hash) {
    var meta = readMeta();
    delete meta[hash];
    writeMeta(meta);
  }

  /* ---------- local saves (same IndexedDB store game-saves.js uses) ---------- */
  function openSavesDb() {
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open('byog-saves', 1);
        req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains('games')) req.result.createObjectStore('games'); };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  async function allLocalSaves() {
    var db = await openSavesDb();
    if (!db) return [];
    return new Promise(function (resolve) {
      try {
        var st = db.transaction('games', 'readonly').objectStore('games');
        var keysReq = st.getAllKeys();
        var valsReq = st.getAll();
        valsReq.onsuccess = function () {
          var keys = keysReq.result || [], vals = valsReq.result || [], out = [];
          for (var i = 0; i < keys.length; i++) {
            var v = vals[i];
            if (typeof keys[i] === 'string' && HASH_RE.test(keys[i]) && v && Array.isArray(v.entries)) {
              out.push({ hash: keys[i], entries: v.entries, updated: typeof v.updated === 'number' ? v.updated : 0 });
            }
          }
          resolve(out);
        };
        valsReq.onerror = function () { resolve([]); };
      } catch (e) { resolve([]); }
    });
  }
  async function localSave(hash) {
    var all = await allLocalSaves();
    for (var i = 0; i < all.length; i++) if (all[i].hash === hash) return all[i];
    return { hash: hash, entries: [], updated: 0 };
  }
  function syncApi() { return window.BYOGSaves && BYOGSaves.accountSync ? BYOGSaves.accountSync : null; }
  async function writeLocal(hash, entries) {
    var s = syncApi();
    if (s) return s.replace(hash, entries);
    return false;
  }

  function getOwner() { try { return localStorage.getItem(OWNER_KEY) || ''; } catch (e) { return ''; } }
  function setOwner(v) { try { if (v) localStorage.setItem(OWNER_KEY, v); else localStorage.removeItem(OWNER_KEY); } catch (e) {} }
  function isHeld(hash, entries) {
    if (!held || !(hash in held)) return false;
    if (held[hash] === JSON.stringify(entries || [])) return true;
    delete held[hash]; // changed since the new account signed in: treat as this account's
    return false;
  }

  function same(a, b) { return JSON.stringify(a || []) === JSON.stringify(b || []); }
  function currentGameName() {
    var f = document.getElementById('game-file-name');
    return f && f.textContent ? f.textContent : null;
  }

  /* ---------- cloud saves ---------- */
  async function upload(hash, entries, baseRev, name, force) {
    var body = { hash: hash, entries: entries || [], baseRev: baseRev || 0 };
    if (name) body.name = name;
    if (force) body.force = true;
    var r = await call('/saves/put', 'POST', body);
    if (r.status === 404) featuresOk = false;
    return r;
  }

  // Bring the account's saves and this browser's saves for one game in line.
  // Returns the entries the game should start with, or null to keep the local ones.
  async function reconcile(hash, localEntries, localUpdated, cloud, name) {
    var meta = readMeta()[hash];
    var localEmpty = !localEntries || !localEntries.length;
    if (!cloud) {
      if (meta && meta.rev > 0) {
        // The account copy existed at the last sync and is gone now (cleared elsewhere).
        forgetMeta(hash);
        if (!localEmpty && meta.synced === JSON.stringify(localEntries)) {
          await writeLocal(hash, []);
          return [];
        }
      }
      if (!localEmpty && !isHeld(hash, localEntries)) {
        var up = await upload(hash, localEntries, 0, name);
        if (up.ok && up.data.save) setMeta(hash, up.data.save.rev, localEntries);
        else if (up.status === 409 && up.data.save) return reconcile(hash, localEntries, localUpdated, up.data.save, name);
      }
      return null;
    }
    if (same(localEntries, cloud.entries)) { setMeta(hash, cloud.rev, localEntries); return null; }
    var localChanged = !meta || meta.synced !== JSON.stringify(localEntries || []);
    var cloudChanged = !meta || meta.rev !== cloud.rev;
    var takeCloud;
    if (localEmpty && !meta) takeCloud = true;
    else if (isHeld(hash, localEntries)) takeCloud = true; // another account's saves in this browser: use this account's copy
    else if (!localChanged) takeCloud = true;
    else if (!cloudChanged) takeCloud = false;
    else takeCloud = (cloud.updatedAt || 0) > (localUpdated || 0);
    if (takeCloud) {
      await writeLocal(hash, cloud.entries);
      setMeta(hash, cloud.rev, cloud.entries);
      return cloud.entries;
    }
    var res = await upload(hash, localEntries, meta ? meta.rev : 0, name);
    if (res.ok && res.data.save) setMeta(hash, res.data.save.rev, localEntries);
    else if (res.status === 409 && res.data.save) return reconcile(hash, localEntries, localUpdated, res.data.save, name);
    return null;
  }

  async function beforeStart(hash, localEntries, localUpdated) {
    if (!user || featuresOk === false || baselinePending || !HASH_RE.test(hash)) return null;
    var r = await withTimeout(call('/saves/get', 'POST', { hash: hash }), START_TIMEOUT_MS);
    if (r.status === 404 && !(r.data && r.data.error)) { featuresOk = false; return null; }
    if (r.status === 401) { return null; }
    if (!r.ok) return null;
    featuresOk = true;
    return withTimeout(reconcile(hash, localEntries || [], localUpdated || 0, r.data.save || null, null), START_TIMEOUT_MS);
  }

  function onLocalSave(hash, entries, cleared) {
    if (!user || featuresOk === false || !HASH_RE.test(hash)) return;
    if (cleared && held) delete held[hash];
    else if (held && hash in held && held[hash] !== JSON.stringify(entries || [])) delete held[hash];
    pending[hash] = { entries: cleared ? [] : (entries || []), cleared: !!cleared, name: currentGameName() };
    clearTimeout(timers[hash]);
    timers[hash] = setTimeout(function () { flushPending(hash); }, cleared ? 0 : SYNC_DELAY_MS);
  }

  async function flushPending(hash) {
    var p = pending[hash];
    delete pending[hash];
    clearTimeout(timers[hash]);
    if (!p || !user) return;
    var who = user;
    try {
      var meta = readMeta()[hash];
      if (p.cleared) {
        // Clearing saves while signed in clears the account copy too, so it does not come back.
        var cur = await call('/saves/get', 'POST', { hash: hash });
        if (who !== user) return;
        var rev = cur.ok && cur.data.save ? cur.data.save.rev : 0;
        if (!rev) { forgetMeta(hash); return; }
        var c = await upload(hash, [], rev, null);
        if (c.ok && c.data.save) setMeta(hash, c.data.save.rev, []);
        return;
      }
      if (meta && meta.synced === JSON.stringify(p.entries)) return;
      var r = await upload(hash, p.entries, meta ? meta.rev : 0, p.name);
      if (who !== user) return;
      if (r.ok && r.data.save) { setMeta(hash, r.data.save.rev, p.entries); return; }
      if (r.status === 409 && r.data.save) {
        // Another device wrote since our last sync. Keep whichever copy is newer.
        var loc = await localSave(hash);
        if (who !== user) return;
        var cloud = r.data.save;
        if (isHeld(hash, p.entries)) return;
        if ((cloud.updatedAt || 0) > (loc.updated || 0) && !same(cloud.entries, p.entries)) {
          await writeLocal(hash, cloud.entries);
          setMeta(hash, cloud.rev, cloud.entries);
        } else {
          var f = await upload(hash, p.entries, cloud.rev, p.name, true);
          if (f.ok && f.data.save) setMeta(hash, f.data.save.rev, p.entries);
        }
      }
    } catch (e) { /* offline: local saves are kept; the next start syncs them */ }
  }
  function flushAll() { Object.keys(pending).forEach(function (h) { flushPending(h); }); }
  window.addEventListener('pagehide', flushAll);
  document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') flushAll(); });

  // On sign-in (or page load while signed in): sync every game this browser or the account knows.
  async function syncAll() {
    if (!user) return;
    var who = user;
    var list;
    try { list = await call('/saves', 'GET'); } catch (e) { return; }
    if (who !== user) return;
    if (list.status === 404 || !list.ok || !Array.isArray(list.data.saves)) { if (list.status === 404) featuresOk = false; return; }
    featuresOk = true;
    var cloud = {};
    list.data.saves.forEach(function (s) { if (s && HASH_RE.test(s.hash)) cloud[s.hash] = s; });
    var locals = await allLocalSaves();
    if (who !== user) return;
    var localMap = {};
    locals.forEach(function (l) { localMap[l.hash] = l; });
    var hashes = {};
    locals.forEach(function (l) { hashes[l.hash] = true; });
    Object.keys(cloud).forEach(function (h) { hashes[h] = true; });
    var meta = readMeta();
    Object.keys(meta).forEach(function (h) { hashes[h] = true; });
    var open = syncApi() && syncApi().current();
    for (var hash in hashes) {
      if (who !== user) return;
      try {
        var loc = localMap[hash] || { entries: [], updated: 0 };
        var c = null;
        if (cloud[hash]) {
          var g = await call('/saves/get', 'POST', { hash: hash });
          if (who !== user) return;
          c = g.ok ? g.data.save : null;
        }
        var before = JSON.stringify(loc.entries);
        var result = await reconcile(hash, loc.entries, loc.updated, c, null);
        // If the open game's saves changed underneath it, restart it with the new saves.
        if (open && open.hash === hash) {
          var after = await localSave(hash);
          if (JSON.stringify(after.entries) !== before && JSON.stringify(open.entries) !== JSON.stringify(after.entries)) {
            await writeLocal(hash, after.entries);
          }
        }
      } catch (e) { /* keep going with the other games */ }
    }
  }

  /* ---------- account game shelf ---------- */
  function toBase64(buffer) {
    var bytes = new Uint8Array(buffer), out = '', chunk = 0x8000;
    for (var i = 0; i < bytes.length; i += chunk) out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    return btoa(out);
  }
  function fromBase64(b64) {
    var s = atob(b64), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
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
  function hashOf(bytes) {
    if (window.BYOGSaves && BYOGSaves.hashBytes) return BYOGSaves.hashBytes(bytes);
    return Promise.resolve(null);
  }

  function buildShelf() {
    var frame = document.getElementById('game-frame');
    if (!frame || shelfPanel) return;
    shelfPanel = document.createElement('div');
    shelfPanel.id = 'byog-account-shelf';
    shelfPanel.className = 'byog-recent byog-shelf';
    shelfPanel.hidden = true;
    shelfPanel.setAttribute('aria-label', 'Your account games');
    var label = document.createElement('span');
    label.className = 'byog-recent-label';
    label.textContent = 'Your account games';
    shelfList = document.createElement('div');
    shelfList.className = 'byog-recent-list';
    shelfNote = document.createElement('p');
    shelfNote.className = 'byog-shelf-note';
    shelfNote.setAttribute('role', 'status');
    shelfNote.hidden = true;
    shelfPanel.appendChild(label);
    shelfPanel.appendChild(shelfList);
    shelfPanel.appendChild(shelfNote);
    var recent = document.getElementById('byog-recent');
    if (recent && recent.parentNode === frame) frame.insertBefore(shelfPanel, recent.nextSibling);
    else frame.appendChild(shelfPanel);
  }
  function note(msg) {
    if (!shelfNote) return;
    shelfNote.textContent = msg || '';
    shelfNote.hidden = !msg;
  }

  async function renderShelf() {
    if (!shelfPanel) buildShelf();
    if (!shelfPanel) return;
    if (!user || featuresOk === false) { shelfPanel.hidden = true; return; }
    var who = user;
    var r;
    try { r = await call('/shelf', 'GET'); } catch (e) { return; }
    if (who !== user) return;
    if (!r.ok || !Array.isArray(r.data.games)) { if (r.status === 404) featuresOk = false; shelfPanel.hidden = true; return; }
    featuresOk = true;
    var games = r.data.games;
    shelfList.textContent = '';
    games.forEach(function (g) {
      var item = document.createElement('span');
      item.className = 'byog-recent-item';
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'load-game-btn load-game-btn--compact byog-recent-btn';
      b.textContent = g.name;
      b.title = 'Play ' + g.name + ' from your account (with its saves)';
      b.addEventListener('click', async function () {
        b.disabled = true;
        note('Opening ' + g.name + '\u2026');
        try {
          var got = await call('/shelf/get', 'POST', { hash: g.hash });
          if (got.ok && got.data.game && typeof got.data.game.data === 'string') {
            note('');
            loadFile(got.data.game.name, got.data.game.type, fromBase64(got.data.game.data));
          } else {
            note(got.data.error || 'Could not open that game. Try again.');
          }
        } catch (e) { note('Could not reach the account server. Try again later.'); }
        b.disabled = false;
      });
      var x = document.createElement('button');
      x.type = 'button';
      x.className = 'byog-recent-remove';
      x.textContent = '\u00d7';
      x.title = 'Remove ' + g.name + ' from your account games (its saves are kept)';
      x.setAttribute('aria-label', x.title);
      x.addEventListener('click', async function () {
        try {
          var d = await call('/shelf/remove', 'POST', { hash: g.hash });
          if (d.ok) { note(''); renderShelf(); }
          else note(d.data.error || 'Could not remove that game. Try again.');
        } catch (e) { note('Could not reach the account server. Try again later.'); }
      });
      item.appendChild(b);
      item.appendChild(x);
      shelfList.appendChild(item);
    });
    shelfPanel.hidden = games.length === 0;
  }

  async function addToShelf(name, type, bytes) {
    if (!user || featuresOk === false) return;
    if (bytes.byteLength > SHELF_MAX_BYTES) {
      buildShelf();
      if (shelfPanel && !shelfPanel.hidden) note(name + ' is larger than 1.5 MB, so it was not added to your account games. Its saves still sync.');
      return;
    }
    var hash = await hashOf(bytes);
    if (!hash || !HASH_RE.test(hash) || !user) return;
    try {
      var r = await call('/shelf/put', 'POST', { hash: hash, name: name, type: type || 'text/html', data: toBase64(bytes) });
      if (r.status === 404) { featuresOk = false; return; }
      if (r.ok) { note(''); renderShelf(); }
      else if (r.status === 409) { buildShelf(); if (shelfPanel) { shelfPanel.hidden = false; note(r.data.error || ''); } }
    } catch (e) { /* offline: the game still plays and stays in Recent */ }
  }

  function watchLoads() {
    var input = document.getElementById('game-file-input');
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    var error = document.getElementById('game-load-error');
    if (!input || !iframe || !filename || !error) return;
    var seq = 0;
    // Same approach as the Recent list: remember a game once it has loaded successfully.
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file || !(GAME_NAME.test(file.name) || (window.BYOGFolder && BYOGFolder.isFolderFile(file)))) return;
      if (!user) return;
      var my = ++seq;
      var name = file.name, type = file.type, tries = 0;
      file.arrayBuffer().then(function (bytes) {
        (function check() {
          if (my !== seq) return;
          if (!error.hidden) return;
          if (!iframe.hidden && filename.textContent === name) { addToShelf(name, type, bytes); return; }
          if (++tries < 100) setTimeout(check, 100);
        })();
      }, function () {});
    }, true);
  }

  // Games already in this browser's Recent list are added to the shelf on sign-in.
  async function uploadRecent() {
    if (!user) return;
    var db = await new Promise(function (resolve) {
      try {
        var req = indexedDB.open('byog-recent', 1);
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    if (!db || !db.objectStoreNames.contains('games')) return;
    var list = await new Promise(function (resolve) {
      try {
        var req = db.transaction('games', 'readonly').objectStore('games').getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { resolve([]); };
      } catch (e) { resolve([]); }
    });
    list.sort(function (a, b) { return (b.saved || 0) - (a.saved || 0); });
    for (var i = 0; i < list.length; i++) {
      var g = list[i];
      if (!user) return;
      if (g && typeof g.name === 'string' && g.bytes) {
        var buf = g.bytes instanceof ArrayBuffer ? g.bytes : (g.bytes.buffer || null);
        if (buf) await addToShelf(g.name, g.type, buf);
      }
    }
  }

  /* ---------- account state ---------- */
  var first = true;
  async function onAccount(nextUser) {
    var name = nextUser && nextUser.username ? String(nextUser.username).toLowerCase() : null;
    if (name === user && !first) return;
    var wasSignedIn = !!user;
    first = false;
    var prev = user;
    if (prev && !name) setOwner(prev);
    user = name;
    pending = {};
    held = null;
    if (!user) {
      if (shelfPanel) shelfPanel.hidden = true;
      return;
    }
    var owner = getOwner();
    if (owner && owner !== user) {
      baselinePending = true;
      var locals = await allLocalSaves();
      if (user !== name) return;
      held = {};
      locals.forEach(function (l) { if (l.entries.length) held[l.hash] = JSON.stringify(l.entries); });
      baselinePending = false;
    }
    setOwner(user);
    buildShelf();
    await syncAll();
    if (!user) return;
    await renderShelf();
    if (!user) return;
    if (!wasSignedIn) await uploadRecent();
  }

  window.BYOGAccountSaves = {
    beforeStart: function (hash, entries, updated) { return beforeStart(hash, entries, updated); },
    onLocalSave: function (hash, entries, cleared) { onLocalSave(hash, entries, cleared); }
  };

  window.addEventListener('byog:account-deleted', function () { setOwner(''); });
  window.addEventListener('byog:account', function (e) {
    onAccount(e && e.detail ? e.detail.user : null);
  });

  function init() {
    watchLoads();
    // The accounts script announces the current user once /me answers; ask as well in case that happened first.
    var tries = 0;
    (function wait() {
      if (api()) {
        if (first) api().request('/me').then(function (r) { if (first && r.ok) onAccount(r.data.user || null); }, function () {});
        return;
      }
      if (++tries < 50) setTimeout(wait, 100);
    })();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
