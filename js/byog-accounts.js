/*
 * BYOG accounts: sign in / create account / sign out (backend feature 1),
 * plus change password, sign out everywhere, delete account, and the
 * account creation date in the signed-in panel.
 *
 * Talks to the accounts Worker in worker/ (see worker/README.md). The session
 * lives in an HttpOnly cookie on the API's domain, so no page script and no game
 * can read it, and nothing is written to this site's localStorage. Games run in
 * the sandboxed iframe (no allow-same-origin), whose requests carry Origin "null",
 * which the API refuses.
 *
 * Off by default: while ACCOUNTS_API below is empty, or the API cannot be
 * reached, this script adds nothing to the page and the site behaves exactly
 * as before.
 *
 * Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  // ===== CONFIG: the accounts API address. Leave '' to keep accounts switched off. =====
  // Example once deployed: 'https://api.sueur.info'
  var ACCOUNTS_API = 'https://api.sueur.info';
  // =====================================================================================

  var API = String(ACCOUNTS_API || '').replace(/\/+$/, '');
  if (!API || typeof fetch !== 'function') return;

  var user = null, features = []; // features: what this account server offers beyond the basics
  var btn, panel, form, nameIn, passIn, errEl, submitBtn, modeBtn, signedInBox, whoEl, createdEl, statusEl;
  var changeForm, curIn, newIn, changeErr, changeBtn, deleteForm, delIn, delErr, delBtn, delLabel;
  var changeToggle, allOut, deleteToggle, changeCancel, deleteCancel, acctErr, mainActions;
  var recoverForm, recName, recCode, recNew, recErr, recBtn, forgotBtn, devicesBox, codesBox, devicesToggle, codesToggle, subBack;
  var mode = 'signin'; // or 'signup'
  // sueur.info and its subdomains can use the HttpOnly cookie. GitHub Pages cannot,
  // because it is a different site, so that copy keeps the session token itself.
  var CROSS_SITE = !(location.hostname === 'sueur.info' || /\.sueur\.info$/.test(location.hostname));
  var TOKEN_KEY = 'byog-account-token';

  function readStoredToken() {
    if (!CROSS_SITE) return '';
    try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  }
  function storeToken(token) {
    if (!CROSS_SITE) return;
    try {
      if (token) localStorage.setItem(TOKEN_KEY, token);
      else localStorage.removeItem(TOKEN_KEY);
    } catch (e) {}
  }

  function request(path, method, body, timeoutMs) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs > 0 ? timeoutMs : 8000) : 0;
    var opts = { method: method || 'GET', credentials: 'include', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined };
    var headers = {};
    if (body instanceof Blob) { // a file for a friend: its bytes as they are
      headers['Content-Type'] = 'application/octet-stream';
      opts.body = body;
    } else if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    var stored = readStoredToken();
    if (stored) headers.Authorization = 'Bearer ' + stored;
    if (headers['Content-Type'] || headers.Authorization) opts.headers = headers;
    var asked = user;
    return fetch(API + path, opts).then(function (res) {
      clearTimeout(timer);
      if (res.ok && res.headers.get('Content-Type') === 'application/octet-stream') return res.blob().then(function (b) { return { ok: true, status: res.status, data: { blob: b } }; });
      return res.json().catch(function () { return {}; }).then(function (data) {
        // Signed out from another device, or expired: every part of the page has to know.
        if (res.status === 401 && data && data.error === 'You are not signed in.' && asked && asked === user) ended();
        return { ok: res.ok, status: res.status, data: data || {} };
      });
    }, function (e) { clearTimeout(timer); throw e; });
  }

  function el(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
  }

  function announce(byServer) {
    try { window.dispatchEvent(new CustomEvent('byog:account', { detail: { user: user, ended: !!byServer } })); } catch (e) {}
  }
  function ended() {
    storeToken('');
    user = null;
    mode = 'signin';
    if (panel) { resetSubForms(); render(); setError('You were signed out. Sign in again.'); }
    announce(true);
  }

  function render() {
    if (user) {
      btn.textContent = '\u{1F464} ' + user.username;
      btn.title = 'Signed in as ' + user.username;
      whoEl.textContent = user.username;
    } else {
      btn.textContent = 'Sign in';
      btn.title = 'Sign in or create an account';
    }
    form.hidden = !!user || !recoverForm.hidden;
    if (user) recoverForm.hidden = true;
    forgotBtn.hidden = features.indexOf('recovery') === -1 || mode === 'signup';
    devicesToggle.hidden = features.indexOf('devices') === -1;
    codesToggle.hidden = features.indexOf('recovery') === -1;
    signedInBox.hidden = !user;
    if (createdEl) {
      var created = user && typeof user.createdAt === 'number' ? new Date(user.createdAt * 1000) : null;
      var ok = created && !isNaN(created.getTime());
      createdEl.textContent = ok ? 'Account created ' + created.toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' }) : '';
      createdEl.hidden = !ok;
    }
    var signup = mode === 'signup';
    submitBtn.textContent = signup ? 'Create account' : 'Sign in';
    modeBtn.textContent = signup ? 'Have an account? Sign in' : 'New here? Create an account';
    passIn.setAttribute('autocomplete', signup ? 'new-password' : 'current-password');
    panel.setAttribute('aria-label', user ? 'Account' : (signup ? 'Create account' : 'Sign in'));
  }

  function setError(msg) {
    errEl.textContent = msg || '';
    errEl.hidden = !msg;
  }

  function open(show) {
    panel.hidden = !show;
    btn.setAttribute('aria-expanded', String(show));
    if (!show) resetSubForms();
    if (show) {
      setError('');
      setAcctError('');
      setStatus('');
      setTimeout(function () { (user ? panel.querySelector('.byog-account-signout') : nameIn).focus(); }, 0);
    }
  }

  function setText(e, msg) {
    if (!e) return;
    e.textContent = msg || '';
    e.hidden = !msg;
  }
  function setChangeError(msg) { setText(changeErr, msg); }
  function setDeleteError(msg) { setText(delErr, msg); }
  function setAcctError(msg) { setText(acctErr, msg); }
  function setStatus(msg) { setText(statusEl, msg); }
  function resetSubForms() {
    if (!changeForm) return;
    changeForm.hidden = true;
    deleteForm.hidden = true;
    recoverForm.hidden = true;
    form.hidden = !!user;
    recCode.value = ''; recNew.value = '';
    setText(recErr, '');
    devicesBox.hidden = codesBox.hidden = subBack.hidden = true;
    devicesBox.replaceChildren(); codesBox.replaceChildren();
    mainActions.hidden = false;
    curIn.value = ''; newIn.value = ''; delIn.value = '';
    var box = deleteForm.querySelector('input[type=checkbox]');
    if (box) box.checked = false;
    delBtn.disabled = true;
    setChangeError('');
    setDeleteError('');
  }

  function busy(on) {
    submitBtn.disabled = on;
    modeBtn.disabled = on;
  }

  function build(header) {
    btn = el('button', 'byog-guide-btn byog-account-btn');
    btn.id = 'byog-account-btn';
    btn.type = 'button';
    btn.setAttribute('aria-haspopup', 'true');
    btn.setAttribute('aria-expanded', 'false');
    btn.setAttribute('aria-controls', 'byog-account-panel');
    header.appendChild(btn);

    panel = el('div', 'byog-account-panel');
    panel.id = 'byog-account-panel';
    panel.setAttribute('role', 'group');
    panel.hidden = true;

    form = el('form', 'byog-account-form');
    form.noValidate = true;
    var nameLabel = el('label', 'byog-account-label', 'Username');
    nameIn = el('input', 'byog-account-input');
    nameIn.type = 'text'; nameIn.name = 'username'; nameIn.maxLength = 20;
    nameIn.setAttribute('autocomplete', 'username');
    nameIn.setAttribute('autocapitalize', 'off');
    nameIn.setAttribute('spellcheck', 'false');
    nameLabel.appendChild(nameIn);
    var passLabel = el('label', 'byog-account-label', 'Password');
    passIn = el('input', 'byog-account-input');
    passIn.type = 'password'; passIn.name = 'password'; passIn.maxLength = 200;
    passLabel.appendChild(passIn);
    errEl = el('p', 'byog-account-error');
    errEl.setAttribute('role', 'alert');
    errEl.hidden = true;
    var actions = el('div', 'byog-account-actions');
    submitBtn = el('button', 'load-game-btn load-game-btn--compact byog-account-submit');
    submitBtn.type = 'submit';
    modeBtn = el('button', 'byog-account-link');
    modeBtn.type = 'button';
    actions.appendChild(submitBtn);
    actions.appendChild(modeBtn);
    forgotBtn = el('button', 'byog-account-link byog-account-forgot', 'Forgot your password?');
    forgotBtn.type = 'button';
    actions.appendChild(forgotBtn);
    var note = el('p', 'byog-account-note', 'No email needed. Usernames are 3\u201320 letters, numbers, _ or -. Passwords need 8+ characters.');
    form.appendChild(nameLabel);
    form.appendChild(passLabel);
    form.appendChild(errEl);
    form.appendChild(actions);
    form.appendChild(note);

    signedInBox = el('div', 'byog-account-signedin');
    var line = el('p', 'byog-account-who', 'Signed in as ');
    whoEl = el('strong');
    line.appendChild(whoEl);
    var out = el('button', 'load-game-btn load-game-btn--compact byog-account-signout', 'Sign out');
    out.type = 'button';
    signedInBox.appendChild(line);
    signedInBox.appendChild(out);

    createdEl = el('p', 'byog-account-note byog-account-created');
    createdEl.hidden = true;
    statusEl = el('p', 'byog-account-status');
    statusEl.setAttribute('role', 'status');
    statusEl.hidden = true;
    acctErr = el('p', 'byog-account-error');
    acctErr.setAttribute('role', 'alert');
    acctErr.hidden = true;

    mainActions = el('div', 'byog-account-actions byog-account-manage');
    changeToggle = el('button', 'byog-account-link byog-account-changepw', 'Change password');
    changeToggle.type = 'button';
    allOut = el('button', 'byog-account-link byog-account-signoutall', 'Sign out everywhere');
    allOut.type = 'button';
    allOut.title = 'Sign out on every device and browser where this account is signed in';
    deleteToggle = el('button', 'byog-account-link byog-account-delete', 'Delete account');
    deleteToggle.type = 'button';
    devicesToggle = el('button', 'byog-account-link byog-account-devices', 'Signed-in devices');
    devicesToggle.type = 'button';
    codesToggle = el('button', 'byog-account-link byog-account-codes', 'Recovery codes');
    codesToggle.type = 'button';
    mainActions.appendChild(changeToggle);
    mainActions.appendChild(codesToggle);
    mainActions.appendChild(devicesToggle);
    mainActions.appendChild(allOut);
    mainActions.appendChild(deleteToggle);

    function pwField(labelText, autocomplete) {
      var label = el('label', 'byog-account-label', labelText);
      var input = el('input', 'byog-account-input');
      input.type = 'password'; input.maxLength = 200;
      input.setAttribute('autocomplete', autocomplete);
      label.appendChild(input);
      return { label: label, input: input };
    }
    function alertEl() {
      var e = el('p', 'byog-account-error');
      e.setAttribute('role', 'alert');
      e.hidden = true;
      return e;
    }

    changeForm = el('form', 'byog-account-form byog-account-changeform');
    changeForm.noValidate = true;
    changeForm.hidden = true;
    var cur = pwField('Current password', 'current-password');
    curIn = cur.input;
    var nw = pwField('New password', 'new-password');
    newIn = nw.input;
    changeErr = alertEl();
    var changeActions = el('div', 'byog-account-actions');
    changeBtn = el('button', 'load-game-btn load-game-btn--compact byog-account-changesubmit', 'Change password');
    changeBtn.type = 'submit';
    changeCancel = el('button', 'byog-account-link', 'Cancel');
    changeCancel.type = 'button';
    changeActions.appendChild(changeBtn);
    changeActions.appendChild(changeCancel);
    changeForm.appendChild(cur.label);
    changeForm.appendChild(nw.label);
    changeForm.appendChild(changeErr);
    changeForm.appendChild(changeActions);
    changeForm.appendChild(el('p', 'byog-account-note', 'New passwords need 8+ characters. Your other devices and browsers will be signed out.'));

    deleteForm = el('form', 'byog-account-form byog-account-deleteform');
    deleteForm.noValidate = true;
    deleteForm.hidden = true;
    deleteForm.appendChild(el('p', 'byog-account-warning', 'This permanently deletes your account and signs it out everywhere. This cannot be undone. Games and saves stored in this browser are not affected.'));
    var del = pwField('Current password', 'current-password');
    delIn = del.input;
    delLabel = del.label;
    var confirmLabel = el('label', 'byog-account-check');
    var confirmBox = el('input');
    confirmBox.type = 'checkbox';
    confirmLabel.appendChild(confirmBox);
    confirmLabel.appendChild(document.createTextNode(' Yes, permanently delete my account'));
    delErr = alertEl();
    var delActions = el('div', 'byog-account-actions');
    delBtn = el('button', 'load-game-btn load-game-btn--compact byog-account-deletesubmit', 'Delete my account');
    delBtn.type = 'submit';
    delBtn.disabled = true;
    deleteCancel = el('button', 'byog-account-link', 'Cancel');
    deleteCancel.type = 'button';
    delActions.appendChild(delBtn);
    delActions.appendChild(deleteCancel);
    deleteForm.appendChild(del.label);
    deleteForm.appendChild(confirmLabel);
    deleteForm.appendChild(delErr);
    deleteForm.appendChild(delActions);

    recoverForm = el('form', 'byog-account-form byog-account-recoverform');
    recoverForm.noValidate = true;
    recoverForm.hidden = true;
    recoverForm.appendChild(el('p', 'byog-account-note', 'Use one of the recovery codes you saved. Each works once. Your other devices will be signed out.'));
    function textField(labelText, name) {
      var f = pwField(labelText, name);
      f.input.type = 'text'; f.input.setAttribute('autocapitalize', 'off'); f.input.setAttribute('spellcheck', 'false');
      recoverForm.appendChild(f.label);
      return f.input;
    }
    recName = textField('Username', 'username');
    recCode = textField('Recovery code', 'off');
    var rn = pwField('New password', 'new-password');
    recNew = rn.input;
    recoverForm.appendChild(rn.label);
    recErr = alertEl();
    recoverForm.appendChild(recErr);
    var recActions = el('div', 'byog-account-actions');
    recBtn = el('button', 'load-game-btn load-game-btn--compact byog-account-recoversubmit', 'Set password and sign in');
    recBtn.type = 'submit';
    var recCancel = el('button', 'byog-account-link', 'Back to sign in');
    recCancel.type = 'button';
    recActions.appendChild(recBtn);
    recActions.appendChild(recCancel);
    recoverForm.appendChild(recActions);
    recoverForm.appendChild(el('p', 'byog-account-note', 'No password and no code? Then the account can\u2019t be opened again. Files kept in a browser stay there.'));

    devicesBox = el('div', 'byog-account-sub');
    codesBox = el('div', 'byog-account-sub');
    subBack = el('button', 'byog-account-link byog-account-subback', 'Back');
    subBack.type = 'button';

    signedInBox.appendChild(createdEl);
    signedInBox.appendChild(statusEl);
    signedInBox.appendChild(acctErr);
    signedInBox.appendChild(mainActions);
    signedInBox.appendChild(changeForm);
    signedInBox.appendChild(deleteForm);
    signedInBox.appendChild(devicesBox);
    signedInBox.appendChild(codesBox);
    signedInBox.appendChild(subBack);

    panel.appendChild(form);
    panel.appendChild(recoverForm);
    panel.appendChild(signedInBox);
    header.parentNode.insertBefore(panel, header.nextSibling);

    btn.addEventListener('click', function () { open(panel.hidden); });
    panel.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { open(false); btn.focus(); }
    });
    modeBtn.addEventListener('click', function () {
      mode = mode === 'signup' ? 'signin' : 'signup';
      setError('');
      render();
      nameIn.focus();
    });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var username = nameIn.value.trim();
      var password = passIn.value;
      if (!username || !password) { setError('Enter a username and password.'); return; }
      busy(true);
      setError('');
      request(mode === 'signup' ? '/signup' : '/login', 'POST', { username: username, password: password })
        .then(function (r) {
          if (r.ok && r.data.user) {
            user = r.data.user;
            if (r.data.token) storeToken(r.data.token);
            passIn.value = '';
            // A new account on the page itself goes on to its recovery codes. The desktop reminds instead.
            var offer = mode === 'signup' && features.indexOf('recovery') !== -1 && !panel.classList.contains('byog-os-embedded');
            render();
            announce();
            if (offer) { showSub('codes'); return; }
            open(false);
            btn.focus();
          } else {
            setError(r.data.error || 'That did not work. Try again.');
          }
        }, function () { setError('Could not reach the account server. Try again later.'); })
        .then(function () { busy(false); });
    });
    forgotBtn.addEventListener('click', function () {
      form.hidden = true;
      recoverForm.hidden = false;
      recName.value = nameIn.value;
      setText(recErr, '');
      (recName.value ? recCode : recName).focus();
    });
    recCancel.addEventListener('click', function () { resetSubForms(); setError(''); nameIn.focus(); });
    recoverForm.addEventListener('submit', function (e) {
      e.preventDefault();
      setText(recErr, '');
      if (!recName.value.trim() || !recCode.value.trim() || !recNew.value) { setText(recErr, 'Enter your username, a recovery code and a new password.'); return; }
      if (recNew.value.length < 8) { setText(recErr, 'New passwords need at least 8 characters.'); return; }
      recBtn.disabled = recCancel.disabled = true;
      request('/recover', 'POST', { username: recName.value.trim(), code: recCode.value, newPassword: recNew.value })
        .then(function (r) {
          if (r.ok && r.data.user) {
            user = r.data.user;
            if (r.data.token) storeToken(r.data.token);
            nameIn.value = passIn.value = '';
            resetSubForms();
            render();
            announce();
            open(false);
            btn.focus();
          } else setText(recErr, r.data.error || 'That did not work. Try again.');
        }, function () { setText(recErr, 'Could not reach the account server. If signing in with the new password works, the code was used.'); })
        .then(function () { recBtn.disabled = recCancel.disabled = false; });
    });
    // On the desktop: ask what happens to the files here. Gives false when it is cancelled or done there.
    function leaving(everywhere) {
      var OS = window.BYOG_OS_KERNEL;
      return OS && OS.care && document.body.classList.contains('byog-os-desk') ? OS.care.leave(everywhere) : Promise.resolve(true);
    }
    out.addEventListener('click', async function () {
      if (!(await leaving(false))) return;
      out.disabled = true;
      request('/logout', 'POST', {}).then(function () {}, function () {}).then(function () {
        storeToken('');
        user = null;
        mode = 'signin';
        out.disabled = false;
        resetSubForms();
        render();
        announce();
        open(false);
        btn.focus();
      });
    });

    function showSub(which) {
      resetSubForms();
      setStatus('');
      setAcctError('');
      changeForm.hidden = which !== 'change';
      deleteForm.hidden = which !== 'delete';
      var kit = { note: 'byog-account-note', button: 'byog-account-link', main: 'load-game-btn load-game-btn--compact', input: 'byog-account-input' }, S = window.BYOGAccountSafety;
      devicesBox.hidden = which !== 'devices';
      codesBox.hidden = which !== 'codes';
      subBack.hidden = which !== 'devices' && which !== 'codes';
      if (which === 'devices') S.devices(devicesBox, kit);
      if (which === 'codes') S.codes(codesBox, kit);
      mainActions.hidden = !!which;
      setTimeout(function () {
        if (which === 'change') curIn.focus();
        else if (which === 'delete') delIn.focus();
        else if (which) subBack.focus();
        else changeToggle.focus();
      }, 0);
    }
    devicesToggle.addEventListener('click', function () { showSub('devices'); });
    codesToggle.addEventListener('click', function () { showSub('codes'); });
    subBack.addEventListener('click', function () { showSub(null); });
    changeToggle.addEventListener('click', function () { showSub('change'); });
    deleteToggle.addEventListener('click', function () { showSub('delete'); });
    changeCancel.addEventListener('click', function () { showSub(null); });
    deleteCancel.addEventListener('click', function () { showSub(null); });
    confirmBox.addEventListener('change', function () { delBtn.disabled = !confirmBox.checked; });

    // If the session ended on the server (expired, signed out elsewhere, deleted), go back to the signed-out view.
    function sessionGone(r) {
      if (r.status !== 401 || r.data.error !== 'You are not signed in.') return false;
      if (user) ended(); // usually done by request() already
      return true;
    }

    changeForm.addEventListener('submit', function (e) {
      e.preventDefault();
      setChangeError('');
      if (!curIn.value || !newIn.value) { setChangeError('Enter your current password and a new password.'); return; }
      if (newIn.value.length < 8) { setChangeError('New passwords need at least 8 characters.'); return; }
      changeBtn.disabled = changeCancel.disabled = true;
      request('/change-password', 'POST', { currentPassword: curIn.value, newPassword: newIn.value })
        .then(function (r) {
          if (r.ok && r.data.ok) {
            showSub(null);
            setStatus('Password changed. Your other devices and browsers were signed out.');
          } else if (!sessionGone(r)) {
            setChangeError(r.status === 404 ? 'Changing passwords is not available yet. Try again later.' : (r.data.error || 'That did not work. Try again.'));
          }
        }, function () { setChangeError('Could not reach the account server. Try again later.'); })
        .then(function () {
          changeBtn.disabled = changeCancel.disabled = false;
          curIn.value = ''; newIn.value = '';
        });
    });

    deleteForm.addEventListener('submit', function (e) {
      e.preventDefault();
      setDeleteError('');
      if (!confirmBox.checked) { setDeleteError('Tick the box to confirm.'); return; }
      if (!delIn.value) { setDeleteError('Enter your current password.'); return; }
      delBtn.disabled = deleteCancel.disabled = true;
      request('/delete-account', 'POST', { password: delIn.value })
        .then(function (r) {
          delIn.value = '';
          if (r.ok && r.data.ok) {
            var gone = user && user.username;
            storeToken('');
            user = null;
            mode = 'signin';
            nameIn.value = ''; passIn.value = '';
            resetSubForms();
            render();
            announce();
            window.dispatchEvent(new CustomEvent('byog:account-deleted', { detail: { username: gone } })); // what is here belongs to nobody's account now
            open(false);
            btn.focus();
          } else if (!sessionGone(r)) {
            setDeleteError(r.status === 404 ? 'Deleting accounts is not available yet. Try again later.' : (r.data.error || 'That did not work. Try again.'));
          }
        }, function () { delIn.value = ''; setDeleteError('Could not reach the account server. Try again later.'); })
        .then(function () { delBtn.disabled = !confirmBox.checked; deleteCancel.disabled = false; });
    });

    allOut.addEventListener('click', async function () {
      if (!(await leaving(true))) return;
      setAcctError('');
      setStatus('');
      allOut.disabled = true;
      request('/logout-all', 'POST', {})
        .then(function (r) {
          if (r.ok && r.data.ok) {
            storeToken('');
            user = null;
            mode = 'signin';
            resetSubForms();
            render();
            announce();
            open(false);
            btn.focus();
          } else {
            setAcctError(r.status === 404 ? 'Signing out everywhere is not available yet. Try again later.' : (r.data.error || 'That did not work. Try again.'));
          }
        }, function () { setAcctError('Could not reach the account server. Try again later.'); })
        .then(function () { allOut.disabled = false; });
    });

    render();
  }

  // Used by byog-account-cloud.js (cloud saves and the account shelf) on this page.
  // It sends the same session as this script: the cookie on sueur.info, the bearer token on GitHub Pages.
  window.BYOGAccounts = Object.freeze({
    request: function (path, method, body, timeoutMs) { return request(path, method, body, timeoutMs); },
    user: function () { return user; },
    features: function () { return features.slice(); }
  });

  function init() {
    var header = document.querySelector('.card__header');
    if (!header || document.getElementById('byog-account-btn')) return;
    // Show the control only once the API answers; otherwise leave the page untouched.
    request('/me').then(function (r) {
      if (!r.ok || !('user' in r.data)) return;
      user = r.data.user || null;
      features = Array.isArray(r.data.features) ? r.data.features : [];
      build(header);
      announce();
    }, function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
