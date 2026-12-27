/*
 * Uiohjo OS — Storefront (the App Library until Milestone 10.5; its id is still "library") and app permissions (H6, I1, I3-I6).
 *
 * window.BYOG_OS_KERNEL.grants (OS.grants): what each program may use. The full permission broker (Milestone 9) builds on it.
 *   CAPS / caps(appId) / check(appId, cap) / set(appId, cap, on) / locked(appId, cap) / wall(window) / settingsUI(box, ctx)
 *   A program lists what it uses in `capabilities` of its descriptor and what it cannot run without in `required`.
 *   Built-in programs start with everything they list; anything else starts with nothing.
 * window.BYOG_OS_KERNEL.library (OS.library):
 *   favorites() / isFavorite(id) / setFavorite(id, on) / compat(id) / problems(id) / reset(id) / repair(id) / log(id, text) / history(id) / clearHistory()
 *
 * The descriptions below are part of each program's descriptor (OS.registry.get(id)): the launcher, search and Settings read the same ones.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.library || !OS.registry || !OS.prefs) return;
  var P = OS.prefs, R = OS.registry, LOG_KEY = 'byog-os-app-history', MAX_LOG = 200;
  P.define('apps.favorites', { type: 'array', scope: 'accountSynced', default: [] });
  P.define('apps.grants', { type: 'object', scope: 'deviceLocal', default: {} }); // { app id: { cap: true | false } }: on this device, so no other device can widen it
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  function D() { return window.__byogOSDesk; }

  // ===================== Descriptions of the built-in programs (I4) =====================
  // uses: [feature id from OS.care.features(), what it is for, true when the program cannot work without it]
  // data: preferences and browser storage that a reset clears. Files never belong to a program.
  var SHELVES = ['Games', 'Media', 'Learn', 'Create', 'Work', 'Tools', 'System'], SHELF = { Media: 'Watch and listen' };
  function shelfName(s) { return SHELF[s] || s; }
  var STORE = ['storage', 'keeping what you save'];
  var ABOUT = {
    portal: { shelf: 'Games', tags: ['games', 'play'], description: 'Plays the games you bring. Each one runs in a closed frame and keeps its own saves.', uses: [['storage', 'saves and recent games'], ['crypto', 'telling games apart so saves return'], ['wasm', 'some games'], ['webgl', '3D games'], ['pad', 'controllers'], ['full', 'playing full screen'], ['awake', 'keeping the screen on']] },
    music: { shelf: 'Media', tags: ['music', 'spotify'], description: 'Shows and controls what plays on your Spotify account.', capabilities: ['web'], required: ['web'], online: true },
    files: { shelf: 'Work', tags: ['files', 'folders'], description: 'Your folders: sort, search, tag, preview and move files.', capabilities: ['files'], required: ['files'], uses: [STORE] },
    editor: { shelf: 'Work', tags: ['writing', 'files'], description: 'Writes and edits plain text files.', capabilities: ['files'], uses: [STORE], data: { prefs: ['editor.'] } },
    photos: { shelf: 'Media', tags: ['pictures', 'video'], description: 'Shows pictures and videos from your files, and sets wallpapers.', capabilities: ['files'], uses: [STORE] },
    terminal: { shelf: 'Tools', tags: ['commands', 'files'], description: 'Works with files and programs by typing commands.', capabilities: ['files', 'automation'], uses: [STORE], data: { prefs: ['terminal.'] } },
    calculator: { shelf: 'Tools', tags: ['math'], description: 'Adds, subtracts, multiplies and divides.' },
    browser: { shelf: 'Tools', tags: ['web', 'internet', 'files'], description: 'Opens web pages in tabs, with search, bookmarks and history. With a browser server of your own it opens every site.', capabilities: ['web', 'files', 'clipboard'], online: true, data: { prefs: ['browser.'], storage: ['byog-os-browser-bookmarks-v1', 'byog-os-browser-history-v1', 'byog-os-browser-server-v1'], note: 'its bookmarks, its history and the connection to your browser server' } },
    calendar: { shelf: 'Work', tags: ['events', 'reminders', 'files'], description: 'Events and reminders, kept as calendar files in your Documents.', capabilities: ['files', 'web'], required: ['files'], uses: [STORE], data: { prefs: ['calendar.'], storage: ['byog-os-calendar-reminded'] } },
    vault: { shelf: 'Tools', tags: ['security', 'files'], description: 'Keeps files encrypted behind a passphrase only you know.', capabilities: ['files'], required: ['files'], uses: [STORE] },
    archives: { shelf: 'Tools', tags: ['zip', 'files'], description: 'Makes, looks into and unpacks .zip archives.', capabilities: ['files'], required: ['files'], uses: [STORE] },
    automation: { shelf: 'Tools', tags: ['scripts', 'macros', 'files'], description: 'Does repeated work for you: file scripts, batch jobs, macros and your own menu actions.', capabilities: ['files', 'automation'], required: ['files'], uses: [STORE] },
    weather: { shelf: 'Tools', tags: ['forecast', 'places'], description: 'The weather, sunrise and sunset where you are. It also tells the calendar about public holidays.', capabilities: ['web'], online: true, data: { prefs: ['world.'], storage: ['byog-os-world', 'byog-os-sun'], note: 'the place you chose' } },
    news: { shelf: 'Learn', tags: ['headlines', 'reading'], description: 'Full stories, headlines and discussions from the publishers you choose, with topics, search and saved stories.', capabilities: ['web'], online: true, data: { prefs: ['news.'], storage: ['byog-os-news', 'byog-os-news-read'], note: 'your publishers and saved stories' } },
    people: { shelf: 'Work', tags: ['friends', 'files'], description: 'Your friends here: who is online, and sending files to each other. Nothing is shared until both agree.', capabilities: ['web', 'files'], required: ['web'], online: true, data: { prefs: ['people.'], storage: ['byog-os-people'], note: 'its settings; your friends stay' } },
    watch: { shelf: 'Media', tags: ['video', 'friends'], description: 'Plays a YouTube video for you and your friends at the same time. Anyone can pause or skip.', capabilities: ['web'], required: ['web'], online: true },
    filecheck: { shelf: 'Tools', tags: ['files', 'security'], description: 'Tells whether files are still exactly as they were, makes checksums and finds copies.', capabilities: ['files'], required: ['files'], uses: [STORE, ['crypto', 'checksums']] },
    monitor: { shelf: 'System', tags: ['performance', 'network'], description: 'Shows open programs, memory, storage, network requests and recorded problems.' },
    devtools: { shelf: 'System', tags: ['developer', 'files'], description: 'For the curious: stored files, settings, programs, sync, events and a closed JavaScript console.', capabilities: ['files'] },
    settings: { shelf: 'System', tags: ['settings'], description: 'Every setting of the desktop and its programs.' },
    library: { shelf: 'System', tags: ['programs', 'permissions'], description: 'Finds and adds apps, and shows for every program what it does, what it may use and how to fix it.' },
    about: { shelf: 'System', tags: ['credits'], description: 'Credits, licenses and a short overview.' }
  };
  var CORE = Object.keys(ABOUT);
  CORE.forEach(function (id) { R.describe(id, Object.assign({ version: OS.version.os, source: 'system' }, ABOUT[id])); });
  function builtIn(id) { return CORE.indexOf(id) !== -1; } // by our own list: a descriptor cannot claim it

  // ===================== H6: permissions =====================
  var CAPS = {
    files: { title: 'Your files', text: 'Read and change what is in Files.', deny: 'can\u2019t use your files' },
    web: { title: 'The internet', text: 'Connect to other sites.', deny: 'can\u2019t use the internet' },
    clipboard: { title: 'The clipboard', text: 'Copy text to your device\u2019s clipboard, and paste from it.' },
    automation: { title: 'Automation', text: 'Open other programs by itself.' },
    notifications: { title: 'Notifications', text: 'Show messages in the corner and in the notification center.' }
  };
  function web(id) { return !!(OS.webapps && OS.webapps.has(id)); } // runs in a closed frame, see js/byog-os-appstore.js
  function net(id) { return !!(OS.online && OS.online.has(id)); } // a well-known service, see js/byog-os-online.js
  function caps(id) { var d = R.get(id); return d ? d.capabilities.concat(web(id) || net(id) ? [] : 'notifications').filter(function (c, i, a) { return CAPS[c] && a.indexOf(c) === i; }) : []; }
  function locked(id, cap) { return builtIn(id) && R.get(id).required.indexOf(cap) !== -1; }
  function check(id, cap) {
    if (caps(id).indexOf(cap) === -1) return false;
    if (cap === 'notifications' && (!web(id) || OS.notify.getRule(id).mode === 'block')) return !web(id) && OS.notify.getRule(id).mode !== 'block';
    if (locked(id, cap)) return true;
    var mine = own(P.get('apps.grants'), id), v = mine && typeof mine === 'object' ? own(mine, cap) : undefined;
    return builtIn(id) ? v !== false : v === true;
  }
  function setGrant(id, cap, on) {
    if (caps(id).indexOf(cap) === -1 || locked(id, cap) || check(id, cap) === !!on) return false;
    if (cap === 'notifications' && (on ? OS.notify.getRule(id).mode === 'block' : !web(id))) OS.notify.setRule(id, { mode: on ? 'allow' : 'block' });
    if (cap !== 'notifications' || web(id)) {
      var all = P.get('apps.grants'), mine = Object.assign({}, own(all, id));
      if (builtIn(id) === !!on) delete mine[cap]; else mine[cap] = !!on; // only what differs from the start is kept
      if (Object.keys(mine).length) all[id] = mine; else delete all[id];
      P.set('apps.grants', all);
    }
    log(id, CAPS[cap].title + ': ' + (on ? 'allowed' : 'turned off'));
    OS.events.emit('grants:change', { appId: id, cap: cap, on: !!on });
    return true;
  }
  // Covers a window whose program needs something that is switched off. Returns true while it is covered.
  function wall(win, arg) {
    var id = win.appId || win.id, no = caps(id).filter(function (c) { return CAPS[c].deny && !web(id) && !(c === 'files' && net(id)) && !(c === 'web' && id === 'calendar') && !(c === 'files' && (id === 'browser' || id === 'people')) && !check(id, c); }), body = win.body;
    var cover = body && body.querySelector(':scope > .byog-os-nogrant');
    if (!body) return false;
    if (arg !== undefined) win._held = arg;
    if (!no.length) {
      if (!cover) { delete win._held; return false; }
      cover.remove(); body.classList.remove('is-covered'); Array.prototype.forEach.call(body.children, function (c) { c.inert = false; });
      var held = win._held; delete win._held;
      if (held !== undefined && win.onArg) win.onArg(held);
      return false;
    }
    if (cover) cover.remove();
    var t = R.get(id).title;
    cover = h('div', 'byog-os-nogrant');
    cover.appendChild(h('h3', '', t + ' ' + no.map(function (c) { return CAPS[c].deny; }).join(' and ')));
    cover.appendChild(h('p', '', (net(id) ? '' : 'You turned this off in Storefront. ') + t + ' needs it to work.' + (net(id) ? ' Permissions are given on each device.' : '')));
    var row = h('div', 'byog-os-set-row'); cover.appendChild(row);
    row.appendChild(btn('Allow', 'byog-os-btn', function () { no.forEach(function (c) { setGrant(id, c, true); }); win.frame.focus({ preventScroll: true }); }));
    row.appendChild(btn('Open Storefront', null, function () { R.open('library', id); }));
    Array.prototype.forEach.call(body.children, function (c) { c.inert = true; });
    body.classList.add('is-covered'); body.appendChild(cover);
    return true;
  }
  function recheck() { OS.wm.listWindows({ open: true }).forEach(function (w) { wall(w); }); }
  P.watch('apps.grants', function () { setTimeout(recheck, 0); });

  function grantSwitch(id, cap, label) {
    var l = h('label', 'byog-os-check'), i = h('input'); i.type = 'checkbox';
    i.checked = check(id, cap); i.disabled = locked(id, cap); i.setAttribute('data-grant', id + ':' + cap);
    i.addEventListener('change', function () { setGrant(id, cap, i.checked); });
    l.appendChild(i); l.appendChild(h('span', '', label + (i.disabled ? ' (always on: it can\u2019t work without this)' : '')));
    return l;
  }
  function settingsUI(box, ctx) {
    var key = '';
    ctx.syncers.push(function () {
      var now = JSON.stringify(R.list().map(function (d) { return [d.id, d.title, caps(d.id).map(function (c) { return check(d.id, c); })]; }));
      if (now === key) return;
      key = now;
      var at = box.contains(document.activeElement) && document.activeElement.getAttribute('data-grant');
      box.textContent = '';
      ['files', 'web', 'clipboard', 'automation'].forEach(function (c) {
        if (!R.list().some(function (d) { return caps(d.id).indexOf(c) !== -1; })) return;
        box.appendChild(h('p', 'byog-os-set-label', CAPS[c].title));
        R.list().filter(function (d) { return caps(d.id).indexOf(c) !== -1; }).forEach(function (d) { box.appendChild(grantSwitch(d.id, c, d.title)); });
      });
      if (at) { var f = box.querySelector('[data-grant="' + at + '"]'); if (f) f.focus({ preventScroll: true }); }
    });
  }
  OS.grants = Object.freeze({ CAPS: CAPS, caps: caps, check: check, set: setGrant, locked: locked, wall: wall, settingsUI: settingsUI });

  // ===================== I5: history =====================
  function readLog() { try { var a = JSON.parse(localStorage.getItem(LOG_KEY) || '{}'); return { version: String(a.version || ''), items: Array.isArray(a.items) ? a.items.filter(function (x) { return x && isFinite(x.t) && typeof x.id === 'string' && typeof x.what === 'string'; }) : [] }; } catch (e) { return { version: '', items: [] }; } }
  function writeLog(a) { try { localStorage.setItem(LOG_KEY, JSON.stringify({ version: a.version, items: a.items.slice(-MAX_LOG) })); } catch (e) {} }
  function log(id, what) { var a = readLog(); a.items.push({ t: Date.now(), id: String(id), what: String(what).slice(0, 160) }); writeLog(a); OS.events.emit('library:history', { appId: id }); }
  function history(id) { return readLog().items.filter(function (x) { return !id || x.id === id || (x.id === '*' && builtIn(id)); }).reverse(); }
  function clearHistory() { writeLog({ version: OS.version.os, items: [] }); OS.events.emit('library:history', {}); }
  (function () { // the built-in programs come and change with Uiohjo OS itself
    var a = readLog();
    if (a.version === OS.version.os) return;
    a.items.push({ t: Date.now(), id: '*', what: a.version ? 'Changed with Uiohjo OS from version ' + a.version + ' to ' + OS.version.os : 'First seen here, with Uiohjo OS version ' + OS.version.os });
    a.version = OS.version.os; writeLog(a);
  })();

  // ===================== I4: favorites =====================
  function favorites() { return P.get('apps.favorites').filter(function (id, i, a) { return typeof id === 'string' && a.indexOf(id) === i; }); }
  function isFavorite(id) { return favorites().indexOf(id) !== -1; }
  function setFavorite(id, on) { var l = favorites().filter(function (x) { return x !== id; }); return P.set('apps.favorites', on ? l.concat(id) : l); }

  // ===================== I6: compatibility =====================
  function compat(id) {
    var d = R.get(id), can = {}, out = { level: 'ok', badges: [], rows: [] };
    if (!d) return out;
    OS.care.features().forEach(function (f) { can[f[2]] = f; });
    d.uses.forEach(function (u) {
      var f = can[u[0]], good = !!(f && f[1]);
      out.rows.push({ title: f ? f[0] : u[0], why: u[1], ok: good, must: !!u[2] });
      if (!good) out.level = u[2] ? 'no' : out.level === 'no' ? 'no' : 'part';
    });
    var off = d.online ? 'Needs internet' : location.protocol === 'file:' || can.offline[1] ? 'Works offline' : 'Offline in the downloaded version';
    if (web(id)) off = d.capabilities.indexOf('web') !== -1 ? 'Parts may need internet' : 'Works offline';
    out.badges.push([out.level, out.level === 'ok' ? 'Works in this browser' : out.level === 'part' ? 'Works, with parts missing' : 'Doesn\u2019t work in this browser'], [d.online ? 'net' : 'ok', off]);
    return out;
  }

  // ===================== I5: reset and repair =====================
  function problems(id) { // re-checks the program's description and what is stored about it
    var d = R.get(id), out = [];
    if (!d) return ['It is no longer registered.'];
    if (!d.title || !d.icon) out.push('Its name or icon is missing.');
    if (d.mimeTypes.some(function (m) { return !/^[a-z]+\/(\*|[\w.+-]+)$/.test(m); })) out.push('A file type it lists is not valid.');
    if (d.capabilities.some(function (c) { return !CAPS[c]; })) out.push('It asks for something unknown.');
    if (d.settings.some(function (s) { return s.key && !P.schema()[s.key]; })) out.push('One of its settings is unknown.');
    if (id !== 'portal' && id !== 'music' && !d.build && !d.launch) out.push('Its start code is missing.');
    return out;
  }
  function badDefaults(id) {
    var all = P.get('mime.defaults'), d = R.get(id);
    return Object.keys(all).filter(function (k) { return all[k] === id && k[0] !== '.' && !(id === 'portal' && k === 'text/html') && d.mimeTypes.indexOf(k) === -1 && !R.list({ mime: k }).some(function (x) { return x.id === id; }); });
  }
  // A window that will not close (unsaved work) stops both: nothing is changed then.
  function shut(id) {
    var open = function () { return OS.wm.getWindowsForApp(id).filter(function (w) { return w.open && !w.closeTok; }); };
    if (id === 'portal' || id === 'music' || id === 'library') return Promise.resolve();
    open().forEach(function (w) { if (w.isSecondary) OS.wm.focus(w); D().closeWindow(w); });
    return new Promise(function (yes, no) {
      setTimeout(function () { if (open().length) no(new Error('Save your work and close ' + R.get(id).title + ' first.')); else yes(); }, 350);
    });
  }
  function dropBounds(id) {
    var b = P.get('wm.bounds'), w = OS.wm.getWindow(id);
    if (own(b, id)) { delete b[id]; P.set('wm.bounds', b); }
    if (w && !w.open) { w.geo = w.snapped = w.snapZone = null; w.max = false; w.frame.removeAttribute('data-snap'); }
  }
  function repair(id) {
    var bad = problems(id);
    if (web(id)) return shut(id).then(function () { return OS.webapps.problems(id); }).then(function (b) {
      dropBounds(id);
      if (b.length) return OS.webapps.mend(id).then(function () { log(id, 'Repaired'); return { ok: true, text: 'It was damaged, so it was installed again. What you saved in it stayed.' }; });
      D().rebuild(id); log(id, 'Repaired'); return { ok: true, text: 'Checked, and started fresh. No damage was found.' };
    });
    return shut(id).then(function () {
      var wrong = badDefaults(id);
      wrong.forEach(function (k) { R.choose(k, ''); });
      dropBounds(id);
      var fresh = D().rebuild(id), text = (wrong.length ? 'Default programs that did not fit were cleared. ' : '') + (fresh === false ? R.get(id).title + ' still can\u2019t start. Reload the page, or reset it. ' : '') + (bad.length ? bad.join(' ') : '');
      log(id, 'Repaired');
      return { ok: !bad.length && fresh !== false, text: text.trim() || 'Checked, and started fresh. No damage was found.' };
    });
  }
  function dataOf(d) {
    var keys = d.settings.map(function (s) { return s.key; }).filter(Boolean), pre = (d.data && d.data.prefs) || [];
    Object.keys(P.schema()).forEach(function (k) { if (keys.indexOf(k) === -1 && pre.some(function (p) { return k.indexOf(p) === 0; })) keys.push(k); });
    return { prefs: keys, storage: (d.data && d.data.storage) || [] };
  }
  function reset(id) {
    var d = R.get(id);
    if (!d) return Promise.reject(new Error('That program is not here.'));
    return shut(id).then(function () {
      var mine = dataOf(d), g = P.get('apps.grants');
      mine.prefs.forEach(function (k) { P.reset(k); });
      mine.storage.forEach(function (k) { try { localStorage.removeItem(k); } catch (e) {} });
      OS.themes.setApp(id, {}); OS.notify.setRule(id, { mode: 'allow', priority: 'normal' });
      if (own(g, id)) { delete g[id]; P.set('apps.grants', g); }
      OS.security.dropRule(id);
      dropBounds(id); D().rebuild(id);
      return web(id) ? OS.webapps.clearData(id) : null;
    }).then(function () {
      log(id, 'Reset');
    });
  }

  function hasData(id) { var d = R.get(id), m = d && dataOf(d); return !!d && (web(id) || m.prefs.length > 0 || m.storage.length > 0); }

  OS.library = Object.freeze({ hasData: hasData, favorites: favorites, isFavorite: isFavorite, setFavorite: setFavorite, compat: compat, problems: problems, reset: reset, repair: repair, log: log, history: history, clearHistory: clearHistory });

  // ===================== The Storefront window (I1, I3; layout from Milestone 10.5) =====================
  R.register({
    id: 'library', title: 'Storefront', icon: OS.icons.library, w: 1080, h: 700, minW: 320, group: 'system', desktop: false,
    keywords: 'app library apps programs permissions favorites install uninstall marketplace store catalog manage repair reset update get',
    build: function (app, api) {
      var root = h('div', 'byog-os-lib'), frame = h('div', 'byog-os-store'), nav = h('nav', 'byog-os-store-nav'), main = h('div', 'byog-os-store-main'), top = h('div', 'byog-os-store-top'), find = h('input', 'byog-os-input'), chips = h('div', 'byog-os-lib-chips'), grid = h('div', 'byog-os-store-rows'), page = h('div', 'byog-os-lib-page');
      var view = 'explore', tag = '', here = null, shop = h('div', 'byog-os-lib-page byog-os-market'), again = null, listed = [], fresh = null;
      app.body.appendChild(root); root.appendChild(frame);
      find.type = 'search'; find.id = 'byog-os-lib-find'; find.placeholder = 'Search apps'; find.setAttribute('aria-label', 'Search apps'); find.autocomplete = 'off';
      nav.setAttribute('aria-label', 'Storefront'); nav.id = 'byog-os-store-nav';
      var fold = btn('', 'byog-os-tool byog-os-store-fold', function () { var on = !frame.classList.contains('is-nav'); drawer(on); if (on) (nav.querySelector('[aria-current]') || nav.firstChild).focus(); });
      fold.appendChild(api.svg(OS.icons.menu)); fold.setAttribute('aria-label', 'Sections'); fold.setAttribute('aria-controls', nav.id); fold.setAttribute('aria-expanded', 'false');
      function drawer(on) { frame.classList.toggle('is-nav', on); fold.setAttribute('aria-expanded', String(on)); }
      nav.addEventListener('keydown', function (e) { if (e.key === 'Escape' && frame.classList.contains('is-nav')) { e.preventDefault(); e.stopPropagation(); drawer(false); fold.focus(); } });
      main.addEventListener('pointerdown', function (e) { if (!fold.contains(e.target)) drawer(false); });
      top.appendChild(fold); top.appendChild(find); [top, chips, grid, page, shop].forEach(function (x) { main.appendChild(x); }); frame.appendChild(nav); frame.appendChild(main);
      var VIEWS = [['explore', 'Explore', 'compass'], ['Games', 'Games', 'game'], ['Media', shelfName('Media'), 'watch'], ['Learn', 'Learn', 'learn'], ['Create', 'Create', 'create'], ['Work', 'Work', 'work'], ['Tools', 'Tools', 'tools'], ['online', 'Online', 'online'], ['@market', 'Made for Uiohjo', 'made'], ['Favorites', 'Favorites', 'star'], ['installed', 'Installed apps', 'installed'], ['updates', 'Updates', 'download']];
      function paintNav() {
        var at = nav.contains(document.activeElement) && document.activeElement.getAttribute('data-view');
        nav.textContent = '';
        VIEWS.forEach(function (v) {
          var b = btn('', 'byog-os-store-view', function () { drawer(false); tag = ''; find.value = ''; if (v[0] === '@market') { go('@market'); return; } view = v[0]; fresh = null; go(null); });
          b.appendChild(api.svg(OS.icons[v[2]])); b.appendChild(h('span', '', v[1])); b.setAttribute('data-view', v[0]);
          if (v[0] === 'Favorites') b.classList.add('is-split');
          if (here === '@market' ? v[0] === '@market' : !find.value.trim() && !tag && v[0] === view) b.setAttribute('aria-current', 'page');
          nav.appendChild(b);
        });
        if (at) { var f = nav.querySelector('[data-view="' + at + '"]'); if (f) f.focus({ preventScroll: true }); }
      }
      // Everything there is: what is installed, and what Storefront offers. An offer that is installed counts once, as installed.
      function every() {
        var have = R.list().map(function (d) { return { id: d.id, title: d.title, icon: d.icon, description: d.description, shelf: d.shelf, tags: d.tags, words: d.keywords, online: d.online, have: true }; });
        return have.concat(offers().filter(function (o) { return !R.get(o.id); }));
      }
      function offers() { return (OS.online ? OS.online.catalog() : []).concat(listed.map(function (a) { return { id: a.id, title: a.m.name, icon: a.icon, description: a.m.description, shelf: a.m.shelf, tags: a.m.tags, capabilities: a.m.capabilities, made: true }; })); }
      function offer(id) { return offers().filter(function (o) { return o.id === id; })[0]; }
      function fill() { return OS.webapps ? OS.webapps.listing().then(function (l) { listed = l; later(); }, function () {}) : null; }
      // Installs an offer. Gives true when it is there afterwards.
      function get(o) {
        if (!o.online) return OS.webapps.getApp(app, o.id).then(Boolean);
        return OS.appKit.dialog(app, { title: 'Install ' + o.title + '?', text: o.how + (o.copy ? ' It can\u2019t see your ' + (o.capabilities.indexOf('files') === -1 ? 'files or ' : '') + 'account.' : ' It uses the internet, so ' + (o.owner || 'each station') + ' sees your internet address, as with any website. It can\u2019t see your files or account.') + (o.capabilities.indexOf('files') !== -1 ? ' It asks before it opens a file.' : ''), choices: [{ id: 'yes', label: 'Install', primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) { return x === 'yes' && OS.online.install(o.id); });
      }
      function star(id) {
        var on = isFavorite(id), b = btn(on ? '\u2605' : '\u2606', 'byog-os-tool byog-os-lib-star', function () { setFavorite(id, !isFavorite(id)); });
        b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', 'Favorite: ' + R.get(id).title); b.title = on ? 'Remove from favorites' : 'Add to favorites'; b.setAttribute('data-star', id);
        return b;
      }
      function badges(list) { var p = h('p', 'byog-os-lib-badges'); list.forEach(function (b) { p.appendChild(h('span', 'is-' + b[0], b[1])); }); return p; }
      function card(o) {
        var c = h('div', 'byog-os-lib-card'), b = btn('', 'byog-os-lib-open', function () { go(o.id); }), txt = h('span');
        c.setAttribute('data-app', o.id); b.appendChild(api.svg(o.icon)); txt.appendChild(h('strong', '', o.title)); txt.appendChild(h('span', '', o.description)); b.appendChild(txt); c.appendChild(b);
        if (o.have) c.appendChild(star(o.id));
        else {
          var g = btn('Get', 'byog-os-tool byog-os-store-get', function () { g.disabled = true; get(o).then(function (yes) { if (yes) api.notify(o.title + ' is installed', 'You\u2019ll find it in the Start menu.', o.icon); else g.disabled = false; }, function (e) { g.disabled = false; api.notify(o.title + ' wasn\u2019t installed', e.message, o.icon); }); });
          g.setAttribute('aria-label', 'Get ' + o.title); g.setAttribute('data-get-app', o.id); c.appendChild(g);
        }
        return c;
      }
      function row(title, list, all) {
        if (!list.length) return;
        var s = h('section', 'byog-os-store-row'), head = h('div', 'byog-os-store-head'), g = h('div', 'byog-os-lib-grid'), t = h('h2', '', title); head.appendChild(t);
        if (all) { var m = btn('See all \u203a', 'byog-os-store-all', function () { if (all === '@market') { go(all); return; } view = all; go(null); grid.querySelector('h2').focus({ preventScroll: true }); }); m.setAttribute('aria-label', 'See all: ' + title); head.appendChild(m); } else t.tabIndex = -1;
        list.forEach(function (o) { g.appendChild(card(o)); }); s.appendChild(head); s.appendChild(g); grid.appendChild(s);
      }
      function byName(a, b) { return a.title.localeCompare(b.title); }
      function paintGrid() {
        var q = find.value.trim().toLowerCase(), all = every().sort(byName);
        paintNav(); grid.textContent = ''; chips.textContent = ''; chips.hidden = !tag;
        if (tag) { var t = btn('#' + tag + ' \u00d7', 'byog-os-tool', function () { tag = ''; paintGrid(); find.focus(); }); t.setAttribute('aria-pressed', 'true'); t.setAttribute('aria-label', 'Stop showing only ' + tag); chips.appendChild(t); }
        if (q || tag) {
          var hits = all.filter(function (o) { return (!tag || o.tags.indexOf(tag) !== -1) && q.split(/\s+/).every(function (w) { return (o.title + ' ' + (o.words || '') + ' ' + o.description + ' ' + o.tags.join(' ') + ' ' + shelfName(o.shelf)).toLowerCase().indexOf(w) !== -1; }); });
          row(q ? 'Results' : 'Tagged ' + tag, hits); if (!hits.length) grid.appendChild(h('p', 'byog-os-set-note', 'No program matches.'));
          return;
        }
        if (view === 'explore') {
          var got = {}, names = OS.online ? OS.online.catalog() : [];
          var known = function (o) { return all.filter(function (x) { return x.id === o.id; })[0]; };
          row('Big names', names.filter(function (o) { return o.big; }).map(known), 'online');
          row('Made for Uiohjo', names.filter(function (o) { return !o.big; }).concat(offers().filter(function (o) { return o.made; })).map(known).filter(Boolean), '@market');
          SHELVES.forEach(function (s) { if (s === 'System') return; var l = all.filter(function (o) { return o.shelf === s; }); if (l.length > 1) row(shelfName(s), l.slice(0, 6), s); });
          return;
        }
        if (view === 'updates') { paintUpdates(); return; }
        var list = all.filter(function (o) { return view === 'installed' ? o.have : view === 'online' ? o.online : view === 'Favorites' ? o.have && isFavorite(o.id) : o.shelf === view; });
        row(VIEWS.filter(function (v) { return v[0] === view; })[0][1], list);
        if (!list.length) grid.appendChild(h('p', 'byog-os-set-note', view === 'Favorites' ? 'No favorites yet. Choose the star next to a program.' : 'Nothing here yet.'));
      }
      function paintUpdates() {
        var s = h('section', 'byog-os-store-row'), t = h('h2', '', 'Updates'), say = h('p', 'byog-os-set-note'), ul = h('ul', 'byog-os-set-list'); t.tabIndex = -1; say.setAttribute('role', 'status'); say.id = 'byog-os-store-say';
        [t, say, ul, h('p', 'byog-os-set-note', 'Built-in programs and online apps come with Uiohjo OS itself, which is version ' + OS.version.os + ' here. It updates when you reload the page.')].forEach(function (x) { s.appendChild(x); }); grid.appendChild(s);
        var mine = R.list().filter(function (d) { return web(d.id) && OS.webapps.canUpdate(d.id); });
        function show() {
          if (!fresh.length && !fresh.bad) say.textContent = mine.length ? 'Your apps are up to date.' : 'You have no apps that update by themselves.';
          else say.textContent = (fresh.length ? fresh.length + (fresh.length === 1 ? ' update is' : ' updates are') + ' ready.' : '') + (fresh.bad ? ' ' + fresh.bad + (fresh.bad === 1 ? ' app' : ' apps') + ' couldn\u2019t be checked.' : '');
          fresh.forEach(function (f) {
            var d = R.get(f.id); if (!d) return;
            var li = h('li'), b = btn('Update', 'byog-os-btn', function () { b.disabled = true; OS.webapps.askUpdate(app, f.id, f.found).then(function (yes) { if (yes) { fresh = fresh.filter(function (x) { return x !== f; }); paintGrid(); } else b.disabled = false; }, function (e) { b.disabled = false; say.textContent = e.message; }); });
            b.setAttribute('aria-label', 'Update ' + d.title); li.appendChild(h('span', '', d.title + ' ' + d.version + ' \u2192 ' + f.found.version)); li.appendChild(b); ul.appendChild(li);
          });
        }
        if (fresh) { show(); return; }
        say.textContent = 'Checking\u2026';
        var bad = 0;
        Promise.all(mine.map(function (d) { return OS.webapps.checkUpdate(d.id).then(function (f) { return f && { id: d.id, found: f }; }, function () { bad++; return null; }); })).then(function (l) { fresh = l.filter(Boolean); fresh.bad = bad; if (say.isConnected) show(); });
      }
      function aboutNet(s, id) {
        var o = OS.online.catalog().filter(function (x) { return x.id === id; })[0];
        s.appendChild(h('p', 'byog-os-set-note', o.how + (o.copy ? '' : ' What you open there goes to ' + (o.owner || 'the station you pick') + ', which also sees your internet address.')));
        if (o.owner && !o.copy) s.appendChild(h('p', 'byog-os-set-note', 'The name and logo of ' + o.title + ' belong to ' + o.owner + '. Uiohjo OS isn\u2019t connected to them or endorsed by them.'));
        s.appendChild(btn('Website', 'byog-os-tool', function () { OS.security.openOutside(o.link); }));
      }
      // The page of something that is not installed yet.
      function paintOffer() {
        var o = offer(here), id = here;
        page.textContent = '';
        var head = h('div', 'byog-os-lib-head'), names = h('div'), back = btn('\u2190', 'byog-os-tool', function () { go(null); }), t = h('h2', '', o.title); back.id = 'byog-os-lib-back'; back.setAttribute('aria-label', 'Back'); t.tabIndex = -1;
        names.appendChild(t); names.appendChild(h('p', 'byog-os-set-note', o.description)); [back, api.svg(o.icon), names].forEach(function (x) { head.appendChild(x); }); page.appendChild(head);
        page.appendChild(badges([['ok', shelfName(o.shelf)], [o.online ? 'net' : 'ok', o.online ? 'Needs internet' : 'Works offline']]));
        var line = h('div', 'byog-os-set-row'), say = h('p', 'byog-os-set-note'), b = btn('Install', 'byog-os-btn', function () { b.disabled = true; get(o).then(function (yes) { if (yes && here === id) go(id); else b.disabled = false; }, function (e) { b.disabled = false; say.textContent = e.message; }); });
        b.id = 'byog-os-store-install'; say.setAttribute('role', 'status'); line.appendChild(b); page.appendChild(line); page.appendChild(say);
        var s = part('What it uses'); if (o.online) aboutNet(s, id);
        s.appendChild(h('p', 'byog-os-set-note', o.online ? (o.capabilities.indexOf('files') !== -1 ? 'It asks before it opens or saves a file.' : 'It never asks for your files.') : 'It runs in a closed frame and can\u2019t see your files, account or other programs.' + (o.capabilities.length ? ' It asks before it uses more.' : ' It asks for no permissions.')));
      }
      function part(title) { var s = h('section', 'byog-os-set-sec is-cat'); s.appendChild(h('h3', '', title)); page.appendChild(s); return s; }
      function paintPage() {
        var d = R.get(here), id = here;
        if (!d) { paintOffer(); return; }
        page.textContent = '';
        var head = h('div', 'byog-os-lib-head'), names = h('div'), back = btn('\u2190', 'byog-os-tool', function () { go(null); });
        back.setAttribute('aria-label', 'Back to all programs'); back.id = 'byog-os-lib-back';
        var h2 = h('h2', '', d.title); h2.tabIndex = -1;
        names.appendChild(h2); names.appendChild(h('p', 'byog-os-set-note', d.description));
        [back, api.svg(d.icon), names, star(id)].forEach(function (x) { head.appendChild(x); }); page.appendChild(head);
        var c = compat(id); page.appendChild(badges(c.badges));
        var tags = h('p', 'byog-os-lib-chips'); d.tags.forEach(function (t) { tags.appendChild(btn('#' + t, 'byog-os-tool', function () { tag = t; find.value = ''; view = 'installed'; go(null); })); }); page.appendChild(tags);
        var row = h('div', 'byog-os-set-row');
        if (id !== 'library') row.appendChild(btn('Open', 'byog-os-btn', function () { R.open(id); }));
        if (OS.settings.hasPage(id)) row.appendChild(btn('Settings', null, function () { R.open('settings', 'app:' + id); }));
        page.appendChild(row);

        var s = part('Start');
        [['dock', 'Keep in the Dock', OS.launcher.isPinned(id), function (on) { OS.launcher[on ? 'pin' : 'unpin'](id); }]].concat(id === 'settings' || id === 'about' ? [] : [['start', 'Open when the desktop starts (this device)', OS.startup.list().indexOf(id) !== -1, function (on) { OS.startup.set(id, on); }]]).forEach(function (o) {
          var l = h('label', 'byog-os-check'), i = h('input'); i.type = 'checkbox'; i.checked = o[2]; i.id = 'byog-os-lib-' + o[0]; i.addEventListener('change', function () { o[3](i.checked); }); l.appendChild(i); l.appendChild(h('span', '', o[1])); s.appendChild(l);
        });

        s = part('Permissions');
        caps(id).forEach(function (cap) {
          s.appendChild(grantSwitch(id, cap, CAPS[cap].title));
          s.appendChild(h('p', 'byog-os-set-note', web(id) && cap === 'files' ? 'Open files you pick, and use ' + OS.webapps.folder(id) + '. It never sees the rest, unless you add a folder here.' : CAPS[cap].text));
          if (cap === 'files' && OS.security.scoped(id)) s.appendChild(OS.security.foldersUI(id, app));
        });
        if (net(id)) aboutNet(s, id);
        if (web(id)) s.appendChild(h('p', 'byog-os-set-note', (caps(id).length ? '' : 'It asks for none. ') + 'This app runs in a closed frame. It can\u2019t see your account, settings or other programs.'));
        if (builtIn(id)) s.appendChild(h('p', 'byog-os-set-note', 'This program is part of Uiohjo OS. Permissions are kept on this device; notifications follow your account.'));

        var types = OS.appKit.fileTypes.filter(function (t) { return OS.appKit.openers(t[0]).some(function (o) { return o[0] === id; }); });
        if (types.length) {
          s = part('Opens these files');
          types.forEach(function (t) {
            var l = h('label', 'byog-os-check'), i = h('input'), only = OS.appKit.openers(t[0]).length < 3 && t[2] === id; i.type = 'checkbox';
            i.checked = (R.chosenFor(t[0]) || t[2]) === id; i.setAttribute('data-type', t[0]);
            // Unticking hands the type to the next program that can open it, or to a download.
            i.addEventListener('change', function () { R.choose(t[0], i.checked ? (t[2] === id ? '' : id) : (t[2] === id ? OS.appKit.openers(t[0]).filter(function (o) { return o[0] !== id; })[0][0] : '')); });
            l.appendChild(i); l.appendChild(h('span', '', t[1] + (only ? ' (otherwise they download)' : ''))); s.appendChild(l);
          });
          s.appendChild(btn('All default programs', 'byog-os-tool', function () { R.open('settings', 'Default programs'); }));
        }

        s = part('Compatibility');
        if (!c.rows.length) s.appendChild(h('p', 'byog-os-set-note', d.online ? 'It needs an internet connection and nothing special from your browser.' : 'It needs nothing special from your browser.'));
        var ul = h('ul', 'byog-os-care-can'); c.rows.forEach(function (r) { var li = h('li', r.ok ? 'is-ok' : r.must ? 'is-bad' : 'is-off'); li.appendChild(h('strong', '', r.ok ? 'Yes' : 'No')); li.appendChild(h('span', '', r.title + ': ' + r.why)); ul.appendChild(li); }); s.appendChild(ul);

        s = part('Version and care');
        var dl = h('dl', 'byog-os-about-list byog-os-care-list'); [['Version', d.version || 'Unknown'], ['Comes from', builtIn(id) ? 'Uiohjo OS' : web(id) ? OS.webapps.from(id).replace(/^the m/, 'M') : net(id) ? 'Storefront' : 'Added by you'], ['Kind', shelfName(d.shelf)]].forEach(function (x) { dl.appendChild(h('dt', '', x[0])); dl.appendChild(h('dd', '', x[1])); }); s.appendChild(dl);
        var say = h('p', 'byog-os-set-note'), acts = h('div', 'byog-os-set-row'); say.setAttribute('role', 'status'); say.id = 'byog-os-lib-say';
        if (id !== 'library') {
          var fix = btn('Repair', null, function () { fix.disabled = true; repair(id).then(function (r) { tell(r.text); }, function (e) { tell(e.message); }); }); fix.id = 'byog-os-lib-repair'; acts.appendChild(fix);
        }
        var wipe = btn('Reset', null, function () {
          var signed = (api.user() || {}).username;
          OS.appKit.dialog(app, { title: 'Reset ' + d.title + '?', text: 'This clears its settings, permissions and window position' + (web(id) ? ', and everything you saved inside it' : '') + (d.data && d.data.note ? ', and ' + d.data.note : '') + '. Your files' + (id === 'portal' ? ', games and saves' : '') + ' stay.' + (signed ? ' Synced settings change on your other devices too.' : ''), choices: [{ id: 'yes', label: 'Reset', primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) { if (x === 'yes') reset(id).then(function () { tell(d.title + ' was reset.'); }, function (e) { tell(e.message); }); });
        }); wipe.id = 'byog-os-lib-reset'; acts.appendChild(wipe);
        if (web(id)) {
          if (OS.webapps.canUpdate(id)) { var up = btn('Check for updates', null, function () {
            up.disabled = true;
            OS.webapps.checkUpdate(id).then(function (found) { return found ? OS.webapps.askUpdate(app, id, found).then(function (yes) { return yes ? d.title + ' was updated.' : 'Version ' + found.version + ' is available.'; }) : 'This is the newest version.'; }).then(tell, function (e) { tell(e.message); });
          }); up.id = 'byog-os-lib-update'; acts.appendChild(up); }
          var gone = btn('Uninstall', 'byog-os-btn byog-os-btn--danger', function () {
            OS.appKit.dialog(app, { title: 'Uninstall ' + d.title + '?', text: 'This also deletes what it saved inside itself. Files it saved in ' + OS.webapps.folder(id) + ' stay.', choices: [{ id: 'yes', label: 'Uninstall', danger: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) { if (x === 'yes') OS.webapps.remove(id).then(function () { go(null); find.focus(); }, function (e) { tell(e.message); }); });
          }); gone.id = 'byog-os-lib-remove'; acts.appendChild(gone);
        }
        if (net(id)) {
          var off = btn('Uninstall', 'byog-os-btn byog-os-btn--danger', function () {
            OS.appKit.dialog(app, { title: 'Uninstall ' + d.title + '?', text: 'Its list of what you opened lately goes too. Files you saved stay. If you are signed in, it also goes from your other devices.', choices: [{ id: 'yes', label: 'Uninstall', danger: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) { if (x === 'yes') shut(id).then(function () { return OS.online.remove(id); }).then(function () { go(id); }, function (e) { tell(e.message); }); });
          }); off.id = 'byog-os-lib-remove'; acts.appendChild(off);
        }
        function tell(text) { if (here !== id) return; paintPage(); var p = page.querySelector('#byog-os-lib-say'); p.textContent = text; var b = page.querySelector('#byog-os-lib-repair, #byog-os-lib-reset'); if (b) b.focus({ preventScroll: true }); }
        s.appendChild(h('p', 'byog-os-set-note', 'Repair checks the program and starts it fresh. Reset also puts its settings back to the start.')); s.appendChild(acts); s.appendChild(say);

        s = part('History');
        var hl = h('ul', 'byog-os-set-list'); history(id).slice(0, 12).forEach(function (x) { hl.appendChild(h('li', '', new Date(x.t).toLocaleString(OS.time.locale(), { dateStyle: 'medium', timeStyle: 'short', hour12: !P.get('clock24') }) + ' \u00b7 ' + x.what)); });
        s.appendChild(hl.children.length ? hl : h('p', 'byog-os-set-note', 'Nothing yet.'));
      }
      function go(id) {
        var from = here; here = id === '@market' || (id && (R.get(id) || offer(id))) ? id : null;
        shop.hidden = here !== '@market'; main.scrollTop = 0;
        if (!shop.hidden) {
          find.value = ''; tag = ''; page.hidden = chips.hidden = grid.hidden = true; shop.textContent = ''; paintNav();
          var t = h('h2', '', 'Made for Uiohjo'); t.tabIndex = -1; shop.appendChild(t);
          again = OS.webapps.market(shop, app, go); t.focus({ preventScroll: true }); return;
        }
        page.hidden = !here; grid.hidden = !!here; if (here) chips.hidden = true;
        if (here) { paintNav(); paintPage(); page.querySelector('h2').focus({ preventScroll: true }); } else { paintGrid(); var c = from && grid.querySelector('[data-app="' + from + '"] button'); if (c) c.focus(); }
      }
      // Redraws without losing the place or the keyboard focus.
      function redraw() {
        if (!app.open) return;
        if (here === '@market') { again(); paintNav(); return; }
        var a = document.activeElement, sel = root.contains(a) && (a.id ? '#' + a.id : ['data-grant', 'data-star', 'data-type', 'data-view', 'data-get-app'].map(function (k) { return a.getAttribute(k) && '[' + k + '="' + a.getAttribute(k) + '"]'; }).filter(Boolean)[0]), y = main.scrollTop, said = page.querySelector('#byog-os-lib-say');
        said = said && said.textContent;
        if (here && !R.get(here) && !offer(here)) here = null;
        if (here) paintPage(); else go(null);
        var line2 = page.querySelector('#byog-os-lib-say'); if (here && said && line2) line2.textContent = said;
        main.scrollTop = y;
        var f = sel && root.querySelector(sel); if (f) f.focus({ preventScroll: true });
      }
      var timer = null; function later() { clearTimeout(timer); timer = setTimeout(redraw, 30); }
      find.addEventListener('input', function () { main.scrollTop = 0; if (here) go(null); else paintGrid(); find.focus({ preventScroll: true }); });
      ['apps.favorites', 'apps.grants', 'mime.defaults', 'startup.apps', 'notify.apps', 'dock.pinned'].forEach(function (k) { P.watch(k, later); });
      OS.events.on('registry:change', later); OS.events.on('library:history', later);
      app.onOpen = function () { go(here); fill(); };
      app.onArg = function (arg) { go(typeof arg === 'string' ? arg : null); };
      go(null);
    }
  });
})();
