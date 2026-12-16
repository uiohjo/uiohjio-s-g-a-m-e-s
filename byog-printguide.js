/*
 * BYOG batch 30: "Print guide" option inside the How to use guide panel.
 *
 * Adds a small "Print guide" button at the bottom of the guide panel. It opens
 * the browser's print dialog, where the guide can be printed or saved as a PDF.
 *
 * Just before printing, it adds the class "byog-print-guide" to <html>; the
 * print-only CSS at the end of style.css uses that class to print just the
 * guide, in black on white. The class is removed when printing finishes
 * (afterprint) or when the dialog closes. Printing the page any other way,
 * for example with the guide closed, is unchanged.
 *
 * Nothing is stored. Additive only. Plain JS, no build step.
 */
(function () {
  'use strict';

  var CLASS = 'byog-print-guide';
  var printing = false;
  var panel = null;
  var home = null; // where the guide sits in the page
  var next = null;
  var btn = null;


  function done() {
    if (!printing) return;
    printing = false;
    document.documentElement.classList.remove(CLASS);
    // Put the guide back where it was.
    if (panel && home && panel.parentNode !== home) {
      try { home.insertBefore(panel, next && next.parentNode === home ? next : null); } catch (e) {}
    }
    // Moving the guide can drop keyboard focus; put it back on the print button.
    if (btn && document.activeElement !== btn && (document.activeElement === document.body || !document.activeElement)) {
      try { btn.focus({ preventScroll: true }); } catch (e) { try { btn.focus(); } catch (e2) {} }
    }
  }

  function printGuide() {
    if (typeof window.print !== 'function') return;
    printing = true;
    document.documentElement.classList.add(CLASS);
    // Move the guide to the end of <body> while printing, so the hidden page
    // content above it doesn't push it down or add blank pages. It is moved
    // back afterwards.
    if (panel && panel.parentNode !== document.body) {
      home = panel.parentNode;
      next = panel.nextSibling;
      document.body.appendChild(panel);
    }
    try {
      window.print();
    } catch (e) {
      done();
      return;
    }
    // Chrome and most browsers return from print() once the dialog closes.
    done();
  }

  function init() {
    panel = document.getElementById('byog-guide');
    if (!panel || document.getElementById('byog-guide-print')) return;
    var top = panel.querySelector('.byog-guide-top');
    var close = top && top.querySelector('.byog-guide-close');
    if (!top || !close) return;

    // At the end of the panel, so the guide's header row stays as it was.
    var actions = document.createElement('div');
    actions.className = 'byog-guide-actions';
    btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'byog-guide-print';
    btn.className = 'byog-guide-close byog-guide-print';
    btn.textContent = 'Print guide';
    btn.title = 'Print this guide or save it as a PDF';
    actions.appendChild(btn);
    panel.appendChild(actions);

    btn.addEventListener('click', printGuide);
    window.addEventListener('afterprint', done);
    // Some browsers resolve matchMedia('print') when the dialog closes.
    try {
      var mq = window.matchMedia && window.matchMedia('print');
      if (mq && mq.addEventListener) mq.addEventListener('change', function (e) { if (!e.matches) done(); });
    } catch (e) {}
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
})();
