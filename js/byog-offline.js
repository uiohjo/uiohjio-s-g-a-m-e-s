/*
 * BYOG batch 19: registers the offline service worker (see sw.js).
 * Does nothing in browsers without service worker support or on insecure pages.
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  // index.html asks for every file with ?v=<version>, so that no cache on the way (Cloudflare keeps files for hours) mixes two releases.
  var tag = ((document.currentScript || {}).src || '').split('?')[1];
  function register() {
    try {
      navigator.serviceWorker.register('sw.js' + (tag ? '?' + tag : '')).catch(function () { /* offline support is optional */ });
    } catch (e) { /* ignore */ }
  }
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
})();
