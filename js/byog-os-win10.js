/* Windows 10-style look for the desktop (additive). Adds a taskbar search box, a date line under
   the clock, and a Start menu rail + tiles. It only adds elements and moves existing ones into
   wrappers, so every existing button keeps its own behaviour. No features are removed. */
(function () {
  'use strict';
  var SET_KEY = 'byog-os-settings';
  function settings() { try { return JSON.parse(localStorage.getItem(SET_KEY) || '{}') || {}; } catch (e) { return {}; } }

  // Default look: blue accent, unless the user picked a colour theme in Settings.
  function paintTheme() {
    var OS = window.BYOG_OS_KERNEL;
    var t = OS && OS.prefs ? OS.prefs.exportSynced().theme : settings().theme;
    document.body.classList.toggle('byog-os-w10-blue', !t);
  }

  function start() {
    var dock = document.getElementById('byog-os-dock');
    var startEl = document.getElementById('byog-os-start');
    var startBtn = document.getElementById('byog-os-start-btn');
    if (!dock || !startEl || !startBtn || dock.getAttribute('data-w10')) return;
    dock.setAttribute('data-w10', '1');
    document.body.classList.add('byog-os-w10');
    paintTheme();

    // Taskbar search box: opens the Start menu with its search focused.
    var search = document.createElement('button');
    search.type = 'button';
    search.id = 'byog-os-w10-search';
    search.className = 'byog-os-w10-search';
    search.setAttribute('aria-label', 'Type here to search');
    var glass = startEl.querySelector('.byog-os-start-search .byog-os-svg');
    if (glass) search.appendChild(glass.cloneNode(true));
    var st = document.createElement('span');
    st.textContent = 'Type here to search';
    search.appendChild(st);
    startBtn.parentNode.insertBefore(search, startBtn.nextSibling);
    search.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    search.addEventListener('click', function () {
      var OS = window.BYOG_OS_KERNEL;
      if (OS && OS.search && typeof OS.search.open === 'function') {
        OS.search.open();
        return;
      }
      if (startEl.hidden) startBtn.click();
      var inp = document.getElementById('byog-os-start-search');
      if (inp) setTimeout(function () { inp.focus({ preventScroll: true }); }, 0);
    });

    // Tray order: account, sound, clock, notifications at the far right edge.
    var bell = document.getElementById('byog-os-bell');
    if (bell) dock.appendChild(bell);

    // Date under the time.
    var clockBtn = document.getElementById('byog-os-clock-btn');
    var clock = clockBtn && clockBtn.querySelector('.byog-os-clock');
    if (clock) {
      var date = document.createElement('span');
      date.className = 'byog-os-w10-date';
      clockBtn.appendChild(date);
      var upd = function () { var d = new Date(); date.textContent = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear(); };
      upd(); setInterval(upd, 30000);
    }

    // Focused app: lighter highlight on its taskbar icon.
    var apps = dock.querySelector('.byog-os-dock-apps');
    function paintFocus() {
      Array.prototype.forEach.call(dock.querySelectorAll('.byog-os-dock-app'), function (b) {
        var w = document.getElementById('byog-os-win-' + b.id.replace('byog-os-dock-', ''));
        b.classList.toggle('is-focused', !!(w && !w.hidden && w.classList.contains('is-focused') && b.classList.contains('is-running') && !b.classList.contains('is-min')));
      });
    }
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.events) {
      OS.events.on('window:focus', paintFocus);
      OS.events.on('window:open', paintFocus);
      OS.events.on('window:close', paintFocus);
      OS.events.on('window:minimize', paintFocus);
    } else if (window.MutationObserver) {
      var mo = new MutationObserver(paintFocus);
      Array.prototype.forEach.call(document.querySelectorAll('.byog-os-win'), function (w) { mo.observe(w, { attributes: true, attributeFilter: ['class', 'hidden'] }); });
      if (apps) mo.observe(apps, { attributes: true, subtree: true, attributeFilter: ['class'] });
    }
    paintFocus();

    // When Milestone 6 native Launcher (OS.launcher) is active, it owns #byog-os-start directly.
    if (window.BYOG_OS_KERNEL && window.BYOG_OS_KERNEL.launcher) {
      if (window.BYOG_OS_KERNEL.prefs) window.BYOG_OS_KERNEL.prefs.watch('theme', paintTheme);
      return;
    }
    // Start menu: left rail (user, settings, power), middle app list, right tiles.
    var list = document.createElement('div');
    list.className = 'byog-os-w10-list';
    while (startEl.firstChild) list.appendChild(startEl.firstChild);
    var user = list.querySelector('.byog-os-start-user');

    var items = Array.prototype.slice.call(list.querySelectorAll('.byog-os-start-item'));
    var settingsItem = list.querySelector('[data-app="settings"]') || items.filter(function (it) { return /^Settings$/.test(it.textContent.trim()); })[0] || null;
    var powerItem = list.querySelector('[data-start-action="restart"]') || items.filter(function (it) { return /^Restart$/.test(it.textContent.trim()); })[0] || null;
    var accountItem = list.querySelector('[data-start-action="account"]') || items.filter(function (it) { return /^Account$/.test(it.textContent.trim()); })[0] || null;

    // App list: programs from Unified App Registry (data-app) sorted A-Z; utility actions follow under "More".
    (function () {
      var appsL = items.filter(function (it) { return it.hasAttribute('data-app'); });
      var rest = items.filter(function (it) { return !it.hasAttribute('data-app'); });
      Array.prototype.forEach.call(list.querySelectorAll('.byog-os-start-head'), function (hd) { hd.classList.add('byog-os-w10-oldhead'); });
      appsL.sort(function (a, b) { return a.textContent.trim().localeCompare(b.textContent.trim()); });
      var anchor = list.querySelector('.byog-os-start-empty'), last = '';
      appsL.forEach(function (it) {
        var L = it.textContent.trim().charAt(0).toUpperCase();
        if (L !== last) { var hd = document.createElement('p'); hd.className = 'byog-os-start-head byog-os-w10-letter'; hd.textContent = L; list.insertBefore(hd, anchor); last = L; }
        list.insertBefore(it, anchor);
      });
      var more = document.createElement('p'); more.className = 'byog-os-start-head byog-os-w10-letter'; more.textContent = 'More'; list.insertBefore(more, anchor);
      rest.forEach(function (it) { list.insertBefore(it, anchor); });
    })();

    var rail = document.createElement('div');
    rail.className = 'byog-os-w10-rail';
    function railBtn(label, iconFrom, target, cls) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'byog-os-w10-railbtn' + (cls ? ' ' + cls : '');
      b.title = label;
      b.setAttribute('aria-label', label);
      var ic = iconFrom && iconFrom.querySelector('.byog-os-svg, .byog-os-avatar');
      if (ic) b.appendChild(ic.cloneNode(true));
      b.addEventListener('click', function () { if (target) target.click(); });
      return b;
    }
    var userBtn = railBtn('Account', null, accountItem, 'byog-os-w10-railuser');
    // The user avatar is painted each time the Start menu opens, so mirror it then.
    function mirrorUser() {
      var av = user && user.querySelector('.byog-os-avatar');
      if (!av) return;
      var cur = userBtn.firstChild;
      if (cur && cur.getAttribute('data-sig') === av.innerHTML + av.textContent) return;
      var c = av.cloneNode(true);
      c.setAttribute('data-sig', av.innerHTML + av.textContent);
      userBtn.textContent = '';
      userBtn.appendChild(c);
    }
    mirrorUser();
    if (user && window.MutationObserver) new MutationObserver(mirrorUser).observe(user, { childList: true, subtree: true });
    startBtn.addEventListener('click', function () { setTimeout(mirrorUser, 0); });
    // Close button at the top of the rail, so the menu can always be dismissed (also on phones,
    // where the menu fills the screen).
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button'; closeBtn.className = 'byog-os-w10-railbtn byog-os-w10-close';
    closeBtn.title = 'Close Start'; closeBtn.setAttribute('aria-label', 'Close Start');
    closeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>';
    closeBtn.addEventListener('click', function () { if (!startEl.hidden) startBtn.click(); });
    rail.appendChild(closeBtn);
    rail.appendChild(userBtn);
    var spacer = document.createElement('div'); spacer.className = 'byog-os-w10-railspace'; rail.appendChild(spacer);
    if (settingsItem) rail.appendChild(railBtn('Settings', settingsItem, settingsItem));
    if (powerItem) {
      // Power button opens a small flyout (Lock, Restart, Classic site), each running the existing Start item.
      var pBtn = railBtn('Power', powerItem, null, 'byog-os-w10-power');
      pBtn.setAttribute('aria-haspopup', 'true'); pBtn.setAttribute('aria-expanded', 'false');
      var pFly = document.createElement('div');
      pFly.className = 'byog-os-w10-powerfly'; pFly.hidden = true; pFly.setAttribute('role', 'menu');
      [['signin', 'Lock'], ['restart', 'Restart'], ['classic', 'Classic site (no desktop)']].forEach(function (p) {
        var src = list.querySelector('[data-start-action="' + p[0] + '"]'); if (!src) return;
        var b = document.createElement('button'); b.type = 'button'; b.className = 'byog-os-w10-powerit'; b.setAttribute('role', 'menuitem');
        var ic = src.querySelector('.byog-os-svg'); if (ic) b.appendChild(ic.cloneNode(true));
        var sp = document.createElement('span'); sp.textContent = p[1]; b.appendChild(sp);
        b.addEventListener('click', function () { pFly.hidden = true; src.click(); });
        pFly.appendChild(b);
      });
      pBtn.addEventListener('click', function (e) { e.stopPropagation(); pFly.hidden = !pFly.hidden; pBtn.setAttribute('aria-expanded', String(!pFly.hidden)); if (!pFly.hidden) { var f = pFly.querySelector('button'); if (f) f.focus(); } });
      startEl.addEventListener('pointerdown', function (e) { if (!pFly.hidden && !pFly.contains(e.target) && !pBtn.contains(e.target)) pFly.hidden = true; });
      startBtn.addEventListener('click', function () { pFly.hidden = true; });
      rail.appendChild(pBtn);
      startEl.appendChild(pFly);
    }

    var tiles = document.createElement('div');
    tiles.className = 'byog-os-w10-tiles';
    var th = document.createElement('p');
    th.className = 'byog-os-w10-tiles-head';
    th.textContent = 'Programs';
    tiles.appendChild(th);
    var grid = document.createElement('div');
    grid.className = 'byog-os-w10-tiles-grid';
    tiles.appendChild(grid);
    var tileOf = [];
    items.forEach(function (it, i) {
      if (!it.hasAttribute('data-app')) return;
      var t = document.createElement('button');
      t.type = 'button';
      t.className = 'byog-os-w10-tile byog-os-w10-tile--' + (i % 4);
      if (/^(Game Portal|Music Mode)$/.test(it.textContent.trim())) t.className += ' byog-os-w10-tile--wide';
      t.tabIndex = -1;
      var ic = it.querySelector('.byog-os-svg');
      if (ic) t.appendChild(ic.cloneNode(true));
      var lab = document.createElement('span');
      lab.textContent = it.textContent.trim();
      t.appendChild(lab);
      t.addEventListener('click', function () { it.click(); });
      grid.appendChild(t);
      tileOf.push([t, it]);
    });
    function paintTiles() {
      var any = false;
      tileOf.forEach(function (p) { p[0].hidden = p[1].hidden; if (!p[1].hidden) any = true; });
      th.hidden = !any;
    }
    var inp = document.getElementById('byog-os-start-search');
    if (inp) inp.addEventListener('input', function () { setTimeout(paintTiles, 0); });
    if (window.MutationObserver) new MutationObserver(paintTiles).observe(list, { attributes: true, subtree: true, attributeFilter: ['hidden'] });

    startEl.appendChild(rail);
    startEl.appendChild(list);
    startEl.appendChild(tiles);
    startEl.classList.add('byog-os-w10-start');

    // Keep the default-blue class in step with OS.prefs changes (no polling).
    if (OS && OS.prefs) {
      OS.prefs.watch('theme', paintTheme);
    } else {
      window.addEventListener('storage', paintTheme);
    }
  }

  function wait() {
    if (document.getElementById('byog-os-start')) start();
    else setTimeout(wait, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wait); else wait();
})();


