/*
 * BYOG batch 10: load a folder of game files, and an optional setting to turn
 * off reopening the last game after a reload.
 *
 * Folder loading:
 *   - "Open folder" button (a webkitdirectory input) next to Load Game.
 *   - Dropping a folder onto the page (webkitGetAsEntry), handled before the
 *     batch 1 drop handler sees it.
 *   The folder's files are packed, in the browser, into a deterministic
 *   uncompressed .zip held in memory, wrapped in a File named after the folder
 *   with the type "application/x-byog-folder". That File goes through the normal
 *   #game-file-input "change" path, and script.js hands folder packages to the
 *   same BYOGZip.unpack() used for .zip files. So static inlining, runtime
 *   loading, modules, workers and CSS images all work unchanged.
 *   Because the package is deterministic, saves and Recent are keyed by the
 *   folder's contents, Recent shows the folder name, and reload-resume,
 *   export/import and Close all keep working.
 *
 * Setting: "Reopen the last game after a reload" checkbox in Manage storage
 * (stored in localStorage "byog-resume-enabled"; default on). When off,
 * byog-resume.js skips the automatic reopen.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var FOLDER_TYPE = 'application/x-byog-folder';
  var LIMITS = { maxTotalBytes: 200 * 1024 * 1024, maxEntries: 5000 };
  var SETTING_KEY = 'byog-resume-enabled';

  function FolderError(msg) { var e = new Error(msg); e.byogFolder = true; e.byogZip = true; e.userMessage = msg; return e; }

  /* ---------------- deterministic stored zip ---------------- */
  var crcTable = null;
  function crc32(bytes) {
    if (!crcTable) {
      crcTable = new Uint32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
        crcTable[n] = c >>> 0;
      }
    }
    var crc = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  }

  // entries: [{ path, bytes }] -> Uint8Array of a stored zip (fixed timestamps, sorted paths)
  function buildZip(entries) {
    var enc = new TextEncoder();
    var list = entries.slice().sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; });
    var parts = [];
    var central = [];
    var offset = 0;
    list.forEach(function (e) {
      var name = enc.encode(e.path);
      var crc = crc32(e.bytes);
      var lh = new Uint8Array(30 + name.length);
      var dv = new DataView(lh.buffer);
      dv.setUint32(0, 0x04034b50, true);
      dv.setUint16(4, 20, true);
      dv.setUint16(6, 0x0800, true); // UTF-8 names
      dv.setUint16(8, 0, true);      // stored
      dv.setUint16(10, 0, true);     // time
      dv.setUint16(12, 0x21, true);  // date: 1980-01-01
      dv.setUint32(14, crc, true);
      dv.setUint32(18, e.bytes.length, true);
      dv.setUint32(22, e.bytes.length, true);
      dv.setUint16(26, name.length, true);
      dv.setUint16(28, 0, true);
      lh.set(name, 30);
      parts.push(lh, e.bytes);

      var ch = new Uint8Array(46 + name.length);
      var cv = new DataView(ch.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, 0, true);
      cv.setUint16(14, 0x21, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, e.bytes.length, true);
      cv.setUint32(24, e.bytes.length, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      ch.set(name, 46);
      central.push(ch);
      offset += lh.length + e.bytes.length;
    });
    var cdSize = central.reduce(function (n, c) { return n + c.length; }, 0);
    var end = new Uint8Array(22);
    var ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, list.length, true);
    ev.setUint16(10, list.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    var total = offset + cdSize + 22;
    var out = new Uint8Array(total);
    var at = 0;
    parts.concat(central, [end]).forEach(function (p) { out.set(p, at); at += p.length; });
    return out;
  }

  function safeRelPath(p) {
    p = String(p || '').replace(/\\/g, '/');
    var parts = p.split('/').filter(function (s) { return s !== '' && s !== '.'; });
    if (parts.indexOf('..') >= 0) return null;
    return parts.join('/');
  }
  function skipPath(p) { return /(^|\/)__MACOSX\//.test(p) || /(^|\/)\.DS_Store$/.test(p); }

  // files: [{ path, file: File }] -> File package
  async function packageFolder(folderName, files) {
    var entries = [];
    var total = 0;
    // Key by contents, not by the folder's name: drop the shared top-level folder.
    var rels = files.map(function (f) { return safeRelPath(f.path); });
    var tops = {};
    var allNested = rels.length > 0;
    rels.forEach(function (p) {
      if (!p || p.indexOf('/') < 0) { allNested = false; return; }
      tops[p.split('/')[0]] = true;
    });
    var strip = allNested && Object.keys(tops).length === 1;
    for (var i = 0; i < files.length; i++) {
      var path = rels[i];
      if (path && strip) path = path.slice(path.indexOf('/') + 1);
      if (!path || skipPath(path)) continue;
      if (entries.length >= LIMITS.maxEntries) throw FolderError('This folder has too many files (limit ' + LIMITS.maxEntries + ').');
      total += files[i].file.size;
      if (total > LIMITS.maxTotalBytes) throw FolderError('This folder is too large (limit ' + Math.round(LIMITS.maxTotalBytes / 1048576) + ' MB).');
      entries.push({ path: path, bytes: new Uint8Array(await files[i].file.arrayBuffer()) });
    }
    if (!entries.length) throw FolderError('This folder is empty.');
    if (!entries.some(function (e) { return /\.html?$/i.test(e.path); })) throw FolderError('No .html game file was found in this folder.');
    var zip = buildZip(entries);
    return new File([zip], folderName || 'folder', { type: FOLDER_TYPE });
  }

  function showError(msg) {
    var error = document.getElementById('game-load-error');
    if (!error) return;
    error.textContent = msg;
    error.hidden = false;
  }

  function sendToLoader(file) {
    var input = document.getElementById('game-file-input');
    try {
      var dt = new DataTransfer();
      dt.items.add(file);
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    } catch (e) { showError('This folder could not be opened in the game player.'); }
  }

  async function loadFolderFiles(folderName, files) {
    try {
      sendToLoader(await packageFolder(folderName, files));
    } catch (e) {
      showError(e && e.byogFolder ? e.userMessage : 'This folder could not be read.');
    }
  }

  /* ---------------- dropped folders ---------------- */
  function readAllEntries(reader) {
    return new Promise(function (resolve) {
      var all = [];
      (function next() {
        reader.readEntries(function (batch) {
          if (!batch.length) return resolve(all);
          all = all.concat(Array.prototype.slice.call(batch));
          next();
        }, function () { resolve(all); });
      })();
    });
  }
  async function walkEntry(entry, prefix, out) {
    if (entry.isFile) {
      var file = await new Promise(function (resolve) { entry.file(resolve, function () { resolve(null); }); });
      if (file) out.push({ path: prefix + entry.name, file: file });
    } else if (entry.isDirectory) {
      var children = await readAllEntries(entry.createReader());
      for (var i = 0; i < children.length; i++) await walkEntry(children[i], prefix + entry.name + '/', out);
    }
  }

  function init() {
    var input = document.getElementById('game-file-input');
    var loadBtn = document.getElementById('load-game-btn');
    if (!input) return;

    // Surface folder packaging errors from script.js (same pattern as zip errors).
    // script.js shows e.userMessage when e.byogZip is set, so folder errors use that flag too.

    // Open folder button
    var folderInput = document.createElement('input');
    folderInput.type = 'file';
    folderInput.id = 'byog-folder-input';
    folderInput.setAttribute('webkitdirectory', '');
    folderInput.multiple = true;
    folderInput.hidden = true;
    input.parentNode.appendChild(folderInput);
    if (loadBtn && loadBtn.parentNode) {
      var btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'byog-open-folder-btn';
      btn.className = 'load-game-btn byog-open-folder-btn';
      btn.textContent = 'Open Folder';
      btn.title = 'Load a folder of game files';
      loadBtn.parentNode.insertBefore(btn, loadBtn.nextSibling);
      btn.addEventListener('click', function () { folderInput.value = ''; folderInput.click(); });
    }
    folderInput.addEventListener('change', function () {
      var list = Array.prototype.slice.call(folderInput.files || []);
      if (!list.length) return;
      var first = list[0].webkitRelativePath || '';
      var folderName = first.split('/')[0] || 'folder';
      loadFolderFiles(folderName, list.map(function (f) { return { path: f.webkitRelativePath || f.name, file: f }; }));
    });

    // Dropped folder: capture phase so it runs before the batch 1 drop handler.
    window.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (!dt || !dt.items || !dt.items.length) return;
      var entry = null;
      try {
        var item = dt.items[0];
        if (item.webkitGetAsEntry) entry = item.webkitGetAsEntry();
      } catch (err) { entry = null; }
      if (!entry || !entry.isDirectory) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      var frame = document.getElementById('game-frame');
      if (frame) frame.classList.remove('byog-drop-active');
      var out = [];
      walkEntry(entry, '', out).then(function () {
        // paths include the folder name as the first segment; keep it so the
        // "single top-level folder" rule finds the entry HTML.
        return loadFolderFiles(entry.name, out);
      }, function () { showError('This folder could not be read.'); });
    }, true);

    /* ---------- Setting: reopen last game ---------- */
    var panel = document.getElementById('byog-storage-panel');
    if (panel) {
      var label = document.createElement('label');
      label.className = 'byog-setting';
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.id = 'byog-resume-toggle';
      var on = true;
      try { on = localStorage.getItem(SETTING_KEY) !== 'off'; } catch (e) {}
      cb.checked = on;
      label.appendChild(cb);
      label.appendChild(document.createTextNode(' Reopen the last game after a reload'));
      panel.appendChild(label);
      cb.addEventListener('change', function () {
        try { localStorage.setItem(SETTING_KEY, cb.checked ? 'on' : 'off'); } catch (e) {}
      });
    }
  }

  window.BYOGFolder = Object.freeze({ TYPE: FOLDER_TYPE, isFolderFile: function (f) { return !!f && f.type === FOLDER_TYPE; } });

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
