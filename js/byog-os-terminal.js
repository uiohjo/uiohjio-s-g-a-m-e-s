/*
 * Uiohjo OS: Terminal and the command palette (Milestone 10: L1, L2).
 *
 *   Terminal          a window on OS.shell (js/byog-os-shell.js)
 *   OS.palette.open(text), close(), isOpen(), rank(text, items)
 *
 * The palette lists every command of js/byog-os-keys.js that works right now, and every program. Ctrl+Shift+P opens
 * it, and so does typing > in the search. It keeps no list of what was used.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.palette || !OS.shell || !OS.registry) return;
  var P = OS.prefs;
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

  // ===================== L1: Terminal =====================
  OS.registry.register({
    id: 'terminal', title: 'Terminal', icon: OS.icons.terminal, w: 680, h: 420,
    settings: [{ key: 'terminal.textSize', label: 'Text size', min: 70, max: 220, step: 10, unit: '%', keywords: 'font zoom' }],
    keywords: 'command line shell console prompt cli',
    build: function (app, api) {
      var S = OS.shell, s = S.session(), at = 0, held = '', jobs = Promise.resolve(), greeted = false;
      var root = h('div', 'byog-os-app byog-os-term'), out = h('div', 'byog-os-term-out'), line = h('form', 'byog-os-term-line'), ps = h('span', 'byog-os-term-ps'), inp = h('input', 'byog-os-term-in');
      out.setAttribute('role', 'log'); out.setAttribute('aria-live', 'polite');
      inp.id = 'byog-os-term-input'; inp.autocomplete = 'off'; inp.spellcheck = false; inp.setAttribute('aria-label', 'Command'); inp.setAttribute('autocapitalize', 'off'); inp.setAttribute('autocorrect', 'off'); inp.setAttribute('enterkeyhint', 'go');
      line.appendChild(ps); line.appendChild(inp); root.appendChild(out); root.appendChild(line); app.body.appendChild(root);
      function size() { out.style.zoom = line.style.zoom = P.get('terminal.textSize') / 100; }
      P.watch('terminal.textSize', size); size();
      function who() { var u = api.user(); return u && u.username ? String(u.username) : 'guest'; }
      function prompt() { return who() + '@uiohjo:' + (s.cwd === '/' ? '~' : '~' + s.cwd) + '$'; }
      function paint() { ps.textContent = prompt() + ' '; }
      function print(t, cls) {
        out.appendChild(h('div', 'byog-os-term-row' + (cls ? ' ' + cls : ''), t));
        while (out.childElementCount > 5000) out.firstChild.remove();
      }
      function end() { out.scrollTop = out.scrollHeight; }
      function clear() { out.textContent = ''; }
      function run(raw) { // one after the other, also when they come quickly
        raw = raw.trim();
        if (raw) { s.hist.push(raw); if (s.hist.length > 200) s.hist.shift(); }
        at = s.hist.length; held = '';
        return (jobs = jobs.then(function () {
          s.env.USER = who(); print(prompt() + ' ' + raw, 'is-cmd'); end();
          return raw ? S.run(raw, s, { app: 'terminal', clear: clear, out: function (t, bad) { t.split('\n').forEach(function (x) { print(x, bad ? 'is-err' : ''); }); } }) : true;
        }).catch(function (e) { print(e && e.message || String(e), 'is-err'); }).then(function (r) { paint(); end(); return r; }));
      }
      root.addEventListener('click', function () { if (!String(window.getSelection())) inp.focus({ preventScroll: true }); });
      line.addEventListener('submit', function (e) { e.preventDefault(); var v = inp.value; inp.value = ''; run(v); });
      inp.addEventListener('keydown', function (e) {
        var k = e.key.toLowerCase();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault(); if (at === s.hist.length) held = inp.value;
          at = Math.max(0, Math.min(s.hist.length, at + (e.key === 'ArrowUp' ? -1 : 1))); inp.value = at === s.hist.length ? held : s.hist[at];
          inp.setSelectionRange(inp.value.length, inp.value.length);
        } else if (e.key === 'Tab' && !e.shiftKey && inp.value.trim()) { // an empty line leaves Tab to the keyboard user
          e.preventDefault(); var r = S.complete(inp.value.slice(0, inp.selectionStart), s, { app: 'terminal' }), rest = inp.value.slice(inp.selectionStart);
          inp.value = r.text + rest; inp.setSelectionRange(r.text.length, r.text.length); if (r.offers.length) { print(r.offers.join('   ')); end(); }
        } else if (k === 'l' && e.ctrlKey) { e.preventDefault(); clear(); }
        else if (k === 'c' && e.ctrlKey && !e.shiftKey && inp.selectionStart === inp.selectionEnd) { e.preventDefault(); print(prompt() + ' ' + inp.value + '^C', 'is-cmd'); end(); inp.value = ''; at = s.hist.length; }
      });
      app.onOpen = function () {
        if (!greeted) { greeted = true; print('Uiohjo OS terminal. Type help to see the commands.'); }
        paint(); setTimeout(function () { inp.focus({ preventScroll: true }); }, 0);
      };
      paint();
      app._run = run; // used by the local tests only
    }
  });

  // ===================== L2: the command palette =====================
  // Every letter of the text must appear in order. Starts of words and letters next to each other count most.
  function score(text, q) {
    text = text.toLowerCase(); var whole = text.indexOf(q);
    if (whole >= 0) return 1000 - whole + (whole === 0 || /[^a-z0-9]/.test(text[whole - 1]) ? 500 : 0) - text.length / 100;
    var t = -1, sum = 0;
    for (var i = 0; i < q.length; i++) {
      if (q[i] === ' ') continue;
      var next = text.indexOf(q[i], t + 1); if (next < 0) return -1;
      sum += next === t + 1 ? 8 : /[^a-z0-9]/.test(text[next - 1] || ' ') ? 6 : Math.max(-3, 1 - (next - t) / 4); t = next;
    }
    return sum - text.length / 100;
  }
  function rank(q, items) {
    q = q.trim().toLowerCase(); if (!q) return items.slice();
    return items.map(function (x, i) { return { x: x, i: i, n: Math.max(score(x.title, q), score(x.group + ' ' + x.title, q) - 20) }; })
      .filter(function (r) { return r.n > (q.length > 2 ? q.length * 2 : 0); }).sort(function (a, b) { return b.n - a.n || a.i - b.i; }).map(function (r) { return r.x; });
  }
  var back, find, list, foot, shown = [], cur = 0, ctx = null, before = null;
  function isOpen() { return !!back && !back.hidden; }
  function gather() {
    var all = OS.keys.listCommands().filter(function (c) { return c.id !== 'os.commandPalette' && (c.scope === 'global' || c.scope === ctx.scope); })
      .map(function (c) { return { id: c.id, title: c.title, group: c.category, chord: c.chord, run: function () { return OS.keys.execute(c.id, ctx); } }; });
    var have = all.map(function (c) { return c.title.toLowerCase(); });
    OS.registry.list().forEach(function (d) { var t = 'Open ' + d.title; if (have.indexOf(t.toLowerCase()) === -1) all.push({ id: 'program:' + d.id, title: t, group: 'Programs', chord: '', run: function () { OS.registry.open(d.id); return true; } }); });
    return all;
  }
  function select(i) {
    var rows = list.querySelectorAll('.byog-os-search-row'); cur = rows.length ? (i + rows.length) % rows.length : 0;
    rows.forEach(function (r, n) { r.classList.toggle('is-active', n === cur); r.setAttribute('aria-selected', String(n === cur)); });
    if (rows[cur]) { find.setAttribute('aria-activedescendant', rows[cur].id); rows[cur].scrollIntoView({ block: 'nearest' }); } else find.removeAttribute('aria-activedescendant');
  }
  function paint() {
    shown = rank(find.value, gather()); list.textContent = '';
    shown.forEach(function (x, i) {
      var r = h('button', 'byog-os-search-row'), t = h('span', 'byog-os-search-row-text'); r.type = 'button'; r.tabIndex = -1; r.id = 'byog-os-palette-' + i; r.setAttribute('role', 'option'); r.setAttribute('data-command', x.id);
      t.appendChild(h('span', 'byog-os-search-row-title', x.title)); t.appendChild(h('span', 'byog-os-search-row-sub', x.group)); r.appendChild(t);
      if (x.chord) r.appendChild(h('kbd', 'byog-os-palette-keys', x.chord));
      r.addEventListener('pointermove', function () { if (cur !== i) select(i); }); r.addEventListener('click', function () { choose(i); }); list.appendChild(r);
    });
    if (!shown.length) list.appendChild(h('p', 'byog-os-search-empty', 'No command fits \u201c' + find.value.trim() + '\u201d.'));
    foot.textContent = shown.length + (shown.length === 1 ? ' command' : ' commands'); select(0);
  }
  function choose(i) {
    var x = shown[i]; if (!x) return;
    close(); if (x.run() === false) OS.notify.push({ appId: 'terminal', title: 'That didn\u2019t work', body: x.title });
  }
  function make() {
    back = h('div', 'byog-os-search-backdrop byog-os-palette'); back.hidden = true;
    var box = h('div', 'byog-os-search-modal'), top = h('div', 'byog-os-search-top'), x = h('button', 'byog-os-search-close', 'Close'); x.type = 'button';
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', 'Command palette');
    find = h('input', 'byog-os-search-input'); find.id = 'byog-os-palette-find'; find.type = 'text'; find.placeholder = 'Type a command'; find.autocomplete = 'off'; find.spellcheck = false;
    find.setAttribute('role', 'combobox'); find.setAttribute('aria-expanded', 'true'); find.setAttribute('aria-controls', 'byog-os-palette-list'); find.setAttribute('aria-label', 'Type a command'); find.setAttribute('autocapitalize', 'off');
    list = h('div', 'byog-os-search-list'); list.id = 'byog-os-palette-list'; list.setAttribute('role', 'listbox'); list.setAttribute('aria-label', 'Commands'); foot = h('div', 'byog-os-search-meta'); foot.setAttribute('role', 'status');
    top.appendChild(find); top.appendChild(x); box.appendChild(top); box.appendChild(list); box.appendChild(foot); back.appendChild(box); document.body.appendChild(back);
    x.addEventListener('click', close); find.addEventListener('input', paint);
    back.addEventListener('pointerdown', function (e) { if (e.target === back) close(); });
    box.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') close(); else if (e.key === 'ArrowDown') select(cur + 1); else if (e.key === 'ArrowUp') select(cur - 1);
      else if (e.key === 'Enter' && e.target === find && !e.isComposing) choose(cur); else if (e.key === 'Tab') (document.activeElement === find ? x : find).focus(); else return;
      e.preventDefault(); e.stopPropagation();
    });
  }
  function open(text) {
    if (!back) make();
    if (OS.search && OS.search.isOpen()) OS.search.close();
    if (!isOpen()) { before = document.activeElement; ctx = OS.keys.context(); }
    back.hidden = false; find.value = text || ''; paint(); find.focus({ preventScroll: true });
  }
  function close() { if (!isOpen()) return; back.hidden = true; if (before && before.isConnected && before.focus) before.focus({ preventScroll: true }); before = null; }
  OS.palette = Object.freeze({ open: open, close: close, isOpen: isOpen, rank: rank });
  OS.keys.registerCommand({ id: 'os.commandPalette', title: 'Open the command palette', category: 'Navigation', defaultChord: 'Ctrl+Shift+P', scope: 'global', allowInInput: true, run: function () { if (isOpen()) close(); else open(); } });
})();
