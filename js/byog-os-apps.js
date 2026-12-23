/*
 * BYOG desktop programs (additive): Files, Terminal, Text Editor, Photos, Calculator,
 * Settings and About. Loaded before byog-os.js, which turns each entry in
 * window.__byogOSAppDefs into a normal desktop window (drag, resize, minimize,
 * maximize, close, dock, Start menu, desktop icon).
 *
 * Files live in a small virtual file system kept in this site's IndexedDB
 * ("byog-os-files"). Games run in the sandboxed iframe (opaque origin), so they
 * cannot read it. The Terminal only runs the built-in commands below against that
 * file system; it is not a real shell. No network calls, no AI, no generated media.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  if (window.__byogOSAppDefs && window.__byogOSAppDefs.__done) return;
  var defs = window.__byogOSAppDefs = window.__byogOSAppDefs || [];
  defs.__done = true;
  function registerApp(d) { var OS = window.BYOG_OS_KERNEL; if (OS && OS.registry) OS.registry.register(d); else defs.push(d); }
  var A = null; // the desktop API, handed over by byog-os.js when the first program is built

  var SYM = window.BYOG_OS_KERNEL.icons;
  var IC = {
    files: SYM.files,
    folder: SYM.files,
    file: SYM.file,
    terminal: SYM.terminal,
    editor: SYM.editor,
    photos: SYM.photos,
    calc: SYM.calculator,
    settings: SYM.settings,
    about: SYM.about,
    game: SYM.game
  };

  // ======================= Virtual file system =======================
  var fs = {}, fsReady = false, fsWaiters = [], fsWatch = [], idb = null, fsPersist = true;
  var MAX_FILE = 64 * 1024 * 1024; // was 8 MB; account sync now keeps files up to about 90 MB of stored text
  var MAX_STORED = 90 * 1024 * 1024;
  function now() { return Date.now(); }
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
  var TEXT_EXT = { txt: 1, md: 1, json: 1, csv: 1, log: 1, css: 1, js: 1, xml: 1, svgtxt: 1, ini: 1, cfg: 1, html: 1, htm: 1 };
  var IMG_EXT = { png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1, svg: 1, bmp: 1, avif: 1 };
  function isVideo(n) { return !!n && n.type === 'file' && (/^video\//.test(n.mime || '') || (/^(mp4|m4v|mov|ogv)$/.test(ext(n.path)) && !/^audio\//.test(n.mime || ''))); }
  function kind(n) {
    if (!n) return '';
    if (n.type === 'dir') return 'dir';
    var e = ext(n.path);
    if (e === 'html' || e === 'htm') return 'game';
    if (IMG_EXT[e] || /^image\//.test(n.mime || '')) return 'image';
    if (TEXT_EXT[e] || /^text\//.test(n.mime || '') || n.text) return 'text';
    return 'other';
  }
  function sizeOf(n) { return n.type === 'dir' ? 0 : (n.data ? n.data.length : 0); }
  function fmtSize(b) { return b < 1024 ? b + ' B' : b < 1048576 ? (b / 1024).toFixed(1) + ' KB' : (b / 1048576).toFixed(1) + ' MB'; }
  function isTrashedPath(p) { return p === '/.trash' || (typeof p === 'string' && p.indexOf('/.trash/') === 0); }
  function cloneMeta(m) {
    if (!m || typeof m !== 'object') return undefined;
    var o = {};
    if (Array.isArray(m.tags) && m.tags.length) o.tags = m.tags.slice();
    if (m.color) o.color = String(m.color);
    if (m.description) o.description = String(m.description);
    if (m.icon) o.icon = String(m.icon);
    if (m.hidden) o.hidden = true;
    if (m.trashedAt) o.trashedAt = Number(m.trashedAt);
    if (m.origPath) o.origPath = String(m.origPath);
    return Object.keys(o).length ? o : undefined;
  }
  function children(dir) {
    var pre = dir === '/' ? '/' : dir + '/';
    return Object.keys(fs).filter(function (k) {
      if (k === '/.trash') return false;
      return k !== dir && k.indexOf(pre) === 0 && k.slice(pre.length).indexOf('/') === -1;
    })
      .map(function (k) { return fs[k]; })
      .sort(function (a, b) { return (a.type === b.type ? 0 : a.type === 'dir' ? -1 : 1) || base(a.path).localeCompare(base(b.path), undefined, { numeric: true, sensitivity: 'base' }); });
  }
  function under(p) { var pre = p + '/'; return Object.keys(fs).filter(function (k) { return k === p || k.indexOf(pre) === 0; }); }
  function emit() { fsWatch.forEach(function (f) { try { f(); } catch (e) {} }); }
  function entryId() {
    try { if (window.crypto && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
    return 'fs-' + now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2);
  }
  function storageError(e) {
    var name = e && (e.name || e.message) || '';
    if (/constraint/i.test(name)) return new Error('That name already exists.');
    if (/quota/i.test(name)) return new Error('Browser storage is full. Free some space and try again.');
    return new Error('The file could not be saved to browser storage. ' + (name ? '(' + name + ')' : 'Please try again.'));
  }
  // Apply a complete set of node changes in one IndexedDB transaction. Memory is
  // updated only after transaction completion, so an abort cannot leave two views.
  function commitNodes(puts, dels, exclusive) {
    puts = puts || []; dels = dels || []; exclusive = exclusive || [];
    if (!idb) {
      dels.forEach(function (p) { delete fs[p]; });
      puts.forEach(function (n) { fs[n.path] = n; });
      emit(); return Promise.resolve();
    }
    return new Promise(function (resolve, reject) {
      var tx, failed = false;
      try {
        tx = idb.transaction('nodes', 'readwrite');
        var store = tx.objectStore('nodes');
        dels.forEach(function (p) { store.delete(p); });
        puts.forEach(function (n) { if (exclusive.indexOf(n.path) >= 0) store.add(n); else store.put(n); });
        tx.oncomplete = function () {
          dels.forEach(function (p) { delete fs[p]; });
          puts.forEach(function (n) { fs[n.path] = n; });
          emit(); resolve();
        };
        tx.onerror = tx.onabort = function () { if (!failed) { failed = true; reject(storageError(tx.error)); } };
      } catch (e) { reject(storageError(e)); }
    });
  }
  var badName = /[\/\\\x00-\x1f]/;
  function checkName(name) {
    name = String(name || '').trim();
    if (!name || name === '.' || name === '..' || badName.test(name) || name.length > 120) throw new Error('That name can\u2019t be used. Avoid slashes and keep it short.');
    return name;
  }
  var FS = {
    get: function (p) { return fs[p] || null; },
    list: children,
    exists: function (p) { return !!fs[p]; },
    mkdir: function (p) {
      if (p === '/') return Promise.resolve(fs['/']);
      checkName(base(p));
      if (fs[p]) throw new Error(base(p) + ' already exists.');
      var par = fs[parent(p)];
      if (!par || par.type !== 'dir') throw new Error('No such folder: ' + parent(p));
      var n = { id: entryId(), path: p, type: 'dir', mtime: now() };
      return commitNodes([n], [], [p]).then(function () { return n; });
    },
    write: function (p, data, mime) {
      checkName(base(p));
      var par = fs[parent(p)];
      if (!par || par.type !== 'dir') throw new Error('No such folder: ' + parent(p));
      if (fs[p] && fs[p].type === 'dir') throw new Error(base(p) + ' is a folder.');
      data = String(data == null ? '' : data);
      if (data.length > MAX_STORED) throw new Error('That file is too big (the limit is about 64 MB).');
      var n = { id: fs[p] && fs[p].id || entryId(), path: p, type: 'file', mime: mime || (fs[p] && fs[p].mime) || (/^data:/.test(data) ? data.slice(5, data.indexOf(';')) : 'text/plain'), data: data, mtime: now() };
      var keepMeta = fs[p] && cloneMeta(fs[p].meta);
      if (keepMeta) n.meta = keepMeta;
      return commitNodes([n], []).then(function () { return n; });
    },
    create: function (p, data, mime) {
      checkName(base(p));
      var par = fs[parent(p)];
      if (!par || par.type !== 'dir') throw new Error('No such folder: ' + parent(p));
      if (fs[p]) throw new Error(base(p) + ' already exists.');
      data = String(data == null ? '' : data);
      if (data.length > MAX_STORED) throw new Error('That file is too big (the limit is about 64 MB).');
      var n = { id: entryId(), path: p, type: 'file', mime: mime || (/^data:/.test(data) ? data.slice(5, data.indexOf(';')) : 'text/plain'), data: data, mtime: now() };
      return commitNodes([n], [], [p]).then(function () { return n; });
    },
    remove: function (p, recursive) {
      if (p === '/') throw new Error('The top folder can\u2019t be removed.');
      if (p === '/Desktop') throw new Error('The Desktop location can’t be removed.');
      var n = fs[p];
      if (!n) throw new Error('No such file or folder: ' + p);
      if (n.type === 'dir' && children(p).length && !recursive) throw new Error(base(p) + ' is not empty.');
      return commitNodes([], under(p));
    },
    move: function (src, dst, keep) {
      if (!keep && src === '/Desktop') throw new Error('The Desktop location can’t be moved.');
      var n = fs[src];
      if (!n) throw new Error('No such file or folder: ' + src);
      if (fs[dst] && fs[dst].type === 'dir') dst = norm(base(src), dst);
      if (dst === src) return Promise.resolve(src);
      if (fs[dst]) throw new Error(base(dst) + ' already exists.');
      if (dst.indexOf(src + '/') === 0) throw new Error('A folder can\u2019t go inside itself.');
      checkName(base(dst));
      if (!fs[parent(dst)] || fs[parent(dst)].type !== 'dir') throw new Error('No such folder: ' + parent(dst));
      var puts = under(src).map(function (k) {
        var m = {}, o = fs[k]; for (var x in o) m[x] = o[x];
        m.path = dst + k.slice(src.length); m.mtime = now();
        if (keep) m.id = entryId();
        return m;
      });
      if (puts.some(function (m) { return fs[m.path] && (keep || under(src).indexOf(m.path) < 0); })) throw new Error(base(dst) + ' or an item inside it already exists.');
      return commitNodes(puts, keep ? [] : under(src), puts.map(function (m) { return m.path; })).then(function () { return dst; });
    },
    transfer: function (paths, destDir, opts) {
      opts = opts || {};
      var mode = opts.mode === 'copy' ? 'copy' : 'move';
      var dst = norm(destDir || '/');
      if (!fs[dst] || fs[dst].type !== 'dir') return Promise.reject(new Error('No such folder: ' + dst));
      var seen = {}, list = [];
      (paths || []).forEach(function (p) {
        if (typeof p !== 'string' || !p) return;
        var np = norm(p);
        if (!seen[np]) { seen[np] = 1; list.push(np); }
      });
      list.sort(function (a, b) { return a.split('/').length - b.split('/').length || a.localeCompare(b); });
      var sources = [];
      list.forEach(function (p) {
        if (!sources.some(function (anc) { return p !== anc && p.indexOf(anc === '/' ? '/' : anc + '/') === 0; })) sources.push(p);
      });
      if (!sources.length) return Promise.reject(new Error('Nothing selected to ' + mode + '.'));
      var planned = {}, puts = [], dels = [], delSeen = {}, exclusive = [], transferred = [], t = now();
      function pickTarget(dir, name, isCopy, isDir) {
        var direct = norm(name, dir);
        if (!fs[direct] && !planned[direct]) return { path: direct, renamed: false };
        var dot = isDir ? -1 : name.lastIndexOf('.');
        var stem = dot > 0 ? name.slice(0, dot) : name;
        var x = dot > 0 ? name.slice(dot) : '';
        if (isCopy) {
          var firstCopy = norm(stem + ' (copy)' + x, dir);
          if (!fs[firstCopy] && !planned[firstCopy]) return { path: firstCopy, renamed: true };
          for (var ci = 2; ci < 999; ci++) {
            var cp = norm(stem + ' (copy ' + ci + ')' + x, dir);
            if (!fs[cp] && !planned[cp]) return { path: cp, renamed: true };
          }
        } else {
          for (var mi = 2; mi < 999; mi++) {
            var mp = norm(stem + ' (' + mi + ')' + x, dir);
            if (!fs[mp] && !planned[mp]) return { path: mp, renamed: true };
          }
        }
        throw new Error('Could not find an available name for ' + name + '.');
      }
      for (var i = 0; i < sources.length; i++) {
        var src = sources[i], n = fs[src];
        if (!n) return Promise.reject(new Error('No such file or folder: ' + src));
        if (src === '/') return Promise.reject(new Error('The Home folder can\u2019t be ' + (mode === 'copy' ? 'copied.' : 'moved.')));
        if (mode === 'move' && src === '/Desktop') return Promise.reject(new Error('The Desktop location can\u2019t be moved.'));
        if (n.type === 'dir' && (dst === src || dst.indexOf(src + '/') === 0)) {
          return Promise.reject(new Error('Can\u2019t ' + mode + ' \u201c' + base(src) + '\u201d into itself or one of its subfolders.'));
        }
        if (mode === 'move' && parent(src) === dst) continue;
        var pick;
        try { pick = pickTarget(dst, base(src), mode === 'copy', n.type === 'dir'); }
        catch (err) { return Promise.reject(err); }
        var target = pick.path;
        checkName(base(target));
        var sub = under(src);
        var rootNewId = null;
        for (var j = 0; j < sub.length; j++) {
          var k = sub[j], o = fs[k], m = {};
          for (var prop in o) m[prop] = prop === 'meta' ? cloneMeta(o.meta) : o[prop];
          if (m.meta === undefined) delete m.meta;
          m.path = target + k.slice(src.length);
          m.mtime = t;
          m.id = mode === 'copy' ? entryId() : (o.id || entryId());
          if (k === src) rootNewId = m.id;
          if (planned[m.path] || (fs[m.path] && (mode === 'copy' || sub.indexOf(m.path) < 0))) {
            return Promise.reject(new Error(base(target) + ' or an item inside it already exists.'));
          }
          planned[m.path] = 1;
          puts.push(m);
          exclusive.push(m.path);
          if (mode === 'move' && !delSeen[k]) { delSeen[k] = 1; dels.push(k); }
        }
        transferred.push({ from: src, to: target, id: rootNewId, renamed: pick.renamed });
      }
      if (!puts.length) return Promise.resolve({ mode: mode, destDir: dst, transferred: [], noop: true });
      return commitNodes(puts, dels, exclusive).then(function () {
        return { mode: mode, destDir: dst, transferred: transferred, noop: false };
      });
    },
    removeMany: function (paths) {
      var seen = {}, list = [];
      (paths || []).forEach(function (p) {
        if (typeof p !== 'string' || !p) return;
        var np = norm(p);
        if (!seen[np]) { seen[np] = 1; list.push(np); }
      });
      if (!list.length) return Promise.resolve([]);
      var dels = [], delSeen = {};
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (p === '/') return Promise.reject(new Error('The top folder can\u2019t be removed.'));
        if (p === '/Desktop') return Promise.reject(new Error('The Desktop location can\u2019t be removed.'));
        if (!fs[p]) continue;
        under(p).forEach(function (k) { if (!delSeen[k]) { delSeen[k] = 1; dels.push(k); } });
      }
      if (!dels.length) return Promise.resolve([]);
      return commitNodes([], dels).then(function () { return dels; });
    },
    total: function () { var t = 0; for (var k in fs) t += sizeOf(fs[k]); return t; },
    all: function () { return Object.keys(fs).map(function (k) { return fs[k]; }); },
    ready: function (f) { if (fsReady) f(); else fsWaiters.push(f); },
    watch: function (f) { fsWatch.push(f); },
    reset: function () {
      var t = now(), nodes = [];
      seedList(function (n) { n.mtime = t; nodes.push(n); });
      return commitNodes(nodes, Object.keys(fs).filter(function (p) { return !nodes.some(function (n) { return n.path === p; }); }));
    },
    persistent: function () { return fsPersist; },
    version: 2,
    isTrashed: isTrashedPath,
    getById: function (id) {
      if (!id) return null;
      for (var k in fs) { if (fs[k] && fs[k].id === id) return fs[k]; }
      return null;
    },
    setMeta: function (p, patch, replace) {
      return FS.setMetaMany([{ path: p, patch: patch, replace: !!replace }]);
    },
    setMetaMany: function (updates) {
      var puts = [], t = now();
      (updates || []).forEach(function (u) {
        if (!u || !u.path) return;
        var np = norm(u.path), o = fs[np];
        if (!o) return;
        var m = {};
        for (var prop in o) m[prop] = o[prop];
        var nextMeta = u.replace ? {} : (cloneMeta(o.meta) || {});
        var patch = u.patch || {};
        Object.keys(patch).forEach(function (k) {
          var v = patch[k];
          if (v === undefined || v === null || v === '' || v === false || (Array.isArray(v) && !v.length)) {
            delete nextMeta[k];
          } else {
            nextMeta[k] = Array.isArray(v) ? v.slice() : v;
          }
        });
        var cleaned = cloneMeta(nextMeta);
        if (cleaned) m.meta = cleaned; else delete m.meta;
        m.mtime = t;
        puts.push(m);
      });
      if (!puts.length) return Promise.resolve([]);
      return commitNodes(puts, []).then(function () { return puts; });
    },
    trash: function (paths) {
      var seen = {}, list = [];
      (paths || []).forEach(function (p) {
        if (typeof p !== 'string' || !p) return;
        var np = norm(p);
        if (!seen[np]) { seen[np] = 1; list.push(np); }
      });
      list.sort(function (a, b) { return a.split('/').length - b.split('/').length || a.localeCompare(b); });
      var sources = [];
      list.forEach(function (p) {
        if (!sources.some(function (a) { return a === p || p.indexOf(a + '/') === 0; })) sources.push(p);
      });
      if (!sources.length) return Promise.resolve({ trashed: [] });
      var puts = [], dels = [], delSeen = {}, trashed = [], t = now();
      if (!fs['/.trash']) {
        puts.push({ id: entryId(), path: '/.trash', type: 'dir', mtime: t });
      }
      for (var i = 0; i < sources.length; i++) {
        var src = sources[i], n = fs[src];
        if (!n) continue;
        if (src === '/') return Promise.reject(new Error('The top folder can’t be moved to Trash.'));
        if (src === '/Desktop') return Promise.reject(new Error('The Desktop location can’t be moved to Trash.'));
        if (isTrashedPath(src)) return Promise.reject(new Error('Item is already in Trash.'));
        var slot = '/.trash/' + entryId() + '__' + base(src);
        var sub = under(src);
        for (var j = 0; j < sub.length; j++) {
          var k = sub[j], o = fs[k], m = {};
          for (var prop in o) m[prop] = prop === 'meta' ? cloneMeta(o.meta) : o[prop];
          if (m.meta === undefined) delete m.meta;
          m.path = slot + k.slice(src.length);
          m.id = o.id || entryId();
          if (k === src) {
            var metaObj = cloneMeta(m.meta) || {};
            metaObj.trashedAt = t;
            metaObj.origPath = src;
            m.meta = metaObj;
          }
          puts.push(m);
          if (!delSeen[k]) { delSeen[k] = 1; dels.push(k); }
        }
        trashed.push({ origPath: src, trashPath: slot, id: n.id });
      }
      if (!trashed.length) return Promise.resolve({ trashed: [] });
      return commitNodes(puts, dels).then(function () { return { trashed: trashed }; });
    },
    trashList: function () {
      var pre = '/.trash/';
      return Object.keys(fs).filter(function (k) {
        return k.indexOf(pre) === 0 && k.slice(pre.length).indexOf('/') === -1;
      }).map(function (k) { return fs[k]; }).sort(function (a, b) {
        var ta = (a.meta && a.meta.trashedAt) || a.mtime || 0;
        var tb = (b.meta && b.meta.trashedAt) || b.mtime || 0;
        return tb - ta;
      });
    },
    restore: function (trashPaths) {
      var seen = {}, list = [];
      (trashPaths || []).forEach(function (p) {
        if (typeof p !== 'string' || !p) return;
        var np = norm(p);
        if (!seen[np] && isTrashedPath(np) && np !== '/.trash' && fs[np]) { seen[np] = 1; list.push(np); }
      });
      if (!list.length) return Promise.resolve({ restored: [] });
      var puts = [], dels = [], delSeen = {}, planned = {}, restored = [], t = now();
      function pickRestorePath(orig, isDir) {
        var dir = parent(orig), name = base(orig);
        var direct = norm(name, dir);
        if (!fs[direct] && !planned[direct]) return direct;
        var dot = isDir ? -1 : name.lastIndexOf('.');
        var stem = dot > 0 ? name.slice(0, dot) : name;
        var x = dot > 0 ? name.slice(dot) : '';
        for (var ci = 2; ci < 999; ci++) {
          var cand = norm(stem + ' (restored ' + ci + ')' + x, dir);
          if (!fs[cand] && !planned[cand]) return cand;
        }
        return norm(stem + ' (' + Date.now() + ')' + x, dir);
      }
      for (var i = 0; i < list.length; i++) {
        var tp = list[i], n = fs[tp];
        if (!n) continue;
        var orig = (n.meta && n.meta.origPath) ? norm(n.meta.origPath) : norm('/' + base(tp));
        // Ensure ancestor directories exist
        var ancestors = [], q = parent(orig);
        while (q !== '/' && !fs[q] && !planned[q]) { ancestors.unshift(q); q = parent(q); }
        for (var a = 0; a < ancestors.length; a++) {
          var ad = { id: entryId(), path: ancestors[a], type: 'dir', mtime: t };
          planned[ad.path] = 1;
          puts.push(ad);
        }
        var target = pickRestorePath(orig, n.type === 'dir');
        var sub = under(tp);
        for (var j = 0; j < sub.length; j++) {
          var k = sub[j], o = fs[k], m = {};
          for (var prop in o) m[prop] = prop === 'meta' ? cloneMeta(o.meta) : o[prop];
          if (m.meta === undefined) delete m.meta;
          m.path = target + k.slice(tp.length);
          m.id = o.id || entryId();
          if (k === tp && m.meta) {
            delete m.meta.trashedAt;
            delete m.meta.origPath;
            var cm = cloneMeta(m.meta);
            if (cm) m.meta = cm; else delete m.meta;
          }
          planned[m.path] = 1;
          puts.push(m);
          if (!delSeen[k]) { delSeen[k] = 1; dels.push(k); }
        }
        restored.push({ trashPath: tp, restoredPath: target, id: n.id });
      }
      if (!restored.length) return Promise.resolve({ restored: [] });
      return commitNodes(puts, dels).then(function () { return { restored: restored }; });
    },
    emptyTrash: function (trashPaths) {
      var targets = Array.isArray(trashPaths) && trashPaths.length
        ? trashPaths.map(function (p) { return norm(p); }).filter(function (p) { return isTrashedPath(p) && p !== '/.trash' && !!fs[p]; })
        : FS.trashList().map(function (n) { return n.path; });
      if (!targets.length) return Promise.resolve([]);
      var dels = [], delSeen = {};
      targets.forEach(function (tp) {
        under(tp).forEach(function (k) { if (!delSeen[k]) { delSeen[k] = 1; dels.push(k); } });
      });
      return dels.length ? commitNodes([], dels).then(function () { return dels; }) : Promise.resolve([]);
    },
    recursiveStats: function (p) {
      var np = norm(p || '/');
      var n = fs[np];
      if (!n) return { files: 0, folders: 0, totalItems: 0, bytes: 0 };
      if (n.type !== 'dir') return { files: 1, folders: 0, totalItems: 1, bytes: sizeOf(n) };
      var files = 0, folders = 0, bytes = 0;
      var pre = np === '/' ? '/' : np + '/';
      Object.keys(fs).forEach(function (k) {
        if (k === np || isTrashedPath(k)) return;
        if (np !== '/' && k.indexOf(pre) !== 0) return;
        var item = fs[k];
        if (!item) return;
        if (item.type === 'dir') folders++;
        else { files++; bytes += sizeOf(item); }
      });
      return { files: files, folders: folders, totalItems: files + folders, bytes: bytes };
    }
  };
  function uniqueName(dir, name) {
    var p = norm(name, dir); if (!fs[p]) return p;
    var e = name.lastIndexOf('.'), stem = e > 0 ? name.slice(0, e) : name, x = e > 0 ? name.slice(e) : '';
    for (var i = 2; i < 999; i++) { p = norm(stem + ' (' + i + ')' + x, dir); if (!fs[p]) return p; }
    return p;
  }
  function svgData(s) { return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s); }
  function seed() {
    var t = now();
    var nodes = [];
    seedList(function (n) { if (!fs[n.path]) { n.mtime = t; nodes.push(n); } });
    return commitNodes(nodes, []);
  }
  // The starting folders and files. Account sync uses the same list to tell untouched starting files apart.
  function seedList(put) {
    put({ id: entryId(), path: '/', type: 'dir' });
    ['/Desktop', '/Documents', '/Pictures', '/Games'].forEach(function (p) { put({ id: entryId(), path: p, type: 'dir' }); });
    put({ id: entryId(), path: '/Documents/Welcome.txt', type: 'file', mime: 'text/plain', data:
      'Welcome to your desktop files.\n\nEverything here is saved in this browser only. Games can\u2019t see it.\n\n' +
      '- Files: make folders, import files from your device, rename, delete and download.\n' +
      '- Text Editor: write notes and save them here.\n- Photos: view the pictures in Pictures.\n' +
      '- Terminal: type "help" for the commands.\n- Put .html games in Games and open one to play it in Game Portal.\n' });
    // Sample pictures: "Sunset" from Fluent Emoji and "shapes" from Fluent UI System Icons (img/icons/CREDITS.md).
    put({ id: entryId(), path: '/Pictures/Sunset.svg', type: 'file', mime: 'image/svg+xml', data: svgData('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 32 32"><path d="M2 6C2 3.79086 3.79086 2 6 2H26C28.2091 2 30 3.79086 30 6V20L2 15V6Z" fill="#FF5E59"/> <path d="M19.1094 4.34527C19.8847 3.5952 21.1152 3.5952 21.8906 4.34527L22.4972 4.9321C22.7189 5.14656 23.0271 5.24671 23.3325 5.20352L24.1682 5.08531C25.2364 4.93423 26.2319 5.6575 26.4182 6.72005L26.5641 7.55136C26.6174 7.85517 26.8079 8.11738 27.0803 8.26195L27.8259 8.65752C28.7788 9.16313 29.1591 10.3334 28.6853 11.3026L28.3147 12.0608C28.1792 12.3379 28.1792 12.6621 28.3147 12.9392L28.6853 13.6974C29.1591 14.6666 28.7788 15.8369 27.8259 16.3425L27.0803 16.7381C26.8079 16.8826 26.6174 17.1448 26.5641 17.4487L26.4182 18.28C26.2319 19.3425 25.2364 20.0658 24.1682 19.9147L23.3325 19.7965C23.0271 19.7533 22.7189 19.8535 22.4972 20.0679L21.8906 20.6547C21.1152 21.4048 19.8847 21.4048 19.1094 20.6547L18.5028 20.0679C18.2811 19.8535 17.9729 19.7533 17.6675 19.7965L16.8318 19.9147C15.7636 20.0658 14.7681 19.3425 14.5817 18.28L14.4359 17.4487C14.3826 17.1448 14.1921 16.8826 13.9197 16.7381L13.1741 16.3425C12.2211 15.8369 11.8409 14.6666 12.3147 13.6974L12.6853 12.9392C12.8208 12.6621 12.8208 12.3379 12.6853 12.0608L12.3147 11.3026C11.8409 10.3334 12.2211 9.16313 13.1741 8.65752L13.9197 8.26195C14.1921 8.11738 14.3826 7.85517 14.4359 7.55136L14.5817 6.72005C14.7681 5.6575 15.7636 4.93423 16.8318 5.08531L17.6675 5.20352C17.9729 5.24671 18.2811 5.14656 18.5028 4.9321L19.1094 4.34527Z" fill="#FF9F2E"/> <path d="M27 12.5C27 16.0899 24.0899 19 20.5 19C16.9101 19 14 16.0899 14 12.5C14 8.91015 16.9101 6 20.5 6C24.0899 6 27 8.91015 27 12.5Z" fill="#FCD53F"/> <path d="M6.97227 30H8.99726L13 29V9V8V7.25C13 6.55964 12.4404 6 11.75 6H10.25C9.55964 6 9 6.55964 9 7.25V8H5.25C4.55964 8 4 8.55964 4 9.25V28.4649C4 28.4649 6.45933 29.4724 6.97227 30ZM18 29L21.0033 30H22.9893C24.6111 30 26.5323 29.3139 28 28.4649V17.25C28 16.5596 27.4404 16 26.75 16H19.25C18.5596 16 18 16.5596 18 17.25V29Z" fill="#321B41"/> <path d="M2 14V26C2 28.2091 3.79086 30 6 30H7V15.25C7 14.5596 6.44036 14 5.75 14H2ZM9 30H17H19H21V24.25C21 23.5596 20.4404 23 19.75 23H19V12.25C19 11.5596 18.4404 11 17.75 11H10.25C9.55964 11 9 11.5596 9 12.25V30ZM23 30H26C28.2091 30 30 28.2091 30 26V19H24.25C23.5596 19 23 19.5596 23 20.25V30Z" fill="#635994"/> <path d="M11.5 13C11.2239 13 11 13.2239 11 13.5V14.5C11 14.7761 11.2239 15 11.5 15H12.5C12.7761 15 13 14.7761 13 14.5V13.5C13 13.2239 12.7761 13 12.5 13H11.5ZM3.5 20C3.22386 20 3 20.2239 3 20.5V21.5C3 21.7761 3.22386 22 3.5 22H4.5C4.77614 22 5 21.7761 5 21.5V20.5C5 20.2239 4.77614 20 4.5 20H3.5ZM11 17.5C11 17.2239 11.2239 17 11.5 17H12.5C12.7761 17 13 17.2239 13 17.5V18.5C13 18.7761 12.7761 19 12.5 19H11.5C11.2239 19 11 18.7761 11 18.5V17.5ZM11.5 25C11.2239 25 11 25.2239 11 25.5V26.5C11 26.7761 11.2239 27 11.5 27H12.5C12.7761 27 13 26.7761 13 26.5V25.5C13 25.2239 12.7761 25 12.5 25H11.5ZM15 17.5C15 17.2239 15.2239 17 15.5 17H16.5C16.7761 17 17 17.2239 17 17.5V18.5C17 18.7761 16.7761 19 16.5 19H15.5C15.2239 19 15 18.7761 15 18.5V17.5ZM15.5 21C15.2239 21 15 21.2239 15 21.5V22.5C15 22.7761 15.2239 23 15.5 23H16.5C16.7761 23 17 22.7761 17 22.5V21.5C17 21.2239 16.7761 21 16.5 21H15.5ZM24 22C24 21.4477 24.4477 21 25 21H30V23H25C24.4477 23 24 22.5523 24 22ZM25 25C24.4477 25 24 25.4477 24 26C24 26.5523 24.4477 27 25 27H30V25H25Z" fill="#FFF478"/> <path d="M11.5 13C11.2239 13 11 13.2239 11 13.5H12C12.2761 13.5 12.5 13.7239 12.5 14V15C12.7761 15 13 14.7761 13 14.5V13.5C13 13.2239 12.7761 13 12.5 13H11.5Z" fill="#FCD53F"/> <path d="M3.5 20C3.22386 20 3 20.2239 3 20.5H4C4.27614 20.5 4.5 20.7239 4.5 21V22C4.77614 22 5 21.7761 5 21.5V20.5C5 20.2239 4.77614 20 4.5 20H3.5Z" fill="#FCD53F"/> <path d="M11 17.5C11 17.2239 11.2239 17 11.5 17H12.5C12.7761 17 13 17.2239 13 17.5V18.5C13 18.7761 12.7761 19 12.5 19V18C12.5 17.7239 12.2761 17.5 12 17.5H11Z" fill="#FCD53F"/> <path d="M11.5 25C11.2239 25 11 25.2239 11 25.5H12C12.2761 25.5 12.5 25.7239 12.5 26V27C12.7761 27 13 26.7761 13 26.5V25.5C13 25.2239 12.7761 25 12.5 25H11.5Z" fill="#FCD53F"/> <path d="M15 17.5C15 17.2239 15.2239 17 15.5 17H16.5C16.7761 17 17 17.2239 17 17.5V18.5C17 18.7761 16.7761 19 16.5 19V18C16.5 17.7239 16.2761 17.5 16 17.5H15Z" fill="#FCD53F"/> <path d="M15.5 21C15.2239 21 15 21.2239 15 21.5H16C16.2761 21.5 16.5 21.7239 16.5 22V23C16.7761 23 17 22.7761 17 22.5V21.5C17 21.2239 16.7761 21 16.5 21H15.5Z" fill="#FCD53F"/> <path d="M25 21C24.6299 21 24.3067 21.2011 24.1338 21.5H30V21H25Z" fill="#FCD53F"/> <path d="M25 25C24.6299 25 24.3067 25.2011 24.1338 25.5H30V25H25Z" fill="#FCD53F"/> <path d="M15 13.5C15 13.2239 15.2239 13 15.5 13H16.5C16.7761 13 17 13.2239 17 13.5V14.5C17 14.7761 16.7761 15 16.5 15H15.5C15.2239 15 15 14.7761 15 14.5V13.5ZM3 16.5C3 16.2239 3.22386 16 3.5 16H4.5C4.77614 16 5 16.2239 5 16.5V17.5C5 17.7761 4.77614 18 4.5 18H3.5C3.22386 18 3 17.7761 3 17.5V16.5ZM3 24.5C3 24.2239 3.22386 24 3.5 24H4.5C4.77614 24 5 24.2239 5 24.5V25.5C5 25.7761 4.77614 26 4.5 26H3.5C3.22386 26 3 25.7761 3 25.5V24.5ZM11.5 21C11.2239 21 11 21.2239 11 21.5V22.5C11 22.7761 11.2239 23 11.5 23H12.5C12.7761 23 13 22.7761 13 22.5V21.5C13 21.2239 12.7761 21 12.5 21H11.5ZM15.5 25C15.2239 25 15 25.2239 15 25.5V26.5C15 26.7761 15.2239 27 15.5 27H16.5C16.7761 27 17 26.7761 17 26.5V25.5C17 25.2239 16.7761 25 16.5 25H15.5Z" fill="#321B41"/> <path d="M20.5 24V30H21V24C21 23.4477 20.5523 23 20 23H19V12C19 11.4477 18.5523 11 18 11H15L18 11.5C18.2761 11.5 18.5 11.7239 18.5 12V23.25C18.5 23.3881 18.6119 23.5 18.75 23.5H20C20.2761 23.5 20.5 23.7239 20.5 24Z" fill="#7167A4"/></svg>') });
    put({ id: entryId(), path: '/Pictures/Shapes.svg', type: 'file', mime: 'image/svg+xml', data: svgData('<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640" viewBox="0 0 48 48" fill="#2f8fe6"><path d="M23.25 15.5h7.6A13.5 13.5 0 1 0 15.5 30.85v-7.6a7.75 7.75 0 0 1 7.75-7.75m0 2.5A5.25 5.25 0 0 0 18 23.25v15.5c0 2.9 2.35 5.25 5.25 5.25h15.5c2.9 0 5.25-2.35 5.25-5.25v-15.5c0-2.9-2.35-5.25-5.25-5.25z"/></svg>') });
  }
  // ----- Account sync (byog-os-sync.js): put nodes exactly as another device saved them, or remove them -----
  var seedMap = null;
  // Length and hash of earlier starting pictures, so an untouched copy still counts as a starting file.
  var OLD_SEEDS = { '/Pictures/Sunset.svg': [851, -1151761306], '/Pictures/Shapes.svg': [703, -1925436098] };
  function isOldSeed(n) {
    var o = n && n.type === 'file' && OLD_SEEDS[n.path], d = String(n && n.data || ''), hash = 0;
    if (!o || d.length !== o[0]) return false;
    for (var i = 0; i < d.length; i++) hash = (hash * 31 + d.charCodeAt(i)) | 0;
    return hash === o[1];
  }
  FS.isSeed = function (n) {
    if (!seedMap) { seedMap = {}; seedList(function (x) { seedMap[x.path] = x; }); }
    var s = n && seedMap[n.path];
    return isOldSeed(n) || (!!s && s.type === n.type && (s.type === 'dir' || (s.data === n.data && s.mime === n.mime)));
  };
  FS.uniqueName = uniqueName;
  FS.kind = kind;
  FS.isVideo = isVideo;
  FS.iconFor = function (n) { return nodeIcon(n); };
  FS.openNode = function (p) { var n = fs[p]; if (n) { A = A || window.__byogOSDesk || null; openNode(n); } };
  FS.syncApply = function (puts, dels) {
    var depth = function (p) { return p.split('/').length; };
    var staged = {}, removed = {};
    Object.keys(fs).forEach(function (p) { staged[p] = fs[p]; });
    (dels || []).slice().sort(function (a, b) { return depth(b) - depth(a); }).forEach(function (p) {
      var x = staged[p];
      if (p === '/' || p === '/Desktop' || !x || (x.type === 'dir' && Object.keys(staged).some(function (q) { return q !== p && q.indexOf(p + '/') === 0; }))) return;
      delete staged[p]; removed[p] = 1;
    });
    (puts || []).slice().sort(function (a, b) { return depth(a.path) - depth(b.path); }).forEach(function (n) {
      if (!n || typeof n.path !== 'string' || n.path === '/' || norm(n.path) !== n.path) return;
      var p = n.path, t = Number(n.mtime) || now(), chain = [], q = parent(p);
      while (q !== '/' && !staged[q]) { chain.unshift(q); q = parent(q); }
      if (staged[q] && staged[q].type !== 'dir') return;
      for (var i = 0; i < chain.length; i++) { var d = { id: entryId(), path: chain[i], type: 'dir', mtime: t }; staged[d.path] = d; }
      if (staged[parent(p)] && staged[parent(p)].type !== 'dir') return;
      var old = staged[p];
      var m = n.type === 'dir' ? { id: n.id || old && old.id || entryId(), path: p, type: 'dir', mtime: t }
        : { id: n.id || old && old.id || entryId(), path: p, type: 'file', mime: String(n.mime || 'text/plain'), data: String(n.data == null ? '' : n.data), mtime: t };
      var syncedMeta = cloneMeta(n.meta);
      if (syncedMeta) m.meta = syncedMeta;
      if (p === '/Desktop' && m.type !== 'dir') return;
      if (old && old.type === 'dir' && m.type !== 'dir' && Object.keys(staged).some(function (x) { return x !== p && x.indexOf(p + '/') === 0; })) return;
      staged[p] = m; delete removed[p];
    });
    var putsNow = Object.keys(staged).filter(function (p) { return fs[p] !== staged[p]; }).map(function (p) { return staged[p]; });
    return commitNodes(putsNow, Object.keys(removed));
  };
  function fsLoaded() { fsReady = true; var w = fsWaiters; fsWaiters = []; w.forEach(function (f) { try { f(); } catch (e) {} }); emit(); }
  var frecencyMap = Object.create(null);
  function frecencyScore(rec) {
    if (!rec) return 0;
    var ageHours = Math.max(0, (now() - (rec.lastVisited || 0)) / 3600000);
    return (rec.visits || 1) / (1 + ageHours / 24);
  }
  function saveFrecencyRec(rec) {
    if (!idb || !idb.objectStoreNames.contains('frecency')) return;
    try { idb.transaction('frecency', 'readwrite').objectStore('frecency').put(rec); } catch (e) {}
  }
  FS.frecency = {
    record: function (nodeId) {
      if (!nodeId) return;
      var cur = frecencyMap[nodeId] || { nodeId: nodeId, visits: 0, lastVisited: 0 };
      cur.visits = (cur.visits || 0) + 1;
      cur.lastVisited = now();
      frecencyMap[nodeId] = cur;
      saveFrecencyRec(cur);
    },
    top: function (limit) {
      var out = [];
      Object.keys(frecencyMap).forEach(function (id) {
        var node = FS.getById(id);
        if (node && node.type === 'dir' && !isTrashedPath(node.path) && node.path !== '/') {
          var r = frecencyMap[id];
          out.push({ node: node, visits: r.visits, lastVisited: r.lastVisited, score: frecencyScore(r) });
        }
      });
      out.sort(function (a, b) { return b.score - a.score || b.lastVisited - a.lastVisited; });
      return out.slice(0, limit || 8);
    },
    recent: function (limit) {
      var out = [];
      Object.keys(frecencyMap).forEach(function (id) {
        var node = FS.getById(id);
        if (node && node.type === 'dir' && !isTrashedPath(node.path) && node.path !== '/') {
          var r = frecencyMap[id];
          out.push({ node: node, visits: r.visits, lastVisited: r.lastVisited, score: frecencyScore(r) });
        }
      });
      out.sort(function (a, b) { return b.lastVisited - a.lastVisited; });
      return out.slice(0, limit || 10);
    },
    clear: function () {
      frecencyMap = Object.create(null);
      if (idb && idb.objectStoreNames.contains('frecency')) {
        try { idb.transaction('frecency', 'readwrite').objectStore('frecency').clear(); } catch (e) {}
      }
    }
  };
  (function openFs() {
    var fallback = function () { fsPersist = false; idb = null; if (!fs['/']) seed(); fsLoaded(); };
    if (!window.indexedDB) { fallback(); return; }
    try {
      var req = indexedDB.open('byog-os-files', 2);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('nodes')) db.createObjectStore('nodes', { keyPath: 'path' });
        if (!db.objectStoreNames.contains('frecency')) db.createObjectStore('frecency', { keyPath: 'nodeId' });
      };
      req.onerror = fallback;
      req.onsuccess = function () {
        idb = req.result;
        try {
          if (idb.objectStoreNames.contains('frecency')) {
            try {
              var fg = idb.transaction('frecency', 'readonly').objectStore('frecency').getAll();
              fg.onsuccess = function () {
                (fg.result || []).forEach(function (r) { if (r && r.nodeId) frecencyMap[r.nodeId] = r; });
              };
            } catch (e) {}
          }
          var g = idb.transaction('nodes', 'readonly').objectStore('nodes').getAll();
          g.onsuccess = function () {
            var all = g.result || [], changed = [], hasDesktop = false;
            all.forEach(function (n) {
              if (!n || !n.path) return;
              fs[n.path] = n;
              if (n.path === '/Desktop' && n.type === 'dir') hasDesktop = true;
              if (!n.id) { var migrated = {}; for (var k in n) migrated[k] = n[k]; migrated.id = entryId(); changed.push(migrated); }
            });
            if (!fs['/']) seedList(function (n) { if (!fs[n.path]) { n.mtime = now(); changed.push(n); } });
            if (!hasDesktop) changed.push({ id: entryId(), path: '/Desktop', type: 'dir', mtime: now() });
            if (!changed.length) { fsLoaded(); return; }
            commitNodes(changed, []).then(fsLoaded).catch(function () { fsPersist = false; fsLoaded(); });
          };
          g.onerror = fallback;
        } catch (e) { fallback(); }
      };
    } catch (e) { fallback(); }
  })();

  // ======================= Small shared helpers =======================
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function button(cls, text, label) { var b = el('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; }
  function icon(markup) { return A.svg(markup); }
  function nodeIcon(n) {
    if (n && n.type === 'dir' && n.meta && n.meta.icon && window.__byogOSFilesOps) {
      var customSrc = window.__byogOSFilesOps.folderIconSrc(n.meta.icon);
      if (customSrc) return '<img src="' + customSrc + '" alt="" draggable="false">';
    }
    var k = kind(n);
    return k === 'dir' ? IC.folder : k === 'image' ? IC.photos : k === 'game' ? IC.game : k === 'text' ? IC.editor : IC.file;
  }
  // A small dialog inside a program window: a question with a text box, or a yes/no.
  function dialog(app, opts) {
    return new Promise(function (resolve) {
      var back = el('div', 'byog-os-dlg');
      var card = el('form', 'byog-os-dlg-card');
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      card.appendChild(el('h3', '', opts.title));
      if (opts.text) card.appendChild(el('p', '', opts.text));
      var inp = null;
      if (opts.value !== undefined) {
        inp = el('input', 'byog-os-input'); inp.type = 'text'; inp.value = opts.value; inp.setAttribute('aria-label', opts.title);
        card.appendChild(inp);
      }
      var acts = el('div', 'byog-os-dlg-actions');
      var choices = opts.choices || [{ id: 'ok', label: opts.ok || 'OK', primary: true }, { id: 'cancel', label: 'Cancel' }];
      choices.forEach(function (c) {
        var b = button('byog-os-btn ' + (c.primary ? '' : c.danger ? 'byog-os-btn--danger' : 'byog-os-btn--ghost'), c.label);
        b.setAttribute('data-choice', c.id);
        if (c.primary) b.type = 'submit';
        b.addEventListener('click', function (e) { e.preventDefault(); done(c.id); });
        acts.appendChild(b);
      });
      card.appendChild(acts);
      card.addEventListener('submit', function (e) { e.preventDefault(); done(choices[0].id); });
      card.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); done('cancel'); } });
      back.appendChild(card);
      app.body.appendChild(back);
      setTimeout(function () { if (inp) { inp.focus(); var d = inp.value.lastIndexOf('.'); inp.setSelectionRange(0, d > 0 ? d : inp.value.length); } else card.querySelector('button').focus(); }, 0);
      function done(id) { back.remove(); resolve(opts.value !== undefined ? (id === 'cancel' ? null : inp.value) : id); }
    });
  }
  function fail(app, err) { dialog(app, { title: 'Something went wrong', text: err && err.message ? err.message : String(err), choices: [{ id: 'ok', label: 'OK', primary: true }] }); }
  function readFile(file) {
    return new Promise(function (resolve, reject) {
      var r = new FileReader();
      var e = ext(file.name), asText = TEXT_EXT[e] || /^text\//.test(file.type);
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(new Error('Couldn\u2019t read ' + file.name)); };
      if (asText) r.readAsText(file); else r.readAsDataURL(file);
    });
  }
  function toBlob(n) {
    if (/^data:/.test(n.data || '')) {
      var i = n.data.indexOf(','), meta = n.data.slice(5, i), raw = n.data.slice(i + 1);
      var bin = /;base64/.test(meta) ? atob(raw) : decodeURIComponent(raw), arr = new Uint8Array(bin.length);
      for (var j = 0; j < bin.length; j++) arr[j] = bin.charCodeAt(j) & 255;
      return new Blob([/;base64/.test(meta) ? arr : bin], { type: meta.split(';')[0] });
    }
    return new Blob([n.data || ''], { type: n.mime || 'text/plain' });
  }
  function download(n) {
    var url = URL.createObjectURL(toBlob(n)), a = el('a');
    a.href = url; a.download = base(n.path); document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
  }
  (window.BYOG_OS_KERNEL).appKit = { dialog: dialog, download: download }; // for apps in their own files
  function openNode(n, how) {
    if (!n) return;
    var k = kind(n);
    if (k === 'dir') A.open('files', { path: n.path });
    else if (k === 'image' || isVideo(n)) A.open('photos', { path: n.path });
    else if (/\.theme\.json$/i.test(n.path) && how !== 'edit') {
      A.open('settings', 'Themes and profiles');
      window.BYOG_OS_KERNEL.looks.offer(/^data:/.test(n.data) ? atob(n.data.slice(n.data.indexOf(',') + 1)) : n.data);
    }
    else if (ext(n.path) === 'ics' || n.mime === 'text/calendar') A.open('calendar', { path: n.path });
    else if (k === 'game' && how !== 'edit') playNode(n);
    else if (k === 'text' || k === 'game') A.open('editor', { path: n.path });
    else download(n);
  }
  function playNode(n) {
    var f = new File([toBlob(n)], base(n.path), { type: 'text/html' });
    if (!A.playFile(f)) A.notify('Couldn\u2019t start the game', 'Open it from Game Portal with Load Game instead.', IC.game);
  }
  // Solid, gradient and slideshow draw a layer over the picture; picking a picture must take that layer away.
  function showPictureWall() {
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.prefs) OS.prefs.set('desktop.wallpaperMode', 'preset');
  }
  function setWallpaper(n) {
    showPictureWall();
    A.setWallImage(n.data);
    A.set('wallPath', n.path);
    A.set('wall', 'photo');
    A.notify('Wallpaper changed', base(n.path), IC.photos);
  }

  // ======================= Files =======================
  registerApp({
    id: 'files', title: 'Files', icon: IC.files, w: 820, h: 540, keywords: 'file manager explorer folders documents finder',
    ready: function (app, api) {
      A = api;
      FS.ready(function () {
        var p = api.get('wallPath', ''), n = p && FS.get(p);
        if (api.get('wall', 'glow') === 'photo' && n) api.setWallImage(n.data);
      });
    },
    build: function (app, api) {
      A = api; app.minW = 360;
      if (window.__byogOSFilesUI && typeof window.__byogOSFilesUI.buildFilesApp === 'function') {
        window.__byogOSFilesUI.buildFilesApp(app, api, {
          FS: FS, el: el, button: button, icon: icon, nodeIcon: nodeIcon,
          openNode: openNode, dialog: dialog, alertDlg: function (a, t, m) { return dialog(a, { title: t, text: m, ok: 'OK', noCancel: true }); },
          kind: kind, norm: norm, parent: parent, base: base, ext: ext,
          fmtSize: fmtSize, IC: IC
        });
        return;
      }
      var Ops = window.__byogOSFilesOps;
      var cwd = '/Documents';
      var hist = Ops ? Ops.createHistory(cwd) : null;
      var prefs = Ops ? Ops.loadPrefs() : { view: 'grid', sortBy: 'name', sortDir: 'asc' };
      var selSet = {}, anchorPath = null, focusPath = null;
      var searchQuery = '';
      var visibleNodes = [];

      var root = el('div', 'byog-os-app byog-os-files');

      // Primary action toolbar
      var tb = el('div', 'byog-os-toolbar');
      var bNewF = button('byog-os-tool', 'New folder'), bNew = button('byog-os-tool', 'New file'), bImp = button('byog-os-tool', 'Import');
      var bCopy = button('byog-os-tool', 'Copy', 'Copy selected (Ctrl+C)');
      var bCut = button('byog-os-tool', 'Cut', 'Cut selected (Ctrl+X)');
      var bPaste = button('byog-os-tool', 'Paste', 'Paste into current folder (Ctrl+V)');
      var bRen = button('byog-os-tool', 'Rename', 'Rename selected (F2)');
      var bDel = button('byog-os-tool', 'Delete', 'Delete selected (Delete)');
      var bDl = button('byog-os-tool', 'Download');
      bNewF.id = 'byog-os-files-newfolder'; bNew.id = 'byog-os-files-newfile'; bImp.id = 'byog-os-files-import';
      bCopy.id = 'byog-os-files-copy'; bCut.id = 'byog-os-files-cut'; bPaste.id = 'byog-os-files-paste';
      bRen.id = 'byog-os-files-rename'; bDel.id = 'byog-os-files-delete';

      var viewGrp = el('div', 'byog-os-files-viewgrp');
      var bGrid = button('byog-os-tool', 'Grid', 'Grid view'); bGrid.id = 'byog-os-files-view-grid';
      var bList = button('byog-os-tool', 'List', 'List / Details view'); bList.id = 'byog-os-files-view-list';
      viewGrp.appendChild(bGrid); viewGrp.appendChild(bList);

      var sortSel = el('select', 'byog-os-files-sort');
      sortSel.id = 'byog-os-files-sort';
      sortSel.setAttribute('aria-label', 'Sort by');
      [['name', 'Sort: Name'], ['type', 'Sort: Type'], ['size', 'Sort: Size'], ['mtime', 'Sort: Modified']].forEach(function (o) {
        var op = el('option', '', o[1]); op.value = o[0]; sortSel.appendChild(op);
      });
      var bSortDir = button('byog-os-tool', '\u2191', 'Toggle sort direction');
      bSortDir.id = 'byog-os-files-sortdir';

      var imp = el('input'); imp.type = 'file'; imp.multiple = true; imp.hidden = true; imp.id = 'byog-os-files-input';
      [bNewF, bNew, bImp, el('span', 'byog-os-files-tb-sep'), bCopy, bCut, bPaste, bRen, bDel, bDl, el('span', 'byog-os-files-tb-sep'), viewGrp, sortSel, bSortDir, imp].forEach(function (x) { tb.appendChild(x); });

      // Navigation bar: Back, Forward, Up, Breadcrumbs, Search
      var navBar = el('div', 'byog-os-files-nav');
      var navBtns = el('div', 'byog-os-files-nav-btns');
      var bBack = button('byog-os-tool', '\u2190', 'Back'); bBack.id = 'byog-os-files-back';
      var bFwd = button('byog-os-tool', '\u2192', 'Forward'); bFwd.id = 'byog-os-files-forward';
      var bUp = button('byog-os-tool', '\u2191', 'Parent folder'); bUp.id = 'byog-os-files-up';
      navBtns.appendChild(bBack); navBtns.appendChild(bFwd); navBtns.appendChild(bUp);

      var crumbs = el('nav', 'byog-os-crumbs');
      crumbs.id = 'byog-os-files-crumbs';
      crumbs.setAttribute('aria-label', 'Current location');

      var searchWrap = el('div', 'byog-os-files-searchwrap');
      var searchIn = el('input', 'byog-os-files-search');
      searchIn.type = 'search';
      searchIn.id = 'byog-os-files-search';
      searchIn.placeholder = 'Search folder…';
      searchIn.setAttribute('aria-label', 'Search files in current folder and subfolders');
      var searchClear = button('byog-os-files-search-clear', '\u00d7', 'Clear search');
      searchClear.id = 'byog-os-files-search-clear';
      searchClear.hidden = true;
      searchWrap.appendChild(searchIn); searchWrap.appendChild(searchClear);
      navBar.appendChild(navBtns); navBar.appendChild(crumbs); navBar.appendChild(searchWrap);

      // Main pane: sidebar + content (search banner + list header + items grid/list)
      var main = el('div', 'byog-os-files-main');
      var side = el('nav', 'byog-os-files-side'); side.setAttribute('aria-label', 'Places');
      var content = el('div', 'byog-os-files-content');

      var searchBar = el('div', 'byog-os-files-searchbar');
      searchBar.hidden = true;
      var searchText = el('span', '');
      var bExitSearch = button('byog-os-tool', 'Exit search');
      bExitSearch.id = 'byog-os-files-search-exit';
      searchBar.appendChild(searchText); searchBar.appendChild(bExitSearch);

      var listHead = el('div', 'byog-os-files-listhead');
      listHead.setAttribute('role', 'row');
      listHead.hidden = true;
      [['name', 'Name'], ['type', 'Type'], ['size', 'Size'], ['mtime', 'Modified']].forEach(function (col) {
        var cb = button('byog-os-files-colbtn', col[1]);
        cb.setAttribute('data-col', col[0]);
        cb.addEventListener('click', function () {
          if (prefs.sortBy === col[0]) prefs.sortDir = prefs.sortDir === 'asc' ? 'desc' : 'asc';
          else { prefs.sortBy = col[0]; prefs.sortDir = 'asc'; }
          if (Ops) Ops.savePrefs(prefs);
          render();
        });
        listHead.appendChild(cb);
      });

      var grid = el('div', 'byog-os-files-grid');
      grid.setAttribute('role', 'listbox');
      grid.setAttribute('aria-multiselectable', 'true');
      grid.setAttribute('aria-label', 'Files');
      grid.tabIndex = 0;

      content.appendChild(searchBar);
      content.appendChild(listHead);
      content.appendChild(grid);
      main.appendChild(side);
      main.appendChild(content);

      // Status bar with selection summary + clipboard indicator pill
      var status = el('div', 'byog-os-statusbar');
      var statusText = el('span', 'byog-os-status-text');
      var clipPill = el('span', 'byog-os-clip-pill');
      clipPill.id = 'byog-os-files-clip-pill';
      clipPill.hidden = true;
      var clipLabel = el('span', '');
      var clipClearBtn = button('byog-os-clip-clear', '\u00d7', 'Clear clipboard');
      clipClearBtn.addEventListener('click', function () { if (Ops) Ops.clipboard.clear(); });
      clipPill.appendChild(clipLabel); clipPill.appendChild(clipClearBtn);
      status.appendChild(statusText); status.appendChild(clipPill);

      root.appendChild(tb);
      root.appendChild(navBar);
      root.appendChild(main);
      root.appendChild(status);
      app.body.appendChild(root);

      // Helpers for selection state
      function selectedPaths() {
        return Object.keys(selSet).filter(function (p) { return !!FS.get(p); });
      }
      function selectedNodes() {
        return selectedPaths().map(function (p) { return FS.get(p); }).filter(Boolean);
      }
      function clearSel() {
        selSet = {}; anchorPath = null; focusPath = null;
      }
      function setSingleSel(p) {
        selSet = {};
        if (p && FS.get(p)) { selSet[p] = 1; anchorPath = p; focusPath = p; }
        else { anchorPath = null; focusPath = null; }
      }
      function toggleSel(p) {
        if (!p || !FS.get(p)) return;
        if (selSet[p]) delete selSet[p]; else selSet[p] = 1;
        anchorPath = p; focusPath = p;
      }
      function rangeSel(p) {
        var order = visibleNodes.map(function (n) { return n.path; });
        var endIdx = order.indexOf(p);
        if (endIdx < 0) return;
        var startIdx = anchorPath ? order.indexOf(anchorPath) : -1;
        if (startIdx < 0) { setSingleSel(p); return; }
        var lo = Math.min(startIdx, endIdx), hi = Math.max(startIdx, endIdx);
        selSet = {};
        for (var i = lo; i <= hi; i++) selSet[order[i]] = 1;
        focusPath = p;
      }
      function selectAll() {
        selSet = {};
        visibleNodes.forEach(function (n) { selSet[n.path] = 1; });
        if (visibleNodes.length) {
          anchorPath = visibleNodes[0].path;
          focusPath = visibleNodes[visibleNodes.length - 1].path;
        }
        paintSel();
      }
      function reconcileSel() {
        var visMap = {};
        visibleNodes.forEach(function (n) { visMap[n.path] = 1; });
        Object.keys(selSet).forEach(function (p) { if (!visMap[p] || !FS.get(p)) delete selSet[p]; });
        if (anchorPath && !visMap[anchorPath]) anchorPath = null;
        if (focusPath && !visMap[focusPath]) focusPath = null;
      }

      // Sidebar Places: Home, Desktop, Documents, Pictures, Games
      [['/', 'Home'], ['/Desktop', 'Desktop'], ['/Documents', 'Documents'], ['/Pictures', 'Pictures'], ['/Games', 'Games']].forEach(function (pl) {
        var b = button('byog-os-place', pl[1]);
        b.setAttribute('data-path', pl[0]);
        b.setAttribute('data-byog-drop-dir', pl[0]);
        b.insertBefore(icon(IC.folder), b.firstChild);
        b.addEventListener('click', function () { go(pl[0]); });
        if (Ops) {
          Ops.dnd.bindDropTarget(b, pl[0], {
            stopPropagation: true,
            onSuccess: handleTransferResult,
            onError: function (err) { fail(app, err); }
          });
        }
        side.appendChild(b);
      });

      // Drop target for the current folder area (grid background)
      if (Ops) {
        Ops.dnd.bindDropTarget(grid, function () { return cwd; }, {
          guard: function () { return !searchQuery; },
          onSuccess: handleTransferResult,
          onError: function (err) { fail(app, err); }
        });
      }

      function handleTransferResult(res) {
        if (!res || res.noop) return;
        var count = res.transferred ? res.transferred.length : 0;
        if (!count) return;
        var renamedCount = res.transferred.filter(function (x) { return x.renamed; }).length;
        var destLabel = res.destDir === '/' ? 'Home' : base(res.destDir);
        var verb = res.mode === 'copy' ? 'Copied' : 'Moved';
        var msg = count === 1
          ? base(res.transferred[0].to) + ' ' + verb.toLowerCase() + ' to ' + destLabel + (renamedCount ? ' (renamed to avoid overwrite).' : '.')
          : count + ' items ' + verb.toLowerCase() + ' to ' + destLabel + (renamedCount ? ' (' + renamedCount + ' renamed to avoid overwrite).' : '.');
        api.notify(verb, msg, IC.files);
        if (res.destDir === cwd) {
          selSet = {};
          res.transferred.forEach(function (x) { selSet[x.to] = 1; focusPath = x.to; anchorPath = x.to; });
        }
        render();
      }

      function go(p, opts) {
        opts = opts || {};
        var target = Ops ? Ops.nearestExistingDir(FS, p) : (FS.get(p) && FS.get(p).type === 'dir' ? p : '/');
        if (searchQuery && !opts.keepSearch) {
          searchQuery = '';
          searchIn.value = '';
          searchClear.hidden = true;
        }
        cwd = target;
        if (hist && !opts.fromHistory) hist.push(cwd);
        clearSel();
        render();
        if (app.open && !root.querySelector('.byog-os-dlg') && document.activeElement !== searchIn) {
          try { grid.focus({ preventScroll: true }); } catch (e) { grid.focus(); }
        }
      }

      function exitSearch() {
        if (!searchQuery && !searchIn.value) return;
        searchQuery = '';
        searchIn.value = '';
        searchClear.hidden = true;
        clearSel();
        render();
      }

      function paintCrumbs() {
        crumbs.textContent = '';
        var parts = cwd === '/' ? [] : cwd.slice(1).split('/');
        var chain = [{ label: 'Home', path: '/' }];
        var acc = '';
        parts.forEach(function (part) {
          acc += '/' + part;
          chain.push({ label: part, path: acc });
        });
        chain.forEach(function (seg, idx) {
          var isLast = idx === chain.length - 1;
          var cb = button('byog-os-crumb' + (isLast ? ' is-current' : ''), seg.label);
          cb.setAttribute('data-path', seg.path);
          cb.setAttribute('data-byog-drop-dir', seg.path);
          if (isLast) cb.setAttribute('aria-current', 'page');
          cb.addEventListener('click', function () {
            if (searchQuery) exitSearch();
            if (seg.path !== cwd) go(seg.path);
          });
          if (Ops) {
            Ops.dnd.bindDropTarget(cb, seg.path, {
              stopPropagation: true,
              onSuccess: handleTransferResult,
              onError: function (err) { fail(app, err); }
            });
          }
          crumbs.appendChild(cb);
          if (!isLast) crumbs.appendChild(el('span', 'byog-os-crumb-sep', '\u203a'));
        });
      }

      function paintViewControls() {
        var isList = prefs.view === 'list';
        grid.classList.toggle('is-list', isList);
        listHead.hidden = !isList;
        bGrid.setAttribute('aria-pressed', String(!isList));
        bList.setAttribute('aria-pressed', String(isList));
        sortSel.value = prefs.sortBy;
        bSortDir.textContent = prefs.sortDir === 'asc' ? '\u2191' : '\u2193';
        bSortDir.title = prefs.sortDir === 'asc' ? 'Ascending (click for descending)' : 'Descending (click for ascending)';
        Array.prototype.forEach.call(listHead.querySelectorAll('.byog-os-files-colbtn'), function (cb) {
          var col = cb.getAttribute('data-col');
          var baseLabel = col === 'name' ? 'Name' : col === 'type' ? 'Type' : col === 'size' ? 'Size' : 'Modified';
          cb.textContent = baseLabel + (prefs.sortBy === col ? (prefs.sortDir === 'asc' ? ' \u25b2' : ' \u25bc') : '');
          cb.setAttribute('aria-sort', prefs.sortBy === col ? (prefs.sortDir === 'asc' ? 'ascending' : 'descending') : 'none');
        });
      }

      function paintClipboard() {
        if (!Ops) return;
        Ops.clipboard.reconcile(FS);
        var has = Ops.clipboard.hasItems();
        clipPill.hidden = !has;
        clipLabel.textContent = has ? Ops.clipboard.label() : '';
        bPaste.disabled = !has || !!searchQuery;
        Array.prototype.forEach.call(grid.querySelectorAll('.byog-os-fitem'), function (x) {
          x.classList.toggle('is-cut', Ops.clipboard.isCut(x.getAttribute('data-path')));
        });
      }

      function render() {
        if (hist) cwd = hist.reconcile(FS);
        else if (!FS.get(cwd) || FS.get(cwd).type !== 'dir') cwd = '/';

        bBack.disabled = !(hist && hist.canBack(FS));
        bFwd.disabled = !(hist && hist.canForward(FS));
        bUp.disabled = cwd === '/';
        grid.setAttribute('data-byog-drop-dir', searchQuery ? '' : cwd);

        paintCrumbs();
        paintViewControls();

        Array.prototype.forEach.call(side.children, function (b) {
          b.classList.toggle('is-current', b.getAttribute('data-path') === cwd && !searchQuery);
        });

        grid.textContent = '';
        var rows = [];
        if (searchQuery && Ops) {
          var hits = Ops.search(FS, cwd, searchQuery);
          var sortedHits = Ops.sortNodes(hits.map(function (h) { return h.node; }), prefs.sortBy, prefs.sortDir, FS);
          rows = sortedHits.map(function (n) { return { node: n, parentPath: parent(n.path) }; });
          searchBar.hidden = false;
          searchText.textContent = rows.length + (rows.length === 1 ? ' match' : ' matches') + ' for \u201c' + searchQuery + '\u201d in ' + (cwd === '/' ? 'Home' : base(cwd));
        } else {
          searchBar.hidden = true;
          var rawList = FS.list(cwd);
          var sortedList = Ops ? Ops.sortNodes(rawList, prefs.sortBy, prefs.sortDir, FS) : rawList;
          rows = sortedList.map(function (n) { return { node: n, parentPath: cwd }; });
        }

        visibleNodes = rows.map(function (r) { return r.node; });
        reconcileSel();

        if (!rows.length) {
          var emptyMsg = searchQuery
            ? 'No files or folders match \u201c' + searchQuery + '\u201d.'
            : (cwd === '/Games' ? 'No games yet. Import an .html game here, then open it to play in Game Portal.' : 'This folder is empty.');
          grid.appendChild(el('p', 'byog-os-empty', emptyMsg));
        }

        rows.forEach(function (r) {
          var n = r.node;
          var isSel = !!selSet[n.path];
          var isCut = Ops ? Ops.clipboard.isCut(n.path) : false;
          var it = button('byog-os-fitem' + (isSel ? ' is-selected' : '') + (isCut ? ' is-cut' : ''));
          it.setAttribute('role', 'option');
          it.setAttribute('aria-selected', String(isSel));
          it.setAttribute('data-path', n.path);
          it.setAttribute('data-entry-id', n.id || n.path);
          it.setAttribute('data-kind', kind(n));
          it.title = base(n.path) + (n.type === 'dir' ? '' : ' \u00b7 ' + fmtSize(sizeOf(n)));

          if (kind(n) === 'image') { var im = el('img', 'byog-os-fthumb'); im.alt = ''; im.src = n.data; im.loading = 'lazy'; it.appendChild(im); }
          else it.appendChild(icon(nodeIcon(n)));

          var nameWrap = el('span', 'byog-os-fname-wrap');
          nameWrap.appendChild(el('span', 'byog-os-fname', base(n.path)));
          if (searchQuery && Ops) {
            nameWrap.appendChild(el('span', 'byog-os-floc', Ops.formatLocation(r.parentPath)));
          }
          it.appendChild(nameWrap);

          // List/Details columns (hidden in Grid view via CSS)
          it.appendChild(el('span', 'byog-os-fcol byog-os-fcol--type', Ops ? Ops.itemTypeLabel(n, FS) : (n.type === 'dir' ? 'Folder' : 'File')));
          it.appendChild(el('span', 'byog-os-fcol byog-os-fcol--size', Ops ? Ops.formatSize(n) : (n.type === 'dir' ? '\u2014' : fmtSize(sizeOf(n)))));
          it.appendChild(el('span', 'byog-os-fcol byog-os-fcol--mtime', Ops ? Ops.formatMtime(n.mtime) : '\u2014'));

          // Drag source
          it.draggable = true;
          it.addEventListener('dragstart', function (e) {
            if (!Ops) return;
            var dragPaths = selSet[n.path] ? selectedPaths() : [n.path];
            if (!selSet[n.path]) { setSingleSel(n.path); paintSel(); }
            Ops.dnd.start(dragPaths, 'files', e);
          });
          it.addEventListener('dragend', function () {
            if (Ops) Ops.dnd.clear();
          });

          // Folder items are also drop targets
          if (n.type === 'dir' && Ops) {
            it.setAttribute('data-byog-drop-dir', n.path);
            Ops.dnd.bindDropTarget(it, n.path, {
              stopPropagation: true,
              onSuccess: handleTransferResult,
              onError: function (err) { fail(app, err); }
            });
          }

          it.addEventListener('click', function (e) {
            if (api.narrow() || e.detail === 0) {
              if (n.type === 'dir') go(n.path); else openNode(n);
              return;
            }
            if (e.shiftKey) rangeSel(n.path);
            else if (e.ctrlKey || e.metaKey) toggleSel(n.path);
            else setSingleSel(n.path);
            paintSel();
          });
          it.addEventListener('dblclick', function () {
            if (n.type === 'dir') go(n.path); else openNode(n);
          });
          it.addEventListener('contextmenu', function (e) {
            e.preventDefault();
            if (!selSet[n.path]) { setSingleSel(n.path); paintSel(); }
            itemMenu(n, e.clientX, e.clientY);
          });
          grid.appendChild(it);
        });
        paintSel();
      }

      function paintSel() {
        var paths = selectedPaths();
        var count = paths.length;
        Array.prototype.forEach.call(grid.querySelectorAll('.byog-os-fitem'), function (x) {
          var p = x.getAttribute('data-path');
          var on = !!selSet[p];
          x.classList.toggle('is-selected', on);
          x.setAttribute('aria-selected', String(on));
        });
        var single = count === 1 ? FS.get(paths[0]) : null;
        bCopy.disabled = count === 0;
        bCut.disabled = count === 0 || paths.some(function (p) { return p === '/' || p === '/Desktop'; });
        bRen.disabled = !single || single.path === '/Desktop';
        bDel.disabled = count === 0 || paths.some(function (p) { return p === '/' || p === '/Desktop'; });
        bDl.disabled = !single || single.type === 'dir';
        paintClipboard();

        var totalVis = visibleNodes.length;
        var summary = totalVis + (totalVis === 1 ? ' item' : ' items');
        if (count === 1 && single) {
          summary += ' \u00b7 ' + base(single.path) + (single.type === 'dir' ? '' : ', ' + fmtSize(sizeOf(single)));
        } else if (count > 1) {
          var totalBytes = 0;
          selectedNodes().forEach(function (n) { if (n.type !== 'dir') totalBytes += sizeOf(n); });
          summary += ' \u00b7 ' + count + ' selected' + (totalBytes ? ' (' + fmtSize(totalBytes) + ')' : '');
        }
        if (!FS.persistent()) summary += ' \u00b7 not saved (storage unavailable)';
        statusText.textContent = summary;
      }

      function copySelected() {
        var paths = selectedPaths();
        if (!paths.length || !Ops) return;
        Ops.clipboard.set('copy', paths);
        paintClipboard();
      }
      function cutSelected() {
        var paths = selectedPaths().filter(function (p) { return p !== '/' && p !== '/Desktop'; });
        if (!paths.length || !Ops) return;
        Ops.clipboard.set('cut', paths);
        paintClipboard();
      }
      function pasteInto(destDir) {
        if (!Ops || !Ops.clipboard.hasItems()) return;
        var clip = Ops.clipboard.get();
        var target = destDir || cwd;
        Ops.performTransfer(FS, clip.paths, target, { mode: clip.mode === 'cut' ? 'move' : 'copy' }).then(function (res) {
          if (clip.mode === 'cut') Ops.clipboard.clear();
          handleTransferResult(res);
        }).catch(function (err) {
          fail(app, err);
        });
      }

      function itemMenu(n, x, y) {
        var paths = selectedPaths();
        var multi = paths.length > 1;
        var hasClip = Ops && Ops.clipboard.hasItems();
        if (multi) {
          api.showMenu(x, y, [
            { label: 'Copy (' + paths.length + ' items)', fn: copySelected },
            { label: 'Cut (' + paths.length + ' items)', fn: cutSelected },
            '-',
            { label: 'Delete (' + paths.length + ' items)', fn: del }
          ], paths.length + ' items selected');
          return;
        }
        var k = kind(n);
        api.showMenu(x, y, [
          { label: k === 'game' ? 'Play in Game Portal' : 'Open', fn: function () { if (n.type === 'dir') go(n.path); else openNode(n); } },
          k === 'game' && { label: 'Edit as text', fn: function () { openNode(n, 'edit'); } },
          k === 'game' && window.__byogOSGameShortcuts && { label: 'Create desktop shortcut', fn: function () { window.__byogOSGameShortcuts.fromFiles(n); } },
          k === 'image' && { label: 'Set as wallpaper', fn: function () { setWallpaper(n); } },
          '-',
          { label: 'Copy', fn: copySelected },
          n.path !== '/Desktop' && { label: 'Cut', fn: cutSelected },
          n.type === 'dir' && hasClip && { label: 'Paste into ' + base(n.path), fn: function () { pasteInto(n.path); } },
          '-',
          n.path !== '/Desktop' && { label: 'Rename', fn: rename },
          { label: 'Duplicate', fn: function () {
            if (Ops) Ops.performTransfer(FS, [n.path], parent(n.path), { mode: 'copy' }).then(handleTransferResult).catch(function (e) { fail(app, e); });
          } },
          n.type !== 'dir' && { label: 'Download', fn: function () { download(n); } },
          n.path !== '/Desktop' && { label: 'Delete', fn: del }
        ], base(n.path));
      }

      function newFolder() {
        dialog(app, { title: 'New folder', value: base(uniqueName(cwd, 'New folder')), ok: 'Create' }).then(function (v) {
          if (v == null) return;
          try { FS.mkdir(norm(checkName(v), cwd)).then(function (n) { setSingleSel(n.path); render(); }).catch(function (e) { fail(app, e); }); } catch (e) { fail(app, e); }
        });
      }
      function newFile() {
        dialog(app, { title: 'New text file', value: base(uniqueName(cwd, 'Untitled.txt')), ok: 'Create' }).then(function (v) {
          if (v == null) return;
          try { var p = norm(checkName(v), cwd); FS.create(p, '', 'text/plain').then(function (n) { setSingleSel(n.path); render(); api.open('editor', { path: n.path }); }).catch(function (e) { fail(app, e); }); } catch (e) { fail(app, e); }
        });
      }
      function rename() {
        var paths = selectedPaths();
        if (paths.length !== 1) return;
        var n = FS.get(paths[0]); if (!n || n.path === '/Desktop') return;
        dialog(app, { title: 'Rename', value: base(n.path), ok: 'Rename' }).then(function (v) {
          if (v == null || v.trim() === base(n.path)) return;
          try { FS.move(n.path, norm(checkName(v), parent(n.path))).then(function (p) { setSingleSel(p); render(); }).catch(function (e) { fail(app, e); }); } catch (e) { fail(app, e); }
        });
      }
      function del() {
        var paths = selectedPaths().filter(function (p) { return p !== '/' && p !== '/Desktop'; });
        if (!paths.length) return;
        var title, text;
        if (paths.length === 1) {
          var n = FS.get(paths[0]); if (!n) return;
          var many = n.type === 'dir' && FS.list(n.path).length;
          title = 'Delete ' + base(n.path) + '?';
          text = many ? 'The folder and everything in it will be deleted from this browser.' : 'It will be deleted from this browser.';
        } else {
          title = 'Delete ' + paths.length + ' items?';
          text = 'All ' + paths.length + ' selected items (and any files inside selected folders) will be deleted from this browser.';
        }
        dialog(app, { title: title, text: text, choices: [{ id: 'del', label: 'Delete', primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (c) {
          if (c !== 'del') return;
          FS.removeMany(paths).then(function () {
            clearSel();
            if (Ops) Ops.clipboard.reconcile(FS);
            render();
            api.notify('Deleted', paths.length === 1 ? base(paths[0]) : paths.length + ' items deleted.', IC.files);
          }).catch(function (e) { fail(app, e); });
        });
      }

      // Wire toolbar & nav buttons
      bBack.addEventListener('click', function () { if (hist && hist.canBack(FS)) go(hist.back(FS), { fromHistory: true }); });
      bFwd.addEventListener('click', function () { if (hist && hist.canForward(FS)) go(hist.forward(FS), { fromHistory: true }); });
      bUp.addEventListener('click', function () { if (cwd !== '/') go(parent(cwd)); });
      bNewF.addEventListener('click', newFolder);
      bNew.addEventListener('click', newFile);
      bCopy.addEventListener('click', copySelected);
      bCut.addEventListener('click', cutSelected);
      bPaste.addEventListener('click', function () { pasteInto(cwd); });
      bRen.addEventListener('click', rename);
      bDel.addEventListener('click', del);
      bDl.addEventListener('click', function () { var paths = selectedPaths(); var n = paths.length === 1 && FS.get(paths[0]); if (n && n.type !== 'dir') download(n); });
      bImp.addEventListener('click', function () { imp.click(); });

      bGrid.addEventListener('click', function () { prefs.view = 'grid'; if (Ops) Ops.savePrefs(prefs); render(); });
      bList.addEventListener('click', function () { prefs.view = 'list'; if (Ops) Ops.savePrefs(prefs); render(); });
      sortSel.addEventListener('change', function () { prefs.sortBy = sortSel.value; if (Ops) Ops.savePrefs(prefs); render(); });
      bSortDir.addEventListener('click', function () { prefs.sortDir = prefs.sortDir === 'asc' ? 'desc' : 'asc'; if (Ops) Ops.savePrefs(prefs); render(); });

      searchIn.addEventListener('input', function () {
        searchQuery = searchIn.value.trim();
        searchClear.hidden = !searchIn.value;
        clearSel();
        render();
      });
      searchIn.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); exitSearch(); grid.focus(); }
      });
      searchClear.addEventListener('click', function () { exitSearch(); searchIn.focus(); });
      bExitSearch.addEventListener('click', function () { exitSearch(); grid.focus(); });

      imp.addEventListener('change', function () {
        var files = Array.prototype.slice.call(imp.files || []), dir = cwd, done = 0;
        files.forEach(function (f) {
          if (f.size > MAX_FILE) { fail(app, new Error(f.name + ' is too big (the limit is 64 MB).')); return; }
          readFile(f).then(function (data) {
            FS.create(uniqueName(dir, f.name), data, f.type || undefined).then(function () {
              done++;
              if (done === 1) api.notify('Imported', f.name + ' was added to ' + (dir === '/' ? 'Home' : base(dir)) + '.', IC.files);
            }).catch(function (e) { fail(app, e); });
          }).catch(function (e) { fail(app, e); });
        });
        imp.value = '';
      });

      function focusItem(p) {
        var x = p && grid.querySelector('[data-path="' + p.replace(/"/g, '\\"') + '"]');
        if (x) x.focus();
      }

      // Keyboard navigation & shortcuts scoped to Files window
      root.addEventListener('keydown', function (e) {
        var tag = e.target && e.target.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
        var mod = e.ctrlKey || e.metaKey;
        var key = e.key;
        if (mod && key.toLowerCase() === 'a') { e.preventDefault(); selectAll(); return; }
        if (mod && key.toLowerCase() === 'c') { e.preventDefault(); copySelected(); return; }
        if (mod && key.toLowerCase() === 'x') { e.preventDefault(); cutSelected(); return; }
        if (mod && key.toLowerCase() === 'v') { e.preventDefault(); if (!searchQuery) pasteInto(cwd); return; }
        if (e.altKey && key === 'ArrowLeft') { e.preventDefault(); if (hist && hist.canBack(FS)) go(hist.back(FS), { fromHistory: true }); return; }
        if (e.altKey && key === 'ArrowRight') { e.preventDefault(); if (hist && hist.canForward(FS)) go(hist.forward(FS), { fromHistory: true }); return; }
        if (key === 'Escape') {
          e.preventDefault();
          if (selectedPaths().length) { clearSel(); paintSel(); }
          else if (searchQuery) exitSearch();
          return;
        }
        if (key === 'Delete') { e.preventDefault(); del(); return; }
        if (key === 'F2') { e.preventDefault(); rename(); return; }
        if (key === 'Backspace' && cwd !== '/') { e.preventDefault(); go(parent(cwd)); return; }
        if (key === 'Enter') {
          var paths = selectedPaths();
          if (paths.length === 1) {
            e.preventDefault();
            var targetNode = FS.get(paths[0]);
            if (targetNode) { if (targetNode.type === 'dir') go(targetNode.path); else openNode(targetNode); }
          }
          return;
        }
        if (key === 'ArrowRight' || key === 'ArrowDown' || key === 'ArrowLeft' || key === 'ArrowUp') {
          if (!visibleNodes.length) return;
          e.preventDefault();
          var order = visibleNodes.map(function (n) { return n.path; });
          var curIdx = focusPath ? order.indexOf(focusPath) : -1;
          var nextIdx;
          if (key === 'ArrowRight' || key === 'ArrowDown') nextIdx = curIdx < 0 ? 0 : Math.min(order.length - 1, curIdx + 1);
          else nextIdx = curIdx < 0 ? 0 : Math.max(0, curIdx - 1);
          var nextPath = order[nextIdx];
          if (e.shiftKey) rangeSel(nextPath);
          else setSingleSel(nextPath);
          paintSel();
          focusItem(nextPath);
        }
      });

      grid.addEventListener('contextmenu', function (e) {
        if (e.target.closest('.byog-os-fitem')) return;
        e.preventDefault();
        var hasClip = Ops && Ops.clipboard.hasItems() && !searchQuery;
        api.showMenu(e.clientX, e.clientY, [
          { label: 'New folder', fn: newFolder },
          { label: 'New text file', fn: newFile },
          { label: 'Import files', fn: function () { imp.click(); } },
          hasClip && '-',
          hasClip && { label: 'Paste', fn: function () { pasteInto(cwd); } },
          visibleNodes.length && '-',
          visibleNodes.length && { label: 'Select all', fn: selectAll }
        ], 'Folder');
      });
      grid.addEventListener('click', function (e) {
        if (!e.target.closest('.byog-os-fitem')) { clearSel(); paintSel(); }
      });

      // Expose clean hook for byog-os-win10.js View tab & external navigation
      root._filesApi = {
        setView: function (v) { prefs.view = v === 'list' ? 'list' : 'grid'; if (Ops) Ops.savePrefs(prefs); render(); },
        getView: function () { return prefs.view; },
        setSort: function (by, dir) {
          if (by) prefs.sortBy = by;
          if (dir) prefs.sortDir = dir;
          if (Ops) Ops.savePrefs(prefs);
          render();
        },
        getPrefs: function () { return { view: prefs.view, sortBy: prefs.sortBy, sortDir: prefs.sortDir }; },
        go: go,
        getCwd: function () { return cwd; },
        getSelectedPaths: function () { return sel ? sel.get() : []; }
      };

      app.onArg = function (arg) {
        if (arg && arg.path) go(arg.path);
        if (arg && arg.action === 'newfolder') FS.ready(newFolder);
      };
      if (Ops) Ops.clipboard.watch(function () { if (app.open) paintClipboard(); });
      FS.watch(function () { if (app.open) render(); });
      FS.ready(render);
    }
  });

  // ======================= Text Editor =======================
  registerApp({
    id: 'editor', title: 'Text Editor', icon: IC.editor, w: 680, h: 480, mimeTypes: ['text/*'], keywords: 'notepad notes write text document txt',
    build: function (app, api) {
      A = api;
      var file = null, dirty = false;
      var root = el('div', 'byog-os-app byog-os-editor');
      var tb = el('div', 'byog-os-toolbar');
      var bNew = button('byog-os-tool', 'New'), bOpen = button('byog-os-tool', 'Open'), bSave = button('byog-os-tool', 'Save'), bAs = button('byog-os-tool', 'Save as');
      bNew.id = 'byog-os-editor-new'; bOpen.id = 'byog-os-editor-open'; bSave.id = 'byog-os-editor-save'; bAs.id = 'byog-os-editor-saveas';
      var name = el('div', 'byog-os-path');
      [bNew, bOpen, bSave, bAs, name].forEach(function (x) { tb.appendChild(x); });
      var ta = el('textarea', 'byog-os-textarea'); ta.id = 'byog-os-editor-text'; ta.spellcheck = true; ta.setAttribute('aria-label', 'Text');
      var status = el('div', 'byog-os-statusbar');
      root.appendChild(tb); root.appendChild(ta); root.appendChild(status);
      app.body.appendChild(root);
      function paint() {
        name.textContent = (file ? base(file) : 'Untitled') + (dirty ? ' \u2022 edited' : '');
        app.frame.querySelector('.byog-os-titletext').textContent = (dirty ? '\u2022 ' : '') + (file ? base(file) : 'Untitled') + ' \u2013 Text Editor';
        var t = ta.value, words = (t.match(/\S+/g) || []).length;
        status.textContent = words + (words === 1 ? ' word' : ' words') + ' \u00b7 ' + t.length + ' characters' + (file ? ' \u00b7 ' + file : '');
      }
      function load(p) { var n = FS.get(p); if (!n) return fail(app, new Error('That file no longer exists.')); file = p; ta.value = /^data:/.test(n.data || '') ? '' : (n.data || ''); dirty = false; paint(); ta.focus(); }
      function guard() { return dirty ? dialog(app, { title: 'Save changes?', text: (file ? base(file) : 'This document') + ' has changes that aren\u2019t saved.', choices: [{ id: 'save', label: 'Save', primary: true }, { id: 'discard', label: 'Don\u2019t save', danger: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (c) { return c === 'save' ? save().then(function (ok) { return ok; }) : c === 'discard'; }) : Promise.resolve(true); }
      function save(as) {
        if (file && !as) {
          try { return FS.write(file, ta.value, 'text/plain').then(function () { dirty = false; paint(); api.notify('Saved', base(file), IC.editor); return true; }).catch(function (e) { fail(app, e); return false; }); } catch (e) { fail(app, e); return Promise.resolve(false); }
        }
        return dialog(app, { title: 'Save as', text: 'Name it, or type a path such as /Documents/notes.txt.', value: file || base(uniqueName('/Documents', 'Untitled.txt')), ok: 'Save' }).then(function (v) {
          if (v == null) return false;
          var p = norm(v, '/Documents');
          try {
            if (FS.get(p) && p !== file && FS.get(p).type === 'dir') throw new Error(base(p) + ' is a folder.');
            return FS.write(p, ta.value, 'text/plain').then(function () { file = p; dirty = false; paint(); api.notify('Saved', base(p), IC.editor); return true; }).catch(function (e) { fail(app, e); return false; });
          } catch (e) { fail(app, e); return false; }
        });
      }
      function pick() {
        var texts = FS.all().filter(function (n) { var k = kind(n); return k === 'text' || k === 'game'; }).sort(function (a, b) { return a.path.localeCompare(b.path); });
        var choices = texts.slice(0, 30).map(function (n, i) { return { id: n.path, label: n.path, primary: i === 0 }; });
        choices.push({ id: 'cancel', label: 'Cancel' });
        dialog(app, { title: 'Open a file', text: texts.length ? 'Text files in your desktop files:' : 'There are no text files yet.', choices: choices }).then(function (c) { if (c && c !== 'cancel') guard().then(function (ok) { if (ok) load(c); }); });
      }
      ta.addEventListener('input', function () { if (!dirty) { dirty = true; } paint(); });
      ta.addEventListener('keydown', function (e) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') { e.preventDefault(); save(e.shiftKey); }
        else if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey) { e.preventDefault(); var s0 = ta.selectionStart; ta.setRangeText('  ', s0, ta.selectionEnd, 'end'); dirty = true; paint(); }
      });
      bNew.addEventListener('click', function () { guard().then(function (ok) { if (ok) { file = null; ta.value = ''; dirty = false; paint(); ta.focus(); } }); });
      bOpen.addEventListener('click', pick);
      bSave.addEventListener('click', function () { save(); });
      bAs.addEventListener('click', function () { save(true); });
      app.beforeClose = function () {
        if (!dirty) return true;
        guard().then(function (ok) { if (ok) { dirty = false; api.close('editor', true); } });
        return false;
      };
      app.onClose = function () { file = null; ta.value = ''; dirty = false; paint(); };
      app.onArg = function (arg) {
        FS.ready(function () {
          if (arg && arg.path && arg.path !== file) guard().then(function (ok) { if (ok) load(arg.path); });
          else if (arg && arg.action === 'new') guard().then(function (ok) { if (ok) { file = null; ta.value = ''; dirty = false; paint(); ta.focus(); } });
        });
      };
      paint();
    }
  });

  // ======================= Photos =======================
  registerApp({
    id: 'photos', title: 'Photos', icon: IC.photos, w: 760, h: 520, mimeTypes: ['image/*', 'video/*'], keywords: 'pictures images gallery viewer wallpaper videos recordings screenshots',
    build: function (app, api) {
      A = api;
      var list = [], cur = -1;
      var root = el('div', 'byog-os-app byog-os-photos');
      var tb = el('div', 'byog-os-toolbar');
      var bBack = button('byog-os-tool', 'All photos'), bPrev = button('byog-os-tool', '\u2039', 'Previous photo'), bNext = button('byog-os-tool', '\u203a', 'Next photo');
      var title = el('div', 'byog-os-path'), bWall = button('byog-os-tool', 'Set as wallpaper'), bImp = button('byog-os-tool', 'Import');
      bBack.id = 'byog-os-photos-back'; bWall.id = 'byog-os-photos-wall'; bNext.id = 'byog-os-photos-next';
      var imp = el('input'); imp.type = 'file'; imp.accept = 'image/*'; imp.multiple = true; imp.hidden = true;
      [bBack, bPrev, bNext, title, bWall, bImp, imp].forEach(function (x) { tb.appendChild(x); });
      var grid = el('div', 'byog-os-photos-grid');
      var view = el('div', 'byog-os-photos-view'); view.hidden = true;
      var big = el('img', 'byog-os-photos-img'); big.alt = '';
      view.appendChild(big);
      var film = null, filmOf = ''; // the video being shown, and which file it is
      function dropFilm() { if (film) { film.pause(); URL.revokeObjectURL(film.src); film.remove(); film = null; filmOf = ''; } }
      big.title = 'Click to zoom';
      big.addEventListener('click', function () { var z = !view.classList.contains('is-zoom'); view.classList.toggle('is-zoom', z); big.title = z ? 'Click to fit' : 'Click to zoom'; });
      root.appendChild(tb); root.appendChild(grid); root.appendChild(view);
      app.body.appendChild(root);
      function collect() { list = FS.all().filter(function (n) { return kind(n) === 'image' || isVideo(n); }).sort(function (a, b) { return a.path.localeCompare(b.path); }); }
      function render() {
        collect();
        var viewing = cur >= 0 && list[cur], video = viewing && isVideo(viewing), mark = video ? viewing.id + '|' + viewing.mtime : '';
        if (filmOf !== mark) dropFilm(); // another file changing must not restart it
        grid.hidden = !!viewing; view.hidden = !viewing;
        bBack.hidden = bPrev.hidden = bNext.hidden = bWall.hidden = !viewing;
        if (video) bWall.hidden = true;
        big.hidden = !!video;
        if (viewing) {
          view.classList.remove('is-zoom');
          if (!video) { big.src = list[cur].data; big.alt = base(list[cur].path); }
          else if (!film) {
            film = el('video', 'byog-os-photos-video'); film.controls = true; film.playsInline = true;
            film.setAttribute('data-title', base(viewing.path)); film.setAttribute('aria-label', base(viewing.path));
            film.src = URL.createObjectURL(toBlob(viewing)); filmOf = mark; view.appendChild(film);
          }
          title.textContent = base(list[cur].path) + ' (' + (cur + 1) + ' of ' + list.length + ')';
          return;
        }
        title.textContent = list.length + (list.length === 1 ? ' photo' : ' photos');
        grid.textContent = '';
        if (!list.length) grid.appendChild(el('p', 'byog-os-empty', 'No pictures yet. Use Import to add some from your device.'));
        list.forEach(function (n, i) {
          var b = button('byog-os-photo', null, base(n.path));
          var im = isVideo(n) ? icon(SYM.video) : el('img');
          if (!isVideo(n)) { im.src = n.data; im.alt = ''; im.loading = 'lazy'; }
          b.appendChild(im); b.appendChild(el('span', '', base(n.path)));
          b.addEventListener('click', function () { cur = i; render(); });
          b.addEventListener('contextmenu', function (e) { e.preventDefault(); api.showMenu(e.clientX, e.clientY, [{ label: 'View', fn: function () { cur = i; render(); } }, isVideo(n) ? null : { label: 'Set as wallpaper', fn: function () { setWallpaper(n); } }, { label: 'Show in Files', fn: function () { api.open('files', { path: parent(n.path) }); } }], base(n.path)); });
          grid.appendChild(b);
        });
      }
      function step(d) { if (!list.length) return; cur = (cur + d + list.length) % list.length; render(); }
      bBack.addEventListener('click', function () { cur = -1; render(); });
      bPrev.addEventListener('click', function () { step(-1); });
      bNext.addEventListener('click', function () { step(1); });
      bWall.addEventListener('click', function () { if (list[cur]) setWallpaper(list[cur]); });
      bImp.addEventListener('click', function () { imp.click(); });
      imp.addEventListener('change', function () {
        Array.prototype.slice.call(imp.files || []).forEach(function (f) {
          if (f.size > MAX_FILE) { fail(app, new Error(f.name + ' is too big (the limit is 64 MB).')); return; }
          readFile(f).then(function (d) { return FS.create(uniqueName('/Pictures', f.name), d, f.type); }).catch(function (e) { fail(app, e); });
        });
        imp.value = '';
      });
      root.tabIndex = -1;
      root.addEventListener('keydown', function (e) {
        if (cur < 0) return;
        if (e.key === 'ArrowRight') { e.preventDefault(); step(1); } else if (e.key === 'ArrowLeft') { e.preventDefault(); step(-1); }
        else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cur = -1; render(); }
      });
      app.onArg = function (arg) {
        FS.ready(function () { collect(); if (arg && arg.path) { cur = list.findIndex(function (n) { return n.path === arg.path; }); render(); root.focus({ preventScroll: true }); } });
      };
      app.onClose = function () { cur = -1; dropFilm(); };
      FS.watch(function () { if (app.open) { var p = list[cur] && list[cur].path; collect(); cur = p ? list.findIndex(function (n) { return n.path === p; }) : -1; render(); } });
      FS.ready(render);
    }
  });

  // ======================= Terminal =======================
  registerApp({
    id: 'terminal', title: 'Terminal', icon: IC.terminal, w: 680, h: 420, keywords: 'command line shell console prompt cli',
    build: function (app, api) {
      A = api;
      var cwd = '/', hist = [], hi = 0;
      var root = el('div', 'byog-os-app byog-os-term');
      var out = el('div', 'byog-os-term-out'); out.setAttribute('role', 'log'); out.setAttribute('aria-live', 'polite');
      var line = el('form', 'byog-os-term-line');
      var ps = el('span', 'byog-os-term-ps');
      var inp = el('input', 'byog-os-term-in'); inp.id = 'byog-os-term-input'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', 'Command'); inp.setAttribute('autocapitalize', 'off');
      line.appendChild(ps); line.appendChild(inp);
      root.appendChild(out); root.appendChild(line);
      app.body.appendChild(root);
      root.addEventListener('click', function () { if (!window.getSelection || !String(window.getSelection())) inp.focus(); });
      function who() { var u = api.user(); return u && u.username ? String(u.username) : 'guest'; }
      function prompt() { return who() + '@uiohjo:' + (cwd === '/' ? '~' : '~' + cwd) + '$'; }
      function print(t, cls) { var d = el('div', 'byog-os-term-row' + (cls ? ' ' + cls : ''), t); out.appendChild(d); out.scrollTop = out.scrollHeight; }
      function paintPs() { ps.textContent = prompt() + ' '; }
      function need(a, n, usage) { if (a.length < n) throw new Error('usage: ' + usage); }
      function dir(p) { var n = FS.get(p); if (!n) throw new Error(base(p) + ': no such file or folder'); return n; }
      var CMDS = {
        help: ['help', 'list the commands', function () {
          Object.keys(CMDS).forEach(function (k) { print('  ' + (CMDS[k][0] + '                    ').slice(0, 22) + CMDS[k][1]); });
          print('Files are the same ones the Files program shows. This is a pretend shell; nothing runs on your computer.');
        }],
        ls: ['ls [folder]', 'list a folder', function (a) {
          var p = norm(a[0] || '.', cwd), n = dir(p);
          if (n.type !== 'dir') { print(base(p)); return; }
          var l = FS.list(p);
          if (!l.length) return;
          print(l.map(function (x) { return base(x.path) + (x.type === 'dir' ? '/' : ''); }).join('   '));
        }],
        cd: ['cd [folder]', 'change folder', function (a) { var p = norm(a[0] || '~', cwd), n = dir(p); if (n.type !== 'dir') throw new Error(base(p) + ': not a folder'); cwd = p; }],
        pwd: ['pwd', 'show the current folder', function () { print(cwd); }],
        cat: ['cat <file>', 'show a text file', function (a) {
          need(a, 1, 'cat <file>'); var n = dir(norm(a[0], cwd));
          if (n.type === 'dir') throw new Error(a[0] + ': is a folder');
          if (/^data:/.test(n.data || '')) throw new Error(a[0] + ': not a text file (try: open ' + a[0] + ')');
          String(n.data || '').split('\n').forEach(function (l) { print(l); });
        }],
        echo: ['echo <text> [> file]', 'print text, or write it to a file', function (a, raw) {
          var m = raw.match(/^(.*?)(>>?)\s*(\S+)\s*$/);
          if (!m) { print(raw); return; }
          var p = norm(m[3], cwd), prev = FS.get(p), text = m[1].replace(/^\s*["']?|["']?\s*$/g, '');
          return FS.write(p, (m[2] === '>>' && prev && prev.data && !/^data:/.test(prev.data) ? prev.data + '\n' : '') + text, 'text/plain');
        }],
        touch: ['touch <file>', 'make an empty file', function (a) { need(a, 1, 'touch <file>'); return Promise.all(a.map(function (x) { var p = norm(x, cwd); return !FS.get(p) ? FS.create(p, '', 'text/plain') : Promise.resolve(); })); }],
        mkdir: ['mkdir <folder>', 'make a folder', function (a) { need(a, 1, 'mkdir <folder>'); return Promise.all(a.map(function (x) { return FS.mkdir(norm(x, cwd)); })); }],
        rm: ['rm [-r] <path>', 'delete a file (-r for folders)', function (a) {
          var r = a[0] === '-r' || a[0] === '-rf'; if (r) a = a.slice(1);
          need(a, 1, 'rm [-r] <path>');
          return Promise.all(a.map(function (x) { var p = norm(x, cwd), n = dir(p); if (n.type === 'dir' && !r) throw new Error(x + ': is a folder (use rm -r)'); return FS.remove(p, true).then(function () { if (cwd === p || cwd.indexOf(p + '/') === 0) cwd = parent(p); }); }));
        }],
        mv: ['mv <from> <to>', 'move or rename', function (a) { need(a, 2, 'mv <from> <to>'); return FS.move(norm(a[0], cwd), norm(a[1], cwd)); }],
        cp: ['cp <from> <to>', 'copy', function (a) { need(a, 2, 'cp <from> <to>'); return FS.move(norm(a[0], cwd), norm(a[1], cwd), true); }],
        tree: ['tree', 'show folders and files below here', function () {
          (function walk(p, pad) { FS.list(p).forEach(function (n) { print(pad + base(n.path) + (n.type === 'dir' ? '/' : '')); if (n.type === 'dir') walk(n.path, pad + '  '); }); })(cwd, '');
        }],
        open: ['open <file|program>', 'open a file or a program', function (a) {
          need(a, 1, 'open <file|program>');
          var p = norm(a[0], cwd), n = FS.get(p);
          if (n) { openNode(n); return; }
          var q = a.join(' ').toLowerCase(), hit = api.programs().filter(function (x) { return x.id === q || x.title.toLowerCase() === q || x.title.toLowerCase().split(' ')[0] === q; })[0];
          if (!hit) throw new Error(a[0] + ': no such file or program');
          api.open(hit.id);
        }],
        edit: ['edit <file>', 'open a file in Text Editor', function (a) { need(a, 1, 'edit <file>'); var p = norm(a[0], cwd); return (!FS.get(p) ? FS.create(p, '', 'text/plain') : Promise.resolve()).then(function () { api.open('editor', { path: p }); }); }],
        date: ['date', 'show the date and time', function () { print(new Date().toString()); }],
        whoami: ['whoami', 'show who is signed in', function () { print(who()); }],
        uname: ['uname', 'show the system name', function () { print('Uiohjo OS (browser desktop) on ' + (navigator.platform || 'the web')); }],
        history: ['history', 'show earlier commands', function () { hist.forEach(function (c, i) { print('  ' + (i + 1) + '  ' + c); }); }],
        clear: ['clear', 'clear the screen', function () { out.textContent = ''; }]
      };
      function run(raw) {
        raw = raw.trim();
        print(prompt() + ' ' + raw, 'is-cmd');
        if (!raw) return;
        hist.push(raw); if (hist.length > 100) hist.shift(); hi = hist.length;
        var sp = raw.indexOf(' '), cmd = (sp < 0 ? raw : raw.slice(0, sp)).toLowerCase(), rest = sp < 0 ? '' : raw.slice(sp + 1).trim();
        var args = (rest.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(function (x) { return x.replace(/^["']|["']$/g, ''); });
        var c = CMDS[cmd];
        if (!c) { print(cmd + ': command not found. Type help for the list.', 'is-err'); return; }
        try { Promise.resolve(c[2](args, rest)).then(paintPs).catch(function (e) { print(cmd + ': ' + (e && e.message ? e.message : e), 'is-err'); paintPs(); }); }
        catch (e) { print(cmd + ': ' + (e && e.message ? e.message : e), 'is-err'); paintPs(); }
      }
      line.addEventListener('submit', function (e) { e.preventDefault(); var v = inp.value; inp.value = ''; run(v); paintPs(); });
      inp.addEventListener('keydown', function (e) {
        if (e.key === 'ArrowUp') { e.preventDefault(); if (hi > 0) { hi--; inp.value = hist[hi]; } }
        else if (e.key === 'ArrowDown') { e.preventDefault(); if (hi < hist.length) { hi++; inp.value = hist[hi] || ''; } }
        else if (e.key === 'Tab') {
          e.preventDefault();
          var parts = inp.value.split(' '), last = parts[parts.length - 1];
          if (parts.length === 1) { var cm = Object.keys(CMDS).filter(function (k) { return k.indexOf(last) === 0; }); if (cm.length === 1) inp.value = cm[0] + ' '; else if (cm.length) print(cm.join('   ')); return; }
          var d = last.lastIndexOf('/'), dirp = norm(d >= 0 ? last.slice(0, d + 1) || '/' : '.', cwd), pre = d >= 0 ? last.slice(d + 1) : last;
          var m = FS.get(dirp) ? FS.list(dirp).filter(function (n) { return base(n.path).toLowerCase().indexOf(pre.toLowerCase()) === 0; }) : [];
          if (m.length === 1) { parts[parts.length - 1] = (d >= 0 ? last.slice(0, d + 1) : '') + base(m[0].path) + (m[0].type === 'dir' ? '/' : ''); inp.value = parts.join(' '); }
          else if (m.length) print(m.map(function (n) { return base(n.path); }).join('   '));
        }
        else if (e.key.toLowerCase() === 'l' && e.ctrlKey) { e.preventDefault(); out.textContent = ''; }
      });
      app.onArg = function () {};
      var greeted = false;
      var oldLaunch = app.launch;
      app.onOpen = function () {
        if (!greeted) { greeted = true; print('Uiohjo OS terminal. Type help to see the commands.'); }
        paintPs(); setTimeout(function () { inp.focus({ preventScroll: true }); }, 0);
      };
      paintPs();
      app._run = run; // used by the local tests only
    }
  });

  // ======================= Calculator =======================
  registerApp({
    id: 'calculator', title: 'Calculator', icon: IC.calc, w: 320, h: 470, keywords: 'calc math numbers add sum',
    build: function (app, api) {
      A = api; app.minW = 260; app.minH = 380;
      var cur = '0', acc = null, op = null, fresh = true, expr = '';
      var root = el('div', 'byog-os-app byog-os-calc');
      root.tabIndex = 0;
      var ex = el('div', 'byog-os-calc-expr'); ex.setAttribute('aria-hidden', 'true');
      var disp = el('output', 'byog-os-calc-disp', '0'); disp.id = 'byog-os-calc-display'; disp.setAttribute('aria-live', 'polite');
      var pad = el('div', 'byog-os-calc-pad');
      root.appendChild(ex); root.appendChild(disp); root.appendChild(pad);
      app.body.appendChild(root);
      var SYM = { '+': '+', '-': '\u2212', '*': '\u00d7', '/': '\u00f7' };
      function fmt(n) {
        if (!isFinite(n)) return 'Error';
        var s = String(Number(n.toPrecision(12)));
        if (s.length > 14) s = n.toExponential(8).replace(/\.?0+e/, 'e');
        return s;
      }
      function calc(a, o, b) { return o === '+' ? a + b : o === '-' ? a - b : o === '*' ? a * b : b === 0 ? NaN : a / b; }
      function paint() { disp.textContent = cur; ex.textContent = expr; }
      function press(k) {
        if (cur === 'Error' && k !== 'C') { cur = '0'; acc = null; op = null; fresh = true; expr = ''; }
        if (/^[0-9]$/.test(k)) { if (fresh) { cur = k; fresh = false; } else if (cur.replace(/[-.]/g, '').length < 15) cur = cur === '0' ? k : cur === '-0' ? '-' + k : cur + k; }
        else if (k === '.') { if (fresh) { cur = '0.'; fresh = false; } else if (cur.indexOf('.') < 0) cur += '.'; }
        else if (SYM[k]) {
          if (op && !fresh) { cur = fmt(calc(acc, op, parseFloat(cur))); }
          acc = parseFloat(cur); op = k; fresh = true; expr = cur === 'Error' ? '' : cur + ' ' + SYM[k];
          if (cur === 'Error') { acc = null; op = null; }
        }
        else if (k === '=') {
          if (op) { var b = parseFloat(cur); expr = fmt(acc) + ' ' + SYM[op] + ' ' + fmt(b) + ' ='; cur = fmt(calc(acc, op, b)); acc = null; op = null; fresh = true; }
        }
        else if (k === 'C') { cur = '0'; acc = null; op = null; fresh = true; expr = ''; }
        else if (k === 'back') { if (!fresh) { cur = cur.length > 1 && cur !== '-0' ? cur.slice(0, -1) : '0'; if (cur === '-') cur = '0'; } }
        else if (k === 'neg') { cur = cur.charAt(0) === '-' ? cur.slice(1) : (cur === '0' ? cur : '-' + cur); }
        else if (k === '%') { cur = fmt(parseFloat(cur) / 100); fresh = true; }
        paint();
      }
      [['C', 'C', 'fn'], ['neg', '\u00b1', 'fn'], ['%', '%', 'fn'], ['/', '\u00f7', 'op'],
       ['7', '7'], ['8', '8'], ['9', '9'], ['*', '\u00d7', 'op'],
       ['4', '4'], ['5', '5'], ['6', '6'], ['-', '\u2212', 'op'],
       ['1', '1'], ['2', '2'], ['3', '3'], ['+', '+', 'op'],
       ['back', '\u232b', 'fn'], ['0', '0'], ['.', '.'], ['=', '=', 'eq']].forEach(function (k) {
        var b = button('byog-os-calc-key' + (k[2] ? ' is-' + k[2] : ''), k[1], k[0] === 'back' ? 'Backspace' : k[0] === 'neg' ? 'Change sign' : k[0] === 'C' ? 'Clear' : null);
        b.setAttribute('data-key', k[0]);
        b.addEventListener('click', function () { press(k[0]); });
        pad.appendChild(b);
      });
      root.addEventListener('keydown', function (e) {
        if (e.ctrlKey || e.metaKey || e.altKey) return;
        var k = e.key, map = { Enter: '=', '=': '=', Backspace: 'back', Escape: 'C', Delete: 'C', ',': '.', x: '*', X: '*' };
        k = map[k] || k;
        if (/^[0-9]$/.test(k) || SYM[k] || k === '.' || k === '=' || k === 'C' || k === 'back' || k === '%') {
          e.preventDefault(); if (e.key === 'Escape') e.stopPropagation(); press(k);
        }
      });
      app.onOpen = function () { setTimeout(function () { root.focus({ preventScroll: true }); }, 0); };
      paint();
    }
  });

  // ======================= Settings =======================
  registerApp({
    id: 'settings', title: 'Settings', icon: IC.settings, w: 560, h: 560, group: 'system', keywords: 'preferences options theme wallpaper sound clock notifications personalize control panel dark light',
    build: function (app, api) {
      A = api;
      var root = el('div', 'byog-os-app byog-os-settings');
      app.body.appendChild(root);
      function section(t) { var s = el('section', 'byog-os-set-sec'); s.appendChild(el('h3', '', t)); root.appendChild(s); return s; }
      function check(sec, id, label, get, set) {
        var l = el('label', 'byog-os-check'), i = el('input'); i.type = 'checkbox'; i.id = id;
        l.appendChild(i); l.appendChild(el('span', '', label)); sec.appendChild(l);
        i.addEventListener('change', function () { set(i.checked); });
        syncers.push(function () { i.checked = !!get(); });
        return i;
      }
      function radios(sec, name, label, opts, get, set) {
        var g = el('div', 'byog-os-radios'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label);
        opts.forEach(function (o) {
          var l = el('label', 'byog-os-radio'), i = el('input'); i.type = 'radio'; i.name = name; i.value = o.id; i.id = 'byog-os-set-' + name + '-' + o.id;
          l.appendChild(i); l.appendChild(el('span', '', o.label)); g.appendChild(l);
          i.addEventListener('change', function () { if (i.checked) set(o.id); });
        });
        sec.appendChild(el('p', 'byog-os-set-label', label)); sec.appendChild(g);
        syncers.push(function () { var v = get(); Array.prototype.forEach.call(g.querySelectorAll('input'), function (i) { i.checked = i.value === v; }); });
      }
      var syncers = [];
      var s1 = section('Appearance');
      radios(s1, 'mode', 'Theme (also changes the Game Portal page)', [{ id: 'dark', label: 'Dark' }, { id: 'light', label: 'Light' }, { id: 'auto', label: 'Automatic (follows this device)' }],
        function () { return themes.mode(); }, function (v) { themes.setMode(v); sync(); });
      var themes = window.BYOG_OS_KERNEL.themes, look = el('div');
      s1.appendChild(look);
      themes.settingsUI(look, syncers);
      radios(s1, 'fxmotion', 'Animations', [{ id: 'none', label: 'Off' }, { id: 'subtle', label: 'Quick' }, { id: 'full', label: 'Full' }],
        function () { return api.get('a11y.animationIntensity', 'full'); }, function (v) { api.set('a11y.animationIntensity', v); });
      var wallOpts = api.walls.slice();
      wallOpts.push({ id: 'photo', label: 'Photo' });
      radios(s1, 'wall', 'Wallpaper', wallOpts, function () { return api.get('wall', 'glow'); }, function (v) {
        if (v === 'photo') {
          var n = FS.get(api.get('wallPath', ''));
          if (!n) { sync(); api.open('photos'); api.notify('Pick a photo', 'Open a picture in Photos and choose Set as wallpaper.', IC.photos); return; }
          api.setWallImage(n.data);
        }
        showPictureWall();
        api.set('wall', v);
      });
      var up = button('byog-os-btn byog-os-btn--ghost', 'Upload a wallpaper picture');
      up.id = 'byog-os-set-wallupload';
      var upIn = el('input'); upIn.type = 'file'; upIn.accept = 'image/*'; upIn.hidden = true;
      up.addEventListener('click', function () { upIn.click(); });
      upIn.addEventListener('change', function () {
        var f = upIn.files && upIn.files[0]; upIn.value = '';
        if (!f) return;
        if (f.size > MAX_FILE) { fail(app, new Error(f.name + ' is too big (the limit is 64 MB).')); return; }
        readFile(f).then(function (d) { return new Promise(function (resolve) { FS.ready(function () { resolve(FS.create(uniqueName('/Pictures', f.name), d, f.type)); }); }); }).then(function (n) { setWallpaper(n); }).catch(function (e) { fail(app, e); });
      });
      s1.appendChild(up); s1.appendChild(upIn);
      window.BYOG_OS_KERNEL.studio.settingsUI({ section: section, radios: radios, check: check, syncers: syncers, api: api, fs: FS, fail: function (e) { fail(app, e); }, readFile: readFile, uniqueName: uniqueName, max: MAX_FILE });
      window.BYOG_OS_KERNEL.looks.settingsUI({ section: section, syncers: syncers, app: app, fail: function (e) { fail(app, e); } });
      var s2 = section('Sound');
      s2.appendChild(el('p', 'byog-os-set-note', 'Volume of desktop sounds and audio files on this device. Games and Spotify have their own.'));
      s2.appendChild(window.BYOG_OS_KERNEL.quick.volumeRow('byog-os-set-volume'));
      check(s2, 'byog-os-set-sfx', 'Sound effects for windows and menus', api.sfxOn, function (v) { api.setSfx(v); });
      window.BYOG_OS_KERNEL.sounds.settingsUI(s2, { radios: radios, syncers: syncers, fs: FS, fail: function (e) { fail(app, e); }, readFile: readFile, uniqueName: uniqueName, max: MAX_FILE });
      var s3 = section('Clock');
      check(s3, 'byog-os-set-clock24', 'Use 24-hour time', function () { return api.get('clock24', false); }, function (v) { api.set('clock24', v); });
      check(s3, 'byog-os-set-widget', 'Show the clock and welcome card on the desktop', function () { return api.get('widget', true) !== false; }, function (v) { api.set('widget', v); });
      var s4 = section('Notifications');
      check(s4, 'byog-os-set-dnd', 'Do not disturb (keep them in the notification center, no pop-ups)', function () { return api.get('dnd', false); }, function (v) { api.set('dnd', v); });
      var test = button('byog-os-btn byog-os-btn--ghost', 'Send a test notification');
      test.addEventListener('click', function () { api.notify('Test notification', 'Notifications show here and in the bell menu.', IC.settings); });
      s4.appendChild(test);
      var sFocus = section('Focus modes');
      if (window.BYOG_OS_KERNEL && window.BYOG_OS_KERNEL.notify) {
        var ruleBox = el('div', 'byog-os-nrules'), focusBox = el('div');
        s4.appendChild(ruleBox); sFocus.appendChild(focusBox);
        window.BYOG_OS_KERNEL.notify.settingsUI(ruleBox, focusBox);
      }
      var s5 = section('Desktop');
      var arr = button('byog-os-btn byog-os-btn--ghost', 'Arrange desktop icons');
      arr.addEventListener('click', function () { api.resetIcons(); if (window.BYOG_OS_KERNEL && window.BYOG_OS_KERNEL.desktop) window.BYOG_OS_KERNEL.desktop.arrangeIcons('name'); });
      s5.appendChild(arr);
      (function () {
        var OS = window.BYOG_OS_KERNEL;
        if (!OS || !OS.prefs) return;
        radios(s5, 'deskIconSize', 'Desktop icon size', [
          { id: 'small', label: 'Small' }, { id: 'medium', label: 'Medium' }, { id: 'large', label: 'Large' }
        ], function () { return OS.prefs.get('desktop.iconSize', 'medium'); }, function (v) { if (OS.desktop) OS.desktop.setIconSize(v); });
        check(s5, 'byog-os-set-showicons', 'Show desktop icons', function () { return OS.prefs.get('desktop.showIcons', true) !== false; }, function (v) { if (OS.desktop) OS.desktop.setShowIcons(v); });
        radios(s5, 'wallMode', 'Wallpaper mode', [
          { id: 'preset', label: 'Preset' }, { id: 'solid', label: 'Solid Color' }, { id: 'gradient', label: 'Gradient' }, { id: 'slideshow', label: 'Slideshow' }
        ], function () { return OS.prefs.get('desktop.wallpaperMode', 'preset'); }, function (v) { if (OS.desktop) OS.desktop.setWallpaper({ mode: v }); });
        var wRow = el('div', 'byog-os-set-row');
        var addClk = button('byog-os-btn byog-os-btn--ghost', '+ Clock Widget');
        addClk.addEventListener('click', function () { if (OS.desktop) OS.desktop.addWidget('clock'); });
        var addStk = button('byog-os-btn byog-os-btn--ghost', '+ Sticky Note');
        addStk.addEventListener('click', function () { if (OS.desktop) OS.desktop.addWidget('sticky'); });
        var saveLay = button('byog-os-btn byog-os-btn--ghost', 'Save Layout Profile');
        saveLay.addEventListener('click', function () {
          if (OS.desktop) OS.desktop.saveLayout('Profile ' + new Date().toLocaleTimeString()).then(function (s) {
            api.notify('Layout saved', 'Saved desktop layout "' + s.name + '".', IC.settings);
          });
        });
        wRow.appendChild(addClk); wRow.appendChild(addStk); wRow.appendChild(saveLay);
        s5.appendChild(wRow);

        var sDock = section('Dock & Launcher');
        radios(sDock, 'dockStyle', 'Dock style (this device)', [{ id: 'taskbar', label: 'Taskbar' }, { id: 'floating', label: 'Floating Dock' }, { id: 'compact', label: 'Compact bar' }],
          function () { return OS.prefs.get('dock.style', 'taskbar'); }, function (v) { OS.launcher.setDockStyle(v); });
        radios(sDock, 'dockPos', 'Dock position', [
          { id: 'bottom', label: 'Bottom' }, { id: 'left', label: 'Left' }, { id: 'right', label: 'Right' }, { id: 'top', label: 'Top' }
        ], function () { return OS.prefs.get('dock.position', 'bottom'); }, function (v) { if (OS.launcher) OS.launcher.setDockPosition(v); });
        radios(sDock, 'dockSize', 'Dock size', [
          { id: 'small', label: 'Small' }, { id: 'medium', label: 'Medium' }, { id: 'large', label: 'Large' }
        ], function () { return OS.prefs.get('dock.size', 'medium'); }, function (v) { if (OS.launcher) OS.launcher.setDockSize(v); });
        radios(sDock, 'dockDensity', 'Space between Dock icons', [{ id: 'tight', label: 'Tight' }, { id: 'normal', label: 'Normal' }, { id: 'roomy', label: 'Roomy' }],
          function () { return OS.prefs.get('dock.density', 'normal'); }, function (v) { OS.prefs.set('dock.density', v); });
        OS.studio.dockUI(sDock, syncers);
        check(sDock, 'byog-os-set-dockhide', 'Auto-hide Dock', function () { return !!OS.prefs.get('dock.autoHide', false); }, function (v) { if (OS.launcher) OS.launcher.setDockAutoHide(v); });
        check(sDock, 'byog-os-set-dockmag', 'Dock icon magnification', function () { return !!OS.prefs.get('dock.magnify', false); }, function (v) { if (OS.launcher) OS.launcher.setDockMagnify(v); });

        var sSearch = section('Search');
        radios(sSearch, 'searchEngine', 'Web search engine', [
          { id: 'duckduckgo', label: 'DuckDuckGo' }, { id: 'google', label: 'Google' }, { id: 'bing', label: 'Bing' }
        ], function () { return OS.prefs.get('search.webEngine', 'duckduckgo'); }, function (v) { OS.prefs.set('search.webEngine', v); });
        var clrHist = button('byog-os-btn byog-os-btn--ghost', 'Clear search history');
        clrHist.addEventListener('click', function () { if (OS.search) { OS.search.clearHistory(); api.notify('Search history cleared', 'Your local search history was cleared.', IC.settings); } });
        sSearch.appendChild(clrHist);
      })();
      var sA11y = section('Accessibility');
      (function () {
        var OS = window.BYOG_OS_KERNEL;
        function pGet(k, d) { return OS && OS.prefs ? OS.prefs.get(k, d) : api.get(k, d); }
        function pSet(k, v) { if (OS && OS.prefs) OS.prefs.set(k, v); else api.set(k, v); }
        function range(id, label, key, min, max, step) {
          sA11y.appendChild(el('p', 'byog-os-set-label', label));
          var row = el('div', 'byog-os-range-row');
          var inp = el('input');
          inp.type = 'range'; inp.id = id; inp.min = String(min); inp.max = String(max); inp.step = String(step);
          inp.setAttribute('aria-label', label);
          var val = el('span', 'byog-os-range-val', '100%');
          inp.addEventListener('input', function () {
            var n = Number(inp.value);
            val.textContent = n + '%';
            pSet(key, n);
          });
          row.appendChild(inp); row.appendChild(val);
          sA11y.appendChild(row);
          syncers.push(function () {
            var cur = Number(pGet(key, 100)) || 100;
            inp.value = String(cur);
            val.textContent = cur + '%';
          });
        }
        check(sA11y, 'byog-os-set-hc', 'High-contrast mode (WCAG AAA borders and text)', function () { return !!pGet('a11y.highContrast', false); }, function (v) {
          pSet('a11y.highContrast', v);
          if (OS && OS.a11y) OS.a11y.announce('High-contrast mode ' + (v ? 'enabled' : 'disabled'));
        });
        range('byog-os-set-uiscale', 'UI scale (85% – 150%, this device)', 'a11y.uiScale', 85, 150, 5);
        range('byog-os-set-textscale', 'Text scale (85% – 150%, this device)', 'a11y.textScale', 85, 150, 5);
        check(sA11y, 'byog-os-set-rm', 'Reduced motion (disable transitions and animations)', function () { return !!pGet('a11y.reducedMotion', false); }, function (v) {
          pSet('a11y.reducedMotion', v);
          if (OS && OS.a11y) OS.a11y.announce('Reduced motion ' + (v ? 'enabled' : 'disabled'));
        });
        radios(sA11y, 'motion', 'Animation intensity', [
          { id: 'none', label: 'None' },
          { id: 'subtle', label: 'Subtle' },
          { id: 'full', label: 'Full' }
        ], function () { return pGet('a11y.animationIntensity', 'full'); }, function (v) { pSet('a11y.animationIntensity', v); });
        radios(sA11y, 'pointer', 'Pointer style', [
          { id: 'default', label: 'Default' },
          { id: 'large', label: 'Large' },
          { id: 'high-vis', label: 'High-visibility' }
        ], function () { return pGet('a11y.pointerMode', 'default'); }, function (v) { pSet('a11y.pointerMode', v); });
        check(sA11y, 'byog-os-set-targets', 'Larger click targets (44px minimum, this device)', function () { return !!pGet('a11y.largeTargets', false); }, function (v) { pSet('a11y.largeTargets', v); });
      })();

      var sk = section('Keyboard shortcuts');
      (function () {
        var OS = window.BYOG_OS_KERNEL;
        var msg = el('p', 'byog-os-keys-msg', '');
        msg.setAttribute('role', 'status');
        msg.setAttribute('aria-live', 'polite');
        sk.appendChild(msg);
        var listEl = el('div', 'byog-os-keys-list');
        sk.appendChild(listEl);
        var capturingId = null;

        function renderKeys() {
          listEl.textContent = '';
          if (!OS || !OS.keys) return;
          OS.keys.listCommands().forEach(function (cmd) {
            var row = el('div', 'byog-os-keys-row');
            row.setAttribute('data-cmd', cmd.id);
            var info = el('div', 'byog-os-keys-info');
            info.appendChild(el('div', 'byog-os-keys-title', cmd.title));
            row.appendChild(info);
            var chordEl = el('span', 'byog-os-keys-chord', capturingId === cmd.id ? 'Press keys…' : (cmd.chord || 'Unbound'));
            row.appendChild(chordEl);
            var bRebind = button('byog-os-btn byog-os-btn--ghost', capturingId === cmd.id ? 'Cancel' : 'Rebind');
            bRebind.setAttribute('aria-label', 'Rebind ' + cmd.title);
            bRebind.addEventListener('click', function () {
              if (capturingId === cmd.id) {
                capturingId = null;
                OS.keys.setPaused(false);
                msg.textContent = '';
                msg.classList.remove('is-error');
                renderKeys();
                return;
              }
              capturingId = cmd.id;
              OS.keys.setPaused(true);
              msg.classList.remove('is-error');
              msg.textContent = 'Press a new shortcut for "' + cmd.title + '" (Esc to cancel)…';
              renderKeys();
            });
            row.appendChild(bRebind);
            if (cmd.customized) {
              var bReset = button('byog-os-btn byog-os-btn--ghost', 'Reset');
              bReset.setAttribute('aria-label', 'Reset ' + cmd.title);
              bReset.addEventListener('click', function () {
                OS.keys.resetBinding(cmd.id);
                msg.classList.remove('is-error');
                msg.textContent = 'Reset "' + cmd.title + '" to ' + (cmd.defaultChord || 'default') + '.';
                if (OS.a11y) OS.a11y.announce(msg.textContent);
                renderKeys();
              });
              row.appendChild(bReset);
            }
            listEl.appendChild(row);
          });
        }

        document.addEventListener('keydown', function (e) {
          if (!capturingId || !OS || !OS.keys) return;
          e.preventDefault();
          e.stopPropagation();
          if (e.key === 'Escape') {
            capturingId = null;
            OS.keys.setPaused(false);
            msg.classList.remove('is-error');
            msg.textContent = 'Rebind cancelled.';
            renderKeys();
            return;
          }
          var chord = OS.keys.eventToChord(e);
          if (!chord) return;
          var res = OS.keys.rebind(capturingId, chord);
          capturingId = null;
          OS.keys.setPaused(false);
          if (!res.ok) {
            msg.classList.add('is-error');
            msg.textContent = res.error || 'Could not assign shortcut.';
            if (OS.a11y) OS.a11y.announce(msg.textContent, 'assertive');
          } else {
            msg.classList.remove('is-error');
            msg.textContent = 'Shortcut updated to ' + res.chord + '.';
            if (OS.a11y) OS.a11y.announce(msg.textContent, 'polite');
          }
          renderKeys();
        }, true);

        var resetAllBtn = button('byog-os-btn byog-os-btn--ghost', 'Reset all shortcuts');
        resetAllBtn.id = 'byog-os-set-keys-reset';
        resetAllBtn.addEventListener('click', function () {
          if (OS && OS.keys) OS.keys.resetAllBindings();
          msg.classList.remove('is-error');
          msg.textContent = 'All keyboard shortcuts reset to defaults.';
          if (OS && OS.a11y) OS.a11y.announce(msg.textContent);
          renderKeys();
        });
        sk.appendChild(resetAllBtn);
        syncers.push(renderKeys);
        if (OS && OS.events) {
          OS.events.on('keys:rebind', renderKeys);
          OS.events.on('keys:reset', renderKeys);
          OS.events.on('keys:registered', renderKeys);
        }
      })();
      var sb = section('Back up desktop settings');
      sb.appendChild(el('p', 'byog-os-set-note', 'Save your desktop look and preferences to a file, or load them on another browser. Files and game saves are not included.'));
      var bEx = button('byog-os-btn byog-os-btn--ghost', 'Export settings'), bIm = button('byog-os-btn byog-os-btn--ghost', 'Import settings');
      bEx.id = 'byog-os-set-export'; bIm.id = 'byog-os-set-import';
      var imIn = el('input'); imIn.type = 'file'; imIn.accept = '.json,application/json'; imIn.hidden = true;
      var KEYS = ['theme', 'theme.accent', 'theme.window', 'theme.auto', 'wall', 'clock24', 'widget', 'dnd', 'icons.pack', 'pointer.pack', 'font.family', 'lock.wallpaper', 'boot.style', 'sound.pack', 'theme.apps', 'theme.profiles'];
      bEx.addEventListener('click', function () {
        var o = { app: 'uiohjo-os-desktop', version: 1, sfx: api.sfxOn() };
        KEYS.forEach(function (k) { var v = api.get(k); if (v !== undefined) o[k] = v; });
        download({ path: '/desktop-settings.json', mime: 'application/json', data: JSON.stringify(o, null, 2) });
      });
      bIm.addEventListener('click', function () { imIn.click(); });
      imIn.addEventListener('change', function () {
        var f = imIn.files && imIn.files[0]; imIn.value = '';
        if (!f) return;
        f.text().then(function (t) {
          var o = JSON.parse(t);
          if (!o || o.app !== 'uiohjo-os-desktop') throw new Error('That isn’t a desktop settings file.');
          if (typeof o.theme === 'string') themes.setPreset(o.theme);
          ['theme.accent', 'theme.window', 'icons.pack', 'pointer.pack', 'font.family', 'lock.wallpaper', 'boot.style', 'sound.pack'].forEach(function (k) { if (typeof o[k] === 'string') api.set(k, o[k]); }); // bad colors are refused
          if (o['theme.apps']) api.set('theme.apps', themes.cleanApps(o['theme.apps']));
          if (Array.isArray(o['theme.profiles'])) api.set('theme.profiles', o['theme.profiles']); // checked whenever it is read
          if (typeof o.wall === 'string' && (o.wall !== 'photo' || FS.get(api.get('wallPath', ''))) && (o.wall === 'photo' || api.walls.some(function (x) { return x.id === o.wall; }))) api.set('wall', o.wall);
          ['clock24', 'widget', 'dnd', 'theme.auto'].forEach(function (k) { if (typeof o[k] === 'boolean') api.set(k, o[k]); });
          if (typeof o.sfx === 'boolean') api.setSfx(o.sfx);
          api.notify('Settings imported', f.name, IC.settings);
        }).catch(function (e) { fail(app, e instanceof SyntaxError ? new Error('That file couldn’t be read.') : e); });
      });
      sb.appendChild(bEx); sb.appendChild(bIm); sb.appendChild(imIn);
      var s6 = section('Storage');
      var used = el('p', 'byog-os-set-note');
      s6.appendChild(used);
      // Account sync status (byog-os-sync.js).
      var syncNote = el('p', 'byog-os-set-note byog-os-set-sync');
      syncNote.id = 'byog-os-set-sync';
      var paintSync = function () {
        if (!syncNote.isConnected && syncNote.parentNode) { window.removeEventListener('byog:desktop-sync', paintSync); return; }
        var t = window.__byogOSSync ? window.__byogOSSync.status() : '';
        syncNote.textContent = t; syncNote.hidden = !t;
      };
      paintSync();
      window.addEventListener('byog:desktop-sync', paintSync);
      s6.appendChild(syncNote);
      // Offline copy of the site (built by /workspace/byog-offline/build.py). Hidden when opened from disk.
      if (location.protocol !== 'file:') {
        var offBox = el('div', 'byog-os-set-offline');
        var offA = el('a', 'byog-os-btn byog-os-set-offline-link', 'Download offline version');
        offA.href = 'offline/uiohjio-games-offline.html';
        offA.setAttribute('download', 'uiohjio-games-offline.html');
        offA.id = 'byog-os-set-offline';
        offBox.appendChild(offA);
        offBox.appendChild(el('p', 'byog-os-set-note', 'The offline version is one file that runs from your computer. Sign-in, sync and Spotify need the internet.'));
        s6.appendChild(offBox);
      }
      var reset = button('byog-os-btn byog-os-btn--danger', 'Reset Files');
      reset.id = 'byog-os-set-resetfiles';
      reset.addEventListener('click', function () {
        dialog(app, { title: 'Reset Files?', text: 'All files and folders you made in Files will be deleted from this browser, and the starting folders come back. Game saves are not affected.' + (window.__byogOSSync && window.__byogOSSync.on() ? ' You\u2019re signed in, so your account\u2019s desktop files are reset too.' : ''), choices: [{ id: 'reset', label: 'Reset', primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (c) {
          if (c !== 'reset') return;
          FS.reset().then(function () {
            if (api.get('wall', 'glow') === 'photo') { api.setWallImage(null); api.set('wall', 'glow'); }
            api.notify('Files reset', 'The starting folders are back.', IC.files);
          }).catch(function (e) { fail(app, e); });
        });
      });
      s6.appendChild(reset);
      function sync() {
        syncers.forEach(function (f) { f(); });
        used.textContent = 'Your desktop files use ' + fmtSize(FS.total()) + ' in this browser' + (FS.persistent() ? '.' : ' (not saved: browser storage is unavailable).') + ' Games can\u2019t read them.';
      }
      api.watch(sync); FS.watch(sync); window.addEventListener('byog:theme', sync);
      new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
      window.BYOG_OS_KERNEL.events.on('sound:effects', sync);
      app.onOpen = sync;
      // Search results open Settings at one section: OS.registry.open('settings', 'Notifications').
      app.onArg = function (name) { if (window.__byogW10 && window.__byogW10.settingsSection) window.__byogW10.settingsSection(String(name)); };
      FS.ready(sync);
    }
  });

  // ======================= About =======================
  registerApp({
    id: 'about', title: 'About', icon: IC.about, w: 460, h: 470, group: 'system', keywords: 'info version system credits',
    build: function (app, api) {
      A = api;
      var root = el('div', 'byog-os-app byog-os-about');
      app.body.appendChild(root);
      function paint() {
        root.textContent = '';
        var logo = api.svg(api.ICON.logo, 'byog-os-about-logo');
        root.appendChild(logo);
        root.appendChild(el('h2', '', 'Uiohjo OS'));
        root.appendChild(el('p', 'byog-os-about-sub', 'A desktop for bring-your-own-game. Version 2.0 (desktop programs).'));
        var dl = el('dl', 'byog-os-about-list');
        function row(k, v) { dl.appendChild(el('dt', '', k)); dl.appendChild(el('dd', '', v)); }
        var u = api.user();
        row('Signed in', u && u.username ? u.username : (api.account() === 'ready' ? 'Guest' : 'Accounts offline'));
        row('Programs', api.programs().map(function (p) { return p.title; }).join(', '));
        row('Screen', window.innerWidth + ' \u00d7 ' + window.innerHeight + (api.narrow() ? ' (phone layout)' : ''));
        row('Your files', fmtSize(FS.total()) + ', saved in this browser only');
        var est = el('dd', '', '\u2026'); dl.appendChild(el('dt', '', 'Site storage')); dl.appendChild(est);
        if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(function (e) { est.textContent = fmtSize(e.usage || 0) + ' used'; }).catch(function () { est.textContent = 'Unknown'; });
        else est.textContent = 'Unknown';
        row('Games', 'Run in a sandboxed frame. They can\u2019t see your files, settings or account.');
        row('Sounds', 'Interface Sounds by Kenney (kenney.nl), CC0. See sfx/CREDITS.txt.');
        root.appendChild(dl);
      }
      app.onOpen = paint;
      FS.watch(function () { if (app.open) paint(); });
    }
  });

  // for local tests
  window.__byogOSFS = FS;
})();

