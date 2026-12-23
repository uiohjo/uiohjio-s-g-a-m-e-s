/*
 * Uiohjo OS — Screen capture (Milestone 7, F8).
 *
 * window.BYOG_OS_KERNEL.capture (OS.capture):
 *   supported() / canRecord()   what this browser offers (phones usually offer neither)
 *   screenshot()                one picture, saved as /Pictures/Screenshot <date>.png
 *   record() / stop()           a recording, saved as /Pictures/Recording <date>.webm (or .mp4)
 *   recording()                 true while one runs. Event: capture:changed
 *
 * The browser always asks which screen, window or tab to share. Nothing is captured without that answer.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.capture || !OS.events) return;
  var FILE_MAX = 64 * 1024 * 1024;  // same limit as Files
  var HARD_MAX = 500 * 1024 * 1024; // a recording is kept in memory until it stops
  var DIR = '/Pictures';
  var busy = false, rec = null, bar = null;

  function supported() { return !!(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function'); }
  function format() {
    if (typeof window.MediaRecorder !== 'function') return '';
    return ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'].filter(function (t) { return MediaRecorder.isTypeSupported(t); })[0] || '';
  }
  function canRecord() { return supported() && !!format(); }
  function wait(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function stamp() {
    var d = new Date();
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + pad(d.getMinutes()) + pad(d.getSeconds());
  }
  function say(title, body, actions) { OS.notify.push({ appId: 'capture', title: title, body: body, actions: actions }); }
  function failed(e) {
    if (e && (e.name === 'NotAllowedError' || e.name === 'AbortError')) say('Nothing was captured', 'No screen was shared. If you did pick one, allow screen recording for your browser in your device\u2019s settings.');
    else say('Couldn\u2019t capture the screen', e && e.message || 'Something went wrong.');
  }
  function unsupported() { say('Screen capture isn\u2019t available', 'This browser can\u2019t capture the screen. Use your device\u2019s own screenshot or recording buttons.'); }
  function end(stream) { stream.getTracks().forEach(function (t) { t.stop(); }); }

  function toDevice(blob, name) {
    var a = document.createElement('a'), url = URL.createObjectURL(blob);
    a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 60000);
  }
  function save(blob, name, title) {
    var FS = window.__byogOSFS;
    return new Promise(function (resolve, reject) {
      if (blob.size > FILE_MAX) { reject(new Error('It is too big for Files (the limit is 64 MB).')); return; }
      var r = new FileReader();
      r.onload = function () { resolve(String(r.result)); };
      r.onerror = function () { reject(new Error('It couldn\u2019t be read.')); };
      r.readAsDataURL(new Blob([blob], { type: blob.type.split(';')[0] })); // a codec list would confuse Files
    }).then(function (data) {
      return Promise.resolve(FS.exists(DIR) || FS.mkdir(DIR)).then(function () { return FS.create(FS.uniqueName(DIR, name), data, blob.type.split(';')[0]); });
    }).then(function (n) {
      say(title, n.path.split('/').pop() + ' is in Pictures.', [{ label: 'Open', open: 'photos', args: { path: n.path } }, { label: 'Show in Files', open: 'files', args: { path: DIR } }]);
      return n.path;
    }, function (e) {
      toDevice(blob, name); // never lose it
      say(title, (e && e.message || 'It couldn\u2019t be saved in Files.') + ' It was downloaded to your device instead.');
      return null;
    });
  }

  function screenshot() {
    if (!supported()) { unsupported(); return Promise.resolve(null); }
    if (busy) return Promise.resolve(null);
    busy = true;
    var stream;
    return navigator.mediaDevices.getDisplayMedia({ video: true, audio: false, selfBrowserSurface: 'include' }).then(function (s) {
      stream = s;
      var v = document.createElement('video');
      v.muted = true; v.playsInline = true; v.srcObject = s;
      return v.play().then(function () { return wait(450); }).then(function () { // lets the browser's own chooser disappear first
        if (!v.videoWidth) throw new Error('The shared screen sent no picture.');
        var c = document.createElement('canvas');
        c.width = v.videoWidth; c.height = v.videoHeight;
        c.getContext('2d').drawImage(v, 0, 0);
        v.srcObject = null;
        return new Promise(function (ok, no) { c.toBlob(function (b) { if (b) ok(b); else no(new Error('The picture couldn\u2019t be made.')); }, 'image/png'); });
      });
    }).then(function (blob) {
      end(stream);
      return save(blob, 'Screenshot ' + stamp() + '.png', 'Screenshot saved');
    }).catch(function (e) { if (stream) end(stream); failed(e); return null; }).then(function (p) { busy = false; return p; });
  }

  // ===================== Recording =====================
  function clock() {
    var s = Math.floor((Date.now() - rec.start) / 1000);
    return pad(Math.floor(s / 60)) + ':' + pad(s % 60);
  }
  function showBar(on) {
    if (bar) { clearInterval(bar._t); bar.remove(); bar = null; }
    if (!on) return;
    bar = document.createElement('div');
    bar.id = 'byog-os-rec'; bar.className = 'byog-os-rec'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Screen recording');
    var dot = document.createElement('span'), time = document.createElement('span'), b = document.createElement('button');
    dot.className = 'byog-os-rec-dot'; time.className = 'byog-os-rec-time'; time.textContent = '00:00';
    b.type = 'button'; b.className = 'byog-os-btn'; b.textContent = 'Stop recording';
    b.addEventListener('click', stop);
    [dot, time, b].forEach(function (x) { bar.appendChild(x); });
    document.body.appendChild(bar);
    bar._t = setInterval(function () { if (rec) time.textContent = clock(); }, 500);
  }
  function leaving(e) { e.preventDefault(); e.returnValue = ''; }
  function changed() { OS.events.emit('capture:changed', { recording: !!rec }); }

  function record() {
    if (!canRecord()) { unsupported(); return Promise.resolve(false); }
    if (busy || rec) return Promise.resolve(false);
    busy = true;
    return navigator.mediaDevices.getDisplayMedia({ video: true, audio: true, selfBrowserSurface: 'include' }).then(function (stream) {
      var m;
      try { m = new MediaRecorder(stream, { mimeType: format(), videoBitsPerSecond: 2500000 }); } catch (e) { end(stream); throw e; }
      var parts = [], size = 0, name = 'Recording ' + stamp();
      m.ondataavailable = function (e) { if (e.data && e.data.size) { parts.push(e.data); size += e.data.size; if (size > HARD_MAX) stop(); } };
      m.onstop = function () {
        var type = (m.mimeType || format()).split(';')[0];
        end(stream); rec = null; showBar(false); window.removeEventListener('beforeunload', leaving); changed();
        if (size) save(new Blob(parts, { type: type }), name + (type === 'video/mp4' ? '.mp4' : '.webm'), 'Recording saved');
        else failed(new Error('The recording was empty.'));
      };
      stream.getVideoTracks()[0].addEventListener('ended', stop); // "Stop sharing" in the browser
      rec = { m: m, start: Date.now() };
      try { m.start(1000); } catch (e) { rec = null; end(stream); throw e; }
      window.addEventListener('beforeunload', leaving);
      showBar(true); changed();
      if (OS.a11y) OS.a11y.announce('Screen recording started');
      return true;
    }).catch(function (e) { failed(e); return false; }).then(function (ok) { busy = false; return ok; });
  }
  function stop() { if (rec && rec.m.state !== 'inactive') rec.m.stop(); }

  if (OS.notify) OS.notify.registerSource({ id: 'capture', title: 'Screen capture', icon: OS.icons.capture });
  if (OS.keys) {
    OS.keys.registerCommand({ id: 'os.screenshot', title: 'Take a screenshot', category: 'System', defaultChord: 'Alt+Shift+S', scope: 'global', run: function () { screenshot(); } });
    OS.keys.registerCommand({ id: 'os.screenRecord', title: 'Start or stop screen recording', category: 'System', defaultChord: 'Alt+Shift+V', scope: 'global', run: function () { if (rec) stop(); else record(); } });
  }
  OS.capture = Object.freeze({ supported: supported, canRecord: canRecord, screenshot: screenshot, record: record, stop: stop, recording: function () { return !!rec; } });
})();
