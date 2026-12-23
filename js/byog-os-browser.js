/*
 * Uiohjo OS — Browser (Milestone 8.5): tabs, one bar for addresses and searches, history, bookmarks and downloads.
 *
 * Two ways to show a page:
 *   - with a browser server (browser-server/ in the repository, run by the owner): a real Chromium there loads the page. Its picture
 *     and sound come here, clicks and keys go back. Works with every site.
 *   - without one: a sandboxed iframe. Many sites refuse that, and the page's title, links and errors stay unknown.
 *
 * A tab: { id, url, title, icon, loading, back, forward, zoom, view, rid, frame, entries, at }
 *   rid = the server's id for it; frame = its iframe in the simple view; view = 'new' | 'history' | 'bookmarks' for our own pages.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL, P = OS.prefs, SYM = OS.icons;
  var MARKS = 'byog-os-browser-bookmarks-v1', HISTORY = 'byog-os-browser-history-v1', SERVER = 'byog-os-browser-server-v1', SANDBOX = 'allow-scripts allow-forms';
  var ENGINES = { duckduckgo: ['DuckDuckGo', 'https://duckduckgo.com/?q='], google: ['Google', 'https://www.google.com/search?q='], bing: ['Bing', 'https://www.bing.com/search?q='], startpage: ['Startpage', 'https://www.startpage.com/sp/search?query='], wikipedia: ['Wikipedia', 'https://en.wikipedia.org/w/index.php?search='] };
  var MIMES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm', txt: 'text/plain', md: 'text/markdown', csv: 'text/csv', html: 'text/html', htm: 'text/html', json: 'application/json', ics: 'text/calendar', zip: 'application/zip' };
  var live = []; // open Browser windows
  // A choice, so it follows the account. The server and its key stay on this device: the key works like a password.
  P.define('browser.search', { type: 'string', scope: 'accountSynced', default: 'duckduckgo' });

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
  function load(key) { try { var v = JSON.parse(localStorage.getItem(key) || 'null'); return v; } catch (e) { return null; } }
  function store(key, v) { try { if (v == null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(v)); return true; } catch (e) { return false; } }
  function list(key, test, max) { var v = load(key); return (Array.isArray(v) ? v : []).filter(function (x) { return x && typeof x.url === 'string' && /^https?:/.test(x.url) && test(x); }).slice(0, max); }
  function marks() { return list(MARKS, function (x) { return typeof x.label === 'string'; }, 200); }
  function past() { return list(HISTORY, function (x) { return typeof x.time === 'number'; }, 500); }
  function hostOf(u) { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
  function engine() { return ENGINES[P.get('browser.search')] || ENGINES.duckduckgo; }
  function searchFor(text) { return engine()[1] + encodeURIComponent(text); }
  // What was typed: an address or something to search for. Throws a message when it is neither.
  function resolve(value) {
    var v = String(value || '').trim(), scheme = v.match(/^([a-z][a-z\d+.-]*):/i), port = /^[^\s/:?#]+:\d+(?:[/?#]|$)/.test(v), url;
    if (!v) throw new Error('Type an address or something to search for.');
    if (/^https?:\/\//i.test(v)) { try { url = new URL(v); } catch (e) { throw new Error('That is not a valid address.'); } }
    else if (scheme && !port && /^(javascript|data|file|blob|about|chrome|view-source|vbscript|ftp|mailto|tel)$/i.test(scheme[1])) throw new Error('Browser opens only http and https addresses.');
    else if (!/\s/.test(v) && (port || /^(localhost|\[[\da-f:]+\]|[^\s/?#@]+\.[a-z\u00a1-\uffff][^\s/?#@.]*|\d{1,3}(\.\d{1,3}){3})(?:[/?#]|$)/i.test(v))) { try { url = new URL((/^(localhost|\d|\[)/.test(v) ? 'http://' : 'https://') + v); } catch (e) { return searchFor(v); } }
    else return searchFor(v);
    if (url.username || url.password) throw new Error('Addresses with a username or password in them are not allowed.');
    return url.href;
  }
  // "https://browser.example.com#key", as the server prints it
  function readCode(v) {
    var u; try { u = new URL(String(v || '').trim()); } catch (e) { throw new Error('That is not a connection code. It starts with https:// and has a # in it.'); }
    var key = u.hash.slice(1), here = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname);
    if (!key) throw new Error('The part after the # is missing. Paste the whole code.');
    if (u.protocol !== 'https:' && !(u.protocol === 'http:' && here)) throw new Error('The address must start with https://, so nobody on the way can read along.');
    return { url: u.origin + u.pathname.replace(/\/+$/, ''), key: key };
  }
  function server() { var s = load(SERVER); return s && typeof s.url === 'string' && typeof s.key === 'string' ? s : null; }
  function record(url, title) {
    if (!/^https?:/.test(url) || !OS.privacy.records('browser')) return;
    var all = past(), first = all[0];
    if (first && first.url === url) { if (title && first.title !== title) { first.title = title; store(HISTORY, all); } return; }
    all.unshift({ url: url, title: title || '', time: Date.now() });
    store(HISTORY, all.slice(0, 500));
  }
  function mayUseFiles() { return OS.security.checkPermission('browser', 'files'); }
  function mayClip() { return OS.security.checkPermission('browser', 'clipboard'); }

  function build(app, api) {
    var K = OS.appKit, root = h('div', 'byog-os-app byog-os-browser'), tabs = [], active = null, count = 0, closed = [], open = false;
    app.body.appendChild(root);
    function tool(name, label, cls, fn) { var b = btn('', 'byog-os-tool byog-os-browser-btn' + (cls ? ' ' + cls : ''), fn); b.appendChild(api.svg(SYM[name])); b.title = label; b.setAttribute('aria-label', label); return b; }

    // ===================== The bars =====================
    var strip = h('div', 'byog-os-browser-strip'), tabList = h('div', 'byog-os-browser-tabs'), bar = h('div', 'byog-os-browser-toolbar'), marksBar = h('div', 'byog-os-browser-marks');
    tabList.setAttribute('role', 'tablist'); tabList.setAttribute('aria-label', 'Open tabs'); marksBar.setAttribute('aria-label', 'Bookmarks'); marksBar.setAttribute('role', 'group');
    strip.appendChild(tabList); strip.appendChild(tool('plus', 'New tab', 'byog-os-browser-newtab', function () { newTab(); }));
    var back = tool('arrowLeft', 'Back', '', function () { go(-1); }), forward = tool('arrowRight', 'Forward', '', function () { go(1); }), reload = tool('reload', 'Reload', '', reloadOrStop), home = tool('home', 'New tab page', 'byog-os-browser-homebtn', function () { ownPage('new'); });
    var form = h('form', 'byog-os-browser-form'), address = h('input', 'byog-os-input byog-os-browser-address'), hints = h('div', 'byog-os-browser-hints');
    form.noValidate = true; address.type = 'text'; address.inputMode = 'url'; address.autocomplete = 'off'; address.spellcheck = false; address.setAttribute('autocapitalize', 'off'); address.placeholder = 'Search or type an address';
    address.setAttribute('aria-label', 'Address or search'); address.setAttribute('role', 'combobox'); address.setAttribute('aria-expanded', 'false'); address.setAttribute('aria-autocomplete', 'list');
    hints.id = 'byog-os-browser-hints-' + app.id; hints.setAttribute('role', 'listbox'); hints.setAttribute('aria-label', 'Suggestions'); hints.hidden = true; address.setAttribute('aria-controls', hints.id);
    form.appendChild(address); form.appendChild(hints);
    var star = tool('star', 'Bookmark this page', 'byog-os-browser-star', toggleMark), keys = tool('keyboard', 'Show the keyboard', 'byog-os-browser-kbd', function () { typing.focus(); }), more = tool('more', 'Menu', 'byog-os-browser-more', mainMenu);
    more.setAttribute('aria-haspopup', 'menu');
    [back, forward, reload, home, form, star, keys, more].forEach(function (x) { bar.appendChild(x); });
    var finder = h('form', 'byog-os-browser-find'), findIn = h('input', 'byog-os-input'), findSay = h('span', 'byog-os-browser-findsay'); finder.hidden = true; findIn.type = 'text'; findIn.placeholder = 'Find on this page'; findIn.setAttribute('aria-label', 'Find on this page'); findSay.setAttribute('role', 'status');
    finder.appendChild(findIn); finder.appendChild(findSay); finder.appendChild(btn('Previous', 'byog-os-tool', function () { find(true); })); finder.appendChild(btn('Next', 'byog-os-tool', function () { find(false); })); finder.appendChild(btn('Done', 'byog-os-tool', function () { finder.hidden = true; if (seen()) typing.focus({ preventScroll: true }); }));
    var notice = h('div', 'byog-os-browser-notice'), noticeText = h('span'), noticeBtns = h('span', 'byog-os-browser-noticebtns'); notice.hidden = true; notice.setAttribute('role', 'status'); notice.appendChild(noticeText); notice.appendChild(noticeBtns);
    var stage = h('div', 'byog-os-browser-stage'), page = h('section', 'byog-os-browser-home'), canvas = h('canvas', 'byog-os-browser-canvas'), typing = h('textarea', 'byog-os-browser-typing'), link = h('div', 'byog-os-browser-linkbar'), cover = h('div', 'byog-os-browser-cover');
    canvas.hidden = link.hidden = cover.hidden = typing.hidden = true; canvas.setAttribute('role', 'img'); typing.setAttribute('aria-label', 'Web page. What you type goes to the page.'); typing.autocomplete = 'off'; typing.spellcheck = false; typing.setAttribute('autocapitalize', 'off'); typing.setAttribute('autocorrect', 'off');
    [page, canvas, typing, link, cover].forEach(function (x) { stage.appendChild(x); });
    var files = h('div', 'byog-os-browser-files'); files.hidden = true;
    [strip, bar, marksBar, finder, notice, stage, files].forEach(function (x) { root.appendChild(x); });

    function say(text, actions) { // actions: [[label, function]]
      noticeText.textContent = text || ''; noticeBtns.textContent = ''; notice.hidden = !text;
      if (text) (actions || []).concat([['Close', function () { notice.hidden = true; }]]).forEach(function (a) { noticeBtns.appendChild(btn(a[0], 'byog-os-tool', a[1])); });
    }
    function noClip() { say('Browser may not use the clipboard.', [['Change this', function () { OS.registry.open('library', 'browser'); }]]); }
    function copy(text) {
      if (!mayClip()) { noClip(); return; }
      if (!navigator.clipboard) { say('Copying needs a secure connection.'); return; }
      navigator.clipboard.writeText(text).catch(function () { say('Your browser did not allow copying.', [['Copy', function () { notice.hidden = true; copy(text); }]]); });
    }
    function outside(url) { OS.security.openOutside(url); }

    // ===================== Tabs =====================
    function by(id) { return tabs.filter(function (t) { return t.id === id; })[0]; }
    function cur() { return by(active); }
    function seen() { var t = cur(); return !!t && !!t.rid && !t.view; } // the page of a server tab is in front
    function makeTab(at) { var t = { id: 't' + (++count), url: '', title: '', icon: '', loading: false, back: false, forward: false, zoom: 1, view: 'new', rid: '', frame: null, entries: [], at: -1 }; tabs.splice(at == null ? tabs.length : at, 0, t); return t; }
    function newTab(url) { var t = makeTab(); pick(t.id); if (url) visit(url); else if (!api.narrow()) address.focus(); return t; }
    function pick(id) {
      var t = by(id); if (!t) return;
      var was = active; active = id; notice.hidden = finder.hidden = true; closeList(); link.hidden = true;
      if (was !== id) { address.value = t.url; canvas.width = canvas.height = 0; }
      if (t.rid) { link_.send({ t: 'show', id: t.rid }); if (!t.view && document.activeElement !== address) typing.focus({ preventScroll: true }); }
      render();
    }
    function closeTab(id) {
      var t = by(id), i = tabs.indexOf(t); if (!t) return;
      if (t.url) { closed.push(t.url); closed = closed.slice(-20); }
      if (t.rid) link_.send({ t: 'close', id: t.rid });
      if (t.frame) t.frame.remove();
      tabs.splice(i, 1);
      if (!tabs.length) makeTab();
      if (active === id) { active = null; pick((tabs[i] || tabs[i - 1] || tabs[0]).id); } else render();
    }
    function ownPage(view) { var t = cur(); t.view = view; t.loading = t.rid ? t.loading : false; address.value = view === 'new' ? '' : t.url; link.hidden = true; render(); if (view === 'new' && !api.narrow()) address.focus(); }

    function visit(value) {
      var url, t = cur(); try { url = resolve(value); } catch (e) { say(e.message); address.focus(); return false; }
      notice.hidden = true; t.view = ''; address.value = url;
      if (t.rid) { t.url = url; t.loading = true; link_.send({ t: 'go', id: t.rid, url: url }); typing.focus({ preventScroll: true }); }
      else if (link_.state === 'on' && !t.frame) { t.url = url; t.title = ''; t.loading = true; link_.send({ t: 'new', url: url, ref: t.id }); typing.hidden = false; typing.focus({ preventScroll: true }); }
      else if (link_.state === 'joining' && !t.frame) { t.url = url; t.loading = true; t.waits = true; } // opened as soon as the server answers
      else simple(t, url, true);
      render(); return true;
    }
    // The simple view: an iframe for each tab
    function simple(t, url, add) {
      if (!t.frame) {
        t.frame = h('iframe', 'byog-os-browser-frame'); t.frame.setAttribute('sandbox', SANDBOX); t.frame.setAttribute('referrerpolicy', 'no-referrer'); stage.insertBefore(t.frame, canvas);
        t.frame.addEventListener('load', function () { t.loading = false; render(); });
      }
      t.view = ''; t.waits = false; if (add) { t.entries = t.entries.slice(0, t.at + 1).concat(url); t.at++; }
      t.url = url; t.title = hostOf(url); t.icon = ''; t.loading = true; t.back = t.at > 0; t.forward = t.at < t.entries.length - 1; t.frame.title = 'Web page from ' + t.title; t.frame.src = url;
      record(url, ''); if (t.id === active) address.value = url;
      if (navigator.onLine === false) say('You are offline. Web pages need an internet connection.');
      else if (!t.told) { t.told = true; say(server() ? 'Your browser server can\u2019t be reached, so this is the simple view. Many sites refuse to show in it.' : 'Many sites refuse to show here and stay blank.', [['Open in your own browser', function () { outside(t.url); }]].concat(server() ? [['Try again', function () { link_.open(); notice.hidden = true; }]] : [['Connect a server', askServer]])); }
      render();
    }
    function go(by_) {
      var t = cur();
      if (t.view) { if (t.url && by_ < 0) { t.view = ''; address.value = t.url; render(); } return; }
      if (t.rid) link_.send({ t: by_ < 0 ? 'back' : 'forward', id: t.rid });
      else if (t.frame && t.entries[t.at + by_]) { t.at += by_; simple(t, t.entries[t.at], false); }
    }
    function reloadOrStop() {
      var t = cur(); if (t.view || !t.url) return;
      if (t.rid) link_.send({ t: t.loading ? 'stop' : 'reload', id: t.rid }); else if (t.frame) { t.loading = true; t.frame.src = t.url; render(); }
    }
    function zoom(by_) { var t = cur(), steps = [.25, .33, .5, .67, .75, .8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4], i = steps.indexOf(t.zoom); if (!t.rid) return; t.zoom = by_ ? steps[Math.max(0, Math.min(steps.length - 1, (i < 0 ? 7 : i) + by_))] : 1; link_.send({ t: 'zoom', id: t.rid, z: t.zoom }); }

    // ===================== Bookmarks =====================
    function marked(url) { return marks().filter(function (m) { return m.url === url; })[0]; }
    function saveMarks(v) { if (!store(MARKS, v)) say('This browser has no room left to save bookmarks.'); live.forEach(function (w) { w.render(); }); }
    function toggleMark() {
      var t = cur(), m = marked(t.url); if (t.view || !t.url) return;
      if (m) { saveMarks(marks().filter(function (x) { return x.url !== t.url; })); return; }
      K.dialog(app, { title: 'Add bookmark', text: t.url.length > 90 ? t.url.slice(0, 90) + '\u2026' : t.url, value: t.title || hostOf(t.url), ok: 'Add' }).then(function (v) { if (v == null) return; saveMarks([{ label: v.trim().slice(0, 80) || hostOf(t.url), url: t.url }].concat(marks())); });
    }
    function rename(m) { K.dialog(app, { title: 'Rename bookmark', value: m.label, ok: 'Save' }).then(function (v) { if (v == null || !v.trim()) return; saveMarks(marks().map(function (x) { return x.url === m.url ? { label: v.trim().slice(0, 80), url: x.url } : x; })); }); }

    // ===================== Our own pages =====================
    function linkRow(item, title, note, drop, extra) {
      var row = h('div', 'byog-os-browser-row'), b = btn('', 'byog-os-browser-open', function () { visit(item.url); });
      b.appendChild(h('strong', '', title)); b.appendChild(h('span', '', note)); b.title = item.url; row.appendChild(b); if (extra) row.appendChild(extra);
      var x = tool('close', 'Remove ' + title, 'byog-os-browser-remove', drop); row.appendChild(x); return row;
    }
    function drawPage(view) {
      page.textContent = ''; var card = h('div', 'byog-os-browser-homecard'); page.appendChild(card);
      if (view === 'new') {
        var f = h('form', 'byog-os-browser-homeform'), i = h('input', 'byog-os-input'), g = h('button', 'byog-os-btn', 'Go'); f.noValidate = true; i.type = 'text'; i.autocomplete = 'off'; i.placeholder = 'Search ' + engine()[0] + ' or type an address'; i.setAttribute('aria-label', 'Search or type an address on this page'); g.type = 'submit';
        f.appendChild(i); f.appendChild(g); f.addEventListener('submit', function (e) { e.preventDefault(); visit(i.value); }); card.appendChild(h('h2', '', 'New tab')); card.appendChild(f);
        var m = marks(), done = {}, recent = past().filter(function (x) { var k = hostOf(x.url); if (done[k]) return false; done[k] = 1; return true; }).slice(0, 8);
        [['Bookmarks', m.slice(0, 12)], ['Recently visited', recent]].forEach(function (s) {
          if (!s[1].length) return; card.appendChild(h('h3', '', s[0])); var box = h('div', 'byog-os-browser-tiles'); card.appendChild(box);
          s[1].forEach(function (x) { var t = x.label || x.title || hostOf(x.url), b = btn('', 'byog-os-browser-tile', function () { visit(x.url); }); b.appendChild(h('span', 'byog-os-browser-letter', (hostOf(x.url)[0] || '?').toUpperCase())); b.appendChild(h('span', 'byog-os-browser-tiletext', t)); b.title = x.url; box.appendChild(b); });
        });
        var foot = h('p', 'byog-os-browser-note'), s = server(); card.appendChild(foot);
        foot.textContent = !s ? 'This is the simple view: many sites refuse to show in it. Connect a browser server to open every site. ' : link_.state === 'on' ? 'Pages open on your browser server. ' : link_.state === 'joining' ? 'Connecting to your browser server\u2026 ' : (link_.why || 'Your browser server can\u2019t be reached.') + ' Pages open in the simple view until it is back. ';
        foot.appendChild(btn(s ? 'Browser server' : 'Connect a server', 'byog-os-linkbtn', askServer));
      } else {
        var isHist = view === 'history', all = isHist ? past() : marks(), q = h('input', 'byog-os-input'), rows = h('div', 'byog-os-browser-rows'); q.type = 'search'; q.placeholder = isHist ? 'Search history' : 'Search bookmarks'; q.setAttribute('aria-label', q.placeholder);
        card.appendChild(h('h2', '', isHist ? 'History' : 'Bookmarks')); card.appendChild(q); card.appendChild(rows);
        var paint = function () {
          rows.textContent = ''; var w = q.value.trim().toLowerCase(), day = '', loc = OS.time.locale(), hits = all.filter(function (x) { return ((x.title || x.label || '') + ' ' + x.url).toLowerCase().indexOf(w) !== -1; });
          hits.forEach(function (x) {
            if (isHist) { var d = new Date(x.time), n = d.toLocaleDateString(loc, { weekday: 'long', day: 'numeric', month: 'long' }); if (n !== day) { day = n; rows.appendChild(h('h3', '', n)); } }
            rows.appendChild(linkRow(x, x.label || x.title || hostOf(x.url), (isHist ? new Date(x.time).toLocaleTimeString(loc, { hour: '2-digit', minute: '2-digit' }) + ' \u00b7 ' : '') + hostOf(x.url), function () {
              if (isHist) { store(HISTORY, past().filter(function (y) { return y.url !== x.url || y.time !== x.time; })); all = past(); paint(); } else saveMarks(marks().filter(function (y) { return y.url !== x.url; }));
            }, isHist ? null : btn('Rename', 'byog-os-tool', function () { rename(x); })));
          });
          if (!hits.length) rows.appendChild(h('p', 'byog-os-browser-note', w ? 'Nothing fits.' : isHist ? 'Pages you visit are listed here, on this device only.' : 'Use the star next to the address to keep a page here.'));
        };
        q.addEventListener('input', paint); paint();
        if (isHist && all.length) card.appendChild(btn('Clear history', null, clearHistory));
      }
    }
    function clearHistory() { store(HISTORY, null); live.forEach(function (w) { w.render(true); }); }

    // ===================== Drawing =====================
    var drawn = '';
    function render(fresh) {
      var t = cur(); if (!t) return;
      tabList.textContent = '';
      tabs.forEach(function (x) {
        var on = x.id === active, name = x.view === 'history' ? 'History' : x.view === 'bookmarks' ? 'Bookmarks' : x.view === 'new' && !x.url ? 'New tab' : x.title || hostOf(x.url) || 'New tab';
        var el = h('div', 'byog-os-browser-tab' + (on ? ' is-on' : '')), b = btn('', 'byog-os-browser-tabname', function () { pick(x.id); });
        if (x.loading) b.appendChild(h('span', 'byog-os-browser-spin')); else if (x.icon && !x.view) { var im = h('img'); im.alt = ''; im.src = x.icon; b.appendChild(im); } else b.appendChild(api.svg(SYM.browser));
        b.appendChild(h('span', '', name)); b.title = name; b.setAttribute('role', 'tab'); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1;
        el.addEventListener('auxclick', function (e) { if (e.button === 1) { e.preventDefault(); closeTab(x.id); } });
        var c = tool('close', 'Close ' + name, 'byog-os-browser-tabclose', function () { closeTab(x.id); }); el.appendChild(b); el.appendChild(c); tabList.appendChild(el);
        if (on && tabList.scrollWidth > tabList.clientWidth) tabList.scrollLeft = Math.max(0, el.offsetLeft - 40);
      });
      var web = !t.view && !!t.url, m = marks(), srv = !!t.rid || t.waits || (web && !t.frame);
      back.disabled = t.view ? !t.url : !t.back; forward.disabled = !!t.view || !t.forward; reload.disabled = !web; star.disabled = !web;
      reload.firstChild.replaceWith(api.svg(t.loading && t.rid ? SYM.close : SYM.reload)); reload.title = t.loading && t.rid ? 'Stop' : 'Reload'; reload.setAttribute('aria-label', reload.title);
      var is = web && marked(t.url); star.firstChild.replaceWith(api.svg(is ? SYM.starFilled : SYM.star)); star.setAttribute('aria-pressed', String(!!is)); star.title = is ? 'Remove this bookmark' : 'Bookmark this page'; star.setAttribute('aria-label', star.title); star.classList.toggle('is-on', !!is);
      if (document.activeElement !== address) address.value = t.view ? '' : t.url;
      marksBar.hidden = !m.length || t.view === 'new'; marksBar.textContent = ''; m.slice(0, 20).forEach(function (x) { var b = btn(x.label, 'byog-os-browser-mark', function () { visit(x.url); }); b.title = x.url; marksBar.appendChild(b); });
      page.hidden = !t.view; tabs.forEach(function (x) { if (x.frame) x.frame.hidden = x.id !== active || !!x.view; });
      canvas.hidden = !(web && srv); typing.hidden = canvas.hidden; keys.hidden = !seen(); canvas.setAttribute('aria-label', 'Web page: ' + (t.title || t.url));
      root.classList.toggle('is-tabbed', tabs.length > 1);
      var key = t.view + '|' + link_.state + '|' + (link_.why || '') + '|' + m.length + JSON.stringify(m) + P.get('browser.search'); if (t.view && (fresh || key !== drawn || !page.firstChild)) { drawn = key; drawPage(t.view); } else if (!t.view) drawn = '';
      cover.hidden = !(web && srv && link_.state !== 'on'); cover.textContent = '';
      if (!cover.hidden) {
        cover.appendChild(h('p', '', link_.state === 'joining' ? 'Connecting to your browser server\u2026' : link_.why || 'The connection to your browser server was lost. Trying again\u2026'));
        var row = h('div', 'byog-os-set-row'); if (link_.state !== 'joining') row.appendChild(btn(link_.state === 'taken' ? 'Use it here' : 'Try now', 'byog-os-btn', function () { link_.open(); }));
        row.appendChild(btn('Open in the simple view', null, function () { t.rid = ''; t.waits = false; simple(t, t.url, true); })); cover.appendChild(row);
      }
      link_.watch();
    }

    // ===================== The address bar =====================
    var pickAt = -1, found = [];
    function suggest() {
      var q = address.value.trim(), w = q.toLowerCase(), used = {}; found = []; pickAt = -1;
      if (q) marks().concat(past()).forEach(function (x) { var t = x.label || x.title || ''; if (found.length < 6 && !used[x.url] && (t + ' ' + x.url).toLowerCase().indexOf(w) !== -1) { used[x.url] = 1; found.push([t || hostOf(x.url), x.url, x.url]); } });
      if (q) found.push(['Search ' + engine()[0] + ' for \u201c' + q + '\u201d', '', searchFor(q)]);
      hints.textContent = ''; found.forEach(function (f, i) { var o = h('div', 'byog-os-browser-hint'); o.id = hints.id + i; o.setAttribute('role', 'option'); o.setAttribute('aria-selected', 'false'); o.appendChild(h('strong', '', f[0])); if (f[1]) o.appendChild(h('span', '', f[1])); o.addEventListener('pointerdown', function (e) { e.preventDefault(); hideHints(); visit(f[2]); if (!seen()) address.blur(); }); hints.appendChild(o); });
      hints.hidden = !found.length; address.setAttribute('aria-expanded', String(!hints.hidden));
    }
    function hideHints() { hints.hidden = true; pickAt = -1; address.setAttribute('aria-expanded', 'false'); address.removeAttribute('aria-activedescendant'); }
    address.addEventListener('input', suggest); address.addEventListener('focus', function () { setTimeout(function () { if (document.activeElement === address) address.select(); }, 0); }); address.addEventListener('blur', hideHints);
    address.addEventListener('keydown', function (e) {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !hints.hidden) { e.preventDefault(); pickAt = (pickAt + (e.key === 'ArrowDown' ? 1 : found.length + (pickAt < 0 ? 0 : -1))) % found.length; Array.prototype.forEach.call(hints.children, function (o, i) { o.setAttribute('aria-selected', String(i === pickAt)); }); address.setAttribute('aria-activedescendant', hints.id + pickAt); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (!hints.hidden) hideHints(); else { address.value = cur().view ? '' : cur().url; address.select(); } }
    });
    form.addEventListener('submit', function (e) { e.preventDefault(); var v = pickAt >= 0 ? found[pickAt][2] : address.value; hideHints(); if (visit(v) && !cur().rid && !cur().waits) address.blur(); });

    // ===================== Menus and the keyboard =====================
    function mainMenu() {
      var t = cur(), web = !t.view && t.url, r = more.getBoundingClientRect(), on = seen() && link_.state === 'on';
      api.showMenu(r.right - 220, r.bottom + 4, [
        { label: 'New tab', fn: function () { newTab(); } }, { label: 'Reopen closed tab', disabled: !closed.length, fn: function () { newTab(closed.pop()); } }, '-',
        { label: web && marked(t.url) ? 'Remove this bookmark' : 'Bookmark this page', disabled: !web, fn: toggleMark },
        { label: 'Bookmarks', fn: function () { ownPage('bookmarks'); } }, { label: 'History', fn: function () { ownPage('history'); } }, { label: 'Downloads', disabled: !mayUseFiles(), fn: function () { folder().then(function () { OS.registry.open('files', { path: '/Downloads' }); }); } }, '-',
        { label: 'Find on this page', disabled: !on, fn: openFind }, { label: 'Zoom in', disabled: !on, fn: function () { zoom(1); } }, { label: 'Zoom out', disabled: !on, fn: function () { zoom(-1); } }, t.zoom !== 1 ? { label: 'Back to 100% (now ' + Math.round(t.zoom * 100) + '%)', fn: function () { zoom(0); } } : null, '-',
        { label: 'Copy address', disabled: !web, fn: function () { copy(t.url); } }, { label: 'Open in your own browser', disabled: !web, fn: function () { outside(t.url); } }, '-',
        { label: 'Clear browsing data\u2026', fn: clearAll }, { label: server() ? 'Browser server\u2026' : 'Connect a server\u2026', fn: askServer }
      ], 'Browser menu');
    }
    function clearAll() {
      var on = link_.state === 'on';
      K.dialog(app, { title: 'Clear browsing data?', text: 'This clears the history on this device' + (on ? ', and on your server it closes all tabs and deletes cookies, sign-ins and stored site data' : '') + '. Bookmarks and downloads stay.' + (server() && !on ? ' Your server is not connected, so its data stays.' : ''), choices: [{ id: 'yes', label: 'Clear', danger: true }, { id: 'cancel', label: 'Cancel', primary: true }] }).then(function (x) {
        if (x !== 'yes') return; closed = []; clearHistory();
        if (on) { tabs.filter(function (t) { return t.rid; }).forEach(function (t) { tabs.splice(tabs.indexOf(t), 1); }); if (!cur()) { var t = tabs[0] || makeTab(); active = t.id; } link_.open(true); render(); }
      });
    }
    function askServer() {
      var s = server();
      var ask = s ? K.dialog(app, { title: 'Browser server', text: hostOf(s.url) + (link_.state === 'on' ? ' is connected as \u201c' + link_.name + '\u201d' + (link_.sound ? '.' : ', without sound.') : ' is not connected.') + ' Whoever runs that server could see what you open there.', choices: [{ id: 'cancel', label: 'Close', primary: true }, { id: 'new', label: 'Use another code' }, { id: 'off', label: 'Disconnect' }] }) : Promise.resolve('new');
      ask.then(function (x) {
        if (x === 'off') { store(SERVER, null); link_.close(); tabs.forEach(function (t) { t.rid = ''; t.waits = false; if (t.url && !t.frame) t.view = 'new'; }); render(true); return; }
        if (x !== 'new') return;
        K.dialog(app, { title: 'Connect a browser server', text: 'With a browser server of your own, every site opens here. The folder browser-server in the project explains how to set one up. Paste the connection code it gives you. The code stays on this device.', value: '', ok: 'Connect' }).then(function (v) {
          if (v == null) return; var c; try { c = readCode(v); } catch (e) { say(e.message, [['Try again', askServer]]); return; }
          if (!store(SERVER, c)) { say('This browser has no room left to save the code.'); return; } link_.open();
        });
      });
    }
    function openFind() { finder.hidden = false; findSay.textContent = ''; findIn.focus(); findIn.select(); }
    function find(back_) { if (findIn.value) link_.send({ t: 'find', text: findIn.value, back: back_ }); }
    finder.addEventListener('submit', function (e) { e.preventDefault(); find(false); }); finder.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finder.hidden = true; if (seen()) typing.focus({ preventScroll: true }); } });
    // Your own browser keeps Ctrl+T and Ctrl+W for itself, except in an installed window or full screen.
    function shortcut(e) {
      var c = e.ctrlKey || e.metaKey, k = e.key.toLowerCase(), i = tabs.indexOf(cur());
      var f = c && !e.altKey ? { l: function () { address.focus(); address.select(); }, t: function () { newTab(); }, w: function () { closeTab(active); }, r: reloadOrStop, d: toggleMark, f: seen() ? openFind : null, h: function () { ownPage('history'); }, '=': seen() ? function () { zoom(1); } : null, '+': seen() ? function () { zoom(1); } : null, '-': seen() ? function () { zoom(-1); } : null, '0': seen() ? function () { zoom(0); } : null, tab: function () { pick(tabs[(i + (e.shiftKey ? tabs.length - 1 : 1)) % tabs.length].id); } }[k]
        : e.altKey && !c ? { arrowleft: function () { go(-1); }, arrowright: function () { go(1); } }[k] : k === 'f5' ? reloadOrStop : null;
      if (!f || (c && e.shiftKey && k !== 'tab' && k !== '+')) return false;
      e.preventDefault(); e.stopPropagation(); f(); return true;
    }
    root.addEventListener('keydown', function (e) { if (!e.defaultPrevented) shortcut(e); });
    tabList.addEventListener('keydown', function (e) { var i = tabs.indexOf(cur()), n = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? tabs.length - 1 : 0; if (!n || !/tabname/.test(e.target.className)) return; e.preventDefault(); pick(tabs[(i + n) % tabs.length].id); var b = tabList.querySelector('.is-on button'); if (b) b.focus(); });

    // ===================== A server tab: pointer, wheel, touch, keys =====================
    var at = { x: 0, y: 0, cx: 0, cy: 0 }, clicks = 0, last = { t: 0, b: -1, x: 0, y: 0 }, moving = 0, newest = null, touch = null, touched = false;
    function mods(e) { return (e.altKey ? 1 : 0) | (e.ctrlKey || e.metaKey ? 2 : 0) | (e.shiftKey ? 8 : 0); }
    function place(e) { var r = canvas.getBoundingClientRect(), k = r.width / canvas.offsetWidth || 1; at = { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k, cx: e.clientX, cy: e.clientY }; return at; }
    function mouse(t, e, n) { place(e); link_.send({ t: t, x: at.x, y: at.y, b: t === 'move' ? undefined : e.button, bs: e.buttons, n: n, mod: mods(e) }); }
    canvas.addEventListener('pointerdown', function (e) {
      if (!seen()) return; e.preventDefault(); closeList(); link_.wake(); touched = e.pointerType === 'touch';
      if (touched) { place(e); touch = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, vy: 0, vx: 0, t: Date.now() }; cancelAnimationFrame(glide); touch.hold = setTimeout(function () { if (touch && !touch.moved) { touch.done = true; press(2); } }, 550); return; }
      canvas.setPointerCapture(e.pointerId); typing.focus({ preventScroll: true });
      var now = Date.now(); clicks = e.button === last.b && now - last.t < 500 && Math.abs(e.clientX - last.x) + Math.abs(e.clientY - last.y) < 8 ? clicks % 3 + 1 : 1; last = { t: now, b: e.button, x: e.clientX, y: e.clientY };
      mouse('down', e, clicks);
    });
    function press(b) { ['move', 'down', 'up2'].forEach(function (t) { link_.send({ t: t, x: at.x, y: at.y, b: b, bs: t === 'down' ? (b ? 2 : 1) : 0, n: 1 }); }); }
    canvas.addEventListener('pointermove', function (e) {
      if (!seen()) return;
      if (touch) {
        var dx = touch.x - e.clientX, dy = touch.y - e.clientY; if (!touch.moved && Math.abs(e.clientX - touch.sx) + Math.abs(e.clientY - touch.sy) < 10) return;
        touch.moved = true; clearTimeout(touch.hold); if (touch.done) return; var now = Date.now(), dt = Math.max(1, now - touch.t); touch.vx = dx / dt; touch.vy = dy / dt; touch.t = now; touch.x = e.clientX; touch.y = e.clientY; link_.send({ t: 'wheel', x: at.x, y: at.y, dx: dx, dy: dy }); return;
      }
      if (e.pointerType === 'touch') return;
      newest = e; if (!moving) moving = requestAnimationFrame(function () { moving = 0; mouse('move', newest); }); // one position per picture is enough
    });
    var glide = 0;
    function endTouch() {
      var t = touch; touch = null; if (!t) return; clearTimeout(t.hold); if (t.done) return;
      if (!t.moved) { typing.value = ' '; press(0); if (document.activeElement === typing) return; if (editing) typing.focus({ preventScroll: true }); return; }
      if (Date.now() - t.t > 60) return; var vx = t.vx * 16, vy = t.vy * 16;
      (function step() { vx *= .94; vy *= .94; if (Math.abs(vx) + Math.abs(vy) < .6) return; link_.send({ t: 'wheel', x: at.x, y: at.y, dx: vx, dy: vy }); glide = requestAnimationFrame(step); })();
    }
    canvas.addEventListener('pointerup', function (e) { if (touch) { endTouch(); return; } if (seen() && e.pointerType !== 'touch') { if (moving) { cancelAnimationFrame(moving); moving = 0; } mouse('up2', e, clicks); } });
    canvas.addEventListener('pointercancel', function () { if (touch) { clearTimeout(touch.hold); touch = null; } });
    canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); e.stopPropagation(); });
    canvas.addEventListener('wheel', function (e) { if (!seen()) return; e.preventDefault(); if (e.ctrlKey) { zoom(e.deltaY < 0 ? 1 : -1); return; } place(e); closeList(); var k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? canvas.offsetHeight : 1; link_.send({ t: 'wheel', x: at.x, y: at.y, dx: (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * k, dy: (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * k }); }, { passive: false });

    var prev = ' ', editing = false;
    function key(e, up) { link_.send({ t: 'key', up: up, key: e.key, code: e.code, kc: e.keyCode, mod: mods(e), rep: e.repeat, loc: e.location }); }
    function tap(name, kc) { link_.send({ t: 'key', key: name, code: name, kc: kc }); link_.send({ t: 'key', up: true, key: name, code: name, kc: kc }); }
    typing.addEventListener('keydown', function (e) {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 || !seen()) return;
      link_.wake(); var c = e.ctrlKey || e.metaKey;
      if (c && !e.altKey && e.key.toLowerCase() === 'v') return; // arrives as a paste event
      if (shortcut(e)) return; if (/^(F\d+|Dead|Process|Unidentified|OS|Meta)$/.test(e.key)) return;
      e.preventDefault(); e.stopPropagation(); key(e, false);
    });
    typing.addEventListener('keyup', function (e) { if (e.isComposing || e.keyCode === 229 || !seen() || /^(F\d+|Dead|Process|Unidentified|OS|Meta)$/.test(e.key)) return; key(e, true); });
    typing.addEventListener('paste', function (e) { e.preventDefault(); if (!mayClip()) { noClip(); return; } var t = e.clipboardData && e.clipboardData.getData('text/plain'); if (t) link_.send({ t: 'text', text: t }); });
    var tabbed = false; root.addEventListener('keydown', function (e) { tabbed = e.key === 'Tab'; }, true); root.addEventListener('pointerdown', function () { tabbed = false; }, true);
    typing.addEventListener('focus', function () { reset(); stage.classList.toggle('is-keyed', tabbed); }); typing.addEventListener('blur', function () { stage.classList.remove('is-keyed'); }); typing.addEventListener('compositionend', function () { if (!touched) { flush(); reset(); } });
    function reset() { typing.value = prev = ' '; try { typing.setSelectionRange(1, 1); } catch (e) {} } // a space, so that a phone's Backspace has something to delete
    // Phone keyboards and input methods change the text instead of sending keys: send the difference.
    function flush() { var v = typing.value, i = 0; while (i < v.length && v[i] === prev[i]) i++; for (var n = prev.length - i; n > 0; n--) tap('Backspace', 8); var add = v.slice(i); if (/\n$/.test(add)) { if (add.length > 1) link_.send({ t: 'text', text: add.slice(0, -1) }); tap('Enter', 13); reset(); return; } if (add) link_.send({ t: 'text', text: add }); prev = v; if (!v || v.length > 200) reset(); }
    typing.addEventListener('input', function (e) { if (e.isComposing && !touched) return; flush(); });

    // A dropdown list of the page
    var box = null;
    function closeList() { if (box) { box.remove(); box = null; } }
    function showList(m) {
      closeList(); box = h('div', 'byog-os-browser-list'); box.setAttribute('role', 'listbox'); box.setAttribute('aria-label', 'Choose'); var group = '';
      m.options.forEach(function (o, i) { if (o.g && o.g !== group) box.appendChild(h('div', 'byog-os-browser-listgroup', o.g)); group = o.g; var b = btn(o.t || '\u00a0', 'byog-os-browser-option', function () { link_.send({ t: 'pick', i: i }); closeList(); typing.focus({ preventScroll: true }); }); b.setAttribute('role', 'option'); b.setAttribute('aria-selected', String(i === m.index)); b.disabled = o.off; box.appendChild(b); });
      stage.appendChild(box); box.style.left = Math.max(4, Math.min(at.x - 10, stage.clientWidth - box.offsetWidth - 4)) + 'px'; box.style.top = Math.max(4, Math.min(at.y + 12, stage.clientHeight - box.offsetHeight - 4)) + 'px';
      var s = box.querySelector('[aria-selected="true"]') || box.querySelector('button'); if (s) { s.focus({ preventScroll: true }); box.scrollTop = s.offsetTop - box.clientHeight / 2; }
      box.addEventListener('keydown', function (e) {
        var all = Array.prototype.slice.call(box.querySelectorAll('button:not([disabled])')), i = all.indexOf(document.activeElement);
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); (all[i + (e.key === 'ArrowDown' ? 1 : -1)] || all[i]).focus(); } else if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); closeList(); typing.focus({ preventScroll: true }); }
        else if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey) { var hit = all.slice(i + 1).concat(all).filter(function (b) { return b.textContent.toLowerCase().indexOf(e.key.toLowerCase()) === 0; })[0]; if (hit) hit.focus(); } e.stopPropagation();
      });
    }
    function pageMenu(m) {
      var t = cur(), items = [];
      if (m.link) items.push({ label: 'Open link in new tab', fn: function () { link_.send({ t: 'new', url: m.link }); } }, { label: 'Copy link', fn: function () { copy(m.link); } }, '-');
      if (m.image) items.push({ label: 'Open image in new tab', fn: function () { link_.send({ t: 'new', url: m.image }); } }, { label: 'Copy image address', fn: function () { copy(m.image); } }, '-');
      if (m.text) items.push({ label: 'Copy', fn: function () { copy(m.text); } }, { label: 'Search ' + engine()[0] + ' for \u201c' + (m.text.length > 24 ? m.text.slice(0, 24) + '\u2026' : m.text) + '\u201d', fn: function () { link_.send({ t: 'new', url: searchFor(m.text.slice(0, 1000)) }); } }, '-');
      if (m.edit) items.push({ label: 'Paste', fn: function () { if (!mayClip()) noClip(); else if (navigator.clipboard && navigator.clipboard.readText) navigator.clipboard.readText().then(function (x) { if (x) link_.send({ t: 'text', text: x }); }, function () { say('Your browser did not allow pasting from the menu. Use Ctrl+V.'); }); else say('Use Ctrl+V to paste.'); } }, '-');
      items.push({ label: 'Back', disabled: !t.back, fn: function () { go(-1); } }, { label: 'Forward', disabled: !t.forward, fn: function () { go(1); } }, { label: 'Reload', fn: reloadOrStop }, '-', { label: 'Bookmark this page', fn: toggleMark });
      api.showMenu(at.cx, at.cy, items, 'Page menu');
    }

    // ===================== Downloads and uploads =====================
    var down = {};
    function folder() { var F = window.__byogOSFS; return Promise.resolve(F.exists('/Downloads') || F.mkdir('/Downloads')); }
    function drawFiles() {
      files.textContent = ''; Object.keys(down).forEach(function (id) {
        var d = down[id], row = h('div', 'byog-os-browser-file'); row.appendChild(h('strong', '', d.name));
        row.appendChild(h('span', '', { busy: 'Downloading' + (d.total ? ' ' + Math.min(99, Math.round(d.got / d.total * 100)) + '%' : '\u2026'), sending: 'Saving\u2026', ready: 'Saving\u2026', done: d.where || 'Saved', failed: 'Failed', big: 'Too big (the limit is 64 MB)' }[d.state] || ''));
        if (d.path) row.appendChild(btn('Show', 'byog-os-tool', function () { OS.registry.open('files', { path: '/Downloads' }); })); row.appendChild(tool('close', 'Hide ' + d.name, 'byog-os-browser-remove', function () { delete down[id]; drawFiles(); })); files.appendChild(row);
      }); files.hidden = !files.firstChild;
    }
    function gotFile(m) {
      var d = down[m.id] || (down[m.id] = { parts: [], got: 0 }); d.name = m.name; d.total = m.total; d.state = m.state; if (m.state === 'busy') d.got = m.got; if (m.state === 'sending') d.parts = [];
      if (m.state === 'done') { var blob = new Blob(d.parts), name = m.name.replace(/[\\/:*?"<>|\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^\.+/, '') || 'download', type = MIMES[name.split('.').pop().toLowerCase()] || 'application/octet-stream'; d.parts = []; keep(new File([blob], name, { type: type }), d); }
      drawFiles();
    }
    function keep(file, d) {
      OS.security.vet([file]).then(function (ok) { if (ok.length) keepIt(file, d); else { d.where = 'Not kept'; drawFiles(); } });
    }
    function keepIt(file, d) {
      function toDevice(why) { var u = URL.createObjectURL(file), a = h('a'); a.href = u; a.download = file.name; a.click(); setTimeout(function () { URL.revokeObjectURL(u); }, 10000); d.where = why; drawFiles(); }
      if (!mayUseFiles()) { toDevice('Sent to your device'); return; }
      var F = window.__byogOSFS; Promise.all([K.readFile(file), folder()]).then(function (r) { return F.create(F.uniqueName('/Downloads', file.name), r[0], file.type); }).then(function (n) { d.path = n.path; d.where = 'Saved in Downloads'; drawFiles(); }, function (e) { toDevice((e && e.message || 'Files could not keep it.') + ' It went to your device instead.'); });
    }
    function sendFile(n, name, base64) { for (var i = 0; i < base64.length || !i; i += 349524) link_.send({ t: 'up', n: n, name: name, data: base64.slice(i, i + 349524) }); } // a multiple of 4, so each piece stands alone
    function bytes(text) { var b = new TextEncoder().encode(text), s = ''; for (var i = 0; i < b.length; i += 8192) s += String.fromCharCode.apply(null, b.subarray(i, i + 8192)); return btoa(s); }
    function chooseFiles(m) {
      var choices = [{ id: 'dev', label: 'From this device', primary: true }]; if (mayUseFiles() && OS.webapps && OS.webapps.pickFile) choices.push({ id: 'os', label: 'From Files' }); choices.push({ id: 'cancel', label: 'Cancel' });
      K.dialog(app, { title: 'This site asks for ' + (m.many ? 'files' : 'a file'), text: hostOf(cur().url) + ' gets only what you choose, up to 64 MB each.', choices: choices }).then(function (x) {
        if (x === 'os') OS.webapps.pickFile(app, hostOf(cur().url)).then(function (n) { if (!n) return; var d = String(n.data == null ? '' : n.data), b = /^data:[^,]*;base64,/.exec(d); sendFile(0, n.path.split('/').pop(), b ? d.slice(b[0].length) : bytes(d)); link_.send({ t: 'upend' }); });
        else if (x === 'dev') {
          var i = h('input'); i.type = 'file'; i.multiple = m.many; i.addEventListener('change', function () {
            var all = Array.prototype.slice.call(i.files, 0, 20); if (all.some(function (f) { return f.size > link_.max; })) { say('A file is over the limit of 64 MB.'); return; }
            all.reduce(function (p, f, n) { return p.then(function () { return new Promise(function (done, no) { var r = new FileReader(); r.onload = function () { sendFile(n, f.name, String(r.result).split(',')[1] || ''); done(); }; r.onerror = no; r.readAsDataURL(f); }); }); }, Promise.resolve()).then(function () { if (all.length) link_.send({ t: 'upend' }); }, function () { say('The file could not be read.'); });
          }); i.click();
        }
      });
    }

    // ===================== The connection =====================
    var link_ = { state: 'off', why: '', name: '', sound: false, max: 67108864 }, ws = null, retry = 0, tries = 0, remote = null, sizeKey = '', watching = null, frames = 0, shown = 0;
    link_.send = function (o) { if (ws && ws.readyState === 1 && link_.state === 'on') ws.send(JSON.stringify(o)); };
    function view() { return { w: Math.max(200, stage.clientWidth), h: Math.max(150, stage.clientHeight), dpr: Math.min(2, window.devicePixelRatio || 1) }; }
    link_.open = function (wipe) {
      var s = server(); clearTimeout(retry); if (ws) { ws.onclose = ws.onmessage = null; ws.close(); ws = null; } if (!s || !open) { link_.state = 'off'; return; }
      link_.state = 'joining'; link_.why = ''; render(); var me;
      try { me = ws = new WebSocket(s.url.replace(/^http/, 'ws')); } catch (e) { link_.state = 'lost'; link_.why = 'The server\u2019s address does not work.'; render(); return; }
      var slow = setTimeout(function () { me.close(); }, 30000);
      me.binaryType = 'arraybuffer';
      me.onopen = function () { me.send(JSON.stringify(Object.assign({ t: 'hello', key: s.key, wipe: wipe === true }, view()))); };
      me.onmessage = function (e) { if (typeof e.data === 'string') { var m; try { m = JSON.parse(e.data); } catch (x) { return; } if (m.t === 'ready') clearTimeout(slow); heard(m); } else bin(e.data); };
      me.onclose = function () {
        clearTimeout(slow); if (ws !== me) return; ws = null; audio(null);
        if (link_.state === 'taken' || link_.state === 'refused') { render(); return; }
        link_.state = 'lost'; tries++;
        tabs.filter(function (t) { return t.waits; }).forEach(function (t) { simple(t, t.url, true); });
        retry = setTimeout(function () { link_.open(); }, [1000, 2000, 5000, 15000, 60000][Math.min(4, tries - 1)]); render();
      };
    };
    link_.close = function () { clearTimeout(retry); link_.state = 'off'; link_.why = ''; if (ws) { var w = ws; ws = null; w.close(); } audio(null); };
    link_.watch = function () { var on = open && !document.hidden && seen() && stage.clientWidth > 0; if (on !== watching && link_.state === 'on') { watching = on; link_.send({ t: 'watch', on: on }); } };
    function resized() { if (!open || !stage.clientWidth) { link_.watch(); return; } var v = view(), k = [v.w, v.h, v.dpr].join(); if (k !== sizeKey) { sizeKey = k; link_.send(Object.assign({ t: 'size' }, v)); } link_.watch(); }

    function heard(m) {
      var t;
      if (m.t === 'ready') { link_.state = 'on'; link_.why = ''; link_.name = m.name; link_.sound = m.sound; link_.max = m.maxFile || link_.max; tries = 0; remote = null; watching = null; sizeKey = ''; resized(); tabs.forEach(function (x) { if (x.waits) { x.waits = false; link_.send({ t: 'new', url: x.url, ref: x.id }); } }); render(); }
      else if (m.t === 'no') { link_.state = 'refused'; link_.why = { key: 'Your browser server does not know this code. Ask for a new one.', full: 'Your browser server is full right now.', start: 'Your browser server could not start Chromium.' }[m.why] || 'Your browser server said no.'; tabs.filter(function (x) { return x.waits; }).forEach(function (x) { simple(x, x.url, true); }); say(link_.why, [['Browser server', askServer]]); render(); }
      else if (m.t === 'taken') { link_.state = 'taken'; link_.why = 'You are using your browser server in another window or on another device.'; render(); }
      else if (m.t === 'tabs') merge(m);
      else if (m.t === 'cursor') { canvas.style.cursor = m.cursor; link.textContent = m.link; link.hidden = !m.link || !seen(); }
      else if (m.t === 'edit') { editing = m.on; if (m.on && touched && seen()) typing.focus({ preventScroll: true }); else if (!m.on && touched) typing.blur(); }
      else if (m.t === 'select') showList(m); else if (m.t === 'menu') pageMenu(m); else if (m.t === 'copy') copy(m.text); else if (m.t === 'file') gotFile(m); else if (m.t === 'files') chooseFiles(m); else if (m.t === 'note') { t = by(m.ref); if (t) { t.view = 'new'; t.url = ''; t.loading = false; render(); } say(m.text); }
      else if (m.t === 'found') findSay.textContent = m.ok ? '' : 'Not found';
      else if (m.t === 'dialog') {
        var who = hostOf(m.from) || 'This site', o = m.kind === 'beforeunload' ? { title: 'Leave this page?', text: 'What you entered may not be saved.', choices: [{ id: 'ok', label: 'Leave', primary: true }, { id: 'cancel', label: 'Stay' }] } : { title: who + ' says', text: m.text, choices: m.kind === 'alert' ? [{ id: 'ok', label: 'OK', primary: true }] : undefined };
        if (m.kind === 'prompt') o.value = m.value; else if (!o.choices) o.choices = [{ id: 'ok', label: 'OK', primary: true }, { id: 'cancel', label: 'Cancel' }];
        K.dialog(app, o).then(function (v) { link_.send({ t: 'dialog', id: m.id, ok: m.kind === 'prompt' ? v != null : v === 'ok', text: m.kind === 'prompt' ? v || '' : '' }); if (seen()) typing.focus({ preventScroll: true }); });
      }
    }
    function merge(m) {
      var ids = {}, first = remote === null, was = remote;
      m.tabs.forEach(function (r) {
        ids[r.id] = 1; var t = tabs.filter(function (x) { return x.rid === r.id; })[0] || tabs.filter(function (x) { return !x.rid && !x.frame && x.url && x.id === r.ref; })[0];
        if (!t) { t = makeTab(!first && cur() && r.id !== m.active ? tabs.indexOf(cur()) + 1 : null); t.view = ''; }
        t.rid = r.id; t.waits = false; if ((r.url && r.url !== t.url) || (r.title && r.title !== t.title)) { if (!first && r.url) record(r.url, r.title); }
        t.url = r.url || t.url; t.title = r.title; t.icon = r.icon; t.loading = r.loading; t.back = r.back; t.forward = r.forward; t.zoom = r.zoom;
      });
      tabs = tabs.filter(function (t) { return !t.rid || ids[t.rid]; });
      remote = m.active || '';
      var t = tabs.filter(function (x) { return x.rid === remote; })[0], now = cur();
      if (t && (remote !== was || !now) && (!first || !now || (now.view === 'new' && !now.url && !address.value && now.id !== t.id))) { // the server moved to another tab, for example one a link opened
        if (now && first) tabs.splice(tabs.indexOf(now), 1);
        if (active !== t.id) { active = t.id; canvas.width = canvas.height = 0; address.value = t.url; closeList(); if (first) link_.send({ t: 'show', id: t.rid }); }
      } else if (!now) { if (!tabs.length) makeTab(); active = tabs[tabs.length - 1].id; if (cur().rid) link_.send({ t: 'show', id: cur().rid }); }
      render();
    }
    function bin(buf) {
      var kind = new Uint8Array(buf, 0, 1)[0];
      if (kind === 1) {
        var n = ++frames; createImageBitmap(new Blob([new Uint8Array(buf, 1)], { type: 'image/jpeg' })).then(function (b) { if (n > shown && seen()) { shown = n; if (canvas.width !== b.width || canvas.height !== b.height) { canvas.width = b.width; canvas.height = b.height; } canvas.getContext('2d').drawImage(b, 0, 0); } b.close(); }).catch(function () {}).then(function () { link_.send({ t: 'ack' }); });
      } else if (kind === 2) audio(new Int16Array(buf, 2)); else if (kind === 3) { var d = down[new DataView(buf).getUint32(1)]; if (d) d.parts.push(new Uint8Array(buf, 5)); }
    }
    // Sound: short pieces, played one after another a tenth of a second behind
    var ac = null, vol = null, next = 0;
    link_.wake = function () { if (ac && ac.state === 'suspended') ac.resume(); };
    function audio(pcm) {
      if (!pcm) { if (ac) { ac.close(); ac = null; } return; }
      var g = OS.quick ? OS.quick.gain() : 1; if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      if (!ac) { var AC = window.AudioContext || window.webkitAudioContext; if (!AC) return; ac = new AC(); vol = ac.createGain(); vol.connect(ac.destination); next = 0; }
      if (ac.state !== 'running') { ac.resume(); return; } vol.gain.value = g; var n = pcm.length / 2, b = ac.createBuffer(2, n, 48000), l = b.getChannelData(0), r = b.getChannelData(1), i;
      for (i = 0; i < n; i++) { l[i] = pcm[2 * i] / 32768; r[i] = pcm[2 * i + 1] / 32768; }
      if (next < ac.currentTime + .02) next = ac.currentTime + .1; if (next > ac.currentTime + .6) return; // too far behind: skip a piece
      var s = ac.createBufferSource(); s.buffer = b; s.connect(vol); s.start(next); next += b.duration;
    }

    // ===================== Opening and closing the window =====================
    var ro = window.ResizeObserver ? new ResizeObserver(function () { clearTimeout(ro.t); ro.t = setTimeout(resized, 120); }) : null; if (ro) ro.observe(stage);
    var me = { render: render, forget: function () { closed = []; }, hidden: function () { link_.watch(); }, offline: function (off) { if (off && open) say('You are offline. Web pages need an internet connection.'); else if (!off && open) { notice.hidden = true; if (link_.state === 'lost') link_.open(); } } };
    makeTab(); active = tabs[0].id; render();
    function begin() { if (open) return; open = true; if (live.indexOf(me) < 0) live.push(me); drawn = ''; link_.open(); render(); }
    app.onOpen = begin;
    app.onArg = function (url) { if (typeof url !== 'string') return; begin(); var t = cur(); if (t.view === 'new' && !t.url) visit(url); else newTab(url); };
    app.onClose = function () { open = false; live = live.filter(function (w) { return w !== me; }); link_.close(); closeList(); tabs.forEach(function (t) { if (t.frame) t.frame.remove(); }); tabs = []; closed = []; down = {}; drawFiles(); notice.hidden = finder.hidden = true; makeTab(); active = tabs[0].id; drawn = ''; page.textContent = ''; render(); };
  }

  document.addEventListener('visibilitychange', function () { live.forEach(function (w) { w.hidden(); }); });
  window.addEventListener('offline', function () { live.forEach(function (w) { w.offline(true); }); });
  window.addEventListener('online', function () { live.forEach(function (w) { w.offline(false); }); });
  OS.events.on('browser:clearHistory', function () { live.forEach(function (w) { w.forget(); w.render(true); }); });
  OS.registry.register({
    id: 'browser', title: 'Browser', icon: SYM.browser, w: 980, h: 680, minW: 380,
    settings: [
      { key: 'browser.search', id: 'browsersearch', label: 'Search with', keywords: 'search engine duckduckgo google bing', options: Object.keys(ENGINES).map(function (k) { return [k, ENGINES[k][0]]; }), select: true },
      { button: 'Clear Browser history', keywords: 'web pages visited', run: function () { store(HISTORY, null); OS.events.emit('browser:clearHistory'); } }
    ],
    keywords: 'web browser internet address website search tabs', build: build
  });
})();
