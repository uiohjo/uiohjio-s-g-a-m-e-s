/*
 * Uiohjo OS — Notification Bus & Notification Center (Milestone 7, Stream A: F1-F3).
 *
 * Exposes window.BYOG_OS_KERNEL.notify (OS.notify):
 *   push({ appId, title, body, priority, actions })  -> id, or null when the app is blocked
 *     priority: 'normal' | 'high'
 *     actions:  [{ label, open: appId, args }] or [{ label, command: commandId }] keep working after a
 *               reload; [{ label, run: fn }] works until the page is closed.
 *   list(filter?) / unread(appId?) / markRead(appId?) / dismiss(id) / clear(appId?)
 *   sources() / registerSource({ id, title, icon }) / getRule(appId) / setRule(appId, { mode, priority })
 *   profiles() / saveProfile(p) / removeProfile(id) / setFocus(id | '') / setDnd(on) / state()
 *
 * Events: notify:push, notify:changed, notify:unread ({ total, counts }, drives the Dock badges),
 * notify:focusChanged.
 *
 * History stays in this browser (it can name files) and is not synced. Rules and focus modes follow the
 * account. Desktop events only: no push service, nothing leaves the browser, games cannot reach this.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.notify || !OS.prefs || !OS.events) return;
  var P = OS.prefs;

  var HISTORY_KEY = 'byog-os-notify-history';
  var MAX_ITEMS = 100, MAX_TOASTS = 3, TOAST_MS = 4500, HIGH_TOAST_MS = 12000;
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var BELL = '<path d="M12 3a6 6 0 0 0-6 6v3.6L4.3 15.5A1 1 0 0 0 5.2 17h13.6a1 1 0 0 0 .9-1.5L18 12.6V9a6 6 0 0 0-6-6zm-2.5 15a2.5 2.5 0 0 0 5 0z"/>';
  var BELL_OFF = BELL + '<path d="M4 3l17 18" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>';

  P.define('notify.apps', { type: 'object', scope: 'accountSynced', default: {} });
  P.define('notify.profiles', { type: 'array', scope: 'accountSynced', default: [
    { id: 'gaming', name: 'Gaming', allow: ['portal'], allowHigh: true, schedule: { on: false, start: '18:00', end: '22:00', days: [0, 1, 2, 3, 4, 5, 6] } },
    { id: 'quiet-hours', name: 'Quiet hours', allow: [], allowHigh: true, schedule: { on: false, start: '22:00', end: '07:00', days: [0, 1, 2, 3, 4, 5, 6] } }
  ] });
  P.define('notify.focus', { type: 'string', scope: 'accountSynced', default: '' }); // focus mode turned on by hand
  P.define('notify.skip', { type: 'object', scope: 'deviceLocal', default: {} });    // { profileId: time } scheduled run turned off early

  var host = null, bell = null, panel = null, listEl = null, focusSel = null, focusNote = null, toasts = null;
  var runners = Object.create(null); // id -> [fn], for actions that cannot be saved
  var focusedApp = '';
  var badged = Object.create(null);
  var extraSources = [
    { id: 'desktop', title: 'Desktop', icon: '' },
    { id: 'sync', title: 'Account sync', icon: '' }
  ];

  // ===================== History =====================
  function str(v, max) { return String(v == null ? '' : v).slice(0, max); }
  function cleanAction(a) {
    if (!a || !a.label) return null;
    var out = { label: str(a.label, 40) };
    if (typeof a.open === 'string') { out.open = a.open; if (a.args !== undefined) out.args = a.args; }
    else if (typeof a.command === 'string') out.command = a.command;
    else out.run = true;
    return out;
  }
  function load() {
    try {
      var a = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      return Array.isArray(a) ? a.filter(function (n) { return n && typeof n.id === 'string' && typeof n.appId === 'string' && typeof n.title === 'string' && isFinite(n.time); }) : [];
    } catch (e) { return []; }
  }
  var items = load();
  // Another tab may have written since: always change the stored list, not a stale copy.
  function change(fn) {
    var stored = saveFailed ? items : load();
    items = fn(stored) || stored;
    save();
    refresh();
  }
  var saveFailed = false;
  function save() {
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(items)); saveFailed = false; }
    catch (e) { saveFailed = true; } // storage full or off: keep going in memory
  }

  // ===================== Sources and per-app rules (F2) =====================
  function sources() {
    var apps = OS.registry ? OS.registry.list().map(function (d) { return { id: d.id, title: d.title, icon: d.icon }; }) : [];
    return apps.concat(extraSources.filter(function (s) { return !apps.some(function (a) { return a.id === s.id; }); }));
  }
  function source(id) {
    return sources().filter(function (s) { return s.id === id; })[0] || { id: id, title: id, icon: '' };
  }
  function registerSource(s) {
    if (!s || typeof s.id !== 'string' || !s.id) return false;
    extraSources = extraSources.filter(function (x) { return x.id !== s.id; });
    extraSources.push({ id: s.id, title: str(s.title || s.id, 60), icon: s.icon || '' });
    return true;
  }
  function getRule(appId) {
    var all = P.get('notify.apps', {}), r = Object.prototype.hasOwnProperty.call(all, appId) && all[appId] || {};
    return { mode: r.mode === 'quiet' || r.mode === 'block' ? r.mode : 'allow', priority: r.priority === 'high' ? 'high' : 'normal' };
  }
  function setRule(appId, patch) {
    var all = P.get('notify.apps', {}), r = getRule(appId), p = patch || {};
    if (p.mode) r.mode = p.mode;
    if (p.priority) r.priority = p.priority;
    if (r.mode === 'allow' && r.priority === 'normal') delete all[appId]; else all[appId] = r;
    P.set('notify.apps', all);
  }

  // ===================== Do Not Disturb and focus modes (F3) =====================
  function cleanTime(t, d) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(t) ? t : d; }
  function cleanProfile(p) {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !p.id) return null;
    var s = p.schedule || {};
    return {
      id: p.id, name: str(p.name, 40).trim() || 'Focus',
      allow: Array.isArray(p.allow) ? p.allow.filter(function (x) { return typeof x === 'string'; }) : [],
      allowHigh: p.allowHigh !== false,
      schedule: {
        on: !!s.on, start: cleanTime(s.start, '22:00'), end: cleanTime(s.end, '07:00'),
        days: Array.isArray(s.days) ? s.days.filter(function (d, i, a) { return d >= 0 && d <= 6 && a.indexOf(d) === i; }) : [0, 1, 2, 3, 4, 5, 6]
      }
    };
  }
  function profiles() { return P.get('notify.profiles').map(cleanProfile).filter(Boolean); }
  function saveProfile(p) {
    var all = profiles(), c = cleanProfile(Object.assign({}, p, { id: p && p.id || 'focus-' + Date.now().toString(36) }));
    var i = all.map(function (x) { return x.id; }).indexOf(c.id);
    if (i === -1) all.push(c); else all[i] = c;
    P.set('notify.profiles', all);
    return c;
  }
  function removeProfile(id) {
    P.set('notify.profiles', profiles().filter(function (p) { return p.id !== id; }));
    if (P.get('notify.focus') === id) P.set('notify.focus', '');
  }
  // When the schedule is running, the time it ends; otherwise 0. A run that crosses midnight belongs to the day it starts.
  function runningUntil(p, now) {
    var s = p.schedule;
    if (!s.on) return 0;
    function at(day, t) { var x = t.split(':'); return new Date(now.getFullYear(), now.getMonth(), now.getDate() + day, +x[0], +x[1]); }
    for (var d = 0; d >= -1; d--) {
      var a = at(d, s.start), b = at(s.end <= s.start ? d + 1 : d, s.end);
      if (s.days.indexOf(a.getDay()) !== -1 && a <= now && now < b) return b.getTime();
    }
    return 0;
  }
  function state(when) {
    var now = when ? new Date(when) : new Date();
    if (P.get('dnd', false)) return { mode: 'dnd', profile: null, until: 0 };
    var all = profiles(), id = P.get('notify.focus'), skip = P.get('notify.skip');
    var hand = all.filter(function (p) { return p.id === id; })[0];
    if (hand) return { mode: 'focus', profile: hand, until: 0 };
    for (var i = 0; i < all.length; i++) {
      var until = runningUntil(all[i], now);
      if (until && !(skip[all[i].id] > now.getTime())) return { mode: 'focus', profile: all[i], until: until };
    }
    return { mode: 'off', profile: null, until: 0 };
  }
  function setFocus(id) {
    P.set('notify.focus', id || '');
    if (id) { P.set('dnd', false); return; }
    // Turning focus off by hand also ends scheduled runs until their next start.
    var skip = {}, now = new Date();
    profiles().forEach(function (p) { var u = runningUntil(p, now); if (u) skip[p.id] = u; });
    P.set('notify.skip', skip);
  }
  function setDnd(on) { P.set('dnd', !!on); }
  function popsUp(n) {
    if (getRule(n.appId).mode !== 'allow') return false;
    var s = state();
    if (s.mode === 'dnd') return false;
    if (s.mode === 'focus') return s.profile.allow.indexOf(n.appId) !== -1 || (s.profile.allowHigh && n.priority === 'high');
    return true;
  }
  var lastState = '';
  function checkState() {
    var s = state(), key = s.mode + ':' + (s.profile ? s.profile.id : '');
    paintFocus(s);
    if (key === lastState) return;
    var first = !lastState;
    lastState = key;
    OS.events.emit('notify:focusChanged', s);
    if (!first && OS.a11y && host) OS.a11y.announce(s.mode === 'off' ? 'Notifications are on' : s.mode === 'dnd' ? 'Do not disturb is on' : s.profile.name + ' focus is on');
  }

  // ===================== Bus =====================
  function push(o) {
    o = o || {};
    var appId = str(o.appId || 'desktop', 60), rule = getRule(appId);
    if (rule.mode === 'block') return null;
    var acts = (Array.isArray(o.actions) ? o.actions : []).slice(0, 3).filter(function (a) { return a && a.label; });
    var n = {
      id: 'n' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      appId: appId, title: str(o.title || source(appId).title, 200), body: str(o.body, 600),
      priority: o.priority === 'high' || rule.priority === 'high' ? 'high' : 'normal',
      time: Date.now(), read: isOpen(), actions: acts.map(cleanAction)
    };
    if (appId === focusedApp) n.here = true; // its window is in front: no Dock badge needed
    runners[n.id] = acts.map(function (a) { return typeof a.run === 'function' ? a.run : null; });
    change(function (list) { list.unshift(n); return list.slice(0, MAX_ITEMS); });
    OS.events.emit('notify:push', Object.assign({}, n));
    if (host && host.active() && !isOpen() && popsUp(n)) toast(n);
    return n.id;
  }
  function list(filter) {
    var f = filter || {};
    return items.filter(function (n) { return (!f.appId || n.appId === f.appId) && (!f.unread || !n.read); })
      .map(function (n) { return JSON.parse(JSON.stringify(n)); });
  }
  function unread(appId) { return items.filter(function (n) { return !n.read && (!appId || n.appId === appId); }).length; }
  function markRead(appId) {
    if (!unread(appId)) return;
    change(function (l) { l.forEach(function (n) { if (!appId || n.appId === appId) n.read = true; }); });
  }
  function dismiss(id) {
    dropToast(id);
    delete runners[id];
    change(function (l) { return l.filter(function (n) { return n.id !== id; }); });
  }
  function clear(appId) {
    items.forEach(function (n) { if (!appId || n.appId === appId) { dropToast(n.id); delete runners[n.id]; } });
    change(function (l) { return l.filter(function (n) { return appId && n.appId !== appId; }); });
  }
  function runAction(n, i) {
    var a = n.actions[i], fn = runners[n.id] && runners[n.id][i];
    dismiss(n.id);
    if (!a) return;
    if (a.open) { hide(); if (OS.registry) OS.registry.open(a.open, a.args); }
    else if (a.command) { hide(); if (OS.keys) OS.keys.execute(a.command); }
    else if (fn) { try { fn(); } catch (e) {} }
  }
  function usable(n, i) { var a = n.actions[i]; return !a.run || !!(runners[n.id] && runners[n.id][i]); }

  function refresh() {
    var counts = {}, total = 0;
    Object.keys(badged).forEach(function (id) { counts[id] = 0; });
    items.forEach(function (n) {
      if (n.read) return;
      total++;
      if (!n.here) { counts[n.appId] = (counts[n.appId] || 0) + 1; badged[n.appId] = 1; }
    });
    paintBell(total);
    if (isOpen()) render();
    OS.events.emit('notify:changed', { total: total });
    OS.events.emit('notify:unread', { total: total, counts: counts });
  }

  // ===================== UI: bell, pop-ups, center (F1) =====================
  // Own copies: Settings is built before mount() hands over the desktop.
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, label) { var b = h('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; }
  function svg(markup) { var s = h('span', 'byog-os-svg'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor">' + markup + '</svg>'; return s; }
  function isOpen() { return !!panel && !panel.hidden; }
  function icon(appId) { return svg(source(appId).icon || BELL); }
  function paintBell(total) {
    if (!bell) return;
    var n = total == null ? unread() : total, s = state(), badge = bell.querySelector('.byog-os-badge');
    badge.textContent = n > 9 ? '9+' : String(n);
    badge.hidden = !n;
    var mode = s.mode === 'dnd' ? 'Do not disturb' : s.mode === 'focus' ? s.profile.name + ' focus' : '';
    if (bell.getAttribute('data-quiet') !== String(!!mode)) {
      bell.setAttribute('data-quiet', String(!!mode));
      bell.querySelector('.byog-os-svg').replaceWith(svg(mode ? BELL_OFF : BELL));
    }
    bell.setAttribute('aria-label', 'Notifications' + (n ? ', ' + n + ' new' : '') + (mode ? ', ' + mode + ' is on' : ''));
    bell.setAttribute('data-tip', 'Notifications' + (mode ? ' (' + mode + ')' : ''));
  }
  function actionRow(n) {
    var row = h('div', 'byog-os-note-actions');
    n.actions.forEach(function (a, i) {
      if (!usable(n, i)) return;
      var b = btn('byog-os-note-action', a.label);
      b.addEventListener('click', function () { runAction(n, i); });
      row.appendChild(b);
    });
    return row.children.length ? row : null;
  }
  function closeButton(label, fn) {
    var b = btn('byog-os-note-x', '\u00d7', label);
    b.addEventListener('click', fn);
    return b;
  }

  function dropToast(id) {
    if (!toasts) return;
    Array.prototype.forEach.call(toasts.children, function (t) { if (t.getAttribute('data-id') === id) t._drop(); });
  }
  function toast(n) {
    var high = n.priority === 'high';
    var t = h('div', 'byog-os-ntoast' + (high ? ' is-high' : ''));
    t.setAttribute('data-id', n.id);
    t.setAttribute('role', high ? 'alert' : 'group');
    var main = btn('byog-os-ntoast-main');
    main.appendChild(icon(n.appId));
    var tx = h('span', 'byog-os-ntoast-text');
    tx.appendChild(h('strong', '', n.title));
    if (n.body) tx.appendChild(h('span', '', n.body));
    tx.appendChild(h('small', 'byog-os-ntoast-app', source(n.appId).title));
    main.appendChild(tx);
    main.addEventListener('click', function () { t._drop(); show(); });
    t.appendChild(main);
    t.appendChild(closeButton('Dismiss ' + n.title, function () { dismiss(n.id); }));
    var acts = actionRow(n);
    if (acts) t.appendChild(acts);
    var timer = null;
    t._drop = function () { clearTimeout(timer); t.remove(); };
    function wait() {
      clearTimeout(timer);
      timer = setTimeout(function () {
        if (t.matches(':hover')) { wait(); return; } // it can slide in under the pointer without a pointerenter
        t.classList.add('is-out'); timer = setTimeout(t._drop, host.calm() ? 0 : 300);
      }, high ? HIGH_TOAST_MS : TOAST_MS);
    }
    function hold() { clearTimeout(timer); t.classList.remove('is-out'); }
    // Reading or using a pop-up must not make it vanish.
    t.addEventListener('pointerenter', hold);
    t.addEventListener('pointerleave', wait);
    t.addEventListener('focusin', hold);
    t.addEventListener('focusout', wait);
    toasts.appendChild(t);
    // Over the limit, the oldest ordinary pop-up goes first.
    while (toasts.children.length > MAX_TOASTS) (toasts.querySelector('.byog-os-ntoast:not(.is-high)') || toasts.firstChild)._drop();
    wait();
  }

  function when(t) {
    var d = new Date(t), now = new Date();
    if (d.toDateString() === now.toDateString()) return host.timeText(d);
    return d.toLocaleDateString([], { month: 'short', day: 'numeric' }) + ', ' + host.timeText(d);
  }
  function render() {
    // Rebuilding the list must not lose the keyboard position.
    var act = document.activeElement, inside = act && listEl.contains(act);
    var at = inside ? Array.prototype.indexOf.call(listEl.querySelectorAll('button'), act) : -1;
    var top = listEl.scrollTop;
    listEl.textContent = '';
    panel.querySelector('#byog-os-notes-clear').disabled = !items.length;
    if (!items.length) listEl.appendChild(h('p', 'byog-os-notes-empty', 'No notifications.'));
    var groups = [], by = Object.create(null);
    items.forEach(function (n) {
      if (!by[n.appId]) groups.push(by[n.appId] = { id: n.appId, high: false, list: [] });
      by[n.appId].list.push(n);
      if (n.priority === 'high') by[n.appId].high = true;
    });
    groups.sort(function (a, b) { return a.high !== b.high ? (a.high ? -1 : 1) : b.list[0].time - a.list[0].time; });
    groups.forEach(function (g) {
      var s = source(g.id), box = h('section', 'byog-os-note-group'), head = h('div', 'byog-os-note-head');
      box.setAttribute('aria-label', s.title);
      box.setAttribute('data-app', g.id);
      var canOpen = OS.registry && OS.registry.get(g.id), name;
      if (canOpen) {
        name = btn('byog-os-note-app', s.title, 'Open ' + s.title);
        name.addEventListener('click', function () { hide(); OS.registry.open(g.id); });
      } else name = h('span', 'byog-os-note-app', s.title);
      head.appendChild(name);
      head.appendChild(closeButton('Clear all from ' + s.title, function () { clear(g.id); }));
      box.appendChild(head);
      g.list.sort(function (a, b) { return a.priority !== b.priority ? (a.priority === 'high' ? -1 : 1) : b.time - a.time; });
      g.list.forEach(function (n) {
        var row = h('div', 'byog-os-note' + (n.priority === 'high' ? ' is-high' : ''));
        row.setAttribute('data-id', n.id);
        row.appendChild(icon(n.appId));
        var tx = h('div', 'byog-os-note-text');
        tx.appendChild(h('strong', '', n.title));
        if (n.priority === 'high') tx.firstChild.appendChild(h('span', 'byog-sr-only', ' (high priority)'));
        if (n.body) tx.appendChild(h('span', '', n.body));
        var acts = actionRow(n);
        if (acts) tx.appendChild(acts);
        row.appendChild(tx);
        row.appendChild(h('time', 'byog-os-note-time', when(n.time)));
        row.appendChild(closeButton('Dismiss ' + n.title, function () { dismiss(n.id); }));
        box.appendChild(row);
      });
      listEl.appendChild(box);
    });
    listEl.scrollTop = top;
    if (inside) {
      var all = listEl.querySelectorAll('button');
      (all[Math.min(at, all.length - 1)] || panel.querySelector('.byog-os-linkbtn:not([disabled])')).focus({ preventScroll: true });
    }
  }
  function paintFocus(s) {
    if (!panel) return;
    var ids = profiles(), key = JSON.stringify(ids.map(function (p) { return [p.id, p.name]; }));
    if (focusSel.getAttribute('data-key') !== key) {
      focusSel.setAttribute('data-key', key);
      focusSel.textContent = '';
      [{ id: '', name: 'Off' }].concat(ids).forEach(function (p) { var o = h('option', '', p.name); o.value = p.id; focusSel.appendChild(o); });
    }
    focusSel.value = s.mode === 'focus' ? s.profile.id : '';
    focusNote.textContent = s.mode === 'focus' && s.until ? s.profile.name + ' is on until ' + host.timeText(new Date(s.until)) + '.' : '';
    focusNote.hidden = !focusNote.textContent;
    paintBell();
  }

  function show() {
    if (!panel || isOpen()) return;
    host.hideFlyouts(panel);
    panel.hidden = false;
    bell.classList.add('is-active');
    Array.prototype.slice.call(toasts.children).forEach(function (t) { t._drop(); });
    render();
    markRead();
    host.sfx('menu');
    host.placeFlyout(panel, bell);
    (panel.querySelector('button:not([disabled])') || panel).focus({ preventScroll: true });
  }
  function hide() {
    if (!isOpen()) return;
    panel.hidden = true;
    bell.classList.remove('is-active');
  }

  // Called once by byog-os.js when the desktop is built.
  function mount(api) {
    if (host) return;
    host = api;
    bell = api.bell;
    bell.addEventListener('click', function () { if (isOpen()) hide(); else show(); });
    toasts = api.add(h('div', 'byog-os-ntoasts'));
    toasts.setAttribute('aria-live', 'polite');
    panel = api.add(h('div', 'byog-os-flyout byog-os-notes'));
    panel.id = 'byog-os-notes';
    panel.hidden = true;
    panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Notifications');
    var head = h('div', 'byog-os-flyout-head');
    head.appendChild(h('strong', '', 'Notifications'));
    var side = h('span', 'byog-os-notes-links');
    var set = btn('byog-os-linkbtn', 'Settings', 'Notification settings');
    set.addEventListener('click', function () { hide(); OS.registry.open('settings', 'Notifications'); });
    var clr = btn('byog-os-linkbtn', 'Clear all');
    clr.id = 'byog-os-notes-clear';
    clr.addEventListener('click', function () { clear(); set.focus({ preventScroll: true }); });
    side.appendChild(clr); side.appendChild(set);
    head.appendChild(side);
    panel.appendChild(head);

    var dnd = h('label', 'byog-os-check'), box = h('input');
    box.type = 'checkbox'; box.id = 'byog-os-dnd';
    dnd.appendChild(box); dnd.appendChild(h('span', '', 'Do not disturb (no pop-ups)'));
    box.addEventListener('change', function () { setDnd(box.checked); });
    box.checked = !!P.get('dnd', false);
    P.watch('dnd', function (v) { box.checked = !!v; checkState(); });
    panel.appendChild(dnd);

    var row = h('label', 'byog-os-notes-focus');
    row.appendChild(h('span', '', 'Focus mode'));
    focusSel = h('select', 'byog-a11y-select');
    focusSel.id = 'byog-os-focus';
    focusSel.addEventListener('change', function () { setFocus(focusSel.value); checkState(); });
    row.appendChild(focusSel);
    panel.appendChild(row);
    focusNote = h('p', 'byog-os-notes-focusnote');
    panel.appendChild(focusNote);

    listEl = h('div', 'byog-os-notes-list');
    panel.appendChild(listEl);
    api.flyouts.push({ el: panel, btn: bell, hide: hide });

    ['notify.profiles', 'notify.focus', 'notify.skip', 'clock24'].forEach(function (k) { P.watch(k, checkState); });
    OS.events.on('window:focus', function (p) {
      focusedApp = p && p.appId || '';
      if (focusedApp) markRead(focusedApp);
    });
    ['window:close', 'window:minimize'].forEach(function (t) {
      OS.events.on(t, function (p) { if (p && (p.appId || p.id) === focusedApp) focusedApp = ''; });
    });
    OS.events.on('launcher:ready', refresh);
    window.addEventListener('storage', function (e) { if (e.key === HISTORY_KEY) { items = load(); refresh(); } });
    setInterval(checkState, 15000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) checkState(); });
    if (OS.keys) {
      OS.keys.registerCommand({ id: 'os.notifications', title: 'Open Notification Center', category: 'Navigation', defaultChord: 'Alt+A', scope: 'global', run: function () { if (isOpen()) hide(); else show(); } });
      OS.keys.registerCommand({ id: 'os.doNotDisturb', title: 'Toggle Do Not Disturb', category: 'System', defaultChord: 'Alt+Shift+Q', scope: 'global', run: function () { setDnd(!P.get('dnd', false)); } });
    }
    checkState();
    refresh();
  }

  // ===================== Settings: per-app rules and focus modes =====================
  function settingsUI(rulesEl, focusEl) {
    var uid = 0, own = false;
    function mine(fn) { own = true; try { fn(); } finally { own = false; } }
    function check(label, on, fn) {
      var l = h('label', 'byog-os-check'), i = h('input');
      i.type = 'checkbox'; i.checked = on;
      i.addEventListener('change', function () { mine(function () { fn(i.checked); }); });
      l.appendChild(i); l.appendChild(h('span', '', label));
      return l;
    }
    function rules() {
      rulesEl.textContent = '';
      rulesEl.appendChild(h('p', 'byog-os-set-label', 'Notifications from each app'));
      rulesEl.appendChild(h('p', 'byog-os-set-note', 'Quiet keeps them in the notification center without a pop-up. Block drops them. Priority ones are listed first, stay up longer, and can get through focus modes.'));
      sources().forEach(function (s) {
        var r = getRule(s.id), row = h('div', 'byog-os-nrule');
        row.setAttribute('data-app', s.id);
        row.appendChild(icon(s.id));
        row.appendChild(h('span', 'byog-os-nrule-name', s.title));
        var sel = h('select', 'byog-a11y-select');
        sel.setAttribute('aria-label', 'Notifications from ' + s.title);
        [['allow', 'Allow'], ['quiet', 'Quiet'], ['block', 'Block']].forEach(function (o) { var e = h('option', '', o[1]); e.value = o[0]; sel.appendChild(e); });
        sel.value = r.mode;
        var pri = check('Priority', r.priority === 'high', function (on) { setRule(s.id, { priority: on ? 'high' : 'normal' }); });
        pri.querySelector('input').setAttribute('aria-label', 'Priority for ' + s.title);
        pri.querySelector('input').disabled = r.mode === 'block';
        sel.addEventListener('change', function () {
          mine(function () { setRule(s.id, { mode: sel.value }); });
          pri.querySelector('input').disabled = sel.value === 'block';
        });
        row.appendChild(sel); row.appendChild(pri);
        rulesEl.appendChild(row);
      });
    }
    function field(label, type, value) {
      var id = 'byog-os-focus-f' + (++uid), l = h('label', 'byog-os-nfield', label), i = h('input', 'byog-a11y-select');
      l.htmlFor = id; i.id = id; i.type = type; i.value = value;
      l.appendChild(i);
      return [l, i];
    }
    function focus() {
      focusEl.textContent = '';
      focusEl.appendChild(h('p', 'byog-os-set-note', 'While a focus mode is on, only the apps you pick can show pop-ups. Everything else waits in the notification center. Turn one on from the notification center, or give it a schedule.'));
      profiles().forEach(function (p) {
        var d = h('details', 'byog-os-nfocus'), sum = h('summary');
        d.setAttribute('data-focus', p.id);
        function title() { sum.textContent = p.name + (p.schedule.on ? ' (' + p.schedule.start + '\u2013' + p.schedule.end + ')' : ''); }
        function put() { mine(function () { saveProfile(p); }); title(); }
        title();
        d.appendChild(sum);
        var name = field('Name', 'text', p.name);
        name[1].maxLength = 40;
        name[1].addEventListener('change', function () { p.name = name[1].value.trim() || p.name; name[1].value = p.name; put(); });
        d.appendChild(name[0]);
        d.appendChild(check('Let priority notifications through', p.allowHigh, function (on) { p.allowHigh = on; put(); }));
        var apps = h('fieldset', 'byog-os-napps');
        apps.appendChild(h('legend', '', 'Apps that can show pop-ups'));
        sources().forEach(function (s) {
          apps.appendChild(check(s.title, p.allow.indexOf(s.id) !== -1, function (on) {
            p.allow = p.allow.filter(function (x) { return x !== s.id; });
            if (on) p.allow.push(s.id);
            put();
          }));
        });
        d.appendChild(apps);
        var when = h('div', 'byog-os-nsched');
        d.appendChild(check('Turn on by schedule', p.schedule.on, function (on) { p.schedule.on = on; when.hidden = !on; put(); }));
        when.hidden = !p.schedule.on;
        [['start', 'From'], ['end', 'To']].forEach(function (f) {
          var t = field(f[1], 'time', p.schedule[f[0]]);
          t[1].addEventListener('change', function () { if (t[1].value) { p.schedule[f[0]] = t[1].value.slice(0, 5); put(); } else t[1].value = p.schedule[f[0]]; });
          when.appendChild(t[0]);
        });
        var days = h('fieldset', 'byog-os-napps');
        days.appendChild(h('legend', '', 'Days it starts'));
        DAYS.forEach(function (n, i) {
          days.appendChild(check(n, p.schedule.days.indexOf(i) !== -1, function (on) {
            p.schedule.days = p.schedule.days.filter(function (x) { return x !== i; });
            if (on) p.schedule.days.push(i);
            put();
          }));
        });
        when.appendChild(days);
        d.appendChild(when);
        var del = btn('byog-os-btn byog-os-btn--ghost', 'Delete ' + p.name);
        del.addEventListener('click', function () { removeProfile(p.id); add.focus(); });
        d.appendChild(del);
        focusEl.appendChild(d);
      });
      var add = btn('byog-os-btn byog-os-btn--ghost', 'Add a focus mode');
      add.id = 'byog-os-focus-add';
      add.addEventListener('click', function () {
        var p = saveProfile({ name: 'New focus mode', schedule: { on: false, start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5] } });
        var d = focusEl.querySelector('[data-focus="' + p.id + '"]');
        d.open = true;
        d.querySelector('input').select();
      });
      focusEl.appendChild(add);
    }
    rules(); focus();
    // Changes made elsewhere (sync, another tab) redraw; our own edits must not, or typing would lose focus.
    P.watch('notify.apps', function () { if (!own) rules(); });
    P.watch('notify.profiles', function () {
      if (own) return;
      var open = Array.prototype.map.call(focusEl.querySelectorAll('details[open]'), function (d) { return d.getAttribute('data-focus'); });
      focus();
      Array.prototype.forEach.call(focusEl.querySelectorAll('details'), function (d) { d.open = open.indexOf(d.getAttribute('data-focus')) !== -1; });
    });
  }

  OS.notify = Object.freeze({
    push: push, list: list, unread: unread, markRead: markRead, dismiss: dismiss, clear: clear,
    sources: sources, registerSource: registerSource, getRule: getRule, setRule: setRule,
    profiles: profiles, saveProfile: saveProfile, removeProfile: removeProfile,
    setFocus: setFocus, setDnd: setDnd, state: state,
    show: show, hide: hide, mount: mount, settingsUI: settingsUI
  });
})();
