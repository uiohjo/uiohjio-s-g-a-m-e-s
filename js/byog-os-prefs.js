/*
 * Uiohjo OS — Kernel Event Bus & Central Preferences Store (Milestone 3).
 *
 * Exposes window.BYOG_OS_KERNEL (page-only; sandboxed game iframes run in an
 * opaque origin and cannot reach it):
 *   - OS.events: synchronous pub/sub bus (on, off, once, emit, topics)
 *   - OS.prefs: typed schema-validated preferences with explicit
 *     accountSynced (byog-os-prefs:synced) vs deviceLocal (byog-os-prefs:local)
 *     storage partition, automatic migration from legacy keys, and pub/sub.
 *
 * Plain JS, no build step, zero network dependencies.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.prefs && OS.events) return;

  // ===================== Event Bus (OS.events) =====================
  var listeners = Object.create(null);

  function on(topic, fn) {
    if (!topic || typeof fn !== 'function') return function () {};
    if (!listeners[topic]) listeners[topic] = [];
    if (listeners[topic].indexOf(fn) === -1) listeners[topic].push(fn);
    return function () { off(topic, fn); };
  }

  function off(topic, fn) {
    var list = listeners[topic];
    if (!list) return;
    var i = list.indexOf(fn);
    if (i !== -1) list.splice(i, 1);
  }

  function once(topic, fn) {
    if (typeof fn !== 'function') return function () {};
    var unsub = on(topic, function (payload, t) {
      unsub();
      fn(payload, t);
    });
    return unsub;
  }

  function emit(topic, payload) {
    var list = listeners[topic];
    if (list && list.length) {
      list.slice().forEach(function (fn) {
        try { fn(payload, topic); } catch (e) {}
      });
    }
    if (topic !== '*' && listeners['*'] && listeners['*'].length) {
      listeners['*'].slice().forEach(function (fn) {
        try { fn(payload, topic); } catch (e) {}
      });
    }
  }

  function topics() {
    return Object.keys(listeners).filter(function (k) { return listeners[k] && listeners[k].length > 0; });
  }

  OS.events = Object.freeze({
    on: on,
    off: off,
    once: once,
    emit: emit,
    topics: topics
  });

  // ===================== Central Prefs Store (OS.prefs) =====================
  var SYNCED_KEY = 'byog-os-prefs:synced';
  var LOCAL_KEY = 'byog-os-prefs:local';
  var LEGACY_SET_KEY = 'byog-os-settings';
  var LEGACY_FILES_KEY = 'byog-os-files-prefs';

  var SCHEMA = Object.create(null);
  var syncedData = Object.create(null);
  var localData = Object.create(null);
  var watchers = Object.create(null); // key or '*' -> [fn]

  function lsRead(k) {
    try {
      var raw = localStorage.getItem(k);
      if (!raw) return null;
      var o = JSON.parse(raw);
      return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
    } catch (e) { return null; }
  }

  function lsWrite(k, obj) {
    try {
      if (obj == null) localStorage.removeItem(k);
      else localStorage.setItem(k, JSON.stringify(obj));
    } catch (e) {}
  }

  function cloneVal(v) {
    if (v === null || typeof v !== 'object') return v;
    try { return JSON.parse(JSON.stringify(v)); } catch (e) { return v; }
  }

  function define(key, spec) {
    if (!key || typeof key !== 'string') throw new Error('Preference key must be a non-empty string.');
    var s = spec || {};
    var scope = s.scope === 'deviceLocal' ? 'deviceLocal' : 'accountSynced';
    SCHEMA[key] = Object.freeze({
      key: key,
      type: s.type || 'string',
      scope: scope,
      default: cloneVal(s.default),
      values: Array.isArray(s.values) ? Object.freeze(s.values.slice()) : null,
      min: typeof s.min === 'number' ? s.min : null,
      max: typeof s.max === 'number' ? s.max : null,
      validate: typeof s.validate === 'function' ? s.validate : null,
      legacyKey: s.legacyKey || null
    });
  }

  // Built-in core OS preference schema
  define('theme', { type: 'enum', scope: 'accountSynced', default: 'pink', values: ['pink', 'ocean', 'mint', 'sunset', 'violet', 'graphite'], legacyKey: 'theme' });
  define('wall', { type: 'enum', scope: 'accountSynced', default: 'glow', values: ['glow', 'plain', 'dots', 'stripes', 'photo'], legacyKey: 'wall' });
  define('wallPath', { type: 'string', scope: 'accountSynced', default: '', legacyKey: 'wallPath' });
  define('clock24', { type: 'boolean', scope: 'accountSynced', default: false, legacyKey: 'clock24' });
  define('widget', { type: 'boolean', scope: 'accountSynced', default: true, legacyKey: 'widget' });
  define('dnd', { type: 'boolean', scope: 'accountSynced', default: false, legacyKey: 'dnd' });
  define('iconSize', { type: 'enum', scope: 'accountSynced', default: 'm', values: ['s', 'm', 'l'], legacyKey: 'iconSize' });
  define('pinnedApps', { type: 'array', scope: 'accountSynced', default: ['portal', 'music', 'files'] });
  define('mime.defaults', { type: 'object', scope: 'accountSynced', default: {} });
  define('keys.bindings', { type: 'object', scope: 'accountSynced', default: {} });

  // Accessibility preferences (Milestone 3)
  define('a11y.highContrast', { type: 'boolean', scope: 'accountSynced', default: false });
  define('a11y.reducedMotion', { type: 'boolean', scope: 'accountSynced', default: false });
  define('a11y.animationIntensity', { type: 'enum', scope: 'accountSynced', default: 'full', values: ['none', 'subtle', 'full'] });
  define('a11y.pointerMode', { type: 'enum', scope: 'accountSynced', default: 'default', values: ['default', 'large', 'high-vis'] });
  define('a11y.uiScale', { type: 'number', scope: 'deviceLocal', default: 100, min: 85, max: 150 });
  define('a11y.textScale', { type: 'number', scope: 'deviceLocal', default: 100, min: 85, max: 150 });
  define('a11y.largeTargets', { type: 'boolean', scope: 'deviceLocal', default: false });

  // Files & Window device-local preferences (migrated from byog-os-files-prefs)
  define('files.view', { type: 'enum', scope: 'deviceLocal', default: 'grid', values: ['grid', 'list'] });
  define('files.sortBy', { type: 'enum', scope: 'deviceLocal', default: 'name', values: ['name', 'type', 'size', 'mtime'] });
  define('files.sortDir', { type: 'enum', scope: 'deviceLocal', default: 'asc', values: ['asc', 'desc'] });
  define('files.lastCwd', { type: 'string', scope: 'deviceLocal', default: '/' });
  define('wm.bounds', { type: 'object', scope: 'deviceLocal', default: {} });

  function validate(key, value) {
    var spec = SCHEMA[key];
    if (!spec) {
      // Unknown keys default to deviceLocal unless explicitly defined; allow JSON-serializable values.
      if (value === undefined) return { ok: false, error: 'Undefined value for ' + key };
      return { ok: true, value: cloneVal(value) };
    }
    var v = value;
    if (spec.type === 'boolean') {
      if (typeof v !== 'boolean') return { ok: false, error: key + ' must be a boolean.' };
    } else if (spec.type === 'string') {
      if (typeof v !== 'string') return { ok: false, error: key + ' must be a string.' };
    } else if (spec.type === 'number') {
      if (typeof v !== 'number' || !isFinite(v)) return { ok: false, error: key + ' must be a finite number.' };
      if (spec.min !== null && v < spec.min) return { ok: false, error: key + ' must be >= ' + spec.min + '.' };
      if (spec.max !== null && v > spec.max) return { ok: false, error: key + ' must be <= ' + spec.max + '.' };
    } else if (spec.type === 'enum') {
      if (!spec.values || spec.values.indexOf(v) === -1) {
        return { ok: false, error: key + ' must be one of: ' + (spec.values ? spec.values.join(', ') : '') };
      }
    } else if (spec.type === 'array') {
      if (!Array.isArray(v)) return { ok: false, error: key + ' must be an array.' };
    } else if (spec.type === 'object') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { ok: false, error: key + ' must be a plain object.' };
    }
    if (spec.validate && !spec.validate(v)) {
      return { ok: false, error: key + ' failed custom validation.' };
    }
    return { ok: true, value: cloneVal(v) };
  }

  function scopeOf(key) {
    return SCHEMA[key] ? SCHEMA[key].scope : 'deviceLocal';
  }

  function storeFor(key) {
    return scopeOf(key) === 'accountSynced' ? syncedData : localData;
  }

  function persistScope(scope) {
    if (scope === 'accountSynced') {
      lsWrite(SYNCED_KEY, syncedData);
      // Mirror accountSynced keys into legacy byog-os-settings so existing sync/exporters stay compatible.
      // Never write deviceLocal keys into byog-os-settings.
      // syncedData is complete (init merged the old copy in): a leftover key here would undo a reset on reload.
      var clean = {};
      Object.keys(syncedData).forEach(function (k) { if (!SCHEMA[k] || SCHEMA[k].scope === 'accountSynced') clean[k] = syncedData[k]; });
      lsWrite(LEGACY_SET_KEY, clean);
    } else {
      lsWrite(LOCAL_KEY, localData);
      // Mirror Files view/sort keys to legacy byog-os-files-prefs for backward compatibility.
      if (localData['files.view'] !== undefined || localData['files.sortBy'] !== undefined || localData['files.sortDir'] !== undefined) {
        lsWrite(LEGACY_FILES_KEY, {
          view: get('files.view', 'grid'),
          sortBy: get('files.sortBy', 'name'),
          sortDir: get('files.sortDir', 'asc')
        });
      }
    }
  }

  function notifyWatchers(key, value, prev, scope) {
    var list = watchers[key];
    if (list && list.length) {
      list.slice().forEach(function (fn) { try { fn(value, prev, key, scope); } catch (e) {} });
    }
    var any = watchers['*'];
    if (any && any.length) {
      any.slice().forEach(function (fn) { try { fn(value, prev, key, scope); } catch (e) {} });
    }
    emit('prefs:change', { key: key, value: cloneVal(value), prev: cloneVal(prev), scope: scope });
  }

  function get(key, fallback) {
    var st = storeFor(key);
    if (Object.prototype.hasOwnProperty.call(st, key) && st[key] !== undefined) {
      return cloneVal(st[key]);
    }
    if (fallback !== undefined) return fallback;
    if (SCHEMA[key]) return cloneVal(SCHEMA[key].default);
    return undefined;
  }

  function set(key, value) {
    var res = validate(key, value);
    if (!res.ok) return false;
    var scope = scopeOf(key);
    var st = scope === 'accountSynced' ? syncedData : localData;
    var prev = get(key);
    if (JSON.stringify(prev) === JSON.stringify(res.value) && Object.prototype.hasOwnProperty.call(st, key)) {
      return true;
    }
    st[key] = res.value;
    persistScope(scope);
    notifyWatchers(key, res.value, prev, scope);
    return true;
  }

  function reset(key) {
    var scope = scopeOf(key);
    var st = scope === 'accountSynced' ? syncedData : localData;
    var prev = get(key);
    delete st[key];
    persistScope(scope);
    var next = get(key);
    if (JSON.stringify(prev) !== JSON.stringify(next)) {
      notifyWatchers(key, next, prev, scope);
    }
    return next;
  }

  function resetAll(scope) {
    var keys = [];
    if (!scope || scope === 'accountSynced') {
      keys = keys.concat(Object.keys(syncedData));
      syncedData = Object.create(null);
      persistScope('accountSynced');
    }
    if (!scope || scope === 'deviceLocal') {
      keys = keys.concat(Object.keys(localData));
      localData = Object.create(null);
      persistScope('deviceLocal');
    }
    keys.forEach(function (k) {
      notifyWatchers(k, get(k), undefined, scopeOf(k));
    });
  }

  function watch(key, fn) {
    if (typeof key === 'function') { fn = key; key = '*'; }
    if (!key || typeof fn !== 'function') return function () {};
    if (!watchers[key]) watchers[key] = [];
    if (watchers[key].indexOf(fn) === -1) watchers[key].push(fn);
    return function () {
      var list = watchers[key];
      if (!list) return;
      var i = list.indexOf(fn);
      if (i !== -1) list.splice(i, 1);
    };
  }

  function exportSynced() {
    var out = {};
    Object.keys(syncedData).forEach(function (k) {
      // Keys this version does not know came from a newer one: pass them on instead of deleting them for everyone.
      if (!SCHEMA[k] || SCHEMA[k].scope === 'accountSynced') out[k] = cloneVal(syncedData[k]);
    });
    return out;
  }

  function exportLocal() {
    var out = {};
    Object.keys(localData).forEach(function (k) {
      if (scopeOf(k) === 'deviceLocal') out[k] = cloneVal(localData[k]);
    });
    return out;
  }

  function applySynced(obj) {
    var incoming = obj && typeof obj === 'object' && !Array.isArray(obj) ? obj : {};
    var prevMap = exportSynced();
    var nextData = Object.create(null);
    Object.keys(incoming).forEach(function (k) {
      // Strictly ignore deviceLocal keys even if present in a remote payload.
      if (SCHEMA[k] && SCHEMA[k].scope === 'deviceLocal') return;
      var v = validate(k, incoming[k]);
      if (v.ok) nextData[k] = v.value;
    });
    syncedData = nextData;
    persistScope('accountSynced');
    var allKeys = Object.create(null);
    Object.keys(prevMap).forEach(function (k) { allKeys[k] = 1; });
    Object.keys(syncedData).forEach(function (k) { allKeys[k] = 1; });
    Object.keys(allKeys).forEach(function (k) {
      var p = prevMap[k];
      var n = get(k);
      if (JSON.stringify(p) !== JSON.stringify(n)) {
        notifyWatchers(k, n, p, 'accountSynced');
      }
    });
    return exportSynced();
  }

  function schema() {
    var out = {};
    Object.keys(SCHEMA).forEach(function (k) { out[k] = SCHEMA[k]; });
    return Object.freeze(out);
  }

  // Initial load + migration from legacy keys
  function init() {
    var storedSynced = lsRead(SYNCED_KEY);
    var storedLocal = lsRead(LOCAL_KEY);
    var legacySet = lsRead(LEGACY_SET_KEY);
    var legacyFiles = lsRead(LEGACY_FILES_KEY);

    if (legacySet) {
      Object.keys(legacySet).forEach(function (k) {
        if (SCHEMA[k] && SCHEMA[k].scope === 'deviceLocal') return;
        var res = validate(k, legacySet[k]);
        if (res.ok) syncedData[k] = res.value;
      });
    }
    if (storedSynced) {
      Object.keys(storedSynced).forEach(function (k) {
        if (SCHEMA[k] && SCHEMA[k].scope === 'deviceLocal') return;
        var res = validate(k, storedSynced[k]);
        if (res.ok) syncedData[k] = res.value;
      });
    }
    if (legacyFiles) {
      if (legacyFiles.view) { var rv = validate('files.view', legacyFiles.view); if (rv.ok) localData['files.view'] = rv.value; }
      if (legacyFiles.sortBy) { var rb = validate('files.sortBy', legacyFiles.sortBy); if (rb.ok) localData['files.sortBy'] = rb.value; }
      if (legacyFiles.sortDir) { var rd = validate('files.sortDir', legacyFiles.sortDir); if (rd.ok) localData['files.sortDir'] = rd.value; }
    }
    if (storedLocal) {
      Object.keys(storedLocal).forEach(function (k) {
        if (SCHEMA[k] && SCHEMA[k].scope === 'accountSynced') return;
        var res = validate(k, storedLocal[k]);
        if (res.ok) localData[k] = res.value;
      });
    }

    if (!storedSynced && Object.keys(syncedData).length) lsWrite(SYNCED_KEY, syncedData);
    if (!storedLocal && Object.keys(localData).length) lsWrite(LOCAL_KEY, localData);
  }

  init();

  // Cross-tab storage sync
  window.addEventListener('storage', function (e) {
    if (e.key === SYNCED_KEY) {
      applySynced(lsRead(SYNCED_KEY) || {});
    } else if (e.key === LOCAL_KEY) {
      var prev = exportLocal();
      var next = lsRead(LOCAL_KEY) || {};
      localData = Object.create(null);
      Object.keys(next).forEach(function (k) {
        if (SCHEMA[k] && SCHEMA[k].scope === 'accountSynced') return;
        var res = validate(k, next[k]);
        if (res.ok) localData[k] = res.value;
      });
      var keys = Object.create(null);
      Object.keys(prev).forEach(function (k) { keys[k] = 1; });
      Object.keys(localData).forEach(function (k) { keys[k] = 1; });
      Object.keys(keys).forEach(function (k) {
        if (JSON.stringify(prev[k]) !== JSON.stringify(get(k))) {
          notifyWatchers(k, get(k), prev[k], 'deviceLocal');
        }
      });
    }
  });

  OS.prefs = Object.freeze({
    SYNCED_KEY: SYNCED_KEY,
    LOCAL_KEY: LOCAL_KEY,
    define: define,
    validate: validate,
    scopeOf: scopeOf,
    get: get,
    set: set,
    reset: reset,
    resetAll: resetAll,
    watch: watch,
    exportSynced: exportSynced,
    exportLocal: exportLocal,
    applySynced: applySynced,
    schema: schema
  });
})();
