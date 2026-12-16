/*
 * BYOG batch 14: shared key hold counting for the gamepad and touch controls.
 *
 * The batch 12 receiver inside the mounted game dispatches a keyup whenever any
 * source releases a key, so if the gamepad and a touch button both hold the same
 * key, the first one to let go releases it for both.
 *
 * This adds a small layer inside the mounted game document, placed just before
 * the receiver script. It listens for the same messages in the capture phase and
 * stops them before the receiver sees them, then does what the receiver does,
 * except that each key is counted: keydown is delivered only for the first
 * holder, and keyup only when the last holder lets go. A keyup for a key nobody
 * holds is ignored.
 *
 * Only blobs typed exactly "text/html;charset=utf-8" are changed, which is the
 * mounted game document (same rule as byog-gamepad.js). Zip resources and other
 * blobs are untouched. If the receiver is not found in the document, nothing is
 * added and behavior is exactly as before.
 *
 * Loads before byog-gamepad.js so it wraps the Blob constructor first.
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';
  var NS = 'byog-gamepad-v1';
  var GAME_TYPE = 'text/html;charset=utf-8';

  var LAYER = '<script>(function(){var NS=' + JSON.stringify(NS) + ';var held={};' +
    'window.addEventListener("message",function(e){var d=e.data;' +
    'if(e.source!==window.parent||!d||d.ns!==NS)return;' +
    'if((d.t!=="keydown"&&d.t!=="keyup")||typeof d.key!=="string")return;' +
    'e.stopImmediatePropagation();' +
    'var id=typeof d.code==="string"&&d.code?d.code:d.key;var n=held[id]||0;' +
    'if(d.t==="keydown"){held[id]=n+1;if(n>0)return;}' +
    'else{if(n===0)return;if(n>1){held[id]=n-1;return;}delete held[id];}' +
    'var ev;try{ev=new KeyboardEvent(d.t,{key:d.key,code:d.code,keyCode:d.kc,which:d.kc,bubbles:true,cancelable:true});}catch(x){return;}' +
    'var t=document.activeElement;if(!t||t===document.body||t===document.documentElement)t=document;' +
    't.dispatchEvent(ev);},true);})();<' + '/script>';

  var OrigBlob = window.Blob;
  if (typeof OrigBlob !== 'function') return;

  function withLayer(parts) {
    // Find the receiver script added by byog-gamepad.js and insert before it.
    var idx = -1, off = -1;
    for (var i = 0; i < parts.length; i++) {
      if (typeof parts[i] !== 'string') return null;
      var s = parts[i];
      var p = s.indexOf('<script>(function(){var NS="' + NS + '"');
      if (p < 0) p = s.indexOf(NS) >= 0 && s.indexOf('<script>') === 0 ? 0 : -1;
      if (p >= 0) { idx = i; off = p; break; }
    }
    if (idx < 0) return null;
    var out = parts.slice();
    out[idx] = parts[idx].slice(0, off) + LAYER + parts[idx].slice(off);
    return out;
  }

  var Wrapped = function Blob(parts, opts) {
    var use = parts;
    try {
      if (opts && typeof opts.type === 'string' && opts.type.toLowerCase() === GAME_TYPE && parts && typeof parts.length === 'number') {
        use = withLayer(Array.prototype.slice.call(parts)) || parts;
      }
    } catch (e) { use = parts; }
    return opts === undefined ? new OrigBlob(use) : new OrigBlob(use, opts);
  };
  try {
    Wrapped.prototype = OrigBlob.prototype;
    Object.setPrototypeOf(Wrapped, OrigBlob);
    window.Blob = Wrapped;
  } catch (e) { /* leave Blob as it is */ }
})();
