/*
 * Uiohjo OS — Quick settings (Milestone 7, F4-F7).
 *
 * The tray button opens a panel with volume, brightness, quick switches, connection, battery and media controls.
 * A web page cannot touch the computer's own volume, screen or radios, so:
 *  - volume scales desktop sounds and audio played by desktop programs (not sandboxed games, not Spotify, which
 *    plays on another device);
 *  - brightness is a dimming layer over the page;
 *  - Bluetooth is the browser's own device picker, and it and the battery only show where the browser has them.
 * Volume and brightness are per device and never sync.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL;
  if (!OS || !OS.prefs) return;
  var P = OS.prefs, host = null, panel = null, button = null, root = document.documentElement;
  P.define('sound.volume', { type: 'number', scope: 'deviceLocal', default: 100, min: 0, max: 100 });
  P.define('sound.muted', { type: 'boolean', scope: 'deviceLocal', default: false });
  P.define('display.brightness', { type: 'number', scope: 'deviceLocal', default: 100, min: 40, max: 100 });

  var NIGHT_KEY = 'byog-w10-night';
  var G = {
    sound: '<path d="M3 9v6h4l5 4V5L7 9z"/><path d="M15 8.5a5 5 0 0 1 0 7M17.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    mute: '<path d="M3 9v6h4l5 4V5L7 9z"/><path d="M16 9.5l5 5m0-5l-5 5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.5v3m0 13v3M2.5 12h3m13 0h3M5.3 5.3l2.1 2.1m9.2 9.2l2.1 2.1m0-13.4l-2.1 2.1m-9.2 9.2l-2.1 2.1" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>',
    online: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M3.5 12h17M12 3.5c-5 5-5 12 0 17c5-5 5-12 0-17z" fill="none" stroke="currentColor" stroke-width="1.5"/>',
    offline: '<circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M6 18L18 6" stroke="currentColor" stroke-width="1.9"/>',
    note: '<path d="M9 4l11-2v13.5a3.2 3.2 0 1 1-2-3V7l-7 1.3v9.2a3.2 3.2 0 1 1-2-3z"/>',
    play: '<path d="M7 5l12 7-12 7z"/>',
    pause: '<path d="M7 5h4v14H7zm6 0h4v14h-4z"/>',
    prev: '<path d="M5 5h2.5v14H5zm14 0v14L8.5 12z"/>',
    next: '<path d="M16.5 5H19v14h-2.5zM5 5l10.5 7L5 19z"/>',
    back: '<path d="M12 5v14L3 12zm9 0v14l-9-7z"/>',
    forward: '<path d="M3 5l9 7-9 7zm9 0l9 7-9 7z"/>'
  };
  function batteryGlyph() {
    var w = Math.max(1, Math.round(battery.level * 14));
    return '<path d="M2 7h18v10H2zm18 3h2v4h-2z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M4 9h' + w + 'v6H4z"/>' +
      (battery.charging ? '<path d="M12.5 3.5l-5 9.5h4l-1 7.5 5.5-10h-4z" stroke="var(--os-panel)" stroke-width=".8"/>' : '');
  }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, label) { var b = h('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; }
  function svg(markup) { var s = h('span', 'byog-os-svg'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor">' + markup + '</svg>'; return s; }
  function setGlyph(el, markup) { if (el._g !== markup) { el._g = markup; el.textContent = ''; el.appendChild(svg(markup)); } }
  function isOpen() { return !!panel && !panel.hidden; }

  // ===================== F5: volume, brightness, night light, connection, Bluetooth =====================
  function gain() { return P.get('sound.muted', false) ? 0 : P.get('sound.volume', 100) / 100; }
  function setVolume(v) { P.set('sound.volume', Math.round(v)); P.set('sound.muted', false); }
  function applyVolume() { if (track) level(track); paint(); }
  function level(el) { try { el.muted = gain() === 0; el.volume = P.get('sound.volume', 100) / 100; } catch (e) {} }

  function applyBrightness() {
    var b = P.get('display.brightness', 100);
    root.classList.toggle('byog-os-dim', b < 100);
    root.style.setProperty('--os-dim', String((100 - b) / 100));
    paint();
  }
  function night() { return root.classList.contains('byog-w10-night'); }
  function setNight(on) {
    root.classList.toggle('byog-w10-night', !!on);
    try { if (on) localStorage.setItem(NIGHT_KEY, '1'); else localStorage.removeItem(NIGHT_KEY); } catch (e) {}
    paint();
  }

  var bt = { dev: null, text: '', busy: false };
  function hasBluetooth() { return !!(navigator.bluetooth && navigator.bluetooth.requestDevice); }
  function bluetooth() {
    if (bt.busy) return;
    if (bt.dev) { var d = bt.dev; bt.dev = null; bt.text = ''; try { d.gatt.disconnect(); } catch (e) {} paint(); return; }
    bt.busy = true; bt.text = 'Choosing\u2026'; paint();
    var picked;
    navigator.bluetooth.requestDevice({ acceptAllDevices: true }).then(function (d) {
      picked = d; bt.text = 'Connecting\u2026'; paint();
      d.addEventListener('gattserverdisconnected', function () { if (bt.dev === d) { bt.dev = null; bt.text = ''; paint(); } });
      return d.gatt.connect();
    }).then(function () { bt.dev = picked; bt.text = picked.name || 'Unnamed device'; }, function (e) {
      // Closing the picker is a choice, not a failure.
      bt.text = picked ? 'Couldn\u2019t connect' : (e && e.name === 'NotFoundError' && !/adapter|unavailable/i.test(e.message || '') ? '' : 'Not available');
    }).then(function () { bt.busy = false; paint(); });
  }

  // ===================== F6: battery =====================
  var battery = null;
  function span(sec) {
    if (!isFinite(sec) || sec <= 0) return '';
    var m = Math.max(1, Math.round(sec / 60)), hr = Math.floor(m / 60);
    return (hr ? hr + ' h ' : '') + (m % 60 || !hr ? m % 60 + ' min' : '').trim();
  }
  function batteryText() {
    var pc = Math.round(battery.level * 100) + '%';
    var t = battery.charging ? span(battery.chargingTime) : span(battery.dischargingTime);
    if (!battery.charging) return pc + (t ? ', about ' + t.trim() + ' left' : ', on battery');
    return pc + (battery.level >= 1 ? ', plugged in' : ', charging' + (t ? ', full in ' + t.trim() : ''));
  }
  if (navigator.getBattery) {
    try {
      navigator.getBattery().then(function (b) {
        battery = b;
        ['levelchange', 'chargingchange', 'chargingtimechange', 'dischargingtimechange'].forEach(function (t) { b.addEventListener(t, paint); });
        paint();
      }).catch(function () {});
    } catch (e) {}
  }

  // ===================== F7: media =====================
  // Any <audio> or <video> a desktop program plays becomes the current track. Spotify reports what it plays on the
  // visitor's own device through byog:spotify (js/script.js).
  var track = null, ms = navigator.mediaSession, trackName = '', mediaNote = '';
  function spotify() { return window.BYOG_SPOTIFY && window.BYOG_SPOTIFY.now; }
  function act(name, fn) { try { ms.setActionHandler(name, fn); } catch (e) {} } // not every browser knows every action
  function seek(by) { if (track) track.currentTime = Math.max(0, Math.min(track.duration || 0, track.currentTime + by)); }
  function playTrack() { if (track) { var p = track.play(); if (p && p.catch) p.catch(function () {}); } }
  function pauseTrack() { if (track) track.pause(); }
  function dropTrack() {
    if (!track) return;
    track.removeEventListener('pause', onTrack); track.removeEventListener('ended', onTrack);
    track = null;
    if (ms) {
      ms.metadata = null; ms.playbackState = 'none';
      ['play', 'pause', 'seekbackward', 'seekforward', 'seekto'].forEach(function (a) { act(a, null); });
    }
  }
  function onTrack() {
    if (track && !track.isConnected) dropTrack(); // its window or preview was closed
    else if (track && ms) ms.playbackState = track.paused ? 'paused' : 'playing';
    paint();
  }
  document.addEventListener('play', function (e) {
    var el = e.target;
    if (!(el instanceof HTMLMediaElement) || !document.body.classList.contains('byog-os-desk')) return;
    if (el !== track) {
      dropTrack();
      track = el;
      trackName = el.getAttribute('data-title') || 'Audio';
      el.addEventListener('pause', onTrack); el.addEventListener('ended', onTrack);
      level(el);
      if (ms) {
        if (window.MediaMetadata) ms.metadata = new MediaMetadata({ title: trackName, artist: 'Uiohjo OS' });
        act('play', playTrack); act('pause', pauseTrack);
        act('seekbackward', function (d) { seek(-(d.seekOffset || 10)); });
        act('seekforward', function (d) { seek(d.seekOffset || 10); });
        act('seekto', function (d) { if (track && d.seekTime != null) track.currentTime = d.seekTime; });
      }
    }
    onTrack();
  }, true);
  window.addEventListener('byog:spotify', function () { mediaNote = ''; paint(); });
  function sendSpotify(cmd) {
    var api = window.BYOG_SPOTIFY, fail = function () { mediaNote = 'Spotify didn\u2019t respond. Start playing on one of your devices first.'; paint(); };
    mediaNote = '';
    api[cmd]().then(function (ok) { if (!ok) fail(); }, fail);
  }

  // ===================== F4: the panel =====================
  var ui = {};
  function slider(id, label, key, glyph, onInput) {
    var row = h('div', 'byog-os-quick-row'), ic = btn('byog-os-quick-ic'), r = h('input'), out = h('span', 'byog-os-quick-val');
    r.type = 'range'; r.id = id; r.setAttribute('aria-label', label); r.step = 1;
    r.min = key === 'display.brightness' ? 40 : 0; r.max = 100;
    r.addEventListener('input', function () { onInput(+r.value); });
    row.appendChild(ic); row.appendChild(r); row.appendChild(out);
    return { row: row, icon: ic, range: r, out: out, glyph: glyph };
  }
  // One volume row for the panel and one for Settings.
  var volumeRows = [];
  function volumeRow(id) {
    var v = slider(id, 'Volume', 'sound.volume', null, setVolume);
    v.icon.addEventListener('click', function () { P.set('sound.muted', !P.get('sound.muted', false)); });
    v.range.addEventListener('change', function () { if (host) host.sfx('select'); });
    volumeRows.push(v);
    paint();
    return v.row;
  }
  var TILES = [
    { id: 'dark', t: 'Dark mode', on: function () { return !window.BYOG_THEME.isLight(); }, sub: function () { return OS.themes && OS.themes.mode() === 'auto' ? 'Automatic' : ''; }, fn: function () { window.BYOG_THEME.set(!window.BYOG_THEME.isLight()); } },
    { id: 'night', t: 'Night light', on: night, fn: function () { setNight(!night()); } },
    { id: 'dnd', t: 'Do not disturb', on: function () { return !!P.get('dnd', false); }, fn: function () { P.set('dnd', !P.get('dnd', false)); } },
    { id: 'sound', t: 'Sound effects', on: function () { return host.sfxOn(); }, fn: function () { host.setSfx(!host.sfxOn()); } },
    { id: 'bluetooth', t: 'Bluetooth', has: hasBluetooth, on: function () { return !!bt.dev; }, sub: function () { return bt.text || 'Choose a device'; }, fn: bluetooth }
  ];
  function line(cls) {
    var r = h('div', 'byog-os-quick-line ' + cls), ic = h('span', 'byog-os-quick-lineic'), tx = h('span');
    r.appendChild(ic); r.appendChild(tx);
    return { row: r, icon: ic, text: tx };
  }

  function build() {
    panel = host.add(h('div', 'byog-os-flyout byog-os-quick'));
    panel.id = 'byog-os-quick'; panel.hidden = true; panel.tabIndex = -1;
    panel.setAttribute('role', 'dialog'); panel.setAttribute('aria-label', 'Quick settings');
    var head = h('div', 'byog-os-flyout-head');
    head.appendChild(h('strong', '', 'Quick settings'));
    var all = btn('byog-os-linkbtn', 'All settings');
    all.addEventListener('click', function () { hide(); OS.registry.open('settings'); });
    head.appendChild(all); panel.appendChild(head);

    var m = ui.media = h('div', 'byog-os-quick-media');
    m.setAttribute('role', 'group'); m.setAttribute('aria-label', 'Media');
    ui.art = h('span', 'byog-os-quick-art'); m.appendChild(ui.art);
    var tx = h('div', 'byog-os-quick-mtext');
    ui.title = h('strong'); ui.by = h('span'); tx.appendChild(ui.title); tx.appendChild(ui.by); m.appendChild(tx);
    var c = h('div', 'byog-os-quick-mbtns');
    ui.prev = btn('byog-os-quick-ic'); ui.play = btn('byog-os-quick-ic'); ui.next = btn('byog-os-quick-ic');
    ui.play.id = 'byog-os-quick-play';
    ui.prev.addEventListener('click', function () { if (source() === 'track') seek(-10); else sendSpotify('previous'); });
    ui.next.addEventListener('click', function () { if (source() === 'track') seek(10); else sendSpotify('next'); });
    ui.play.addEventListener('click', function () { if (source() === 'track') { if (track.paused) playTrack(); else pauseTrack(); } else sendSpotify('toggle'); });
    [ui.prev, ui.play, ui.next].forEach(function (b) { c.appendChild(b); });
    m.appendChild(c); panel.appendChild(m);
    ui.note = h('p', 'byog-os-quick-note'); ui.note.setAttribute('role', 'status'); panel.appendChild(ui.note);

    panel.appendChild(volumeRow('byog-os-quick-volume'));
    ui.bright = slider('byog-os-quick-brightness', 'Brightness', 'display.brightness', null, function (v) { P.set('display.brightness', v); });
    ui.bright.icon.setAttribute('aria-label', 'Full brightness');
    ui.bright.icon.addEventListener('click', function () { P.set('display.brightness', 100); });
    panel.appendChild(ui.bright.row);

    var grid = h('div', 'byog-os-quick-tiles');
    TILES.forEach(function (t) {
      if (t.has && !t.has()) return;
      var b = t.el = btn('byog-w10-qa-tile'); b.setAttribute('data-qa', t.id);
      b.appendChild(h('span', 'byog-w10-qa-ic'));
      var x = h('span', 'byog-w10-qa-tx', t.t); t.subEl = h('small'); x.appendChild(t.subEl); b.appendChild(x);
      b.addEventListener('click', function () { t.fn(); paint(); });
      grid.appendChild(b);
    });
    panel.appendChild(grid);
    ui.net = line('is-net'); panel.appendChild(ui.net.row);
    ui.bat = line('is-battery'); panel.appendChild(ui.bat.row);
    host.flyouts.push({ el: panel, btn: button, hide: hide });
  }
  function source() {
    if (track && !track.isConnected) dropTrack();
    var s = spotify();
    return track && (!track.paused || !s || !s.playing) ? 'track' : s ? 'spotify' : '';
  }

  function paint() {
    var vol = P.get('sound.volume', 100), silent = gain() === 0;
    volumeRows.forEach(function (v) {
      if (document.activeElement !== v.range || +v.range.value !== vol) v.range.value = vol;
      v.out.textContent = silent ? 'Muted' : vol + '%';
      setGlyph(v.icon, silent ? G.mute : G.sound);
      v.icon.setAttribute('aria-label', 'Mute'); v.icon.setAttribute('aria-pressed', String(P.get('sound.muted', false)));
    });
    if (!panel) return;
    var online = navigator.onLine !== false;
    setGlyph(ui.trayNet, online ? G.online : G.offline);
    ui.trayNet.classList.toggle('is-off', !online);
    setGlyph(ui.traySound, silent ? G.mute : G.sound);
    ui.trayBat.hidden = !battery;
    if (battery) setGlyph(ui.trayBat, batteryGlyph());
    button.setAttribute('aria-label', 'Quick settings: ' + (silent ? 'muted' : 'volume ' + vol + '%') + ', ' + (online ? 'online' : 'offline') + (battery ? ', battery ' + batteryText() : ''));
    if (!isOpen()) return;

    var b = P.get('display.brightness', 100);
    ui.bright.range.value = b; ui.bright.out.textContent = b + '%'; setGlyph(ui.bright.icon, G.sun);
    TILES.forEach(function (t) {
      if (!t.el) return;
      var on = t.on();
      t.el.setAttribute('aria-pressed', String(on));
      t.subEl.textContent = t.sub && t.sub() || (on ? 'On' : 'Off');
    });
    setGlyph(ui.net.icon, online ? G.online : G.offline);
    ui.net.text.textContent = online ? 'Connected to a network' : 'Offline. Games and files on this device still work.';
    ui.bat.row.hidden = !battery;
    if (battery) { setGlyph(ui.bat.icon, batteryGlyph()); ui.bat.text.textContent = 'Battery ' + batteryText(); }

    var src = source(), s = spotify();
    ui.media.hidden = !src;
    ui.note.textContent = src === 'spotify' ? mediaNote || 'From Spotify. Change its volume on the device that plays it.' : '';
    ui.note.hidden = !ui.note.textContent;
    if (!src) return;
    var local = src === 'track', playing = local ? !track.paused : s.playing;
    ui.title.textContent = local ? trackName : s.title;
    ui.by.textContent = local ? 'On this device' : s.artists;
    var art = !local && s.art || '';
    if (ui.art._u !== art) { ui.art._u = art; ui.art._g = null; ui.art.textContent = ''; if (art) { var i = h('img'); i.alt = ''; i.src = art; ui.art.appendChild(i); } }
    if (!art) setGlyph(ui.art, G.note);
    setGlyph(ui.play, playing ? G.pause : G.play); ui.play.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    setGlyph(ui.prev, local ? G.back : G.prev); ui.prev.setAttribute('aria-label', local ? 'Back 10 seconds' : 'Previous track');
    setGlyph(ui.next, local ? G.forward : G.next); ui.next.setAttribute('aria-label', local ? 'Forward 10 seconds' : 'Next track');
  }

  function show() {
    if (!panel || isOpen()) return;
    host.hideFlyouts(panel);
    panel.hidden = false;
    button.classList.add('is-active'); button.setAttribute('aria-expanded', 'true');
    paint();
    host.sfx('menu');
    host.placeFlyout(panel, button);
    panel.querySelector('.byog-os-linkbtn').focus({ preventScroll: true });
  }
  function hide() {
    if (!isOpen()) return;
    panel.hidden = true;
    button.classList.remove('is-active'); button.setAttribute('aria-expanded', 'false');
  }

  // Called once by byog-os.js when the desktop is built.
  function mount(api) {
    if (host) return;
    host = api; button = api.button;
    button.setAttribute('aria-expanded', 'false');
    ui.trayNet = h('span', 'byog-os-quick-net'); ui.traySound = h('span'); ui.trayBat = h('span');
    [ui.trayNet, ui.traySound, ui.trayBat].forEach(function (e) { button.appendChild(e); });
    build();
    button.addEventListener('click', function () { if (isOpen()) hide(); else show(); });
    ['sound.volume', 'sound.muted'].forEach(function (k) { P.watch(k, applyVolume); });
    P.watch('display.brightness', applyBrightness);
    ['dnd', 'theme.auto'].forEach(function (k) { P.watch(k, paint); });
    OS.events.on('sound:effects', paint);
    ['online', 'offline', 'byog:theme'].forEach(function (t) { window.addEventListener(t, paint); });
    if (OS.keys) OS.keys.registerCommand({ id: 'os.quickSettings', title: 'Open Quick Settings', category: 'Navigation', defaultChord: 'Alt+Shift+A', scope: 'global', run: function () { if (isOpen()) hide(); else show(); } });
    applyBrightness();
  }

  OS.quick = Object.freeze({ mount: mount, show: show, hide: hide, isOpen: isOpen, gain: gain, volumeRow: volumeRow, night: night, setNight: setNight });
})();
