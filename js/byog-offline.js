/*
 * BYOG batch 19: registers the offline service worker (see sw.js).
 * Does nothing in browsers without service worker support or on insecure pages.
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';
  if (!('serviceWorker' in navigator)) return;
  function register() {
    try {
      navigator.serviceWorker.register('sw.js').catch(function () { /* offline support is optional */ });
    } catch (e) { /* ignore */ }
  }
  if (document.readyState === 'complete') register();
  else window.addEventListener('load', register, { once: true });
})();
