/*
 * BYOG batch 28: show the loaded game's name in the browser tab title.
 *
 * While a game is open, the tab title becomes "<game name> · <original title>",
 * for example "CoolGame · Uiohjo's Games", so the tab is easy to find when
 * switching between tabs. When the game is closed, the original title is
 * restored exactly. With no game open the title is never changed.
 *
 * It only reads the page. The player shows a game by un-hiding #game-iframe
 * and puts the loaded name in #game-file-name, and it only does both after a
 * load succeeds. Every load path (picker, drag and drop, folders, Recent,
 * reload-resume) goes through that same code, and a failed load leaves both
 * unchanged. This script watches those two elements and mirrors them.
 *
 * Nothing is stored and no visible page content changes. Additive only.
 */
(function () {
  'use strict';

  var originalTitle = document.title;
  var applied = null; // title we last set, or null if we haven't changed it

  function gameName() {
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    if (!iframe || !filename || iframe.hidden) return '';
    return (filename.textContent || '').trim();
  }

  function update() {
    var name = gameName();
    if (name) {
      var next = name + ' \u00b7 ' + originalTitle;
      if (document.title !== next) document.title = next;
      applied = next;
    } else if (applied !== null) {
      // Only restore if the title is still the one we set.
      if (document.title === applied) document.title = originalTitle;
      applied = null;
    }
  }

  function init() {
    var iframe = document.getElementById('game-iframe');
    var filename = document.getElementById('game-file-name');
    if (!iframe || !filename) return;
    new MutationObserver(update).observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(update).observe(filename, { childList: true, characterData: true, subtree: true });
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