/* ===== Round 2: colour icons, lock screen, File Explorer-style Files, Settings home,
   Action Center quick actions. Additive: it decorates the existing elements and clicks the
   existing buttons, so all the original logic keeps running. ===== */
(function () {
  'use strict';
  var W = window.__byogW10 = window.__byogW10 || {};
  function A() { return window.__byogOSDesk || null; }
  function mk(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }

  // ---------- colour icons: tag each glyph with the program it belongs to; CSS paints the icon ----------
  var iconMap = {};
  function learn() {
    Array.prototype.forEach.call(document.querySelectorAll('.byog-os-icon[data-app]:not(.byog-os-shortcut) > .byog-os-svg > svg'), function (s) {
      var id = s.parentNode.parentNode.getAttribute('data-app');
      if (id && !iconMap[s.innerHTML]) iconMap[s.innerHTML] = id;
    });
  }
  function tagIcons() {
    learn();
    Array.prototype.forEach.call(document.querySelectorAll('.byog-os-svg:not([data-w10i]) > svg:first-child'), function (s) {
      var id = iconMap[s.innerHTML];
      if (id) s.parentNode.setAttribute('data-w10i', id);
    });
  }

  // ---------- Files: File Explorer layout ----------
  function fileKind(it) {
    if (it.querySelector('img')) return 'image';
    var name = (it.querySelector('.byog-os-fname') || it).textContent.trim().toLowerCase();
    if ((it.title || '').indexOf('\u00b7') === -1) return 'folder';
    if (/\.html?$/.test(name)) return 'game';
    if (/\.(txt|md|json|css|js|csv|log|xml)$/.test(name)) return 'text';
    return 'file';
  }
  var KIND_LABEL = { folder: 'File folder', game: 'HTML game', text: 'Text document', image: 'Image', file: 'File' };
  function enhanceFiles(root) {
    if (root.getAttribute('data-w10')) return;
    root.setAttribute('data-w10', '1');
    root.classList.add('byog-w10-files');
    var tb = root.querySelector('.byog-os-toolbar'), side = root.querySelector('.byog-os-files-side'), grid = root.querySelector('.byog-os-files-grid');
    if (!tb || !side || !grid) return;
    var tools = Array.prototype.slice.call(tb.querySelectorAll('.byog-os-tool'));
    function tool(re) { for (var i = 0; i < tools.length; i++) if (re.test(tools[i].textContent.trim())) return tools[i]; return null; }
    // ribbon tabs (Home, Share, View) wired cleanly to real Files actions
    var tabs = mk('div', 'byog-w10-ribbon-tabs'); tabs.setAttribute('role', 'tablist');
    var fileTab = mk('span', 'byog-w10-ribbon-file', 'File'); tabs.appendChild(fileTab);
    var shareRow = mk('div', 'byog-w10-ribbon byog-w10-ribbon--share'), viewRow = mk('div', 'byog-w10-ribbon byog-w10-ribbon--view');
    tb.classList.add('byog-w10-ribbon', 'byog-w10-ribbon--home');
    ['Home', 'Share', 'View'].forEach(function (t) {
      var b = mk('button', 'byog-w10-tab', t); b.type = 'button'; b.setAttribute('role', 'tab'); b.setAttribute('data-tab', t.toLowerCase());
      b.addEventListener('click', function () { setTab(t.toLowerCase()); });
      tabs.appendChild(b);
    });
    function setTab(t) {
      root.setAttribute('data-w10tab', t);
      Array.prototype.forEach.call(tabs.querySelectorAll('.byog-w10-tab'), function (b) { b.setAttribute('aria-selected', String(b.getAttribute('data-tab') === t)); });
    }
    function proxy(row, label, target, title) {
      var b = mk('button', 'byog-os-tool byog-w10-proxy', label); b.type = 'button'; if (title) b.title = title;
      b.addEventListener('click', function () { if (target && !target.disabled) target.click(); });
      row.appendChild(b);
      return b;
    }
    var dl = tool(/^Download$/), imp = tool(/^Import$/);
    var pDl = proxy(shareRow, 'Download', dl, 'Save a copy of the selected file to this device');
    proxy(shareRow, 'Import', imp, 'Bring files from this device into Files');
    if (dl && window.MutationObserver) new MutationObserver(function () { pDl.disabled = dl.disabled; }).observe(dl, { attributes: true, attributeFilter: ['disabled'] });
    if (dl) pDl.disabled = dl.disabled;

    // View tab proxies directly to the real Files Grid / List view API
    var bGridProxy = mk('button', 'byog-os-tool', 'Grid view'); bGridProxy.type = 'button'; bGridProxy.setAttribute('data-view', 'grid');
    var bListProxy = mk('button', 'byog-os-tool', 'List / Details'); bListProxy.type = 'button'; bListProxy.setAttribute('data-view', 'list');
    function syncViewButtons() {
      var v = root._filesApi ? root._filesApi.getView() : 'grid';
      bGridProxy.setAttribute('aria-pressed', String(v === 'grid'));
      bListProxy.setAttribute('aria-pressed', String(v === 'list'));
    }
    bGridProxy.addEventListener('click', function () { if (root._filesApi) root._filesApi.setView('grid'); syncViewButtons(); });
    bListProxy.addEventListener('click', function () { if (root._filesApi) root._filesApi.setView('list'); syncViewButtons(); });
    viewRow.appendChild(bGridProxy); viewRow.appendChild(bListProxy);

    root.insertBefore(tabs, tb);
    root.insertBefore(shareRow, tb.nextSibling);
    root.insertBefore(viewRow, shareRow.nextSibling);

    // Navigation pane mapped to the real Places (no fake Downloads alias; Desktop -> /Desktop)
    var nav = mk('div', 'byog-w10-fnav');
    function place(p) { return side.querySelector('.byog-os-place[data-path="' + p + '"]'); }
    var Ops = window.__byogOSFilesOps;
    [['head', 'Quick access', '/', 'star'], ['', 'Home', '/', 'pc'], ['', 'Desktop', '/Desktop', 'desktop'], ['', 'Documents', '/Documents', 'docs'], ['', 'Pictures', '/Pictures', 'pics'], ['', 'Games', '/Games', 'games']].forEach(function (n) {
      var b = mk('button', 'byog-w10-fnav-item' + (n[0] ? ' is-head' : ''), n[1]); b.type = 'button';
      b.setAttribute('data-w10nav', n[3]); b.setAttribute('data-path', n[2]); b.setAttribute('data-byog-drop-dir', n[2]);
      b.addEventListener('click', function () { var o = place(n[2]); if (o) o.click(); });
      if (Ops) {
        Ops.dnd.bindDropTarget(b, n[2], {
          stopPropagation: true,
          onSuccess: function () { /* Files watches FS and updates automatically */ },
          onError: function (err) { if (window.__byogOSDesk) window.__byogOSDesk.notify('Could not transfer', err && err.message || String(err), window.__byogOSDesk.ICON.files); }
        });
      }
      nav.appendChild(b);
    });
    side.insertBefore(nav, side.firstChild);

    function paintNav() {
      var cur = side.querySelector('.byog-os-place.is-current'), cp = cur ? cur.getAttribute('data-path') : null;
      Array.prototype.forEach.call(nav.children, function (b) {
        b.classList.toggle('is-current', !b.classList.contains('is-head') && b.getAttribute('data-path') === cp);
      });
    }
    function paintItems() {
      Array.prototype.forEach.call(grid.querySelectorAll('.byog-os-fitem'), function (it) {
        var k = fileKind(it);
        it.setAttribute('data-w10kind', k);
        var g = it.querySelector('.byog-os-svg'); if (g && k !== 'image') g.setAttribute('data-w10i', 'f-' + k);
      });
      syncViewButtons();
    }
    var busy = false;
    function paintAll() { if (busy) return; busy = true; try { paintNav(); paintItems(); } finally { busy = false; } }
    if (window.MutationObserver) {
      new MutationObserver(paintAll).observe(grid, { childList: true });
      new MutationObserver(paintNav).observe(side, { attributes: true, subtree: true, attributeFilter: ['class'] });
    }
    setTab('home'); paintAll();
  }

  // ---------- Settings: home grid of categories, each with a left nav and a back arrow ----------
  var CATS = [
    { id: 'system', t: 'System', d: 'Sound, notifications, desktop, shortcuts', secs: ['Sound', 'Notifications', 'Focus modes', 'Desktop', 'Keyboard shortcuts'] },
    { id: 'personalization', t: 'Personalization', d: 'Theme, colours, background', secs: ['Appearance'] },
    { id: 'accessibility', t: 'Accessibility', d: 'High contrast, scaling, motion, pointer', secs: ['Accessibility'] },
    { id: 'accounts', t: 'Accounts', d: 'Your account, back up settings', secs: ['Your account', 'Back up desktop settings'] },
    { id: 'time', t: 'Time & language', d: 'Clock, date format', secs: ['Clock'] },
    { id: 'storage', t: 'Storage', d: 'Space used, sync, reset Files', secs: ['Storage'] },
    { id: 'about', t: 'About', d: 'Version and credits', secs: [] }
  ];
  var pendingCat = null;
  W.settingsCat = function (c) { pendingCat = c; var r = document.querySelector('.byog-w10-set'); if (r && r._w10go) { r._w10go(c); pendingCat = null; } };
  // Open Settings at one section by its heading (used by search results).
  var pendingSec = null;
  W.settingsSection = function (name) {
    var r = document.querySelector('.byog-w10-set');
    if (r && r._w10sec) r._w10sec(name); else pendingSec = name;
  };
  function enhanceSettings(root) {
    if (root.getAttribute('data-w10')) return;
    root.setAttribute('data-w10', '1');
    root.classList.add('byog-w10-set', 'is-home');
    // An account section (opens the existing account panel).
    var acc = mk('section', 'byog-os-set-sec'); acc.appendChild(mk('h3', '', 'Your account'));
    acc.appendChild(mk('p', 'byog-os-set-note', 'Sign in, sign out or manage your Uiohjo\u2019s Games account. Signed-in accounts keep desktop settings and files in sync across devices.'));
    var ab = mk('button', 'byog-os-tool', 'Open account'); ab.type = 'button';
    ab.addEventListener('click', function () { var c = document.getElementById('byog-os-account-chip'); if (c) c.click(); });
    acc.appendChild(ab);
    root.appendChild(acc);
    var secs = Array.prototype.slice.call(root.querySelectorAll(':scope > .byog-os-set-sec'));
    function catOf(sec) { var h = sec.querySelector('h3'), t = h ? h.textContent.trim() : ''; for (var i = 0; i < CATS.length; i++) if (CATS[i].secs.indexOf(t) !== -1) return CATS[i].id; return 'system'; }
    secs.forEach(function (s) { s.setAttribute('data-w10cat', catOf(s)); });
    var top = mk('div', 'byog-w10-sethead');
    var back = mk('button', 'byog-w10-setback', '\u2190'); back.type = 'button'; back.setAttribute('aria-label', 'Back to Settings home');
    var title = mk('h2', 'byog-w10-settitle', 'Settings');
    top.appendChild(back); top.appendChild(title);
    var home = mk('div', 'byog-w10-sethome');
    var nav = mk('nav', 'byog-w10-setnav'); nav.setAttribute('aria-label', 'Settings categories');
    var hb = mk('button', 'byog-w10-setnav-item is-home', 'Home'); hb.type = 'button'; hb.addEventListener('click', function () { go(null); }); nav.appendChild(hb);
    CATS.forEach(function (c) {
      var t = mk('button', 'byog-w10-settile'); t.type = 'button'; t.setAttribute('data-w10cat', c.id);
      t.appendChild(mk('span', 'byog-w10-settile-ic'));
      var tx = mk('span', 'byog-w10-settile-tx'); tx.appendChild(mk('strong', '', c.t)); tx.appendChild(mk('span', '', c.d)); t.appendChild(tx);
      t.addEventListener('click', function () { go(c.id); });
      home.appendChild(t);
      var n = mk('button', 'byog-w10-setnav-item', c.t); n.type = 'button'; n.setAttribute('data-w10cat', c.id);
      n.addEventListener('click', function () { go(c.id); });
      nav.appendChild(n);
    });
    root.insertBefore(nav, root.firstChild);
    root.insertBefore(home, root.firstChild);
    root.insertBefore(top, root.firstChild);
    function go(id) {
      if (id === 'about') { var a = A(); if (a) a.open('about'); return; }
      root.classList.toggle('is-home', !id);
      title.textContent = id ? CATS.filter(function (c) { return c.id === id; })[0].t : 'Settings';
      secs.forEach(function (s) { s.classList.toggle('is-cat', s.getAttribute('data-w10cat') === id); });
      Array.prototype.forEach.call(nav.querySelectorAll('[data-w10cat]'), function (n) { n.classList.toggle('is-current', n.getAttribute('data-w10cat') === id); });
      var sc = root.closest('.byog-os-winbody'); if (sc) sc.scrollTop = 0;
    }
    root._w10go = go;
    root._w10sec = function (name) {
      var s = secs.filter(function (x) { var h = x.querySelector('h3'); return h && h.textContent.trim() === name; })[0];
      if (!s) { go(null); return; }
      go(s.getAttribute('data-w10cat'));
      s.scrollIntoView({ block: 'start' });
      var h = s.querySelector('h3'); h.tabIndex = -1; h.focus({ preventScroll: true });
    };
    back.addEventListener('click', function () { go(null); });
    go(null);
    if (pendingCat) { go(pendingCat); pendingCat = null; }
    if (pendingSec) { root._w10sec(pendingSec); pendingSec = null; }
  }

  // ---------- Action Center quick actions ----------
  function enhanceNotes(el) {
    if (el.getAttribute('data-w10')) return;
    el.setAttribute('data-w10', '1');
    var qa = mk('div', 'byog-w10-qa'); qa.setAttribute('role', 'group'); qa.setAttribute('aria-label', 'Quick actions');
    function nightOn() { return document.documentElement.classList.contains('byog-w10-night'); }
    var acts = [
      { id: 'dnd', t: 'Focus assist', on: function () { var c = document.getElementById('byog-os-dnd'); return !!(c && c.checked); }, fn: function () { var c = document.getElementById('byog-os-dnd'); if (c) c.click(); } },
      { id: 'sound', t: 'Sound effects', on: function () { var a = A(); return !!(a && a.sfxOn()); }, fn: function () { var a = A(); if (a) a.setSfx(!a.sfxOn()); } },
      { id: 'dark', t: 'Dark mode', on: function () { return !document.documentElement.classList.contains('byog-light'); }, fn: function () { var a = A(); if (a && a.setSiteLight) a.setSiteLight(!a.siteLight()); } },
      { id: 'night', t: 'Night light', on: nightOn, fn: function () { var v = !nightOn(); document.documentElement.classList.toggle('byog-w10-night', v); lsSet('byog-w10-night', v ? '1' : null); } },
      { id: 'settings', t: 'All settings', fn: function () { var a = A(); if (a) a.open('settings'); } }
    ];
    var btns = acts.map(function (q) {
      var b = mk('button', 'byog-w10-qa-tile'); b.type = 'button'; b.setAttribute('data-qa', q.id);
      b.appendChild(mk('span', 'byog-w10-qa-ic')); b.appendChild(mk('span', 'byog-w10-qa-tx', q.t));
      b.addEventListener('click', function () { q.fn(); setTimeout(paint, 50); });
      qa.appendChild(b);
      return [b, q];
    });
    function paint() { btns.forEach(function (p) { if (p[1].on) p[0].setAttribute('aria-pressed', String(p[1].on())); }); }
    el.appendChild(qa);
    if (window.MutationObserver) new MutationObserver(paint).observe(el, { attributes: true, attributeFilter: ['hidden'] });
    paint();
  }
  if (lsGet('byog-w10-night') === '1') document.documentElement.classList.add('byog-w10-night');

  // ---------- Lock screen in front of the sign-in screen ----------
  var lockEl = null, lockTimer = null, lockUntil = 0, lockSeen = false;
  function lockTick() {
    if (!lockEl) return;
    var d = new Date();
    lockEl.querySelector('.byog-w10-lock-time').textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }).replace(/\s?[AP]M$/i, '');
    lockEl.querySelector('.byog-w10-lock-date').textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function showLock() {
    if (!lockEl) {
      lockEl = mk('div', 'byog-w10-lock'); lockEl.id = 'byog-os-w10-lock';
      lockEl.setAttribute('role', 'button'); lockEl.setAttribute('aria-label', 'Lock screen. Press any key or click to sign in.'); lockEl.tabIndex = 0;
      var info = mk('div', 'byog-w10-lock-info');
      info.appendChild(mk('div', 'byog-w10-lock-time')); info.appendChild(mk('div', 'byog-w10-lock-date'));
      lockEl.appendChild(info);
      lockEl.appendChild(mk('div', 'byog-w10-lock-hint', 'Click, tap, swipe up or press a key'));
      var y0 = null;
      lockEl.addEventListener('pointerdown', function (e) { y0 = e.clientY; });
      lockEl.addEventListener('pointermove', function (e) { if (y0 != null && e.clientY < y0) lockEl.style.transform = 'translateY(' + (e.clientY - y0) + 'px)'; });
      lockEl.addEventListener('pointerup', function () { y0 = null; hideLock(); });
      lockEl.addEventListener('pointercancel', function () { y0 = null; hideLock(); });
      lockEl.addEventListener('wheel', function () { hideLock(); }, { passive: true });
      document.body.appendChild(lockEl);
    }
    lockEl.style.transform = '';
    lockEl.classList.remove('is-up');
    lockEl.hidden = false;
    lockTick(); clearInterval(lockTimer); lockTimer = setInterval(lockTick, 10000);
    setTimeout(function () { if (lockEl && !lockEl.hidden) lockEl.focus({ preventScroll: true }); }, 30);
  }
  function hideLock() {
    if (!lockEl || lockEl.hidden || lockEl.classList.contains('is-up')) return;
    lockUntil = Date.now() + 350;
    lockEl.style.transform = '';
    lockEl.classList.add('is-up');
    clearInterval(lockTimer);
    setTimeout(function () {
      lockEl.hidden = true;
      var f = document.querySelector('#byog-os-login .byog-os-login-slot input, #byog-os-continue');
      if (f) f.focus({ preventScroll: true });
    }, 420);
  }
  W.hideLock = hideLock;
  function lockKeys(e) {
    if (lockEl && !lockEl.hidden && !lockEl.classList.contains('is-up')) { e.preventDefault(); e.stopPropagation(); if (e.type === 'keydown') hideLock(); }
    else if (Date.now() < lockUntil) { e.preventDefault(); e.stopPropagation(); }
  }
  window.addEventListener('keydown', lockKeys, true);
  window.addEventListener('keyup', lockKeys, true);
  function paintLogin(login) {
    var card = login.querySelector('.byog-os-login-card'); if (!card) return;
    var av = card.querySelector('.byog-w10-login-av');
    if (!av) {
      av = mk('div', 'byog-w10-login-av'); var nm = mk('div', 'byog-w10-login-name');
      card.insertBefore(nm, card.firstChild); card.insertBefore(av, card.firstChild);
    }
    var who = card.querySelector('.byog-os-login-who strong');
    var name = who ? who.textContent.replace(/^Welcome back,\s*/, '') : 'Guest';
    var nmEl = card.querySelector('.byog-w10-login-name');
    if (nmEl.textContent !== name) nmEl.textContent = name;
    var letter = who ? name.charAt(0).toUpperCase() : '';
    if (av.textContent !== letter) av.textContent = letter;
    av.classList.toggle('is-guest', !who);
  }
  function watchLogin() {
    var login = document.getElementById('byog-os-login');
    if (!login) return;
    var vis = !login.hidden;
    if (vis && !lockSeen) showLock();
    lockSeen = vis;
    if (!vis && lockEl && !lockEl.hidden) { lockEl.hidden = true; clearInterval(lockTimer); }
    if (vis) paintLogin(login);
  }

  // ---------- desktop icon size (View menu) ----------
  function paintIconSize() {
    var OS = window.BYOG_OS_KERNEL;
    var a = A(), v = (OS && OS.prefs) ? OS.prefs.get('iconSize', 'm') : (a ? a.get('iconSize', 'm') : 'm');
    document.body.classList.toggle('byog-w10-ic-l', v === 'l');
    document.body.classList.toggle('byog-w10-ic-s', v === 's');
  }
  var watched = false;

  // ---------- one observer drives everything ----------
  var queued = false;
  function scan() {
    queued = false;
    watchLogin();
    if (!document.body.classList.contains('byog-os')) return;
    tagIcons();
    var f = document.querySelector('.byog-os-files:not([data-w10])'); if (f) enhanceFiles(f);
    var s = document.querySelector('.byog-os-settings:not([data-w10])'); if (s) enhanceSettings(s);
    var n = document.getElementById('byog-os-notes'); if (n && !n.getAttribute('data-w10')) enhanceNotes(n);
    var a = A();
    if (a && !watched) { watched = true; a.watch(paintIconSize); }
    paintIconSize();
  }
  function queue() { if (!queued) { queued = true; (window.requestAnimationFrame || setTimeout)(scan); } }
  function boot() {
    if (window.MutationObserver) new MutationObserver(queue).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    scan();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
