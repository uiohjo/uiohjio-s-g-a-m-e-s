/*
 * Uiohjo OS — App Library and app permissions (Milestone 8: H6, I1, I3-I6).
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
  var SHELVES = ['Games', 'Media', 'Work', 'Tools', 'System'];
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
    settings: { shelf: 'System', tags: ['settings'], description: 'Every setting of the desktop and its programs.' },
    library: { shelf: 'System', tags: ['programs', 'permissions'], description: 'All programs in one place: what they do, what they may use, and how to fix them.' },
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
  function caps(id) { var d = R.get(id); return d ? d.capabilities.concat(web(id) ? [] : 'notifications').filter(function (c, i, a) { return CAPS[c] && a.indexOf(c) === i; }) : []; }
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
    var id = win.appId || win.id, no = caps(id).filter(function (c) { return CAPS[c].deny && !web(id) && !(c === 'web' && id === 'calendar') && !(c === 'files' && id === 'browser') && !check(id, c); }), body = win.body;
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
    cover.appendChild(h('p', '', 'You turned this off in App Library. ' + t + ' needs it to work.'));
    var row = h('div', 'byog-os-set-row'); cover.appendChild(row);
    row.appendChild(btn('Allow', 'byog-os-btn', function () { no.forEach(function (c) { setGrant(id, c, true); }); win.frame.focus({ preventScroll: true }); }));
    row.appendChild(btn('Open App Library', null, function () { R.open('library', id); }));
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

  // ===================== The App Library window (I1, I3) =====================
  R.register({
    id: 'library', title: 'App Library', icon: OS.icons.library, w: 880, h: 620, minW: 320, group: 'system', desktop: false,
    keywords: 'apps programs permissions favorites install uninstall marketplace store catalog manage repair reset update get',
    build: function (app, api) {
      var root = h('div', 'byog-os-lib'), top = h('div', 'byog-os-lib-top'), find = h('input', 'byog-os-input'), chips = h('div', 'byog-os-lib-chips'), grid = h('div', 'byog-os-lib-grid'), page = h('div', 'byog-os-lib-page');
      var shelf = 'All', tag = '', here = null, shop = h('div', 'byog-os-lib-page byog-os-market'), again = null;
      app.body.appendChild(root);
      find.type = 'search'; find.id = 'byog-os-lib-find'; find.placeholder = 'Find a program'; find.setAttribute('aria-label', 'Find a program'); find.autocomplete = 'off';
      chips.setAttribute('role', 'group'); chips.setAttribute('aria-label', 'Show');
      var line = h('div', 'byog-os-lib-line'), get = btn('Get apps', 'byog-os-btn', function () { go('@market'); }); get.id = 'byog-os-lib-get';
      line.appendChild(find); line.appendChild(get); top.appendChild(line); top.appendChild(chips); [top, grid, page, shop].forEach(function (x) { root.appendChild(x); });
      function star(id) {
        var on = isFavorite(id), b = btn(on ? '\u2605' : '\u2606', 'byog-os-tool byog-os-lib-star', function () { setFavorite(id, !isFavorite(id)); });
        b.setAttribute('aria-pressed', String(on)); b.setAttribute('aria-label', 'Favorite: ' + R.get(id).title); b.title = on ? 'Remove from favorites' : 'Add to favorites'; b.setAttribute('data-star', id);
        return b;
      }
      function badges(list) { var p = h('p', 'byog-os-lib-badges'); list.forEach(function (b) { p.appendChild(h('span', 'is-' + b[0], b[1])); }); return p; }
      function paintGrid() {
        var q = find.value.trim().toLowerCase(), all = R.list(), used = SHELVES.filter(function (s) { return all.some(function (d) { return d.shelf === s; }); });
        chips.textContent = ''; grid.textContent = '';
        ['All', 'Favorites'].concat(used).forEach(function (s) {
          var c = btn(s, 'byog-os-tool', function () { shelf = s; tag = ''; paintGrid(); var n = chips.querySelector('[aria-pressed="true"]'); if (n) n.focus(); }); c.setAttribute('aria-pressed', String(!tag && shelf === s)); chips.appendChild(c);
        });
        if (tag) { var t = btn('#' + tag + ' \u00d7', 'byog-os-tool', function () { tag = ''; paintGrid(); find.focus(); }); t.setAttribute('aria-pressed', 'true'); t.setAttribute('aria-label', 'Stop showing only ' + tag); chips.appendChild(t); }
        var hits = all.filter(function (d) {
          if (tag ? d.tags.indexOf(tag) === -1 : shelf === 'Favorites' ? !isFavorite(d.id) : shelf !== 'All' && d.shelf !== shelf) return false;
          return q.split(/\s+/).every(function (w) { return (d.title + ' ' + d.keywords + ' ' + d.description + ' ' + d.tags.join(' ') + ' ' + d.shelf).toLowerCase().indexOf(w) !== -1; });
        }).sort(function (a, b) { return a.title.localeCompare(b.title); });
        hits.forEach(function (d) {
          var card = h('div', 'byog-os-lib-card'), b = btn('', 'byog-os-lib-open', function () { go(d.id); }), txt = h('span');
          card.setAttribute('data-app', d.id); b.appendChild(api.svg(d.icon)); txt.appendChild(h('strong', '', d.title)); txt.appendChild(h('span', '', d.description)); b.appendChild(txt);
          card.appendChild(b); card.appendChild(star(d.id)); grid.appendChild(card);
        });
        if (!hits.length) grid.appendChild(h('p', 'byog-os-set-note', shelf === 'Favorites' && !q && !tag ? 'No favorites yet. Choose the star next to a program.' : 'No program matches.'));
      }
      function part(title) { var s = h('section', 'byog-os-set-sec is-cat'); s.appendChild(h('h3', '', title)); page.appendChild(s); return s; }
      function paintPage() {
        var d = R.get(here), id = here;
        page.textContent = '';
        var head = h('div', 'byog-os-lib-head'), names = h('div'), back = btn('\u2190', 'byog-os-tool', function () { go(null); });
        back.setAttribute('aria-label', 'Back to all programs'); back.id = 'byog-os-lib-back';
        var h2 = h('h2', '', d.title); h2.tabIndex = -1;
        names.appendChild(h2); names.appendChild(h('p', 'byog-os-set-note', d.description));
        [back, api.svg(d.icon), names, star(id)].forEach(function (x) { head.appendChild(x); }); page.appendChild(head);
        var c = compat(id); page.appendChild(badges(c.badges));
        var tags = h('p', 'byog-os-lib-chips'); d.tags.forEach(function (t) { tags.appendChild(btn('#' + t, 'byog-os-tool', function () { tag = t; find.value = ''; go(null); })); }); page.appendChild(tags);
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
        var dl = h('dl', 'byog-os-about-list byog-os-care-list'); [['Version', d.version || 'Unknown'], ['Comes from', builtIn(id) ? 'Uiohjo OS' : web(id) ? OS.webapps.from(id).replace(/^the m/, 'M') : 'Added by you'], ['Kind', d.shelf]].forEach(function (x) { dl.appendChild(h('dt', '', x[0])); dl.appendChild(h('dd', '', x[1])); }); s.appendChild(dl);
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
        function tell(text) { if (here !== id) return; paintPage(); var p = page.querySelector('#byog-os-lib-say'); p.textContent = text; var b = page.querySelector('#byog-os-lib-repair, #byog-os-lib-reset'); if (b) b.focus({ preventScroll: true }); }
        s.appendChild(h('p', 'byog-os-set-note', 'Repair checks the program and starts it fresh. Reset also puts its settings back to the start.')); s.appendChild(acts); s.appendChild(say);

        s = part('History');
        var hl = h('ul', 'byog-os-set-list'); history(id).slice(0, 12).forEach(function (x) { hl.appendChild(h('li', '', new Date(x.t).toLocaleString(OS.time.locale(), { dateStyle: 'medium', timeStyle: 'short', hour12: !P.get('clock24') }) + ' \u00b7 ' + x.what)); });
        s.appendChild(hl.children.length ? hl : h('p', 'byog-os-set-note', 'Nothing yet.'));
      }
      function go(id) {
        var from = here; here = id === '@market' || (id && R.get(id)) ? id : null;
        shop.hidden = here !== '@market';
        if (!shop.hidden) {
          page.hidden = top.hidden = grid.hidden = true; root.scrollTop = 0; shop.textContent = '';
          var bar = h('div', 'byog-os-lib-head'), b = btn('\u2190', 'byog-os-tool', function () { go(null); }), t = h('h2', '', 'Get apps'), wrap = h('div'); b.id = 'byog-os-market-back'; b.setAttribute('aria-label', 'Back to all programs'); t.tabIndex = -1; wrap.appendChild(t); bar.appendChild(b); bar.appendChild(wrap); shop.appendChild(bar);
          again = OS.webapps.market(shop, app, go); t.focus({ preventScroll: true }); return;
        }
        root.classList.toggle('is-page', !!here); page.hidden = !here; top.hidden = grid.hidden = !!here; root.scrollTop = 0;
        if (here) { paintPage(); page.querySelector('h2').focus({ preventScroll: true }); } else { paintGrid(); if (from === '@market') get.focus(); var c = from && grid.querySelector('[data-app="' + from + '"] button'); if (c) c.focus(); }
      }
      // Redraws without losing the place or the keyboard focus.
      function redraw() {
        if (!app.open) return;
        if (here === '@market') { again(); return; }
        var a = document.activeElement, sel = root.contains(a) && (a.id ? '#' + a.id : ['data-grant', 'data-star', 'data-type'].map(function (k) { return a.getAttribute(k) && '[' + k + '="' + a.getAttribute(k) + '"]'; }).filter(Boolean)[0]), y = root.scrollTop, said = page.querySelector('#byog-os-lib-say');
        said = said && said.textContent;
        if (here && !R.get(here)) here = null;
        if (here) paintPage(); else go(null);
        if (here && said) page.querySelector('#byog-os-lib-say').textContent = said;
        root.scrollTop = y;
        var f = sel && root.querySelector(sel); if (f) f.focus({ preventScroll: true });
      }
      var timer = null; function later() { clearTimeout(timer); timer = setTimeout(redraw, 30); }
      find.addEventListener('input', paintGrid);
      ['apps.favorites', 'apps.grants', 'mime.defaults', 'startup.apps', 'notify.apps', 'dock.pinned'].forEach(function (k) { P.watch(k, later); });
      OS.events.on('registry:change', later); OS.events.on('library:history', later);
      app.onOpen = function () { go(here); };
      app.onArg = function (arg) { go(typeof arg === 'string' ? arg : null); };
      go(null);
    }
  });
})();
