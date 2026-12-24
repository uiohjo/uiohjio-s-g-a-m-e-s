/*
 * Uiohjo OS — privacy controls, dashboard and clearing (Milestone 9: K2, K9, K10): window.BYOG_OS_KERNEL.privacy (OS.privacy).
 *
 *   records(what)        may this list be written? 'folders', 'programs', 'search' or 'browser'
 *   lists()              every list kept about what was done here: { id, title, count(), clear() }
 *   dashboardUI, activityUI, programDataUI   parts of Settings, Privacy
 *
 * These lists stay in this browser, and so do the switches: they are never synced.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.privacy || !OS.prefs) return;
  var P = OS.prefs, MARKS = 'byog-os-browser-bookmarks-v1', PAGES = 'byog-os-browser-history-v1';
  ['folders', 'programs', 'search', 'browser', 'online', 'news'].forEach(function (k) { P.define('privacy.' + k, { type: 'boolean', scope: 'deviceLocal', default: true }); });
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls) { var b = h('button', cls || 'byog-os-tool', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function FS() { return window.__byogOSFS; }
  function many(n, one, more) { return n + ' ' + (n === 1 ? one : more); }
  function records(what) { return P.get('privacy.' + what) !== false; }
  function stored(key) { try { var a = JSON.parse(localStorage.getItem(key) || '[]'); return Array.isArray(a) ? a.length : 0; } catch (e) { return 0; } }
  function drop(key) { try { localStorage.removeItem(key); } catch (e) {} OS.events.emit('browser:clearHistory'); }

  // [id, title, one, many, count, clear, the switch it has, own confirmation]
  var LISTS = [
    { id: 'folders', title: 'Recent folders and files', unit: ['folder', 'folders'], keep: 'folders', count: function () { return FS().frecency.recent(1e4).length; }, clear: function () { FS().frecency.clear(); OS.events.emit('files:recentCleared', {}); } },
    { id: 'recent', title: 'Recent programs', unit: ['program', 'programs'], keep: 'programs', count: function () { return Object.keys(P.get('launcher.frecency', {}) || {}).length; }, clear: function () { P.set('launcher.frecency', {}); } },
    { id: 'search', title: 'Search history', unit: ['search', 'searches'], keep: 'search', count: function () { return OS.search.getHistory().length; }, clear: function () { OS.search.clearHistory(); } },
    { id: 'browser', title: 'Browser history', unit: ['page', 'pages'], keep: 'browser', count: function () { return stored(PAGES); }, clear: function () { drop(PAGES); } },
    { id: 'online', title: 'Opened in online apps', unit: ['entry', 'entries'], keep: 'online', count: function () { return OS.online.lately(); }, clear: function () { OS.online.forget(); } },
    { id: 'news', title: 'Read in News', unit: ['story', 'stories'], keep: 'news', count: function () { return OS.news ? OS.news.lately() : 0; }, clear: function () { if (OS.news) OS.news.forget(); } },
    { id: 'notes', title: 'Notification history', unit: ['notification', 'notifications'], count: function () { return OS.notify.list().length; }, clear: function () { OS.notify.clear(); } },
    { id: 'library', title: 'Program history', unit: ['entry', 'entries'], count: function () { return OS.library.history().length; }, clear: function () { OS.library.clearHistory(); } },
    { id: 'marks', title: 'Browser bookmarks', unit: ['bookmark', 'bookmarks'], made: true, count: function () { return stored(MARKS); }, clear: function () { drop(MARKS); } }
  ];
  function lists() { return LISTS.slice(); }

  function refresher(ctx, name, fn) { // redrawn when the page opens and when a control changes
    ctx.enter['privacy ' + name] = fn; fn();
  }
  var painters = [];
  function repaint() { painters.forEach(function (f) { f(); }); }

  // ===================== K9: the dashboard =====================
  function dashboardUI(box, ctx) {
    var list = h('ul', 'byog-os-dash'), rows = {}, turn = 0;
    [['lock', 'Passcode', 'Change', 'Passcode'], ['sync', 'Account and sync', 'Open', 'Sync'], ['store', 'Stored in this browser', 'Open', 'page:storage'], ['grants', 'What programs may use', 'Open', 'App permissions'], ['lists', 'Activity lists', 'Open', 'Activity on this device']].forEach(function (r) {
      var li = h('li'), text = h('div'), say = h('span'), b = btn(r[2], function () { ctx.go(r[3]); });
      li.setAttribute('data-dash', r[0]); b.setAttribute('aria-label', r[2] + ': ' + r[1]);
      text.appendChild(h('strong', '', r[1])); text.appendChild(say); li.appendChild(text); li.appendChild(b); list.appendChild(li); rows[r[0]] = say;
    });
    function paint() {
      var mine = ++turn, sync = window.__byogOSSync, all = OS.registry.list(), total = 0, off = LISTS.filter(function (l) { return l.keep && !records(l.keep); }).length;
      rows.lock.textContent = OS.security.hasPasscode() ? 'On.' : 'Off. Anyone who opens this browser sees your desktop.';
      rows.sync.textContent = (sync && sync.status()) || 'You are not signed in, so nothing leaves this browser.';
      rows.grants.textContent = Object.keys(OS.grants.CAPS).map(function (c) {
        var n = all.filter(function (d) { return OS.grants.check(d.id, c); }).length; return OS.grants.CAPS[c].title + ': ' + (n ? many(n, 'program', 'programs') : 'none');
      }).join(' \u00b7 ');
      LISTS.forEach(function (l) { if (!l.made) total += l.count(); });
      rows.lists.textContent = many(total, 'entry', 'entries') + ' about what you did here.' + (off ? ' ' + many(off, 'list is', 'lists are') + ' switched off.' : '');
      if (!rows.store.textContent) rows.store.textContent = 'Measuring\u2026';
      OS.care.usage().then(function (u) {
        if (mine !== turn) return;
        var most = u.parts.slice().sort(function (a, b) { return b.bytes - a.bytes; })[0], sum = u.parts.reduce(function (a, p) { return a + p.bytes; }, 0);
        rows.store.textContent = 'About ' + OS.appKit.fmtSize(sum) + ', most of it ' + most.title.charAt(0).toLowerCase() + most.title.slice(1) + '.';
      }).catch(function () { rows.store.textContent = 'Could not be measured.'; });
    }
    box.appendChild(list);
    painters.push(paint); refresher(ctx, 'dash', paint);
  }

  // ===================== K2 and K10: what is recorded, and clearing it =====================
  function activityUI(box, ctx) {
    var list = h('ul', 'byog-os-dash'), rows = {};
    LISTS.forEach(function (l) {
      var li = h('li'), text = h('div'), say = h('span'), b = btn('Clear', function () {
        (l.made ? OS.appKit.dialog(ctx.app, { title: 'Delete all bookmarks?', text: 'They can\u2019t be brought back.', choices: [{ id: 'yes', label: 'Delete', danger: true }, { id: 'no', label: 'Cancel', primary: true }] }) : Promise.resolve('yes')).then(function (x) {
          if (x !== 'yes') return;
          l.clear(); repaint(); OS.a11y.announce(l.title + ' cleared');
        }).catch(ctx.fail);
      });
      li.setAttribute('data-list', l.id); b.id = 'byog-os-set-clear-' + l.id; b.setAttribute('aria-label', 'Clear: ' + l.title);
      text.appendChild(h('strong', '', l.title)); text.appendChild(say);
      if (l.keep) {
        var lab = h('label', 'byog-os-check'), i = h('input'); i.type = 'checkbox'; i.id = 'byog-os-set-keep-' + l.keep; i.setAttribute('aria-label', 'Remember: ' + l.title);
        i.addEventListener('change', function () { P.set('privacy.' + l.keep, i.checked); repaint(); });
        lab.appendChild(i); lab.appendChild(h('span', '', 'Remember')); text.appendChild(lab); rows[l.id + ' keep'] = i;
      }
      li.appendChild(text); li.appendChild(b); list.appendChild(li); rows[l.id] = say; rows[l.id + ' clear'] = b;
    });
    function paint() {
      LISTS.forEach(function (l) {
        var n = l.count(), on = !l.keep || records(l.keep);
        rows[l.id].textContent = (n ? many(n, l.unit[0], l.unit[1]) : 'Empty') + (on ? '.' : '. Nothing new is added.');
        if (l.keep) rows[l.id + ' keep'].checked = on;
      });
    }
    var all = btn('Clear all of these except bookmarks', function () { LISTS.forEach(function (l) { if (!l.made) l.clear(); }); repaint(); window.__byogOSDesk.notify('Activity cleared', 'The lists on this device are empty. Bookmarks, files and saves stayed.'); }, 'byog-os-btn byog-os-btn--ghost');
    all.id = 'byog-os-set-clear-all';
    box.appendChild(h('p', 'byog-os-set-note', 'These lists stay in this browser. Switching one off stops it from growing; clear it to remove what is there. Recent games are under Storage.'));
    box.appendChild(list); box.appendChild(all);
    painters.push(paint); refresher(ctx, 'lists', paint); ctx.syncers.push(paint);
  }

  // K10: what single programs keep
  function programDataUI(box, ctx) {
    var list = h('ul', 'byog-os-dash'), shown = '';
    function paint() { // drawn again only when the programs change: Settings may be on its way to one of these buttons
      var now = OS.registry.list().filter(function (d) { return OS.library.hasData(d.id); }).map(function (d) { return d.id + d.title; }).join('|');
      if (now === shown) return;
      shown = now;
      var at = list.contains(document.activeElement) && document.activeElement.id;
      list.textContent = '';
      OS.registry.list().filter(function (d) { return OS.library.hasData(d.id); }).forEach(function (d) {
        var li = h('li'), text = h('div'), app = OS.webapps && OS.webapps.has(d.id), b = btn('Clear', function () {
          OS.appKit.dialog(ctx.app, { title: 'Clear the data of ' + d.title + '?', text: 'This removes its settings, its permissions and ' + (app ? 'everything it saved inside itself' : 'what it remembers') + ' on this device. Files in your folders stay.', choices: [{ id: 'yes', label: 'Clear', danger: true }, { id: 'no', label: 'Cancel', primary: true }] }).then(function (x) {
            if (x !== 'yes') return;
            return OS.library.reset(d.id).then(function () { repaint(); window.__byogOSDesk.notify('Data cleared', d.title + ' starts fresh.'); });
          }).catch(ctx.fail);
        });
        b.id = 'byog-os-set-data-' + d.id; b.setAttribute('aria-label', 'Clear the data of ' + d.title);
        text.appendChild(h('strong', '', d.title)); text.appendChild(h('span', '', app ? 'Settings, permissions and what it saved inside itself.' : 'Settings, permissions and what it remembers.'));
        li.appendChild(text); li.appendChild(b); list.appendChild(li);
      });
      if (at && document.getElementById(at)) document.getElementById(at).focus({ preventScroll: true });
    }
    box.appendChild(list);
    refresher(ctx, 'data', paint);
    OS.events.on('registry:change', function () { if (box.offsetHeight) paint(); });
  }

  OS.privacy = Object.freeze({ records: records, lists: lists, dashboardUI: dashboardUI, activityUI: activityUI, programDataUI: programDataUI });
})();
