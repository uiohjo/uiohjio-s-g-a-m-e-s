/*
 * BYOG desktop: account sync for desktop settings and Files (additive).
 *
 * While someone is signed in, the desktop is also kept with their account on the
 * accounts API, so signing in on another device or browser brings it back:
 *   - desktop settings: theme, wallpaper, clock, widget, do-not-disturb, desktop
 *     sounds and the site's light/dark switch
 *   - desktop icon positions
 *   - everything in Files (folders and files up to about 90 MB of stored text each)
 *   - game shortcuts, with their own copy of the game (same size limit)
 * Signed-out guests keep everything in this browser only, exactly as before. The
 * classic site has no desktop, so nothing here runs there.
 *
 * How changes are merged:
 *   - Each item on the account has a revision. If only this browser changed an
 *     item since the last sync, it is uploaded. If only the account copy changed,
 *     it is used here. If both changed, the newer change wins, and a file that
 *     loses is kept as "name (this device).ext" so nothing is lost.
 *   - The first time an account syncs in a browser, nothing in this browser is
 *     deleted: files the account does not have are uploaded, the account's files
 *     are added, and a file that differs is kept both ways (the account copy under
 *     its name, this browser's copy as "(this device)"). Untouched starting files
 *     simply take the account's copy. Settings take the account's copy if it has one.
 *   - If a different account synced this browser before, that account's desktop
 *     items already here are not uploaded to the new account.
 *   - Deleting a file or shortcut while signed in deletes it on the account too.
 *
 * Requests go through window.BYOGAccounts.request (cookie on sueur.info, bearer
 * token on GitHub Pages). Games run in the sandboxed iframe (opaque origin) and
 * cannot reach this code, the desktop storage or the session. Plain JS, no build step.
 */
