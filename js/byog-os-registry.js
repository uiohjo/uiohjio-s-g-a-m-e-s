/*
 * Uiohjo OS — Unified App Registry (Milestone 3).
 *
 * Single source of truth for built-in and future apps across Desktop, Dock,
 * Start menu, Window Manager, Settings, and Search:
 *   OS.registry.register(descriptor)
 *   OS.registry.unregister(id)
 *   OS.registry.get(id)
 *   OS.registry.list(filter?)
 *   OS.registry.open(id, args?)
 *   OS.registry.defaultForMime(mime) / setDefaultForMime(mime, appId)
 *   OS.registry.chosenFor(type, ext) / choose(typeOrExt, handler)   the person's own choice only, see FILE_TYPES in byog-os-apps.js
 *   OS.registry.describe(id, fields)   description, tags, version... kept apart from register(), see js/byog-os-library.js
 *   OS.registry.watch(fn)
 *
 * Plain JS, no build step, zero network dependencies.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.registry) return;

  var map = Object.create(null);
  var order = [];
  var watchers = [];
  var notes = Object.create(null);
  var launcher = null;

  var DEFAULT_PINNED = { portal: true, music: true, files: true };

  function emitChange(kind, desc) {
    watchers.slice().forEach(function (fn) {
      try { fn(kind, desc); } catch (e) {}
    });
    if (OS.events) {
      OS.events.emit('app:' + kind, { id: desc && desc.id, app: desc });
      OS.events.emit('registry:change', { kind: kind, id: desc && desc.id, app: desc });
    }
  }

  function normalizeDescriptor(raw) {
    if (!raw || typeof raw !== 'object' || !raw.id || typeof raw.id !== 'string') {
      throw new Error('App descriptor requires a string id.');
    }
    var id = raw.id.trim();
    var existing = map[id] || {};
    var category = raw.category || raw.group || existing.category || 'apps';
    var pinned = raw.pinned !== undefined ? !!raw.pinned
      : (existing.pinned !== undefined ? existing.pinned : !!DEFAULT_PINNED[id]);
    return Object.assign(details(raw, existing), {
      id: id,
      title: String(raw.title || existing.title || id),
      icon: raw.icon !== undefined ? raw.icon : (existing.icon || ''),
      category: category,
      group: category,
      keywords: String(raw.keywords !== undefined ? raw.keywords : (existing.keywords || '')),
      w: raw.w || existing.w || 720,
      h: raw.h || existing.h || 480,
      minW: raw.minW || existing.minW || 300,
      minH: raw.minH || existing.minH || 240,
      pinned: pinned,
      desktop: raw.desktop !== undefined ? !!raw.desktop : (existing.desktop !== undefined ? existing.desktop : true),
      start: raw.start !== undefined ? !!raw.start : (existing.start !== undefined ? existing.start : true),
      mimeTypes: Array.isArray(raw.mimeTypes) ? raw.mimeTypes.slice() : (existing.mimeTypes ? existing.mimeTypes.slice() : []),
      settings: Array.isArray(raw.settings) ? raw.settings.slice() : (existing.settings || []), // shown in Settings, see js/byog-os-settings-app.js
      startup: raw.startup !== undefined ? !!raw.startup : !!existing.startup,
      order: typeof raw.order === 'number' ? raw.order : (typeof existing.order === 'number' ? existing.order : null),
      build: typeof raw.build === 'function' ? raw.build : (existing.build || null),
      ready: typeof raw.ready === 'function' ? raw.ready : (existing.ready || null),
      launch: typeof raw.launch === 'function' ? raw.launch : (existing.launch || null)
    });
  }

  // Fields every program has besides what it needs to run. describe() can come before or after register().
  function describe(id, fields) {
    notes[id] = Object.assign({}, notes[id], fields);
    if (map[id]) register({ id: id });
  }
  function details(raw, existing) {
    var n = notes[raw.id.trim()] || {};
    function pick(k, d) { return raw[k] !== undefined ? raw[k] : n[k] !== undefined ? n[k] : existing[k] !== undefined ? existing[k] : d; }
    function list(k) { var v = pick(k, []); return Array.isArray(v) ? v.slice() : []; }
    return { description: String(pick('description', '')), version: String(pick('version', '')), source: String(pick('source', '')), shelf: String(pick('shelf', 'Tools')), tags: list('tags').map(String),
      capabilities: list('capabilities'), required: list('required'), uses: list('uses'), online: !!pick('online', false), data: pick('data', null) };
  }

  function register(descriptor) {
    var desc = normalizeDescriptor(descriptor);
    var isNew = !map[desc.id];
    map[desc.id] = desc;
    if (isNew) {
      if (desc.id === 'portal') order.unshift(desc.id);
      else if (desc.id === 'music') {
        var pi = order.indexOf('portal');
        order.splice(pi === -1 ? 0 : pi + 1, 0, desc.id);
      } else {
        order.push(desc.id);
      }
    }
    // Keep legacy window.__byogOSAppDefs array in sync for any older caller
    if (desc.build && desc.id !== 'portal' && desc.id !== 'music') {
      var legacy = window.__byogOSAppDefs = window.__byogOSAppDefs || [];
      var idx = -1;
      for (var i = 0; i < legacy.length; i++) {
        if (legacy[i] && legacy[i].id === desc.id) { idx = i; break; }
      }
      if (idx === -1) legacy.push(desc);
      else legacy[idx] = desc;
    }
    emitChange(isNew ? 'registered' : 'updated', desc);
    return desc;
  }

  function unregister(id) {
    if (!map[id]) return false;
    var desc = map[id];
    delete map[id];
    var i = order.indexOf(id);
    if (i !== -1) order.splice(i, 1);
    emitChange('unregistered', desc);
    return true;
  }

  function get(id) {
    return map[id] || null;
  }

  function list(filter) {
    var items = order.map(function (id) { return map[id]; }).filter(Boolean);
    if (!filter) return items;
    var q = filter.query ? String(filter.query).trim().toLowerCase() : '';
    return items.filter(function (a) {
      if (filter.category && a.category !== filter.category) return false;
      if (filter.group && a.group !== filter.group) return false;
      if (filter.pinned !== undefined && a.pinned !== !!filter.pinned) return false;
      if (filter.desktop !== undefined && a.desktop !== !!filter.desktop) return false;
      if (filter.start !== undefined && a.start !== !!filter.start) return false;
      if (filter.startup !== undefined && a.startup !== !!filter.startup) return false;
      if (filter.mime) {
        var m = String(filter.mime).toLowerCase();
        var hit = a.mimeTypes.some(function (t) {
          t = String(t).toLowerCase();
          return t === m || (t.slice(-2) === '/*' && m.indexOf(t.slice(0, -1)) === 0);
        });
        if (!hit) return false;
      }
      if (q) {
        var hay = (a.id + ' ' + a.title + ' ' + a.keywords + ' ' + a.category).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function setLauncher(fn) {
    launcher = typeof fn === 'function' ? fn : null;
  }

  function open(id, args) {
    var desc = map[id];
    if (!desc) return false;
    if (OS.events) OS.events.emit('app:open', { id: id, args: args });
    if (launcher) {
      launcher(id, args);
      return true;
    }
    if (typeof desc.launch === 'function') {
      desc.launch(args);
      return true;
    }
    if (window.BYOGDesktop && typeof window.BYOGDesktop.open === 'function') {
      window.BYOGDesktop.open(id);
      return true;
    }
    return false;
  }

  function defaultForMime(mime) {
    if (!mime) return null;
    var m = String(mime).toLowerCase();
    if (OS.prefs) {
      var prefs = OS.prefs.get('mime.defaults', {});
      if (prefs && prefs[m] && map[prefs[m]]) return prefs[m];
      var broad = m.split('/')[0] + '/*';
      if (prefs && prefs[broad] && map[prefs[broad]]) return prefs[broad];
    }
    var matches = list({ mime: m });
    return matches.length ? matches[0].id : null;
  }

  function setDefaultForMime(mime, appId) {
    if (!mime || !appId || !map[appId] || !OS.prefs) return false;
    var m = String(mime).toLowerCase();
    var prefs = OS.prefs.get('mime.defaults', {}) || {};
    prefs[m] = appId;
    return OS.prefs.set('mime.defaults', prefs);
  }

  // mime.defaults maps a type ('text/*') or a file ending ('.md') to a program id or '@download'. The ending wins.
  function chosenFor(type, ext) {
    var all = OS.prefs.get('mime.defaults', {}) || {}, pick = '';
    [ext && '.' + ext, type].some(function (k) { var v = k && Object.prototype.hasOwnProperty.call(all, k) && all[k]; if (v === '@download' || (typeof v === 'string' && map[v])) { pick = v; return true; } });
    return pick; // a program that is not on this device does not count
  }
  function choose(key, handler) {
    var all = OS.prefs.get('mime.defaults', {}) || {};
    if (handler) all[key] = handler; else delete all[key];
    return OS.prefs.set('mime.defaults', all);
  }

  function watch(fn) {
    if (typeof fn !== 'function') return function () {};
    if (watchers.indexOf(fn) === -1) watchers.push(fn);
    return function () {
      var i = watchers.indexOf(fn);
      if (i !== -1) watchers.splice(i, 1);
    };
  }

  // Adopt any descriptors already pushed onto window.__byogOSAppDefs before this script loaded
  if (Array.isArray(window.__byogOSAppDefs)) {
    window.__byogOSAppDefs.slice().forEach(function (d) {
      if (d && d.id) { try { register(d); } catch (e) {} }
    });
  }

  OS.registry = Object.freeze({
    register: register,
    unregister: unregister,
    get: get,
    list: list,
    open: open,
    setLauncher: setLauncher,
    defaultForMime: defaultForMime,
    setDefaultForMime: setDefaultForMime,
    chosenFor: chosenFor,
    choose: choose,
    describe: describe,
    watch: watch
  });
})();
