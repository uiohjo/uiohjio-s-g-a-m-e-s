/*
 * BYOG batch 15: visible loading feedback.
 *
 * A large .zip or folder can take a few seconds to unpack, and until now the
 * page showed nothing while it worked. This adds a small "Loading <name>…"
 * status line under the player, with a spinner and elapsed seconds.
 *
 *  - It appears only if loading takes longer than 400 ms, so small files do not
 *    flash it.
 *  - It goes away when the game shows, when an error is shown, when the game is
 *    closed, or after 60 s.
 *  - The status has role="status", so screen readers announce it.
 *
 * It only observes the existing file input, iframe, filename and error
 * elements. No existing code is changed.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var DELAY = 400;
  var MAX = 60000;

  function sizeText(n) {
    if (!(n >= 0)) return '';
    if (n < 1024) return n + ' B';
    if (n < 1024 * 1024) return Math.round(n / 1024) + ' KB';
    return (n / (1024 * 1024)).toFixed(1) + ' MB';
  }

  function init() {
    var input = document.getElementById('game-file-input');
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    var error = document.getElementById('game-load-error');
    var frame = document.getElementById('game-frame');
    if (!input || !iframe || !filename || !error || !frame) return;

    var box = document.createElement('div');
    box.id = 'byog-loading';
    box.className = 'byog-loading';
    box.setAttribute('role', 'status');
    box.setAttribute('aria-live', 'polite');
    box.hidden = true;
    var spin = document.createElement('span');
    spin.className = 'byog-loading-spinner';
    spin.setAttribute('aria-hidden', 'true');
    var text = document.createElement('span');
    text.className = 'byog-loading-text';
    box.appendChild(spin);
    box.appendChild(text);
    error.insertAdjacentElement('afterend', box);

    var seq = 0;
    var timer = 0, ticker = 0;

    function hide() {
      clearTimeout(timer); clearInterval(ticker);
      timer = ticker = 0;
      box.hidden = true;
    }

    function watch(file) {
      var my = ++seq;
      hide();
      var name = file.name || 'game folder';
      var size = sizeText(file.size);
      var started = Date.now();
      var wasShown = !iframe.hidden;
      var prevSrc = iframe.getAttribute('src');
      var prevName = filename.textContent;

      function finished() {
        if (!error.hidden) return true;
        if (iframe.hidden) return false;
        // loaded if the frame got a new document or shows this file's name
        if (!wasShown) return true;
        if (iframe.getAttribute('src') !== prevSrc) return true;
        if (filename.textContent === name && prevName !== name) return true;
        return false;
      }

      timer = setTimeout(function () {
        if (my !== seq) return;
        if (finished()) return;
        box.hidden = false;
        var tick = function () {
          if (my !== seq) return;
          var s = Math.round((Date.now() - started) / 1000);
          if (finished() || Date.now() - started > MAX) { hide(); return; }
          text.textContent = 'Loading ' + name + (size ? ' (' + size + ')' : '') + '\u2026 ' + s + 's';
        };
        tick();
        ticker = setInterval(tick, 500);
      }, DELAY);
    }

    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) { seq++; hide(); return; } // empty change = cancelled load (Close Game)
      watch(file);
    }, true);

    var closeBtn = document.getElementById('close-game-btn');
    if (closeBtn) closeBtn.addEventListener('click', function () { seq++; hide(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