(function () {
  'use strict';
  if (window.__byogOSSync) return;
  var D = window.BYOGDesktop;
  if (!D || !D.sync || typeof fetch !== 'function') return; // classic site, or no desktop

  var STATE_PREFIX = 'byog-os-sync:';      // per account: what this browser last synced
  var OWNER_KEY = 'byog-os-sync-owner';    // account that last synced this browser's desktop
  var SET_KEY = 'byog-os-settings', ICON_KEY = 'byog-os-icons', SFX_KEY = 'byog-os-sfx', THEME_KEY = 'byog-theme';
  var MAX_ITEM = 1900000;                  // limit of an API without large-file storage (R2)
  var MAX_ITEM_R2 = 90 * 1024 * 1024;      // same as the API's per-item limit once it stores big files in R2
  var BIG = 1000000;                       // items above this get a long request timeout
  var BIG_TIMEOUT_MS = 10 * 60 * 1000;
  var PUSH_DELAY = 1500, POLL_LOCAL = 4000, POLL_REMOTE = 60000;

  var user = null, featuresOk = null, busy = false, again = false, timer = null, lastPull = 0, lastOk = 0, lastErr = '';
  var applying = false, warned = {}, welcomed = {};

  function ls(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsPut(k, v) { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch (e) {} }
  function FS() { return window.__byogOSFS || null; }
  function SC() { return window.__byogOSGameShortcuts && window.__byogOSGameShortcuts.sync || null; }
  var bigTimeout = 0; // set per request: long timeout for big uploads and downloads
  function call(path, method, body) {
    var a = window.BYOGAccounts;
    if (!a || typeof a.request !== 'function') return Promise.reject(new Error('accounts unavailable'));
    return a.request(path, method, body, bigTimeout);
  }
  function announce() { try { window.dispatchEvent(new CustomEvent('byog:desktop-sync')); } catch (e) {} }
  function readState(u) { try { var s = JSON.parse(ls(STATE_PREFIX + u) || 'null'); return s && s.items ? s : null; } catch (e) { return null; } }
  function writeState(u, s) { lsPut(STATE_PREFIX + u, JSON.stringify(s)); }

  function pause() { return new Promise(function (r) { setTimeout(r, 0); }); }
  // Base64 in ~3 MB pieces, yielding between them so a big shortcut game does not freeze the page.
  function b64(buf) {
    var a = new Uint8Array(buf), parts = [], CH = 3 * 1024 * 1024, i = 0;
    function step() {
      if (i >= a.length) return Promise.resolve(parts.join(''));
      var end = Math.min(a.length, i + CH), s = '';
      for (var j = i; j < end; j += 0x8000) s += String.fromCharCode.apply(null, a.subarray(j, Math.min(end, j + 0x8000)));
      parts.push(btoa(s)); i = end;
      return pause().then(step);
    }
    return a.length > BIG ? step() : Promise.resolve(b64Small(a));
  }
  function b64Small(a) {
    var s = '';
    for (var i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function unb64(str) {
    var s = atob(str), a = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i);
    return a.buffer;
  }

  // ---------- What this browser has now ----------
  function settingsData() {
    var os = null;
    var OS = window.BYOG_OS_KERNEL;
    if (OS && OS.prefs && typeof OS.prefs.exportSynced === 'function') {
      os = OS.prefs.exportSynced();
    } else {
      try { os = JSON.parse(ls(SET_KEY) || '{}'); } catch (e) { os = {}; }
    }
    return JSON.stringify({ os: os || {}, sfx: ls(SFX_KEY) !== 'off', theme: ls(THEME_KEY) });
  }
  function metaSig(m) {
    if (!m || typeof m !== 'object') return '';
    var ks = Object.keys(m).filter(function (k) { return m[k] !== undefined && m[k] !== null && m[k] !== ''; }).sort();
    if (!ks.length) return '';
    var o = {}; ks.forEach(function (k) { o[k] = m[k]; });
    return JSON.stringify(o);
  }
  function fileFp(n) { var ms = metaSig(n.meta); return n.type + ':' + n.mtime + ':' + (n.data ? n.data.length : 0) + (ms ? ':' + ms : ''); }
  function local() {
    var out = {};
    var sd = settingsData();
    out['settings:desktop'] = { kind: 'settings', key: 'desktop', fp: sd, ts: Date.now(), data: function () { return sd; } };
    var ic = ls(ICON_KEY);
    if (ic && ic !== 'null') out['settings:icons'] = { kind: 'settings', key: 'icons', fp: ic, ts: Date.now(), data: function () { return ic; } };
    var fs = FS();
    if (fs) fs.all().forEach(function (n) {
      if (!n || n.path === '/') return;
      out['file:' + n.path] = { kind: 'file', key: n.path, fp: fileFp(n), ts: Number(n.mtime) || 0, node: n,
      data: function () { var payload = n.type === 'dir' ? { id: n.id, type: 'dir', mtime: n.mtime } : { id: n.id, type: 'file', mime: n.mime, data: n.data, mtime: n.mtime }; if (n.meta && metaSig(n.meta)) payload.meta = n.meta; return JSON.stringify(payload); } };
    });
    var sc = SC();
    return (sc ? sc.all() : Promise.resolve([])).then(function (list) {
      (list || []).forEach(function (s) {
        if (!s || !/^sc[a-z0-9]{1,40}$/.test(s.id)) return;
        out['shortcut:' + s.id] = { kind: 'shortcut', key: s.id, fp: 'sc:' + (s.bytes ? s.bytes.byteLength : 0), ts: s.created || 0, sc: s,
          size: s.bytes ? Math.ceil(s.bytes.byteLength * 4 / 3) + 200 : 0,
          data: function () { return b64(s.bytes).then(function (b) { return JSON.stringify({ name: s.name, type: s.type || 'text/html', created: s.created || 0, data: b }); }); } };
      });
      return out;
    });
  }

  // ---------- Talking to the account ----------
  function fetchData(ids, remote) {
    var want = ids.map(function (id) { return { kind: remote[id].kind, key: remote[id].key }; }), got = {};
    function next() {
      if (!want.length) return Promise.resolve(got);
      var batch = want.slice(0, 50);
      bigTimeout = batch.some(function (b) { return remote[b.kind + ':' + b.key] && Number(remote[b.kind + ':' + b.key].size) > BIG; }) ? BIG_TIMEOUT_MS : 0;
      return call('/desktop/get', 'POST', { items: batch }).then(function (r) {
        if (!r.ok) throw new Error(r.data.error || 'Could not read your account desktop.');
        var items = r.data.items || [];
        items.forEach(function (it) { got[it.kind + ':' + it.key] = it; });
        if (!items.length && batch.length) throw new Error('Could not read your account desktop.');
        var done = {}; items.forEach(function (it) { done[it.kind + ':' + it.key] = 1; });
        want = want.filter(function (w) { return !done[w.kind + ':' + w.key] && !(batch.indexOf(w) >= 0 && !r.data.more); });
        return next();
      });
    }
    return next();
  }
  function parse(it) { try { return JSON.parse(it.data); } catch (e) { return null; } }
  function sameFile(L, R) {
    var o = parse(R);
    if (!o) return false;
    if (metaSig(L.node.meta) !== metaSig(o.meta)) return false;
    if (L.node.type === 'dir' || o.type === 'dir') return L.node.type === o.type;
    return o.data === L.node.data && (o.mime || '') === (L.node.mime || '');
  }
  function warnOnce(id, title, text) {
    if (warned[id]) return;
    warned[id] = 1;
    D.sync.notify(title, text);
  }
  function copyName(path) {
    var fs = FS(), i = path.lastIndexOf('/'), dir = path.slice(0, i), b = path.slice(i + 1), e = b.lastIndexOf('.');
    var stem = e > 0 ? b.slice(0, e) : b, x = e > 0 ? b.slice(e) : '';
    for (var n = 1; n < 100; n++) {
      var p = (dir || '') + '/' + stem + ' (this device' + (n > 1 ? ' ' + n : '') + ')' + x;
      if (!fs.exists(p)) return p;
    }
    return null;
  }

  // ---------- One sync round ----------
  function run() {
    if (!user) return Promise.resolve();
    if (busy) { again = true; return Promise.resolve(); }
    busy = true; again = false;
    var u = user, owner = ls(OWNER_KEY) || '', moved = !!owner && owner !== u;
    // After another account was here, what this browser remembers about this one is out of date: nothing counts as deleted here.
    var st = moved ? null : readState(u), first = !st;
    var items = st ? st.items : {};
    var remote = {}, L = null, copied = 0;
    return (moved && !settledFor[u] ? askMove(u, owner) : Promise.resolve()).then(function () { return call('/desktop', 'GET'); }).then(function (r) {
      if (r.status === 404) { featuresOk = false; throw new Error('off'); }
      if (!r.ok) throw new Error(r.data.error || 'Could not reach your account desktop.');
      featuresOk = true;
      serverLimits = r.data.limits || null;
      lastPull = Date.now();
      (r.data.items || []).forEach(function (it) { remote[it.kind + ':' + it.key] = it; });
      return local();
    }).then(function (loc) {
      if (user !== u) throw new Error('switched');
      L = loc;
      // A different account synced this browser before: its items here stay here but are not uploaded, not even when they changed since.
      if (moved) {
        var prev = readState(owner);
        if (prev) Object.keys(L).forEach(function (id) { var p = prev.items[id], R = remote[id]; if (p && (p.fp === L[id].fp || !R || R.deleted)) items[id] = { rev: -1, fp: L[id].fp }; });
      }
      var push = [], need = [], cmp = [];
      var ids = {};
      [L, remote, items].forEach(function (m) { Object.keys(m).forEach(function (id) { ids[id] = 1; }); });
      Object.keys(ids).forEach(function (id) {
        var l = L[id], R = remote[id], S = items[id], live = R && !R.deleted;
        if (id.indexOf('settings:') !== 0 && id.indexOf('file:') !== 0 && id.indexOf('shortcut:') !== 0) return;
        if (!S) {
          if (l && !live) push.push({ id: id, base: R ? R.rev : 0 });
          else if (!l && live) need.push(id);
          else if (l && live) cmp.push(id);
          else if (R) items[id] = { rev: R.rev, fp: null };
          return;
        }
        var lc = l ? l.fp !== S.fp : S.fp != null, rc = R ? R.rev !== S.rev : S.rev > 0;
        if (S.skip && l && l.fp === S.skip) lc = false;
        if (!lc && !rc) return;
        if (lc && !rc) { push.push({ id: id, base: Math.max(0, S.rev) }); return; }
        if (!lc && rc) { if (R) need.push(id); else if (l) push.push({ id: id, base: 0 }); else delete items[id]; return; }
        if (!l && (!R || R.deleted)) { items[id] = { rev: R ? R.rev : 0, fp: null }; return; }
        var lt = l ? l.ts || Date.now() : Date.now();
        if (R && lt > R.updatedAt) push.push({ id: id, base: R.rev, force: true });
        else need.push(id);
      });
      var toGet = need.concat(cmp).filter(function (id) { return remote[id] && !remote[id].deleted; });
      return fetchData(toGet, remote).then(function (got) {
        var puts = [], dels = [], settings = null, icons, iconsSet = false, scPut = [], scDel = [], copies = [];
        function apply(id) {
          var R = remote[id], it = got[id], k = R.kind;
          if (!R.deleted && !it) return; // not fetched this time; next round
          var o = R.deleted ? null : parse(it);
          if (!R.deleted && !o && k !== 'settings') return;
          var l = L[id];
          if (k === 'file') {
            if (l && l.node.type === 'file' && l.node.data && !(o && sameFile(l, it)) && !FS().isSeed(l.node) && items[id] && items[id].fp != null && l.fp !== items[id].fp) copies.push(l.node);
            if (R.deleted) dels.push(R.key);
            else { var pn = { id: o.id, path: R.key, type: o.type === 'dir' ? 'dir' : 'file', mime: o.mime, data: o.data, mtime: o.mtime }; if (o.meta && typeof o.meta === 'object') pn.meta = o.meta; puts.push(pn); }
          } else if (k === 'settings') {
            if (R.key === 'desktop') settings = R.deleted ? null : (o || null);
            else { iconsSet = true; icons = R.deleted ? null : o; }
          } else if (k === 'shortcut') {
            if (R.deleted) scDel.push(R.key);
            else { try { scPut.push({ id: R.key, name: String(o.name || 'Game'), type: String(o.type || 'text/html'), created: Number(o.created) || 0, bytes: unb64(String(o.data || '')) }); } catch (e) {} }
          }
          items[id] = { rev: R.rev, fp: '?' };
        }
        need.forEach(apply);
        cmp.forEach(function (id) {
          var l = L[id], R = remote[id], it = got[id];
          if (!it) return;
          var same = l.kind === 'file' ? sameFile(l, it) : l.kind === 'settings' ? it.data === l.data() : true;
          if (same) { items[id] = { rev: R.rev, fp: l.fp }; return; }
          if (l.kind === 'file' && l.node.type === 'file' && l.node.data && !FS().isSeed(l.node)) copies.push(l.node);
          apply(id);
        });
        applying = true;
        var fs = FS();
        return (fs && (puts.length || dels.length) ? fs.syncApply(puts, dels) : Promise.resolve()).then(function () {
          copied = copies.length;
          return Promise.all(copies.map(function (n) { var p = copyName(n.path); return p ? fs.write(p, n.data, n.mime).catch(function () {}) : Promise.resolve(); }));
        }).then(function () {
          if (settings) {
            D.sync.applySettings(settings.os || {});
            if (typeof settings.sfx === 'boolean') D.sync.setSfx(settings.sfx);
            if (settings.theme === 'light' || settings.theme === 'dark') D.sync.setSiteLight(settings.theme === 'light');
          }
          if (iconsSet) D.sync.applyIcons(icons);
          var sc = SC(), waits = [];
          if (sc) { scPut.forEach(function (s) { waits.push(sc.put(s)); }); scDel.forEach(function (id) { waits.push(sc.del(id)); }); }
          return Promise.all(waits);
        }).then(function () { applying = false; return local(); }, function (e) { applying = false; throw e; });
      }).then(function (now) {
        // Record what this browser has after applying, so applied items do not count as local changes.
        Object.keys(items).forEach(function (id) { if (items[id].fp === '?') items[id].fp = now[id] ? now[id].fp : null; });
        if (copied) again = true; // the "(this device)" copies go up next round
        return pushAll(push, now, items, remote);
      });
    }).then(function () {
      if (user !== u) return;
      writeState(u, { v: 1, items: items });
      lsPut(OWNER_KEY, u);
      if (moved) lsPut(STATE_PREFIX + owner, null);
      lastOk = Date.now(); lastErr = '';
      if (first && !welcomed[u]) { welcomed[u] = 1; D.sync.notify('Desktop synced', 'Your desktop settings and files are saved to your account (' + u + ').'); }
    }).catch(function (e) {
      var m = e && e.message;
      if (m === 'wait') again = true; else if (m !== 'off' && m !== 'switched') lastErr = m || 'Sync failed.';
      if (user === u && st) writeState(u, { v: 1, items: items });
    }).then(function () {
      busy = false;
      announce();
      if (again && user) schedule(moved && !settledFor[u] ? 2000 : 300);
    });
  }
  // The desktop here came from another account: ask before anything of this one comes in. Dismissing keeps everything.
  var settledFor = {};
  function askMove(u, owner) {
    var OS = window.BYOG_OS_KERNEL, prev = readState(owner), fs = FS();
    if (!prev || !fs) return Promise.resolve();
    return local().then(function (L) {
      var theirs = Object.keys(prev.items).filter(function (id) { var p = prev.items[id], l = L[id]; return l && p.rev > 0 && p.fp === l.fp && !(l.kind === 'file' && fs.isSeed(l.node)); });
      if (!theirs.some(function (id) { return id.indexOf('settings:') !== 0; })) return;
      if (D.phase() !== 'desktop' || OS.security.isLocked()) throw new Error('wait');
      return OS.security.ask({ title: 'This desktop was used with another account', text: 'Files and shortcuts of the account that was signed in before are still in this browser.\n\nShow only mine: they are removed here, and that account keeps its copy. Anything it had not saved yet stays.\nKeep both: they stay here and are not added to the account you use now.',
        choices: [{ id: 'mine', label: 'Show only mine', primary: true }, { id: 'both', label: 'Keep both' }] }).then(function (x) {
        if (user !== u) throw new Error('switched');
        if (x !== 'mine') { settledFor[u] = 1; return; }
        return local().then(function (now) {
          var go = theirs.filter(function (id) { return now[id] && now[id].fp === prev.items[id].fp; }), sc = SC();
          applying = true;
          return fs.syncApply([], go.filter(function (id) { return id.indexOf('file:') === 0; }).map(function (id) { return id.slice(5); })).then(function () {
            if (prev.items['settings:desktop']) { D.sync.applySettings({}); D.sync.setSfx(true); }
            if (prev.items['settings:icons']) D.sync.applyIcons(null);
            return Promise.all(go.filter(function (id) { return id.indexOf('shortcut:') === 0; }).map(function (id) { return sc && sc.del(id.slice(9)); }));
          }).then(function () { applying = false; settledFor[u] = 1; }, function (e) { applying = false; throw e; });
        });
      });
    });
  }
  function pushAll(list, now, items, remote) {
    // Folders first so another device can rebuild the tree in order.
    list.sort(function (a, b) { return a.id.length - b.id.length; });
    var i = 0;
    function next() {
      if (i >= list.length) return Promise.resolve();
      var p = list[i++], l = now[p.id], R = remote[p.id];
      var kind = p.id.slice(0, p.id.indexOf(':')), key = p.id.slice(p.id.indexOf(':') + 1);
      var body = { kind: kind, key: key, baseRev: p.base };
      if (p.force) body.force = true;
      if (l) {
        var lim = itemLimit();
        var est = l.size != null ? l.size : (l.node && l.node.data ? l.node.data.length + 100 : 0);
        if (est > lim) { tooBig(p, l, R, key, lim); return next(); }
        return Promise.resolve(l.data()).then(function (data) {
        if (data.length > lim) { tooBig(p, l, R, key, lim); return next(); }
        body.data = data;
        bigTimeout = data.length > BIG ? BIG_TIMEOUT_MS : 0;
        return send();
        });
      }
      body.deleted = true;
      bigTimeout = 0;
      return send();
      function send() {
      return call('/desktop/put', 'POST', body).then(function (r) {
        if (r.ok && r.data.item) items[p.id] = { rev: r.data.item.rev, fp: l ? l.fp : null };
        else if (r.status === 409 && r.data.conflict) again = true; // changed elsewhere meanwhile; the next round sorts it out
        else if (r.status === 413 || (r.status === 409 && r.data.limit)) {
          items[p.id] = { rev: R ? R.rev : 0, fp: items[p.id] ? items[p.id].fp : null, skip: l ? l.fp : null };
          warnOnce(p.id, 'Not synced', (r.data.error || 'Your account could not take this item.') + ' ' + key.replace(/^.*\//, '') + ' stays in this browser.');
        } else if (r.status === 401) throw new Error('signed out');
        return next();
      });
      }
    }
    return next();
  }
  var serverLimits = null;
  function itemLimit() { return serverLimits && Number(serverLimits.maxItem) > MAX_ITEM ? Number(serverLimits.maxItem) : MAX_ITEM; }
  function tooBig(p, l, R, key, lim) {
    items[p.id] = { rev: R ? R.rev : (items[p.id] ? items[p.id].rev : 0), fp: items[p.id] ? items[p.id].fp : null, skip: l.fp };
    warnOnce(p.id, 'Not synced: too big', key.replace(/^.*\//, '') + ' is too big to save to your account (' + (lim > MAX_ITEM ? 'about 90 MB' : 'about 1.4 MB') + ' limit). It stays in this browser.');
  }

  function schedule(ms) {
    if (!user || featuresOk === false) return;
    clearTimeout(timer);
    timer = setTimeout(run, ms == null ? PUSH_DELAY : ms);
  }
  function localChanged() {
    if (!user || applying || busy) { if (busy && !applying) again = true; return; }
    schedule();
  }
  function setUser(next) {
    var name = next && next.username ? String(next.username).toLowerCase() : null;
    if (name === user) return;
    user = name; featuresOk = null; lastErr = ''; lastOk = 0;
    clearTimeout(timer);
    announce();
    if (user) {
      var fs = FS();
      if (fs) fs.ready(function () { schedule(50); }); else schedule(50);
    }
  }

  window.__byogOSSync = Object.freeze({
    on: function () { return !!user && featuresOk !== false; },
    status: function () {
      if (!user) return '';
      if (featuresOk === false) return 'Account sync for the desktop isn\u2019t available yet. Your desktop stays in this browser.';
      if (lastErr) return 'Account sync: couldn\u2019t sync just now (' + lastErr + '). Your changes stay here and sync later.';
      if (!lastOk) return 'Account sync: syncing your desktop with ' + user + '\u2026';
      return 'Account sync: your settings, Files and game shortcuts are saved to ' + user + '. Last synced ' + new Date(lastOk).toLocaleTimeString(window.BYOG_OS_KERNEL.time.locale(), { hour: 'numeric', minute: '2-digit' }) + '.';
    },
    now: function () { return run(); },
    // What is synced, for Developer Tools. held: it belongs to another account that used this browser and is never sent.
    items: function () {
      var st = user && readState(user); if (!st) return Promise.resolve([]);
      return local().then(function (L) { return Object.keys(L).map(function (id) { var l = L[id], s = st.items[id]; return { name: l.sc ? l.sc.name : l.kind === 'file' ? l.key : l.kind, kind: l.kind, rev: s ? s.rev : 0, held: !!s && s.rev < 0, same: !!s && s.rev > 0 && s.fp === l.fp }; }); });
    },
    // Names of files and shortcuts here that the account does not have in this form: too big, not sent yet, or another account's.
    unsaved: function () {
      var st = user && readState(user);
      return local().then(function (L) {
        return Object.keys(L).filter(function (id) { var l = L[id], s = st && st.items[id]; return l.kind !== 'settings' && !(l.kind === 'file' && (l.node.type === 'dir' || FS().isSeed(l.node))) && !(s && s.rev > 0 && s.fp === l.fp); }).map(function (id) { var l = L[id]; return l.sc ? l.sc.name : l.key.slice(l.key.lastIndexOf('/') + 1); });
      });
    }
  });

  window.addEventListener('byog:account-deleted', function (e) {
    var u = String(e.detail && e.detail.username || '').toLowerCase();
    lsPut(STATE_PREFIX + u, null); if (ls(OWNER_KEY) === u) lsPut(OWNER_KEY, null);
  });
  window.addEventListener('byog:account', function (e) { setUser(e && e.detail ? e.detail.user : null); });
  if (window.BYOGAccounts && window.BYOGAccounts.user) setUser(window.BYOGAccounts.user());
  function hookLater() {
    var fs = FS();
    if (fs) fs.watch(localChanged);
    var sc = SC();
    if (sc) sc.onChange(localChanged);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', hookLater, { once: true }); else hookLater();
  // Settings and icon positions change through several places; a cheap check of their saved text catches them all.
  var lastQuick = '';
  setInterval(function () {
    if (!user || document.hidden || featuresOk === false) return;
    var q = settingsData() + '|' + (ls(ICON_KEY) || '');
    if (lastQuick && q !== lastQuick && !applying) localChanged();
    lastQuick = q;
    if (Date.now() - lastPull > POLL_REMOTE && !busy) run();
  }, POLL_LOCAL);
  document.addEventListener('visibilitychange', function () {
    if (!user) return;
    if (document.hidden) { if (!busy) run(); }
    else if (Date.now() - lastPull > 15000) schedule(100);
  });
})();

