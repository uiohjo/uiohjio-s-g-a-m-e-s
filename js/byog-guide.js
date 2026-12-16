/*
 * BYOG batch 17: a small in-page guide to what the player can do.
 *
 * Adds a "How to use" button to the Play card header. It opens a compact panel
 * under the header listing the player's features. The panel closes with its
 * Close button, the same "How to use" button, or Escape (focus returns to the
 * button after Escape or Close).
 *
 * Plain JS, no build step. Additive only.
 */
(function () {
  'use strict';

  var SECTIONS = [
    ['Loading a game', [
      'Use Load Game to pick a .html or .htm file, or a .zip of a multi-file game.',
      'Open Folder loads a folder of game files (on devices that support it).',
      'You can also drag and drop a game file, .zip or folder onto the player.',
      'Close Game returns to the start screen.'
    ]],
    ['Saves', [
      'Saved progress is kept in this browser for each game and comes back when you load the same game again.',
      'Clear Saves deletes the saved progress for the current game.',
      'Manage storage shows how much space is used and can clear stored games or saves.',
      'In Manage storage you can use "Export this game\'s saves", "Export all saves" and "Import saves" (Merge or Replace) to back up or move progress.'
    ]],
    ['Recent games and reloading', [
      'Recent lists your last 5 games so you can switch back to one with its saves. The \u00d7 removes one game, and Clear Recent empties the list; saves are kept.',
      'The last game reopens after a reload. You can turn this off with "Reopen the last game after a reload" in Manage storage.'
    ]],
    ['While playing', [
      'Restart starts the game again from the beginning; saved progress is kept.',
      'Fullscreen shows the game fullscreen. Fit Screen expands the player to fill the window without fullscreen, and Exit Fit leaves it.',
      'A "Loading\u2026" line appears while a large file is being opened.'
    ]],
    ['Keyboard shortcuts (while a game is open)', [
      'Alt+Shift+F: fullscreen',
      'Alt+Shift+T: fit to screen',
      'Alt+Shift+R: restart',
      'Alt+Shift+O: load another game',
      'Alt+Shift+C: close the game',
      'Escape: leave fit-to-screen mode'
    ]],
    ['Controllers and touch', [
      'Gamepad: Off/On maps a connected controller to keys: stick/D-pad = arrows, A = Space, B = X, X = Z, Y = C, LB = Q, RB = E, Start = Enter, Back = Shift.',
      'On touch devices, Touch: Off/On shows a D-pad and A, B and C buttons (A = Space, B = X, C = Z).'
    ]]
  ];

  function init() {
    var header = document.querySelector('.card__header');
    if (!header || document.getElementById('byog-guide-btn')) return;

    var btn = document.createElement('button');
    btn.id = 'byog-guide-btn';
    btn.className = 'byog-guide-btn';
    btn.type = 'button';
    btn.textContent = 'How to use';
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'byog-guide');
    header.appendChild(btn);

    var panel = document.createElement('div');
    panel.id = 'byog-guide';
    panel.className = 'byog-guide';
    panel.hidden = true;
    panel.setAttribute('role', 'region');
    panel.setAttribute('aria-label', 'How to use the game player');

    var top = document.createElement('div');
    top.className = 'byog-guide-top';
    var h = document.createElement('h3');
    h.textContent = 'How to use the game player';
    var close = document.createElement('button');
    close.type = 'button';
    close.className = 'byog-guide-close';
    close.textContent = 'Close';
    top.appendChild(h);
    top.appendChild(close);
    panel.appendChild(top);

    SECTIONS.forEach(function (s) {
      var t = document.createElement('h4');
      t.textContent = s[0];
      panel.appendChild(t);
      var ul = document.createElement('ul');
      s[1].forEach(function (line) {
        var li = document.createElement('li');
        li.textContent = line;
        ul.appendChild(li);
      });
      panel.appendChild(ul);
    });
    header.insertAdjacentElement('afterend', panel);

    function setOpen(open, returnFocus) {
      panel.hidden = !open;
      btn.setAttribute('aria-expanded', String(open));
      if (open) { try { close.focus(); } catch (e) {} }
      else if (returnFocus) { try { btn.focus(); } catch (e) {} }
    }
    btn.addEventListener('click', function () { setOpen(panel.hidden, false); });
    close.addEventListener('click', function () { setOpen(false, true); });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !panel.hidden && panel.contains(document.activeElement)) {
        setOpen(false, true);
      } else if (e.key === 'Escape' && !panel.hidden && document.activeElement === btn) {
        setOpen(false, false);
      }
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
