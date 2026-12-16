/*
 * BYOG batch 23: optional warning before leaving or reloading while a game is open.
 *
 * Adds a small checkbox, "Warn before leaving or reloading while a game is open",
 * under the storage line below the player. It is OFF by default.
 * When it is on and a game is open, closing, reloading or navigating away from
 * the page makes the browser show its own "Leave site?" confirmation.
 * Browsers only show it after the visitor has interacted with the page.
 *
 * The choice is remembered in localStorage under "byog-leave-warn"
 * (site storage, which sandboxed games cannot reach).
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var KEY = 'byog-leave-warn';

  function readPref() {
    try { return localStorage.getItem(KEY) === 'on'; } catch (e) { return false; }
  }
  function savePref(on) {
    try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) {}
  }

  function gameOpen() {
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    return !!(iframe && toolbar && !iframe.hidden && !toolbar.hidden);
  }

  var enabled = readPref();

  window.addEventListener('beforeunload', function (event) {
    if (!enabled || !gameOpen()) return;
    event.preventDefault();
    event.returnValue = ''; // required by some browsers to show the confirmation
    return '';
  });

  function init() {
    if (document.getElementById('byog-leavewarn')) return;
    var anchor = document.getElementById('byog-storage') || document.getElementById('game-frame');
    if (!anchor || !anchor.parentNode) return;

    var label = document.createElement('label');
    label.id = 'byog-leavewarn';
    label.className = 'byog-leavewarn';

    var box = document.createElement('input');
    box.type = 'checkbox';
    box.id = 'byog-leavewarn-toggle';
    box.checked = enabled;

    var text = document.createElement('span');
    text.textContent = 'Warn before leaving or reloading while a game is open';

    label.appendChild(box);
    label.appendChild(text);
    anchor.parentNode.insertBefore(label, anchor.nextSibling);

    box.addEventListener('change', function () {
      enabled = box.checked;
      savePref(enabled);
    });

    window.addEventListener('storage', function (e) {
      if (e.key !== KEY) return;
      enabled = e.newValue === 'on';
      box.checked = enabled;
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
