/*
 * BYOG batch 33: open game files with the installed app.
 *
 * byog.webmanifest now lists the site as a handler for .html, .htm and .zip
 * files. When the site is installed as an app (Chrome, Edge and similar, on
 * desktop or Android) and someone opens such a file with it, the browser
 * launches the app and hands the file over through window.launchQueue.
 *
 * This script passes that file to the existing file input with a "change"
 * event, the same way drag and drop and Recent do, so the normal loader,
 * checks and error messages apply unchanged. Only the first file is used.
 *
 * Browsers without launchQueue do nothing. Nothing is stored. Additive only.
 */
(function () {
  'use strict';

  if (!('launchQueue' in window) || !window.launchQueue || typeof window.launchQueue.setConsumer !== 'function') return;

  try {
    window.launchQueue.setConsumer(function (params) {
      if (!params || !params.files || !params.files.length) return;
      var input = document.getElementById('game-file-input');
      if (!input || typeof DataTransfer !== 'function') return;
      Promise.resolve().then(function () { return params.files[0].getFile(); }).then(function (file) {
        if (!file) return;
        var dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }).catch(function () { /* file could not be read: leave the player as it is */ });
    });
  } catch (e) { /* ignore */ }
})();
