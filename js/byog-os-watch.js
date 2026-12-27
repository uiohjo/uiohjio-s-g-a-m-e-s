/*
 * Uiohjo OS — Watch together (Milestone 10.5): a YouTube video that plays in step for several friends.
 *
 * The account server keeps the room: which video, playing or paused, and where it was at which moment (/people/room). Each desktop asks every
 * 2.5 seconds and moves its own player there. What a person does in the player is told to the room, and everyone follows.
 * The player is YouTube's own embed. It is steered with the messages its official script uses, so no code from YouTube runs on this page;
 * only messages from that frame and address count, and only two numbers are read from them.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (!OS.people || !OS.online) return;
  var ME = 'watch', YT = 'https://www.youtube-nocookie.com', EVERY = 2500;
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-tool', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function why() { return location.protocol === 'file:' ? 'Watching together only works on the website, not in the downloaded copy of Uiohjo OS.' : OS.people.why() || (OS.security.checkPermission(ME, 'web') ? '' : 'Watch together may not use the internet. You can allow it in Storefront.'); }

  // ===================== One player =====================
  // did({ playing, position }) is called for what the person does, never for what follow() did.
  function player(stage, video, from, did) {
    var f = OS.online.frame(YT + '/embed/' + video + '?enablejsapi=1&playsinline=1&rel=0&start=' + Math.max(0, Math.floor(from)) + '&origin=' + encodeURIComponent(location.origin), 'YouTube video');
    var ready = false, state = -1, time = from, at = 0, held = 0, begun = false, hush = 0, fixed = 0, wait = 4000, think = 0, want = null, over = false, hello;
    function post(o) { if (f.contentWindow) f.contentWindow.postMessage(JSON.stringify(Object.assign({ id: 'uiohjo', channel: 'widget' }, o)), YT); }
    function cmd(name, args) { hush = Date.now() + 1500; post({ event: 'command', func: name, args: args || [] }); }
    function here() { return time + (state === 1 ? (Date.now() - at) / 1000 : 0); }
    function heard(e) {
      if (e.source !== f.contentWindow || e.origin !== YT || typeof e.data !== 'string') return;
      var d; try { d = JSON.parse(e.data); } catch (x) { return; }
      if (!d || !/^(initialDelivery|infoDelivery|onReady)$/.test(d.event)) return;
      if (!ready) { ready = true; clearInterval(hello); }
      var i = d.info || {}, was = state, t = Number.isFinite(i.currentTime) ? i.currentTime : null;
      if (t !== null) {
        var jump = t - here(), quiet = Date.now() < hush && !!want && Math.abs(t - target()) < 3; // what follow() asked for lands on the target
        if (state === 1 && t > time) begun = true;
        time = t; at = Date.now();
        // A jump is a person moving the slider. Loading only falls behind, step by step.
        if (begun && !quiet && !document.hidden && (jump > 2.5 || jump < -2.5) && (state === 1 || state === 2 || state === 3)) decide(true);
      }
      if (Number.isInteger(i.playerState)) { state = i.playerState; if (state !== was) { if (was === 1 && t === null) { time += (Date.now() - at) / 1000; } at = Date.now(); if (Date.now() >= hush || (begun && want && (state === 1 || state === 2) && (state === 1) !== want.playing)) decide(false); } }
      follow();
    }
    function decide(moved) { // after a short while, because moving the slider also pauses and plays
      clearTimeout(think); held = Date.now() + 700; // until then follow() leaves the player to the person
      think = setTimeout(function () {
        held = 0; if (over || !want || document.hidden || (state !== 1 && state !== 2)) return;
        // Pausing counts only once it really played here: a browser that blocks autoplay must not pause everyone.
        if (moved || (state === 1) !== want.playing) { if (state === 2 && !begun) return; did({ playing: state === 1, position: here() }); }
      }, 500);
    }
    function target() { return want.position + (want.playing ? (Date.now() - want.seen) / 1000 : 0); }
    function follow(r) {
      if (r) want = r; if (!ready || !want || over || Date.now() < hush || Date.now() < held) return;
      var gap = target() - here();
      if (want.playing && state !== 1 && state !== 3) { if (state === 0 && gap < 2) return; if (Date.now() - fixed > 3000) { fixed = Date.now(); if (Math.abs(gap) > 1.5) cmd('seekTo', [Math.max(0, target()), true]); cmd('playVideo'); } return; }
      if (!want.playing && (state === 1 || state === 3)) { cmd('pauseVideo'); return; }
      if (Math.abs(gap) < 1.5) { wait = 4000; return; }
      if (state === 3 || (!want.playing && state !== 2) || Date.now() - fixed < wait) return;
      fixed = Date.now(); wait = Math.min(wait * 2, 30000); cmd('seekTo', [Math.max(0, target()), true]); // an ad can hold it back, so not again and again
    }
    window.addEventListener('message', heard); stage.appendChild(f);
    hello = setInterval(function () { post({ event: 'listening' }); }, 300);
    return { follow: follow, stuck: function () { return !!want && want.playing && !begun && state !== 1; }, here: here, end: function () { over = true; clearInterval(hello); clearTimeout(think); window.removeEventListener('message', heard); f.remove(); } };
  }

  // ===================== The program =====================
  function build(app) {
    var root = h('div', 'byog-os-watch'), form = h('form', 'byog-os-online-bar'), inp = h('input', 'byog-os-input'), stage = h('div', 'byog-os-watch-stage'), bar = h('div', 'byog-os-watch-bar'), who = h('span', 'byog-os-watch-who'), say = h('p', 'byog-os-watch-say');
    inp.type = 'text'; inp.placeholder = 'Paste a YouTube link'; inp.setAttribute('aria-label', 'YouTube link'); inp.autocomplete = 'off'; inp.spellcheck = false;
    var go = h('button', 'byog-os-btn', 'Watch'); go.type = 'submit'; form.appendChild(inp); form.appendChild(go); say.setAttribute('role', 'status'); who.setAttribute('role', 'status');
    [form, stage, bar, say].forEach(function (e) { root.appendChild(e); }); app.body.appendChild(root);
    var room = null, pl = null, shown = '', timer = 0, telling = false, turn = 0, edits = 0, ask = '', asked = '';
    var invite = btn('Invite friends', 'byog-os-btn', pick), leave = btn('Leave', 'byog-os-tool', function () { stop(room && room.mine ? 'You ended it.' : 'You left.'); });
    bar.appendChild(who); bar.appendChild(invite); bar.appendChild(leave);
    function tell(t) { say.textContent = t || ''; say.hidden = !t; }
    function req(o) { return OS.people.call('room', o); }
    function start() { // nothing is playing
      var no = why(); stage.textContent = ''; bar.hidden = true; form.hidden = !!no; go.textContent = 'Watch';
      if (no) { stage.appendChild(h('p', 'byog-os-set-note', no)); return; }
      stage.appendChild(h('p', 'byog-os-set-note', ask ? 'Paste the link of a YouTube video, and ' + ask + ' gets an invitation.' : 'Paste the link of a YouTube video, then invite friends. Playing, pausing and skipping happen for everyone at the same time.'));
      OS.people.invites().forEach(function (r) { var d = h('div', 'byog-os-people-row'), t = h('div', 'byog-os-people-tx'); t.appendChild(h('strong', '', r.title || 'A YouTube video')); t.appendChild(h('span', '', r.host + ' wants to watch with you')); d.appendChild(t); d.appendChild(btn('Join', 'byog-os-btn', function () { join(r.id); })); stage.appendChild(d); });
    }
    function adopt(r, sent) {
      var fresh = !room || room.id !== r.id; r.seen = (sent + Date.now()) / 2; r.position += r.playing ? Math.max(0, r.now - r.at) / 1000 : 0; room = r;
      if (fresh || shown !== r.video) { if (pl) pl.end(); stage.textContent = ''; shown = r.video; pl = player(stage, r.video, r.position, changed); }
      form.hidden = false; go.textContent = 'Change'; bar.hidden = false; invite.hidden = !r.mine; leave.textContent = r.mine ? 'End' : 'Leave';
      who.textContent = r.people.length < 2 ? 'Only you so far' : r.people.join(', ');
      pl.follow(r); if (pl.stuck() && Date.now() - began > 6000) tell('If the video doesn\u2019t start by itself, press play on it.'); else if (r.rev === 1 && r.mine) tell(asked ? asked + ' was asked. Press play when everyone is here.' : 'Press play when everyone is here.'); else tell('');
    }
    var began = 0;
    function run(o) { // one question at a time; an answer from before leaving, or from before a change made here, is dropped
      if (o.do === 'set') edits++;
      var mine = turn, sent = Date.now(), was = edits;
      return req(o).then(function (d) { if (mine === turn && was === edits && d.room) adopt(d.room, sent); return d; });
    }
    function next() {
      clearTimeout(timer); timer = setTimeout(function () {
        if (!room) return; if (telling) { next(); return; }
        var id = room.id, mine = turn; run({ do: 'sync', id: id }).then(next, function (e) { if (mine !== turn) return; if (e.status === 404 || e.status === 401) stop(e.message, true); else { tell(e.message); next(); } });
      }, EVERY);
    }
    function enter(o) { turn++; asked = ''; clearTimeout(timer); began = Date.now(); tell(''); return run(o).then(function (d) { next(); return d; }).catch(function (e) { room = null; start(); tell(e.message); }); }
    function join(id) { if (room && room.id === id) return; if (room) stop(''); enter({ do: 'join', id: id }); }
    function changed(c) {
      if (!room || telling) return; var mine = turn; telling = true;
      room.playing = c.playing; room.position = c.position; room.seen = Date.now(); pl.follow(room);
      run({ do: 'set', id: room.id, rev: room.rev, playing: c.playing, position: c.position }).catch(function (e) { if (mine === turn) tell(e.message); }).then(function () { telling = false; });
    }
    function stop(text, gone) { var r = room; turn++; clearTimeout(timer); room = null; shown = ''; if (pl) { pl.end(); pl = null; } if (r && !gone) req({ do: 'leave', id: r.id }).catch(function () {}); start(); tell(text); }
    function pick() {
      var l = OS.people.friends(), here = room && room.people || [];
      l = l.filter(function (f) { return here.indexOf(f.name) === -1; }); if (!l.length) { tell('Add friends in People first.'); return; }
      var back = h('div', 'byog-os-watch-pick'); back.appendChild(h('strong', '', 'Invite')); // on = asked
      l.forEach(function (f) { back.appendChild(btn(f.name + (f.state === 'offline' ? ' (offline)' : ''), 'byog-os-btn byog-os-btn--ghost', function () { var b = this; bid([f.name]).then(function () { b.disabled = true; b.textContent = f.name + ' was asked'; }); })); });
      back.appendChild(btn('Done', 'byog-os-btn', function () { back.remove(); invite.focus(); })); var old = root.querySelector('.byog-os-watch-pick'); if (old) { old.remove(); return; } root.insertBefore(back, say); back.querySelector('button').focus();
    }
    function bid(names) { asked = names.join(', '); return run({ do: 'invite', id: room.id, names: names }).catch(function (e) { tell(e.message); }); }
    form.addEventListener('submit', function (e) {
      e.preventDefault(); var v = OS.online.parse.youtube(inp.value.trim());
      if (!v || !v.id) { tell('That isn\u2019t the link of a YouTube video. Copy one with Share on YouTube.'); return; }
      inp.value = ''; inp.blur();
      var mine = turn;
      fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + v.id), { credentials: 'omit' }).then(function (r) { return r.ok ? r.json() : {}; }).catch(function () { return {}; }).then(function (d) {
        if (mine !== turn) return; var t = typeof d.title === 'string' ? d.title.slice(0, 160) : '';
        if (room) { began = Date.now(); run({ do: 'set', id: room.id, rev: room.rev, video: v.id, title: t, playing: true, position: v.at }).catch(function (x) { tell(x.message); }); return; }
        var name = ask; ask = ''; enter({ do: 'start', video: v.id, title: t, position: v.at }).then(function (x) { if (x && name) bid([name]); });
      });
    });
    app.onOpen = function () { if (!room) start(); }; app.onClose = function () { ask = ''; if (room) stop(''); else tell(''); };
    app.onArg = function (a) {
      if (!a) return;
      if (typeof a.join === 'string') { join(a.join); return; }
      if (typeof a.ask === 'string') { if (room && room.mine) { bid([a.ask]).then(function () { tell(a.ask + ' was asked.'); }); return; } ask = a.ask; if (!room) start(); }
      if (typeof a.video === 'string') { inp.value = a.video; if (!why()) form.requestSubmit(); }
    };
    OS.events.on('people:change', function () { if (!room && app.open && root.isConnected) start(); });
    window.addEventListener('byog:account', function () { if (room && OS.people.why()) stop('', true); else if (!room) start(); });
    tell(''); start();
  }
  OS.registry.register({ id: ME, title: 'Watch together', icon: OS.icons.watch, w: 860, h: 620, minW: 300, desktop: false, pinned: false, keywords: 'youtube video party friends sync', build: build });
})();
