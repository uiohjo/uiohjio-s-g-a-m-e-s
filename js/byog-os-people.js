/*
 * Uiohjo OS — People (Milestone 10.5): friends, who is online, and files sent to a friend. Watching together is js/byog-os-watch.js.
 *
 * window.BYOG_OS_KERNEL.people (OS.people):
 *   why()               '' when People can be used, else the reason in words
 *   call(path, body)    POST /people/<path>; resolves with the answer, rejects with an Error that can be shown
 *   friends()           [{ name, state: online | away | offline, doing }]
 *   invites()           [{ id, title, video, host }]
 *   sendable(nodes)     menu entries for these files
 *   check()             ask the server now
 *
 * The desktop checks in with the account server while someone is signed in: every 15 seconds with friends or this window open, else once a minute.
 * It says that the desktop is open and whether it is in use; the name of the game only with 'people.doing'. Only accepted friends see it.
 * Names, file names and titles come from other people: they are set as text, and a file goes through OS.security.vet() before it is kept.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.people || !OS.registry || !OS.notify || !OS.tasks) return;
  var P = OS.prefs, ME = 'people', SEEN = 'byog-os-people', MAX = 64 * 1024 * 1024, STATES = { online: 'Online', away: 'Away', offline: 'Offline' };
  P.define('people.hidden', { type: 'boolean', scope: 'accountSynced', default: false });
  P.define('people.doing', { type: 'boolean', scope: 'accountSynced', default: false });
  P.define('people.tell', { type: 'boolean', scope: 'accountSynced', default: true });
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-tool', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function acc() { return window.BYOGAccounts; }
  function user() { var a = acc(), u = a && a.user && a.user(); return u && u.username || ''; }
  function FS() { return window.__byogOSFS; }
  function base(p) { return p.slice(p.lastIndexOf('/') + 1); }
  function list(v) { return Array.isArray(v) ? v : []; }
  function why() {
    if (!acc()) return 'Accounts aren\u2019t available right now.';
    if (!user()) return 'Sign in to your account to use People.';
    if (acc().features().indexOf('people') === -1) return 'The account server doesn\u2019t offer this yet.';
    return OS.security.checkPermission(ME, 'web') ? '' : 'People may not use the internet. You can allow it in Storefront.';
  }

  // ===================== Talking to the server =====================
  function call(path, body, ms) {
    var no = why(); if (no) return Promise.reject(new Error(no));
    return acc().request('/people/' + path, 'POST', body || {}, ms).then(function (r) {
      if (!r.ok) { var e = new Error(r.data.error || 'That did not work. Try again.'); e.status = r.status; throw e; } return r.data;
    }, function () { throw new Error(navigator.onLine === false ? 'You are offline.' : 'The account server can\u2019t be reached. Try again later.'); });
  }
  var NONE = { friends: [], asked: [], asking: [], blocked: [], inbox: [], outbox: [], invites: [] };
  var data = NONE, whose = '', bad = '', last = 0, busy = null, again = false, before = null, used = Date.now(), views = [];
  ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'].forEach(function (t) { document.addEventListener(t, function () { used = Date.now(); }, { capture: true, passive: true }); });
  function inUse() { return !document.hidden && (Date.now() - used < 3e5 || !!(document.activeElement && document.activeElement.tagName === 'IFRAME' && document.hasFocus())); }
  function game() { var f = document.getElementById('game-iframe'), n = document.getElementById('game-file-name'); return P.get('people.doing') && f && !f.hidden && n ? n.textContent.trim().replace(/\.html?$/i, '') : ''; }
  function ready() { return document.body.classList.contains('byog-os-desk') && OS.tasks.on(ME) && !why(); }
  function check() {
    if (busy) { again = true; return busy; }
    if (!ready()) { settle(); return Promise.resolve(); }
    var who = user(); last = Date.now();
    busy = call('sync', { active: inUse(), hidden: P.get('people.hidden'), doing: game() }).then(function (d) {
      if (user() !== who) return;
      var fresh = {}; Object.keys(NONE).forEach(function (k) { fresh[k] = list(d[k]); });
      if (whose !== who) before = null; whose = who; bad = ''; data = fresh; news(who);
    }, function (e) { bad = e.message; }).then(function () { busy = null; paint(); OS.events.emit('people:change', {}); if (again) { again = false; return check(); } });
    return busy;
  }
  function settle() { if (whose && whose !== user()) { whose = ''; data = NONE; before = null; } bad = ''; paint(); }
  setInterval(function () { // the clock of all this; a hidden tab says "away" once a minute
    if (!ready()) return;
    var wait = document.hidden ? 60 : data.friends.length || showing() ? 15 : 60;
    if (Date.now() - last >= wait * 1000 - 500) check();
  }, 5000);
  document.addEventListener('visibilitychange', function () { if (!document.hidden) { used = Date.now(); if (ready() && Date.now() - last > 5000) check(); } });
  window.addEventListener('byog:account', function () { settle(); check(); });
  ['people.hidden', 'people.doing'].forEach(function (k) { P.watch(k, function () { setTimeout(check, 0); }); });
  OS.events.on('grants:change', function (e) { if (e && e.appId === ME) check(); });
  OS.tasks.add({ id: ME, title: 'Friends and incoming files', note: function () { return 'Checks in with your account server while the desktop is open and you are signed in.'; } });

  // ===================== What is new =====================
  // `seen` holds what was told already, so a reload does not tell it again.
  function news(who) {
    var old = {}, now = {};
    try { var s = JSON.parse(localStorage.getItem(SEEN) || '{}'); if (s.who === who) list(s.keys).forEach(function (k) { old[k] = true; }); } catch (e) {}
    function tell(key, o) { now[key] = true; if (!old[key]) OS.notify.push(Object.assign({ appId: ME, actions: [{ label: 'Open People', open: ME }] }, o)); }
    data.asked.forEach(function (n) { tell('a:' + n, { title: n + ' wants to be friends', body: 'Accept or decline in People.' }); });
    data.inbox.forEach(function (f) { tell('f:' + f.id, { title: f.who + ' sent you a file', body: f.name + ', ' + size(f.size) }); });
    data.outbox.forEach(function (f) { if (f.state !== 'waiting') tell('o:' + f.id, { title: f.who + (f.state === 'taken' ? ' got your file' : ' declined your file'), body: f.name }); });
    data.invites.forEach(function (r) { tell('r:' + r.id, { title: r.host + ' wants to watch with you', body: r.title || 'A YouTube video', priority: 'high', actions: [{ label: 'Join', open: 'watch', args: { join: r.id } }] }); });
    try { localStorage.setItem(SEEN, JSON.stringify({ who: who, keys: Object.keys(now) })); } catch (e) {}
    var was = before; before = {};
    data.friends.forEach(function (f) {
      before[f.name] = f.state;
      if (was && was[f.name] === 'offline' && f.state !== 'offline' && P.get('people.tell')) OS.notify.push({ appId: ME, title: f.name + ' is online', body: f.doing ? 'Playing ' + f.doing : '' });
    });
  }
  function size(n) { return OS.appKit.fmtSize ? OS.appKit.fmtSize(n) : Math.ceil(n / 1024) + ' KB'; }

  // ===================== Sending =====================
  var jobs = []; // { name, who, text, over }
  function send(to, files) { // files: [{ name, blob }], one after the other
    return files.reduce(function (p, f) {
      return p.then(function () {
        var j = { name: f.name, who: to, text: 'Sending\u2026' }; jobs.unshift(j); paint();
        var go = !f.blob.size ? Promise.reject(new Error('It is empty.')) : f.blob.size > MAX ? Promise.reject(new Error('It is over the limit of 64 MB.')) :
          call('send', { to: to, name: f.name, size: f.blob.size }).then(function (r) { return call('upload?id=' + r.id, f.blob, 20 * 6e4); });
        return go.then(function () { jobs.splice(jobs.indexOf(j), 1); }, function (e) { j.over = true; j.text = 'Not sent. ' + e.message; });
      });
    }, Promise.resolve()).then(check);
  }
  function fromFiles(paths) {
    return paths.map(function (p) { return FS().get(p); }).filter(function (n) { return n && n.type === 'file' && OS.security.checkPermission(ME, 'files', { path: n.path }); }).map(function (n) { return { name: base(n.path), blob: new Blob([OS.archive.bytesOf(n)]) }; });
  }
  function sendable(nodes) {
    if (!nodes.length || why() || !data.friends.length || nodes.some(function (n) { return n.type !== 'file'; })) return [];
    return [{ label: 'Send to a friend\u2026', fn: function () { OS.registry.open(ME, { send: nodes.map(function (n) { return n.path; }) }); } }];
  }
  // Getting one: it stays on the server until it is kept here, so nothing is lost on the way.
  var getting = {};
  function accept(f) {
    if (getting[f.id]) return;
    getting[f.id] = 'Getting it\u2026'; paint();
    var F = FS(), name = f.name;
    Promise.resolve().then(function () {
      if (!OS.security.checkPermission(ME, 'files', { path: '/Downloads', write: true })) throw new Error('People may not save to Downloads. You can allow it in Storefront.');
      return call('take', { id: f.id }, 60000);
    }).then(function (d) {
      if (!d.blob || d.blob.size !== f.size) throw new Error('It did not arrive whole. Try again.');
      return OS.security.vet([new File([d.blob], name)]).then(function (ok) {
        if (!ok.length) return call('done', { id: f.id, kept: false });
        return d.blob.arrayBuffer().then(function (b) {
          var x = OS.archive.dataOf(name, new Uint8Array(b));
          return Promise.resolve(F.exists('/Downloads') || F.mkdir('/Downloads')).then(function () { return F.create(F.uniqueName('/Downloads', name), x.data, x.mime); });
        }).then(function (n) {
          OS.notify.push({ appId: ME, title: base(n.path) + ' is in Downloads', body: 'From ' + f.who, actions: [{ label: 'Show', open: 'files', args: { path: '/Downloads' } }] });
          return call('done', { id: f.id, kept: true });
        });
      });
    }).then(function () { delete getting[f.id]; return check(); }, function (e) { getting[f.id] = ''; f.oops = e.message; oops[f.id] = e.message; paint(); });
  }
  var oops = {};

  // ===================== The program =====================
  function showing() { return views.some(function (v) { return v.root.offsetParent; }); }
  function paint() { views = views.filter(function (v) { return v.root.isConnected; }); views.forEach(function (v) { v.paint(); }); }

  function build(app) {
    var root = h('div', 'byog-os-people'), form = h('form', 'byog-os-people-add'), inp = h('input', 'byog-os-input'), say = h('p', 'byog-os-set-note'), body = h('div'), sending = null, drawn = '';
    inp.placeholder = 'Add a friend by username'; inp.setAttribute('aria-label', 'Username of a friend'); inp.maxLength = 20; inp.autocomplete = 'off'; inp.autocapitalize = 'none'; inp.spellcheck = false;
    var add = h('button', 'byog-os-btn', 'Add'); add.type = 'submit'; say.setAttribute('role', 'status');
    form.appendChild(inp); form.appendChild(add); root.appendChild(form); root.appendChild(say); root.appendChild(body); app.body.appendChild(root);
    function tell(t) { say.textContent = t || ''; }
    function act(p, then) { tell(''); return p.then(function (r) { if (then) tell(then(r)); return check(); }).catch(function (e) { tell(e.message); }); }
    function friend(name, what, then) { return act(call('friend', { name: name, do: what }), then); }
    form.addEventListener('submit', function (e) {
      e.preventDefault(); var n = inp.value.trim(); if (!n) return;
      friend(n, 'add', function (r) { inp.value = ''; return r.friends ? 'You and ' + r.name + ' are friends now.' : 'Request sent to ' + r.name + '. You see each other once they accept.'; });
    });
    function head(t) { body.appendChild(h('h3', 'byog-os-people-h', t)); }
    function row(name, text, state, buttons) {
      var r = h('div', 'byog-os-people-row'), t = h('div', 'byog-os-people-tx'), b = h('div', 'byog-os-people-do');
      if (state !== null) { var a = h('span', 'byog-os-people-pic', name.charAt(0).toUpperCase()); a.setAttribute('aria-hidden', 'true'); if (state) a.setAttribute('data-state', state); r.appendChild(a); }
      t.appendChild(h('strong', '', name)); if (text) t.appendChild(h('span', '', text)); r.appendChild(t);
      buttons.forEach(function (x) { if (!x) return; var e = btn(x[0], x[2] ? 'byog-os-btn' : 'byog-os-tool', x[1]); e.setAttribute('aria-label', x[3] || x[0] + ': ' + name); b.appendChild(e); }); r.appendChild(b); body.appendChild(r);
    }
    function more(f) {
      OS.appKit.dialog(app, { title: f.name, text: 'Removing or blocking ends the friendship for both of you, and files still waiting between you are deleted. Someone you block can\u2019t ask again.', choices: [{ id: 'remove', label: 'Remove friend' }, { id: 'block', label: 'Block', danger: true }, { id: 'cancel', label: 'Cancel', primary: true }] })
        .then(function (x) { if (x === 'remove' || x === 'block') friend(f.name, x, function () { return f.name + (x === 'block' ? ' is blocked.' : ' was removed.'); }); });
    }
    function choose(name) {
      OS.appKit.dialog(app, { title: 'Send a file to ' + name, text: 'Up to 64 MB each. It waits on your account server until ' + name + ' accepts or declines, 7 days at most. Whoever runs the server could open it there; put private files in a vault first.', choices: [{ id: 'os', label: 'From Files', primary: true }, { id: 'dev', label: 'From this device' }, { id: 'cancel', label: 'Cancel' }] }).then(function (x) {
        if (x === 'os') OS.webapps.pickFile(app, name).then(function (n) { if (n) { var l = fromFiles([n.path]); if (l.length) send(name, l); else tell('People may not read files in that folder.'); } });
        else if (x === 'dev') { var i = h('input'); i.type = 'file'; i.multiple = true; i.addEventListener('change', function () { send(name, Array.prototype.slice.call(i.files, 0, 20).map(function (f) { return { name: f.name, blob: f }; })); }); i.click(); }
      });
    }
    function draw() {
      var no = why(); form.hidden = !!no; body.textContent = '';
      if (no) { body.appendChild(h('p', 'byog-os-set-note', no)); return; }
      if (!OS.tasks.on(ME)) { body.appendChild(h('p', 'byog-os-set-note', 'Checking for friends is paused. You can turn it on again in Settings, Background activity.')); return; }
      if (bad) { var p = h('p', 'byog-os-set-note', bad); p.setAttribute('role', 'alert'); body.appendChild(p); }
      if (whose !== user()) { if (!bad) body.appendChild(h('p', 'byog-os-set-note', 'Loading\u2026')); return; }
      if (sending) {
        var box = h('div', 'byog-os-people-send'); box.appendChild(h('strong', '', 'Send ' + (sending.length === 1 ? base(sending[0]) : sending.length + ' files') + ' to')); var b = h('div', 'byog-os-people-do');
        data.friends.forEach(function (f) { b.appendChild(btn(f.name, 'byog-os-btn', function () { var l = fromFiles(sending); sending = null; if (l.length) send(f.name, l); else tell('People may not read files in that folder.'); paint(); })); });
        b.appendChild(btn('Cancel', 'byog-os-tool', function () { sending = null; paint(); })); box.appendChild(b); body.appendChild(box);
      }
      if (data.asked.length) { head('Wants to be friends'); data.asked.forEach(function (n) { row(n, '', '', [['Accept', function () { friend(n, 'add'); }, true], ['Decline', function () { friend(n, 'remove'); }], ['Block', function () { friend(n, 'block'); }]]); }); }
      if (data.invites.length) { head('Watch together'); data.invites.forEach(function (r) { row(r.host, r.title || 'A YouTube video', '', [['Join', function () { OS.registry.open('watch', { join: r.id }); }, true]]); }); }
      if (data.inbox.length) {
        head('Files for you'); data.inbox.forEach(function (f) {
          row(f.name, getting[f.id] || oops[f.id] || 'From ' + f.who + ', ' + size(f.size), null, getting[f.id] ? [] : [['Accept', function () { delete oops[f.id]; accept(f); }, true], ['Decline', function () { act(call('done', { id: f.id, kept: false })); }]]);
        });
      }
      head('Friends');
      if (!data.friends.length) body.appendChild(h('p', 'byog-os-set-note', 'Nobody yet. Type a friend\u2019s username above. Nothing is shared until they accept.'));
      var rank = { online: 0, away: 1, offline: 2 };
      data.friends.slice().sort(function (a, b) { return rank[a.state] - rank[b.state]; }).forEach(function (f) {
        row(f.name, f.doing ? 'Playing ' + f.doing : STATES[f.state] || '', f.state, [['Send a file', function () { choose(f.name); }], ['Watch together', function () { OS.registry.open('watch', { ask: f.name }); }], ['More', function () { more(f); }]]);
      });
      data.asking.forEach(function (n) { row(n, 'Has not answered yet', '', [['Cancel request', function () { friend(n, 'remove'); }]]); });
      if (jobs.length || data.outbox.length) {
        head('Files you sent');
        jobs.forEach(function (j) { row(j.name, 'To ' + j.who + '. ' + j.text, null, j.over ? [['Clear', function () { jobs.splice(jobs.indexOf(j), 1); paint(); }]] : []); });
        data.outbox.forEach(function (f) { row(f.name, 'To ' + f.who + '. ' + ({ waiting: 'Waiting for an answer.', taken: 'Accepted.', declined: 'Declined.' }[f.state] || ''), null, [[f.state === 'waiting' ? 'Take back' : 'Clear', function () { act(call('done', { id: f.id })); }]]); });
      }
      if (data.blocked.length) { head('Blocked'); data.blocked.forEach(function (n) { row(n, '', '', [['Unblock', function () { friend(n, 'unblock'); }]]); }); }
      if (P.get('people.hidden')) body.appendChild(h('p', 'byog-os-set-note', 'You appear offline to everyone.'));
      body.appendChild(btn('People settings', 'byog-os-linkbtn', function () { OS.registry.open('settings', 'app:' + ME); }));
    }
    // Drawn again only when something changed, and the button that had focus keeps it.
    var v = { root: root, paint: function () {
      var now = JSON.stringify([why(), bad, whose, data, jobs, sending, getting, oops, P.get('people.hidden'), OS.tasks.on(ME)]); if (now === drawn) return; drawn = now;
      var a = document.activeElement, had = body.contains(a) && a.getAttribute('aria-label'); draw();
      if (had) { var same = Array.prototype.filter.call(body.querySelectorAll('button'), function (b) { return b.getAttribute('aria-label') === had; })[0]; if (same) same.focus({ preventScroll: true }); }
    } };
    views.push(v);
    app.onOpen = function () { drawn = ''; paint(); check(); };
    app.onArg = function (a) { if (a && Array.isArray(a.send)) { sending = a.send.filter(function (p) { return typeof p === 'string'; }).slice(0, 20); paint(); root.scrollTop = 0; } };
    v.paint();
  }
  OS.registry.register({ id: ME, title: 'People', icon: OS.icons.people, w: 620, h: 600, minW: 300, desktop: false, pinned: false, keywords: 'friends online send files share contacts', build: build,
    settings: [
      { key: 'people.hidden', label: 'Appear offline', keywords: 'invisible hide status friends' },
      { key: 'people.doing', label: 'Show friends which game I\u2019m playing', keywords: 'status share' },
      { key: 'people.tell', label: 'Tell me when a friend comes online', keywords: 'notification' }
    ] });
  OS.people = Object.freeze({ why: why, call: call, friends: function () { return data.friends.slice(); }, invites: function () { return data.invites.slice(); }, sendable: sendable, check: check });
  setTimeout(check, 1500);
})();
