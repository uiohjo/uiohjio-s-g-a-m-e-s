/*
 * Uiohjo OS — passcode lock and safe opening (Milestone 9: K3, K7, K8): window.BYOG_OS_KERNEL.security (OS.security).
 *
 *   lock() / isLocked() / hasPasscode()   cover the desktop until the passcode is typed
 *   inspect(name, data, mime, size)       what is suspicious about a file, as sentences; [] is nothing
 *   vet(files)                            asks about suspicious files on their way in, returns the ones to keep
 *   mayRun(node) / mayDownload(node)      asks before a web page's own code runs, or a suspicious file leaves
 *   view(node)                            shows a web page without code, links or anything from outside
 *   openOutside(url)                      asks before a new browser tab opens
 *
 * The lock covers the screen; it does not encrypt anything. Whoever can use the browser's developer tools gets past it.
 * The passcode is kept as a salted PBKDF2 hash on this device only: never in a preference, which would sync it or
 * put it in a restore point.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.security || !OS.prefs) return;
  var P = OS.prefs, KEY = 'byog-os-passcode', TRIES = 'byog-os-passcode-tries', SIGNAL = 'byog-os-lock-now', OPEN = 'byog-os-unlocked', ALLOWED = 'byog-os-allowed-files';
  var ROUNDS = 310000, MIN = 4, FREE = 5, RELOAD = 60000;
  P.define('security.askHtml', { type: 'boolean', scope: 'deviceLocal', default: true });
  P.define('security.askLinks', { type: 'boolean', scope: 'deviceLocal', default: true });
  P.define('security.linkSites', { type: 'array', scope: 'deviceLocal', default: [] });

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function get(s, k) { try { return s.getItem(k); } catch (e) { return null; } }
  function put(s, k, v) { try { if (v == null) s.removeItem(k); else s.setItem(k, v); return true; } catch (e) { return false; } }
  function read(k) { try { return JSON.parse(get(localStorage, k)); } catch (e) { return null; } }
  function base(p) { return String(p).split('/').pop(); }
  function user() { var a = window.BYOGAccounts, u = a && a.user && a.user(); return u && u.username || ''; }

  // ===================== K3: the passcode =====================
  function canHash() { return !!(window.crypto && crypto.subtle && crypto.getRandomValues); }
  function hex(b) { return Array.prototype.map.call(new Uint8Array(b), function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  function unhex(s) { return new Uint8Array((String(s).match(/../g) || []).map(function (x) { return parseInt(x, 16); })); }
  function derive(code, salt, rounds) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(code.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']).then(function (k) {
      return crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations: rounds }, k, 256);
    }).then(hex);
  }
  function hasPasscode() { return !!get(localStorage, KEY); } // damaged counts as set: it must not open the desktop
  function setPasscode(code) {
    var salt = hex(crypto.getRandomValues(new Uint8Array(16)));
    return derive(code, salt, ROUNDS).then(function (hash) {
      if (!put(localStorage, KEY, JSON.stringify({ v: 1, salt: salt, rounds: ROUNDS, hash: hash }))) throw new Error('This browser could not keep the passcode, so nothing changed.');
      put(localStorage, TRIES, null);
    });
  }
  function clearPasscode() { put(localStorage, KEY, null); put(localStorage, TRIES, null); put(sessionStorage, OPEN, null); }
  // After five wrong tries each further one costs a wait: 30 seconds, doubling up to 15 minutes. It outlives a reload.
  function waitLeft() { var t = read(TRIES); return t && t.until ? Math.max(0, Math.min(t.until - Date.now(), 900000)) : 0; }
  function check(code) {
    var rec = read(KEY);
    if (waitLeft()) return Promise.resolve(false);
    // Counted before the slow part, so closing the page or a second tab does not give free tries.
    var n = ((read(TRIES) || {}).n || 0) + 1;
    put(localStorage, TRIES, JSON.stringify({ n: n, until: n < FREE ? 0 : Date.now() + Math.min(900000, 30000 * Math.pow(2, n - FREE)) }));
    if (!rec || !rec.salt || !(rec.rounds > 0)) return Promise.resolve(false);
    return derive(code, rec.salt, rec.rounds).then(function (x) { if (x !== rec.hash) return false; put(localStorage, TRIES, null); return true; });
  }
  function waitText(ms) { var s = Math.ceil(ms / 1000); return 'Too many wrong tries. Wait ' + (s > 90 ? Math.ceil(s / 60) + ' minutes' : s + ' second' + (s === 1 ? '' : 's')) + '.'; }

  // ===================== K3: the lock =====================
  var locked = false, el = null, input = null, msg = null, go = null, ticker = null, shut = [], watcher = null;
  function close() { // nothing behind the lock can be reached with Tab, a click or a screen reader
    Array.prototype.forEach.call(document.body.children, function (c) {
      if (c === el || c.id === 'byog-os-w10-lock' || c.inert || /^(SCRIPT|STYLE|LINK)$/.test(c.tagName)) return;
      c.inert = true; shut.push(c);
    });
  }
  function tell(text) { msg.textContent = text || ''; }
  function tick() {
    var ms = waitLeft();
    input.disabled = go.disabled = ms > 0;
    if (ms) { var t = waitText(ms); if (msg.textContent !== t) tell(t); }
    else if (ticker) { clearInterval(ticker); ticker = null; tell(''); focus(); }
  }
  function hold() { if (waitLeft() && !ticker) ticker = setInterval(tick, 1000); tick(); }
  function focus() { if (locked && input && !input.disabled) input.focus({ preventScroll: true }); }
  function build() {
    el = h('div', 'byog-os-passcode'); el.id = 'byog-os-passcode';
    el.setAttribute('role', 'dialog'); el.setAttribute('aria-modal', 'true'); el.setAttribute('aria-label', 'Locked');
    var card = h('form', 'byog-os-passcode-card'), row = h('div', 'byog-os-passcode-row'), pic = h('div', 'byog-os-passcode-pic');
    pic.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + OS.icons.lock + '</svg>';
    input = h('input', 'byog-os-passcode-in'); input.type = 'password'; input.autocomplete = 'off'; input.placeholder = 'Passcode'; input.setAttribute('aria-label', 'Passcode'); input.id = 'byog-os-passcode-in';
    go = h('button', 'byog-os-passcode-go'); go.type = 'submit'; go.setAttribute('aria-label', 'Unlock');
    go.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + OS.icons.arrowRight + '</svg>';
    msg = h('p', 'byog-os-passcode-msg'); msg.setAttribute('role', 'alert');
    var lost = h('button', 'byog-os-passcode-lost', 'I forgot my passcode'); lost.type = 'button';
    lost.addEventListener('click', forgot);
    row.appendChild(input); row.appendChild(go);
    [pic, h('h2', '', user() || 'Locked'), row, msg, lost].forEach(function (x) { card.appendChild(x); });
    card.addEventListener('submit', function (e) {
      e.preventDefault();
      var code = input.value;
      if (!code || go.disabled) return;
      if (!canHash()) { tell('This browser can\u2019t check the passcode here. Open the site with https.'); return; }
      go.disabled = true; tell('Checking\u2026');
      check(code).then(function (ok) {
        go.disabled = false; input.value = '';
        if (ok) { unlock(); return; }
        tell('That passcode is wrong.'); hold(); focus();
      }, function () { go.disabled = false; tell('The passcode could not be checked. Try again.'); });
    });
    el.appendChild(card);
    document.body.appendChild(el);
  }
  function lock(quiet) {
    if (!hasPasscode()) return false;
    if (!quiet) put(localStorage, SIGNAL, String(Date.now())); // other tabs lock too
    put(sessionStorage, OPEN, null);
    if (locked) return true;
    locked = true;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    if (document.fullscreenElement && document.exitFullscreen) document.exitFullscreen().catch(function () {});
    if (el) el.remove();
    build();
    document.body.classList.add('byog-os-locked');
    close();
    watcher = new MutationObserver(close); watcher.observe(document.body, { childList: true });
    if (OS.studio) OS.studio.applyLock();
    hold(); setTimeout(focus, 0);
    return true;
  }
  function unlock() {
    if (!locked) return;
    locked = false;
    if (watcher) watcher.disconnect();
    clearInterval(ticker); ticker = null;
    shut.forEach(function (c) { c.inert = false; }); shut = [];
    document.body.classList.remove('byog-os-locked');
    el.remove(); el = null;
    var f = document.querySelector('.byog-os-win.is-active, #byog-os-start-btn');
    if (f && f.focus) f.focus({ preventScroll: true });
  }
  // A reload keeps the desktop open; coming back later, or a tab the browser restores, asks again.
  function guard() {
    var at = +get(sessionStorage, OPEN);
    if (hasPasscode() && !(at && Math.abs(Date.now() - at) < RELOAD)) lock(true);
  }
  function relock() { put(sessionStorage, OPEN, null); }
  window.addEventListener('pagehide', function () {
    if (hasPasscode() && !locked && document.body.classList.contains('byog-os-desk')) put(sessionStorage, OPEN, String(Date.now()));
  });
  window.addEventListener('pageshow', function (e) { if (e.persisted && document.body.classList.contains('byog-os-desk')) guard(); });
  window.addEventListener('storage', function (e) {
    if (!document.body.classList.contains('byog-os-desk')) return;
    if (e.key === SIGNAL && e.newValue) OS.power.sleep(true);
    if (e.key === KEY && !e.newValue) unlock(); // turned off in a tab that was open
    if (e.key === TRIES && locked) hold();
  });
  // Shortcuts of the desktop must not work behind the lock; typing in the box still does.
  ['keydown', 'keyup', 'keypress'].forEach(function (t) { window.addEventListener(t, function (e) { if (locked) e.stopPropagation(); }, true); });

  function forgot() {
    var name = user(), host = h('div', 'byog-os-passcode-dlg'), choices = [];
    el.appendChild(host);
    if (name) choices.push({ id: 'account', label: 'Use my account password', primary: true });
    choices.push({ id: 'erase', label: 'Erase this browser', danger: true }, { id: 'cancel', label: 'Cancel' });
    function end(text) { host.remove(); tell(text); focus(); }
    ask(host, { title: 'Forgot your passcode?', choices: choices, text: (name ? 'The password of the account \u201c' + name + '\u201d also unlocks this device. ' : 'You are not signed in, so there is no other way to unlock. ') +
      'Erasing removes the files, games, saves and settings kept in this browser, and the passcode.' + (name ? ' Your account keeps its synced copy.' : ' They can\u2019t be brought back.') }).then(function (x) {
      if (x === 'account') return ask(host, { title: 'Account password', text: 'For ' + name + '.', value: '', type: 'password', ok: 'Unlock' }).then(function (pw) {
        if (!pw) { end(''); return; }
        return window.BYOGAccounts.request('/login', 'POST', { username: name, password: pw }).then(function (r) {
          if (!r.ok) { end(r.data.error || 'That did not work.'); return; }
          clearPasscode(); unlock();
          if (window.__byogOSDesk) window.__byogOSDesk.notify('Passcode removed', 'Set a new one in Settings, Privacy.');
        }, function () { end('Your account can\u2019t be reached. Check your connection.'); });
      });
      if (x === 'erase') return ask(host, { title: 'Erase this browser?', text: 'Type ERASE to confirm.', value: '', ok: 'Erase' }).then(function (v) {
        if (String(v || '').trim().toUpperCase() !== 'ERASE') { end('Nothing was erased.'); return; }
        return OS.care.resetDevice().catch(function (e) { end(e.message); });
      });
      end('');
    });
  }
  function ask(host, o) { return OS.appKit.dialog({ body: host }, o); }

  // Questions that belong to no window: opening a file can start on the desktop, in Start or in search.
  function askOver(o) {
    var host = h('div', 'byog-os-askhost'), was = document.activeElement;
    host.id = 'byog-os-ask'; document.body.appendChild(host);
    host.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key !== 'Tab') return;
      var all = host.querySelectorAll('button, input, iframe'), a = all[0], z = all[all.length - 1];
      if (e.shiftKey && document.activeElement === a) { e.preventDefault(); z.focus(); } else if (!e.shiftKey && document.activeElement === z) { e.preventDefault(); a.focus(); }
    });
    return ask(host, o).then(function (x) { host.remove(); if (was && was.isConnected) was.focus({ preventScroll: true }); return x; });
  }

  // ===================== K8: suspicious files =====================
  var PROGRAM = /\.(exe|msi|msix|appx|com|scr|pif|cpl|bat|cmd|ps1|psm1|vbs|vbe|jse|wsf|wsh|hta|msc|reg|inf|lnk|url|scf|jar|app|dmg|pkg|command|deb|rpm|appimage|run|apk|ipa|iso|img|vhdx?|chm|docm|xlsm|pptm|dotm|xltm|xlam)$/i;
  var DOUBLE = /\.(pdf|docx?|xlsx?|pptx?|txt|rtf|csv|jpe?g|png|gif|webp|mp3|mp4|mov|zip)\s*\.([a-z0-9]{2,8})$/i;
  var ACTIVE = /^(html?|xhtml|svg|js|mjs|sh|py)$/i;
  var HIDDEN = /[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]|\s{3,}\.[^.]+$/;
  var BIG = 32 * 1024 * 1024;
  function text(data) { // the file's own characters, whichever way Files keeps it
    data = String(data || '');
    if (!/^data:/.test(data)) return data;
    var i = data.indexOf(','), raw = data.slice(i + 1);
    try { return /;base64/.test(data.slice(0, i)) ? atob(raw) : decodeURIComponent(raw); } catch (e) { return ''; }
  }
  function inspect(name, data, mime, size) {
    var out = [], end = (/\.([^.]+)$/.exec(name) || [])[1] || '', two = DOUBLE.exec(name), body = text(data), start = body.slice(0, 512).replace(/^[\ufeff\u00ef\u00bb\u00bf\s]+/, '');
    if (HIDDEN.test(name)) out.push('Its name has hidden characters or spaces that can disguise what it is.');
    if (PROGRAM.test(name)) out.push('.' + end.toLowerCase() + ' files can run programs or change settings on a computer.');
    if (two && (PROGRAM.test(name) || ACTIVE.test(two[2]))) out.push('It looks like a .' + two[1].toLowerCase() + ' file, but it is really a .' + two[2].toLowerCase() + ' file.');
    if (!PROGRAM.test(name) && (/^MZ[\s\S]{60}/.test(start) && !/^text\//.test(mime || '') || /^\x7fELF/.test(start) || /^(\xcf\xfa\xed\xfe|\xce\xfa\xed\xfe)/.test(start))) out.push('It is really a computer program, whatever its name says.');
    if (!/^(html?|xhtml|svg|xml|js|mjs|css|md|txt|php|vue|json|log|eml|mht(ml)?)$/i.test(end) && /^(<!doctype html|<html|<script)/i.test(start)) out.push('It is really a web page, whatever its name says.');
    if ((/^svg$/i.test(end) || /svg/.test(mime || '')) && /<script|<foreignObject|\son\w+\s*=|javascript:/i.test(body)) out.push('This picture has code in it. Uiohjo OS does not run it, but a browser that opens the file would.');
    if ((size || body.length) > BIG) out.push('It is very big (' + OS.appKit.fmtSize(size || body.length) + ') and may slow the desktop down.');
    return out;
  }
  function bullets(list) { return list.map(function (x) { return '\u2022 ' + x; }).join('\n'); }
  function look(file) {
    return new Promise(function (done) {
      var svg = /\.svg$/i.test(file.name) || /svg/.test(file.type), r = new FileReader();
      r.onload = function () { done(inspect(file.name, r.result, file.type, file.size)); };
      r.onerror = function () { done(inspect(file.name, '', file.type, file.size)); };
      r.readAsDataURL(svg ? file : file.slice(0, 1024, file.type));
    });
  }
  function vet(files) {
    files = Array.prototype.slice.call(files || []);
    return Promise.all(files.map(look)).then(function (all) {
      var bad = files.filter(function (f, i) { return all[i].length; }), one = bad.length === 1;
      if (!bad.length) return files;
      var lines = files.map(function (f, i) { return all[i].length ? (one ? '' : f.name + '\n') + bullets(all[i]) : ''; }).filter(Boolean), more = lines.length - 5;
      return askOver({ title: one ? 'Keep ' + bad[0].name + '?' : 'Keep these ' + bad.length + ' files?', text: lines.slice(0, 5).join('\n\n') + (more > 0 ? '\n\nand ' + more + ' more' : '') + '\n\nKeep ' + (one ? 'it' : 'them') + ' only if you trust where ' + (one ? 'it' : 'they') + ' came from.',
        choices: [{ id: 'no', label: one ? 'Leave it out' : 'Leave them out', primary: true }, { id: 'yes', label: 'Keep anyway', danger: true }] }).then(function (x) {
        return x === 'yes' ? files : files.filter(function (f) { return bad.indexOf(f) === -1; });
      });
    });
  }
  function mayDownload(n) {
    var why = inspect(base(n.path), n.data, n.mime);
    if (!why.length) return Promise.resolve(true);
    return askOver({ title: 'Download ' + base(n.path) + '?', text: bullets(why) + '\n\nOn your device it is no longer in a closed frame.', choices: [{ id: 'no', label: 'Don\u2019t download', primary: true }, { id: 'yes', label: 'Download anyway', danger: true }] }).then(function (x) { return x === 'yes'; });
  }

  // ===================== K7: web pages and links =====================
  function allowed() { var l = read(ALLOWED); return Array.isArray(l) ? l : []; }
  // Remembered by content, so a file that changes is asked about again.
  function mark(n) { return canHash() ? crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(n.data || ''))).then(hex) : Promise.resolve(''); }
  function mayRun(n) {
    if (!P.get('security.askHtml')) return Promise.resolve(true);
    return mark(n).then(function (id) {
      if (id && allowed().indexOf(id) !== -1) return true;
      var why = inspect(base(n.path), n.data, n.mime);
      return askOver({ title: 'Play ' + base(n.path) + '?', text: (why.length ? bullets(why) + '\n\n' : '') + 'This file is a web page with its own code. It runs in a closed frame, so it can\u2019t read your files, account or settings, but it can show anything and use the internet.\n\nPlay it if you trust it. You are asked once, and again if the file changes.',
        choices: [{ id: 'yes', label: 'Play', primary: true }, { id: 'view', label: 'View without code' }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) {
        if (x === 'view') view(n);
        if (x === 'yes' && id) put(localStorage, ALLOWED, JSON.stringify([id].concat(allowed()).slice(0, 300)));
        return x === 'yes';
      });
    });
  }
  // For a frame with sandbox="": no scripts, forms, popups or access to this page. The policy stops requests to other
  // sites, and links lose their address because a frame may still navigate itself.
  function still(html) {
    var d = new DOMParser().parseFromString(String(html || ''), 'text/html');
    Array.prototype.forEach.call(d.querySelectorAll('script, iframe, frame, object, embed, base, link, meta[http-equiv]'), function (x) { x.remove(); });
    Array.prototype.forEach.call(d.querySelectorAll('*'), function (x) { if (/^(a|area)$/i.test(x.localName)) { x.removeAttribute('href'); x.removeAttribute('xlink:href'); x.removeAttribute('target'); } });
    var m = d.createElement('meta');
    m.setAttribute('http-equiv', 'Content-Security-Policy');
    m.setAttribute('content', 'default-src \'none\'; img-src data:; media-src data:; font-src data:; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'');
    d.head.insertBefore(m, d.head.firstChild);
    return '<!doctype html>' + d.documentElement.outerHTML;
  }
  function frame(html, title) {
    var f = h('iframe'); f.setAttribute('sandbox', ''); f.title = title; f.referrerPolicy = 'no-referrer'; f.srcdoc = still(html);
    return f;
  }
  function view(n) {
    var o = { title: base(n.path), text: 'Shown without its code, links or anything from the internet, so it can look unfinished.', choices: [{ id: 'cancel', label: 'Close', primary: true }] };
    var p = askOver(o), card = document.querySelector('#byog-os-ask .byog-os-dlg-card');
    card.classList.add('byog-os-safeview');
    card.insertBefore(frame(text(n.data) === n.data ? n.data : utf8(text(n.data)), 'Contents of ' + base(n.path)), card.lastChild);
    return p;
  }
  function utf8(s) { try { return decodeURIComponent(escape(s)); } catch (e) { return s; } }
  function openOutside(url) {
    var u; try { u = new URL(url); } catch (e) { return Promise.resolve(false); }
    if (!/^https?:$/.test(u.protocol)) return Promise.resolve(false);
    function open() { window.open(u.href, '_blank', 'noopener,noreferrer'); return true; }
    var sites = P.get('security.linkSites');
    if (!P.get('security.askLinks') || sites.indexOf(u.host) !== -1) return Promise.resolve(open());
    var o = { title: 'Leave Uiohjo OS?', text: 'This opens in a new tab of your own browser:\n' + (u.href.length > 200 ? u.href.slice(0, 200) + '\u2026' : u.href) + (u.protocol === 'http:' ? '\n\nThe connection to this site is not encrypted.' : ''), check: 'Don\u2019t ask again for ' + u.host, choices: [{ id: 'yes', label: 'Open', primary: true }, { id: 'cancel', label: 'Cancel' }] };
    return askOver(o).then(function (x) {
      if (x !== 'yes') return false;
      if (o.checked) P.set('security.linkSites', [u.host].concat(sites).slice(0, 100));
      return open();
    });
  }
  function forgetAllowed() { put(localStorage, ALLOWED, null); P.set('security.linkSites', []); }

  // ===================== Settings =====================
  function passcodeUI(box, ctx) {
    var note = h('p', 'byog-os-set-note'), row = h('div', 'byog-os-set-row'), set = h('button', 'byog-os-btn byog-os-btn--ghost'), off = h('button', 'byog-os-btn byog-os-btn--ghost', 'Turn off'), now = h('button', 'byog-os-btn byog-os-btn--ghost', 'Lock now');
    [set, off, now].forEach(function (b) { b.type = 'button'; row.appendChild(b); });
    set.id = 'byog-os-set-passcode'; off.id = 'byog-os-set-passcode-off'; now.id = 'byog-os-set-locknow';
    function paint() {
      var on = hasPasscode();
      note.textContent = !canHash() ? 'This browser can\u2019t protect a passcode here. Open the site with https.' : (on ? 'The passcode is on. ' : 'The passcode is off. ') +
        'It covers the desktop when you lock it, after the quiet time under Power and sleep, and when you come back. It stays on this device. It hides your files but does not encrypt them, and the classic site stays open.';
      set.textContent = on ? 'Change passcode' : 'Set a passcode'; set.disabled = !canHash(); off.hidden = now.hidden = !on;
    }
    function old() {
      if (!hasPasscode()) return Promise.resolve(true);
      if (waitLeft()) { ctx.fail(new Error(waitText(waitLeft()))); return Promise.resolve(false); }
      return OS.appKit.dialog(ctx.app, { title: 'Current passcode', value: '', type: 'password', ok: 'Next' }).then(function (v) {
        if (v == null) return false;
        return check(v).then(function (ok) { if (!ok) ctx.fail(new Error('That passcode is wrong, so nothing changed.')); return ok; });
      });
    }
    function choose() {
      return OS.appKit.dialog(ctx.app, { title: 'New passcode', text: 'At least ' + MIN + ' numbers or letters. Longer is safer.', value: '', type: 'password', ok: 'Next' }).then(function (a) {
        if (a == null) return;
        if (a.length < MIN) throw new Error('Nothing changed. Use at least ' + MIN + ' numbers or letters.');
        return OS.appKit.dialog(ctx.app, { title: 'Type it again', value: '', type: 'password', ok: 'Save' }).then(function (b) {
          if (b == null) return;
          if (a !== b) throw new Error('Nothing changed, because the two were not the same.');
          var first = !hasPasscode();
          return setPasscode(a).then(function () {
            var idle = first && !P.get('power.sleep');
            if (idle) P.set('power.sleep', 10);
            window.__byogOSDesk.notify('Passcode saved', idle ? 'The desktop now locks after 10 quiet minutes. You can change that under System, Power and sleep.' : 'Use it the next time this device is locked.');
          });
        });
      });
    }
    set.addEventListener('click', function () { old().then(function (ok) { if (ok) return choose(); }).catch(ctx.fail).then(paint); });
    off.addEventListener('click', function () { old().then(function (ok) { if (ok) clearPasscode(); }).catch(ctx.fail).then(paint); });
    now.addEventListener('click', function () { OS.power.sleep(); });
    paint(); box.appendChild(note); box.appendChild(row);
  }

  if (OS.keys && OS.keys.registerCommand) OS.keys.registerCommand({ id: 'os.lock', title: 'Lock', category: 'System', defaultChord: 'Alt+L', scope: 'global', allowInInput: true, run: function () { OS.power.sleep(); } });
  OS.security = Object.freeze({
    lock: lock, isLocked: function () { return locked; }, hasPasscode: hasPasscode, guard: guard, relock: relock, focus: focus, passcodeUI: passcodeUI,
    inspect: inspect, vet: vet, mayRun: mayRun, mayDownload: mayDownload, frame: frame, view: view, openOutside: openOutside, forgetAllowed: forgetAllowed
  });
})();
