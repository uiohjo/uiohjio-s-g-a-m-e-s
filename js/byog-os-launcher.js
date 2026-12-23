/*
 * Uiohjo OS — Taskbar, Dock & Native Launcher (Milestone 6, Stream B).
 *
 * Exposes window.BYOG_OS_KERNEL.launcher (OS.launcher) while strictly preserving
 * all M3–M5 kernel APIs, #byog-os-dock-<appId>, .byog-os-dock-count,
 * #byog-os-start, #byog-os-start-btn, and .byog-os-start-item[data-app].
 *
 * Features:
 *   D1  User-controlled pinning, unpinning, and drag-and-drop reordering
 *   D2  Native Start-menu-style launcher and fullscreen application grid
 *   D3  Categories, search, suggestions, and recent/frequent applications
 *   D4  Custom launcher shortcuts (URL, VFS file, command, app)
 *   D5  Dock auto-hide, edge position (bottom/left/right/top), size, magnification
 *   D6  Notification unread badges per appId subscribed to Notification Bus events
 */
(function () {
  'use strict';

  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.launcher) return;

  var DEFAULT_PINNED = ['portal', 'files', 'browser', 'editor', 'photos', 'calculator', 'music', 'settings'];

  if (OS.prefs && OS.prefs.define) {
    OS.prefs.define('dock.pinned', { type: 'array', scope: 'accountSynced', default: DEFAULT_PINNED });
    OS.prefs.define('dock.position', { type: 'enum', scope: 'deviceLocal', default: 'bottom', values: ['bottom', 'left', 'right', 'top'] });
    OS.prefs.define('dock.size', { type: 'enum', scope: 'deviceLocal', default: 'medium', values: ['small', 'medium', 'large'] });
    OS.prefs.define('dock.style', { type: 'enum', scope: 'deviceLocal', default: 'taskbar', values: ['taskbar', 'floating', 'compact'] });
    OS.prefs.define('dock.density', { type: 'enum', scope: 'deviceLocal', default: 'normal', values: ['tight', 'normal', 'roomy'] });
    OS.prefs.define('dock.seeThrough', { type: 'number', scope: 'deviceLocal', default: 14, min: 0, max: 40 });
    OS.prefs.define('dock.autoHide', { type: 'boolean', scope: 'deviceLocal', default: false });
    OS.prefs.define('dock.magnify', { type: 'boolean', scope: 'deviceLocal', default: false });
    OS.prefs.define('launcher.mode', { type: 'enum', scope: 'deviceLocal', default: 'start', values: ['start', 'grid'] });
    OS.prefs.define('launcher.customShortcuts', { type: 'array', scope: 'accountSynced', default: [] });
    OS.prefs.define('launcher.frecency', { type: 'object', scope: 'deviceLocal', default: {} });
  }

  var host = null;
  var dockEl = null;
  var dockAppsEl = null;
  var startEl = null;
  var startBtn = null;
  var autoHideZone = null;
  var hideTimer = null;
  var badges = Object.create(null);
  var activeCategory = 'all';
  var initialized = false;

  // ===================== Helpers =====================
  function h(tag, cls, text) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function getPref(k, fb) {
    return (OS.prefs && OS.prefs.get) ? OS.prefs.get(k, fb) : fb;
  }

  function setPref(k, v) {
    if (OS.prefs && OS.prefs.set) OS.prefs.set(k, v);
  }

  function emit(topic, payload) {
    if (OS.events && OS.events.emit) OS.events.emit(topic, payload);
  }

  function uid(prefix) {
    return (prefix || 'lsc') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6);
  }

  function getCategoryForApp(desc) {
    if (!desc) return 'apps';
    if (desc.group === 'system' || desc.id === 'settings' || desc.id === 'about') return 'system';
    if (desc.id === 'files' || desc.id === 'photos' || desc.id === 'music') return 'media';
    if (desc.category === 'custom') return 'custom';
    return 'apps';
  }

  // ===================== D3: Frecency Tracking =====================
  function recordLaunch(appId) {
    if (!appId || !OS.privacy.records('programs')) return;
    var map = Object.assign({}, getPref('launcher.frecency', {}) || {});
    var cur = map[appId] || { count: 0, lastUsed: 0 };
    map[appId] = { count: (cur.count || 0) + 1, lastUsed: Date.now() };
    setPref('launcher.frecency', map);
    emit('launcher:frecency', { appId: appId, entry: map[appId] });
  }

  function getRecent(limit) {
    var lim = limit || 6;
    var map = getPref('launcher.frecency', {}) || {};
    var now = Date.now();
    var entries = Object.keys(map).map(function (id) {
      var item = map[id] || { count: 0, lastUsed: 0 };
      var ageHours = Math.max(0.1, (now - (item.lastUsed || 0)) / 3600000);
      var score = (item.count || 1) / Math.pow(ageHours + 1, 0.35);
      return { id: id, count: item.count || 0, lastUsed: item.lastUsed || 0, score: score };
    });
    entries.sort(function (a, b) { return b.score - a.score; });
    return entries.slice(0, lim);
  }

  // ===================== D1: Pinning, Unpinning & Reordering =====================
  function getPinned() {
    var p = getPref('dock.pinned', DEFAULT_PINNED);
    return Array.isArray(p) && p.length ? p.slice() : DEFAULT_PINNED.slice();
  }

  function applyDockOrder() {
    if (!dockAppsEl) return;
    var pinned = getPinned();
    var pinnedSet = Object.create(null);
    pinned.forEach(function (id) { pinnedSet[id] = true; });

    // Reorder pinned buttons first in exact pinned order
    pinned.forEach(function (id) {
      var btn = document.getElementById('byog-os-dock-' + id);
      if (btn && btn.parentNode === dockAppsEl) {
        btn.classList.add('is-pinned');
        dockAppsEl.appendChild(btn);
      }
    });

    // Unpinned buttons remain in DOM (visible when running, hidden when closed via CSS .byog-os-dock-app:not(.is-pinned):not(.is-open))
    Array.prototype.slice.call(dockAppsEl.querySelectorAll('.byog-os-dock-app')).forEach(function (btn) {
      var id = btn.id.replace('byog-os-dock-', '');
      var isPinned = !!pinnedSet[id];
      btn.classList.toggle('is-pinned', isPinned);
      if (!isPinned) dockAppsEl.appendChild(btn);
    });

    emit('dock:pinnedChanged', { pinned: pinned });
  }

  function setPinned(ids) {
    if (!Array.isArray(ids)) return getPinned();
    var seen = Object.create(null);
    var clean = [];
    ids.forEach(function (id) {
      if (typeof id === 'string' && id && !seen[id]) { seen[id] = true; clean.push(id); }
    });
    setPref('dock.pinned', clean);
    applyDockOrder();
    renderLauncherBody();
    return clean;
  }

  function pin(appId) {
    if (!appId) return getPinned();
    var cur = getPinned();
    if (cur.indexOf(appId) === -1) cur.push(appId);
    return setPinned(cur);
  }

  function unpin(appId) {
    if (!appId) return getPinned();
    var cur = getPinned().filter(function (id) { return id !== appId; });
    return setPinned(cur);
  }

  function isPinned(appId) {
    return getPinned().indexOf(appId) !== -1;
  }

  function reorderPinned(fromIndex, toIndex) {
    var cur = getPinned();
    if (fromIndex < 0 || fromIndex >= cur.length || toIndex < 0 || toIndex >= cur.length) return cur;
    var item = cur.splice(fromIndex, 1)[0];
    cur.splice(toIndex, 0, item);
    return setPinned(cur);
  }

  function bindDockDnD() {
    if (!dockAppsEl) return;
    var dragId = null;

    Array.prototype.forEach.call(dockAppsEl.querySelectorAll('.byog-os-dock-app'), function (btn) {
      btn.setAttribute('draggable', 'true');
      btn.addEventListener('dragstart', function (e) {
        dragId = btn.id.replace('byog-os-dock-', '');
        btn.classList.add('is-dragging');
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', 'byog-dock:' + dragId); } catch (err) {}
        }
      });
      btn.addEventListener('dragend', function () {
        btn.classList.remove('is-dragging');
        dragId = null;
        Array.prototype.forEach.call(dockAppsEl.querySelectorAll('.is-drag-over'), function (el) { el.classList.remove('is-drag-over'); });
      });
      btn.addEventListener('dragover', function (e) {
        if (!dragId) return;
        e.preventDefault();
        btn.classList.add('is-drag-over');
      });
      btn.addEventListener('dragleave', function () {
        btn.classList.remove('is-drag-over');
      });
      btn.addEventListener('drop', function (e) {
        if (!dragId) return;
        e.preventDefault();
        btn.classList.remove('is-drag-over');
        var targetId = btn.id.replace('byog-os-dock-', '');
        if (!targetId || targetId === dragId) return;
        var cur = getPinned();
        if (cur.indexOf(dragId) === -1) cur.push(dragId);
        if (cur.indexOf(targetId) === -1) cur.push(targetId);
        var fromIdx = cur.indexOf(dragId);
        var toIdx = cur.indexOf(targetId);
        reorderPinned(fromIdx, toIdx);
      });
    });
  }

  // ===================== D5: Dock Position, Size, Auto-Hide & Magnification =====================
  function ensureAutoHideZone() {
    if (autoHideZone && autoHideZone.parentNode) return autoHideZone;
    autoHideZone = h('div', 'byog-os-dock-hotzone');
    autoHideZone.id = 'byog-os-dock-hotzone';
    autoHideZone.setAttribute('aria-hidden', 'true');
    document.body.appendChild(autoHideZone);

    function revealDock() {
      if (!dockEl) return;
      clearTimeout(hideTimer);
      dockEl.classList.add('is-revealed');
    }
    function scheduleHide() {
      if (!dockEl || !getPref('dock.autoHide', false)) return;
      if (startEl && !startEl.hidden) return;
      clearTimeout(hideTimer);
      hideTimer = setTimeout(function () {
        if (dockEl && !dockEl.matches(':hover') && !(startEl && !startEl.hidden)) {
          dockEl.classList.remove('is-revealed');
        }
      }, 320);
    }

    autoHideZone.addEventListener('pointerenter', revealDock);
    if (dockEl) {
      dockEl.addEventListener('pointerenter', revealDock);
      dockEl.addEventListener('pointerleave', scheduleHide);
      dockEl.addEventListener('focusin', revealDock);
      dockEl.addEventListener('focusout', scheduleHide);
    }
    return autoHideZone;
  }

  // Space the dock keeps free on each side of the screen. Windows, desktop icons and panels all use this.
  var insets = { t: 0, r: 0, b: 48, l: 0 };
  var GAP = 8;
  var HEIGHT = { taskbar: { small: 36, medium: 48, large: 60 }, floating: { small: 38, medium: 48, large: 60 }, compact: { small: 28, medium: 34, large: 42 } };
  function measureDock(pos, size, style) {
    var ui = Number(getPref('a11y.uiScale', 100)) / 100 || 1, narrow = document.body.classList.contains('byog-os-narrow');
    var tall = narrow ? 48 : Math.round(HEIGHT[style][size] * ui), used = tall + (style === 'floating' ? GAP * 2 : 0);
    insets = { t: 0, r: 0, b: 0, l: 0 };
    insets[pos.charAt(0)] = used;
    var s = document.body.style;
    s.setProperty('--dock-h', tall + 'px');
    ['t', 'r', 'b', 'l'].forEach(function (k) { s.setProperty('--dock-' + k, insets[k] + 'px'); });
    s.setProperty('--dock-a', String(1 - getPref('dock.seeThrough', 14) / 100));
  }

  // Puts a panel next to the dock button with rectangle r; x is where it would like its left edge (dock at top or bottom).
  function besideDock(el, r, x, gap) {
    var W = window.innerWidth, H = window.innerHeight, w = el.offsetWidth, hh = el.offsetHeight, pos = document.body.getAttribute('data-dock-pos'), s = el.style;
    s.top = s.bottom = 'auto';
    if (pos === 'left' || pos === 'right') {
      s.left = (pos === 'left' ? insets.l + gap : W - insets.r - gap - w) + 'px';
      s.top = Math.max(8, Math.min(H - hh - 8, r.top)) + 'px';
      return;
    }
    s.left = Math.max(8, Math.min(W - w - 8, x)) + 'px';
    if (pos === 'top') s.top = r.bottom + gap + 'px';
    else s.bottom = Math.max(8, H - r.top + gap) + 'px';
  }

  function applyDockAppearance() {
    if (!dockEl) return;
    // Phones always get the plain bar at the bottom.
    var narrow = document.body.classList.contains('byog-os-narrow');
    var pos = narrow ? 'bottom' : getPref('dock.position', 'bottom');
    var style = narrow ? 'taskbar' : getPref('dock.style', 'taskbar');
    var size = getPref('dock.size', 'medium');
    var autoHide = !!getPref('dock.autoHide', false);
    var magnify = !!getPref('dock.magnify', false);

    measureDock(pos, size, style);
    document.body.setAttribute('data-dock-style', style);
    document.body.setAttribute('data-dock-density', getPref('dock.density', 'normal'));
    document.body.setAttribute('data-dock-pos', pos);
    document.body.setAttribute('data-dock-size', size);
    document.body.setAttribute('data-dock-autohide', autoHide ? 'true' : 'false');
    dockEl.setAttribute('data-dock-pos', pos);
    dockEl.setAttribute('data-dock-size', size);
    dockEl.setAttribute('data-dock-autohide', autoHide ? 'true' : 'false');
    dockEl.setAttribute('data-dock-magnify', magnify ? 'true' : 'false');

    if (autoHide) {
      var zone = ensureAutoHideZone();
      zone.setAttribute('data-dock-pos', pos);
      zone.hidden = false;
    } else if (autoHideZone) {
      autoHideZone.hidden = true;
      dockEl.classList.remove('is-revealed');
    }

    if (!magnify) resetMagnification();
    emit('dock:appearanceChanged', { position: pos, size: size, autoHide: autoHide, magnify: magnify });
  }

  function resetMagnification() {
    if (!dockAppsEl) return;
    Array.prototype.forEach.call(dockAppsEl.querySelectorAll('.byog-os-dock-app'), function (b) {
      b.style.removeProperty('--dock-scale');
    });
  }

  function bindMagnification() {
    if (!dockAppsEl) return;
    dockAppsEl.addEventListener('pointermove', function (e) {
      if (!getPref('dock.magnify', false) || getPref('a11y.reducedMotion', false)) return;
      var pos = getPref('dock.position', 'bottom');
      var vertical = (pos === 'left' || pos === 'right');
      var ptr = vertical ? e.clientY : e.clientX;
      var radius = 96;
      Array.prototype.forEach.call(dockAppsEl.querySelectorAll('.byog-os-dock-app'), function (b) {
        var r = b.getBoundingClientRect();
        var center = vertical ? (r.top + r.height / 2) : (r.left + r.width / 2);
        var dist = Math.abs(ptr - center);
        var scale = dist < radius ? 1 + 0.36 * Math.cos((dist / radius) * (Math.PI / 2)) : 1;
        b.style.setProperty('--dock-scale', scale.toFixed(3));
      });
    });
    dockAppsEl.addEventListener('pointerleave', resetMagnification);
  }

  function setDockPosition(pos) {
    if (pos !== 'bottom' && pos !== 'left' && pos !== 'right' && pos !== 'top') return;
    setPref('dock.position', pos);
    applyDockAppearance();
  }

  function setDockSize(size) {
    if (size !== 'small' && size !== 'medium' && size !== 'large') return;
    setPref('dock.size', size);
    applyDockAppearance();
  }

  function setDockStyle(style) { setPref('dock.style', style); } // the watcher applies it

  function setDockAutoHide(on) {
    setPref('dock.autoHide', !!on);
    applyDockAppearance();
  }

  function setDockMagnify(on) {
    setPref('dock.magnify', !!on);
    applyDockAppearance();
  }

  // ===================== D6: Notification Badges =====================
  function setBadge(appId, count) {
    if (!appId) return;
    var n = Math.max(0, parseInt(count, 10) || 0);
    if (n === 0) delete badges[appId];
    else badges[appId] = n;

    var btn = document.getElementById('byog-os-dock-' + appId);
    if (btn) {
      var el = btn.querySelector('.byog-os-dock-badge');
      if (n > 0) {
        if (!el) {
          el = h('span', 'byog-os-dock-badge');
          el.setAttribute('aria-label', n + ' unread notifications');
          btn.appendChild(el);
        }
        el.textContent = n > 99 ? '99+' : String(n);
        el.hidden = false;
      } else if (el) {
        el.hidden = true;
        el.textContent = '';
      }
    }
    emit('dock:badgeChanged', { appId: appId, count: n });
  }

  function getBadge(appId) {
    return badges[appId] || 0;
  }

  function clearBadges() {
    Object.keys(badges).forEach(function (id) { setBadge(id, 0); });
  }

  // ===================== D4: Custom Launcher Shortcuts =====================
  function listCustomShortcuts() {
    return (getPref('launcher.customShortcuts', []) || []).slice();
  }

  function addCustomShortcut(spec) {
    if (!spec || !spec.title || !spec.target) return null;
    var list = listCustomShortcuts();
    var item = {
      id: spec.id || uid('lsc'),
      title: String(spec.title).trim(),
      kind: spec.kind || 'url',
      target: String(spec.target).trim(),
      category: 'custom'
    };
    list.push(item);
    setPref('launcher.customShortcuts', list);
    renderLauncherBody();
    emit('launcher:shortcutsChanged', { added: item });
    return item;
  }

  function removeCustomShortcut(id) {
    var list = listCustomShortcuts().filter(function (x) { return x.id !== id; });
    setPref('launcher.customShortcuts', list);
    renderLauncherBody();
    emit('launcher:shortcutsChanged', { removed: id });
  }

  function launchCustomShortcut(sc) {
    if (!sc) return;
    close();
    if (sc.kind === 'url') {
      if (OS.registry && OS.registry.get('browser')) OS.registry.open('browser', sc.target);
      else OS.security.openOutside(sc.target);
    } else if (sc.kind === 'file') {
      if (window.__byogOSFS && window.__byogOSFS.openNode) window.__byogOSFS.openNode(sc.target);
    } else if (sc.kind === 'command') {
      if (OS.keys && OS.keys.execute) OS.keys.execute(sc.target);
    } else if (sc.kind === 'app') {
      if (OS.registry) OS.registry.open(sc.target);
    }
  }

  function openAddShortcutDialog() {
    if (!OS.a11y || !OS.a11y.openDialog) return;
    var form = h('div', 'byog-os-lsc-form');
    var titleIn = h('input', 'byog-os-input');
    titleIn.placeholder = 'Shortcut title (e.g. Docs)';
    titleIn.setAttribute('aria-label', 'Shortcut title');
    var kindSel = h('select', 'byog-os-input');
    kindSel.setAttribute('aria-label', 'Shortcut type');
    [['url', 'Web URL'], ['file', 'VFS File Path'], ['command', 'OS Command ID']].forEach(function (opt) {
      var o = h('option', '', opt[1]); o.value = opt[0]; kindSel.appendChild(o);
    });
    var targetIn = h('input', 'byog-os-input');
    targetIn.placeholder = 'https://... or /Documents/note.txt';
    targetIn.setAttribute('aria-label', 'Shortcut target');
    form.appendChild(titleIn);
    form.appendChild(kindSel);
    form.appendChild(targetIn);

    var dlg = OS.a11y.openDialog({
      title: 'Add Custom Launcher Shortcut',
      body: form,
      actions: [
        { label: 'Cancel', onClick: function () { dlg.close(); } },
        {
          label: 'Add Shortcut',
          primary: true,
          onClick: function () {
            if (titleIn.value.trim() && targetIn.value.trim()) {
              addCustomShortcut({ title: titleIn.value.trim(), kind: kindSel.value, target: targetIn.value.trim() });
              dlg.close();
            }
          }
        }
      ]
    });
  }

  // ===================== D2 + D3: Native Dual-Mode Launcher (Start + Fullscreen Grid) =====================
  var launcherSearchEl = null;
  var launcherBodyEl = null;
  var modeToggleBtn = null;
  var preservedUserEl = null;
  var preservedActions = [];

  function upgradeStartMenu() {
    if (!startEl) return;
    // Capture existing user block and system action buttons before replacing inner layout
    preservedUserEl = startEl.querySelector('.byog-os-start-user');
    preservedActions = Array.prototype.slice.call(startEl.querySelectorAll('.byog-os-start-item[data-start-action]'));

    startEl.textContent = '';
    startEl.classList.add('byog-os-launcher');
    startEl.setAttribute('data-launcher-mode', getPref('launcher.mode', 'start'));

    // Header: Search + Mode toggle (Start / All Apps Grid) + Add Custom Shortcut
    var head = h('div', 'byog-os-launcher-head');
    var searchWrap = h('div', 'byog-os-start-search byog-os-launcher-search');
    launcherSearchEl = h('input', 'byog-os-start-input');
    launcherSearchEl.id = 'byog-os-start-search';
    launcherSearchEl.type = 'search';
    launcherSearchEl.placeholder = 'Search apps, categories, or shortcuts...';
    launcherSearchEl.setAttribute('aria-label', 'Search the launcher');
    launcherSearchEl.autocomplete = 'off';
    searchWrap.appendChild(launcherSearchEl);
    head.appendChild(searchWrap);

    var controls = h('div', 'byog-os-launcher-controls');
    modeToggleBtn = h('button', 'byog-os-launcher-btn', getPref('launcher.mode', 'start') === 'grid' ? 'Start view' : 'All Apps Grid');
    modeToggleBtn.id = 'byog-os-launcher-mode-btn';
    modeToggleBtn.type = 'button';
    modeToggleBtn.addEventListener('click', function () {
      var next = getMode() === 'grid' ? 'start' : 'grid';
      setMode(next);
    });
    var addBtn = h('button', 'byog-os-launcher-btn', '+ Shortcut');
    addBtn.id = 'byog-os-launcher-add-sc';
    addBtn.type = 'button';
    addBtn.addEventListener('click', openAddShortcutDialog);
    var closeBtn = h('button', 'byog-os-launcher-btn byog-os-launcher-close', '×');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close launcher');
    closeBtn.addEventListener('click', close);
    controls.appendChild(modeToggleBtn);
    controls.appendChild(addBtn);
    controls.appendChild(closeBtn);
    head.appendChild(controls);
    startEl.appendChild(head);

    // Category tabs
    var cats = h('div', 'byog-os-launcher-cats');
    cats.setAttribute('role', 'tablist');
    [['all', 'All'], ['apps', 'Apps'], ['media', 'Files & Media'], ['system', 'System'], ['custom', 'Custom']].forEach(function (c) {
      var b = h('button', 'byog-os-launcher-cat' + (activeCategory === c[0] ? ' is-active' : ''), c[1]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-cat', c[0]);
      b.setAttribute('aria-selected', activeCategory === c[0] ? 'true' : 'false');
      b.addEventListener('click', function () {
        activeCategory = c[0];
        Array.prototype.forEach.call(cats.querySelectorAll('.byog-os-launcher-cat'), function (x) {
          var on = x.getAttribute('data-cat') === activeCategory;
          x.classList.toggle('is-active', on);
          x.setAttribute('aria-selected', on ? 'true' : 'false');
        });
        renderLauncherBody();
      });
      cats.appendChild(b);
    });
    startEl.appendChild(cats);

    // Main scrollable body
    launcherBodyEl = h('div', 'byog-os-launcher-body');
    startEl.appendChild(launcherBodyEl);

    // Footer: User + System actions
    var foot = h('div', 'byog-os-launcher-foot');
    if (preservedUserEl) foot.appendChild(preservedUserEl);
    var actWrap = h('div', 'byog-os-launcher-actions');
    preservedActions.forEach(function (btnEl) { actWrap.appendChild(btnEl); });
    foot.appendChild(actWrap);
    startEl.appendChild(foot);

    launcherSearchEl.addEventListener('input', renderLauncherBody);
    launcherSearchEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        var first = launcherBodyEl.querySelector('.byog-os-start-item');
        if (first) first.click();
      } else if (e.key === 'Escape') {
        if (launcherSearchEl.value) {
          e.preventDefault();
          e.stopPropagation();
          launcherSearchEl.value = '';
          renderLauncherBody();
        } else {
          close();
        }
      }
    });

    renderLauncherBody();
  }

  function makeAppTile(desc) {
    var b = h('button', 'byog-os-start-item byog-os-launcher-item');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.setAttribute('data-app', desc.id);
    if (desc.keywords) b.setAttribute('data-k', desc.keywords);
    var ic = h('span', 'byog-os-launcher-icon');
    if (desc.icon) ic.innerHTML = '<span class="byog-os-svg" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor">' + desc.icon + '</svg></span>';
    b.appendChild(ic);
    b.appendChild(h('span', 'byog-os-launcher-label', desc.title));
    b.addEventListener('click', function () {
      close();
      if (OS.registry) OS.registry.open(desc.id);
    });
    b.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      if (host && host.showMenu) {
        var pinned = isPinned(desc.id);
        host.showMenu(e.clientX, e.clientY, [
          { label: 'Open ' + desc.title, fn: function () { close(); OS.registry.open(desc.id); } },
          { label: pinned ? 'Unpin from Dock' : 'Pin to Dock', fn: function () { if (pinned) unpin(desc.id); else pin(desc.id); } },
          { label: OS.library.isFavorite(desc.id) ? 'Remove from favorites' : 'Add to favorites', fn: function () { OS.library.setFavorite(desc.id, !OS.library.isFavorite(desc.id)); renderLauncherBody(); } },
          { label: 'App info', fn: function () { close(); OS.registry.open('library', desc.id); } }
        ], desc.title);
      }
    });
    return b;
  }

  function makeCustomTile(sc) {
    var b = h('button', 'byog-os-start-item byog-os-launcher-item byog-os-launcher-custom');
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.setAttribute('data-custom-sc', sc.id);
    var ic = h('span', 'byog-os-launcher-icon', sc.kind === 'url' ? '🌐' : sc.kind === 'file' ? '📄' : '⚡');
    b.appendChild(ic);
    b.appendChild(h('span', 'byog-os-launcher-label', sc.title));
    b.addEventListener('click', function () { launchCustomShortcut(sc); });
    b.addEventListener('contextmenu', function (e) {
      e.preventDefault();
      if (host && host.showMenu) {
        host.showMenu(e.clientX, e.clientY, [
          { label: 'Open', fn: function () { launchCustomShortcut(sc); } },
          { label: 'Remove shortcut', fn: function () { removeCustomShortcut(sc.id); } }
        ], sc.title);
      }
    });
    return b;
  }

  function renderLauncherBody() {
    if (!launcherBodyEl) return;
    launcherBodyEl.textContent = '';

    var q = launcherSearchEl ? launcherSearchEl.value.trim().toLowerCase() : '';
    var allApps = OS.registry ? OS.registry.list() : [];
    var customSc = listCustomShortcuts();

    if (!q && activeCategory === 'all') {
      var favs = OS.library.favorites().map(function (id) { return OS.registry.get(id); }).filter(Boolean);
      if (favs.length) {
        var favGrid = h('div', 'byog-os-launcher-grid byog-os-launcher-grid--favorites');
        favs.forEach(function (d) { favGrid.appendChild(makeAppTile(d)); });
        launcherBodyEl.appendChild(h('p', 'byog-os-start-head', 'Favorites')); launcherBodyEl.appendChild(favGrid);
      }
    }

    // Recent / Suggested section (only in start mode with no query and category === 'all')
    if (!q && activeCategory === 'all') {
      var recent = getRecent(4);
      if (recent.length) {
        var recHead = h('p', 'byog-os-start-head', 'Recent & Frequent');
        var recGrid = h('div', 'byog-os-launcher-grid byog-os-launcher-grid--recent');
        recent.forEach(function (r) {
          var desc = OS.registry ? OS.registry.get(r.id) : null;
          if (desc) recGrid.appendChild(makeAppTile(desc));
        });
        if (recGrid.children.length) {
          launcherBodyEl.appendChild(recHead);
          launcherBodyEl.appendChild(recGrid);
        }
      }
    }

    var filteredApps = allApps.filter(function (a) {
      if (activeCategory !== 'all' && getCategoryForApp(a) !== activeCategory) return false;
      if (!q) return true;
      var hay = (a.title + ' ' + a.id + ' ' + (a.keywords || '')).toLowerCase();
      return hay.indexOf(q) !== -1;
    });

    var filteredCustom = customSc.filter(function (c) {
      if (activeCategory !== 'all' && activeCategory !== 'custom') return false;
      if (!q) return true;
      return (c.title + ' ' + c.target + ' ' + c.kind).toLowerCase().indexOf(q) !== -1;
    });

    if (!filteredApps.length && !filteredCustom.length) {
      launcherBodyEl.appendChild(h('p', 'byog-os-start-empty', 'No matching apps or shortcuts.'));
      return;
    }

    if (filteredApps.length) {
      launcherBodyEl.appendChild(h('p', 'byog-os-start-head', activeCategory === 'all' ? 'Applications' : activeCategory.toUpperCase()));
      var appGrid = h('div', 'byog-os-launcher-grid');
      filteredApps.forEach(function (a) { appGrid.appendChild(makeAppTile(a)); });
      launcherBodyEl.appendChild(appGrid);
    }

    if (filteredCustom.length) {
      launcherBodyEl.appendChild(h('p', 'byog-os-start-head', 'Custom Shortcuts'));
      var scGrid = h('div', 'byog-os-launcher-grid');
      filteredCustom.forEach(function (c) { scGrid.appendChild(makeCustomTile(c)); });
      launcherBodyEl.appendChild(scGrid);
    }
  }

  function setMode(mode) {
    if (mode !== 'start' && mode !== 'grid') return;
    setPref('launcher.mode', mode);
    if (startEl) {
      startEl.setAttribute('data-launcher-mode', mode);
      startEl.classList.toggle('byog-os-launcher--grid', mode === 'grid');
    }
    if (modeToggleBtn) modeToggleBtn.textContent = mode === 'grid' ? 'Start view' : 'All Apps Grid';
    emit('launcher:modeChanged', { mode: mode });
  }

  function getMode() {
    return getPref('launcher.mode', 'start');
  }

  function open(mode) {
    if (mode === 'start' || mode === 'grid') setMode(mode);
    if (startEl && startEl.hidden && startBtn) startBtn.click();
    renderLauncherBody();
    if (launcherSearchEl) setTimeout(function () { launcherSearchEl.focus({ preventScroll: true }); }, 0);
  }

  function close() {
    if (startEl && !startEl.hidden && startBtn) startBtn.click();
  }

  function toggle(mode) {
    if (startEl && !startEl.hidden) {
      if (mode && mode !== getMode()) setMode(mode);
      else close();
    } else {
      open(mode);
    }
  }

  // ===================== Init =====================
  function init(hostApi) {
    if (initialized) return;
    host = hostApi || {};
    dockEl = document.getElementById('byog-os-dock');
    dockAppsEl = dockEl ? dockEl.querySelector('.byog-os-dock-apps') : null;
    startEl = document.getElementById('byog-os-start');
    startBtn = document.getElementById('byog-os-start-btn');
    if (!dockEl || !startEl) return;
    initialized = true;

    applyDockOrder();
    bindDockDnD();
    bindMagnification();
    applyDockAppearance();
    upgradeStartMenu();

    // Re-sync mode class on startEl
    setMode(getMode());

    // Track launches from OS.events
    if (OS.events && OS.events.on) {
      // One count per opened window, however it was opened. Restoring a minimized window is not a launch.
      OS.events.on('window:open', function (p) { if (p && !p.restored) recordLaunch(p.appId || p.id); });
      // D6: Notification Bus unread badge hooks
      OS.events.on('notify:badge', function (p) {
        if (p && p.appId != null) setBadge(p.appId, p.count);
      });
      OS.events.on('notify:unread', function (p) {
        if (p && typeof p === 'object') {
          if (p.appId != null) setBadge(p.appId, p.count);
          else if (p.counts && typeof p.counts === 'object') {
            Object.keys(p.counts).forEach(function (id) { setBadge(id, p.counts[id]); });
          }
        }
      });
    }

    // Watch prefs for live updates
    if (OS.prefs && OS.prefs.watch) {
      OS.prefs.watch('dock.pinned', applyDockOrder);
      OS.prefs.watch('dock.position', applyDockAppearance);
      OS.prefs.watch('dock.size', applyDockAppearance);
      ['dock.style', 'dock.density', 'dock.seeThrough', 'a11y.uiScale'].forEach(function (k) { OS.prefs.watch(k, applyDockAppearance); });
      OS.prefs.watch('dock.autoHide', applyDockAppearance);
      OS.prefs.watch('dock.magnify', applyDockAppearance);
      OS.prefs.watch('launcher.customShortcuts', renderLauncherBody);
      OS.prefs.watch('launcher.frecency', renderLauncherBody); // the Start button only shows the menu, so keep it current
    }

    // Watch App Registry for newly registered apps
    if (OS.registry && OS.registry.watch) {
      OS.registry.watch(function (kind) { if (kind !== 'updated') applyDockOrder(); renderLauncherBody(); });
    }

    // Keyboard shortcut for fullscreen App Grid
    if (OS.keys && OS.keys.registerCommand) {
      OS.keys.registerCommand({
        id: 'os.appGrid',
        title: 'Toggle Fullscreen App Grid',
        category: 'Navigation',
        defaultChord: 'Alt+G',
        scope: 'global',
        run: function () { toggle('grid'); }
      });
    }

    emit('launcher:ready', { version: 1 });
  }

  OS.launcher = Object.freeze({
    init: init,
    getPinned: getPinned,
    setPinned: setPinned,
    pin: pin,
    unpin: unpin,
    isPinned: isPinned,
    reorderPinned: reorderPinned,
    setDockPosition: setDockPosition,
    setDockStyle: setDockStyle,
    dockInsets: function () { return insets; },
    applyDockAppearance: applyDockAppearance,
    besideDock: besideDock,
    setDockSize: setDockSize,
    setDockAutoHide: setDockAutoHide,
    setDockMagnify: setDockMagnify,
    setBadge: setBadge,
    getBadge: getBadge,
    clearBadges: clearBadges,
    listCustomShortcuts: listCustomShortcuts,
    addCustomShortcut: addCustomShortcut,
    removeCustomShortcut: removeCustomShortcut,
    getRecent: getRecent,
    recordLaunch: recordLaunch,
    setMode: setMode,
    getMode: getMode,
    open: open,
    close: close,
    toggle: toggle
  });
})();
