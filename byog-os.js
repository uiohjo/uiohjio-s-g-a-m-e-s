/*
 * BYOG desktop (additive): the site opens as a small desktop in the browser.
 * Boot screen -> sign-in (the site's existing account panel and session) -> desktop
 * with two programs: the Game Portal (the original page, shown in a window) and
 * Spotify Music Mode (the original Music Mode overlay, shown in a window).
 *
 * Nothing in the original page is removed or rewritten. The original .site element
 * and #music-overlay stay where they are in the DOM; this script only positions
 * them over a window frame with CSS. Pick "Classic site" on the boot screen (or
 * add ?classic to the address) to get the original single page with no desktop.
 * The game iframe and its sandbox are not touched.
 */
(function () {
  'use strict';
  if (window.__byogOS) return;
  window.__byogOS = true;

  var CLASSIC_KEY = 'byog-os-classic';
  var OPEN_KEY = 'byog-os-open';
  var body = document.body;
  var site = document.querySelector('.site');
  if (!site || !body) return;

  function ss(k, v) {
    try {
      if (v === undefined) return sessionStorage.getItem(k);
      if (v === null) sessionStorage.removeItem(k); else sessionStorage.setItem(k, v);
    } catch (e) {}
    return null;
  }
  function $(id) { return document.getElementById(id); }
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function btn(cls, text, label) {
    var b = h('button', cls, text);
    b.type = 'button';
    if (label) b.setAttribute('aria-label', label);
    return b;
  }
  function svg(markup, cls) {
    var s = h('span', 'byog-os-svg' + (cls ? ' ' + cls : ''));
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor">' + markup + '</svg>';
    return s;
  }
  var ICON = {
    logo: '<circle cx="12" cy="12" r="11" fill="#c33764"/><path d="M6 9h12l-3 9H9z" fill="#fff" opacity=".92"/>',
    pad: '<path d="M7 7h10a5 5 0 0 1 5 5v1.5a3.5 3.5 0 0 1-6.3 2.1L14.6 14H9.4l-1.1 1.6A3.5 3.5 0 0 1 2 13.5V12a5 5 0 0 1 5-5zm-.5 3v1.5H5v1.5h1.5V15H8v-1.5h1.5V12H8v-1.5zm9.5.2a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2zm2.4 2.2a1.1 1.1 0 1 0 0 2.2 1.1 1.1 0 0 0 0-2.2z"/>',
    music: '<path d="M12 3a9 9 0 0 0-9 9v6a3 3 0 0 0 3 3h2v-8H5v-1a7 7 0 0 1 14 0v1h-3v8h2a3 3 0 0 0 3-3v-6a9 9 0 0 0-9-9z"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0z"/>',
    play: '<path d="M7 5l12 7-12 7z"/>',
    page: '<path d="M4 4h16v4H4zm0 6h7v10H4zm9 0h7v10h-7z"/>',
    min: '<rect x="5" y="11" width="14" height="2" rx="1"/>',
    max: '<rect x="5.5" y="5.5" width="13" height="13" rx="1.5" fill="none" stroke="currentColor" stroke-width="2"/>',
    close: '<path d="M6.4 5l5.6 5.6L17.6 5 19 6.4 13.4 12l5.6 5.6-1.4 1.4-5.6-5.6L6.4 19 5 17.6l5.6-5.6L5 6.4z"/>',
    lock: '<path d="M7 10V8a5 5 0 0 1 10 0v2h1a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zm2 0h6V8a3 3 0 0 0-6 0z"/>'
  };

  // ----- Classic mode: original page, plus one small button to come back to the desktop -----
  function addDesktopButton() {
    if ($('byog-os-desktop-btn')) return;
    var row = $('spotify-connect') && $('spotify-connect').parentNode;
    if (!row) return;
    var b = btn('', '\u{1F5A5}\uFE0F Desktop', 'Open the desktop');
    b.id = 'byog-os-desktop-btn';
    b.addEventListener('click', function () {
      ss(CLASSIC_KEY, null);
      location.href = location.pathname + location.hash;
    });
    row.appendChild(b);
  }
  if (/(^|[?&])classic(=|&|$)/.test(location.search.slice(1)) || ss(CLASSIC_KEY) === '1') {
    addDesktopButton();
    return;
  }

  body.classList.add('byog-os');
  var phase = 'boot';
  var nodes = [];
  function add(node) { body.appendChild(node); nodes.push(node); return node; }

  var narrowMQ = window.matchMedia ? window.matchMedia('(max-width: 760px)') : null;
  function isNarrow() { return !!(narrowMQ && narrowMQ.matches); }
  function syncNarrow() { body.classList.toggle('byog-os-narrow', isNarrow()); }
  syncNarrow();

  // ======================= Boot screen =======================
  var bootEl, bootTimer, bootKey;
  function boot() {
    bootEl = add(h('div', 'byog-os-boot'));
    bootEl.id = 'byog-os-boot';
    bootEl.setAttribute('role', 'dialog');
    bootEl.setAttribute('aria-label', 'Starting up');
    var inner = h('div', 'byog-os-boot-inner');
    inner.appendChild(svg(ICON.logo, 'byog-os-boot-logo'));
    inner.appendChild(h('h1', 'byog-os-boot-title', "UIOHJO OS"));
    inner.appendChild(h('p', 'byog-os-boot-ver', "Uiohjo's Games \u00B7 desktop"));
    var menu = h('div', 'byog-os-boot-menu');
    menu.setAttribute('role', 'listbox');
    menu.setAttribute('aria-label', 'Start options');
    var entries = [
      { icon: ICON.play, label: 'Uiohjo OS', id: 'byog-os-boot-desktop' },
      { icon: ICON.page, label: 'Classic site (no desktop)', id: 'byog-os-boot-classic' }
    ];
    var sel = 0, left = 3;
    var items = entries.map(function (en, i) {
      var b = btn('byog-os-boot-item');
      b.id = en.id;
      b.setAttribute('role', 'option');
      b.appendChild(svg(en.icon));
      b.appendChild(h('span', '', en.label));
      b.addEventListener('click', function () { choose(i); });
      b.addEventListener('mouseenter', function () { sel = i; paint(); });
      menu.appendChild(b);
      return b;
    });
    inner.appendChild(menu);
    var status = h('p', 'byog-os-boot-status');
    status.setAttribute('aria-live', 'polite');
    bootEl.appendChild(inner);
    var foot = h('div', 'byog-os-boot-foot');
    foot.appendChild(status);
    foot.appendChild(h('p', 'byog-os-boot-hint', '\u2191 / \u2193 to switch entry, Enter to start. Tap an entry on a phone.'));
    bootEl.appendChild(foot);
    function paint() {
      items.forEach(function (b, i) { b.classList.toggle('is-selected', i === sel); b.setAttribute('aria-selected', String(i === sel)); });
      status.textContent = 'Starting the selected option in ' + left + ' second' + (left === 1 ? '' : 's') + '.';
    }
    paint();
    bootTimer = setInterval(function () { left--; if (left <= 0) choose(sel); else paint(); }, 1000);
    bootKey = function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + 1) % 2; left = 3; paint(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
    };
    document.addEventListener('keydown', bootKey, true);
    setTimeout(function () { items[0].focus(); }, 0);
  }
  function choose(i) {
    clearInterval(bootTimer);
    document.removeEventListener('keydown', bootKey, true);
    if (bootEl && bootEl.parentNode) bootEl.parentNode.removeChild(bootEl);
    if (i === 1) { goClassic(); return; }
    showLogin();
  }
  function goClassic() {
    ss(CLASSIC_KEY, '1');
    restorePanel();
    if (musicInWin) exitMusic(true);
    nodes.forEach(function (n) { if (n.parentNode) n.parentNode.removeChild(n); });
    ['byog-os', 'byog-os-narrow', 'byog-os-portal-show', 'byog-os-music-inwin', 'byog-os-music-show', 'byog-os-theater-top']
      .forEach(function (c) { body.classList.remove(c); });
    phase = 'classic';
    addDesktopButton();
  }

  // ======================= Accounts (existing system) =======================
  // byog-accounts.js builds #byog-account-btn and #byog-account-panel once the API answers,
  // and fires "byog:account" whenever the signed-in user changes. Nothing new is stored here.
  var acct = $('byog-account-btn') ? 'ready' : (window.BYOGAccounts ? 'checking' : 'unavailable');
  function acctUser() { try { return (window.BYOGAccounts && window.BYOGAccounts.user()) || null; } catch (e) { return null; } }
  var waitingForSignIn = false;
  window.addEventListener('byog:account', function (e) {
    acct = 'ready';
    var u = e && e.detail ? e.detail.user : acctUser();
    updateChip();
    if (phase === 'login') {
      if (u && waitingForSignIn) { waitingForSignIn = false; enterDesktop(); return; }
      renderLogin();
    }
  });
  if (acct === 'checking') setTimeout(function () {
    if (acct === 'checking') { acct = 'unavailable'; updateChip(); if (phase === 'login') renderLogin(); }
  }, 9500);

  var panelHome = null, panelObs = null;
  function embedPanel(slot) {
    var p = $('byog-account-panel'), b = $('byog-account-btn');
    if (!p || !b) return false;
    if (!panelHome) panelHome = { parent: p.parentNode, next: p.nextSibling };
    if (p.parentNode !== slot) slot.appendChild(p);
    p.classList.add('byog-os-embedded');
    if (p.hidden) b.click();
    if (!panelObs && window.MutationObserver) {
      // Escape closes the panel; on the sign-in screen, keep it showing.
      panelObs = new MutationObserver(function () {
        if (phase === 'login' && p.hidden && p.parentNode === slot) setTimeout(function () { if (p.hidden && phase === 'login') b.click(); }, 0);
      });
      panelObs.observe(p, { attributes: true, attributeFilter: ['hidden'] });
    }
    return true;
  }
  function restorePanel() {
    var p = $('byog-account-panel'), b = $('byog-account-btn');
    if (panelObs) { panelObs.disconnect(); panelObs = null; }
    if (!p || !panelHome) return;
    if (!p.hidden && b) b.click();
    p.classList.remove('byog-os-embedded');
    try { panelHome.parent.insertBefore(p, panelHome.next && panelHome.next.parentNode === panelHome.parent ? panelHome.next : null); }
    catch (e) { panelHome.parent.appendChild(p); }
    panelHome = null;
  }

  // ======================= Sign-in screen =======================
  var loginEl, loginState, loginActions, loginSub, loginSlot;
  function showLogin() {
    phase = 'login';
    body.classList.remove('byog-os-desk');
    if (!loginEl) {
      loginEl = add(h('div', 'byog-os-login'));
      loginEl.id = 'byog-os-login';
      loginEl.setAttribute('role', 'dialog');
      loginEl.setAttribute('aria-label', 'Sign in');
      for (var i = 0; i < 6; i++) loginEl.appendChild(h('span', 'byog-os-bubble byog-os-bubble--' + i));
      var card = h('div', 'byog-os-login-card');
      card.appendChild(svg(ICON.logo, 'byog-os-login-logo'));
      card.appendChild(h('h2', 'byog-os-login-title', 'Welcome to Uiohjo OS'));
      loginSub = h('p', 'byog-os-login-sub');
      loginSub.setAttribute('aria-live', 'polite');
      card.appendChild(loginSub);
      loginState = h('div', 'byog-os-login-state');
      loginSlot = h('div', 'byog-os-login-slot');
      loginActions = h('div', 'byog-os-login-actions');
      card.appendChild(loginState);
      card.appendChild(loginSlot);
      card.appendChild(loginActions);
      loginEl.appendChild(card);
    }
    loginEl.hidden = false;
    renderLogin();
  }
  function renderLogin() {
    if (!loginEl) return;
    loginState.textContent = '';
    loginActions.textContent = '';
    var u = acctUser();
    var go;
    if (acct === 'checking') {
      restorePanel();
      loginSub.textContent = 'Checking for your account\u2026';
      loginState.appendChild(h('div', 'byog-os-spinner'));
      go = btn('byog-os-btn byog-os-btn--ghost', 'Continue without signing in');
    } else if (acct === 'unavailable') {
      restorePanel();
      loginSub.textContent = "Accounts can't be reached right now. You can still use the desktop, and saves stay in this browser.";
      go = btn('byog-os-btn', 'Continue');
    } else if (u) {
      loginSub.textContent = 'Signed in with your Uiohjo\u2019s Games account.';
      var who = h('div', 'byog-os-login-who');
      who.appendChild(h('span', 'byog-os-avatar', String(u.username || '?').charAt(0).toUpperCase()));
      who.appendChild(h('strong', '', 'Welcome back, ' + u.username));
      loginState.appendChild(who);
      restorePanel();
      go = btn('byog-os-btn', 'Continue as ' + u.username);
      var sw = btn('byog-os-btn byog-os-btn--ghost', 'Account options');
      sw.addEventListener('click', function () { embedPanel(loginSlot); sw.remove(); });
      loginActions.appendChild(go);
      loginActions.appendChild(sw);
      go.id = 'byog-os-continue';
      go.addEventListener('click', enterDesktop);
      setTimeout(function () { go.focus(); }, 0);
      return;
    } else {
      loginSub.textContent = 'Sign in with your Uiohjo\u2019s Games account for cloud saves and your account games, or continue as a guest.';
      waitingForSignIn = embedPanel(loginSlot);
      go = btn('byog-os-btn byog-os-btn--ghost', 'Continue without signing in');
    }
    go.id = 'byog-os-continue';
    go.addEventListener('click', function () { waitingForSignIn = false; enterDesktop(); });
    loginActions.appendChild(go);
    if (acct !== 'ready') setTimeout(function () { go.focus(); }, 0);
  }

  // ======================= Desktop, dock, windows =======================
  var deskEl, dockEl, startEl, chipEl, clockEl, built = false;
  var apps = {};
  var lastPointer = 'mouse';
  function enterDesktop() {
    restorePanel();
    waitingForSignIn = false;
    if (loginEl) loginEl.hidden = true;
    phase = 'desktop';
    body.classList.add('byog-os-desk');
    if (!built) buildDesktop();
    updateChip();
    var want = ss(OPEN_KEY);
    if (want) { ss(OPEN_KEY, null); if (apps[want]) apps[want].launch(); }
    if (pendingPortal) { pendingPortal = false; apps.portal.launch(); }
  }

  function buildDesktop() {
    built = true;
    deskEl = add(h('div', 'byog-os-desktop'));
    deskEl.id = 'byog-os-desktop';
    deskEl.setAttribute('aria-label', 'Desktop');
    var icons = h('div', 'byog-os-icons');
    icons.setAttribute('role', 'list');
    deskEl.appendChild(icons);

    apps.portal = makeApp('portal', 'Game Portal', ICON.pad);
    apps.music = makeApp('music', 'Music Mode', ICON.music);

    [apps.portal, apps.music].forEach(function (app) {
      var b = btn('byog-os-icon');
      b.id = 'byog-os-icon-' + app.id;
      b.setAttribute('role', 'listitem');
      b.setAttribute('aria-label', 'Open ' + app.title);
      b.appendChild(svg(app.icon));
      b.appendChild(h('span', 'byog-os-icon-label', app.title));
      b.addEventListener('pointerdown', function (e) { lastPointer = e.pointerType || 'mouse'; });
      b.addEventListener('click', function (e) {
        // Mouse: double-click opens, like a desktop. Touch, pen and keyboard: one tap or Enter.
        if (lastPointer !== 'mouse' || e.detail === 0 || isNarrow()) app.launch();
      });
      b.addEventListener('dblclick', function () { app.launch(); });
      icons.appendChild(b);
    });

    // Dock
    dockEl = add(h('nav', 'byog-os-dock'));
    dockEl.id = 'byog-os-dock';
    dockEl.setAttribute('aria-label', 'Dock');
    var start = btn('byog-os-dock-btn byog-os-dock-start', null, 'Start menu');
    start.id = 'byog-os-start-btn';
    start.setAttribute('aria-haspopup', 'true');
    start.setAttribute('aria-expanded', 'false');
    start.appendChild(svg(ICON.logo));
    dockEl.appendChild(start);
    dockEl.appendChild(h('span', 'byog-os-dock-sep'));
    [apps.portal, apps.music].forEach(function (app) {
      var b = btn('byog-os-dock-btn byog-os-dock-app', null, app.title);
      b.id = 'byog-os-dock-' + app.id;
      b.title = app.title;
      b.appendChild(svg(app.icon));
      b.appendChild(h('span', 'byog-os-dock-dot'));
      b.addEventListener('click', function () { app.dockClick(); });
      app.dockBtn = b;
      dockEl.appendChild(b);
    });
    dockEl.appendChild(h('span', 'byog-os-dock-sep'));
    chipEl = btn('byog-os-dock-chip');
    chipEl.id = 'byog-os-account-chip';
    chipEl.addEventListener('click', openAccount);
    dockEl.appendChild(chipEl);
    clockEl = h('span', 'byog-os-clock');
    clockEl.setAttribute('aria-label', 'Clock');
    dockEl.appendChild(clockEl);
    tick();
    setInterval(tick, 15000);

    // Start menu
    startEl = add(h('div', 'byog-os-start'));
    startEl.id = 'byog-os-start';
    startEl.hidden = true;
    startEl.setAttribute('role', 'menu');
    function item(icon, text, fn) {
      var b = btn('byog-os-start-item');
      b.setAttribute('role', 'menuitem');
      b.appendChild(svg(icon));
      b.appendChild(h('span', '', text));
      b.addEventListener('click', function () { toggleStart(false); fn(); });
      startEl.appendChild(b);
      return b;
    }
    startEl.appendChild(h('p', 'byog-os-start-head', 'Programs'));
    item(ICON.pad, 'Game Portal', function () { apps.portal.launch(); });
    item(ICON.music, 'Music Mode', function () { apps.music.launch(); });
    startEl.appendChild(h('p', 'byog-os-start-head', 'System'));
    item(ICON.user, 'Account', openAccount);
    item(ICON.lock, 'Back to sign-in screen', function () { showLogin(); });
    item(ICON.page, 'Classic site (no desktop)', goClassic);
    start.addEventListener('click', function () { toggleStart(startEl.hidden); });
    document.addEventListener('pointerdown', function (e) {
      if (!startEl.hidden && !startEl.contains(e.target) && !start.contains(e.target)) toggleStart(false);
    }, true);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !startEl.hidden) toggleStart(false); });
    function toggleStart(show) {
      startEl.hidden = !show;
      start.setAttribute('aria-expanded', String(show));
      if (show) { var f = startEl.querySelector('button'); if (f) f.focus(); }
    }

    window.addEventListener('resize', function () { syncNarrow(); placeAll(); });
    if (narrowMQ && narrowMQ.addEventListener) narrowMQ.addEventListener('change', function () { syncNarrow(); placeAll(); });
  }

  function tick() {
    if (!clockEl) return;
    var d = new Date();
    clockEl.textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  function updateChip() {
    if (!chipEl) return;
    var u = acctUser();
    chipEl.textContent = '';
    chipEl.appendChild(svg(ICON.user));
    var t = acct === 'ready' ? (u ? u.username : 'Guest') : (acct === 'checking' ? '\u2026' : 'Offline');
    chipEl.appendChild(h('span', '', t));
    chipEl.title = acct === 'ready' ? (u ? 'Signed in as ' + u.username : 'Not signed in. Open the account panel.') : 'Accounts are not available right now';
    chipEl.setAttribute('aria-label', chipEl.title);
  }
  function openAccount() {
    if (acct !== 'ready' || !$('byog-account-btn')) { showLogin(); return; }
    apps.portal.launch();
    var p = $('byog-account-panel');
    if (p && p.hidden) $('byog-account-btn').click();
    if (p) setTimeout(function () { try { p.scrollIntoView({ block: 'nearest' }); } catch (e) {} }, 50);
  }

  // ----- Windows -----
  var zTop = 30;
  function vw() { return window.innerWidth || document.documentElement.clientWidth; }
  function vh() { return window.innerHeight || document.documentElement.clientHeight; }
  function dockSpace() { return isNarrow() ? 64 : 84; }

  function makeApp(id, title, icon) {
    var app = { id: id, title: title, icon: icon, open: false, min: false, max: false, geo: null };
    var frame = h('section', 'byog-os-win');
    frame.id = 'byog-os-win-' + id;
    frame.setAttribute('role', 'region');
    frame.setAttribute('aria-label', title);
    frame.hidden = true;
    var bar = h('div', 'byog-os-titlebar');
    bar.appendChild(svg(icon, 'byog-os-titleicon'));
    bar.appendChild(h('span', 'byog-os-titletext', title));
    var ctr = h('div', 'byog-os-winctrls');
    var bMin = btn('byog-os-winbtn byog-os-winbtn--min', null, 'Minimize ' + title);
    var bMax = btn('byog-os-winbtn byog-os-winbtn--max', null, 'Maximize ' + title);
    var bClose = btn('byog-os-winbtn byog-os-winbtn--close', null, 'Close ' + title);
    bMin.appendChild(svg(ICON.min)); bMax.appendChild(svg(ICON.max)); bClose.appendChild(svg(ICON.close));
    ctr.appendChild(bMin); ctr.appendChild(bMax); ctr.appendChild(bClose);
    bar.appendChild(ctr);
    var winBody = h('div', 'byog-os-winbody');
    var grip = h('div', 'byog-os-resize');
    grip.setAttribute('aria-hidden', 'true');
    frame.appendChild(bar);
    frame.appendChild(winBody);
    frame.appendChild(grip);
    add(frame);
    app.frame = frame; app.body = winBody;

    bMin.addEventListener('click', function () { minimize(app); });
    bMax.addEventListener('click', function () { app.max = !app.max; place(app); focusWin(app); });
    bClose.addEventListener('click', function () { closeWin(app); });
    bar.addEventListener('dblclick', function (e) { if (!e.target.closest('button')) { app.max = !app.max; place(app); } });
    frame.addEventListener('pointerdown', function () { focusWin(app); }, true);

    // Drag by the title bar (not when maximized or on a phone).
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button') || app.max || isNarrow() || e.button > 0) return;
      e.preventDefault();
      var sx = e.clientX, sy = e.clientY, g0 = { x: app.geo.x, y: app.geo.y };
      body.classList.add('byog-os-dragging');
      function mv(ev) {
        app.geo.x = g0.x + ev.clientX - sx;
        app.geo.y = g0.y + ev.clientY - sy;
        place(app);
      }
      function up() {
        body.classList.remove('byog-os-dragging');
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      }
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    grip.addEventListener('pointerdown', function (e) {
      if (app.max || isNarrow()) return;
      e.preventDefault();
      var sx = e.clientX, sy = e.clientY, g0 = { w: app.geo.w, h: app.geo.h };
      body.classList.add('byog-os-dragging');
      function mv(ev) {
        app.geo.w = Math.max(320, g0.w + ev.clientX - sx);
        app.geo.h = Math.max(220, g0.h + ev.clientY - sy);
        place(app);
      }
      function up() {
        body.classList.remove('byog-os-dragging');
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
      }
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
    });

    app.launch = function () {
      if (!app.open) {
        app.open = true;
        if (!app.geo) app.geo = defaultGeo(id);
        if (app.onOpen) app.onOpen();
      }
      app.min = false;
      frame.hidden = false;
      focusWin(app);
      place(app);
      sync(app);
    };
    app.dockClick = function () {
      if (!app.open || app.min) app.launch();
      else if (app.z === zTop) minimize(app);
      else focusWin(app);
    };
    app.sync = function () { sync(app); };
    if (id === 'portal') setupPortal(app); else setupMusic(app);
    return app;
  }
  function defaultGeo(id) {
    var W = vw(), H = vh() - dockSpace();
    if (id === 'portal') {
      var w = Math.min(1080, W - 140), hh = Math.min(H - 40, 900);
      return { x: Math.max(110, Math.round((W - w) / 2) + 40), y: 20, w: w, h: hh };
    }
    var mw = Math.min(1100, W - 140), mh = Math.min(760, H - 40);
    return { x: Math.max(110, Math.round((W - mw) / 2) + 50), y: 24, w: mw, h: mh };
  }
  function focusWin(app) {
    if (app.z !== zTop || !app.z) { zTop += 2; app.z = zTop; }
    if (zTop > 80) {
      var open = [apps.portal, apps.music].filter(Boolean).sort(function (a, b) { return (a.z || 0) - (b.z || 0); });
      zTop = 28;
      open.forEach(function (a) { zTop += 2; a.z = zTop; a.frame.style.zIndex = a.z; if (a.open) place(a); });
    }
    app.frame.style.zIndex = app.z;
    [apps.portal, apps.music].forEach(function (a) { if (a) a.frame.classList.toggle('is-focused', a === app); });
    place(app);
  }
  function minimize(app) { app.min = true; app.frame.hidden = true; sync(app); }
  function closeWin(app) {
    app.open = false; app.min = false; app.frame.hidden = true;
    if (app.onClose) app.onClose();
    sync(app);
  }
  function sync(app) {
    if (app.dockBtn) {
      app.dockBtn.classList.toggle('is-running', app.open);
      app.dockBtn.classList.toggle('is-min', app.open && app.min);
    }
    if (app.onVisibility) app.onVisibility(app.open && !app.min);
  }
  function place(app) {
    if (!app.geo) return;
    var W = vw(), H = vh() - dockSpace();
    var f = app.frame.style;
    var full = app.max || isNarrow();
    app.frame.classList.toggle('is-max', full);
    if (full) {
      f.left = '0px'; f.top = '0px'; f.width = W + 'px'; f.height = H + 'px';
    } else {
      var g = app.geo;
      g.w = Math.min(g.w, W); g.h = Math.min(g.h, H);
      g.x = Math.min(Math.max(g.x, -g.w + 120), W - 80);
      g.y = Math.min(Math.max(g.y, 0), H - 40);
      f.left = g.x + 'px'; f.top = g.y + 'px'; f.width = g.w + 'px'; f.height = g.h + 'px';
    }
    if (app.onPlace) app.onPlace();
  }
  function placeAll() { [apps.portal, apps.music].forEach(function (a) { if (a && a.open) place(a); }); }
  function bodyRect(app) {
    var fr = app.frame.getBoundingClientRect(), bar = app.frame.querySelector('.byog-os-titlebar');
    var top = bar ? bar.getBoundingClientRect().bottom : fr.top;
    return { l: fr.left + 1, t: top, w: fr.width - 2, h: fr.bottom - top - 1 };
  }
  function setVars(prefix, app) {
    var r = bodyRect(app), s = body.style;
    s.setProperty('--byog-os-' + prefix + 'l', r.l + 'px');
    s.setProperty('--byog-os-' + prefix + 't', r.t + 'px');
    s.setProperty('--byog-os-' + prefix + 'w', Math.max(0, r.w) + 'px');
    s.setProperty('--byog-os-' + prefix + 'h', Math.max(0, r.h) + 'px');
    s.setProperty('--byog-os-' + prefix + 'z', String((app.z || 30) + 1));
  }

  // ----- Program 1: Game Portal (the original page) -----
  var pendingPortal = false;
  function setupPortal(app) {
    app.frame.classList.add('byog-os-win--portal');
    app.onPlace = function () { setVars('p', app); };
    app.onVisibility = function (v) { body.classList.toggle('byog-os-portal-show', v); if (v) app.onPlace(); };
    // A game that starts while the portal is closed (file launch, drag and drop) opens the portal.
    var frameEl = $('game-iframe');
    if (frameEl && window.MutationObserver) {
      var wasHidden = frameEl.hidden;
      new MutationObserver(function () {
        var nowHidden = frameEl.hidden, started = wasHidden && !nowHidden;
        wasHidden = nowHidden;
        if (!started) return;
        if (phase === 'desktop') { if (!app.open || app.min) app.launch(); }
        else pendingPortal = true;
      }).observe(frameEl, { attributes: true, attributeFilter: ['hidden'] });
    }
    window.addEventListener('dragenter', function (e) {
      if (phase !== 'desktop') return;
      var types = e.dataTransfer && e.dataTransfer.types;
      if (types && Array.prototype.indexOf.call(types, 'Files') !== -1 && (!app.open || app.min)) app.launch();
    });
    // Theater mode needs to sit above the dock and other windows.
    var mo = window.MutationObserver && new MutationObserver(function () {
      body.classList.toggle('byog-os-theater-top', document.documentElement.classList.contains('byog-theater'));
    });
    if (mo) mo.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }

  // ----- Program 2: Spotify Music Mode (the original overlay and Spotify flow) -----
  var musicInWin = false;
  function exitMusic(force) {
    var ov = $('music-overlay');
    var showing = ov && getComputedStyle(ov).display !== 'none';
    if (showing && $('music-exit')) $('music-exit').click();
    if (force) { musicInWin = false; body.classList.remove('byog-os-music-inwin'); }
  }
  function setupMusic(app) {
    app.frame.classList.add('byog-os-win--music');
    var wrap = h('div', 'byog-os-music');
    wrap.appendChild(svg(ICON.music, 'byog-os-music-icon'));
    wrap.appendChild(h('h3', '', 'Spotify Music Mode'));
    var status = h('p', 'byog-os-music-status');
    status.setAttribute('aria-live', 'polite');
    wrap.appendChild(status);
    var row = h('div', 'byog-os-music-actions');
    var bEnter = btn('byog-os-btn', 'Enter Music Mode');
    bEnter.id = 'byog-os-music-enter';
    var bConnect = btn('byog-os-btn', 'Connect Spotify');
    bConnect.id = 'byog-os-music-connect';
    var bPanel = btn('byog-os-btn byog-os-btn--ghost', 'Open Spotify panel');
    bPanel.id = 'byog-os-music-panel';
    row.appendChild(bEnter); row.appendChild(bConnect); row.appendChild(bPanel);
    wrap.appendChild(row);
    wrap.appendChild(h('p', 'byog-os-music-note', 'Music Mode opens inside this window. Use \u2715 Exit to come back here.'));
    app.body.appendChild(wrap);

    function connected() { var b = $('music-mode-btn'); return !!b && getComputedStyle(b).display !== 'none'; }
    function refresh() {
      var c = connected();
      status.textContent = c ? 'Spotify is connected.' : 'Connect Spotify to use Music Mode. You will come back to this window afterwards.';
      bEnter.hidden = !c;
      var sc = $('spotify-connect');
      bConnect.hidden = c || !sc || sc.disabled;
      bPanel.hidden = !$('sp-panel-open');
    }
    app.refresh = refresh;
    function enter() {
      musicInWin = true;
      body.classList.add('byog-os-music-inwin');
      setVars('m', app);
      body.classList.toggle('byog-os-music-show', app.open && !app.min);
      $('music-mode-btn').click();
    }
    bEnter.addEventListener('click', enter);
    bConnect.addEventListener('click', function () { ss(OPEN_KEY, 'music'); var sc = $('spotify-connect'); if (sc) sc.click(); });
    bPanel.addEventListener('click', function () { var b = $('sp-panel-open'); if (b) b.click(); });

    app.onOpen = function () { refresh(); if (connected()) setTimeout(enter, 0); };
    app.onPlace = function () { setVars('m', app); };
    app.onVisibility = function (v) { body.classList.toggle('byog-os-music-show', v && musicInWin); if (v) refresh(); };
    app.onClose = function () { exitMusic(true); };
    var ov = $('music-overlay');
    if (ov && window.MutationObserver) {
      new MutationObserver(function () {
        if (musicInWin && getComputedStyle(ov).display === 'none') {
          musicInWin = false;
          body.classList.remove('byog-os-music-inwin');
          refresh();
        }
      }).observe(ov, { attributes: true, attributeFilter: ['style', 'class'] });
    }
    var mb = $('music-mode-btn');
    if (mb && window.MutationObserver) new MutationObserver(function () { if (app.open) refresh(); }).observe(mb, { attributes: true, attributeFilter: ['style'] });
    refresh();
  }

  boot();
  window.BYOGDesktop = Object.freeze({
    open: function (id) { if (phase === 'desktop' && apps[id]) apps[id].launch(); },
    phase: function () { return phase; }
  });
})();
