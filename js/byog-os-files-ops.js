/*
 * Uiohjo OS — Files Operations Service v2 (Milestones 2 & 4).
 *
 * Shared, framework-free service used by Files (byog-os-apps.js / byog-os-files-ui.js)
 * and Desktop (byog-os.js):
 *   - Path helpers, transfer validation, atomic Copy/Move execution
 *   - Local session clipboard (Copy/Cut/Paste) with change watchers
 *   - Drag-and-drop controller with duplicate-drop protection
 *   - Per-tab navigation history (Back / Forward / Up / nearest existing ancestor)
 *   - Recursive read-only filename search & Smart Folders / Saved Searches (B12)
 *   - Transactional Undo/Redo Operation History (OS.history)
 *   - Metadata helpers: tags, color labels, descriptions, custom folder icons (B2, B13)
 *   - Hidden-file & extension visibility helpers (B3)
 *   - Bulk rename (preview + atomic apply with Undo) & Duplicate detection (B5)
 *   - Stable-ID Favorites / Pinned Folders & Customizable Toolbar prefs (B1, B11)
 *   - View/sort preferences persisted via OS.prefs (with M2 legacy compatibility)
 *
 * Plain JS, no build step, zero network dependencies.
 */
(function () {
  'use strict';
  if (window.__byogOSFilesOps) return;

  var PREFS_KEY = 'byog-os-files-prefs';
  var VALID_VIEWS = ['grid', 'list', 'tree', 'column', 'gallery'];
  var VIEW_RE = /^(grid|list|tree|column|gallery)$/;
  var SORT_RE = /^(name|type|size|mtime)$/;

  // ======================= M4 Preference Definitions =======================
  var DEFAULT_TOOLBAR_ACTIONS = [
    'newfolder', 'newfile', 'import', 'copy', 'cut', 'paste',
    'rename', 'delete', 'undo', 'redo', 'bulkrename', 'duplicates',
    'properties', 'quicklook', 'preview', 'split', 'newwindow'
  ];

  var ALL_TOOLBAR_ACTIONS = [
    { id: 'newfolder', label: 'New folder' },
    { id: 'newfile', label: 'New file' },
    { id: 'import', label: 'Import' },
    { id: 'copy', label: 'Copy' },
    { id: 'cut', label: 'Cut' },
    { id: 'paste', label: 'Paste' },
    { id: 'rename', label: 'Rename' },
    { id: 'delete', label: 'Delete / Trash' },
    { id: 'undo', label: 'Undo' },
    { id: 'redo', label: 'Redo' },
    { id: 'bulkrename', label: 'Bulk rename' },
    { id: 'duplicates', label: 'Find duplicates' },
    { id: 'properties', label: 'Properties' },
    { id: 'quicklook', label: 'Quick Look' },
    { id: 'preview', label: 'Preview pane' },
    { id: 'split', label: 'Split pane' },
    { id: 'newwindow', label: 'New window' }
  ];

  var DEFAULT_SMART_FOLDERS = [
    { id: 'smart-images', name: 'Images', builtIn: true, query: { kind: 'image' } },
    { id: 'smart-recent', name: 'Modified Recently', builtIn: true, query: { modifiedDays: 7 } },
    { id: 'smart-tagged', name: 'Tagged Items', builtIn: true, query: { hasTag: true } },
    { id: 'smart-text', name: 'Documents & Notes', builtIn: true, query: { kind: 'text' } }
  ];

  (function registerM4Prefs() {
    var OS = window.BYOG_OS_KERNEL;
    if (!OS || !OS.prefs || typeof OS.prefs.define !== 'function') return;
    // Extend files.view enum to include all 5 M4 view modes while preserving M3 schema contract
    OS.prefs.define('files.view', { type: 'enum', scope: 'deviceLocal', default: 'grid', values: VALID_VIEWS });
    // Re-hydrate files.view if a new M4 view mode was saved before this script ran
    try {
      var rawLocal = localStorage.getItem(OS.prefs.LOCAL_KEY);
      if (rawLocal) {
        var parsed = JSON.parse(rawLocal);
        if (parsed && VIEW_RE.test(parsed['files.view']) && OS.prefs.get('files.view') !== parsed['files.view']) {
          OS.prefs.set('files.view', parsed['files.view']);
        }
      }
    } catch (e) {}

    OS.prefs.define('files.showHidden', { type: 'boolean', scope: 'deviceLocal', default: false });
    OS.prefs.define('files.showExtensions', { type: 'boolean', scope: 'deviceLocal', default: true });
    OS.prefs.define('files.previewPane', { type: 'boolean', scope: 'deviceLocal', default: false });
    OS.prefs.define('files.splitPane', { type: 'boolean', scope: 'deviceLocal', default: false });
    OS.prefs.define('files.favorites', { type: 'array', scope: 'accountSynced', default: [] });
    OS.prefs.define('files.sidebarSections', {
      type: 'object',
      scope: 'deviceLocal',
      default: { places: true, favorites: true, recent: true, smart: true }
    });
    OS.prefs.define('files.toolbarActions', {
      type: 'array',
      scope: 'deviceLocal',
      default: DEFAULT_TOOLBAR_ACTIONS.slice()
    });
    OS.prefs.define('files.smartFolders', {
      type: 'array',
      scope: 'accountSynced',
      default: []
    });
  })();

  // ======================= Path Helpers =======================
  function norm(p, cwd) {
    p = String(p == null ? '' : p).trim();
    if (p === '~' || p === '') p = '/';
    else if (p.indexOf('~/') === 0) p = p.slice(1);
    if (p.charAt(0) !== '/') p = (cwd || '/') + '/' + p;
    var out = [];
    p.split('/').forEach(function (part) {
      if (!part || part === '.') return;
      if (part === '..') out.pop(); else out.push(part);
    });
    return '/' + out.join('/');
  }
  function parent(p) { var i = p.lastIndexOf('/'); return i <= 0 ? '/' : p.slice(0, i); }
  function base(p) { return p === '/' ? '/' : p.slice(p.lastIndexOf('/') + 1); }
  function ext(p) { var b = base(p), i = b.lastIndexOf('.'); return i > 0 ? b.slice(i + 1).toLowerCase() : ''; }
  function isTrashPath(p) { return p === '/.trash' || (typeof p === 'string' && p.indexOf('/.trash/') === 0); }

  function dedupePaths(paths) {
    var seen = {}, list = [];
    (paths || []).forEach(function (p) {
      if (!p) return;
      var np = norm(p);
      if (!seen[np]) { seen[np] = 1; list.push(np); }
    });
    list.sort(function (a, b) { return a.split('/').length - b.split('/').length || a.localeCompare(b); });
    var out = [];
    list.forEach(function (p) {
      if (!out.some(function (a) { return a === p || p.indexOf(a + '/') === 0; })) out.push(p);
    });
    return out;
  }

  function isDescendantOrSelf(src, dst) {
    src = norm(src); dst = norm(dst);
    return dst === src || dst.indexOf(src + '/') === 0;
  }

  // ======================= Operation History (OS.history) =======================
  var MAX_HISTORY = 50;
  var undoStack = [];
  var redoStack = [];
  var historyWatchers = [];
  var historyBusy = false;

  function emitHistory() {
    var snap = {
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
      undoLabel: undoStack.length ? undoStack[undoStack.length - 1].label : '',
      redoLabel: redoStack.length ? redoStack[redoStack.length - 1].label : '',
      undoCount: undoStack.length,
      redoCount: redoStack.length
    };
    historyWatchers.slice().forEach(function (fn) { try { fn(snap); } catch (e) {} });
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.events) OS.events.emit('history:change', snap);
  }

  var history = {
    push: function (entry) {
      if (!entry || typeof entry.undo !== 'function' || typeof entry.redo !== 'function') return false;
      var item = {
        id: 'op-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7),
        label: String(entry.label || 'File operation'),
        at: Date.now(),
        undo: entry.undo,
        redo: entry.redo
      };
      undoStack.push(item);
      if (undoStack.length > MAX_HISTORY) undoStack.shift();
      redoStack = [];
      emitHistory();
      return true;
    },
    undo: function () {
      if (historyBusy || !undoStack.length) return Promise.resolve({ ok: false, empty: true });
      var entry = undoStack.pop();
      historyBusy = true;
      emitHistory();
      return Promise.resolve().then(function () {
        return entry.undo();
      }).then(function () {
        redoStack.push(entry);
        historyBusy = false;
        emitHistory();
        var OS = window.BYOG_OS_KERNEL;
        if (OS && OS.a11y) OS.a11y.announce('Undid ' + entry.label);
        return { ok: true, label: entry.label };
      }, function (err) {
        undoStack.push(entry);
        if (err && err.stale) undoStack.pop(); // the files changed since: it would block everything before it
        historyBusy = false;
        emitHistory();
        return { ok: false, label: entry.label, error: err && err.message ? err.message : String(err) };
      });
    },
    redo: function () {
      if (historyBusy || !redoStack.length) return Promise.resolve({ ok: false, empty: true });
      var entry = redoStack.pop();
      historyBusy = true;
      emitHistory();
      return Promise.resolve().then(function () {
        return entry.redo();
      }).then(function () {
        undoStack.push(entry);
        historyBusy = false;
        emitHistory();
        var OS = window.BYOG_OS_KERNEL;
        if (OS && OS.a11y) OS.a11y.announce('Redid ' + entry.label);
        return { ok: true, label: entry.label };
      }, function (err) {
        redoStack.push(entry);
        if (err && err.stale) redoStack.pop();
        historyBusy = false;
        emitHistory();
        return { ok: false, label: entry.label, error: err && err.message ? err.message : String(err) };
      });
    },
    canUndo: function () { return !historyBusy && undoStack.length > 0; },
    canRedo: function () { return !historyBusy && redoStack.length > 0; },
    peekUndo: function () { return undoStack.length ? undoStack[undoStack.length - 1].label : ''; },
    peekRedo: function () { return redoStack.length ? redoStack[redoStack.length - 1].label : ''; },
    list: function () {
      return {
        undo: undoStack.map(function (e) { return { id: e.id, label: e.label, at: e.at }; }),
        redo: redoStack.map(function (e) { return { id: e.id, label: e.label, at: e.at }; })
      };
    },
    clear: function () {
      undoStack = [];
      redoStack = [];
      emitHistory();
    },
    watch: function (fn) {
      if (typeof fn !== 'function') return function () {};
      if (historyWatchers.indexOf(fn) === -1) historyWatchers.push(fn);
      return function () {
        var i = historyWatchers.indexOf(fn);
        if (i !== -1) historyWatchers.splice(i, 1);
      };
    }
  };

  // Expose OS.history on window.BYOG_OS_KERNEL (additive M4 contract)
  (function exposeHistory() {
    var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
    if (!OS.history) OS.history = Object.freeze(history);
  })();

  // ======================= Transfer Validation & Execution =======================
  function validateTransfer(FS, paths, destDir, mode) {
    mode = mode === 'copy' ? 'copy' : 'move';
    var dst = norm(destDir || '/');
    var destNode = FS && FS.get(dst);
    if (!destNode || destNode.type !== 'dir') {
      return { ok: false, error: 'Destination folder does not exist.' };
    }
    if (isTrashPath(dst)) {
      return { ok: false, error: 'Use Delete to move items to Trash.' };
    }
    var list = dedupePaths(paths);
    if (!list.length) return { ok: false, error: 'Nothing selected to ' + mode + '.' };
    for (var i = 0; i < list.length; i++) {
      var src = list[i];
      var n = FS.get(src);
      if (!n) return { ok: false, error: base(src) + ' no longer exists.' };
      if (src === '/') return { ok: false, error: 'The top folder can\u2019t be ' + (mode === 'copy' ? 'copied.' : 'moved.') };
      if (mode === 'move' && src === '/Desktop') return { ok: false, error: 'The Desktop location can\u2019t be moved.' };
      if (isTrashPath(src)) return { ok: false, error: 'Restore items from Trash before moving them.' };
      if (n.type === 'dir' && isDescendantOrSelf(src, dst)) {
        return {
          ok: false,
          error: 'Can\u2019t ' + mode + ' \u201c' + base(src) + '\u201d into itself or one of its subfolders.'
        };
      }
    }
    if (mode === 'move') {
      var allSameParent = list.every(function (src) { return parent(src) === dst; });
      if (allSameParent) return { ok: true, noop: true, sources: list, destDir: dst, mode: mode };
    }
    return { ok: true, noop: false, sources: list, destDir: dst, mode: mode };
  }

  function performTransfer(FS, paths, destDir, opts) {
    opts = opts || {};
    var mode = opts.mode === 'copy' ? 'copy' : 'move';
    var check = validateTransfer(FS, paths, destDir, mode);
    if (!check.ok) return Promise.reject(new Error(check.error));
    if (check.noop) return Promise.resolve({ mode: mode, destDir: check.destDir, transferred: [], noop: true });
    return FS.transfer(check.sources, check.destDir, { mode: mode }).then(function (res) {
      if (opts.recordHistory !== false && res && !res.noop && res.transferred && res.transferred.length) {
        var moved = res.transferred.slice();
        if (mode === 'move') {
          var label = moved.length === 1 ? 'Move ' + base(moved[0].from) : 'Move ' + moved.length + ' items';
          history.push({
            label: label,
            undo: function () {
              var chain = Promise.resolve();
              moved.slice().reverse().forEach(function (t) {
                chain = chain.then(function () {
                  if (FS.exists(t.to) && !FS.exists(t.from)) return FS.move(t.to, t.from);
                });
              });
              return chain;
            },
            redo: function () {
              var chain = Promise.resolve();
              moved.forEach(function (t) {
                chain = chain.then(function () {
                  if (FS.exists(t.from) && !FS.exists(t.to)) return FS.move(t.from, t.to);
                });
              });
              return chain;
            }
          });
        } else {
          var copyLabel = moved.length === 1 ? 'Copy ' + base(moved[0].from) : 'Copy ' + moved.length + ' items';
          var createdPaths = moved.map(function (t) { return t.to; });
          var srcPaths = moved.map(function (t) { return t.from; });
          history.push({
            label: copyLabel,
            undo: function () {
              var existing = createdPaths.filter(function (p) { return FS.exists(p); });
              return existing.length ? FS.removeMany(existing) : Promise.resolve();
            },
            redo: function () {
              return FS.transfer(srcPaths, check.destDir, { mode: 'copy' });
            }
          });
        }
      }
      return res;
    });
  }

  // ======================= Trash & Restore with Undo =======================
  function trashItems(FS, paths, opts) {
    opts = opts || {};
    var list = dedupePaths(paths);
    if (!list.length) return Promise.resolve({ trashed: [] });
    return FS.trash(list).then(function (res) {
      if (opts.recordHistory !== false && res && res.trashed && res.trashed.length) {
        var items = res.trashed.slice();
        var label = items.length === 1 ? 'Move ' + base(items[0].origPath) + ' to Trash' : 'Move ' + items.length + ' items to Trash';
        var currentTrashPaths = items.map(function (it) { return it.trashPath; });
        var currentOrigPaths = items.map(function (it) { return it.origPath; });
        history.push({
          label: label,
          undo: function () {
            var existing = currentTrashPaths.filter(function (p) { return FS.exists(p); });
            if (!existing.length) return Promise.resolve();
            return FS.restore(existing).then(function (r) {
              if (r && r.restored && r.restored.length) {
                currentOrigPaths = r.restored.map(function (x) { return x.restoredPath; });
              }
            });
          },
          redo: function () {
            var existing = currentOrigPaths.filter(function (p) { return FS.exists(p); });
            if (!existing.length) return Promise.resolve();
            return FS.trash(existing).then(function (r) {
              if (r && r.trashed && r.trashed.length) {
                currentTrashPaths = r.trashed.map(function (x) { return x.trashPath; });
              }
            });
          }
        });
      }
      return res;
    });
  }

  function restoreItems(FS, trashPaths, opts) {
    opts = opts || {};
    var list = dedupePaths(trashPaths);
    if (!list.length) return Promise.resolve({ restored: [] });
    return FS.restore(list).then(function (res) {
      if (opts.recordHistory !== false && res && res.restored && res.restored.length) {
        var items = res.restored.slice();
        var label = items.length === 1 ? 'Restore ' + base(items[0].restoredPath) : 'Restore ' + items.length + ' items';
        var currentRestored = items.map(function (it) { return it.restoredPath; });
        var currentTrashed = items.map(function (it) { return it.trashPath; });
        history.push({
          label: label,
          undo: function () {
            var existing = currentRestored.filter(function (p) { return FS.exists(p); });
            if (!existing.length) return Promise.resolve();
            return FS.trash(existing).then(function (r) {
              if (r && r.trashed && r.trashed.length) {
                currentTrashed = r.trashed.map(function (x) { return x.trashPath; });
              }
            });
          },
          redo: function () {
            var existing = currentTrashed.filter(function (p) { return FS.exists(p); });
            if (!existing.length) return Promise.resolve();
            return FS.restore(existing).then(function (r) {
              if (r && r.restored && r.restored.length) {
                currentRestored = r.restored.map(function (x) { return x.restoredPath; });
              }
            });
          }
        });
      }
      return res;
    });
  }

  function renameWithHistory(FS, src, dst, opts) {
    opts = opts || {};
    src = norm(src); dst = norm(dst);
    return FS.move(src, dst).then(function () {
      if (opts.recordHistory !== false && src !== dst) {
        history.push({
          label: 'Rename ' + base(src) + ' to ' + base(dst),
          undo: function () { return FS.exists(dst) && !FS.exists(src) ? FS.move(dst, src) : Promise.resolve(); },
          redo: function () { return FS.exists(src) && !FS.exists(dst) ? FS.move(src, dst) : Promise.resolve(); }
        });
      }
      return dst;
    });
  }

  // ======================= Drafts: many changes, one step, one Undo (M10) =======================
  // Terminal, file scripts and batch jobs change a draft first. changes() says what would happen; commit() does it
  // all at once or not at all, and leaves one entry in the history. Nodes keep their ids when they move.
  // guard: OS.security.guardFS(app), when the draft belongs to a program with folder limits.
  function newId() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'fs-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
  function sameNode(a, b) { return a === b || !!a && !!b && a.id === b.id && a.type === b.type && a.data === b.data && JSON.stringify(a.meta || {}) === JSON.stringify(b.meta || {}); }
  function staleError(p) { var e = new Error('\u201c' + base(p) + '\u201d has changed since, so this was left alone.'); e.stale = true; return e; }

  function draft(FS, guard) {
    var was = Object.create(null), nodes = Object.create(null), log = [];
    FS.all().forEach(function (n) { was[n.path] = nodes[n.path] = n; });
    function look(p) { if (guard) guard.need(p); }
    function change(p) {
      if (guard) guard.need(p, true);
      if (isTrashPath(p)) throw new Error('Use Files to change what is in Trash.');
    }
    function set(p, n) { log.push([p, nodes[p]]); if (n) nodes[p] = n; else delete nodes[p]; }
    function under(p) { var pre = p + '/'; return Object.keys(nodes).filter(function (k) { return k === p || k.indexOf(pre) === 0; }); }
    function spot(p) { // where something new may go
      var name = base(p), up = nodes[parent(p)];
      if (p === '/' || !name || /[\/\\\x00-\x1f]/.test(name) || name.length > 120) throw new Error('That name can\u2019t be used. Avoid slashes and keep it short.');
      if (!up || up.type !== 'dir') throw new Error('No such folder: ' + parent(p));
    }
    function copyOf(n, over) { var m = {}; for (var k in n) m[k] = k === 'meta' ? cloneMetaObj(n.meta) : n[k]; for (var o in over) m[o] = over[o]; if (m.meta && !Object.keys(m.meta).length) delete m.meta; return m; }
    function source(p) {
      if (!nodes[p]) throw new Error(base(p) + ': no such file or folder');
      if (p === '/' || p === '/Desktop') throw new Error((p === '/' ? 'The top folder' : 'The Desktop location') + ' can\u2019t be moved or removed.');
    }
    function put(a, b, keep) {
      if (nodes[b] && nodes[b].type === 'dir') b = norm(base(a), b);
      if (keep) { if (guard) guard.inside(a); if (!nodes[a]) throw new Error(base(a) + ': no such file or folder'); if (a === '/') throw new Error('The top folder can\u2019t be copied.'); if (isTrashPath(a)) throw new Error('Restore it from Trash first.'); }
      else { change(a); source(a); }
      change(b);
      if (a === b) return b;
      if (b.indexOf(a + '/') === 0) throw new Error('A folder can\u2019t go inside itself.');
      if (nodes[b]) throw new Error(base(b) + ' already exists.');
      spot(b);
      var t = Date.now(), list = under(a).map(function (k) { return [k, b + k.slice(a.length), nodes[k]]; });
      if (!keep) list.forEach(function (x) { set(x[0], null); });
      list.forEach(function (x) { set(x[1], copyOf(x[2], keep ? { path: x[1], mtime: t, id: newId() } : { path: x[1], mtime: t })); });
      return b;
    }
    var D = {
      get: function (p) { look(p); return nodes[p] || null; },
      exists: function (p) { return !!D.get(p); },
      list: function (p) {
        look(p);
        var pre = p === '/' ? '/' : p + '/';
        return Object.keys(nodes).filter(function (k) { return k !== p && k !== '/.trash' && k.indexOf(pre) === 0 && k.slice(pre.length).indexOf('/') === -1 && (!guard || guard.sees(k)); })
          .map(function (k) { return nodes[k]; })
          .sort(function (a, b) { return (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || base(a.path).localeCompare(base(b.path), undefined, { numeric: true, sensitivity: 'base' }); });
      },
      walk: function (p, fn) { D.list(p).forEach(function (n) { fn(n); if (n.type === 'dir') D.walk(n.path, fn); }); },
      mkdir: function (p, parents) {
        change(p);
        if (nodes[p]) { if (parents && nodes[p].type === 'dir') return nodes[p]; throw new Error(base(p) + ' already exists.'); }
        if (parents && parent(p) !== '/' && !nodes[parent(p)]) D.mkdir(parent(p), true);
        spot(p);
        var n = { id: newId(), path: p, type: 'dir', mtime: Date.now() }; set(p, n); return n;
      },
      write: function (p, data, mime) {
        change(p);
        var o = nodes[p];
        if (o && o.type === 'dir') throw new Error(base(p) + ' is a folder.');
        spot(p);
        data = String(data == null ? '' : data);
        if (data.length > FS.maxSize) throw new Error('That file is too big (the limit is about 64 MB).');
        var n = { id: o ? o.id : newId(), path: p, type: 'file', mime: mime || o && o.mime || (/^data:/.test(data) ? data.slice(5, data.indexOf(';')) : 'text/plain'), data: data, mtime: Date.now() };
        if (o && o.meta) { n.meta = cloneMetaObj(o.meta); }
        set(p, n); return n;
      },
      move: function (a, b) { return put(a, b, false); },
      copy: function (a, b) { return put(a, b, true); },
      trash: function (p) {
        change(p); source(p);
        var t = Date.now(), slot = '/.trash/' + newId() + '__' + base(p), list = under(p).map(function (k) { return [k, slot + k.slice(p.length), nodes[k]]; });
        if (!nodes['/.trash']) set('/.trash', { id: newId(), path: '/.trash', type: 'dir', mtime: t });
        list.forEach(function (x) { set(x[0], null); });
        list.forEach(function (x) {
          var m = copyOf(x[2], { path: x[1] });
          if (x[0] === p) m.meta = Object.assign(cloneMetaObj(m.meta), { trashedAt: t, origPath: p });
          set(x[1], m);
        });
      },
      tag: function (p, add, remove) {
        change(p); if (!nodes[p]) throw new Error(base(p) + ': no such file or folder');
        var m = cloneMetaObj(nodes[p].meta), gone = normalizeTags(remove).map(function (x) { return x.toLowerCase(); });
        m.tags = normalizeTags((m.tags || []).concat(normalizeTags(add))).filter(function (x) { return gone.indexOf(x.toLowerCase()) === -1; });
        if (!m.tags.length) delete m.tags;
        set(p, copyOf(nodes[p], { meta: m }));
      },
      free: function (p) { // the same name, or the next one that is not taken
        if (!nodes[p]) return p;
        var b = base(p), dot = b.lastIndexOf('.'), stem = dot > 0 ? b.slice(0, dot) : b, x = dot > 0 ? b.slice(dot) : '';
        for (var i = 2; ; i++) { var c = norm(stem + ' (' + i + ')' + x, parent(p)); if (!nodes[c]) return c; }
      },
      mark: function () { return log.length; },
      rollback: function (m) { while (log.length > m) { var x = log.pop(); if (x[1]) nodes[x[0]] = x[1]; else delete nodes[x[0]]; } },
      touched: function () {
        var seen = Object.create(null);
        log.forEach(function (x) { seen[x[0]] = 1; });
        return Object.keys(seen).filter(function (p) { return !sameNode(was[p] || null, nodes[p] || null); });
      },
      // [{ what: 'new' | 'change' | 'move' | 'trash' | 'tags', path, to, dir }]; what is inside a moved or new folder is not listed again
      changes: function () {
        var ids = Object.create(null), out = [], t = D.touched();
        t.forEach(function (p) { if (was[p]) ids[was[p].id] = p; });
        t.forEach(function (p) {
          var n = nodes[p]; if (!n || p === '/.trash') return;
          var from = ids[n.id], up = parent(p), upFrom = nodes[up] && ids[nodes[up].id];
          if (from === undefined) { out.push({ what: 'new', path: p, dir: n.type === 'dir' }); return; }
          if (from !== p) {
            if (upFrom === undefined || upFrom === up || norm(base(p), upFrom) !== from) out.push(isTrashPath(p) ? { what: 'trash', path: from, dir: n.type === 'dir' } : { what: 'move', path: from, to: p, dir: n.type === 'dir' });
            if (was[from].data !== n.data) out.push({ what: 'change', path: p });
          } else out.push({ what: was[p].data !== n.data ? 'change' : 'tags', path: p, dir: n.type === 'dir' });
        });
        return out.sort(function (a, b) { return a.path < b.path ? -1 : a.path > b.path ? 1 : 0; });
      },
      commit: function (label) {
        var list = D.touched(), changes = D.changes(), before = {}, after = {};
        if (!list.length) return Promise.resolve([]);
        list.forEach(function (p) { before[p] = was[p] || null; after[p] = nodes[p] || null; });
        function go(from, to) {
          for (var i = 0; i < list.length; i++) {
            var p = list[i], live = FS.get(p);
            if (!sameNode(live, from[p])) return Promise.reject(staleError(p));
            if (live && live.type === 'dir' && !to[p]) { // something else was put in a folder that would go
              var other = FS.list(p).filter(function (n) { return !(n.path in to); })[0]; if (other) return Promise.reject(staleError(p));
            }
            if (to[p]) { var up = parent(p); if (up !== p && !(up in to ? to[up] : FS.get(up))) return Promise.reject(staleError(p)); }
          }
          return FS.commit(list.filter(function (p) { return to[p]; }).map(function (p) { return to[p]; }), list.filter(function (p) { return !to[p]; }));
        }
        return go(before, after).then(function () {
          history.push({ label: String(label || 'File changes').slice(0, 80), undo: function () { return go(after, before); }, redo: function () { return go(before, after); } });
          return changes;
        });
      }
    };
    return D;
  }

  // ======================= Metadata: Tags, Color Labels, Icons (B2, B13) =======================
  var COLOR_LABELS = [
    { id: '', label: 'None', hex: 'transparent' },
    { id: 'red', label: 'Red', hex: '#ef4444' },
    { id: 'orange', label: 'Orange', hex: '#f97316' },
    { id: 'yellow', label: 'Yellow', hex: '#eab308' },
    { id: 'green', label: 'Green', hex: '#22c55e' },
    { id: 'blue', label: 'Blue', hex: '#3b82f6' },
    { id: 'purple', label: 'Purple', hex: '#a855f7' },
    { id: 'gray', label: 'Gray', hex: '#6b7280' }
  ];

  var FOLDER_ICONS = [
    { id: '', label: 'Default folder', src: 'img/icons/file_folder.svg' },
    { id: 'star', label: 'Star', src: 'img/icons/star.svg' },
    { id: 'game', label: 'Games', src: 'img/icons/video_game.svg' },
    { id: 'music', label: 'Music', src: 'img/icons/headphone.svg' },
    { id: 'picture', label: 'Pictures', src: 'img/icons/framed_picture.svg' },
    { id: 'memo', label: 'Notes', src: 'img/icons/memo.svg' },
    { id: 'terminal', label: 'Code', src: 'img/icons/terminal.svg' },
    { id: 'palette', label: 'Design', src: 'img/icons/artist_palette.svg' },
    { id: 'disk', label: 'Archive', src: 'img/icons/computer_disk.svg' },
    { id: 'inbox', label: 'Inbox', src: 'img/icons/inbox_tray.svg' }
  ];

  function colorHex(id) {
    for (var i = 0; i < COLOR_LABELS.length; i++) {
      if (COLOR_LABELS[i].id === id) return COLOR_LABELS[i].hex;
    }
    return '';
  }

  function folderIconSrc(id) {
    if (!id) return '';
    for (var i = 0; i < FOLDER_ICONS.length; i++) {
      if (FOLDER_ICONS[i].id === id) return FOLDER_ICONS[i].src;
    }
    return '';
  }

  function normalizeTags(tags) {
    if (typeof tags === 'string') tags = tags.split(',');
    if (!Array.isArray(tags)) return [];
    var seen = {}, out = [];
    tags.forEach(function (t) {
      var s = String(t == null ? '' : t).trim().replace(/\s+/g, ' ');
      if (!s) return;
      var k = s.toLowerCase();
      if (!seen[k]) { seen[k] = 1; out.push(s.slice(0, 32)); }
    });
    return out;
  }

  function getMeta(node) {
    return (node && node.meta && typeof node.meta === 'object') ? node.meta : {};
  }

  function cloneMetaObj(m) {
    if (!m || typeof m !== 'object') return {};
    var o = {};
    if (Array.isArray(m.tags) && m.tags.length) o.tags = m.tags.slice();
    if (m.color) o.color = m.color;
    if (m.description) o.description = m.description;
    if (m.icon) o.icon = m.icon;
    if (m.hidden) o.hidden = true;
    if (m.trashedAt) o.trashedAt = m.trashedAt;
    if (m.origPath) o.origPath = m.origPath;
    return o;
  }

  // Batch metadata edit with transactional Undo/Redo (B2, B13)
  function applyMetaEdit(FS, paths, changes, opts) {
    opts = opts || {};
    var list = dedupePaths(paths).filter(function (p) { return !!FS.get(p); });
    if (!list.length) return Promise.resolve([]);
    var before = [];
    var updates = [];
    list.forEach(function (p) {
      var n = FS.get(p);
      var prev = cloneMetaObj(n.meta);
      before.push({ path: p, id: n.id, meta: prev });
      var next = cloneMetaObj(n.meta);
      if (changes.tags !== undefined) {
        next.tags = normalizeTags(changes.tags);
        if (!next.tags.length) delete next.tags;
      }
      if (changes.addTags && changes.addTags.length) {
        next.tags = normalizeTags((next.tags || []).concat(changes.addTags));
      }
      if (changes.removeTags && changes.removeTags.length) {
        var rem = {};
        normalizeTags(changes.removeTags).forEach(function (t) { rem[t.toLowerCase()] = 1; });
        next.tags = (next.tags || []).filter(function (t) { return !rem[t.toLowerCase()]; });
        if (!next.tags.length) delete next.tags;
      }
      if (changes.color !== undefined) {
        if (changes.color) next.color = String(changes.color);
        else delete next.color;
      }
      if (changes.description !== undefined) {
        var d = String(changes.description || '').trim();
        if (d) next.description = d.slice(0, 1000);
        else delete next.description;
      }
      if (changes.icon !== undefined && n.type === 'dir') {
        if (changes.icon) next.icon = String(changes.icon);
        else delete next.icon;
      }
      if (changes.hidden !== undefined) {
        if (changes.hidden) next.hidden = true;
        else delete next.hidden;
      }
      updates.push({ path: p, id: n.id, meta: next });
    });

    function applySnapshot(snaps) {
      var payload = [];
      snaps.forEach(function (s) {
        var node = FS.get(s.path) || (FS.getById && FS.getById(s.id));
        if (node) payload.push({ path: node.path, patch: s.meta, replace: true });
      });
      return payload.length ? FS.setMetaMany(payload) : Promise.resolve();
    }

    return applySnapshot(updates).then(function () {
      if (opts.recordHistory !== false) {
        var label = opts.label || (list.length === 1 ? 'Edit metadata for ' + base(list[0]) : 'Edit metadata for ' + list.length + ' items');
        history.push({
          label: label,
          undo: function () { return applySnapshot(before); },
          redo: function () { return applySnapshot(updates); }
        });
      }
      return updates;
    });
  }

  // ======================= Hidden & Extension Helpers (B3) =======================
  function isHidden(node) {
    if (!node || !node.path) return false;
    var b = base(node.path);
    if (b.charAt(0) === '.') return true;
    return !!(node.meta && node.meta.hidden);
  }

  function displayName(node, showExtensions) {
    if (!node || !node.path) return '';
    var b = base(node.path);
    if (node.meta && node.meta.origPath && isTrashPath(node.path)) {
      b = base(node.meta.origPath);
    }
    if (showExtensions !== false || node.type === 'dir') return b;
    var dot = b.lastIndexOf('.');
    return dot > 0 ? b.slice(0, dot) : b;
  }

  function filterVisible(nodes, showHidden) {
    if (showHidden) return (nodes || []).slice();
    return (nodes || []).filter(function (n) { return !isHidden(n); });
  }

  // ======================= Bulk Rename (B5) =======================
  var BAD_NAME = /[\/\\\x00-\x1f]/;
  var REGEX_META = /[.*+?^$()|[\]\\{}]/g;

  function toTitleCase(s) {
    return s.replace(/\w\S*/g, function (w) { return w.charAt(0).toUpperCase() + w.slice(1).toLowerCase(); });
  }

  function padNum(n, width) {
    var s = String(n);
    while (s.length < width) s = '0' + s;
    return s;
  }

  function previewBulkRename(FS, paths, spec) {
    spec = spec || {};
    var mode = spec.mode || 'replace';
    var startNum = Number(spec.start); if (!isFinite(startNum)) startNum = 1;
    var step = Number(spec.step); if (!isFinite(step) || step === 0) step = 1;
    var dateStr = new Date().toISOString().slice(0, 10);

    var validPaths = (paths || []).map(function (p) { return norm(p); }).filter(function (p) { return !!FS.get(p); });
    var sourceSet = {};
    validPaths.forEach(function (p) { sourceSet[p] = 1; });

    var rawPlan = validPaths.map(function (p, idx) {
      var n = FS.get(p);
      var dir = parent(p);
      var oldName = base(p);
      var dot = n.type === 'dir' ? -1 : oldName.lastIndexOf('.');
      var stem = dot > 0 ? oldName.slice(0, dot) : oldName;
      var x = dot > 0 ? oldName.slice(dot) : '';
      var xNoDot = x ? x.slice(1) : '';
      var newName = oldName;
      var err = '';

      if (mode === 'replace') {
        var find = String(spec.find || '');
        var rep = String(spec.replace == null ? '' : spec.replace);
        if (find) {
          try {
            if (spec.regex) {
              var re = new RegExp(find, spec.caseSensitive ? 'g' : 'gi');
              newName = oldName.replace(re, rep);
            } else if (spec.caseSensitive) {
              newName = oldName.split(find).join(rep);
            } else {
              var esc = find.replace(REGEX_META, '\\$&');
              newName = oldName.replace(new RegExp(esc, 'gi'), rep);
            }
          } catch (e) {
            err = 'Invalid pattern: ' + e.message;
          }
        }
      } else if (mode === 'pattern') {
        var tmpl = String(spec.pattern || '{name}_{nn}{ext}');
        var num = startNum + idx * step;
        newName = tmpl
          .replace(/\{name\}/g, stem)
          .replace(/\{ext\}/g, x)
          .replace(/\{extnodot\}/g, xNoDot)
          .replace(/\{nnn\}/g, padNum(num, 3))
          .replace(/\{nn\}/g, padNum(num, 2))
          .replace(/\{n\}/g, String(num))
          .replace(/\{date\}/g, dateStr)
          .replace(/\{parent\}/g, dir === '/' ? 'Home' : base(dir));
      } else if (mode === 'affix') {
        var pre = String(spec.prefix || '');
        var suf = String(spec.suffix || '');
        newName = pre + stem + suf + x;
      } else if (mode === 'case') {
        var kindCase = spec.caseMode || 'lower';
        var ns = kindCase === 'upper' ? stem.toUpperCase()
          : kindCase === 'title' ? toTitleCase(stem)
          : stem.toLowerCase();
        newName = ns + (kindCase === 'upper' ? x.toUpperCase() : x.toLowerCase());
      }

      newName = newName.trim();
      if (!err && (!newName || newName === '.' || newName === '..' || BAD_NAME.test(newName) || newName.length > 120)) {
        err = 'Invalid filename';
      }
      var to = err ? p : norm(newName, dir);
      return {
        from: p,
        to: to,
        oldName: oldName,
        newName: newName,
        unchanged: !err && to === p,
        conflict: false,
        error: err
      };
    });

    // Collision detection: target duplicates within batch OR collides with existing non-source node
    var targetCounts = {};
    rawPlan.forEach(function (item) {
      if (item.error) return;
      targetCounts[item.to] = (targetCounts[item.to] || 0) + 1;
    });
    rawPlan.forEach(function (item) {
      if (item.error || item.unchanged) return;
      if (targetCounts[item.to] > 1) {
        item.conflict = true;
        item.error = 'Duplicate target name in batch';
      } else if (FS.exists(item.to) && !sourceSet[item.to]) {
        item.conflict = true;
        item.error = 'Target already exists';
      }
    });

    return rawPlan;
  }

  function executeBulkRename(FS, plan, opts) {
    opts = opts || {};
    var active = (plan || []).filter(function (it) { return !it.unchanged && !it.error && !it.conflict; });
    if (!active.length) return Promise.resolve({ renamed: [] });
    if ((plan || []).some(function (it) { return it.conflict || it.error; }) && !opts.skipConflicts) {
      return Promise.reject(new Error('Resolve rename conflicts before applying.'));
    }

    function runMoves(pairs) {
      // Two-phase rename via unique temporary paths to safely support swap cycles (a->b, b->a)
      var temps = pairs.map(function (pair, i) {
        var dir = parent(pair.from);
        var tmp = norm('.__byog_ren_' + Date.now().toString(36) + '_' + i + '_' + Math.random().toString(36).slice(2, 6), dir);
        return { from: pair.from, tmp: tmp, to: pair.to };
      });
      var chain = Promise.resolve();
      temps.forEach(function (t) {
        chain = chain.then(function () { return FS.move(t.from, t.tmp); });
      });
      temps.forEach(function (t) {
        chain = chain.then(function () { return FS.move(t.tmp, t.to); });
      });
      return chain;
    }

    var forward = active.map(function (it) { return { from: it.from, to: it.to }; });
    var backward = active.slice().reverse().map(function (it) { return { from: it.to, to: it.from }; });

    return runMoves(forward).then(function () {
      if (opts.recordHistory !== false) {
        history.push({
          label: 'Bulk rename ' + forward.length + (forward.length === 1 ? ' item' : ' items'),
          undo: function () { return runMoves(backward); },
          redo: function () { return runMoves(forward); }
        });
      }
      return { renamed: forward };
    });
  }

  // ======================= Duplicate Detection (B5) =======================
  // Fast deterministic 64-bit FNV-1a (two 32-bit lanes) — synchronous, 100% offline, works on file://
  function hashContent(str) {
    var s = String(str == null ? '' : str);
    var h1 = 0x811c9dc5 >>> 0;
    var h2 = 0x811c9dc5 >>> 0;
    for (var i = 0; i < s.length; i++) {
      var c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 0x01000193) >>> 0;
      h2 ^= (c + i) & 0xffff;
      h2 = Math.imul(h2, 0x01000193) >>> 0;
    }
    return ('00000000' + h1.toString(16)).slice(-8) + ('00000000' + h2.toString(16)).slice(-8);
  }

  function findDuplicates(FS, rootDir) {
    var root = norm(rootDir || '/');
    var pre = root === '/' ? '/' : root + '/';
    var buckets = Object.create(null);
    FS.all().forEach(function (n) {
      if (!n || n.type !== 'file' || isTrashPath(n.path)) return;
      if (root !== '/' && n.path.indexOf(pre) !== 0) return;
      var data = n.data || '';
      var size = data.length;
      var h = size + ':' + hashContent((n.mime || '') + '\0' + data);
      if (!buckets[h]) buckets[h] = { hash: h.split(':')[1], size: size, nodes: [] };
      buckets[h].nodes.push(n);
    });
    var groups = [];
    Object.keys(buckets).forEach(function (k) {
      var g = buckets[k];
      if (g.nodes.length > 1) {
        g.nodes.sort(function (a, b) { return (a.mtime || 0) - (b.mtime || 0) || a.path.localeCompare(b.path); });
        g.wastedBytes = g.size * (g.nodes.length - 1);
        groups.push(g);
      }
    });
    groups.sort(function (a, b) { return b.wastedBytes - a.wastedBytes || b.nodes.length - a.nodes.length; });
    return groups;
  }

  // ======================= Favorites / Pinned Folders (B1) =======================
  function getFavorites() {
    var OS = window.BYOG_OS_KERNEL;
    var list = (OS && OS.prefs) ? OS.prefs.get('files.favorites', []) : [];
    return Array.isArray(list) ? list.slice() : [];
  }

  function saveFavorites(list) {
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.prefs) OS.prefs.set('files.favorites', list);
  }

  function isFavorite(nodeId) {
    if (!nodeId) return false;
    return getFavorites().some(function (f) { return f && f.id === nodeId; });
  }

  function pinFolder(FS, path) {
    var n = FS && FS.get(norm(path));
    if (!n || n.type !== 'dir' || !n.id || isTrashPath(n.path)) return false;
    var list = getFavorites();
    if (list.some(function (f) { return f && f.id === n.id; })) return true;
    list.push({ id: n.id });
    saveFavorites(list);
    return true;
  }

  function unpinFolder(nodeId) {
    if (!nodeId) return false;
    var list = getFavorites().filter(function (f) { return f && f.id !== nodeId; });
    saveFavorites(list);
    return true;
  }

  function toggleFavorite(FS, path) {
    var n = FS && FS.get(norm(path));
    if (!n || n.type !== 'dir' || !n.id) return false;
    if (isFavorite(n.id)) { unpinFolder(n.id); return false; }
    pinFolder(FS, n.path);
    return true;
  }

  function resolveFavorites(FS) {
    var out = [];
    getFavorites().forEach(function (fav) {
      if (!fav || !fav.id || !FS || typeof FS.getById !== 'function') return;
      var node = FS.getById(fav.id);
      if (node && node.type === 'dir' && !isTrashPath(node.path)) {
        out.push({ id: node.id, path: node.path, name: fav.label || (node.path === '/' ? 'Home' : base(node.path)), node: node });
      }
    });
    return out;
  }

  // ======================= Smart Folders / Saved Searches (B12) =======================
  function getSmartFolders() {
    var OS = window.BYOG_OS_KERNEL;
    var custom = (OS && OS.prefs) ? OS.prefs.get('files.smartFolders', []) : [];
    if (!Array.isArray(custom)) custom = [];
    return DEFAULT_SMART_FOLDERS.concat(custom);
  }

  function saveSmartFolder(def) {
    if (!def || !def.name) return null;
    var OS = window.BYOG_OS_KERNEL;
    var custom = (OS && OS.prefs) ? OS.prefs.get('files.smartFolders', []) : [];
    if (!Array.isArray(custom)) custom = [];
    var id = def.id || ('smart-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 6));
    var item = {
      id: id,
      name: String(def.name).trim().slice(0, 60),
      builtIn: false,
      query: def.query || {}
    };
    var idx = -1;
    for (var i = 0; i < custom.length; i++) {
      if (custom[i] && custom[i].id === id) { idx = i; break; }
    }
    if (idx === -1) custom.push(item); else custom[idx] = item;
    if (OS && OS.prefs) OS.prefs.set('files.smartFolders', custom);
    return item;
  }

  function deleteSmartFolder(id) {
    var OS = window.BYOG_OS_KERNEL;
    if (!OS || !OS.prefs) return false;
    var custom = OS.prefs.get('files.smartFolders', []);
    if (!Array.isArray(custom)) return false;
    var next = custom.filter(function (s) { return s && s.id !== id; });
    OS.prefs.set('files.smartFolders', next);
    return next.length !== custom.length;
  }

  function evaluateSmartFolder(FS, query, opts) {
    query = query || {};
    opts = opts || {};
    var showHidden = !!opts.showHidden;
    var nameQ = query.name ? String(query.name).trim().toLowerCase() : '';
    var exts = query.ext ? String(query.ext).toLowerCase().split(/[,\s]+/).map(function (e) { return e.replace(/^\./, ''); }).filter(Boolean) : [];
    var tagQ = query.tag ? String(query.tag).trim().toLowerCase() : '';
    var colorQ = query.color ? String(query.color).trim().toLowerCase() : '';
    var kindQ = query.kind ? String(query.kind).trim().toLowerCase() : '';
    var minSize = query.minSize != null && query.minSize !== '' ? Number(query.minSize) : null;
    var maxSize = query.maxSize != null && query.maxSize !== '' ? Number(query.maxSize) : null;
    var modDays = query.modifiedDays != null && query.modifiedDays !== '' ? Number(query.modifiedDays) : null;
    var cutoff = modDays != null && isFinite(modDays) ? (Date.now() - modDays * 86400000) : null;
    var root = query.root ? norm(query.root) : '/';
    var rootPre = root === '/' ? '/' : root + '/';

    var hits = [];
    FS.all().forEach(function (n) {
      if (!n || !n.path || n.path === '/' || isTrashPath(n.path)) return;
      if (!showHidden && isHidden(n)) return;
      if (root !== '/' && n.path.indexOf(rootPre) !== 0) return;
      var m = getMeta(n);
      if (nameQ) {
        var hay = base(n.path).toLowerCase() + ' ' + String(m.description || '').toLowerCase();
        if (hay.indexOf(nameQ) === -1) return;
      }
      if (exts.length) {
        if (n.type === 'dir' || exts.indexOf(ext(n.path)) === -1) return;
      }
      if (query.hasTag) {
        if (!Array.isArray(m.tags) || !m.tags.length) return;
      }
      if (tagQ) {
        var tags = Array.isArray(m.tags) ? m.tags : [];
        if (!tags.some(function (t) { return t.toLowerCase().indexOf(tagQ) !== -1; })) return;
      }
      if (colorQ && String(m.color || '').toLowerCase() !== colorQ) return;
      if (kindQ) {
        var k = FS.kind ? FS.kind(n) : (n.type === 'dir' ? 'dir' : 'other');
        if (k !== kindQ) return;
      }
      var sz = n.type === 'dir' ? 0 : (n.data ? n.data.length : 0);
      if (minSize != null && isFinite(minSize) && (n.type === 'dir' || sz < minSize)) return;
      if (maxSize != null && isFinite(maxSize) && (n.type === 'dir' || sz > maxSize)) return;
      if (cutoff != null && (!n.mtime || n.mtime < cutoff)) return;
      hits.push({ node: n, dir: parent(n.path) });
    });
    hits.sort(function (a, b) {
      return (a.node.type === b.node.type ? 0 : a.node.type === 'dir' ? -1 : 1) ||
        base(a.node.path).localeCompare(base(b.node.path), undefined, { numeric: true, sensitivity: 'base' });
    });
    return hits;
  }

  // ======================= Toolbar Customization (B11) =======================
  function getToolbarActions() {
    var OS = window.BYOG_OS_KERNEL;
    var list = (OS && OS.prefs) ? OS.prefs.get('files.toolbarActions', DEFAULT_TOOLBAR_ACTIONS) : DEFAULT_TOOLBAR_ACTIONS;
    return Array.isArray(list) && list.length ? list.slice() : DEFAULT_TOOLBAR_ACTIONS.slice();
  }

  function setToolbarActions(list) {
    var OS = window.BYOG_OS_KERNEL;
    var valid = {};
    ALL_TOOLBAR_ACTIONS.forEach(function (a) { valid[a.id] = 1; });
    var clean = (Array.isArray(list) ? list : []).filter(function (id) { return !!valid[id]; });
    if (OS && OS.prefs) OS.prefs.set('files.toolbarActions', clean);
    return clean;
  }

  // ======================= Session Clipboard =======================
  var clipState = { mode: null, paths: [] };
  var clipWatchers = [];
  function emitClip() {
    clipWatchers.forEach(function (f) { try { f(clipboard.get()); } catch (e) {} });
  }
  var clipboard = {
    set: function (mode, paths) {
      var list = dedupePaths(paths);
      if (!list.length || (mode !== 'copy' && mode !== 'cut')) {
        clipState = { mode: null, paths: [] };
      } else {
        clipState = { mode: mode, paths: list };
      }
      emitClip();
      return clipboard.get();
    },
    clear: function () {
      if (!clipState.mode && !clipState.paths.length) return;
      clipState = { mode: null, paths: [] };
      emitClip();
    },
    get: function () {
      return { mode: clipState.mode, paths: clipState.paths.slice() };
    },
    hasItems: function () {
      return !!(clipState.mode && clipState.paths.length);
    },
    isCut: function (p) {
      if (clipState.mode !== 'cut' || !p) return false;
      var np = norm(p);
      return clipState.paths.indexOf(np) >= 0;
    },
    reconcile: function (FS) {
      if (!FS || !clipState.paths.length) return;
      var alive = clipState.paths.filter(function (p) { return FS.exists(p); });
      if (alive.length !== clipState.paths.length) {
        clipState = alive.length ? { mode: clipState.mode, paths: alive } : { mode: null, paths: [] };
        emitClip();
      }
    },
    summary: function () {
      if (!clipState.mode || !clipState.paths.length) return '';
      var verb = clipState.mode === 'cut' ? 'Cut' : 'Copied';
      var n = clipState.paths.length;
      return verb + ': ' + (n === 1 ? base(clipState.paths[0]) : n + ' items');
    },
    watch: function (fn) {
      if (typeof fn === 'function') clipWatchers.push(fn);
      return function () {
        var i = clipWatchers.indexOf(fn);
        if (i >= 0) clipWatchers.splice(i, 1);
      };
    }
  };

  // ======================= Drag-and-Drop Controller =======================
  var activeDrag = null;
  var dropInFlight = false;
  var lastDropSig = '';
  var lastDropTime = 0;

  function parseEventPaths(e) {
    if (activeDrag && activeDrag.paths && activeDrag.paths.length) return activeDrag.paths.slice();
    try {
      var raw = e.dataTransfer && e.dataTransfer.getData('application/x-byog-vfs-paths');
      if (raw) {
        var arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length) return dedupePaths(arr);
      }
    } catch (err) {}
    return [];
  }

  var dnd = {
    get: function () { return activeDrag; },
    clear: function () { activeDrag = null; },
    modeFromEvent: function (e) { return (e && (e.altKey || e.ctrlKey)) ? 'copy' : 'move'; },
    executeDrop: function (FS, paths, destDir, mode, onSuccess, onError) {
      var list = dedupePaths(paths);
      if (!list.length || !FS || !destDir) return Promise.resolve({ noop: true });
      var m = mode === 'copy' ? 'copy' : 'move';
      var sig = m + '|' + norm(destDir) + '|' + list.join(',');
      var nowMs = Date.now();
      if (dropInFlight || (sig === lastDropSig && (nowMs - lastDropTime) < 350)) return Promise.resolve({ noop: true });
      var v = validateTransfer(FS, list, destDir, m);
      if (!v.ok) {
        var err = new Error(v.error);
        if (onError) onError(err);
        return Promise.reject(err);
      }
      if (v.noop) return Promise.resolve({ noop: true });
      dropInFlight = true;
      lastDropSig = sig;
      lastDropTime = nowMs;
      return performTransfer(FS, list, destDir, { mode: m }).then(function (res) {
        dropInFlight = false;
        dnd.end();
        if (m === 'move' && clipboard.hasItems()) clipboard.reconcile(FS);
        if (onSuccess) onSuccess(res);
        return res;
      }, function (err2) {
        dropInFlight = false;
        dnd.end();
        if (onError) onError(err2);
        return Promise.reject(err2);
      });
    },
    start: function (e, paths, sourceKind) {
      var list = dedupePaths(paths);
      if (!list.length) return false;
      activeDrag = { paths: list, sourceKind: sourceKind || 'files', startedAt: Date.now() };
      if (e && e.dataTransfer) {
        e.dataTransfer.effectAllowed = 'copyMove';
        try {
          e.dataTransfer.setData('application/x-byog-vfs-paths', JSON.stringify(list));
          e.dataTransfer.setData('text/plain', list.join('\n'));
        } catch (err) {}
      }
      return true;
    },
    end: function () {
      activeDrag = null;
      document.querySelectorAll('.is-drop-valid, .is-drop-invalid, .is-drop-copy').forEach(function (el) {
        el.classList.remove('is-drop-valid', 'is-drop-invalid', 'is-drop-copy');
      });
    },
    getActive: function () {
      return activeDrag ? { paths: activeDrag.paths.slice(), sourceKind: activeDrag.sourceKind } : null;
    },
    bindDropTarget: function (el, destDirOrFn, opts) {
      if (!el) return;
      opts = opts || {};
      function getFS() { return opts.getFS ? opts.getFS() : window.__byogOSFS; }
      function getDest() { return typeof destDirOrFn === 'function' ? destDirOrFn() : destDirOrFn; }
      function clearCls() { el.classList.remove('is-drop-valid', 'is-drop-invalid', 'is-drop-copy'); }

      el.addEventListener('dragover', function (e) {
        var paths = parseEventPaths(e);
        if (!paths.length) return;
        if (opts.guard && !opts.guard(e, paths)) { clearCls(); return; }
        var FS = getFS();
        var dest = getDest();
        if (!FS || !dest) { clearCls(); return; }
        var mode = (e.altKey || e.ctrlKey) ? 'copy' : 'move';
        var v = validateTransfer(FS, paths, dest, mode);
        e.preventDefault();
        e.stopPropagation();
        clearCls();
        if (!v.ok) {
          el.classList.add('is-drop-invalid');
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
        } else if (v.noop) {
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'none';
        } else {
          el.classList.add(mode === 'copy' ? 'is-drop-copy' : 'is-drop-valid');
          if (e.dataTransfer) e.dataTransfer.dropEffect = mode;
        }
      });

      el.addEventListener('dragleave', function (e) {
        if (!e.relatedTarget || !el.contains(e.relatedTarget)) clearCls();
      });

      el.addEventListener('drop', function (e) {
        var paths = parseEventPaths(e);
        clearCls();
        if (!paths.length) return;
        if (opts.guard && !opts.guard(e, paths)) return;
        var FS = getFS();
        var dest = getDest();
        if (!FS || !dest) return;
        e.preventDefault();
        e.stopPropagation();
        var mode = (e.altKey || e.ctrlKey) ? 'copy' : 'move';
        var sig = mode + '|' + norm(dest) + '|' + paths.join(',');
        var nowMs = Date.now();
        if (dropInFlight || (sig === lastDropSig && (nowMs - lastDropTime) < 350)) return;
        var v = validateTransfer(FS, paths, dest, mode);
        if (!v.ok) {
          if (opts.onError) opts.onError(new Error(v.error));
          dnd.end();
          return;
        }
        if (v.noop) { dnd.end(); return; }
        dropInFlight = true;
        lastDropSig = sig;
        lastDropTime = nowMs;
        performTransfer(FS, paths, dest, { mode: mode }).then(function (res) {
          dropInFlight = false;
          dnd.end();
          if (mode === 'move' && clipboard.hasItems()) clipboard.reconcile(FS);
          if (opts.onDone) opts.onDone(res);
        }, function (err) {
          dropInFlight = false;
          dnd.end();
          if (opts.onError) opts.onError(err);
        });
      });
    }
  };

  // ======================= Navigation History =======================
  function nearestExistingDir(FS, p) {
    if (!FS) return '/';
    var cur = norm(p || '/');
    while (cur !== '/') {
      var n = FS.get(cur);
      if (n && n.type === 'dir') return cur;
      cur = parent(cur);
    }
    return '/';
  }

  function createHistory(initialPath) {
    var stack = [norm(initialPath || '/')];
    var idx = 0;

    function prune(FS) {
      if (!FS) return stack[idx] || '/';
      var cur = stack[idx] || '/';
      var clean = [];
      var newIdx = 0;
      for (var i = 0; i < stack.length; i++) {
        var p = stack[i];
        var n = FS.get(p);
        if (n && n.type === 'dir') {
          if (!clean.length || clean[clean.length - 1] !== p) {
            if (i <= idx) newIdx = clean.length;
            clean.push(p);
          }
        }
      }
      if (!clean.length) {
        clean = [nearestExistingDir(FS, cur)];
        newIdx = 0;
      } else if (!FS.get(cur) || FS.get(cur).type !== 'dir') {
        var fallback = nearestExistingDir(FS, cur);
        if (clean[newIdx] !== fallback) {
          clean.splice(newIdx + 1, 0, fallback);
          newIdx = newIdx + 1;
        }
      }
      stack = clean;
      idx = Math.max(0, Math.min(newIdx, stack.length - 1));
      return stack[idx];
    }

    return {
      current: function () { return stack[idx] || '/'; },
      push: function (p) {
        var np = norm(p || '/');
        if (stack[idx] === np) return np;
        stack = stack.slice(0, idx + 1);
        stack.push(np);
        idx = stack.length - 1;
        return np;
      },
      canBack: function (FS) {
        if (FS) prune(FS);
        return idx > 0;
      },
      canForward: function (FS) {
        if (FS) prune(FS);
        return idx < stack.length - 1;
      },
      back: function (FS) {
        if (FS) prune(FS);
        if (idx <= 0) return null;
        idx--;
        return stack[idx];
      },
      forward: function (FS) {
        if (FS) prune(FS);
        if (idx >= stack.length - 1) return null;
        idx++;
        return stack[idx];
      },
      reconcile: prune,
      snapshot: function () { return { stack: stack.slice(), index: idx }; }
    };
  }

  // ======================= Recursive Read-Only Search =======================
  function search(FS, rootDir, query, opts) {
    if (!FS) return [];
    opts = opts || {};
    var q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    var root = norm(rootDir || '/');
    var pre = root === '/' ? '/' : root + '/';
    var all = FS.all();
    var hits = [];
    for (var i = 0; i < all.length; i++) {
      var n = all[i];
      if (!n || !n.path || n.path === '/' || n.path === root || isTrashPath(n.path)) continue;
      if (!opts.showHidden && isHidden(n)) continue;
      if (root !== '/' && n.path.indexOf(pre) !== 0) continue;
      var m = getMeta(n);
      var tagHit = Array.isArray(m.tags) && m.tags.some(function (t) { return t.toLowerCase().indexOf(q) !== -1; });
      if (base(n.path).toLowerCase().indexOf(q) !== -1 || tagHit) {
        hits.push({ node: n, dir: parent(n.path) });
      }
    }
    hits.sort(function (a, b) {
      return (a.node.type === b.node.type ? 0 : a.node.type === 'dir' ? -1 : 1) ||
        base(a.node.path).localeCompare(base(b.node.path), undefined, { numeric: true, sensitivity: 'base' });
    });
    return hits;
  }

  // ======================= Formatting & Sorting =======================
  function itemTypeLabel(n, FS) {
    if (!n) return '';
    if (n.type === 'dir') return 'Folder';
    var e = ext(n.path);
    var k = FS && FS.kind ? FS.kind(n) : '';
    if (k === 'image') return (e ? e.toUpperCase() + ' ' : '') + 'Image';
    if (k === 'game') return 'HTML / Game';
    if (k === 'text') return (e ? e.toUpperCase() + ' ' : '') + 'Document';
    return e ? e.toUpperCase() + ' File' : 'File';
  }

  function formatSize(n) {
    if (!n || n.type === 'dir') return '\u2014';
    var b = n.data ? n.data.length : 0;
    return formatBytes(b);
  }

  function formatBytes(b) {
    b = Number(b) || 0;
    return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
  }

  function formatMtime(mtime) {
    if (!mtime) return '\u2014';
    try {
      var d = new Date(mtime);
      if (isNaN(d.getTime())) return '\u2014';
      return d.toLocaleDateString(window.BYOG_OS_KERNEL.time.locale(), { month: 'short', day: 'numeric', year: 'numeric' }) +
        ' ' + d.toLocaleTimeString(window.BYOG_OS_KERNEL.time.locale(), { hour: 'numeric', minute: '2-digit' });
    } catch (e) { return '\u2014'; }
  }

  function formatLocation(p) {
    if (!p || p === '/') return 'Home';
    return 'Home' + p.replace(/\//g, ' \u203a ');
  }

  function sortNodes(nodes, sortBy, sortDir, FS) {
    var by = sortBy || 'name';
    var mul = sortDir === 'desc' ? -1 : 1;
    return (nodes || []).slice().sort(function (a, b) {
      if (a.type !== b.type) return a.type === 'dir' ? -1 : 1;
      var cmp = 0;
      if (by === 'name') {
        cmp = base(a.path).localeCompare(base(b.path), undefined, { numeric: true, sensitivity: 'base' });
      } else if (by === 'type') {
        cmp = itemTypeLabel(a, FS).localeCompare(itemTypeLabel(b, FS), undefined, { sensitivity: 'base' });
      } else if (by === 'size') {
        var sa = a.type === 'dir' ? 0 : (a.data ? a.data.length : 0);
        var sb = b.type === 'dir' ? 0 : (b.data ? b.data.length : 0);
        cmp = sa - sb;
      } else if (by === 'mtime') {
        cmp = (Number(a.mtime) || 0) - (Number(b.mtime) || 0);
      }
      if (cmp !== 0) return cmp * mul;
      return base(a.path).localeCompare(base(b.path), undefined, { numeric: true, sensitivity: 'base' });
    });
  }

  // ======================= View & Sort Preferences =======================
  function loadPrefs() {
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.prefs) {
      var pv = OS.prefs.get('files.view', 'grid');
      var psb = OS.prefs.get('files.sortBy', 'name');
      var psd = OS.prefs.get('files.sortDir', 'asc');
      return {
        view: VIEW_RE.test(pv) ? pv : 'grid',
        sortBy: SORT_RE.test(psb) ? psb : 'name',
        sortDir: psd === 'desc' ? 'desc' : 'asc'
      };
    }
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return { view: 'grid', sortBy: 'name', sortDir: 'asc' };
      var o = JSON.parse(raw);
      return {
        view: o && VIEW_RE.test(o.view) ? o.view : 'grid',
        sortBy: o && SORT_RE.test(o.sortBy) ? o.sortBy : 'name',
        sortDir: o && o.sortDir === 'desc' ? 'desc' : 'asc'
      };
    } catch (e) {
      return { view: 'grid', sortBy: 'name', sortDir: 'asc' };
    }
  }

  function savePrefs(prefs) {
    var v = VIEW_RE.test(prefs.view) ? prefs.view : 'grid';
    var sb = SORT_RE.test(prefs.sortBy) ? prefs.sortBy : 'name';
    var sd = prefs.sortDir === 'desc' ? 'desc' : 'asc';
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.prefs) {
      OS.prefs.set('files.view', v);
      OS.prefs.set('files.sortBy', sb);
      OS.prefs.set('files.sortDir', sd);
      return;
    }
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify({ view: v, sortBy: sb, sortDir: sd }));
    } catch (e) {}
  }

  window.__byogOSFilesOps = {
    // M2 preserved API
    norm: norm,
    parent: parent,
    base: base,
    ext: ext,
    dedupePaths: dedupePaths,
    isDescendantOrSelf: isDescendantOrSelf,
    validateTransfer: validateTransfer,
    performTransfer: performTransfer,
    clipboard: clipboard,
    dnd: dnd,
    createHistory: createHistory,
    nearestExistingDir: nearestExistingDir,
    search: search,
    sortNodes: sortNodes,
    itemTypeLabel: itemTypeLabel,
    formatSize: formatSize,
    formatBytes: formatBytes,
    formatMtime: formatMtime,
    formatLocation: formatLocation,
    loadPrefs: loadPrefs,
    savePrefs: savePrefs,
    draft: draft,
    // M4 additive API
    isTrashPath: isTrashPath,
    history: history,
    trashItems: trashItems,
    restoreItems: restoreItems,
    renameWithHistory: renameWithHistory,
    COLOR_LABELS: COLOR_LABELS,
    FOLDER_ICONS: FOLDER_ICONS,
    colorHex: colorHex,
    folderIconSrc: folderIconSrc,
    normalizeTags: normalizeTags,
    getMeta: getMeta,
    applyMetaEdit: applyMetaEdit,
    isHidden: isHidden,
    displayName: displayName,
    filterVisible: filterVisible,
    previewBulkRename: previewBulkRename,
    executeBulkRename: executeBulkRename,
    hashContent: hashContent,
    findDuplicates: findDuplicates,
    getFavorites: getFavorites,
    isFavorite: isFavorite,
    pinFolder: pinFolder,
    unpinFolder: unpinFolder,
    toggleFavorite: toggleFavorite,
    resolveFavorites: resolveFavorites,
    DEFAULT_SMART_FOLDERS: DEFAULT_SMART_FOLDERS,
    getSmartFolders: getSmartFolders,
    saveSmartFolder: saveSmartFolder,
    deleteSmartFolder: deleteSmartFolder,
    evaluateSmartFolder: evaluateSmartFolder,
    DEFAULT_TOOLBAR_ACTIONS: DEFAULT_TOOLBAR_ACTIONS,
    ALL_TOOLBAR_ACTIONS: ALL_TOOLBAR_ACTIONS,
    getToolbarActions: getToolbarActions,
    setToolbarActions: setToolbarActions
  };
})();
