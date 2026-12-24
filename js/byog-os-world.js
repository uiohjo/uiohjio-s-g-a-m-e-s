/*
 * Uiohjo OS — what is going on outside: place, weather, sun and public holidays (Milestone 10.5), and the Weather program.
 *
 * window.BYOG_OS_KERNEL.world (OS.world):
 *   place() / setPlace(p) / findPlaces(text) / locate()     { name, lat, lon, cc }; kept on this device, rounded to about 1 km
 *   now()            { temp, text, icon } or null            day(key)   { hi, lo, text, icon, rain } or null, key 'YYYY-MM-DD'
 *   holidays(key)    names of that day's public holidays     lines()    short sentences for the lock screen
 *   brief()          one sentence for the desktop's card     widget(el) fills the weather widget
 *   at(p)            the weather of any other place, not kept     clock(ms)  a time of day at the chosen place
 *   refresh(force)   event: 'world:change'
 *
 * Nothing goes online before a person chooses a place, or allows answers in search and asks there about one (js/byog-os-answers.js). Every request asks the Weather program's 'web' permission.
 * Weather and place names: Open-Meteo (CC BY 4.0, free for non-commercial use, no key). Holidays: Nager.Date.
 * Both see the rounded place or the country, and the internet address, as any website does.
 * localStorage 'byog-os-sun' holds [on, [[sunrise, sunset], ...]] for js/byog-theme.js, which runs before everything else.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.world || !OS.registry || !OS.prefs) return;
  var P = OS.prefs, ME = 'weather', CACHE = 'byog-os-world', SUN = 'byog-os-sun', HALF = 30 * 6e4, KEEP = 6 * 36e5;
  P.define('world.place', { type: 'object', scope: 'deviceLocal', default: {} });
  P.define('world.units', { type: 'string', scope: 'accountSynced', default: '' }); // '' follows the region, 'c' or 'f'
  P.define('world.holidays', { type: 'boolean', scope: 'accountSynced', default: true });
  P.define('world.taskbar', { type: 'boolean', scope: 'accountSynced', default: true });
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-tool', text); b.type = 'button'; if (fn) b.addEventListener('click', fn); return b; }
  function sym(name) { var s = h('span', 'byog-os-sym'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg viewBox="0 0 24 24" fill="currentColor">' + OS.icons[name] + '</svg>'; return s; }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function keyOf(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function num(v) { return typeof v === 'number' && isFinite(v) ? v : null; }

  var data = {}; // { at, for, now, hours, days, zone, hol: { cc, years: { 2026: [[date, name]] } } }
  try { data = JSON.parse(localStorage.getItem(CACHE) || '{}') || {}; } catch (e) {}
  if (typeof data !== 'object') data = {};
  function keep() { try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch (e) {} }

  // ===================== Place =====================
  function place() { var p = P.get('world.place'); return p && num(p.lat) !== null && num(p.lon) !== null && typeof p.name === 'string' ? p : null; }
  function tag(p) { return p.lat + ',' + p.lon; }
  function setPlace(p) {
    if (!p) { P.set('world.place', {}); data = {}; try { localStorage.removeItem(CACHE); localStorage.removeItem(SUN); } catch (e) {} told(); return Promise.resolve(); }
    P.set('world.place', { name: String(p.name).slice(0, 80), lat: Math.round(p.lat * 100) / 100, lon: Math.round(p.lon * 100) / 100, cc: /^[A-Z]{2}$/.test(p.cc) ? p.cc : '' });
    return refresh(true);
  }
  function get(url) {
    if (!OS.security.checkPermission(ME, 'web')) return Promise.reject(new Error('Weather may not use the internet. You can allow it in Storefront.'));
    return fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) { if (!r.ok) throw new Error('The weather service answered with an error (' + r.status + ').'); return r.status === 204 ? null : r.json(); },
      function () { throw new Error(navigator.onLine === false ? 'You are offline.' : 'The weather service can\u2019t be reached right now.'); });
  }
  function findPlaces(text) {
    return get('https://geocoding-api.open-meteo.com/v1/search?count=8&language=en&format=json&name=' + encodeURIComponent(text)).then(function (d) {
      return (d && d.results || []).filter(function (x) { return num(x.latitude) !== null && num(x.longitude) !== null && x.name; }).map(function (x) {
        return { name: String(x.name), more: [x.admin1, x.country].filter(Boolean).join(', '), lat: x.latitude, lon: x.longitude, cc: String(x.country_code || '').toUpperCase() };
      });
    });
  }
  function locate() {
    return new Promise(function (yes, no) {
      if (!navigator.geolocation) { no(new Error('This browser can\u2019t share its location. Type a town instead.')); return; }
      navigator.geolocation.getCurrentPosition(function (g) {
        var cc = (/-([A-Z]{2})\b/.exec(navigator.language || '') || [])[1] || '';
        yes({ name: 'Your location', lat: g.coords.latitude, lon: g.coords.longitude, cc: cc });
      }, function (e) { no(new Error(e.code === 1 ? 'Location is not allowed for this site. Type a town instead.' : 'Your location couldn\u2019t be found. Type a town instead.')); }, { maximumAge: 6e5, timeout: 15000 });
    });
  }

  // ===================== Weather =====================
  // WMO weather codes, as Open-Meteo gives them: [codes, words, symbol by day, symbol by night]
  var CODES = [[[0], 'Clear', 'wSun', 'wMoon'], [[1, 2], 'Partly cloudy', 'wPartDay', 'wPartNight'], [[3], 'Cloudy', 'wCloud'], [[45, 48], 'Fog', 'wFog'], [[51, 53, 55], 'Drizzle', 'wDrizzle'], [[56, 57, 66, 67], 'Freezing rain', 'wMix'], [[61, 63, 65, 80, 81, 82], 'Rain', 'wRain'], [[71, 73, 75, 77, 85, 86], 'Snow', 'wSnow'], [[95, 96, 99], 'Thunderstorm', 'wStorm']];
  function look(code, day) { var c = CODES.filter(function (x) { return x[0].indexOf(code) !== -1; })[0] || CODES[2]; return { text: c[1] === 'Clear' && day !== 0 ? 'Sunny' : c[1], icon: day === 0 && c[3] || c[2] }; }
  function fahrenheit() { var u = P.get('world.units'); return u ? u === 'f' : /-(US|BS|BZ|KY|PW|LR|FM|MH)\b/.test(OS.time.locale() || navigator.language || ''); }
  function deg(c) { return Math.round(fahrenheit() ? c * 9 / 5 + 32 : c) + '\u00b0'; }
  function wind(k) { return fahrenheit() ? Math.round(k / 1.609) + ' mph' : Math.round(k) + ' km/h'; }
  function fresh() { var p = place(); return !!p && data.for === tag(p) && Date.now() - data.at < KEEP && Array.isArray(data.days); }
  var busy = null, again = false;
  function refresh(force) {
    var p = place();
    if (!p || !OS.security.checkPermission(ME, 'web')) return Promise.resolve(false);
    if (busy) { again = again || force; return busy; }
    if (!force && data.for === tag(p) && Date.now() - data.at < HALF) return holidaysFor(p);
    busy = get('https://api.open-meteo.com/v1/forecast?latitude=' + p.lat + '&longitude=' + p.lon + '&timezone=auto&timeformat=unixtime&forecast_days=8&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day&hourly=temperature_2m,weather_code,precipitation_probability,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max,sunrise,sunset').then(function (d) {
      var c = d && d.current, H = d && d.hourly, D = d && d.daily, off = num(d && d.utc_offset_seconds) || 0;
      if (!c || !H || !D || !Array.isArray(H.time) || !Array.isArray(D.time)) throw new Error('The weather service sent something unreadable.');
      var there = function (t) { return new Date((t + off) * 1000).toISOString(); };
      data.at = Date.now(); data.for = tag(p); data.off = off;
      data.now = { t: num(c.temperature_2m), f: num(c.apparent_temperature), hum: num(c.relative_humidity_2m), w: num(c.wind_speed_10m), c: num(c.weather_code), d: c.is_day === 0 ? 0 : 1 };
      data.hours = H.time.map(function (t, i) { return { at: t * 1000, t: num(H.temperature_2m[i]), c: num(H.weather_code[i]), r: num(H.precipitation_probability[i]) || 0, d: H.is_day[i] === 0 ? 0 : 1 }; }).filter(function (x) { return x.t !== null; });
      data.days = D.time.map(function (t, i) { return { key: there(t).slice(0, 10), hi: num(D.temperature_2m_max[i]), lo: num(D.temperature_2m_min[i]), c: num(D.weather_code[i]), r: num(D.precipitation_probability_max[i]) || 0, up: (num(D.sunrise[i]) || 0) * 1000, down: (num(D.sunset[i]) || 0) * 1000 }; }).filter(function (x) { return x.hi !== null && x.lo !== null; });
      keep();
      try { localStorage.setItem(SUN, JSON.stringify(data.days.filter(function (x) { return x.up && x.down; }).map(function (x) { return [x.up, x.down]; }))); } catch (e) {}
      return holidaysFor(p);
    }).then(function (v) { busy = null; told(); if (again) { again = false; return refresh(true); } return v; }, function (e) { busy = null; if (again) { again = false; return refresh(true); } throw e; });
    return busy;
  }
  function holidaysFor(p) {
    var y = new Date().getFullYear(), want = [y, y + 1].filter(function (n) { return !(data.hol && data.hol.cc === p.cc && data.hol.years[n]); });
    if (!p.cc || !P.get('world.holidays') || !want.length) return Promise.resolve(true);
    return Promise.all(want.map(function (n) { return get('https://date.nager.at/api/v3/PublicHolidays/' + n + '/' + p.cc).then(function (l) { return [n, l]; }); })).then(function (all) {
      if (!data.hol || data.hol.cc !== p.cc) data.hol = { cc: p.cc, years: {} };
      all.forEach(function (r) { data.hol.years[r[0]] = (Array.isArray(r[1]) ? r[1] : []).filter(function (x) { return /^\d{4}-\d\d-\d\d$/.test(x.date) && x.global !== false && x.name; }).map(function (x) { return [x.date, String(x.name).slice(0, 80)]; }); });
      keep(); told(); return true;
    }).catch(function () { return true; }); // the weather still counts; holidays are tried again next time
  }
  // The weather of any other place, for answers in search. Nothing about it is kept.
  function at(p) {
    return get('https://api.open-meteo.com/v1/forecast?latitude=' + (Math.round(p.lat * 100) / 100) + '&longitude=' + (Math.round(p.lon * 100) / 100) + '&timezone=auto&forecast_days=2&current=temperature_2m,weather_code,is_day&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max').then(function (d) {
      var c = d && d.current, D = d && d.daily;
      if (!c || num(c.temperature_2m) === null || !D || !Array.isArray(D.temperature_2m_max)) throw new Error('The weather service sent something unreadable.');
      var n = look(num(c.weather_code), c.is_day === 0 ? 0 : 1), of = function (i) { var l = look(num(D.weather_code[i])); return { hi: deg(num(D.temperature_2m_max[i])), lo: deg(num(D.temperature_2m_min[i])), text: l.text, icon: l.icon, rain: num(D.precipitation_probability_max[i]) || 0 }; };
      return Object.assign({ temp: deg(c.temperature_2m), now: n.text, nowIcon: n.icon, next: of(1) }, of(0));
    });
  }
  function now() { if (!fresh() || !data.now || data.now.t === null) return null; var l = look(data.now.c, data.now.d); return { temp: deg(data.now.t), text: l.text, icon: l.icon, feels: data.now.f === null ? '' : deg(data.now.f), wind: data.now.w === null ? '' : wind(data.now.w), humidity: data.now.hum }; }
  function day(key) { var d = fresh() && data.days.filter(function (x) { return x.key === key; })[0]; if (!d) return null; var l = look(d.c); return { hi: deg(d.hi), lo: deg(d.lo), text: l.text, icon: l.icon, rain: d.r, up: d.up, down: d.down }; }
  function holidays(key) { var p = place(), y = p && P.get('world.holidays') && data.hol && data.hol.cc === p.cc && data.hol.years[key.slice(0, 4)]; return (y || []).filter(function (x) { return x[0] === key; }).map(function (x) { return x[1]; }); }
  // Times are the place's own, which may not be this device's.
  function clock(ms, hourOnly) { return new Date(ms + (data.off || 0) * 1000).toLocaleTimeString(OS.time.locale(), { timeZone: 'UTC', hour: 'numeric', minute: hourOnly && !P.get('clock24') ? undefined : '2-digit', hour12: !P.get('clock24') }); }
  function wet() { // the next wet hour of the next twelve, when it is dry now
    if (!fresh()) return '';
    var is = function (c) { return c >= 51; }, t = Date.now(), n = data.now && is(data.now.c);
    var x = data.hours.filter(function (o) { return o.at > t && o.at < t + 12 * 36e5; }).filter(function (o) { return is(o.c) && o.r >= 40; })[0];
    return x && !n ? look(x.c).text + ' around ' + clock(x.at, true) : '';
  }
  function lines() { var n = now(), out = [], t = holidays(keyOf(new Date())); if (n) out.push(n.temp + ' ' + n.text + (wet() ? '. ' + wet() : '')); return out.concat(t); }
  function brief() {
    if (!place()) return '';
    var today = new Date(), out = lines(), a = new Date(today.getFullYear(), today.getMonth(), today.getDate()), n = OS.calendar.events(today, new Date(+a + 864e5)).filter(function (e) { return e.start < new Date(+a + 864e5); }).length;
    if (n) out.push(n + (n === 1 ? ' event' : ' events') + ' still to come today');
    return out.length ? out.join('. ') + '.' : '';
  }

  // ===================== Where it shows =====================
  var bar = null, tip = null, tipText = '', boxes = [];
  function told() { paint(); if (window.BYOG_THEME) window.BYOG_THEME.refresh(); OS.events.emit('world:change', {}); }
  function paint() {
    var n = now(), b = document.getElementById('byog-os-weather-btn');
    if (b) { b.hidden = !n || !P.get('world.taskbar'); if (n) { b.textContent = ''; b.appendChild(sym(n.icon)); b.appendChild(h('span', '', n.temp)); b.title = n.text + ' in ' + place().name; b.setAttribute('aria-label', 'Weather: ' + n.temp + ', ' + n.text); } }
    tip = tip && tip.isConnected ? tip : document.querySelector('.byog-os-widget-tip');
    if (tip) { var say = brief(), p = tip.querySelector('.byog-os-widget-world'); if (say && !p) { p = h('span', 'byog-os-widget-world'); tip.appendChild(p); } if (p) p.textContent = say; tip.classList.toggle('has-world', !!say); }
    boxes = boxes.filter(function (x) { if (x.isConnected) fill(x); return x.isConnected; });
  }
  function fill(el) {
    var n = now(), d = day(keyOf(new Date())), b = btn('', 'byog-os-w-weather', function () { OS.registry.open(ME); });
    el.textContent = '';
    if (!n) b.appendChild(h('span', '', place() ? 'No weather right now.' : 'Choose a place to see its weather.'));
    else { var t = h('span'); b.appendChild(sym(n.icon)); b.appendChild(h('strong', '', n.temp)); t.appendChild(h('span', '', n.text + (d ? ', ' + d.hi + ' / ' + d.lo : ''))); t.appendChild(h('span', '', place().name)); b.appendChild(t); }
    el.appendChild(b);
  }
  function widget(el) { boxes.push(el); fill(el); }

  // ===================== The Weather program =====================
  function build(app) {
    var root = h('div', 'byog-os-weather'), form = h('form', 'byog-os-online-bar'), q = h('input', 'byog-os-input'), go = h('button', 'byog-os-btn', 'Find'), out = h('div', 'byog-os-weather-body'), turn = 0;
    q.type = 'search'; q.placeholder = 'Find a city or town'; q.setAttribute('aria-label', 'Find a city or town'); q.autocomplete = 'off'; go.type = 'submit';
    var here = btn('Use my location', null, function () { say('Asking your browser\u2026'); locate().then(choose).catch(fail); });
    [q, go, here].forEach(function (x) { form.appendChild(x); }); root.appendChild(form); root.appendChild(out); app.body.appendChild(root);
    function say(t) { turn++; out.textContent = ''; var p = h('p', 'byog-os-set-note', t); p.setAttribute('role', 'status'); out.appendChild(p); }
    function fail(e) { say(e.message); if (place()) out.appendChild(btn('Try again', 'byog-os-btn byog-os-btn--ghost', function () { load(true); })); }
    function choose(p) { q.value = ''; say('Loading\u2026'); return setPlace(p).then(paintApp); }
    form.addEventListener('submit', function (e) {
      e.preventDefault(); var v = q.value.trim(); if (!v) return;
      say('Looking\u2026'); var mine = turn;
      findPlaces(v).then(function (l) {
        if (mine !== turn) return;
        if (!l.length) { say('No place called \u201c' + v + '\u201d was found.'); return; }
        out.textContent = ''; out.appendChild(h('h3', 'byog-os-online-h', 'Which one?'));
        var g = h('div', 'byog-os-online-cards'); l.forEach(function (p) { var b = btn('', 'byog-os-online-card', function () { choose(p).catch(fail); }), t = h('span'); t.appendChild(h('strong', '', p.name)); t.appendChild(h('span', '', p.more)); b.appendChild(t); g.appendChild(b); }); out.appendChild(g);
      }).catch(function (x) { if (mine === turn) fail(x); });
    });
    function load(force) { if (!place()) { paintApp(); return; } if (!fresh()) say('Loading\u2026'); refresh(force).then(paintApp).catch(function (e) { if (fresh()) paintApp(); else fail(e); }); }
    function paintApp() {
      turn++; out.textContent = '';
      var p = place(), n = now();
      if (!p) { out.appendChild(h('h2', '', 'Where are you?')); out.appendChild(h('p', 'byog-os-set-note', 'Choose a town, or use your location. Uiohjo OS then shows the weather, sunrise and sunset, and public holidays across the desktop.')); out.appendChild(h('p', 'byog-os-set-note', 'The place stays on this device, rounded to about a kilometer. Only that goes to Open-Meteo for the weather, and your country to Nager.Date for the holidays.')); return; }
      if (!n) { say('No weather right now.'); return; }
      var top = h('div', 'byog-os-weather-now'), t = h('div'), d0 = data.days.filter(function (x) { return x.key === new Date(Date.now() + data.off * 1000).toISOString().slice(0, 10); })[0] || data.days[0];
      t.appendChild(h('h2', '', p.name)); t.appendChild(h('p', '', n.text + (n.feels ? '. Feels like ' + n.feels : '') + (wet() ? '. ' + wet() : '') + '.')); top.appendChild(sym(n.icon)); top.appendChild(h('strong', '', n.temp)); top.appendChild(t); out.appendChild(top);
      var facts = h('dl', 'byog-os-weather-facts'); [['Wind', n.wind], ['Humidity', n.humidity === null ? '' : n.humidity + '%'], ['Sunrise', d0 && d0.up ? clock(d0.up) : ''], ['Sunset', d0 && d0.down ? clock(d0.down) : '']].forEach(function (f) { if (!f[1]) return; var x = h('div'); x.appendChild(h('dt', '', f[0])); x.appendChild(h('dd', '', f[1])); facts.appendChild(x); }); out.appendChild(facts);
      out.appendChild(h('h3', 'byog-os-online-h', 'Next 24 hours')); var hs = h('ol', 'byog-os-weather-hours'); hs.tabIndex = 0; hs.setAttribute('aria-label', 'Next 24 hours');
      data.hours.filter(function (o) { return o.at > Date.now() - 36e5; }).slice(0, 24).forEach(function (o) { var li = h('li'), l = look(o.c, o.d); li.title = l.text; li.appendChild(h('span', '', clock(o.at, true))); li.appendChild(sym(l.icon)); li.appendChild(h('strong', '', deg(o.t))); li.appendChild(h('small', '', o.r >= 10 ? o.r + '%' : '')); hs.appendChild(li); }); out.appendChild(hs);
      out.appendChild(h('h3', 'byog-os-online-h', 'This week')); var ds = h('ul', 'byog-os-weather-days');
      data.days.forEach(function (o, i) { var li = h('li'), l = look(o.c), a = o.key.split('-'); li.appendChild(h('span', 'is-day', i === 0 ? 'Today' : new Date(+a[0], a[1] - 1, +a[2]).toLocaleDateString(OS.time.locale(), { weekday: 'long' }))); li.appendChild(sym(l.icon)); li.appendChild(h('span', 'is-text', l.text + (o.r >= 10 ? ', ' + o.r + '% chance of rain or snow' : ''))); li.appendChild(h('span', 'is-temp', deg(o.hi) + ' / ' + deg(o.lo))); ds.appendChild(li); }); out.appendChild(ds);
      var foot = h('p', 'byog-os-set-note'), a = h('a', '', 'Weather data by Open-Meteo.com'); a.href = 'https://open-meteo.com/'; a.addEventListener('click', function (e) { e.preventDefault(); OS.security.openOutside(a.href); }); foot.appendChild(a); foot.appendChild(document.createTextNode(' (CC BY 4.0). Updated ' + new Date(data.at).toLocaleTimeString(OS.time.locale(), { hour: 'numeric', minute: '2-digit', hour12: !P.get('clock24') }) + '. ')); foot.appendChild(btn('Forget this place', null, function () { setPlace(null); paintApp(); })); out.appendChild(foot);
    }
    app.onOpen = function () { load(false); };
    OS.events.on('world:change', function () { if (app.open && root.isConnected && !out.querySelector('.byog-os-online-cards')) paintApp(); });
    if (app.open) load(false);
  }
  OS.registry.register({ id: ME, title: 'Weather', icon: OS.icons.weather, w: 720, h: 640, minW: 300, desktop: false, pinned: false, keywords: 'forecast temperature rain snow sunrise sunset location place holidays', build: build,
    settings: [
      { key: 'world.units', label: 'Temperature', options: [['', 'As usual in my region'], ['c', 'Celsius'], ['f', 'Fahrenheit']] },
      { key: 'world.taskbar', label: 'Show the weather in the taskbar' },
      { key: 'world.holidays', label: 'Show public holidays in the calendar', keywords: 'national days' }
    ] });

  OS.tasks.add({ id: 'world', title: 'Weather and holidays', note: function () { return place() ? 'Looks every half hour for ' + place().name + '.' : 'Off until you choose a place in Weather.'; } });
  function tick() { paint(); if (window.BYOG_THEME) window.BYOG_THEME.refresh(); if (OS.tasks.on('world') && !document.hidden && navigator.onLine !== false && document.body.classList.contains('byog-os-desk')) refresh(false).catch(function () {}); }
  setInterval(tick, 6e4); document.addEventListener('visibilitychange', function () { if (!document.hidden) tick(); });
  OS.world = Object.freeze({ place: place, setPlace: setPlace, findPlaces: findPlaces, locate: locate, now: now, day: day, holidays: holidays, lines: lines, brief: brief, at: at, clock: clock, widget: widget, refresh: refresh, tick: tick, sym: sym });
  ['world.units', 'world.taskbar', 'world.holidays', 'clock24', 'region.format'].forEach(function (k) { P.watch(k, function () { setTimeout(function () { told(); if (k === 'world.holidays') tick(); }, 0); }); });
  OS.events.on('grants:change', function (e) { if (e && e.appId === ME) tick(); });
  OS.events.on('calendar:changed', paint);
})();
