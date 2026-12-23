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
  var SESSION_KEY = 'byog-os-session'; // this tab already booted: reloads go straight back to the desktop
  var SFX_KEY = 'byog-os-sfx';         // localStorage: 'off' turns the desktop sound effects off
  var docEl = document.documentElement;
  // The inline snippet in index.html hides the page until the boot screen is up. Always undo it.
  function reveal() { docEl.classList.remove('byog-os-pre'); }
  var body = document.body;
  var site = document.querySelector('.site');
  if (!site || !body) { reveal(); return; }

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
    sound: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16 8.5a4.5 4.5 0 0 1 0 7M18.5 6a8 8 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    mute: '<path d="M4 9h4l5-4v14l-5-4H4z"/><path d="M16.5 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
    power: '<path d="M12 3v8" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/><path d="M7.1 6.6a7 7 0 1 0 9.8 0" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>',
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
    reveal();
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
  var calmMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  function calm() { return !!(calmMQ && calmMQ.matches); }

  // ----- Sound effects: short CC0 interface sounds by Kenney (kenney.nl), shipped in sfx/ (see
  // sfx/CREDITS.txt). Quiet, never before the visitor has interacted with the page, and separate
  // from Site Music and Spotify (own AudioContext; nothing here touches the site's audio or Spotify). -----
  var sfxOn = (function () { try { return localStorage.getItem(SFX_KEY) !== 'off'; } catch (e) { return true; } })();
  var SOUNDS = ['boot', 'welcome', 'open', 'close', 'min', 'restore', 'menu', 'select', 'alert'];
  var actx = null, sfxBus = null, sfxBuf = {}, sfxData = {}, sfxDec = {};
  // Fetch the small files early (about 26 KB in all) so the first sound is not late; decode them
  // once an AudioContext exists (only after a click, tap or key press).
  function fetchSfx() {
    if (!window.fetch || fetchSfx.done) return;
    fetchSfx.done = true;
    SOUNDS.forEach(function (name) {
      sfxData[name] = fetch('sfx/' + name + '.mp3').then(function (r) { return r.ok ? r.arrayBuffer() : null; }).catch(function () { return null; });
    });
  }
  function decodeSfx(name) {
    if (!sfxDec[name]) sfxDec[name] = (sfxData[name] || Promise.resolve(null)).then(function (data) {
      if (!data) return null;
      return new Promise(function (res) {
        var p = actx.decodeAudioData(data, res, function () { res(null); }); // callback form for older Safari
        if (p && p.then) p.then(res, function () { res(null); });
      });
    }).then(function (b) { if (b) sfxBuf[name] = b; return b; });
    return sfxDec[name];
  }
  function playBuf(b) {
    var src = actx.createBufferSource();
    src.buffer = b; src.connect(sfxBus); src.start();
  }
  function sfx(name) {
    if (!sfxOn || SOUNDS.indexOf(name) < 0) return;
    var ua = navigator.userActivation;
    if (ua && !ua.hasBeenActive) return; // no sound until the visitor has clicked, tapped or typed
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!actx) {
        actx = new AC();
        sfxBus = actx.createGain();
        sfxBus.gain.value = 0.3;
        sfxBus.connect(actx.destination);
      }
      if (actx.state === 'suspended') actx.resume();
      fetchSfx();
      if (sfxBuf[name]) { playBuf(sfxBuf[name]); return; }
      var asked = Date.now();
      decodeSfx(name).then(function (b) { if (b && sfxOn && Date.now() - asked < 450) playBuf(b); }); // skip if it would be late
      SOUNDS.forEach(decodeSfx);
    } catch (e) {}
  }
  if (sfxOn) fetchSfx();
  var sfxButtons = [];
  function setSfx(on) {
    sfxOn = on;
    try { if (on) localStorage.removeItem(SFX_KEY); else localStorage.setItem(SFX_KEY, 'off'); } catch (e) {}
    sfxButtons.forEach(function (f) { f(); });
    if (on) sfx('select');
  }

  // Run a short Web Animations effect on a set of elements that share one on-screen origin.
  function animate(els, frames, ms, originXY, done) {
    var list = els.filter(Boolean), finished = false;
    function end() { if (finished) return; finished = true; if (done) done(); }
    if (calm() || !list.length || !list[0].animate) { end(); return; }
    var pending = list.length;
    list.forEach(function (el) {
      var r = el.getBoundingClientRect();
      var o = originXY ? (originXY[0] - r.left) + 'px ' + (originXY[1] - r.top) + 'px' : '50% 50%';
      try {
        var a = el.animate(frames.map(function (f) { var c = {}; for (var k in f) c[k] = f[k]; c.transformOrigin = o; return c; }),
          { duration: ms, easing: 'cubic-bezier(.2,.8,.2,1)' });
        a.onfinish = a.oncancel = function () { if (--pending <= 0) end(); };
      } catch (e) { if (--pending <= 0) end(); }
    });
    setTimeout(end, ms + 120);
  }

  // ======================= Boot screen =======================
  var bootEl, bootTimer, bootKey;
  function boot() {
    // Same tab, already booted (a reload, or coming back from Spotify sign-in): skip the boot menu.
    if (ss(SESSION_KEY) === 'desktop') { reveal(); enterDesktop(true); return; }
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
    var sel = 0, left = 3, held = false;
    // Any choice the visitor makes (hover, arrow keys) stops the countdown, so it never starts
    // something they were only looking at.
    function hold() { if (held) return; held = true; clearInterval(bootTimer); bootEl.classList.add('is-held'); }
    var items = entries.map(function (en, i) {
      var b = btn('byog-os-boot-item');
      b.id = en.id;
      b.setAttribute('role', 'option');
      b.appendChild(svg(en.icon));
      b.appendChild(h('span', '', en.label));
      b.addEventListener('click', function () { choose(i); });
      b.addEventListener('mouseenter', function () { if (sel !== i) sfx('select'); sel = i; hold(); paint(); });
      b.addEventListener('focus', function () { if (sel !== i) { sel = i; hold(); paint(); } });
      menu.appendChild(b);
      return b;
    });
    inner.appendChild(menu);
    var bar = h('div', 'byog-os-boot-bar');
    bar.setAttribute('aria-hidden', 'true');
    bar.appendChild(h('span', ''));
    inner.appendChild(bar);
    var status = h('p', 'byog-os-boot-status');
    status.setAttribute('aria-live', 'polite');
    bootEl.appendChild(inner);
    var foot = h('div', 'byog-os-boot-foot');
    foot.appendChild(status);
    var hint = h('p', 'byog-os-boot-hint');
    hint.appendChild(h('span', 'byog-os-hint-keys', '\u2191 / \u2193 to choose, Enter to start'));
    hint.appendChild(h('span', 'byog-os-hint-touch', 'Tap an option to start'));
    foot.appendChild(hint);
    bootEl.appendChild(foot);
    function paint() {
      items.forEach(function (b, i) { b.classList.toggle('is-selected', i === sel); b.setAttribute('aria-selected', String(i === sel)); });
      status.textContent = held ? 'Choose an option to start.' : 'Starting ' + entries[sel].label.replace(/ \(.*\)$/, '') + ' in ' + left + '\u2026';
    }
    paint();
    bootTimer = setInterval(function () { left--; if (left <= 0) choose(sel); else paint(); }, 1000);
    bootKey = function (e) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + 1) % 2; hold(); sfx('select'); paint(); items[sel].focus(); }
      else if (e.key === 'Enter') { e.preventDefault(); choose(sel); }
    };
    document.addEventListener('keydown', bootKey, true);
    setTimeout(function () { items[0].focus({ preventScroll: true }); sel = 0; paint(); }, 0);
    reveal();
  }
  function choose(i) {
    clearInterval(bootTimer);
    document.removeEventListener('keydown', bootKey, true);
    var el = bootEl;
    bootEl = null;
    if (!el) return;
    if (i === 1) { if (el.parentNode) el.parentNode.removeChild(el); goClassic(); return; }
    sfx('boot');
    showLogin();
    // Fade the boot screen out over the sign-in screen.
    el.classList.add('is-leaving');
    setTimeout(function () { if (el.parentNode) el.parentNode.removeChild(el); }, calm() ? 0 : 420);
  }
  function goClassic() {
    ss(CLASSIC_KEY, '1');
    ss(SESSION_KEY, null);
    if (apps.portal && apps.portal.confirmEl) apps.portal.confirmEl.hidden = true;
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
  var loginEl, loginState, loginActions, loginSub, loginSlot, loginTime, loginDate, loginTitle, loginTimer;
  function greeting() { var hr = new Date().getHours(); return hr < 5 ? 'Good evening' : hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening'; }
  function tickLogin() {
    if (!loginEl || loginEl.hidden) return;
    var d = new Date();
    loginTime.textContent = d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    loginDate.textContent = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
  }
  function showLogin() {
    phase = 'login';
    ss(SESSION_KEY, null);
    if (startEl && !startEl.hidden) { startEl.hidden = true; }
    body.classList.remove('byog-os-desk');
    if (!loginEl) {
      loginEl = add(h('div', 'byog-os-login'));
      loginEl.id = 'byog-os-login';
      loginEl.setAttribute('role', 'dialog');
      loginEl.setAttribute('aria-label', 'Sign in');
      for (var i = 0; i < 6; i++) loginEl.appendChild(h('span', 'byog-os-bubble byog-os-bubble--' + i));
      var wrapL = h('div', 'byog-os-login-wrap');
      var clock = h('div', 'byog-os-login-clock');
      clock.setAttribute('aria-hidden', 'true');
      loginTime = h('div', 'byog-os-login-time');
      loginDate = h('div', 'byog-os-login-date');
      clock.appendChild(loginTime); clock.appendChild(loginDate);
      wrapL.appendChild(clock);
      var card = h('div', 'byog-os-login-card');
      card.appendChild(svg(ICON.logo, 'byog-os-login-logo'));
      loginTitle = h('h2', 'byog-os-login-title', 'Welcome to Uiohjo OS');
      card.appendChild(loginTitle);
      loginSub = h('p', 'byog-os-login-sub');
      loginSub.setAttribute('aria-live', 'polite');
      card.appendChild(loginSub);
      loginState = h('div', 'byog-os-login-state');
      loginSlot = h('div', 'byog-os-login-slot');
      loginActions = h('div', 'byog-os-login-actions');
      card.appendChild(loginState);
      card.appendChild(loginSlot);
      card.appendChild(loginActions);
      wrapL.appendChild(card);
      loginEl.appendChild(wrapL);
    }
    loginEl.hidden = false;
    loginTitle.textContent = greeting();
    tickLogin();
    clearInterval(loginTimer);
    loginTimer = setInterval(tickLogin, 10000);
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
  var widgetEl, widgetTime, widgetDate, widgetHello, startUser;
  var apps = {};
  var lastPointer = 'mouse';

  // ======================= More programs, settings and shell extras =======================
  // Extra programs (Files, Terminal, Text Editor, ...) are defined in byog-os-apps.js, which lists
  // them in window.__byogOSAppDefs before this script runs. They are ordinary desktop windows.
  var OS = window.BYOG_OS_KERNEL || null;
  var SPECS = {}, ORDER = [];
  var PINNED = {};
  if (OS && OS.registry) {
    OS.registry.register({ id: 'portal', title: 'Game Portal', icon: ICON.pad, category: 'apps', keywords: 'games play html load portal byog', pinned: true, w: 1080, h: 900 });
    OS.registry.register({ id: 'music', title: 'Music Mode', icon: ICON.music, category: 'apps', keywords: 'spotify songs audio player', pinned: true, w: 1100, h: 760 });
    (window.__byogOSAppDefs || []).forEach(function (s) {
      if (s && s.id && !OS.registry.get(s.id)) OS.registry.register(s);
    });
    OS.registry.list().forEach(function (d) {
      ORDER.push(d.id);
      if (d.pinned) PINNED[d.id] = 1;
      if (d.id !== 'portal' && d.id !== 'music' && typeof d.build === 'function') SPECS[d.id] = d;
    });
  } else {
    ORDER = ['portal', 'music'];
    PINNED = { portal: 1, music: 1, files: 1 };
    (window.__byogOSAppDefs || []).forEach(function (s) {
      if (s && s.id && !SPECS[s.id] && s.id !== 'portal' && s.id !== 'music' && typeof s.build === 'function') { SPECS[s.id] = s; ORDER.push(s.id); }
    });
  }
  function appList() { return ORDER.map(function (id) { return apps[id]; }).filter(Boolean); }
  ICON.bell = '<path d="M12 3a6 6 0 0 0-6 6v3.6L4.3 15.5A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.5L18 12.6V9a6 6 0 0 0-6-6zm-2.5 15a2.5 2.5 0 0 0 5 0z"/>';
  ICON.tasks = '<rect x="3" y="4" width="8" height="7" rx="1.5"/><rect x="13" y="4" width="8" height="7" rx="1.5"/><rect x="3" y="13" width="8" height="7" rx="1.5"/><rect x="13" y="13" width="8" height="7" rx="1.5"/>';
  ICON.search = '<circle cx="10.5" cy="10.5" r="6" fill="none" stroke="currentColor" stroke-width="2.2"/><path d="M15 15l5 5" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>';

  // Desktop settings live in OS.prefs (backed by localStorage; sandboxed games cannot read it).
  var SET_KEY = 'byog-os-settings', ICONPOS_KEY = 'byog-os-icons', DESKPOS_KEY = 'byog-os-desktop-items';
  function lsGet(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function lsSet(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  var settings = (OS && OS.prefs) ? OS.prefs.exportSynced() : (lsGet(SET_KEY) || {});
  var setWatchers = [];
  function getSet(k, d) {
    if (OS && OS.prefs) return OS.prefs.get(k, d);
    return settings[k] === undefined ? d : settings[k];
  }
  function setSet(k, v) {
    if (OS && OS.prefs) {
      OS.prefs.set(k, v);
      settings = OS.prefs.exportSynced();
      return;
    }
    settings[k] = v; lsSet(SET_KEY, settings); applySettings();
    setWatchers.forEach(function (f) { try { f(k, v); } catch (e) {} });
  }
  if (OS && OS.prefs) {
    OS.prefs.watch('*', function (val, prev, key) {
      settings = OS.prefs.exportSynced();
      applySettings();
      setWatchers.forEach(function (f) { try { f(key, val); } catch (e) {} });
    });
  }
  var THEMES = [
    { id: 'pink', label: 'Pink', accent: '#ff8fb8', rgb: '255,143,184', soft: '#ffc2d8', a: '195,55,100', b: '106,48,147' },
    { id: 'ocean', label: 'Ocean', accent: '#6cc4ff', rgb: '108,196,255', soft: '#bfe6ff', a: '30,110,200', b: '20,60,140' },
    { id: 'mint', label: 'Mint', accent: '#5fe0b0', rgb: '95,224,176', soft: '#bff5df', a: '20,150,110', b: '15,85,110' },
    { id: 'sunset', label: 'Sunset', accent: '#ffb25f', rgb: '255,178,95', soft: '#ffdcb3', a: '220,105,40', b: '170,40,80' },
    { id: 'violet', label: 'Violet', accent: '#b99bff', rgb: '185,155,255', soft: '#ddd0ff', a: '120,70,220', b: '60,40,150' },
    { id: 'graphite', label: 'Graphite', accent: '#d6d9e4', rgb: '214,217,228', soft: '#eef0f6', a: '110,115,135', b: '55,60,78' }
  ];
  var WALLS = [{ id: 'glow', label: 'Glow' }, { id: 'plain', label: 'Plain' }, { id: 'dots', label: 'Dots' }, { id: 'stripes', label: 'Stripes' }];
  function themeOf(id) { for (var i = 0; i < THEMES.length; i++) if (THEMES[i].id === id) return THEMES[i]; return THEMES[0]; }
  var wallImage = null;
  function applySettings() {
    var t = themeOf(getSet('theme', 'pink')), s = body.style;
    body.classList.toggle('byog-os-themed', t.id !== 'pink');
    if (t.id === 'pink') ['--os-accent', '--os-line', '--os-rgb', '--os-soft', '--os-ga', '--os-gb'].forEach(function (p) { s.removeProperty(p); });
    else {
      s.setProperty('--os-accent', t.accent); s.setProperty('--os-rgb', t.rgb); s.setProperty('--os-soft', t.soft);
      s.setProperty('--os-line', 'rgba(' + t.rgb + ',.45)'); s.setProperty('--os-ga', t.a); s.setProperty('--os-gb', t.b);
    }
    var wall = getSet('wall', 'glow');
    WALLS.forEach(function (w) { body.classList.toggle('byog-os-wall-' + w.id, w.id === wall && w.id !== 'glow'); });
    body.classList.toggle('byog-os-wall-photo', wall === 'photo' && !!wallImage);
    if (deskEl) deskEl.style.backgroundImage = wall === 'photo' && wallImage ? 'url("' + wallImage + '")' : '';
    if (widgetEl) widgetEl.hidden = getSet('widget', true) === false;
    tick();
  }
  function setWallImage(url) { wallImage = url || null; applySettings(); }
  // Light or dark uses the site's existing theme switch (byog-theme.js), so both stay in step.
  function siteLight() { return docEl.classList.contains('byog-light'); }
  function setSiteLight(on) {
    if (siteLight() === !!on) return;
    var tb = $('byog-theme-btn');
    if (tb) tb.click();
    else { docEl.classList.toggle('byog-light', !!on); try { localStorage.setItem('byog-theme', on ? 'light' : 'dark'); } catch (e) {} }
  }

  // ----- Notifications: desktop events only (no push service, nothing leaves the browser) -----
  var notes = [], unread = 0, bellBtn, noteEl, noteList, toastWrap;
  function notify(title, text, icon) {
    var n = { title: String(title), text: text ? String(text) : '', time: new Date(), icon: icon || ICON.bell };
    notes.unshift(n); if (notes.length > 50) notes.pop();
    if (noteEl && !noteEl.hidden) renderNotes(); else { unread++; paintBell(); }
    if (getSet('dnd', false) || phase !== 'desktop' || !toastWrap) return;
    var t = btn('byog-os-ntoast');
    t.appendChild(svg(n.icon));
    var tx = h('span', 'byog-os-ntoast-text');
    tx.appendChild(h('strong', '', n.title));
    if (n.text) tx.appendChild(h('span', '', n.text));
    t.appendChild(tx);
    t.addEventListener('click', function () { t.remove(); showNotes(true); });
    toastWrap.appendChild(t);
    while (toastWrap.children.length > 3) toastWrap.removeChild(toastWrap.firstChild);
    setTimeout(function () { t.classList.add('is-out'); setTimeout(function () { t.remove(); }, calm() ? 0 : 300); }, 4500);
  }
  function paintBell() {
    if (!bellBtn) return;
    var badge = bellBtn.querySelector('.byog-os-badge');
    badge.textContent = unread > 9 ? '9+' : String(unread);
    badge.hidden = !unread;
    bellBtn.setAttribute('aria-label', 'Notifications' + (unread ? ', ' + unread + ' new' : ''));
  }
  function timeText(d) { return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: !getSet('clock24', false) }); }
  function renderNotes() {
    if (!noteList) return;
    noteList.textContent = '';
    if (!notes.length) noteList.appendChild(h('p', 'byog-os-notes-empty', 'No notifications.'));
    notes.forEach(function (n) {
      var row = h('div', 'byog-os-note');
      row.appendChild(svg(n.icon));
      var tx = h('div', 'byog-os-note-text');
      tx.appendChild(h('strong', '', n.title));
      if (n.text) tx.appendChild(h('span', '', n.text));
      row.appendChild(tx);
      row.appendChild(h('time', 'byog-os-note-time', timeText(n.time)));
      noteList.appendChild(row);
    });
  }
  function buildNotes() {
    toastWrap = add(h('div', 'byog-os-ntoasts'));
    toastWrap.setAttribute('aria-live', 'polite');
    noteEl = add(h('div', 'byog-os-flyout byog-os-notes'));
    noteEl.id = 'byog-os-notes';
    noteEl.hidden = true;
    noteEl.setAttribute('role', 'dialog');
    noteEl.setAttribute('aria-label', 'Notifications');
    var head = h('div', 'byog-os-flyout-head');
    head.appendChild(h('strong', '', 'Notifications'));
    var clear = btn('byog-os-linkbtn', 'Clear all');
    clear.id = 'byog-os-notes-clear';
    clear.addEventListener('click', function () { notes = []; renderNotes(); });
    head.appendChild(clear);
    noteEl.appendChild(head);
    var dnd = h('label', 'byog-os-check');
    var dndIn = h('input'); dndIn.type = 'checkbox'; dndIn.id = 'byog-os-dnd';
    dnd.appendChild(dndIn); dnd.appendChild(h('span', '', 'Do not disturb (no pop-ups)'));
    dndIn.addEventListener('change', function () { setSet('dnd', dndIn.checked); });
    setWatchers.push(function () { dndIn.checked = !!getSet('dnd', false); });
    dndIn.checked = !!getSet('dnd', false);
    noteEl.appendChild(dnd);
    noteList = h('div', 'byog-os-notes-list');
    noteEl.appendChild(noteList);
    flyouts.push({ el: noteEl, btn: bellBtn, hide: function () { noteEl.hidden = true; bellBtn.classList.remove('is-active'); } });
  }
  function showNotes(show) {
    if (show === noteEl.hidden) {
      hideFlyouts(noteEl);
      noteEl.hidden = !show;
      bellBtn.classList.toggle('is-active', show);
      if (show) { unread = 0; paintBell(); renderNotes(); sfx('menu'); placeFlyout(noteEl, bellBtn); noteEl.querySelector('button').focus({ preventScroll: true }); }
    }
  }

  // ----- Flyouts (notifications, calendar), pop-up menus and task view -----
  var flyouts = [];
  function hideFlyouts(except) { flyouts.forEach(function (f) { if (f.el !== except && !f.el.hidden) f.hide(); }); }
  function placeFlyout(el, anchor) {
    var r = anchor.getBoundingClientRect(), w = el.offsetWidth;
    el.style.left = Math.max(8, Math.min(vw() - w - 8, r.right - w + 20)) + 'px';
    el.style.bottom = Math.max(8, vh() - r.top + 14) + 'px';
  }
  var calEl, calMonth, calTitle, calGrid, calTime, calDate;
  function buildCalendar(anchor) {
    calEl = add(h('div', 'byog-os-flyout byog-os-cal'));
    calEl.id = 'byog-os-calendar';
    calEl.hidden = true;
    calEl.setAttribute('role', 'dialog');
    calEl.setAttribute('aria-label', 'Calendar');
    calTime = h('div', 'byog-os-cal-time'); calDate = h('div', 'byog-os-cal-date');
    calEl.appendChild(calTime); calEl.appendChild(calDate);
    var head = h('div', 'byog-os-cal-head');
    var prev = btn('byog-os-winbtn', '\u2039', 'Previous month'), next = btn('byog-os-winbtn', '\u203a', 'Next month');
    prev.id = 'byog-os-cal-prev'; next.id = 'byog-os-cal-next';
    calTitle = h('strong', 'byog-os-cal-title');
    calTitle.setAttribute('aria-live', 'polite');
    head.appendChild(prev); head.appendChild(calTitle); head.appendChild(next);
    calEl.appendChild(head);
    calGrid = h('div', 'byog-os-cal-grid');
    calEl.appendChild(calGrid);
    var today = btn('byog-os-linkbtn', 'Today');
    today.addEventListener('click', function () { calMonth = null; paintCal(); });
    calEl.appendChild(today);
    prev.addEventListener('click', function () { shiftCal(-1); });
    next.addEventListener('click', function () { shiftCal(1); });
    flyouts.push({ el: calEl, btn: anchor, hide: function () { calEl.hidden = true; anchor.classList.remove('is-active'); } });
  }
  function shiftCal(n) { var d = calMonth || new Date(); calMonth = new Date(d.getFullYear(), d.getMonth() + n, 1); paintCal(); }
  function paintCal() {
    if (!calEl) return;
    var now = new Date(), m = calMonth || new Date(now.getFullYear(), now.getMonth(), 1);
    calTime.textContent = timeText(now);
    calDate.textContent = now.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
    calTitle.textContent = m.toLocaleDateString([], { month: 'long', year: 'numeric' });
    calGrid.textContent = '';
    var base = new Date(2024, 0, 7); // a Sunday
    for (var i = 0; i < 7; i++) calGrid.appendChild(h('span', 'byog-os-cal-dow', new Date(base.getTime() + i * 864e5).toLocaleDateString([], { weekday: 'narrow' })));
    var first = new Date(m.getFullYear(), m.getMonth(), 1).getDay(), days = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    for (var j = 0; j < first; j++) calGrid.appendChild(h('span', 'byog-os-cal-day is-blank'));
    for (var d = 1; d <= days; d++) {
      var c = h('span', 'byog-os-cal-day', String(d));
      if (m.getFullYear() === now.getFullYear() && m.getMonth() === now.getMonth() && d === now.getDate()) { c.classList.add('is-today'); c.setAttribute('aria-current', 'date'); }
      calGrid.appendChild(c);
    }
  }

  var menuEl = null, menuReturn = null;
  function showMenu(x, y, items, label) {
    hideFlyouts();
    if (!menuEl) {
      menuEl = add(h('div', 'byog-os-menu'));
      menuEl.id = 'byog-os-menu';
      menuEl.setAttribute('role', 'menu');
      if (OS && OS.a11y) OS.a11y.enhanceMenu(menuEl, { onClose: closeMenu });
      else menuEl.addEventListener('keydown', function (e) {
        var l = Array.prototype.slice.call(menuEl.querySelectorAll('button:not([disabled])')), i = l.indexOf(document.activeElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); l[(i + (e.key === 'ArrowDown' ? 1 : l.length - 1)) % l.length].focus(); }
        else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); closeMenu(true); }
      });
      menuEl.addEventListener('contextmenu', function (e) { e.preventDefault(); });
    }
    menuEl.textContent = '';
    menuEl.setAttribute('aria-label', label || 'Menu');
    items.forEach(function (it) {
      if (!it) return;
      if (it === '-') { menuEl.appendChild(h('div', 'byog-os-menu-sep')); return; }
      if (it.swatches) {
        var row = h('div', 'byog-os-menu-swatches');
        row.setAttribute('role', 'group');
        row.setAttribute('aria-label', 'Desktop theme');
        THEMES.forEach(function (t) {
          var s = btn('byog-os-swatch', null, t.label + ' theme');
          s.style.setProperty('--sw', t.accent);
          s.setAttribute('aria-pressed', String(getSet('theme', 'pink') === t.id));
          s.title = t.label;
          s.setAttribute('data-theme', t.id);
          s.addEventListener('click', function () { closeMenu(true); setSet('theme', t.id); });
          row.appendChild(s);
        });
        menuEl.appendChild(row);
        return;
      }
      var b = btn('byog-os-menu-item', it.label);
      b.setAttribute('role', 'menuitem');
      if (it.disabled) b.disabled = true;
      b.addEventListener('click', function () { closeMenu(true); it.fn(); });
      menuEl.appendChild(b);
    });
    menuReturn = document.activeElement;
    menuEl.hidden = false;
    var w = menuEl.offsetWidth, hh = menuEl.offsetHeight;
    menuEl.style.left = Math.max(6, Math.min(x, vw() - w - 6)) + 'px';
    menuEl.style.top = Math.max(6, Math.min(y, vh() - hh - 6)) + 'px';
    var f = menuEl.querySelector('button:not([disabled])');
    if (f) f.focus({ preventScroll: true });
    sfx('menu');
  }
  function closeMenu(restore) {
    if (!menuEl || menuEl.hidden) return;
    menuEl.hidden = true;
    if (restore && menuReturn && menuReturn.focus && document.contains(menuReturn)) menuReturn.focus({ preventScroll: true });
  }
  document.addEventListener('pointerdown', function (e) {
    if (menuEl && !menuEl.hidden && !menuEl.contains(e.target)) closeMenu();
    flyouts.forEach(function (f) { if (!f.el.hidden && !f.el.contains(e.target) && !(f.btn && f.btn.contains(e.target))) f.hide(); });
  }, true);
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    flyouts.forEach(function (f) { if (!f.el.hidden) { f.hide(); if (f.btn) f.btn.focus({ preventScroll: true }); } });
  });

  // Task view: every open window as a card. Alt+backquote (the key above Tab) switches like Alt+Tab.
  var tvEl, tvGrid, tvList = [], tvSel = 0, tvAlt = false, tvBtn;
  function openTaskView(alt) {
    if (OS && OS.wm) {
      if (alt) return OS.wm.openAltTab({ holdAlt: true });
      return OS.wm.openTaskView();
    }
    hideFlyouts(); closeMenu();
    if (!tvEl) {
      tvEl = add(h('div', 'byog-os-taskview'));
      tvEl.id = 'byog-os-taskview';
      tvEl.setAttribute('role', 'dialog');
      tvEl.setAttribute('aria-label', 'Task view');
      tvEl.tabIndex = -1;
      tvEl.appendChild(h('p', 'byog-os-taskview-head', 'Open windows'));
      tvGrid = h('div', 'byog-os-taskview-grid');
      tvEl.appendChild(tvGrid);
      tvEl.appendChild(h('p', 'byog-os-taskview-hint', 'Alt + \u0060 switches windows. Esc closes.'));
      tvEl.addEventListener('pointerdown', function (e) { if (e.target === tvEl || e.target === tvGrid) closeTaskView(); });
      tvEl.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTaskView(true); }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') { e.preventDefault(); tvSel = (tvSel + 1) % Math.max(1, tvList.length); paintTv(true); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') { e.preventDefault(); tvSel = (tvSel + tvList.length - 1) % Math.max(1, tvList.length); paintTv(true); }
      });
    }
    tvList = appList().filter(function (a) { return a.open && !a.closeTok; }).sort(function (a, b) {
      if (!!a.min !== !!b.min) return a.min ? 1 : -1;
      return (b.z || 0) - (a.z || 0);
    });
    tvAlt = !!alt;
    tvSel = alt && tvList.length > 1 ? 1 : 0;
    tvEl.hidden = false;
    paintTv(true);
    if (!alt) sfx('menu');
  }
  function paintTv(focus) {
    tvGrid.textContent = '';
    if (!tvList.length) tvGrid.appendChild(h('p', 'byog-os-taskview-empty', 'No open windows. Open a program from the desktop or the Start menu.'));
    tvList.forEach(function (a, i) {
      var card = h('div', 'byog-os-tv-card' + (i === tvSel ? ' is-selected' : ''));
      var open = btn('byog-os-tv-open');
      open.setAttribute('data-app', a.id);
      open.appendChild(svg(a.icon));
      open.appendChild(h('strong', '', a.title));
      open.appendChild(h('span', '', a.min ? 'Minimized' : (a.max ? 'Maximized' : 'Open')));
      open.addEventListener('click', function () { pickTv(i); });
      var x = btn('byog-os-tv-close', null, 'Close ' + a.title);
      x.appendChild(svg(ICON.close));
      x.addEventListener('click', function () { closeTaskView(); closeWin(a); });
      card.appendChild(open); card.appendChild(x);
      tvGrid.appendChild(card);
      if (focus && i === tvSel) open.focus({ preventScroll: true });
    });
    if (focus && !tvList.length) tvEl.focus({ preventScroll: true });
  }
  function pickTv(i) { var a = tvList[i]; closeTaskView(); if (a) a.launch(); }
  function closeTaskView(restore) {
    if (OS && OS.wm) { OS.wm.closeTaskView(restore); OS.wm.closeAltTab(); return; }
    if (!tvEl || tvEl.hidden) return; tvEl.hidden = true; tvAlt = false; if (restore && tvBtn) tvBtn.focus({ preventScroll: true });
  }
  function stepTaskView(e) {
    if (OS && OS.wm) { OS.wm.stepAltTab(e && e.shiftKey ? -1 : 1); return; }
    if (!tvEl || tvEl.hidden) openTaskView(true);
    else { tvSel = (tvSel + (e && e.shiftKey ? tvList.length - 1 : 1)) % Math.max(1, tvList.length); paintTv(true); }
  }
  if (!OS || !OS.keys) {
    document.addEventListener('keydown', function (e) {
      if (phase !== 'desktop' || !e.altKey || e.ctrlKey || e.metaKey || (e.code !== 'Backquote' && e.key !== '\u0060')) return;
      e.preventDefault();
      stepTaskView(e);
    }, true);
  }
  document.addEventListener('keyup', function (e) {
    if (tvAlt && e.key === 'Alt' && tvEl && !tvEl.hidden) { tvAlt = false; pickTv(tvSel); }
  }, true);

  // ----- Window snapping: drag a title bar to the left or right edge (half screen) or the top (maximize) -----
  var snapEl;
  function snapZone(x, y) {
    if (OS && OS.wm) return OS.wm.detectSnapZone(x, y);
    return x <= 6 ? 'left' : x >= vw() - 6 ? 'right' : y <= 4 ? 'max' : null;
  }
  function showSnap(where) {
    if (OS && OS.wm) { OS.wm.showSnapPreview(where); return; }
    if (!snapEl) { snapEl = add(h('div', 'byog-os-snap')); snapEl.setAttribute('aria-hidden', 'true'); }
    snapEl.hidden = !where;
    if (!where) return;
    var W = vw(), H = vh() - dockSpace(), s = snapEl.style;
    s.left = (where === 'right' ? Math.round(W / 2) : 0) + 'px'; s.top = '0px';
    s.width = (where === 'max' ? W : Math.round(W / 2)) + 'px'; s.height = H + 'px';
  }
  function snapWin(app, where) {
    if (OS && OS.wm) { OS.wm.snap(app, where); return; }
    if (isNarrow() || !app.open) return;
    if (where === 'max') { if (!app.max) toggleMax(app); return; }
    if (app.max) { app.max = false; app.bMax.setAttribute('aria-label', 'Maximize ' + app.title); }
    if (!app.snapped) app.snapped = { w: app.geo.w, h: app.geo.h };
    var W = vw(), H = vh() - dockSpace(), half = Math.round(W / 2);
    app.geo = { x: where === 'left' ? 0 : half, y: 0, w: where === 'left' ? half : W - half, h: H };
    app.frame.setAttribute('data-snap', where);
    place(app); focusWin(app);
  }
  function unsnap(app, px) {
    if (OS && OS.wm) return OS.wm.unsnap(app, px);
    if (!app.snapped) return false;
    var rel = (px - app.geo.x) / Math.max(1, app.geo.w);
    app.geo.w = app.snapped.w; app.geo.h = app.snapped.h;
    app.geo.x = Math.round(px - rel * app.geo.w);
    app.snapped = null;
    app.frame.removeAttribute('data-snap');
    return true;
  }
  function winMenu(app, x, y) {
    if (OS && OS.wm) { showMenu(x, y, OS.wm.buildWindowMenuItems(app), app.title + ' window'); return; }
    var n = isNarrow();
    showMenu(x, y, [
      { label: 'Snap to left half', fn: function () { snapWin(app, 'left'); }, disabled: n },
      { label: 'Snap to right half', fn: function () { snapWin(app, 'right'); }, disabled: n },
      { label: app.max ? 'Restore' : 'Maximize', fn: function () { toggleMax(app); }, disabled: n },
      { label: 'Minimize', fn: function () { minimize(app); } },
      '-',
      { label: 'Close', fn: function () { closeWin(app); } }
    ], app.title + ' window');
  }

  // ----- Desktop icons can be dragged to any spot on a grid; positions are saved -----
  var iconsEl, ICW = 98, ICH = 102;
  function iconRows() { return Math.max(1, Math.floor((iconsEl.clientHeight + 6) / ICH)); }
  function iconCols() { return Math.max(1, Math.floor((iconsEl.clientWidth + 6) / ICW)); }
  function freeCell(taken, rows) {
    for (var c = 0; c < 200; c++) for (var r = 0; r < rows; r++) if (!taken[c + ',' + r]) return [c, r];
    return [0, 0];
  }
  function layoutIcons() {
    if (!iconsEl) return;
    var pos = lsGet(ICONPOS_KEY) || {}, deskPos = lsGet(DESKPOS_KEY) || {}, free = (!!Object.keys(pos).length || !!Object.keys(deskPos).length) && !isNarrow();
    iconsEl.classList.toggle('is-free', free);
    var list = Array.prototype.slice.call(iconsEl.querySelectorAll('.byog-os-icon'));
    if (!free) { list.forEach(function (b) { b.style.left = ''; b.style.top = ''; }); return; }
    var rows = iconRows(), cols = iconCols(), taken = {}, fixed = {};
    list.forEach(function (b) {
      var p = b.getAttribute('data-entry-id') ? deskPos[b.getAttribute('data-entry-id')] : pos[b.getAttribute('data-app')];
      if (p && p[1] < rows && p[0] < cols && !taken[p[0] + ',' + p[1]]) { taken[p[0] + ',' + p[1]] = b; fixed[b.id] = p; }
    });
    list.forEach(function (b) {
      var p = fixed[b.id] || freeCell(taken, rows);
      taken[p[0] + ',' + p[1]] = b;
      b.style.left = p[0] * ICW + 'px'; b.style.top = p[1] * ICH + 'px';
    });
  }
  function saveIcons() {
    var pos = {}, deskPos = {};
    Array.prototype.forEach.call(iconsEl.querySelectorAll('.byog-os-icon'), function (b) {
      var id = b.getAttribute('data-entry-id'), app = b.getAttribute('data-app'), cell = [Math.round(b.offsetLeft / ICW), Math.round(b.offsetTop / ICH)];
      if (id) deskPos[id] = cell; else if (app) pos[app] = cell;
    });
    lsSet(ICONPOS_KEY, pos);
    lsSet(DESKPOS_KEY, deskPos);
  }
  function resetIcons() { lsSet(ICONPOS_KEY, null); lsSet(DESKPOS_KEY, null); layoutIcons(); }
  function iconDrag(b, e) {
    if (e.pointerType !== 'mouse' || e.button !== 0 || isNarrow()) return;
    var sx = e.clientX, sy = e.clientY, dragging = false, ox = 0, oy = 0, cr, from;
    var filePath = b.classList.contains('byog-os-file-icon') ? b.getAttribute('data-path') : null;
    var hoverDropEl = null;
    function clearHoverDrop() {
      if (hoverDropEl) { hoverDropEl.classList.remove('is-drop-target', 'is-drop-invalid', 'is-drop-copy'); hoverDropEl = null; }
    }
    function findFilesDropTarget(x, y) {
      if (!filePath || !document.elementsFromPoint) return null;
      var els = document.elementsFromPoint(x, y);
      for (var i = 0; i < els.length; i++) {
        var el = els[i];
        if (el === b || b.contains(el)) continue;
        var win = el.closest && el.closest('.byog-os-win');
        if (!win) continue;
        var target = el.closest('[data-byog-drop-dir]');
        if (target && target.getAttribute('data-byog-drop-dir')) return target;
        return null;
      }
      return null;
    }
    function mv(ev) {
      if (!dragging) {
        if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 6) return;
        dragging = true;
        if (!iconsEl.classList.contains('is-free')) { saveIcons(); layoutIcons(); }
        cr = iconsEl.getBoundingClientRect();
        from = [Math.round(b.offsetLeft / ICW), Math.round(b.offsetTop / ICH)];
        ox = sx - cr.left - b.offsetLeft; oy = sy - cr.top - b.offsetTop;
        b.classList.add('is-dragging'); body.classList.add('byog-os-dragging');
        selectIcon(b);
      }
      b.style.left = (ev.clientX - cr.left - ox) + 'px';
      b.style.top = (ev.clientY - cr.top - oy) + 'px';
      if (filePath && window.__byogOSFilesOps) {
        var Ops = window.__byogOSFilesOps;
        var target = findFilesDropTarget(ev.clientX, ev.clientY);
        if (target !== hoverDropEl) clearHoverDrop();
        if (target) {
          hoverDropEl = target;
          var destDir = target.getAttribute('data-byog-drop-dir');
          var mode = Ops.dnd.modeFromEvent(ev);
          var check = Ops.validateTransfer(window.__byogOSFS, [filePath], destDir, mode);
          target.classList.remove('is-drop-target', 'is-drop-invalid', 'is-drop-copy');
          if (check.ok && !check.noop) {
            target.classList.add('is-drop-target');
            if (mode === 'copy') target.classList.add('is-drop-copy');
          } else if (!check.ok) {
            target.classList.add('is-drop-invalid');
          }
        }
      }
    }
    function up(ev) {
      window.removeEventListener('pointermove', mv);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      if (!dragging) return;
      b.classList.remove('is-dragging'); body.classList.remove('byog-os-dragging');
      b._dragEnd = Date.now();
      var dropTarget = hoverDropEl || (ev ? findFilesDropTarget(ev.clientX, ev.clientY) : null);
      clearHoverDrop();
      if (filePath && dropTarget && window.__byogOSFilesOps && window.__byogOSFS) {
        var Ops = window.__byogOSFilesOps;
        var destDir = dropTarget.getAttribute('data-byog-drop-dir');
        var mode = Ops.dnd.modeFromEvent(ev);
        // Snap icon back to its grid slot cleanly before transfer runs.
        b.style.left = from[0] * ICW + 'px'; b.style.top = from[1] * ICH + 'px';
        Ops.dnd.executeDrop(window.__byogOSFS, [filePath], destDir, mode, function (res) {
          if (!res || res.noop || !res.transferred || !res.transferred.length) return;
          var destName = destDir === '/' ? 'Home' : Ops.base(destDir);
          notify(res.mode === 'copy' ? 'Copied' : 'Moved', Ops.base(res.transferred[0].to) + ' ' + (res.mode === 'copy' ? 'copied' : 'moved') + ' to ' + destName + '.', ICON.files);
        }, function (err) {
          notify('Could not ' + mode + ' item', err && err.message || String(err), ICON.files);
        });
        return;
      }
      var c = Math.min(iconCols() - 1, Math.max(0, Math.round(b.offsetLeft / ICW)));
      var r = Math.min(iconRows() - 1, Math.max(0, Math.round(b.offsetTop / ICH)));
      Array.prototype.forEach.call(iconsEl.querySelectorAll('.byog-os-icon'), function (o) {
        if (o !== b && Math.round(o.offsetLeft / ICW) === c && Math.round(o.offsetTop / ICH) === r) { o.style.left = from[0] * ICW + 'px'; o.style.top = from[1] * ICH + 'px'; }
      });
      b.style.left = c * ICW + 'px'; b.style.top = r * ICH + 'px';
      saveIcons();
    }
    window.addEventListener('pointermove', mv);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
  }
  // Desktop right-click menu: View, Sort by, Refresh, New, Display settings and Personalize, then the original items.
  function deskSub(x, y, label, items) { showMenu(x, y, items.concat(['-', { label: '‹ Back', fn: function () { deskMenu(x, y); } }]), label); }
  function deskSort(by) {
    var list = Array.prototype.slice.call(iconsEl.querySelectorAll('.byog-os-icon'));
    function nm(b) { return (b.textContent || '').trim().toLowerCase(); }
    list.sort(function (a, b) {
      if (by === 'type') { var ta = a.classList.contains('byog-os-shortcut') ? 1 : 0, tb = b.classList.contains('byog-os-shortcut') ? 1 : 0; if (ta !== tb) return ta - tb; }
      return nm(a) < nm(b) ? -1 : nm(a) > nm(b) ? 1 : 0;
    });
    list.forEach(function (b) { iconsEl.appendChild(b); });
    resetIcons();
  }
  function deskSettings(cat) { openApp('settings'); if (window.__byogW10 && window.__byogW10.settingsCat) window.__byogW10.settingsCat(cat); }
  function deskMenu(x, y) {
    var sz = getSet('iconSize', 'm');
    showMenu(x, y, [
      { label: 'View ›', fn: function () { deskSub(x, y, 'View', [
        { label: (sz === 'l' ? '• ' : '') + 'Large icons', fn: function () { setSet('iconSize', 'l'); if (OS && OS.desktop) OS.desktop.setIconSize('large'); } },
        { label: (sz === 'm' ? '• ' : '') + 'Medium icons', fn: function () { setSet('iconSize', 'm'); if (OS && OS.desktop) OS.desktop.setIconSize('medium'); } },
        { label: (sz === 's' ? '• ' : '') + 'Small icons', fn: function () { setSet('iconSize', 's'); if (OS && OS.desktop) OS.desktop.setIconSize('small'); } },
        '-',
        { label: (OS && OS.prefs && OS.prefs.get('desktop.showIcons', true) === false ? 'Show' : 'Hide') + ' desktop icons', fn: function () { if (OS && OS.desktop) OS.desktop.setShowIcons(OS.prefs.get('desktop.showIcons', true) === false); } },
        { label: 'Auto arrange icons', fn: function () { resetIcons(); if (OS && OS.desktop) OS.desktop.arrangeIcons('name'); } },
        { label: (getSet('widget', true) !== false ? 'Hide' : 'Show') + ' desktop clock card', fn: function () { setSet('widget', getSet('widget', true) === false); } }
      ]); } },
      { label: 'Sort by ›', fn: function () { deskSub(x, y, 'Sort by', [
        { label: 'Name', fn: function () { deskSort('name'); } },
        { label: 'Item type', fn: function () { deskSort('type'); } }
      ]); } },
      { label: 'Refresh', fn: function () { renderDesktopEntries(); if (iconsEl) { iconsEl.style.opacity = '0'; setTimeout(function () { iconsEl.style.opacity = ''; }, 120); } } },
      '-',
      { label: 'New ›', fn: function () { deskSub(x, y, 'New', [
        apps.files && { label: 'Folder', fn: createDesktopFolder },
        apps.editor && { label: 'Text Document', fn: createDesktopTextFile },
        window.__byogOSGameShortcuts ? window.__byogOSGameShortcuts.deskMenuItems()[0] : null
      ]); } },
      '-',
      OS && OS.desktop && { label: 'Add widget ›', fn: function () { deskSub(x, y, 'Add widget', [
        { label: 'Clock widget', fn: function () { OS.desktop.addWidget('clock'); } },
        { label: 'Calendar widget', fn: function () { OS.desktop.addWidget('calendar'); } },
        { label: 'Sticky Note', fn: function () { OS.desktop.addWidget('sticky'); } },
        { label: 'Folder Preview (/Documents)', fn: function () { OS.desktop.addWidget('folder-preview', { data: { path: '/Documents' } }); } }
      ]); } },
      OS && OS.search && { label: 'Global Search (Alt+Space)', fn: function () { OS.search.open(); } },
      apps.settings && { label: 'Display settings', fn: function () { deskSettings('system'); } },
      apps.settings && { label: 'Personalize', fn: function () { deskSettings('personalization'); } },
      '-',
      apps.files && { label: 'Open Files', fn: function () { apps.files.launch(); } },
      apps.editor && { label: 'New text document', fn: createDesktopTextFile },
      apps.files && { label: 'New folder', fn: createDesktopFolder },
      window.__byogOSFilesOps && window.__byogOSFilesOps.clipboard.hasItems() && { label: 'Paste to Desktop', fn: function () {
        var Ops = window.__byogOSFilesOps, clip = Ops.clipboard.get();
        Ops.performTransfer(window.__byogOSFS, clip.paths, '/Desktop', { mode: clip.mode === 'cut' ? 'move' : 'copy' }).then(function (res) {
          if (clip.mode === 'cut') Ops.clipboard.clear();
          if (res && !res.noop && res.transferred.length) notify(res.mode === 'copy' ? 'Copied' : 'Moved', res.transferred.length === 1 ? Ops.base(res.transferred[0].to) + ' placed on Desktop.' : res.transferred.length + ' items placed on Desktop.', ICON.files);
        }).catch(function (err) { notify('Could not paste', err && err.message || String(err), ICON.files); });
      } },
      window.__byogOSGameShortcuts ? window.__byogOSGameShortcuts.deskMenuItems()[0] : null,
      '-',
      { label: 'Arrange icons', fn: resetIcons },
      { label: 'Task view', fn: function () { openTaskView(); } },
      '-',
      { swatches: true },
      { label: siteLight() ? 'Use dark theme' : 'Use light theme', fn: function () { setSiteLight(!siteLight()); } },
      apps.settings && { label: 'Settings', fn: function () { apps.settings.launch(); } }
    ], 'Desktop');
  }
  function createDesktopFolder() {
    var fs = window.__byogOSFS; if (!fs) return;
    var suggested = fs.uniqueName('/Desktop', 'New folder').slice('/Desktop/'.length);
    desktopDialog({ title: 'New folder', value: suggested, action: 'Create' }).then(function (value) {
      var name = desktopName(value); if (name == null) return;
      try { fs.mkdir('/Desktop/' + name).then(function () { notify('Folder created', name + ' was added to Desktop.', ICON.files); }).catch(function (e) { notify('Could not create folder', e.message || String(e), ICON.files); }); }
      catch (e) { notify('Could not create folder', e.message || String(e), ICON.files); }
    });
  }
  function createDesktopTextFile() {
    var fs = window.__byogOSFS; if (!fs) return;
    var suggested = fs.uniqueName('/Desktop', 'Untitled.txt').slice('/Desktop/'.length);
    desktopDialog({ title: 'New text document', value: suggested, action: 'Create' }).then(function (value) {
      var name = desktopName(value); if (name == null) return;
      if (fs.exists('/Desktop/' + name)) { notify('Name already used', 'Choose a different name for the text document.', ICON.files); return; }
      try { fs.create('/Desktop/' + name, '', 'text/plain').then(function (n) { if (apps.editor) openApp('editor', { path: n.path }); }).catch(function (e) { notify('Could not create document', e.message || String(e), ICON.files); }); }
      catch (e) { notify('Could not create document', e.message || String(e), ICON.files); }
    });
  }
  function desktopDialog(opts) {
    return new Promise(function (resolve) {
      var back = h('div', 'byog-os-dlg'), card = h('form', 'byog-os-dlg-card');
      card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true');
      card.appendChild(h('h3', '', opts.title));
      if (opts.text) card.appendChild(h('p', '', opts.text));
      var input = null;
      if (opts.value !== undefined) { input = h('input', 'byog-os-input'); input.value = opts.value; input.setAttribute('aria-label', opts.title); card.appendChild(input); }
      var actions = h('div', 'byog-os-dlg-actions'), cancel = btn('byog-os-btn byog-os-btn--ghost', 'Cancel'), yes = btn('byog-os-btn', opts.action || 'OK');
      cancel.type = 'button'; yes.type = 'submit'; actions.appendChild(cancel); actions.appendChild(yes); card.appendChild(actions); back.appendChild(card); deskEl.appendChild(back);
      function done(ok) { back.remove(); resolve(ok ? (input ? input.value : true) : null); }
      cancel.addEventListener('click', function () { done(false); });
      card.addEventListener('submit', function (e) { e.preventDefault(); done(true); });
      card.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done(false); } });
      setTimeout(function () { if (input) { input.focus(); input.select(); } else yes.focus(); }, 0);
    });
  }
  function desktopName(value) {
    if (value == null) return null;
    var name = String(value).trim();
    if (!name || name === '.' || name === '..' || name.length > 120 || /[\/\\\x00-\x1f]/.test(name)) { notify('Invalid name', 'Use a name without slashes and keep it under 120 characters.', ICON.files); return null; }
    return name;
  }
  // Game shortcuts: the Game Portal window fills the screen above the dock.
  function fitPortal() {
    var p = apps.portal;
    if (!p || !p.open) return;
    if (p.min) p.launch();
    if (!p.max) { p.max = true; p.bMax.setAttribute('aria-label', 'Restore ' + p.title); }
    place(p); focusWin(p);
  }
  function openApp(id, arg) { if (phase === 'desktop' && apps[id]) apps[id].launch(arg); }
  // What the extra programs get to use. Only this page's code sees it; games run in the sandboxed iframe.
  var api = {
    h: h, btn: btn, svg: svg, ICON: ICON, sfx: sfx, notify: notify, open: openApp,
    close: function (id, force) { if (apps[id]) closeWin(apps[id], force); },
    get: getSet, set: setSet, watch: function (f) { setWatchers.push(f); },
    sfxOn: function () { return sfxOn; }, setSfx: function (on) { setSfx(on); },
    themes: THEMES, walls: WALLS, setWallImage: setWallImage,
    siteLight: siteLight, setSiteLight: setSiteLight,
    resetIcons: resetIcons, user: acctUser, account: function () { return acct; },
    showMenu: showMenu, narrow: isNarrow,
    programs: function () { return appList().map(function (a) { return { id: a.id, title: a.title }; }); },
    // Runs a game file through the portal's own file picker, so it loads exactly like a picked file (sandboxed iframe).
    playFile: function (file, fitScreen) {
      var inp = $('game-file-input');
      if (!inp || typeof DataTransfer === 'undefined') return false;
      try { var dt = new DataTransfer(); dt.items.add(file); inp.files = dt.files; } catch (e) { return false; }
      apps.portal.launch();
      if (fitScreen) fitPortal();
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    }
  };  window.__byogOSDesk = api; // read by the desktop look script (js/byog-os-win10.js); games can't reach it (sandboxed iframe)

  function enterDesktop(resumed) {
    restorePanel();
    waitingForSignIn = false;
    if (loginEl) loginEl.hidden = true;
    clearInterval(loginTimer);
    phase = 'desktop';
    ss(SESSION_KEY, 'desktop');
    if (resumed !== true) sfx('welcome');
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
    deskEl.setAttribute('role', 'application');
    deskEl.setAttribute('aria-label', 'Uiohjo OS Desktop');
    var icons = h('div', 'byog-os-icons');
    icons.setAttribute('role', 'list');
    deskEl.appendChild(icons);
    // A calm welcome card with the time, like a desktop widget.
    widgetEl = h('div', 'byog-os-widget');
    widgetEl.setAttribute('aria-hidden', 'true');
    widgetTime = h('div', 'byog-os-widget-time');
    widgetDate = h('div', 'byog-os-widget-date');
    widgetHello = h('div', 'byog-os-widget-hello');
    var tip = h('div', 'byog-os-widget-tip');
    tip.appendChild(h('span', 'byog-os-hint-keys', 'Double-click Game Portal to play, or pick a program from the dock.'));
    tip.appendChild(h('span', 'byog-os-hint-touch', 'Tap Game Portal to play, or pick a program from the dock.'));
    widgetEl.appendChild(widgetTime); widgetEl.appendChild(widgetDate); widgetEl.appendChild(widgetHello); widgetEl.appendChild(tip);
    deskEl.appendChild(widgetEl);
    // Clicking empty desktop clears the icon selection.
    deskEl.addEventListener('pointerdown', function (e) { if (!e.target.closest('.byog-os-icon')) selectIcon(null); });

    apps.portal = makeApp('portal', 'Game Portal', ICON.pad);
    apps.music = makeApp('music', 'Music Mode', ICON.music);
    ORDER.forEach(function (id) { if (!apps[id]) apps[id] = makeApp(id, SPECS[id].title, SPECS[id].icon); });
    iconsEl = icons;
    if (window.__byogOSFilesOps) {
      deskEl.setAttribute('data-byog-drop-dir', '/Desktop');
      window.__byogOSFilesOps.dnd.bindDropTarget(deskEl, '/Desktop', {
        guard: function (e) { return !e.target.closest('.byog-os-win'); },
        onSuccess: function (res) {
          if (!res || res.noop || !res.transferred || !res.transferred.length) return;
          var Ops = window.__byogOSFilesOps;
          var n = res.transferred.length;
          notify(res.mode === 'copy' ? 'Copied to Desktop' : 'Moved to Desktop', n === 1 ? Ops.base(res.transferred[0].to) + ' is now on Desktop.' : n + ' items are now on Desktop.', ICON.files);
        },
        onError: function (err) { notify('Could not drop on Desktop', err && err.message || String(err), ICON.files); }
      });
    }
    deskEl.addEventListener('contextmenu', function (e) {
      if (e.target.closest('.byog-os-icon')) return;
      e.preventDefault(); selectIcon(null); deskMenu(e.clientX, e.clientY);
    });
    deskEl.addEventListener('keydown', function (e) {
      if ((e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) && !e.target.closest('.byog-os-icon')) { e.preventDefault(); deskMenu(40, 40); }
    });

    appList().forEach(function (app) {
      var b = btn('byog-os-icon');
      b.classList.add('byog-os-app-icon');
      b.setAttribute('data-app', app.id);
      b.id = 'byog-os-icon-' + app.id;
      b.setAttribute('role', 'listitem');
      b.setAttribute('aria-label', 'Open ' + app.title);
      b.appendChild(svg(app.icon));
      b.appendChild(h('span', 'byog-os-icon-label', app.title));
      b.addEventListener('pointerdown', function (e) { lastPointer = e.pointerType || 'mouse'; iconDrag(b, e); });
      b.addEventListener('contextmenu', function (e) {
        e.preventDefault(); selectIcon(b);
        showMenu(e.clientX, e.clientY, [{ label: 'Open', fn: function () { selectIcon(null); app.launch(); } }, '-', { label: 'Arrange icons', fn: resetIcons }], app.title);
      });
      b.addEventListener('click', function (e) {
        if (b._dragEnd && Date.now() - b._dragEnd < 400) return; // the end of a drag, not a click
        // Mouse: one click selects, double-click opens, like a desktop. Touch, pen and keyboard: one tap or Enter.
        if (lastPointer !== 'mouse' || e.detail === 0 || isNarrow()) { selectIcon(null); app.launch(); }
        else if (e.detail === 1) { if (!b.classList.contains('is-selected')) sfx('select'); selectIcon(b); }
      });
      b.addEventListener('dblclick', function () { if (b._dragEnd && Date.now() - b._dragEnd < 400) return; selectIcon(null); app.launch(); });
      icons.appendChild(b);
    });
    renderDesktopEntries();
    if (window.__byogOSFS) {
      window.__byogOSFS.ready(renderDesktopEntries);
      window.__byogOSFS.watch(renderDesktopEntries);
      if (window.__byogOSFilesOps) window.__byogOSFilesOps.clipboard.watch(function () {
        if (!iconsEl) return;
        var Ops = window.__byogOSFilesOps;
        Array.prototype.forEach.call(iconsEl.querySelectorAll('.byog-os-file-icon'), function (b) {
          b.classList.toggle('is-cut', Ops.clipboard.isCut(b.getAttribute('data-path')));
        });
      });
    }
    // Dock
    dockEl = add(h('nav', 'byog-os-dock'));
    dockEl.id = 'byog-os-dock';
    dockEl.setAttribute('aria-label', 'Dock');
    var start = btn('byog-os-dock-btn byog-os-dock-start', null, 'Start menu');
    start.id = 'byog-os-start-btn';
    start.setAttribute('aria-haspopup', 'true');
    start.setAttribute('aria-expanded', 'false');
    start.appendChild(svg(ICON.logo));
    start.setAttribute('data-tip', 'Start');
    dockEl.appendChild(start);
    tvBtn = btn('byog-os-dock-btn byog-os-dock-tasks', null, 'Task view');
    tvBtn.id = 'byog-os-taskview-btn';
    tvBtn.setAttribute('data-tip', 'Task view');
    tvBtn.appendChild(svg(ICON.tasks));
    tvBtn.addEventListener('click', function () {
      var el = $('byog-os-taskview');
      if (el && !el.hidden) closeTaskView(); else openTaskView();
    });
    dockEl.appendChild(tvBtn);
    dockEl.appendChild(h('span', 'byog-os-dock-sep'));
    var dockApps = h('div', 'byog-os-dock-apps');
    dockEl.appendChild(dockApps);
    appList().forEach(function (app) {
      var b = btn('byog-os-dock-btn byog-os-dock-app' + (PINNED[app.id] ? ' is-pinned' : ''), null, app.title);
      b.id = 'byog-os-dock-' + app.id;
      b.setAttribute('data-tip', app.title);
      b.appendChild(svg(app.icon));
      b.appendChild(h('span', 'byog-os-dock-dot'));
      b.addEventListener('click', function () {
        if (OS && OS.wm) OS.wm.hideDockPreview(true);
        app.dockClick();
      });
      b.addEventListener('pointerenter', function () {
        if (OS && OS.wm) OS.wm.showDockPreview(app.id, b);
      });
      b.addEventListener('pointerleave', function () {
        if (OS && OS.wm) OS.wm.hideDockPreview(false);
      });
      b.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        if (OS && OS.wm) OS.wm.hideDockPreview(true);
        var r = b.getBoundingClientRect();
        var items = [];
        if (app.open) {
          items.push({ label: app.min ? 'Restore' : 'Minimize', fn: function () { if (app.min) app.launch(); else minimize(app); } });
          if (OS && OS.wm && app.id !== 'portal' && app.id !== 'music') {
            items.push({ label: 'New ' + app.title + ' window', fn: function () { OS.wm.openNewWindow(app.id); } });
          }
          items.push({ label: 'Close window', fn: function () { closeWin(app); } });
        } else {
          items.push({ label: 'Open ' + app.title, fn: function () { app.launch(); } });
        }
        if (OS && OS.launcher) {
          var isPin = OS.launcher.isPinned(app.id);
          items.push('-');
          items.push({ label: isPin ? 'Unpin from Dock' : 'Pin to Dock', fn: function () { if (isPin) OS.launcher.unpin(app.id); else OS.launcher.pin(app.id); } });
        }
        showMenu(r.left, r.top - 8 - 150, items, app.title);
      });
      app.dockBtn = b;
      dockApps.appendChild(b);
    });
    dockEl.appendChild(h('span', 'byog-os-dock-sep'));
    chipEl = btn('byog-os-dock-chip');
    chipEl.id = 'byog-os-account-chip';
    chipEl.addEventListener('click', openAccount);
    var snd = btn('byog-os-dock-btn byog-os-dock-sound');
    snd.id = 'byog-os-sound-btn';
    function paintSnd() {
      snd.textContent = '';
      snd.appendChild(svg(sfxOn ? ICON.sound : ICON.mute));
      snd.setAttribute('aria-pressed', String(sfxOn));
      snd.setAttribute('aria-label', 'Sound effects');
      snd.setAttribute('data-tip', sfxOn ? 'Sound effects on' : 'Sound effects off');
    }
    sfxButtons.push(paintSnd);
    paintSnd();
    snd.addEventListener('click', function () { setSfx(!sfxOn); });
    bellBtn = btn('byog-os-dock-btn byog-os-dock-bell', null, 'Notifications');
    bellBtn.id = 'byog-os-bell';
    bellBtn.setAttribute('data-tip', 'Notifications');
    bellBtn.appendChild(svg(ICON.bell));
    var badge = h('span', 'byog-os-badge'); badge.hidden = true;
    bellBtn.appendChild(badge);
    bellBtn.addEventListener('click', function () { showNotes(noteEl.hidden); });
    dockEl.appendChild(bellBtn);
    dockEl.appendChild(snd);
    dockEl.appendChild(chipEl);
    clockEl = h('time', 'byog-os-clock');
    var clockBtn = btn('byog-os-clock-btn', null, 'Calendar');
    clockBtn.id = 'byog-os-clock-btn';
    clockBtn.appendChild(clockEl);
    dockEl.appendChild(clockBtn);
    buildNotes();
    buildCalendar(clockBtn);
    clockBtn.addEventListener('click', function () {
      var show = calEl.hidden;
      hideFlyouts(calEl);
      calEl.hidden = !show;
      clockBtn.classList.toggle('is-active', show);
      if (show) { calMonth = null; paintCal(); sfx('menu'); placeFlyout(calEl, clockBtn); $('byog-os-cal-prev').focus({ preventScroll: true }); }
    });
    tick();
    setInterval(tick, 15000);

    // Start menu
    startEl = add(h('div', 'byog-os-start'));
    startEl.id = 'byog-os-start';
    startEl.hidden = true;
    startEl.setAttribute('role', 'menu');
    startEl.setAttribute('aria-label', 'Start menu');
    startUser = h('div', 'byog-os-start-user');
    startEl.appendChild(startUser);
    var sWrap = h('div', 'byog-os-start-search');
    sWrap.appendChild(svg(ICON.search));
    var sIn = h('input', 'byog-os-start-input');
    sIn.id = 'byog-os-start-search';
    sIn.type = 'search';
    sIn.placeholder = 'Search programs and settings';
    sIn.setAttribute('aria-label', 'Search the Start menu');
    sIn.autocomplete = 'off';
    sWrap.appendChild(sIn);
    startEl.appendChild(sWrap);
    var sNone = h('p', 'byog-os-start-empty', 'No matches.');
    sNone.hidden = true;
    function startItems(visibleOnly) {
      return Array.prototype.slice.call(startEl.querySelectorAll('.byog-os-start-item')).filter(function (b) { return !visibleOnly || !b.hidden; });
    }
    function filterStart() {
      var words = sIn.value.toLowerCase().split(/\s+/).filter(Boolean), any = false;
      startItems().forEach(function (b) {
        var k = (b.textContent + ' ' + (b.getAttribute('data-k') || '')).toLowerCase();
        var m = words.every(function (w) { return k.indexOf(w) !== -1; });
        b.hidden = !m; if (m) any = true;
      });
      Array.prototype.forEach.call(startEl.querySelectorAll('.byog-os-start-head'), function (x) { x.hidden = words.length > 0; });
      sNone.hidden = any;
    }
    sIn.addEventListener('input', filterStart);
    sIn.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); var f = startItems(true)[0]; if (f) f.click(); }
      else if (e.key === 'ArrowDown') { e.preventDefault(); e.stopPropagation(); var g = startItems(true)[0]; if (g) g.focus(); }
      else if (e.key === 'Escape' && sIn.value) { e.preventDefault(); e.stopPropagation(); sIn.value = ''; filterStart(); }
    });
    function item(icon, text, fn, keepOpen, kw) {
      var b = btn('byog-os-start-item');
      if (kw) b.setAttribute('data-k', kw);
      b.setAttribute('role', 'menuitem');
      b.appendChild(svg(icon));
      var label = h('span', '', text);
      b.appendChild(label);
      b.addEventListener('click', function () { if (!keepOpen) toggleStart(false, true); fn(b, label); });
      startEl.appendChild(b);
      return b;
    }
    startEl.appendChild(h('p', 'byog-os-start-head', 'Programs'));
    (OS && OS.registry ? OS.registry.list({ start: true }) : ORDER.map(function (id) { return SPECS[id] || { id: id, title: apps[id].title, icon: apps[id].icon, group: 'apps' }; })).forEach(function (d) {
      if (!apps[d.id] || d.group === 'system') return;
      var b = item(d.icon, d.title, function () { apps[d.id].launch(); }, false, d.keywords);
      b.setAttribute('data-app', d.id);
    });
    startEl.appendChild(h('p', 'byog-os-start-head', 'System'));
    (OS && OS.registry ? OS.registry.list({ start: true }) : ORDER.map(function (id) { return SPECS[id]; }).filter(Boolean)).forEach(function (d) {
      if (!apps[d.id] || d.group !== 'system') return;
      var b = item(d.icon, d.title, function () { apps[d.id].launch(); }, false, d.keywords);
      b.setAttribute('data-app', d.id);
    });
    item(ICON.tasks, 'Task view', function () { openTaskView(); }, false, 'windows switch open alt').setAttribute('data-start-action', 'taskview');
    item(ICON.user, 'Account', openAccount, false, 'sign in login user profile').setAttribute('data-start-action', 'account');
    item(ICON.lock, 'Back to sign-in screen', function () { showLogin(); }).setAttribute('data-start-action', 'signin');
    item(ICON.page, 'Classic site (no desktop)', goClassic).setAttribute('data-start-action', 'classic');
    var sndItem = item(sfxOn ? ICON.sound : ICON.mute, '', function () { setSfx(!sfxOn); }, true);
    sndItem.setAttribute('data-start-action', 'sfx');
    sndItem.setAttribute('role', 'menuitemcheckbox');
    sfxButtons.push(function () {
      sndItem.setAttribute('aria-checked', String(sfxOn));
      sndItem.firstChild.replaceWith(svg(sfxOn ? ICON.sound : ICON.mute));
      sndItem.lastChild.textContent = 'Sound effects: ' + (sfxOn ? 'On' : 'Off');
    });
    sfxButtons[sfxButtons.length - 1]();
    item(ICON.power, 'Restart', function () { ss(SESSION_KEY, null); location.reload(); }, false, 'reboot reload').setAttribute('data-start-action', 'restart');
    startEl.appendChild(sNone);
    var sm = startEl.querySelectorAll('.byog-os-start-item');
    sm[sm.length - 2].setAttribute('data-k', 'audio sound mute volume');
    start.addEventListener('click', function () { toggleStart(startEl.hidden); });
    startEl.addEventListener('keydown', function (e) {
      var list = startItems(true);
      var i = list.indexOf(document.activeElement);
      if (e.target === sIn) { if (e.key === 'Tab') toggleStart(false); return; }
      if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) { sIn.focus(); return; } // type to search
      if (!list.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        var n = list.length, j = i < 0 ? 0 : (i + (e.key === 'ArrowDown' ? 1 : n - 1)) % n;
        list[j].focus();
      } else if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); list[e.key === 'Home' ? 0 : list.length - 1].focus(); }
      else if (e.key === 'Tab') toggleStart(false);
    });
    document.addEventListener('pointerdown', function (e) {
      if (!startEl.hidden && !startEl.contains(e.target) && !start.contains(e.target)) toggleStart(false);
    }, true);
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !startEl.hidden) { toggleStart(false); start.focus(); } });
    function toggleStart(show, quiet) {
      if (startEl.hidden === !show) return;
      startEl.hidden = !show;
      start.setAttribute('aria-expanded', String(show));
      start.classList.toggle('is-active', show);
      if (!show && sIn.value) { sIn.value = ''; filterStart(); }
      if (show) { hideFlyouts(); paintStartUser(); sfx('menu'); var f = startEl.querySelector('.byog-os-start-item'); if (f) f.focus(); }
      else if (!quiet) { /* closing by clicking away: no sound */ }
    }

    window.addEventListener('resize', function () { syncNarrow(); placeAll(); layoutIcons(); });
    if (narrowMQ && narrowMQ.addEventListener) narrowMQ.addEventListener('change', function () { syncNarrow(); placeAll(); layoutIcons(); });
    applySettings();
    layoutIcons();
    sfxButtons.push(function () { setWatchers.forEach(function (f) { try { f('sfx'); } catch (e) {} }); });
    ORDER.forEach(function (id) { if (SPECS[id] && SPECS[id].ready) { try { SPECS[id].ready(apps[id], api); } catch (e) {} } });
    // Game shortcuts (byog-os-shortcuts.js) put their icons next to the program icons.
    attachShortcuts();
    if (OS && OS.a11y) {
      deskRoving = OS.a11y.rovingTabindex(icons, '.byog-os-icon', { orientation: 'both' });
      dockRoving = OS.a11y.rovingTabindex(dockApps, '.byog-os-dock-app', { orientation: 'horizontal' });
    }
    if (OS && OS.registry) {
      OS.registry.setLauncher(function (id, arg) {
        if (phase === 'desktop' && apps[id]) apps[id].launch(arg);
      });
    }
    if (OS && OS.keys) {
      function focusedApp() {
        if (OS && OS.wm) return OS.wm.getFocused();
        return appList().filter(function (a) { return a.open && !a.min && a.frame.classList.contains('is-focused'); })[0] || null;
      }
      OS.keys.setContextProvider(function () {
        var fa = focusedApp();
        return { scope: fa ? (fa.id === 'files' ? 'files' : 'window') : 'desktop', app: fa };
      });
      OS.keys.registerCommand({ id: 'os.taskView', title: 'Switch windows (Task view)', category: 'Windows', defaultChord: 'Alt+`', scope: 'global', allowInInput: true, run: function (ctx, ev) { stepTaskView(ev); } });
      OS.keys.registerCommand({ id: 'os.startMenu', title: 'Toggle Start menu', category: 'Navigation', defaultChord: 'Alt+S', scope: 'global', run: function () { toggleStart(startEl.hidden); if (!startEl.hidden && sIn) setTimeout(function () { sIn.focus({ preventScroll: true }); }, 0); } });
      OS.keys.registerCommand({ id: 'os.openFiles', title: 'Open Files', category: 'Apps', defaultChord: 'Alt+E', scope: 'global', run: function () { if (apps.files) apps.files.launch(); } });
      OS.keys.registerCommand({ id: 'os.openSettings', title: 'Open Settings', category: 'Apps', defaultChord: 'Alt+I', scope: 'global', run: function () { if (apps.settings) apps.settings.launch(); } });
      OS.keys.registerCommand({ id: 'os.openBrowser', title: 'Open Browser', category: 'Apps', defaultChord: 'Alt+B', scope: 'global', run: function () { if (apps.browser) apps.browser.launch(); } });
      OS.keys.registerCommand({ id: 'os.closeWindow', title: 'Close active window', category: 'Windows', defaultChord: 'Alt+W', scope: 'global', run: function () { var fa = focusedApp(); if (fa) closeWin(fa); } });
      OS.keys.registerCommand({ id: 'os.minimizeWindow', title: 'Minimize active window', category: 'Windows', defaultChord: 'Alt+M', scope: 'global', run: function () { var fa = focusedApp(); if (fa) minimize(fa); } });
      OS.keys.registerCommand({ id: 'os.focusDesktop', title: 'Focus Desktop icons', category: 'Navigation', defaultChord: 'Alt+D', scope: 'global', run: function () { var f = iconsEl && (iconsEl.querySelector('.byog-os-icon[tabindex="0"]') || iconsEl.querySelector('.byog-os-icon')); if (f) { f.focus({ preventScroll: true }); if (OS.a11y) OS.a11y.announce('Desktop focused'); } } });
      OS.keys.registerCommand({ id: 'os.focusDock', title: 'Focus Taskbar / Dock', category: 'Navigation', defaultChord: 'Alt+T', scope: 'global', run: function () { var f = dockEl && (dockEl.querySelector('.byog-os-dock-app[tabindex="0"]') || dockEl.querySelector('.byog-os-dock-btn')); if (f) { f.focus({ preventScroll: true }); if (OS.a11y) OS.a11y.announce('Taskbar focused'); } } });
      OS.keys.registerCommand({ id: 'os.desktopMenu', title: 'Open Desktop menu', category: 'Navigation', defaultChord: 'Shift+F10', scope: 'desktop', run: function () { deskMenu(40, 40); } });
      OS.keys.registerCommand({ id: 'os.toggleHighContrast', title: 'Toggle High-Contrast mode', category: 'Accessibility', defaultChord: 'Alt+Shift+H', scope: 'global', run: function () { if (!OS.prefs) return; var next = !OS.prefs.get('a11y.highContrast', false); OS.prefs.set('a11y.highContrast', next); if (OS.a11y) OS.a11y.announce('High-contrast mode ' + (next ? 'enabled' : 'disabled')); } });
      OS.keys.registerCommand({ id: 'os.windowMoveLeft', title: 'Snap active window left (keyboard)', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+ArrowLeft', scope: 'global', run: function () { var fa = focusedApp(); if (fa) { snapWin(fa, 'left'); if (OS.a11y) OS.a11y.announce(fa.title + ' snapped left'); } } });
      OS.keys.registerCommand({ id: 'os.windowMoveRight', title: 'Snap active window right (keyboard)', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+ArrowRight', scope: 'global', run: function () { var fa = focusedApp(); if (fa) { snapWin(fa, 'right'); if (OS.a11y) OS.a11y.announce(fa.title + ' snapped right'); } } });
      OS.keys.registerCommand({ id: 'os.windowMoveUp', title: 'Maximize / restore active window (keyboard)', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+ArrowUp', scope: 'global', run: function () { var fa = focusedApp(); if (fa) { toggleMax(fa); if (OS.a11y) OS.a11y.announce(fa.title + (fa.max ? ' maximized' : ' restored')); } } });
      OS.keys.registerCommand({ id: 'os.windowMoveDown', title: 'Restore / minimize active window (keyboard)', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+ArrowDown', scope: 'global', run: function () { var fa = focusedApp(); if (!fa) return; if (fa.max) { toggleMax(fa); if (OS.a11y) OS.a11y.announce(fa.title + ' restored'); } else { minimize(fa); } } });
      OS.keys.registerCommand({ id: 'os.dockMoveLeft', title: 'Move focused Dock item left', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+,', scope: 'global', run: function () {
        var cur = document.activeElement;
        if (!cur || !cur.classList || !cur.classList.contains('byog-os-dock-app') || !cur.previousElementSibling) return;
        cur.parentNode.insertBefore(cur, cur.previousElementSibling);
        cur.focus({ preventScroll: true });
        if (OS.a11y) OS.a11y.announce((cur.getAttribute('aria-label') || 'Item') + ' moved left in taskbar');
      } });
      OS.keys.registerCommand({ id: 'os.dockMoveRight', title: 'Move focused Dock item right', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+.', scope: 'global', run: function () {
        var cur = document.activeElement;
        if (!cur || !cur.classList || !cur.classList.contains('byog-os-dock-app') || !cur.nextElementSibling) return;
        cur.parentNode.insertBefore(cur.nextElementSibling, cur);
        cur.focus({ preventScroll: true });
        if (OS.a11y) OS.a11y.announce((cur.getAttribute('aria-label') || 'Item') + ' moved right in taskbar');
      } });
      function activeFilePaths() {
        var fRoot = document.querySelector('.byog-os-files');
        if (fRoot && fRoot._filesApi && fRoot._filesApi.getSelectedPaths) {
          var p = fRoot._filesApi.getSelectedPaths();
          if (p && p.length) return p;
        }
        var selDesk = iconsEl && iconsEl.querySelector('.byog-os-file-icon.is-selected');
        return selDesk && selDesk.getAttribute('data-path') ? [selDesk.getAttribute('data-path')] : [];
      }
      OS.keys.registerCommand({ id: 'files.moveToFolder', title: 'Move selected files to folder (keyboard)', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+M', scope: 'global', run: function () { if (OS.a11y) OS.a11y.openTransferDialog({ mode: 'move', paths: activeFilePaths() }); } });
      OS.keys.registerCommand({ id: 'files.copyToFolder', title: 'Copy selected files to folder (keyboard)', category: 'Keyboard DnD', defaultChord: 'Alt+Shift+C', scope: 'global', run: function () { if (OS.a11y) OS.a11y.openTransferDialog({ mode: 'copy', paths: activeFilePaths() }); } });
    }
    if (OS && OS.wm) {
      OS.wm.init({
        vw: vw, vh: vh, dockSpace: dockSpace, isNarrow: isNarrow,
        dockEl: dockEl, site: site, sfx: sfx, hideFlyouts: hideFlyouts,
        minimize: minimize, closeWin: closeWin,
        createSecondaryWindow: function (appId, winId, num) {
          if (!SPECS[appId]) return null;
          return makeApp(appId, SPECS[appId].title + ' (' + num + ')', SPECS[appId].icon, { winId: winId, num: num, baseTitle: SPECS[appId].title });
        }
      });
    }
    if (OS && OS.desktop) {
      OS.desktop.init({ layoutIcons: layoutIcons, showMenu: showMenu, notify: function (t, m) { notify(t, m, ICON.settings); } });
    }
    if (OS && OS.launcher) {
      OS.launcher.init({ showMenu: showMenu, toggleStart: toggleStart });
    }
    if (OS && OS.search) {
      OS.search.init();
    }
    if (OS && OS.events) OS.events.emit('desktop:ready', {});
  }
  var deskRoving = null, dockRoving = null;
  function renderDesktopEntries() {
    if (!iconsEl || !window.__byogOSFS) return;
    var fs = window.__byogOSFS;
    Array.prototype.forEach.call(iconsEl.querySelectorAll('.byog-os-file-icon'), function (b) { b.remove(); });
    fs.list('/Desktop').forEach(function (node) {
      var name = node.path.slice('/Desktop/'.length), b = btn('byog-os-icon byog-os-file-icon');
      b.setAttribute('data-entry-id', node.id || node.path);
      b.setAttribute('data-path', node.path);
      b.setAttribute('role', 'listitem');
      b.setAttribute('aria-label', 'Open ' + name);
      b.title = name;
      b.appendChild(svg(fs.iconFor(node)));
      b.appendChild(h('span', 'byog-os-icon-label', name));
      b.addEventListener('pointerdown', function (e) { lastPointer = e.pointerType || 'mouse'; iconDrag(b, e); });
      b.addEventListener('click', function (e) {
        if (b._dragEnd && Date.now() - b._dragEnd < 400) return;
        if (lastPointer !== 'mouse' || e.detail === 0 || isNarrow()) { selectIcon(null); fs.openNode(node.path); }
        else if (e.detail === 1) selectIcon(b);
      });
      b.addEventListener('dblclick', function () { if (!(b._dragEnd && Date.now() - b._dragEnd < 400)) { selectIcon(null); fs.openNode(node.path); } });
      if (window.__byogOSFilesOps && window.__byogOSFilesOps.clipboard.isCut(node.path)) b.classList.add('is-cut');
      b.addEventListener('dragstart', function (e) {
        if (window.__byogOSFilesOps) window.__byogOSFilesOps.dnd.start([node.path], 'desktop', e);
      });
      b.addEventListener('contextmenu', function (e) {
        e.preventDefault(); selectIcon(b);
        var Ops = window.__byogOSFilesOps;
        var hasClip = Ops && Ops.clipboard.hasItems();
        showMenu(e.clientX, e.clientY, [
          { label: 'Open', fn: function () { fs.openNode(node.path); } }, '-',
          Ops && { label: 'Copy', fn: function () { Ops.clipboard.set('copy', [node.path]); } },
          Ops && { label: 'Cut', fn: function () { Ops.clipboard.set('cut', [node.path]); } },
          Ops && node.type === 'dir' && hasClip && { label: 'Paste into ' + name, fn: function () {
            var clip = Ops.clipboard.get();
            Ops.performTransfer(fs, clip.paths, node.path, { mode: clip.mode === 'cut' ? 'move' : 'copy' }).then(function (res) {
              if (clip.mode === 'cut') Ops.clipboard.clear();
              if (res && !res.noop && res.transferred.length) notify(res.mode === 'copy' ? 'Copied' : 'Moved', res.transferred.length + (res.transferred.length === 1 ? ' item' : ' items') + ' transferred to ' + name + '.', ICON.files);
            }).catch(function (err) { notify('Could not paste', err && err.message || String(err), ICON.files); });
          } },
          Ops && '-',
          { label: 'Rename', fn: function () {
            desktopDialog({ title: 'Rename item', value: name, action: 'Rename' }).then(function (value) {
              var renamed = desktopName(value); if (renamed == null) return;
              try { fs.move(node.path, '/Desktop/' + renamed).catch(function (err) { notify('Could not rename item', err.message || String(err), ICON.files); }); }
              catch (err) { notify('Could not rename item', err.message || String(err), ICON.files); }
            });
          } },
          { label: 'Delete', fn: function () {
            desktopDialog({ title: 'Delete item?', text: '“' + name + '” will be removed from this browser.', action: 'Delete' }).then(function (ok) {
              if (!ok) return;
              try { fs.remove(node.path, true).then(function () { notify('Deleted', name + ' was removed.', ICON.files); }).catch(function (err) { notify('Could not delete item', err.message || String(err), ICON.files); }); }
              catch (err) { notify('Could not delete item', err.message || String(err), ICON.files); }
            });
          } }
        ], name);
      });
      iconsEl.appendChild(b);
    });
    layoutIcons();
  }
  // A reload in the same tab goes straight to the desktop while byog-os.js runs, before
  // byog-os-shortcuts.js (loaded after it) exists, so that script calls this again itself.
  var shortcutsAttached = false;
  function attachShortcuts() {
    if (shortcutsAttached || !built || !window.__byogOSGameShortcuts) return;
    shortcutsAttached = true;
    {
      try {
        window.__byogOSGameShortcuts.attach({
          icons: iconsEl, btn: btn, svg: svg, sfx: sfx, notify: notify, showMenu: showMenu, iconDrag: iconDrag,
          selectIcon: selectIcon, layoutIcons: layoutIcons, narrow: isNarrow,
          pointer: function (t) { if (t) lastPointer = t; return lastPointer; },
          onDesktop: function () { return phase === 'desktop'; },
          playFile: api.playFile
        });
      } catch (e) { if (window.console) console.warn('Game shortcuts failed to attach', e); }
    }
  }

  function tick() {
    if (!clockEl) return;
    var d = new Date();
    clockEl.textContent = timeText(d);
    clockEl.title = d.toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' });
    if (widgetTime) { widgetTime.textContent = clockEl.textContent; widgetDate.textContent = clockEl.title; }
  }
  function selectIcon(b) {
    if (!deskEl) return;
    Array.prototype.forEach.call(deskEl.querySelectorAll('.byog-os-icon'), function (x) { x.classList.toggle('is-selected', x === b); });
  }
  function paintStartUser() {
    if (!startUser) return;
    var u = acctUser();
    startUser.textContent = '';
    startUser.appendChild(h('span', 'byog-os-avatar byog-os-avatar--sm', u ? String(u.username || '?').charAt(0).toUpperCase() : ''));
    if (!u) startUser.firstChild.appendChild(svg(ICON.user));
    var txt = h('div', 'byog-os-start-user-text');
    txt.appendChild(h('strong', '', u ? u.username : 'Guest'));
    txt.appendChild(h('span', '', acct === 'ready' ? (u ? 'Signed in' : 'Not signed in') : (acct === 'checking' ? 'Checking accounts\u2026' : 'Accounts offline')));
    startUser.appendChild(txt);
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
    if (widgetHello) widgetHello.textContent = greeting() + (u ? ', ' + u.username : '') + '.';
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
  function dockSpace() { return isNarrow() ? 48 : 40; } // taskbar height (Windows 10-style look)

  function makeApp(id, title, icon, opts) {
    opts = opts || {};
    var winId = opts.winId || id;
    var isSecondary = !!opts.winId;
    var app = { id: winId, appId: id, baseTitle: opts.baseTitle || title, title: title, icon: icon, open: false, min: false, max: false, geo: null, isSecondary: isSecondary };
    var frame = h('section', 'byog-os-win');
    frame.id = isSecondary ? ('byog-os-win-' + id + '-' + opts.num) : ('byog-os-win-' + id);
    frame.setAttribute('data-app-id', id);
    frame.setAttribute('data-win-id', winId);
    frame.setAttribute('role', 'region');
    frame.setAttribute('aria-label', title);
    frame.hidden = true;
    frame.tabIndex = -1;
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
    bMax.addEventListener('click', function () { toggleMax(app); });
    bClose.addEventListener('click', function () { closeWin(app); });
    bar.addEventListener('dblclick', function (e) { if (!e.target.closest('button') && !isNarrow()) toggleMax(app); });
    app.bMax = bMax;
    frame.addEventListener('pointerdown', function () { focusWin(app); }, true);

    // Drag by the title bar (not when maximized/fullscreen or on a phone). Shift+Drag over another titlebar groups windows.
    bar.addEventListener('pointerdown', function (e) {
      if (e.target.closest('button') || app.max || app.fullscreen || isNarrow() || e.button > 0) return;
      e.preventDefault();
      var sx = e.clientX, sy = e.clientY, g0 = { x: app.geo.x, y: app.geo.y }, zone = null, moved = false, groupTarget = null;
      body.classList.add('byog-os-dragging');
      function clearGroupHi() {
        if (groupTarget && groupTarget.frame) groupTarget.frame.classList.remove('is-group-target');
        groupTarget = null;
      }
      function mv(ev) {
        if (!moved) {
          if (Math.abs(ev.clientX - sx) + Math.abs(ev.clientY - sy) < 3) return;
          moved = true;
          if (unsnap(app, sx)) g0.x = app.geo.x;
        }
        app.geo.x = g0.x + ev.clientX - sx;
        app.geo.y = g0.y + ev.clientY - sy;
        place(app);
        if (OS && OS.wm) OS.wm.syncGroupGeometry(app);
        clearGroupHi();
        if (ev.shiftKey && OS && OS.wm && !app.pip) {
          var hit = OS.wm.listWindows({ visible: true }).filter(function (w) {
            if (w === app || w.pip) return false;
            var tb = w.frame.querySelector('.byog-os-titlebar');
            if (!tb) return false;
            var r = tb.getBoundingClientRect();
            return ev.clientX >= r.left && ev.clientX <= r.right && ev.clientY >= r.top && ev.clientY <= r.bottom;
          })[0];
          if (hit) { groupTarget = hit; hit.frame.classList.add('is-group-target'); showSnap(null); zone = null; return; }
        }
        zone = app.pip ? null : snapZone(ev.clientX, ev.clientY);
        showSnap(zone);
      }
      function up() {
        body.classList.remove('byog-os-dragging');
        showSnap(null);
        var gt = groupTarget;
        clearGroupHi();
        if (gt && OS && OS.wm) { OS.wm.groupWindows(gt, app); }
        else if (zone) { snapWin(app, zone); zone = null; }
        else if (moved && OS && OS.wm) { OS.wm.saveBounds(app); }
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
        window.removeEventListener('pointercancel', up);
      }
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
      window.addEventListener('pointercancel', up);
    });
    grip.addEventListener('pointerdown', function (e) {
      if (app.max || app.fullscreen || isNarrow()) return;
      e.preventDefault();
      var sx = e.clientX, sy = e.clientY, g0 = { w: app.geo.w, h: app.geo.h };
      app.snapped = null; app.snapZone = null; frame.removeAttribute('data-snap');
      body.classList.add('byog-os-dragging');
      function mv(ev) {
        app.geo.w = Math.max(app.minW || 320, g0.w + ev.clientX - sx);
        app.geo.h = Math.max(app.minH || 220, g0.h + ev.clientY - sy);
        place(app);
        if (OS && OS.wm) OS.wm.syncGroupGeometry(app);
      }
      function up() {
        body.classList.remove('byog-os-dragging');
        if (OS && OS.wm) OS.wm.saveBounds(app);
        window.removeEventListener('pointermove', mv);
        window.removeEventListener('pointerup', up);
      }
      window.addEventListener('pointermove', mv);
      window.addEventListener('pointerup', up);
    });

    app.launch = function (arg) {
      var wasHidden = frame.hidden || !!app.closeTok, fromMin = app.open && app.min && !app.closeTok;
      app.closeTok = null;
      if (!app.open) {
        app.open = true;
        if (OS && OS.wm) app.workspaceId = OS.wm.getActiveWorkspace().id;
        if (!app.geo) {
          if (!(OS && OS.wm && OS.wm.restoreBounds(app))) app.geo = defaultGeo(id);
        }
        if (app.onOpen) app.onOpen();
      } else if (OS && OS.wm && !OS.wm.isOnActiveWs(app) && !app.pip) {
        OS.wm.switchWorkspace(app.workspaceId);
      }
      app.min = false;
      frame.hidden = false;
      focusWin(app);
      place(app);
      sync(app);
      if (wasHidden) {
        if (OS && OS.events) OS.events.emit('window:open', { id: app.id, appId: app.appId || app.id, title: app.title, restored: !!fromMin });
        if (OS && OS.a11y) OS.a11y.announce(app.title + (fromMin ? ' restored' : ' opened'));
        sfx(fromMin ? 'restore' : 'open');
        if (fromMin) animate(winEls(app), [{ transform: 'scale(.12)', opacity: 0 }, { transform: 'none', opacity: 1 }], 240, dockPoint(app));
        else animate(winEls(app), [{ transform: 'translateY(10px) scale(.94)', opacity: 0 }, { transform: 'none', opacity: 1 }], 210, framePoint(app));
      }
      if (arg !== undefined && app.onArg) app.onArg(arg);
    };
    app.dockClick = function () {
      if (!app.open || app.min) app.launch();
      else if (app.z === zTop) minimize(app);
      else focusWin(app);
    };
    app.sync = function () { sync(app); };
    if (id === 'portal') setupPortal(app);
    else if (id === 'music') setupMusic(app);
    else {
      frame.classList.add('byog-os-win--app', 'byog-os-win--' + id);
      try { SPECS[id].build(app, api); } catch (e) { winBody.textContent = 'This program could not start.'; }
    }
    bar.addEventListener('contextmenu', function (e) { e.preventDefault(); winMenu(app, e.clientX, e.clientY); });
    if (OS && OS.wm) OS.wm.registerWindow(app);
    return app;
  }
  function defaultGeo(id) {
    var W = vw(), H = vh() - dockSpace();
    if (id === 'portal') {
      var w = Math.min(1080, W - 140), hh = Math.min(H - 40, 900);
      return { x: Math.max(110, Math.round((W - w) / 2) + 40), y: 20, w: w, h: hh };
    }
    if (SPECS[id]) {
      var n = ORDER.indexOf(id) - 2, sw = Math.min(SPECS[id].w || 720, W - 40), sh = Math.min(SPECS[id].h || 480, H - 40);
      return { x: Math.max(10, Math.min(W - sw - 10, 150 + (n % 6) * 36)), y: Math.max(10, Math.min(H - sh - 10, 30 + (n % 6) * 30)), w: sw, h: sh };
    }
    var mw = Math.min(1100, W - 140), mh = Math.min(760, H - 40);
    return { x: Math.max(110, Math.round((W - mw) / 2) + 50), y: 24, w: mw, h: mh };
  }
  function focusWin(app) {
    if (OS && OS.wm) { OS.wm.focus(app); return; }
    if (app.z !== zTop || !app.z) { zTop += 2; app.z = zTop; }
    if (zTop > 80) {
      var open = appList().sort(function (a, b) { return (a.z || 0) - (b.z || 0); });
      zTop = 28;
      open.forEach(function (a) { zTop += 2; a.z = zTop; a.frame.style.zIndex = a.z; if (a.open) place(a); });
    }
    app.frame.style.zIndex = app.z;
    appList().forEach(function (a) { a.frame.classList.toggle('is-focused', a === app); });
    place(app);
    if (OS && OS.events) OS.events.emit('window:focus', { id: app.id, title: app.title });
  }
  // The window frame plus the original element shown over its body, so they animate together.
  function winEls(app) {
    if (app.id === 'portal') return [app.frame, body.classList.contains('byog-os-portal-show') ? site : null];
    if (app.id !== 'music') return [app.frame];
    return [app.frame, musicInWin && body.classList.contains('byog-os-music-show') ? $('music-overlay') : null];
  }
  function framePoint(app) { var r = app.frame.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }
  function dockPoint(app) {
    var r = app.dockBtn && app.dockBtn.getBoundingClientRect();
    return r && r.width ? [r.left + r.width / 2, r.top + r.height / 2] : [vw() / 2, vh()];
  }
  function toggleMax(app) {
    if (OS && OS.wm) { OS.wm.toggleMax(app); return; }
    app.max = !app.max;
    app.bMax.setAttribute('aria-label', (app.max ? 'Restore ' : 'Maximize ') + app.title);
    place(app); focusWin(app);
  }
  function minimize(app, quiet) {
    if (!app.open || app.min) return;
    if (app.fullscreen && OS && OS.wm) OS.wm.exitFullscreen(app);
    app.min = true;
    if (app.confirmEl) app.confirmEl.hidden = true;
    if (quiet) {
      app.frame.hidden = true; sync(app);
      if (OS && OS.events) OS.events.emit('window:minimize', { id: app.id, title: app.title });
      return;
    }
    sfx('min');
    animate(winEls(app), [{ transform: 'none', opacity: 1 }, { transform: 'scale(.12)', opacity: 0 }], 220, dockPoint(app), function () {
      if (!app.min) return; // restored again during the animation
      app.frame.hidden = true; sync(app); focusNext(app);
    });
    if (app.dockBtn) { app.dockBtn.classList.add('is-min'); }
    if (OS && OS.events) OS.events.emit('window:minimize', { id: app.id, title: app.title });
    if (OS && OS.a11y) OS.a11y.announce(app.title + ' minimized');
  }
  function closeWin(app, force) {
    if (!app.open || app.closeTok) return;
    if (!force && app.beforeClose && app.beforeClose() === false) return;
    if (app.confirmEl) app.confirmEl.hidden = true;
    if (app.fullscreen && OS && OS.wm) OS.wm.exitFullscreen(app);
    if (app.pip && OS && OS.wm) OS.wm.exitPip(app);
    if (app.groupId && OS && OS.wm) OS.wm.ungroupWindow(app.id);
    sfx('close');
    var tok = app.closeTok = {};
    animate(winEls(app), [{ transform: 'none', opacity: 1 }, { transform: 'scale(.96)', opacity: 0 }], 160, framePoint(app), function () {
      if (app.closeTok !== tok) return; // reopened during the animation
      app.closeTok = null;
      app.open = false; app.min = false; app.frame.hidden = true;
      if (app.onClose) app.onClose();
      if (app.isSecondary) {
        if (OS && OS.wm) OS.wm.unregisterWindow(app.id);
        if (app.frame && app.frame.parentNode) app.frame.parentNode.removeChild(app.frame);
      }
      sync(app); focusNext(app);
      if (OS && OS.events) OS.events.emit('window:close', { id: app.id, title: app.title });
      if (OS && OS.a11y) OS.a11y.announce(app.title + ' closed');
    });
  }
  // After a window goes away, focus the window under it, or the closed program's desktop icon.
  function focusNext(app) {
    if (OS && OS.wm) { OS.wm.focusNext(app); return; }
    var a = document.activeElement;
    var lost = !a || a === body || app.frame.contains(a) || (app.id === 'portal' && site.contains(a)) || a.closest('[hidden]');
    var next = appList().filter(function (x) { return x && x !== app && x.open && !x.min; })
      .sort(function (x, y) { return (y.z || 0) - (x.z || 0); })[0];
    if (next) { focusWin(next); if (lost) next.frame.focus({ preventScroll: true }); }
    else if (lost) { var ic = $('byog-os-icon-' + app.id); if (ic) ic.focus({ preventScroll: true }); }
  }
  function sync(app) {
    if (OS && OS.wm) {
      OS.wm.updateDockBadges(app.appId || app.id);
      var vis = app.open && !app.min && OS.wm.isOnActiveWs(app) && !app.frame.classList.contains('is-group-hidden');
      if (app.onVisibility) app.onVisibility(vis);
      return;
    }
    if (app.dockBtn) {
      app.dockBtn.classList.toggle('is-running', app.open);
      app.dockBtn.classList.toggle('is-min', app.open && app.min);
    }
    if (app.onVisibility) app.onVisibility(app.open && !app.min);
  }
  function place(app) {
    if (OS && OS.wm) { OS.wm.place(app); return; }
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
  function placeAll() {
    if (OS && OS.wm) { OS.wm.placeAll(); return; }
    appList().forEach(function (a) { if (a && a.open) place(a); });
  }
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
    // The page sits over the window rather than inside it, so clicks and focus on it raise the window.
    function raise() { if (phase === 'desktop' && app.open && !app.min && app.z !== zTop) focusWin(app); }
    site.addEventListener('pointerdown', raise, true);
    site.addEventListener('focusin', raise);

    // Closing the window while a game runs asks first, instead of leaving the game playing out of sight.
    var cf = add(h('div', 'byog-os-confirm'));
    cf.id = 'byog-os-confirm';
    cf.hidden = true;
    cf.setAttribute('role', 'alertdialog');
    cf.setAttribute('aria-modal', 'true');
    cf.setAttribute('aria-labelledby', 'byog-os-confirm-title');
    var card = h('div', 'byog-os-confirm-card');
    card.appendChild(svg(ICON.pad, 'byog-os-confirm-icon'));
    var t = h('h3', '', 'Close Game Portal?'); t.id = 'byog-os-confirm-title';
    card.appendChild(t);
    var msg = h('p', '');
    card.appendChild(msg);
    var acts = h('div', 'byog-os-confirm-actions');
    var bKeep = btn('byog-os-btn byog-os-btn--ghost', 'Keep playing');
    var bMin = btn('byog-os-btn byog-os-btn--ghost', 'Minimize instead');
    var bStop = btn('byog-os-btn byog-os-btn--danger', 'Stop game and close');
    bKeep.id = 'byog-os-confirm-keep'; bMin.id = 'byog-os-confirm-min'; bStop.id = 'byog-os-confirm-stop';
    acts.appendChild(bKeep); acts.appendChild(bMin); acts.appendChild(bStop);
    card.appendChild(acts);
    cf.appendChild(card);
    app.confirmEl = cf;
    function hideCf() { cf.hidden = true; }
    bKeep.addEventListener('click', function () { hideCf(); try { $('game-iframe').focus(); } catch (e) {} });
    bMin.addEventListener('click', function () { hideCf(); minimize(app); });
    bStop.addEventListener('click', function () {
      hideCf();
      var cb = $('close-game-btn');
      if (cb) cb.click();
      closeWin(app, true);
    });
    cf.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); bKeep.click(); }
      else if (e.key === 'Tab') { // keep focus inside the three buttons
        var l = [bKeep, bMin, bStop], i = l.indexOf(document.activeElement);
        e.preventDefault(); l[(i + (e.shiftKey ? 2 : 1)) % 3].focus();
      }
    });
    app.beforeClose = function () {
      var ifr = $('game-iframe'), cb = $('close-game-btn');
      if (!ifr || ifr.hidden || !cb) return true;
      var name = ($('game-file-name') && $('game-file-name').textContent) || 'A game';
      msg.textContent = name + ' is still running. Closing the window stops it. Progress the game has already saved in this browser is kept.';
      cf.hidden = false;
      sfx('alert');
      setTimeout(function () { bKeep.focus(); }, 0);
      return false;
    };
    // A game that starts while the portal is closed (file launch, drag and drop) opens the portal.
    var frameEl = $('game-iframe');
    if (frameEl && window.MutationObserver) {
      var wasHidden = frameEl.hidden;
      new MutationObserver(function () {
        var nowHidden = frameEl.hidden, started = wasHidden && !nowHidden, stopped = !wasHidden && nowHidden;
        wasHidden = nowHidden;
        var gname = ($('game-file-name') && $('game-file-name').textContent) || 'A game';
        if (started) notify('Game started', gname + ' is running in Game Portal.', ICON.pad);
        else if (stopped && phase === 'desktop') notify('Game closed', 'The game was stopped.', ICON.pad);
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
    var ovEl = $('music-overlay');
    if (ovEl) ovEl.addEventListener('pointerdown', function () { if (musicInWin && app.open && !app.min && app.z !== zTop) focusWin(app); }, true);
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
    phase: function () { return phase; },
    attachShortcuts: attachShortcuts,
    // Account sync (byog-os-sync.js) only: apply desktop settings and icon positions that came from the account.
    // Page code only; games run in the sandboxed iframe (opaque origin) and cannot reach it.
    sync: Object.freeze({
      applySettings: function (o) {
        if (OS && OS.prefs) {
          settings = OS.prefs.applySynced(o);
          var p0 = getSet('wallPath', ''), fs0 = window.__byogOSFS, n0 = p0 && fs0 && fs0.get(p0);
          wallImage = getSet('wall', 'glow') === 'photo' && n0 ? n0.data : null;
          applySettings();
          return;
        }
        var old = settings;
        settings = o && typeof o === 'object' && !Array.isArray(o) ? o : {};
        lsSet(SET_KEY, settings);
        var p = getSet('wallPath', ''), fsApi = window.__byogOSFS, n = p && fsApi && fsApi.get(p);
        wallImage = getSet('wall', 'glow') === 'photo' && n ? n.data : null;
        applySettings();
        var keys = {};
        Object.keys(old).concat(Object.keys(settings)).forEach(function (k) { keys[k] = 1; });
        Object.keys(keys).forEach(function (k) {
          if (JSON.stringify(old[k]) !== JSON.stringify(settings[k])) setWatchers.forEach(function (f) { try { f(k, settings[k]); } catch (e) {} });
        });
      },
      setSfx: function (on) { if (sfxOn !== !!on) setSfx(!!on); },
      setSiteLight: function (on) { setSiteLight(!!on); },
      applyIcons: function (pos) { lsSet(ICONPOS_KEY, pos && typeof pos === 'object' ? pos : null); layoutIcons(); },
      notify: function (title, text) { try { notify(title, text, ICON.settings); } catch (e) {} }
    })
  });
})();

