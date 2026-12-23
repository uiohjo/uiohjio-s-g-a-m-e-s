/*
 * Uiohjo OS: Archives, the .zip manager (Milestone 10: L6).
 *
 *   OS.archive.compress(paths)              makes one .zip next to them; gives its path
 *   OS.archive.extract(path, { to, only })  unpacks into a new folder; gives its path
 *   OS.archive.pack(draft, paths), unpack(draft, node, to, only), read(node), bytesOf(node), dataOf(name, bytes)
 *
 * Reading and writing .zip is js/byog-zip.js; nothing leaves the browser. Files change through a draft, so everything
 * is unpacked or nothing is, with one Undo. What comes out of an archive is checked like any file from outside.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {}, Ops = window.__byogOSFilesOps, Z = window.BYOGZip;
  if (OS.archive || !Ops || !Z || !OS.registry) return;
  var norm = Ops.norm, base = Ops.base, parent = Ops.parent, MIME = 'application/zip';
  var LIMITS = { maxZipBytes: 68 * 1024 * 1024, maxTotalBytes: 200 * 1024 * 1024, maxEntries: 5000 };
  var PACKED = /\.(zip|vault|png|jpe?g|gif|webp|avif|mp3|m4a|ogg|opus|aac|flac|mp4|webm|mov|woff2?|7z|gz|rar)$/i;
  function FS() { return window.__byogOSFS; }
  function K() { return OS.appKit; }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }
  function stem(name) { return name.replace(/\.[^.]+$/, '') || name; }
  function isZip(n) { return !!n && n.type === 'file' && /\.zip$/i.test(n.path); }

  // ===================== Files as bytes, and back =====================
  function bytesOf(n) {
    var d = String(n.data || ''), m = /^data:([^,]*),/.exec(d);
    if (!m) return new TextEncoder().encode(d);
    if (!/;base64$/i.test(m[1])) return new TextEncoder().encode(decodeURIComponent(d.slice(m[0].length)));
    var s = atob(d.slice(m[0].length)), a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a;
  }
  function b64(a) { var p = []; for (var i = 0; i < a.length; i += 24573) p.push(btoa(String.fromCharCode.apply(null, a.subarray(i, i + 24573)))); return p.join(''); }
  // Text stays text, as with an import. Text that is not UTF-8 is kept byte for byte instead of guessed.
  function dataOf(name, bytes) {
    var mime = Z.mimeFor(name), known = mime !== 'application/octet-stream', k = FS().kind({ type: 'file', path: '/' + name, mime: known ? mime : '' });
    if (k === 'text' || k === 'game') {
      try { var t = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); if (!/^data:/.test(t)) return { data: t, mime: known ? mime : 'text/plain' }; } catch (e) {}
    }
    return { data: 'data:' + mime + ';base64,' + b64(bytes), mime: mime };
  }

  // ===================== Making one =====================
  async function pack(d, paths) {
    var out = [], used = Object.create(null), count = 0;
    function free(name) { var x = /\.[^.\/]+$/.exec(name), s = x ? name.slice(0, x.index) : name, n = name; for (var i = 2; used[n]; i++) n = s + ' (' + i + ')' + (x ? x[0] : ''); used[n] = 1; return n; }
    async function add(n, name) {
      if (n.type === 'dir') {
        var l = d.list(n.path); if (!l.length) out.push({ name: name + '/', data: new Uint8Array(0) });
        for (var i = 0; i < l.length; i++) await add(l[i], name + '/' + base(l[i].path));
        return;
      }
      out.push({ name: name, data: bytesOf(n), store: PACKED.test(name) });
      if (++count % 25 === 0) await pause();
    }
    paths = Ops.dedupePaths(paths);
    for (var i = 0; i < paths.length; i++) { var n = d.get(paths[i]); if (!n) throw new Error(base(paths[i]) + ': no such file or folder'); await add(n, free(paths[i] === '/' ? 'Files' : base(paths[i]))); }
    if (!out.length) throw new Error('There is nothing to put in the archive.');
    var data = 'data:' + MIME + ';base64,' + b64(await Z.write(out));
    if (data.length > FS().maxSize) throw new Error('That is too much for one archive here (the limit is about 64 MB).');
    return data;
  }

  // ===================== Opening one =====================
  function read(n) { var b = bytesOf(n); return Z.read(b.buffer.byteLength === b.length ? b.buffer : b.slice().buffer, LIMITS); }
  function clean(part) { // names from an archive can be anything
    var p = part.replace(/[\u0000-\u001f\\]/g, '_').trim(); if (!p || p === '.' || p === '..') p = '_';
    if (p.length > 120) { var x = (/\.[^.]{1,10}$/.exec(p) || [''])[0]; p = p.slice(0, 120 - x.length) + x; }
    return p;
  }
  function under(name, only) { return !only || only.some(function (o) { return name === o || name.indexOf(o.replace(/\/$/, '') + '/') === 0; }); }
  // Puts the files (or only some) in the folder `to`, which it makes. A name that is taken gets a number.
  async function unpack(d, zip, to, only, from) {
    var made = Object.create(null), names = Array.from(zip.keys()).filter(function (x) { return under(x, only); }), folders = (zip.folders || []).filter(function (x) { return under(x, only); }), n = 0;
    from = from || '';
    if (!names.length && !folders.length) throw new Error('There is nothing in it to unpack.');
    var all = names.map(function (x) { return new File([zip.get(x)], base(x), { type: Z.mimeFor(x) }); }), ok = new Set(await OS.security.vet(all)), left = all.length - ok.size;
    names = names.filter(function (x, i) { return ok.has(all[i]); });
    function dir(p) { // folder in the archive -> folder in Files
      if (p === '' || p === from.replace(/\/$/, '')) { if (made['']) return made['']; d.mkdir(to, true); return (made[''] = to); }
      if (made[p]) return made[p];
      var up = dir(p.indexOf('/') < 0 ? '' : p.slice(0, p.lastIndexOf('/'))), t = norm(clean(p.split('/').pop()), up), o = d.get(t);
      if (o && o.type !== 'dir') { t = d.free(t); o = null; }
      if (!o) d.mkdir(t);
      return (made[p] = t);
    }
    dir('');
    folders.forEach(dir);
    for (var j = 0; j < names.length; j++) {
      var name = names[j], cut = name.lastIndexOf('/'), x = dataOf(base(name), zip.get(name));
      d.write(d.free(norm(clean(base(name)), dir(cut < 0 ? '' : name.slice(0, cut)))), x.data, x.mime);
      if (++n % 25 === 0) await pause();
    }
    return { files: n, left: left };
  }

  function draft() { return Ops.draft(FS(), OS.security.guardFS('archives')); }
  async function compress(paths, to) {
    var d = draft(); paths = Ops.dedupePaths(paths); if (!paths.length) throw new Error('Nothing is selected.');
    var p = d.free(to || norm((paths.length === 1 ? (d.get(paths[0]).type === 'dir' ? base(paths[0]) : stem(base(paths[0]))) : 'Archive') + '.zip', parent(paths[0])));
    d.write(p, await pack(d, paths), MIME);
    await d.commit('Compress to ' + base(p)); return p;
  }
  async function extract(path, o) {
    o = o || {};
    var d = draft(), n = d.get(path); if (!isZip(n)) throw new Error('This is not a .zip archive.');
    var to = o.to ? norm(o.to, parent(path)) : d.free(norm(stem(base(path)), parent(path)));
    var r = await unpack(d, o.zip || await read(n), to, o.only, o.from);
    if (!r.files && r.left) return { path: '', files: 0, left: r.left };
    await d.commit('Extract ' + base(path)); return { path: to, files: r.files, left: r.left };
  }
  OS.archive = Object.freeze({ compress: compress, extract: extract, pack: pack, unpack: unpack, read: read, bytesOf: bytesOf, dataOf: dataOf, isZip: isZip });

  // ===================== In Terminal and scripts =====================
  if (OS.shell) {
    OS.shell.add('zip', ['zip <archive.zip> <path…>', 'make a .zip archive', async function (c) {
      OS.shell.flags(c, 'rq'); OS.shell.need(c, 2);
      var p = OS.shell.at(c, c.args.shift()); if (!/\.zip$/i.test(p)) p += '.zip';
      if (c.d.get(p)) throw new Error(base(p) + ' already exists.');
      c.d.write(p, await pack(c.d, c.args.map(function (a) { return OS.shell.node(c, a).path; })), MIME);
    }]);
    OS.shell.add('unzip', ['unzip [-l] <archive.zip> [folder]', 'unpack an archive (-l lists what is in it)', async function (c) {
      var f = OS.shell.flags(c, 'lq'); OS.shell.need(c, 1);
      var n = OS.shell.node(c, c.args[0]); if (!isZip(n)) throw new Error(c.args[0] + ': not a .zip archive');
      var zip = await read(n);
      if (f.l) { (zip.folders || []).map(function (x) { return x + '/'; }).concat(Array.from(zip.keys())).sort().forEach(c.out); return; }
      var r = await unpack(c.d, zip, c.args[1] ? OS.shell.at(c, c.args[1]) : c.d.free(norm(stem(base(n.path)), c.s.cwd)));
      if (r.left) c.out(r.left + ' left out');
    }]);
  }

  // ===================== The program =====================
  function build(app) {
    var cur = null, at = '', chosen = Object.create(null), shown = '', msg = '', busy = false; // cur: { id, data, zip }
    var root = h('div', 'byog-os-app byog-os-vault byog-os-arc'), bar = h('div', 'byog-os-toolbar'), say = h('p', 'byog-os-vault-say'), main = h('div', 'byog-os-vault-main'), list = h('div', 'byog-os-arc-list'), pane = h('div', 'byog-os-vault-pane'), file = h('input');
    file.type = 'file'; file.accept = '.zip,application/zip'; file.hidden = true; file.id = 'byog-os-arc-file'; say.setAttribute('role', 'status');
    main.appendChild(list); main.appendChild(pane); [bar, say, main, file].forEach(function (x) { root.appendChild(x); }); app.body.appendChild(root);
    function job(fn) {
      if (busy) return Promise.resolve();
      busy = true; root.classList.add('is-busy'); root.setAttribute('aria-busy', 'true');
      return Promise.resolve().then(fn).catch(function (e) { K().fail(app, e); }).then(function () { busy = false; root.classList.remove('is-busy'); root.removeAttribute('aria-busy'); });
    }
    function tell(t) { msg = t; }
    async function open(id) {
      var n = FS().getById(id); if (!n) throw new Error('That archive is no longer there.');
      var zip = await read(n); cur = { id: id, data: n.data, zip: zip }; at = ''; shown = ''; chosen = Object.create(null); paint();
    }
    function inside() { // what is in the folder that is shown: [name, full name, is a folder, bytes, files]
      var seen = Object.create(null), out = [];
      function put(full, dir, size) {
        if (full.indexOf(at) !== 0 || full === at) return;
        var rest = full.slice(at.length), cut = rest.indexOf('/'), name = cut < 0 ? rest : rest.slice(0, cut), isDir = dir || cut >= 0, key = name + (isDir ? '/' : '');
        if (!seen[key]) out.push(seen[key] = [name, at + name, isDir, 0, 0]);
        if (!dir) { seen[key][3] += size; seen[key][4]++; }
      }
      (cur.zip.folders || []).forEach(function (f) { put(f, true, 0); }); cur.zip.forEach(function (b, name) { put(name, false, b.length); });
      return out.sort(function (a, b) { return a[2] === b[2] ? a[0].localeCompare(b[0], undefined, { numeric: true }) : a[2] ? -1 : 1; });
    }
    function out(only) {
      return job(async function () {
        var n = FS().getById(cur.id); if (!n) throw new Error('That archive is no longer there.');
        var F = FS(), def = Ops.draft(F).free(norm(stem(base(n.path)), parent(n.path))), to = await K().dialog(app, { title: 'Extract to which folder?', text: 'It is made if it isn\u2019t there yet.', value: def, ok: 'Extract' });
        if (to === null || !to.trim()) return;
        var r = await extract(n.path, { to: to.trim(), only: only, zip: cur.zip, from: only ? at : '' });
        tell(r.path ? (r.files === 1 ? '1 file is' : r.files + ' files are') + ' in ' + r.path + (r.left ? '. ' + r.left + ' left out.' : '.') : 'Nothing was unpacked.');
        paint(); if (r.path) OS.registry.open('files', { path: r.path });
      });
    }
    function preview() {
      pane.textContent = '';
      var b = shown && cur.zip.get(shown); if (!b) { pane.appendChild(h('p', 'byog-os-set-note', 'Choose a file to look at it, or a folder to open it.')); return; }
      var x = dataOf(base(shown), b), k = FS().kind({ type: 'file', path: '/' + shown, mime: x.mime }), why = OS.security.inspect(base(shown), x.data, x.mime), what;
      pane.appendChild(h('h3', '', base(shown))); pane.appendChild(h('p', 'byog-os-set-note', K().fmtSize(b.length)));
      why.forEach(function (w) { pane.appendChild(h('p', 'byog-os-arc-warn', w)); });
      if (k === 'image' && !why.length) { what = h('img'); what.alt = base(shown); what.src = x.data; }
      else if ((k === 'text' || k === 'game') && !/^data:/.test(x.data)) { what = h('textarea', 'byog-os-vault-text'); what.readOnly = true; what.value = x.data.slice(0, 200000); what.setAttribute('aria-label', 'Text of ' + base(shown)); }
      else what = h('p', 'byog-os-set-note', 'There is no preview for this kind of file.');
      pane.appendChild(what);
    }
    function home() {
      var all = FS().all().filter(function (n) { return isZip(n) && !FS().isTrashed(n.path); }).sort(function (a, b) { return a.path < b.path ? -1 : 1; });
      all.forEach(function (n) { var b = btn('', function () { job(function () { return open(n.id); }); }, 'byog-os-vault-item'); b.setAttribute('data-archive', n.path); b.appendChild(h('strong', '', base(n.path))); b.appendChild(h('span', '', parent(n.path))); list.appendChild(b); });
      bar.appendChild(btn('Compress a folder', function () { job(async function () { var p = await OS.security.pickFolder(app, 'a new archive'); if (!p) return; var z = await compress([p]); await open(FS().get(z).id); }); }, 'byog-os-btn'));
      bar.appendChild(btn('Add from this device', function () { file.value = ''; file.click(); }));
      pane.appendChild(h('p', 'byog-os-set-note', (all.length ? 'Choose an archive to look inside. ' : 'There are no .zip archives in Files yet. ') + 'To make one, choose files in Files, right-click them and take Compress to .zip.'));
    }
    function paint() {
      bar.textContent = ''; list.textContent = ''; pane.textContent = ''; say.textContent = msg; msg = '';
      if (!cur) return home();
      var node = FS().getById(cur.id), rows = inside(), picks = Object.keys(chosen);
      bar.appendChild(btn('All archives', function () { cur = null; paint(); }));
      var all = btn('Extract all', function () { out(null); }, 'byog-os-btn'); all.id = 'byog-os-arc-all'; bar.appendChild(all);
      var some = btn('Extract chosen', function () { out(Object.keys(chosen)); }); some.id = 'byog-os-arc-some'; some.disabled = !picks.length; bar.appendChild(some);
      bar.appendChild(h('span', 'byog-os-vault-name', node ? base(node.path) : 'Archive'));
      if (at) { var up = btn('Up', function () { at = at.slice(0, -1); at = at.slice(0, at.lastIndexOf('/') + 1); chosen = Object.create(null); shown = ''; paint(); }, 'byog-os-tool'); up.id = 'byog-os-arc-up'; list.appendChild(up); list.appendChild(h('p', 'byog-os-set-note', at.slice(0, -1))); }
      rows.forEach(function (r) {
        var row = h('div', 'byog-os-arc-row'), tick = h('input'), b = btn('', function () { if (r[2]) { at = r[1] + '/'; chosen = Object.create(null); shown = ''; } else shown = r[1]; paint(); }, 'byog-os-vault-item');
        tick.type = 'checkbox'; tick.checked = !!chosen[r[1]]; tick.setAttribute('aria-label', 'Choose ' + r[0]); tick.setAttribute('data-pick', r[1]);
        tick.addEventListener('change', function () { if (tick.checked) chosen[r[1]] = 1; else delete chosen[r[1]]; some.disabled = !Object.keys(chosen).length; });
        b.setAttribute('data-entry', r[1]); if (shown === r[1]) b.setAttribute('aria-current', 'true');
        b.appendChild(h('strong', '', r[0] + (r[2] ? '/' : ''))); b.appendChild(h('span', '', r[2] ? (r[4] === 1 ? '1 file, ' : r[4] + ' files, ') + K().fmtSize(r[3]) : K().fmtSize(r[3])));
        row.appendChild(tick); row.appendChild(b); list.appendChild(row);
      });
      if (!rows.length) list.appendChild(h('p', 'byog-os-set-note', 'This folder is empty.'));
      preview();
    }
    file.addEventListener('change', function () {
      var f = file.files; if (f.length) job(async function () {
        var ok = await OS.security.vet(f); if (!ok.length) return;
        if (ok[0].size > LIMITS.maxZipBytes) throw new Error('That archive is too big (the limit is about 64 MB).');
        var data = 'data:' + MIME + ';base64,' + b64(new Uint8Array(await ok[0].arrayBuffer())), F = FS(), n = await F.create(F.uniqueName(F.get('/Documents') ? '/Documents' : '/', clean(ok[0].name)), data, MIME);
        await open(n.id);
      });
    });
    FS().watch(function () { if (!cur && !busy && app.open && root.isConnected) paint(); });
    app.onOpen = function () { if (!cur) paint(); };
    app.onClose = function () { cur = null; };
    app.onArg = function (a) { var n = a && a.path && FS().get(a.path); if (n) job(function () { return open(n.id); }); };
    FS().ready(paint);
  }
  OS.registry.register({ id: 'archives', title: 'Archives', icon: OS.icons.zip, w: 820, h: 540, minW: 300, desktop: false, pinned: false, mimeTypes: [MIME], keywords: 'zip unzip compress extract archive pack unpack', build: build });
})();
