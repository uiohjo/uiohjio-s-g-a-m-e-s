/*
 * BYOG batch 32: change the browser tab icon (favicon) while a game is open.
 *
 * While a game is open, the tab icon becomes a simple inline SVG in the same
 * style as the current one (same pink circle, but with a white play triangle),
 * to match the tab title that already shows the game name. When the game
 * closes, the original icon is back exactly. With no game open the icon is
 * never changed.
 *
 * The existing icon link is not edited. While a game is open, this script
 * adds its own icon link and takes the original link out of the page (the
 * browser keeps showing the first icon otherwise). Afterwards it removes its
 * link and puts the original link back exactly where it was.
 *
 * Like the tab title, it reads #game-iframe and #game-file-name: the player
 * only shows the iframe and sets the name after a load succeeds, on every
 * load path (picker, drag and drop, folders, Recent, reload-resume). A failed
 * load leaves both unchanged, so the icon stays as it was.
 *
 * Nothing is stored and nothing visible on the page changes. Additive only.
 */
(function () {
  'use strict';

  var ID = 'byog-favicon-game';
  var GAME_ICON = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 128 128'%3E%3Ccircle cx='64' cy='64' r='62' fill='%23c33764'/%3E%3Cpath d='M48 34v60l50-30z' fill='%23fff' opacity='.9'/%3E%3C/svg%3E";
  var link = null;
  var original = null; // the site's own icon link, while it is out of the page
  var originalParent = null;
  var originalNext = null;

  function gameOpen() {
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    if (!iframe || !filename || iframe.hidden) return false;
    return (filename.textContent || '').trim() !== '';
  }

  function show() {
    if (link && link.parentNode) return;
    link = document.createElement('link');
    link.id = ID;
    link.rel = 'icon';
    link.type = 'image/svg+xml';
    link.href = GAME_ICON;
    document.head.appendChild(link);
    // Take the site's icon link out, so the browser shows the game icon.
    var orig = document.querySelector('head link[rel~="icon"]:not(#' + ID + ')');
    if (orig && orig.parentNode) {
      original = orig;
      originalParent = orig.parentNode;
      originalNext = orig.nextSibling;
      originalParent.removeChild(orig);
    }
  }

  function hide() {
    if (link && link.parentNode) link.parentNode.removeChild(link);
    link = null;
    // Put the site's icon link back where it was.
    if (original && originalParent && !original.parentNode) {
      try { originalParent.insertBefore(original, originalNext && originalNext.parentNode === originalParent ? originalNext : null); } catch (e) {}
    }
    original = originalParent = originalNext = null;
  }

  function update() {
    if (gameOpen()) show();
    else hide();
  }

  function init() {
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    if (!iframe || !filename || !document.head) return;
    new MutationObserver(update).observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(update).observe(filename, { childList: true, characterData: true, subtree: true });
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
