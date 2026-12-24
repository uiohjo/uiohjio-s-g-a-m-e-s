/*
 * BYOG batch 22: light theme option.
 *
 * The default look stays the current dark theme. A small "Light theme" toggle
 * in the Play card header (next to "How to use") switches to a light theme by
 * adding the class "byog-light" to <html>. All light colors are added CSS rules
 * scoped under html.byog-light (end of style.css).
 *
 * The choice is remembered in localStorage under "byog-theme" (site storage,
 * which sandboxed games cannot reach). The class is applied as soon as this
 * script runs, before the page is shown, so there is no flash of the wrong theme.
 *
 * Automatic mode (chosen in the desktop's Settings, pref "theme.auto") follows the device's own light or dark
 * setting on this page and on the desktop. It never changes "byog-theme", which keeps the last choice made by
 * hand: account sync sends that value, and two devices must not keep flipping each other.
 *
 * With "theme.sun" on as well, automatic mode is dark from sunset to sunrise instead of following the device.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var KEY = 'byog-theme';
  var root = document.documentElement;

  function readPref() {
    try { return localStorage.getItem(KEY) === 'light'; } catch (e) { return false; }
  }
  function savePref(light) {
    try { localStorage.setItem(KEY, light ? 'light' : 'dark'); } catch (e) {}
  }

  var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
  var paintBtn = null;
  // Read from storage because this runs before the desktop's scripts, to avoid a flash of the wrong theme.
  function isAuto() {
    try { return (JSON.parse(localStorage.getItem('byog-os-prefs:synced') || '{}') || {})['theme.auto'] === true; } catch (e) { return false; }
  }
  // "Dark after sunset" (pref "theme.sun"): the times come from js/byog-os-world.js. Null when they are not known.
  function byTheSun() {
    try {
      if ((JSON.parse(localStorage.getItem('byog-os-prefs:synced') || '{}') || {})['theme.sun'] !== true) return null;
      var days = JSON.parse(localStorage.getItem('byog-os-sun') || '[]'), t = Date.now(), last = days[days.length - 1];
      if (!last || !(last[0] > 0) || !(last[1] > last[0]) || t < days[0][0] - 864e5) return null;
      while (t > last[1]) t -= 864e5; // older than a week: yesterday's times are close enough
      return days.some(function (d) { return t >= d[0] && t < d[1]; });
    } catch (e) { return null; }
  }
  function isLight() { return root.classList.contains('byog-light'); }
  function refresh() {
    var sun = isAuto() ? byTheSun() : null, next = sun !== null ? sun : isAuto() && mq ? mq.matches : readPref(), was = isLight();
    root.classList.toggle('byog-light', next);
    if (paintBtn) paintBtn();
    if (next !== was) window.dispatchEvent(new CustomEvent('byog:theme'));
  }
  // A choice made by hand ends automatic mode.
  function set(light) {
    savePref(light);
    var OS = window.BYOG_OS_KERNEL;
    if (isAuto() && OS && OS.prefs) OS.prefs.set('theme.auto', false);
    var was = isLight();
    root.classList.toggle('byog-light', light); // even when storage is off
    if (paintBtn) paintBtn();
    if (light !== was) window.dispatchEvent(new CustomEvent('byog:theme'));
  }
  refresh();
  if (mq && mq.addEventListener) mq.addEventListener('change', refresh);
  window.BYOG_THEME = {
    isLight: isLight, set: set, refresh: refresh,
    // The account's last choice by hand: remembered, but automatic mode stays on.
    setSynced: function (light) { savePref(light); refresh(); }
  };

  function init() {
    var header = document.querySelector('.card__header');
    if (!header || document.getElementById('byog-theme-btn')) return;

    var btn = document.createElement('button');
    btn.id = 'byog-theme-btn';
    btn.className = 'byog-guide-btn byog-theme-btn';
    btn.type = 'button';
    header.appendChild(btn);

    function sync() {
      var light = isLight();
      btn.textContent = light ? 'Dark theme' : 'Light theme';
      btn.setAttribute('aria-pressed', String(light));
      btn.title = light ? 'Switch back to the dark theme' : 'Switch to a light theme';
    }

    btn.addEventListener('click', function () { set(!isLight()); });

    // Keep tabs in sync if the theme is changed in another tab.
    window.addEventListener('storage', function (e) { if (e.key === KEY) refresh(); });

    paintBtn = sync;
    sync();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
