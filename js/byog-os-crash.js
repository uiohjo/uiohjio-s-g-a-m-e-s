/*
 * Uiohjo OS — Crash log (Milestone 11: L13). Loads early, so it also sees problems while the desktop starts.
 *
 * window.BYOG_OS_KERNEL.crash (OS.crash): note(program, error) / list() / clear() / text() / since()
 * The last 50 problems of this browser: script errors, promises that failed and programs that did not start or draw.
 * Quoted text and addresses are taken out before anything is kept, because they can hold file names or other private things.
 * Nothing is sent anywhere. Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.crash) return;
  var KEY = 'byog-os-crashes', MAX = 50, kept = [], fresh = [], saving = 0;
  function clean(t) {
    return String(t == null ? '' : t).replace(/\b(?:https?|file|blob|data):\S+/gi, '(address)').replace(/(["'\u201c\u2018`]).*?["'\u201d\u2019`]/g, '(name)')
      .replace(/\/(?:Desktop|Documents|Pictures|Downloads|Music|Videos|\.trash)\b[^\n]*/gi, '(path)').replace(/[\u0000-\u001f]+/g, ' ').slice(0, 160);
  }
  function read() {
    try {
      var l = JSON.parse(localStorage.getItem(KEY) || '[]');
      return (Array.isArray(l) ? l : []).filter(function (x) { return x && typeof x === 'object' && typeof x.text === 'string' && isFinite(x.at); }).slice(-MAX)
        .map(function (x) { return { at: +x.at, kind: String(x.kind), text: clean(x.text), where: String(x.where || '').slice(0, 80), program: String(x.program || '').slice(0, 60), build: String(x.build || '').slice(0, 12), times: Math.max(1, +x.times || 1) }; });
    } catch (e) { return []; }
  }
  function store() { saving = 0; try { if (kept.length) localStorage.setItem(KEY, JSON.stringify(kept)); else localStorage.removeItem(KEY); } catch (e) {} }
  function whereOf(e) { var m = /([\w.-]+\.js)(?:\?[^:\s)]*)?:(\d+)/.exec(String(e || '')); return m ? m[1] + ':' + m[2] : ''; }
  function add(kind, text, where, program) {
    var x = { at: Date.now(), kind: kind, text: clean(text) || 'Unknown problem', where: where, program: program || '', build: OS.version ? OS.version.build : '', times: 1 }, last = kept[kept.length - 1];
    fresh.push(x); if (fresh.length > 20) fresh.shift();
    if (last && last.text === x.text && last.where === x.where && last.program === x.program) { last.times++; last.at = x.at; } else { kept.push(x); if (kept.length > MAX) kept.shift(); }
    if (!saving) saving = setTimeout(store, 300); // a problem that repeats many times a second is written once
    if (OS.events) OS.events.emit('crash:new', { kind: x.kind, text: x.text, where: x.where, program: x.program });
  }
  window.addEventListener('error', function (e) {
    if (!e.message || /^ResizeObserver loop/.test(e.message)) return; // the browser's own notice, nothing went wrong
    add('error', e.message, whereOf(e.filename ? e.filename + ':' + e.lineno : e.error && e.error.stack));
  });
  window.addEventListener('unhandledrejection', function (e) { var r = e.reason; add('promise', r && r.message || r, whereOf(r && r.stack)); });
  window.addEventListener('pagehide', function () { if (saving) { clearTimeout(saving); store(); } });
  var KINDS = { error: 'Script error', promise: 'Something failed unnoticed', program: 'Program did not start' };
  function line(x) { return new Date(x.at).toISOString().replace(/\.\d+Z$/, 'Z') + '  ' + (KINDS[x.kind] || 'Problem') + (x.program ? ' (' + x.program + ')' : '') + ': ' + x.text + (x.where ? ' [' + x.where + ']' : '') + (x.times > 1 ? ' \u00d7' + x.times : '') + (x.build ? ' ' + x.build : ''); }
  kept = read();
  OS.crash = Object.freeze({
    note: function (program, error) { add('program', error && error.message || error, whereOf(error && error.stack), program); },
    list: function () { return kept.slice().reverse(); },
    since: function () { return fresh.map(function (x) { return x.text + (x.where ? ' [' + x.where + ']' : ''); }); }, // since the page opened, for the health check
    clear: function () { kept = []; clearTimeout(saving); store(); if (OS.events) OS.events.emit('crash:new', null); },
    kindOf: function (x) { return KINDS[x.kind] || 'Problem'; },
    text: function () { return kept.length ? kept.map(line).join('\n') : 'No problems were recorded.'; }
  });
})();
