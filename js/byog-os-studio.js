/*
 * Uiohjo OS — Personalization Studio (Milestone 7, Stream B: G3, G4, G6, G7, and the see-through slider of G8).
 *
 * window.BYOG_OS_KERNEL.studio (OS.studio): icon packs, pointers, fonts, lock screen picture, startup style.
 * window.BYOG_OS_KERNEL.sounds (OS.sounds): sound packs and the visitor's own sound files for desktop events.
 *
 * Looks follow the account; quick start is per device. Pictures and sounds from Files are kept as file ids
 * ("file:<id>"), so renaming or moving the file changes nothing and no picture or audio enters the settings.
 * Dock styles and sizes live in js/byog-os-launcher.js. Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.studio || !OS.prefs) return;
  var P = OS.prefs, body = document.body;
  var EVENTS = [['boot', 'Starting up'], ['welcome', 'Signing in'], ['open', 'Open a window'], ['close', 'Close a window'], ['min', 'Minimize'], ['restore', 'Restore'], ['menu', 'Open a menu'], ['select', 'Select'], ['alert', 'Notification']];
  var isFile = function (v) { return /^file:.+/.test(v); };

  P.define('icons.pack', { type: 'string', scope: 'accountSynced', default: 'color' });
  P.define('pointer.pack', { type: 'enum', scope: 'accountSynced', default: 'system', values: ['system', 'dark', 'light', 'accent'] });
  P.define('font.family', { type: 'enum', scope: 'accountSynced', default: 'system', values: ['system', 'poppins', 'rounded', 'serif', 'mono'] });
  P.define('lock.wallpaper', { type: 'string', scope: 'accountSynced', default: '', validate: function (v) { return v === '' || v === 'field' || /^wp\d\d$/.test(v) || isFile(v); } });
  P.define('boot.style', { type: 'enum', scope: 'accountSynced', default: 'menu', values: ['menu', 'simple', 'log'] });
  P.define('boot.quick', { type: 'boolean', scope: 'deviceLocal', default: false });
  P.define('sound.pack', { type: 'enum', scope: 'accountSynced', default: 'classic', values: ['classic', 'glass', 'tap'] });
  P.define('sound.custom', { type: 'object', scope: 'accountSynced', default: {} });

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function files() { return window.__byogOSFS; }
  function node(ref) { var F = files(); return F && isFile(ref) ? F.getById(ref.slice(5)) : null; }
  function liveFiles(re, mime) {
    var F = files();
    return F ? F.all().filter(function (n) { return n.type !== 'dir' && n.path.indexOf('/.trash') !== 0 && (re.test(n.path) || String(n.mime || '').indexOf(mime) === 0); }) : [];
  }
  function sheet(id) { var s = document.getElementById(id); if (!s) { s = h('style'); s.id = id; document.head.appendChild(s); } return s; }
  function field(box, id, label) {
    var l = h('label', 'byog-os-set-label byog-os-stack', label), s = h('select', 'byog-a11y-select');
    s.id = id; l.htmlFor = id; box.appendChild(l); box.appendChild(s);
    return s;
  }
  function option(sel, value, text) { var o = h('option', '', text); o.value = value; sel.appendChild(o); }
  // A button that copies a file from this computer into Files, then hands over its reference.
  function uploader(o, id, text, accept, folder, max, done) {
    var b = h('button', 'byog-os-btn byog-os-btn--ghost', text), i = h('input');
    b.type = 'button'; b.id = id; i.type = 'file'; i.accept = accept + '/*'; i.hidden = true; i.id = id + '-file';
    b.addEventListener('click', function () { i.click(); });
    i.addEventListener('change', function () {
      var f = i.files && i.files[0]; i.value = '';
      if (!f) return;
      if (f.type.indexOf(accept + '/') !== 0) { o.fail(new Error(f.name + (accept === 'audio' ? ' isn\u2019t a sound file.' : ' isn\u2019t a picture.'))); return; }
      if (f.size > max) { o.fail(new Error(f.name + ' is too big (the limit is ' + Math.round(max / 1048576) + ' MB).')); return; }
      o.readFile(f).then(function (d) {
        return new Promise(function (resolve) { o.fs.ready(function () { resolve(o.fs.create(o.uniqueName(folder, f.name), d, f.type)); }); });
      }).then(function (n) { done('file:' + n.id); }).catch(o.fail);
    });
    return [b, i];
  }

  // ===================== G3: icon packs =====================
  // icons: app id -> picture. lines: show the app's own one-color drawing instead of a picture.
  var G = {
    portal: 'img/icons/glossy/video_game.svg', music: 'img/icons/glossy/headphone.svg', files: 'img/icons/glossy/file_folder.svg',
    browser: 'img/icons/glossy/laptop.svg', editor: 'img/icons/glossy/memo.svg', photos: 'img/icons/glossy/framed_picture.svg',
    settings: 'img/icons/glossy/gear.svg', calendar: 'img/icons/glossy/calendar.svg', library: 'img/icons/glossy/shopping_bags.svg', vault: 'img/icons/glossy/locked_with_key.svg', devtools: 'img/icons/glossy/hammer_and_wrench.svg', monitor: 'img/icons/glossy/bar_chart.svg', filecheck: 'img/icons/glossy/magnifying_glass_tilted_left.svg', archives: 'img/icons/glossy/clamp.svg', automation: 'img/icons/glossy/magic_wand.svg', weather: 'img/icons/glossy/sun_behind_cloud.svg', news: 'img/icons/glossy/newspaper.svg', people: 'img/icons/glossy/busts_in_silhouette.svg', watch: 'img/icons/glossy/clapper_board.svg', about: 'img/icons/glossy/information.svg', 'f-file': 'img/icons/glossy/page_facing_up.svg'
  };
  G['f-folder'] = G.files; G['f-game'] = G.portal; G['f-text'] = G.editor;
  var packs = [{ id: 'color', label: 'Flat color' }, { id: 'glossy', label: 'Glossy', icons: G }, { id: 'line', label: 'Simple lines', lines: true }];
  function registerIconPack(p) {
    if (!p || !/^[a-z][\w-]*$/.test(p.id) || !p.label || packs.some(function (x) { return x.id === p.id; })) return false;
    packs.push(p); applyLook(); return true;
  }
  function pack() { var id = P.get('icons.pack'); return packs.filter(function (p) { return p.id === id; })[0] || packs[0]; }

  // ===================== G3: pointers and fonts =====================
  // Fluent UI System Icons (MIT) for the arrow and hand, Lucide (ISC) for the text cursor: see img/icons/CREDITS.md.
  // Each has its shape, its hot spot, and whether the shape is filled.
  var SHAPES = {
    arrow: ['<path d="M7.92 2.3A1.5 1.5 0 0 0 5.5 3.48V20.5a1.5 1.5 0 0 0 2.68.93l4.19-5.3c.31-.4.79-.62 1.3-.62h6.84a1.5 1.5 0 0 0 .93-2.69z"/>', '7 3, auto', 1],
    hand: ['<path d="M11.5 2A2.5 2.5 0 0 0 9 4.5v6.41l-1.5-.57a4.34 4.34 0 0 0-5.38 2c-.3.55-.03 1.22.51 1.46 5.67 2.45 7.46 4.67 8.2 6.28.52 1.16 1.72 2.1 3.17 1.89l3.45-.54a2.8 2.8 0 0 0 2.25-2.05l1.15-4.63a4.75 4.75 0 0 0-3.87-5.84L14 8.44V4.5A2.5 2.5 0 0 0 11.5 2"/>', '13 3, pointer', 1],
    text: ['<path d="M17 22h-1a4 4 0 0 1-4-4V6a4 4 0 0 1 4-4h1M7 22h1a4 4 0 0 0 4-4M7 2h1a4 4 0 0 1 4 4"/>', '14 14, text', 0]
  };
  function cursor(name, fill, line) {
    var s = SHAPES[name], a = 'stroke-linecap="round" stroke-linejoin="round" ';
    var g = s[2] ? '<g ' + a + 'fill="' + fill + '" stroke="' + line + '" stroke-width="1.6">' + s[0] + '</g>'
      : '<g fill="none" ' + a + '><g stroke="' + line + '" stroke-width="4">' + s[0] + '</g><g stroke="' + fill + '" stroke-width="1.8">' + s[0] + '</g></g>';
    return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 24 24">' + g + '</svg>') + '") ' + s[1];
  }
  function pointerCss() {
    var id = P.get('pointer.pack');
    if (id === 'system') return '';
    var accent = OS.themes ? OS.themes.current().accent : '#0078d7';
    var c = id === 'dark' ? ['#111111', '#ffffff'] : id === 'light' ? ['#ffffff', '#111111'] : [accent, OS.themes && OS.themes.contrast(accent, '#ffffff') < 3 ? '#111111' : '#ffffff'];
    // The larger and high-visibility pointers of Accessibility always win.
    var on = 'body.byog-os[data-os-pointer="default"]';
    return on + ', ' + on + ' :is(.byog-os-titlebar, .byog-os-icons, .byog-w10-lock, .byog-os-ntoast) { cursor: ' + cursor('arrow', c[0], c[1]) + ' !important; }\n' +
      on + ' :is(a[href], button:not(:disabled), label, select, summary, [role="button"]:not(.byog-w10-lock), [role="menuitem"], input:is([type="checkbox"], [type="radio"], [type="range"], [type="color"])) { cursor: ' + cursor('hand', c[0], c[1]) + ' !important; }\n' +
      on + ' :is(textarea, [contenteditable="true"], .byog-os-w10-search, input:is([type="text"], [type="search"], [type="password"], [type="email"], [type="url"], [type="number"], :not([type]))) { cursor: ' + cursor('text', c[0], c[1]) + ' !important; }\n';
  }
  var FONTS = {
    system: ['Standard', ''],
    poppins: ['Poppins', 'Poppins, system-ui, sans-serif'],
    rounded: ['Rounded', 'ui-rounded, "SF Pro Rounded", "Arial Rounded MT Bold", Quicksand, Nunito, Comfortaa, system-ui, sans-serif'],
    serif: ['Serif', 'Georgia, Cambria, "Noto Serif", "Times New Roman", serif'],
    mono: ['Typewriter', 'ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace']
  };
  function applyLook() {
    var p = pack(), css = '';
    body.setAttribute('data-os-icons', p.id);
    if (p.lines) {
      css = 'body.byog-os .byog-os-svg[data-w10i][data-w10i] { background-image: none; }\nbody.byog-os .byog-os-svg[data-w10i][data-w10i] > svg { opacity: 1; }\n';
    } else Object.keys(p.icons || {}).forEach(function (id) {
      css += 'body.byog-os .byog-os-svg[data-w10i="' + id + '"][data-w10i] { background-image: url("' + p.icons[id] + '"); }\n';
    });
    sheet('byog-os-look').textContent = css + pointerCss();
    var f = FONTS[P.get('font.family')][1];
    if (f) body.style.setProperty('--w10-font', f); else body.style.removeProperty('--w10-font');
  }

  // ===================== G4: lock screen picture =====================
  // '' follows the desktop.
  function lockPicture() {
    var v = P.get('lock.wallpaper'), F = files(), n;
    if (!v) {
      var mode = P.get('desktop.wallpaperMode', 'preset');
      if (mode === 'solid') return P.get('desktop.wallpaperSolid', '');
      if (mode === 'gradient') return P.get('desktop.wallpaperGradient', '');
      if (P.get('wall') !== 'photo') return ''; // the stylesheet shows the desktop's built-in picture
      n = F && F.get(P.get('wallPath', ''));
    } else if (isFile(v)) n = node(v);
    else {
      var w = OS.desktop.getWallpaperPresets().filter(function (x) { return x.id === v; })[0];
      return w ? 'url("' + w.url + '") center / cover' : '';
    }
    return n && /^data:image\//.test(n.data || '') ? 'url("' + n.data + '") center / cover' : '';
  }
  function applyLock() {
    var F = files();
    var paint = function () {
      var pic = lockPicture();
      ['byog-os-w10-lock', 'byog-os-passcode'].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.style.background = pic ? 'linear-gradient(180deg, transparent 55%, rgba(0,0,0,.35)), ' + pic : '';
      });
    };
    paint();
    if (F) F.ready(paint); // a picture from Files arrives once Files has loaded
  }

  // ===================== G6: startup =====================
  function bootStyle() { return P.get('boot.quick') ? 'skip' : P.get('boot.style'); }
  function bootScene(style, inner, bootEl, calm, expand) {
    if (style === 'log') {
      var list = h('ul', 'byog-os-boot-log'), F = files();
      var lines = ['Desktop loaded', (OS.registry ? OS.registry.list().length : 0) + ' programs found', 'Theme: ' + (OS.themes ? OS.themes.current().label + ', ' + OS.themes.mode() : 'standard'), navigator.onLine === false ? 'No connection, working offline' : 'Connection found', 'Opening Files'];
      lines.forEach(function (t, i) { var li = h('li', '', t); if (!calm) li.style.animationDelay = i * 0.22 + 's'; list.appendChild(li); });
      if (F) F.ready(function () { list.lastChild.textContent = 'Files ready'; });
      inner.appendChild(list);
    }
    var b = h('button', 'byog-os-boot-options', 'Start options');
    b.type = 'button'; b.id = 'byog-os-boot-options';
    b.addEventListener('click', expand);
    bootEl.appendChild(b);
  }

  // ===================== G7: sounds =====================
  var player = null, SMAX = 5 * 1048576;
  function bytes(dataUrl) {
    var bin = atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), a = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
    return a.buffer;
  }
  function packed(name) {
    var p = P.get('sound.pack');
    return fetch('sfx/' + (p === 'classic' ? '' : p + '/') + name + '.mp3').then(function (r) { return r.ok ? r.arrayBuffer() : null; }).catch(function () { return null; });
  }
  // The sound for one event: the visitor's file if it is there, else the pack's.
  function load(name) {
    var ref = P.get('sound.custom', {})[name], F = files();
    if (!ref || !F) return packed(name);
    return new Promise(function (resolve) {
      F.ready(function () {
        var n = node(ref), b = null;
        try { if (n && /^data:[^,]*;base64,/.test(n.data) && n.data.length < SMAX * 1.4) b = bytes(n.data); } catch (e) {}
        resolve(b || packed(name));
      });
    });
  }
  function setCustom(name, ref) {
    var all = Object.assign({}, P.get('sound.custom', {}));
    if (ref) all[name] = ref; else delete all[name];
    P.set('sound.custom', all);
  }
  var previewing = 0;
  function preview(name) { // after a change the sound has to load first
    var mine = ++previewing;
    if (!player) return;
    load(name).then(function () { setTimeout(function () { if (mine === previewing) player.play(name); }, 60); });
  }
  function soundUI(s, o) {
    o.radios(s, 'soundpack', 'Sound set', [{ id: 'classic', label: 'Classic' }, { id: 'glass', label: 'Glass' }, { id: 'tap', label: 'Tap' }],
      function () { return P.get('sound.pack'); }, function (v) { P.set('sound.pack', v); preview('open'); });
    var d = h('details', 'byog-os-soundlist'); d.appendChild(h('summary', '', 'Choose your own sounds'));
    d.appendChild(h('p', 'byog-os-set-note', 'Any sound file in Files works (up to 5 MB). Only the first 6 seconds play.'));
    var rows = EVENTS.map(function (e) {
      var r = h('div', 'byog-os-soundrow'), l = h('label', '', e[1]), sel = h('select', 'byog-a11y-select'), b = h('button', 'byog-os-tool', 'Play');
      sel.id = 'byog-os-set-snd-' + e[0]; l.htmlFor = sel.id; b.type = 'button'; b.setAttribute('aria-label', 'Play ' + e[1]);
      sel.addEventListener('change', function () { setCustom(e[0], sel.value); preview(e[0]); });
      b.addEventListener('click', function () { preview(e[0]); });
      r.appendChild(l); r.appendChild(sel); r.appendChild(b); d.appendChild(r);
      return [e[0], sel];
    });
    uploader(o, 'byog-os-set-sndadd', 'Add a sound file', 'audio', '/Documents', SMAX, fill).forEach(function (x) { d.appendChild(x); });
    s.appendChild(d);
    function fill() {
      var list = liveFiles(/\.(mp3|wav|ogg|m4a|flac|aac)$/i, 'audio/'), custom = P.get('sound.custom', {});
      rows.forEach(function (r) {
        var sel = r[1], ref = custom[r[0]] || '';
        sel.textContent = ''; option(sel, '', 'From the sound set');
        list.forEach(function (n) { option(sel, 'file:' + n.id, n.path.split('/').pop()); });
        if (ref && !node(ref)) option(sel, ref, 'File not found');
        sel.value = ref;
      });
    }
    o.syncers.push(function () { o.fs.ready(fill); });
  }
  OS.sounds = Object.freeze({ load: load, connect: function (p) { player = p; }, settingsUI: soundUI });
  function reload() { if (player) player.reset(); }
  P.watch('sound.pack', reload);
  P.watch('sound.custom', reload);

  // ===================== Settings =====================
  function settingsUI(o) {
    var s = o.section('Icons, pointer and font');
    o.radios(s, 'iconpack', 'Icons', packs.map(function (p) { return { id: p.id, label: p.label }; }), function () { return pack().id; }, function (v) { P.set('icons.pack', v); });
    o.radios(s, 'pointer', 'Mouse pointer', [{ id: 'system', label: 'This computer\u2019s' }, { id: 'dark', label: 'Black' }, { id: 'light', label: 'White' }, { id: 'accent', label: 'Accent color' }],
      function () { return P.get('pointer.pack'); }, function (v) { P.set('pointer.pack', v); });
    s.appendChild(h('p', 'byog-os-set-note', 'A larger pointer is under Mouse and touch. The size of text and everything else is under Accessibility.'));
    o.radios(s, 'font', 'Font', Object.keys(FONTS).map(function (id) { return { id: id, label: FONTS[id][0] }; }), function () { return P.get('font.family'); }, function (v) { P.set('font.family', v); });

    var l = o.section('Lock screen'), sel = field(l, 'byog-os-set-lock', 'Picture');
    var shot = h('div', 'byog-os-lockshot'); shot.setAttribute('aria-hidden', 'true');
    sel.addEventListener('change', function () { P.set('lock.wallpaper', sel.value); });
    l.appendChild(shot);
    uploader(o, 'byog-os-set-lockadd', 'Upload a lock screen picture', 'image', '/Pictures', o.max, function (ref) { P.set('lock.wallpaper', ref); }).forEach(function (x) { l.appendChild(x); });
    o.syncers.push(function () { o.fs.ready(function () {
      var v = P.get('lock.wallpaper'), W = window.__byogWallpapers ? window.__byogWallpapers.list : [];
      sel.textContent = ''; option(sel, '', 'Same as the desktop');
      W.forEach(function (w) { option(sel, w.id, w.name); });
      liveFiles(/\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i, 'image/').forEach(function (n) { option(sel, 'file:' + n.id, n.path.split('/').pop()); });
      if (isFile(v) && !node(v)) option(sel, v, 'Picture not found');
      sel.value = v;
      var w = W.filter(function (x) { return x.id === v; })[0];
      shot.style.background = w ? 'url("' + w.thumb + '") center / cover' : isFile(v) ? lockPicture() : '';
      shot.hidden = !shot.style.background;
    }); });

    var b = o.section('Startup');
    o.radios(b, 'boot', 'Startup screen', [{ id: 'menu', label: 'Menu' }, { id: 'simple', label: 'Logo only' }, { id: 'log', label: 'Startup log' }],
      function () { return P.get('boot.style'); }, function (v) { P.set('boot.style', v); });
    o.check(b, 'byog-os-set-bootquick', 'Skip the startup screen (this device)', function () { return P.get('boot.quick'); }, function (v) { P.set('boot.quick', v); });
    b.appendChild(h('p', 'byog-os-set-note', 'The classic site stays one click away in the Start menu.'));
  }
  function dockUI(s, syncers) {
    var l = h('label', 'byog-os-set-label byog-os-stack', 'See-through Dock'), r = h('input', 'byog-os-dockglass');
    r.type = 'range'; r.min = 0; r.max = 40; r.id = 'byog-os-set-dockglass'; l.htmlFor = r.id;
    r.addEventListener('input', function () { P.set('dock.seeThrough', +r.value); });
    s.appendChild(l); s.appendChild(r);
    syncers.push(function () { r.value = P.get('dock.seeThrough', 14); r.disabled = !P.get('fx.transparency', true); });
  }

  ['icons.pack', 'pointer.pack', 'font.family', 'theme', 'theme.accent'].forEach(function (k) { P.watch(k, applyLook); });
  P.watch('lock.wallpaper', applyLock);
  applyLook();
  OS.studio = Object.freeze({
    iconPacks: function () { return packs.map(function (p) { return { id: p.id, label: p.label }; }); }, registerIconPack: registerIconPack,
    applyLock: applyLock, bootStyle: bootStyle, bootScene: bootScene, settingsUI: settingsUI, dockUI: dockUI
  });
})();
