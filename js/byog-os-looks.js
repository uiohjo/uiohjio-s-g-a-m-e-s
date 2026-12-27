/*
 * Uiohjo OS — Appearance profiles and theme packs (Milestone 7, Stream B: G9, G10).
 *
 * window.BYOG_OS_KERNEL.looks (OS.looks): capture() / apply(look) / profiles() / save(name) / update(id) / rename(id, name)
 *   remove(id) / use(id) / next() / undo() / state() / exportPack(id) / readPack(text) / offer(text)
 *
 * A "look" is a small object with the choices below. A profile is a named look; the list follows the account as part
 * of the desktop settings, so it only ever holds names, colors and file ids. A theme pack is one profile as a
 * .theme.json file, with the visitor's own pictures inside it. Importing one adds a profile.
 * Everything read from a pack or from the account goes through clean() first: unknown or unsafe values are left out.
 *
 * Dock and transparency settings are per device: a profile sets them where it is switched on, not on other devices.
 * Animations and high contrast are accessibility choices, so no theme changes them.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.looks || !OS.prefs || !OS.themes) return;
  var P = OS.prefs, HEX = /^#[0-9a-f]{6}$/i, MAX = 20, MARK = 'uiohjo-os-theme';
  var isFile = function (v) { return /^file:.+/.test(v); };

  P.define('theme.profiles', { type: 'array', scope: 'accountSynced', default: [] });
  P.define('theme.profile', { type: 'string', scope: 'deviceLocal', default: '' });    // the last one switched on here
  P.define('theme.previous', { type: 'object', scope: 'deviceLocal', default: {} });   // the look before that

  // Part of a look -> the preference that holds it. mode, accent and wall need more than one and are handled apart.
  var KEYS = {
    window: 'theme.window', apps: 'theme.apps', lock: 'lock.wallpaper', icons: 'icons.pack', pointer: 'pointer.pack', font: 'font.family',
    sound: 'sound.pack', boot: 'boot.style', dockStyle: 'dock.style', dockPosition: 'dock.position', dockSize: 'dock.size',
    dockDensity: 'dock.density', dockSeeThrough: 'dock.seeThrough', glass: 'fx.transparency'
  };
  var PARTS = ['mode', 'accent', 'wall'].concat(Object.keys(KEYS));
  function perDevice(part) { return !!KEYS[part] && P.scopeOf(KEYS[part]) === 'deviceLocal'; }

  function files() { return window.__byogOSFS; }
  function node(ref) { var F = files(); return F && isFile(ref) ? F.getById(ref.slice(5)) : null; }
  function picture(n) { return n && /^data:image\//.test(n.data || '') ? n : null; }
  function presetPicture(id) { return OS.desktop.getWallpaperPresets().filter(function (w) { return w.id === id; })[0]; }

  // ===================== Reading a look safely =====================
  function cleanWall(w) {
    if (!w || typeof w !== 'object') return null;
    if (w.type === 'preset') return presetPicture(w.id) ? { type: 'preset', id: w.id } : null;
    if (/^(plain|dots|stripes)$/.test(w.type)) return { type: w.type };
    if (w.type === 'solid') return HEX.test(w.color) ? { type: 'solid', color: w.color } : null;
    // Only a gradient made of colors: no address in it, so a theme cannot make the page load something.
    if (w.type === 'gradient') return typeof w.css === 'string' && w.css.length < 600 && /^(repeating-)?(linear|radial|conic)-gradient\([#\w\s.,%()-]+\)$/.test(w.css) && !/url|image|var/i.test(w.css) ? { type: 'gradient', css: w.css } : null;
    if (w.type === 'slideshow') {
      var ids = (Array.isArray(w.ids) ? w.ids : []).filter(function (id) { return typeof id === 'string' && presetPicture(id); }).slice(0, 40);
      return ids.length ? { type: 'slideshow', ids: ids, every: P.validate('desktop.slideshowInterval', w.every).ok ? w.every : 30 } : null;
    }
    return w.type === 'photo' && typeof w.file === 'string' && isFile(w.file) ? { type: 'photo', file: w.file } : null;
  }
  function clean(look) {
    var out = {};
    look = look && typeof look === 'object' ? look : {};
    PARTS.forEach(function (k) {
      if (!Object.prototype.hasOwnProperty.call(look, k)) return;
      var v = look[k];
      if (k === 'mode') { if (v === 'light' || v === 'dark' || v === 'auto' || v === 'sun') out.mode = v; }
      else if (k === 'accent') { if (typeof v === 'string' && (HEX.test(v) || OS.themes.list().some(function (t) { return t.id === v; }))) out.accent = v.toLowerCase(); }
      else if (k === 'wall') { v = cleanWall(v); if (v) out.wall = v; }
      else if (k === 'apps') { if (v && typeof v === 'object') out.apps = OS.themes.cleanApps(v); }
      else if (k === 'icons') { if (/^[a-z][\w-]{0,30}$/.test(v)) out.icons = v; }
      else if (P.validate(KEYS[k], v).ok) out[k] = v;
    });
    return out;
  }
  function cleanName(s) { return String(s == null ? '' : s).replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'My look'; }

  // ===================== The look on screen =====================
  function captureWall() {
    var m = P.get('desktop.wallpaperMode', 'preset'), w = P.get('wall', 'glow');
    if (m === 'solid') return { type: 'solid', color: P.get('desktop.wallpaperSolid') };
    if (m === 'gradient') return { type: 'gradient', css: P.get('desktop.wallpaperGradient') };
    if (m === 'slideshow') return { type: 'slideshow', ids: P.get('desktop.slideshowIds'), every: P.get('desktop.slideshowInterval') };
    if (w === 'photo') { var F = files(), n = F && F.get(P.get('wallPath', '')); return n ? { type: 'photo', file: 'file:' + n.id } : null; }
    return w === 'glow' ? { type: 'preset', id: P.get('desktop.wallpaperPreset') } : { type: w };
  }
  function capture() {
    var t = OS.themes.current(), look = { mode: OS.themes.mode(), accent: t.id === 'custom' ? t.accent : t.id, wall: captureWall() };
    Object.keys(KEYS).forEach(function (k) { look[k] = P.get(KEYS[k]); });
    return clean(look);
  }
  function applyWall(w) {
    if (w.type === 'photo') {
      var n = picture(node(w.file));
      if (!n) return false; // the picture was deleted, or has not arrived from the account yet
      window.__byogOSDesk.setWallImage(n.data);
      P.set('wallPath', n.path); P.set('wall', 'photo'); P.set('desktop.wallpaperMode', 'preset');
      return true;
    }
    if (w.type === 'solid') P.set('desktop.wallpaperSolid', w.color);
    if (w.type === 'gradient') P.set('desktop.wallpaperGradient', w.css);
    if (w.type === 'slideshow') { P.set('desktop.slideshowIds', w.ids); P.set('desktop.slideshowInterval', w.every); }
    if (/^(solid|gradient|slideshow)$/.test(w.type)) { P.set('desktop.wallpaperMode', w.type); return true; }
    if (w.type === 'preset') P.set('desktop.wallpaperPreset', w.id);
    P.set('wall', w.type === 'preset' ? 'glow' : w.type);
    P.set('desktop.wallpaperMode', 'preset');
    return true;
  }
  // Returns false when a picture was missing; everything else is still applied.
  function apply(look) {
    var whole = true;
    look = clean(look);
    if (look.mode) OS.themes.setMode(look.mode);
    if (look.accent) { if (HEX.test(look.accent)) OS.themes.setAccent(look.accent); else OS.themes.setPreset(look.accent); }
    if (look.wall) whole = applyWall(look.wall);
    Object.keys(KEYS).forEach(function (k) {
      if (!(k in look)) return;
      if (k === 'lock' && isFile(look.lock) && !picture(node(look.lock))) { whole = false; return; }
      P.set(KEYS[k], look[k]);
    });
    return whole;
  }

  // ===================== Profiles (G10) =====================
  function profiles() {
    var seen = {};
    return P.get('theme.profiles').filter(function (p) {
      return p && typeof p === 'object' && /^[a-z0-9]{1,24}$/.test(p.id) && !seen[p.id] && (seen[p.id] = 1);
    }).slice(0, MAX).map(function (p) { return { id: p.id, name: cleanName(p.name), look: clean(p.look) }; });
  }
  function find(id) { return profiles().filter(function (p) { return p.id === id; })[0]; }
  function store(list) { P.set('theme.profiles', list); }
  function freeName(name, except) {
    var used = profiles().filter(function (p) { return p.id !== except; }).map(function (p) { return p.name.toLowerCase(); }), n = name = cleanName(name);
    for (var i = 2; used.indexOf(n.toLowerCase()) !== -1; i++) n = name.slice(0, 35) + ' (' + i + ')';
    return n;
  }
  function addProfile(name, look) {
    var list = profiles();
    if (list.length >= MAX) throw new Error('You can keep ' + MAX + ' profiles. Delete one first.');
    var p = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7), name: freeName(name), look: clean(look) };
    store(list.concat(p));
    return p;
  }
  function save(name) { var p = addProfile(name, capture()); P.set('theme.profile', p.id); return p; }
  function change(id, fn) { store(profiles().map(function (p) { if (p.id === id) fn(p); return p; })); }
  function update(id) { change(id, function (p) { p.look = capture(); }); P.set('theme.profile', id); }
  function rename(id, name) { change(id, function (p) { p.name = freeName(name, id); }); }
  function remove(id) { store(profiles().filter(function (p) { return p.id !== id; })); }

  function same(p, now, everywhere) {
    return PARTS.every(function (k) { return !(k in p.look) || (!everywhere && perDevice(k)) || JSON.stringify(p.look[k]) === JSON.stringify(now[k]); });
  }
  // Which profile is on, and whether something was changed since. Another device may differ in its own Dock settings.
  function state() {
    var now = capture(), list = profiles(), last = P.get('theme.profile');
    list.sort(function (a, b) { return (b.id === last) - (a.id === last); });
    var hit = list.filter(function (p) { return same(p, now, true); })[0];
    if (hit) return { id: hit.id, changed: false };
    var mine = list[0] && list[0].id === last ? list[0] : null;
    if (mine && same(mine, now)) return { id: mine.id, changed: true };
    hit = list.filter(function (p) { return same(p, now); })[0];
    return hit ? { id: hit.id, changed: false } : { id: mine ? mine.id : '', changed: !!mine };
  }
  function use(id) {
    var p = find(id);
    if (!p) return false;
    P.set('theme.previous', { look: capture(), profile: P.get('theme.profile') });
    P.set('theme.profile', id);
    var whole = apply(p.look);
    if (OS.a11y) OS.a11y.announce('Appearance: ' + p.name);
    if (!whole) OS.notify.push({ appId: 'settings', title: p.name + ' is on', body: 'A picture it uses isn\u2019t in your files, so the picture stayed as it was.' });
    return true;
  }
  function next() {
    var list = profiles(), at = state().id, i = list.map(function (p) { return p.id; }).indexOf(at);
    if (list.length) use(list[(i + 1) % list.length].id);
    else OS.notify.push({ appId: 'settings', title: 'No appearance profiles yet', body: 'Save one in Settings, under Themes and profiles.' });
  }
  function canUndo() { var b = P.get('theme.previous'); return !!b.look && !same({ look: clean(b.look) }, capture(), true); }
  function undo() {
    var b = P.get('theme.previous');
    if (!b.look) return;
    P.set('theme.previous', { look: capture(), profile: P.get('theme.profile') });
    P.set('theme.profile', typeof b.profile === 'string' ? b.profile : '');
    apply(b.look);
  }

  // ===================== Theme packs (G9) =====================
  var DATA = /^data:image\/[a-z0-9.+-]+;base64,[A-Za-z0-9+/]+={0,2}$/;
  function asBase64(n) {
    if (DATA.test(n.data)) return n.data;
    var i = n.data.indexOf(','), type = n.data.slice(5, i).split(';')[0];
    return 'data:' + type + ';base64,' + (/;base64/.test(n.data.slice(0, i)) ? n.data.slice(i + 1).replace(/\s/g, '') : btoa(unescape(encodeURIComponent(decodeURIComponent(n.data.slice(i + 1))))));
  }
  function baseName(p) { return p.slice(p.lastIndexOf('/') + 1); }
  function exportPack(id) {
    var p = find(id), look = p.look, pics = {};
    var put = function (part, ref) { var n = picture(node(ref)); if (n) pics[part] = { name: baseName(n.path), data: asBase64(n) }; };
    if (look.wall && look.wall.type === 'photo') { put('wall', look.wall.file); delete look.wall; }
    if (look.lock && isFile(look.lock)) { put('lock', look.lock); delete look.lock; }
    var out = { app: MARK, version: 1, name: p.name, look: look };
    if (Object.keys(pics).length) out.pictures = pics;
    return JSON.stringify(out, null, 2);
  }
  function readPack(text) {
    var o = null;
    try { o = JSON.parse(text); } catch (e) {}
    if (!o || o.app !== MARK) throw new Error('That isn\u2019t a theme file.');
    if (!(o.version <= 1)) throw new Error('This theme was made by a newer version. Reload the page, then try again.');
    var look = clean(o.look), pics = {};
    // A file id means nothing on another account: own pictures travel inside the pack.
    if (look.wall && look.wall.type === 'photo') delete look.wall;
    if (look.lock && isFile(look.lock)) delete look.lock;
    ['wall', 'lock'].forEach(function (k) {
      var c = o.pictures && o.pictures[k];
      if (c && typeof c.data === 'string' && DATA.test(c.data)) pics[k] = { name: cleanName(c.name).replace(/[\\/:*?"<>|]/g, '-').replace(/^\.+/, '') || 'picture', data: c.data };
    });
    if (!Object.keys(look).length && !Object.keys(pics).length) throw new Error('This theme file is empty.');
    return { name: cleanName(o.name), look: look, pictures: pics };
  }
  function install(pack) {
    if (profiles().length >= MAX) return Promise.reject(new Error('You can keep ' + MAX + ' profiles. Delete one first.'));
    var F = files(), todo = Promise.resolve();
    Object.keys(pack.pictures).forEach(function (k) {
      todo = todo.then(function () {
        if (!F.exists('/Pictures')) return F.mkdir('/Pictures');
      }).then(function () {
        var c = pack.pictures[k];
        return F.create(F.uniqueName('/Pictures', c.name), c.data, c.data.slice(5, c.data.indexOf(';')));
      }).then(function (n) { if (k === 'wall') pack.look.wall = { type: 'photo', file: 'file:' + n.id }; else pack.look.lock = 'file:' + n.id; });
    });
    return todo.then(function () { return addProfile(pack.name, pack.look); });
  }
  var page = null; // the open Settings app: { app, fail }
  // Shows what a theme file holds and asks before anything changes.
  function offer(text) {
    var pack;
    try { pack = readPack(text); } catch (e) { page.fail(e); return Promise.resolve(); }
    var l = pack.look, has = [];
    if (l.mode || l.accent || l.window != null) has.push('colors');
    if (l.wall || pack.pictures.wall) has.push('wallpaper');
    if (l.lock != null || pack.pictures.lock) has.push('lock screen');
    if (l.icons) has.push('icons'); if (l.pointer) has.push('pointer'); if (l.font) has.push('font'); if (l.sound) has.push('sounds'); if (l.boot) has.push('startup');
    if (Object.keys(l).some(function (k) { return /^dock/.test(k); })) has.push('Dock');
    if (l.apps && Object.keys(l.apps).length) has.push('single apps');
    var pics = Object.keys(pack.pictures).length;
    return OS.appKit.dialog(page.app, {
      title: 'Add the theme \u201c' + pack.name + '\u201d?',
      text: 'It sets: ' + has.join(', ') + '.' + (pics ? ' ' + (pics === 1 ? 'Its picture is' : 'Its pictures are') + ' saved in Pictures.' : '') + ' You can go back afterwards.',
      choices: [{ id: 'use', label: 'Add and use', primary: true }, { id: 'add', label: 'Only add' }, { id: 'cancel', label: 'Cancel' }]
    }).then(function (c) {
      if (c === 'cancel') return;
      return install(pack).then(function (p) { if (c === 'use') use(p.id); });
    }).catch(page.fail);
  }

  // ===================== Settings =====================
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function preview(look) {
    var box = h('span', 'byog-os-look-pic'), w = look.wall || {}, n = w.type === 'photo' && picture(node(w.file));
    var w1 = w.type === 'preset' ? presetPicture(w.id) : w.type === 'slideshow' ? presetPicture(w.ids[0]) : null;
    if (w.type === 'solid') box.style.background = w.color;
    else if (w.type === 'gradient') box.style.background = w.css;
    else if (n || w1) box.style.backgroundImage = 'url("' + (n ? n.data : w1.thumb || w1.url) + '")';
    var win = h('span', 'byog-os-look-win' + (look.mode === 'light' ? ' is-light' : '')), t = OS.themes.list().filter(function (x) { return x.id === look.accent; })[0];
    win.style.setProperty('--look', t ? t.accent : look.accent || '#0078d7');
    box.appendChild(win); box.setAttribute('aria-hidden', 'true');
    return box;
  }
  // o: { section, syncers, app, fail }
  function settingsUI(o) {
    page = { app: o.app, fail: o.fail };
    var s = o.section('Themes and profiles');
    s.appendChild(h('p', 'byog-os-set-note', 'A profile keeps your colors, wallpaper, icons, sounds and Dock under one name. Profiles follow your account. A theme file is a profile you can share.'));
    var list = h('ul', 'byog-os-looks'), row = h('div', 'byog-os-set-row'), empty = h('p', 'byog-os-set-note', 'No profiles yet.');
    var ask = function (title, value, done) { OS.appKit.dialog(o.app, { title: title, value: value, ok: 'Save' }).then(function (v) { if (v != null) done(v); }).catch(o.fail); };
    var bSave = btn('Save current look', 'byog-os-btn', function () { ask('Name this look', freeName('My look'), save); });
    var bBack = btn('Go back to the previous look', null, undo);
    var pick = h('input'); pick.type = 'file'; pick.accept = '.json,application/json'; pick.hidden = true; pick.id = 'byog-os-looks-file';
    pick.addEventListener('change', function () { var f = pick.files && pick.files[0]; pick.value = ''; if (f) f.text().then(offer); });
    bSave.id = 'byog-os-looks-save'; bBack.id = 'byog-os-looks-back';
    var bImport = btn('Import theme', null, function () { pick.click(); }); bImport.id = 'byog-os-looks-import';
    [bSave, bImport, bBack, pick].forEach(function (b) { row.appendChild(b); });
    s.appendChild(list); s.appendChild(empty); s.appendChild(row);

    var drawn = '';
    function paint() {
      var all = profiles(), st = state(), key = JSON.stringify([all, st]);
      bBack.hidden = !canUndo(); empty.hidden = !!all.length;
      if (key === drawn) return;
      var a = document.activeElement, spot = list.contains(a) ? [a.closest('li').dataset.id, a.dataset.do] : null;
      drawn = key; list.textContent = '';
      all.forEach(function (p) {
        var on = p.id === st.id, li = h('li', 'byog-os-look' + (on ? ' is-on' : '')); li.dataset.id = p.id;
        var u = btn('', 'byog-os-look-use', function () { use(p.id); }); u.dataset.do = 'use';
        u.setAttribute('aria-pressed', String(on && !st.changed));
        u.appendChild(preview(p.look)); u.appendChild(h('strong', '', p.name)); u.appendChild(h('span', 'byog-os-look-state', on ? st.changed ? 'On, changed since' : 'On' : 'Switch to this'));
        li.appendChild(u);
        var acts = h('div', 'byog-os-look-acts');
        var act = function (id, label, fn) { var b = btn(label, 'byog-os-linkbtn', fn); b.dataset.do = id; b.setAttribute('aria-label', label + ': ' + p.name); acts.appendChild(b); };
        if (on && st.changed) act('update', 'Save changes', function () { update(p.id); });
        act('rename', 'Rename', function () { ask('Rename this profile', p.name, function (v) { rename(p.id, v); }); });
        act('export', 'Save as file', function () {
          try { OS.appKit.download({ path: '/' + p.name.replace(/[\\/:*?"<>|]/g, '-') + '.theme.json', mime: 'application/json', data: exportPack(p.id) }); } catch (e) { o.fail(e); }
        });
        act('delete', 'Delete', function () {
          OS.appKit.dialog(o.app, { title: 'Delete \u201c' + p.name + '\u201d?', text: 'The desktop keeps its current look.', choices: [{ id: 'delete', label: 'Delete', primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (c) { if (c === 'delete') remove(p.id); });
        });
        li.appendChild(acts); list.appendChild(li);
      });
      if (spot) { var same = list.querySelector('li[data-id="' + spot[0] + '"]'), b = same && (same.querySelector('[data-do="' + spot[1] + '"]') || same.querySelector('button')); (b || bSave).focus({ preventScroll: true }); }
    }
    o.syncers.push(paint);
    if (files()) files().ready(function () { drawn = ''; paint(); }); // previews of own pictures

    // ----- One program's own look -----
    var a = o.section('App appearance');
    a.appendChild(h('p', 'byog-os-set-note', 'Give one program its own theme or accent color. Terminal stays dark, and Game Portal and Music Mode follow the site.'));
    function field(id, label, el) { var l = h('label', 'byog-os-set-label byog-os-stack', label); l.htmlFor = el.id = id; a.appendChild(l); a.appendChild(el); return el; }
    function options(sel, list) { list.forEach(function (x) { var e = h('option', '', x[1]); e.value = x[0]; sel.appendChild(e); }); }
    var app = field('byog-os-app-pick', 'Program', h('select', 'byog-a11y-select'));
    options(app, OS.registry.list().filter(function (d) { return d.id !== 'portal' && d.id !== 'music'; }).map(function (d) { return [d.id, d.title]; }));
    var mode = field('byog-os-app-mode', 'Theme', h('select', 'byog-a11y-select'));
    options(mode, [['', 'Same as the desktop'], ['light', 'Light'], ['dark', 'Dark']]);
    var cl = h('label', 'byog-os-check'), own = h('input'); own.type = 'checkbox'; own.id = 'byog-os-app-own';
    cl.appendChild(own); cl.appendChild(h('span', '', 'Its own accent color')); a.appendChild(cl);
    var pl = h('label', 'byog-os-colorpick'), color = h('input'); color.type = 'color'; color.id = 'byog-os-app-color';
    pl.appendChild(color); pl.appendChild(h('span', '', 'Accent color')); a.appendChild(pl);
    var clear = btn('Reset all programs', null, function () { P.set('theme.apps', {}); }); clear.id = 'byog-os-app-reset'; a.appendChild(clear);
    function put() { OS.themes.setApp(app.value, { mode: mode.value, accent: own.checked ? color.value : '' }); }
    mode.addEventListener('change', put); own.addEventListener('change', put); color.addEventListener('input', put);
    function paintApp() {
      var all = P.get('theme.apps'), v = all[app.value] || {};
      mode.value = v.mode || ''; own.checked = !!v.accent; pl.hidden = !v.accent;
      color.value = v.accent || OS.themes.current().accent; clear.hidden = !Object.keys(all).length;
    }
    app.addEventListener('change', paintApp);
    o.syncers.push(paintApp);
  }

  // Quick settings: one button per profile.
  function quickUI(box) {
    var all = profiles(), st = all.length ? state() : {}, key = JSON.stringify([all, st]);
    box.hidden = !all.length;
    if (box._key === key) return;
    var a = document.activeElement, spot = box.contains(a) ? a.dataset.id : '';
    box._key = key; box.textContent = '';
    all.forEach(function (p) {
      var b = btn(p.name, 'byog-os-quick-look', function () { use(p.id); });
      b.dataset.id = p.id; b.setAttribute('aria-pressed', String(p.id === st.id && !st.changed)); b.title = p.name;
      box.appendChild(b);
      if (p.id === spot) b.focus({ preventScroll: true });
    });
  }

  if (OS.keys) OS.keys.registerCommand({ id: 'looks.next', title: 'Next appearance profile', category: 'Appearance', defaultChord: 'Alt+Shift+Y', scope: 'global', run: next });

  OS.looks = Object.freeze({
    capture: capture, apply: apply, profiles: profiles, save: save, update: update, rename: rename, remove: remove, use: use, next: next, undo: undo,
    state: state, clean: clean, exportPack: exportPack, readPack: readPack, offer: offer, settingsUI: settingsUI, quickUI: quickUI
  });
})();
