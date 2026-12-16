/*
 * BYOG batch 18: hints under load errors.
 *
 * When the player shows an error for a broken or unsupported file, a short hint
 * line is added beneath the existing error message saying what to try next.
 * The existing error text is not changed. The hint is hidden when the error
 * is hidden or cleared, or when a game loads.
 *
 * Hints are chosen by matching the error text the site already shows
 * (script.js, byog-zip.js, byog-folder.js). Unknown errors get no hint.
 *
 * Plain JS, no build step. Additive only.
 */
(function () {
  'use strict';

  var FORMATS = 'You can load a self-contained .html or .htm file, a .zip of a multi-file HTML game, or a game folder.';

  var RULES = [
    [/^Choose a self-contained \.html game file/, FORMATS],
    [/^This file is not a valid \.zip archive\./, 'The file may not be a real .zip, or it may be incomplete. Try downloading or zipping it again. ' + FORMATS],
    [/^This \.zip archive is damaged\./, 'The .zip seems incomplete or damaged. Try downloading or zipping it again.'],
    [/^This \.zip is empty\./, 'Check that the .zip contains the game files, then zip it again.'],
    [/^No \.html game file was found in this \.zip\./, 'Make sure the game\'s .html file is inside the .zip. If it is a folder of game files, you can also use Open Folder or drop the folder onto the player.'],
    [/^No \.html game file was found in this folder\./, 'Make sure the folder contains the game\'s .html file, then try again.'],
    [/^This \.zip has several \.html files and no index\.html/, 'Name the game\'s starting page index.html, or zip only the files for one game. Folder loads work the same way.'],
    [/^Encrypted \.zip files are not supported\./, 'Create the .zip again without a password.'],
    [/^This \.zip uses an unsupported compression method\./, 'Create the .zip again with standard compression (for example the built-in "Compress" option).'],
    [/^Zip64 archives are not supported\./, 'This .zip uses the Zip64 format. Try splitting the game into a smaller .zip, or load the game folder instead.'],
    [/^This \.zip is too large|^The unpacked \.zip is too large|^This folder is too large|^This \.zip has too many files|^This folder has too many files/, 'Remove files the game does not need, then try again.'],
    [/^This \.zip looks like an engine build/, 'Export the game as a single self-contained .html file if the engine offers that option.'],
    [/^This browser cannot unpack \.zip files\./, 'Try a newer browser, or load the game as a single .html file.'],
    [/^This folder is empty\./, 'Choose the folder that contains the game files.'],
    [/^This folder could not be (read|opened)/, 'Try again, or zip the folder and load the .zip instead.'],
    [/^This file could not be opened in the game player\./, 'The file may be damaged or unreadable. Try downloading it again. ' + FORMATS]
  ];

  function hintFor(msg) {
    for (var i = 0; i < RULES.length; i++) if (RULES[i][0].test(msg)) return RULES[i][1];
    return '';
  }

  function init() {
    var error = document.getElementById('game-load-error');
    var iframe = document.getElementById('game-iframe');
    if (!error) return;

    var hint = document.createElement('p');
    hint.id = 'byog-error-hint';
    hint.className = 'byog-error-hint';
    hint.hidden = true;
    error.insertAdjacentElement('afterend', hint);

    function update() {
      var msg = error.hidden ? '' : (error.textContent || '').trim();
      var text = msg ? hintFor(msg) : '';
      hint.textContent = text;
      hint.hidden = !text;
    }

    if (window.MutationObserver) {
      new MutationObserver(update).observe(error, { attributes: true, attributeFilter: ['hidden'], childList: true, characterData: true, subtree: true });
      if (iframe) new MutationObserver(function () { if (!iframe.hidden) { hint.hidden = true; } update(); })
        .observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    }
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
