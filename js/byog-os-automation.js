/*
 * Uiohjo OS: Automation (Milestone 10: L3 macros, L4 file scripts, L5 own menu actions, L7 batch jobs).
 *
 *   OS.automation.script(text, { cwd, files, key })  tries a script on a draft: { draft, lines, changes, ok }. Nothing has changed yet.
 *   OS.automation.play(id), record(), stop(name)     macros: a list of desktop commands and programs
 *   OS.automation.actionsFor(nodes)                  menu entries for these files
 *   OS.automation.queue                              batch jobs: plan(job), add(job), start(), cancel(), list()
 *
 * Scripts are not code: each line is a line of js/byog-os-shell.js, so they reach files and nothing else. A script starts in
 * one folder and has to ask before it leaves it. Scripts and jobs show what they will change first, change everything or
 * nothing, and are one Undo. Macros ask before their first run, and again after they were changed. Macros and menu actions
 * sync; what was allowed stays on this device. Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {}, Ops = window.__byogOSFilesOps, P = OS.prefs;
  if (OS.automation || !OS.shell || !OS.archive || !P) return;
  P.define('automation.macros', { type: 'array', scope: 'accountSynced', default: [] });   // [{ id, name, steps }]
  P.define('automation.actions', { type: 'array', scope: 'accountSynced', default: [] });  // [{ id, name, on, match, act, arg }]
  P.define('automation.allowed', { type: 'object', scope: 'deviceLocal', default: {} });   // macro id -> the steps that were allowed
  P.define('automation.folders', { type: 'object', scope: 'deviceLocal', default: {} });   // script id -> { text, dirs }
  var ME = 'automation', MIME = 'text/x-uiohjo-script', norm = Ops.norm, base = Ops.base, parent = Ops.parent, MAX_STEPS = 50;
  var LOOP = /^(macro\.|automation\.|os\.(commandPalette|globalSearch|lock)$)/; // never part of a macro: these would loop, lock or record themselves
  function FS() { return window.__byogOSFS; }
  function K() { return OS.appKit; }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls, id) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; if (id) b.id = id; b.addEventListener('click', fn); return b; }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function own(o, k) { return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : undefined; }
  function word(v, max) { return typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, max || 60) : ''; }
  function newId() { return Math.random().toString(36).slice(2, 10); }
  function many(n, one, more) { return n + ' ' + (n === 1 ? one : more); }
  function tell(title, body) { OS.notify.push({ appId: ME, title: title, body: body }); }

  // ===================== What a draft would do, in words =====================
  var VERB = { 'new': 'Make', change: 'Change', move: 'Move', trash: 'Move to Trash', tags: 'Tag' };
  function say(c) { return VERB[c.what] + ' ' + c.path + (c.dir ? '/' : '') + (c.to ? ' to ' + c.to : ''); }
  function shape(l) { var n = {}; l.forEach(function (c) { n[c.what] = (n[c.what] || 0) + 1; }); return Object.keys(n).sort().map(function (k) { return k + n[k]; }).join(); }
  function brief(l, max) { return l.slice(0, max).map(say).join('\n') + (l.length > max ? '\nand ' + (l.length - max) + ' more' : ''); }

  // ===================== L4: file scripts =====================
  function within(p, d) { return d === '/' || p === d || p.indexOf(d + '/') === 0; }
  // The program's own folder limits first, then the folders this script was let into.
  function scope(dirs, note) {
    var G = OS.security.guardFS(ME);
    function inside(p) { return dirs.some(function (d) { return within(p, d); }); }
    function on(p) { return inside(p) || dirs.some(function (d) { return within(d, p); }); }
    function stop(p, write) { note(p, write); throw new Error('this script may not use ' + p); }
    return {
      sees: function (p) { return G.sees(p) && on(p); },
      need: function (p, write) { G.need(p, write); if (!(write ? inside(p) : on(p))) stop(p, write); },
      inside: function (p) { G.inside(p); if (!inside(p)) stop(p, false); }
    };
  }
  async function attempt(text, o, dirs) {
    var out = [], want = null, d = Ops.draft(FS(), scope(dirs, function (p, w) { want = want || { path: p, write: !!w }; })), rows = String(text).split(/\r?\n/), runs = o.files && o.files.length ? o.files : [null], ok = true;
    if (rows.length > 2000) throw new Error('A script can have up to 2000 lines.');
    var h1 = { app: ME, typed: false, live: false, stop: true, draft: function () { return d; }, clear: function () {}, save: function () { return Promise.resolve(); } };
    for (var f = 0; f < runs.length && ok; f++) {
      var s = OS.shell.session({ user: 'guest' }); s.cwd = o.cwd;
      if (runs[f]) { s.env.FILE = runs[f]; s.env.NAME = base(runs[f]); s.env.FOLDER = s.cwd = parent(runs[f]); s.env.STEM = base(runs[f]).replace(/(.)\.[^.]*$/, '$1'); }
      for (var i = 0; i < rows.length && ok; i++) {
        var bad = false; h1.out = function (t, err) { if (err) { bad = true; t = 'Line ' + (i + 1) + ': ' + t; } if (out.length < 500) out.push({ text: String(t), bad: !!err }); };
        try { await OS.shell.exec(OS.shell.parse(rows[i]), s, d, h1); } catch (e) { h1.out(e.message, true); }
        if (bad) ok = false;
        if (i % 50 === 49) await wait(0);
      }
    }
    return { draft: d, lines: out, ok: ok, want: want, changes: ok ? d.changes() : [] };
  }
  async function script(text, o) {
    if (!OS.security.checkPermission(ME, 'files')) throw new Error('Automation may not use your files (see its page in Storefront).');
    var saved = o.key && own(P.get('automation.folders'), o.key), dirs = o.files && o.files.length ? o.files.map(parent) : [o.cwd], r;
    if (saved && saved.text === text && Array.isArray(saved.dirs)) saved.dirs.forEach(function (id) { var n = FS().getById(id); if (n && n.type === 'dir' && !FS().isTrashed(n.path)) dirs.push(n.path); });
    for (;;) {
      r = await attempt(text, o, dirs);
      if (r.ok || !r.want) return r;
      var p = r.want.path, n = FS().get(p), dir = n && n.type === 'dir' ? p : parent(p); while (dir !== '/' && !FS().get(dir)) dir = parent(dir);
      var keep = o.key && text.length <= 20000 && dir !== '/';
      var x = await OS.security.ask({ title: 'Let this script into another folder?', text: 'It wants to ' + (r.want.write ? 'change' : 'look at') + ' ' + p + '. That is outside ' + dirs[0] + ', where it started. You still see every change before it happens.',
        choices: [{ id: 'no', label: 'Don\u2019t allow', primary: true }, { id: 'once', label: 'Allow ' + (dir === '/' ? 'all of Files' : dir) + ' this time' }].concat(keep ? [{ id: 'keep', label: 'Always, for this script' }] : []) });
      if (x !== 'once' && x !== 'keep') return r;
      dirs.push(dir);
      if (x === 'keep') { var all = P.get('automation.folders'), was = own(all, o.key), l = was && was.text === text ? was.dirs : []; all[o.key] = { text: text, dirs: l.concat(FS().get(dir).id).slice(-20) }; P.set('automation.folders', all); }
    }
  }
  // From a menu: look at the changes in a question, then do them.
  async function scriptOn(node, paths) {
    if (!node || node.type !== 'file' || FS().isTrashed(node.path)) throw new Error('That script is no longer there.');
    var r = await script(String(node.data || ''), { cwd: parent(node.path), files: paths, key: node.id }), name = base(node.path);
    var bad = r.lines.filter(function (l) { return l.bad; })[0];
    if (!r.ok) { tell(name + ' stopped', (bad ? bad.text : 'It did not finish.') + ' Nothing was changed.'); return false; }
    if (!r.changes.length) { tell(name, r.lines.length ? r.lines.slice(0, 5).map(function (l) { return l.text; }).join('\n') : 'There was nothing to change.'); return true; }
    if (await OS.security.ask({ title: 'Run ' + name + '?', text: brief(r.changes, 12), choices: [{ id: 'yes', label: 'Make ' + many(r.changes.length, 'change', 'changes'), primary: true }, { id: 'no', label: 'Cancel' }] }) !== 'yes') return false;
    await r.draft.commit(name); tell(name, many(r.changes.length, 'change', 'changes') + ' made. Undo in Files takes them back.');
    return true;
  }
  OS.shell.add('script', ['script [-n] <file.script>', 'run a file script here (-n only shows what it would do)', async function (c) {
    var f = OS.shell.flags(c, 'n'); OS.shell.need(c, 1);
    var n = OS.shell.node(c, c.args[0]), depth = (c.s.depth || 0) + 1; if (n.type === 'dir' || /^data:/.test(n.data || '')) throw new Error(c.args[0] + ': not a script');
    if (depth > 5) throw new Error('scripts are nested too deeply');
    var s = OS.shell.session(), mark = c.d.mark(), bad = '', before = c.d.changes().map(say); s.cwd = c.s.cwd; s.depth = depth;
    var hh = { app: c.app, typed: false, live: false, stop: true, draft: function () { return c.d; }, clear: function () {}, save: function () { return Promise.resolve(); }, out: function (t, err) { if (err) bad = t; else if (!f.n) c.out(t); } }, rows = String(n.data || '').split(/\r?\n/);
    for (var i = 0; i < rows.length; i++) { await OS.shell.exec(OS.shell.parse(rows[i]), s, c.d, hh); if (bad) throw new Error('line ' + (i + 1) + ': ' + bad); }
    if (f.n) { var l = c.d.changes().map(say).filter(function (x) { return before.indexOf(x) < 0; }); c.d.rollback(mark); if (l.length) l.forEach(c.out); else c.out('It would change nothing.'); }
  }]);

  // ===================== L3: macros =====================
  function cleanStep(s) {
    if (!s || typeof s !== 'object') return null;
    if (s.do === 'command') { var id = word(s.id, 80); return id && !LOOP.test(id) ? { do: 'command', id: id } : null; }
    if (s.do === 'open') { var a = word(s.id, 80); return a ? { do: 'open', id: a } : null; }
    if (s.do === 'wait') return { do: 'wait', s: Math.min(30, Math.max(1, Math.round(+s.s) || 1)) };
    return null;
  }
  function macros() {
    var seen = {}, l = P.get('automation.macros');
    return (Array.isArray(l) ? l : []).map(function (m) { return m && typeof m === 'object' && /^[a-z0-9]{1,20}$/.test(m.id) && !seen[m.id] && (seen[m.id] = 1) ? { id: m.id, name: word(m.name) || 'Macro', steps: (Array.isArray(m.steps) ? m.steps : []).map(cleanStep).filter(Boolean).slice(0, MAX_STEPS) } : null; }).filter(Boolean).slice(0, 100);
  }
  function setMacros(l) { P.set('automation.macros', l); names(); }
  function stepText(s) {
    if (s.do === 'wait') return 'Wait ' + many(s.s, 'second', 'seconds');
    if (s.do === 'open') { var a = OS.registry.get(s.id); return 'Open ' + (a ? a.title : s.id + ' (not here)'); }
    var c = OS.keys.getCommand(s.id); return c ? c.title : s.id + ' (not here)';
  }
  var rec = null, fresh = null, playing = false, told = [];
  function changed() { told = told.filter(function (f) { return f() !== false; }); }
  function record() { if (!rec) { rec = []; fresh = null; changed(); } }
  function note(s) { if (rec && rec.length < MAX_STEPS) { rec.push(s); changed(); } }
  OS.events.on('window:open', function (e) {
    if (!rec || playing || !e || e.restored) return;
    var id = e.appId || e.id; if (id === ME || !OS.registry.get(id)) return;
    var s = { do: 'open', id: id }; note(s); fresh = s; setTimeout(function () { if (fresh === s) fresh = null; }, 0);
  });
  OS.events.on('keys:execute', function (e) {
    if (!rec || playing || !e || LOOP.test(e.id)) return;
    if (fresh && rec[rec.length - 1] === fresh) rec.pop(); // the command opened that window itself
    fresh = null; note({ do: 'command', id: e.id });
  });
  function stop(name) {
    var steps = rec || []; rec = null; changed(); if (!steps.length || name === null) return null;
    var m = { id: newId(), name: word(name) || 'Macro ' + (macros().length + 1), steps: steps }; setMacros(macros().concat(m)); return m;
  }
  async function play(id) {
    var m = macros().filter(function (x) { return x.id === id; })[0]; if (!m) return false;
    if (playing || rec) { tell('Not now', rec ? 'Stop recording first.' : 'Another macro is still running.'); return false; }
    if (!OS.security.checkPermission(ME, 'automation')) { tell('Macros are turned off', 'Automation may not open other programs. You can change that on its page in Storefront.'); return false; }
    if (!m.steps.length) { tell(m.name, 'This macro has no steps yet.'); return false; }
    var all = P.get('automation.allowed'), now = JSON.stringify(m.steps);
    playing = true;
    try {
      if (own(all, id) !== now) {
        var x = await OS.security.ask({ title: 'Run the macro \u201c' + m.name + '\u201d?', text: m.steps.map(function (s, i) { return (i + 1) + '. ' + stepText(s); }).join('\n'), choices: [{ id: 'once', label: 'Run once', primary: true }, { id: 'always', label: 'Always allow' }, { id: 'no', label: 'Cancel' }] });
        if (x !== 'once' && x !== 'always') return false;
        if (x === 'always') { all = P.get('automation.allowed'); all[id] = now; P.set('automation.allowed', all); }
      }
      for (var i = 0; i < m.steps.length; i++) {
        var s = m.steps[i];
        if (OS.security.isLocked() || !document.body.classList.contains('byog-os-desk')) return false;
        if (s.do === 'wait') { await wait(s.s * 1000); continue; }
        if (!(s.do === 'open' ? OS.registry.get(s.id) && OS.registry.open(s.id) : OS.keys.execute(s.id))) { tell(m.name + ' stopped', 'Step ' + (i + 1) + ' did not work: ' + stepText(s)); return false; }
        await wait(250);
      }
      return true;
    } finally { playing = false; }
  }
  var known = [];
  function names() { // each macro is a command, so the palette, a shortcut and a menu action can start it
    var l = macros(), ids = l.map(function (m) { return 'macro.' + m.id; });
    known.forEach(function (id) { if (ids.indexOf(id) < 0) OS.keys.unregisterCommand(id); });
    l.forEach(function (m) { OS.keys.registerCommand({ id: 'macro.' + m.id, title: m.name, category: 'Macros', scope: 'global', run: function () { play(m.id); } }); });
    known = ids;
  }
  P.watch('automation.macros', function () { names(); changed(); });
  P.watch('automation.actions', changed);
  names();

  // ===================== L5: own menu actions =====================
  function actions() {
    var l = P.get('automation.actions');
    return (Array.isArray(l) ? l : []).map(function (a) {
      if (!a || typeof a !== 'object' || !/^[a-z0-9]{1,20}$/.test(a.id) || ['script', 'command', 'open'].indexOf(a.act) < 0 || !word(a.arg, 80) || !word(a.name)) return null;
      return { id: a.id, name: word(a.name), on: a.on === 'dirs' || a.on === 'any' ? a.on : 'files', match: word(a.match, 200), act: a.act, arg: word(a.arg, 80) };
    }).filter(Boolean).slice(0, 50);
  }
  function fits(a, n) {
    if (n.type === 'dir') return a.on !== 'files';
    if (a.on === 'dirs') return false;
    var l = a.match.toLowerCase().split(/[\s,;]+/).filter(Boolean); if (!l.length) return true;
    var name = base(n.path).toLowerCase(), mime = String(n.mime || '').toLowerCase();
    return l.some(function (m) { return m.indexOf('/') > 0 ? OS.shell.like(mime, m) : name.slice(-m.replace(/^\*?\.?/, '.').length) === m.replace(/^\*?\.?/, '.'); });
  }
  function act(a, nodes) {
    return Promise.resolve().then(function () {
      if (a.act === 'script') return scriptOn(FS().getById(a.arg), nodes.map(function (n) { return n.path; }));
      if (!OS.security.checkPermission(ME, 'automation')) throw new Error('Automation may not open other programs. You can change that on its page in Storefront.');
      if (a.act === 'open') { if (!OS.registry.get(a.arg)) throw new Error('That program is not here.'); return nodes.slice(0, 1).forEach(function (n) { OS.registry.open(a.arg, { path: n.path }); }); }
      if (!OS.keys.execute(a.arg)) throw new Error('That command is not here.');
    }).catch(function (e) { tell(a.name + ' did not work', e && e.message || String(e)); });
  }
  function actionsFor(nodes) {
    nodes = nodes.filter(Boolean); if (!nodes.length || nodes.some(function (n) { return n.path === '/' || n.path === '/Desktop' || FS().isTrashed(n.path); })) return [];
    var out = actions().filter(function (a) { return nodes.every(function (n) { return fits(a, n); }); }).map(function (a) { return { label: a.name, fn: function () { act(a, nodes); } }; });
    var paths = nodes.map(function (n) { return n.path; });
    if (nodes.length === 1 && OS.archive.isZip(nodes[0])) out.push({ label: 'Extract here', fn: function () { job('Extract', OS.archive.extract(paths[0]).then(function (r) { return r.path ? 'Unpacked to ' + r.path + '.' : 'Nothing was unpacked.'; })); } });
    else out.push({ label: 'Compress to .zip', fn: function () { job('Compress', OS.archive.compress(paths).then(function (p) { return p + ' is ready.'; })); } });
    if (OS.people) out = out.concat(OS.people.sendable(nodes));
    if (OS.index && nodes.length === 1 && nodes[0].type === 'file') out.push({ label: 'Checksum', fn: function () { OS.registry.open('filecheck', { path: nodes[0].path }); } });
    out.push({ label: 'Batch job\u2026', fn: function () { OS.registry.open(ME, { batch: paths }); } });
    return out;
  }
  function job(what, p) { p.then(function (t) { tell(what, t); }, function (e) { tell(what + ' did not work', e && e.message || String(e)); }); }

  // ===================== L7: batch jobs =====================
  var TYPES = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp' }, BLANK = 'preview';
  function picture(n) { return new Promise(function (yes, no) { var i = new Image(); i.onload = function () { i.naturalWidth ? yes(i) : no(new Error(base(n.path) + ' has no size, so it can\u2019t be converted.')); }; i.onerror = function () { no(new Error(base(n.path) + ' can\u2019t be read as a picture.')); }; i.src = /^data:/.test(n.data) ? n.data : 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(n.data); }); }
  async function convert(n, o) {
    var i = await picture(n), top = Math.min(o.size || 8192, 8192), k = Math.min(1, top / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement('canvas'), type = TYPES[o.to];
    c.width = Math.max(1, Math.round(i.naturalWidth * k)); c.height = Math.max(1, Math.round(i.naturalHeight * k));
    var g = c.getContext('2d'); if (o.to === 'jpg') { g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); }
    g.imageSmoothingQuality = 'high'; g.drawImage(i, 0, 0, c.width, c.height);
    var out = c.toDataURL(type, .9); if (out.indexOf('data:' + type) !== 0) throw new Error('This browser can\u2019t make .' + o.to + ' pictures.');
    return out;
  }
  // Each one: (draft, nodes, options, only a preview, step(done)) -> nothing; it throws to stop everything
  var DO = {
    rename: function (d, l, o) {
      var plan = Ops.previewBulkRename(d, l.map(function (n) { return n.path; }), o), bad = plan.filter(function (x) { return x.error; })[0];
      if (bad) throw new Error(bad.oldName + ': ' + bad.error);
      plan = plan.filter(function (x) { return !x.unchanged; });
      var t = plan.map(function (x, i) { return d.move(x.from, norm('.ren-' + newId() + i, parent(x.from))); }); // over spare names, so a and b can swap
      plan.forEach(function (x, i) { d.move(t[i], x.to); });
    },
    tag: function (d, l, o) { if (!word(o.add, 200) && !word(o.remove, 200)) throw new Error('Type a tag to add or take away.'); l.forEach(function (n) { d.tag(n.path, o.add || '', o.remove || ''); }); },
    convert: async function (d, l, o, dry, step) {
      if (!own(TYPES, o.to)) throw new Error('Choose a kind of picture.');
      for (var i = 0; i < l.length; i++) {
        if (FS().kind(l[i]) !== 'image') throw new Error(base(l[i].path) + ' is not a picture.');
        var data = dry ? BLANK : await convert(l[i], o), p = norm(base(l[i].path).replace(/(.)\.[^.]*$/, '$1') + '.' + o.to, parent(l[i].path));
        if (o.replace) d.trash(l[i].path);
        d.write(d.free(p), data, TYPES[o.to]); await step(i + 1);
      }
    },
    zip: async function (d, l, o, dry) { var paths = l.map(function (n) { return n.path; }), name = word(o.name, 100) || 'Archive'; if (!/\.zip$/i.test(name)) name += '.zip'; d.write(d.free(norm(name, parent(paths[0]))), dry ? BLANK : await OS.archive.pack(d, paths), 'application/zip'); }
  };
  var TITLE = { rename: 'Rename', tag: 'Tag', convert: 'Convert pictures', zip: 'Compress' }, jobs = [], busy = false;
  async function work(j, dry, step) {
    if (!own(DO, j.what)) throw new Error('There is no such job.');
    var d = Ops.draft(FS(), OS.security.guardFS(ME)), l = j.ids.map(function (id) { var n = FS().getById(id); if (!n || FS().isTrashed(n.path)) throw new Error('A file is no longer there.'); return n; });
    if (!l.length) throw new Error('Choose some files first.');
    await DO[j.what](d, l, j.options || {}, dry, step || function () {}); return d;
  }
  async function plan(j) { return (await work(j, true)).changes(); }
  async function add(j) { var c = await plan(j); if (!c.length) throw new Error('That would change nothing.'); jobs = jobs.concat({ id: newId(), what: j.what, ids: j.ids.slice(), options: Object.assign({}, j.options), shape: shape(c), state: 'waiting', done: 0, note: '' }).slice(-50); changed(); return jobs[jobs.length - 1].id; }
  async function start() {
    if (busy) return; busy = true;
    var good = 0, bad = 0, j;
    try {
      while ((j = jobs.filter(function (x) { return x.state === 'waiting'; })[0])) {
        j.state = 'running'; changed();
        try {
          var d = await work(j, false, async function (n) { j.done = n; changed(); await wait(0); if (j.stop) throw new Error('Stopped.'); });
          if (j.stop) throw new Error('Stopped.');
          var c = d.changes(); if (shape(c) !== j.shape) throw new Error('The files changed since you looked at the preview. Make the job again.');
          await d.commit(TITLE[j.what] + ', ' + many(j.ids.length, 'item', 'items')); j.done = j.ids.length; j.state = 'done'; good++;
        } catch (e) { j.state = j.stop ? 'stopped' : 'failed'; j.note = (e && e.message || String(e)) + ' Nothing was changed.'; if (!j.stop) bad++; }
        changed(); await wait(0);
      }
    } finally { busy = false; changed(); }
    if (good || bad) tell('Batch jobs finished', many(good, 'job', 'jobs') + ' done' + (bad ? ', ' + bad + ' failed' : '') + '.');
  }
  var queue = Object.freeze({
    plan: plan, add: add, start: start, running: function () { return busy; },
    cancel: function (id) { jobs.forEach(function (j) { if (j.id !== id) return; if (j.state === 'running') j.stop = true; if (j.state === 'waiting') { j.state = 'stopped'; j.note = 'Nothing was changed.'; } }); changed(); },
    clear: function () { jobs = jobs.filter(function (j) { return j.state === 'waiting' || j.state === 'running'; }); changed(); },
    list: function () { return jobs.map(function (j) { return { id: j.id, what: j.what, state: j.state, done: j.done, total: j.ids.length, note: j.note }; }); }
  });
  window.addEventListener('beforeunload', function (e) { if (busy) { e.preventDefault(); e.returnValue = ''; } });

  OS.automation = Object.freeze({ script: script, scriptOn: scriptOn, macros: macros, record: record, stop: stop, recording: function () { return !!rec; }, play: play, actions: actions, actionsFor: actionsFor, queue: queue });

  // ===================== The program =====================
  var SAMPLE = '# One command per line, as in Terminal. Lines with # are notes.\n# Example: put all pictures of this folder in one place.\nmkdir -p Pictures\nmv *.png Pictures\n';
  function build(app) {
    var tab = 'scripts', cur = null, draftOf = null, dirty = false, picked = [], where = '/Documents', editing = null;
    var root = h('div', 'byog-os-app byog-os-auto'), bar = h('div', 'byog-os-toolbar'), body = h('div', 'byog-os-auto-body');
    bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Kind of automation'); root.appendChild(bar); root.appendChild(body); app.body.appendChild(root);
    var tabs = [['scripts', 'File scripts'], ['batch', 'Batch jobs'], ['macros', 'Macros'], ['actions', 'Menu actions']].map(function (t) { var b = btn(t[1], function () { leave().then(function (ok) { if (ok) { tab = t[0]; editing = null; paint(); } }); }, 'byog-os-tool'); b.setAttribute('data-tab', t[0]); bar.appendChild(b); return b; });
    function guard(fn) { return function () { Promise.resolve().then(fn).catch(function (e) { K().fail(app, e); }); }; }
    function put(tag, cls, text, to) { var e = h(tag, cls, text); (to || body).appendChild(e); return e; }
    function row(to) { return put('div', 'byog-os-set-row byog-os-auto-row', null, to); }
    function field(label, el, to) { var l = put('label', 'byog-os-auto-field', null, to); l.appendChild(h('span', '', label)); l.appendChild(el); return el; }
    function input(id, value, hint) { var i = h('input', 'byog-os-input'); i.id = id; i.value = value || ''; if (hint) i.placeholder = hint; return i; }
    function select(id, list, value) { var s = h('select', 'byog-os-input'); s.id = id; list.forEach(function (x) { var o = h('option', '', x[1]); o.value = x[0]; s.appendChild(o); }); if (value != null) s.value = value; return s; }
    function leave() {
      if (!dirty) return Promise.resolve(true);
      return K().dialog(app, { title: 'Save this script?', text: 'It has changes that are not saved.', choices: [{ id: 'save', label: 'Save', primary: true }, { id: 'drop', label: 'Don\u2019t save', danger: true }, { id: 'no', label: 'Cancel' }] })
        .then(function (x) { if (x === 'save') return keep().then(function () { return true; }); if (x === 'drop') { dirty = false; return true; } return false; }).catch(function (e) { K().fail(app, e); return false; });
    }
    async function keep() { var t = body.querySelector('#byog-os-auto-text'), n = FS().getById(cur); if (!t) return; if (!n || FS().isTrashed(n.path)) throw new Error('That script is no longer there. Copy its text before you close it.'); if (n.data !== t.value) await FS().write(n.path, t.value, MIME); dirty = false; }
    function changesList(l, to) { var u = put('ul', 'byog-os-auto-changes', null, to); l.slice(0, 200).forEach(function (c) { u.appendChild(h('li', c.what === 'trash' ? 'is-trash' : '', say(c))); }); if (l.length > 200) u.appendChild(h('li', '', 'and ' + (l.length - 200) + ' more')); }

    var VIEW = {
      scripts: function () {
        var n = cur && FS().getById(cur); if (n && FS().isTrashed(n.path)) n = null;
        if (!n) {
          cur = null; put('p', 'byog-os-set-note', 'A file script does several file commands at once. It reaches files only, shows what it will change first, and is one Undo.');
          var all = FS().all().filter(function (x) { return x.type === 'file' && /\.script$/i.test(x.path) && !FS().isTrashed(x.path); }).sort(function (a, b) { return a.path < b.path ? -1 : 1; });
          row().appendChild(btn('New script', guard(async function () {
            var v = await K().dialog(app, { title: 'Name the script', value: 'Tidy up' }); v = v && v.trim(); if (!v) return; if (!/\.script$/i.test(v)) v += '.script';
            if (/[\/\\]/.test(v)) throw new Error('A name can\u2019t have slashes.');
            var F = FS(), x = await F.create(F.uniqueName(F.get('/Documents') ? '/Documents' : '/', v), SAMPLE, MIME); cur = x.id; where = parent(x.path); paint();
          }), 'byog-os-btn', 'byog-os-auto-new'));
          all.forEach(function (x) { var b = btn('', function () { cur = x.id; where = parent(x.path); paint(); }, 'byog-os-vault-item'); b.setAttribute('data-script', x.path); b.appendChild(h('strong', '', base(x.path))); b.appendChild(h('span', '', parent(x.path))); body.appendChild(b); });
          return;
        }
        if (!FS().get(where)) where = parent(n.path);
        var top = row(); top.appendChild(btn('All scripts', function () { leave().then(function (ok) { if (ok) { cur = null; draftOf = null; paint(); } }); })); put('h3', '', base(n.path), top);
        var t = put('textarea', 'byog-os-auto-text'); t.id = 'byog-os-auto-text'; t.value = String(n.data || ''); t.spellcheck = false; t.setAttribute('aria-label', 'Script');
        var r = row(), place = btn('Folder: ' + where, guard(async function () { var x = await OS.security.pickFolder(app, 'this script'); if (x) { where = x.path; place.textContent = 'Folder: ' + where; stale(); } }), null, 'byog-os-auto-where'), out = h('div', 'byog-os-auto-out'), go;
        out.setAttribute('role', 'status');
        function stale() { draftOf = null; go.disabled = true; out.textContent = ''; }
        r.appendChild(place);
        r.appendChild(btn('Save', guard(async function () { await keep(); report('Saved.'); }), null, 'byog-os-auto-save'));
        r.appendChild(btn('Check', guard(async function () {
          stale(); var res = await script(t.value, { cwd: where, key: cur });
          res.lines.forEach(function (l) { put('p', l.bad ? 'byog-os-arc-warn' : 'byog-os-auto-line', l.text, out); });
          if (!res.ok) { put('p', '', 'It stopped, so there is nothing to run.', out); return; }
          put('p', '', res.changes.length ? many(res.changes.length, 'change', 'changes') + ', nothing done yet:' : 'It would change nothing.', out); changesList(res.changes, out);
          if (res.changes.length) { draftOf = res; go.disabled = false; }
        }), 'byog-os-btn', 'byog-os-auto-check'));
        go = btn('Make these changes', guard(async function () { var x = draftOf; stale(); if (!x) return; await x.draft.commit(base(n.path)); report('Done: ' + many(x.changes.length, 'change', 'changes') + '.'); undo(out); }), null, 'byog-os-auto-go'); go.disabled = true; r.appendChild(go);
        function report(s) { out.textContent = ''; put('p', '', s, out); }
        body.appendChild(out);
        t.addEventListener('input', function () { dirty = true; stale(); });
        put('p', 'byog-os-set-note', 'Used from a menu action, $FILE is the chosen file, $NAME its name, $STEM its name without the ending and $FOLDER its folder. Type help in Terminal for the commands.');
      },
      batch: function () {
        picked = picked.filter(function (id) { var n = FS().getById(id); return n && !FS().isTrashed(n.path); });
        put('p', 'byog-os-set-note', 'Does the same thing to many files. Choose files in Files and take Batch job from their menu, or choose a whole folder here.');
        var r = row(), like = input('byog-os-auto-like', '*', '*.png'); field('Only names like', like, r);
        r.appendChild(btn('Choose a folder', guard(async function () { var x = await OS.security.pickFolder(app, 'this job'); if (!x) return; var pat = (like.value.trim() || '*').toLowerCase(); picked = OS.security.guardFS(ME).list(x.path).filter(function (n) { return n.type === 'file' && OS.shell.like(base(n.path).toLowerCase(), pat); }).map(function (n) { return n.id; }); paint(); if (!picked.length) throw new Error('No files in ' + x.path + ' fit ' + pat + '.'); })));
        put('p', '', picked.length ? many(picked.length, 'item', 'items') + ' chosen: ' + picked.slice(0, 4).map(function (id) { return base(FS().getById(id).path); }).join(', ') + (picked.length > 4 ? '\u2026' : '') : 'Nothing is chosen yet.').id = 'byog-os-auto-picked';
        var what = select('byog-os-auto-what', Object.keys(TITLE).map(function (k) { return [k, TITLE[k]]; }), 'rename'), opts = h('div', 'byog-os-auto-opts'), out = h('div', 'byog-os-auto-out'), ready = null, addB; out.setAttribute('role', 'status');
        field('Do this', what); body.appendChild(opts);
        function v(id) { var e = opts.querySelector('#byog-os-auto-' + id); return e.type === 'checkbox' ? e.checked : e.value; }
        function draw() {
          opts.textContent = ''; stale();
          if (what.value === 'rename') field('New name', input('byog-os-auto-pattern', '{name}_{nn}{ext}'), opts), put('p', 'byog-os-set-note', '{name} is the old name, {nn} a number, {date} today, {parent} the folder and {ext} the ending.', opts);
          if (what.value === 'tag') field('Add tags', input('byog-os-auto-add', '', 'holiday, 2026'), opts), field('Take tags away', input('byog-os-auto-remove'), opts);
          if (what.value === 'convert') {
            field('To', select('byog-os-auto-to', [['png', 'PNG'], ['jpg', 'JPEG'], ['webp', 'WebP']]), opts); field('Largest side', select('byog-os-auto-size', [['0', 'Keep the size'], ['1920', '1920 pixels'], ['1280', '1280 pixels'], ['640', '640 pixels']]), opts);
            var l = put('label', 'byog-os-check', null, opts), c = h('input'); c.type = 'checkbox'; c.id = 'byog-os-auto-replace'; l.appendChild(c); l.appendChild(h('span', '', 'Move the old pictures to Trash'));
          }
          if (what.value === 'zip') field('Archive name', input('byog-os-auto-name', 'Archive'), opts);
        }
        function made() { var w = what.value; return { what: w, ids: picked.slice(), options: w === 'rename' ? { mode: 'pattern', pattern: v('pattern') } : w === 'tag' ? { add: v('add'), remove: v('remove') } : w === 'convert' ? { to: v('to'), size: +v('size'), replace: v('replace') } : { name: v('name') } }; }
        function stale() { ready = null; if (addB) addB.disabled = true; out.textContent = ''; }
        what.addEventListener('change', draw); opts.addEventListener('input', stale); opts.addEventListener('change', stale);
        var b = row(); b.appendChild(btn('Preview', guard(async function () { stale(); var j = made(), c = await plan(j); put('p', '', c.length ? many(c.length, 'change', 'changes') + ', nothing done yet:' : 'That would change nothing.', out); changesList(c, out); if (c.length) { ready = j; addB.disabled = false; } }), 'byog-os-btn', 'byog-os-auto-preview'));
        addB = btn('Add to the queue', guard(async function () { var j = ready; stale(); if (j) await add(j); }), null, 'byog-os-auto-add-job'); addB.disabled = true; b.appendChild(addB);
        body.appendChild(out); draw();
        var q = put('div', 'byog-os-auto-queue'); q.id = 'byog-os-auto-queue'; drawQueue(q);
      },
      macros: function () {
        put('p', 'byog-os-set-note', 'A macro repeats commands and opens programs in order. It asks before its first run. Every macro is in the command palette, and Settings, Devices can give it a shortcut.');
        var r = row();
        if (rec) {
          r.appendChild(btn('Stop recording', guard(async function () { var got = rec && rec.length; if (!got) { stop(null); return; } var v = await K().dialog(app, { title: 'Name the macro', value: 'Macro ' + (macros().length + 1), ok: 'Save' }); var m = stop(v); if (m) { editing = m.id; paint(); } }), 'byog-os-btn', 'byog-os-auto-stop'));
          put('p', '', 'Recording. Open programs and use shortcuts or the command palette; typing and clicks inside programs are not recorded.'); var u = put('ol', 'byog-os-auto-steps'); rec.forEach(function (s) { u.appendChild(h('li', '', stepText(s))); }); return;
        }
        r.appendChild(btn('Record', guard(function () { record(); }), 'byog-os-btn', 'byog-os-auto-record'));
        r.appendChild(btn('New empty macro', guard(async function () { var v = await K().dialog(app, { title: 'Name the macro', value: 'Macro ' + (macros().length + 1) }); if (!v || !v.trim()) return; var m = { id: newId(), name: word(v), steps: [] }; editing = m.id; setMacros(macros().concat(m)); paint(); })));
        macros().forEach(function (m) {
          var card = put('section', 'byog-os-auto-card'), top = row(card); card.setAttribute('data-macro', m.id); put('strong', '', m.name, top);
          top.appendChild(btn('Run', function () { play(m.id); }, null)).setAttribute('data-act', 'run');
          top.appendChild(btn(editing === m.id ? 'Close' : 'Edit', function () { editing = editing === m.id ? null : m.id; paint(); }));
          function save(steps, name) { setMacros(macros().map(function (x) { return x.id === m.id ? { id: x.id, name: name || x.name, steps: steps } : x; })); paint(); }
          if (editing !== m.id) { put('p', 'byog-os-set-note', m.steps.length ? m.steps.map(stepText).join(', ') : 'No steps yet.', card); return; }
          var ol = put('ol', 'byog-os-auto-steps', null, card);
          m.steps.forEach(function (s, i) {
            var li = h('li'), put2 = function (label, name, to) { var b = btn(label, function () { var l = m.steps.slice(), x = l.splice(i, 1)[0]; if (to != null) l.splice(to, 0, x); save(l); }, 'byog-os-tool'); b.setAttribute('aria-label', name + ' ' + stepText(s)); if (to === -1 || to === m.steps.length) b.disabled = true; li.appendChild(b); };
            li.appendChild(h('span', '', stepText(s))); put2('Up', 'Move up', i - 1); put2('Down', 'Move down', i + 1); put2('Remove', 'Remove'); ol.appendChild(li);
          });
          var list = OS.registry.list().filter(function (a) { return a.id !== ME; }).map(function (a) { return ['open:' + a.id, 'Open ' + a.title]; }).concat(OS.keys.listCommands().filter(function (c) { return !LOOP.test(c.id); }).map(function (c) { return ['command:' + c.id, c.title]; }), [['wait:2', 'Wait 2 seconds'], ['wait:10', 'Wait 10 seconds']]);
          var more = select('byog-os-auto-step', list); field('Next step', more, card);
          var end = row(card); end.appendChild(btn('Add step', guard(function () { var x = more.value, c = x.indexOf(':'), k = x.slice(0, c), a = x.slice(c + 1); if (m.steps.length >= MAX_STEPS) throw new Error('A macro can have up to ' + MAX_STEPS + ' steps.'); save(m.steps.concat(k === 'wait' ? { do: k, s: +a } : { do: k, id: a })); }), null, 'byog-os-auto-addstep'));
          end.appendChild(btn('Rename', guard(async function () { var x = await K().dialog(app, { title: 'Rename', value: m.name }); if (x && x.trim()) save(m.steps, word(x)); })));
          end.appendChild(btn('Delete', guard(async function () { if (await K().dialog(app, { title: 'Delete ' + m.name + '?', choices: [{ id: 'yes', label: 'Delete', danger: true }, { id: 'no', label: 'Cancel', primary: true }] }) !== 'yes') return; setMacros(macros().filter(function (x) { return x.id !== m.id; })); var a = P.get('automation.allowed'); delete a[m.id]; P.set('automation.allowed', a); paint(); })));
        });
      },
      actions: function () {
        put('p', 'byog-os-set-note', 'Adds your own entries to the right-click menu of files and folders.');
        var scripts = FS().all().filter(function (x) { return x.type === 'file' && /\.script$/i.test(x.path) && !FS().isTrashed(x.path); });
        var dos = scripts.map(function (s) { return ['script:' + s.id, 'Run ' + base(s.path)]; }).concat(OS.registry.list().filter(function (a) { return a.id !== ME; }).map(function (a) { return ['open:' + a.id, 'Open with ' + a.title]; }), OS.keys.listCommands().filter(function (c) { return !/^(automation\.|os\.commandPalette$)/.test(c.id); }).map(function (c) { return ['command:' + c.id, c.title]; }));
        var name = field('Name in the menu', input('byog-os-auto-aname', '', 'Tidy this')), on = field('Shows on', select('byog-os-auto-on', [['files', 'Files'], ['dirs', 'Folders'], ['any', 'Files and folders']])), match = field('Only these files', input('byog-os-auto-match', '', 'png, jpg or image/*')), what = field('Does', select('byog-os-auto-do', dos));
        row().appendChild(btn('Add', guard(function () { var x = what.value, c = x.indexOf(':'); if (!word(name.value)) throw new Error('Give it a name.'); if (actions().length >= 50) throw new Error('That is the most the menu can hold.'); P.set('automation.actions', actions().concat({ id: newId(), name: word(name.value), on: on.value, match: word(match.value, 200), act: x.slice(0, c), arg: x.slice(c + 1) })); paint(); }), 'byog-os-btn', 'byog-os-auto-addaction'));
        actions().forEach(function (a) {
          var s = a.act === 'script' && FS().getById(a.arg), prog = a.act === 'open' && OS.registry.get(a.arg), cmd = a.act === 'command' && OS.keys.getCommand(a.arg), r = put('div', 'byog-os-auto-card byog-os-auto-row'); r.setAttribute('data-action', a.id);
          var t = put('div', '', null, r); put('strong', '', a.name, t); put('p', 'byog-os-set-note', (a.on === 'dirs' ? 'Folders' : (a.match || 'All files') + (a.on === 'any' ? ' and folders' : '')) + ': ' + (s ? 'runs ' + s.path : prog ? 'opens with ' + prog.title : cmd ? cmd.title : 'what it did is no longer here'), t);
          r.appendChild(btn('Remove', function () { P.set('automation.actions', actions().filter(function (x) { return x.id !== a.id; })); paint(); }));
        });
      }
    };
    function undo(out) { out.appendChild(btn('Undo', guard(async function () { var r = await OS.history.undo(); if (!r.ok) throw new Error(r.error || 'There is nothing to undo.'); out.textContent = 'Undid: ' + r.label; }), null, 'byog-os-auto-undo')); }
    function drawQueue(q) {
      q.textContent = ''; if (!jobs.length) return;
      put('h3', '', 'Queue', q); var waiting = jobs.some(function (j) { return j.state === 'waiting'; }), r = row(q);
      var s = btn(busy ? 'Working\u2026' : 'Start', function () { start(); }, 'byog-os-btn', 'byog-os-auto-start'); s.disabled = busy || !waiting; r.appendChild(s);
      if (!busy && jobs.some(function (j) { return j.state === 'done'; })) undo(r);
      if (!busy) r.appendChild(btn('Clear finished', queue.clear));
      jobs.forEach(function (j) {
        var c = put('div', 'byog-os-auto-card byog-os-auto-row', null, q), t = put('div', '', null, c), p = h('progress'); c.setAttribute('data-job', j.state);
        put('strong', '', TITLE[j.what] + ', ' + many(j.ids.length, 'item', 'items'), t); p.max = j.ids.length; p.value = j.done; p.setAttribute('aria-label', 'Progress'); t.appendChild(p);
        put('p', 'byog-os-set-note', { waiting: 'Waiting', running: j.done + ' of ' + j.ids.length, done: 'Done', failed: 'Failed. ', stopped: 'Stopped. ' }[j.state] + (j.note && j.state !== 'done' ? j.note.replace(/^Stopped\. /, '') : ''), t);
        if (j.state === 'waiting' || j.state === 'running') c.appendChild(btn('Cancel', function () { queue.cancel(j.id); }));
      });
    }
    function paint() { draftOf = null; tabs.forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-tab') === tab)); }); body.textContent = ''; VIEW[tab](); }
    told.push(function () {
      if (!root.isConnected) return false;
      if (tab === 'batch') { var q = body.querySelector('#byog-os-auto-queue'); if (q) drawQueue(q); }
      else if (tab === 'macros' && !editing) paint();
    });
    FS().watch(function () { if (app.open && root.isConnected && tab === 'scripts' && (!cur || !FS().getById(cur)) && !dirty) paint(); });
    app.beforeClose = function () { if (!dirty) return true; leave().then(function (ok) { if (ok) window.__byogOSDesk.closeWindow(app, true); }); return false; };
    app.onOpen = function () { if (!dirty) paint(); };
    app.onClose = function () { dirty = false; cur = null; draftOf = null; };
    app.onArg = function (a) {
      if (!a) return;
      leave().then(function (ok) {
        if (!ok) return;
        if (Array.isArray(a.batch)) { tab = 'batch'; picked = a.batch.map(function (p) { return FS().get(p); }).filter(Boolean).map(function (n) { return n.id; }); paint(); }
        else if (a.path && FS().get(a.path)) { tab = 'scripts'; cur = FS().get(a.path).id; where = parent(a.path); paint(); }
      });
    };
    FS().ready(paint);
  }
  OS.registry.register({ id: ME, title: 'Automation', icon: OS.icons.wand, w: 780, h: 580, minW: 300, desktop: false, pinned: false, mimeTypes: [MIME], keywords: 'script macro batch rename convert queue menu action record', build: build });
})();
