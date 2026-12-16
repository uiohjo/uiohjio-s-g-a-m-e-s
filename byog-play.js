/*
 * BYOG batch 11: player comfort features (no storage involved).
 *
 * 1. Restart: a "Restart" button in the game toolbar that reloads the current
 *    game from the start. Saved progress is kept (the save support re-supplies
 *    it when the game page loads again).
 * 2. Keyboard shortcuts for the player, using Alt+Shift so they don't collide
 *    with browser or assistive-technology shortcuts:
 *      Alt+Shift+F  fullscreen / exit fullscreen
 *      Alt+Shift+R  restart the game
 *      Alt+Shift+O  load another game
 *      Alt+Shift+C  close the game
 *    Keys pressed while the game itself has focus go to the game, not here.
 *    Ignored while Music Mode is open. Buttons show their shortcut in the tooltip.
 * 3. Mobile / installed-app: "Open Folder" is hidden on touch-only devices,
 *    where folder picking usually isn't available, and the site gets a
 *    web app manifest so it can be added to a phone's home screen.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  function visible(elm) { return !!elm && !elm.hidden && elm.offsetParent !== null; }

  function init() {
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    var actions = toolbar && toolbar.querySelector('.game-toolbar-actions');
    if (!iframe || !toolbar || !actions) return;

    /* ---------- Restart ---------- */
    var restart = document.createElement('button');
    restart.id = 'restart-game-btn';
    restart.className = 'load-game-btn load-game-btn--compact';
    restart.type = 'button';
    restart.textContent = 'Restart';
    restart.title = 'Restart this game from the beginning (saved progress is kept)';
    var fsBtn = document.getElementById('fullscreen-game-btn');
    actions.insertBefore(restart, fsBtn ? fsBtn.nextSibling : actions.firstChild);

    function gameOpen() { return !iframe.hidden && !toolbar.hidden; }
    function restartGame() {
      if (!gameOpen()) return;
      var src = iframe.getAttribute('src');
      if (!src) return;
      iframe.setAttribute('src', src);
      try { iframe.focus(); } catch (e) {}
    }
    restart.addEventListener('click', restartGame);

    /* ---------- Shortcuts ---------- */
    var shortcuts = {
      KeyF: function () { var b = document.getElementById('fullscreen-game-btn'); if (visible(b) && gameOpen()) b.click(); },
      KeyR: restartGame,
      KeyO: function () { var b = document.getElementById('replace-game-btn'); if (gameOpen() && b) b.click(); },
      KeyC: function () { var b = document.getElementById('close-game-btn'); if (gameOpen() && b) b.click(); }
    };
    var musicOpen = function () {
      var m = document.getElementById('music-overlay');
      return !!m && m.style.display !== 'none' && m.getAttribute('aria-hidden') !== 'true';
    };
    document.addEventListener('keydown', function (e) {
      if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
      var fn = shortcuts[e.code];
      if (!fn || !gameOpen() || musicOpen()) return;
      e.preventDefault();
      fn();
    });
    var tip = function (id, text) { var b = document.getElementById(id); if (b) b.title = (b.title ? b.title + ' ' : '') + '(' + text + ')'; };
    tip('fullscreen-game-btn', 'Alt+Shift+F');
    tip('restart-game-btn', 'Alt+Shift+R');
    tip('replace-game-btn', 'Alt+Shift+O');
    tip('close-game-btn', 'Alt+Shift+C');

    /* ---------- Mobile ---------- */
    try {
      var touchOnly = window.matchMedia && window.matchMedia('(hover: none) and (pointer: coarse)').matches;
      var folderBtn = document.getElementById('byog-open-folder-btn');
      if (touchOnly && folderBtn) folderBtn.hidden = true;
    } catch (e) {}
    if (!document.querySelector('link[rel="manifest"]')) {
      var link = document.createElement('link');
      link.rel = 'manifest';
      link.href = 'byog.webmanifest';
      document.head.appendChild(link);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
