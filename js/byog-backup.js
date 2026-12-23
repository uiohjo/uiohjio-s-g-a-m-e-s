/*
 * BYOG batch 9: export and import saved progress.
 *
 * Adds to the Manage storage panel:
 *   - "Export this game's saves": the current game's localStorage saves.
 *   - "Export all saves": every game's saves.
 *   - "Import saves": reads an export file, validates it strictly, asks whether
 *     to merge (imported keys overwrite, other keys kept) or replace (each
 *     imported game's saves become exactly the imported ones), then reloads so
 *     a running game can't overwrite the imported data.
 *
 * Saves are keyed by a content hash of the game file, so an export works in
 * another browser once the same game file (or .zip) is loaded there.
 * Exports contain only BYOG save data (hashes, optional game names, keys and
 * values). No Spotify or other site data is included. sessionStorage is
 * per-tab and is not exported.
 *
 * File format (JSON):
 *   { "format": "byog-saves-export", "version": 1, "exportedAt": "...",
 *     "games": [ { "hash": "s256-<64 hex>" | "fnv-...", "name": "...", "entries": [[key, value], ...] } ] }
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var FORMAT = 'byog-saves-export';
  var VERSION = 1;
  var LIMITS = { maxKeyChars: 1024, maxTotalChars: 5 * 1024 * 1024, maxKeys: 2000, maxGames: 1000, maxFileBytes: 64 * 1024 * 1024 };
  var HASH_RE = /^(s256-[0-9a-f]{64}|fnv-[0-9a-f]{1,8}[0-9a-f]{1,8}-\d{1,12})$/;

  async function exists(name) {
    try {
      if (indexedDB.databases) {
        var list = await indexedDB.databases();
        return list.some(function (d) { return d.name === name; });
      }
    } catch (e) {}
    return false;
  }
  async function openDb(name) {
    if (!(await exists(name))) return null;
    return new Promise(function (resolve) {
      try {
        var req = indexedDB.open(name);
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = req.onblocked = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
  }
  async function readAllSaves() {
    var db = await openDb('byog-saves');
    if (!db || !db.objectStoreNames.contains('games')) { if (db) db.close(); return []; }
    return new Promise(function (resolve) {
      try {
        var t = db.transaction('games', 'readonly').objectStore('games');
        var vals = t.getAll(), keys = t.getAllKeys();
        t.transaction.oncomplete = function () {
          db.close();
          resolve((keys.result || []).map(function (k, i) {
            var v = vals.result[i];
            return { hash: String(k), entries: v && Array.isArray(v.entries) ? v.entries : [] };
          }));
        };
        t.transaction.onerror = function () { db.close(); resolve([]); };
      } catch (e) { db.close(); resolve([]); }
    });
  }
  async function readSave(hash) {
    var all = await readAllSaves();
    for (var i = 0; i < all.length; i++) if (all[i].hash === hash) return all[i];
    return null;
  }
  async function writeSave(hash, entries) {
    var db = await openDb('byog-saves');
    if (!db) {
      // No saves DB yet: create it the same way game-saves.js does.
      db = await new Promise(function (resolve) {
        try {
          var req = indexedDB.open('byog-saves', 1);
          req.onupgradeneeded = function () { if (!req.result.objectStoreNames.contains('games')) req.result.createObjectStore('games'); };
          req.onsuccess = function () { resolve(req.result); };
          req.onerror = function () { resolve(null); };
        } catch (e) { resolve(null); }
      });
      if (!db) throw new Error('storage unavailable');
    }
    return new Promise(function (resolve, reject) {
      try {
        var tx = db.transaction('games', 'readwrite');
        tx.objectStore('games').put({ v: 1, updated: Date.now(), entries: entries }, hash);
        tx.oncomplete = function () { db.close(); resolve(); };
        tx.onerror = tx.onabort = function () { db.close(); reject(new Error('write failed')); };
      } catch (e) { db.close(); reject(e); }
    });
  }
  // Names for hashes, from the recent list and the remembered game (best effort).
  async function knownNames() {
    var names = {};
    var add = async function (dbName, store, single) {
      var db = await openDb(dbName);
      if (!db || !db.objectStoreNames.contains(store)) { if (db) db.close(); return; }
      var recs = await new Promise(function (resolve) {
        try {
          var t = db.transaction(store, 'readonly').objectStore(store);
          var q = single ? t.get('current') : t.getAll();
          q.onsuccess = function () { resolve(single ? (q.result ? [q.result] : []) : (q.result || [])); };
          q.onerror = function () { resolve([]); };
        } catch (e) { resolve([]); }
      });
      db.close();
      for (var i = 0; i < recs.length; i++) {
        var r = recs[i];
        if (!r || typeof r.name !== 'string' || !r.bytes || !window.BYOGSaves) continue;
        try { names[await BYOGSaves.hashBytes(r.bytes instanceof ArrayBuffer ? r.bytes : await r.bytes.arrayBuffer())] = r.name; } catch (e) {}
      }
    };
    await add('byog-recent', 'games', false);
    await add('byog-last-game', 'last', true);
    return names;
  }
  async function currentGame() {
    var db = await openDb('byog-last-game');
    if (!db || !db.objectStoreNames.contains('last')) { if (db) db.close(); return null; }
    var rec = await new Promise(function (resolve) {
      try {
        var q = db.transaction('last', 'readonly').objectStore('last').get('current');
        q.onsuccess = function () { resolve(q.result || null); };
        q.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    db.close();
    if (!rec || !rec.bytes || !window.BYOGSaves) return null;
    var bytes = rec.bytes instanceof ArrayBuffer ? rec.bytes : await rec.bytes.arrayBuffer();
    return { hash: await BYOGSaves.hashBytes(bytes), name: rec.name };
  }

  function download(filename, text) {
    var url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(function () { a.remove(); URL.revokeObjectURL(url); }, 1000);
  }
  function safeName(n) { return String(n || 'game').replace(/[^\w.-]+/g, '_').slice(0, 60); }

  /* ---------------- validation ---------------- */
  function validate(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { return { error: 'This file is not valid JSON.' }; }
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { error: 'This file is not a BYOG saves export.' };
    if (data.format !== FORMAT) return { error: 'This file is not a BYOG saves export.' };
    if (data.version !== VERSION) return { error: 'This export uses an unsupported version (' + String(data.version) + ').' };
    if (!Array.isArray(data.games)) return { error: 'This export is damaged (no games list).' };
    if (data.games.length > LIMITS.maxGames) return { error: 'This export contains too many games.' };
    var seen = {};
    var games = [];
    for (var i = 0; i < data.games.length; i++) {
      var g = data.games[i];
      if (!g || typeof g !== 'object' || Array.isArray(g)) return { error: 'This export is damaged (bad game entry).' };
      if (typeof g.hash !== 'string' || !HASH_RE.test(g.hash)) return { error: 'This export is damaged (bad game id).' };
      if (seen[g.hash]) return { error: 'This export is damaged (duplicate game).' };
      seen[g.hash] = true;
      if (g.name !== undefined && (typeof g.name !== 'string' || g.name.length > 255)) return { error: 'This export is damaged (bad game name).' };
      if (!Array.isArray(g.entries)) return { error: 'This export is damaged (bad saves list).' };
      if (g.entries.length > LIMITS.maxKeys) return { error: 'This export has too many saved items for one game.' };
      var keys = {};
      var total = 0;
      var entries = [];
      for (var j = 0; j < g.entries.length; j++) {
        var p = g.entries[j];
        if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || typeof p[1] !== 'string') return { error: 'This export is damaged (bad save item).' };
        if (p[0].length > LIMITS.maxKeyChars) return { error: 'This export has a saved key that is too long.' };
        if (keys[p[0]]) return { error: 'This export is damaged (duplicate save key).' };
        keys[p[0]] = true;
        total += p[0].length + p[1].length;
        if (total > LIMITS.maxTotalChars) return { error: 'This export has too much saved data for one game.' };
        entries.push([p[0], p[1]]);
      }
      games.push({ hash: g.hash, name: g.name, entries: entries });
    }
    return { games: games };
  }

  function mergeEntries(existing, imported) {
    var map = new Map();
    (existing || []).forEach(function (p) { if (Array.isArray(p) && typeof p[0] === 'string') map.set(p[0], String(p[1])); });
    imported.forEach(function (p) { map.delete(p[0]); map.set(p[0], p[1]); });
    return Array.from(map.entries());
  }

  function init() {
    var panel = document.getElementById('byog-storage-panel');
    var iframe = document.getElementById('game-iframe');
    if (!panel || !window.indexedDB) return;

    var status = document.createElement('p');
    status.id = 'byog-backup-status';
    status.className = 'byog-storage-detail byog-backup-status';
    status.setAttribute('role', 'status');
    status.hidden = true;
    var say = function (msg) { status.textContent = msg; status.hidden = !msg; };

    var mkBtn = function (id, label, title) {
      var b = document.createElement('button');
      b.type = 'button';
      b.id = id;
      b.className = 'load-game-btn load-game-btn--compact';
      b.textContent = label;
      b.title = title;
      return b;
    };
    var exportOne = mkBtn('byog-export-game', "Export this game's saves", "Download the current game's saved progress");
    var exportAll = mkBtn('byog-export-all', 'Export all saves', 'Download saved progress for every game');
    var importBtn = mkBtn('byog-import-saves', 'Import saves', 'Load saved progress from an exported file');
    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.id = 'byog-import-file';
    fileInput.accept = '.json,application/json';
    fileInput.hidden = true;

    var choice = document.createElement('div');
    choice.id = 'byog-import-choice';
    choice.className = 'byog-import-choice';
    choice.hidden = true;
    var choiceText = document.createElement('span');
    choiceText.className = 'byog-storage-detail';
    var mergeBtn = mkBtn('byog-import-merge', 'Merge', 'Keep existing saves; imported values overwrite matching keys');
    var replaceBtn = mkBtn('byog-import-replace', 'Replace', "Replace each imported game's saves with the imported ones");
    var cancelBtn = mkBtn('byog-import-cancel', 'Cancel', 'Do not import');
    choice.appendChild(choiceText);
    choice.appendChild(mergeBtn);
    choice.appendChild(replaceBtn);
    choice.appendChild(cancelBtn);

    panel.appendChild(exportOne);
    panel.appendChild(exportAll);
    panel.appendChild(importBtn);
    panel.appendChild(fileInput);
    panel.appendChild(choice);
    panel.appendChild(status);

    function gameShown() { return iframe && !iframe.hidden; }

    exportOne.addEventListener('click', async function () {
      try {
        if (!gameShown()) { say('Load a game first to export its saves.'); return; }
        var cur = await currentGame();
        if (!cur) { say("Couldn't identify the current game."); return; }
        var rec = await readSave(cur.hash);
        var names = await knownNames();
        var out = { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(),
          games: [{ hash: cur.hash, name: cur.name || names[cur.hash] || undefined, entries: rec ? rec.entries : [] }] };
        download('byog-saves-' + safeName(cur.name) + '.json', JSON.stringify(out, null, 1));
        say(rec && rec.entries.length ? 'Exported saves for ' + (cur.name || 'this game') + '.' : 'This game has no saved progress yet; exported an empty save.');
      } catch (e) { say('Export failed.'); }
    });

    exportAll.addEventListener('click', async function () {
      try {
        var all = await readAllSaves();
        var names = await knownNames();
        var out = { format: FORMAT, version: VERSION, exportedAt: new Date().toISOString(),
          games: all.map(function (g) { var o = { hash: g.hash, entries: g.entries }; if (names[g.hash]) o.name = names[g.hash]; return o; }) };
        download('byog-saves-all.json', JSON.stringify(out, null, 1));
        say('Exported saves for ' + all.length + ' game' + (all.length === 1 ? '' : 's') + '.');
      } catch (e) { say('Export failed.'); }
    });

    importBtn.addEventListener('click', function () { fileInput.value = ''; fileInput.click(); });

    var pending = null;
    fileInput.addEventListener('change', async function () {
      var f = fileInput.files && fileInput.files[0];
      choice.hidden = true;
      pending = null;
      if (!f) return;
      if (f.size > LIMITS.maxFileBytes) { say('This file is too large to be a saves export.'); return; }
      var res = validate(await f.text());
      if (res.error) { say('Import failed: ' + res.error); return; }
      if (!res.games.length) { say('This export contains no games.'); return; }
      pending = res.games;
      var items = res.games.reduce(function (n, g) { return n + g.entries.length; }, 0);
      choiceText.textContent = 'Import saves for ' + res.games.length + ' game' + (res.games.length === 1 ? '' : 's') +
        ' (' + items + ' item' + (items === 1 ? '' : 's') + ')? Merge keeps your other saves; Replace overwrites each imported game\'s saves. The page will reload.';
      choice.hidden = false;
      say('');
    });

    async function applyImport(mode) {
      if (!pending) return;
      var games = pending;
      pending = null;
      choice.hidden = true;
      try {
        for (var i = 0; i < games.length; i++) {
          var g = games[i];
          var entries = g.entries;
          if (mode === 'merge') {
            var cur = await readSave(g.hash);
            entries = mergeEntries(cur && cur.entries, g.entries);
            if (entries.length > LIMITS.maxKeys) { say('Import failed: merging would exceed the save limit for one game.'); return; }
          }
          await writeSave(g.hash, entries);
        }
        say('Imported. Reloading…');
        location.reload();
      } catch (e) { say('Import failed: browser storage is unavailable.'); }
    }
    mergeBtn.addEventListener('click', function () { applyImport('merge'); });
    replaceBtn.addEventListener('click', function () { applyImport('replace'); });
    cancelBtn.addEventListener('click', function () { pending = null; choice.hidden = true; });
  }

  window.BYOGBackup = Object.freeze({ all: readAllSaves, read: readSave, write: writeSave, validate: validate }); // for js/byog-os-backup.js

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
