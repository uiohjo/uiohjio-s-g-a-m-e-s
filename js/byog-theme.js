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

  var light = readPref();
  root.classList.toggle('byog-light', light);

  function init() {
    var header = document.querySelector('.card__header');
    if (!header || document.getElementById('byog-theme-btn')) return;

    var btn = document.createElement('button');
    btn.id = 'byog-theme-btn';
    btn.className = 'byog-guide-btn byog-theme-btn';
    btn.type = 'button';
    header.appendChild(btn);

    function sync() {
      light = root.classList.contains('byog-light');
      btn.textContent = light ? 'Dark theme' : 'Light theme';
      btn.setAttribute('aria-pressed', String(light));
      btn.title = light ? 'Switch back to the dark theme' : 'Switch to a light theme';
    }

    btn.addEventListener('click', function () {
      var next = !root.classList.contains('byog-light');
      root.classList.toggle('byog-light', next);
      savePref(next);
      sync();
    });

    // Keep tabs in sync if the theme is changed in another tab.
    window.addEventListener('storage', function (e) {
      if (e.key !== KEY) return;
      root.classList.toggle('byog-light', e.newValue === 'light');
      sync();
    });

    sync();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
