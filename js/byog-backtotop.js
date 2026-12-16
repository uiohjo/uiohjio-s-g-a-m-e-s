/*
 * BYOG batch 29: small "Back to top" button.
 *
 * After the page has been scrolled down a fair amount (more than 150px; the page is only a few hundred
 * pixels taller than the screen), a small button appears in the bottom-right corner. Clicking it (or
 * pressing Enter/Space on it) scrolls back to the top, smoothly unless the
 * user prefers reduced motion, and moves keyboard focus to the top of the page.
 *
 * It stays out of the way: it is hidden in Fit Screen mode (byog-theater) and
 * while anything is fullscreen, and on phones it is hidden while the on-screen
 * touch controls are showing, so it never covers them.
 *
 * Nothing is stored. Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var btn = null;
  var spacer = null;
  var ticking = false;
  // The page is only about 200-570px taller than the screen, so "one screen"
  // would never be reached. 150px is a fair scroll on desktop and phones.
  var SHOW_AFTER_PX = 150;

  function fullscreenEl() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function touchControlsShown() {
    var bar = document.getElementById('byog-touch-controls');
    return !!(bar && !bar.hidden);
  }


  function rectOf(elm) {
    if (!elm || elm.hidden) return null;
    var r = elm.getBoundingClientRect();
    return (r.width && r.height) ? r : null;
  }

  function overlaps(a, b, pad) {
    if (!a || !b) return false;
    pad = pad || 0;
    return !(a.right + pad < b.left || a.left - pad > b.right || a.bottom + pad < b.top || a.top - pad > b.bottom);
  }

  // The button's spot, even while the button is hidden.
  function buttonRect() {
    var w = btn.offsetWidth || 64;
    var h = btn.offsetHeight || 44;
    if (!btn.hidden) return btn.getBoundingClientRect();
    var narrow = narrowScreen();
    var right = window.innerWidth - (narrow ? 10 : 16);
    var bottom = window.innerHeight - (narrow ? 10 : 16);
    return { left: right - w, right: right, top: bottom - h, bottom: bottom };
  }

  function narrowScreen() {
    return (window.innerWidth || 0) <= 600;
  }

  function coversGameOrToolbar() {
    var spot = buttonRect();
    return overlaps(spot, rectOf(document.getElementById('game-iframe')), 4) ||
           overlaps(spot, rectOf(document.getElementById('game-player-toolbar')), 4);
  }


  function shouldShow() {
    var root = document.documentElement;
    if (root.classList.contains('byog-theater') || document.body.classList.contains('byog-theater')) return false;
    if (fullscreenEl()) return false;
    if (touchControlsShown()) return false;
    if (coversGameOrToolbar()) return false;
    var y = window.scrollY || window.pageYOffset || root.scrollTop || 0;
    return y > SHOW_AFTER_PX;
  }

  function update() {
    ticking = false;
    if (!btn) return;
    var show = shouldShow();
    if (btn.hidden === show) btn.hidden = !show;
    // On phones the leave-warning line reaches the bottom-right corner, so
    // reserve a little space below the page while the button is shown.
    if (spacer) {
      var wantSpace = show && narrowScreen();
      if (spacer.hidden === wantSpace) {
        var root = document.documentElement;
        var atBottom = (window.scrollY || root.scrollTop || 0) + window.innerHeight >= root.scrollHeight - 2;
        spacer.hidden = !wantSpace;
        // If the page was scrolled to the very bottom, follow it so the new
        // space ends up below the last line instead of leaving it covered.
        if (wantSpace && atBottom) window.scrollTo(0, root.scrollHeight);
      }
    }
  }

  function schedule() {
    if (ticking) return;
    ticking = true;
    (window.requestAnimationFrame || setTimeout)(update);
  }

  function reducedMotion() {
    try { return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; }
  }

  function goTop() {
    var smooth = !reducedMotion();
    try {
      window.scrollTo({ top: 0, left: 0, behavior: smooth ? 'smooth' : 'auto' });
    } catch (e) {
      window.scrollTo(0, 0);
    }
    // Move keyboard focus to the top of the page without scrolling again.
    // Focus the page body (not the skip link, which would become visible).
    var target = document.body;
    if (!document.body.hasAttribute('tabindex')) document.body.setAttribute('tabindex', '-1');
    try { target.focus({ preventScroll: true }); } catch (e) { try { target.focus(); } catch (e2) {} }
  }

  function init() {
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'byog-backtotop';
    btn.className = 'byog-backtotop';
    btn.setAttribute('aria-label', 'Back to top');
    btn.title = 'Back to top';
    btn.innerHTML = '<span aria-hidden="true">\u2191</span> Top';
    btn.hidden = true;
    btn.addEventListener('click', goTop);
    document.body.appendChild(btn);
    spacer = document.createElement('div');
    spacer.className = 'byog-backtotop-spacer';
    spacer.setAttribute('aria-hidden', 'true');
    spacer.hidden = true;
    document.body.appendChild(spacer);

    window.addEventListener('scroll', schedule, { passive: true });
    window.addEventListener('resize', schedule);
    document.addEventListener('fullscreenchange', schedule);
    document.addEventListener('webkitfullscreenchange', schedule);

    var opts = { attributes: true, attributeFilter: ['class', 'hidden'] };
    new MutationObserver(schedule).observe(document.documentElement, opts);
    new MutationObserver(schedule).observe(document.body, opts);
    var bar = document.getElementById('byog-touch-controls');
    if (bar) new MutationObserver(schedule).observe(bar, opts);
    var frame = document.getElementById('game-frame');
    if (frame) new MutationObserver(schedule).observe(frame, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden'] });
    update();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
