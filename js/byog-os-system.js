/*
 * Uiohjo OS — Region and power (Milestone 8, H8).
 *
 * window.BYOG_OS_KERNEL.time (OS.time): locale() for every date and time on screen, weekStart(), second(now), zoneName(id)
 * window.BYOG_OS_KERNEL.power (OS.power): sleep() / check(now)
 *
 * window.BYOG_OS_KERNEL.version (OS.version): { os, build }. `build` must equal VERSION in sw.js; a test checks this.
 * window.BYOG_OS_KERNEL.startup (OS.startup): run() opens the programs chosen in Settings, once per session (H5)
 * window.BYOG_OS_KERNEL.tasks (OS.tasks): what goes on in the background while the page is open: add(task) / list() / on(id) / set(id, on)
 *
 * The browser cannot turn off the screen or change this device's clock. Sleep shows the desktop's own lock screen
 * after a quiet time, with a passcode if one is set (js/byog-os-security.js). Dates use the device's time zone; one more clock can be added.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.time || !OS.prefs) return;
  var P = OS.prefs;
  OS.version = Object.freeze({ os: '2.10', build: 'v26' }); // 2.<milestone>
  function goodLocale(v) { try { return v === '' || Intl.getCanonicalLocales(v).length === 1; } catch (e) { return false; } }
  function goodZone(v) { try { return v === '' || !!new Intl.DateTimeFormat('en', { timeZone: v }); } catch (e) { return false; } }

  P.define('region.format', { type: 'string', scope: 'accountSynced', default: '', validate: goodLocale });
  P.define('region.weekStart', { type: 'enum', scope: 'accountSynced', default: 'sunday', values: ['sunday', 'monday', 'saturday'] });
  P.define('clock.second', { type: 'string', scope: 'accountSynced', default: '', validate: goodZone });
  P.define('power.sleep', { type: 'number', scope: 'deviceLocal', default: 0, min: 0, max: 240 });   // minutes; 0 is never
  P.define('power.awake', { type: 'boolean', scope: 'deviceLocal', default: false });

  // ===================== Region =====================
  function locale() { return P.get('region.format') || undefined; } // undefined: as the browser is set
  function zoneName(id) { return id.split('/').pop().replace(/_/g, ' '); }
  function second(now) {
    var z = P.get('clock.second');
    if (!z) return '';
    return zoneName(z) + ': ' + now.toLocaleString(locale(), { timeZone: z, weekday: 'short', hour: 'numeric', minute: '2-digit', hour12: !P.get('clock24', false) });
  }
  OS.time = Object.freeze({
    locale: locale, second: second, zoneName: zoneName,
    weekStart: function () { return { sunday: 0, monday: 1, saturday: 6 }[P.get('region.weekStart')]; }
  });

  // ===================== Sleep =====================
  var last = Date.now();
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(function (t) { window.addEventListener(t, function () { if (Date.now() - last > 10000) check(); last = Date.now(); }, { capture: true, passive: true }); });
  // Games and web pages in a frame, films, music and recordings do not tell this page that someone is there.
  function busy() {
    var a = document.activeElement, game = document.getElementById('game-iframe');
    if (a && a.tagName === 'IFRAME') return true;
    if (game && !game.hidden && game.offsetWidth) return true;
    if (OS.capture && OS.capture.recording()) return true;
    return Array.prototype.some.call(document.querySelectorAll('audio, video'), function (m) { return !m.paused; });
  }
  function sleep(quiet) { // quiet: another tab already told the others
    if (!document.body.classList.contains('byog-os-desk') || !window.__byogW10) return;
    if (OS.security) OS.security.lock(quiet === true);
    window.__byogW10.showLock(true);
  }
  function check(now) {
    var m = P.get('power.sleep');
    if (!m) return;
    if (busy()) { last = Date.now(); return; }
    if ((now || Date.now()) - last >= m * 60000) { last = Date.now(); sleep(); }
  }
  setInterval(check, 10000, 0);

  // ===================== Startup programs and background activity (H5) =====================
  // Nothing can run after the page is closed: a web page has no programs of its own on the computer.
  P.define('startup.apps', { type: 'array', scope: 'deviceLocal', default: [] });
  P.define('tasks.off', { type: 'array', scope: 'deviceLocal', default: [] });
  var tasks = [], ran = false;
  function paused() { return P.get('tasks.off').filter(function (x) { return typeof x === 'string'; }); }
  function on(id) { return paused().indexOf(id) === -1; }
  OS.startup = Object.freeze({
    list: function () { return P.get('startup.apps').filter(function (id) { return typeof id === 'string'; }); },
    set: function (id, yes) { var l = OS.startup.list().filter(function (x) { return x !== id; }); return P.set('startup.apps', yes ? l.concat(id) : l); },
    run: function () { if (ran) return; ran = true; OS.startup.list().forEach(function (id) { if (OS.registry.get(id)) OS.registry.open(id); else if (OS.webapps) OS.webapps.ready.then(function () { OS.registry.open(id); }); }); }
  });
  OS.tasks = Object.freeze({
    add: function (t) { tasks = tasks.filter(function (x) { return x.id !== t.id; }).concat(t); }, // { id, title, note(), fixed }
    list: function () { return tasks.slice(); }, on: on,
    set: function (id, yes) { P.set('tasks.off', paused().filter(function (x) { return x !== id; }).concat(yes ? [] : id)); }
  });

  // ===================== Keep the screen on =====================
  var lock = null, asking = false;
  function awake() {
    var want = P.get('power.awake') && !document.hidden && document.body.classList.contains('byog-os');
    if (!navigator.wakeLock) return;
    if (!want) { if (lock) { lock.release().catch(function () {}); lock = null; } return; }
    if (lock || asking) return;
    asking = true;
    navigator.wakeLock.request('screen').then(function (l) {
      asking = false; lock = l;
      l.addEventListener('release', function () { if (lock === l) lock = null; }); // the browser lets go when the tab is hidden
      if (!P.get('power.awake')) awake();
    }, function () { asking = false; }); // refused, for example on a low battery
  }
  P.watch('power.awake', awake);
  document.addEventListener('visibilitychange', awake);
  if (OS.events) OS.events.on('desktop:envReady', awake);
  OS.power = Object.freeze({ sleep: sleep, check: check, canStayAwake: function () { return !!navigator.wakeLock; } });
})();
