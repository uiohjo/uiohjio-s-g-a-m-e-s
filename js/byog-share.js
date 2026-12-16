/*
 * BYOG batch 25: "Copy site link" button.
 *
 * Adds a small "Copy link" button to the Play card header, after the other
 * small buttons. It copies the site's own address without any query string or
 * hash, so friends open the plain site.
 *
 * Copying uses the clipboard API when available, and falls back to the older
 * copy command (a temporary off-screen text box) in browsers without it.
 * The button briefly shows "Copied!" after success, or "Copy failed" if
 * copying did not work; a hidden live region announces the same to screen readers.
 *
 * On touch devices whose browser offers the native share sheet
 * (navigator.share), the button opens that instead, labelled "Share link".
 *
 * Nothing is stored. Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  function siteLink() {
    var path = location.pathname.replace(/[^\/]*$/, ''); // folder containing the page
    return location.origin + path;
  }

  function fallbackCopy(text) {
    var ok = false;
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.left = '-9999px';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    var active = document.activeElement;
    try {
      ta.select();
      ta.setSelectionRange(0, text.length);
      ok = document.execCommand('copy');
    } catch (e) { ok = false; }
    document.body.removeChild(ta);
    try { if (active && active.focus) active.focus({ preventScroll: true }); } catch (e) {}
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext !== false) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () {
        return fallbackCopy(text);
      });
    }
    return Promise.resolve(fallbackCopy(text));
  }

  function isTouch() {
    try { return window.matchMedia && window.matchMedia('(pointer: coarse)').matches; } catch (e) { return false; }
  }

  function init() {
    var header = document.querySelector('.card__header');
    if (!header || document.getElementById('byog-share-btn')) return;

    var useShare = typeof navigator.share === 'function' && isTouch();
    var label = useShare ? 'Share link' : 'Copy link';

    var btn = document.createElement('button');
    btn.id = 'byog-share-btn';
    btn.className = 'byog-guide-btn byog-share-btn';
    btn.type = 'button';
    btn.textContent = label;
    btn.title = useShare ? 'Share this site with friends' : 'Copy a link to this site';
    header.appendChild(btn);

    var live = document.createElement('span');
    live.id = 'byog-share-status';
    live.className = 'byog-visually-hidden';
    live.setAttribute('role', 'status');
    live.setAttribute('aria-live', 'polite');
    header.appendChild(live);

    var timer = null;
    function feedback(msg) {
      btn.textContent = msg;
      live.textContent = '';
      setTimeout(function () { live.textContent = msg; }, 30);
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () { btn.textContent = label; timer = null; }, 2000);
    }

    btn.addEventListener('click', function () {
      var link = siteLink();
      if (useShare) {
        navigator.share({ title: document.title, url: link }).then(function () {}, function (err) {
          if (err && err.name === 'AbortError') return; // user closed the share sheet
          copyText(link).then(function (ok) { feedback(ok ? 'Copied!' : 'Copy failed'); });
        });
        return;
      }
      copyText(link).then(function (ok) { feedback(ok ? 'Copied!' : 'Copy failed'); }, function () { feedback('Copy failed'); });
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
