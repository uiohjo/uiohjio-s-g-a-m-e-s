/*
 * BYOG batch 24: pause the site's decorative background animation while a game is open.
 *
 * The page background slowly shifts (gradientAnimation on <body>, 16s loop) all
 * the time, even while someone is playing and the background is mostly covered
 * by the game.
 *
 * While a game is open, the class "byog-game-open" is set on <html>. An added
 * CSS rule (end of style.css) then sets animation-play-state: paused on <body>.
 * Pausing keeps the background exactly where it is, so nothing jumps; when the
 * game is closed the class is removed and the animation continues from the
 * same spot.
 *
 * Only the <body> background animation is affected. Spotify, the music
 * controls, the loading spinner and the title effects are left alone.
 * Nothing is stored.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  function init() {
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    if (!iframe || !toolbar) return;
    var root = document.documentElement;

    function update() {
      var open = !iframe.hidden && !toolbar.hidden;
      root.classList.toggle('byog-game-open', open);
    }

    new MutationObserver(update).observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(update).observe(toolbar, { attributes: true, attributeFilter: ['hidden'] });
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
