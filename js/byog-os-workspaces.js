/*
 * Uiohjo OS — Workspaces, exported layouts and desktop styles (Milestone 11, Stream A: L8, L9, L10).
 *
 * window.BYOG_OS_KERNEL.workspaces (OS.workspaces):
 *   list() / save(name) / update(id) / restore(id) / remove(id)   saved workspaces: which programs are open, where, on which virtual desktop
 *   capture() / open(workspace) / clean(value)
 *   styles / style() / useStyle(id) / undoStyle()                  presets of dock, Start and window settings; '' when none fits
 *   layoutFile(name) / readLayout(text)                            a saved desktop layout as a .layout.json file
 *
 * A window says what it shows with app.where() -> the argument that opens it again. Paths become file ids, so a rename keeps them.
 * Workspaces stay on this device: positions belong to a screen. A layout file can come from anyone: readLayout() keeps only what it checks.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.workspaces || !OS.prefs || !OS.wm) return;
  var P = OS.prefs, W = OS.wm, MAX = 20, MARK = 'uiohjo-os-layout';
  P.define('workspaces.saved', { type: 'array', scope: 'deviceLocal', default: [] });
  P.define('wm.autoTile', { type: 'boolean', scope: 'deviceLocal', default: false });
  P.define('wm.hotCorner', { type: 'boolean', scope: 'deviceLocal', default: false });
  P.define('style.previous', { type: 'object', scope: 'deviceLocal', default: {} });
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function FS() { return window.__byogOSFS; }
  function isObj(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function newId() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function cleanName(n) { return String(n == null ? '' : n).replace(/[\u0000-\u001f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').trim().slice(0, 40) || 'Workspace'; }

  // ===================== L8: workspaces =====================
  function ref(p) { var n = FS() && FS().get(p); return n ? n.id : null; }
  function pathOf(id) { var n = FS() && FS().getById(id); return n && !FS().isTrashed(n.path) ? n.path : null; }
  function capture() {
    var spaces = W.listWorkspaces(), wins = W.listWindows({ open: true });
    return clean({ active: spaces.map(function (s) { return s.active; }).indexOf(true), desktops: spaces.map(function (s) {
      return { name: s.name, windows: wins.filter(function (w) { return !w.pip && (w.workspaceId || spaces[0].id) === s.id; }).sort(function (a, b) { return (a.z || 0) - (b.z || 0); }).map(function (w) {
        var o = W.windowState(w), at = w.where && w.where(); o.app = w.appId || w.id;
        if (at && at.path) o.file = ref(at.path);
        if (at && at.tabs) { o.tabs = at.tabs.map(function (t) { return t.view ? { view: t.view } : { file: ref(t.path) }; }); o.tab = at.tab; }
        return o;
      }) };
    }) });
  }
  function clean(v) {
    function num(n, lo, hi, d) { return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; }
    function id(x) { return typeof x === 'string' && x.length > 0 && x.length < 100 ? x : null; }
    var left = 40, ds = (isObj(v) && Array.isArray(v.desktops) ? v.desktops : []).filter(isObj).slice(0, 10).map(function (d) {
      return { name: cleanName(d.name || 'Desktop'), windows: (Array.isArray(d.windows) ? d.windows : []).filter(function (w) { return isObj(w) && typeof w.app === 'string' && /^[a-z0-9-]{1,60}$/i.test(w.app) && left-- > 0; }).map(function (w) {
        var o = { app: w.app, rx: num(w.rx, 0, 1, 0.1), ry: num(w.ry, 0, 1, 0.1), rw: num(w.rw, 0.05, 1, 0.5), rh: num(w.rh, 0.05, 1, 0.6), max: w.max === true, min: w.min === true, top: w.top === true };
        if (typeof w.snap === 'string' && W.zoneRect(w.snap)) o.snap = w.snap;
        if (id(w.file)) o.file = w.file;
        if (Array.isArray(w.tabs)) { o.tabs = w.tabs.filter(isObj).slice(0, 20).map(function (t) { return typeof t.view === 'string' ? { view: t.view.slice(0, 200) } : { file: id(t.file) }; }); o.tab = num(Math.floor(w.tab), 0, 19, 0); }
        return o;
      }) };
    });
    if (!ds.length) ds = [{ name: 'Desktop 1', windows: [] }];
    return { active: num(Math.floor(isObj(v) ? v.active : 0), 0, ds.length - 1, 0), desktops: ds };
  }
  function argOf(w) {
    if (w.tabs) { var t = w.tabs.map(function (x) { return x.view ? { view: x.view } : { path: pathOf(x.file) }; }), tabs = t.filter(function (x) { return x.view || x.path; }); return tabs.length ? { tabs: tabs, tab: Math.max(0, tabs.indexOf(t[w.tab])) } : undefined; }
    var p = w.file && pathOf(w.file); return p ? { path: p } : undefined;
  }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  var busy = false;
  // Resolves with { missing: [programs that are not here], kept: [windows that did not want to close] }.
  async function open(v) {
    if (busy) return { missing: [], kept: [] };
    busy = true;
    try {
      v = clean(v);
      if (OS.webapps && OS.webapps.ready) await Promise.race([OS.webapps.ready, sleep(3000)]);
      var pool = W.listWindows({ open: true }), missing = [], jobs = [], desk = window.__byogOSDesk;
      v.desktops.forEach(function (d, i) { d.windows.forEach(function (w) {
        if (!OS.registry.get(w.app)) { if (missing.indexOf(w.app) === -1) missing.push(w.app); return; }
        var k = pool.findIndex(function (x) { return (x.appId || x.id) === w.app; });
        jobs.push({ at: i, w: w, win: k === -1 ? null : pool.splice(k, 1)[0] });
      }); });
      // The other windows close; one with unsaved work asks and may stay. A game or music keeps running, minimized.
      pool.forEach(function (x) { if (x.id === 'portal' || x.id === 'music') W.minimize(x); else desk.close(x.id); });
      await sleep(pool.length ? 260 : 0);
      var kept = pool.filter(function (x) { return x.open && !x.closeTok && x.id !== 'portal' && x.id !== 'music'; }).map(function (x) { return x.title; });
      var spaces = W.listWorkspaces();
      while (spaces.length < v.desktops.length) { W.createWorkspace(); spaces = W.listWorkspaces(); }
      v.desktops.forEach(function (d, i) { if (spaces[i].name !== d.name) W.renameWorkspace(spaces[i].id, d.name); });
      spaces.slice(v.desktops.length).reverse().forEach(function (s) { W.deleteWorkspace(s.id); });
      for (var i = 0; i < v.desktops.length; i++) {
        W.switchWorkspace(spaces[i].id);
        for (var j = 0; j < jobs.length; j++) {
          if (jobs[j].at !== i) continue;
          var win = jobs[j].win, w = jobs[j].w;
          if (win) { win.workspaceId = spaces[i].id; win.launch(argOf(w)); } else win = W.openNewWindow(w.app, argOf(w));
          if (win) W.applyWindowState(win, w);
        }
        W.snapshotActiveWorkspaceLayout();
      }
      W.switchWorkspace(spaces[v.active].id);
      return { missing: missing, kept: kept };
    } finally { busy = false; }
  }
  function list() {
    return P.get('workspaces.saved').filter(function (x) { return isObj(x) && /^[a-z0-9]{1,24}$/.test(x.id); }).slice(0, MAX).map(function (x) { return { id: x.id, name: cleanName(x.name), at: Number(x.at) || 0, space: clean(x.space) }; });
  }
  function store(l) { P.set('workspaces.saved', l); OS.events.emit('workspaces:saved', {}); }
  function find(id) { return list().filter(function (x) { return x.id === id; })[0]; }
  function save(name) {
    var l = list(), x = { id: newId(), name: cleanName(name), at: Date.now(), space: capture() }; if (l.length >= MAX) throw new Error('You can keep ' + MAX + ' workspaces. Delete one first.');
    store(l.concat(x)); return x;
  }
  function update(id) { store(list().map(function (x) { if (x.id === id) { x.space = capture(); x.at = Date.now(); } return x; })); }
  function remove(id) { store(list().filter(function (x) { return x.id !== id; })); }
  function restore(id) {
    var x = find(id); if (!x) return Promise.reject(new Error('This workspace is no longer there.'));
    return open(x.space).then(function (r) {
      var say = []; if (r.missing.length) say.push('Not installed here: ' + r.missing.join(', ') + '.'); if (r.kept.length) say.push('Still open: ' + r.kept.join(', ') + '.');
      if (say.length) OS.notify.push({ appId: 'desktop', title: x.name + ' is open', body: say.join(' ') }); return r;
    });
  }
  function about(space) {
    var n = space.desktops.reduce(function (a, d) { return a + d.windows.length; }, 0), k = space.desktops.length;
    return n + (n === 1 ? ' window' : ' windows') + (k > 1 ? ' on ' + k + ' desktops' : '');
  }

  // ===================== L10: desktop styles =====================
  // Only settings that already exist, so each one can still be changed by hand afterwards.
  var STYLES = [
    { id: 'taskbar', name: 'Taskbar', text: 'A bar along the bottom and the Start menu. The standard look.', set: { 'dock.position': 'bottom', 'dock.style': 'taskbar', 'dock.size': 'medium', 'dock.density': 'normal', 'dock.magnify': false, 'dock.autoHide': false, 'launcher.mode': 'start', 'wm.autoTile': false, 'wm.hotCorner': false } },
    { id: 'floating', name: 'Floating dock', text: 'A rounded dock in the middle whose icons grow, and a full screen of programs.', set: { 'dock.position': 'bottom', 'dock.style': 'floating', 'dock.size': 'large', 'dock.density': 'normal', 'dock.magnify': true, 'dock.autoHide': false, 'launcher.mode': 'grid', 'wm.autoTile': false, 'wm.hotCorner': false } },
    { id: 'overview', name: 'Overview', text: 'A dock on the left. Push the mouse into the top left corner to see all windows and desktops.', set: { 'dock.position': 'left', 'dock.style': 'floating', 'dock.size': 'medium', 'dock.density': 'normal', 'dock.magnify': false, 'dock.autoHide': false, 'launcher.mode': 'grid', 'wm.autoTile': false, 'wm.hotCorner': true } },
    { id: 'tiling', name: 'Tiling', text: 'A slim bar, and windows that share the screen by themselves.', set: { 'dock.position': 'bottom', 'dock.style': 'compact', 'dock.size': 'small', 'dock.density': 'tight', 'dock.magnify': false, 'dock.autoHide': false, 'launcher.mode': 'start', 'wm.autoTile': true, 'wm.hotCorner': false } }
  ], SHELL = Object.keys(STYLES[0].set);
  function now() { var o = {}; SHELL.forEach(function (k) { o[k] = P.get(k); }); return o; }
  function applyShell(o) {
    var L = OS.launcher, by = { 'dock.position': L.setDockPosition, 'dock.style': L.setDockStyle, 'dock.size': L.setDockSize, 'dock.magnify': L.setDockMagnify, 'dock.autoHide': L.setDockAutoHide, 'launcher.mode': L.setMode };
    SHELL.forEach(function (k) { if (!isObj(o) || !Object.prototype.hasOwnProperty.call(o, k) || !P.validate(k, o[k]).ok) return; if (by[k]) by[k](o[k]); else P.set(k, o[k]); });
    L.applyDockAppearance(); W.placeAll(); tileSoon();
    OS.events.emit('style:change', { id: style() });
  }
  function style() { var n = now(), s = STYLES.filter(function (x) { return SHELL.every(function (k) { return x.set[k] === n[k]; }); })[0]; return s ? s.id : ''; }
  function useStyle(id) { var s = STYLES.filter(function (x) { return x.id === id; })[0]; if (!s) return false; if (style() !== id) P.set('style.previous', now()); applyShell(s.set); return true; }
  function undoStyle() { var p = P.get('style.previous'); if (!Object.keys(p).length) return false; P.set('style.previous', {}); applyShell(p); return true; }

  // Windows that share the screen: when one opens, closes or is minimized. A window moved by hand stays there until then.
  var tileTimer = 0;
  function tile() {
    if (!P.get('wm.autoTile') || busy) return;
    var l = W.listWindows({ open: true, visible: true }).filter(function (w) { return !w.pip && !w.fullscreen && !w.alwaysOnTop; });
    if (l.length === 1) { if (!l[0].max) W.toggleMax(l[0]); return; }
    if (l.length) W.tileWorkspace(l.length === 2 ? 'halves' : l.length === 3 ? 'main-side' : 'quad', { quiet: true });
  }
  function tileSoon() { clearTimeout(tileTimer); tileTimer = setTimeout(tile, 80); }
  ['window:open', 'window:close', 'window:minimize', 'window:workspace', 'workspace:switch'].forEach(function (t) { OS.events.on(t, tileSoon); });
  P.watch('wm.autoTile', tileSoon);
  var corner = 0;
  document.addEventListener('pointermove', function (e) {
    var here = e.pointerType === 'mouse' && !e.buttons && e.clientX < 3 && e.clientY < 3 && P.get('wm.hotCorner') && document.body.classList.contains('byog-os-desk');
    if (!here) { clearTimeout(corner); corner = 0; } else if (!corner) corner = setTimeout(function () { W.openTaskView(); }, 150);
  }, { passive: true });

  // ===================== L9: a layout as a file =====================
  function layoutFile(l) { return JSON.stringify(Object.assign({ format: MARK, formatVersion: 1 }, l), null, 1); }
  function readLayout(text) {
    var o; try { o = JSON.parse(text); } catch (e) { o = null; }
    if (!isObj(o) || o.format !== MARK || !isObj(o.desktop)) throw new Error('This isn\u2019t a Uiohjo OS layout file.');
    if (o.formatVersion !== 1) throw new Error('This layout was made with a newer version of Uiohjo OS.');
    var known = P.schema(), out = { name: cleanName(o.name), savedAt: Date.now(), version: 1, desktop: {}, dock: {} }, d = OS.backup.calm(Object.assign({}, o.desktop));
    Object.keys(d).forEach(function (k) { if (k !== 'activeProfile' && k !== 'iconPositions' && known['desktop.' + k] && P.validate('desktop.' + k, d[k]).ok && !(Array.isArray(d[k]) && d[k].length > 200)) out.desktop[k] = d[k]; });
    ['widgets', 'groups', 'customShortcuts'].forEach(function (k) { if (out.desktop[k]) out.desktop[k] = out.desktop[k].filter(isObj); });
    if (out.desktop.slideshowIds) out.desktop.slideshowIds = out.desktop.slideshowIds.filter(function (x) { return typeof x === 'string' && /^[a-z0-9-]{1,40}$/.test(x); });
    out.desktop.iconPositions = OS.backup.cells(d.iconPositions);
    if (isObj(o.dock)) { ['position', 'size', 'autoHide', 'magnify', 'style'].forEach(function (k) { if (P.validate('dock.' + k, o.dock[k]).ok) out.dock[k] = o.dock[k]; }); if (Array.isArray(o.dock.pinned)) out.dock.pinned = o.dock.pinned.filter(function (x) { return typeof x === 'string' && /^[a-z0-9-]{1,60}$/i.test(x); }).slice(0, 40); }
    if (isObj(o.shell)) { out.shell = {}; SHELL.forEach(function (k) { if (P.validate(k, o.shell[k]).ok) out.shell[k] = o.shell[k]; }); }
    if (isObj(o.wall)) out.wall = OS.looks.clean({ wall: o.wall }).wall;
    if (isObj(o.space)) out.space = clean(o.space);
    return out;
  }
  function openLayout(name) {
    return OS.desktop.listLayouts().then(function (all) {
      var l = all.filter(function (x) { return x.name === name; })[0]; if (!l) throw new Error('This layout is no longer there.');
      return OS.desktop.loadLayout(name).then(function () { if (l.shell) applyShell(l.shell); if (l.wall) OS.looks.apply({ wall: l.wall }); return l.space ? open(l.space) : null; });
    });
  }

  // ===================== Settings =====================
  function stylesUI(box) {
    var ul = h('div', 'byog-os-styles'), undo = btn('Go back to what I had', function () { undoStyle(); });
    ul.setAttribute('role', 'group'); ul.setAttribute('aria-label', 'Desktop style'); undo.id = 'byog-os-set-styleundo';
    STYLES.forEach(function (s) { var b = btn('', function () { useStyle(s.id); }, 'byog-os-style'); b.setAttribute('data-style', s.id); b.appendChild(h('strong', '', s.name)); b.appendChild(h('span', '', s.text)); ul.appendChild(b); });
    box.appendChild(h('p', 'byog-os-set-note', 'Changes the dock, the Start button and how windows behave on this device. Open windows and files stay as they are. Phones keep the plain bar.')); box.appendChild(ul); box.appendChild(undo);
    function paint() { var id = style(); Array.prototype.forEach.call(ul.children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-style') === id)); }); undo.hidden = !Object.keys(P.get('style.previous')).length; }
    OS.events.on('style:change', paint); SHELL.forEach(function (k) { P.watch(k, paint); }); paint();
  }
  function K() { return OS.appKit; }
  function row(ul, title, note, buttons) {
    var li = h('li'), t = h('span', '', title); if (note) t.appendChild(h('small', 'byog-os-set-small', note)); li.appendChild(t);
    buttons.forEach(function (b) { var e = btn(b[0], b[1], 'byog-os-tool'); e.setAttribute('aria-label', b[0] + ': ' + title); li.appendChild(e); }); ul.appendChild(li);
  }
  function askName(app, title, text, value) { return K().dialog(app, { title: title, text: text, value: value, ok: 'Save' }); }
  function savedUI(box, ctx) {
    var ul = h('ul', 'byog-os-set-list'), add = btn('Save the open windows', function () {
      askName(ctx.app, 'Name this workspace', 'It keeps which programs are open, their files and folders, and where the windows are on each desktop. Not what you typed and did not save.', 'Workspace ' + (list().length + 1)).then(function (n) { if (n && n.trim()) save(n); }).catch(ctx.fail);
    });
    add.id = 'byog-os-set-saveworkspace';
    function paint() {
      ul.textContent = '';
      list().forEach(function (x) {
        row(ul, x.name, about(x.space), [['Open', function () { restore(x.id).catch(ctx.fail); }], ['Save again', function () { update(x.id); }], ['Delete', function () { remove(x.id); add.focus(); }]]);
      });
      ul.hidden = !ul.children.length;
    }
    box.appendChild(h('p', 'byog-os-set-note', 'Opening a workspace closes the windows that are not part of it. Anything unsaved asks first, and a running game stays, minimized. They stay on this device.')); box.appendChild(ul); box.appendChild(add);
    OS.events.on('workspaces:saved', paint); paint();
  }
  function layoutsUI(box, ctx) {
    var ul = h('ul', 'byog-os-set-list'), file = h('input'); file.type = 'file'; file.accept = '.json,application/json'; file.hidden = true; file.id = 'byog-os-set-layoutfile';
    var add = btn('Save this layout', function () {
      askName(ctx.app, 'Name this layout', 'It keeps the icons, widgets, wallpaper, dock and desktop style.', 'Layout ' + new Date().toLocaleDateString(OS.time.locale())).then(function (n) {
        if (!n || !n.trim()) return;
        return K().dialog(ctx.app, { title: 'Keep the open windows too?', text: 'Then this layout also opens them again.', choices: [{ id: 'no', label: 'Only the desktop', primary: true }, { id: 'yes', label: 'With windows' }, { id: 'cancel', label: 'Cancel' }] })
          .then(function (x) { if (x === 'yes' || x === 'no') return saveLayout(n.trim(), x === 'yes').then(paint); });
      }).catch(ctx.fail);
    }), bring = btn('Open a layout file', function () { file.click(); });
    add.id = 'byog-os-set-savelayout'; bring.id = 'byog-os-set-openlayout';
    file.addEventListener('change', function () {
      var f = file.files[0]; file.value = ''; if (!f) return;
      Promise.resolve().then(function () { if (f.size > 2e6) throw new Error('This file is too big for a layout.'); return f.text(); }).then(function (t) {
        var l = readLayout(t); return OS.desktop.listLayouts().then(function (all) { var n = l.name; for (var i = 2; all.some(function (x) { return x.name === l.name; }); i++) l.name = n + ' (' + i + ')'; return OS.desktop.putLayout(l); });
      }).then(paint).catch(ctx.fail);
    });
    function paint() {
      return OS.desktop.listLayouts().then(function (all) {
        ul.textContent = '';
        all.forEach(function (l) {
          row(ul, l.name, l.space ? 'With ' + about(clean(l.space)) : '', [['Use', function () { openLayout(l.name).catch(ctx.fail); }],
            ['Export', function () { try { K().download({ path: '/' + l.name.replace(/[\\/:*?"<>|]/g, '-') + '.layout.json', mime: 'application/json', data: layoutFile(l) }); } catch (e) { ctx.fail(e); } }],
            ['Delete', function () { OS.desktop.deleteLayout(l.name).then(paint).then(function () { add.focus(); }); }]]);
        });
        ul.hidden = !all.length;
      });
    }
    box.appendChild(h('p', 'byog-os-set-note', 'An exported file holds the text of your sticky notes and the names of your shortcuts, but no files or pictures of yours.')); box.appendChild(ul); box.appendChild(add); box.appendChild(bring); box.appendChild(file); ul.hidden = true; paint();
  }
  function saveLayout(name, windows) { return OS.desktop.saveLayout(name, Object.assign({ shell: now(), wall: OS.looks.capture().wall }, windows ? { space: capture() } : {})); }

  // ===================== Commands and search =====================
  if (OS.keys) OS.keys.registerCommand({ id: 'workspace.save', title: 'Save the open windows as a workspace', category: 'Workspaces', scope: 'global', run: function () { var x = save('Workspace ' + (list().length + 1)); OS.notify.push({ appId: 'desktop', title: x.name + ' is saved', body: about(x.space), actions: [{ label: 'Show', open: 'settings', args: 'Saved workspaces' }] }); return true; } });
  STYLES.forEach(function (s) { if (OS.keys) OS.keys.registerCommand({ id: 'style.' + s.id, title: 'Desktop style: ' + s.name, category: 'Desktop', scope: 'global', run: function () { return useStyle(s.id); } }); });
  if (OS.search) OS.search.registerSearchProvider('workspaces', function (c) {
    var q = String(c.text || '').toLowerCase(); if (!q || (c.filters && c.filters.type)) return [];
    return list().filter(function (x) { return x.name.toLowerCase().indexOf(q) !== -1; }).map(function (x) { return { id: 'workspace:' + x.id, group: 'Workspaces', type: 'workspace', title: x.name, subtitle: 'Workspace, ' + about(x.space), icon: '\ud83d\uddc2\ufe0f', score: 88, action: function () { restore(x.id); } }; });
  });
  OS.workspaces = Object.freeze({ list: list, save: save, update: update, restore: restore, remove: remove, capture: capture, open: open, clean: clean, styles: STYLES.map(function (s) { return { id: s.id, name: s.name }; }), style: style, useStyle: useStyle, undoStyle: undoStyle,
    saveLayout: saveLayout, openLayout: openLayout, layoutFile: layoutFile, readLayout: readLayout, stylesUI: stylesUI, savedUI: savedUI, layoutsUI: layoutsUI });
})();
