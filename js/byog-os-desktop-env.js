/*
 * Uiohjo OS — Desktop Environment (Milestone 6, Stream A).
 *
 * Exposes window.BYOG_OS_KERNEL.desktop (OS.desktop) while strictly preserving
 * all M3–M5 kernel APIs, M2 Files Ops selection/DnD, 20 credited wallpapers,
 * and legacy game shortcut compatibility (BYOGShortcuts + sandboxed iframe).
 *
 * Features:
 *   A1  Desktop icon positioning, drag-and-drop, alignment, auto-arrangement
 *   A2  Icon size controls (small/medium/large) and hide/show desktop icons
 *   A3  Unified desktop files, folders, app shortcuts, custom shortcuts, and
 *       legacy byog-os-shortcuts game shortcut migration
 *   A4  Wallpapers: presets, VFS photos, solid colors, gradients, slideshows
 *   A5  Modular desktop widgets (clock, calendar, weather, sticky notes, folder previews)
 *       and desktop icon grouping (fences)
 *   A6  Saved desktop layouts & customization profiles (IndexedDB + fallback)
 *   A7  Desktop marquee lasso multi-selection wired into M2 Files Ops
 */
(function () {
  'use strict';

  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.desktop) return;

  // ===================== Prefs Schema =====================
  if (OS.prefs && OS.prefs.define) {
    OS.prefs.define('desktop.iconSize', { type: 'enum', scope: 'deviceLocal', default: 'medium', values: ['small', 'medium', 'large'] });
    OS.prefs.define('desktop.showIcons', { type: 'boolean', scope: 'deviceLocal', default: true });
    OS.prefs.define('desktop.autoArrange', { type: 'boolean', scope: 'accountSynced', default: false });
    OS.prefs.define('desktop.alignToGrid', { type: 'boolean', scope: 'accountSynced', default: true });
    OS.prefs.define('desktop.sortBy', { type: 'enum', scope: 'accountSynced', default: 'custom', values: ['custom', 'name', 'type'] });
    OS.prefs.define('desktop.wallpaperMode', { type: 'enum', scope: 'accountSynced', default: 'preset', values: ['preset', 'photo', 'solid', 'gradient', 'slideshow'] });
    // Which of the 20 preloaded backgrounds is chosen (js/byog-wallpapers.js); 'field' is the default photo.
    OS.prefs.define('desktop.wallpaperPreset', { type: 'string', scope: 'accountSynced', default: 'field', validate: function (v) { return /^[a-z0-9-]{1,40}$/.test(v); } });
    OS.prefs.define('desktop.wallpaperSolid', { type: 'string', scope: 'accountSynced', default: '#0f172a' });
    OS.prefs.define('desktop.wallpaperGradient', { type: 'string', scope: 'accountSynced', default: 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #312e81 100%)' });
    OS.prefs.define('desktop.slideshowIds', { type: 'array', scope: 'accountSynced', default: ['wp01', 'wp02', 'wp03', 'wp04', 'wp05'] });
    OS.prefs.define('desktop.slideshowInterval', { type: 'number', scope: 'accountSynced', default: 30, min: 5, max: 3600 });
    OS.prefs.define('desktop.widgets', { type: 'array', scope: 'accountSynced', default: [] });
    OS.prefs.define('desktop.groups', { type: 'array', scope: 'accountSynced', default: [] });
    OS.prefs.define('desktop.customShortcuts', { type: 'array', scope: 'accountSynced', default: [] });
    OS.prefs.define('desktop.activeProfile', { type: 'string', scope: 'accountSynced', default: '' });
  }

  var LAYOUT_DB = 'byog-os-layouts';
  var LAYOUT_STORE = 'layouts';
  var LAYOUT_LS_KEY = 'byog-os-layouts-fallback-v1';
  var ICONPOS_KEY = 'byog-os-icons';

  var host = null;
  var deskEl = null;
  var iconsEl = null;
  var widgetsHost = null;
  var groupsHost = null;
  var marqueeEl = null;
  var wallLayerEl = null;

  var selectedIds = [];
  var lastClickedId = null;
  var slideshowTimer = null;
  var slideshowIndex = 0;
  var layoutDbPromise = null;
  var initialized = false;
  var migratingShortcuts = false;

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

  function uid(prefix) {
    return (prefix || 'id') + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function emit(topic, payload) {
    if (OS.events && OS.events.emit) OS.events.emit(topic, payload);
  }

  function notify(title, text) {
    if (host && host.notify) host.notify(title, text);
  }

  function iconElements() {
    if (!iconsEl) return [];
    return Array.prototype.slice.call(iconsEl.querySelectorAll('.byog-os-icon'));
  }

  function iconKey(el) {
    if (!el) return '';
    return el.getAttribute('data-desk-id') || el.getAttribute('data-path') || el.getAttribute('data-app') || el.id || '';
  }

  function rectsIntersect(a, b) {
    return !(a.right < b.left || a.left > b.right || a.bottom < b.top || a.top > b.bottom);
  }

  // ===================== A2: Icon Size & Show/Hide =====================
  function applyIconPrefs() {
    if (!deskEl || !iconsEl) return;
    var size = getPref('desktop.iconSize', 'medium');
    var show = getPref('desktop.showIcons', true);
    deskEl.setAttribute('data-icon-size', size);
    deskEl.setAttribute('data-icons-hidden', show ? 'false' : 'true');
    iconsEl.hidden = !show;
    if (host && host.layoutIcons) host.layoutIcons();
    emit('desktop:iconsChanged', { size: size, show: show });
  }

  function setIconSize(size) {
    if (size !== 'small' && size !== 'medium' && size !== 'large') return;
    setPref('desktop.iconSize', size);
    applyIconPrefs();
  }

  function setShowIcons(show) {
    setPref('desktop.showIcons', !!show);
    applyIconPrefs();
  }

  // ===================== A1: Alignment, Sorting & Auto-Arrange =====================
  function getGridMetrics() {
    var size = getPref('desktop.iconSize', 'medium');
    if (size === 'small') return { w: 74, h: 78, padX: 12, padY: 12 };
    if (size === 'large') return { w: 108, h: 112, padX: 16, padY: 16 };
    return { w: 88, h: 94, padX: 14, padY: 14 };
  }

  function arrangeIcons(sortBy) {
    if (!iconsEl) return;
    var mode = sortBy || getPref('desktop.sortBy', 'name');
    if (sortBy) setPref('desktop.sortBy', sortBy);
    var els = iconElements();
    if (!els.length) return;

    function typeRank(el) {
      if (el.classList.contains('byog-os-app-icon')) return 0;
      if (el.classList.contains('byog-os-custom-shortcut')) return 1;
      if (el.getAttribute('data-type') === 'dir') return 2;
      return 3;
    }

    if (mode === 'name') {
      els.sort(function (a, b) {
        return (a.textContent || '').trim().localeCompare((b.textContent || '').trim());
      });
    } else if (mode === 'type') {
      els.sort(function (a, b) {
        var r = typeRank(a) - typeRank(b);
        return r !== 0 ? r : (a.textContent || '').trim().localeCompare((b.textContent || '').trim());
      });
    }

    // Reorder DOM nodes to match sort order
    els.forEach(function (el) { iconsEl.appendChild(el); });

    // Clear saved manual positions so grid auto-flows cleanly
    try { localStorage.removeItem(ICONPOS_KEY); } catch (e) {}
    if (host && host.layoutIcons) host.layoutIcons();
    emit('desktop:arranged', { sortBy: mode, count: els.length });
  }

  function setAutoArrange(on) {
    setPref('desktop.autoArrange', !!on);
    if (on) arrangeIcons(getPref('desktop.sortBy', 'name'));
  }

  function setAlignToGrid(on) {
    setPref('desktop.alignToGrid', !!on);
    if (on && host && host.layoutIcons) host.layoutIcons();
  }

  // ===================== A7: Marquee & Multi-Selection =====================
  function syncSelectionDOM() {
    var set = Object.create(null);
    selectedIds.forEach(function (id) { set[id] = true; });
    iconElements().forEach(function (el) {
      var k = iconKey(el);
      var on = !!set[k];
      el.classList.toggle('is-selected', on);
      el.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    emit('desktop:selection', { ids: selectedIds.slice(), paths: getSelectedFilePaths() });
  }

  function getSelection() {
    return selectedIds.slice();
  }

  function getSelectedFilePaths() {
    var paths = [];
    var set = Object.create(null);
    selectedIds.forEach(function (id) { set[id] = true; });
    iconElements().forEach(function (el) {
      var k = iconKey(el);
      var p = el.getAttribute('data-path');
      if (set[k] && p) paths.push(p);
    });
    return paths;
  }

  function setSelection(ids) {
    selectedIds = Array.isArray(ids) ? ids.filter(Boolean) : [];
    syncSelectionDOM();
  }

  function clearSelection() {
    if (!selectedIds.length) return;
    selectedIds = [];
    lastClickedId = null;
    syncSelectionDOM();
  }

  function toggleSelection(id, additive) {
    if (!id) { clearSelection(); return; }
    if (!additive) {
      selectedIds = [id];
    } else {
      var idx = selectedIds.indexOf(id);
      if (idx === -1) selectedIds.push(id);
      else selectedIds.splice(idx, 1);
    }
    lastClickedId = id;
    syncSelectionDOM();
  }

  function selectRange(toId) {
    var els = iconElements();
    var keys = els.map(iconKey);
    var fromIdx = lastClickedId ? keys.indexOf(lastClickedId) : 0;
    var toIdx = keys.indexOf(toId);
    if (fromIdx === -1) fromIdx = 0;
    if (toIdx === -1) return;
    var start = Math.min(fromIdx, toIdx);
    var end = Math.max(fromIdx, toIdx);
    selectedIds = keys.slice(start, end + 1);
    syncSelectionDOM();
  }

  function selectAll() {
    selectedIds = iconElements().map(iconKey).filter(Boolean);
    syncSelectionDOM();
  }

  function selectByRect(rect, additive) {
    if (!rect) return [];
    var hit = [];
    iconElements().forEach(function (el) {
      if (el.hidden) return;
      var r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      if (rectsIntersect(rect, r)) {
        var k = iconKey(el);
        if (k) hit.push(k);
      }
    });
    if (additive) {
      var merged = selectedIds.slice();
      hit.forEach(function (k) { if (merged.indexOf(k) === -1) merged.push(k); });
      selectedIds = merged;
    } else {
      selectedIds = hit;
    }
    syncSelectionDOM();
    return selectedIds.slice();
  }

  function bindMarqueeAndMultiSelect() {
    if (!deskEl || !iconsEl) return;

    marqueeEl = h('div', 'byog-os-marquee');
    marqueeEl.id = 'byog-os-marquee';
    marqueeEl.hidden = true;
    marqueeEl.setAttribute('aria-hidden', 'true');
    deskEl.appendChild(marqueeEl);

    var dragState = null;

    deskEl.addEventListener('pointerdown', function (e) {
      if (e.button !== 0) return;
      if (e.target.closest('.byog-os-icon, .byog-os-win, .byog-os-widget-card, .byog-os-desk-group, .byog-os-dock, .byog-os-start, .byog-os-menu')) return;
      var additive = !!(e.ctrlKey || e.metaKey || e.shiftKey);
      if (!additive) clearSelection();
      dragState = {
        startX: e.clientX,
        startY: e.clientY,
        additive: additive,
        active: false,
        pointerId: e.pointerId
      };
    });

    window.addEventListener('pointermove', function (e) {
      if (!dragState) return;
      var dx = e.clientX - dragState.startX;
      var dy = e.clientY - dragState.startY;
      if (!dragState.active && Math.hypot(dx, dy) < 6) return;
      dragState.active = true;
      var left = Math.min(dragState.startX, e.clientX);
      var top = Math.min(dragState.startY, e.clientY);
      var width = Math.abs(dx);
      var height = Math.abs(dy);
      marqueeEl.hidden = false;
      marqueeEl.style.left = left + 'px';
      marqueeEl.style.top = top + 'px';
      marqueeEl.style.width = width + 'px';
      marqueeEl.style.height = height + 'px';
      selectByRect({ left: left, top: top, right: left + width, bottom: top + height }, dragState.additive);
    });

    function endMarquee() {
      if (!dragState) return;
      dragState = null;
      if (marqueeEl) marqueeEl.hidden = true;
    }

    window.addEventListener('pointerup', endMarquee);
    window.addEventListener('pointercancel', endMarquee);

    // Ctrl/Shift click multi-selection on desktop icons
    iconsEl.addEventListener('click', function (e) {
      var icon = e.target.closest('.byog-os-icon');
      if (!icon) return;
      var k = iconKey(icon);
      if (e.shiftKey) {
        e.preventDefault();
        e.stopPropagation();
        selectRange(k);
      } else if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        e.stopPropagation();
        toggleSelection(k, true);
      } else {
        selectedIds = [k];
        lastClickedId = k;
        syncSelectionDOM();
      }
    }, true);

    // Multi-file drag start for selected /Desktop files using M2 Files Ops
    iconsEl.addEventListener('dragstart', function (e) {
      var icon = e.target.closest('.byog-os-file-icon');
      if (!icon || !window.__byogOSFilesOps) return;
      var path = icon.getAttribute('data-path');
      var paths = getSelectedFilePaths();
      if (paths.length > 1 && paths.indexOf(path) !== -1) {
        window.__byogOSFilesOps.dnd.startDrag(e, paths, '/Desktop');
      }
    }, true);

    // Keyboard shortcuts on desktop surface (Ctrl+A, Escape, Ctrl+C, Ctrl+X, Ctrl+V, Delete)
    deskEl.addEventListener('keydown', function (e) {
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable)) return;
      if (e.target && e.target.closest('.byog-os-win')) return;
      var mod = e.ctrlKey || e.metaKey;
      var Ops = window.__byogOSFilesOps;
      var FS = window.__byogOSFS;
      if (mod && e.key.toLowerCase() === 'a') {
        e.preventDefault();
        selectAll();
      } else if (e.key === 'Escape') {
        clearSelection();
      } else if (mod && e.key.toLowerCase() === 'c' && Ops) {
        var cp = getSelectedFilePaths();
        if (cp.length) { e.preventDefault(); Ops.clipboard.copy(cp); notify('Copied', cp.length + ' desktop item(s) copied.'); }
      } else if (mod && e.key.toLowerCase() === 'x' && Ops) {
        var xp = getSelectedFilePaths();
        if (xp.length) { e.preventDefault(); Ops.clipboard.cut(xp); notify('Cut', xp.length + ' desktop item(s) cut.'); }
      } else if (mod && e.key.toLowerCase() === 'v' && Ops) {
        if (Ops.clipboard.hasItems && Ops.clipboard.hasItems()) {
          e.preventDefault();
          Ops.clipboard.paste('/Desktop').catch(function (err) {
            notify('Paste failed', err && err.message || String(err));
          });
        }
      } else if (e.key === 'Delete' && FS) {
        var dp = getSelectedFilePaths();
        if (dp.length) {
          e.preventDefault();
          if (FS.trashMany) FS.trashMany(dp);
          else if (FS.removeMany) FS.removeMany(dp);
          clearSelection();
        }
      }
    });
  }

  // ===================== A3: Unified Shortcuts & Legacy Game Migration =====================
  function shortcutIcon(kind) {
    var name = { file: 'file', command: 'terminal', game: 'game', app: 'app' }[kind] || 'online';
    return '<svg class="byog-os-svg" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + OS.icons[name] + '</svg>';
  }

  function launchShortcut(sc) {
    if (!sc) return;
    if (sc.kind === 'app') {
      if (OS.registry) OS.registry.open(sc.target);
    } else if (sc.kind === 'file') {
      if (window.__byogOSFS && window.__byogOSFS.openNode) window.__byogOSFS.openNode(sc.target);
    } else if (sc.kind === 'url') {
      if (OS.registry && OS.registry.get('browser')) OS.registry.open('browser', sc.target);
      else OS.security.openOutside(sc.target);
    } else if (sc.kind === 'command') {
      if (OS.keys && OS.keys.execute) OS.keys.execute(sc.target);
    } else if (sc.kind === 'game') {
      // Launch via BYOGShortcuts so it uses the exact unchanged sandboxed game iframe
      if (window.__byogOSGameShortcuts && typeof window.__byogOSGameShortcuts.launchById === 'function') {
        window.__byogOSGameShortcuts.launchById(sc.target);
      } else {
        var el = document.getElementById('byog-os-icon-sc-' + sc.target);
        if (el) el.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
      }
    }
  }

  function listShortcuts() {
    var out = [];
    // Built-in apps on desktop
    if (OS.registry) {
      OS.registry.list().forEach(function (a) {
        out.push({ id: 'app:' + a.id, title: a.title, kind: 'app', target: a.id, source: 'registry' });
      });
    }
    // Custom shortcuts from prefs
    var custom = getPref('desktop.customShortcuts', []) || [];
    custom.forEach(function (c) {
      out.push({ id: c.id, title: c.title, kind: c.kind, target: c.target, source: 'custom' });
    });
    // Legacy game shortcuts unified view
    if (window.__byogOSGameShortcuts && typeof window.__byogOSGameShortcuts.list === 'function') {
      window.__byogOSGameShortcuts.list().forEach(function (g) {
        out.push({ id: 'game:' + g.id, title: String(g.name || 'Game').replace(/\.html?$/i, ''), kind: 'game', target: g.id, source: 'legacy-game' });
      });
    }
    // VFS /Desktop entries
    if (window.__byogOSFS && typeof window.__byogOSFS.list === 'function') {
      window.__byogOSFS.list('/Desktop').forEach(function (n) {
        out.push({ id: 'vfs:' + n.id, title: n.path.split('/').pop(), kind: n.type === 'dir' ? 'folder' : 'file', target: n.path, source: 'vfs' });
      });
    }
    return out;
  }

  function addShortcut(spec) {
    if (!spec || !spec.title || !spec.target) return null;
    var list = (getPref('desktop.customShortcuts', []) || []).slice();
    var item = {
      id: spec.id || uid('sc'),
      title: String(spec.title).trim(),
      kind: spec.kind || 'url',
      target: String(spec.target).trim()
    };
    list.push(item);
    setPref('desktop.customShortcuts', list);
    renderCustomShortcuts();
    emit('desktop:shortcutsChanged', { added: item });
    return item;
  }

  function removeShortcut(id) {
    var list = (getPref('desktop.customShortcuts', []) || []).filter(function (c) { return c.id !== id; });
    setPref('desktop.customShortcuts', list);
    renderCustomShortcuts();
    emit('desktop:shortcutsChanged', { removed: id });
  }

  function renderCustomShortcuts() {
    if (!iconsEl) return;
    Array.prototype.forEach.call(iconsEl.querySelectorAll('.byog-os-custom-shortcut'), function (el) { el.remove(); });
    var list = getPref('desktop.customShortcuts', []) || [];
    list.forEach(function (sc) {
      var b = h('button', 'byog-os-icon byog-os-custom-shortcut');
      b.type = 'button';
      b.id = 'byog-os-icon-custom-' + sc.id;
      b.setAttribute('data-desk-id', sc.id);
      b.setAttribute('data-shortcut-kind', sc.kind);
      b.setAttribute('role', 'listitem');
      b.setAttribute('aria-label', sc.title);
      b.innerHTML = shortcutIcon(sc.kind);
      b.appendChild(h('span', 'byog-os-icon-label', sc.title));
      b.addEventListener('dblclick', function () { launchShortcut(sc); });
      b.addEventListener('keydown', function (e) {
        if (e.key === 'Enter') { e.preventDefault(); launchShortcut(sc); }
        else if (e.key === 'Delete') { e.preventDefault(); removeShortcut(sc.id); }
      });
      b.addEventListener('contextmenu', function (e) {
        e.preventDefault();
        if (host && host.showMenu) {
          host.showMenu(e.clientX, e.clientY, [
            { label: 'Open', fn: function () { launchShortcut(sc); } },
            { label: 'Remove shortcut', fn: function () { removeShortcut(sc.id); } }
          ], sc.title);
        }
      });
      iconsEl.appendChild(b);
    });
    if (host && host.layoutIcons) host.layoutIcons();
  }

  // Migrate legacy byog-os-shortcuts IDB game shortcuts into unified VFS metadata
  // descriptors under /Desktop/.shortcuts/ (hidden dot-folder so desktop icons
  // are never duplicated while VFS & Search can index every game shortcut).
  function migrateLegacyGameShortcuts() {
    if (migratingShortcuts) return Promise.resolve([]);
    var FS = window.__byogOSFS;
    var SC = window.__byogOSGameShortcuts;
    if (!FS || !SC || typeof SC.list !== 'function') return Promise.resolve([]);
    migratingShortcuts = true;
    var games = SC.list();
    var migrated = [];
    if (!games.length) { migratingShortcuts = false; return Promise.resolve([]); }
    var chain = Promise.resolve();
    if (!FS.get('/Desktop/.shortcuts')) {
      chain = chain.then(function () { return FS.mkdir('/Desktop/.shortcuts'); }).catch(function () {});
    }
    chain = chain.then(function () {
      var dir = FS.get('/Desktop/.shortcuts');
      if (dir && !(dir.meta && dir.meta.hidden) && FS.setMeta) { // only once: every write also syncs
        return FS.setMeta('/Desktop/.shortcuts', { hidden: true, description: 'Unified game shortcut descriptors' });
      }
    }).catch(function () {});

    games.forEach(function (g) {
      var safe = String(g.id || g.name || 'game').replace(/[^a-zA-Z0-9._-]/g, '_');
      var path = '/Desktop/.shortcuts/' + safe + '.shortcut.json';
      var payload = JSON.stringify({
        version: 1,
        kind: 'game',
        legacyShortcutId: g.id,
        name: g.name,
        title: String(g.name || 'Game').replace(/\.html?$/i, '')
      });
      if (!FS.get(path)) {
        chain = chain.then(function () {
          return FS.write(path, payload, 'application/json');
        }).then(function () {
          if (FS.setMeta) {
            return FS.setMeta(path, {
              hidden: true,
              tags: ['game', 'shortcut'],
              description: 'Game shortcut for ' + String(g.name || 'Game')
            });
          }
        }).then(function () {
          migrated.push(path);
        }).catch(function () {});
      }
    });

    return chain.then(function () {
      migratingShortcuts = false;
      if (migrated.length) emit('desktop:shortcutsMigrated', { paths: migrated });
      return migrated;
    });
  }

  // ===================== A4: Wallpapers (Solid, Gradient, Slideshow, Presets, Photo) =====================
  function ensureWallLayer() {
    if (wallLayerEl && wallLayerEl.parentNode) return wallLayerEl;
    if (!deskEl) return null;
    wallLayerEl = h('div', 'byog-os-wall-layer');
    wallLayerEl.id = 'byog-os-wall-layer';
    wallLayerEl.setAttribute('aria-hidden', 'true');
    deskEl.insertBefore(wallLayerEl, deskEl.firstChild);
    return wallLayerEl;
  }

  function stopSlideshow() {
    if (slideshowTimer) {
      clearInterval(slideshowTimer);
      slideshowTimer = null;
    }
  }

  // The offline build has no img/ folder: its pictures live inside the inlined stylesheet, so read them from there.
  var embeddedWalls = Object.create(null);
  function embeddedWallUrl(id) {
    if (embeddedWalls[id]) return embeddedWalls[id];
    var want = id === 'field' ? '.byog-w10-lock' : 'body.byog-os.byog-preload-on.byog-preload-' + id + ' .byog-w10-lock';
    for (var i = 0; i < document.styleSheets.length; i++) {
      var rules = null;
      try { rules = document.styleSheets[i].cssRules; } catch (e) {}
      for (var j = 0; rules && j < rules.length; j++) {
        if ((rules[j].selectorText || '').split(', ')[0] !== want) continue;
        var m = /url\(["']?(data:image\/[^"')]+)["']?\)/.exec(rules[j].style.backgroundImage);
        if (m) return (embeddedWalls[id] = m[1]);
      }
    }
    return null;
  }

  function presetUrl(id) {
    return (window.__BYOG_OFFLINE_BUILD__ && embeddedWallUrl(id)) || 'img/wallpapers/' + id + '.jpg';
  }

  function getWallpaperPresets() {
    var list = [];
    for (var i = 1; i <= 19; i++) {
      var id = 'wp' + (i < 10 ? '0' + i : '' + i);
      list.push({ id: id, url: presetUrl(id) });
    }
    list.push({ id: 'field', url: presetUrl('field') });
    return list;
  }

  OS.tasks.add({ id: 'slideshow', title: 'Wallpaper slideshow', note: function () { return getPref('desktop.wallpaperMode', 'preset') === 'slideshow' ? 'Changes the picture every ' + getPref('desktop.slideshowInterval', 30) + ' seconds.' : 'Not in use: the wallpaper isn\u2019t a slideshow.'; } });
  function applyWallpaper() {
    var layer = ensureWallLayer();
    if (!layer) return;
    stopSlideshow();
    var mode = getPref('desktop.wallpaperMode', 'preset');
    document.body.setAttribute('data-wall-mode', mode);

    if (mode === 'preset' || mode === 'photo') {
      layer.hidden = true;
      layer.style.background = '';
      layer.style.backgroundImage = '';
      return;
    }

    layer.hidden = false;
    if (mode === 'solid') {
      var color = getPref('desktop.wallpaperSolid', '#0f172a');
      layer.style.backgroundImage = 'none';
      layer.style.background = color;
    } else if (mode === 'gradient') {
      var grad = getPref('desktop.wallpaperGradient', 'linear-gradient(135deg, #0f172a 0%, #1e1b4b 50%, #312e81 100%)');
      layer.style.background = grad;
    } else if (mode === 'slideshow') {
      var ids = getPref('desktop.slideshowIds', ['wp01', 'wp02', 'wp03', 'wp04', 'wp05']);
      if (!Array.isArray(ids) || !ids.length) ids = ['wp01', 'wp02', 'wp03'];
      var intervalSec = Math.max(5, Number(getPref('desktop.slideshowInterval', 30)) || 30);
      paintSlideshowFrame(ids);
      slideshowTimer = setInterval(function () {
        if (!OS.tasks.on('slideshow')) return;
        slideshowIndex = (slideshowIndex + 1) % ids.length;
        paintSlideshowFrame(ids);
      }, intervalSec * 1000);
    }
    emit('desktop:wallpaperChanged', { mode: mode });
  }

  function paintSlideshowFrame(ids) {
    var layer = ensureWallLayer();
    if (!layer || !ids || !ids.length) return;
    var cur = ids[slideshowIndex % ids.length];
    if (typeof cur === 'string' && cur.indexOf('/') === 0 && window.__byogOSFS) {
      var n = window.__byogOSFS.get(cur);
      if (n && n.data) {
        layer.style.background = '#0b1020';
        layer.style.backgroundImage = 'url("' + n.data + '")';
        layer.style.backgroundSize = 'cover';
        layer.style.backgroundPosition = 'center';
        layer.setAttribute('data-slide', cur);
        return;
      }
    }
    var url = presetUrl(cur);
    layer.style.background = '#0b1020';
    layer.style.backgroundImage = 'url("' + url + '")';
    layer.style.backgroundSize = 'cover';
    layer.style.backgroundPosition = 'center';
    layer.setAttribute('data-slide', String(cur));
  }

  function nextSlideshow() {
    var ids = getPref('desktop.slideshowIds', ['wp01', 'wp02', 'wp03', 'wp04', 'wp05']);
    if (!Array.isArray(ids) || !ids.length) return null;
    slideshowIndex = (slideshowIndex + 1) % ids.length;
    if (getPref('desktop.wallpaperMode', 'preset') === 'slideshow') {
      paintSlideshowFrame(ids);
    }
    emit('desktop:slideshowAdvance', { index: slideshowIndex, id: ids[slideshowIndex] });
    return ids[slideshowIndex];
  }

  function setWallpaper(opts) {
    if (!opts || typeof opts !== 'object') return;
    if (opts.solid) setPref('desktop.wallpaperSolid', opts.solid);
    if (opts.gradient) setPref('desktop.wallpaperGradient', opts.gradient);
    if (Array.isArray(opts.slideshowIds) && opts.slideshowIds.length) setPref('desktop.slideshowIds', opts.slideshowIds);
    if (opts.slideshowInterval != null) setPref('desktop.slideshowInterval', Number(opts.slideshowInterval) || 30);
    if (opts.mode) setPref('desktop.wallpaperMode', opts.mode);
    applyWallpaper();
  }

  // ===================== A5: Widgets & Desktop Grouping =====================
  function ensureWidgetsHost() {
    if (!deskEl) return null;
    if (!widgetsHost) {
      widgetsHost = h('div', 'byog-os-widgets-host');
      widgetsHost.id = 'byog-os-widgets';
      widgetsHost.setAttribute('aria-label', 'Desktop widgets');
      deskEl.appendChild(widgetsHost);
    }
    if (!groupsHost) {
      groupsHost = h('div', 'byog-os-groups-host');
      groupsHost.id = 'byog-os-groups';
      groupsHost.setAttribute('aria-label', 'Desktop icon groups');
      deskEl.appendChild(groupsHost);
    }
    return widgetsHost;
  }

  function makeDraggableCard(card, handle, onMoveEnd) {
    handle.addEventListener('pointerdown', function (e) {
      if (e.button !== 0 || e.target.closest('button, input, textarea') || document.body.classList.contains('byog-os-narrow')) return;
      e.stopPropagation();
      var startX = e.clientX, startY = e.clientY;
      var origX = parseInt(card.style.left, 10) || 0;
      var origY = parseInt(card.style.top, 10) || 0;
      function move(ev) {
        var nx = Math.max(8, Math.min(window.innerWidth - 120, origX + (ev.clientX - startX)));
        var ny = Math.max(8, Math.min(window.innerHeight - 100, origY + (ev.clientY - startY)));
        card.style.left = nx + 'px';
        card.style.top = ny + 'px';
      }
      function up() {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        if (onMoveEnd) onMoveEnd(parseInt(card.style.left, 10) || 0, parseInt(card.style.top, 10) || 0);
      }
      window.addEventListener('pointermove', move);
      window.addEventListener('pointerup', up);
    });
  }

  // Other programs add their own kinds: defineWidget('news', { title, h, fill(body, widget, save) }). fill() keeps its own content fresh; h is the
  // height to keep free for a card that is filled later.
  var WIDGETS = { clock: { title: 'Clock' }, calendar: { title: 'Calendar' }, weather: { title: 'Weather' }, sticky: { title: 'Sticky Note' }, 'folder-preview': { title: 'Folder', data: { path: '/Documents' } } };
  function defineWidget(type, o) {
    if (!/^[a-z][a-z-]*$/.test(type) || Object.prototype.hasOwnProperty.call(WIDGETS, type) || !o || !o.title || typeof o.fill !== 'function') return false;
    WIDGETS[type] = o; if (initialized) renderWidgets(); return true;
  }
  function widgetTypes() { return Object.keys(WIDGETS).map(function (t) { return { type: t, title: WIDGETS[t].title }; }); }
  function kind(type) { return Object.prototype.hasOwnProperty.call(WIDGETS, type) ? WIDGETS[type] : null; }
  function tickClock(body) {
    var now = new Date(), t = now.toLocaleTimeString(OS.time.locale(), { hour: '2-digit', minute: '2-digit', hour12: !getPref('clock24', false) }), d = now.toLocaleDateString(OS.time.locale(), { weekday: 'long', month: 'short', day: 'numeric' });
    [t, d].forEach(function (x, i) { if (body.children[i].textContent !== x) body.children[i].textContent = x; });
  }
  // What a card shows. One that still fits is left alone, so nothing loses its place, or the cursor, when something else changes.
  function looksLike(w) {
    var FS = window.__byogOSFS, path = w.data && w.data.path || '/Documents';
    return JSON.stringify([w.type, w.title, w.type === 'sticky' ? 0 : w.data, !!getPref('clock24', false), getPref('region.format', ''), w.type === 'folder-preview' && FS && FS.list ? FS.list(path).slice(0, 8).map(function (n) { return n.path; }) : 0]);
  }
  function renderWidgets() {
    var container = ensureWidgetsHost();
    if (!container) return;
    var list = (getPref('desktop.widgets', []) || []).filter(function (w) { return w && w.id && kind(w.type); }), had = {};
    Array.prototype.forEach.call(container.querySelectorAll('.byog-os-widget-card'), function (c) { had[c.getAttribute('data-widget-id')] = c; });

    list.forEach(function (w, at) {
      var left = (w.x != null ? Math.max(0, Math.min(w.x, window.innerWidth - 120)) : Math.max(20, window.innerWidth - 280)) + 'px', top = (w.y != null ? Math.max(0, Math.min(w.y, window.innerHeight - 100)) : 24) + 'px';
      var sig = looksLike(w), same = had[w.id];
      if (same && same._sig === sig) {
        delete had[w.id];
        if (same.style.left !== left) same.style.left = left;
        if (same.style.top !== top) same.style.top = top;
        var note = w.type === 'sticky' && same.querySelector('textarea');
        if (note && note !== document.activeElement && note.value !== (w.data && w.data.text || '')) note.value = w.data && w.data.text || '';
        return;
      }
      var card = h('section', 'byog-os-widget-card byog-os-widget-card--' + w.type);
      card._sig = sig;
      card.setAttribute('data-widget-id', w.id);
      card.setAttribute('data-widget-type', w.type);
      card.style.left = left;
      card.style.top = top;

      var head = h('div', 'byog-os-widget-head');
      var titleText = w.title || (w.type === 'folder-preview' ? 'Folder: ' + ((w.data && w.data.path) || '/Documents') : kind(w.type).title);
      head.appendChild(h('span', 'byog-os-widget-title', titleText));
      card.setAttribute('aria-label', titleText);
      var closeBtn = h('button', 'byog-os-widget-close', '×');
      closeBtn.type = 'button';
      closeBtn.setAttribute('aria-label', 'Remove ' + titleText + ' widget');
      closeBtn.addEventListener('click', function () { removeWidget(w.id); });
      head.appendChild(closeBtn);
      card.appendChild(head);

      var body = h('div', 'byog-os-widget-body');
      if (w.type === 'clock') {
        body.appendChild(h('div', 'byog-os-w-clock-time'));
        body.appendChild(h('div', 'byog-os-w-clock-date'));
        tickClock(body);
      } else if (w.type === 'calendar') {
        OS.calendar.widget(body); // month and today's events, kept up to date there
      } else if (w.type === 'weather') {
        OS.world.widget(body); // kept up to date there
      } else if (w.type === 'sticky') {
        var ta = h('textarea', 'byog-os-w-sticky-text');
        ta.setAttribute('aria-label', 'Sticky note text');
        ta.placeholder = 'Write a quick note...';
        ta.value = (w.data && w.data.text) || '';
        ta.addEventListener('input', function () {
          updateWidget(w.id, { data: { text: ta.value } }, true);
        });
        body.appendChild(ta);
      } else if (w.type === 'folder-preview') {
        var folderPath = (w.data && w.data.path) || '/Documents';
        var FS = window.__byogOSFS;
        var items = FS && FS.list ? FS.list(folderPath) : [];
        if (!items.length) {
          body.appendChild(h('div', 'byog-os-w-folder-empty', 'Folder is empty'));
        } else {
          var ul = h('ul', 'byog-os-w-folder-list');
          items.slice(0, 8).forEach(function (n) {
            var li = h('li');
            var b = h('button', 'byog-os-w-folder-item', (n.type === 'dir' ? '📁 ' : '📄 ') + n.path.split('/').pop());
            b.type = 'button';
            b.addEventListener('click', function () {
              if (n.type === 'dir' && OS.registry) OS.registry.open('files', n.path);
              else if (FS && FS.openNode) FS.openNode(n.path);
            });
            li.appendChild(b);
            ul.appendChild(li);
          });
          body.appendChild(ul);
        }
      } else if (WIDGETS[w.type] && WIDGETS[w.type].fill) {
        WIDGETS[w.type].fill(body, w, function (data) { updateWidget(w.id, { data: data }); });
      }
      card.appendChild(body);
      makeDraggableCard(card, head, function (nx, ny) {
        updateWidget(w.id, { x: nx, y: ny }, true);
      });
      if (same) { container.replaceChild(card, same); delete had[w.id]; } else container.appendChild(card);
    });
    Object.keys(had).forEach(function (id) { had[id].remove(); });
    deskEl.classList.toggle('has-widgets', !!list.length); // on phones they stand below the icons (css/byog-os-shell.css)
  }

  // The first spot, from the top right, where a new card covers no other card and no icon.
  function freeSpot(card, tight) {
    var box = card.getBoundingClientRect(), dock = OS.launcher && OS.launcher.dockInsets ? OS.launcher.dockInsets() : {}, taken = [];
    Array.prototype.forEach.call(deskEl.querySelectorAll('.byog-os-widget-card, .byog-os-desk-group, .byog-os-icon, .byog-os-widget'), function (e) { var r = e !== card && e.getBoundingClientRect(), k = kind(e.getAttribute('data-widget-type')); if (r && r.width) taken.push({ left: r.left, right: r.right, top: r.top, bottom: Math.max(r.bottom, r.top + (k && k.h || 0)) }); });
    var W = Math.max(box.width, 220), H = Math.max(box.height, !tight && kind(card.getAttribute('data-widget-type')).h || 150), end = window.innerHeight - (dock.bottom || 48) - 8;
    for (var x = window.innerWidth - (dock.right || 0) - W - 24; x > 8; x -= 40) {
      for (var y = (dock.top || 0) + 24; y + H < end; y += 20) {
        if (!taken.some(function (r) { return x < r.right + 10 && x + W + 10 > r.left && y < r.bottom + 10 && y + H + 10 > r.top; })) return { x: Math.round(x), y: Math.round(y) };
      }
    }
    return tight ? null : freeSpot(card, true);
  }

  function addWidget(type, opts) {
    opts = opts || {};
    if (!kind(type)) return null;
    var list = (getPref('desktop.widgets', []) || []).slice();
    var item = {
      id: opts.id || uid('w'),
      type: type,
      title: opts.title || '',
      x: opts.x != null ? opts.x : Math.max(24, window.innerWidth - 290 - (list.length * 24) % 160),
      y: opts.y != null ? opts.y : 24 + (list.length * 36) % 240,
      data: opts.data || kind(type).data || {}
    };
    list.push(item);
    setPref('desktop.widgets', list);
    renderWidgets();
    var card = widgetsHost && Array.prototype.filter.call(widgetsHost.children, function (c) { return c.getAttribute('data-widget-id') === item.id; })[0];
    if (card && document.body.classList.contains('byog-os-narrow')) card.scrollIntoView({ block: 'nearest' });
    else if (card && opts.x == null && opts.y == null) { var at = freeSpot(card); if (at) { item.x = at.x; item.y = at.y; updateWidget(item.id, at); } }
    emit('desktop:widgetsChanged', { added: item });
    return item;
  }

  function updateWidget(id, patch, silent) {
    var list = (getPref('desktop.widgets', []) || []).map(function (w) {
      if (w.id !== id) return w;
      return Object.assign({}, w, patch, { data: Object.assign({}, w.data || {}, patch.data || {}) });
    });
    setPref('desktop.widgets', list);
    if (!silent) renderWidgets();
  }

  function removeWidget(id) {
    var list = (getPref('desktop.widgets', []) || []).filter(function (w) { return w.id !== id; });
    setPref('desktop.widgets', list);
    renderWidgets();
    emit('desktop:widgetsChanged', { removed: id });
  }

  function listWidgets() {
    return (getPref('desktop.widgets', []) || []).slice();
  }

  // Desktop Icon Groups (Fences)
  function renderGroups() {
    ensureWidgetsHost();
    if (!groupsHost) return;
    groupsHost.textContent = '';
    var list = getPref('desktop.groups', []) || [];
    list.forEach(function (g) {
      var box = h('section', 'byog-os-desk-group');
      box.setAttribute('data-group-id', g.id);
      box.style.left = (g.x != null ? g.x : 260) + 'px';
      box.style.top = (g.y != null ? g.y : 40) + 'px';
      var head = h('div', 'byog-os-desk-group-head');
      head.appendChild(h('span', 'byog-os-desk-group-title', g.title || 'Group'));
      var rm = h('button', 'byog-os-widget-close', '×');
      rm.type = 'button';
      rm.setAttribute('aria-label', 'Remove group ' + (g.title || 'Group'));
      rm.addEventListener('click', function () { removeGroup(g.id); });
      head.appendChild(rm);
      box.appendChild(head);

      var body = h('div', 'byog-os-desk-group-body');
      var items = Array.isArray(g.items) ? g.items : [];
      if (!items.length) {
        body.appendChild(h('span', 'byog-os-w-folder-empty', 'Empty group'));
      } else {
        items.forEach(function (it) {
          var b = h('button', 'byog-os-desk-group-item', it.title || it.target || String(it));
          b.type = 'button';
          b.addEventListener('click', function () {
            if (typeof it === 'string') {
              if (OS.registry && OS.registry.get(it)) OS.registry.open(it);
              else if (window.__byogOSFS && window.__byogOSFS.openNode) window.__byogOSFS.openNode(it);
            } else {
              launchShortcut(it);
            }
          });
          body.appendChild(b);
        });
      }
      box.appendChild(body);
      makeDraggableCard(box, head, function (nx, ny) {
        var next = (getPref('desktop.groups', []) || []).map(function (x) {
          return x.id === g.id ? Object.assign({}, x, { x: nx, y: ny }) : x;
        });
        setPref('desktop.groups', next);
      });
      groupsHost.appendChild(box);
    });
  }

  function createGroup(opts) {
    opts = opts || {};
    var list = (getPref('desktop.groups', []) || []).slice();
    var g = {
      id: opts.id || uid('grp'),
      title: String(opts.title || 'Group').trim(),
      x: opts.x != null ? opts.x : 280,
      y: opts.y != null ? opts.y : 40 + (list.length * 40) % 200,
      items: Array.isArray(opts.items) ? opts.items.slice() : []
    };
    list.push(g);
    setPref('desktop.groups', list);
    renderGroups();
    emit('desktop:groupsChanged', { added: g });
    return g;
  }

  function removeGroup(id) {
    var list = (getPref('desktop.groups', []) || []).filter(function (g) { return g.id !== id; });
    setPref('desktop.groups', list);
    renderGroups();
    emit('desktop:groupsChanged', { removed: id });
  }

  function listGroups() {
    return (getPref('desktop.groups', []) || []).slice();
  }

  // ===================== A6: Saved Desktop Layouts & Profiles =====================
  function openLayoutDb() {
    if (layoutDbPromise) return layoutDbPromise;
    layoutDbPromise = new Promise(function (resolve) {
      if (!window.indexedDB) { resolve(null); return; }
      try {
        var req = indexedDB.open(LAYOUT_DB, 1);
        req.onupgradeneeded = function () {
          var db = req.result;
          if (!db.objectStoreNames.contains(LAYOUT_STORE)) {
            db.createObjectStore(LAYOUT_STORE, { keyPath: 'name' });
          }
        };
        req.onsuccess = function () { resolve(req.result); };
        req.onerror = function () { resolve(null); };
      } catch (e) { resolve(null); }
    });
    return layoutDbPromise;
  }

  function readFallbackLayouts() {
    try { return JSON.parse(localStorage.getItem(LAYOUT_LS_KEY) || '{}') || {}; } catch (e) { return {}; }
  }

  function writeFallbackLayouts(map) {
    try { localStorage.setItem(LAYOUT_LS_KEY, JSON.stringify(map)); } catch (e) {}
  }

  function captureSnapshot(name) {
    var iconPos = null;
    try { iconPos = JSON.parse(localStorage.getItem(ICONPOS_KEY) || 'null'); } catch (e) {}
    return {
      name: String(name || 'Default').trim(),
      savedAt: Date.now(),
      version: 1,
      desktop: {
        iconSize: getPref('desktop.iconSize', 'medium'),
        showIcons: getPref('desktop.showIcons', true),
        autoArrange: getPref('desktop.autoArrange', false),
        alignToGrid: getPref('desktop.alignToGrid', true),
        sortBy: getPref('desktop.sortBy', 'custom'),
        wallpaperMode: getPref('desktop.wallpaperMode', 'preset'),
        wallpaperSolid: getPref('desktop.wallpaperSolid', '#0f172a'),
        wallpaperGradient: getPref('desktop.wallpaperGradient', ''),
        slideshowIds: getPref('desktop.slideshowIds', []),
        slideshowInterval: getPref('desktop.slideshowInterval', 30),
        widgets: getPref('desktop.widgets', []),
        groups: getPref('desktop.groups', []),
        customShortcuts: getPref('desktop.customShortcuts', []),
        iconPositions: iconPos
      },
      dock: {
        pinned: getPref('dock.pinned', []),
        position: getPref('dock.position', 'bottom'),
        size: getPref('dock.size', 'medium'),
        autoHide: getPref('dock.autoHide', false),
        magnify: getPref('dock.magnify', false),
        style: getPref('dock.style', 'taskbar')
      }
    };
  }

  function saveLayout(name, more) { // more: what js/byog-os-workspaces.js adds
    var snap = Object.assign(captureSnapshot(name), more || {});
    return openLayoutDb().then(function (db) {
      if (!db) {
        var map = readFallbackLayouts();
        map[snap.name] = snap;
        writeFallbackLayouts(map);
        setPref('desktop.activeProfile', snap.name);
        emit('desktop:layoutSaved', snap);
        return snap;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(LAYOUT_STORE, 'readwrite');
          tx.objectStore(LAYOUT_STORE).put(snap);
          tx.oncomplete = function () {
            setPref('desktop.activeProfile', snap.name);
            emit('desktop:layoutSaved', snap);
            resolve(snap);
          };
          tx.onerror = function () { resolve(snap); };
        } catch (e) { resolve(snap); }
      });
    });
  }

  function putLayout(snap) { // one that was saved before (a backup)
    return openLayoutDb().then(function (db) {
      if (!db) { var map = readFallbackLayouts(); map[snap.name] = snap; writeFallbackLayouts(map); return; }
      return new Promise(function (yes, no) { var tx = db.transaction(LAYOUT_STORE, 'readwrite'); tx.objectStore(LAYOUT_STORE).put(snap); tx.oncomplete = function () { yes(); }; tx.onerror = tx.onabort = function () { no(new Error('The layout could not be saved.')); }; });
    });
  }

  function listLayouts() {
    return openLayoutDb().then(function (db) {
      if (!db) {
        var map = readFallbackLayouts();
        return Object.keys(map).map(function (k) { return map[k]; });
      }
      return new Promise(function (resolve) {
        try {
          var req = db.transaction(LAYOUT_STORE, 'readonly').objectStore(LAYOUT_STORE).getAll();
          req.onsuccess = function () { resolve(req.result || []); };
          req.onerror = function () { resolve([]); };
        } catch (e) { resolve([]); }
      });
    });
  }

  function applySnapshot(snap) {
    if (!snap || !snap.desktop) return false;
    var d = snap.desktop;
    if (d.iconSize) setPref('desktop.iconSize', d.iconSize);
    if (typeof d.showIcons === 'boolean') setPref('desktop.showIcons', d.showIcons);
    if (typeof d.autoArrange === 'boolean') setPref('desktop.autoArrange', d.autoArrange);
    if (typeof d.alignToGrid === 'boolean') setPref('desktop.alignToGrid', d.alignToGrid);
    if (d.sortBy) setPref('desktop.sortBy', d.sortBy);
    if (d.wallpaperMode) setPref('desktop.wallpaperMode', d.wallpaperMode);
    if (d.wallpaperSolid) setPref('desktop.wallpaperSolid', d.wallpaperSolid);
    if (d.wallpaperGradient) setPref('desktop.wallpaperGradient', d.wallpaperGradient);
    if (Array.isArray(d.slideshowIds)) setPref('desktop.slideshowIds', d.slideshowIds);
    if (d.slideshowInterval != null) setPref('desktop.slideshowInterval', d.slideshowInterval);
    if (Array.isArray(d.widgets)) setPref('desktop.widgets', d.widgets);
    if (Array.isArray(d.groups)) setPref('desktop.groups', d.groups);
    if (Array.isArray(d.customShortcuts)) setPref('desktop.customShortcuts', d.customShortcuts);
    try {
      if (d.iconPositions) localStorage.setItem(ICONPOS_KEY, JSON.stringify(d.iconPositions));
      else localStorage.removeItem(ICONPOS_KEY);
    } catch (e) {}

    if (snap.dock && OS.launcher) {
      if (Array.isArray(snap.dock.pinned) && snap.dock.pinned.length) OS.launcher.setPinned(snap.dock.pinned);
      if (snap.dock.position) OS.launcher.setDockPosition(snap.dock.position);
      if (snap.dock.style) OS.launcher.setDockStyle(snap.dock.style);
      if (snap.dock.size) OS.launcher.setDockSize(snap.dock.size);
      if (typeof snap.dock.autoHide === 'boolean') OS.launcher.setDockAutoHide(snap.dock.autoHide);
      if (typeof snap.dock.magnify === 'boolean') OS.launcher.setDockMagnify(snap.dock.magnify);
    }

    setPref('desktop.activeProfile', snap.name || '');
    applyIconPrefs();
    applyWallpaper();
    renderCustomShortcuts();
    renderWidgets();
    renderGroups();
    emit('desktop:layoutLoaded', snap);
    return true;
  }

  function loadLayout(name) {
    return listLayouts().then(function (all) {
      var found = all.filter(function (x) { return x.name === name; })[0];
      if (!found) return false;
      return applySnapshot(found);
    });
  }

  function deleteLayout(name) {
    return openLayoutDb().then(function (db) {
      if (!db) {
        var map = readFallbackLayouts();
        delete map[name];
        writeFallbackLayouts(map);
        return true;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(LAYOUT_STORE, 'readwrite');
          tx.objectStore(LAYOUT_STORE).delete(name);
          tx.oncomplete = function () { resolve(true); };
          tx.onerror = function () { resolve(false); };
        } catch (e) { resolve(false); }
      });
    });
  }

  function exportLayout(name) {
    return listLayouts().then(function (all) {
      var found = all.filter(function (x) { return x.name === name; })[0];
      return JSON.stringify(found || captureSnapshot(name || 'Exported'), null, 2);
    });
  }

  function importLayout(jsonStr) {
    var parsed = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr;
    if (!parsed || !parsed.desktop) return Promise.reject(new Error('Invalid layout snapshot'));
    if (!parsed.name) parsed.name = 'Imported ' + new Date().toLocaleTimeString(OS.time.locale());
    return openLayoutDb().then(function (db) {
      if (!db) {
        var map = readFallbackLayouts();
        map[parsed.name] = parsed;
        writeFallbackLayouts(map);
        return parsed;
      }
      return new Promise(function (resolve) {
        try {
          var tx = db.transaction(LAYOUT_STORE, 'readwrite');
          tx.objectStore(LAYOUT_STORE).put(parsed);
          tx.oncomplete = function () { resolve(parsed); };
          tx.onerror = function () { resolve(parsed); };
        } catch (e) { resolve(parsed); }
      });
    });
  }

  // ===================== Init =====================
  function init(hostApi) {
    if (initialized) return;
    host = hostApi || {};
    deskEl = document.getElementById('byog-os-desktop');
    iconsEl = deskEl ? deskEl.querySelector('.byog-os-icons') : null;
    if (!deskEl || !iconsEl) return;
    initialized = true;

    bindMarqueeAndMultiSelect();
    applyIconPrefs();
    applyWallpaper();
    renderCustomShortcuts();
    renderWidgets();
    renderGroups();

    // Refresh folder-preview widgets & migrate legacy shortcuts when VFS is ready
    if (window.__byogOSFS) {
      window.__byogOSFS.ready(function () {
        migrateLegacyGameShortcuts();
        renderWidgets();
      });
      window.__byogOSFS.watch(function () {
        renderWidgets();
      });
    }
    setTimeout(migrateLegacyGameShortcuts, 600);

    // Watch prefs for cross-surface updates
    if (OS.prefs && OS.prefs.watch) {
      OS.prefs.watch('desktop.iconSize', applyIconPrefs);
      OS.prefs.watch('desktop.showIcons', applyIconPrefs);
      OS.prefs.watch('desktop.wallpaperMode', applyWallpaper);
      OS.prefs.watch('desktop.wallpaperSolid', applyWallpaper);
      OS.prefs.watch('desktop.wallpaperGradient', applyWallpaper);
      OS.prefs.watch('desktop.slideshowIds', applyWallpaper);
      OS.prefs.watch('desktop.slideshowInterval', applyWallpaper);
      ['desktop.widgets', 'clock24', 'region.format'].forEach(function (k) { OS.prefs.watch(k, renderWidgets); });
      OS.prefs.watch('desktop.groups', renderGroups);
      OS.prefs.watch('desktop.customShortcuts', renderCustomShortcuts);
    }

    // Update clock widgets every 30s
    setInterval(function () {
      if (widgetsHost) Array.prototype.forEach.call(widgetsHost.querySelectorAll('.byog-os-widget-card--clock .byog-os-widget-body'), tickClock);
    }, 30000);

    emit('desktop:envReady', { version: 1 });
  }

  OS.desktop = Object.freeze({
    init: init,
    getGridMetrics: getGridMetrics,
    arrangeIcons: arrangeIcons,
    setAutoArrange: setAutoArrange,
    setAlignToGrid: setAlignToGrid,
    setIconSize: setIconSize,
    setShowIcons: setShowIcons,
    getSelection: getSelection,
    getSelectedFilePaths: getSelectedFilePaths,
    setSelection: setSelection,
    clearSelection: clearSelection,
    toggleSelection: toggleSelection,
    selectRange: selectRange,
    selectAll: selectAll,
    selectByRect: selectByRect,
    listShortcuts: listShortcuts,
    addShortcut: addShortcut,
    removeShortcut: removeShortcut,
    launchShortcut: launchShortcut,
    migrateLegacyGameShortcuts: migrateLegacyGameShortcuts,
    getWallpaperPresets: getWallpaperPresets,
    setWallpaper: setWallpaper,
    nextSlideshow: nextSlideshow,
    stopSlideshow: stopSlideshow,
    defineWidget: defineWidget,
    widgetTypes: widgetTypes,
    addWidget: addWidget,
    updateWidget: updateWidget,
    removeWidget: removeWidget,
    listWidgets: listWidgets,
    createGroup: createGroup,
    removeGroup: removeGroup,
    listGroups: listGroups,
    saveLayout: saveLayout,
    loadLayout: loadLayout,
    listLayouts: listLayouts,
    putLayout: putLayout,
    deleteLayout: deleteLayout,
    exportLayout: exportLayout,
    importLayout: importLayout
  });
})();
