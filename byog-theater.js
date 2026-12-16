/*
 * BYOG batch 12: "Fit to screen" (theater) mode.
 *
 * Adds a "Fit Screen" button to the game toolbar. It expands the player to fill
 * the whole window and hides the page around it (header, Recent, storage line),
 * giving the game more room on phones and small screens. It does not use the
 * Fullscreen API, so it also works on iPhone Safari.
 *
 * Exit: the "Exit Fit" button in the toolbar (which stays visible), the
 * Escape key, or closing the game. Alt+Shift+T toggles it (same modifier
 * pattern as the batch 11 shortcuts). The page scroll position is restored on exit.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  function init() {
    var frame = document.getElementById('game-frame');
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    var actions = toolbar && toolbar.querySelector('.game-toolbar-actions');
    if (!frame || !iframe || !toolbar || !actions) return;

    var btn = document.createElement('button');
    btn.id = 'fit-screen-btn';
    btn.className = 'load-game-btn load-game-btn--compact';
    btn.type = 'button';
    btn.setAttribute('aria-pressed', 'false');
    var fsBtn = document.getElementById('fullscreen-game-btn');
    actions.insertBefore(btn, fsBtn ? fsBtn.nextSibling : actions.firstChild);

    var active = false;
    var scrollY = 0;

    function gameOpen() { return !iframe.hidden && !toolbar.hidden; }
    function sync() {
      btn.textContent = active ? 'Exit Fit' : 'Fit Screen';
      btn.title = (active ? 'Leave fit-to-screen mode' : 'Expand the game to fill the screen') + ' (Alt+Shift+T)';
      btn.setAttribute('aria-pressed', String(active));
    }
    function enter() {
      if (active || !gameOpen()) return;
      scrollY = window.scrollY || window.pageYOffset || 0;
      active = true;
      document.documentElement.classList.add('byog-theater');
      document.body.classList.add('byog-theater');
      sync();
      try { iframe.focus(); } catch (e) {}
    }
    function exit() {
      if (!active) return;
      active = false;
      document.documentElement.classList.remove('byog-theater');
      document.body.classList.remove('byog-theater');
      sync();
      try { window.scrollTo(0, scrollY); } catch (e) {}
    }
    btn.addEventListener('click', function () { if (active) exit(); else enter(); });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && active) { exit(); return; }
      if (e.altKey && e.shiftKey && !e.ctrlKey && !e.metaKey && e.code === 'KeyT' && gameOpen()) {
        e.preventDefault();
        if (active) exit(); else enter();
      }
    });

    // Leaving the game (Close Game) also leaves theater mode.
    if (window.MutationObserver) {
      new MutationObserver(function () { if (active && !gameOpen()) exit(); })
        .observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    }
    var closeBtn = document.getElementById('close-game-btn');
    if (closeBtn) closeBtn.addEventListener('click', exit);

    sync();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
