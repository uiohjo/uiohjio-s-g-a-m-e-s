/*
 * Uiohjo OS — File index and File Check (Milestone 11: L14).
 *
 * window.BYOG_OS_KERNEL.index (OS.index):
 *   fresh()        true when the index matches what is in Files
 *   hashOf(node)   SHA-256 of one file, as the file would be on disk   -> Promise
 *   hashes()       { file id: SHA-256 } of every file, waits until the index is ready -> Promise
 *   search(text)   [{ id, at }] text files that hold it -> Promise
 *   state()        { files, done, worker, working }
 *
 * Work happens in a Web Worker; where one cannot start (some browsers with the offline file) the same code runs here in
 * small pieces while the page is idle. File text goes over in pieces too, so the screen stays smooth. The index is kept in memory only.
 * A saved check (the "File Check" program) is id, path, size and SHA-256 per file, in IndexedDB on this device.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.index || !OS.registry || !OS.tasks) return;
  var PIECE = 262144, TEXT_MAX = 1048576, TASK = 'index'; // PIECE is a multiple of 4: base64 can be cut there
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function FS() { return window.__byogOSFS; }
  function K() { return OS.appKit; }

  // Runs in the worker, or here. Must not use anything from outside itself.
  function engine() {
    var open = {}, texts = {};
    function hex(b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''); }
    return {
      piece: function (m) {
        var o = open[m.job] || (open[m.job] = { parts: [], text: m.keep ? [] : null });
        if (m.kind === 'base64') { var s = atob(m.data), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); o.parts.push(a); } else o.parts.push(new TextEncoder().encode(m.data));
        if (o.text) o.text.push(m.data.toLowerCase());
      },
      end: function (m) {
        var o = open[m.job] || { parts: [], text: null }; delete open[m.job];
        if (o.text && m.id) texts[m.id] = o.text.join(''); else if (m.id) delete texts[m.id];
        return new Blob(o.parts).arrayBuffer().then(function (b) { return crypto.subtle.digest('SHA-256', b); }).then(hex);
      },
      drop: function (ids) { ids.forEach(function (id) { delete texts[id]; }); },
      find: function (q) { var out = []; for (var id in texts) { var at = texts[id].indexOf(q); if (at !== -1 && out.push({ id: id, at: at }) >= 60) break; } return out; }
    };
  }
  function boss(make) { // the worker's side
    var e = make(); self.postMessage({ up: true });
    self.onmessage = function (x) {
      var m = x.data; function say(v) { self.postMessage({ n: m.n, v: v }); } function no(err) { self.postMessage({ n: m.n, e: String(err && err.message || err) }); }
      try { if (m.op === 'piece') { e.piece(m); say(1); } else if (m.op === 'end') e.end(m).then(say, no); else if (m.op === 'drop') { e.drop(m.ids); say(1); } else say(e.find(m.q)); } catch (err) { no(err); }
    };
  }
  var idle = window.requestIdleCallback ? function (f) { requestIdleCallback(f, { timeout: 500 }); } : function (f) { setTimeout(f, 12); };
  function breathe() { return new Promise(function (r) { if (document.hidden) setTimeout(r, 0); else idle(function () { r(); }); }); }
  var way = null, usesWorker = false;
  function start() { // Promise of send(message) -> Promise
    if (way) return way;
    return way = new Promise(function (done) {
      var w, url, settled = false, wait = {}, n = 0;
      function here() {
        if (settled) return; settled = true; if (w) w.terminate(); var e = engine();
        done(function (m) { return breathe().then(function () { if (m.op === 'piece') return e.piece(m); if (m.op === 'end') return e.end(m); if (m.op === 'drop') return e.drop(m.ids); return e.find(m.q); }); });
      }
      try {
        url = URL.createObjectURL(new Blob(['(' + boss + ')(' + engine + ')'], { type: 'text/javascript' })); w = new Worker(url);
        w.onerror = function (e) { e.preventDefault(); if (!settled) { here(); return; } way = null; usesWorker = false; Object.keys(wait).forEach(function (k) { wait[k][1](new Error('The index stopped.')); }); wait = {}; seen = {}; };
        w.onmessage = function (x) {
          var m = x.data;
          if (m.up) { if (settled) return; settled = usesWorker = true; URL.revokeObjectURL(url); done(function (q) { return new Promise(function (yes, no) { q.n = ++n; wait[n] = [yes, no]; w.postMessage(q); }); }); return; }
          var p = wait[m.n]; if (!p) return; delete wait[m.n]; if (m.e) p[1](new Error(m.e)); else p[0](m.v);
        };
        setTimeout(here, 4000);
      } catch (e) { here(); }
    });
  }

  var jobs = 0;
  function feed(data, id, keep) { // -> Promise of the SHA-256
    var job = ++jobs, d = String(data || ''), m = /^data:([^,]{0,200}),/.exec(d.slice(0, 210)), kind = 'text', at = 0;
    if (m && /;base64$/i.test(m[1])) { kind = 'base64'; at = m[0].length; } else if (m) d = decodeURIComponent(d.slice(m[0].length));
    return start().then(function (send) {
      function step() {
        if (at >= d.length) return send({ op: 'end', job: job, id: id });
        var to = Math.min(d.length, at + PIECE), c = d.charCodeAt(to - 1);
        if (kind === 'text' && to < d.length && c >= 0xd800 && c < 0xdc00) to--; // not between the halves of one character
        var part = d.slice(at, to); at = to;
        return send({ op: 'piece', job: job, kind: kind, data: part, keep: keep }).then(d.length > PIECE ? breathe : null).then(step);
      }
      return step();
    });
  }

  // ===================== The index =====================
  var seen = {}, dirty = true, running = null, timer = 0, count = { files: 0, done: 0 };
  function searchable(n) { return typeof n.data === 'string' && n.data.slice(0, 5) !== 'data:' && n.data.length <= TEXT_MAX; }
  function same(s, n) { return s && s.data === n.data; }
  function build() {
    if (running) return running;
    running = (async function () {
      do {
        dirty = false;
        var all = FS().all().filter(function (n) { return n.type === 'file'; }), now = Object.create(null), gone;
        all.forEach(function (n) { now[n.id] = 1; }); gone = Object.keys(seen).filter(function (id) { return !now[id]; });
        if (gone.length) { gone.forEach(function (id) { delete seen[id]; }); await (await start())({ op: 'drop', ids: gone }); }
        count = { files: all.length, done: 0 };
        for (var i = 0; i < all.length; i++) {
          var n = all[i];
          if (!same(seen[n.id], n)) { var data = n.data, hash = await feed(data, n.id, searchable(n)); seen[n.id] = { data: data, hash: hash }; if (i % 8 === 7) await breathe(); }
          count.done++;
        }
      } while (dirty);
    })().then(function () { running = null; OS.events.emit('index:ready', { files: count.files }); }, function (e) { running = null; dirty = true; throw e; });
    return running;
  }
  function later(ms) { dirty = true; clearTimeout(timer); if (OS.tasks.on(TASK)) timer = setTimeout(function () { build().catch(function () {}); }, ms); }
  function fresh() { return !dirty && !running; }
  OS.tasks.add({ id: TASK, title: 'File index', note: function () { return fresh() ? 'Ready: ' + count.files + (count.files === 1 ? ' file' : ' files') + '. Makes searching inside files quick, and File Check uses it.' : 'Reads new and changed files, for search and File Check.'; } });
  OS.prefs.watch('tasks.off', function () { if (OS.tasks.on(TASK) && dirty && FS()) later(500); });
  OS.events.on('desktop:ready', function () { FS().ready(function () { FS().watch(function () { later(1500); }); later(4000); }); });
  function hashes() { return build().then(function () { return dirty ? hashes() : Object.keys(seen).reduce(function (o, id) { o[id] = seen[id].hash; return o; }, Object.create(null)); }); }
  OS.index = Object.freeze({
    fresh: fresh, hashes: hashes, hashOf: function (n) { return feed(n.data, null, false); },
    search: function (q) { return start().then(function (send) { return send({ op: 'find', q: String(q).toLowerCase() }); }); },
    state: function () { return { files: count.files, done: count.done, worker: usesWorker, working: !!running }; }
  });

  // ===================== The saved check =====================
  var DB = 'byog-os-index';
  function db(mode, fn) {
    return new Promise(function (yes, no) {
      var r = indexedDB.open(DB, 1); r.onupgradeneeded = function () { r.result.createObjectStore('checks'); }; r.onerror = function () { no(new Error('This browser did not allow saving the check.')); };
      r.onsuccess = function () { var d = r.result, t = d.transaction('checks', mode), q = fn(t.objectStore('checks')); t.oncomplete = function () { d.close(); yes(q && q.result); }; t.onerror = t.onabort = function () { d.close(); no(t.error || new Error('The check could not be saved.')); }; };
    });
  }
  function sizeOf(n) { var d = String(n.data || ''); return /^data:[^,]*;base64,/.test(d.slice(0, 210)) ? Math.floor((d.length - d.indexOf(',') - 1) * 3 / 4) : d.length; }
  function live() { return FS().all().filter(function (n) { return n.type === 'file' && !FS().isTrashed(n.path); }); }
  async function remember() {
    var hs = await hashes(), files = {}; live().forEach(function (n) { if (hs[n.id]) files[n.id] = { path: n.path, hash: hs[n.id], mtime: n.mtime || 0 }; });
    await db('readwrite', function (s) { return s.put({ at: Date.now(), files: files }, 'last'); });
  }
  // edited: changed since, and its date says so. odd: the content is different but the date is not, which editing here never does.
  async function verify() {
    var was = await db('readonly', function (s) { return s.get('last'); }); if (!was) return null;
    var hs = await hashes(), out = { at: was.at, ok: 0, edited: [], odd: [], missing: [], added: [] }, here = Object.create(null);
    live().forEach(function (n) {
      here[n.id] = 1; var w = was.files[n.id]; if (!w) { out.added.push(n.path); return; }
      if (w.hash === hs[n.id]) out.ok++; else (w.mtime === (n.mtime || 0) ? out.odd : out.edited).push(n.path);
    });
    Object.keys(was.files).forEach(function (id) { if (!here[id]) out.missing.push(was.files[id].path); });
    return out;
  }
  async function twins() {
    var hs = await hashes(), by = Object.create(null); live().forEach(function (n) { if (n.data) (by[hs[n.id]] = by[hs[n.id]] || []).push(n); });
    return Object.keys(by).filter(function (k) { return by[k].length > 1; }).map(function (k) { return by[k]; });
  }

  // ===================== File Check, the program =====================
  function openable(path) { return btn(path, function () { FS().openNode(path); }, 'byog-os-pw-link'); }
  function group(box, title, paths, note) {
    if (!paths.length) return; box.appendChild(h('h3', '', title + ' (' + paths.length + ')')); if (note) box.appendChild(h('p', 'byog-os-set-note', note));
    var ul = h('ul', 'byog-os-pw-list'); paths.slice(0, 200).forEach(function (p) { var li = h('li'); li.appendChild(FS().get(p) ? openable(p) : h('span', '', p)); ul.appendChild(li); }); box.appendChild(ul);
    if (paths.length > 200) box.appendChild(h('p', 'byog-os-set-note', 'and ' + (paths.length - 200) + ' more'));
  }
  function buildApp(app) {
    app.body.textContent = ''; app.body.style.padding = '0';
    var root = h('div', 'byog-os-pw'), bar = h('div', 'byog-os-toolbar'), body = h('div', 'byog-os-pw-body'), say = h('p', 'byog-os-pw-say'), out = h('div'), picked = null, busy = false;
    say.setAttribute('role', 'status'); app.body.appendChild(root); root.appendChild(bar); root.appendChild(body);
    var one = h('div', 'byog-os-pw-one'), name = h('p', ''), sum = h('code', 'byog-os-pw-hash'), cmp = h('input'), verdict = h('p', 'byog-os-pw-verdict'), lab = h('label', 'byog-os-pw-field', 'Compare with');
    cmp.type = 'text'; cmp.spellcheck = false; cmp.autocomplete = 'off'; cmp.placeholder = 'Paste a SHA-256 checksum'; lab.appendChild(cmp); verdict.setAttribute('role', 'status');
    [name, sum, btn('Copy', function () { Promise.resolve().then(function () { return navigator.clipboard.writeText(sum.textContent); }).then(function () { say.textContent = 'Copied.'; }).catch(function () { say.textContent = 'Your browser did not allow copying.'; }); }), lab, verdict].forEach(function (e) { one.appendChild(e); }); one.hidden = true;
    function compare() { var v = cmp.value.trim().toLowerCase().replace(/^sha-?256[:=\s]*/, '').split(/\s/)[0]; verdict.className = 'byog-os-pw-verdict'; if (!v || !picked) { verdict.textContent = ''; return; } if (!/^[0-9a-f]{64}$/.test(v)) { verdict.textContent = 'A SHA-256 checksum has 64 characters, 0 to 9 and a to f.'; return; } verdict.textContent = v === picked ? 'It matches: this is exactly that file.' : 'It does not match: this is a different file, or it was changed.'; verdict.classList.add(v === picked ? 'is-good' : 'is-bad'); }
    cmp.addEventListener('input', compare);
    async function job(text, fn) {
      if (busy) return; busy = true; out.textContent = ''; one.hidden = true;
      var t = setInterval(function () { var s = OS.index.state(); if (s.working) say.textContent = text + ' ' + s.done + ' of ' + s.files; }, 200); say.textContent = text;
      try { say.textContent = await fn() || ''; } catch (e) { say.textContent = 'That did not work: ' + (e && e.message || e); } finally { clearInterval(t); busy = false; }
    }
    function show(path) {
      return job('Reading the file\u2026', async function () {
        var n = FS().get(path); if (!n || n.type !== 'file') return 'That file is no longer there.';
        picked = await OS.index.hashOf(n); name.textContent = n.path; sum.textContent = picked; cmp.value = ''; compare(); one.hidden = false; return 'SHA-256 checksum. The same file gives the same one on any computer.';
      });
    }
    async function choose() {
      var l = live().sort(function (a, b) { return a.path.localeCompare(b.path); }); if (!l.length) { say.textContent = 'There are no files yet.'; return; }
      out.textContent = ''; one.hidden = true; say.textContent = 'Choose a file.'; var f = h('input'), ul = h('ul', 'byog-os-pw-list'); f.type = 'search'; f.placeholder = 'Find a file'; f.setAttribute('aria-label', 'Find a file'); out.appendChild(f); out.appendChild(ul);
      function paint() { ul.textContent = ''; var q = f.value.toLowerCase(); l.filter(function (n) { return n.path.toLowerCase().indexOf(q) !== -1; }).slice(0, 100).forEach(function (n) { var li = h('li'); li.appendChild(btn(n.path, function () { show(n.path); }, 'byog-os-pw-link')); ul.appendChild(li); }); }
      f.addEventListener('input', paint); paint(); f.focus();
    }
    function date(t) { return new Date(t).toLocaleString(OS.time.locale(), { dateStyle: 'medium', timeStyle: 'short' }); }
    function check() {
      return job('Checking your files\u2026', async function () {
        var r = await verify(); if (!r) { out.appendChild(btn('Remember how my files are now', keep, 'byog-os-btn')); return 'Nothing to compare with yet. First let File Check remember your files; later it can tell what changed.'; }
        group(out, 'Different, but not edited here', r.odd, 'Their content changed while their date did not. Editing here always changes the date, so look at these first.');
        group(out, 'Missing', r.missing, 'Deleted, or in Trash.'); group(out, 'Edited since', r.edited); group(out, 'New', r.added);
        out.appendChild(btn('Remember how my files are now', keep, 'byog-os-btn'));
        return r.ok + (r.ok === 1 ? ' file is' : ' files are') + ' exactly as on ' + date(r.at) + '.' + (r.odd.length + r.missing.length + r.edited.length + r.added.length ? '' : ' Nothing else changed.');
      });
    }
    function keep() { return job('Reading your files\u2026', async function () { await remember(); return 'Remembered. Use \u201cCheck my files\u201d later to see what changed. This stays in this browser.'; }); }
    function doubles() {
      return job('Looking for copies\u2026', async function () {
        var g = await twins(); g.sort(function (a, b) { return sizeOf(b[0]) * (b.length - 1) - sizeOf(a[0]) * (a.length - 1); });
        g.slice(0, 100).forEach(function (l) { group(out, K().fmtSize(sizeOf(l[0])) + ' each', l.map(function (n) { return n.path; })); });
        return g.length ? g.length + (g.length === 1 ? ' file is' : ' files are') + ' there more than once, with exactly the same content.' : 'No file is there twice.';
      });
    }
    [['Check my files', check], ['Checksum of a file', choose], ['Find copies', doubles]].forEach(function (x) { bar.appendChild(btn(x[0], x[1], 'byog-os-tool')); });
    body.appendChild(say); body.appendChild(one); body.appendChild(out); say.textContent = 'File Check tells whether files are still exactly as they were.';
    app.onArg = function (a) { if (a && a.path) FS().ready(function () { show(a.path); }); };
    app.onClose = function () { out.textContent = ''; one.hidden = true; say.textContent = 'File Check tells whether files are still exactly as they were.'; };
  }
  OS.registry.register({ id: 'filecheck', title: 'File Check', icon: OS.icons.filecheck, w: 680, h: 520, minW: 300, desktop: false, pinned: false, keywords: 'integrity checksum sha-256 hash verify duplicate copies damaged index', build: buildApp });
})();
