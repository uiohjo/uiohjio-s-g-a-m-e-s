/*
 * Uiohjo OS — News (Milestone 10.5): the News program, and the headlines and picture of the day widgets.
 *
 * window.BYOG_OS_KERNEL.news (OS.news):
 *   feed(text)              the stories of an RSS feed, for tests
 *   article(html, source)   { nodes, left }: a story's cleaned text, and how many pictures were left out, for tests
 *
 * Nothing is loaded before a person opens News or puts one of the two widgets on the desktop. Every request asks this program's 'web' permission.
 *
 * What may be shown is each publisher's decision (terms read on 2026-12-24), so a new source needs its terms read first:
 *   Global Voices     CC BY: whole stories with author and link; pictures only where their caption names a free license
 *   Mongabay          CC BY-ND: whole stories, unchanged, with author and link; pictures credited to Mongabay or the author
 *   KFF Health News   CC BY-NC-ND: whole stories, unchanged, with author and link; pictures need a request, so none
 *   NASA              not under copyright, except what is marked otherwise
 *   others            headline, summary and link from their public feed, never the full text
 * Not used: NPR and BBC News (no cross-site reading), Stateline (blocks it), The 19th (wants a tracking pixel and no news apps).
 *
 * Everything received is untrusted: text is set as text, and stories go through article(), which builds new elements from a short list.
 * Links open only after OS.security.openOutside().
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.news || !OS.registry || !OS.desktop || !OS.desktop.defineWidget) return;
  var P = OS.prefs, ME = 'news', CACHE = 'byog-os-news', READ = 'byog-os-news-read', HALF = 30 * 6e4;
  var NYT = 'https://rss.nytimes.com/services/xml/rss/nyt/', HN = 'https://hn.algolia.com/api/v1/', CC = 'https://creativecommons.org/licenses/';
  var SOURCES = [
    { id: 'nyt', title: 'The New York Times', feeds: [['', NYT + 'HomePage.xml'], ['World', NYT + 'World.xml'], ['Business', NYT + 'Business.xml'], ['Technology', NYT + 'Technology.xml'], ['Science', NYT + 'Science.xml']] },
    { id: 'gv', title: 'Global Voices', wp: 'https://globalvoices.org', topic: 'World', license: ['CC BY 3.0', CC + 'by/3.0/'], pics: function (c) { return /\bCC[ -](BY|0)|\bCC0|public domain/i.test(c) && !/\bfair use/i.test(c); } },
    { id: 'wiki', title: 'Wikipedia', feeds: [['', '']] },
    { id: 'kff', title: 'KFF Health News', wp: 'https://kffhealthnews.org', topic: 'Health', license: ['CC BY-NC-ND 4.0', CC + 'by-nc-nd/4.0/'], pics: function () { return false; }, drop: '[class*="article-hero"], [class*="podcast-player"], [class*="promo-container"]' },
    { id: 'nasa', title: 'NASA', wp: 'https://www.nasa.gov', topic: 'Space', license: ['', ''], pics: function (c) { return !/\u00a9|copyright|getty|reuters|\bAP\b|associated press/i.test(c); }, drop: '.article-header, .hds-related-articles, .hds-topic-cards, .hds-topic-cards-wrapper, .hds-carousel-nav, [class*="-details"]' },
    { id: 'mongabay', title: 'Mongabay', wp: 'https://news.mongabay.com', topic: 'Environment', license: ['CC BY-ND 4.0', CC + 'by-nd/4.0/'], pics: function (c, by) { return /mongabay/i.test(c) || by.split(', ').some(function (n) { return n.length > 4 && c.indexOf(n) !== -1; }); } },
    { id: 'hn', title: 'Hacker News', topic: 'Technology', feeds: [['Technology', HN + 'search?tags=front_page&hitsPerPage=25']], read: function (d) {
      return d.hits.map(function (x) { return { k: x.objectID, t: x.title, u: x.url || 'https://news.ycombinator.com/item?id=' + encodeURIComponent(x.objectID), at: x.created_at, m: (+x.points || 0) + ' points, ' + (+x.num_comments || 0) + ' comments' }; });
    } },
    { id: 'space', title: 'Spaceflight News', topic: 'Space', feeds: [['Space', 'https://api.spaceflightnewsapi.net/v4/articles/?limit=20']], read: function (d) {
      return d.results.map(function (x) { return { k: x.id, t: x.title, m: x.summary, u: x.url, at: x.published_at, by: (x.authors || []).map(function (a) { return a.name; }).join(', '), from: x.news_site, pic: x.image_url }; });
    } }
  ];
  var TOPICS = [['World', 'globe'], ['Business', 'money'], ['Technology', 'board'], ['Science', 'beaker'], ['Space', 'rocket'], ['Health', 'heartPulse'], ['Environment', 'leaf']];
  var FEEDS = [];
  SOURCES.forEach(function (s) {
    if (s.wp) { s.feeds = [[s.topic, s.wp + '/wp-json/wp/v2/posts?per_page=10&_embed=author,wp:featuredmedia,wp:term&_fields=id,date_gmt,link,title,excerpt,lang,_links,_embedded']]; s.read = posts; }
    s.feeds.forEach(function (f, i) { FEEDS.push({ id: s.id + (i || ''), s: s, topic: f[0], url: f[1], first: !i }); });
  });
  P.define('news.sources', { type: 'array', scope: 'accountSynced', default: SOURCES.map(function (s) { return s.id; }) });
  P.define('news.saved', { type: 'array', scope: 'accountSynced', default: [] }); // { s, k, t, u, at, by, from, m, pic }, at most KEEP
  P.define('news.size', { type: 'number', scope: 'accountSynced', default: 100, min: 80, max: 180 });
  var KEEP = 40;

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls, text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function icon(name) { var s = h('span', 'byog-os-svg'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor">' + OS.icons[name] + '</svg>'; return s; }
  function say(p) { p.setAttribute('role', 'status'); return p; }
  function str(v, n) { return typeof v === 'string' || typeof v === 'number' ? String(v).replace(/\s+/g, ' ').trim().slice(0, n || 300) : ''; }
  function plain(html, n) { var d = new DOMParser().parseFromString(String(html == null ? '' : html), 'text/html'); Array.prototype.forEach.call(d.querySelectorAll('style, script'), function (x) { x.remove(); }); return str(d.body.textContent, n); }
  function web(u) { u = typeof u === 'string' ? u.trim() : ''; return /^https?:\/\/[^\s"'<>]+$/.test(u) ? u : ''; }
  function pic(u) { u = web(u).replace(/^http:/, 'https:'); return u.length < 500 ? u : ''; }
  function sourceOf(id) { return SOURCES.filter(function (s) { return s.id === id; })[0]; }
  function chosen() { var l = P.get('news.sources'); return SOURCES.filter(function (s) { return l.indexOf(s.id) !== -1; }); }
  function may() { return OS.security.checkPermission(ME, 'web'); }

  // ===================== Loading =====================
  var data = {}; // { <feed>: { at, list: [story] }, pic: { day, src, t, by, license, page } }; a story: { s, k, t, m, u, at, by, from, pic, cap, topic, more }
  try { data = JSON.parse(localStorage.getItem(CACHE) || '{}') || {}; } catch (e) {}
  function keep() { try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch (e) {} }
  function get(url, as) {
    if (!may()) return Promise.reject(new Error('News may not use the internet. You can allow it in Storefront.'));
    return fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) { if (!r.ok) throw new Error('can\u2019t be reached'); return r[as](); }, function () { throw new Error(navigator.onLine === false ? 'You are offline.' : 'can\u2019t be reached'); });
  }
  // Pictures or stories that say they were made by a computer are not shown as pictures here.
  var MADE = /\bA\.?I\.?[- ]?(generated|created|image|illustration)|generated (by|with|using) (an? )?A\.?I\b|generative|midjourney|dall[-\u00b7 ]?e\b|stable diffusion|chatgpt|pd-algorithm/i;
  function clean(list, f) {
    var seen = {};
    return list.map(function (x) {
      var at = Date.parse(x.at), cap = plain(x.cap, 300);
      return { s: f && f.s.id, k: str(x.k, 40), t: plain(x.t, 200), m: plain(x.m, 320).replace(/\s*(\[\u2026\]|Continue reading.*)$/, '\u2026'), u: web(x.u), by: plain(x.by, 160), from: plain(x.from, 60), at: isFinite(at) ? Math.min(at, Date.now()) : 0, pic: MADE.test(cap) ? '' : pic(x.pic), cap: cap, topic: f && f.topic || '' };
    }).filter(function (s) { return s.t && s.u && !seen[s.u] && (seen[s.u] = true); }).slice(0, 30);
  }
  function feed(text, f) {
    var x = new DOMParser().parseFromString(String(text), 'text/xml'); if (x.querySelector('parsererror')) throw new Error('sent something unreadable');
    return clean(Array.prototype.map.call(x.getElementsByTagName('item'), function (i) {
      var el = function (n) { return Array.prototype.filter.call(i.children, function (e) { return e.nodeName === n; })[0]; }, of = function (n) { var c = el(n); return c ? c.textContent : ''; }, m = el('media:content');
      return { t: of('title'), m: of('description'), u: of('link'), at: of('pubDate'), by: of('dc:creator'), pic: m && (!m.getAttribute('medium') || m.getAttribute('medium') === 'image') ? m.getAttribute('url') : '', cap: [of('media:description'), of('media:credit')].filter(Boolean).join(' ') };
    }), f);
  }
  function posts(d, s) {
    return d.filter(function (p) { return !p.lang || p.lang === 'en'; }).map(function (p) {
      var e = p._embedded || {}, arr = function (v) { return Array.isArray(v) ? v : []; }, media = arr(e['wp:featuredmedia'])[0] || {}, sizes = media.media_details && media.media_details.sizes || {}, size = sizes.medium_large || sizes.large || {};
      var by = arr(e['wp:term']).reduce(function (a, g) { return a.concat(arr(g).filter(function (t) { return t && t.taxonomy === 'byline'; })); }, []).concat(by && by.length ? [] : arr(e.author)).map(function (a) { return a && str(a.name, 60); }).filter(Boolean).join(', ');
      var cap = plain(media.caption && media.caption.rendered, 300), ok = media.source_url && s.pics(cap, by);
      return { k: p.id, t: p.title && p.title.rendered, m: p.excerpt && p.excerpt.rendered, u: p.link, at: p.date_gmt + 'Z', by: by, pic: ok ? size.source_url || media.source_url : '', cap: cap };
    });
  }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function today() { var d = new Date(); return d.getUTCFullYear() + '/' + two(d.getUTCMonth() + 1) + '/' + two(d.getUTCDate()); }
  // Wikipedia's page of the day gives both the news list and the picture. Only pictures from Commons are free to use.
  function commons(u) { return /^https:\/\/(upload|thumb)\.wikimedia\.org\/wikipedia\/commons\//.test(u) ? u : ''; }
  var page = null;
  function wiki() {
    if (page) return page;
    page = get('https://en.wikipedia.org/api/rest_v1/feed/featured/' + today(), 'json').then(function (d) {
      var i = d && d.image, src = i && i.thumbnail && commons(i.thumbnail.source), l = i && i.license || {};
      if (src && !MADE.test(JSON.stringify([i.title, i.description, i.artist, i.credit, l]).replace(/<[^>]*>/g, ' '))) data.pic = { day: today(), src: src, t: str(i.description && i.description.text, 300) || str(i.title).replace(/^File:|\.\w+$/g, ''), by: str(i.artist && i.artist.text, 100), license: str(l.type, 40), page: web(i.file_page) };
      data.wiki = { at: Date.now(), list: (d && Array.isArray(d.news) ? d.news : []).map(function (n) {
        var more = (n.links || []).map(function (a) { return { t: a.titles && str(a.titles.normalized, 120), x: str(a.extract, 900), pic: a.thumbnail && commons(a.thumbnail.source) || '' }; }).filter(function (a) { return a.t; }).slice(0, 4), t = more[0] && more[0].t || '';
        return { s: 'wiki', k: t, t: plain(n.story, 300), m: more[0] ? more[0].x.slice(0, 240) : '', u: t ? wikiUrl(t) : '', at: 0, by: '', from: '', pic: (more.filter(function (a) { return a.pic; })[0] || {}).pic || '', cap: '', topic: 'World', more: more };
      }).filter(function (s) { return s.t && s.u; }) };
      keep();
    }).then(function () { page = null; }, function (e) { page = null; throw e; });
    return page;
  }
  function wikiUrl(t) { return 'https://en.wikipedia.org/wiki/' + encodeURIComponent(t.replace(/ /g, '_')); }
  var busy = {};
  function load(f, force) {
    var has = data[f.id]; if (!force && has && Date.now() - has.at < HALF) return Promise.resolve();
    if (!busy[f.id]) busy[f.id] = (f.url ? get(f.url, f.s.read ? 'json' : 'text').then(function (t) {
      var l; if (f.s.read) { try { l = clean(f.s.read(t, f.s), f); } catch (e) { throw new Error('sent something unreadable'); } } else l = feed(t, f);
      data[f.id] = { at: Date.now(), list: l }; keep();
    }) : wiki()).then(function () { busy[f.id] = null; f.bad = ''; }, function (e) { busy[f.id] = null; f.bad = e.message; });
    return busy[f.id].then(function () { clearTimeout(load.t); load.t = setTimeout(paint, 60); });
  }
  function feeds() { var l = chosen(); return FEEDS.filter(function (f) { return l.indexOf(f.s) !== -1; }); }
  function refresh(all, force) { return Promise.all(feeds().filter(function (f) { return all || f.first; }).map(function (f) { return load(f, force); })); }

  // Stories of several feeds in turn, each newest first, so that no busy paper buries the others.
  function mixed(max, test) {
    var lists = feeds().map(function (f) { return (data[f.id] && data[f.id].list || []).filter(function (x) { return !test || test(x, f); }); }), out = [], seen = {}, i = 0;
    while (out.length < max && lists.some(function (l) { return l.length > i; })) { lists.forEach(function (l) { if (l[i] && !seen[l[i].u]) { seen[l[i].u] = true; out.push(l[i]); } }); i++; }
    return out.slice(0, max);
  }
  function about(topic) { var seen = {}; return mixed(60, function (s) { return s.topic === topic; }).filter(function (s) { return !seen[s.t] && (seen[s.t] = true); }); }
  function ago(at) { if (!at) return ''; var m = Math.round((Date.now() - at) / 6e4); return m < 2 ? 'just now' : m < 60 ? m + ' minutes ago' : m < 120 ? '1 hour ago' : m < 1440 ? Math.floor(m / 60) + ' hours ago' : new Date(at).toLocaleDateString(OS.time.locale(), { month: 'short', day: 'numeric' }); }
  function paper(s) { return s.from || (sourceOf(s.s) || { title: '' }).title; }
  function note(s) { return [paper(s), ago(s.at)].filter(Boolean).join(', '); }
  function whole(s) { return !!(sourceOf(s.s) || {}).wp; }

  // ===================== Saved and read =====================
  function same(a, b) { return a.u === b.u; }
  function slim(s) { return { s: s.s, k: s.k, t: s.t, u: s.u, at: s.at, by: s.by, from: s.from, m: s.m.slice(0, 160), pic: s.pic, topic: s.topic }; }
  function known(l) { return (Array.isArray(l) ? l : []).filter(function (x) { return x && sourceOf(x.s) && str(x.t) && web(x.u); }).map(function (x) { return { s: x.s, k: str(x.k, 120), t: str(x.t), u: web(x.u), at: +x.at || 0, by: str(x.by), from: str(x.from, 60), m: str(x.m), pic: pic(x.pic), cap: '', topic: str(x.topic, 20) }; }); }
  function saved() { return known(P.get('news.saved')); }
  function isSaved(s) { return saved().some(function (x) { return same(x, s); }); }
  function toggle(s) { P.set('news.saved', isSaved(s) ? saved().filter(function (x) { return !same(x, s); }).map(slim) : [slim(s)].concat(saved().map(slim)).slice(0, KEEP)); }
  function seen() { try { return known(JSON.parse(localStorage.getItem(READ) || '[]')); } catch (e) { return []; } }
  function mark(s) { if (!OS.privacy || !OS.privacy.records('news')) return; try { localStorage.setItem(READ, JSON.stringify([slim(s)].concat(seen().filter(function (x) { return !same(x, s); }).map(slim)).slice(0, 60))); } catch (e) {} }

  // ===================== A story's text =====================
  var TAGS = /^(P|H2|H3|H4|UL|OL|LI|BLOCKQUOTE|EM|I|STRONG|B|SUB|SUP|BR|HR|FIGURE|FIGCAPTION|TABLE|CAPTION|THEAD|TBODY|TR|TH|TD|CODE|PRE|A|IMG)$/;
  var NEVER = 'script, style, template, noscript, object, embed, svg, form, button, input, select, textarea, link, meta, audio, nav, [class*="newsletter"], [class*="sharedaddy"], [class*="relatedposts"]';
  function article(html, s, by) {
    var doc = new DOMParser().parseFromString(String(html), 'text/html'), out = document.createDocumentFragment(), left = 0, first = true;
    Array.prototype.forEach.call(doc.querySelectorAll(NEVER + (s.drop ? ', ' + s.drop : '')), function (e) { e.remove(); });
    Array.prototype.forEach.call(doc.querySelectorAll('img'), function (i) {
      var box = i.closest('figure, .wp-caption, .hds-media'), cap = box && box.querySelector('figcaption, .wp-caption-text, .hds-caption'), says = cap ? str(cap.textContent, 600) : '', src = pic(i.getAttribute('src')), f;
      if (box && box.querySelectorAll('img').length > 1) { box = null; }
      if (!src || (+i.getAttribute('width') || 99) < 40) { (box || i).remove(); return; }
      if (!s.pics || !s.pics(says, by || '') || MADE.test(says)) { left++; (box || i).remove(); return; }
      f = doc.createElement('figure'); (box || i).replaceWith(f); f.appendChild(i); if (cap) { var c = doc.createElement('figcaption'); while (cap.firstChild) c.appendChild(cap.firstChild); f.appendChild(c); }
    });
    (function walk(from, to, deep) {
      Array.prototype.forEach.call(from.childNodes, function (n) {
        if (n.nodeType === 3) { if (n.data.trim() || to !== out) to.appendChild(document.createTextNode(n.data)); return; }
        if (n.nodeType !== 1 || deep > 100) return;
        var tag = n.tagName === 'H1' ? 'H2' : n.tagName, v, e;
        if (tag === 'IFRAME' || tag === 'VIDEO') { v = web(n.getAttribute('src')); if (v) { e = h('p'); var a = h('a', '', 'Watch or listen on ' + new URL(v).hostname.replace(/^www\./, '')); a.href = '#'; a.setAttribute('data-out', v); e.appendChild(a); to.appendChild(e); } return; }
        if (!TAGS.test(tag)) { walk(n, to, deep + 1); return; }
        e = document.createElement(tag);
        if (tag === 'IMG') { e.src = pic(n.getAttribute('src')); e.alt = n.getAttribute('alt') || ''; e.referrerPolicy = 'no-referrer'; if (!first) e.loading = 'lazy'; first = false; to.appendChild(e); return; }
        if (tag === 'A') { v = web(n.getAttribute('href')); if (!v || n.querySelector('img')) { walk(n, to, deep + 1); return; } e.href = '#'; e.setAttribute('data-out', v); e.title = v; }
        if (/^T[DH]$/.test(tag)) ['colspan', 'rowspan'].forEach(function (k) { var x = +n.getAttribute(k); if (x > 1 && x < 100) e.setAttribute(k, x); });
        walk(n, e, deep + 1);
        if (/^(BR|HR)$/.test(tag) || e.querySelector('img') || e.textContent.trim()) to.appendChild(e);
      });
    })(doc.body, out, 0);
    return { nodes: out, left: left };
  }
  function outLinks(el) { el.addEventListener('click', function (e) { var a = e.target.closest('a[data-out]'); if (a) { e.preventDefault(); OS.security.openOutside(a.getAttribute('data-out')); } }); }

  // ===================== The program =====================
  var views = [], boxes = [], pics = [];
  function alive(l) { return l.filter(function (x) { return x.isConnected || x.root && x.root.isConnected; }); }
  function paint() { boxes = alive(boxes); boxes.forEach(headlines); pics = alive(pics); pics.forEach(picture); views = alive(views); views.forEach(function (v) { v.paint(); }); }
  function image(src, alt) { var b = h('span', 'byog-os-paper-pic'), i = h('img'); i.src = src; i.alt = alt || ''; i.loading = 'lazy'; i.decoding = 'async'; i.referrerPolicy = 'no-referrer'; i.addEventListener('error', function () { b.remove(); }); b.appendChild(i); return b; }

  function build(app) {
    var root = h('div', 'byog-os-paper'), frame = h('div', 'byog-os-paper-frame'), nav = h('nav', 'byog-os-paper-nav'), main = h('div', 'byog-os-paper-main'), find = h('input', 'byog-os-input'), list = h('div'), bar = h('div', 'byog-os-paper-bar'), out = h('div', 'byog-os-paper-out');
    var at = 'today', story = null, spot = 0, drawn = '';
    nav.setAttribute('aria-label', 'News'); find.type = 'search'; find.placeholder = 'Search stories'; find.setAttribute('aria-label', 'Search stories');
    nav.appendChild(find); nav.appendChild(list); main.appendChild(bar); main.appendChild(out); frame.appendChild(nav); frame.appendChild(main); root.appendChild(frame); app.body.appendChild(root);
    var fold = btn('', 'byog-os-tool byog-os-paper-fold', function () { var on = !frame.classList.contains('is-nav'); drawer(on); if (on) (nav.querySelector('[aria-current]') || find).focus(); });
    fold.appendChild(icon('menu')); fold.setAttribute('aria-label', 'Sections');
    function drawer(on) { frame.classList.toggle('is-nav', on); fold.setAttribute('aria-expanded', String(on)); }
    main.addEventListener('pointerdown', function (e) { if (!fold.contains(e.target)) drawer(false); });
    root.addEventListener('keydown', function (e) { if (e.key === 'Escape' && frame.classList.contains('is-nav')) { e.stopPropagation(); drawer(false); fold.focus(); } });
    find.addEventListener('input', function () { story = null; at = 'today'; v.paint(); });

    function go(where) { at = where; story = null; find.value = ''; drawer(false); drawn = ''; v.paint(); main.scrollTop = 0; }
    function open(s) { if (!story) spot = main.scrollTop; story = s; mark(s); drawer(false); v.paint(); main.scrollTop = 0; var t = out.querySelector('h1'); if (t) t.focus({ preventScroll: true }); }
    function back() { story = null; drawn = ''; v.paint(); main.scrollTop = spot; }

    function sidebar() {
      var had = list.contains(document.activeElement) && document.activeElement.getAttribute('data-view'), l = chosen(); list.textContent = '';
      function item(id, title, ic) { var b = btn('', 'byog-os-store-view', function () { go(id); }); if (ic) b.appendChild(icon(ic)); b.appendChild(h('span', '', title)); b.setAttribute('data-view', id); if (at === id && !find.value.trim()) b.setAttribute('aria-current', 'page'); list.appendChild(b); }
      item('today', 'Today', 'home'); item('saved', 'Saved stories', 'bookmark'); item('read', 'Read before', 'history');
      list.appendChild(h('h2', '', 'Topics')); TOPICS.forEach(function (t) { if (feeds().some(function (f) { return f.topic === t[0]; })) item('t:' + t[0], t[0], t[1]); });
      list.appendChild(h('h2', '', 'Publishers')); l.forEach(function (s) { item('s:' + s.id, s.title); });
      list.appendChild(btn('Choose publishers', 'byog-os-linkbtn', function () { OS.registry.open('settings', 'app:' + ME); }));
      if (had) { var f = list.querySelector('[data-view="' + had + '"]'); if (f) f.focus({ preventScroll: true }); }
    }
    function card(s, kind) {
      var b = btn('', 'byog-os-paper-card' + (kind ? ' is-' + kind : ''), function () { open(s); }), x = h('span', 'byog-os-paper-tx');
      if (s.pic) b.appendChild(image(s.pic)); else b.classList.add('is-plain');
      x.appendChild(h('span', 'byog-os-paper-by', paper(s))); x.appendChild(h('strong', '', s.t));
      if (s.m && (kind === 'lead' || !s.pic)) x.appendChild(h('span', 'byog-os-paper-sum', s.m));
      x.appendChild(h('small', '', [ago(s.at), whole(s) ? 'Full story' : ''].filter(Boolean).join(' \u00b7 '))); b.appendChild(x); return b;
    }
    function grid(l, lead) {
      var g = h('div', 'byog-os-paper-grid' + (lead ? ' has-lead' : '')), shown = l.filter(function (s) { return s.pic; }), first = lead && (shown.filter(whole)[0] || shown[0]); // a story to read here leads
      if (first) g.appendChild(card(first, 'lead')); l.forEach(function (s) { if (s !== first) g.appendChild(card(s)); }); return g;
    }
    function row(title, to, l, lead) {
      var s = h('section', 'byog-os-paper-row'), top = h('div', 'byog-os-paper-rowtop'); top.appendChild(h('h2', '', title));
      if (to) { var b = btn('See all', 'byog-os-store-all', function () { go(to); }); b.setAttribute('aria-label', 'See all: ' + title); top.appendChild(b); }
      s.appendChild(top); s.appendChild(grid(l, lead)); return s;
    }
    function head(title, sub) {
      var t = h('div', 'byog-os-paper-head'), x = h('div'); x.appendChild(h('h1', '', title)); if (sub) x.appendChild(h('p', '', sub)); t.appendChild(x);
      var n = at === 'today' && OS.world && OS.world.now();
      if (n) { var w = btn('', 'byog-os-paper-sky', function () { OS.registry.open('weather'); }); w.appendChild(icon(n.icon in OS.icons ? n.icon : 'weather')); w.appendChild(h('span', '', n.temp)); w.setAttribute('aria-label', 'Weather: ' + n.temp + ', ' + n.text); w.title = n.text; t.appendChild(w); }
      return t;
    }
    function troubles() {
      var l = feeds().filter(function (f) { return f.bad; }).map(function (f) { return f.bad === 'You are offline.' || /^News may/.test(f.bad) ? f.bad : f.s.title + ' ' + f.bad + '.'; }).filter(function (t, i, a) { return a.indexOf(t) === i; });
      return l.length ? say(h('p', 'byog-os-set-note', l.join(' '))) : null;
    }

    function paintList() {
      var q = find.value.trim().toLowerCase(), all = mixed(400), body = document.createDocumentFragment(), bad = troubles(), l;
      bar.textContent = ''; bar.appendChild(fold); var r = btn('', 'byog-os-tool', function () { refresh(true, true); }); r.appendChild(icon('reload')); r.setAttribute('aria-label', 'Refresh'); r.title = 'Refresh'; bar.appendChild(r);
      if (q) {
        l = all.concat(saved()).filter(function (s, i, a) { return q.split(/\s+/).every(function (w) { return (s.t + ' ' + s.m + ' ' + paper(s) + ' ' + s.topic).toLowerCase().indexOf(w) !== -1; }) && a.findIndex(function (x) { return same(x, s); }) === i; }).slice(0, 60);
        body.appendChild(head('Results', l.length ? '' : 'Nothing in the loaded stories matches.')); body.appendChild(grid(l));
      } else if (at === 'saved' || at === 'read') {
        l = at === 'saved' ? saved() : seen(); body.appendChild(head(at === 'saved' ? 'Saved stories' : 'Read before', l.length ? '' : at === 'saved' ? 'Open a story and choose Save to keep it here, on every device of your account.' : 'Stories you open are listed here, on this device only.')); body.appendChild(grid(l));
      } else {
        body.appendChild(head(at === 'today' ? 'Today' : at[0] === 't' ? at.slice(2) : (sourceOf(at.slice(2)) || { title: 'News' }).title, new Date().toLocaleDateString(OS.time.locale(), { weekday: 'long', month: 'long', day: 'numeric' })));
        if (bad) body.appendChild(bad);
        if (!chosen().length) body.appendChild(h('p', 'byog-os-set-note', 'No publishers are chosen.'));
        else if (!all.length && !bad) body.appendChild(say(h('p', 'byog-os-set-note', 'Loading\u2026')));
        else if (at === 'today') {
          var top = mixed(9, function (s, f) { return f.first; }), used = {}; top.forEach(function (s) { used[s.u] = true; });
          if (top.length) body.appendChild(row('Top stories', '', top, true));
          TOPICS.forEach(function (t) { var some = about(t[0]).filter(function (s) { return !used[s.u]; }).slice(0, 4); some.forEach(function (s) { used[s.u] = true; }); if (some.length > 1) body.appendChild(row(t[0], 't:' + t[0], some)); });
        } else body.appendChild(grid(at[0] === 't' ? about(at.slice(2)) : mixed(60, function (s) { return s.s === at.slice(2); }), true));
      }
      out.textContent = ''; out.className = 'byog-os-paper-out'; out.appendChild(body);
    }

    function related(s) {
      var words = function (t) { return (t.toLowerCase().match(/[a-z\u00c0-\u024f]{5,}/g) || []); }, mine = words(s.t + ' ' + s.m);
      return mixed(400).filter(function (x) { return !same(x, s); }).map(function (x) { var w = words(x.t); return { s: x, n: w.filter(function (y, i) { return mine.indexOf(y) !== -1 && w.indexOf(y) === i; }).length * 2 + (x.topic && x.topic === s.topic ? 1 : 0) }; })
        .filter(function (x) { return x.n; }).sort(function (a, b) { return b.n - a.n; }).slice(0, 4).map(function (x) { return x.s; });
    }
    function paintStory(s) {
      var src = sourceOf(s.s), page = h('article', 'byog-os-paper-story'), text = h('div', 'byog-os-paper-text'), foot = h('div'), by = h('p', 'byog-os-paper-line'), mine = s;
      bar.textContent = '';
      var b = btn('', 'byog-os-tool', back); b.appendChild(icon('arrowLeft')); b.appendChild(h('span', '', 'Back')); bar.appendChild(b);
      var gap = h('span', 'is-gap'); bar.appendChild(gap);
      function tool(ic, name, fn) { var t = btn('', 'byog-os-tool', fn); t.appendChild(icon(ic)); t.setAttribute('aria-label', name); t.title = name; bar.appendChild(t); return t; }
      tool('fontDown', 'Smaller text', function () { P.set('news.size', Math.max(80, P.get('news.size') - 10)); }); tool('fontUp', 'Larger text', function () { P.set('news.size', Math.min(180, P.get('news.size') + 10)); });
      var keepIt = tool('bookmark', 'Save', function () { toggle(s); face(); });
      function face() { var on = isSaved(s); keepIt.textContent = ''; keepIt.appendChild(icon(on ? 'bookmarkFilled' : 'bookmark')); keepIt.setAttribute('aria-pressed', String(on)); keepIt.title = on ? 'Remove from saved stories' : 'Save'; }
      face();
      tool('link', 'Copy link', function () { var t = this; navigator.clipboard.writeText(s.u).then(function () { t.title = 'Copied'; t.classList.add('is-done'); t.setAttribute('aria-label', 'Link copied'); }, function () {}); });
      tool('arrowOut', 'Open the original', function () { OS.security.openOutside(s.u); });

      page.appendChild(h('p', 'byog-os-paper-by', paper(s))); var t = h('h1', '', s.t); t.tabIndex = -1; page.appendChild(t);
      function byline(name, mins) { by.textContent = [name && 'By ' + name, s.at && new Date(s.at).toLocaleDateString(OS.time.locale(), { month: 'long', day: 'numeric', year: 'numeric' }), mins && mins + ' min read'].filter(Boolean).join(' \u00b7 '); }
      byline(s.by); page.appendChild(by); page.appendChild(text); page.appendChild(foot); outLinks(page); text.style.fontSize = P.get('news.size') / 100 + 'em';
      out.textContent = ''; out.className = 'byog-os-paper-out is-story'; out.appendChild(page);
      function lead() { if (!s.pic || text.querySelector('img')) return; var f = h('figure', 'is-lead'); f.appendChild(image(s.pic)); if (s.cap) f.appendChild(h('figcaption', '', s.cap)); text.insertBefore(f, text.firstChild); }
      function onward(label) { var p = h('p'); p.appendChild(btn(label, 'byog-os-btn', function () { OS.security.openOutside(s.u); })); foot.appendChild(p); }
      function credit(parts) { var p = h('p', 'byog-os-paper-credit'); parts.forEach(function (x) { if (typeof x === 'string') p.appendChild(document.createTextNode(x)); else { var a = h('a', '', x[0]); a.href = '#'; a.setAttribute('data-out', x[1]); p.appendChild(a); } }); foot.appendChild(p); }
      function here() { return story === mine && page.isConnected; }
      var rel = related(s); if (rel.length) { var r = row('Related stories', '', rel); out.appendChild(r); }

      if (src.wp && /^\d+$/.test(s.k)) {
        var wait = say(h('p', 'byog-os-set-note', 'Loading the story\u2026')); text.appendChild(wait);
        // Global Voices names the author only in its embed information, KFF Health News only inside the story.
        var who = src.id === 'gv' ? get(src.wp + '/wp-json/oembed/1.0/embed?url=' + encodeURIComponent(s.u), 'json').then(function (o) { return str(o.author_name, 100); }) : Promise.resolve('');
        Promise.all([get(src.wp + '/wp-json/wp/v2/posts/' + s.k + '?_fields=content', 'json'), who]).then(function (d) {
          if (!here()) return;
          var html = d[0].content.rendered, name = d[1] || s.by; if (typeof html !== 'string') throw new Error('sent something unreadable');
          if (src.id === 'kff') { var hero = new DOMParser().parseFromString(html, 'text/html').querySelector('[class*="article-hero__author"]'); name = hero ? str(hero.textContent, 200).replace(/^By /, '') : ''; }
          if (/all rights reserved/i.test(plain(html, 1e6))) throw new Error('keeps this story on its own site');
          var a = article(html, src, name), words; text.textContent = ''; text.appendChild(a.nodes); words = text.textContent.trim().split(/\s+/).length;
          if (words < 40) throw new Error('shows this one on its own site');
          byline(name || src.title, Math.max(1, Math.round(words / 230))); lead();
          var first = text.querySelector('h2'); if (first && first === text.firstElementChild && plain(first.textContent) === s.t) first.remove();
          credit(['This story was originally published by ', [src.title, s.u]].concat(src.license[0] ? [' and is shared under ', src.license, '.'] : ['.']).concat(a.left ? [' ' + (a.left === 1 ? 'One picture is' : a.left + ' pictures are') + ' left out because the license doesn\u2019t cover pictures by others.'] : []));
        }).catch(function (e) { if (!here()) return; text.textContent = ''; lead(); text.appendChild(h('p', '', s.m)); text.appendChild(say(h('p', 'byog-os-set-note', /^(You are|News may)/.test(e.message) ? e.message : src.title + ' ' + (/^(can|sent|keeps|shows)/.test(e.message) ? e.message : 'sent something unreadable') + '.'))); onward('Read at ' + src.title); });
      } else if (src.id === 'wiki') {
        lead(); (s.more || []).forEach(function (a) {
          text.appendChild(h('h2', '', a.t)); if (a.x) text.appendChild(h('p', '', a.x));
          var p = h('p'); p.appendChild(btn('Read the article', 'byog-os-btn byog-os-btn-ghost', function () { if (OS.registry.get('net-wikipedia')) OS.registry.open('net-wikipedia', { article: a.t }); else OS.security.openOutside(wikiUrl(a.t)); })); text.appendChild(p);
        });
        if (!s.more) { text.appendChild(h('p', '', s.m)); onward('Read at Wikipedia'); }
        credit(['Text from ', ['Wikipedia', s.u], ', shared under ', ['CC BY-SA 4.0', CC + 'by-sa/4.0/'], '.']);
      } else if (src.id === 'hn') {
        text.appendChild(h('p', '', s.m)); onward('Open ' + new URL(s.u).hostname.replace(/^www\./, ''));
        var box = h('div', 'byog-os-paper-talk'); box.appendChild(h('h2', '', 'Discussion')); var w2 = say(h('p', 'byog-os-set-note', 'Loading the comments\u2026')); box.appendChild(w2); page.appendChild(box);
        if (/^\d+$/.test(s.k)) get(HN + 'items/' + s.k, 'json').then(function (d) {
          if (!here()) return; w2.remove();
          if (d.text) { text.insertBefore(article(d.text, {}).nodes, text.firstChild); }
          var n = 0; (function show(l, to, deep) { (Array.isArray(l) ? l : []).filter(function (c) { return c && c.text && c.author; }).slice(0, deep ? 3 : 15).forEach(function (c) { var q = h('div', 'byog-os-paper-say'); n++; q.appendChild(h('strong', '', str(c.author, 40))); q.appendChild(h('small', '', ' ' + ago(Date.parse(c.created_at)))); var x = h('div'); x.appendChild(article(c.text, {}).nodes); q.appendChild(x); to.appendChild(q); if (deep < 2) show(c.children, q, deep + 1); }); })(d.children, box, 0);
          if (!n) box.appendChild(h('p', 'byog-os-set-note', 'No comments yet.'));
        }).catch(function () { if (here()) w2.textContent = 'The comments can\u2019t be reached.'; });
      } else {
        lead(); text.appendChild(h('p', 'is-big', s.m)); onward('Read the full story at ' + paper(s));
        foot.appendChild(h('p', 'byog-os-paper-credit', paper(s) + ' keeps its full stories on its own site.'));
      }
    }

    // A list is drawn again when news arrives, a story only when another one is opened.
    var v = { root: root, open: open, paint: function () {
      sidebar();
      if (story) { if (drawn !== story.u) { drawn = story.u; paintStory(story); } return; }
      drawn = ''; var top = main.scrollTop, on = out.contains(document.activeElement); paintList(); main.scrollTop = top; if (on) out.querySelector('button, h1') && main.focus({ preventScroll: true });
    }, size: function () { var t = out.querySelector('.byog-os-paper-text'); if (t) t.style.fontSize = P.get('news.size') / 100 + 'em'; } };
    main.tabIndex = -1; views.push(v);
    app.onOpen = function () { v.paint(); refresh(true, false); }; app.onArg = function (a) { if (a && a.story) open(a.story); };
    v.paint(); if (app.open) refresh(true, false);
  }
  function sourcesUI(box) {
    var about = { nyt: 'headlines and summaries', gv: 'full stories, world', wiki: 'what is in the news, with articles', kff: 'full stories, health', nasa: 'full stories, space and science', mongabay: 'full stories, environment', hn: 'technology links, with the discussion', space: 'summaries from many space sites' };
    SOURCES.forEach(function (s) {
      var l = h('label', 'byog-os-check'), c = h('input'); c.type = 'checkbox'; c.checked = P.get('news.sources').indexOf(s.id) !== -1; c.setAttribute('data-news', s.id);
      c.addEventListener('change', function () { P.set('news.sources', SOURCES.map(function (x) { return x.id; }).filter(function (id) { return id === s.id ? c.checked : P.get('news.sources').indexOf(id) !== -1; })); });
      l.appendChild(c); l.appendChild(document.createTextNode(' ' + s.title + ' (' + about[s.id] + ')')); box.appendChild(l);
    });
  }
  OS.registry.register({ id: ME, title: 'News', icon: OS.icons.news, w: 1040, h: 700, minW: 300, desktop: false, pinned: false, keywords: 'headlines newspaper world today stories articles', build: build,
    settings: [{ note: 'Publishers:' }, { build: sourcesUI, finds: [['News publishers', '[data-news]', 'sources ' + SOURCES.map(function (s) { return s.title; }).join(' ')]] }] });

  // ===================== Widgets =====================
  function open(s) { OS.registry.open(ME, { story: s }); }
  function headlines(el) {
    var l = mixed(5, function (s, f) { return f.first; }), bad = feeds().filter(function (f) { return f.bad; })[0]; el.textContent = '';
    if (!l.length) { el.appendChild(h('p', '', !chosen().length ? 'No publishers are chosen in News.' : bad ? 'No news right now.' : 'Loading\u2026')); return; }
    l.forEach(function (s) { var b = btn('', 'byog-os-w-news', function () { open(s); }); b.appendChild(h('span', '', s.t)); b.appendChild(h('small', '', note(s))); el.appendChild(b); });
    el.appendChild(btn('More news', 'byog-os-linkbtn', function () { OS.registry.open(ME); }));
  }
  function picture(el) {
    var x = data.pic, f = FEEDS.filter(function (y) { return y.s.id === 'wiki'; })[0]; if (el._pic === (x && x.src || '') && el.firstChild && x) return; el._pic = x && x.src || ''; el.textContent = '';
    if (!x) { el.appendChild(h('p', '', f.bad || data.wiki && Date.now() - data.wiki.at < HALF ? 'No picture right now.' : 'Loading\u2026')); return; }
    var b = btn('', 'byog-os-w-pic', function () { if (x.page) OS.security.openOutside(x.page); }), i = h('img'); i.src = x.src; i.alt = x.t; i.referrerPolicy = 'no-referrer'; i.addEventListener('error', function () { i.remove(); b.textContent = 'The picture can\u2019t be loaded.'; }); b.title = x.t; b.appendChild(i);
    el.appendChild(b); el.appendChild(h('p', '', x.t)); el.appendChild(h('small', '', [x.by, x.license, 'Wikimedia Commons'].filter(Boolean).join(', ')));
  }
  OS.desktop.defineWidget('headlines', { title: 'Headlines', h: 430, fill: function (body) { boxes.push(body); headlines(body); setTimeout(tick, 0); } });
  OS.desktop.defineWidget('picture', { title: 'Picture of the day', h: 340, fill: function (body) { pics.push(body); picture(body); setTimeout(tick, 0); } });

  OS.tasks.add({ id: 'news', title: 'News and picture of the day', note: function () { return 'Looks every half hour while News or one of its widgets is open.'; } });
  var tried = 0;
  function showing() { return views.some(function (v) { return v.root.offsetParent; }); }
  function tick() {
    if (!OS.tasks.on('news') || document.hidden || navigator.onLine === false || !may() || !document.body.classList.contains('byog-os-desk')) return;
    if ((!data.pic || data.pic.day !== today()) && alive(pics).length && tried < Date.now() - 5 * 6e4) { var f = FEEDS.filter(function (y) { return y.s.id === 'wiki'; })[0]; tried = Date.now(); wiki().then(function () { f.bad = ''; paint(); }, function (e) { f.bad = e.message; paint(); }); }
    if (showing()) refresh(true, false); else if (alive(boxes).length) refresh(false, false);
  }
  setInterval(tick, 6e4); document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
  P.watch('news.sources', function () { setTimeout(function () { paint(); if (showing()) refresh(true, false); else if (alive(boxes).length) refresh(false, false); }, 0); });
  P.watch('news.size', function () { views.forEach(function (v) { v.size(); }); });
  P.watch('news.saved', function () { setTimeout(paint, 0); });
  OS.events.on('grants:change', function (e) { if (e && e.appId === ME) tick(); });
  OS.news = Object.freeze({ feed: feed, article: function (html, id, by) { return article(html, sourceOf(id) || {}, by); }, lately: function () { return seen().length; }, forget: function () { try { localStorage.removeItem(READ); } catch (e) {} paint(); } });
})();
