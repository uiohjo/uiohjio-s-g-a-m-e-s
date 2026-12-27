/*
 * Uiohjo OS — online apps for Storefront (Milestone 10.5).
 *
 * window.BYOG_OS_KERNEL.online (OS.online):
 *   catalog()                 every online app there is: [{ id, title, icon, description, shelf, tags, owner, link, capabilities }]
 *   has(id) / install(id) / remove(id)
 *   wikiNodes(html)           cleaned article content, for tests
 *
 * An online app is a well-known service running in a window of ours: through its own official embed (a frame from its own
 * address), or through its open data, drawn here. The list is part of this file; nobody can add to it from outside. Nothing is
 * contacted before a person installs the app and opens it, and the 'web' permission (OS.grants) is checked before every request.
 * Which apps are installed follows the account (online.apps); permission and "last opened" lists stay on the device.
 *
 * Frames get allow-same-origin because the services need their own storage. That is safe only because the address is never ours:
 * frame() refuses anything but https on another host. Never use it for files, games or web apps.
 * Text from a service is untrusted: it is set as text, or goes through wikiNodes(), which builds new elements from a short list.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.online || !OS.registry || !OS.library) return;
  var P = OS.prefs, R = OS.registry, PRE = 'net-', MAX = 24;
  P.define('online.apps', { type: 'array', scope: 'accountSynced', default: [] });
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-tool', text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
  function str(v, n) { return typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, n || 200) : Array.isArray(v) ? str(v[0], n) : ''; }

  // ===================== What was opened lately, per app, on this device =====================
  function key(id) { return 'byog-os-online-' + id; }
  function recents(id) { try { var a = JSON.parse(localStorage.getItem(key(id)) || '[]'); return Array.isArray(a) ? a.filter(function (x) { return x && typeof x.k === 'string' && typeof x.t === 'string'; }) : []; } catch (e) { return []; } }
  function remember(id, k, t, more) {
    if (!OS.privacy || !OS.privacy.records('online')) return;
    var l = [{ k: k, t: str(t, 160) || k, m: str(more, 160) }].concat(recents(id).filter(function (x) { return x.k !== k; })).slice(0, MAX);
    try { localStorage.setItem(key(id), JSON.stringify(l)); } catch (e) {}
  }

  // ===================== Going online =====================
  function may(id) { return OS.security.checkPermission(id, 'web'); }
  function json(id, url) {
    if (!may(id)) return Promise.reject(new Error('This app may not use the internet.'));
    return fetch(url, { credentials: 'omit', referrerPolicy: 'strict-origin-when-cross-origin' }).then(function (r) {
      if (r.status === 429) throw new Error('The service is busy. Try again in a minute.');
      if (!r.ok) throw new Error(r.status === 404 ? 'It wasn\u2019t found.' : 'The service answered with an error (' + r.status + ').');
      return r.json();
    }, function () { throw new Error(navigator.onLine === false ? 'You are offline.' : 'The service can\u2019t be reached right now.'); });
  }
  var HOSTED = 'apps.sueur.info'; // our copies of open-source apps (hosted-apps/): an address of their own, so they cannot reach this page
  function frame(url, title) {
    var u = new URL(url);
    if (u.protocol !== 'https:' || u.host === location.host || (/(^|\.)sueur\.info$/.test(u.hostname) && u.host !== HOSTED)) throw new Error('Not an address for an online app.');
    var f = h('iframe', 'byog-os-online-frame'); f.title = title;
    f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads' + (u.host === HOSTED ? ' allow-modals' : '')); // ours may ask "are you sure?"
    f.setAttribute('allow', 'autoplay; encrypted-media; fullscreen; picture-in-picture; clipboard-write' + (u.host === HOSTED ? '; gamepad; screen-wake-lock' : '')); f.allowFullscreen = true;
    f.referrerPolicy = 'strict-origin-when-cross-origin'; f.src = u.href;
    return f;
  }
  // A click inside a frame never reaches this page, so the window comes forward when the frame takes the focus.
  window.addEventListener('blur', function () {
    setTimeout(function () {
      var a = document.activeElement, w = a && a.classList && a.classList.contains('byog-os-online-frame') && a.closest('.byog-os-win');
      if (!w) return;
      OS.wm.listWindows({ open: true }).forEach(function (x) { if (x.frame === w) OS.wm.focus(x); });
      if (document.activeElement !== a) a.focus({ preventScroll: true });
    }, 0);
  });

  // ===================== Shared pieces of a window =====================
  // box: the window's content. A turn number drops answers that come after the person moved on.
  function shell(win, id, label, go) {
    var s = { win: win, id: id, turn: 0, root: h('div', 'byog-os-online'), stage: h('div', 'byog-os-online-stage') };
    if (label) {
      s.bar = h('form', 'byog-os-online-bar'); s.home = btn('', null, function () { s.input.value = ''; s.start(); }); s.home.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + OS.icons.home + '</svg>';
      s.home.setAttribute('aria-label', 'Start page'); s.home.title = 'Start page';
      s.input = h('input', 'byog-os-input'); s.input.type = 'search'; s.input.placeholder = label; s.input.setAttribute('aria-label', label); s.input.autocomplete = 'off'; s.input.spellcheck = false;
      var b = h('button', 'byog-os-btn', 'Go'); b.type = 'submit';
      s.bar.appendChild(s.home); s.bar.appendChild(s.input); s.bar.appendChild(b);
      s.bar.addEventListener('submit', function (e) { e.preventDefault(); var v = s.input.value.trim(); if (v) go(v); });
      s.root.appendChild(s.bar);
    }
    s.root.appendChild(s.stage); win.body.appendChild(s.root);
    s.clear = function () { s.turn++; s.stage.textContent = ''; s.stage.scrollTop = 0; s.stage.classList.remove('is-frame'); };
    s.say = function (text) { var p = h('p', 'byog-os-set-note byog-os-online-say', text); p.setAttribute('role', 'status'); s.stage.appendChild(p); return p; };
    s.fail = function (e, again) { s.clear(); s.say(e && e.message || String(e)); if (again) s.stage.appendChild(btn('Try again', 'byog-os-btn byog-os-btn--ghost', again)); };
    s.show = function (url, title) { s.clear(); s.stage.classList.add('is-frame'); var f = frame(url, title); s.stage.appendChild(f); return f; };
    s.load = function (p, then, again) { // p: a promise. Shows "Loading", then the result, unless something else was opened meanwhile
      s.clear(); var mine = s.turn; s.say('Loading\u2026');
      return p.then(function (v) { if (mine === s.turn) { s.clear(); then(v); } }).catch(function (e) { if (mine <= s.turn && s.win.open && (mine === s.turn || mine + 1 === s.turn)) s.fail(e, again); });
    };
    s.cards = function (title, list, open) { // list: [{ k, t, m, pic }]
      if (!list.length) return null;
      s.stage.appendChild(h('h3', 'byog-os-online-h', title));
      var g = h('div', 'byog-os-online-cards'); s.stage.appendChild(g);
      list.forEach(function (x) {
        var b = btn('', 'byog-os-online-card', function () { open(x); }), t = h('span'); b.setAttribute('data-k', x.k);
        if (x.pic) { var i = h('img'); i.src = x.pic; i.alt = ''; i.loading = 'lazy'; i.referrerPolicy = 'no-referrer'; i.addEventListener('error', function () { i.style.visibility = 'hidden'; }); b.appendChild(i); }
        t.appendChild(h('strong', '', x.t)); if (x.m) t.appendChild(h('span', '', x.m)); b.appendChild(t); g.appendChild(b);
      });
      return g;
    };
    // Runs only while the window is open and allowed online; closing it ends what plays.
    var live = false;
    s.sync = function () { var on = !!win.open && may(id); if (on === live) return; live = on; s.clear(); if (on) s.start(); else if (s.end) s.end(); };
    win.onOpen = function () { setTimeout(s.sync, 0); }; win.onClose = function () { live = false; s.clear(); if (s.end) s.end(); };
    OS.events.on('grants:change', function (e) { if (e && e.appId === id && s.root.isConnected) s.sync(); });
    setTimeout(s.sync, 0);
    return s;
  }

  // ===================== YouTube: the official player =====================
  function ytParse(v) {
    var id = '', list = '', at = 0, u;
    if (/^[\w-]{11}$/.test(v)) return { id: v, list: '', at: 0 };
    try { u = new URL(/^https?:/i.test(v) ? v : 'https://' + v); } catch (e) { return null; }
    var host = u.hostname.replace(/^(www|m|music)\./, '');
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') id = u.searchParams.get('v') || (/^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(u.pathname) || [])[1] || '';
    else return null;
    if (!/^[\w-]{11}$/.test(id)) id = '';
    list = u.searchParams.get('list') || ''; if (!/^[\w-]{10,64}$/.test(list)) list = '';
    var m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(u.searchParams.get('t') || u.searchParams.get('start') || ''); if (m) at = (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0);
    return id || list ? { id: id, list: list, at: at } : null;
  }
  function youtube(win, id) {
    var s = shell(win, id, 'Paste a YouTube link', open), party = btn('Watch together', null, function () { s.start(); R.open('watch', { video: party._v }); }); // js/byog-os-watch.js
    party.hidden = true; s.bar.appendChild(party);
    function play(o) {
      if (location.protocol === 'file:') { s.fail(new Error('YouTube only plays on the website, not in the downloaded copy of Uiohjo OS.')); return; }
      s.show('https://www.youtube-nocookie.com/embed/' + (o.id || 'videoseries') + '?autoplay=1&playsinline=1&rel=0' + (o.list ? '&list=' + o.list : '') + (o.at ? '&start=' + o.at : ''), 'YouTube video');
    }
    function open(v) {
      var o = ytParse(v);
      if (!o) { s.clear(); s.say('That isn\u2019t a YouTube link. Copy one with Share on YouTube, then paste it here.'); return; }
      play(o); party.hidden = !o.id || !OS.people || !!OS.people.why() || !R.get('watch'); party._v = v;
      var link = o.id ? 'https://www.youtube.com/watch?v=' + o.id : 'https://www.youtube.com/playlist?list=' + o.list;
      json(id, 'https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent(link)).then(function (d) { remember(id, link, str(d.title), str(d.author_name)); }, function () {});
    }
    s.start = function () {
      s.clear();
      var l = recents(id);
      s.say(l.length ? 'Paste a link to a video or playlist, or pick one from before.' : 'Paste a link to a video or playlist above and it plays right here.');
      s.cards('Watched lately', l.map(function (x) { var o = ytParse(x.k); return { k: x.k, t: x.t, m: x.m, pic: o && o.id ? 'https://i.ytimg.com/vi/' + o.id + '/mqdefault.jpg' : '' }; }), function (x) { open(x.k); });
    };
  }

  // ===================== Spotify: the official player =====================
  function spParse(v) {
    var m = /^spotify:(track|album|playlist|artist|episode|show):([A-Za-z0-9]{22})$/.exec(v) || /^(?:https?:\/\/)?open\.spotify\.com\/(?:intl-[a-z-]+\/)?(track|album|playlist|artist|episode|show)\/([A-Za-z0-9]{22})(?:[?#/].*)?$/i.exec(v);
    return m ? m[1].toLowerCase() + '/' + m[2] : null;
  }
  function spotify(win, id) {
    var s = shell(win, id, 'Paste a Spotify link', open);
    function open(v) {
      var o = spParse(v);
      if (!o) { s.clear(); s.say('That isn\u2019t a Spotify link. In Spotify choose Share, Copy link, then paste it here.'); return; }
      s.show('https://open.spotify.com/embed/' + o, 'Spotify player');
      json(id, 'https://open.spotify.com/oembed?url=' + encodeURIComponent('https://open.spotify.com/' + o)).then(function (d) { remember(id, 'https://open.spotify.com/' + o, str(d.title), o.split('/')[0]); }, function () {});
    }
    s.start = function () {
      s.clear(); s.say('Paste a link to a song, album, playlist or podcast. Without a Spotify sign-in in this browser you hear short previews.');
      s.cards('Played lately', recents(id).map(function (x) { return { k: x.k, t: x.t, m: x.m.charAt(0).toUpperCase() + x.m.slice(1) }; }), function (x) { open(x.k); });
      if (R.get('music')) { s.stage.appendChild(h('h3', 'byog-os-online-h', 'Your own account')); s.stage.appendChild(btn('Open Music Mode', 'byog-os-btn byog-os-btn--ghost', function () { R.open('music'); })); }
    };
  }

  // ===================== Wikipedia: its open data, drawn here =====================
  var WTAGS = /^(A|ABBR|B|BLOCKQUOTE|BR|CAPTION|CITE|CODE|DD|DIV|DL|DT|EM|FIGCAPTION|FIGURE|H2|H3|H4|H5|H6|HR|I|IMG|LI|OL|P|PRE|Q|S|SMALL|SPAN|STRONG|SUB|SUP|TABLE|TBODY|TD|TFOOT|TH|THEAD|TR|U|UL|VAR|WBR)$/;
  var WSKIP = '.mw-editsection, .navbox, .metadata, .noprint, .mw-empty-elt, .ambox, .sistersitebox, .mw-jump-link, .portalbox, .navbox-styles';
  function wikiNodes(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html'), out = document.createDocumentFragment();
    Array.prototype.forEach.call(doc.querySelectorAll(WSKIP), function (e) { e.remove(); });
    (function walk(from, to, deep) {
      Array.prototype.forEach.call(from.childNodes, function (n) {
        if (n.nodeType === 3) { to.appendChild(document.createTextNode(n.data)); return; }
        if (n.nodeType !== 1 || deep > 200) return;
        if (n.tagName.toLowerCase() === 'math' || /mwe-math-element/.test(n.getAttribute('class') || '')) {
          var pic = n.querySelector('img'), alt = pic && pic.getAttribute('alt'); to.appendChild(h('code', '', alt || str(n.textContent))); return;
        }
        if (/^(SCRIPT|STYLE|TEMPLATE|NOSCRIPT|IFRAME|OBJECT|EMBED|SVG|FORM|LINK|META)$/i.test(n.tagName)) return;
        if (!WTAGS.test(n.tagName)) { walk(n, to, deep + 1); return; }
        var e = document.createElement(n.tagName), v;
        if (n.tagName === 'IMG') {
          v = (n.getAttribute('src') || '').replace(/^\/\//, 'https://');
          if (!/^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(v)) return;
          e.src = v; e.alt = n.getAttribute('alt') || ''; e.loading = 'lazy'; e.referrerPolicy = 'no-referrer';
          ['width', 'height'].forEach(function (k) { var x = +n.getAttribute(k); if (x > 0 && x < 2000) e[k] = x; });
        } else if (n.tagName === 'A') {
          v = n.getAttribute('href') || '';
          var m = /^(?:https:\/\/en\.wikipedia\.org)?\/wiki\/([^#?]+)(#.*)?$/.exec(v);
          if (m && !/^(File|Special|Help|Wikipedia|Template|Talk|Category|Portal|User)(_talk)?:/i.test(m[1])) { e.href = '#'; try { e.setAttribute('data-wiki', decodeURIComponent(m[1]).replace(/_/g, ' ')); } catch (x) { return; } }
          else if (v[0] === '#') { e.href = '#'; e.setAttribute('data-at', v.slice(1, 200)); }
          else if (/^(https?:)?\/\//.test(v) && !/^\/\/|wikipedia\.org/.test(v)) { e.href = '#'; e.setAttribute('data-out', v); e.className = 'is-out'; }
          else { walk(n, to, deep + 1); return; }
        } else if (/^T[DH]$/.test(n.tagName)) ['colspan', 'rowspan'].forEach(function (k) { var x = +n.getAttribute(k); if (x > 1 && x < 100) e.setAttribute(k, x); });
        if (n.id) e.setAttribute('data-id', n.id.slice(0, 200));
        var c = n.getAttribute('class') || '';
        if (/\b(infobox|sidebar)\b/.test(c)) e.className = 'is-info'; else if (/\bhatnote\b/.test(c)) e.className = 'is-hint'; else if (/\breference\b/.test(c)) e.className = 'is-ref'; else if (/\b(thumb|mw-halign-|mw-default-size)/.test(c) && n.tagName !== 'IMG') e.className = 'is-pic';
        walk(n, e, deep + 1); to.appendChild(e);
      });
    })(doc.body, out, 0);
    return out;
  }
  function wikipedia(win, id) {
    var API = 'https://en.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&', s = shell(win, id, 'Search Wikipedia', search), back = [];
    var bBack = btn('', null, function () { back.pop(); var t = back.pop(); if (t) article(t); else s.start(); }); bBack.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">' + OS.icons.arrowLeft + '</svg>'; bBack.setAttribute('aria-label', 'Back'); bBack.title = 'Back';
    s.bar.insertBefore(bBack, s.home);
    function search(q) {
      s.load(json(id, API + 'action=query&list=search&srlimit=20&srsearch=' + encodeURIComponent(q)), function (d) {
        var l = d.query && d.query.search || [];
        if (!l.length) { s.say('Nothing was found for \u201c' + q + '\u201d.'); return; }
        s.cards('Results', l.map(function (x) { return { k: str(x.title), t: str(x.title), m: str(new DOMParser().parseFromString(String(x.snippet), 'text/html').body.textContent, 160) }; }), function (x) { article(x.k); });
      }, function () { search(q); });
    }
    function article(title) {
      s.load(json(id, API + 'action=parse&prop=text&redirects=1&disableeditsection=1&page=' + encodeURIComponent(title)), function (d) {
        if (!d.parse) throw new Error('Wikipedia has no page called \u201c' + title + '\u201d.');
        var t = str(d.parse.title), a = h('article', 'byog-os-wiki'), h1 = h('h1', '', t); h1.tabIndex = -1;
        a.appendChild(h1); a.appendChild(wikiNodes(String(d.parse.text)));
        var foot = h('p', 'byog-os-set-note'), link = h('a', '', 'Wikipedia'); link.href = '#'; link.setAttribute('data-out', 'https://en.wikipedia.org/wiki/' + encodeURIComponent(t.replace(/ /g, '_')));
        foot.appendChild(document.createTextNode('From ')); foot.appendChild(link); foot.appendChild(document.createTextNode(', the free encyclopedia. Text is available under CC BY-SA 4.0; pictures have their own licenses.')); a.appendChild(foot);
        s.stage.appendChild(a); h1.focus({ preventScroll: true });
        back.push(t); remember(id, t, t);
      }, function () { article(title); });
    }
    s.stage.addEventListener('click', function (e) {
      var a = e.target.closest('a'); if (!a || !s.stage.contains(a)) return;
      e.preventDefault();
      if (a.hasAttribute('data-wiki')) article(a.getAttribute('data-wiki'));
      else if (a.hasAttribute('data-out')) OS.security.openOutside(a.getAttribute('data-out'));
      else if (a.hasAttribute('data-at')) { var at = a.getAttribute('data-at'), to = Array.prototype.filter.call(s.stage.querySelectorAll('[data-id]'), function (x) { return x.getAttribute('data-id') === at; })[0]; if (to) to.scrollIntoView({ block: 'start' }); }
    });
    s.start = function () {
      s.clear(); back = [];
      s.cards('Read lately', recents(id).slice(0, 8).map(function (x) { return { k: x.k, t: x.t }; }), function (x) { article(x.k); });
      var mine = s.turn, wait = s.say('Loading today\u2019s page\u2026'), d = new Date(), two = function (n) { return (n < 10 ? '0' : '') + n; };
      json(id, 'https://en.wikipedia.org/api/rest_v1/feed/featured/' + d.getFullYear() + '/' + two(d.getMonth() + 1) + '/' + two(d.getDate())).then(function (f) {
        if (mine !== s.turn) return; wait.remove();
        var card = function (x) { var t = x && x.titles && str(x.titles.normalized) || x && str(x.title).replace(/_/g, ' '); return t && { k: t, t: t, m: str(x.description || x.extract, 120), pic: x.thumbnail && /^https:\/\/(upload|thumb)\.wikimedia\.org\//.test(x.thumbnail.source) ? x.thumbnail.source : '' }; }, go = function (x) { article(x.k); };
        s.cards('Today\u2019s featured article', [card(f.tfa)].filter(Boolean), go);
        s.cards('In the news', (f.news || []).map(function (n) { var c = card(n.links && n.links[0]); if (c) c.m = str(new DOMParser().parseFromString(String(n.story), 'text/html').body.textContent, 200); return c; }).filter(Boolean).slice(0, 6), go);
        s.cards('On this day', (f.onthisday || []).slice(0, 6).map(function (n) { var c = card(n.pages && n.pages[0]); if (c) c.m = n.year + ': ' + str(n.text, 160); return c; }).filter(Boolean), go);
        s.cards('Read by many yesterday', (f.mostread && f.mostread.articles || []).slice(0, 8).map(card).filter(Boolean), go);
      }).catch(function (e) { if (mine === s.turn) wait.textContent = 'Today\u2019s page didn\u2019t load. ' + e.message + ' You can still try a search.'; });
    };
    win.onArg = function (a) { var t = a && typeof a.article === 'string' && a.article; if (t || typeof a === 'string' && a) setTimeout(function () { if (may(id)) { if (t) article(t); else search(a); } }, 20); };
  }

  // ===================== OpenStreetMap: the official embed, plus a place search =====================
  function maps(win, id) {
    var s = shell(win, id, 'Find a city or town', find);
    function at(p, size) {
      var d = size || .06, n = function (x) { return x.toFixed(4); };
      s.show('https://www.openstreetmap.org/export/embed.html?bbox=' + [n(p.lon - d * 1.4), n(p.lat - d), n(p.lon + d * 1.4), n(p.lat + d)].join(',') + '&layer=mapnik' + (size ? '' : '&marker=' + n(p.lat) + ',' + n(p.lon)), 'Map of ' + (p.name || 'the world'));
    }
    function find(q) {
      s.load(json(id, 'https://geocoding-api.open-meteo.com/v1/search?count=10&language=en&format=json&name=' + encodeURIComponent(q)), function (d) {
        var l = (d.results || []).filter(function (x) { return isFinite(x.latitude) && isFinite(x.longitude); });
        if (!l.length) { s.say('No place called \u201c' + q + '\u201d was found. Street addresses don\u2019t work here, only towns and landmarks.'); return; }
        var open = function (x) { remember(id, x.k, x.t, x.m); at(x); }, all = l.map(function (x) { return { k: x.latitude + ',' + x.longitude, lat: +x.latitude, lon: +x.longitude, name: str(x.name), t: str(x.name), m: [x.admin1, x.country].map(function (v) { return str(v); }).filter(Boolean).join(', ') }; });
        if (all.length === 1) open(all[0]); else s.cards('Which one?', all, open);
      }, function () { find(q); });
    }
    s.start = function () {
      s.clear(); var l = recents(id);
      if (!l.length) { at({ lat: 25, lon: 5 }, 55); return; }
      s.cards('Places from before', l.map(function (x) { return { k: x.k, t: x.t, m: x.m }; }), function (x) { var p = x.k.split(',').map(Number); if (isFinite(p[0]) && isFinite(p[1])) at({ lat: p[0], lon: p[1], name: x.t }); });
      s.stage.appendChild(btn('World map', 'byog-os-btn byog-os-btn--ghost', function () { at({ lat: 25, lon: 5 }, 55); }));
    };
  }

  // ===================== Internet Archive: its search, and its official player =====================
  function archive(win, id) {
    // The fourth value is the heading of the start page. Its lists are collections fit for everyone, not the whole Archive.
    var KINDS = [['movies', 'Films', 'collection:classic_cartoons AND mediatype:movies', 'Classic cartoons'], ['audio', 'Music', 'collection:78rpm AND mediatype:audio', 'Old records'], ['texts', 'Books', 'collection:iacl AND mediatype:texts', 'Children\u2019s classics'], ['software', 'Old software', 'collection:softwarelibrary_msdos_games AND mediatype:software', 'Old PC games']], kind = KINDS[0];
    var s = shell(win, id, 'Search the Internet Archive', function (v) { list(v); }), tabs = h('div', 'byog-os-online-tabs'), said = '';
    s.root.insertBefore(tabs, s.stage); tabs.setAttribute('role', 'group'); tabs.setAttribute('aria-label', 'What to look for');
    KINDS.forEach(function (k) { var b = btn(k[1], 'byog-os-tool', function () { kind = k; mark(); list(said); }); b.setAttribute('data-kind', k[0]); tabs.appendChild(b); });
    function mark() { Array.prototype.forEach.call(tabs.children, function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-kind') === kind[0])); }); }
    function open(x) { s.show('https://archive.org/embed/' + encodeURIComponent(x.k), x.t); remember(id, x.k, x.t, x.m); }
    function list(q) {
      said = q || '';
      var words = said.replace(/[^\p{L}\p{N}\s'-]/gu, ' ').trim(), find = words ? '(' + words + ') AND mediatype:' + kind[0] : kind[2];
      s.load(json(id, 'https://archive.org/advancedsearch.php?output=json&rows=36&fl[]=identifier&fl[]=title&fl[]=creator&fl[]=year&sort[]=downloads+desc&q=' + encodeURIComponent('(' + find + ') AND NOT mediatype:collection')), function (d) {
        var l = (d.response && d.response.docs || []).filter(function (x) { return /^[\w.-]{1,120}$/.test(x.identifier); });
        if (!said) s.cards('Opened lately', recents(id).filter(function (x) { return /^[\w.-]{1,120}$/.test(x.k); }).slice(0, 6).map(pic), open);
        if (!l.length) s.say('Nothing was found.');
        s.cards(said ? 'Results' : kind[3], l.map(function (x) { return pic({ k: x.identifier, t: str(x.title, 120) || x.identifier, m: [str(x.creator, 60), str(String(x.year || ''), 8)].filter(Boolean).join(' \u00b7 ') }); }), open);
      }, function () { list(q); });
    }
    function pic(x) { return { k: x.k, t: x.t, m: x.m, pic: 'https://archive.org/services/img/' + x.k }; }
    s.start = function () { mark(); list(''); };
  }

  function askFiles(win, id, title, text) {
    if (OS.security.checkPermission(id, 'files')) return Promise.resolve(true);
    return OS.appKit.dialog(win, { title: 'Let ' + title + ' use your files?', text: text + ' You can change this in Storefront.', choices: [{ id: 'yes', label: 'Allow', primary: true }, { id: 'no', label: 'Don\u2019t allow' }] }).then(function (x) { if (x === 'yes') OS.grants.set(id, 'files', true); return x === 'yes'; });
  }

  // ===================== Photopea: the official embed, with Files =====================
  function photopea(win, id) {
    var s = shell(win, id), bar = h('div', 'byog-os-online-bar'), say = h('span', 'byog-os-set-note'), f = null, wait = null, ORIGIN = 'https://www.photopea.com';
    var bOpen = btn('Open from Files', null, function () { ask().then(function (ok) { return ok && OS.webapps.pickFile(win, 'Photopea', ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'psd']); }).then(function (n) {
      if (!n || !f) return;
      var d = String(n.data || ''), bytes = /^data:[^,]*;base64,/.test(d) ? Uint8Array.from(atob(d.slice(d.indexOf(',') + 1)), function (c) { return c.charCodeAt(0); }) : new TextEncoder().encode(d);
      f.contentWindow.postMessage(bytes.buffer, ORIGIN); tell('');
    }).catch(function (e) { tell(e.message); }); });
    var bSave = btn('Save to Files', null, function () { ask().then(function (ok) {
      if (!ok || !f || wait) return;
      tell('Saving\u2026'); wait = setTimeout(function () { wait = null; tell('There is no picture open to save.'); }, 20000);
      f.contentWindow.postMessage('if (app.documents.length) app.activeDocument.saveToOE("png");', ORIGIN);
    }); });
    bOpen.id = 'byog-os-photopea-open'; bSave.id = 'byog-os-photopea-save'; say.setAttribute('role', 'status');
    [bOpen, bSave, say].forEach(function (x) { bar.appendChild(x); }); s.root.insertBefore(bar, s.stage);
    function tell(t) { say.textContent = t; }
    function ask() { return askFiles(win, id, 'Photopea', 'Uiohjo OS hands it only the pictures you pick, and saves what you ask it to in Pictures.'); }
    function heard(e) {
      if (!f || e.source !== f.contentWindow || e.origin !== ORIGIN) return;
      if (e.data === 'done' && wait) { clearTimeout(wait); wait = null; if (say.textContent === 'Saving\u2026') tell('There is no picture open to save.'); return; }
      if (!(e.data instanceof ArrayBuffer) || !wait) return; // only a picture that was asked for
      var F = window.__byogOSFS;
      if (e.data.byteLength > OS.appKit.max) { tell('That picture is too big for Files.'); return; }
      new Promise(function (yes, no) { var r = new FileReader(); r.onload = function () { yes(r.result); }; r.onerror = no; r.readAsDataURL(new Blob([e.data], { type: 'image/png' })); }).then(function (url) {
        return Promise.resolve(F.exists('/Pictures') || F.mkdir('/Pictures')).then(function () { var p = OS.appKit.uniqueName('/Pictures', 'Photopea.png'); return Promise.resolve(F.write(p, url, 'image/png')).then(function () { tell('Saved as ' + p.slice(10) + ' in Pictures.'); }); });
      }).catch(function (x) { tell(x && x.message || 'It couldn\u2019t be saved.'); });
    }
    window.addEventListener('message', heard);
    s.start = function () { f = s.show(ORIGIN + '/', 'Photopea'); };
    s.end = function () { f = null; clearTimeout(wait); wait = null; tell(''); };
  }
  function hosted(dir, title) { return function (win, id) { var s = shell(win, id); s.start = function () { if (location.protocol === 'file:') s.fail(new Error(title + ' only runs on the website, not in the downloaded copy of Uiohjo OS.')); else s.show('https://' + HOSTED + '/' + dir + '/', title); }; }; }
  // Our own pages around an open-source engine (hosted-apps/pages/). They get only the file a person picked, and give text back only when asked for it.
  // o: { types: endings to offer, save: true when it edits text }
  function bridged(dir, title, o) { return function (win, id) {
    var ORIGIN = 'https://' + HOSTED, s = shell(win, id), bar = h('div', 'byog-os-online-bar'), say = h('span', 'byog-os-set-note');
    var f = null, up = false, busy = false, next = null, node = '', dirty = false, got = null; // node: the id of the open file, so a rename does not lose it
    function tool(name, key, fn) { var b = btn(name, null, fn); b.id = 'byog-os-' + dir + '-' + key; bar.appendChild(b); }
    if (o.save) tool('New', 'new', function () { leave().then(function (ok) { if (ok) hand({ name: 'Untitled.txt', bytes: null }, ''); }); });
    tool('Open from Files', 'open', function () { ask().then(function (ok) { return ok && leave(); }).then(function (ok) { return ok && OS.webapps.pickFile(win, title, o.types); }).then(function (n) { if (n) open(n); }).catch(oops); });
    if (o.save) { tool('Save', 'save', function () { save(); }); tool('Save as', 'as', function () { save(true); }); }
    say.setAttribute('role', 'status'); bar.appendChild(say); s.root.insertBefore(bar, s.stage);
    function tell(t) { say.textContent = t; }
    function oops(e) { tell(e && e.message || 'That didn\u2019t work.'); }
    function ask() { return askFiles(win, id, title, o.save ? 'Uiohjo OS hands it only the file you pick, and saves only when you say so.' : 'Uiohjo OS hands it only the file you pick.'); }
    function files() { return window.__byogOSFS; }
    function file() { return node ? files().all().filter(function (n) { return n.id === node && !files().isTrashed(n.path); })[0] : null; }
    function base(p) { return p.slice(p.lastIndexOf('/') + 1); }
    function send(what, more) { if (f && f.contentWindow) f.contentWindow.postMessage(Object.assign({}, more, { uiohjo: 1, do: what }), ORIGIN); }
    function paint() { if (o.save) { var n = file(); tell((n ? base(n.path) : 'Untitled') + (dirty ? ' \u2022 edited' : '')); } }
    function open(n) {
      if (!OS.security.checkPermission(id, 'files', { path: n.path })) throw new Error(title + ' may not open files in that folder.');
      var d = String(n.data == null ? '' : n.data), bytes = /^data:[^,]*;base64,/.test(d) ? Uint8Array.from(atob(d.slice(d.indexOf(',') + 1)), function (c) { return c.charCodeAt(0); }) : new TextEncoder().encode(d);
      hand({ name: base(n.path), bytes: bytes.buffer }, n.id);
    }
    function hand(m, nid) { // waits until the page is there; a page that already runs a game starts afresh
      next = m; node = nid; dirty = false; if (busy) begin(); else if (up) pass(); paint();
    }
    function pass() { if (next) { var m = next; next = null; send('open', m); } }
    function begin() { up = busy = false; f = s.show(ORIGIN + '/' + dir + '/', title); }
    function dark() { var t = win.frame.getAttribute('data-theme'); return t ? t === 'dark' : !document.documentElement.classList.contains('byog-light'); }
    function text() { return new Promise(function (yes, no) { if (!up) { no(new Error('It is still loading.')); return; } var t = setTimeout(function () { got = null; no(new Error('It didn\u2019t answer. Try again.')); }, 5000); got = function (m) { clearTimeout(t); got = null; yes(m); }; send('get'); }); }
    function save(as) {
      return ask().then(function (ok) {
        if (!ok) return false;
        var F = files(), n = file(), where = Promise.resolve(n && n.path);
        if (!n || as) where = OS.appKit.dialog(win, { title: 'Save as', text: 'It goes to ' + (n ? n.path.slice(0, n.path.lastIndexOf('/')) || '/' : '/Documents') + '.', value: n ? base(n.path) : 'Untitled.txt', ok: 'Save' }).then(function (v) {
          v = v && v.replace(/[\\/:*?"<>|]/g, ' ').replace(/^[.\s]+/, '').trim().slice(0, 120); if (!v) return '';
          var dir = n ? n.path.slice(0, n.path.lastIndexOf('/')) : '/Documents'; if (n && v === base(n.path)) return n.path;
          return Promise.resolve(F.exists(dir || '/') || F.mkdir(dir)).then(function () { return OS.appKit.uniqueName(dir, v); });
        });
        return where.then(function (p) {
          if (!p) return false;
          if (!OS.security.checkPermission(id, 'files', { path: p, write: true })) throw new Error(title + ' may not change files in that folder.');
          return text().then(function (m) {
            var t = String(m.text), old = F.get(p); if (t.length > OS.appKit.max) throw new Error('That is too big for Files.');
            return Promise.resolve(F.write(p, t, old && old.mime && /^(text|application)\//.test(old.mime) ? old.mime : /\.html?$/i.test(p) ? 'text/html' : 'text/plain')).then(function () { node = F.get(p).id; send('saved', { rev: m.rev }); send('name', { name: base(p) }); paint(); return true; });
          });
        });
      }).catch(function (e) { oops(e); return false; });
    }
    function leave() {
      if (!dirty) return Promise.resolve(true); var n = file();
      return OS.appKit.dialog(win, { title: 'Save changes?', text: (n ? base(n.path) : 'This document') + ' has changes that aren\u2019t saved.', choices: [{ id: 'save', label: 'Save', primary: true }, { id: 'drop', label: 'Don\u2019t save', danger: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (c) { return c === 'save' ? save() : c === 'drop'; });
    }
    window.addEventListener('message', function (e) {
      if (!f || e.source !== f.contentWindow || e.origin !== ORIGIN || !e.data || e.data.uiohjo !== 1) return;
      var m = e.data;
      if (m.do === 'ready') { up = true; look(); pass(); }
      else if (m.do === 'busy') busy = true;
      else if (m.do === 'dirty' && o.save) { dirty = !!m.on; paint(); }
      else if (m.do === 'save' && o.save) save();
      else if (m.do === 'text' && got) got(m);
    });
    function look() { if (up) send('look', { dark: dark() }); }
    window.addEventListener('byog:theme', look); new MutationObserver(look).observe(win.frame, { attributes: true, attributeFilter: ['data-theme'] });
    win.beforeClose = function () { if (!dirty) return true; leave().then(function (ok) { if (ok) { dirty = false; window.__byogOSDesk.closeWindow(win, true); } }); return false; };
    win.onArg = function (a) { if (a && a.path) files().ready(function () { var n = files().get(a.path); if (n) ask().then(function (ok) { return ok && leave(); }).then(function (ok) { if (ok) open(n); }).catch(oops); }); };
    s.start = function () { if (location.protocol === 'file:') s.fail(new Error(title + ' only runs on the website, not in the downloaded copy of Uiohjo OS.')); else { begin(); paint(); } };
    s.end = function () { f = null; up = busy = dirty = false; next = null; node = ''; tell(''); };
  }; }

  // ===================== Twitch: the official player and chat =====================
  function twParse(v) {
    v = v.trim(); if (/^@?\w{3,25}$/.test(v)) return { channel: v.replace('@', '').toLowerCase() };
    var u; try { u = new URL(/^https?:/i.test(v) ? v : 'https://' + v); } catch (e) { return null; }
    if (!/^(www\.|m\.)?twitch\.tv$/.test(u.hostname)) return null;
    var m = /^\/videos\/(\d{4,14})\/?$/.exec(u.pathname); if (m) return { video: m[1] };
    m = /^\/(\w{3,25})\/?$/.exec(u.pathname); return m && ['videos', 'directory', 'settings', 'downloads', 'jobs', 'turbo'].indexOf(m[1].toLowerCase()) === -1 ? { channel: m[1].toLowerCase() } : null;
  }
  function twitch(win, id) {
    var s = shell(win, id, 'Channel name or Twitch link', open), chat = btn('Chat', null, function () { talk = !talk; chat.setAttribute('aria-pressed', String(talk)); if (now) lay(); }), talk = true, now = null, side = null;
    chat.setAttribute('aria-pressed', 'true'); chat.hidden = true; s.bar.appendChild(chat);
    function parent() { return '&parent=' + encodeURIComponent(location.hostname); }
    function lay() { if (side) { side.remove(); side = null; } if (talk && now.channel) { side = frame('https://www.twitch.tv/embed/' + now.channel + '/chat?' + parent().slice(1) + (document.documentElement.classList.contains('byog-light') ? '' : '&darkpopout'), 'Chat of ' + now.channel); side.classList.add('byog-os-twitch-chat'); s.stage.appendChild(side); } }
    function open(v) {
      var o = twParse(v); if (!o) { s.fail(new Error('That isn\u2019t a Twitch channel or video.')); now = null; chat.hidden = true; return; }
      if (location.protocol === 'file:') { s.fail(new Error('Twitch only plays on the website, not in the downloaded copy of Uiohjo OS.')); return; }
      now = o; side = null; s.show('https://player.twitch.tv/?' + (o.channel ? 'channel=' + o.channel : 'video=v' + o.video) + parent(), 'Twitch'); s.stage.classList.add('byog-os-twitch'); chat.hidden = !o.channel; lay();
      remember(id, o.channel || 'https://www.twitch.tv/videos/' + o.video, o.channel || 'Video ' + o.video, o.channel ? 'Channel' : 'Recording');
    }
    var clear = s.clear; s.clear = function () { clear(); s.stage.classList.remove('byog-os-twitch'); };
    s.end = function () { now = side = null; chat.hidden = true; };
    s.start = function () {
      now = side = null; chat.hidden = true; s.clear(); s.say('Type the name of a channel, or paste a link to a recording.');
      s.cards('Watched lately', recents(id), function (x) { open(x.k); });
    };
  }
  // ===================== TurboWarp: the official player for Scratch projects =====================
  function scParse(v) {
    v = v.trim(); if (/^\d{1,12}$/.test(v)) return v;
    var u; try { u = new URL(/^https?:/i.test(v) ? v : 'https://' + v); } catch (e) { return null; }
    var m = /^(www\.)?scratch\.mit\.edu$/.test(u.hostname) ? /^\/projects\/(\d{1,12})(\/|$)/.exec(u.pathname) : /^(www\.)?turbowarp\.org$/.test(u.hostname) ? /^\/(\d{1,12})(\/|$)/.exec(u.pathname) : null;
    return m && m[1];
  }
  function turbowarp(win, id) {
    var s = shell(win, id, 'Scratch project link or number', function (v) {
      var n = scParse(v); if (!n) { s.fail(new Error('That isn\u2019t a Scratch project.')); return; }
      s.show('https://turbowarp.org/' + n + '/embed', 'Scratch project ' + n); remember(id, n, 'Project ' + n, 'Scratch');
    });
    s.start = function () { s.clear(); s.say('Paste a link to a project from scratch.mit.edu, or type its number. Only shared projects can be played.'); s.cards('Played lately', recents(id), function (x) { s.show('https://turbowarp.org/' + x.k + '/embed', x.t); }); };
  }
  function simple(url, title) { return function (win, id) { var s = shell(win, id); s.start = function () { s.show(url, title); }; }; }

  // ===================== Radio: the open station list of radio-browser.info =====================
  function radio(win, id) {
    var HOSTS = ['de1', 'de2', 'fi1'], s = shell(win, id, 'Find a station', function (q) { stations('Results', 'search?name=' + encodeURIComponent(q)); }), tabs = h('div', 'byog-os-online-tabs'), now = h('div', 'byog-os-online-now'), title = h('strong', '', 'Nothing is playing'), sound = h('audio');
    sound.controls = true; sound.preload = 'none'; sound.setAttribute('data-title', 'Radio'); now.appendChild(title); now.appendChild(sound);
    s.root.insertBefore(tabs, s.stage); s.root.appendChild(now); now.hidden = true;
    [['Popular', ''], ['Pop', 'pop'], ['Rock', 'rock'], ['Jazz', 'jazz'], ['Classical', 'classical'], ['Electronic', 'electronic'], ['News', 'news']].forEach(function (t) { tabs.appendChild(btn(t[0], 'byog-os-tool', function () { if (t[1]) stations(t[0], 'search?tag=' + t[1]); else s.start(); })); });
    function get(path, i) { return json(id, 'https://' + HOSTS[i] + '.api.radio-browser.info/json/stations/' + path + '&limit=40&order=clickcount&reverse=true&hidebroken=true&is_https=true').catch(function (e) { if (i + 1 < HOSTS.length && may(id) && navigator.onLine !== false) return get(path, i + 1); throw e; }); }
    function card(x) { return { k: x.url_resolved, t: str(x.name, 90), m: [str(x.country, 40), str(x.codec, 8), x.bitrate ? (+x.bitrate || 0) + ' kbps' : ''].filter(Boolean).join(' \u00b7 ') }; }
    function stations(name, path) {
      s.load(get(path, 0), function (l) {
        var seen = {}; l = l.filter(function (x) { return x && /^https:\/\//.test(x.url_resolved) && !x.hls && str(x.name) && !seen[x.url_resolved] && (seen[x.url_resolved] = true); });
        if (!l.length) s.say('No station was found.'); s.cards(name, l.map(card), play);
      }, function () { stations(name, path); });
    }
    function play(x) {
      now.hidden = false; title.textContent = x.t; sound.setAttribute('data-title', x.t); sound.src = x.k;
      var p = sound.play(); if (p) p.catch(function (e) { if (e.name !== 'AbortError') title.textContent = x.t + ' can\u2019t be played right now.'; });
      remember(id, x.k, x.t, x.m);
    }
    s.end = function () { sound.pause(); sound.removeAttribute('src'); sound.load(); now.hidden = true; };
    s.start = function () {
      var cc = (/-([A-Z]{2})\b/.exec(navigator.language || '') || [])[1];
      s.load(get('search?' + (cc ? 'countrycode=' + cc : 'tag=pop'), 0), function (l) {
        var seen = {};
        s.cards('Played lately', recents(id).filter(function (x) { return /^https:\/\//.test(x.k); }).slice(0, 6), play);
        s.cards('Popular stations', l.filter(function (x) { return /^https:\/\//.test(x.url_resolved) && !x.hls && !seen[x.url_resolved] && (seen[x.url_resolved] = true); }).map(card), play);
      }, s.start);
    };
  }

  // ===================== The list =====================
  // Logos: img/icons/brands/, unchanged files, sources in img/icons/CREDITS.md. offline/build.py embeds these paths.
  var LIST = [
    { id: 'youtube', title: 'YouTube', icon: 'img/icons/brands/youtube.svg', shelf: 'Media', tags: ['video', 'music'], big: true, owner: 'Google LLC', link: 'https://www.youtube.com/', description: 'Plays any YouTube video or playlist you have a link to.', how: 'Runs through YouTube\u2019s own player for other sites.', w: 900, h: 600, build: youtube },
    { id: 'wikipedia', title: 'Wikipedia', icon: 'img/icons/brands/wikipedia.svg', shelf: 'Learn', tags: ['reading', 'reference'], big: true, owner: 'the Wikimedia Foundation', link: 'https://en.wikipedia.org/', description: 'Search and read the free encyclopedia, with today\u2019s articles and news.', how: 'Articles come from Wikipedia\u2019s open data and are drawn in this window.', w: 880, h: 640, build: wikipedia },
    { id: 'spotify', title: 'Spotify', icon: 'img/icons/brands/spotify.svg', shelf: 'Media', tags: ['music', 'podcasts'], big: true, owner: 'Spotify AB', link: 'https://open.spotify.com/', description: 'Plays songs, albums, playlists and podcasts from a Spotify link.', how: 'Runs through Spotify\u2019s own player for other sites.', w: 620, h: 520, build: spotify },
    { id: 'photopea', title: 'Photopea', icon: 'img/icons/brands/photopea.svg', shelf: 'Create', tags: ['pictures', 'drawing'], big: true, owner: 'Photopea', link: 'https://www.photopea.com/', description: 'A full photo editor with layers. Opens pictures from Files and saves back.', how: 'Runs Photopea\u2019s own page. Your pictures are edited on your device. It shows ads.', w: 1100, h: 700, files: true, build: photopea },
    { id: 'openstreetmap', title: 'OpenStreetMap', icon: 'img/icons/brands/openstreetmap.svg', shelf: 'Learn', tags: ['maps', 'travel'], big: true, owner: 'the OpenStreetMap Foundation', link: 'https://www.openstreetmap.org/', description: 'The free map of the world. Find a town and look around.', how: 'Runs through OpenStreetMap\u2019s own map for other sites. Place names come from Open-Meteo.', w: 900, h: 620, build: maps },
    { id: 'geogebra', title: 'GeoGebra', icon: 'img/icons/brands/geogebra.svg', tile: true, shelf: 'Learn', tags: ['math', 'school'], big: true, owner: 'GeoGebra GmbH', link: 'https://www.geogebra.org/', description: 'Graphs, geometry and algebra for school and beyond.', how: 'Runs GeoGebra\u2019s own page, free for personal use.', w: 960, h: 640, build: simple('https://www.geogebra.org/graphing', 'GeoGebra') },
    { id: 'archive', title: 'Internet Archive', icon: 'img/icons/brands/internet_archive.svg', tile: true, shelf: 'Media', tags: ['video', 'music', 'reading'], big: true, owner: 'the Internet Archive', link: 'https://archive.org/', description: 'Old films, concerts, books and software, free to watch, hear and read.', how: 'Uses the Archive\u2019s own search and player. People upload to it, so not everything suits children.', w: 940, h: 660, build: archive },
    { id: 'minipaint', title: 'miniPaint', icon: 'img/icons/brands/minipaint.svg', shelf: 'Create', tags: ['drawing', 'pictures'], copy: 'MIT', link: 'https://github.com/viliusle/miniPaint', description: 'Paint and edit pictures with layers. No ads.', w: 1040, h: 700, build: hosted('minipaint', 'miniPaint') },
    { id: 'svgedit', title: 'SVG-Edit', icon: 'img/icons/brands/svgedit.svg', shelf: 'Create', tags: ['drawing', 'design'], copy: 'MIT', link: 'https://github.com/SVG-Edit/svgedit', description: 'Draws logos, icons and diagrams that stay sharp at any size.', w: 1040, h: 700, build: hosted('svgedit', 'SVG-Edit') },
    { id: 'audiomass', title: 'AudioMass', icon: 'img/icons/brands/audiomass.png', tile: true, shelf: 'Create', tags: ['music', 'sound'], copy: 'MIT', link: 'https://github.com/pkalogiros/AudioMass', description: 'Cuts, mixes and cleans up sound, with effects and several tracks.', w: 1040, h: 660, build: hosted('audiomass', 'AudioMass') },
    { id: '2048', title: '2048', icon: 'img/icons/brands/2048.png', shelf: 'Games', tags: ['puzzle'], copy: 'MIT', link: 'https://github.com/gabrielecirulli/2048', description: 'Slide the tiles and join the numbers until you reach 2048.', w: 560, h: 760, build: hosted('2048', '2048') },
    { id: 'hextris', title: 'Hextris', icon: 'img/icons/brands/hextris.svg', shelf: 'Games', tags: ['puzzle', 'arcade'], copy: 'GPL-3.0', link: 'https://github.com/Hextris/hextris', description: 'A fast puzzle: turn the hexagon and match falling blocks.', w: 620, h: 700, build: hosted('hextris', 'Hextris') },
    { id: 'code', title: 'Code', icon: 'img/icons/keyboard.svg', shelf: 'Tools', tags: ['programming', 'text'], copy: 'BSD-3-Clause', engine: 'the Ace editor', link: 'https://github.com/ajaxorg/ace', description: 'Write code with colors, suggestions and search. Opens and saves in Files.', w: 960, h: 640, files: true, mimes: ['text/*'], build: bridged('code', 'Code', { save: true, types: 'txt md js mjs ts jsx tsx json html htm css scss less py java c h cpp hpp cs go rs php rb pl lua sh bat ps1 sql xml svg yml yaml toml ini cfg csv log script kt swift'.split(' ') }) },
    { id: 'retro', title: 'EmulatorJS', icon: 'img/icons/brands/emulatorjs.png', shelf: 'Games', tags: ['retro', 'console'], copy: 'GPL-3.0', link: 'https://github.com/EmulatorJS/EmulatorJS', description: 'Plays your own NES, Game Boy, Game Boy Advance, Master System and Atari 2600 games.', w: 900, h: 680, files: true, build: bridged('retro', 'EmulatorJS', { types: ['nes', 'gb', 'gbc', 'gba', 'sms', 'a26', 'zip'] }) },
    { id: 'dos', title: 'js-dos', icon: 'img/icons/floppy_disk.svg', shelf: 'Games', tags: ['retro', 'dos'], copy: 'GPL-2.0', link: 'https://github.com/caiiiycuk/js-dos', description: 'Runs your own DOS games and programs.', w: 900, h: 680, files: true, build: bridged('dos', 'js-dos', { types: ['zip', 'jsdos', 'exe', 'com'] }) },
    { id: 'turbowarp', title: 'TurboWarp', icon: 'img/icons/brands/turbowarp.png', shelf: 'Games', tags: ['scratch', 'games', 'projects'], owner: 'TurboWarp', link: 'https://turbowarp.org/', description: 'Plays any shared Scratch project, faster than Scratch itself.', how: 'Runs through TurboWarp\u2019s own player for other sites. It is not connected to Scratch.', w: 820, h: 680, build: turbowarp },
    { id: 'twitch', title: 'Twitch', icon: 'img/icons/brands/twitch.png', shelf: 'Media', tags: ['video', 'games', 'live'], big: true, owner: 'Twitch Interactive, Inc.', link: 'https://www.twitch.tv/', description: 'Watch live channels with chat, and recordings.', how: 'Runs through Twitch\u2019s own player and chat for other sites. To write in chat you sign in to Twitch.', w: 1080, h: 620, build: twitch },
    { id: 'radio', title: 'Radio', icon: 'img/icons/radio.svg', shelf: 'Media', tags: ['music', 'news'], owner: '', link: 'https://www.radio-browser.info/', description: 'Live radio from around the world.', how: 'Made for Uiohjo OS. The station list comes from radio-browser.info; sound comes straight from each station.', w: 760, h: 600, build: radio }
  ];
  function item(id) { return LIST.filter(function (a) { return PRE + a.id === id; })[0]; }
  // tile: a white square behind a dark logo, so it shows on dark windows without being changed.
  function picture(a) { var i = a.tile ? 3 : 0; return (i ? '<rect width="24" height="24" rx="3" fill="#fff"/>' : '') + '<image x="' + i + '" y="' + i + '" width="' + (24 - 2 * i) + '" height="' + (24 - 2 * i) + '" href="' + a.icon.replace(/"/g, '&quot;') + '"/>'; }
  function has(id) { return !!item(id) && !!R.get(id); }
  function pub(a) { return { id: PRE + a.id, title: a.title, icon: picture(a), description: a.description, shelf: a.shelf, tags: a.tags.slice(), big: !!a.big, owner: a.copy ? 'Uiohjo OS' : a.owner, link: a.link, how: a.copy ? (a.engine ? 'Made for Uiohjo OS with ' + a.engine + ', which is open source' : 'Our own copy of a free, open-source app') + ' (license: ' + a.copy + '). It can\u2019t send anything to other sites.' + (a.files ? '' : ' What it saves goes to your device\u2019s downloads.') : a.how, copy: a.copy || '', online: true, capabilities: a.files ? ['web', 'files'] : ['web'] }; }
  function put(a) {
    var p = pub(a);
    R.describe(p.id, { version: OS.version.os, source: 'online', description: a.description, shelf: a.shelf, tags: a.tags, online: true, capabilities: p.capabilities, data: { storage: [key(p.id)], note: 'its list of what you opened lately' } });
    R.register({ id: p.id, title: a.title, icon: p.icon, w: a.w, h: a.h, minW: 300, group: 'apps', desktop: false, pinned: false, mimeTypes: a.mimes || [], keywords: a.tags.join(' ') + ' online', build: function (win) { a.build(win, p.id); } });
  }
  // Follows the account: an app added or removed on another device appears or goes here too.
  function follow() {
    var want = P.get('online.apps');
    LIST.forEach(function (a) {
      var id = PRE + a.id, on = want.indexOf(a.id) !== -1;
      if (on && !R.get(id)) put(a);
      else if (!on && R.get(id)) R.unregister(id); // closes its windows too
    });
  }
  function install(id) {
    var a = item(id); if (!a) return false;
    var l = P.get('online.apps'); if (l.indexOf(a.id) === -1) P.set('online.apps', l.concat(a.id));
    follow(); OS.grants.set(id, 'web', true); OS.library.log(id, 'Installed from Storefront'); return true;
  }
  function remove(id) {
    var a = item(id); if (!a || !R.get(id)) return Promise.resolve(false);
    var g = P.get('apps.grants'); if (g[id]) { delete g[id]; P.set('apps.grants', g); }
    OS.security.dropRule(id); OS.startup.set(id, false);
    try { localStorage.removeItem(key(id)); } catch (e) {}
    P.set('online.apps', P.get('online.apps').filter(function (x) { return x !== a.id; })); follow();
    OS.library.log(id, 'Removed ' + a.title); return Promise.resolve(true);
  }
  follow(); P.watch('online.apps', function () { setTimeout(follow, 0); });
  OS.online = Object.freeze({
    catalog: function () { return LIST.map(pub); }, has: has, install: install, remove: remove, frame: frame, wikiNodes: wikiNodes, parse: { scratch: scParse, twitch: twParse, youtube: ytParse, spotify: spParse },
    lately: function () { return LIST.reduce(function (n, a) { return n + recents(PRE + a.id).length; }, 0); },
    forget: function () { LIST.forEach(function (a) { try { localStorage.removeItem(key(PRE + a.id)); } catch (e) {} }); }
  });
})();
