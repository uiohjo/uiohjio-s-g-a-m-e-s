/*
 * BYOG batch 12: gamepad helper.
 *
 * Adds a "Gamepad: Off/On" toggle to the game toolbar. While it is on, a
 * connected controller is polled and its buttons/sticks are translated into
 * keyboard events inside the game.
 *
 * Why a shim: the game runs in a sandboxed iframe without allow-same-origin, so
 * this page cannot touch the game's window (dispatching there throws
 * SecurityError). Instead a tiny receiver script is added to the game document
 * as it is mounted (the Blob constructor is wrapped, and only blobs typed
 * exactly "text/html;charset=utf-8", the mounted game document, are changed). The page sends it small messages naming a key and down/up; the
 * receiver creates the KeyboardEvent inside the game and dispatches it on the
 * focused element (bubbling to document and window), as a real key press would.
 * The receiver only acts on messages from its parent with the expected marker,
 * and it gives the page no access to anything.
 *
 * The generated events are untrusted (isTrusted === false), like any
 * script-made event; the rare game that ignores untrusted keys won't react.
 *
 * Mapping (standard layout): left stick / D-pad -> arrow keys,
 * A -> Space, B -> X, X -> Z, Y -> C, LB -> Q, RB -> E, Back -> Shift,
 * Start -> Enter.
 *
 * The choice is remembered in localStorage under 'byog-gamepad'.
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';
  var NS = 'byog-gamepad-v1';
  var KEY = 'byog-gamepad';

  var SHIM = '<script>(function(){var NS=' + JSON.stringify(NS) + ';' +
    'window.addEventListener("message",function(e){var d=e.data;' +
    'if(e.source!==window.parent||!d||d.ns!==NS)return;' +
    'if((d.t!=="keydown"&&d.t!=="keyup")||typeof d.key!=="string")return;' +
    'var ev;try{ev=new KeyboardEvent(d.t,{key:d.key,code:d.code,keyCode:d.kc,which:d.kc,bubbles:true,cancelable:true});}catch(x){return;}' +
    'var t=document.activeElement;if(!t||t===document.body||t===document.documentElement)t=document;' +
    't.dispatchEvent(ev);});})();<' + '/script>';

  // Add the receiver to the top-level game document only. The player mounts that
  // document with new Blob([html], { type: "text/html;charset=utf-8" })
  // (script.js mountGameHtml, and the save-failure path). Zip resources use their
  // own MIME type ("text/html" for .html files), so they are never touched.
  // The receiver goes right after the doctype so the document keeps its mode;
  // the Blob parts are only visible synchronously inside the Blob constructor.
  // No createObjectURL fallback: it could only prepend, and it would also hit
  // other text/html blobs. When saves are unavailable the player mounts the
  // original File (script.js, createObjectURL(gameFile)), so the receiver is
  // not added there and gamepad input does not reach the game in that case.
  var GAME_TYPE = 'text/html;charset=utf-8';
  var OrigBlob = window.Blob;
  function shimmedParts(parts) {
    var strs = [], total = 0;
    for (var i = 0; i < parts.length; i++) {
      if (typeof parts[i] !== 'string') return null;
      strs.push(parts[i]); total += parts[i].length;
      if (total > 4096) break;
    }
    var head = strs.join('');
    var m = /^\uFEFF?\s*<!doctype[^>]*>/i.exec(head);
    var at = m ? m[0].length : 0;
    if (!m && head.length < 4096 && /^\s*<\?xml/i.test(head)) return null;
    var out = [], done = false, pos = 0;
    for (var j = 0; j < parts.length; j++) {
      var p = parts[j];
      if (!done && pos + p.length >= at) { var o = at - pos; out.push(p.slice(0, o), SHIM, p.slice(o)); done = true; }
      else out.push(p);
      pos += p.length;
    }
    if (!done) out.push(SHIM);
    return out;
  }
  if (typeof OrigBlob === 'function') {
    var WrappedBlob = function Blob(parts, opts) {
      var html = opts && typeof opts.type === 'string' && opts.type.toLowerCase() === GAME_TYPE;
      var use = parts;
      if (html && parts && typeof parts.length === 'number') {
        try { use = shimmedParts(Array.prototype.slice.call(parts)) || parts; } catch (e) { use = parts; }
      }
      return opts === undefined ? new OrigBlob(use) : new OrigBlob(use, opts);
    };
    try {
      WrappedBlob.prototype = OrigBlob.prototype;
      Object.setPrototypeOf(WrappedBlob, OrigBlob);
      window.Blob = WrappedBlob;
    } catch (e) { window.Blob = OrigBlob; }
  }

  var BUTTONS = {
    0: [' ', 'Space', 32], 1: ['x', 'KeyX', 88], 2: ['z', 'KeyZ', 90], 3: ['c', 'KeyC', 67],
    4: ['q', 'KeyQ', 81], 5: ['e', 'KeyE', 69], 8: ['Shift', 'ShiftLeft', 16], 9: ['Enter', 'Enter', 13],
    12: ['ArrowUp', 'ArrowUp', 38], 13: ['ArrowDown', 'ArrowDown', 40],
    14: ['ArrowLeft', 'ArrowLeft', 37], 15: ['ArrowRight', 'ArrowRight', 39]
  };
  var AXES = { ArrowUp: ['ArrowUp', 'ArrowUp', 38], ArrowDown: ['ArrowDown', 'ArrowDown', 40],
    ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowRight: ['ArrowRight', 'ArrowRight', 39] };
  var DEAD = 0.5;

  function init() {
    var iframe = document.getElementById('game-iframe');
    var toolbar = document.getElementById('game-player-toolbar');
    var actions = toolbar && toolbar.querySelector('.game-toolbar-actions');
    if (!iframe || !actions || !navigator.getGamepads) return;

    var btn = document.createElement('button');
    btn.id = 'gamepad-toggle-btn';
    btn.className = 'load-game-btn load-game-btn--compact';
    btn.type = 'button';
    var fit = document.getElementById('fit-screen-btn');
    actions.insertBefore(btn, fit ? fit.nextSibling : null);

    var on = false;
    try { on = localStorage.getItem(KEY) === 'on'; } catch (e) {}
    var held = {};
    var raf = 0;

    function sync() {
      btn.textContent = on ? 'Gamepad: On' : 'Gamepad: Off';
      btn.setAttribute('aria-pressed', String(on));
      btn.title = 'Map a connected controller to keyboard keys for the game. A=Space, B=X, X=Z, Y=C, LB=Q, RB=E, Start=Enter, Back=Shift, stick/D-pad=arrows';
    }
    function send(t, k) {
      try { if (iframe.contentWindow) iframe.contentWindow.postMessage({ ns: NS, t: t, key: k[0], code: k[1], kc: k[2] }, '*'); } catch (e) {}
    }
    function releaseAll() {
      Object.keys(held).forEach(function (c) { send('keyup', held[c]); });
      held = {};
    }
    function gameOpen() { return !iframe.hidden && !toolbar.hidden; }

    function poll() {
      raf = 0;
      if (!on) return;
      var want = {};
      if (gameOpen()) {
        var pads = [];
        try { pads = navigator.getGamepads() || []; } catch (e) {}
        for (var i = 0; i < pads.length; i++) {
          var p = pads[i];
          if (!p || !p.connected) continue;
          var b = p.buttons || [];
          for (var j = 0; j < b.length; j++) {
            if (BUTTONS[j] && b[j] && (b[j].pressed || b[j].value > 0.5)) want[BUTTONS[j][1]] = BUTTONS[j];
          }
          var ax = p.axes || [];
          var x = ax[0] || 0, y = ax[1] || 0;
          if (x < -DEAD) want.ArrowLeft = AXES.ArrowLeft;
          if (x > DEAD) want.ArrowRight = AXES.ArrowRight;
          if (y < -DEAD) want.ArrowUp = AXES.ArrowUp;
          if (y > DEAD) want.ArrowDown = AXES.ArrowDown;
        }
      }
      Object.keys(held).forEach(function (c) { if (!want[c]) { send('keyup', held[c]); delete held[c]; } });
      Object.keys(want).forEach(function (c) { if (!held[c]) { held[c] = want[c]; send('keydown', want[c]); } });
      raf = requestAnimationFrame(poll);
    }
    function start() { if (on && !raf) raf = requestAnimationFrame(poll); }

    btn.addEventListener('click', function () {
      on = !on;
      try { localStorage.setItem(KEY, on ? 'on' : 'off'); } catch (e) {}
      if (!on) releaseAll();
      sync();
      start();
      try { iframe.focus(); } catch (e) {}
    });
    window.addEventListener('blur', releaseAll);
    if (window.MutationObserver) {
      new MutationObserver(function () { if (!gameOpen()) releaseAll(); })
        .observe(iframe, { attributes: true, attributeFilter: ['hidden'] });
    }
    sync();
    start();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
