/*
 * Uiohjo OS — Theme Engine (Milestone 7, Stream B: G1, G2, G5, and the per-app part of G9).
 *
 * Exposes window.BYOG_OS_KERNEL.themes (OS.themes):
 *   list() / current() / setPreset(id) / setAccent('#rrggbb') / setWindowColor('' | 'accent' | '#rrggbb')
 *   mode() / setMode('light' | 'dark' | 'auto') / setTransparency(on) / apply() / contrast(a, b)
 *   setApp(id, { mode, accent }) / cleanApps(o) / applyWindow(frame): one program's own theme and accent
 *
 * Light, dark and automatic belong to js/byog-theme.js, so the classic page and the desktop always agree.
 * Here every color becomes a CSS variable on <body>; css/byog-os-themes.css hands them to each surface.
 * Accent text is computed to stay readable (4.5:1) on dark and on light surfaces, whatever color is picked.
 *
 * theme.accent is its own key: an older tab would drop a new value of the `theme` enum and sync the loss.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.themes || !OS.prefs) return;
  var P = OS.prefs, HEX = /^#[0-9a-f]{6}$/i;
  var BLUE = '#0078d7'; // the default look, used while no color was ever picked

  P.define('theme.auto', { type: 'boolean', scope: 'accountSynced', default: false });
  P.define('theme.sun', { type: 'boolean', scope: 'accountSynced', default: false }); // with theme.auto: dark after sunset
  P.define('theme.accent', { type: 'string', scope: 'accountSynced', default: '', validate: function (v) { return v === '' || HEX.test(v); } });
  P.define('theme.window', { type: 'string', scope: 'accountSynced', default: '', validate: function (v) { return v === '' || v === 'accent' || HEX.test(v); } });
  P.define('theme.apps', { type: 'object', scope: 'accountSynced', default: {} }); // { app id: { mode: 'light' | 'dark', accent: '#rrggbb' } }
  P.define('fx.transparency', { type: 'boolean', scope: 'deviceLocal', default: true }); // blur costs battery, so per device

  var LIST = [
    { id: 'blue', label: 'Blue', accent: BLUE, soft: '#9fd3ff', a: '0,120,215', b: '0,60,130' },
    { id: 'pink', label: 'Pink', accent: '#ff8fb8', soft: '#ffc2d8', a: '195,55,100', b: '106,48,147' },
    { id: 'ocean', label: 'Ocean', accent: '#6cc4ff', soft: '#bfe6ff', a: '30,110,200', b: '20,60,140' },
    { id: 'mint', label: 'Mint', accent: '#5fe0b0', soft: '#bff5df', a: '20,150,110', b: '15,85,110' },
    { id: 'sunset', label: 'Sunset', accent: '#ffb25f', soft: '#ffdcb3', a: '220,105,40', b: '170,40,80' },
    { id: 'violet', label: 'Violet', accent: '#b99bff', soft: '#ddd0ff', a: '120,70,220', b: '60,40,150' },
    { id: 'graphite', label: 'Graphite', accent: '#d6d9e4', soft: '#eef0f6', a: '110,115,135', b: '55,60,78' }
  ];

  // ===================== Color math =====================
  function rgb(hex) { return [1, 3, 5].map(function (i) { return parseInt(hex.substr(i, 2), 16); }); }
  function hexOf(c) { return '#' + c.map(function (v) { return ('0' + Math.round(v).toString(16)).slice(-2); }).join(''); }
  function mix(a, b, t) { var x = rgb(a), y = rgb(b); return hexOf(x.map(function (v, i) { return v + (y[i] - v) * t; })); }
  function lum(hex) {
    var c = rgb(hex).map(function (v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function contrast(a, b) { var x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); }
  // The color itself when it reads on `surface`; otherwise the nearest shade toward `end` that does.
  function readable(color, surface, end) {
    for (var t = 0; t < 1; t += 0.05) { var c = mix(color, end, t); if (contrast(c, surface) >= 4.5) return c; }
    return end;
  }
  function textOn(color) { return contrast('#ffffff', color) >= 4.4 ? '#ffffff' : '#111111'; }

  // ===================== Accent and window colors (G2) =====================
  function preset(id) { return LIST.filter(function (t) { return t.id === id; })[0]; }
  function custom(c) { return { id: 'custom', label: 'Custom', accent: c, soft: mix(c, '#ffffff', 0.55), a: rgb(mix(c, '#000000', 0.25)).join(), b: rgb(mix(c, '#000000', 0.55)).join() }; }
  function current() {
    var own = P.get('theme.accent').toLowerCase();
    if (own === BLUE) return LIST[0];
    if (HEX.test(own)) return custom(own);
    // An unset theme is the blue default; an explicit 'pink' is pink.
    return preset(P.exportSynced().theme) || LIST[0];
  }
  function setPreset(id) {
    if (!preset(id)) return false;
    if (id === 'blue') return P.set('theme.accent', P.exportSynced().theme ? BLUE : '');
    P.set('theme', id);
    return P.set('theme.accent', '');
  }
  function setAccent(hex) { return HEX.test(hex) && P.set('theme.accent', hex.toLowerCase()); }
  function setWindowColor(v) { return P.set('theme.window', v || ''); }

  // ===================== Light, dark, automatic (G1) =====================
  function site() { return window.BYOG_THEME; }
  function mode() { return P.get('theme.auto') ? (P.get('theme.sun') ? 'sun' : 'auto') : site().isLight() ? 'light' : 'dark'; }
  function setMode(m) {
    if (m === 'auto' || m === 'sun') { P.set('theme.sun', m === 'sun'); P.set('theme.auto', true); }
    else site().set(m === 'light');
  }

  // ===================== Transparency (G5); animation speed is a11y.animationIntensity =====================
  var clearMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-transparency: reduce)') : null;
  function glass() { return P.get('fx.transparency') && !(clearMQ && clearMQ.matches); }
  function setTransparency(on) { P.set('fx.transparency', !!on); }

  var VARS = ['--os-accent', '--os-rgb', '--os-soft', '--os-line', '--os-ga', '--os-gb', '--os-accent-d', '--os-accent-l', '--os-on-accent', '--os-away', '--os-titlebar', '--os-on-titlebar'];
  function colorsOf(t, win) {
    var on = textOn(t.accent), bar = win === 'accent' ? t.accent : win;
    return [t.accent, rgb(t.accent).join(), t.soft, 'rgba(' + rgb(t.accent).join() + ',' + (t.id === 'blue' ? '.55' : '.45') + ')', t.a, t.b,
      readable(t.accent, '#30323c', '#ffffff'), readable(t.accent, '#dcdcdc', '#000000'), on, on === '#ffffff' ? '#000000' : '#ffffff', bar, bar ? textOn(bar) : ''];
  }
  function setVars(style, vals) { VARS.forEach(function (v, i) { if (vals && vals[i]) style.setProperty(v, vals[i]); else style.removeProperty(v); }); }

  // ===================== One program's own look (G9) =====================
  function cleanApps(o) {
    var out = {};
    Object.keys(o || {}).sort().slice(0, 60).forEach(function (id) {
      var v = o[id], c = {};
      if (!/^[a-z0-9-]{1,40}$/.test(id) || !v || id === 'portal' || id === 'music') return; // those two follow the site
      if (v.mode === 'light' || v.mode === 'dark') c.mode = v.mode;
      if (HEX.test(v.accent)) c.accent = v.accent.toLowerCase();
      if (c.mode || c.accent) out[id] = c;
    });
    return out;
  }
  function setApp(id, v) { var all = P.get('theme.apps'); all[id] = v; return P.set('theme.apps', cleanApps(all)); }
  function applyWindow(frame, apps) {
    var v = (apps || cleanApps(P.get('theme.apps')))[frame.getAttribute('data-app-id')] || {}, hc = P.get('a11y.highContrast');
    if (v.mode && !hc) frame.setAttribute('data-theme', v.mode); else frame.removeAttribute('data-theme');
    frame.toggleAttribute('data-accent', !!v.accent && !hc);
    setVars(frame.style, v.accent && !hc ? colorsOf(custom(v.accent), P.get('theme.window')) : null);
  }

  function apply() {
    var body = document.body;
    if (!body) return;
    var t = current(), s = body.style, hc = P.get('a11y.highContrast'), win = P.get('theme.window');
    body.classList.toggle('byog-os-w10-blue', t.id === 'blue');
    body.classList.toggle('byog-os-themed', t.id !== 'blue' && t.id !== 'pink');
    body.setAttribute('data-os-glass', glass() ? 'on' : 'off');
    // High contrast has its own fixed colors, and inline values would beat them.
    setVars(s, hc ? null : colorsOf(t, win));
    var apps = cleanApps(P.get('theme.apps'));
    Array.prototype.forEach.call(document.querySelectorAll('.byog-os-win[data-app-id]'), function (f) { applyWindow(f, apps); });
    if (win && !hc) body.setAttribute('data-os-titlebar', ''); else body.removeAttribute('data-os-titlebar');
  }

  if (clearMQ && clearMQ.addEventListener) clearMQ.addEventListener('change', apply);
  ['theme.auto', 'theme.sun'].forEach(function (k) { P.watch(k, function () { site().refresh(); }); });
  site().refresh();

  // ===================== Settings: added to the Appearance section =====================
  function settingsUI(box, sync) {
    function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
    box.appendChild(h('p', 'byog-os-set-label', 'Accent color'));
    var row = h('div', 'byog-os-swatches');
    row.setAttribute('role', 'radiogroup'); row.setAttribute('aria-label', 'Accent color');
    LIST.forEach(function (t) {
      var b = h('button', 'byog-os-swatch byog-os-swatch--lg');
      b.type = 'button'; b.setAttribute('role', 'radio'); b.setAttribute('data-theme', t.id);
      b.style.setProperty('--sw', t.accent);
      b.appendChild(h('span', '', t.label));
      b.addEventListener('click', function () { setPreset(t.id); });
      row.appendChild(b);
    });
    box.appendChild(row);
    function color(id, label, fn) {
      var l = h('label', 'byog-os-colorpick'), i = h('input');
      i.type = 'color'; i.id = id;
      l.appendChild(i); l.appendChild(h('span', '', label));
      i.addEventListener('input', function () { fn(i.value); });
      return [l, i];
    }
    var own = color('byog-os-set-accent', 'Custom color', setAccent);
    box.appendChild(own[0]);

    var lab = h('label', 'byog-os-set-label', 'Title bar of the active window'), sel = h('select', 'byog-a11y-select');
    sel.id = 'byog-os-set-titlebar'; lab.htmlFor = sel.id;
    [['', 'Same as the window'], ['accent', 'Accent color'], ['custom', 'Its own color']].forEach(function (o) { var e = h('option', '', o[1]); e.value = o[0]; sel.appendChild(e); });
    var bar = color('byog-os-set-titlecolor', 'Title bar color', setWindowColor);
    sel.addEventListener('change', function () { setWindowColor(sel.value === 'custom' ? bar[1].value : sel.value); });
    lab.classList.add('byog-os-stack'); box.appendChild(lab); box.appendChild(sel); box.appendChild(bar[0]);

    var cl = h('label', 'byog-os-check'), cb = h('input');
    cb.type = 'checkbox'; cb.id = 'byog-os-set-glass';
    cl.appendChild(cb); cl.appendChild(h('span', '', 'Transparency and blur (this device)'));
    cb.addEventListener('change', function () { setTransparency(cb.checked); });
    box.appendChild(cl);
    sync.push(function () {
      var t = current(), w = P.get('theme.window');
      Array.prototype.forEach.call(row.children, function (b) { b.setAttribute('aria-checked', String(b.getAttribute('data-theme') === t.id)); });
      own[1].value = t.accent;
      own[0].classList.toggle('is-on', t.id === 'custom');
      sel.value = HEX.test(w) ? 'custom' : w;
      bar[1].value = HEX.test(w) ? w : t.accent;
      bar[0].hidden = !HEX.test(w);
      cb.checked = P.get('fx.transparency');
    });
  }

  OS.themes = Object.freeze({
    list: function () { return LIST.slice(); }, current: current, setPreset: setPreset, setAccent: setAccent, setWindowColor: setWindowColor,
    mode: mode, setMode: setMode, setTransparency: setTransparency, apply: apply, contrast: contrast,
    setApp: setApp, cleanApps: cleanApps, applyWindow: applyWindow, settingsUI: settingsUI
  });
})();
