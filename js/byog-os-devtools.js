/*
 * Uiohjo OS — Developer Tools and System Monitor (Milestone 11: L11, L12, L13).
 *
 * Both only look: nothing here changes a file, a setting or the account, except the buttons that close a program, empty a list or switch a background job.
 * The console runs what is typed in a closed frame (sandbox "allow-scripts", no network by CSP), never in the page.
 * What is shown can come from files, web apps or friends: it goes in as text.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (!OS.registry || !OS.prefs || !OS.crash) return;
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls) { var b = h('button', cls || 'byog-os-tool', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function FS() { return window.__byogOSFS; }
  function size(n) { return n >= 1073741824 ? (n / 1073741824).toFixed(1) + ' GB' : OS.appKit.fmtSize(n); }
  function clock(t) { return new Date(t).toLocaleTimeString(OS.time.locale(), { hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function json(v, max) {
    var seen = [], t; try { t = JSON.stringify(v, function (k, x) { if (x && typeof x === 'object') { if (x.nodeType || x === window) return '(page element)'; if (seen.indexOf(x) !== -1) return '(seen above)'; seen.push(x); } return typeof x === 'function' ? '(function)' : typeof x === 'string' && x.length > 2000 ? x.slice(0, 2000) + '\u2026 (' + x.length + ' characters)' : x; }, 1); } catch (e) { t = String(v); }
    t = t === undefined ? 'undefined' : t; return t.length > max ? t.slice(0, max) + '\u2026' : t;
  }
  // Pages across the top; a page is drawn when it is opened and tidies up when it is left.
  function pages(app, list) {
    app.body.textContent = ''; app.body.style.padding = '0';
    var root = h('div', 'byog-os-pw'), bar = h('div', 'byog-os-toolbar'), body = h('div', 'byog-os-pw-body'), stop = [], now = -1; root.appendChild(bar); root.appendChild(body); app.body.appendChild(root);
    var bs = list.map(function (p, i) { var b = btn(p[0], function () { go(i); }); bar.appendChild(b); return b; });
    function leave() { stop.forEach(function (f) { f(); }); stop = []; body.textContent = ''; now = -1; }
    function go(i) { leave(); now = i; bs.forEach(function (b, k) { b.setAttribute('aria-pressed', String(k === i)); }); body.scrollTop = 0; list[i][1](body, function (f) { stop.push(f); }); }
    app.onOpen = function () { if (now < 0) go(0); }; app.onClose = leave;
    app.onArg = function (a) { var i = a && list.findIndex(function (p) { return p[0] === a.page; }); if (i >= 0) go(i); };
    if (app.open) go(0);
  }
  function every(ms, fn, off) { fn(); var t = setInterval(function () { if (!document.hidden) fn(); }, ms); off(function () { clearInterval(t); }); }
  function table(heads, label) { var w = h('div', 'byog-os-pw-table'), t = h('table'), r = h('tr'), th = h('thead'), b = h('tbody'); t.setAttribute('aria-label', label); heads.forEach(function (x) { var c = h('th', '', x); c.scope = 'col'; r.appendChild(c); }); th.appendChild(r); t.appendChild(th); t.appendChild(b); w.appendChild(t); w.rows = b; return w; }
  function rowOf(cells) { var r = h('tr'); cells.forEach(function (c) { var d = h('td'); if (c && c.nodeType) d.appendChild(c); else d.textContent = c == null ? '' : String(c); r.appendChild(d); }); return r; }
  function finder(box, label, paint) { var i = h('input'); i.type = 'search'; i.placeholder = label; i.setAttribute('aria-label', label); i.addEventListener('input', paint); box.appendChild(i); return i; }
  // A searchable list on the left of its details. items(): [{ name, note, more() }]
  function explorer(box, off, label, items, watch) {
    var q = finder(box, label, paint), two = h('div', 'byog-os-pw-two'), ul = h('ul', 'byog-os-pw-list'), pre = h('pre', 'byog-os-pw-more', 'Choose an entry.'), n = h('p', 'byog-os-set-note'), chosen = null; pre.tabIndex = 0; pre.setAttribute('aria-label', 'Details');
    two.appendChild(ul); two.appendChild(pre); box.appendChild(n); box.appendChild(two);
    function paint() {
      var t = q.value.trim().toLowerCase(), all = items(), l = all.filter(function (x) { return (x.name + ' ' + x.note).toLowerCase().indexOf(t) !== -1; }), top = ul.scrollTop, had = ul.contains(document.activeElement) && document.activeElement.dataset.name;
      n.textContent = l.length + ' of ' + all.length + (l.length > 300 ? ', the first 300 are shown' : ''); ul.textContent = '';
      l.slice(0, 300).forEach(function (x) { var li = h('li'), b = btn('', function () { chosen = x.name; pre.textContent = x.more(); mark(); }, 'byog-os-pw-link'); b.dataset.name = x.name; b.appendChild(h('span', '', x.name)); b.appendChild(h('small', '', x.note)); li.appendChild(b); ul.appendChild(li); if (had === x.name) b.focus({ preventScroll: true }); if (chosen === x.name) pre.textContent = x.more(); });
      ul.scrollTop = top; mark();
    }
    function mark() { Array.prototype.forEach.call(ul.querySelectorAll('button'), function (b) { if (b.dataset.name === chosen) b.setAttribute('aria-current', 'true'); else b.removeAttribute('aria-current'); }); }
    var t = 0, on = true; if (watch) watch(function () { if (on && !t) t = setTimeout(function () { t = 0; if (on) paint(); }, 250); }); off(function () { on = false; clearTimeout(t); }); paint();
  }

  // ===================== L11: Developer Tools =====================
  function filesPage(box, off) {
    box.appendChild(h('p', 'byog-os-set-note', 'Every file and folder as it is stored, with its id. Ids stay the same when something is renamed or moved.'));
    explorer(box, off, 'Find by path, type or id', function () {
      return FS().all().sort(function (a, b) { return a.path < b.path ? -1 : 1; }).map(function (n) { return { name: n.path, note: (n.type === 'dir' ? 'folder' : n.mime || 'file') + ', ' + n.id, more: function () { var o = Object.assign({}, n); if (n.type === 'file') o.characters = String(n.data || '').length; return json(o, 6000); } }; });
    }, FS().watch);
  }
  function prefsPage(box, off) {
    box.appendChild(h('p', 'byog-os-set-note', 'Settings as the programs see them. \u201cAccount\u201d ones follow your account, the others stay on this device. Change them in Settings.'));
    var S = OS.prefs.schema(), keys = Object.keys(S).sort();
    explorer(box, off, 'Find a setting', function () {
      return keys.map(function (k) { var v = OS.prefs.get(k), std = JSON.stringify(v) === JSON.stringify(S[k].default); return { name: k, note: (S[k].scope === 'accountSynced' ? 'account' : 'device') + ', ' + S[k].type + (std ? '' : ', changed'), more: function () { return json({ value: v, standard: S[k].default, type: S[k].type, allowed: S[k].values || undefined, stays: S[k].scope === 'accountSynced' ? 'with the account' : 'on this device' }, 6000); } }; });
    }, function (f) { keys.forEach(function (k) { off(OS.prefs.watch(k, f)); }); });
  }
  function programsPage(box, off) {
    explorer(box, off, 'Find a program', function () {
      return OS.registry.list().map(function (d) { return { name: d.id, note: d.title + ', ' + (d.source || 'program') + (d.version ? ' ' + d.version : ''), more: function () { var o = {}; Object.keys(d).forEach(function (k) { if (k !== 'icon' && typeof d[k] !== 'function') o[k] = d[k]; }); if (OS.grants) o.mayUse = ['files', 'web', 'clipboard', 'automation', 'notifications'].filter(function (c) { try { return OS.grants.check(d.id, c); } catch (e) { return false; } }); return json(o, 6000); } }; });
    });
  }
  function syncPage(box, off) {
    var say = h('p', ''), list = h('div'), sync = window.__byogOSSync, on = true; box.appendChild(say); box.appendChild(btn('Sync now', function () { if (sync) Promise.resolve(sync.now()).then(paint, paint); }, 'byog-os-btn byog-os-btn--ghost')); box.appendChild(list); off(function () { on = false; });
    function paint() {
      say.textContent = sync && sync.status() || 'You are not signed in, so nothing is synced.';
      if (!sync || !sync.items) return;
      sync.items().then(function (l) {
        if (!on) return; list.textContent = ''; if (!l.length) return; var t = table(['Item', 'Kind', 'Revision', 'State'], 'Synced items');
        l.sort(function (a, b) { return a.same - b.same || (a.name < b.name ? -1 : 1); }).slice(0, 500).forEach(function (x) { t.rows.appendChild(rowOf([x.name, x.kind, x.rev > 0 ? x.rev : '', x.held ? 'kept here only' : x.same ? 'same as the account' : 'waiting to sync'])); }); list.appendChild(t);
      }).catch(function () {});
    }
    window.addEventListener('byog:desktop-sync', paint); off(function () { window.removeEventListener('byog:desktop-sync', paint); }); every(5000, paint, off);
  }
  function eventsPage(box, off) {
    var on = true, q, log = h('ol', 'byog-os-pw-log'), rows = [], pause = btn('Pause', function () { on = !on; pause.textContent = on ? 'Pause' : 'Continue'; });
    box.appendChild(h('p', 'byog-os-set-note', 'Messages the parts of the desktop send each other, newest first. They are recorded only while this page is open.')); box.appendChild(pause); box.appendChild(btn('Empty', function () { rows = []; paint(); })); q = finder(box, 'Show only', paint); box.appendChild(log);
    function paint() { var t = q.value.trim().toLowerCase(); log.textContent = ''; rows.filter(function (r) { return r.join(' ').toLowerCase().indexOf(t) !== -1; }).slice(0, 200).forEach(function (r) { var li = h('li'); li.appendChild(h('time', '', r[0])); li.appendChild(h('strong', '', r[1])); li.appendChild(h('code', '', r[2])); log.appendChild(li); }); if (!log.children.length) log.appendChild(h('li', '', 'Nothing yet. Open or move a window.')); }
    var wait = 0; off(OS.events.on('*', function (p, topic) { if (!on) return; rows.unshift([clock(Date.now()), topic, p === undefined ? '' : json(p, 400).replace(/\n\s*/g, ' ')]); rows.length = Math.min(rows.length, 400); if (!wait) wait = setTimeout(function () { wait = 0; if (log.isConnected) paint(); }, 120); }));
    off(function () { clearTimeout(wait); }); paint();
  }
  var FRAME = '<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; script-src \'unsafe-inline\' \'unsafe-eval\'"><script>(function(){var P=parent;function s(v,d){d=d||0;if(typeof v==="string")return d?JSON.stringify(v):v;if(typeof v==="function")return"function "+(v.name||"");if(v instanceof Error)return v.name+": "+v.message;if(v===null||typeof v!=="object")return String(v)+(typeof v==="bigint"?"n":"");if(d>3)return"\u2026";try{if(Array.isArray(v))return"["+v.slice(0,100).map(function(x){return s(x,d+1)}).join(", ")+"]";return"{"+Object.keys(v).slice(0,100).map(function(k){return k+": "+s(v[k],d+1)}).join(", ")+"}"}catch(e){return"(object)"}}function out(l,a){P.postMessage({devtools:1,level:l,text:a.map(function(x){return s(x)}).join(" ").slice(0,8000)},"*")}["log","info","warn","error","debug"].forEach(function(l){console[l]=function(){out(l,[].slice.call(arguments))}});onerror=function(m){out("error",[m]);return true};onunhandledrejection=function(e){out("error",[e.reason])};var run=eval;onmessage=function(e){if(e.source!==P)return;try{var v=run(e.data.code);if(v&&typeof v.then==="function")v.then(function(x){out("result",[x])},function(x){out("error",[x])});else out("result",[v])}catch(x){out("error",[x])}};P.postMessage({devtools:1,level:"ready"},"*")})()<\/script>';
  function consolePage(box, off) {
    var from = h('select'), log = h('ol', 'byog-os-pw-log'), form = h('form', 'byog-os-pw-ask'), line = h('input'), f = null, ready = false, queue = [], past = [], at = 0, own = [];
    box.appendChild(h('p', 'byog-os-set-note', 'JavaScript typed here runs in a closed frame: it cannot see the desktop, your files or the internet. Installed web apps show their messages here too.'));
    from.setAttribute('aria-label', 'Show messages of'); line.type = 'text'; line.setAttribute('aria-label', 'JavaScript'); line.placeholder = 'JavaScript, for example 2 ** 64'; line.spellcheck = false; line.autocomplete = 'off'; line.setAttribute('autocapitalize', 'off'); log.setAttribute('role', 'log');
    function choices() { var v = from.value; from.textContent = ''; [['', 'This console']].concat(OS.webapps && OS.webapps.logs ? OS.webapps.logs().map(function (x) { return x.id; }).filter(function (id, i, l) { return l.indexOf(id) === i; }).map(function (id) { return [id, (OS.registry.get(id) || { title: id }).title]; }) : []).forEach(function (c) { var o = h('option', '', c[1]); o.value = c[0]; from.appendChild(o); }); from.value = v; if (from.selectedIndex < 0) from.value = ''; form.hidden = !!from.value; }
    function paint() { choices(); var l = from.value ? OS.webapps.logs().filter(function (x) { return x.id === from.value; }) : own; log.textContent = ''; l.slice(-200).forEach(function (x) { var li = h('li', 'is-' + x.level); li.appendChild(h('code', '', x.text)); log.appendChild(li); }); if (!l.length) log.appendChild(h('li', '', 'No messages yet.')); log.scrollTop = log.scrollHeight; }
    function add(level, text) { own.push({ level: level, text: text }); if (own.length > 400) own.shift(); if (!wait) wait = setTimeout(function () { wait = 0; if (log.isConnected) paint(); }, 30); }
    var wait = 0;
    function mount() { if (f) f.remove(); ready = false; f = h('iframe'); f.setAttribute('sandbox', 'allow-scripts'); f.title = 'Console'; f.hidden = true; f.srcdoc = FRAME; box.appendChild(f); }
    function hear(e) { var d = e.data; if (!f || e.source !== f.contentWindow || !d || d.devtools !== 1) return; if (d.level === 'ready') { ready = true; queue.splice(0).forEach(send); return; } if (['log', 'info', 'warn', 'error', 'debug', 'result'].indexOf(d.level) !== -1) add(d.level, String(d.text).slice(0, 8000)); }
    function send(code) { if (ready) f.contentWindow.postMessage({ code: code }, '*'); else queue.push(code); }
    form.addEventListener('submit', function (e) { e.preventDefault(); var c = line.value; if (!c.trim()) return; past.push(c); at = past.length; add('typed', '> ' + c); send(c); line.value = ''; });
    line.addEventListener('keydown', function (e) { if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return; e.preventDefault(); at = Math.max(0, Math.min(past.length, at + (e.key === 'ArrowUp' ? -1 : 1))); line.value = past[at] || ''; });
    window.addEventListener('message', hear); off(function () { window.removeEventListener('message', hear); clearTimeout(wait); if (f) f.remove(); }); off(OS.events.on('webapp:log', function () { if (!wait) wait = setTimeout(function () { wait = 0; if (log.isConnected) paint(); }, 120); }));
    from.addEventListener('change', paint); box.appendChild(from); box.appendChild(btn('Start over', function () { own = []; queue = []; mount(); paint(); })); box.appendChild(log); form.appendChild(line); form.appendChild(h('button', 'byog-os-btn', 'Run')); box.appendChild(form); mount(); paint();
  }

  // ===================== L12: System Monitor =====================
  var net = [];
  function addEntries(l) { l.forEach(function (e) { var u; try { u = new URL(e.name); } catch (x) { return; } if (!/^https?:$/.test(u.protocol)) return; net.push({ at: performance.timeOrigin + e.startTime, host: u.host, path: u.pathname, type: e.initiatorType || '', ms: e.duration, bytes: e.transferSize || 0, status: e.responseStatus || 0 }); }); if (net.length > 500) net.splice(0, net.length - 500); }
  try { new PerformanceObserver(function (l) { addEntries(l.getEntries()); }).observe({ type: 'resource', buffered: true }); } catch (e) {}
  function programsRunning(box, off) {
    var t = table(['Program', 'Desktop', 'State', 'Parts', ''], 'Open programs'), bg = h('ul', 'byog-os-set-list'), last = '';
    box.appendChild(h('p', 'byog-os-set-note', 'A web page cannot see what each program uses of the processor. \u201cParts\u201d is how many elements its window holds.')); box.appendChild(t); box.appendChild(h('h3', '', 'In the background')); box.appendChild(bg);
    every(1000, function () {
      var names = {}; OS.wm.listWorkspaces().forEach(function (s) { names[s.id] = s.name; });
      var l = OS.wm.listWindows({ open: true }).map(function (w) { return [w.id, w.title, names[w.workspaceId] || '', w.min ? 'minimized' : w.frame.classList.contains('is-focused') ? 'in front' : 'open', w.frame.getElementsByTagName('*').length]; }), key = JSON.stringify(l); if (key === last) return; last = key;
      var had = document.activeElement && t.contains(document.activeElement) && document.activeElement.getAttribute('aria-label'); t.rows.textContent = '';
      l.forEach(function (w) { var b = h('span'), go = btn('Show', function () { OS.registry.open(w[0]); }), end = btn('Close', function () { window.__byogOSDesk.close(w[0]); }); go.setAttribute('aria-label', 'Show ' + w[1]); end.setAttribute('aria-label', 'Close ' + w[1]); b.appendChild(go); b.appendChild(end); t.rows.appendChild(rowOf([w[1], w[2], w[3], w[4], b])); if (had && (had === 'Show ' + w[1] || had === 'Close ' + w[1])) (had[0] === 'S' ? go : end).focus(); });
    }, off);
    function jobs() { bg.textContent = ''; OS.tasks.list().forEach(function (x) { var li = h('li'), s = h('span', '', x.title), on = OS.tasks.on(x.id); s.appendChild(h('small', 'byog-os-set-small', on ? x.note() : 'Off.')); li.appendChild(s); if (!x.fixed) { var b = btn(on ? 'Turn off' : 'Turn on', function () { OS.tasks.set(x.id, !on); jobs(); }); b.setAttribute('aria-label', (on ? 'Turn off ' : 'Turn on ') + x.title); li.appendChild(b); } bg.appendChild(li); }); }
    jobs(); off(OS.events.on('index:ready', jobs));
  }
  function resourcesPage(box, off) {
    var dl = h('dl', 'byog-os-pw-facts'), frames = 0, slow = 0, last = 0, on = true, facts = {}, caches_ = null; box.appendChild(dl); off(function () { on = false; });
    box.appendChild(h('p', 'byog-os-set-note', 'Your device\u2019s processor and total memory are out of reach for a web page. These are the numbers a browser does share.'));
    function set(k, v) { var d = facts[k]; if (!d) { dl.appendChild(h('dt', '', k)); d = facts[k] = h('dd'); dl.appendChild(d); } if (d.textContent !== v) d.textContent = v; }
    (function tick(t) { if (!on) return; if (last) { frames++; if (t - last > 50) slow++; } last = document.hidden ? 0 : t; requestAnimationFrame(tick); })(0);
    if (window.caches) caches.keys().then(function (ks) { return Promise.all(ks.filter(function (k) { return /^byog/.test(k); }).map(function (k) { return caches.open(k).then(function (c) { return c.keys(); }).then(function (l) { return l.length; }); })); }).then(function (l) { caches_ = l.reduce(function (a, b) { return a + b; }, 0); }).catch(function () {});
    every(1000, function () {
      var m = performance.memory; set('Screen', frames ? frames + ' pictures a second' + (slow ? ', ' + slow + ' slow' : '') : 'measuring\u2026'); frames = slow = 0;
      set('Memory used by scripts', m ? size(m.usedJSHeapSize) + ' of at most ' + size(m.jsHeapSizeLimit) : 'This browser does not share it');
      set('Page elements', String(document.getElementsByTagName('*').length)); set('Frames (games, apps, videos)', String(document.getElementsByTagName('iframe').length)); set('Open since', new Date(performance.timeOrigin).toLocaleString(OS.time.locale(), { dateStyle: 'medium', timeStyle: 'short' }));
      var i = OS.index && OS.index.state(); if (i) set('File index', i.working ? i.done + ' of ' + i.files + ' files read' : OS.index.fresh() ? i.files + ' files, ' + (i.worker ? 'in its own thread' : 'in small steps') : 'waiting');
      if (caches_ !== null) set('Kept for offline use', caches_ + ' files');
      if (navigator.storage && navigator.storage.estimate) navigator.storage.estimate().then(function (e) { if (on) set('Storage', size(e.usage || 0) + ' used, the browser allows ' + size(e.quota || 0)); }).catch(function () {}); else set('Storage', 'This browser does not share it');
    }, off);
  }
  function networkPage(box, off) {
    var say = h('p', ''), q, t = table(['Time', 'Site', 'What', 'Took', 'Size'], 'Requests'), last = '', kept = net.length; box.appendChild(say); box.appendChild(btn('Empty', function () { net.length = 0; last = ''; paint(); })); q = finder(box, 'Find a site', function () { last = ''; paint(); }); box.appendChild(t);
    box.appendChild(h('p', 'byog-os-set-note', 'What this page asked for since it opened, without the part after \u201c?\u201d. Requests made inside games and other closed frames are not visible here, and many sites do not share the size.'));
    function paint() {
      var x = q.value.trim().toLowerCase(), l = net.filter(function (n) { return (n.host + n.path).toLowerCase().indexOf(x) !== -1; }), c = navigator.connection, key = l.length + ':' + (l.length && l[l.length - 1].at) + navigator.onLine; if (key === last) return; last = key;
      say.textContent = (navigator.onLine ? 'Online' : 'Offline') + (c && c.effectiveType ? ' (like ' + c.effectiveType + ')' : '') + '. ' + l.length + ' requests to ' + new Set(l.map(function (n) { return n.host; })).size + ' sites, ' + size(l.reduce(function (a, n) { return a + n.bytes; }, 0)) + ' received.';
      t.rows.textContent = ''; l.slice(-200).reverse().forEach(function (n) { t.rows.appendChild(rowOf([clock(n.at), n.host, n.path + (n.status >= 400 ? ' (error ' + n.status + ')' : ''), Math.round(n.ms) + ' ms', n.bytes ? size(n.bytes) : n.host === location.host ? 'saved copy' : 'not shared'])); });
    }
    every(1000, paint, off);
  }
  function crashPage(box, off) {
    var pre = h('pre', 'byog-os-pw-more'), app = OS.wm.getWindow('monitor'); pre.tabIndex = 0; pre.setAttribute('aria-label', 'Recorded problems');
    box.appendChild(h('p', 'byog-os-set-note', 'The last 50 problems in this browser, without file names or addresses. This is exactly what an export holds, together with the system report. Nothing is sent anywhere.'));
    box.appendChild(btn('Export', function () { OS.care.report().then(function (r) { OS.appKit.download({ path: '/uiohjo-problems.txt', mime: 'text/plain', data: OS.crash.text() + '\n\n' + r }); }).catch(function (e) { OS.appKit.fail(app, e); }); }));
    box.appendChild(btn('Show the system report', function () { OS.care.report().then(function (r) { pre.textContent = OS.crash.text() + '\n\n' + r; }); })); box.appendChild(btn('Empty', function () { OS.crash.clear(); })); box.appendChild(pre);
    function paint() { pre.textContent = OS.crash.text(); } paint(); off(OS.events.on('crash:new', paint));
  }
  OS.registry.register({ id: 'devtools', title: 'Developer Tools', icon: OS.icons.devtools, w: 860, h: 560, minW: 300, desktop: false, pinned: false, keywords: 'inspector console javascript events registry preferences sync debug vfs', build: function (app) { pages(app, [['Files', filesPage], ['Settings', prefsPage], ['Programs', programsPage], ['Sync', syncPage], ['Events', eventsPage], ['Console', consolePage]]); } });
  OS.registry.register({ id: 'monitor', title: 'System Monitor', icon: OS.icons.monitor, w: 760, h: 540, minW: 300, desktop: false, pinned: false, keywords: 'task manager activity resource network memory storage performance crash errors problems', build: function (app) { pages(app, [['Programs', programsRunning], ['Resources', resourcesPage], ['Network', networkPage], ['Problems', crashPage]]); } });
})();
