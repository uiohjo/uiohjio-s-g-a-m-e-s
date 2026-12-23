/*
 * BYOG accounts: signed-in devices and recovery codes (Milestone 9: K5, K13).
 * Draws both lists for the account panel (js/byog-accounts.js) and for Settings on the desktop.
 *
 * window.BYOGAccountSafety:
 *   devices(box, kit)  codes(box, kit)   fill `box`, and give a function that reads the server again
 *   kit: { note, button, main, input } are class names, so each place keeps its own look
 *
 * Codes are shown once and never stored here. Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';
  var OFFLINE = 'Could not reach the account server. Try again later.';
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  function api() { return window.BYOGAccounts; }
  function button(cls, text, fn) { var b = el('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function has(feature) { var a = api(); return !!(a && a.features && a.features().indexOf(feature) !== -1); }
  function locale() { var OS = window.BYOG_OS_KERNEL; return OS && OS.time && document.body.classList.contains('byog-os-desk') ? OS.time.locale() : undefined; }
  function day(sec) {
    var d = new Date(sec * 1000), n = new Date(), gap = Math.round((new Date(n.getFullYear(), n.getMonth(), n.getDate()) - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / 864e5);
    return gap <= 0 ? 'today' : gap === 1 ? 'yesterday' : d.toLocaleDateString(locale(), { year: 'numeric', month: 'short', day: 'numeric' });
  }
  // What stands there when there is nothing to show: '' when the list can be read.
  function why(feature) {
    var a = api();
    if (!a) return 'Accounts aren\u2019t available right now.';
    if (!a.user()) return 'Sign in to use this.';
    return has(feature) ? '' : 'The account server doesn\u2019t offer this yet.';
  }
  function note(kit, text, bad) { var p = el('p', kit.note, text); if (bad) p.setAttribute('role', 'alert'); return p; }

  // One reader for both lists. A slow answer never replaces a newer one, or another account's.
  function reader(box, kit, feature, path, draw) {
    var turn = 0;
    return function read(said) {
      var mine = ++turn, no = why(feature), who = !no && api().user();
      if (no) { box.replaceChildren(note(kit, no)); return Promise.resolve(); }
      if (!box.firstChild) box.appendChild(note(kit, 'Loading\u2026'));
      function current() { return mine === turn && api().user() === who; }
      return api().request(path).then(function (r) {
        if (!current()) return;
        if (r.ok) draw(r.data, typeof said === 'string' ? said : '');
        else box.replaceChildren(note(kit, r.data.error || 'That did not work. Try again.', true));
      }, function () { if (current()) box.replaceChildren(note(kit, OFFLINE, true)); });
    };
  }

  function devices(box, kit) {
    box.classList.add('byog-safe');
    var read = reader(box, kit, 'devices', '/sessions', function (data, said) {
      var list = el('ul', 'byog-safe-list'), status = note(kit, said);
      status.setAttribute('role', 'status'); status.tabIndex = -1;
      (data.sessions || []).forEach(function (d) {
        var li = el('li', 'byog-safe-device'), text = el('div');
        text.appendChild(el('strong', '', d.name));
        text.appendChild(note(kit, (d.current ? 'This device' : d.lastSeen ? 'Last used ' + day(d.lastSeen) : 'Not used lately') + '. Signed in ' + day(d.createdAt) + '.'));
        li.appendChild(text);
        if (!d.current) {
          var b = button(kit.button, 'Sign out', function () {
            b.disabled = true;
            api().request('/sessions/revoke', 'POST', { id: d.id }).then(function (r) {
              return read(r.ok ? d.name + ' was signed out. Files already on it stay there.' : r.data.error || 'That did not work. Try again.');
            }, function () { b.disabled = false; status.textContent = OFFLINE; }).then(function () { var s = box.querySelector('[role="status"]'); if (s) s.focus({ preventScroll: true }); });
          });
          b.setAttribute('aria-label', 'Sign out ' + d.name);
          li.appendChild(b);
        }
        list.appendChild(li);
      });
      box.replaceChildren(list, status, note(kit, 'A device you don\u2019t know? Sign it out and change your password.'));
    });
    read();
    return read;
  }

  function codes(box, kit) {
    var showing = false;
    box.classList.add('byog-safe');
    var read = reader(box, kit, 'recovery', '/recovery', function (s) {
      var form = el('form', 'byog-safe-form'), err = note(kit, '', true), pw = el('input', kit.input), go = el('button', kit.main, s.total ? 'Make new codes' : 'Make recovery codes');
      form.appendChild(note(kit, 'If you forget your password, a recovery code lets you choose a new one. Without a password or a code, nobody can open the account again.'));
      form.appendChild(note(kit, s.total ? 'You have ' + s.left + ' of ' + s.total + ' codes left, made ' + day(s.createdAt) + '. New codes cancel the old ones.' : 'You have no recovery codes yet.'));
      pw.type = 'password'; pw.maxLength = 200; pw.autocomplete = 'current-password'; pw.placeholder = 'Your password'; pw.setAttribute('aria-label', 'Your password');
      go.type = 'submit'; err.hidden = true;
      [pw, go, err].forEach(function (x) { form.appendChild(x); });
      function fail(t) { err.textContent = t; err.hidden = false; pw.focus(); }
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!pw.value) { fail('Enter your password.'); return; }
        var who = api().user();
        go.disabled = true;
        api().request('/recovery/create', 'POST', { password: pw.value }).then(function (r) {
          go.disabled = false; pw.value = '';
          if (api().user() !== who) return;
          if (r.ok && r.data.codes) show(r.data.codes, who.username); else fail(r.data.error || 'That did not work. Try again.');
        }, function () { go.disabled = false; pw.value = ''; fail(OFFLINE + ' If new codes were made, the old ones no longer work.'); });
      });
      box.replaceChildren(form);
    });
    function show(list, name) {
      showing = true;
      var ol = el('ol', 'byog-safe-codes'), row = el('div', 'byog-safe-row'), status = note(kit, ''), title = el('strong', '', 'Save these codes now. They are shown only once.');
      status.setAttribute('role', 'status'); title.tabIndex = -1;
      list.forEach(function (c) { ol.appendChild(el('li', '', c)); });
      var text = 'Recovery codes for ' + name + ' on https://sueur.info\r\nMade ' + new Date().toLocaleDateString(locale()) + '. Each code works once. Keep them private, like a password.\r\n\r\n' + list.join('\r\n') + '\r\n';
      row.appendChild(button(kit.main, 'Save as a file', function () {
        var a = el('a'), url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
        a.href = url; a.download = 'uiohjo-recovery-codes.txt'; document.body.appendChild(a); a.click(); a.remove();
        setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
        status.textContent = 'Saved to this device\u2019s downloads. Move it somewhere safe.';
      }));
      row.appendChild(button(kit.button, 'Copy', function () {
        Promise.resolve().then(function () { return navigator.clipboard.writeText(text); }).then(function () { status.textContent = 'Copied.'; }, function () { status.textContent = 'Copying isn\u2019t allowed here. Save them as a file or write them down.'; });
      }));
      row.appendChild(button(kit.button, 'I saved them', function () { showing = false; read(); }));
      box.replaceChildren(title, ol, row, status, note(kit, 'Anyone with your username and one of these codes can get into your account. Keep them off shared devices.'));
      title.focus({ preventScroll: true });
    }
    // Codes on screen stay until the person is done, unless the account changes.
    function again(force) { if (force === true) showing = false; if (!showing) return read(); }
    read();
    return again;
  }

  window.BYOGAccountSafety = Object.freeze({ devices: devices, codes: codes, has: has });
})();
