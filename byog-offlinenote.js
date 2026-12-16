/*
 * BYOG batch 26: small note while the browser is offline.
 *
 * While the browser reports being offline (navigator.onLine === false), a small
 * note appears in the normal page flow, just below the header. It does not
 * float over anything, so it never covers the game or the toolbar. It goes away
 * when the connection comes back.
 *
 * Wording depends on whether the offline copy saved by the service worker is
 * actually available:
 *   - this page is controlled by the service worker and the saved copy of the
 *     page exists: "You're offline. This page is running from its saved offline copy."
 *   - otherwise: "You're offline. Some features may not work until you reconnect."
 *
 * Nothing is stored. Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var CACHE = 'byog-offline-v1';
  var note = null;
  var text = null;
  var checkId = 0;

  function build() {
    if (note) return;
    note = document.createElement('div');
    note.id = 'byog-offline-note';
    note.className = 'byog-offline-note';
    note.setAttribute('role', 'status');
    note.setAttribute('aria-live', 'polite');
    note.hidden = true;
    text = document.createElement('span');
    note.appendChild(text);
    var header = document.querySelector('header[role="banner"]');
    if (header && header.parentNode) header.parentNode.insertBefore(note, header.nextSibling);
    else document.body.insertBefore(note, document.body.firstChild);
  }

  function savedCopyAvailable() {
    try {
      if (!('serviceWorker' in navigator) || !navigator.serviceWorker.controller || !window.caches) {
        return Promise.resolve(false);
      }
      return caches.has(CACHE).then(function (has) {
        if (!has) return false;
        return caches.open(CACHE).then(function (cache) {
          var scope = new URL('./', location.href).href;
          return cache.match(scope).then(function (hit) {
            if (hit) return true;
            return cache.match(new URL('index.html', scope).href).then(function (h) { return !!h; });
          });
        });
      }).catch(function () { return false; });
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function update() {
    build();
    var id = ++checkId;
    if (navigator.onLine !== false) {
      note.hidden = true;
      return;
    }
    savedCopyAvailable().then(function (saved) {
      if (id !== checkId) return; // state changed meanwhile
      if (navigator.onLine !== false) { note.hidden = true; return; }
      text.textContent = saved
        ? "You're offline. This page is running from its saved offline copy."
        : "You're offline. Some features may not work until you reconnect.";
      note.hidden = false;
    });
  }

  function init() {
    build();
    window.addEventListener('offline', update);
    window.addEventListener('online', update);
    if ('serviceWorker' in navigator) {
      try { navigator.serviceWorker.addEventListener('controllerchange', update); } catch (e) {}
    }
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
