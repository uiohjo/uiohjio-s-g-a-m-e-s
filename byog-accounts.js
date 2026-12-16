/*
 * BYOG accounts: sign in / create account / sign out (backend feature 1).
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

  var user = null;
  var btn, panel, form, nameIn, passIn, errEl, submitBtn, modeBtn, signedInBox, whoEl;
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

  function request(path, method, body) {
    var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, 8000) : 0;
    var opts = { method: method || 'GET', credentials: 'include', cache: 'no-store', signal: ctrl ? ctrl.signal : undefined };
    var headers = {};
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    var stored = readStoredToken();
    if (stored) headers.Authorization = 'Bearer ' + stored;
    if (headers['Content-Type'] || headers.Authorization) opts.headers = headers;
    return fetch(API + path, opts).then(function (res) {
      clearTimeout(timer);
      return res.json().catch(function () { return {}; }).then(function (data) {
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

  function announce() {
    try { window.dispatchEvent(new CustomEvent('byog:account', { detail: { user: user } })); } catch (e) {}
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
    form.hidden = !!user;
    signedInBox.hidden = !user;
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
    if (show) {
      setError('');
      setTimeout(function () { (user ? panel.querySelector('.byog-account-signout') : nameIn).focus(); }, 0);
    }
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

    panel.appendChild(form);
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
            render();
            announce();
            open(false);
            btn.focus();
          } else {
            setError(r.data.error || 'That did not work. Try again.');
          }
        }, function () { setError('Could not reach the account server. Try again later.'); })
        .then(function () { busy(false); });
    });
    out.addEventListener('click', function () {
      out.disabled = true;
      request('/logout', 'POST', {}).then(function () {}, function () {}).then(function () {
        storeToken('');
        user = null;
        mode = 'signin';
        out.disabled = false;
        render();
        announce();
        open(false);
        btn.focus();
      });
    });

    render();
  }

  function init() {
    var header = document.querySelector('.card__header');
    if (!header || document.getElementById('byog-account-btn')) return;
    // Show the control only once the API answers; otherwise leave the page untouched.
    request('/me').then(function (r) {
      if (!r.ok || !('user' in r.data)) return;
      user = r.data.user || null;
      build(header);
      announce();
    }, function () {});
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
