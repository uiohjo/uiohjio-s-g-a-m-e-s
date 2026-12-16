/*
 * BYOG batch 13: on-screen touch controls for phones and tablets.
 *
 * Adds a "Touch: Off/On" toggle to the game toolbar on touch-capable devices
 * (navigator.maxTouchPoints > 0 or a coarse pointer). It is off by default and
 * the choice is remembered in localStorage under 'byog-touch'.
 *
 * When on, a control bar is placed BELOW the game inside the player (it does not
 * cover the game): a D-pad (arrow keys) on the left and three action buttons on
 * the right: A = Space, B = X, C = Z. It works the same way in fit-to-screen mode.
 *
 * Keys are delivered through the batch 12 gamepad receiver that is already
 * added to the mounted game document (message marker 'byog-gamepad-v1'). That
 * receiver is reused unchanged. Messages are reference counted per key, so a key
 * held by both a touch button and the gamepad is only released when both let go.
 *
 * Multi-touch: each button tracks the pointer ids pressing it, so several
 * buttons can be held at once. A key is released on pointerup, pointercancel,
 * lost capture, when the finger slides off the button, when the window loses
 * focus, and when the game closes.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var NS = 'byog-gamepad-v1';
  var KEY = 'byog-touch';
  var refs = {}; // code -> number of holders

  var KEYS = {
    ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowDown: ['ArrowDown', 'ArrowDown', 40],
    ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowRight: ['ArrowRight', 'ArrowRight', 39],
    Space: [' ', 'Space', 32], KeyX: ['x', 'KeyX', 88], KeyZ: ['z', 'KeyZ', 90]
  };

  function isTouchDevice() {
    try {
      if (navigator.maxTouchPoints > 0) return true;
      return !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    } catch (e) { return false; }
  }

  function init() {
    var frame = document.getElementById('game-frame');
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    var actions = toolbar && toolbar.querySelector('.game-toolbar-actions');
    if (!frame || !iframe || !toolbar || !actions || !isTouchDevice()) return;

    function send(t, code) {
      var k = KEYS[code];
      try { if (iframe.contentWindow) iframe.contentWindow.postMessage({ ns: NS, t: t, key: k[0], code: k[1], kc: k[2] }, '*'); } catch (e) {}
    }
    function press(code) {
      refs[code] = (refs[code] || 0) + 1;
      if (refs[code] === 1) send('keydown', code);
    }
    function release(code) {
      if (!refs[code]) return;
      refs[code]--;
      if (refs[code] === 0) { delete refs[code]; send('keyup', code); }
    }

    // Toggle button
    var toggle = document.createElement('button');
    toggle.id = 'touch-toggle-btn';
    toggle.className = 'load-game-btn load-game-btn--compact';
    toggle.type = 'button';
    var gp = document.getElementById('gamepad-toggle-btn');
    actions.insertBefore(toggle, gp ? gp.nextSibling : null);

    // Control bar
    var bar = document.createElement('div');
    bar.id = 'byog-touch-controls';
    bar.className = 'byog-touch-controls';
    bar.hidden = true;
    bar.setAttribute('role', 'group');
    bar.setAttribute('aria-label', 'Touch controls');

    var held = {}; // pointerId -> { code: button }
    var buttonPointers = []; // { btn, ids: {} }

    function makeButton(code, label, cls, aria) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'byog-touch-btn ' + cls;
      b.textContent = label;
      b.setAttribute('aria-label', aria);
      b.setAttribute('data-key', code);
      b.tabIndex = -1; // touch/pointer only; keeps Tab order of the toolbar unchanged
      var ids = {};
      buttonPointers.push({ btn: b, ids: ids, code: code });

      function down(e) {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        if (ids[e.pointerId]) return;
        ids[e.pointerId] = true;
        held[e.pointerId] = b;
        try { b.setPointerCapture(e.pointerId); } catch (x) {}
        b.classList.add('is-held');
        press(code);
      }
      function up(e) {
        if (!ids[e.pointerId]) return;
        delete ids[e.pointerId];
        delete held[e.pointerId];
        if (!Object.keys(ids).length) b.classList.remove('is-held');
        release(code);
      }
      function move(e) {
        if (!ids[e.pointerId]) return;
        var r = b.getBoundingClientRect();
        var m = 12; // small tolerance before sliding off releases
        if (e.clientX < r.left - m || e.clientX > r.right + m || e.clientY < r.top - m || e.clientY > r.bottom + m) up(e);
      }
      b.addEventListener('pointerdown', down);
      b.addEventListener('pointerup', up);
      b.addEventListener('pointercancel', up);
      b.addEventListener('lostpointercapture', up);
      b.addEventListener('pointermove', move);
      b.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      return b;
    }

    var dpad = document.createElement('div');
    dpad.className = 'byog-touch-dpad';
    dpad.appendChild(makeButton('ArrowUp', '\u25B2', 'byog-touch-up', 'Up arrow'));
    dpad.appendChild(makeButton('ArrowLeft', '\u25C0', 'byog-touch-left', 'Left arrow'));
    dpad.appendChild(makeButton('ArrowDown', '\u25BC', 'byog-touch-down', 'Down arrow'));
    dpad.appendChild(makeButton('ArrowRight', '\u25B6', 'byog-touch-right', 'Right arrow'));

    var acts = document.createElement('div');
    acts.className = 'byog-touch-actions';
    acts.appendChild(makeButton('KeyZ', 'C', 'byog-touch-c', 'C button (Z key)'));
    acts.appendChild(makeButton('KeyX', 'B', 'byog-touch-b', 'B button (X key)'));
    acts.appendChild(makeButton('Space', 'A', 'byog-touch-a', 'A button (Space key)'));

    bar.appendChild(dpad);
    bar.appendChild(acts);
    iframe.insertAdjacentElement('afterend', bar);

    function releaseAll() {
      buttonPointers.forEach(function (bp) {
        Object.keys(bp.ids).forEach(function (id) {
          delete bp.ids[id];
          delete held[id];
          release(bp.code);
        });
        bp.btn.classList.remove('is-held');
      });
    }

    function gameOpen() { return !iframe.hidden && !toolbar.hidden; }

    var on = false;
    try { on = localStorage.getItem(KEY) === 'on'; } catch (e) {}
    function sync() {
      toggle.textContent = on ? 'Touch: On' : 'Touch: Off';
      toggle.setAttribute('aria-pressed', String(on));
      toggle.title = 'Show on-screen touch controls (D-pad, A=Space, B=X, C=Z)';
      var show = on && gameOpen();
      if (!show) releaseAll();
      bar.hidden = !show;
      frame.classList.toggle('byog-touch-on', show);
    }
    toggle.addEventListener('click', function () {
      on = !on;
      try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) {}
      sync();
    });

    // Safety releases for a finger lifted outside its button (capture can fail).
    function endPointer(e) {
      buttonPointers.forEach(function (bp) {
        if (!bp.ids[e.pointerId]) return;
        delete bp.ids[e.pointerId];
        delete held[e.pointerId];
        if (!Object.keys(bp.ids).length) bp.btn.classList.remove('is-held');
        release(bp.code);
      });
    }
    window.addEventListener('pointerup', endPointer, true);
    window.addEventListener('pointercancel', endPointer, true);
    window.addEventListener('blur', releaseAll);
    document.addEventListener('visibilitychange', function () { if (document.hidden) releaseAll(); });
    if (window.MutationObserver) {
      new MutationObserver(sync).observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
      new MutationObserver(sync).observe(toolbar, { attributes: true, attributeFilter: ['hidden'] });
    }

    sync();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
