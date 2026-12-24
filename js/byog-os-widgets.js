/*
 * Uiohjo OS — more desktop widgets (Milestone 10.5): countdown and now playing. The host is OS.desktop.defineWidget() in js/byog-os-desktop-env.js;
 * headlines and picture of the day are in js/byog-os-news.js.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (!OS.desktop || !OS.desktop.defineWidget || !OS.quick) return;
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function day(key) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(key || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; }
  function str(v, n) { return typeof v === 'string' ? v.trim().slice(0, n) : ''; }

  var counts = [];
  function count(x) {
    var now = new Date(), d = day(x.date), n = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 864e5), a = Math.abs(n);
    if (x.seen === n) return; x.seen = n;
    x.big.textContent = n ? a.toLocaleString(OS.time.locale()) : 'Today';
    x.small.textContent = n ? (a === 1 ? 'day ' : 'days ') + (n > 0 ? 'until ' : 'since ') + x.name : x.name;
  }
  OS.desktop.defineWidget('countdown', { title: 'Countdown', h: 200, fill: function (body, w, save) {
    var data = w.data || {}, name = str(data.name, 60), date = day(data.date);
    function form() {
      body.textContent = '';
      var f = h('form', 'byog-os-w-form'), n = h('input', 'byog-os-input'), d = h('input', 'byog-os-input'), go = h('button', 'byog-os-btn', 'Start');
      n.placeholder = 'What for?'; n.maxLength = 60; n.value = name; n.required = true; n.setAttribute('aria-label', 'What the countdown is for');
      d.type = 'date'; d.value = date ? data.date : ''; d.required = true; d.setAttribute('aria-label', 'Date'); go.type = 'submit';
      f.addEventListener('submit', function (e) { e.preventDefault(); if (day(d.value) && n.value.trim()) save({ name: n.value.trim(), date: d.value }); });
      [n, d, go].forEach(function (x) { f.appendChild(x); }); body.appendChild(f);
    }
    if (!date || !name) { form(); return; }
    var x = { date: data.date, name: name, el: h('div', 'byog-os-w-count'), big: h('strong'), small: h('span') }, edit = h('button', 'byog-os-linkbtn', 'Change');
    edit.type = 'button'; edit.addEventListener('click', function () { form(); body.querySelector('input').focus(); });
    x.el.appendChild(x.big); x.el.appendChild(x.small); x.el.appendChild(h('small', '', date.toLocaleDateString(OS.time.locale(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })));
    count(x); body.appendChild(x.el); body.appendChild(edit); counts.push(x);
  } });
  setInterval(function () { counts = counts.filter(function (x) { return x.el.isConnected; }); counts.forEach(count); }, 3e4);

  OS.desktop.defineWidget('playing', { title: 'Now playing', fill: function (body) { OS.quick.player(body, 'Nothing is playing. Play a sound or video from Files, Radio or Spotify.'); } });
})();
