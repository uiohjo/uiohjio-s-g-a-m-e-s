/*
 * BYOG batch 1: drag-and-drop loading + fullscreen button.
 *
 * Additive only: this file never changes the existing loader. Dropped files are
 * handed to the existing hidden file input (#game-file-input) and a "change"
 * event is fired, so dropped games go through exactly the same code path as
 * picked ones (validation, .html check, Ruffle prep, save support).
 * Plain JS, no build step.
 */
(function () {
  'use strict';

  function init() {
    var frame = document.getElementById('game-frame');
    var input = document.getElementById('game-file-input');
    var iframe = document.getElementById('game-iframe');
    if (!frame || !input) return;

    /* ---------------- Drag and drop ---------------- */
    var overlay = document.createElement('div');
    overlay.className = 'byog-drop-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.innerHTML = '<span>Drop your .html game to play</span>';
    frame.appendChild(overlay);

    function hasFiles(e) {
      var t = e.dataTransfer && e.dataTransfer.types;
      if (!t) return false;
      for (var i = 0; i < t.length; i++) if (t[i] === 'Files') return true;
      return false;
    }
    function showOverlay(on) { frame.classList.toggle('byog-drop-active', !!on); }

    // Depth counter: dragenter/dragleave also fire for child elements.
    var depth = 0;
    window.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth++;
      showOverlay(true);
    });
    window.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault(); // allow dropping (otherwise the browser opens the file)
      try { e.dataTransfer.dropEffect = 'copy'; } catch (err) {}
      showOverlay(true);
    });
    window.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      depth = Math.max(0, depth - 1);
      if (depth === 0) showOverlay(false);
    });
    window.addEventListener('drop', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth = 0;
      showOverlay(false);
      var files = e.dataTransfer.files;
      if (!files || !files.length) return;
      try {
        var dt = new DataTransfer();
        dt.items.add(files[0]);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      } catch (err) { /* DataTransfer unsupported: the picker still works */ }
    });
    // If the drag ends outside the window.
    window.addEventListener('dragend', function () { depth = 0; showOverlay(false); });

    /* ---------------- Fullscreen ---------------- */
    var actions = frame.querySelector('.game-toolbar-actions');
    var fsEl = function () { return document.fullscreenElement || document.webkitFullscreenElement || null; };
    var canFs = !!(frame.requestFullscreen || frame.webkitRequestFullscreen) &&
      (document.fullscreenEnabled !== false || !!frame.webkitRequestFullscreen);
    if (!actions || !canFs) return;

    var btn = document.createElement('button');
    btn.id = 'fullscreen-game-btn';
    btn.className = 'load-game-btn load-game-btn--compact';
    btn.type = 'button';
    btn.title = 'Show the game fullscreen';
    btn.textContent = 'Fullscreen';
    actions.insertBefore(btn, actions.firstChild);

    function isFrameFs() { return fsEl() === frame; }
    function sync() {
      var on = isFrameFs();
      btn.textContent = on ? 'Exit Fullscreen' : 'Fullscreen';
      btn.title = on ? 'Leave fullscreen' : 'Show the game fullscreen';
      frame.classList.toggle('byog-fullscreen', on);
    }
    btn.addEventListener('click', function () {
      try {
        if (isFrameFs()) {
          (document.exitFullscreen || document.webkitExitFullscreen).call(document);
        } else {
          var p = (frame.requestFullscreen || frame.webkitRequestFullscreen).call(frame);
          if (p && p.catch) p.catch(function () {});
          if (iframe) setTimeout(function () { try { iframe.focus(); } catch (e) {} }, 50);
        }
      } catch (e) { /* fullscreen refused: nothing to do */ }
    });
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
