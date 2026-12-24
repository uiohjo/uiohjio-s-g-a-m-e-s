/*
 * Uiohjo OS — Storage, health check, restore points and reset (Milestone 8, H3 and H9).
 *
 * window.BYOG_OS_KERNEL.care (OS.care):
 *   usage()                       what each part of the site keeps in this browser
 *   points() / savePoint(why) / usePoint(id) / dropPoint(id)   the desktop's settings at one moment, on this device
 *   resetSettings() / resetDevice()   settings back to the start / everything this site keeps in this browser
 *   check() / features() / report()   health check, what this browser can do, a text report without names or content
 *   storageUI, systemUI, browserUI, checkUI, pointsUI, resetUI   parts of Settings
 *
 * Nothing here deletes anything from an account by accident: resetDevice() first cuts both sync services off.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.care || !OS.prefs) return;
  var P = OS.prefs;
  var OPEN_KEY = 'byog-os-open', POINTS_KEY = 'byog-os-restore', CACHE = 'byog-offline-', MAX_POINTS = 5;
  var DBS = ['byog-os-files', 'byog-os-shortcuts', 'byog-os-layouts', 'byog-os-webapps', 'byog-recent', 'byog-last-game', 'byog-saves'];
  var OURS = /^(byog|sp_)/; // this address can also hold other people's pages, whose data is not ours to touch
  // Things people made. A restore point or a settings reset leaves them alone.
  var KEEP = ['apps.favorites', 'news.saved', 'online.apps', 'desktop.widgets', 'desktop.customShortcuts', 'desktop.groups', 'launcher.customShortcuts', 'files.favorites', 'files.smartFolders', 'files.lastCwd', 'theme.profiles', 'launcher.frecency', 'search.history', 'wm.workspaces', 'automation.macros', 'automation.actions'];
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function K() { return OS.appKit; }
  function FS() { return window.__byogOSFS; }
  function desk() { return window.__byogOSDesk; }
  function size(n) { return n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : K().fmtSize(n); }
  function signedIn() { var u = desk().user(); return !!(u && u.username); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }

  // ===================== Script errors since the page opened =====================
  var errors = [];
  function keep(e) {
    var r = e.reason || e.error || {}, at = /([\w.-]+\.js):(\d+)/.exec(e.filename ? e.filename + ':' + e.lineno : String(r.stack || ''));
    // Quoted text and addresses can hold file names or other private things.
    var text = String(e.message || r.message || r).replace(/https?:\S+/g, '(address)').replace(/(["'\u201c\u2018`]).*?["'\u201d\u2019`]/g, '(name)').slice(0, 160);
    errors.push(text + (at ? ' [' + at[1] + ':' + at[2] + ']' : ''));
    if (errors.length > 20) errors.shift();
  }
  window.addEventListener('error', function (e) { if (e.message) keep(e); });
  window.addEventListener('unhandledrejection', keep);

  // ===================== H3: storage =====================
  function database(name, fn) { // never creates one that is not there: that would break its owner
    return new Promise(function (done, no) {
      var req, fresh = false, bad = function () { if (fn.write && !fresh) no(new Error('This browser did not let the site clear its storage. Close other tabs of this site and try again.')); else done(null); };
      try { req = indexedDB.open(name); } catch (e) { bad(); return; }
      req.onupgradeneeded = function () { fresh = true; req.transaction.abort(); };
      req.onerror = function (e) { e.preventDefault(); bad(); };
      req.onsuccess = function () {
        var db = req.result, stores = Array.prototype.slice.call(db.objectStoreNames), out = null, tx;
        if (!stores.length) { db.close(); done(null); return; }
        try { tx = db.transaction(stores, fn.write ? 'readwrite' : 'readonly'); } catch (e) { db.close(); bad(); return; }
        out = fn(tx, stores);
        tx.oncomplete = function () { db.close(); done(out); };
        tx.onabort = function () { db.close(); bad(); };
      };
    });
  }
  // An open game writes its progress when the page closes, which would bring back what was just cleared.
  function stopGame() {
    var f = document.getElementById('game-iframe'), s = window.BYOGSaves && window.BYOGSaves.accountSync;
    if (f) f.remove();
    if (OS.webapps) OS.webapps.stop();
    if (s) s.current(); // writes what is waiting now, so nothing is left to write later
    return new Promise(function (r) { setTimeout(r, 150); });
  }
  function measure(name) {
    return database(name, function (tx, stores) {
      var out = { bytes: 0, count: 0 };
      stores.forEach(function (s) { tx.objectStore(s).openCursor().onsuccess = function (e) { var c = e.target.result; if (!c) return; out.bytes += window.BYOG_STORAGE.sizeOf(c.value) + window.BYOG_STORAGE.sizeOf(c.key); out.count++; c.continue(); }; });
      return out;
    }).then(function (r) { return r || { bytes: 0, count: 0 }; });
  }
  function wipe(name) { var f = function (tx, stores) { stores.forEach(function (s) { tx.objectStore(s).clear(); }); }; f.write = true; return database(name, f); }
  function cacheNames() { return window.caches ? caches.keys().then(function (k) { return k.filter(function (n) { return n.indexOf(CACHE) === 0; }); }).catch(function () { return []; }) : Promise.resolve([]); }
  function cacheUse() {
    var out = { bytes: 0, count: 0 };
    return cacheNames().then(function (names) {
      return Promise.all(names.map(function (n) {
        return caches.open(n).then(function (c) {
          return c.keys().then(function (reqs) {
            return Promise.all(reqs.map(function (q) {
              return c.match(q).then(function (r) {
                if (!r) return;
                out.count++;
                var n = r.headers.get('content-encoding') ? 0 : +r.headers.get('content-length');
                return n ? void (out.bytes += n) : r.blob().then(function (b) { out.bytes += b.size; });
              });
            }));
          });
        });
      }));
    }).catch(function () {}).then(function () { return out; });
  }
  function keys(store) { var out = []; try { for (var i = 0; i < store.length; i++) if (OURS.test(store.key(i))) out.push(store.key(i)); } catch (e) {} return out; }
  function textUse() {
    var out = { bytes: 0, count: 0 };
    [window.localStorage, window.sessionStorage].forEach(function (s) { keys(s).forEach(function (k) { if (k.indexOf('byog-saves-session:') === 0) return; out.bytes += (k.length + (s.getItem(k) || '').length) * 2; out.count++; }); });
    return out;
  }
  function filesUse() {
    var files = 0, trash = 0;
    FS().all().forEach(function (n) { var b = (n.data || '').length; if (FS().isTrashed(n.path)) trash += b; else files += b; });
    return { files: files, trash: trash, trashCount: FS().trashList().length };
  }
  var PARTS = [['files', 'Files'], ['trash', 'Trash'], ['games', 'Stored games'], ['saves', 'Saved progress'], ['shortcuts', 'Game shortcuts'], ['webapps', 'Web apps'], ['offline', 'Offline copy of the site'], ['settings', 'Settings, layouts and history']];
  function usage() {
    var est = navigator.storage && navigator.storage.estimate ? navigator.storage.estimate().catch(function () { return {}; }) : Promise.resolve({});
    return Promise.all([est, window.BYOG_STORAGE.stats(), measure('byog-os-shortcuts'), measure('byog-os-layouts'), cacheUse(), navigator.storage && navigator.storage.persisted ? navigator.storage.persisted() : null, measure('byog-os-webapps')]).then(function (r) {
      var f = filesUse(), t = textUse();
      return {
        used: r[0].usage || 0, quota: r[0].quota || 0, kept: r[5],
        parts: [
          { id: 'files', bytes: f.files, note: 'Everything in your folders.' },
          { id: 'trash', bytes: f.trash, count: f.trashCount, note: f.trashCount ? plural(f.trashCount, 'item', 'items') + '.' : 'Empty.' },
          { id: 'games', bytes: r[1].games, count: r[1].recentCount, note: 'Recent games and the last one you played, so they open without the file.' },
          { id: 'saves', bytes: r[1].saves, count: r[1].saveCount, note: 'For ' + plural(r[1].saveCount, 'game', 'games') + '.' },
          { id: 'shortcuts', bytes: r[2].bytes, count: r[2].count, note: plural(r[2].count, 'game', 'games') + ' on the desktop. Remove one from its right-click menu.' },
          { id: 'webapps', bytes: r[6].bytes, count: r[6].count, note: 'Apps you installed and what they saved. Remove one in Storefront.' },
          { id: 'offline', bytes: r[4].bytes, count: r[4].count, note: plural(r[4].count, 'file', 'files') + ' that let the site open without internet.' },
          { id: 'settings', bytes: t.bytes + r[3].bytes, count: t.count, note: 'History can be cleared under Privacy.' }
        ].map(function (p, i) { p.title = PARTS[i][1]; return p; })
      };
    });
  }
  function restart() { try { sessionStorage.setItem(OPEN_KEY, 'settings page:storage'); } catch (e) {} location.reload(); }
  function rebuildOffline() {
    return cacheNames().then(function (n) { return Promise.all(n.map(function (x) { return caches.delete(x); })); }).then(workers).then(function (w) { return Promise.all(w.map(function (r) { return r.unregister(); })); });
  }
  function workers() {
    if (!navigator.serviceWorker) return Promise.resolve([]);
    var here = new URL('./', location.href).href;
    return navigator.serviceWorker.getRegistrations().then(function (l) { return l.filter(function (r) { return r.scope === here; }); }).catch(function () { return []; });
  }

  // ===================== H9: restore points =====================
  function points() { try { var a = JSON.parse(ls(POINTS_KEY) || '[]'); return Array.isArray(a) ? a.filter(function (p) { return p && p.id && p.synced && p.local; }) : []; } catch (e) { return []; } }
  function store(list) { try { localStorage.setItem(POINTS_KEY, JSON.stringify(list)); return true; } catch (e) { return false; } }
  function without(o) { KEEP.forEach(function (k) { delete o[k]; }); return o; }
  function only(o) { var out = {}; KEEP.forEach(function (k) { if (o[k] !== undefined) out[k] = o[k]; }); return out; }
  function savePoint(why) {
    var p = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), time: Date.now(), why: String(why || 'Saved by you').slice(0, 80), synced: without(P.exportSynced()), local: without(P.exportLocal()), sfx: desk().sfxOn(), light: ls('byog-theme'), night: OS.quick.night() };
    if (!store([p].concat(points()).slice(0, MAX_POINTS))) throw new Error('This browser\u2019s storage is full, so the restore point could not be saved.');
    return p.id;
  }
  function put(p) {
    var D = window.BYOGDesktop.sync, all = P.schema();
    D.applySettings(Object.assign({}, p.synced, only(P.exportSynced())));
    Object.keys(all).forEach(function (k) {
      if (all[k].scope !== 'deviceLocal' || KEEP.indexOf(k) !== -1) return;
      if (!(p.local[k] !== undefined && P.set(k, p.local[k]))) P.reset(k);
    });
    D.setSfx(p.sfx !== false); D.setSiteLight(p.light === 'light'); OS.quick.setNight(!!p.night);
  }
  function usePoint(id) {
    var p = points().filter(function (x) { return x.id === id; })[0];
    if (!p) return false;
    savePoint('Before going back'); put(p);
    return true;
  }
  function dropPoint(id) { store(points().filter(function (p) { return p.id !== id; })); }
  function resetSettings() { savePoint('Before resetting settings'); put({ synced: {}, local: {} }); }

  // Everything this site keeps in this browser. The account keeps its copy: a wiped browser that still synced
  // would look like "the person deleted everything", so both sync services are cut off first.
  function resetDevice() {
    var acc = window.BYOGAccounts, on = acc && acc.user && acc.user();
    function forget() { [window.localStorage, window.sessionStorage].forEach(function (s) { keys(s).forEach(function (k) { s.removeItem(k); }); }); }
    return (on ? acc.request('/logout', 'POST', {}).catch(function () { return {}; }) : Promise.resolve({ ok: true })).then(function (r) {
      if (!r.ok) throw new Error('Nothing was erased, because signing out didn\u2019t work. Check your connection and try again.');
      window.BYOGAccounts = Object.freeze({ request: function () { return Promise.reject(new Error('resetting')); }, user: function () { return null; } });
      window.dispatchEvent(new CustomEvent('byog:account', { detail: { user: null } }));
      return stopGame();
    }).then(function () {
      forget(); // sync's notes go before the files do
      return Promise.all(DBS.map(wipe));
    }).then(rebuildOffline).then(function () { forget(); location.replace(location.pathname); });
  }

  // ===================== K4: signing out =====================
  function leave(everywhere) { // true: sign out and leave the desktop here. False: nothing more to do.
    var K = OS.appKit, sync = window.__byogOSSync, on = sync && sync.on();
    function ask(o) { return OS.security.ask(o); }
    function settled() { return on ? Promise.race([Promise.resolve(sync.now()).catch(function () {}), new Promise(function (r) { setTimeout(r, 15000); })]) : Promise.resolve(); }
    return ask({ title: everywhere ? 'Sign out everywhere?' : 'Sign out?', text: 'Files, settings and shortcuts are also in this browser, and anyone who uses it can open them.\n\nKeep them here on your own device. Remove them on a shared one: that also clears games, saved progress, web apps and bookmarks here. Your account keeps its copy.',
      choices: [{ id: 'keep', label: 'Keep them here', primary: true }, { id: 'remove', label: 'Remove them', danger: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) {
      if (x === 'keep') return settled().then(function () { return true; });
      if (x !== 'remove') return false;
      return settled().then(function () { return Promise.all([on ? sync.unsaved() : Promise.resolve(null), usage()]); }).then(function (r) {
        var left = r[0], lose = [], count = function (id) { var p = r[1].parts.filter(function (y) { return y.id === id; })[0]; return p ? p.count || 0 : 0; }, marks = [];
        try { marks = JSON.parse(localStorage.getItem('byog-os-browser-bookmarks-v1')) || []; } catch (e) {}
        if (left === null) lose.push('everything in Files, because this desktop isn\u2019t synced');
        else if (left.length) lose.push(left.length === 1 ? left[0] : left.length + ' files or shortcuts, such as ' + left[0]);
        if (count('webapps')) lose.push('web apps and what they saved');
        if (count('games')) lose.push('games kept under Recent');
        if (marks.length) lose.push('bookmarks');
        return ask({ title: 'Remove the desktop from this browser?', text: (lose.length ? 'These are only here and will be lost:\n' + lose.map(function (l) { return '\u2022 ' + l; }).join('\n') : 'Your account has all your files, settings and shortcuts.') + '\n\nYou can make a full backup first in Settings, Storage.',
          choices: [{ id: 'yes', label: 'Remove and sign out', danger: true }, { id: 'cancel', label: 'Cancel', primary: true }] });
      }).then(function (y) {
        if (y !== 'yes') return false;
        return (everywhere ? window.BYOGAccounts.request('/logout-all', 'POST', {}).then(function (r) { if (!r.ok) throw new Error('Nothing was removed, because signing out didn\u2019t work. Try again later.'); }) : Promise.resolve()).then(resetDevice).then(function () { return false; });
      });
    }).catch(function (e) { return ask({ title: 'Something went wrong', text: e.message, choices: [{ id: 'ok', label: 'OK', primary: true }] }).then(function () { return false; }); });
  }

  // ===================== H9: this browser, health check, report =====================
  function features() { // [name, works here, id used in `uses` of a program's descriptor]
    var n = navigator, d = document, m = n.mediaDevices || {};
    return [
      ['Files and saves that last', !!window.indexedDB, 'storage'], ['Working without internet', !!n.serviceWorker, 'offline'], ['Encryption (Web Crypto)', !!(window.crypto && crypto.subtle), 'crypto'],
      ['WebAssembly games', typeof WebAssembly === 'object', 'wasm'], ['3D graphics (WebGL)', !!(window.WebGL2RenderingContext || window.WebGLRenderingContext), 'webgl'], ['Game controllers', !!n.getGamepads, 'pad'],
      ['Full screen', !!(d.fullscreenEnabled || d.webkitFullscreenEnabled), 'full'], ['Picture-in-picture video', !!d.pictureInPictureEnabled, 'pip'], ['Screen capture', !!m.getDisplayMedia, 'capture'],
      ['Keeping the screen on', !!n.wakeLock, 'awake'], ['Bluetooth devices', !!n.bluetooth, 'bluetooth'], ['Battery level', !!n.getBattery, 'battery']
    ];
  }
  function browserName() {
    var b = navigator.userAgentData && navigator.userAgentData.brands.filter(function (x) { return !/not.?a.?brand/i.test(x.brand); }).pop();
    if (b) return b.brand + ' ' + b.version;
    var u = navigator.userAgent, m = /(Firefox|Edg|OPR)\/(\d+)/.exec(u) || (/Safari/.test(u) && /(Version)\/(\d+)/.exec(u)) || /(Chrome)\/(\d+)/.exec(u);
    return m ? ({ Edg: 'Edge', OPR: 'Opera', Version: 'Safari' }[m[1]] || m[1]) + ' ' + m[2] : 'Unknown';
  }
  function offlineState() {
    if (location.protocol === 'file:') return Promise.resolve([true, 'This is the offline file. It needs no copy.']);
    return Promise.all([cacheNames(), workers()]).then(function (r) {
      if (!r[1].length || !r[0].length) return [false, 'There is no offline copy yet. Reload the page, or rebuild it under Storage.'];
      return r[0].indexOf(CACHE + OS.version.build) !== -1 ? [true, 'Ready, build ' + OS.version.build + '.'] : [false, 'It is from another version. Reload the page to update.'];
    });
  }
  function check() {
    var out = [];
    function add(title, good, text) { out.push({ title: title, ok: good, text: text }); }
    var can = false;
    try { localStorage.setItem('byog-os-check', '1'); can = localStorage.getItem('byog-os-check') === '1'; localStorage.removeItem('byog-os-check'); } catch (e) {}
    add('Settings', can, can ? 'They can be saved.' : 'This browser does not let the site save settings. Private windows and full storage do this.');
    var all = FS().all(), ids = {}, bad = 0;
    all.forEach(function (n) { var i = n.path.lastIndexOf('/'), up = n.path === '/' ? null : FS().get(n.path.slice(0, i) || '/'); if ((up && up.type !== 'dir') || (!up && n.path !== '/') || !n.id || ids[n.id]) bad++; ids[n.id] = 1; });
    add('Files', FS().persistent() && !bad, !FS().persistent() ? 'New files are lost when you close the page: browser storage is unavailable.' : bad ? plural(bad, 'item is', 'items are') + ' damaged. Download what you need, then use Reset Files.' : plural(all.length, 'item', 'items') + ', all in order.');
    var broken = OS.registry.list().filter(function (d) { return d.id !== 'portal' && d.id !== 'music' && !d.build && !d.launch; });
    add('Programs', !broken.length, broken.length ? broken.map(function (d) { return d.title; }).join(', ') + ' can\u2019t start.' : plural(OS.registry.list().length, 'program', 'programs') + ' ready.');
    var s = window.__byogOSSync ? window.__byogOSSync.status() : '';
    add('Account sync', !/couldn\u2019t/.test(s), !s ? 'Not signed in.' : /couldn\u2019t/.test(s) ? 'The last try didn\u2019t work. It tries again by itself.' : 'Working.');
    add('Scripts', !errors.length, errors.length ? plural(errors.length, 'error', 'errors') + ' since the page opened. The report lists them.' : 'No errors since the page opened.');
    var est = navigator.storage && navigator.storage.estimate ? navigator.storage.estimate().catch(function () { return {}; }) : Promise.resolve({});
    return Promise.all([offlineState(), est]).then(function (r) {
      add('Offline copy', r[0][0], r[0][1]);
      if (r[1].quota) { var left = r[1].quota - r[1].usage; add('Free space', left > 5e7, 'About ' + size(left) + ' left for this site.'); }
      return out;
    });
  }
  function systemRows() {
    return [['Version', OS.version.os], ['Build', OS.version.build], ['Runs from', location.protocol === 'file:' ? 'The offline file' : location.host], ['Programs', String(OS.registry.list().length)]];
  }
  function browserRows() {
    var zone = ''; try { zone = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) {}
    return [['Browser', browserName()], ['System', (navigator.userAgentData && navigator.userAgentData.platform) || navigator.platform || 'Unknown'], ['Window', window.innerWidth + ' \u00d7 ' + window.innerHeight + (desk().narrow() ? ' (phone layout)' : '')], ['Screen', screen.width + ' \u00d7 ' + screen.height + ', scale ' + Math.round((window.devicePixelRatio || 1) * 100) + '%'], ['Language', navigator.language], ['Time zone', zone]];
  }
  function report() {
    return Promise.all([check(), usage()]).then(function (r) {
      var line = function (x) { return x[0] + ': ' + x[1]; };
      return ['Uiohjo OS report, ' + new Date().toISOString(), ''].concat(systemRows().map(line), [''], browserRows().map(line), ['Browser string: ' + navigator.userAgent, '', 'This browser can do'],
        features().map(function (f) { return (f[1] ? 'Yes  ' : 'No   ') + f[0]; }), ['', 'Health check'], r[0].map(function (c) { return (c.ok ? 'OK       ' : 'Problem  ') + c.title + ': ' + c.text; }),
        ['', 'Storage'], r[1].parts.map(function (p) { return p.title + ': ' + size(p.bytes); }), ['Used in total: ' + size(r[1].used), '', 'Settings that were changed (names only)'],
        Object.keys(P.exportSynced()).concat(Object.keys(P.exportLocal())).sort(), ['', 'Script errors'], errors.length ? errors : ['None']).join('\n') + '\n';
    });
  }

  // ===================== Parts of Settings =====================
  function ask(ctx, title, text, label) { return K().dialog(ctx.app, { title: title, text: text, choices: [{ id: 'yes', label: label, primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (c) { return c === 'yes'; }); }
  function rows(list) { var d = h('dl', 'byog-os-about-list byog-os-care-list'); list.forEach(function (r) { d.appendChild(h('dt', '', r[0])); d.appendChild(h('dd', '', r[1])); }); return d; }
  function busy(b, ctx, fn) { b.disabled = true; return Promise.resolve().then(fn).catch(ctx.fail).then(function () { b.disabled = false; }); }

  function storageUI(box, ctx) {
    var total = h('p', 'byog-os-set-note'), list = h('ul', 'byog-os-care-use'), big = h('details', 'byog-os-care-big'), bigList = h('ul', 'byog-os-set-list'), hold = btn('Ask the browser to protect this storage', function () {
      busy(hold, ctx, function () { return navigator.storage.persist().then(function (ok) { desk().notify(ok ? 'Storage is protected' : 'The browser said no', ok ? 'The browser won\u2019t clear it by itself when space runs low.' : 'Browsers often agree after you bookmark or install the site.', desk().ICON.settings); return paint(); }); });
    });
    total.id = 'byog-os-set-used'; total.setAttribute('role', 'status'); hold.id = 'byog-os-set-protect'; hold.hidden = true;
    big.appendChild(h('summary', '', 'Largest files')); big.appendChild(bigList);
    var also = function (what) { return signedIn() ? ' You\u2019re signed in, so ' + what + ' on your account ' + (/s$/.test(what) ? 'go' : 'goes') + ' too.' : ''; };
    var ACTS = {
      trash: ['Empty Trash', function () { return ask(ctx, 'Empty Trash?', 'These items will be deleted for good.' + also('their copies'), 'Empty Trash').then(function (y) { return y && FS().emptyTrash(); }); }],
      games: ['Clear', function () { return ask(ctx, 'Clear stored games?', 'Recent games and the remembered last game leave this browser. Saved progress and desktop shortcuts stay. The desktop restarts, so save open work first.', 'Clear').then(function (y) { return y && window.BYOG_STORAGE.clearGames().then(function () { restart(); }); }); }],
      saves: ['Clear', function () { return ask(ctx, 'Clear saved progress?', 'Saved progress for every game will be deleted and can\u2019t be brought back.' + also('the saves') + ' The desktop restarts, so save open work first.', 'Clear').then(function (y) { return y && stopGame().then(window.BYOG_STORAGE.clearSaves).then(function () { restart(); }); }); }],
      offline: ['Rebuild', function () { return ask(ctx, 'Rebuild the offline copy?', 'It is deleted and downloaded again without the extra pages you visited. You need internet for this. The desktop restarts, so save open work first.', 'Rebuild').then(function (y) { return y && rebuildOffline().then(function () { restart(); }); }); }],
      files: ['Open', function () { desk().open('files', { path: '/' }); }]
    };
    function useful(p) { return p.id === 'files' || (p.id === 'offline' ? p.count && navigator.onLine : p.count); }
    var asked = 0, rowOf = {};
    PARTS.forEach(function (x) {
      var id = x[0], a = ACTS[id], r = rowOf[id] = { li: h('li'), size: h('span', 'byog-os-care-size'), fill: h('span'), note: h('span') };
      var head = h('div', 'byog-os-care-head'), bar = h('div', 'byog-os-care-bar'), foot = h('div', 'byog-os-care-foot');
      r.li.setAttribute('data-part', id); bar.setAttribute('aria-hidden', 'true');
      head.appendChild(h('strong', '', x[1])); head.appendChild(r.size); bar.appendChild(r.fill); foot.appendChild(r.note);
      if (a) { r.act = btn(a[0], function () { busy(r.act, ctx, a[1]).then(paint); }, 'byog-os-tool'); r.act.hidden = true; r.act.setAttribute('aria-label', a[0] + ': ' + x[1]); foot.appendChild(r.act); }
      [head, bar, foot].forEach(function (e) { r.li.appendChild(e); }); list.appendChild(r.li);
    });
    function paint() {
      var mine = ++asked;
      return usage().then(function (u) {
        if (mine !== asked) return;
        var sum = u.parts.reduce(function (a, p) { return a + p.bytes; }, 0), most = Math.max.apply(null, u.parts.map(function (p) { return p.bytes; })) || 1;
        total.textContent = 'This site keeps about ' + size(sum) + ' in this browser' + (u.quota ? ', of ' + size(u.quota) + ' it may use.' : '.') + (FS().persistent() ? '' : ' Files are not saved: browser storage is unavailable.') + (u.kept ? ' The browser protects it from being cleared.' : '') + ' Sizes are approximate. Games can\u2019t read your files.';
        hold.hidden = u.kept !== false || !navigator.storage.persist;
        u.parts.forEach(function (p) {
          var r = rowOf[p.id];
          r.li.setAttribute('data-bytes', p.bytes); r.size.textContent = size(p.bytes); r.note.textContent = p.note;
          r.fill.style.width = Math.max(p.bytes ? 1 : 0, p.bytes / most * 100) + '%';
          if (r.act) r.act.hidden = !useful(p);
        });
        bigList.textContent = '';
        var files = FS().all().filter(function (n) { return n.type === 'file' && !FS().isTrashed(n.path) && (n.data || '').length > 1e4; }).sort(function (a, b) { return b.data.length - a.data.length; }).slice(0, 8);
        big.hidden = !files.length;
        files.forEach(function (n) {
          var li = h('li'), name = n.path.split('/').pop(), b = btn('Show', function () { desk().open('files', { path: n.path.slice(0, n.path.lastIndexOf('/')) || '/' }); }, 'byog-os-tool');
          b.setAttribute('aria-label', 'Show ' + name + ' in Files'); li.appendChild(h('span', '', name + ' \u00b7 ' + size(n.data.length))); li.appendChild(b); bigList.appendChild(li);
        });
      });
    }
    [total, list, big, hold].forEach(function (x) { box.appendChild(x); });
    ctx.enter.storage = function () { paint().catch(ctx.fail); };
    var timer = null;
    FS().watch(function () { if (!box.offsetHeight) return; clearTimeout(timer); timer = setTimeout(function () { paint(); }, 400); });
  }
  function systemUI(box) { box.appendChild(rows(systemRows())); }
  function browserUI(box, ctx) {
    var spot = h('div'), can = h('details'), ul = h('ul', 'byog-os-care-can');
    can.appendChild(h('summary', '', 'What this browser can do'));
    features().forEach(function (f) { var li = h('li', f[1] ? 'is-ok' : 'is-off'); li.appendChild(h('strong', '', f[1] ? 'Yes' : 'No')); li.appendChild(h('span', '', f[0])); ul.appendChild(li); });
    can.appendChild(ul); box.appendChild(spot); box.appendChild(can);
    ctx.enter.about = function () { spot.textContent = ''; spot.appendChild(rows(browserRows())); };
  }
  function checkUI(box, ctx) {
    var list = h('ul', 'byog-os-care-can'), say = h('p', 'byog-os-set-note'), row = h('div', 'byog-os-set-row');
    say.setAttribute('role', 'status');
    var run = btn('Run health check', function () {
      busy(run, ctx, function () { return check().then(function (all) {
        var bad = all.filter(function (c) { return !c.ok; }).length;
        say.textContent = bad ? plural(bad, 'thing needs', 'things need') + ' attention.' : 'Everything looks good.';
        list.textContent = '';
        all.forEach(function (c) { var li = h('li', c.ok ? 'is-ok' : 'is-bad'); li.appendChild(h('strong', '', c.ok ? 'OK' : 'Look')); li.appendChild(h('span', '', c.title + ': ' + c.text)); list.appendChild(li); });
      }); });
    });
    var save = btn('Save report', function () { busy(save, ctx, function () { return report().then(function (t) { K().download({ path: '/uiohjo-report.txt', mime: 'text/plain', data: t }); }); }); });
    run.id = 'byog-os-set-check'; save.id = 'byog-os-set-report';
    row.appendChild(run); row.appendChild(save);
    [row, say, list, h('p', 'byog-os-set-note', 'The report is saved to your device and sent nowhere. It leaves out your username, file names and file contents.')].forEach(function (x) { box.appendChild(x); });
  }
  function pointsUI(box, ctx) {
    var list = h('ul', 'byog-os-set-list'), when = function (p) { return new Date(p.time).toLocaleString(OS.time.locale(), { dateStyle: 'medium', timeStyle: 'short', hour12: !P.get('clock24', false) }); };
    var make = btn('Create a restore point', function () { try { savePoint(); paint(); } catch (e) { ctx.fail(e); } }); make.id = 'byog-os-set-point';
    function paint() {
      var all = points(); list.textContent = ''; list.hidden = !all.length;
      all.forEach(function (p) {
        var li = h('li'), use = btn('Go back', function () { ask(ctx, 'Go back to ' + when(p) + '?', 'Settings return to that moment. Files, widgets and saved looks stay as they are. A new restore point is made first.' + (signedIn() ? ' Synced settings change on your other devices too.' : ''), 'Go back').then(function (y) { if (y) { usePoint(p.id); paint(); make.focus(); } }).catch(ctx.fail); }, 'byog-os-tool');
        var del = btn('Delete', function () { dropPoint(p.id); paint(); make.focus(); }, 'byog-os-tool');
        use.setAttribute('aria-label', 'Go back to ' + when(p)); del.setAttribute('aria-label', 'Delete restore point ' + when(p));
        li.appendChild(h('span', '', when(p) + ' \u00b7 ' + p.why)); li.appendChild(use); li.appendChild(del); list.appendChild(li);
      });
    }
    box.appendChild(h('p', 'byog-os-set-note', 'A restore point keeps the settings of this device, not files. The last ' + MAX_POINTS + ' are kept, and one is made before every reset.'));
    box.appendChild(list); box.appendChild(make);
    ctx.enter['about points'] = paint; paint();
  }
  function resetUI(box, ctx) {
    var soft = btn('Reset settings', function () {
      ask(ctx, 'Reset settings?', 'Every setting goes back to how it was at the start. Files, games, saves, widgets and saved looks stay. You can undo this with the restore point made first.' + (signedIn() ? ' Synced settings change on your other devices too.' : ''), 'Reset settings').then(function (y) { if (y) { resetSettings(); ctx.enter['about points'](); desk().notify('Settings were reset', 'To undo it, go back to the newest restore point.', desk().ICON.settings); } }).catch(ctx.fail);
    });
    var hard = btn('Erase everything in this browser', function () {
      K().dialog(ctx.app, { title: 'Erase everything?', text: 'Files, games, saved progress, shortcuts, settings and restore points in this browser will be deleted and can\u2019t be brought back.' + (signedIn() ? ' You\u2019ll be signed out. What your account already has stays there and comes back when you sign in.' : ' You\u2019re not signed in, so there is no other copy.') + ' Close other tabs of this site first.' + ' Type ERASE to go on.', value: '', ok: 'Erase' }).then(function (v) {
        if (v == null) return;
        if (v.trim().toUpperCase() !== 'ERASE') { ctx.fail(new Error('Nothing was erased. Type ERASE to confirm.')); return; }
        return resetDevice();
      }).catch(ctx.fail);
    }, 'byog-os-btn byog-os-btn--danger');
    soft.id = 'byog-os-set-resetsettings'; hard.id = 'byog-os-set-erase';
    var row = h('div', 'byog-os-set-row'); row.appendChild(soft); row.appendChild(hard); box.appendChild(row);
  }

  OS.care = Object.freeze({
    database: database, stopGame: stopGame, leave: leave,
    usage: usage, points: points, savePoint: savePoint, usePoint: usePoint, dropPoint: dropPoint, resetSettings: resetSettings, resetDevice: resetDevice,
    check: check, features: features, report: report, storageUI: storageUI, systemUI: systemUI, browserUI: browserUI, checkUI: checkUI, pointsUI: pointsUI, resetUI: resetUI
  });
})();
