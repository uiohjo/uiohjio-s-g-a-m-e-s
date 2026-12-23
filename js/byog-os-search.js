/*
 * Uiohjo OS — Global Search Engine (Milestone 6, Stream C).
 *
 * Exposes window.BYOG_OS_KERNEL.search (OS.search) while strictly preserving
 * all M3–M5 kernel APIs.
 *
 * Features:
 *   E1  Global search across applications, files, settings, and commands
 *   E2  Search filters by type, date, and tags (filter chips + query tokens)
 *   E3  Zero-query view with recent items, recent searches, and descriptions
 *   E4  Keyboard shortcuts (Alt+Space, arrows, Enter, Esc) & quick actions
 *   E5  Safe recursive-descent calculator (no eval / no Function constructor)
 *   E6  Web search handoff (Uiohjo OS Browser / external tab, offline-aware)
 *   E7  App-content search (VFS text/notes content & Browser bookmarks/history)
 *   E8  Category-grouped results with right-hand metadata/content preview pane
 *   E9  Privacy-clearable search history & registerSearchProvider() API
 */
(function () {
  'use strict';

  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.search) return;

  if (OS.prefs && OS.prefs.define) {
    OS.prefs.define('search.history', { type: 'array', scope: 'deviceLocal', default: [] });
    OS.prefs.define('search.webEngine', { type: 'enum', scope: 'accountSynced', default: 'duckduckgo', values: ['duckduckgo', 'google', 'bing'] });
  }

  var providers = Object.create(null);
  var providerOrder = [];
  var registeredSettings = [];

  var modalEl = null;
  var backdropEl = null;
  var inputEl = null;
  var chipsEl = null;
  var listEl = null;
  var previewEl = null;
  var metaEl = null;

  var activeChip = 'all';
  var currentItems = [];
  var activeIndex = 0;
  var isOpenState = false;
  var prevFocus = null;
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

  function copyToClipboard(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).catch(function () {});
    }
  }

  // ===================== E5: Safe Recursive-Descent Math Parser (NO eval) =====================
  var MATH_FUNCS = {
    sqrt: Math.sqrt,
    abs: Math.abs,
    sin: Math.sin,
    cos: Math.cos,
    tan: Math.tan,
    log: function (x) { return Math.log(x) / Math.LN10; },
    ln: Math.log,
    round: Math.round,
    floor: Math.floor,
    ceil: Math.ceil,
    pow: Math.pow,
    min: Math.min,
    max: Math.max
  };
  var MATH_CONSTS = { pi: Math.PI, e: Math.E };

  function tokenizeMath(expr) {
    var tokens = [];
    var i = 0, len = expr.length;
    while (i < len) {
      var ch = expr[i];
      if (/\s/.test(ch)) { i++; continue; }
      if (/[0-9.]/.test(ch)) {
        var num = '';
        var dots = 0;
        while (i < len && /[0-9.]/.test(expr[i])) {
          if (expr[i] === '.') dots++;
          if (dots > 1) return null;
          num += expr[i++];
        }
        var v = parseFloat(num);
        if (!isFinite(v)) return null;
        tokens.push({ t: 'num', v: v });
        continue;
      }
      if (/[a-zA-Z]/.test(ch)) {
        var id = '';
        while (i < len && /[a-zA-Z0-9]/.test(expr[i])) id += expr[i++];
        tokens.push({ t: 'id', v: id.toLowerCase() });
        continue;
      }
      if ('+-*/%^(),'.indexOf(ch) !== -1) {
        tokens.push({ t: 'op', v: ch });
        i++;
        continue;
      }
      return null;
    }
    return tokens;
  }

  function evalMath(raw) {
    if (typeof raw !== 'string') return null;
    var s = raw.trim();
    if (!s || s.length > 120) return null;
    // Must contain at least one digit and an operator or known math function
    if (!/[0-9]/.test(s)) return null;
    if (!/[+\-*/%^()]/.test(s) && !/^(sqrt|abs|sin|cos|tan|log|ln|round|floor|ceil|pow|min|max)\s*\(/i.test(s)) return null;

    var tokens = tokenizeMath(s);
    if (!tokens || !tokens.length) return null;
    var pos = 0;

    function peek() { return tokens[pos] || null; }
    function next() { return tokens[pos++] || null; }

    function parseExpr() {
      var left = parseTerm();
      while (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
        var op = next().v;
        var right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    }

    function parseTerm() {
      var left = parsePower();
      while (peek() && peek().t === 'op' && (peek().v === '*' || peek().v === '/' || peek().v === '%')) {
        var op = next().v;
        var right = parsePower();
        if (op === '*') left = left * right;
        else if (op === '/') { if (right === 0) throw new Error('Division by zero'); left = left / right; }
        else left = left % right;
      }
      return left;
    }

    function parsePower() {
      var base = parseUnary();
      if (peek() && peek().t === 'op' && peek().v === '^') {
        next();
        var exp = parsePower();
        return Math.pow(base, exp);
      }
      return base;
    }

    function parseUnary() {
      if (peek() && peek().t === 'op' && (peek().v === '+' || peek().v === '-')) {
        var op = next().v;
        var val = parseUnary();
        return op === '-' ? -val : val;
      }
      return parsePrimary();
    }

    function parsePrimary() {
      var tk = peek();
      if (!tk) throw new Error('Unexpected end');
      if (tk.t === 'num') { next(); return tk.v; }
      if (tk.t === 'id') {
        next();
        if (peek() && peek().t === 'op' && peek().v === '(') {
          var fn = MATH_FUNCS[tk.v];
          if (!fn) throw new Error('Unknown function');
          next(); // '('
          var args = [];
          if (!(peek() && peek().t === 'op' && peek().v === ')')) {
            args.push(parseExpr());
            while (peek() && peek().t === 'op' && peek().v === ',') {
              next();
              args.push(parseExpr());
            }
          }
          if (!(peek() && peek().t === 'op' && peek().v === ')')) throw new Error('Missing )');
          next(); // ')'
          return fn.apply(null, args);
        }
        if (Object.prototype.hasOwnProperty.call(MATH_CONSTS, tk.v)) return MATH_CONSTS[tk.v];
        throw new Error('Unknown identifier');
      }
      if (tk.t === 'op' && tk.v === '(') {
        next();
        var inner = parseExpr();
        if (!(peek() && peek().t === 'op' && peek().v === ')')) throw new Error('Missing )');
        next();
        return inner;
      }
      throw new Error('Unexpected token');
    }

    try {
      var value = parseExpr();
      if (pos !== tokens.length) return null;
      if (typeof value !== 'number' || !isFinite(value)) return null;
      var formatted = Number.isInteger(value) ? String(value) : String(parseFloat(value.toPrecision(12)));
      return { ok: true, expression: s, value: value, formatted: formatted };
    } catch (e) {
      return null;
    }
  }

  // ===================== E2: Query & Filter Parsing =====================
  function parseQuery(raw) {
    var str = String(raw || '').trim();
    var filters = { type: null, tag: null, after: null, before: null };
    var words = [];
    str.split(/\s+/).forEach(function (tok) {
      if (!tok) return;
      var m = tok.match(/^(type|tag|after|before):(.+)$/i);
      if (m) {
        var k = m[1].toLowerCase();
        var v = m[2].trim().toLowerCase();
        if (k === 'after' || k === 'before') {
          var ts = Date.parse(v);
          if (!isNaN(ts)) filters[k] = ts;
        } else {
          filters[k] = v;
        }
      } else {
        words.push(tok);
      }
    });
    return { raw: str, text: words.join(' ').trim(), filters: filters };
  }

  // ===================== E9: Search History & Provider Registry =====================
  function getHistory() {
    var arr = getPref('search.history', []);
    return Array.isArray(arr) ? arr.slice() : [];
  }

  function recordHistory(q) {
    var s = String(q || '').trim();
    if (!s || s.length < 2) return;
    var hist = getHistory().filter(function (x) { return x !== s; });
    hist.unshift(s);
    if (hist.length > 20) hist = hist.slice(0, 20);
    setPref('search.history', hist);
  }

  function clearHistory() {
    setPref('search.history', []);
    emit('search:historyCleared', {});
    if (isOpenState) renderResults();
  }

  function registerSearchProvider(id, fn, opts) {
    if (!id || typeof fn !== 'function') throw new Error('registerSearchProvider(id, fn) requires id and function');
    opts = opts || {};
    var isNew = !providers[id];
    providers[id] = {
      id: id,
      fn: fn,
      group: opts.group || id,
      priority: opts.priority != null ? opts.priority : 50
    };
    if (isNew) providerOrder.push(id);
    providerOrder.sort(function (a, b) { return providers[a].priority - providers[b].priority; });
    return function () { unregisterSearchProvider(id); };
  }

  function unregisterSearchProvider(id) {
    if (!providers[id]) return false;
    delete providers[id];
    providerOrder = providerOrder.filter(function (x) { return x !== id; });
    return true;
  }

  function registerSetting(entry) {
    if (!entry || !entry.id || !entry.title) return;
    registeredSettings = registeredSettings.filter(function (x) { return x.id !== entry.id; });
    registeredSettings.push({
      id: entry.id,
      title: entry.title,
      section: entry.section || 'Settings',
      description: entry.description || '',
      keywords: entry.keywords || ''
    });
  }

  // ===================== Built-in Search Providers (E1, E5, E6, E7) =====================
  // 1. Calculator provider (E5)
  registerSearchProvider('calculator', function (ctx) {
    if (!ctx.text || (ctx.filters.type && ctx.filters.type !== 'calculator' && ctx.filters.type !== 'math')) return [];
    var res = evalMath(ctx.raw);
    if (!res) return [];
    return [{
      id: 'calc:' + res.expression,
      group: 'Calculator',
      type: 'calculator',
      title: '= ' + res.formatted,
      subtitle: res.expression,
      description: 'Inline math result for ' + res.expression,
      icon: '🧮',
      score: 1000,
      preview: { expression: res.expression, result: res.formatted },
      action: function () { copyToClipboard(res.formatted); },
      quickActions: [
        { label: 'Copy Answer', fn: function () { copyToClipboard(res.formatted); } },
        { label: 'Open Calculator', fn: function () { if (OS.registry) OS.registry.open('calculator'); } }
      ]
    }];
  }, { group: 'Calculator', priority: 10 });

  // 2. Applications & Custom Shortcuts provider (E1)
  registerSearchProvider('apps', function (ctx) {
    if (ctx.filters.type && ctx.filters.type !== 'app' && ctx.filters.type !== 'apps') return [];
    if (ctx.filters.tag || ctx.filters.after || ctx.filters.before) return [];
    var q = ctx.text.toLowerCase();
    var out = [];
    if (OS.registry) {
      OS.registry.list().forEach(function (app) {
        var hay = (app.title + ' ' + app.id + ' ' + (app.keywords || '')).toLowerCase();
        if (q && hay.indexOf(q) === -1) return;
        var score = !q ? 50 : (app.title.toLowerCase().indexOf(q) === 0 ? 120 : 80);
        out.push({
          id: 'app:' + app.id,
          group: 'Applications',
          type: 'app',
          title: app.title,
          subtitle: app.group === 'system' ? 'System application' : 'Application',
          description: app.keywords || ('Launch ' + app.title),
          icon: '📦',
          score: score,
          action: function () { OS.registry.open(app.id); },
          quickActions: [
            { label: 'Open', fn: function () { OS.registry.open(app.id); } }
          ]
        });
      });
    }
    if (OS.launcher && OS.launcher.listCustomShortcuts) {
      OS.launcher.listCustomShortcuts().forEach(function (sc) {
        var hay = (sc.title + ' ' + sc.target + ' ' + sc.kind).toLowerCase();
        if (q && hay.indexOf(q) === -1) return;
        out.push({
          id: 'lsc:' + sc.id,
          group: 'Applications',
          type: 'app',
          title: sc.title,
          subtitle: 'Custom shortcut (' + sc.kind + ')',
          description: sc.target,
          icon: '⚡',
          score: 75,
          action: function () {
            if (sc.kind === 'url' && OS.registry) OS.registry.open('browser', sc.target);
            else if (sc.kind === 'file' && window.__byogOSFS) window.__byogOSFS.openNode(sc.target);
            else if (sc.kind === 'command' && OS.keys) OS.keys.execute(sc.target);
          },
          quickActions: [{ label: 'Open', fn: function () {
            if (sc.kind === 'url' && OS.registry) OS.registry.open('browser', sc.target);
            else if (sc.kind === 'file' && window.__byogOSFS) window.__byogOSFS.openNode(sc.target);
            else if (sc.kind === 'command' && OS.keys) OS.keys.execute(sc.target);
          } }]
        });
      });
    }
    return out;
  }, { group: 'Applications', priority: 20 });

  // 3. Files provider over VFS v2 (E1, E2)
  registerSearchProvider('files', function (ctx) {
    var t = ctx.filters.type;
    if (t && t !== 'file' && t !== 'files' && t !== 'folder' && t !== 'dir' && t !== 'image' && t !== 'text') return [];
    var FS = window.__byogOSFS;
    if (!FS || !FS.all) return [];
    var q = ctx.text.toLowerCase();
    var all = FS.all();
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var n = all[i];
      if (!n || !n.path || n.path === '/' || n.path.indexOf('/Trash') === 0) continue;
      if (n.meta && n.meta.hidden && !q) continue;
      var name = n.path.split('/').pop() || n.path;
      var tags = (n.meta && Array.isArray(n.meta.tags)) ? n.meta.tags : [];
      var desc = (n.meta && n.meta.description) ? String(n.meta.description) : '';
      var mime = String(n.mime || '');

      if (t === 'folder' || t === 'dir') { if (n.type !== 'dir') continue; }
      else if (t === 'image') { if (mime.indexOf('image/') !== 0) continue; }
      else if (t === 'text') { if (mime.indexOf('text/') !== 0 && !/\.(txt|md|json|js|css|html)$/i.test(name)) continue; }

      if (ctx.filters.tag) {
        var hasTag = tags.some(function (tg) { return String(tg).toLowerCase().indexOf(ctx.filters.tag) !== -1; });
        if (!hasTag) continue;
      }
      if (ctx.filters.after && (n.mtime || 0) < ctx.filters.after) continue;
      if (ctx.filters.before && (n.mtime || 0) > ctx.filters.before) continue;

      if (q) {
        var hay = (name + ' ' + n.path + ' ' + desc + ' ' + tags.join(' ')).toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      (function (node, fileName, fileTags, fileDesc) {
        var parentDir = node.path.slice(0, node.path.lastIndexOf('/')) || '/';
        out.push({
          id: 'file:' + node.path,
          group: 'Files',
          type: 'file',
          title: fileName,
          subtitle: parentDir,
          description: fileDesc || (node.type === 'dir' ? 'Folder' : (node.mime || 'File')),
          icon: node.type === 'dir' ? '📁' : (mime.indexOf('image/') === 0 ? '🖼️' : '📄'),
          score: q && fileName.toLowerCase().indexOf(q) === 0 ? 110 : 70,
          preview: {
            path: node.path,
            type: node.type,
            mime: node.mime || '',
            mtime: node.mtime ? new Date(node.mtime).toLocaleString() : '',
            tags: fileTags,
            snippet: (node.type === 'file' && typeof node.data === 'string' && node.data.indexOf('data:') !== 0) ? node.data.slice(0, 220) : ''
          },
          action: function () {
            if (node.type === 'dir' && OS.registry) OS.registry.open('files', node.path);
            else if (FS.openNode) FS.openNode(node.path);
          },
          quickActions: [
            { label: 'Open', fn: function () { if (node.type === 'dir' && OS.registry) OS.registry.open('files', node.path); else if (FS.openNode) FS.openNode(node.path); } },
            { label: 'Reveal in Files', fn: function () { if (OS.registry) OS.registry.open('files', parentDir); } },
            { label: 'Copy Path', fn: function () { copyToClipboard(node.path); } }
          ]
        });
      })(n, name, tags, desc);
      if (out.length >= 25) break;
    }
    return out;
  }, { group: 'Files', priority: 30 });

  // 4. Settings provider (E1)
  registerSearchProvider('settings', function (ctx) {
    if (ctx.filters.type && ctx.filters.type !== 'setting' && ctx.filters.type !== 'settings') return [];
    if (ctx.filters.tag || ctx.filters.after || ctx.filters.before) return [];
    var q = ctx.text.toLowerCase();
    if (!q && ctx.filters.type !== 'setting' && ctx.filters.type !== 'settings') return [];
    var out = [];
    var seen = Object.create(null);

    // Registered settings sections
    registeredSettings.forEach(function (s) {
      var hay = (s.title + ' ' + s.section + ' ' + s.description + ' ' + s.keywords).toLowerCase();
      if (q && hay.indexOf(q) === -1) return;
      seen[s.id] = true;
      out.push({
        id: 'setting:' + s.id,
        group: 'Settings',
        type: 'setting',
        title: s.title,
        subtitle: 'Settings › ' + s.section,
        description: s.description || ('Open ' + s.section + ' in Settings'),
        icon: '⚙️',
        score: 85,
        action: function () { if (OS.registry) OS.registry.open('settings', s.section); },
        quickActions: [{ label: 'Open Settings', fn: function () { if (OS.registry) OS.registry.open('settings', s.section); } }]
      });
    });

    // Also index OS.prefs.schema() keys
    if (OS.prefs && OS.prefs.schema) {
      var schema = OS.prefs.schema();
      Object.keys(schema).forEach(function (key) {
        if (seen[key]) return;
        var hay = (key + ' ' + schema[key].scope + ' ' + schema[key].type).toLowerCase();
        if (q && hay.indexOf(q) === -1) return;
        out.push({
          id: 'pref:' + key,
          group: 'Settings',
          type: 'setting',
          title: key,
          subtitle: 'Preference (' + schema[key].scope + ')',
          description: 'Current value: ' + JSON.stringify(getPref(key, schema[key].default)),
          icon: '🔧',
          score: 60,
          action: function () { if (OS.registry) OS.registry.open('settings'); },
          quickActions: [{ label: 'Open Settings', fn: function () { if (OS.registry) OS.registry.open('settings'); } }]
        });
      });
    }
    return out.slice(0, 15);
  }, { group: 'Settings', priority: 40 });

  // 5. App-Content Search provider (E7: VFS text content + Browser bookmarks/history)
  registerSearchProvider('app-content', function (ctx) {
    if (ctx.filters.type && ctx.filters.type !== 'content' && ctx.filters.type !== 'note' && ctx.filters.type !== 'bookmark') return [];
    var q = ctx.text.toLowerCase();
    if (!q || q.length < 2) return [];
    var out = [];

    // Text file contents in VFS
    var FS = window.__byogOSFS;
    if (FS && FS.all) {
      var all = FS.all();
      for (var i = 0; i < all.length; i++) {
        var n = all[i];
        if (!n || n.type !== 'file' || typeof n.data !== 'string' || n.data.indexOf('data:') === 0) continue;
        if (n.path.indexOf('/Trash') === 0) continue;
        var idx = n.data.toLowerCase().indexOf(q);
        if (idx === -1) continue;
        var start = Math.max(0, idx - 32);
        var snippet = n.data.slice(start, start + 140).replace(/\s+/g, ' ');
        (function (node, snip) {
          out.push({
            id: 'content:' + node.path,
            group: 'App Content',
            type: 'content',
            title: node.path.split('/').pop(),
            subtitle: 'Text match in ' + node.path,
            description: '…' + snip + '…',
            icon: '📝',
            score: 68,
            preview: { path: node.path, snippet: snip },
            action: function () { if (FS.openNode) FS.openNode(node.path); },
            quickActions: [
              { label: 'Open in Editor', fn: function () { if (FS.openNode) FS.openNode(node.path); } },
              { label: 'Copy Path', fn: function () { copyToClipboard(node.path); } }
            ]
          });
        })(n, snippet);
        if (out.length >= 10) break;
      }
    }

    // Browser history matches
    try {
      var hist = JSON.parse(localStorage.getItem('byog-os-browser-history-v1') || '[]');
      if (Array.isArray(hist)) {
        hist.forEach(function (item) {
          if (!item || !item.url) return;
          var hay = (String(item.title || '') + ' ' + String(item.url)).toLowerCase();
          if (hay.indexOf(q) === -1) return;
          out.push({
            id: 'browser:' + item.url,
            group: 'App Content',
            type: 'content',
            title: item.title || item.url,
            subtitle: 'Browser History',
            description: item.url,
            icon: '🌐',
            score: 62,
            action: function () { if (OS.registry) OS.registry.open('browser', item.url); },
            quickActions: [{ label: 'Open in Browser', fn: function () { if (OS.registry) OS.registry.open('browser', item.url); } }]
          });
        });
      }
    } catch (e) {}

    return out.slice(0, 12);
  }, { group: 'App Content', priority: 50 });

  // 6. Commands provider (E4)
  registerSearchProvider('commands', function (ctx) {
    if (ctx.filters.type && ctx.filters.type !== 'command' && ctx.filters.type !== 'commands') return [];
    if (ctx.filters.tag || ctx.filters.after || ctx.filters.before) return [];
    var q = ctx.text.toLowerCase();
    if (!q && ctx.filters.type !== 'command' && ctx.filters.type !== 'commands') return [];
    if (!OS.keys || !OS.keys.listCommands) return [];
    return OS.keys.listCommands().filter(function (c) {
      if (!q) return true;
      return (c.title + ' ' + c.id + ' ' + (c.category || '')).toLowerCase().indexOf(q) !== -1;
    }).slice(0, 10).map(function (c) {
      return {
        id: 'cmd:' + c.id,
        group: 'Commands',
        type: 'command',
        title: c.title,
        subtitle: (c.category || 'Command') + (c.chord ? ' · ' + c.chord : ''),
        description: 'Run OS command ' + c.id,
        icon: '⌘',
        score: 65,
        action: function () { OS.keys.execute(c.id); },
        quickActions: [{ label: 'Run Command', fn: function () { OS.keys.execute(c.id); } }]
      };
    });
  }, { group: 'Commands', priority: 60 });

  // 7. Web Search provider (E6)
  registerSearchProvider('web', function (ctx) {
    if (!ctx.text || ctx.filters.type && ctx.filters.type !== 'web') return [];
    var engine = getPref('search.webEngine', 'duckduckgo');
    var encoded = encodeURIComponent(ctx.text);
    var url = engine === 'google'
      ? 'https://www.google.com/search?q=' + encoded
      : engine === 'bing'
        ? 'https://www.bing.com/search?q=' + encoded
        : 'https://duckduckgo.com/?q=' + encoded;
    var offline = (navigator.onLine === false) || (location.protocol === 'file:');
    return [{
      id: 'web:' + ctx.text,
      group: 'Web',
      type: 'web',
      title: 'Search the web for "' + ctx.text + '"',
      subtitle: offline ? 'Offline mode — connect to browse' : ('Via ' + engine + ' in Uiohjo OS Browser'),
      description: url,
      icon: '🔎',
      score: 20,
      offline: offline,
      action: function () {
        if (OS.registry && OS.registry.get('browser')) OS.registry.open('browser', url);
        else window.open(url, '_blank', 'noopener,noreferrer');
      },
      quickActions: [
        { label: 'Open in Browser', fn: function () { if (OS.registry) OS.registry.open('browser', url); } },
        { label: 'Open External Tab', fn: function () { window.open(url, '_blank', 'noopener,noreferrer'); } }
      ]
    }];
  }, { group: 'Web', priority: 90 });

  // ===================== Query Engine =====================
  function query(rawQuery, opts) {
    var t0 = performance.now ? performance.now() : Date.now();
    opts = opts || {};
    var parsed = parseQuery(rawQuery);
    if (opts.type && !parsed.filters.type && opts.type !== 'all') {
      parsed.filters.type = opts.type;
    }

    var allItems = [];
    providerOrder.forEach(function (id) {
      var p = providers[id];
      if (!p) return;
      try {
        var res = p.fn(parsed);
        if (Array.isArray(res)) {
          for (var i = 0; i < res.length; i++) {
            if (res[i]) allItems.push(res[i]);
          }
        }
      } catch (e) {}
    });

    // Group results preserving provider priority order
    var groupMap = Object.create(null);
    var groups = [];
    allItems.forEach(function (item) {
      var g = item.group || 'Other';
      if (!groupMap[g]) {
        groupMap[g] = { name: g, items: [] };
        groups.push(groupMap[g]);
      }
      groupMap[g].items.push(item);
    });
    groups.forEach(function (g) {
      g.items.sort(function (a, b) { return (b.score || 0) - (a.score || 0); });
    });

    var flat = [];
    groups.forEach(function (g) {
      g.items.forEach(function (it) { flat.push(it); });
    });

    var elapsedMs = Math.max(0, (performance.now ? performance.now() : Date.now()) - t0);
    return {
      query: parsed.raw,
      text: parsed.text,
      filters: parsed.filters,
      groups: groups,
      items: flat,
      elapsedMs: elapsedMs
    };
  }

  // ===================== E3 + E8: Global Search UI =====================
  function buildUI() {
    if (modalEl) return;
    backdropEl = h('div', 'byog-os-search-backdrop');
    backdropEl.id = 'byog-os-search-backdrop';
    backdropEl.hidden = true;

    modalEl = h('div', 'byog-os-search-modal');
    modalEl.id = 'byog-os-search-modal';
    modalEl.setAttribute('role', 'dialog');
    modalEl.setAttribute('aria-modal', 'true');
    modalEl.setAttribute('aria-label', 'Global Search');

    var top = h('div', 'byog-os-search-top');
    inputEl = h('input', 'byog-os-search-input');
    inputEl.id = 'byog-os-search-input';
    inputEl.type = 'search';
    inputEl.placeholder = 'Search apps, files, settings, math (e.g. 12*8+4), or type:file tag:work...';
    inputEl.setAttribute('aria-label', 'Global search query');
    inputEl.autocomplete = 'off';
    var closeBtn = h('button', 'byog-os-search-close', 'Esc');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Close Global Search');
    closeBtn.addEventListener('click', close);
    top.appendChild(inputEl);
    top.appendChild(closeBtn);
    modalEl.appendChild(top);

    chipsEl = h('div', 'byog-os-search-chips');
    chipsEl.setAttribute('role', 'tablist');
    [['all', 'All'], ['app', 'Apps'], ['file', 'Files'], ['setting', 'Settings'], ['content', 'Content'], ['command', 'Commands']].forEach(function (c) {
      var b = h('button', 'byog-os-search-chip' + (c[0] === activeChip ? ' is-active' : ''), c[1]);
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('data-chip', c[0]);
      b.addEventListener('click', function () {
        activeChip = c[0];
        Array.prototype.forEach.call(chipsEl.querySelectorAll('.byog-os-search-chip'), function (x) {
          x.classList.toggle('is-active', x.getAttribute('data-chip') === activeChip);
        });
        renderResults();
      });
      chipsEl.appendChild(b);
    });
    modalEl.appendChild(chipsEl);

    var split = h('div', 'byog-os-search-split');
    listEl = h('div', 'byog-os-search-list');
    listEl.setAttribute('role', 'listbox');
    previewEl = h('div', 'byog-os-search-preview');
    split.appendChild(listEl);
    split.appendChild(previewEl);
    modalEl.appendChild(split);

    metaEl = h('div', 'byog-os-search-meta');
    modalEl.appendChild(metaEl);

    backdropEl.appendChild(modalEl);
    document.body.appendChild(backdropEl);

    backdropEl.addEventListener('pointerdown', function (e) {
      if (e.target === backdropEl) close();
    });

    inputEl.addEventListener('input', function () {
      activeIndex = 0;
      renderResults();
    });

    modalEl.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (currentItems.length) {
          activeIndex = (activeIndex + 1) % currentItems.length;
          paintSelection();
        }
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (currentItems.length) {
          activeIndex = (activeIndex - 1 + currentItems.length) % currentItems.length;
          paintSelection();
        }
      } else if (e.key === 'Enter') {
        e.preventDefault();
        var item = currentItems[activeIndex];
        if (item && item.action) {
          if (inputEl.value.trim()) recordHistory(inputEl.value.trim());
          close();
          item.action();
        }
      }
    });
  }

  function paintPreview(item) {
    if (!previewEl) return;
    previewEl.textContent = '';
    if (!item) {
      previewEl.appendChild(h('p', 'byog-os-search-preview-empty', 'Select a result to inspect details and quick actions.'));
      return;
    }
    var head = h('div', 'byog-os-search-preview-head');
    head.appendChild(h('span', 'byog-os-search-preview-icon', item.icon || '🔎'));
    var titles = h('div', 'byog-os-search-preview-titles');
    titles.appendChild(h('div', 'byog-os-search-preview-title', item.title));
    if (item.subtitle) titles.appendChild(h('div', 'byog-os-search-preview-sub', item.subtitle));
    head.appendChild(titles);
    previewEl.appendChild(head);

    if (item.description) {
      previewEl.appendChild(h('p', 'byog-os-search-preview-desc', item.description));
    }

    if (item.preview) {
      var dl = h('div', 'byog-os-search-preview-meta');
      if (item.preview.path) dl.appendChild(h('div', '', 'Path: ' + item.preview.path));
      if (item.preview.mtime) dl.appendChild(h('div', '', 'Modified: ' + item.preview.mtime));
      if (item.preview.tags && item.preview.tags.length) dl.appendChild(h('div', '', 'Tags: ' + item.preview.tags.join(', ')));
      if (item.preview.snippet) dl.appendChild(h('pre', 'byog-os-search-preview-snippet', item.preview.snippet));
      previewEl.appendChild(dl);
    }

    if (item.quickActions && item.quickActions.length) {
      var actions = h('div', 'byog-os-search-quick-actions');
      item.quickActions.forEach(function (qa) {
        var b = h('button', 'byog-os-search-qa-btn', qa.label);
        b.type = 'button';
        b.addEventListener('click', function () {
          if (inputEl && inputEl.value.trim()) recordHistory(inputEl.value.trim());
          close();
          if (qa.fn) qa.fn();
        });
        actions.appendChild(b);
      });
      previewEl.appendChild(actions);
    }
  }

  function paintSelection() {
    if (!listEl) return;
    var rows = Array.prototype.slice.call(listEl.querySelectorAll('.byog-os-search-row'));
    rows.forEach(function (r, idx) {
      var on = idx === activeIndex;
      r.classList.toggle('is-active', on);
      r.setAttribute('aria-selected', on ? 'true' : 'false');
      if (on && r.scrollIntoView) r.scrollIntoView({ block: 'nearest' });
    });
    paintPreview(currentItems[activeIndex] || null);
  }

  function renderZeroQuery() {
    listEl.textContent = '';
    currentItems = [];
    activeIndex = 0;

    // Recent Searches
    var hist = getHistory();
    if (hist.length) {
      var hHead = h('div', 'byog-os-search-group-head');
      hHead.appendChild(h('span', '', 'Recent Searches'));
      var clr = h('button', 'byog-os-search-clear-hist', 'Clear');
      clr.type = 'button';
      clr.addEventListener('click', clearHistory);
      hHead.appendChild(clr);
      listEl.appendChild(hHead);
      hist.slice(0, 5).forEach(function (term) {
        var row = h('button', 'byog-os-search-row');
        row.type = 'button';
        row.setAttribute('role', 'option');
        row.appendChild(h('span', 'byog-os-search-row-icon', '🕘'));
        row.appendChild(h('span', 'byog-os-search-row-title', term));
        row.addEventListener('click', function () {
          inputEl.value = term;
          renderResults();
        });
        listEl.appendChild(row);
        currentItems.push({
          id: 'hist:' + term,
          title: term,
          subtitle: 'Recent search',
          description: 'Run search for "' + term + '"',
          icon: '🕘',
          action: function () { inputEl.value = term; open(term); }
        });
      });
    }

    // Recent Apps
    var recentApps = (OS.launcher && OS.launcher.getRecent) ? OS.launcher.getRecent(5) : [];
    if (recentApps.length && OS.registry) {
      listEl.appendChild(h('div', 'byog-os-search-group-head', 'Recent Applications'));
      recentApps.forEach(function (ra) {
        var desc = OS.registry.get(ra.id);
        if (!desc) return;
        var item = {
          id: 'rec-app:' + desc.id,
          title: desc.title,
          subtitle: 'Recent application',
          description: desc.keywords || ('Launch ' + desc.title),
          icon: '📦',
          action: function () { OS.registry.open(desc.id); },
          quickActions: [{ label: 'Open', fn: function () { OS.registry.open(desc.id); } }]
        };
        appendResultRow(item);
      });
    }

    // Recent Files
    var FS = window.__byogOSFS;
    if (FS && FS.all) {
      var files = FS.all().filter(function (n) {
        return n && n.type === 'file' && n.path.indexOf('/Trash') !== 0 && !(n.meta && n.meta.hidden);
      }).sort(function (a, b) { return (b.mtime || 0) - (a.mtime || 0); }).slice(0, 5);
      if (files.length) {
        listEl.appendChild(h('div', 'byog-os-search-group-head', 'Recent Files'));
        files.forEach(function (n) {
          var name = n.path.split('/').pop();
          var item = {
            id: 'rec-file:' + n.path,
            title: name,
            subtitle: n.path,
            description: (n.meta && n.meta.description) || 'Recent file',
            icon: '📄',
            preview: { path: n.path, mtime: n.mtime ? new Date(n.mtime).toLocaleString() : '' },
            action: function () { if (FS.openNode) FS.openNode(n.path); },
            quickActions: [{ label: 'Open', fn: function () { if (FS.openNode) FS.openNode(n.path); } }]
          };
          appendResultRow(item);
        });
      }
    }

    if (!currentItems.length) {
      listEl.appendChild(h('p', 'byog-os-search-empty', 'Type to search apps, files, settings, or calculate expressions like 24 * 7.'));
    }
    metaEl.textContent = 'Tips: type:file  tag:work  after:2026-01-01  or enter math like (12+8)*3';
    paintSelection();
  }

  function appendResultRow(item) {
    var idx = currentItems.length;
    currentItems.push(item);
    var row = h('button', 'byog-os-search-row');
    row.type = 'button';
    row.setAttribute('role', 'option');
    row.setAttribute('data-result-id', item.id);
    row.appendChild(h('span', 'byog-os-search-row-icon', item.icon || '🔎'));
    var txt = h('span', 'byog-os-search-row-text');
    txt.appendChild(h('span', 'byog-os-search-row-title', item.title));
    if (item.subtitle) txt.appendChild(h('span', 'byog-os-search-row-sub', item.subtitle));
    row.appendChild(txt);
    row.addEventListener('mouseenter', function () { activeIndex = idx; paintSelection(); });
    row.addEventListener('click', function () {
      if (inputEl && inputEl.value.trim()) recordHistory(inputEl.value.trim());
      close();
      if (item.action) item.action();
    });
    listEl.appendChild(row);
  }

  function renderResults() {
    if (!listEl || !inputEl) return;
    var raw = inputEl.value.trim();
    if (!raw && activeChip === 'all') {
      renderZeroQuery();
      return;
    }

    var res = query(raw, { type: activeChip });
    listEl.textContent = '';
    currentItems = [];
    activeIndex = 0;

    if (!res.groups.length) {
      listEl.appendChild(h('p', 'byog-os-search-empty', 'No results found for "' + raw + '".'));
      paintPreview(null);
      metaEl.textContent = '0 results (' + res.elapsedMs.toFixed(1) + ' ms)';
      return;
    }

    res.groups.forEach(function (g) {
      listEl.appendChild(h('div', 'byog-os-search-group-head', g.name + ' (' + g.items.length + ')'));
      g.items.forEach(appendResultRow);
    });

    metaEl.textContent = res.items.length + ' result' + (res.items.length === 1 ? '' : 's') + ' in ' + res.elapsedMs.toFixed(1) + ' ms';
    paintSelection();
  }

  function open(initialQuery) {
    buildUI();
    prevFocus = document.activeElement;
    isOpenState = true;
    backdropEl.hidden = false;
    if (typeof initialQuery === 'string') inputEl.value = initialQuery;
    renderResults();
    setTimeout(function () { if (inputEl) { inputEl.focus({ preventScroll: true }); inputEl.select(); } }, 0);
    emit('search:open', {});
  }

  function close() {
    if (!isOpenState) return;
    isOpenState = false;
    if (backdropEl) backdropEl.hidden = true;
    if (prevFocus && prevFocus.focus) {
      try { prevFocus.focus({ preventScroll: true }); } catch (e) {}
    }
    emit('search:close', {});
  }

  function toggle(initialQuery) {
    if (isOpenState) close();
    else open(initialQuery);
  }

  function isOpen() {
    return isOpenState;
  }

  // ===================== Init =====================
  function init() {
    if (initialized) return;
    initialized = true;

    if (OS.keys && OS.keys.registerCommand) {
      OS.keys.registerCommand({
        id: 'os.globalSearch',
        title: 'Open Global Search',
        category: 'Navigation',
        defaultChord: 'Alt+Space',
        scope: 'global',
        run: function () { toggle(); }
      });
    }

    // Seed built-in Settings sections so Global Search indexes them immediately
    [
      { id: 'appearance', title: 'Appearance & Wallpapers', section: 'Appearance', keywords: 'theme dark light automatic accent colors title bar transparency blur animation wallpaper slideshow solid gradient photo' },
      { id: 'desktop', title: 'Desktop Icons, Widgets & Layouts', section: 'Desktop', keywords: 'icons size hide show auto-arrange widgets sticky notes layouts profiles' },
      { id: 'looks', title: 'Themes & Appearance Profiles', section: 'Themes and profiles', keywords: 'theme pack import export share switch look save' },
      { id: 'applook', title: 'App Appearance', section: 'App appearance', keywords: 'program window own theme dark light accent color' },
      { id: 'icons', title: 'Icons, Pointer & Font', section: 'Icons, pointer and font', keywords: 'icon pack cursor mouse typeface size scale' },
      { id: 'lock', title: 'Lock Screen Picture', section: 'Lock screen', keywords: 'wallpaper background sign in' },
      { id: 'startup', title: 'Startup & Fast Boot', section: 'Startup', keywords: 'boot animation splash skip quick' },
      { id: 'dock', title: 'Taskbar, Dock & Launcher', section: 'Dock & Launcher', keywords: 'dock style floating compact transparency position bottom left right top size auto-hide magnify pin launcher grid' },
      { id: 'search', title: 'Global Search & History', section: 'Search', keywords: 'search engine history clear duckduckgo google bing' },
      { id: 'sound', title: 'Volume & Sound Effects', section: 'Sound', keywords: 'audio sfx mute volume sound pack custom' },
      { id: 'clock', title: 'Clock Format', section: 'Clock', keywords: '24-hour time date' },
      { id: 'notifications', title: 'Notifications & Do Not Disturb', section: 'Notifications', keywords: 'alerts dnd silent quiet block priority apps' },
      { id: 'focus', title: 'Focus Modes & Quiet Hours', section: 'Focus modes', keywords: 'dnd do not disturb schedule gaming allow' },
      { id: 'accessibility', title: 'Accessibility', section: 'Accessibility', keywords: 'high contrast scale text reduced motion pointer targets' },
      { id: 'shortcuts', title: 'Keyboard Shortcuts', section: 'Keyboard shortcuts', keywords: 'hotkeys keybindings rebind chords' },
      { id: 'storage', title: 'Storage & Backup', section: 'Storage', keywords: 'backup export import reset clear' }
    ].forEach(registerSetting);

    emit('search:ready', { version: 1 });
  }

  OS.search = Object.freeze({
    init: init,
    query: query,
    evalMath: evalMath,
    parseQuery: parseQuery,
    registerSearchProvider: registerSearchProvider,
    unregisterSearchProvider: unregisterSearchProvider,
    registerSetting: registerSetting,
    getHistory: getHistory,
    clearHistory: clearHistory,
    open: open,
    close: close,
    toggle: toggle,
    isOpen: isOpen
  });
})();
