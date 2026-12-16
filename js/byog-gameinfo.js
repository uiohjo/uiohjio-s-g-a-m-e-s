/*
 * BYOG batch 27: small "Game info" line for the loaded game.
 *
 * While a game is open, a small line under the storage line shows the loaded
 * file's type and size, for example "Game info: HTML file · 12.4 KB". For .zip
 * games and folders it also shows how many files they contain, for example
 * "Game info: ZIP archive · 1.2 MB · 14 files".
 *
 * It only reads. It listens to the same "change" event on #game-file-input
 * that every load path uses (picker, drag and drop, folders, Recent, reload
 * resume) and reads the chosen File afterwards. The file count comes from the
 * zip's central directory, read from the File in memory. The loading code is
 * not changed. The line is hidden when no game is open.
 *
 * Nothing is stored. Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var FOLDER_TYPE = 'application/x-byog-folder';
  var pending = null; // details of the most recent selection
  var current = null; // details of the game actually shown (name matched)
  var line = null;
  var token = 0;

  function formatSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function plural(n, word) { return n + ' ' + word + (n === 1 ? '' : 's'); }

  // Count files (not folders) listed in a zip's central directory. Returns null if unreadable.
  async function zipFileCount(file) {
    try {
      var buf = new Uint8Array(await file.arrayBuffer());
      var view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
      var eocd = -1;
      for (var i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
        if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
      }
      if (eocd < 0) return null;
      var total = view.getUint16(eocd + 10, true);
      var cdSize = view.getUint32(eocd + 12, true);
      var cdOffset = view.getUint32(eocd + 16, true);
      if (total === 0xffff || cdOffset === 0xffffffff) return null; // zip64 not handled
      var p = cdOffset;
      var end = Math.min(cdOffset + cdSize, buf.length);
      var files = 0;
      var seen = 0;
      while (p + 46 <= end && seen < total) {
        if (view.getUint32(p, true) !== 0x02014b50) return null;
        var nameLen = view.getUint16(p + 28, true);
        var extraLen = view.getUint16(p + 30, true);
        var commentLen = view.getUint16(p + 32, true);
        var name = '';
        for (var k = 0; k < nameLen; k++) name += String.fromCharCode(buf[p + 46 + k]);
        if (!/\/$/.test(name)) files++;
        p += 46 + nameLen + extraLen + commentLen;
        seen++;
      }
      return files;
    } catch (e) {
      return null;
    }
  }

  function describe(file) {
    var name = file.name || '';
    var isFolder = file.type === FOLDER_TYPE;
    var isZip = !isFolder && /\.zip$/i.test(name);
    var type = isFolder ? 'Folder' : isZip ? 'ZIP archive' : /\.htm$/i.test(name) ? 'HTM file' : 'HTML file';
    var info = { name: name, type: type, size: file.size, count: null, archive: isFolder || isZip };
    if (!info.archive) return Promise.resolve(info);
    return zipFileCount(file).then(function (n) { info.count = n; return info; });
  }

  function gameOpen() {
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    return !!(iframe && toolbar && !iframe.hidden && !toolbar.hidden);
  }

  function build() {
    if (line) return;
    var anchor = document.getElementById('byog-storage') || document.getElementById('game-frame');
    if (!anchor || !anchor.parentNode) return;
    line = document.createElement('p');
    line.id = 'byog-gameinfo';
    line.className = 'byog-gameinfo';
    line.hidden = true;
    anchor.parentNode.insertBefore(line, anchor.nextSibling);
  }

  function render() {
    build();
    if (!line) return;
    var my = ++token;
    if (!gameOpen() || !pending) { line.hidden = true; return; }
    var sel = pending;
    Promise.resolve(sel.info).then(function (info) {
      if (my !== token || !gameOpen()) return;
      // Only adopt a selection once the player shows it by name. A failed load
      // (e.g. a broken zip) leaves the previous game and its info unchanged.
      var shown = (document.getElementById('game-file-name') || {}).textContent || '';
      if (info.name === shown) current = info;
      info = current;
      if (!info) { line.hidden = true; return; }
      var parts = [info.type, formatSize(info.size)];
      if (info.archive && typeof info.count === 'number') parts.push(plural(info.count, 'file'));
      line.textContent = 'Game info: ' + parts.join(' · ');
      line.hidden = false;
    });
  }

  function init() {
    var input = document.getElementById('game-file-input');
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    if (!input || !iframe || !toolbar) return;
    build();

    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return; // cleared selection (e.g. closing); keep last details
      pending = { info: describe(file) };
      // The loader shows the game asynchronously; render now and again shortly after.
      render();
      setTimeout(render, 300);
      setTimeout(render, 1200);
    });

    new MutationObserver(render).observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(render).observe(toolbar, { attributes: true, attributeFilter: ['hidden'] });
    render();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
