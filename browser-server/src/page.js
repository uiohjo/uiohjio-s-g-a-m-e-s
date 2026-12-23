// Runs in every page and frame, in a separate world the site cannot see. Tells the server what a picture cannot show:
// the pointer shape, the link under it, dropdown lists, right clicks, copied text, and whether a text field has the focus.
(function () {
  'use strict';
  if (window.__uiohjo) return;
  var send = function (o) { try { uiohjoSend(JSON.stringify(o)); } catch (e) {} };
  var last = '', selects = [], top = window === window.top;
  function el(e) { var t = e.composedPath ? e.composedPath()[0] : e.target; return t && t.nodeType === 1 ? t : t && t.parentElement; }
  function up(t, sel) { while (t) { var m = t.closest && t.closest(sel); if (m) return m; var r = t.getRootNode && t.getRootNode(); t = r && r.host; } return null; }
  function editable(t) { return !!t && (t.isContentEditable || (t.tagName === 'TEXTAREA' && !t.readOnly) || (t.tagName === 'INPUT' && !t.readOnly && !/^(button|submit|reset|checkbox|radio|file|image|range|color|hidden)$/.test(t.type))); }
  function http(u) { return typeof u === 'string' && /^https?:/.test(u) ? u.slice(0, 2000) : ''; }
  function chosen() {
    var a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
    if (a && /^(INPUT|TEXTAREA)$/.test(a.tagName)) { try { if (a.type !== 'password' && a.selectionStart !== null) return a.value.slice(a.selectionStart, a.selectionEnd); } catch (e) {} return ''; }
    return String(getSelection());
  }
  addEventListener('mousemove', function (e) {
    var t = el(e); if (!t) return;
    var c = (getComputedStyle(t).cursor || 'auto').split(',').pop().trim(), a = up(t, 'a[href]');
    if (c === 'auto') {
      c = 'default';
      if (editable(t)) c = 'text';
      else if (a) c = 'pointer';
      else { var r = document.caretRangeFromPoint && document.caretRangeFromPoint(e.clientX, e.clientY); if (r && r.startContainer.nodeType === 3 && r.startContainer.parentNode === t) c = 'text'; }
    }
    var o = { hover: http(a && a.href), cursor: c }, k = c + o.hover;
    if (k !== last) { last = k; send(o); }
  }, true);
  document.addEventListener('mouseleave', function () { last = ''; });
  function edit() { var a = document.activeElement; while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement; if (a && /^I?FRAME$/.test(a.tagName)) return; send({ edit: editable(a) }); }
  addEventListener('focusin', edit, true); addEventListener('focusout', function () { setTimeout(edit, 0); }, true);

  // The browser draws its list outside the page, so it would not be in the picture. The desktop shows it instead.
  function list(e, s) {
    if (!s || s.disabled || s.multiple || s.size > 1) return;
    e.preventDefault(); s.focus();
    var i = selects.indexOf(s); if (i < 0) i = selects.push(s) - 1;
    send({ select: { id: i, index: s.selectedIndex, options: Array.prototype.slice.call(s.options, 0, 1000).map(function (o) { var g = o.parentNode; return { t: (o.label || o.text).slice(0, 200), off: o.disabled || !!(g && g.tagName === 'OPTGROUP' && g.disabled), g: g && g.tagName === 'OPTGROUP' ? String(g.label).slice(0, 100) : '' }; }) } });
  }
  addEventListener('mousedown', function (e) { if (e.button === 0) list(e, up(el(e), 'select')); }, true);
  addEventListener('keydown', function (e) { var t = el(e); if (t && t.tagName === 'SELECT' && (e.key === ' ' || e.key === 'Enter' || (e.altKey && /^Arrow(Up|Down)$/.test(e.key)))) list(e, t); }, true);

  addEventListener('contextmenu', function (e) { // last in line: a site with its own menu has stopped the event by now
    if (e.defaultPrevented) return;
    e.preventDefault();
    var t = el(e), a = up(t, 'a[href]'), m = up(t, 'img, video, audio');
    send({ menu: { link: http(a && a.href), image: m && m.tagName === 'IMG' ? http(m.currentSrc || m.src) : '', text: chosen().slice(0, 100000), edit: editable(t) } });
  });
  function copy(e) { var t = ''; try { t = e.defaultPrevented ? e.clipboardData.getData('text/plain') : chosen(); } catch (x) {} if (t) send({ copy: t.slice(0, 500000) }); }
  addEventListener('copy', copy); addEventListener('cut', copy);
  addEventListener('uiohjo-copy', function (e) { if (typeof e.detail === 'string' && navigator.userActivation && navigator.userActivation.hasBeenActive) send({ copy: e.detail.slice(0, 500000) }); });

  send({ hi: top });
  function icon() { var l = document.querySelectorAll('link[rel~="icon" i][href]'), best = ''; Array.prototype.forEach.call(l, function (x) { if (!best || /32|48|64/.test(x.sizes)) best = x.href; }); send({ icon: String(best || (/^http/.test(location.protocol) ? location.origin + '/favicon.ico' : '')).slice(0, 80000) }); }
  var titled = null; function title() { var t = document.title.slice(0, 300); if (t !== titled) { titled = t; send({ title: t }); } }
  function titles() { title(); new MutationObserver(title).observe(document.head || document.documentElement, { subtree: true, childList: true, characterData: true }); }
  if (top) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', titles); else titles(); addEventListener('load', title); addEventListener('pageshow', function (e) { if (e.persisted) { titled = null; last = ''; send({ hi: true }); title(); icon(); } }); }
  if (top) { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', icon); else icon(); addEventListener('load', icon); }

  Object.defineProperty(window, '__uiohjo', { value: Object.freeze({
    pick: function (id, i) { var s = selects[id]; if (!s || !s.options[i] || s.selectedIndex === i) return; s.selectedIndex = i; s.dispatchEvent(new Event('input', { bubbles: true, composed: true })); s.dispatchEvent(new Event('change', { bubbles: true })); },
    find: function (text, back) { return window.find(text, false, back, true, false, true); }
  }) });
})();
