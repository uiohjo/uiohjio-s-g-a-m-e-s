/* Preloaded wallpaper picker: 20 built-in backgrounds (img/wallpapers/), shown in Settings under Wallpaper.
   Additive: uses its own preference (desktop.wallpaperPreset) and body class, so the existing wallpaper options keep working.
   A preloaded picture only shows while the existing wallpaper setting is the default ("Glow"); picking
   Plain/Dots/Stripes/Photo, or uploading a picture, hides it. Clicking a thumbnail switches back to the default. */
(function () {
  'use strict';
  var KEY = 'byog-preload-wall', CLS = 'byog-preload-on';
  var MIHOYO = 'Honkai: Star Rail — © All rights reserved by miHoYo / HoYoverse';
  var OWNER = 'Photo by uiohjio';
  var WP_THUMBS = [null, 'img/wallpapers/wp01-thumb.jpg', 'img/wallpapers/wp02-thumb.jpg', 'img/wallpapers/wp03-thumb.jpg', 'img/wallpapers/wp04-thumb.jpg', 'img/wallpapers/wp05-thumb.jpg', 'img/wallpapers/wp06-thumb.jpg', 'img/wallpapers/wp07-thumb.jpg', 'img/wallpapers/wp08-thumb.jpg', 'img/wallpapers/wp09-thumb.jpg', 'img/wallpapers/wp10-thumb.jpg', 'img/wallpapers/wp11-thumb.jpg', 'img/wallpapers/wp12-thumb.jpg', 'img/wallpapers/wp13-thumb.jpg', 'img/wallpapers/wp14-thumb.jpg', 'img/wallpapers/wp15-thumb.jpg', 'img/wallpapers/wp16-thumb.jpg', 'img/wallpapers/wp17-thumb.jpg', 'img/wallpapers/wp18-thumb.jpg', 'img/wallpapers/wp19-thumb.jpg', 'img/wallpapers/field-thumb.jpg']; // literal paths so the offline build can embed them
  var LIST = [];
  for (var i = 1; i <= 19; i++) {
    var n = (i < 10 ? '0' : '') + i;
    LIST.push({ id: 'wp' + n, num: i, name: 'Wallpaper ' + i, thumb: WP_THUMBS[i],
      credit: i <= 11 ? MIHOYO : i === 12 ? "Art by Myles O'Malley (@myles_omalley on Instagram)" : i === 17 ? 'Christina Koch aboard Orion, Artemis II (Apr 2, 2026) — Credit: NASA' : OWNER });
  }
  LIST.push({ id: 'field', num: 20, name: 'Field (default)', thumb: WP_THUMBS[20], credit: OWNER + ' (default)' });

  // The choice is an account-synced preference. KEY is where it lived before; it is moved over once, then removed.
  var PREF = 'desktop.wallpaperPreset';
  var OS = window.BYOG_OS_KERNEL, prefs = OS && OS.prefs || null;
  function readKey() { try { return localStorage.getItem(KEY) || ''; } catch (e) { return ''; } }
  function migrate() {
    var old = readKey();
    if (!prefs || !old) return;
    if (find(old) && prefs.exportSynced()[PREF] === undefined) prefs.set(PREF, old);
    try { localStorage.removeItem(KEY); } catch (e) {}
  }
  function saved() { var id = prefs ? prefs.get(PREF, '') : readKey(); return id === 'field' ? '' : id; }
  function save(id) {
    if (prefs) { prefs.set(PREF, id || 'field'); return; }
    try { if (id && id !== 'field') localStorage.setItem(KEY, id); else localStorage.removeItem(KEY); } catch (e) {}
  }
  function find(id) { for (var j = 0; j < LIST.length; j++) if (LIST[j].id === id) return LIST[j]; return null; }
  // Is the picture itself showing (not Plain/Dots/Stripes/Photo, and not a solid, gradient or slideshow layer)?
  function baseWall() {
    if (prefs) return prefs.get('wall', 'glow') === 'glow' && prefs.get('desktop.wallpaperMode', 'preset') === 'preset';
    try { var s = JSON.parse(localStorage.getItem('byog-os-settings') || '{}'); return !s.wall || s.wall === 'glow'; } catch (e) { return true; }
  }
  // Only touch the DOM when something actually changes, so our own writes never
  // re-trigger the observers below (an unconditional write would loop forever).
  function toggle(el, cls, on) { on = !!on; if (el.classList.contains(cls) !== on) el.classList.toggle(cls, on); }
  function attr(el, name, val) { if (el.getAttribute(name) !== val) el.setAttribute(name, val); }
  function text(el, val) { if (el.textContent !== val) el.textContent = val; }
  function apply() {
    var b = document.body, id = saved(), w = find(id);
    for (var j = 0; j < LIST.length; j++) toggle(b, 'byog-preload-' + LIST[j].id, !!w && w.id === LIST[j].id && w.id !== 'field');
    toggle(b, CLS, !!w && w.id !== 'field' && baseWall());
    refresh();
  }
  function choose(id) {
    save(id);
    if (id && prefs) {
      prefs.set('wall', 'glow');
      prefs.set('desktop.wallpaperMode', 'preset'); // drop any solid, gradient or slideshow layer
    } else if (id) {
      var glow = document.getElementById('byog-os-set-wall-glow');
      if (glow && !glow.checked) { glow.checked = true; glow.dispatchEvent(new Event('change', { bubbles: true })); }
    }
    apply();
  }

  var grids = [];
  function refresh() {
    var cur = saved() || 'field', active = baseWall();
    grids = grids.filter(function (g) { return g.isConnected; });
    grids.forEach(function (g) {
      Array.prototype.forEach.call(g.querySelectorAll('.byog-wp-pick'), function (btn) {
        var on = active && btn.getAttribute('data-wp') === cur;
        attr(btn, 'aria-checked', String(on));
        toggle(btn, 'is-on', on);
      });
      var w = active ? find(cur) : null;
      text(g._credit, w ? w.num + '. ' + w.name + ' \u2014 ' + w.credit : 'Using one of the wallpaper options above.');
    });
  }

  function build(group) {
    if (group.parentNode.querySelector('.byog-wp-picker')) return;
    var wrap = document.createElement('div'); wrap.className = 'byog-wp-picker';
    var lab = document.createElement('p'); lab.className = 'byog-os-set-label'; lab.textContent = 'Preloaded backgrounds (20)';
    var grid = document.createElement('div'); grid.className = 'byog-wp-grid';
    grid.setAttribute('role', 'radiogroup'); grid.setAttribute('aria-label', 'Preloaded backgrounds');
    LIST.forEach(function (w) {
      var btn = document.createElement('button'); btn.type = 'button';
      btn.className = 'byog-wp-pick'; btn.setAttribute('role', 'radio'); btn.setAttribute('data-wp', w.id);
      btn.title = w.num + '. ' + w.name + ' \u2014 ' + w.credit;
      btn.setAttribute('aria-label', btn.title);
      var im = document.createElement('img'); im.src = w.thumb; im.alt = ''; im.loading = 'lazy'; im.decoding = 'async';
      var cap = document.createElement('span'); cap.className = 'byog-wp-cap'; cap.textContent = w.num + '. ' + w.credit.replace('Photo by ', '').replace('Art by ', '');
      btn.appendChild(im); btn.appendChild(cap);
      btn.addEventListener('click', function () { choose(w.id); });
      grid.appendChild(btn);
    });
    var credit = document.createElement('p'); credit.className = 'byog-wp-credit'; credit.setAttribute('aria-live', 'polite');
    grid._credit = credit;
    wrap.appendChild(lab); wrap.appendChild(grid); wrap.appendChild(credit);
    group.parentNode.insertBefore(wrap, group.nextSibling);
    grids.push(grid);
    refresh();
  }
  function scan() {
    var inp = document.getElementById('byog-os-set-wall-glow');
    if (inp) { var g = inp.closest('.byog-os-radios'); if (g) build(g); }
  }

  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t && t.name === 'wall') {
      // The user picking "Glow" again goes back to the default field photo. (Thumbnail clicks switch to Glow with a synthetic event.)
      if (t.value === 'glow' && e.isTrusted) save('field');
      setTimeout(apply, 0);
    }
  }, true);
  document.addEventListener('click', function (e) {
    var t = e.target && e.target.closest && e.target.closest('#byog-os-set-wallupload, .byog-os-menu button, .byog-os-menu [role="menuitem"]');
    if (t) setTimeout(apply, 50);
  }, true);

  function start() {
    migrate();
    apply(); scan();
    if (prefs) [PREF, 'wall', 'desktop.wallpaperMode'].forEach(function (k) { prefs.watch(k, apply); });
    // Settings builds its Wallpaper section when the app opens; look for it (cheap id lookup) when the DOM changes.
    var queued = false;
    new MutationObserver(function () {
      if (queued) return;
      queued = true;
      setTimeout(function () { queued = false; scan(); }, 0);
    }).observe(document.body, { childList: true, subtree: true });
    new MutationObserver(apply).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    window.addEventListener('storage', function (e) { if (!e.key || e.key === KEY || e.key === 'byog-os-settings') apply(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
  window.__byogWallpapers = { list: LIST, choose: choose };
})();
