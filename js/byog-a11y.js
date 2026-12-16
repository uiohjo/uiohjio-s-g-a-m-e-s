/*
 * BYOG batch 16: accessibility pass (additive).
 *
 * Adds a "Skip to game player" link as the first element of the page. It is
 * hidden until it receives keyboard focus, then appears at the top left.
 * Activating it moves focus to the player: to the first toolbar button when a
 * game is open, or to the Load Game button otherwise. Keyboard and screen-reader users can jump
 * past the header controls this way.
 *
 * Checked and left as they are, because they already work: visible focus
 * outlines on buttons and inputs, tab order, labels on the Recent remove (x)
 * buttons, and reduced motion.
 *
 * Plain JS, no build step.
 */
(function () {
  'use strict';

  function init() {
    var frame = document.getElementById('game-frame');
    if (!frame || document.getElementById('byog-skip-link')) return;

    var link = document.createElement('a');
    link.id = 'byog-skip-link';
    link.className = 'byog-skip-link';
    link.href = '#game-frame';
    link.textContent = 'Skip to game player';
    document.body.insertBefore(link, document.body.firstChild);

    link.addEventListener('click', function (e) {
      e.preventDefault();
      var iframe = document.getElementById('game-iframe');
      var loadBtn = document.getElementById('load-game-btn');
      var target = null;
      // Focus the first player control rather than the game itself, so Tab
      // continues through the toolbar instead of into the game.
      var fsBtn = document.getElementById('fullscreen-game-btn');
      if (iframe && !iframe.hidden && fsBtn && fsBtn.offsetParent !== null) target = fsBtn;
      else if (iframe && !iframe.hidden) target = iframe;
      else if (loadBtn && loadBtn.offsetParent !== null) target = loadBtn;
      else target = frame;
      if (target === frame && !frame.hasAttribute('tabindex')) frame.setAttribute('tabindex', '-1');
      try { target.focus({ preventScroll: true }); } catch (x) { try { target.focus(); } catch (y) {} }
      try { frame.scrollIntoView({ block: 'start' }); } catch (x) {}
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
