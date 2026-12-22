/*
 * Uiohjo OS — Milestone 2: Core Files Operations service layer.
 *
 * Shared between Files (byog-os-apps.js) and Desktop (byog-os.js):
 * - Reusable VFS transfer validation & execution (copy = new IDs, move = preserve IDs)
 * - Local session clipboard (in-memory only; no OS-wide or cross-device sync)
 * - Drag-and-drop coordinator with drop deduplication & visual target feedback
 * - Location navigation history (Back / Forward) with deleted/renamed recovery
 * - Read-only recursive search, sorting, and view/sort preference persistence
 *
 * Plain JS, no frameworks, no network calls.
 */
(function () {
  'use strict';
  if (window.__byogOSFilesOps) return;

  var PREFS_KEY = 'byog-os-files-prefs';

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

  function dedupePaths(paths) {
    var seen = {}, list = [];
    (paths || []).forEach(function (p) {
      if (typeof p !== 'string' || !p) return;
      var np = norm(p);
      if (!seen[np]) { seen[np] = 1; list.push(np); }
    });
    // Sort shallowest first and strip descendants already covered by a selected ancestor folder.
    list.sort(function (a, b) { return a.split('/').length - b.split('/').length || a.localeCompare(b); });
    var pruned = [];
    list.forEach(function (p) {
      var covered = pruned.some(function (anc) { return p !== anc && p.indexOf(anc === '/' ? '/' : anc + '/') === 0; });
      if (!covered) pruned.push(p);
    });
    return pruned;
  }

  function isDescendantOrSelf(src, dst) {
    if (dst === src) return true;
    var pre = src === '/' ? '/' : src + '/';
    return dst.indexOf(pre) === 0;
  }

  function validateTransfer(FS, paths, destDir, mode) {
    mode = mode === 'copy' ? 'copy' : 'move';
    if (!FS) return { ok: false, reason: 'Filesystem is not ready.' };
    var dst = norm(destDir || '/');
    var dstNode = FS.get(dst);
    if (!dstNode || dstNode.type !== 'dir') {
      return { ok: false, reason: 'The destination folder no longer exists.' };
    }
    var list = dedupePaths(paths);
    if (!list.length) return { ok: false, reason: 'Nothing is selected to ' + mode + '.' };

    var valid = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i], n = FS.get(p);
      if (!n) return { ok: false, reason: '“' + base(p) + '” no longer exists.' };
      if (p === '/') return { ok: false, reason: 'The Home folder can’t be ' + (mode === 'copy' ? 'copied.' : 'moved.') };
      if (mode === 'move' && p === '/Desktop') {
        return { ok: false, reason: 'The Desktop location can’t be moved.' };
      }
      if (n.type === 'dir' && isDescendantOrSelf(p, dst)) {
        return { ok: false, reason: 'Can’t ' + mode + ' “' + base(p) + '” into itself or one of its subfolders.' };
      }
      valid.push(p);
    }

    // If moving and every item is already in dst, treat as a safe no-op rather than an error.
    if (mode === 'move' && valid.every(function (p) { return parent(p) === dst; })) {
      return { ok: true, noop: true, mode: mode, destDir: dst, paths: valid };
    }
    return { ok: true, noop: false, mode: mode, destDir: dst, paths: valid };
  }

  function performTransfer(FS, paths, destDir, opts) {
    opts = opts || {};
    var mode = opts.mode === 'copy' ? 'copy' : 'move';
    var check = validateTransfer(FS, paths, destDir, mode);
    if (!check.ok) return Promise.reject(new Error(check.reason));
    if (check.noop) {
      return Promise.resolve({ mode: mode, destDir: check.destDir, transferred: [], noop: true });
    }
    if (typeof FS.transfer !== 'function') {
      return Promise.reject(new Error('Filesystem transfer service is unavailable.'));
    }
    return FS.transfer(check.paths, check.destDir, { mode: mode }).then(function (res) {
      if (mode === 'move') clipboard.reconcile(FS);
      return res;
    });
  }

  // ---------- Local session clipboard (memory only) ----------
  var clipState = { mode: null, paths: [] };
  var clipWatchers = [];
  function emitClip() {
    var snap = clipboard.get();
    clipWatchers.forEach(function (fn) { try { fn(snap); } catch (e) {} });
  }
  var clipboard = {
    set: function (mode, paths) {
      var list = dedupePaths(paths);
      if ((mode !== 'copy' && mode !== 'cut') || !list.length) {
        clipboard.clear();
        return;
      }
      clipState = { mode: mode, paths: list };
      emitClip();
    },
    get: function () {
      return { mode: clipState.mode, paths: clipState.paths.slice() };
    },
    hasItems: function () {
      return !!(clipState.mode && clipState.paths.length);
    },
    clear: function () {
      if (!clipState.mode && !clipState.paths.length) return;
      clipState = { mode: null, paths: [] };
      emitClip();
    },
    isCut: function (path) {
      return clipState.mode === 'cut' && clipState.paths.indexOf(path) >= 0;
    },
    reconcile: function (FS) {
      if (!FS || !clipState.paths.length) return;
      var alive = clipState.paths.filter(function (p) { return !!FS.get(p); });
      if (alive.length !== clipState.paths.length) {
        clipState = alive.length ? { mode: clipState.mode, paths: alive } : { mode: null, paths: [] };
        emitClip();
      }
    },
    label: function () {
      if (!clipState.mode || !clipState.paths.length) return '';
      var n = clipState.paths.length;
      var verb = clipState.mode === 'cut' ? 'Cut' : 'Copied';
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

  // ---------- Drag-and-drop coordinator ----------
  var activeDrag = null;
  var dropInFlight = false;
  var lastDropSig = '';
  var lastDropTime = 0;

  function parseEventPaths(e) {
    if (activeDrag && activeDrag.paths && activeDrag.paths.length) {
      return activeDrag.paths.slice();
    }
    try {
      var dt = e && e.dataTransfer;
      if (!dt) return [];
      var raw = dt.getData('application/x-byog-files') || dt.getData('text/plain') || '';
      if (!raw) return [];
      if (raw.charAt(0) === '[') {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return dedupePaths(parsed);
      }
      if (raw.charAt(0) === '/') return dedupePaths([raw]);
    } catch (err) {}
    return [];
  }

  var dnd = {
    start: function (paths, source, e) {
      var list = dedupePaths(paths);
      if (!list.length) return false;
      activeDrag = { paths: list, source: source || 'files', startedAt: Date.now() };
      try {
        if (e && e.dataTransfer) {
          e.dataTransfer.effectAllowed = 'copyMove';
          e.dataTransfer.setData('application/x-byog-files', JSON.stringify(list));
          e.dataTransfer.setData('text/plain', list.join('\n'));
        }
      } catch (err) {}
      return true;
    },
    get: function () { return activeDrag; },
    clear: function () { activeDrag = null; },
    pathsFromEvent: parseEventPaths,
    modeFromEvent: function (e) {
      return (e && (e.altKey || e.ctrlKey)) ? 'copy' : 'move';
    },
    executeDrop: function (FS, paths, destDir, mode, onSuccess, onError) {
      var list = dedupePaths(paths);
      var dst = norm(destDir || '/');
      var sig = mode + '|' + dst + '|' + list.join(',');
      var t = Date.now();
      // Guard against duplicate/repeated drops firing twice on the same gesture.
      if (dropInFlight || (sig === lastDropSig && t - lastDropTime < 350)) {
        return Promise.resolve(null);
      }
      dropInFlight = true;
      lastDropSig = sig;
      lastDropTime = t;
      return performTransfer(FS, list, dst, { mode: mode }).then(function (res) {
        dropInFlight = false;
        activeDrag = null;
        if (onSuccess) onSuccess(res);
        return res;
      }, function (err) {
        dropInFlight = false;
        activeDrag = null;
        if (onError) onError(err);
        return null;
      });
    },
    bindDropTarget: function (el, getDestDir, opts) {
      opts = opts || {};
      function clearHighlight() {
        el.classList.remove('is-drop-target', 'is-drop-invalid', 'is-drop-copy');
      }
      el.addEventListener('dragover', function (e) {
        if (opts.guard && !opts.guard(e)) return;
        var paths = parseEventPaths(e);
        if (!paths.length) return;
        var FS = window.__byogOSFS;
        var destDir = typeof getDestDir === 'function' ? getDestDir(e) : getDestDir;
        var mode = dnd.modeFromEvent(e);
        var check = validateTransfer(FS, paths, destDir, mode);
        e.preventDefault();
        if (opts.stopPropagation) e.stopPropagation();
        clearHighlight();
        if (check.ok && !check.noop) {
          el.classList.add('is-drop-target');
          if (mode === 'copy') el.classList.add('is-drop-copy');
          try { if (e.dataTransfer) e.dataTransfer.dropEffect = mode === 'copy' ? 'copy' : 'move'; } catch (err) {}
        } else if (!check.ok) {
          el.classList.add('is-drop-invalid');
          try { if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; } catch (err) {}
        } else {
          try { if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'; } catch (err) {}
        }
      });
      el.addEventListener('dragleave', function (e) {
        if (!e.relatedTarget || !el.contains(e.relatedTarget)) clearHighlight();
      });
      el.addEventListener('drop', function (e) {
        clearHighlight();
        if (opts.guard && !opts.guard(e)) return;
        var paths = parseEventPaths(e);
        if (!paths.length) return;
        e.preventDefault();
        if (opts.stopPropagation) e.stopPropagation();
        var FS = window.__byogOSFS;
        var destDir = typeof getDestDir === 'function' ? getDestDir(e) : getDestDir;
        var mode = dnd.modeFromEvent(e);
        dnd.executeDrop(FS, paths, destDir, mode, opts.onSuccess, opts.onError);
      });
    }
  };

  // ---------- Location history (Back / Forward) ----------
  function nearestExistingDir(FS, p) {
    var cur = norm(p || '/');
    while (cur !== '/') {
      var n = FS && FS.get(cur);
      if (n && n.type === 'dir') return cur;
      cur = parent(cur);
    }
    return '/';
  }

  function createHistory(initialPath) {
    var entries = [norm(initialPath || '/')];
    var idx = 0;

    function pruneValid(FS) {
      if (!FS) return;
      // Keep current slot anchored to nearest existing dir if deleted/renamed.
      var curValid = nearestExistingDir(FS, entries[idx]);
      var next = [], newIdx = 0;
      for (var i = 0; i < entries.length; i++) {
        var p = i === idx ? curValid : entries[i];
        var n = FS.get(p);
        if (!n || n.type !== 'dir') continue;
        if (next.length && next[next.length - 1] === p) {
          if (i === idx) newIdx = next.length - 1;
          continue;
        }
        if (i === idx) newIdx = next.length;
        next.push(p);
      }
      if (!next.length) { next = ['/']; newIdx = 0; }
      entries = next;
      idx = Math.max(0, Math.min(newIdx, entries.length - 1));
    }

    return {
      current: function () { return entries[idx] || '/'; },
      push: function (p) {
        p = norm(p || '/');
        if (entries[idx] === p) return p;
        entries = entries.slice(0, idx + 1);
        entries.push(p);
        idx = entries.length - 1;
        return p;
      },
      canBack: function (FS) {
        if (FS) pruneValid(FS);
        return idx > 0;
      },
      canForward: function (FS) {
        if (FS) pruneValid(FS);
        return idx < entries.length - 1;
      },
      back: function (FS) {
        if (FS) pruneValid(FS);
        if (idx > 0) idx--;
        return entries[idx] || '/';
      },
      forward: function (FS) {
        if (FS) pruneValid(FS);
        if (idx < entries.length - 1) idx++;
        return entries[idx] || '/';
      },
      reconcile: function (FS) {
        pruneValid(FS);
        return entries[idx] || '/';
      },
      snapshot: function () {
        return { entries: entries.slice(), index: idx };
      }
    };
  }

  // ---------- Read-only search, sorting, metadata, preferences ----------
  function search(FS, rootDir, query) {
    if (!FS) return [];
    var q = String(query || '').trim().toLowerCase();
    if (!q) return [];
    var root = norm(rootDir || '/');
    var pre = root === '/' ? '/' : root + '/';
    var all = FS.all();
    var hits = [];
    for (var i = 0; i < all.length; i++) {
      var n = all[i];
      if (!n || n.path === '/' || n.path === root) continue;
      if (root !== '/' && n.path.indexOf(pre) !== 0) continue;
      var name = base(n.path);
      if (name.toLowerCase().indexOf(q) >= 0) {
        hits.push({
          node: n,
          parentPath: parent(n.path),
          name: name
        });
      }
    }
    return hits;
  }

  function itemTypeLabel(n, FS) {
    if (!n) return '';
    if (n.type === 'dir') return 'Folder';
    var k = FS && typeof FS.kind === 'function' ? FS.kind(n) : '';
    if (k === 'game') return 'HTML game';
    if (k === 'image') return 'Image';
    if (k === 'text') return 'Text document';
    var e = ext(n.path);
    return e ? e.toUpperCase() + ' file' : 'File';
  }

  function formatSize(n) {
    if (!n || n.type === 'dir') return '—';
    var b = n.data ? n.data.length : 0;
    return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(1) + ' MB';
  }

  function formatMtime(mtime) {
    var t = Number(mtime);
    if (!t || !isFinite(t)) return '—';
    try {
      var d = new Date(t);
      return d.toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' }) + ' ' +
        d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
    } catch (e) { return '—'; }
  }

  function formatLocation(p) {
    p = norm(p || '/');
    return p === '/' ? 'Home' : 'Home' + p.replace(/\//g, ' \u203a ');
  }

  function sortNodes(nodes, sortBy, sortDir, FS) {
    sortBy = sortBy || 'name';
    sortDir = sortDir === 'desc' ? 'desc' : 'asc';
    var dirMul = sortDir === 'desc' ? -1 : 1;
    return (nodes || []).slice().sort(function (a, b) {
      // Keep folders grouped first in both ascending and descending orders for consistent OS UX.
      var ad = a.type === 'dir' ? 0 : 1;
      var bd = b.type === 'dir' ? 0 : 1;
      if (ad !== bd) return ad - bd;
      var cmp = 0;
      if (sortBy === 'type') {
        cmp = itemTypeLabel(a, FS).localeCompare(itemTypeLabel(b, FS), undefined, { sensitivity: 'base' });
      } else if (sortBy === 'size') {
        var sa = a.type === 'dir' ? -1 : (a.data ? a.data.length : 0);
        var sb = b.type === 'dir' ? -1 : (b.data ? b.data.length : 0);
        cmp = sa - sb;
      } else if (sortBy === 'mtime') {
        cmp = (Number(a.mtime) || 0) - (Number(b.mtime) || 0);
      }
      if (cmp === 0) {
        cmp = base(a.path).localeCompare(base(b.path), undefined, { numeric: true, sensitivity: 'base' });
      }
      return cmp * dirMul;
    });
  }

  function loadPrefs() {
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.prefs) {
      return {
        view: OS.prefs.get('files.view', 'grid'),
        sortBy: OS.prefs.get('files.sortBy', 'name'),
        sortDir: OS.prefs.get('files.sortDir', 'asc')
      };
    }
    var def = { view: 'grid', sortBy: 'name', sortDir: 'asc' };
    try {
      var raw = localStorage.getItem(PREFS_KEY);
      if (!raw) return def;
      var o = JSON.parse(raw);
      return {
        view: o && o.view === 'list' ? 'list' : 'grid',
        sortBy: o && /^(name|type|size|mtime)$/.test(o.sortBy) ? o.sortBy : 'name',
        sortDir: o && o.sortDir === 'desc' ? 'desc' : 'asc'
      };
    } catch (e) { return def; }
  }

  function savePrefs(prefs) {
    var v = prefs.view === 'list' ? 'list' : 'grid';
    var sb = /^(name|type|size|mtime)$/.test(prefs.sortBy) ? prefs.sortBy : 'name';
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
    formatMtime: formatMtime,
    formatLocation: formatLocation,
    loadPrefs: loadPrefs,
    savePrefs: savePrefs
  };
})();
