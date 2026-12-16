/*
 * BYOG save support.
 *
 * Uploaded games run in a sandboxed iframe WITHOUT allow-same-origin, so they
 * get an opaque origin and the browser's own localStorage throws SecurityError
 * for them. This module gives them a working (but private) localStorage and
 * sessionStorage instead:
 *
 *  - A small shim script is injected at the very top of the game's HTML. It
 *    replaces window.localStorage / window.sessionStorage with objects that
 *    live in memory inside the game frame and are pre-filled from data embedded
 *    in the page itself (so the data is there before any game script runs).
 *  - Every change is sent to this page with postMessage. The parent stores the
 *    "local" data in IndexedDB, keyed by a SHA-256 hash of the game file, so
 *    picking the same file again restores it and a different file gets its own,
 *    separate saves.
 *  - The parent only accepts messages that come from the current game frame
 *    (event.source + opaque "null" origin), that carry the random per-load
 *    token embedded in that game's page, that have a known shape and that stay
 *    inside the size limits. The parent's own storage is never exposed.
 *
 * Plain JS, no build step. Exposes one global: window.BYOGSaves.
 */
(function () {
  'use strict';

  var NS = 'byog-saves-v1';
  var DB_NAME = 'byog-saves';
  var STORE_NAME = 'games';
  var LIMITS = {
    maxKeyChars: 1024,           // longest key
    maxTotalChars: 5 * 1024 * 1024, // keys + values, per area (about localStorage's 5M)
    maxKeys: 2000
  };
  var PERSIST_DELAY_MS = 250;
  var SESSION_KEY_PREFIX = 'byog-saves-session:';

  /* ---------------------------------------------------------------
     Shim. This function is stringified and injected into the game
     page, so it must be fully self-contained (no outer variables) and
     must not contain a closing script tag.
  ---------------------------------------------------------------- */
  function gameStorageShim(cfg) {
    try {
      var win = window;
      var par = win.parent;
      var send = function (msg) {
        try {
          msg.ns = cfg.ns;
          msg.token = cfg.token;
          par.postMessage(msg, cfg.targetOrigin);
        } catch (e) { /* never let sync problems break the game */ }
      };
      var hasOwn = Object.prototype.hasOwnProperty;

      var quotaError = function () {
        try { return new DOMException('The saved-data quota for this game has been exceeded.', 'QuotaExceededError'); }
        catch (e) { return new Error('QuotaExceededError'); }
      };

      var makeArea = function (areaName, initial) {
        var map = new Map();
        var total = 0;
        (initial || []).forEach(function (pair) {
          map.set(pair[0], pair[1]);
          total += pair[0].length + pair[1].length;
        });

        var methods = {
          getItem: function (key) {
            if (arguments.length < 1) throw new TypeError("Failed to execute 'getItem' on 'Storage': 1 argument required, but only 0 present.");
            key = String(key);
            return map.has(key) ? map.get(key) : null;
          },
          setItem: function (key, value) {
            if (arguments.length < 2) throw new TypeError("Failed to execute 'setItem' on 'Storage': 2 arguments required, but only " + arguments.length + " present.");
            key = String(key);
            value = String(value);
            var had = map.has(key);
            var old = had ? map.get(key) : null;
            if (had && old === value) return;
            var next = total - (had ? key.length + old.length : 0) + key.length + value.length;
            if (key.length > cfg.limits.maxKeyChars || next > cfg.limits.maxTotalChars ||
                (!had && map.size >= cfg.limits.maxKeys)) {
              throw quotaError();
            }
            map.set(key, value);
            total = next;
            send({ type: 'set', area: areaName, key: key, value: value });
          },
          removeItem: function (key) {
            if (arguments.length < 1) throw new TypeError("Failed to execute 'removeItem' on 'Storage': 1 argument required, but only 0 present.");
            key = String(key);
            if (!map.has(key)) return;
            total -= key.length + map.get(key).length;
            map.delete(key);
            send({ type: 'remove', area: areaName, key: key });
          },
          clear: function () {
            if (!map.size) return;
            map.clear();
            total = 0;
            send({ type: 'clear', area: areaName });
          },
          key: function (index) {
            if (arguments.length < 1) throw new TypeError("Failed to execute 'key' on 'Storage': 1 argument required, but only 0 present.");
            index = Number(index);
            if (!(index >= 0) || index >= map.size) return null;
            return Array.from(map.keys())[Math.floor(index)];
          }
        };

        var proto = (typeof Storage === 'function' && Storage.prototype) ? Storage.prototype : Object.prototype;
        var target = Object.create(proto);
        var isMethod = function (p) { return typeof p === 'string' && hasOwn.call(methods, p); };

        return new Proxy(target, {
          get: function (t, p, receiver) {
            if (p === 'length') return map.size;
            if (p === Symbol.toStringTag) return 'Storage';
            if (typeof p === 'symbol') return Reflect.get(t, p, receiver);
            if (isMethod(p)) return methods[p];
            if (map.has(p)) return map.get(p);
            return Reflect.get(t, p, receiver);
          },
          set: function (t, p, v) {
            if (typeof p === 'symbol') return Reflect.set(t, p, v);
            methods.setItem(p, v);
            return true;
          },
          defineProperty: function (t, p, desc) {
            if (typeof p === 'symbol') return Reflect.defineProperty(t, p, desc);
            if ('value' in desc) methods.setItem(p, desc.value);
            return true;
          },
          deleteProperty: function (t, p) {
            if (typeof p === 'symbol') return Reflect.deleteProperty(t, p);
            methods.removeItem(p);
            return true;
          },
          has: function (t, p) {
            if (typeof p === 'string' && (p === 'length' || isMethod(p) || map.has(p))) return true;
            return Reflect.has(t, p);
          },
          ownKeys: function () { return Array.from(map.keys()); },
          getOwnPropertyDescriptor: function (t, p) {
            if (typeof p === 'string' && map.has(p)) {
              return { value: map.get(p), writable: true, enumerable: true, configurable: true };
            }
            return undefined;
          }
        });
      };

      var install = function (name, area) {
        try {
          Object.defineProperty(win, name, {
            configurable: true,
            enumerable: true,
            get: function () { return area; }
          });
        } catch (e) {
          try { delete win[name]; Object.defineProperty(win, name, { configurable: true, get: function () { return area; } }); }
          catch (e2) { /* leave the browser default in place */ }
        }
      };

      install('localStorage', makeArea('local', cfg.local));
      install('sessionStorage', makeArea('session', cfg.session));
      send({ type: 'hello', version: cfg.version });
    } catch (err) { /* the shim must never take the game down */ }
  }

  function escapeForInlineScript(json) {
    return json
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
  }

  function buildShimTag(cfg) {
    var code = '(' + gameStorageShim.toString() + ')(' + escapeForInlineScript(JSON.stringify(cfg)) + ');';
    return '<script>' + code + '</' + 'script>';
  }

  // Put the shim first in the document, after the doctype (a script in front of
  // the doctype would flip the page into quirks mode).
  function injectShim(html, shimTag) {
    var m = /^\uFEFF?\s*(?:<!--[\s\S]*?-->\s*)*<!doctype[^>]*>/i.exec(html);
    var at = m ? m[0].length : 0;
    return html.slice(0, at) + shimTag + html.slice(at);
  }

  /* ---------------------------------------------------------------
     Hashing
  ---------------------------------------------------------------- */
  function toHex(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return out;
  }

  async function hashBytes(buffer) {
    try {
      if (window.crypto && crypto.subtle) {
        return 's256-' + toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', buffer)));
      }
    } catch (e) { /* fall through */ }
    // Fallback for non-secure contexts: two independent 32-bit FNV-1a style hashes.
    var bytes = new Uint8Array(buffer);
    var h1 = 0x811c9dc5, h2 = 0x01000193 ^ bytes.length;
    for (var i = 0; i < bytes.length; i++) {
      h1 = Math.imul(h1 ^ bytes[i], 0x01000193) >>> 0;
      h2 = Math.imul(h2 + bytes[i] + 0x9e3779b9, 0x85ebca6b) >>> 0;
      h2 ^= h2 >>> 13;
    }
    return 'fnv-' + h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + '-' + bytes.length;
  }

  /* ---------------------------------------------------------------
     Persistence (IndexedDB, with an in-memory fallback)
  ---------------------------------------------------------------- */
  function sanitizeEntries(raw) {
    var out = [];
    var total = 0;
    if (!Array.isArray(raw)) return out;
    for (var i = 0; i < raw.length && out.length < LIMITS.maxKeys; i++) {
      var p = raw[i];
      if (!Array.isArray(p) || typeof p[0] !== 'string' || typeof p[1] !== 'string') continue;
      if (p[0].length > LIMITS.maxKeyChars) continue;
      total += p[0].length + p[1].length;
      if (total > LIMITS.maxTotalChars) break;
      out.push([p[0], p[1]]);
    }
    return out;
  }

  function createStore() {
    var dbPromise = null;
    var fallback = new Map();

    function open() {
      if (!dbPromise) {
        dbPromise = new Promise(function (resolve) {
          try {
            var req = indexedDB.open(DB_NAME, 1);
            req.onupgradeneeded = function () { req.result.createObjectStore(STORE_NAME); };
            req.onsuccess = function () { resolve(req.result); };
            req.onerror = req.onblocked = function () { resolve(null); };
          } catch (e) { resolve(null); }
        });
      }
      return dbPromise;
    }

    return {
      load: async function (hash) {
        var db = await open();
        if (!db) return (fallback.get(hash) || []).slice();
        return new Promise(function (resolve) {
          try {
            var req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(hash);
            req.onsuccess = function () { resolve(sanitizeEntries(req.result && req.result.entries)); };
            req.onerror = function () { resolve([]); };
          } catch (e) { resolve([]); }
        });
      },
      save: async function (hash, entries) {
        var db = await open();
        if (!db) { fallback.set(hash, entries); return; }
        try {
          db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME)
            .put({ v: 1, updated: Date.now(), entries: entries }, hash);
        } catch (e) { fallback.set(hash, entries); }
      },
      remove: async function (hash) {
        fallback.delete(hash);
        var db = await open();
        if (!db) return;
        try { db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).delete(hash); }
        catch (e) { /* ignore */ }
      },
      // Account cloud saves (byog-account-cloud.js) only: when this game's saves were last written locally (ms), or 0.
      updated: async function (hash) {
        var db = await open();
        if (!db) return 0;
        return new Promise(function (resolve) {
          try {
            var req = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(hash);
            req.onsuccess = function () { resolve(req.result && typeof req.result.updated === 'number' ? req.result.updated : 0); };
            req.onerror = function () { resolve(0); };
          } catch (e) { resolve(0); }
        });
      }
    };
  }

  /* ---------------------------------------------------------------
     Controller: one per game iframe
  ---------------------------------------------------------------- */
  function randomToken() {
    var b = new Uint8Array(16);
    crypto.getRandomValues(b);
    return toHex(b);
  }

  // mount(html) must load the given HTML document into the iframe.
  function createController(iframe, mount) {
    var store = createStore();
    var session = null;
    var startCounter = 0;
    // sessionStorage is per parent tab and survives reloads of this page, but
    // goes away when the tab closes (like real sessionStorage).
    var sessionsByHash = new Map();
    function sessionDataFor(hash) {
      if (sessionsByHash.has(hash)) return sessionsByHash.get(hash);
      var map = new Map();
      try {
        var raw = window.sessionStorage.getItem(SESSION_KEY_PREFIX + hash);
        if (raw) sanitizeEntries(JSON.parse(raw)).forEach(function (p) { map.set(p[0], p[1]); });
      } catch (e) { /* unavailable or corrupt: start empty */ }
      sessionsByHash.set(hash, map);
      return map;
    }
    function persistSession() {
      var s = session;
      if (!s) return;
      try {
        if (s.session.size) window.sessionStorage.setItem(SESSION_KEY_PREFIX + s.hash, JSON.stringify(Array.from(s.session.entries())));
        else window.sessionStorage.removeItem(SESSION_KEY_PREFIX + s.hash);
      } catch (e) { /* quota or disabled storage */ }
    }
    var targetOrigin = (location.origin && location.origin !== 'null') ? location.origin : '*';

    function areaMap(s, name) {
      return name === 'local' ? s.local : name === 'session' ? s.session : null;
    }
    function areaChars(map) {
      var n = 0;
      map.forEach(function (v, k) { n += k.length + v.length; });
      return n;
    }

    // Optional hook for account cloud saves. It is only called by this page's own
    // code; games cannot reach it (they run in the opaque-origin frame).
    var suppressNotify = false;
    function notifySaved(hash, entries, cleared) {
      var hook = window.BYOGAccountSaves;
      if (!hook || typeof hook.onLocalSave !== 'function') return;
      try { hook.onLocalSave(hash, entries, !!cleared); } catch (e) { /* sync problems must never break saves */ }
    }

    function flush() {
      var s = session;
      if (!s || !s.dirty) return;
      clearTimeout(s.timer);
      s.timer = null;
      s.dirty = false;
      var entries = Array.from(s.local.entries());
      store.save(s.hash, entries);
      if (!suppressNotify) notifySaved(s.hash, entries, false);
    }
    function schedulePersist() {
      var s = session;
      s.dirty = true;
      if (!s.timer) s.timer = setTimeout(flush, PERSIST_DELAY_MS);
    }

    // (Re)build the game page with the freshest data and a new token. Used on
    // the first load and whenever a reloaded game page turns out to be stale.
    function render() {
      var s = session;
      s.token = randomToken();
      var shimTag = buildShimTag({
        ns: NS,
        token: s.token,
        version: s.version,
        targetOrigin: targetOrigin,
        limits: LIMITS,
        local: Array.from(s.local.entries()),
        session: Array.from(s.session.entries())
      });
      mount(injectShim(s.html, shimTag));
    }

    function handle(ev) {
      var s = session;
      if (!s || !iframe.contentWindow || ev.source !== iframe.contentWindow) return;
      if (ev.origin !== 'null') return; // sandboxed (opaque-origin) game frames only
      var d = ev.data;
      if (!d || typeof d !== 'object' || d.ns !== NS || d.token !== s.token) return;

      if (d.type === 'hello') {
        // The game page reloaded itself from an older snapshot of its saves:
        // swap in a fresh page. Writes from the stale page are dropped (token rotates).
        if (typeof d.version === 'number' && d.version !== s.version) render();
        return;
      }

      var map = areaMap(s, d.area);
      if (!map) return;

      if (d.type === 'set') {
        if (typeof d.key !== 'string' || typeof d.value !== 'string') return;
        if (d.key.length > LIMITS.maxKeyChars) return;
        var had = map.has(d.key);
        var next = areaChars(map) - (had ? d.key.length + map.get(d.key).length : 0) + d.key.length + d.value.length;
        if (next > LIMITS.maxTotalChars || (!had && map.size >= LIMITS.maxKeys)) return;
        map.set(d.key, d.value);
      } else if (d.type === 'remove') {
        if (typeof d.key !== 'string' || !map.delete(d.key)) return;
      } else if (d.type === 'clear') {
        map.clear();
      } else {
        return;
      }
      s.version++;
      if (d.area === 'local') schedulePersist();
      else persistSession();
    }

    window.addEventListener('message', function (ev) {
      try { handle(ev); } catch (e) { /* game messages must never break the site */ }
    });
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'hidden') flush();
    });

    return {
      // Load saves for this game and mount it. Resolves false if a newer start() superseded this one.
      start: async function (hash, html) {
        var id = ++startCounter;
        flush();
        var saved = await store.load(hash);
        var hook = window.BYOGAccountSaves;
        if (hook && typeof hook.beforeStart === 'function') {
          // Signed in: give account cloud saves a chance to bring newer saves in first.
          try {
            var merged = await hook.beforeStart(hash, saved, await store.updated(hash));
            if (id !== startCounter) return false;
            if (Array.isArray(merged)) {
              saved = sanitizeEntries(merged);
              await store.save(hash, saved);
            }
          } catch (e) { /* offline or sync error: use the local saves */ }
        }
        if (id !== startCounter) return false;
        session = {
          hash: hash, html: html, token: '', version: 0, local: new Map(saved), session: sessionDataFor(hash), timer: null, dirty: false
        };
        render();
        return true;
      },
      // Forget this game's saves and restart it fresh.
      clearSaves: async function () {
        var s = session;
        if (!s) return false;
        clearTimeout(s.timer);
        s.timer = null;
        s.dirty = false;
        s.local.clear();
        s.session.clear();
        persistSession();
        s.version++;
        await store.remove(s.hash);
        notifySaved(s.hash, [], true);
        if (session !== s) return false;
        render();
        return true;
      },
      hasGame: function () { return !!session; },
      accountCurrent: function () {
        var s = session;
        if (!s) return null;
        flush();
        return { hash: s.hash, entries: Array.from(s.local.entries()) };
      },
      accountReplace: async function (hash, entries) {
        var clean = sanitizeEntries(entries);
        var s = session;
        if (s && s.hash === hash) {
          suppressNotify = true;
          try { flush(); } finally { suppressNotify = false; }
          s.local = new Map(clean);
          s.version++;
          await store.save(hash, clean);
          if (session !== s) return false;
          render();
          return true;
        }
        await store.save(hash, clean);
        return true;
      }
    };
  }

  // Account cloud saves (byog-account-cloud.js): the controller made below registers here.
  var accountController = null;
  var accountStore = null;

  window.BYOGSaves = Object.freeze({
    NS: NS,
    LIMITS: LIMITS,
    hashBytes: hashBytes,
    createController: function (iframe, mount) {
      var c = createController(iframe, mount);
      accountController = c;
      return c;
    },
    // Used only by byog-account-cloud.js on this page.
    accountSync: Object.freeze({
      current: function () { return accountController && accountController.accountCurrent ? accountController.accountCurrent() : null; },
      // Replace a game's local saves with entries from the account (restarts the game if it is open).
      replace: async function (hash, entries) {
        if (accountController && accountController.accountReplace) return accountController.accountReplace(hash, entries);
        return false;
      },
      updated: async function (hash) {
        if (!accountStore) accountStore = createStore();
        return accountStore.updated(hash);
      }
    })
  });
})();
