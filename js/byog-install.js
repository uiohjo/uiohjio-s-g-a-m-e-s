/*
 * BYOG batch 21: "Install app" button.
 *
 * Chrome, Edge and Android browsers fire a "beforeinstallprompt" event when the
 * site can be installed as an app. This file holds on to that event and shows
 * a small "Install app" button in the Play card header, next to "How to use".
 * Clicking it opens the browser's own install prompt.
 *
 * The button stays hidden:
 *   - on browsers that never fire the event (for example iPhone Safari),
 *   - when the site is already running as an installed app,
 *   - after the app has been installed.
 * It is not placed in the game toolbar, so it adds no toolbar row.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var deferredPrompt = null;
  var installed = false;
  var btn = null;

  function runningInstalled() {
    try {
      if (window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches ||
          window.matchMedia('(display-mode: fullscreen)').matches ||
          window.matchMedia('(display-mode: minimal-ui)').matches)) return true;
    } catch (e) {}
    return navigator.standalone === true; // iOS home-screen app
  }

  function sync() {
    if (!btn) return;
    btn.hidden = !(deferredPrompt && !installed && !runningInstalled());
  }

  function ensureButton() {
    if (btn) return btn;
    var header = document.querySelector('.card__header');
    if (!header) return null;
    btn = document.createElement('button');
    btn.id = 'byog-install-btn';
    btn.className = 'byog-guide-btn byog-install-btn';
    btn.type = 'button';
    btn.textContent = 'Install app';
    btn.title = 'Install this site as an app';
    btn.hidden = true;
    var guide = document.getElementById('byog-guide-btn');
    if (guide && guide.parentNode === header) header.insertBefore(btn, guide);
    else header.appendChild(btn);
    btn.addEventListener('click', function () {
      var p = deferredPrompt;
      if (!p) return;
      deferredPrompt = null; // a prompt event can only be used once
      sync();
      try {
        p.prompt();
        if (p.userChoice && p.userChoice.then) {
          p.userChoice.then(function (choice) {
            if (choice && choice.outcome === 'accepted') installed = true;
            sync();
          }, function () {});
        }
      } catch (e) {}
    });
    return btn;
  }

  window.addEventListener('beforeinstallprompt', function (event) {
    event.preventDefault(); // don't show the browser's own mini-infobar; use our button
    deferredPrompt = event;
    if (document.readyState === 'loading') return; // button is created on DOMContentLoaded
    ensureButton();
    sync();
  });

  window.addEventListener('appinstalled', function () {
    installed = true;
    deferredPrompt = null;
    sync();
  });

  function init() {
    ensureButton();
    sync();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
