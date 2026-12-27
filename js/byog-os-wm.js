/*
 * Uiohjo OS — Window Manager v2, Tiling & Virtual Desktops (Milestone 5).
 *
 * Exposes window.BYOG_OS_KERNEL.wm (OS.wm) while strictly preserving all
 * Milestone 3 kernel APIs (OS.events, OS.prefs, OS.registry, OS.keys, OS.a11y).
 *
 * Features:
 *   C1  Left/right, quarter-screen snapping & custom tiling layouts
 *   C2  Snap Assist fill picker for adjacent zone
 *   C3  Remembered normalized window positions & restored layouts (deviceLocal)
 *   C4  Always-on-top windows (elevated z-band 62..84 above standard 30..58)
 *   C5  Minimize all & Show Desktop toggle with snapshot restore
 *   C6  Taskbar window previews & Alt+Tab modal switcher
 *   C7  Task View / Mission Control scaled overview
 *   C8  Virtual desktops & workspace switching
 *   C9  Moving windows between virtual desktops (DnD, context menu, shortcuts)
 *   C10 Per-desktop window arrangements (bounds, z-order, snap, focus)
 *   C11 Workspace & WM keyboard shortcuts via OS.keys
 *   C12 Fullscreen (API + in-OS fallback) & Picture-in-Picture (API + floating fallback)
 *   C13 Tabbed window grouping (synchronized move, resize, snap, workspace)
 *   +   Multi-window per app (for non-singleton apps like Files, Notes, Browser)
 *
 * Plain JS, no build step, zero network dependencies.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.wm) return;

  // ===================== Device-local WM Preferences =====================
  if (OS.prefs && OS.prefs.define) {
    OS.prefs.define('wm.bounds', { type: 'object', scope: 'deviceLocal', default: {} });
    OS.prefs.define('wm.tilingPreset', { type: 'enum', values: ['halves', 'thirds', 'main-side', 'quad'], scope: 'deviceLocal', default: 'halves' });
    OS.prefs.define('wm.workspaces', { type: 'object', scope: 'deviceLocal', default: { active: 'ws-1', list: [{ id: 'ws-1', name: 'Desktop 1' }], layouts: {} } });
    OS.prefs.define('wm.snapAssist', { type: 'boolean', scope: 'deviceLocal', default: true });
  }

  // ===================== Internal State =====================
  var host = null; // injected by byog-os.js via OS.wm.init(host)
  var windows = Object.create(null); // winId -> win object
  var winOrder = []; // creation order of winIds
  var zStd = 30;
  var zAot = 62;
  var Z_STD_BASE = 30, Z_STD_MAX = 58;
  var Z_AOT_BASE = 62, Z_AOT_MAX = 84;
  var Z_PIP = 86;

  // Workspaces state
  var wsState = {
    active: 'ws-1',
    list: [{ id: 'ws-1', name: 'Desktop 1' }],
    layouts: {}
  };
  var wsSeq = 2;

  // Show Desktop snapshot per workspace: wsId -> [winId...]
  var showDeskSnap = Object.create(null);

  // Window Groups: groupId -> { id, members: [winId...], activeId }
  var groups = Object.create(null);
  var groupSeq = 1;

  // UI elements
  var snapPreviewEl = null;
  var snapPickerEl = null;
  var snapPickerWin = null;
  var snapAssistEl = null;
  var snapAssistZone = null;
  var dockPreviewEl = null;
  var dockPreviewTimer = null;
  var altTabEl = null;
  var altTabList = [];
  var altTabSel = 0;
  var altTabSticky = false;
  var altTabHoldAlt = false;
  var tvEl = null;
  var tvWsBar = null;
  var tvGrid = null;
  var tvList = [];
  var tvSel = 0;
  var showDeskBtn = null;

  var ICON_PIN = OS.icons.pin, ICON_CLOSE = OS.icons.close, ICON_PLUS = OS.icons.plus;

  // ===================== Helpers =====================
  function vw() { return host ? host.vw() : (window.innerWidth || document.documentElement.clientWidth); }
  function vh() { return host ? host.vh() : (window.innerHeight || document.documentElement.clientHeight); }
  // The part of the screen the dock leaves free.
  function area() {
    var d = OS.launcher && OS.launcher.dockInsets ? OS.launcher.dockInsets() : { t: 0, r: 0, b: dockSpace(), l: 0 };
    return { x: d.l, y: d.t, w: Math.max(120, vw() - d.l - d.r), h: Math.max(120, vh() - d.t - d.b) };
  }
  function dockSpace() { return host ? host.dockSpace() : (isNarrow() ? 48 : 40); }
  function isNarrow() { return host ? host.isNarrow() : vw() <= 700; }
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }
  function svg(markup, cls) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24');
    s.setAttribute('fill', 'currentColor');
    s.setAttribute('aria-hidden', 'true');
    s.setAttribute('class', 'byog-os-svg' + (cls ? ' ' + cls : ''));
    s.innerHTML = markup || '';
    return s;
  }
  function emit(topic, payload) {
    if (OS.events) OS.events.emit(topic, payload);
  }
  function announce(msg) {
    if (OS.a11y && OS.a11y.announce) OS.a11y.announce(msg);
  }
  function resolveWin(winOrId) {
    if (!winOrId) return null;
    if (typeof winOrId === 'string') return windows[winOrId] || null;
    return winOrId;
  }
  function allWins() {
    var out = [];
    for (var i = 0; i < winOrder.length; i++) {
      var w = windows[winOrder[i]];
      if (w) out.push(w);
    }
    return out;
  }
  function isOnActiveWs(win) {
    if (!win) return false;
    if (win.pip) return true;
    return (win.workspaceId || wsState.active) === wsState.active;
  }
  function isVisibleWin(win) {
    if (!win || !win.open || win.min || win.closeTok) return false;
    if (!isOnActiveWs(win)) return false;
    if (win.groupId) {
      var g = groups[win.groupId];
      if (g && g.activeId !== win.id) return false;
    }
    return true;
  }

  // ===================== Persistence (Workspaces & Bounds) =====================
  function loadWorkspaces() {
    if (!OS.prefs) return;
    var saved = OS.prefs.get('wm.workspaces', null);
    if (saved && Array.isArray(saved.list) && saved.list.length) {
      wsState.list = saved.list.filter(function (x) { return x && x.id && x.name; }).map(function (x) {
        return { id: String(x.id), name: String(x.name) };
      });
      if (!wsState.list.length) wsState.list = [{ id: 'ws-1', name: 'Desktop 1' }];
      var activeOk = wsState.list.some(function (x) { return x.id === saved.active; });
      wsState.active = activeOk ? saved.active : wsState.list[0].id;
      wsState.layouts = (saved.layouts && typeof saved.layouts === 'object') ? saved.layouts : {};
      wsState.list.forEach(function (x) {
        var m = /^ws-(\d+)$/.exec(x.id);
        if (m) wsSeq = Math.max(wsSeq, parseInt(m[1], 10) + 1);
      });
    }
  }
  function persistWorkspaces() {
    if (!OS.prefs) return;
    OS.prefs.set('wm.workspaces', {
      active: wsState.active,
      list: wsState.list.map(function (x) { return { id: x.id, name: x.name }; }),
      layouts: wsState.layouts
    });
  }
  function snapshotActiveWorkspaceLayout() {
    var W = Math.max(1, vw()), H = Math.max(1, vh() - dockSpace());
    var wsId = wsState.active;
    var entry = { activeWinId: null, windows: {} };
    var topZ = -1;
    allWins().forEach(function (w) {
      if (!w.open || w.closeTok) return;
      if ((w.workspaceId || wsState.active) !== wsId) return;
      if (!w.min && (w.z || 0) > topZ) { topZ = w.z || 0; entry.activeWinId = w.id; }
      if (w.geo) {
        entry.windows[w.id] = {
          rx: +(w.geo.x / W).toFixed(4),
          ry: +(w.geo.y / H).toFixed(4),
          rw: +(w.geo.w / W).toFixed(4),
          rh: +(w.geo.h / H).toFixed(4),
          max: !!w.max,
          min: !!w.min,
          snap: w.snapZone || null,
          z: w.z || Z_STD_BASE
        };
      }
    });
    wsState.layouts[wsId] = entry;
    persistWorkspaces();
  }

  function saveBounds(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.geo || !OS.prefs || isNarrow() || win.pip || win.fullscreen) return;
    var key = win.appId || win.id;
    if (win.id !== key) return;
    var W = Math.max(1, vw()), H = Math.max(1, vh() - dockSpace());
    var all = Object.assign({}, OS.prefs.get('wm.bounds', {}) || {});
    var src = (win.snapped && win.snapped.x != null) ? win.snapped : win.geo;
    all[key] = {
      rx: +(src.x / W).toFixed(4),
      ry: +(src.y / H).toFixed(4),
      rw: +(src.w / W).toFixed(4),
      rh: +(src.h / H).toFixed(4),
      max: !!win.max,
      snap: win.snapZone || null
    };
    OS.prefs.set('wm.bounds', all);
    snapshotActiveWorkspaceLayout();
  }

  function restoreBounds(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !OS.prefs) return false;
    var key = win.appId || win.id;
    if (win.id !== key) return false;
    var all = OS.prefs.get('wm.bounds', {}) || {};
    var b = all[key];
    if (!b || typeof b !== 'object') return false;
    var W = vw(), H = vh() - dockSpace();
    var w = Math.max(win.minW || 300, Math.min(W, Math.round((b.rw || 0.5) * W)));
    var hVal = Math.max(win.minH || 220, Math.min(H, Math.round((b.rh || 0.6) * H)));
    var x = Math.max(0, Math.min(W - Math.min(w, 120), Math.round((b.rx || 0.1) * W)));
    var y = Math.max(0, Math.min(H - 40, Math.round((b.ry || 0.05) * H)));
    win.geo = { x: x, y: y, w: w, h: hVal };
    win.max = !!b.max;
    if (b.snap && !win.max && !isNarrow()) {
      win.snapped = { x: x, y: y, w: w, h: hVal };
      var r = zoneRect(b.snap);
      if (r) {
        win.geo = { x: r.x, y: r.y, w: r.w, h: r.h };
        win.snapZone = b.snap;
        win.frame.setAttribute('data-snap', b.snap);
      }
    }
    return true;
  }

  // ===================== Window Registration & Multi-Window =====================
  function injectWindowChrome(win) {
    if (!win || !win.frame || win._wmDecorated) return;
    win._wmDecorated = true;
    var bar = win.frame.querySelector('.byog-os-titlebar');
    var ctr = win.frame.querySelector('.byog-os-winctrls');
    if (ctr) {
      var bPin = h('button', 'byog-os-winbtn byog-os-winbtn--pin');
      bPin.type = 'button';
      bPin.setAttribute('aria-label', 'Pin ' + win.title + ' on top');
      bPin.setAttribute('aria-pressed', 'false');
      bPin.title = 'Always on top (Alt+Shift+P)';
      bPin.appendChild(svg(ICON_PIN));
      bPin.addEventListener('click', function (e) {
        e.stopPropagation();
        toggleAlwaysOnTop(win);
      });
      ctr.insertBefore(bPin, ctr.firstChild);
      win.bPin = bPin;
    }
    if (win.bMax) {
      var hoverT = null;
      win.bMax.addEventListener('pointerenter', function () {
        if (isNarrow() || win.pip || win.fullscreen) return;
        clearTimeout(hoverT);
        hoverT = setTimeout(function () { openSnapLayoutPicker(win, win.bMax); }, 420);
      });
      win.bMax.addEventListener('pointerleave', function () {
        clearTimeout(hoverT);
      });
    }
    if (bar) {
      bar.setAttribute('data-wm-win', win.id);
    }
  }

  function registerWindow(win) {
    if (!win || !win.id) return win;
    if (!win.appId) win.appId = win.id;
    if (!win.workspaceId) win.workspaceId = wsState.active;
    win.alwaysOnTop = !!win.alwaysOnTop;
    win.pip = !!win.pip;
    win.fullscreen = !!win.fullscreen;
    win.snapZone = win.snapZone || null;
    win.groupId = win.groupId || null;
    if (!windows[win.id]) {
      windows[win.id] = win;
      winOrder.push(win.id);
    }
    injectWindowChrome(win);
    updateDockBadges(win.appId);
    return win;
  }

  function unregisterWindow(winId) {
    var win = windows[winId];
    if (!win) return;
    if (win.groupId) ungroupWindow(winId);
    delete windows[winId];
    var idx = winOrder.indexOf(winId);
    if (idx !== -1) winOrder.splice(idx, 1);
    updateDockBadges(win.appId);
  }

  function getWindowsForApp(appId) {
    return allWins().filter(function (w) { return w.appId === appId; });
  }

  function updateDockBadges(appId) {
    if (!appId) return;
    var primary = windows[appId];
    var btn = (primary && primary.dockBtn) || document.getElementById('byog-os-dock-' + appId);
    if (!btn) return;
    var list = getWindowsForApp(appId);
    var openList = list.filter(function (w) { return w.open && !w.closeTok; });
    var onWsOpen = openList.filter(isOnActiveWs);
    var anyVisible = onWsOpen.some(function (w) { return !w.min; });
    btn.classList.toggle('is-running', openList.length > 0);
    btn.classList.toggle('is-min', openList.length > 0 && !anyVisible);
    var badge = btn.querySelector('.byog-os-dock-count');
    if (openList.length > 1) {
      if (!badge) {
        badge = h('span', 'byog-os-dock-count');
        badge.setAttribute('aria-hidden', 'true');
        btn.appendChild(badge);
      }
      badge.textContent = String(openList.length);
      badge.hidden = false;
    } else if (badge) {
      badge.hidden = true;
    }
  }

  function updateAllDockBadges() {
    var seen = Object.create(null);
    allWins().forEach(function (w) {
      if (!seen[w.appId]) { seen[w.appId] = 1; updateDockBadges(w.appId); }
    });
  }

  function openNewWindow(appId, arg) {
    if (!host || !host.createSecondaryWindow) return null;
    if (appId === 'portal' || appId === 'music') {
      var single = windows[appId];
      if (single) {
        single.workspaceId = wsState.active;
        single.launch(arg);
      }
      return single || null;
    }
    var primary = windows[appId];
    if (primary && !primary.open) {
      primary.workspaceId = wsState.active;
      primary.launch(arg);
      return primary;
    }
    var num = 2;
    while (windows[appId + '#' + num]) num++;
    var winId = appId + '#' + num;
    var inst = host.createSecondaryWindow(appId, winId, num);
    if (!inst) return null;
    inst.appId = appId;
    inst.workspaceId = wsState.active;
    registerWindow(inst);
    inst.launch(arg);
    if (primary && primary.geo && inst.geo) {
      inst.geo.x = Math.min(vw() - inst.geo.w - 16, primary.geo.x + 28 * ((num - 1) % 5));
      inst.geo.y = Math.min(vh() - dockSpace() - inst.geo.h - 16, primary.geo.y + 28 * ((num - 1) % 5));
      place(inst);
    }
    emit('window:instance', { id: inst.id, appId: appId, count: getWindowsForApp(appId).length });
    return inst;
  }

  // ===================== Focus & Z-Order (Standard + Always-on-Top + PiP) =====================
  function compactZ() {
    var std = allWins().filter(function (w) { return !w.alwaysOnTop && !w.pip; })
      .sort(function (a, b) { return (a.z || 0) - (b.z || 0); });
    zStd = Z_STD_BASE - 2;
    std.forEach(function (w) {
      zStd += 2;
      w.z = zStd;
      w.frame.style.zIndex = String(w.z);
      if (w.open && w.onPlace) w.onPlace();
    });
    var aot = allWins().filter(function (w) { return w.alwaysOnTop && !w.pip; })
      .sort(function (a, b) { return (a.z || 0) - (b.z || 0); });
    zAot = Z_AOT_BASE - 2;
    aot.forEach(function (w) {
      zAot += 2;
      w.z = zAot;
      w.frame.style.zIndex = String(w.z);
      if (w.open && w.onPlace) w.onPlace();
    });
  }

  function focus(winOrId) {
    var win = resolveWin(winOrId);
    if (!win) return;
    if (win.groupId) {
      var g = groups[win.groupId];
      if (g && g.activeId !== win.id) activateGroupTab(g.id, win.id);
    }
    if (win.pip) {
      win.z = Z_PIP;
    } else if (win.alwaysOnTop) {
      if (!win.z || win.z < Z_AOT_BASE || win.z !== zAot) {
        zAot += 2;
        win.z = zAot;
      }
      if (zAot >= Z_AOT_MAX) compactZ();
    } else {
      if (!win.z || win.z >= Z_AOT_BASE || win.z !== zStd) {
        zStd += 2;
        win.z = zStd;
      }
      if (zStd >= Z_STD_MAX) compactZ();
    }
    win.frame.style.zIndex = String(win.z);
    allWins().forEach(function (w) {
      w.frame.classList.toggle('is-focused', w === win);
    });
    place(win);
    emit('window:focus', { id: win.id, appId: win.appId, title: win.title, workspaceId: win.workspaceId });
  }

  function getFocused() {
    var list = allWins().filter(function (w) { return isVisibleWin(w) && w.frame.classList.contains('is-focused'); });
    if (list.length) return list[0];
    var vis = allWins().filter(isVisibleWin).sort(function (a, b) { return (b.z || 0) - (a.z || 0); });
    return vis[0] || null;
  }

  function focusNext(excludeWinOrId) {
    var ex = resolveWin(excludeWinOrId);
    var a = document.activeElement;
    var lost = !a || a === document.body || (ex && ex.frame.contains(a)) || (ex && ex.id === 'portal' && host && host.site && host.site.contains(a)) || (a.closest && a.closest('[hidden]'));
    var next = allWins().filter(function (w) { return w !== ex && isVisibleWin(w); })
      .sort(function (x, y) { return (y.z || 0) - (x.z || 0); })[0];
    if (next) {
      focus(next);
      if (lost) next.frame.focus({ preventScroll: true });
    } else if (lost && ex) {
      var ic = document.getElementById('byog-os-icon-' + (ex.appId || ex.id));
      if (ic) ic.focus({ preventScroll: true });
    }
  }

  function setAlwaysOnTop(winOrId, on) {
    var win = resolveWin(winOrId);
    if (!win) return false;
    var val = !!on;
    var targets = win.groupId && groups[win.groupId] ? groups[win.groupId].members.map(resolveWin).filter(Boolean) : [win];
    targets.forEach(function (w) {
      w.alwaysOnTop = val;
      w.frame.classList.toggle('is-aot', val);
      if (val) w.frame.setAttribute('data-aot', '1');
      else w.frame.removeAttribute('data-aot');
      if (w.bPin) {
        w.bPin.setAttribute('aria-pressed', String(val));
        w.bPin.setAttribute('aria-label', (val ? 'Unpin ' : 'Pin ') + w.title + ' from top');
      }
    });
    compactZ();
    if (win.open && !win.min) focus(win);
    emit('window:alwaysOnTop', { id: win.id, alwaysOnTop: val });
    announce(win.title + (val ? ' pinned always on top' : ' unpinned from top'));
    return val;
  }

  function toggleAlwaysOnTop(winOrId) {
    var win = resolveWin(winOrId);
    if (!win) return false;
    return setAlwaysOnTop(win, !win.alwaysOnTop);
  }

  // ===================== Geometry, Clamping, Snapping & Tiling (C1, C2, C3) =====================
  function zoneRect(zone) {
    var a = area(), r = zoneIn(zone, a.w, a.h);
    if (r) { r.x += a.x; r.y += a.y; }
    return r;
  }
  function zoneIn(zone, W, H) {
    var halfW = Math.round(W / 2);
    var halfH = Math.round(H / 2);
    var t1 = Math.round(W / 3);
    var t2 = Math.round((W * 2) / 3);
    var mainW = Math.round(W * 0.62);
    switch (zone) {
      case 'max': return { x: 0, y: 0, w: W, h: H };
      case 'left': return { x: 0, y: 0, w: halfW, h: H };
      case 'right': return { x: halfW, y: 0, w: W - halfW, h: H };
      case 'tl': return { x: 0, y: 0, w: halfW, h: halfH };
      case 'tr': return { x: halfW, y: 0, w: W - halfW, h: halfH };
      case 'bl': return { x: 0, y: halfH, w: halfW, h: H - halfH };
      case 'br': return { x: halfW, y: halfH, w: W - halfW, h: H - halfH };
      case 'third-left': return { x: 0, y: 0, w: t1, h: H };
      case 'third-center': return { x: t1, y: 0, w: t2 - t1, h: H };
      case 'third-right': return { x: t2, y: 0, w: W - t2, h: H };
      case 'main-left': return { x: 0, y: 0, w: mainW, h: H };
      case 'side-top': return { x: mainW, y: 0, w: W - mainW, h: halfH };
      case 'side-bottom': return { x: mainW, y: halfH, w: W - mainW, h: H - halfH };
      default: return null;
    }
  }

  function complementaryZone(zone) {
    var map = {
      left: 'right',
      right: 'left',
      tl: 'tr',
      tr: 'tl',
      bl: 'br',
      br: 'bl',
      'third-left': 'third-center',
      'third-center': 'third-right',
      'third-right': 'third-left',
      'main-left': 'side-top',
      'side-top': 'side-bottom',
      'side-bottom': 'side-top'
    };
    return map[zone] || null;
  }

  function detectSnapZone(x, y) {
    if (isNarrow()) return null;
    var a = area(), W = a.w, H = a.h;
    x -= a.x; y -= a.y;
    var corner = 48;
    var edgeX = 12;
    var edgeY = 8;
    if (x <= corner && y <= corner) return 'tl';
    if (x >= W - corner && y <= corner) return 'tr';
    if (x <= corner && y >= H - corner) return 'bl';
    if (x >= W - corner && y >= H - corner) return 'br';
    if (x <= edgeX) return 'left';
    if (x >= W - edgeX) return 'right';
    if (y <= edgeY) return 'max';
    return null;
  }

  function showSnapPreview(zone) {
    if (!snapPreviewEl) {
      snapPreviewEl = h('div', 'byog-os-snap-preview');
      snapPreviewEl.id = 'byog-os-snap-preview';
      snapPreviewEl.setAttribute('aria-hidden', 'true');
      snapPreviewEl.hidden = true;
      document.body.appendChild(snapPreviewEl);
    }
    if (!zone) {
      snapPreviewEl.hidden = true;
      return;
    }
    var r = zoneRect(zone);
    if (!r) { snapPreviewEl.hidden = true; return; }
    snapPreviewEl.style.left = r.x + 'px';
    snapPreviewEl.style.top = r.y + 'px';
    snapPreviewEl.style.width = r.w + 'px';
    snapPreviewEl.style.height = r.h + 'px';
    snapPreviewEl.hidden = false;
  }

  function place(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.geo) return;
    var a = area(), W = a.w, H = a.h;
    var f = win.frame.style;
    if (win.fullscreen) {
      win.frame.classList.add('is-fullscreen');
      win.frame.classList.remove('is-max');
      f.left = '0px'; f.top = '0px'; f.width = vw() + 'px'; f.height = vh() + 'px';
      if (win.onPlace) win.onPlace();
      return;
    }
    if (win.pip) {
      win.frame.classList.remove('is-max');
      var pw = Math.min(win.geo.w || 360, W - 16);
      var ph = Math.min(win.geo.h || 240, H - 16);
      win.geo.w = Math.max(240, pw);
      win.geo.h = Math.max(150, ph);
      win.geo.x = Math.max(a.x + 8, Math.min(a.x + W - win.geo.w - 8, win.geo.x));
      win.geo.y = Math.max(a.y + 8, Math.min(a.y + H - win.geo.h - 8, win.geo.y));
      f.left = win.geo.x + 'px'; f.top = win.geo.y + 'px';
      f.width = win.geo.w + 'px'; f.height = win.geo.h + 'px';
      if (win.onPlace) win.onPlace();
      return;
    }
    var full = win.max || isNarrow();
    win.frame.classList.toggle('is-max', full);
    if (full) {
      f.left = a.x + 'px'; f.top = a.y + 'px'; f.width = W + 'px'; f.height = H + 'px';
    } else if (win.snapZone) {
      var sr = zoneRect(win.snapZone);
      if (sr) {
        win.geo.x = sr.x; win.geo.y = sr.y; win.geo.w = sr.w; win.geo.h = sr.h;
      }
      f.left = win.geo.x + 'px'; f.top = win.geo.y + 'px';
      f.width = win.geo.w + 'px'; f.height = win.geo.h + 'px';
    } else {
      var g = win.geo;
      g.w = Math.max(Math.min(win.minW || 300, W), Math.min(g.w, W));
      g.h = Math.max(Math.min(win.minH || 220, H), Math.min(g.h, H));
      g.x = Math.min(Math.max(g.x, a.x - g.w + 120), a.x + W - 80);
      g.y = Math.min(Math.max(g.y, a.y), a.y + H - 40);
      f.left = g.x + 'px'; f.top = g.y + 'px'; f.width = g.w + 'px'; f.height = g.h + 'px';
    }
    if (win.onPlace) win.onPlace();
  }

  function placeAll() {
    allWins().forEach(function (w) { if (w.open) place(w); });
  }

  function syncGroupGeometry(win) {
    if (!win || !win.groupId || !groups[win.groupId]) return;
    var g = groups[win.groupId];
    g.members.forEach(function (id) {
      if (id === win.id) return;
      var m = windows[id];
      if (!m) return;
      m.geo = { x: win.geo.x, y: win.geo.y, w: win.geo.w, h: win.geo.h };
      m.max = win.max;
      m.snapZone = win.snapZone;
      m.snapped = win.snapped ? Object.assign({}, win.snapped) : null;
      if (m.snapZone) m.frame.setAttribute('data-snap', m.snapZone);
      else m.frame.removeAttribute('data-snap');
      place(m);
    });
  }

  function snap(winOrId, zone, opts) {
    var win = resolveWin(winOrId);
    if (!win || !win.open || isNarrow()) return false;
    opts = opts || {};
    if (win.pip) exitPip(win);
    if (win.fullscreen) exitFullscreen(win);
    if (zone === 'max') {
      if (!win.max) toggleMax(win);
      return true;
    }
    var r = zoneRect(zone);
    if (!r) return false;
    if (win.max) {
      win.max = false;
      if (win.bMax) win.bMax.setAttribute('aria-label', 'Maximize ' + win.title);
    }
    if (!win.snapped) win.snapped = { x: win.geo.x, y: win.geo.y, w: win.geo.w, h: win.geo.h };
    win.geo = { x: r.x, y: r.y, w: r.w, h: r.h };
    win.snapZone = zone;
    win.frame.setAttribute('data-snap', zone);
    place(win);
    syncGroupGeometry(win);
    focus(win);
    saveBounds(win);
    emit('window:snap', { id: win.id, zone: zone });
    if (opts.assist !== false && (!OS.prefs || OS.prefs.get('wm.snapAssist', true))) {
      var comp = complementaryZone(zone);
      if (comp) openSnapAssist(comp, win.id);
    }
    return true;
  }

  function unsnap(winOrId, px) {
    var win = resolveWin(winOrId);
    if (!win || !win.snapped) return false;
    var rel = px != null ? (px - win.geo.x) / Math.max(1, win.geo.w) : 0.5;
    win.geo.w = win.snapped.w;
    win.geo.h = win.snapped.h;
    if (px != null) win.geo.x = Math.round(px - rel * win.geo.w);
    win.snapped = null;
    win.snapZone = null;
    win.frame.removeAttribute('data-snap');
    syncGroupGeometry(win);
    return true;
  }

  function toggleMax(winOrId) {
    var win = resolveWin(winOrId);
    if (!win) return;
    if (win.pip) exitPip(win);
    if (win.fullscreen) exitFullscreen(win);
    win.max = !win.max;
    if (win.max) {
      win.snapZone = null;
      win.frame.removeAttribute('data-snap');
    }
    if (win.bMax) win.bMax.setAttribute('aria-label', (win.max ? 'Restore ' : 'Maximize ') + win.title);
    place(win);
    syncGroupGeometry(win);
    focus(win);
    saveBounds(win);
    emit('window:maximize', { id: win.id, max: win.max });
  }

  function tileWorkspace(preset, opts) { // quiet: done by the system (js/byog-os-workspaces.js), so nothing is remembered or said
    if (isNarrow()) return false;
    var quiet = !!(opts && opts.quiet);
    var presets = ['halves', 'thirds', 'main-side', 'quad'];
    var p = preset || (OS.prefs ? OS.prefs.get('wm.tilingPreset', 'halves') : 'halves');
    if (presets.indexOf(p) === -1) p = 'halves';
    if (OS.prefs && !quiet) OS.prefs.set('wm.tilingPreset', p);
    var zonesMap = {
      halves: ['left', 'right'],
      thirds: ['third-left', 'third-center', 'third-right'],
      'main-side': ['main-left', 'side-top', 'side-bottom'],
      quad: ['tl', 'tr', 'bl', 'br']
    };
    var zones = zonesMap[p];
    var vis = allWins().filter(isVisibleWin).sort(function (a, b) { return (b.z || 0) - (a.z || 0); });
    if (quiet) vis = vis.filter(function (w) { return !w.pip && !w.fullscreen && !w.alwaysOnTop; });
    if (!vis.length) return false;
    closeSnapAssist();
    vis.forEach(function (w, i) {
      var z = zones[i % zones.length];
      snap(w, z, { assist: false });
    });
    if (quiet) { focus(vis[0]); return true; }
    emit('workspace:tile', { workspaceId: wsState.active, preset: p, count: vis.length });
    announce('Tiled ' + vis.length + ' window' + (vis.length === 1 ? '' : 's') + ' (' + p + ')');
    return true;
  }

  // ===================== Snap Layout Picker (C1) =====================
  function closeSnapLayoutPicker() {
    if (snapPickerEl) snapPickerEl.hidden = true;
    snapPickerWin = null;
    showSnapPreview(null);
  }

  function openSnapLayoutPicker(winOrId, anchorEl) {
    var win = resolveWin(winOrId);
    if (!win || isNarrow()) return;
    if (!snapPickerEl) {
      snapPickerEl = h('div', 'byog-os-snap-picker');
      snapPickerEl.id = 'byog-os-snap-picker';
      snapPickerEl.setAttribute('role', 'dialog');
      snapPickerEl.setAttribute('aria-label', 'Snap layouts');
      var layouts = [
        { cls: 'halves', zones: [['left', 'Left half'], ['right', 'Right half']] },
        { cls: 'quad', zones: [['tl', 'Top left'], ['tr', 'Top right'], ['bl', 'Bottom left'], ['br', 'Bottom right']] },
        { cls: 'thirds', zones: [['third-left', 'Left third'], ['third-center', 'Center third'], ['third-right', 'Right third']] },
        { cls: 'main', zones: [['main-left', 'Main left'], ['side-top', 'Side top'], ['side-bottom', 'Side bottom']] }
      ];
      layouts.forEach(function (lay) {
        var box = h('div', 'byog-os-snap-layout byog-os-snap-layout--' + lay.cls);
        lay.zones.forEach(function (z) {
          var cell = h('button', 'byog-os-snap-cell');
          cell.type = 'button';
          cell.setAttribute('data-zone', z[0]);
          cell.setAttribute('aria-label', 'Snap ' + z[1]);
          cell.title = z[1];
          cell.addEventListener('pointerenter', function () { showSnapPreview(z[0]); });
          cell.addEventListener('pointerleave', function () { showSnapPreview(null); });
          cell.addEventListener('click', function () {
            var target = snapPickerWin;
            closeSnapLayoutPicker();
            if (target) snap(target, z[0]);
          });
          box.appendChild(cell);
        });
        snapPickerEl.appendChild(box);
      });
      snapPickerEl.addEventListener('pointerleave', function () { closeSnapLayoutPicker(); });
      document.body.appendChild(snapPickerEl);
    }
    snapPickerWin = win;
    snapPickerEl.hidden = false;
    var r = anchorEl ? anchorEl.getBoundingClientRect() : win.frame.getBoundingClientRect();
    var pw = snapPickerEl.offsetWidth || 200;
    snapPickerEl.style.left = Math.max(8, Math.min(vw() - pw - 8, r.right - pw)) + 'px';
    snapPickerEl.style.top = Math.max(8, r.bottom + 4) + 'px';
  }

  // ===================== Snap Assist (C2) =====================
  function closeSnapAssist() {
    if (snapAssistEl) snapAssistEl.hidden = true;
    snapAssistZone = null;
  }

  function openSnapAssist(targetZone, excludeWinId) {
    if (isNarrow() || !targetZone) return false;
    var candidates = allWins().filter(function (w) {
      if (!w.open || w.closeTok || w.id === excludeWinId || w.pip) return false;
      if (!isOnActiveWs(w)) return false;
      if (w.groupId && groups[w.groupId] && groups[w.groupId].members.indexOf(excludeWinId) !== -1) return false;
      return true;
    }).sort(function (a, b) {
      if (!!a.min !== !!b.min) return a.min ? 1 : -1;
      return (b.z || 0) - (a.z || 0);
    });
    if (!candidates.length) { closeSnapAssist(); return false; }
    var r = zoneRect(targetZone);
    if (!r) return false;
    if (!snapAssistEl) {
      snapAssistEl = h('div', 'byog-os-snap-assist');
      snapAssistEl.id = 'byog-os-snap-assist';
      snapAssistEl.setAttribute('role', 'dialog');
      snapAssistEl.setAttribute('aria-label', 'Snap Assist — choose a window to fill this zone');
      document.body.appendChild(snapAssistEl);
    }
    snapAssistZone = targetZone;
    snapAssistEl.textContent = '';
    var head = h('div', 'byog-os-sa-head');
    head.appendChild(h('span', '', 'Snap Assist — fill ' + targetZone));
    var xBtn = h('button', 'byog-os-sa-close', 'Dismiss');
    xBtn.type = 'button';
    xBtn.addEventListener('click', closeSnapAssist);
    head.appendChild(xBtn);
    snapAssistEl.appendChild(head);

    var grid = h('div', 'byog-os-sa-grid');
    candidates.forEach(function (w) {
      var card = h('button', 'byog-os-sa-card');
      card.type = 'button';
      card.setAttribute('data-sa-win', w.id);
      var ch = h('div', 'byog-os-sa-card-head');
      ch.appendChild(svg(w.icon));
      ch.appendChild(h('span', '', w.title));
      card.appendChild(ch);
      card.appendChild(h('span', '', w.min ? 'Minimized' : (w.snapZone ? 'Snapped ' + w.snapZone : 'Open')));
      card.addEventListener('click', function () {
        var z = snapAssistZone;
        closeSnapAssist();
        if (w.min) w.launch();
        snap(w, z, { assist: false });
      });
      grid.appendChild(card);
    });
    snapAssistEl.appendChild(grid);
    snapAssistEl.style.left = (r.x + 8) + 'px';
    snapAssistEl.style.top = (r.y + 8) + 'px';
    snapAssistEl.style.width = Math.max(200, r.w - 16) + 'px';
    snapAssistEl.style.height = Math.max(140, r.h - 16) + 'px';
    snapAssistEl.hidden = false;
    emit('wm:snapAssist', { zone: targetZone, candidates: candidates.map(function (c) { return c.id; }) });
    return true;
  }

  // ===================== Minimize All / Show Desktop (C5) =====================
  function isShowingDesktop() {
    var snapList = showDeskSnap[wsState.active];
    return !!(snapList && snapList.length);
  }

  function updateShowDesktopBtn() {
    if (!showDeskBtn) return;
    var active = isShowingDesktop();
    showDeskBtn.classList.toggle('is-active', active);
    showDeskBtn.setAttribute('aria-pressed', String(active));
  }

  function minimizeAll() {
    closeSnapAssist();
    var wsId = wsState.active;
    var vis = allWins().filter(function (w) {
      return w.open && !w.min && !w.closeTok && isOnActiveWs(w);
    }).sort(function (a, b) { return (a.z || 0) - (b.z || 0); });
    if (!vis.length) return 0;
    showDeskSnap[wsId] = vis.map(function (w) { return w.id; });
    vis.forEach(function (w) {
      if (host && host.minimize) host.minimize(w, true);
    });
    updateShowDesktopBtn();
    emit('wm:showDesktop', { active: true, workspaceId: wsId, count: vis.length });
    announce('Showing desktop (' + vis.length + ' window' + (vis.length === 1 ? '' : 's') + ' minimized)');
    return vis.length;
  }

  function restoreShowDesktop() {
    var wsId = wsState.active;
    var snapList = showDeskSnap[wsId];
    delete showDeskSnap[wsId];
    if (!snapList || !snapList.length) { updateShowDesktopBtn(); return 0; }
    var restored = 0;
    snapList.forEach(function (id) {
      var w = windows[id];
      if (w && w.open && w.min && isOnActiveWs(w)) {
        w.launch();
        restored++;
      }
    });
    updateShowDesktopBtn();
    emit('wm:showDesktop', { active: false, workspaceId: wsId, count: restored });
    announce('Restored ' + restored + ' window' + (restored === 1 ? '' : 's'));
    return restored;
  }

  function toggleShowDesktop() {
    var vis = allWins().filter(function (w) {
      return w.open && !w.min && !w.closeTok && isOnActiveWs(w);
    });
    if (vis.length > 0) return minimizeAll();
    if (isShowingDesktop()) return restoreShowDesktop();
    return 0;
  }

  // ===================== For saved workspaces (js/byog-os-workspaces.js) =====================
  function windowState(win) {
    var W = Math.max(1, vw()), H = Math.max(1, vh() - dockSpace()), g = win.geo || { x: 0, y: 0, w: W / 2, h: H / 2 };
    return { rx: g.x / W, ry: g.y / H, rw: g.w / W, rh: g.h / H, max: !!win.max, min: !!win.min, snap: win.snapZone || null, top: !!win.alwaysOnTop };
  }
  function applyWindowState(win, st) {
    if (win.pip) exitPip(win);
    if (win.fullscreen) exitFullscreen(win);
    if (!isNarrow()) {
      var W = vw(), H = Math.max(120, vh() - dockSpace()), z = st.snap && !st.max ? zoneRect(st.snap) : null;
      win.geo = { x: Math.round(st.rx * W), y: Math.round(st.ry * H), w: Math.min(W, Math.max(win.minW || 300, Math.round(st.rw * W))), h: Math.min(H, Math.max(win.minH || 220, Math.round(st.rh * H))) };
      win.max = !!st.max; win.snapped = z ? { x: win.geo.x, y: win.geo.y, w: win.geo.w, h: win.geo.h } : null; win.snapZone = z ? st.snap : null;
      if (z) { win.geo = { x: z.x, y: z.y, w: z.w, h: z.h }; win.frame.setAttribute('data-snap', st.snap); } else win.frame.removeAttribute('data-snap');
      if (win.bMax) win.bMax.setAttribute('aria-label', (win.max ? 'Restore ' : 'Maximize ') + win.title);
    }
    if (!!win.alwaysOnTop !== !!st.top) setAlwaysOnTop(win, !!st.top);
    place(win); focus(win); saveBounds(win);
    if (st.min) host.minimize(win, true);
  }

  // ===================== Virtual Desktops (C8, C9, C10) =====================
  function listWorkspaces() {
    return wsState.list.map(function (w) {
      var count = allWins().filter(function (win) {
        return win.open && !win.closeTok && !win.pip && (win.workspaceId || wsState.active) === w.id;
      }).length;
      return { id: w.id, name: w.name, active: w.id === wsState.active, windowCount: count };
    });
  }

  function getActiveWorkspace() {
    for (var i = 0; i < wsState.list.length; i++) {
      if (wsState.list[i].id === wsState.active) return { id: wsState.list[i].id, name: wsState.list[i].name };
    }
    return { id: wsState.list[0].id, name: wsState.list[0].name };
  }

  function createWorkspace(name) {
    var id = 'ws-' + (wsSeq++);
    var ws = { id: id, name: name ? String(name) : ('Desktop ' + (wsState.list.length + 1)) };
    wsState.list.push(ws);
    persistWorkspaces();
    emit('workspace:create', { id: ws.id, name: ws.name });
    announce('Created ' + ws.name);
    if (tvEl && !tvEl.hidden) paintTaskView(false);
    return ws;
  }

  function renameWorkspace(wsId, name) {
    var clean = String(name || '').trim();
    if (!clean) return false;
    for (var i = 0; i < wsState.list.length; i++) {
      if (wsState.list[i].id === wsId) {
        wsState.list[i].name = clean;
        persistWorkspaces();
        emit('workspace:rename', { id: wsId, name: clean });
        if (tvEl && !tvEl.hidden) paintTaskView(false);
        return true;
      }
    }
    return false;
  }

  function deleteWorkspace(wsId) {
    if (wsState.list.length <= 1) return false;
    var idx = -1;
    for (var i = 0; i < wsState.list.length; i++) {
      if (wsState.list[i].id === wsId) { idx = i; break; }
    }
    if (idx === -1) return false;
    var fallback = wsState.list[idx > 0 ? idx - 1 : 1];
    allWins().forEach(function (w) {
      if (w.workspaceId === wsId) w.workspaceId = fallback.id;
    });
    wsState.list.splice(idx, 1);
    delete wsState.layouts[wsId];
    delete showDeskSnap[wsId];
    var needSwitch = wsState.active === wsId;
    if (needSwitch) wsState.active = fallback.id;
    persistWorkspaces();
    applyWorkspaceVisibility();
    emit('workspace:remove', { id: wsId, fallbackId: fallback.id });
    announce('Removed desktop; windows moved to ' + fallback.name);
    if (tvEl && !tvEl.hidden) paintTaskView(false);
    return true;
  }

  function applyWorkspaceVisibility() {
    var wsId = wsState.active;
    var savedLayout = wsState.layouts[wsId];
    var W = vw(), H = Math.max(120, vh() - dockSpace());
    allWins().forEach(function (w) {
      if (!w.open || w.closeTok) return;
      var visible = isOnActiveWs(w) && !w.min;
      if (w.groupId && groups[w.groupId] && groups[w.groupId].activeId !== w.id) visible = false;
      if (visible && savedLayout && savedLayout.windows && savedLayout.windows[w.id] && !w.pip) {
        var st = savedLayout.windows[w.id];
        if (!isNarrow()) {
          w.geo = {
            x: Math.round(st.rx * W),
            y: Math.round(st.ry * H),
            w: Math.max(w.minW || 300, Math.round(st.rw * W)),
            h: Math.max(w.minH || 220, Math.round(st.rh * H))
          };
          w.max = !!st.max;
          w.snapZone = st.snap || null;
          if (w.snapZone) w.frame.setAttribute('data-snap', w.snapZone);
          else w.frame.removeAttribute('data-snap');
        }
      }
      w.frame.hidden = !visible;
      if (w.onVisibility) w.onVisibility(visible);
      if (visible) place(w);
    });
    updateAllDockBadges();
    updateShowDesktopBtn();
    var targetFocus = savedLayout && savedLayout.activeWinId && windows[savedLayout.activeWinId];
    if (targetFocus && isVisibleWin(targetFocus)) {
      focus(targetFocus);
    } else {
      var top = allWins().filter(isVisibleWin).sort(function (a, b) { return (b.z || 0) - (a.z || 0); })[0];
      if (top) focus(top);
    }
  }

  function switchWorkspace(wsId) {
    var exists = wsState.list.some(function (x) { return x.id === wsId; });
    if (!exists) return false;
    if (wsState.active === wsId) return true;
    closeSnapAssist();
    closeSnapLayoutPicker();
    hideDockPreview(true);
    snapshotActiveWorkspaceLayout();
    var prev = wsState.active;
    wsState.active = wsId;
    persistWorkspaces();
    applyWorkspaceVisibility();
    var activeObj = getActiveWorkspace();
    emit('workspace:switch', { from: prev, to: wsId, name: activeObj.name });
    announce('Switched to ' + activeObj.name);
    if (tvEl && !tvEl.hidden) paintTaskView(false);
    return true;
  }

  function stepWorkspace(delta) {
    if (wsState.list.length < 2) return false;
    var idx = 0;
    for (var i = 0; i < wsState.list.length; i++) {
      if (wsState.list[i].id === wsState.active) { idx = i; break; }
    }
    var next = wsState.list[(idx + delta + wsState.list.length) % wsState.list.length];
    return switchWorkspace(next.id);
  }

  function moveToWorkspace(winOrId, targetWsId) {
    var win = resolveWin(winOrId);
    if (!win) return false;
    var ws = wsState.list.filter(function (x) { return x.id === targetWsId; })[0];
    if (!ws) return false;
    var targets = win.groupId && groups[win.groupId] ? groups[win.groupId].members.map(resolveWin).filter(Boolean) : [win];
    var fromWs = win.workspaceId;
    targets.forEach(function (w) {
      w.workspaceId = targetWsId;
      if (w.open && !w.pip) {
        var visible = isOnActiveWs(w) && !w.min && (!w.groupId || groups[w.groupId].activeId === w.id);
        w.frame.hidden = !visible;
        if (w.onVisibility) w.onVisibility(visible);
        if (visible) place(w);
      }
    });
    snapshotActiveWorkspaceLayout();
    updateAllDockBadges();
    if (targetWsId !== wsState.active) focusNext(win);
    emit('window:workspace', { id: win.id, from: fromWs, to: targetWsId });
    announce(win.title + ' moved to ' + ws.name);
    if (tvEl && !tvEl.hidden) paintTaskView(false);
    return true;
  }

  function getWorkspaceLayout(wsId) {
    snapshotActiveWorkspaceLayout();
    return wsState.layouts[wsId || wsState.active] || null;
  }

  // ===================== Fullscreen & Picture-in-Picture (C12) =====================
  function toggleFullscreen(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.open) return false;
    if (win.fullscreen) return exitFullscreen(win);
    if (win.pip) exitPip(win);
    closeSnapAssist();
    win._preFsGeo = { x: win.geo.x, y: win.geo.y, w: win.geo.w, h: win.geo.h, max: win.max, snapZone: win.snapZone };
    win.fullscreen = true;
    win.frame.classList.add('is-fullscreen');
    if (!win._fsExitBtn) {
      var ex = h('button', 'byog-os-fs-exit', 'Exit Fullscreen (Esc)');
      ex.type = 'button';
      ex.addEventListener('click', function () { exitFullscreen(win); });
      win.frame.appendChild(ex);
      win._fsExitBtn = ex;
    }
    win._fsExitBtn.hidden = false;
    place(win);
    focus(win);
    try {
      if (win.frame.requestFullscreen && !document.fullscreenElement) {
        var pr = win.frame.requestFullscreen();
        if (pr && pr.catch) pr.catch(function () {});
      }
    } catch (e) {}
    emit('window:fullscreen', { id: win.id, fullscreen: true });
    announce(win.title + ' entered fullscreen');
    return true;
  }

  function exitFullscreen(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.fullscreen) return false;
    win.fullscreen = false;
    win.frame.classList.remove('is-fullscreen');
    if (win._fsExitBtn) win._fsExitBtn.hidden = true;
    if (win._preFsGeo) {
      win.geo = { x: win._preFsGeo.x, y: win._preFsGeo.y, w: win._preFsGeo.w, h: win._preFsGeo.h };
      win.max = !!win._preFsGeo.max;
      win.snapZone = win._preFsGeo.snapZone || null;
      win._preFsGeo = null;
    }
    try {
      if (document.fullscreenElement === win.frame && document.exitFullscreen) {
        var pr = document.exitFullscreen();
        if (pr && pr.catch) pr.catch(function () {});
      }
    } catch (e) {}
    place(win);
    focus(win);
    emit('window:fullscreen', { id: win.id, fullscreen: false });
    announce(win.title + ' exited fullscreen');
    return true;
  }

  function togglePip(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.open) return false;
    if (win.pip) return exitPip(win);
    if (win.fullscreen) exitFullscreen(win);
    if (win.groupId) ungroupWindow(win.id);
    try {
      var vid = win.body && win.body.querySelector('video');
      if (vid && document.pictureInPictureEnabled && vid.requestPictureInPicture && vid.readyState >= 1) {
        vid.requestPictureInPicture().catch(function () {});
      }
    } catch (e) {}
    win._prePipGeo = { x: win.geo.x, y: win.geo.y, w: win.geo.w, h: win.geo.h, max: win.max, snapZone: win.snapZone };
    win.pip = true;
    win.max = false;
    win.snapZone = null;
    win.frame.removeAttribute('data-snap');
    win.frame.classList.add('is-pip');
    win.frame.setAttribute('data-pip', '1');
    var a = area(), W = a.w, H = Math.max(200, a.h);
    var pw = Math.min(360, W - 24), ph = Math.min(240, H - 24);
    win.geo = { x: a.x + W - pw - 16, y: a.y + H - ph - 16, w: pw, h: ph };
    var ttext = win.frame.querySelector('.byog-os-titletext');
    if (ttext && !win._pipBadge) {
      win._pipBadge = h('span', 'byog-os-pip-badge', 'PiP');
      ttext.parentNode.insertBefore(win._pipBadge, ttext.nextSibling);
    }
    if (win._pipBadge) win._pipBadge.hidden = false;
    win.frame.hidden = false;
    if (win.onVisibility) win.onVisibility(true);
    place(win);
    focus(win);
    emit('window:pip', { id: win.id, pip: true });
    announce(win.title + ' floating in Picture-in-Picture');
    return true;
  }

  function exitPip(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.pip) return false;
    win.pip = false;
    win.frame.classList.remove('is-pip');
    win.frame.removeAttribute('data-pip');
    if (win._pipBadge) win._pipBadge.hidden = true;
    if (win._prePipGeo) {
      win.geo = { x: win._prePipGeo.x, y: win._prePipGeo.y, w: win._prePipGeo.w, h: win._prePipGeo.h };
      win.max = !!win._prePipGeo.max;
      win.snapZone = win._prePipGeo.snapZone || null;
      if (win.snapZone) win.frame.setAttribute('data-snap', win.snapZone);
      win._prePipGeo = null;
    }
    compactZ();
    place(win);
    focus(win);
    emit('window:pip', { id: win.id, pip: false });
    announce(win.title + ' exited Picture-in-Picture');
    return true;
  }

  // ===================== Window Grouping (C13) =====================
  function renderGroupTabs(groupId) {
    var g = groups[groupId];
    if (!g) return;
    g.members.forEach(function (id) {
      var w = windows[id];
      if (!w) return;
      var strip = w.frame.querySelector('.byog-os-wm-tabs');
      if (g.members.length < 2) {
        if (strip) strip.remove();
        w.frame.classList.remove('is-group-hidden');
        return;
      }
      var isActive = (g.activeId === id);
      w.frame.classList.toggle('is-group-hidden', !isActive);
      if (w.onVisibility) w.onVisibility(w.open && !w.min && isOnActiveWs(w) && isActive);
      if (!isActive) {
        if (strip) strip.remove();
        return;
      }
      if (!strip) {
        strip = h('div', 'byog-os-wm-tabs');
        strip.setAttribute('role', 'tablist');
        strip.setAttribute('aria-label', 'Window group tabs');
        var bar = w.frame.querySelector('.byog-os-titlebar');
        if (bar && bar.nextSibling) w.frame.insertBefore(strip, bar.nextSibling);
        else w.frame.insertBefore(strip, w.body);
      }
      strip.textContent = '';
      g.members.forEach(function (mid) {
        var mw = windows[mid];
        if (!mw) return;
        var tab = h('button', 'byog-os-wm-tab' + (mid === g.activeId ? ' is-active' : ''));
        tab.type = 'button';
        tab.setAttribute('role', 'tab');
        tab.setAttribute('aria-selected', String(mid === g.activeId));
        tab.setAttribute('data-tab-win', mid);
        tab.appendChild(svg(mw.icon));
        tab.appendChild(h('span', 'byog-os-wm-tab-title', mw.title));
        var ug = h('span', 'byog-os-wm-tab-ungroup', '×');
        ug.setAttribute('role', 'button');
        ug.setAttribute('aria-label', 'Ungroup ' + mw.title);
        ug.title = 'Ungroup ' + mw.title;
        ug.addEventListener('click', function (e) {
          e.stopPropagation();
          ungroupWindow(mid);
        });
        tab.appendChild(ug);
        tab.addEventListener('click', function () {
          activateGroupTab(groupId, mid);
        });
        strip.appendChild(tab);
      });
    });
  }

  function groupWindows(winOrIdA, winOrIdB) {
    var a = resolveWin(winOrIdA), b = resolveWin(winOrIdB);
    if (!a || !b || a === b || !a.open || !b.open) return null;
    if (a.pip) exitPip(a);
    if (b.pip) exitPip(b);
    var gid = a.groupId || b.groupId;
    if (!gid) {
      gid = 'grp-' + (groupSeq++);
      groups[gid] = { id: gid, members: [a.id], activeId: a.id };
      a.groupId = gid;
    }
    var g = groups[gid];
    if (b.groupId && b.groupId !== gid) ungroupWindow(b.id);
    if (g.members.indexOf(a.id) === -1) { g.members.push(a.id); a.groupId = gid; }
    if (g.members.indexOf(b.id) === -1) { g.members.push(b.id); b.groupId = gid; }
    b.workspaceId = a.workspaceId;
    b.geo = { x: a.geo.x, y: a.geo.y, w: a.geo.w, h: a.geo.h };
    b.max = a.max;
    b.snapZone = a.snapZone;
    b.alwaysOnTop = a.alwaysOnTop;
    b.min = false;
    g.activeId = b.id;
    renderGroupTabs(gid);
    place(b);
    focus(b);
    emit('window:group', { groupId: gid, members: g.members.slice(), activeId: g.activeId });
    announce('Grouped ' + a.title + ' and ' + b.title);
    return gid;
  }

  function activateGroupTab(groupId, winId) {
    var g = groups[groupId];
    if (!g || g.members.indexOf(winId) === -1) return false;
    var prev = windows[g.activeId];
    var next = windows[winId];
    if (!next) return false;
    if (prev && prev.geo) {
      next.geo = { x: prev.geo.x, y: prev.geo.y, w: prev.geo.w, h: prev.geo.h };
      next.max = prev.max;
      next.snapZone = prev.snapZone;
    }
    g.activeId = winId;
    next.min = false;
    next.frame.hidden = false;
    renderGroupTabs(groupId);
    place(next);
    focus(next);
    emit('window:groupTab', { groupId: groupId, activeId: winId });
    return true;
  }

  function ungroupWindow(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.groupId) return false;
    var gid = win.groupId;
    var g = groups[gid];
    win.groupId = null;
    win.frame.classList.remove('is-group-hidden');
    var strip = win.frame.querySelector('.byog-os-wm-tabs');
    if (strip) strip.remove();
    if (win.open && !win.min && isOnActiveWs(win)) {
      win.frame.hidden = false;
      if (win.onVisibility) win.onVisibility(true);
      if (win.geo && !win.max && !isNarrow()) {
        win.geo.x = Math.min(vw() - win.geo.w - 10, win.geo.x + 24);
        win.geo.y = Math.min(vh() - dockSpace() - win.geo.h - 10, win.geo.y + 24);
      }
      place(win);
    }
    if (g) {
      var idx = g.members.indexOf(win.id);
      if (idx !== -1) g.members.splice(idx, 1);
      if (g.members.length <= 1) {
        var lastId = g.members[0];
        delete groups[gid];
        if (lastId && windows[lastId]) {
          var lw = windows[lastId];
          lw.groupId = null;
          lw.frame.classList.remove('is-group-hidden');
          var ls = lw.frame.querySelector('.byog-os-wm-tabs');
          if (ls) ls.remove();
          if (lw.open && !lw.min && isOnActiveWs(lw)) {
            lw.frame.hidden = false;
            if (lw.onVisibility) lw.onVisibility(true);
            place(lw);
          }
        }
      } else {
        if (g.activeId === win.id) g.activeId = g.members[0];
        renderGroupTabs(gid);
      }
    }
    emit('window:ungroup', { id: win.id, groupId: gid });
    announce('Ungrouped ' + win.title);
    return true;
  }

  function getGroup(winOrId) {
    var win = resolveWin(winOrId);
    if (!win || !win.groupId || !groups[win.groupId]) return null;
    var g = groups[win.groupId];
    return { id: g.id, members: g.members.slice(), activeId: g.activeId };
  }

  function listGroups() {
    return Object.keys(groups).map(function (id) {
      return { id: id, members: groups[id].members.slice(), activeId: groups[id].activeId };
    });
  }

  // ===================== Taskbar Window Previews (C6) =====================
  function snippetForWin(win) {
    if (!win || !win.body) return '';
    if (win.id === 'portal') return 'BYOG Game Portal — sandboxed local game launcher';
    if (win.id === 'music') return 'Music Mode — audio overlay & player controls';
    var txt = (win.body.innerText || win.body.textContent || '').replace(/s+/g, ' ').trim();
    return txt.slice(0, 110) || (win.title + ' window');
  }

  function hideDockPreview(immediate) {
    clearTimeout(dockPreviewTimer);
    if (immediate) {
      if (dockPreviewEl) dockPreviewEl.hidden = true;
      return;
    }
    dockPreviewTimer = setTimeout(function () {
      if (dockPreviewEl) dockPreviewEl.hidden = true;
    }, 180);
  }

  function showDockPreview(appId, anchorEl) {
    if (isNarrow()) return false;
    var openWins = getWindowsForApp(appId).filter(function (w) { return w.open && !w.closeTok; });
    if (!openWins.length) { hideDockPreview(true); return false; }
    clearTimeout(dockPreviewTimer);
    if (!dockPreviewEl) {
      dockPreviewEl = h('div', 'byog-os-dock-preview');
      dockPreviewEl.id = 'byog-os-dock-preview';
      dockPreviewEl.setAttribute('role', 'region');
      dockPreviewEl.setAttribute('aria-label', 'Window previews');
      dockPreviewEl.addEventListener('pointerenter', function () { clearTimeout(dockPreviewTimer); });
      dockPreviewEl.addEventListener('pointerleave', function () { hideDockPreview(false); });
      document.body.appendChild(dockPreviewEl);
    }
    dockPreviewEl.textContent = '';
    openWins.forEach(function (w) {
      var card = h('div', 'byog-os-preview-card');
      card.setAttribute('data-preview-win', w.id);
      var head = h('div', 'byog-os-preview-head');
      head.appendChild(svg(w.icon));
      head.appendChild(h('span', 'byog-os-preview-title', w.title));
      var xBtn = h('button', 'byog-os-preview-close');
      xBtn.type = 'button';
      xBtn.setAttribute('aria-label', 'Close ' + w.title);
      xBtn.appendChild(svg(ICON_CLOSE));
      xBtn.addEventListener('click', function (e) {
        e.stopPropagation();
        if (host && host.closeWin) host.closeWin(w);
        hideDockPreview(true);
      });
      head.appendChild(xBtn);
      card.appendChild(head);

      var thumb = h('button', 'byog-os-preview-thumb');
      thumb.type = 'button';
      thumb.setAttribute('aria-label', 'Focus ' + w.title);
      thumb.appendChild(h('div', 'byog-os-preview-snippet', snippetForWin(w)));
      var meta = h('div', 'byog-os-preview-meta');
      var wsObj = wsState.list.filter(function (x) { return x.id === w.workspaceId; })[0];
      meta.appendChild(h('span', '', w.min ? 'Minimized' : (w.snapZone ? 'Snapped ' + w.snapZone : (w.max ? 'Maximized' : 'Open'))));
      meta.appendChild(h('span', '', wsObj ? wsObj.name : 'Desktop 1'));
      thumb.appendChild(meta);
      thumb.addEventListener('click', function () {
        hideDockPreview(true);
        if (w.workspaceId && w.workspaceId !== wsState.active && !w.pip) switchWorkspace(w.workspaceId);
        w.launch();
      });
      card.appendChild(thumb);
      dockPreviewEl.appendChild(card);
    });
    dockPreviewEl.hidden = false;
    var r = anchorEl ? anchorEl.getBoundingClientRect() : { left: vw() / 2, top: vh() - dockSpace(), width: 40 };
    var pw = dockPreviewEl.offsetWidth || 200;
    OS.launcher.besideDock(dockPreviewEl, r, Math.round(r.left + r.width / 2 - pw / 2), 8);
    return true;
  }

  // ===================== Alt+Tab Modal Window Switcher (C6) =====================
  function paintAltTab() {
    if (!altTabEl) return;
    var listEl = altTabEl.querySelector('.byog-os-alttab-list');
    listEl.textContent = '';
    if (!altTabList.length) {
      listEl.appendChild(h('p', '', 'No open windows on this desktop.'));
      return;
    }
    altTabList.forEach(function (w, i) {
      var card = h('button', 'byog-os-alttab-card' + (i === altTabSel ? ' is-selected' : ''));
      card.type = 'button';
      card.setAttribute('data-alttab-win', w.id);
      card.appendChild(svg(w.icon));
      card.appendChild(h('strong', '', w.title));
      card.appendChild(h('span', '', w.min ? 'Minimized' : (w.alwaysOnTop ? 'On top' : (w.snapZone || 'Open'))));
      card.addEventListener('click', function () {
        altTabSel = i;
        commitAltTab();
      });
      listEl.appendChild(card);
      if (i === altTabSel) card.focus({ preventScroll: true });
    });
  }

  function openAltTab(opts) {
    opts = opts || {};
    closeTaskView(false);
    closeSnapAssist();
    if (!altTabEl) {
      altTabEl = h('div', 'byog-os-alttab');
      altTabEl.id = 'byog-os-alttab';
      altTabEl.setAttribute('role', 'dialog');
      altTabEl.setAttribute('aria-label', 'Window switcher');
      altTabEl.tabIndex = -1;
      var panel = h('div', 'byog-os-alttab-panel');
      var head = h('div', 'byog-os-alttab-head');
      head.appendChild(h('strong', '', 'Switch Window'));
      head.appendChild(h('span', '', 'Arrows / Tab to select · Enter to focus · Esc to close'));
      panel.appendChild(head);
      panel.appendChild(h('div', 'byog-os-alttab-list'));
      altTabEl.appendChild(panel);
      altTabEl.addEventListener('pointerdown', function (e) { if (e.target === altTabEl) closeAltTab(); });
      altTabEl.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAltTab(); }
        else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); commitAltTab(); }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); stepAltTab(1); }
        else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || (e.key === 'Tab' && e.shiftKey)) { e.preventDefault(); stepAltTab(-1); }
      });
      document.body.appendChild(altTabEl);
    }
    altTabList = allWins().filter(function (w) { return w.open && !w.closeTok && isOnActiveWs(w); })
      .sort(function (a, b) {
        if (!!a.min !== !!b.min) return a.min ? 1 : -1;
        return (b.z || 0) - (a.z || 0);
      });
    altTabSticky = !!opts.sticky;
    altTabHoldAlt = !!opts.holdAlt;
    altTabSel = altTabList.length > 1 ? 1 : 0;
    altTabEl.hidden = false;
    paintAltTab();
    emit('wm:altTab', { open: true, count: altTabList.length });
    return true;
  }

  function stepAltTab(dir) {
    if (!altTabEl || altTabEl.hidden) return openAltTab({ holdAlt: true });
    if (!altTabList.length) return false;
    var step = dir < 0 ? -1 : 1;
    altTabSel = (altTabSel + step + altTabList.length) % altTabList.length;
    paintAltTab();
    return true;
  }

  function commitAltTab() {
    var pick = altTabList[altTabSel];
    closeAltTab();
    if (pick) pick.launch();
    return !!pick;
  }

  function closeAltTab() {
    if (!altTabEl || altTabEl.hidden) return;
    altTabEl.hidden = true;
    altTabHoldAlt = false;
    altTabSticky = false;
    emit('wm:altTab', { open: false });
  }

  // ===================== Task View / Mission Control (C7, C8, C9) =====================
  function paintTaskView(focusSel) {
    if (!tvEl) return;
    tvWsBar.textContent = '';
    var wsList = listWorkspaces();
    wsList.forEach(function (ws) {
      var pill = h('div', 'byog-os-tv-ws' + (ws.active ? ' is-active' : ''));
      pill.setAttribute('data-ws-id', ws.id);
      pill.setAttribute('role', 'button');
      pill.tabIndex = 0;
      pill.appendChild(h('span', 'byog-os-tv-ws-name', ws.name));
      pill.appendChild(h('span', 'byog-os-tv-ws-count', String(ws.windowCount)));
      if (wsList.length > 1) {
        var del = h('button', 'byog-os-tv-ws-del');
        del.type = 'button';
        del.setAttribute('aria-label', 'Close ' + ws.name);
        del.appendChild(svg(ICON_CLOSE));
        del.addEventListener('click', function (e) { e.stopPropagation(); deleteWorkspace(ws.id); });
        pill.appendChild(del);
      }
      pill.addEventListener('click', function () { switchWorkspace(ws.id); });
      pill.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); switchWorkspace(ws.id); }
      });
      pill.addEventListener('dragover', function (e) {
        e.preventDefault();
        pill.classList.add('is-drop-over');
      });
      pill.addEventListener('dragleave', function () { pill.classList.remove('is-drop-over'); });
      pill.addEventListener('drop', function (e) {
        e.preventDefault();
        pill.classList.remove('is-drop-over');
        var wid = e.dataTransfer && e.dataTransfer.getData('text/byog-win');
        if (wid) moveToWorkspace(wid, ws.id);
      });
      tvWsBar.appendChild(pill);
    });
    var addWs = h('button', 'byog-os-tv-ws-add');
    addWs.type = 'button';
    addWs.id = 'byog-os-tv-add-ws';
    addWs.appendChild(svg(ICON_PLUS));
    addWs.appendChild(h('span', '', 'New desktop'));
    addWs.addEventListener('click', function () { createWorkspace(); });
    tvWsBar.appendChild(addWs);

    tvList = allWins().filter(function (w) { return w.open && !w.closeTok && isOnActiveWs(w); })
      .sort(function (a, b) {
        if (!!a.min !== !!b.min) return a.min ? 1 : -1;
        return (b.z || 0) - (a.z || 0);
      });
    if (tvSel >= tvList.length) tvSel = Math.max(0, tvList.length - 1);
    tvGrid.textContent = '';
    if (!tvList.length) {
      tvGrid.appendChild(h('p', 'byog-os-taskview-empty', 'No open windows on ' + getActiveWorkspace().name + '.'));
      if (focusSel) tvEl.focus({ preventScroll: true });
      return;
    }
    tvList.forEach(function (w, i) {
      var card = h('div', 'byog-os-tv-card' + (i === tvSel ? ' is-selected' : ''));
      card.setAttribute('data-tv-win', w.id);
      card.draggable = true;
      card.addEventListener('dragstart', function (e) {
        if (e.dataTransfer) {
          e.dataTransfer.setData('text/byog-win', w.id);
          e.dataTransfer.effectAllowed = 'move';
        }
      });
      var openBtn = h('button', 'byog-os-tv-open');
      openBtn.type = 'button';
      openBtn.setAttribute('data-app', w.appId);
      openBtn.setAttribute('data-win', w.id);
      openBtn.appendChild(svg(w.icon));
      openBtn.appendChild(h('strong', '', w.title));
      var badges = h('div', 'byog-os-tv-badges');
      badges.appendChild(h('span', 'byog-os-tv-badge', w.min ? 'Minimized' : (w.snapZone ? 'Snapped ' + w.snapZone : (w.max ? 'Maximized' : 'Open'))));
      if (w.alwaysOnTop) badges.appendChild(h('span', 'byog-os-tv-badge', 'On Top'));
      if (w.pip) badges.appendChild(h('span', 'byog-os-tv-badge', 'PiP'));
      if (w.groupId) badges.appendChild(h('span', 'byog-os-tv-badge', 'Grouped'));
      openBtn.appendChild(badges);
      openBtn.addEventListener('click', function () {
        closeTaskView(false);
        w.launch();
      });

      var xBtn = h('button', 'byog-os-tv-close');
      xBtn.type = 'button';
      xBtn.setAttribute('aria-label', 'Close ' + w.title);
      xBtn.appendChild(svg(ICON_CLOSE));
      xBtn.addEventListener('click', function () {
        if (host && host.closeWin) host.closeWin(w);
        setTimeout(function () { if (tvEl && !tvEl.hidden) paintTaskView(false); }, 190);
      });

      card.appendChild(openBtn);
      card.appendChild(xBtn);

      if (wsList.length > 1) {
        var actions = h('div', 'byog-os-tv-card-actions');
        wsList.forEach(function (ws) {
          if (ws.id === wsState.active) return;
          var mv = h('button', 'byog-os-tv-move', '→ ' + ws.name);
          mv.type = 'button';
          mv.setAttribute('aria-label', 'Move ' + w.title + ' to ' + ws.name);
          mv.addEventListener('click', function (e) {
            e.stopPropagation();
            moveToWorkspace(w.id, ws.id);
          });
          actions.appendChild(mv);
        });
        card.appendChild(actions);
      }

      tvGrid.appendChild(card);
      if (focusSel && i === tvSel) openBtn.focus({ preventScroll: true });
    });
  }

  function openTaskView() {
    closeAltTab();
    closeSnapAssist();
    closeSnapLayoutPicker();
    hideDockPreview(true);
    if (host && host.hideFlyouts) host.hideFlyouts();
    if (!tvEl) {
      tvEl = h('div', 'byog-os-taskview');
      tvEl.id = 'byog-os-taskview';
      tvEl.setAttribute('role', 'dialog');
      tvEl.setAttribute('aria-label', 'Task view and virtual desktops');
      tvEl.tabIndex = -1;
      tvEl.appendChild(h('p', 'byog-os-taskview-head', 'Task View & Virtual Desktops'));
      tvWsBar = h('div', 'byog-os-tv-wsbar');
      tvWsBar.setAttribute('role', 'region');
      tvWsBar.setAttribute('aria-label', 'Virtual desktops');
      tvEl.appendChild(tvWsBar);
      tvGrid = h('div', 'byog-os-taskview-grid');
      tvEl.appendChild(tvGrid);
      tvEl.appendChild(h('p', 'byog-os-taskview-hint', 'Drag windows onto a desktop to move them. Alt+` switches windows. Esc closes.'));
      tvEl.addEventListener('pointerdown', function (e) { if (e.target === tvEl || e.target === tvGrid) closeTaskView(false); });
      tvEl.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeTaskView(true); }
        else if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          if (!tvList.length) return;
          e.preventDefault();
          tvSel = (tvSel + 1) % tvList.length;
          paintTaskView(true);
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          if (!tvList.length) return;
          e.preventDefault();
          tvSel = (tvSel + tvList.length - 1) % tvList.length;
          paintTaskView(true);
        }
      });
      document.body.appendChild(tvEl);
    }
    tvSel = 0;
    tvEl.hidden = false;
    paintTaskView(true);
    if (host && host.sfx) host.sfx('menu');
    emit('wm:taskView', { open: true, workspaceId: wsState.active });
    return true;
  }

  function closeTaskView(restoreFocus) {
    if (!tvEl || tvEl.hidden) return;
    tvEl.hidden = true;
    emit('wm:taskView', { open: false });
    if (restoreFocus) {
      var btn = document.getElementById('byog-os-taskview-btn');
      if (btn) btn.focus({ preventScroll: true });
    }
  }

  // ===================== Window Context Menu Builder =====================
  function buildWindowMenuItems(win) {
    var n = isNarrow();
    var items = [
      { label: 'Snap left half', fn: function () { snap(win, 'left'); }, disabled: n },
      { label: 'Snap right half', fn: function () { snap(win, 'right'); }, disabled: n },
      { label: 'Snap top-left quarter', fn: function () { snap(win, 'tl'); }, disabled: n },
      { label: 'Snap top-right quarter', fn: function () { snap(win, 'tr'); }, disabled: n },
      { label: 'Snap bottom-left quarter', fn: function () { snap(win, 'bl'); }, disabled: n },
      { label: 'Snap bottom-right quarter', fn: function () { snap(win, 'br'); }, disabled: n },
      '-',
      { label: win.alwaysOnTop ? '✓ Always on top' : 'Always on top', fn: function () { toggleAlwaysOnTop(win); } },
      { label: win.fullscreen ? '✓ Fullscreen' : 'Fullscreen', fn: function () { toggleFullscreen(win); } },
      { label: win.pip ? '✓ Picture-in-Picture' : 'Picture-in-Picture', fn: function () { togglePip(win); } },
      '-'
    ];
    if (win.appId !== 'portal' && win.appId !== 'music') {
      items.push({ label: 'New ' + (win.baseTitle || win.title) + ' window', fn: function () { openNewWindow(win.appId); } });
    }
    if (win.groupId) {
      items.push({ label: 'Ungroup window', fn: function () { ungroupWindow(win); } });
    } else {
      var peers = allWins().filter(function (w) { return w !== win && w.open && !w.closeTok && !w.pip && isOnActiveWs(w); });
      if (peers.length) {
        items.push({ label: 'Group with ' + peers[0].title, fn: function () { groupWindows(peers[0], win); }, disabled: n });
      }
    }
    var otherWs = wsState.list.filter(function (x) { return x.id !== win.workspaceId; });
    otherWs.forEach(function (ws) {
      items.push({ label: 'Move to ' + ws.name, fn: function () { moveToWorkspace(win, ws.id); } });
    });
    items.push({ label: 'Move to new desktop', fn: function () { var nw = createWorkspace(); moveToWorkspace(win, nw.id); } });
    items.push('-');
    items.push({ label: win.max ? 'Restore' : 'Maximize', fn: function () { toggleMax(win); }, disabled: n });
    items.push({ label: 'Minimize', fn: function () { if (host && host.minimize) host.minimize(win); } });
    items.push({ label: 'Close', fn: function () { if (host && host.closeWin) host.closeWin(win); } });
    return items;
  }

  // ===================== Global Listeners & Shortcut Registration (C11) =====================
  function registerShortcuts() {
    if (!OS.keys) return;
    OS.keys.registerCommand({ id: 'wm.taskView', title: 'Toggle Task View & Virtual Desktops', category: 'Window Manager', defaultChord: 'Alt+V', scope: 'global', run: function () {
      if (tvEl && !tvEl.hidden) closeTaskView(true); else openTaskView();
    } });
    OS.keys.registerCommand({ id: 'wm.altTab', title: 'Open Window Switcher (Alt+Tab)', category: 'Window Manager', defaultChord: 'Ctrl+Alt+Tab', scope: 'global', allowInInput: true, run: function () {
      if (altTabEl && !altTabEl.hidden) stepAltTab(1); else openAltTab({ sticky: true });
    } });
    OS.keys.registerCommand({ id: 'wm.showDesktop', title: 'Minimize all / Show desktop', category: 'Window Manager', defaultChord: 'Alt+Shift+D', scope: 'global', run: function () { toggleShowDesktop(); } });
    OS.keys.registerCommand({ id: 'wm.toggleAlwaysOnTop', title: 'Toggle Always-on-Top on active window', category: 'Window Manager', defaultChord: 'Alt+Shift+P', scope: 'global', run: function () { var f = getFocused(); if (f) toggleAlwaysOnTop(f); } });
    OS.keys.registerCommand({ id: 'wm.toggleFullscreen', title: 'Toggle Fullscreen on active window', category: 'Window Manager', defaultChord: 'Alt+Shift+F', scope: 'global', run: function () { var f = getFocused(); if (f) toggleFullscreen(f); } });
    OS.keys.registerCommand({ id: 'wm.togglePip', title: 'Toggle Picture-in-Picture on active window', category: 'Window Manager', defaultChord: 'Alt+Shift+I', scope: 'global', run: function () { var f = getFocused(); if (f) togglePip(f); } });
    OS.keys.registerCommand({ id: 'wm.tileWorkspace', title: 'Tile windows on active desktop', category: 'Window Manager', defaultChord: 'Alt+Shift+T', scope: 'global', run: function () {
      var presets = ['halves', 'thirds', 'main-side', 'quad'];
      var cur = OS.prefs ? OS.prefs.get('wm.tilingPreset', 'halves') : 'halves';
      var next = presets[(presets.indexOf(cur) + 1) % presets.length];
      tileWorkspace(next);
    } });
    OS.keys.registerCommand({ id: 'wm.workspaceNew', title: 'Create new virtual desktop', category: 'Workspaces', defaultChord: 'Alt+Shift+N', scope: 'global', run: function () { var w = createWorkspace(); switchWorkspace(w.id); } });
    OS.keys.registerCommand({ id: 'wm.workspacePrev', title: 'Switch to previous virtual desktop', category: 'Workspaces', defaultChord: 'Alt+Shift+[', scope: 'global', run: function () { stepWorkspace(-1); } });
    OS.keys.registerCommand({ id: 'wm.workspaceNext', title: 'Switch to next virtual desktop', category: 'Workspaces', defaultChord: 'Alt+Shift+]', scope: 'global', run: function () { stepWorkspace(1); } });
    OS.keys.registerCommand({ id: 'wm.movePrevWorkspace', title: 'Move active window to previous desktop', category: 'Workspaces', defaultChord: 'Ctrl+Alt+ArrowLeft', scope: 'global', run: function () {
      var f = getFocused(); if (!f || wsState.list.length < 2) return;
      var idx = wsState.list.findIndex(function (x) { return x.id === wsState.active; });
      var target = wsState.list[(idx - 1 + wsState.list.length) % wsState.list.length];
      moveToWorkspace(f, target.id);
    } });
    OS.keys.registerCommand({ id: 'wm.moveNextWorkspace', title: 'Move active window to next desktop', category: 'Workspaces', defaultChord: 'Ctrl+Alt+ArrowRight', scope: 'global', run: function () {
      var f = getFocused(); if (!f || wsState.list.length < 2) return;
      var idx = wsState.list.findIndex(function (x) { return x.id === wsState.active; });
      var target = wsState.list[(idx + 1) % wsState.list.length];
      moveToWorkspace(f, target.id);
    } });
    [1, 2, 3, 4].forEach(function (n) {
      OS.keys.registerCommand({ id: 'wm.workspace' + n, title: 'Switch to Desktop ' + n, category: 'Workspaces', defaultChord: 'Alt+' + n, scope: 'global', run: function () {
        if (wsState.list[n - 1]) switchWorkspace(wsState.list[n - 1].id);
      } });
    });
  }

  document.addEventListener('keyup', function (e) {
    if (altTabHoldAlt && e.key === 'Alt' && altTabEl && !altTabEl.hidden) {
      commitAltTab();
    }
  }, true);

  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      if (snapAssistEl && !snapAssistEl.hidden) { e.preventDefault(); closeSnapAssist(); return; }
      if (snapPickerEl && !snapPickerEl.hidden) { e.preventDefault(); closeSnapLayoutPicker(); return; }
      var fsWin = allWins().filter(function (w) { return w.fullscreen; })[0];
      if (fsWin) { e.preventDefault(); exitFullscreen(fsWin); }
    }
  });

  document.addEventListener('pointerdown', function (e) {
    if (snapAssistEl && !snapAssistEl.hidden && !snapAssistEl.contains(e.target)) closeSnapAssist();
    if (snapPickerEl && !snapPickerEl.hidden && !snapPickerEl.contains(e.target)) closeSnapLayoutPicker();
  }, true);

  // ===================== Initialization =====================
  function init(hApi) {
    host = hApi || {};
    loadWorkspaces();
    registerShortcuts();
    if (host.dockEl && !document.getElementById('byog-os-show-desktop')) {
      showDeskBtn = h('button', 'byog-os-show-desktop');
      showDeskBtn.id = 'byog-os-show-desktop';
      showDeskBtn.type = 'button';
      showDeskBtn.setAttribute('aria-label', 'Show desktop');
      showDeskBtn.setAttribute('aria-pressed', 'false');
      showDeskBtn.setAttribute('data-tip', 'Show desktop (Alt+Shift+D)');
      showDeskBtn.title = 'Show desktop (Alt+Shift+D)';
      showDeskBtn.addEventListener('click', function () { toggleShowDesktop(); });
      host.dockEl.appendChild(showDeskBtn);
    }
    emit('wm:ready', { workspaceId: wsState.active });
  }

  // ===================== Public API (OS.wm) =====================
  OS.wm = Object.freeze({
    init: init,
    registerWindow: registerWindow,
    unregisterWindow: unregisterWindow,
    getWindow: function (id) { return windows[id] || null; },
    listWindows: function (filter) {
      var list = allWins();
      if (!filter) return list;
      return list.filter(function (w) {
        if (filter.open && (!w.open || w.closeTok)) return false;
        if (filter.visible && !isVisibleWin(w)) return false;
        if (filter.appId && w.appId !== filter.appId) return false;
        if (filter.workspaceId && w.workspaceId !== filter.workspaceId) return false;
        return true;
      });
    },
    getWindowsForApp: getWindowsForApp,
    getFocused: getFocused,
    openNewWindow: openNewWindow,
    focus: focus,
    focusNext: focusNext,
    setAlwaysOnTop: setAlwaysOnTop,
    toggleAlwaysOnTop: toggleAlwaysOnTop,
    place: place,
    placeAll: placeAll,
    syncGroupGeometry: syncGroupGeometry,
    detectSnapZone: detectSnapZone,
    zoneRect: zoneRect,
    showSnapPreview: showSnapPreview,
    snap: snap,
    unsnap: unsnap,
    toggleMax: toggleMax,
    tileWorkspace: tileWorkspace,
    openSnapLayoutPicker: openSnapLayoutPicker,
    closeSnapLayoutPicker: closeSnapLayoutPicker,
    openSnapAssist: openSnapAssist,
    closeSnapAssist: closeSnapAssist,
    saveBounds: saveBounds,
    restoreBounds: restoreBounds,
    minimizeAll: minimizeAll,
    restoreShowDesktop: restoreShowDesktop,
    toggleShowDesktop: toggleShowDesktop,
    isShowingDesktop: isShowingDesktop,
    windowState: windowState, applyWindowState: applyWindowState, minimize: function (win) { host.minimize(win, true); },
    listWorkspaces: listWorkspaces,
    getActiveWorkspace: getActiveWorkspace,
    createWorkspace: createWorkspace,
    renameWorkspace: renameWorkspace,
    deleteWorkspace: deleteWorkspace,
    switchWorkspace: switchWorkspace,
    stepWorkspace: stepWorkspace,
    moveToWorkspace: moveToWorkspace,
    getWorkspaceLayout: getWorkspaceLayout,
    openTaskView: openTaskView,
    closeTaskView: closeTaskView,
    openAltTab: openAltTab,
    stepAltTab: stepAltTab,
    commitAltTab: commitAltTab,
    closeAltTab: closeAltTab,
    showDockPreview: showDockPreview,
    hideDockPreview: hideDockPreview,
    toggleFullscreen: toggleFullscreen,
    exitFullscreen: exitFullscreen,
    togglePip: togglePip,
    exitPip: exitPip,
    groupWindows: groupWindows,
    ungroupWindow: ungroupWindow,
    activateGroupTab: activateGroupTab,
    getGroup: getGroup,
    listGroups: listGroups,
    buildWindowMenuItems: buildWindowMenuItems,
    updateDockBadges: updateDockBadges,
    isOnActiveWs: isOnActiveWs,
    snapshotActiveWorkspaceLayout: snapshotActiveWorkspaceLayout
  });
})();
