/*
 * Uiohjo OS — full backup and restore (Milestone 9: K12): window.BYOG_OS_KERNEL.backup (OS.backup).
 *
 *   make(pass)            gives the bytes of a .byog-backup file, encrypted when there is a passphrase (js/byog-os-vault.js)
 *   read(bytes, pass)     checks everything in one and gives what is inside; changes nothing
 *   restore(b, replace)   puts it here: next to what is here, or in its place
 *   ui(box, ctx)          the part of Settings, Storage
 *
 * The file is a normal .zip (js/byog-zip.js): manifest.json, files.json and files/... (Files with ids, tags and Trash),
 * settings.json, shortcuts, layouts.json, apps.json, bookmarks.json and saves.json.
 * Never inside: sign-ins, the passcode, the browser server's code, permissions, and histories.
 * A backup can come from anyone, so read() trusts nothing in it. Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.backup || !OS.prefs) return;
  var P = OS.prefs, FORMAT = 'uiohjo-os-backup', LIMITS = { maxZipBytes: 1024 * 1048576, maxTotalBytes: 1536 * 1048576, maxEntries: 65000, verify: true };
  var MARKS = 'byog-os-browser-bookmarks-v1', ICONS = 'byog-os-icons', SPOTS = 'byog-os-desktop-items'; // SPOTS: places of files and shortcuts on the desktop
  var PRIVATE = /^(security\.|apps\.grants$|apps\.paths$|automation\.(allowed|folders)$|world\.place$|search\.online$)/; // a backup must not hand out permissions, or carry where someone lives
  function K() { return OS.appKit; }
  function FS() { return window.__byogOSFS; }
  function D() { return window.BYOGDesktop.sync; }
  function SC() { return window.__byogOSGameShortcuts && window.__byogOSGameShortcuts.sync; }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function plural(n, one, more) { return n + ' ' + (n === 1 ? one : more); }
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function json(t, d) { try { return JSON.parse(t) || d; } catch (e) { return d; } }
  function enc(t) { return new TextEncoder().encode(t); }
  function dec(b) { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(b); }
  function all(name) { return OS.care.database(name, function (tx, stores) { var o = {}; stores.forEach(function (s) { var t = tx.objectStore(s), v = t.getAll(), k = t.getAllKeys(); o[s] = [k, v]; }); return o; }).then(function (o) { var out = {}; Object.keys(o || {}).forEach(function (s) { out[s] = o[s][0].result.map(function (k, i) { return [k, o[s][1].result[i]]; }); }); return out; }); }

  // How one file's text is kept: base64 as real bytes, so the .zip can be opened anywhere, but only when it comes back letter for letter.
  function split(data) {
    var m = /^data:[^,]{0,300};base64,/.exec(data);
    if (m) {
      var b = data.slice(m[0].length), end = b.slice(-4);
      try { if (b.length % 4 === 0 && !/[^A-Za-z0-9+/=]/.test(b) && btoa(atob(end)) === end) { var s = atob(b), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return { head: m[0], bytes: a }; } } catch (e) {}
    }
    var t = enc(data);
    return dec(t) === data ? { bytes: t } : { json: true, bytes: enc(JSON.stringify(data)) };
  }
  function b64(a) { var p = []; for (var i = 0; i < a.length; i += 24573) p.push(btoa(String.fromCharCode.apply(null, a.subarray(i, i + 24573)))); return p.join(''); }
  function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }

  // ===================== Making one =====================
  async function make(pass) {
    var F = FS(), out = [], index = [], n, i, x;
    await new Promise(function (r) { F.ready(r); });
    if (OS.webapps) { await OS.webapps.ready; await OS.webapps.settle(); }
    var nodes = F.all();
    for (i = 0; i < nodes.length; i++) {
      n = nodes[i]; x = { id: n.id, path: n.path, type: n.type, mtime: n.mtime };
      if (n.meta) x.meta = n.meta;
      if (n.type !== 'dir') {
        var s = split(String(n.data || '')); x.mime = n.mime; x.at = /\\/.test(n.path) ? 'files-' + i : 'files' + n.path;
        if (s.head) x.head = s.head; if (s.json) x.json = true;
        out.push({ name: x.at, data: s.bytes, store: /^(image\/(png|jpe?g|gif|webp|avif)|audio|video)/.test(n.mime || '') });
      }
      index.push(x);
      if (i % 50 === 49) await pause();
    }
    var games = SC() ? await SC().all() : [], local = P.exportLocal(), apps = await all('byog-os-webapps'), layouts = (await all('byog-os-layouts')).layouts || [], saves = await window.BYOGBackup.all();
    Object.keys(local).forEach(function (k) { if (PRIVATE.test(k)) delete local[k]; });
    games = games.filter(function (g) { return g && g.bytes; });
    games.forEach(function (g) { out.push({ name: 'shortcuts/' + g.id, data: new Uint8Array(g.bytes) }); });
    var kept = {}; (apps.data || []).forEach(function (d) { kept[d[0]] = d[1]; });
    function put(name, o) { out.push({ name: name, data: enc(JSON.stringify(o)) }); }
    put('files.json', index);
    put('settings.json', { synced: P.exportSynced(), local: local, icons: json(ls(ICONS), null), spots: json(ls(SPOTS), null), sfx: window.__byogOSDesk.sfxOn(), light: ls('byog-theme') });
    put('shortcuts.json', games.map(function (g) { return { id: g.id, name: g.name, type: g.type, created: g.created }; }));
    put('layouts.json', layouts.map(function (l) { return l[1]; }));
    put('apps.json', (apps.apps || []).map(function (a) { return { m: a[1].m, html: a[1].html, from: a[1].from, data: kept[a[0]] || {} }; }));
    put('bookmarks.json', json(ls(MARKS), []));
    saves = saves.filter(function (g) { return g.entries.length && !window.BYOGBackup.validate(JSON.stringify({ format: 'byog-saves-export', version: 1, games: [g] })).error; }).slice(0, 1000);
    put('saves.json', { format: 'byog-saves-export', version: 1, games: saves });
    out.unshift({ name: 'manifest.json', data: enc(JSON.stringify({ format: FORMAT, version: 1, created: new Date().toISOString(), build: OS.version.build }, null, 1)) });
    var bytes = await window.BYOGZip.write(out);
    return pass ? (await OS.vault.seal(bytes, pass)).bytes : bytes;
  }

  // ===================== Reading one =====================
  function broken(why) { return new Error('This backup can\u2019t be used: ' + why + '. Nothing was changed.'); }
  function okPath(p) { return typeof p === 'string' && p.length <= 2000 && (p === '/' || (/^\//.test(p) && p.slice(1).split('/').every(function (s) { return s && s !== '.' && s !== '..' && s.length <= 300 && !/[\u0000-\u001f]/.test(s); }))); }
  function calm(o) { // no value may fetch something from the internet through a style
    ['desktop.wallpaperGradient', 'desktop.wallpaperSolid', 'wallpaperGradient', 'wallpaperSolid'].forEach(function (k) { if (own(o, k) && !(typeof o[k] === 'string' && /^[#a-z0-9.,%()\s-]*$/i.test(o[k]) && !/url|image|element|src/i.test(o[k]))) delete o[k]; });
    return o;
  }
  function cells(o) { // { id: [column, row] }
    var out = {}; if (!isObj(o)) return null;
    Object.keys(o).slice(0, 2000).forEach(function (k) { var c = o[k]; if (Array.isArray(c) && c.length === 2 && c.every(function (n) { return Number.isInteger(n) && n >= 0 && n < 1000; })) out[k] = [c[0], c[1]]; });
    return out;
  }
  async function read(bytes, pass) {
    if (OS.vault.isSealed(bytes)) { if (pass == null) { var e = new Error('This backup is encrypted.'); e.sealed = true; throw e; } bytes = (await OS.vault.open(bytes, pass)).bytes; }
    var zip = await window.BYOGZip.read(bytes.buffer.byteLength === bytes.length ? bytes.buffer : bytes.slice().buffer, LIMITS);
    function part(name, d) { var b = zip.get(name); if (!b) { if (d === undefined) throw broken(name + ' is missing'); return d; } try { return JSON.parse(dec(b)); } catch (x) { throw broken(name + ' is damaged'); } }
    var m = part('manifest.json');
    if (!isObj(m) || m.format !== FORMAT) throw new Error('This isn\u2019t a backup from Uiohjo OS.');
    if (m.version !== 1) throw new Error('This backup was made by a newer version. Reload the page and try again.');
    var index = part('files.json'), paths = Object.create(null), ids = Object.create(null), nodes = [], i, x, n;
    if (!Array.isArray(index)) throw broken('the list of files is damaged');
    for (i = 0; i < index.length; i++) {
      x = index[i];
      if (!isObj(x) || !okPath(x.path) || paths[x.path] || typeof x.id !== 'string' || !/^[\w-]{1,80}$/.test(x.id) || ids[x.id] || (x.type !== 'dir' && x.type !== 'file')) throw broken('the list of files is damaged');
      paths[x.path] = x.type; ids[x.id] = 1;
      n = { id: x.id, path: x.path, type: x.type, mtime: +x.mtime || Date.now() };
      if (isObj(x.meta)) n.meta = x.meta;
      if (x.type === 'file') {
        var b = zip.get(String(x.at)); if (!b) throw broken('a file is missing');
        n.mime = String(x.mime || 'text/plain').slice(0, 200);
        try { n.data = typeof x.head === 'string' && /^data:[^,]{0,300};base64,$/.test(x.head) ? x.head + b64(b) : x.json ? JSON.parse(dec(b)) : dec(b); } catch (y) { throw broken('a file is damaged'); }
        if (typeof n.data !== 'string') throw broken('a file is damaged');
      }
      nodes.push(n);
      if (i % 50 === 49) await pause();
    }
    nodes.forEach(function (n) { if (n.path !== '/' && paths[n.path.slice(0, n.path.lastIndexOf('/')) || '/'] !== 'dir') throw broken('a folder is missing'); });
    var s = part('settings.json', {}), saves = window.BYOGBackup.validate(JSON.stringify(part('saves.json', { format: 'byog-saves-export', version: 1, games: [] })));
    if (saves.error) throw broken('the saved progress is damaged');
    s = isObj(s) ? s : {};
    var list = function (name) { var l = part(name, []); return Array.isArray(l) ? l.filter(isObj) : []; };
    var local = isObj(s.local) ? calm(s.local) : {}; Object.keys(local).forEach(function (k) { if (PRIVATE.test(k)) delete local[k]; });
    return {
      created: isNaN(Date.parse(m.created)) ? 0 : Date.parse(m.created), nodes: nodes,
      settings: { synced: isObj(s.synced) ? calm(s.synced) : {}, local: local, icons: cells(s.icons), spots: cells(s.spots), sfx: s.sfx !== false, light: s.light === 'light' || s.light === 'dark' ? s.light : '' },
      shortcuts: list('shortcuts.json').filter(function (g) { return typeof g.id === 'string' && /^sc[a-z0-9]{1,40}$/.test(g.id) && zip.get('shortcuts/' + g.id); }).map(function (g) { return { id: g.id, name: String(g.name || 'Game').slice(0, 200), type: String(g.type || 'text/html').slice(0, 100), created: +g.created || 0, bytes: zip.get('shortcuts/' + g.id).slice().buffer }; }),
      layouts: list('layouts.json').filter(function (l) { return typeof l.name === 'string' && l.name && isObj(l.desktop); }).map(function (l) { calm(l.desktop); l.desktop.iconPositions = cells(l.desktop.iconPositions); return l; }).slice(0, 100),
      apps: list('apps.json').slice(0, 200),
      bookmarks: list('bookmarks.json').filter(function (b) { return typeof b.url === 'string' && /^https?:\/\//.test(b.url); }).map(function (b) { return { label: String(b.label || b.url).slice(0, 300), url: b.url.slice(0, 4000) }; }).slice(0, 2000),
      saves: saves.games
    };
  }

  // ===================== Putting it back =====================
  // Files go first and in one step: when they do not fit, nothing has changed. Gives the names of parts that failed.
  async function restore(b, replace) {
    var failed = [], S = b.settings, all_ = P.schema();
    if (replace) OS.care.savePoint('Before restoring a backup');
    var done = await FS().restoreTree(b.nodes, replace);
    await OS.care.stopGame(); // an open game would write its old progress when the page closes
    async function step(name, fn) { try { await fn(); } catch (e) { failed.push(name); } }
    if (replace) await step('settings', function () {
      Object.keys(all_).forEach(function (k) { if (all_[k].scope !== 'deviceLocal' || PRIVATE.test(k)) return; if (!(own(S.local, k) && P.set(k, S.local[k]))) P.reset(k); });
      D().applySettings(S.synced); if (S.spots) localStorage.setItem(SPOTS, JSON.stringify(S.spots)); else localStorage.removeItem(SPOTS); D().applyIcons(S.icons); D().setSfx(S.sfx); if (S.light) D().setSiteLight(S.light === 'light');
    });
    await step('game shortcuts', async function () {
      var sc = SC(), here = {}; if (!sc) return;
      (await sc.all()).forEach(function (g) { here[g.id] = 1; });
      if (replace) for (var id in here) if (!b.shortcuts.some(function (g) { return g.id === id; })) await sc.del(id);
      for (var i = 0; i < b.shortcuts.length; i++) if (replace || !here[b.shortcuts[i].id]) await sc.put(b.shortcuts[i]);
      await sc.all(); // waits until they are written
    });
    await step('saved layouts', async function () {
      var have = (await OS.desktop.listLayouts()).map(function (l) { return l.name; });
      for (var i = 0; i < b.layouts.length; i++) if (replace || have.indexOf(b.layouts[i].name) === -1) await OS.desktop.putLayout(b.layouts[i]);
    });
    if (OS.webapps) {
      await OS.webapps.ready;
      for (var i = 0; i < b.apps.length; i++) await step('the app ' + String(isObj(b.apps[i].m) && b.apps[i].m.name || '').slice(0, 40), OS.webapps.adopt.bind(null, b.apps[i], replace));
    }
    await step('bookmarks', function () {
      var now = replace ? [] : json(ls(MARKS), []), have = {}; now.forEach(function (x) { have[x.url] = 1; });
      localStorage.setItem(MARKS, JSON.stringify(now.concat(b.bookmarks.filter(function (x) { return !have[x.url]; }))));
    });
    await step('saved progress', async function () {
      for (var i = 0; i < b.saves.length; i++) { var g = b.saves[i], old = replace ? null : await window.BYOGBackup.read(g.hash); if (!old || !old.entries.length) await window.BYOGBackup.write(g.hash, g.entries); }
    });
    return { files: done, failed: failed };
  }

  // ===================== Settings, Storage =====================
  function ui(box, ctx) {
    var say = h('p', 'byog-os-set-note'), row = h('div', 'byog-os-set-row'), file = h('input'), busy = false;
    function btn(text, id, fn) { var b = h('button', 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; b.id = id; b.addEventListener('click', function () { run(fn); }); row.appendChild(b); }
    function run(fn) { if (busy) return; busy = true; Promise.resolve().then(fn).catch(function (e) { say.textContent = ''; ctx.fail(e); }).then(function () { busy = false; }); }
    say.setAttribute('role', 'status'); file.type = 'file'; file.hidden = true; file.id = 'byog-os-set-backupfile'; file.accept = '.byog-backup,.zip';
    box.appendChild(h('p', 'byog-os-set-note', 'One file with everything in Files (Trash too), your settings, game shortcuts, saved progress, layouts, web apps and bookmarks. It leaves out sign-ins, your passcode, permissions, histories and the games kept under Recent.'));
    btn('Make a backup', 'byog-os-set-backup', async function () {
      var how = 'plain', pass = null;
      if (OS.vault.supported()) how = await K().dialog(ctx.app, { title: 'Encrypt the backup?', text: 'With a passphrase, nobody else can read the file. Without one, anyone who gets it can.', choices: [{ id: 'seal', label: 'Use a passphrase', primary: true }, { id: 'plain', label: 'Don\u2019t encrypt' }, { id: 'cancel', label: 'Cancel' }] });
      if (how === 'cancel') return;
      if (how === 'seal' && (pass = await OS.vault.askNew(ctx.app, 'Choose a passphrase')) === null) return;
      say.textContent = 'Collecting everything\u2026';
      var bytes = await make(pass), url = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' })), a = h('a'), d = new Date();
      a.href = url; a.download = 'uiohjo-' + d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2) + '.byog-backup'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
      say.textContent = 'Saved as ' + a.download + ' (' + K().fmtSize(bytes.length) + '). Keep it somewhere other than this device.';
    });
    btn('Restore a backup', 'byog-os-set-restore', function () { file.value = ''; file.click(); });
    file.addEventListener('change', function () {
      var f = file.files[0]; file.value = '';
      if (f) run(async function () {
        if (f.size > LIMITS.maxZipBytes) throw new Error('That file is too big.');
        say.textContent = 'Checking the backup\u2026';
        var bytes = new Uint8Array(await f.arrayBuffer()), b;
        try { b = await read(bytes); } catch (e) {
          if (!e.sealed) throw e;
          say.textContent = ''; var pass = await K().dialog(ctx.app, { title: 'Open the backup', text: 'Type the passphrase you gave it.', value: '', type: 'password', ok: 'Open' }); if (pass === null) return;
          say.textContent = 'Checking the backup\u2026'; b = await read(bytes, pass);
        }
        say.textContent = '';
        var count = b.nodes.filter(function (n) { return n.type === 'file'; }).length, on = window.__byogOSSync && window.__byogOSSync.on();
        var x = await K().dialog(ctx.app, { title: 'Restore this backup?', text: (b.created ? 'Made ' + new Date(b.created).toLocaleString(OS.time.locale(), { dateStyle: 'medium', timeStyle: 'short' }) + '. ' : '') + 'It has ' + [plural(count, 'file', 'files'), plural(b.shortcuts.length, 'game shortcut', 'game shortcuts'), plural(b.apps.length, 'web app', 'web apps'), 'saved progress for ' + plural(b.saves.length, 'game', 'games')].join(', ') + '.\n\nAdd: keeps what is here. A file that differs is added next to yours, and settings stay.\nReplace: Files, settings, shortcuts and bookmarks become what is in the backup. Anything newer there is deleted' + (on ? ', in your account too' : '') + '.\n\nSave open work first: the desktop restarts afterwards.', choices: [{ id: 'add', label: 'Add', primary: true }, { id: 'replace', label: 'Replace', danger: true }, { id: 'cancel', label: 'Cancel' }] });
        if (x !== 'add' && x !== 'replace') return;
        say.textContent = 'Restoring\u2026';
        var r = await restore(b, x === 'replace');
        say.textContent = '';
        await K().dialog(ctx.app, { title: r.failed.length ? 'Restored, with gaps' : 'Backup restored', text: plural(r.files.added, 'file', 'files') + ' put back' + (r.files.same ? ', ' + r.files.same + ' already here' : '') + '.' + (r.failed.length ? '\n\nThis did not work: ' + r.failed.join(', ') + '.' : '') + '\n\nThe desktop restarts now.', choices: [{ id: 'ok', label: 'Restart', primary: true }] });
        location.reload();
      });
    });
    [row, say, file].forEach(function (x) { box.appendChild(x); });
  }

  OS.backup = Object.freeze({ make: make, read: read, restore: restore, ui: ui, calm: calm, cells: cells });
})();
