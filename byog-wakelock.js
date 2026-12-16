/*
 * BYOG batch 20: keep the screen awake while a game is open.
 *
 * Phones and laptops dim and lock the screen after a short idle time. Games
 * played with a gamepad, touch controls or slow turns often leave the screen
 * untouched long enough for that to happen mid-game.
 *
 * When the browser supports the Screen Wake Lock API, a "Keep Awake" toggle is
 * added to the game toolbar. It is on by default. While it is on and a game is
 * open, the page holds a screen wake lock. The lock is released when the game
 * is closed or the toggle is turned off. Browsers drop the lock when the tab
 * is hidden, so it is requested again when the tab becomes visible.
 * The choice is remembered in localStorage (site storage, which sandboxed
 * games cannot reach). Browsers without the API get no button and no change.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var PREF_KEY = 'byog-keep-awake';

  function init() {
    if (!navigator.wakeLock || typeof navigator.wakeLock.request !== 'function') return;
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    var actions = toolbar && toolbar.querySelector('.game-toolbar-actions');
    if (!iframe || !toolbar || !actions) return;

    var enabled = true;
    try { enabled = localStorage.getItem(PREF_KEY) !== 'off'; } catch (e) {}

    var lock = null;
    var pending = false;

    var btn = document.createElement('button');
    btn.id = 'keep-awake-btn';
    btn.className = 'load-game-btn load-game-btn--compact';
    btn.type = 'button';
    actions.appendChild(btn);

    function gameOpen() { return !iframe.hidden && !toolbar.hidden; }

    function sync() {
      var held = !!lock;
      btn.textContent = enabled ? 'Keep Awake: On' : 'Keep Awake: Off';
      btn.setAttribute('aria-pressed', String(enabled));
      btn.title = enabled
        ? (held ? 'The screen stays on while this game is open. Click to allow normal screen timeout.'
                : 'Keep the screen on while a game is open. Click to allow normal screen timeout.')
        : 'The screen may turn off as usual. Click to keep it on while a game is open.';
    }

    function release() {
      if (!lock) return;
      var l = lock;
      lock = null;
      try { l.release().catch(function () {}); } catch (e) {}
      sync();
    }

    function update() {
      var want = enabled && gameOpen() && document.visibilityState === 'visible';
      if (!want) { release(); return; }
      if (lock || pending) return;
      pending = true;
      navigator.wakeLock.request('screen').then(function (sentinel) {
        pending = false;
        // State may have changed while the request was pending.
        if (!(enabled && gameOpen() && document.visibilityState === 'visible')) {
          try { sentinel.release().catch(function () {}); } catch (e) {}
          return;
        }
        lock = sentinel;
        sentinel.addEventListener('release', function () {
          if (lock === sentinel) { lock = null; sync(); }
        });
        sync();
      }, function () {
        pending = false; // e.g. battery saver or permission policy; try again later
      });
    }

    btn.addEventListener('click', function () {
      enabled = !enabled;
      try { localStorage.setItem(PREF_KEY, enabled ? 'on' : 'off'); } catch (e) {}
      sync();
      update();
    });

    new MutationObserver(update).observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(update).observe(toolbar, { attributes: true, attributeFilter: ['hidden'] });
    document.addEventListener('visibilitychange', update);

    sync();
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
