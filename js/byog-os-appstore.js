/*
 * Uiohjo OS — Web apps and the marketplace (Milestone 8: I2, I7, I8).
 *
 * window.BYOG_OS_KERNEL.webapps (OS.webapps):
 *   ready                 a promise: the installed apps are registered
 *   has(id) / from(id)    id is the registry id, 'web-<app id>'
 *   install(app, pkg) / remove(id) / checkUpdate(id) / update(id, found) / clearData(id) / problems(id) / mend(id) / stop()
 *   listing()             a promise: the marketplace apps, [{ id, m }]
 *   getApp(app, id)       asks, then installs one of them; gives its id, or null
 *   market(box, app, open)   draws the "Made for Uiohjo" page of Storefront; returns a function that draws it again
 *
 * A web app is one self-contained page, kept in this browser (IndexedDB byog-os-webapps) and never on the desktop's own page.
 *
 * How it is closed off:
 *   page > outer frame (strict CSP, no script of its own) > app frame, both with sandbox "allow-scripts allow-forms"
 *   Forms only raise their submit event: form-action 'none' stops them from sending. Without allow-same-origin the app has its own unnamed origin: no localStorage, IndexedDB, cookies, account or window of ours.
 *   The outer frame's CSP is inherited by the app, and its frame-src 'none' also stops the app from leaving for another address,
 *   which would carry data out. Scripts from elsewhere never run. 'web' only opens connections, pictures and media over https.
 *   The app talks to the page by postMessage. A message counts only when it comes from exactly the app frame of an open window,
 *   and the permission is checked here on every request (OS.grants), never in the frame.
 *
 * Package: JSON { format: 'uiohjo-app-1', id, name, version, author, description, shelf, tags, capabilities, icon, w, h,
 *   html }   or, instead of html, { entry, sha256 }: a page next to the package file.
 * Inside the app: localStorage (kept by the desktop, 1 MB) and window.uiohjo, see kit() below and apps/README.md.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.webapps || !OS.registry || !OS.library) return;
  var R = OS.registry, P = OS.prefs, DB = 'byog-os-webapps', PRE = 'web-', FORMAT = 'uiohjo-app-1';
  var MAX_HTML = 3e6, MAX_ICON = 9e4, MAX_DATA = 1e6, MAX_SAVE = 5e6, FOLDER = '/Documents/Apps';
  var SHELVES = ['Games', 'Media', 'Learn', 'Create', 'Work', 'Tools'], CAPS = ['files', 'web', 'clipboard', 'notifications'];
  var apps = Object.create(null); // registry id: { m: manifest, html, hash, from, added, updated }
  var frames = [], stopped = false;
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
  function K() { return OS.appKit; }
  function has(id) { return !!apps[id]; }

  // ===================== Storage =====================
  var dbp = null;
  function db() {
    return dbp || (dbp = new Promise(function (yes, no) {
      var q = indexedDB.open(DB, 1);
      q.onupgradeneeded = function () { q.result.createObjectStore('apps'); q.result.createObjectStore('data'); };
      q.onsuccess = function () { q.result.onversionchange = function () { q.result.close(); dbp = null; }; yes(q.result); };
      q.onerror = q.onblocked = function () { dbp = null; no(new Error('This browser does not let the site keep apps. A private window can cause this.')); };
    }));
  }
  function tx(store, mode, fn) {
    return db().then(function (d) {
      return new Promise(function (yes, no) {
        var t = d.transaction(store, mode), out = fn(t.objectStore(store));
        t.oncomplete = function () { yes(out && 'result' in out ? out.result : undefined); };
        t.onabort = t.onerror = function () { no(new Error('This browser\u2019s storage is full or blocked, so nothing was saved.')); };
      });
    });
  }
  function hash(text) {
    if (!(window.crypto && crypto.subtle)) return Promise.reject(new Error('This browser can\u2019t check apps here, so none can be installed.'));
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join(''); });
  }

  // ===================== Packages: untrusted, so every value is checked =====================
  function words(v, max) { return typeof v === 'string' ? v.replace(/[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : ''; }
  function goodIcon(v) { return typeof v === 'string' && v.length <= MAX_ICON && /^data:image\/(png|webp|jpeg|svg\+xml);base64,[A-Za-z0-9+/]+=*$/.test(v) ? v : ''; }
  function num(v, a, b, d) { return typeof v === 'number' && isFinite(v) ? Math.max(a, Math.min(b, Math.round(v))) : d; }
  function clean(o) {
    if (!o || typeof o !== 'object' || o.format !== FORMAT) throw new Error('This is not an app package for Uiohjo OS.');
    var m = { id: String(o.id || ''), name: words(o.name, 40), version: String(o.version || ''), author: words(o.author, 60), description: words(o.description, 200), icon: goodIcon(o.icon), w: num(o.w, 280, 1600, 720), h: num(o.h, 240, 1200, 520) };
    if (!/^[a-z0-9][a-z0-9-]{1,39}$/.test(m.id) || !m.name) throw new Error('The package has no valid name.');
    if (!/^\d{1,6}(\.\d{1,6}){0,3}$/.test(m.version)) throw new Error('The package has no valid version number.');
    m.shelf = SHELVES.indexOf(o.shelf) !== -1 ? o.shelf : 'Tools';
    m.tags = (Array.isArray(o.tags) ? o.tags : []).filter(function (t) { return typeof t === 'string' && /^[a-z0-9][a-z0-9 -]{0,19}$/.test(t); }).slice(0, 6);
    var ask = Array.isArray(o.capabilities) ? o.capabilities : [];
    if (ask.some(function (c) { return CAPS.indexOf(c) === -1; })) throw new Error('The app asks for something Uiohjo OS does not have. A newer version may be needed.');
    m.capabilities = CAPS.filter(function (c) { return ask.indexOf(c) !== -1; });
    return m;
  }
  function newer(a, b) { a = a.split('.'); b = b.split('.'); for (var i = 0; i < 4; i++) { var d = (+a[i] || 0) - (+b[i] || 0); if (d) return d > 0; } return false; }
  function load(url) {
    return fetch(url, { cache: 'no-cache', credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) {
      if (!r.ok) throw new Error('The address answered with an error (' + r.status + ').');
      if (+r.headers.get('content-length') > MAX_HTML * 2) throw new Error('That is too big for an app.');
      return r.text();
    }, function () { throw new Error(navigator.onLine === false ? 'You are offline.' : 'Your browser couldn\u2019t read that address. The site may be down, or may not let other sites read it. You can download the package there and use Install from file.'); });
  }
  // Gives { m, html, hash, from }. `sum` is the SHA-256 the text must have.
  function open(text, from, sum) {
    return hash(text).then(function (got) {
      if (sum && got !== sum) throw new Error('The app does not match the one in the marketplace list, so it was not installed. Try again later.');
      var o; try { o = JSON.parse(text); } catch (e) { throw new Error('This is not an app package for Uiohjo OS.'); }
      var m = clean(o);
      if (typeof o.html === 'string') return [m, o.html];
      if (from.kind !== 'link' || typeof o.entry !== 'string') throw new Error('The package has no page in it.');
      var at = new URL(o.entry, from.url), home = new URL(from.url);
      if (at.origin !== home.origin) throw new Error('The app\u2019s page is on another site than its package, which is not allowed.');
      return load(at.href).then(function (page) { return hash(page).then(function (g) { if (g !== o.sha256) throw new Error('The app\u2019s page does not match its package.'); return [m, page]; }); });
    }).then(function (r) {
      if (!r[1].trim() || r[1].length > MAX_HTML) throw new Error(r[1].trim() ? 'The app is too big (the limit is 3 MB).' : 'The app is empty.');
      return hash(r[1]).then(function (g) { return { m: r[0], html: r[1], hash: g, from: from }; });
    });
  }
  function goodLink(v) {
    var u; try { u = new URL(String(v).trim()); } catch (e) { throw new Error('Enter the full link, starting with https://.'); }
    if (u.protocol !== 'https:' || u.username || u.password) throw new Error('Only links that start with https:// can be used.');
    return u.href;
  }
  // A plain .html file becomes an app without permissions.
  function fromFile(name, text) {
    if (!/\.html?$/i.test(name)) return open(text, { kind: 'file' });
    var title = words(new DOMParser().parseFromString(text, 'text/html').title, 40) || words(name.replace(/\.html?$/i, ''), 40) || 'My app';
    var id = 'file-' + (title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30) || 'app');
    return open(JSON.stringify({ format: FORMAT, id: id, name: title, version: '1.0', description: 'Added from ' + words(name, 80) + '.', html: text }), { kind: 'file', page: true });
  }
  function fromText(from) { return from.backup ? 'a backup' : from.kind === 'market' ? 'the marketplace' : from.kind === 'link' ? new URL(from.url).host : 'A file you added'; }

  // ===================== Install, update, remove =====================
  function iconOf(m) { return m.icon ? '<image width="24" height="24" href="' + m.icon + '"/>' : OS.icons.app; } // the pattern in goodIcon() leaves no way out of the quotes
  function register(rec) {
    var id = PRE + rec.m.id, m = rec.m;
    apps[id] = rec;
    R.register({ id: id, title: m.name, icon: iconOf(m), w: m.w, h: m.h, minW: 260, group: 'apps', desktop: false, pinned: false, source: 'web', version: m.version, shelf: m.shelf, tags: m.tags,
      description: m.description || 'A web app.', keywords: 'web app ' + m.author, capabilities: m.capabilities, build: function (win) { build(win, id); } });
    return id;
  }
  // Another program with the same name could be mistaken for it, and would share its folder.
  function clash(pkg) {
    var id = PRE + pkg.m.id, now = apps[id], same = R.list().filter(function (d) { return d.id !== id && d.title.toLowerCase() === pkg.m.name.toLowerCase(); })[0];
    if (same) return 'There is already a program called ' + same.title + '.';
    if (now && (now.from.kind !== pkg.from.kind || now.from.url !== pkg.from.url)) return now.m.name + ' is already installed from another place (' + fromText(now.from) + '). Remove that one first.';
    return '';
  }
  var ASKS = { files: 'open files you pick and use its own folder', web: 'use the internet', clipboard: 'copy text to your clipboard', notifications: 'show notifications' };
  function asks(list) { return list.map(function (c) { return ASKS[c]; }).join(', ').replace(/, ([^,]*)$/, ' and $1'); }
  function write(pkg) {
    var id = PRE + pkg.m.id, old = apps[id], rec = { m: pkg.m, html: pkg.html, hash: pkg.hash, from: pkg.from, added: old ? old.added : Date.now(), updated: Date.now() };
    return tx('apps', 'readwrite', function (s) { s.put(rec, pkg.m.id); }).then(function () {
      if (old) R.unregister(id);
      return register(rec);
    });
  }
  function shut(id) { frames.filter(function (f) { return f.id === id; }).forEach(function (f) { window.__byogOSDesk.closeWindow(f.win, true); }); return new Promise(function (r) { setTimeout(r, 260); }).then(flush); }
  // Asks first. Gives the registry id, or null when the person says no.
  function install(app, pkg) {
    var no = clash(pkg), m = pkg.m, id = PRE + m.id, old = apps[id];
    if (no) return Promise.reject(new Error(no));
    if (old && !(pkg.from.kind === 'file') && !newer(m.version, old.m.version)) return Promise.reject(new Error(m.name + ' is already installed.'));
    return K().dialog(app, {
      title: (old ? 'Replace ' : 'Install ') + m.name + '?',
      text: (old ? 'You have version ' + old.m.version + '. What you saved in it stays. ' : '') + 'Version ' + m.version + (m.author && pkg.from.kind === 'market' ? ' by ' + m.author : '') + ', from ' + (pkg.from.kind === 'file' ? 'a file' : fromText(pkg.from)) + '. It runs in a closed frame and can\u2019t see your files, account or other programs. ' +
        (m.capabilities.length ? 'It will ask you before it may ' + asks(m.capabilities) + '.' : 'It asks for no permissions.') + (pkg.from.kind === 'link' ? ' Only install apps from people you trust.' : ''),
      choices: [{ id: 'yes', label: old ? 'Replace' : 'Install', primary: true }, { id: 'cancel', label: 'Cancel' }]
    }).then(function (x) {
      if (x !== 'yes') return null;
      return (old ? shut(id) : Promise.resolve()).then(function () { return write(pkg); }).then(function () { OS.library.log(id, (old ? 'Replaced with version ' : 'Installed version ') + m.version + ' from ' + (pkg.from.kind === 'file' ? 'a file' : fromText(pkg.from))); return id; });
    });
  }
  // From a backup, which anyone could have made: checked like a new package, and nothing in it is allowed anything yet.
  function adopt(a, over) {
    var m = clean(Object.assign({}, a.m, { format: FORMAT })), id = PRE + m.id, f = a.from && typeof a.from === 'object' ? a.from : {}, data = Object.create(null);
    var from = f.kind === 'market' ? { kind: 'market', backup: true } : f.kind === 'link' ? { kind: 'link', url: goodLink(f.url), backup: true } : { kind: 'file', backup: true };
    if (typeof a.html !== 'string' || !a.html.trim() || a.html.length > MAX_HTML) return Promise.reject(new Error('The app is damaged.'));
    if (apps[id] && !over) return Promise.resolve();
    var no = R.list().some(function (d) { return d.id !== id && d.title.toLowerCase() === m.name.toLowerCase(); });
    if (no) return Promise.reject(new Error('There is already a program with that name.'));
    data = dict(a.data && typeof a.data === 'object' ? a.data : null);
    return hash(a.html).then(function (g) { return write({ m: m, html: a.html, hash: g, from: from }); }).then(function () { return tx('data', 'readwrite', function (s) { if (sizeOf(data) <= MAX_DATA) s.put(Object.assign({}, data), m.id); }); });
  }
  function remove(id) {
    var rec = apps[id];
    if (!rec) return Promise.reject(new Error('That app is not here.'));
    return shut(id).then(function () { return tx('apps', 'readwrite', function (s) { s.delete(rec.m.id); }); }).then(function () { return clearData(id); }).then(function () {
      var g = P.get('apps.grants'), b = P.get('wm.bounds');
      if (g[id]) { delete g[id]; P.set('apps.grants', g); }
      OS.security.dropRule(id);
      if (b && b[id]) { delete b[id]; P.set('wm.bounds', b); }
      OS.startup.set(id, false);
      delete apps[id]; R.unregister(id);
      OS.library.log(id, 'Removed ' + rec.m.name);
    });
  }
  function catalog() {
    return load('apps/catalog.json').then(function (t) {
      var o; try { o = JSON.parse(t); } catch (e) {}
      if (!o || o.format !== 'uiohjo-catalog-1' || !Array.isArray(o.apps)) throw new Error('The marketplace list could not be read.');
      return o.apps.map(function (a) {
        try { var m = clean(Object.assign({}, a, { format: FORMAT })); } catch (e) { return null; }
        return /^[a-z0-9-]+\.json$/.test(a.file) && /^[0-9a-f]{64}$/.test(a.sha256) ? { m: m, file: a.file, sum: a.sha256, bytes: +a.bytes || 0 } : null;
      }).filter(Boolean);
    });
  }
  function fetchMarket(a) { return load('apps/' + a.file).then(function (t) { return open(t, { kind: 'market' }, a.sum); }).then(function (p) { if (p.m.id !== a.m.id) throw new Error('The marketplace list is wrong about this app.'); return p; }); }
  // Gives { version, ask, get() } when there is a newer one, else null.
  function checkUpdate(id) {
    var rec = apps[id];
    if (!rec || rec.from.kind === 'file') return Promise.resolve(null);
    var fresh = function (m) { return m.capabilities.filter(function (c) { return rec.m.capabilities.indexOf(c) === -1; }); };
    if (rec.from.kind === 'market') return catalog().then(function (l) {
      var a = l.filter(function (x) { return x.m.id === rec.m.id; })[0];
      return a && newer(a.m.version, rec.m.version) ? { version: a.m.version, ask: fresh(a.m), get: function () { return fetchMarket(a); } } : null;
    });
    return load(rec.from.url).then(function (t) {
      var o; try { o = JSON.parse(t); } catch (e) { throw new Error('The package at its link can\u2019t be read any more.'); }
      var m = clean(o);
      if (m.id !== rec.m.id) throw new Error('Another app is at that link now, so nothing was changed.');
      return newer(m.version, rec.m.version) ? { version: m.version, ask: fresh(m), get: function () { return open(t, rec.from); } } : null;
    });
  }
  function update(id, found) {
    var old = apps[id].m.version;
    return found.get().then(function (pkg) {
      var no = clash(pkg); if (no || PRE + pkg.m.id !== id) throw new Error(no || 'That is another app.');
      return shut(id).then(function () { return write(pkg); }).then(function () { OS.library.log(id, 'Updated from version ' + old + ' to ' + pkg.m.version); });
    });
  }
  function problems(id) { var r = apps[id]; return hash(r.html).then(function (g) { return g === r.hash ? [] : ['Its stored copy is damaged.']; }); }
  // Repair: a damaged copy is fetched again where it came from, only when it is the very same one.
  function mend(id) {
    var rec = apps[id];
    if (rec.from.kind === 'file') return Promise.reject(new Error('Its stored copy is damaged. Install it from the file again.'));
    return (rec.from.kind === 'market' ? catalog().then(function (l) { var a = l.filter(function (x) { return x.m.id === rec.m.id; })[0]; if (!a) throw new Error('It is not in the marketplace any more.'); return fetchMarket(a); }) : load(rec.from.url).then(function (t) { return open(t, rec.from); }))
      .then(function (pkg) { if (pkg.m.id !== rec.m.id) throw new Error('Another app is at that link now, so nothing was changed.'); return write(pkg); });
  }

  // ===================== What an app keeps =====================
  // Only changed keys are written, so two tabs of the site do not undo each other.
  // A page that closes cannot finish a database write. What is not written yet then goes to localStorage, and is written at the next start.
  var UNSAVED = 'byog-os-webapps-unsaved:', note = UNSAVED + Date.now().toString(36) + Math.random().toString(36).slice(2), noted = false, going = [];
  var waiting = Object.create(null), timer = null, last = Promise.resolve();
  function sizeOf(map) { return Object.keys(map).reduce(function (n, k) { return n + k.length + map[k].length; }, 0); }
  function dict(o) { var out = Object.create(null); if (o) Object.keys(o).forEach(function (k) { if (typeof o[k] === 'string') out[k] = o[k]; }); return out; }
  function flush() {
    clearTimeout(timer); timer = null;
    var now = waiting; waiting = Object.create(null);
    if (Object.keys(now).length) going.push(now);
    Object.keys(now).forEach(function (id) {
      if (stopped || !apps[id]) return;
      var key = apps[id].m.id, job = tx('data', 'readwrite', function (s) {
        s.get(key).onsuccess = function (e) {
          var map = dict(e.target.result), w = now[id];
          if (w.clear) map = Object.create(null);
          Object.keys(w.set).forEach(function (k) { if (w.set[k] === null) delete map[k]; else map[k] = w.set[k]; });
          if (sizeOf(map) <= MAX_DATA) s.put(Object.assign({}, map), key);
        };
      }).catch(function () { frames.filter(function (f) { return f.id === id && !f.warned; }).forEach(function (f) { f.warned = true; K().fail(f.win, new Error('This browser\u2019s storage is full, so ' + apps[id].m.name + ' can\u2019t save.')); }); });
      last = Promise.all([last, job]);
    });
    last = last.then(function () { var i = going.indexOf(now); if (i !== -1) going.splice(i, 1); if (noted && !going.length) { noted = false; try { localStorage.removeItem(note); } catch (e) {} } });
    return last;
  }
  function keep(id, k, v) {
    var w = waiting[id] || (waiting[id] = { clear: false, set: Object.create(null) });
    if (k === null) { w.clear = true; w.set = Object.create(null); } else w.set[k] = v;
    if (!timer) timer = setTimeout(flush, 60);
  }
  function readData(id) { return flush().then(function () { return tx('data', 'readonly', function (s) { return s.get(apps[id].m.id); }); }).then(dict); }
  function clearData(id) { delete waiting[id]; going.forEach(function (g) { delete g[id]; }); return tx('data', 'readwrite', function (s) { s.delete(apps[id].m.id); }); }
  function put(all, id, w) { // the later change wins
    var to = all[id] || (all[id] = { clear: false, set: Object.create(null) });
    if (w.clear) { to.clear = true; to.set = Object.create(null); }
    Object.keys(w.set).forEach(function (k) { to.set[k] = w.set[k]; });
  }
  window.addEventListener('pagehide', function () {
    if (stopped) return;
    flush();
    if (!going.length) return;
    var all = Object.create(null);
    going.forEach(function (g) { Object.keys(g).forEach(function (id) { put(all, id, g[id]); }); });
    try { localStorage.setItem(note, JSON.stringify(all)); noted = true; } catch (e) {}
  });
  function catchUp() { // before any app starts
    var found = [];
    try { found = Object.keys(localStorage).filter(function (k) { return k.indexOf(UNSAVED) === 0; }); } catch (e) {}
    if (!found.length) return;
    found.forEach(function (k) {
      try { var all = JSON.parse(localStorage.getItem(k)); Object.keys(all).forEach(function (id) { if (apps[id]) put(waiting, id, all[id]); }); } catch (e) {}
    });
    return flush().then(function () { found.forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} }); });
  }

  // ===================== Inside the frame =====================
  // Runs in the app's own page before the app does. Everything it needs comes in `cfg`; nothing here is trusted by the desktop.
  function kit(cfg) {
    var page = window.parent.parent, seq = 0, wait = {}, listeners = [], look = {};
    function post(m) { m.uiohjo = 1; page.postMessage(m, '*'); }
    function ask(op, args) { return new Promise(function (yes, no) { wait[++seq] = [yes, no]; post({ op: op, n: seq, args: args }); }); }
    function area(start, tell) {
      var map = new Map(start), size = 0; map.forEach(function (v, k) { size += k.length + v.length; });
      return Object.freeze({
        getItem: function (k) { k = String(k); return map.has(k) ? map.get(k) : null; },
        setItem: function (k, v) {
          k = String(k); v = String(v);
          var n = size + v.length + (map.has(k) ? -map.get(k).length : k.length);
          if (n > cfg.max) throw new DOMException('The app has no room left.', 'QuotaExceededError');
          size = n; map.set(k, v); if (tell) post({ op: 'keep', k: k, v: v });
        },
        removeItem: function (k) { k = String(k); if (!map.has(k)) return; size -= k.length + map.get(k).length; map.delete(k); if (tell) post({ op: 'keep', k: k, v: null }); },
        clear: function () { map.clear(); size = 0; if (tell) post({ op: 'keep', k: null }); },
        key: function (i) { return Array.from(map.keys())[i] === undefined ? null : Array.from(map.keys())[i]; },
        get length() { return map.size; }
      });
    }
    function put(name, value) { try { Object.defineProperty(window, name, { value: value, configurable: false, writable: false, enumerable: true }); } catch (e) {} }
    function paint(t) {
      look = Object.freeze(t); var r = document.documentElement;
      r.setAttribute('data-theme', t.mode); r.style.setProperty('--accent', t.accent); r.style.setProperty('--on-accent', t.onAccent);
    }
    ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport'].forEach(function (n) { put(n, undefined); }); // these ignore the page's connection rules
    var logs = 0; setInterval(function () { logs = 0; }, 1000);
    function log(level, list) { if (++logs > 50) return; var t = Array.prototype.map.call(list, function (v) { if (typeof v === 'string') return v; if (v instanceof Error) return v.name + ': ' + v.message; try { return JSON.stringify(v) || String(v); } catch (e) { return String(v); } }).join(' '); post({ op: 'log', level: level, text: t.slice(0, 1000) }); }
    ['log', 'info', 'warn', 'error', 'debug'].forEach(function (n) { var real = console[n]; console[n] = function () { try { log(n, arguments); } catch (e) {} return real.apply(console, arguments); }; });
    window.addEventListener('error', function (e) { if (e.message) log('error', [e.message + (e.lineno ? ' (line ' + e.lineno + ')' : '')]); });
    window.addEventListener('unhandledrejection', function (e) { log('error', [e.reason]); });
    put('localStorage', area(cfg.data, true)); put('sessionStorage', area([], false));
    put('uiohjo', Object.freeze({
      // files.open({ types: ['txt'] }): the person picks one. Gives { name, text } or { name, dataUrl }, or null when they cancel.
      // files.save(name, text or data URL): into the app's own folder. Gives { path }.
      files: Object.freeze({ open: function (o) { return ask('open', { types: o && o.types }); }, save: function (name, data, o) { return ask('save', { name: name, data: data, folder: o && o.folder }); },
        // files.list(): folders it may use, [{ path, change }]. files.list(path): [{ name, path, folder }]. files.read(path): like open.
        list: function (path) { return ask('list', { path: path }); }, read: function (path) { return ask('read', { path: path }); } }),
      copy: function (text) { return ask('copy', { text: String(text) }); },
      notify: function (title, body) { return ask('notify', { title: title, body: body }); },
      can: Object.freeze({ web: cfg.web }),
      get theme() { return look; }, // { mode: 'light' | 'dark', accent, onAccent }, also as data-theme, --accent and --on-accent
      onTheme: function (f) { listeners.push(f); }
    }));
    paint(cfg.look);
    window.addEventListener('message', function (e) {
      if (e.source !== page || !e.data || e.data.uiohjo !== 1) return;
      e.stopImmediatePropagation();
      if (e.data.op === 'look') { paint(e.data.look); listeners.forEach(function (f) { try { f(look); } catch (x) {} }); return; }
      var w = wait[e.data.n]; if (!w) return;
      delete wait[e.data.n];
      if (e.data.error) w[1](new Error(e.data.error)); else w[0](e.data.value);
    });
    window.addEventListener('pointerdown', function () { post({ op: 'front' }); }, true);
  }
  function attr(s) { return s.replace(/&/g, '&amp;').replace(/"/g, '&quot;'); }
  function json(o) { return JSON.stringify(o).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029'); }
  function policy(web) {
    var more = web ? ' https:' : '';
    return ['default-src \'none\'', 'script-src \'unsafe-inline\'', 'style-src \'unsafe-inline\'', 'img-src data: blob:' + more, 'media-src data: blob:' + more, 'font-src data:', 'connect-src ' + (web ? 'https: wss:' : '\'none\''), 'frame-src \'none\'', 'worker-src \'none\'', 'object-src \'none\'', 'base-uri \'none\'', 'form-action \'none\''].join('; ');
  }
  function doc(rec, data, look, web) {
    var tag = '<script>(' + kit.toString() + ')(' + json({ data: Object.keys(data).map(function (k) { return [k, data[k]]; }), max: MAX_DATA, look: look, web: web }) + ');<\/script>';
    var m = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(rec.html), at = m ? m[0].length : 0;
    var page = rec.html.slice(0, at) + tag + rec.html.slice(at);
    return '<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="' + policy(web) + '"><style>html,body,iframe{display:block;margin:0;border:0;width:100%;height:100%;overflow:hidden}</style></head><body><iframe title="' + attr(rec.m.name).replace(/</g, '&lt;') + '" sandbox="allow-scripts allow-forms" allow="" referrerpolicy="no-referrer" srcdoc="' + attr(page) + '"></iframe></body></html>';
  }

  // ===================== The window =====================
  function lookOf(win) {
    var c = getComputedStyle(win.frame), v = function (n) { return c.getPropertyValue(n).trim(); };
    return { mode: v('--os-ink').replace(/\s/g, '') === '0,0,0' ? 'light' : 'dark', accent: v('--os-accent') || '#0078d7', onAccent: v('--os-on-accent') || '#fff' };
  }
  function build(win, id) {
    var box = h('div', 'byog-os-webapp'), f = null, turn = 0;
    win.body.appendChild(box);
    function unmount() { turn++; if (f) frames.splice(frames.indexOf(f), 1); f = null; box.textContent = ''; }
    function mount() {
      unmount();
      if (!apps[id]) return;
      var mine = turn, web = OS.grants.check(id, 'web');
      readData(id).then(function (data) {
        if (mine !== turn || !win.open || !apps[id]) return;
        f = { win: win, id: id, web: web, mount: mount, look: lookOf(win), told: 0, busy: Promise.resolve(), no: {} };
        f.el = h('iframe'); f.el.title = apps[id].m.name;
        f.el.setAttribute('sandbox', 'allow-scripts allow-forms'); f.el.setAttribute('allow', ''); f.el.setAttribute('referrerpolicy', 'no-referrer');
        f.el.srcdoc = doc(apps[id], data, f.look, web);
        frames.push(f); box.appendChild(f.el);
        if (!web && OS.grants.caps(id).indexOf('web') !== -1 && !asked[id]) { asked[id] = true; allow(f, 'web'); }
      }).catch(function (e) { box.textContent = ''; box.appendChild(h('p', 'byog-os-set-note', e.message)); });
    }
    win.onOpen = mount; win.onClose = unmount;
    if (win.open) mount();
  }
  var asked = Object.create(null); // the internet question comes once per visit

  // ===================== The broker =====================
  function allow(f, cap) {
    if (OS.grants.check(f.id, cap)) return Promise.resolve(true);
    if (apps[f.id].m.capabilities.indexOf(cap) === -1 || f.no[cap]) return Promise.resolve(false);
    return K().dialog(f.win, { title: 'Let ' + apps[f.id].m.name + ' ' + ASKS[cap] + '?', text: (cap === 'files' ? 'You pick each other file it opens. Its own folder is ' + FOLDER + '/' + folder(f.id) + '. ' : cap === 'web' ? 'It can then send what you enter in it to any site. ' : '') + 'You can change this in Storefront.', choices: [{ id: 'yes', label: 'Allow', primary: true }, { id: 'cancel', label: 'Not now' }] }).then(function (x) {
      if (x !== 'yes') { f.no[cap] = true; return false; }
      if (!apps[f.id] || !f.win.open) return false;
      OS.grants.set(f.id, cap, true); return OS.grants.check(f.id, cap);
    });
  }
  // Two installed apps never share a folder: the one that came later gets its id in the name.
  function folder(id) {
    var name = plain(id), first = Object.keys(apps).filter(function (x) { return plain(x).toLowerCase() === name.toLowerCase(); }).sort(function (a, b) { return (apps[a].added || 0) - (apps[b].added || 0) || (a < b ? -1 : 1); })[0];
    return first === id ? name : name + ' (' + apps[id].m.id + ')';
  }
  function place(p) { // an absolute path in Files, or an error
    if (typeof p !== 'string' || p.length > 1000 || !/^\/[^\/]/.test(p) || p.split('/').slice(1).some(function (x) { return !x || x === '.' || x === '..'; })) throw new Error('That is not a path in Files.');
    return p;
  }
  function may(f, p, write) { if (!OS.security.checkPermission(f.id, 'files', { path: p, write: write })) throw new Error('This app may not ' + (write ? 'save' : 'look') + ' there.'); return p; }
  function asked4files(f) { return allow(f, 'files').then(function (yes) { if (!yes) throw new Error('You did not allow this app to use files.'); }); }
  function plain(id) { return apps[id].m.name.replace(/[\\/:*?"<>|]/g, ' ').replace(/^[.\s]+|[.\s]+$/g, '').replace(/\s+/g, ' ') || apps[id].m.id; }
  function dir(p) { var F = window.__byogOSFS, n = F.get(p); if (n) { if (n.type !== 'dir') throw new Error(p + ' is not a folder.'); return Promise.resolve(); } return F.mkdir(p); }
  function pick(f, types) { // f: { win, id } for a web app, { win, name } for others
    var F = window.__byogOSFS, who = f.name || apps[f.id].m.name;
    types = (Array.isArray(types) ? types : []).filter(function (t) { return typeof t === 'string' && /^[a-z0-9]{1,8}$/i.test(t); }).map(function (t) { return t.toLowerCase(); }).slice(0, 20);
    var all = F.all().filter(function (n) { return n.type === 'file' && !F.isTrashed(n.path) && (!types.length || types.indexOf(n.path.split('.').pop().toLowerCase()) !== -1); }).sort(function (a, b) { return (b.mtime || 0) - (a.mtime || 0); });
    return new Promise(function (done) {
      var back = h('div', 'byog-os-dlg'), card = h('div', 'byog-os-dlg-card byog-os-webapp-pick'), find = h('input', 'byog-os-input'), list = h('div', 'byog-os-webapp-files');
      function end(v) { back.remove(); done(v); }
      card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', 'Choose a file for ' + who);
      card.appendChild(h('h3', '', 'Choose a file for ' + who)); find.type = 'search'; find.placeholder = 'Find a file'; find.setAttribute('aria-label', 'Find a file'); card.appendChild(find); card.appendChild(list);
      function paint() {
        var q = find.value.trim().toLowerCase(), hits = all.filter(function (n) { return n.path.toLowerCase().indexOf(q) !== -1; });
        list.textContent = '';
        hits.slice(0, 100).forEach(function (n) { var b = btn('', 'byog-os-tool', function () { end(n); }), at = n.path.lastIndexOf('/'); b.appendChild(h('strong', '', n.path.slice(at + 1))); b.appendChild(h('span', '', n.path.slice(0, at) || '/')); list.appendChild(b); });
        if (!hits.length) list.appendChild(h('p', 'byog-os-set-note', 'No file fits.')); else if (hits.length > 100) list.appendChild(h('p', 'byog-os-set-note', 'Type a name to see the rest.'));
      }
      var acts = h('div', 'byog-os-dlg-actions'); acts.appendChild(btn('Cancel', null, function () { end(null); })); card.appendChild(acts);
      find.addEventListener('input', paint);
      card.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(null); } });
      back.appendChild(card); f.win.body.appendChild(back); paint(); setTimeout(function () { find.focus(); }, 0);
    });
  }
  function handOver(n) {
    var d = String(n.data == null ? '' : n.data), name = n.path.split('/').pop();
    return /^data:/.test(d) ? { name: name, dataUrl: d } : { name: name, text: d };
  }
  var OPS = {
    open: function (f, a) {
      return allow(f, 'files').then(function (yes) {
        if (!yes) throw new Error('You did not allow this app to use files.');
        return pick(f, a.types);
      }).then(function (n) {
        return n ? handOver(n) : null;
      });
    },
    save: function (f, a) {
      var name = words(a.name, 100).replace(/[\\/:*?"<>|]/g, ' ').replace(/^[.\s]+/, '').trim();
      if (!name || typeof a.data !== 'string') throw new Error('The app did not say what to save.');
      if (a.data.length > MAX_SAVE) throw new Error('That file is too big for an app to save (the limit is 5 MB).');
      if (a.folder != null) return asked4files(f).then(function () { // a folder the person added for it
        var F = window.__byogOSFS, to = may(f, place(a.folder), true), n = F.get(to), at = to + '/' + name, old = F.get(at);
        if (!n || n.type !== 'dir') throw new Error('That folder is not there.');
        if (old && old.type === 'dir') throw new Error('A folder has that name.');
        return F.write(at, a.data).then(function () { return { path: at }; });
      });
      return allow(f, 'files').then(function (yes) {
        if (!yes) throw new Error('You did not allow this app to use files.');
        var F = window.__byogOSFS, home = FOLDER + '/' + folder(f.id);
        return dir('/Documents').then(function () { return dir(FOLDER); }).then(function () { return dir(home); }).then(function () { return F.write(home + '/' + name, a.data); }).then(function () { return { path: home + '/' + name }; });
      });
    },
    // Without a path: the folders the app may use. With one: what is directly inside.
    list: function (f, a) {
      return asked4files(f).then(function () {
        var F = window.__byogOSFS, home = FOLDER + '/' + folder(f.id);
        if (a.path == null) return [{ path: home, change: true }].concat(OS.security.roots(f.id).filter(function (p) { return p !== home; }).map(function (p) { return { path: p, change: OS.security.mayChange(f.id) }; }));
        var p = may(f, place(a.path)), n = F.get(p);
        if (!n && p === home) return [];
        if (!n || n.type !== 'dir') throw new Error('That folder is not there.');
        return F.list(p).slice(0, 2000).map(function (x) { return { name: x.path.split('/').pop(), path: x.path, folder: x.type === 'dir' }; });
      });
    },
    read: function (f, a) {
      return asked4files(f).then(function () {
        var n = window.__byogOSFS.get(may(f, place(a.path)));
        if (!n || n.type !== 'file') throw new Error('That file is not there.');
        return handOver(n);
      });
    },
    copy: function (f, a) {
      if (typeof a.text !== 'string' || !a.text || a.text.length > 1e6) throw new Error('There is no text to copy, or too much.');
      return allow(f, 'clipboard').then(function (yes) {
        if (!yes) throw new Error('You did not allow this app to use the clipboard.');
        if (!navigator.clipboard) throw new Error('Copying needs a secure connection.');
        return navigator.clipboard.writeText(a.text);
      }).then(function () { return true; });
    },
    notify: function (f, a) {
      var title = words(a.title, 100), body = words(a.body, 300);
      if (!title) throw new Error('The notification has no title.');
      return allow(f, 'notifications').then(function (yes) {
        if (!yes) throw new Error('You did not allow this app to show notifications.');
        if (Date.now() - f.told < 3000) throw new Error('Too many notifications.');
        f.told = Date.now(); OS.notify.push({ appId: f.id, title: title, body: body });
        return true;
      });
    }
  };
  var said = [];
  function sender(e) { return frames.filter(function (f) { try { return e.source && f.el.contentWindow && f.el.contentWindow.frames[0] === e.source; } catch (x) { return false; } })[0]; }
  window.addEventListener('message', function (e) {
    var d = e.data;
    if (e.origin !== 'null' || !d || typeof d !== 'object' || d.uiohjo !== 1) return;
    var f = sender(e);
    if (!f) return;
    if (d.op === 'front') { if (!f.win.frame.classList.contains('is-focused')) OS.wm.focus(f.win); return; }
    if (d.op === 'log') { // its console, for Developer Tools: text only, and only so much
      if (['log', 'info', 'warn', 'error', 'debug'].indexOf(d.level) === -1 || typeof d.text !== 'string') return;
      said.push({ id: f.id, level: d.level, text: d.text.slice(0, 1000) }); if (said.length > 300) said.shift(); OS.events.emit('webapp:log', { id: f.id }); return;
    }
    if (d.op === 'keep') {
      if (d.k === null) keep(f.id, null);
      else if (typeof d.k === 'string' && (d.v === null || typeof d.v === 'string') && d.k.length + (d.v || '').length <= MAX_DATA) keep(f.id, d.k, d.v);
      return;
    }
    var run = Object.prototype.hasOwnProperty.call(OPS, d.op) && OPS[d.op], n = d.n;
    if (!run || typeof n !== 'number') return;
    function answer(m) { m.uiohjo = 1; m.n = n; try { e.source.postMessage(m, '*'); } catch (x) {} } // an unnamed origin can only be addressed with '*'
    if ((f.queue = (f.queue || 0) + 1) > 20) { f.queue--; answer({ error: 'Too many requests at once.' }); return; }
    f.busy = f.busy.then(function () { // one question at a time
      if (frames.indexOf(f) === -1) return null;
      return run(f, d.args && typeof d.args === 'object' ? d.args : {});
    }).then(function (v) { f.queue--; answer({ value: v }); }, function (x) { f.queue--; answer({ error: String(x && x.message || x) }); });
  });

  // Colors follow the desktop and the window; turning the internet on or off starts the app again under the other rules.
  var lookTimer = null;
  function looks() {
    clearTimeout(lookTimer);
    lookTimer = setTimeout(function () {
      frames.forEach(function (f) {
        var now = lookOf(f.win);
        if (JSON.stringify(now) === JSON.stringify(f.look)) return;
        f.look = now; try { f.el.contentWindow.frames[0].postMessage({ uiohjo: 1, op: 'look', look: now }, '*'); } catch (e) {}
      });
    }, 60);
  }
  new MutationObserver(function (l) { if (frames.length && l.some(function (m) { return m.target === document.documentElement || m.target === document.body || (m.target.classList && m.target.classList.contains('byog-os-win')); })) looks(); })
    .observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme', 'style'], subtree: true });
  P.watch('apps.grants', function () { frames.slice().forEach(function (f) { if (OS.grants.check(f.id, 'web') !== f.web) f.mount(); }); });

  // ===================== I7: the marketplace, a page of Storefront =====================
  function market(box, app, show) {
    var list = null, bad = '', say = h('p', 'byog-os-set-note'), grid = h('div', 'byog-os-lib-grid'), row = h('div', 'byog-os-set-row'), file = h('input'), told = 0;
    say.id = 'byog-os-market-say'; say.setAttribute('role', 'status');
    file.type = 'file'; file.accept = '.json,.html,.htm'; file.hidden = true; file.id = 'byog-os-market-file';
    function tell(t) { say.textContent = t; told = Date.now(); }
    function busy(b, job) {
      b.disabled = true; tell('One moment\u2026');
      return job.then(function (id) { if (id) tell(R.get(id).title + ' was installed.'); else tell(''); }, function (e) { tell(e.message); }).then(function () { b.disabled = false; paint(); });
    }
    var addFile = btn('Install from file', null, function () { file.click(); }), addLink = btn('Install from link', null, function () {
      K().dialog(app, { title: 'Install from link', text: 'Paste the link to an app package (.json).', value: 'https://', ok: 'Continue' }).then(function (v) {
        if (v === null) return;
        busy(addLink, Promise.resolve().then(function () { var u = goodLink(v); return load(u).then(function (t) { return open(t, { kind: 'link', url: u }); }); }).then(function (p) { return install(app, p); }));
      });
    });
    addFile.id = 'byog-os-market-addfile'; addLink.id = 'byog-os-market-addlink';
    file.addEventListener('change', function () {
      var f = file.files[0]; file.value = '';
      if (f) busy(addFile, (f.size > MAX_HTML * 2 ? Promise.reject(new Error('That is too big for an app.')) : f.text()).then(function (t) { return fromFile(f.name, t); }).then(function (p) { return install(app, p); }));
    });
    function paint() {
      var at = document.activeElement, on = grid.contains(at) && at.getAttribute('data-get');
      grid.textContent = '';
      if (bad) { grid.appendChild(h('p', 'byog-os-set-note', 'The marketplace can\u2019t be reached. ' + bad + ' The apps you have still work.')); grid.appendChild(btn('Try again', null, fill)); return; }
      if (!list) { grid.appendChild(h('p', 'byog-os-set-note', 'Loading\u2026')); return; }
      list.forEach(function (a) {
        var id = PRE + a.m.id, have = apps[id], mine = have && have.from.kind === 'market', up = mine && newer(a.m.version, have.m.version);
        var card = h('div', 'byog-os-lib-card byog-os-market-card'), pic = h('img'), txt = h('div'), tags = h('p', 'byog-os-lib-badges');
        card.setAttribute('data-market', a.m.id); pic.src = a.m.icon; pic.alt = ''; pic.width = pic.height = 40;
        txt.appendChild(h('strong', '', a.m.name)); txt.appendChild(h('span', '', a.m.description));
        [['Verified', 'The download is checked against the marketplace list before it is installed'], ['Works offline', 'Once it is installed']].concat(a.m.capabilities.map(function (c) { return [{ files: 'May ask for files', web: 'May ask for internet', clipboard: 'May ask to copy text', notifications: 'May ask to notify' }[c], '']; })).forEach(function (b) { if (b[0] === 'Works offline' && a.m.capabilities.indexOf('web') !== -1) return; var s = h('span', '', b[0]); if (b[1]) s.title = b[1]; tags.appendChild(s); });
        txt.appendChild(tags);
        var acts = h('div', 'byog-os-set-row'), b;
        if (up) b = btn('Update to ' + a.m.version, 'byog-os-btn', function () { askUpdate(app, id, { version: a.m.version, ask: a.m.capabilities.filter(function (c) { return have.m.capabilities.indexOf(c) === -1; }), get: function () { return fetchMarket(a); } }).then(function (yes) { tell(yes ? a.m.name + ' was updated.' : ''); }, function (e) { tell(e.message); }).then(paint); });
        else if (have) b = btn('Open', null, function () { R.open(id); });
        else b = btn('Install', 'byog-os-btn', function () { busy(b, fetchMarket(a).then(function (p) { return install(app, p); })); });
        b.setAttribute('data-get', a.m.id); b.setAttribute('aria-label', b.textContent + ' ' + a.m.name); acts.appendChild(b);
        if (have) acts.appendChild(btn('Details', null, function () { show(id); }));
        txt.appendChild(acts); card.appendChild(pic); card.appendChild(txt); grid.appendChild(card);
      });
      if (!list.length) grid.appendChild(h('p', 'byog-os-set-note', 'The marketplace is empty.'));
      if (on) { var f = grid.querySelector('[data-get="' + on + '"]'); if (f) f.focus({ preventScroll: true }); }
    }
    function fill() { bad = ''; list = null; paint(); return catalog().then(function (l) { list = l; }, function (e) { bad = e.message; }).then(paint); }
    row.appendChild(addFile); row.appendChild(addLink); row.appendChild(file);
    [h('p', 'byog-os-set-note', 'Small apps that run in a closed frame. They can\u2019t see your files, account or other programs, and they ask before using more. Apps stay in this browser.'), say, grid, h('h3', 'byog-os-set-label', 'Your own'), h('p', 'byog-os-set-note', 'Add an app package (.json) or a single web page (.html).'), row].forEach(function (x) { box.appendChild(x); });
    fill();
    return function () { if (Date.now() - told > 8000) say.textContent = ''; if (bad) fill(); else paint(); };
  }
  function askUpdate(app, id, found) {
    return K().dialog(app, { title: 'Update ' + apps[id].m.name + '?', text: 'From version ' + apps[id].m.version + ' to ' + found.version + '. What you saved in it stays.' + (found.ask.length ? ' New: it will ask before it may ' + asks(found.ask) + '.' : ''), choices: [{ id: 'yes', label: 'Update', primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) { return x === 'yes' && update(id, found).then(function () { return true; }); });
  }

  var ready = tx('apps', 'readonly', function (s) { return s.getAll(); }).then(function (l) {
    (l || []).forEach(function (r) { try { r.m = clean(Object.assign({ format: FORMAT }, r.m)); if (typeof r.html === 'string' && r.from) register(r); } catch (e) {} });
    return catchUp();
  }).catch(function () {});
  OS.webapps = Object.freeze({
    logs: function () { return said.slice(); },
    ready: ready, has: has, from: function (id) { return apps[id] ? fromText(apps[id].from) : ''; }, canUpdate: function (id) { return !!apps[id] && apps[id].from.kind !== 'file'; }, folder: function (id) { return FOLDER + '/' + folder(id); },
    listing: function () { return catalog().then(function (l) { return l.map(function (a) { return { id: PRE + a.m.id, m: a.m, icon: iconOf(a.m) }; }); }); },
    getApp: function (app, id) { return catalog().then(function (l) { var a = l.filter(function (x) { return PRE + x.m.id === id; })[0]; if (!a) throw new Error('That app is no longer in the marketplace.'); return fetchMarket(a); }).then(function (p) { return install(app, p); }); },
    install: install, remove: remove, checkUpdate: checkUpdate, askUpdate: askUpdate, update: update, clearData: clearData, problems: problems, mend: mend, market: market, adopt: adopt, settle: flush, pickFile: function (win, name) { return pick({ win: win, name: name }); },
    stop: function () { stopped = true; frames.slice().forEach(function (f) { f.el.remove(); }); frames.length = 0; }
  });
})();
