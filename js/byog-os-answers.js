/*
 * Uiohjo OS — answers in search (Milestone 10.5): "10 km in miles", "time in tokyo", "weather paris", "20 usd in eur", "define tide", "who is ada lovelace".
 *
 * window.BYOG_OS_KERNEL.answers (OS.answers):
 *   parse(text)   what is being asked, { kind, ... }, or null when it is no question. Nothing leaves the device here.
 *
 * What the device knows itself is answered at once. The rest goes online only when the text has one of these question forms, half a second
 * after the last key, and only after the person allowed it (pref 'search.online': 'ask', 'on' or 'off', this device only).
 * Place names and weather: Open-Meteo, through OS.world. Exchange rates: Frankfurter (one table a day; the amount stays here).
 * Definitions: Wiktionary. People and things: Wikipedia. What they send is untrusted and only ever shown as text.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.answers || !OS.search || !OS.prefs) return;
  var P = OS.prefs, WAIT = 500, OLD = 10 * 6e4;
  P.define('search.online', { type: 'enum', scope: 'deviceLocal', default: 'ask', values: ['ask', 'on', 'off'] });
  function has(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function str(v, max) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, max || 300); }
  function show(n, digits) { return Number(n.toPrecision(digits || 6)).toLocaleString(OS.time.locale(), { maximumFractionDigits: 8 }); }
  function table(l) { var t = {}; l.forEach(function (x) { x[0].split(',').forEach(function (n) { t[n] = x; }); }); return t; } // { word: [words, ...] }

  // ===================== Units: [words, kind, how many of the base unit, name] =====================
  var UNITS = table([
    ['mm,millimeter,millimeters,millimetre,millimetres', 'length', .001, 'mm'], ['cm,centimeter,centimeters,centimetre,centimetres', 'length', .01, 'cm'], ['m,meter,meters,metre,metres', 'length', 1, 'm'],
    ['km,kilometer,kilometers,kilometre,kilometres', 'length', 1000, 'km'], ['in,inch,inches', 'length', .0254, 'in'], ['ft,foot,feet', 'length', .3048, 'ft'], ['yd,yard,yards', 'length', .9144, 'yd'], ['mi,mile,miles', 'length', 1609.344, 'miles'],
    ['mg,milligram,milligrams', 'weight', .001, 'mg'], ['g,gram,grams', 'weight', 1, 'g'], ['kg,kilo,kilos,kilogram,kilograms', 'weight', 1000, 'kg'], ['oz,ounce,ounces', 'weight', 28.349523125, 'oz'], ['lb,lbs,pound,pounds', 'weight', 453.59237, 'lb'], ['ton,tons,tonne,tonnes', 'weight', 1e6, 'metric tons'],
    ['ml,milliliter,milliliters,millilitre,millilitres', 'volume', .001, 'ml'], ['l,liter,liters,litre,litres', 'volume', 1, 'l'], ['tsp,teaspoon,teaspoons', 'volume', .00492892159375, 'US tsp'], ['tbsp,tablespoon,tablespoons', 'volume', .01478676478125, 'US tbsp'], ['fl oz,fluid ounce,fluid ounces', 'volume', .0295735295625, 'US fl oz'],
    ['cup,cups', 'volume', .2365882365, 'US cups'], ['pt,pint,pints', 'volume', .473176473, 'US pints'], ['qt,quart,quarts', 'volume', .946352946, 'US quarts'], ['gal,gallon,gallons', 'volume', 3.785411784, 'US gallons'],
    ['km/h,kmh,kph', 'speed', 1 / 3.6, 'km/h'], ['mph', 'speed', .44704, 'mph'], ['m/s', 'speed', 1, 'm/s'], ['knot,knots', 'speed', 1852 / 3600, 'knots'],
    ['second,seconds,sec,s', 'time', 1, 'seconds'], ['minute,minutes,min,mins', 'time', 60, 'minutes'], ['hour,hours,h,hr,hrs', 'time', 3600, 'hours'], ['day,days', 'time', 86400, 'days'], ['week,weeks', 'time', 604800, 'weeks'],
    ['kb,kilobyte,kilobytes', 'data', 1e3, 'KB'], ['mb,megabyte,megabytes', 'data', 1e6, 'MB'], ['gb,gigabyte,gigabytes', 'data', 1e9, 'GB'], ['tb,terabyte,terabytes', 'data', 1e12, 'TB'], ['mib', 'data', 1048576, 'MiB'], ['gib', 'data', 1073741824, 'GiB'],
    ['c,\u00b0c,celsius', 'heat', 'c', '\u00b0C'], ['f,\u00b0f,fahrenheit', 'heat', 'f', '\u00b0F'], ['k,kelvin', 'heat', 'k', 'K']
  ]);
  var COINS = table([['usd,$,dollar,dollars,us dollar,us dollars,buck,bucks', 'USD'], ['eur,\u20ac,euro,euros', 'EUR'], ['gbp,\u00a3,pound,pounds,british pound,british pounds,quid', 'GBP'], ['jpy,\u00a5,yen', 'JPY'], ['cad,canadian dollar,canadian dollars', 'CAD'], ['aud,australian dollar,australian dollars', 'AUD'],
    ['chf,franc,francs,swiss franc,swiss francs', 'CHF'], ['cny,yuan,rmb', 'CNY'], ['inr,\u20b9,rupee,rupees', 'INR'], ['mxn,mexican peso,mexican pesos,peso,pesos', 'MXN'], ['krw,\u20a9,won', 'KRW'], ['brl,real,reais', 'BRL'], ['sek,swedish krona,swedish kronor', 'SEK'], ['nok,norwegian krone,norwegian kroner', 'NOK'], ['dkk,danish krone,danish kroner', 'DKK'],
    ['pln,zloty', 'PLN'], ['czk,czech koruna', 'CZK'], ['huf,forint', 'HUF'], ['ron,leu', 'RON'], ['try,lira', 'TRY'], ['ils,shekel,shekels', 'ILS'], ['zar,rand', 'ZAR'], ['nzd,new zealand dollar,new zealand dollars', 'NZD'], ['sgd,singapore dollar,singapore dollars', 'SGD'], ['hkd,hong kong dollar,hong kong dollars', 'HKD'], ['thb,baht', 'THB'], ['php,philippine peso', 'PHP'], ['idr,rupiah', 'IDR'], ['myr,ringgit', 'MYR'], ['isk,icelandic krona', 'ISK']]);
  function number(t) { // 1,234.5 and 12,5
    t = /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replace(/,/g, '') : t.replace(',', '.'); return /^-?(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : NaN;
  }
  function convert(q) {
    var m = /^(?:convert )?(-?[\d.,]+)? ?(.+?) (?:in|to|into|as) (.+)$/.exec(q.replace(/^([$\u20ac\u00a3\u00a5\u20b9\u20a9]) ?([\d.,]+)/, '$2 $1')); if (!m) return null;
    var n = m[1] ? number(m[1]) : 1, a = m[2], b = m[3]; if (!isFinite(n)) return null;
    if (has(UNITS, a) && has(UNITS, b) && UNITS[a][1] === UNITS[b][1] && (m[1] || a.length > 1)) return { kind: 'unit', n: n, from: UNITS[a], to: UNITS[b] };
    if (has(COINS, a) && has(COINS, b) && COINS[a][1] !== COINS[b][1]) return { kind: 'money', n: n, from: COINS[a][1], to: COINS[b][1] };
    return null;
  }
  function heat(n, a, b) { var c = a === 'c' ? n : a === 'f' ? (n - 32) * 5 / 9 : n - 273.15; return b === 'c' ? c : b === 'f' ? c * 9 / 5 + 32 : c + 273.15; }

  // ===================== Times and dates =====================
  var CITIES = { 'san francisco': 'America/Los_Angeles', seattle: 'America/Los_Angeles', 'san diego': 'America/Los_Angeles', 'las vegas': 'America/Los_Angeles', california: 'America/Los_Angeles', boston: 'America/New_York', washington: 'America/New_York', miami: 'America/New_York', atlanta: 'America/New_York', philadelphia: 'America/New_York', orlando: 'America/New_York', nyc: 'America/New_York',
    dallas: 'America/Chicago', houston: 'America/Chicago', austin: 'America/Chicago', texas: 'America/Chicago', hawaii: 'Pacific/Honolulu', alaska: 'America/Anchorage', montreal: 'America/Toronto', ottawa: 'America/Toronto', rio: 'America/Sao_Paulo', 'rio de janeiro': 'America/Sao_Paulo', uk: 'Europe/London', england: 'Europe/London', scotland: 'Europe/London', ireland: 'Europe/Dublin', france: 'Europe/Paris', germany: 'Europe/Berlin', munich: 'Europe/Berlin', hamburg: 'Europe/Berlin', spain: 'Europe/Madrid', barcelona: 'Europe/Madrid', italy: 'Europe/Rome', milan: 'Europe/Rome', netherlands: 'Europe/Amsterdam', switzerland: 'Europe/Zurich', geneva: 'Europe/Zurich', sweden: 'Europe/Stockholm', norway: 'Europe/Oslo', poland: 'Europe/Warsaw', greece: 'Europe/Athens', turkey: 'Europe/Istanbul', kyiv: 'Europe/Kiev',
    japan: 'Asia/Tokyo', osaka: 'Asia/Tokyo', korea: 'Asia/Seoul', 'south korea': 'Asia/Seoul', china: 'Asia/Shanghai', beijing: 'Asia/Shanghai', india: 'Asia/Kolkata', delhi: 'Asia/Kolkata', 'new delhi': 'Asia/Kolkata', mumbai: 'Asia/Kolkata', bangalore: 'Asia/Kolkata', kolkata: 'Asia/Kolkata', israel: 'Asia/Jerusalem', 'tel aviv': 'Asia/Jerusalem', 'abu dhabi': 'Asia/Dubai', philippines: 'Asia/Manila', hanoi: 'Asia/Ho_Chi_Minh', 'new zealand': 'Pacific/Auckland', utc: 'UTC', gmt: 'UTC' };
  var zones = null;
  function zone(name) {
    if (has(CITIES, name)) return CITIES[name];
    if (!zones) { zones = {}; try { Intl.supportedValuesOf('timeZone').forEach(function (z) { zones[z.split('/').pop().replace(/_/g, ' ').toLowerCase()] = z; }); } catch (e) {} }
    return has(zones, name) ? zones[name] : null;
  }
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function keyOf(d) { return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()); }
  function plus(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function next(m, d) { var t = plus(new Date(), 0), x = new Date(t.getFullYear(), m - 1, d); return x < t ? new Date(t.getFullYear() + 1, m - 1, d) : x; }
  var MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' '), FEASTS = { christmas: [12, 25], 'christmas eve': [12, 24], halloween: [10, 31], 'new year': [1, 1], 'new years': [1, 1], 'new year\'s': [1, 1], 'new year\'s eve': [12, 31], 'new years eve': [12, 31], 'valentine\'s day': [2, 14], 'valentines day': [2, 14], 'st patrick\'s day': [3, 17] };
  function feast(name) { // a public holiday of the chosen place within a year, by name; any when no name is given
    for (var i = 0, t = new Date(); i < 370; i++) { var d = plus(t, i), l = OS.world ? OS.world.holidays(keyOf(d)).filter(function (x) { return !name || x.toLowerCase().indexOf(name) !== -1; }) : []; if (l.length) return { date: d, name: l[0] }; }
    return null;
  }
  function date(t) {
    var m, d; if (has(FEASTS, t)) return next(FEASTS[t][0], FEASTS[t][1]);
    if ((m = /^(\d{4})-(\d\d?)-(\d\d?)$/.exec(t))) { d = new Date(+m[1], m[2] - 1, +m[3]); return d.getMonth() === m[2] - 1 && d.getDate() === +m[3] ? d : null; }
    m = /^([a-z]{3,9})\.? (\d\d?)(?:st|nd|rd|th)?(?:,? (\d{4}))?$/.exec(t) || (m = /^(\d\d?)(?:st|nd|rd|th)?\.? (?:of )?([a-z]{3,9})(?:,? (\d{4}))?$/.exec(t)) && [m[0], m[2], m[1], m[3]];
    if (m) { var i = MONTHS.indexOf(m[1].slice(0, 3)); if (i === -1 || +m[2] < 1 || +m[2] > 31) return null; d = m[3] ? new Date(+m[3], i, +m[2]) : next(i + 1, +m[2]); return d.getMonth() === i ? d : null; }
    m = t.length > 3 && feast(t); return m ? m.date : null;
  }
  function longDate(d) { return d.toLocaleDateString(OS.time.locale(), { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }); }

  // ===================== What is being asked =====================
  var NOT_PLACES = /^(show|open|the|my|app|settings?|units?|widget|taskbar|dark|live|bad|good)$/;
  function parse(text) {
    var raw = str(text, 121).replace(/[?!.]+$/, '').trim(), q = raw.toLowerCase().replace(/\u2019/g, '\''), m, d; if (!q || raw.length > 120) return null;
    var bare = q.replace(/^(?:what(?:'s| is| are)|whats|how much (?:is|are)|calculate) /, '');
    if (bare !== q) { d = OS.search.evalMath(bare); if (d) return { kind: 'math', value: d.formatted, of: bare }; }
    if ((d = convert(bare))) return d;
    if ((m = /^(?:the )?(?:(?:current )?time|what time is it) (?:in|at) (.+)$/.exec(bare) || /^(.+) time$/.exec(bare)) && (d = zone(m[1]))) return { kind: 'time', zone: d, name: m[1] };
    if ((m = /^(?:how (?:many days|long) (?:until|till|to)|days (?:until|till|to)) (.+)$/.exec(q)) && (d = date(m[1]))) return { kind: 'until', date: d, name: m[1] };
    if ((m = /^(?:what day (?:is|was)|when is) (.+)$/.exec(q)) && (d = date(m[1]))) return { kind: 'until', date: d, name: m[1] };
    if (/^(?:when is )?(?:the )?next (?:public )?holiday$/.test(bare)) return { kind: 'holiday' };
    if ((m = /^(?:when is )?(?:the )?(sunset|sunrise)(?: today)?$/.exec(bare))) return { kind: 'sun', which: m[1] };
    m = /^(?:the )?(?:weather|forecast|temperature)(?: (?:in|for|at))?(?: (.+?))??(?: (today|tomorrow))?$/.exec(bare) || (m = /^(.{3,}?) (?:weather|forecast)(?: (today|tomorrow))?$/.exec(bare)) && [m[0], /^(today|tomorrow)$/.test(m[1]) ? '' : m[1], m[2] || (/^tomorrow$/.test(m[1]) ? 'tomorrow' : '')];
    if (m && !(m[1] && (m[1].length < 2 || NOT_PLACES.test(m[1])))) return { kind: m[1] ? 'weather' : 'here', place: m[1] || '', tomorrow: m[2] === 'tomorrow' };
    if ((m = /^(?:define|definition of|meaning of) ([a-z][a-z' -]{0,40})$/.exec(q) || /^what does ([a-z][a-z' -]{0,40}) mean$/.exec(q))) return { kind: 'word', word: raw.slice(raw.toLowerCase().indexOf(m[1]), raw.toLowerCase().indexOf(m[1]) + m[1].length) || m[1] };
    if ((m = /^(?:who|what|where)(?:'s| is| are| was| were) (?:an? |the )?(.{2,80})$/i.exec(raw.replace(/\u2019/g, '\'')) || /^(?:wiki|wikipedia|tell me about) (.{2,80})$/i.exec(raw))) return { kind: 'about', about: m[1] };
    return null;
  }

  // ===================== Answers from the device =====================
  function copy(t) { return { label: 'Copy', fn: function () { if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).catch(function () {}); } }; }
  function opens(id, title, arg) { return { label: 'Open ' + title, fn: function () { OS.registry.open(id, arg); } }; }
  function local(a) {
    var d, w = OS.world;
    if (a.kind === 'math') return { title: '= ' + a.value, sub: a.of, sym: 'calculator', acts: [copy(a.value), opens('calculator', 'Calculator')] };
    if (a.kind === 'unit') { d = show(a.from[1] === 'heat' ? heat(a.n, a.from[2], a.to[2]) : a.n * a.from[2] / a.to[2]) + ' ' + a.to[3]; return { title: d, sub: show(a.n, 12) + ' ' + a.from[3], sym: 'calculator', acts: [copy(d)] }; }
    if (a.kind === 'time') {
      var o = { timeZone: a.zone, hour12: !P.get('clock24') }, now = new Date(); d = now.toLocaleTimeString(OS.time.locale(), Object.assign({ hour: 'numeric', minute: '2-digit' }, o));
      return { title: d, sub: now.toLocaleDateString(OS.time.locale(), { timeZone: a.zone, weekday: 'long', month: 'long', day: 'numeric' }) + ' in ' + a.name.replace(/(^|[ -])[a-z]/g, function (x) { return x.toUpperCase(); }).replace(/^(Uk|Utc|Gmt|Nyc)$/, function (x) { return x.toUpperCase(); }), sym: 'compass', acts: [copy(d)] };
    }
    if (a.kind === 'holiday') { d = feast(''); return d ? { title: d.name, sub: longDate(d.date), sym: 'calendar', acts: [opens('calendar', 'Calendar')] } : { title: 'No holidays are known yet', sub: 'Choose your town in Weather to see its public holidays.', sym: 'calendar', acts: [opens('weather', 'Weather')] }; }
    if (a.kind === 'until') { var n = Math.round((Date.UTC(a.date.getFullYear(), a.date.getMonth(), a.date.getDate()) - Date.UTC(new Date().getFullYear(), new Date().getMonth(), new Date().getDate())) / 864e5); d = n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : show(Math.abs(n), 9) + (n > 0 ? ' days' : ' days ago'); return { title: d, sub: longDate(a.date), sym: 'calendar', acts: [opens('calendar', 'Calendar')] }; }
    if (a.kind === 'here' || a.kind === 'sun') {
      var place = w && w.place(), key = keyOf(plus(new Date(), a.tomorrow ? 1 : 0)), day = place && w.day(key), nw = place && w.now();
      if (!place) return { title: 'Choose your town in Weather', sub: 'Search can then tell you the weather, sunrise and sunset.', sym: 'weather', acts: [opens('weather', 'Weather')] };
      if (!day || !nw) return { title: 'No weather right now', sub: place.name, sym: 'weather', acts: [opens('weather', 'Weather')] };
      if (a.kind === 'sun') return { title: w.clock(a.which === 'sunset' ? day.down : day.up), sub: (a.which === 'sunset' ? 'Sunset' : 'Sunrise') + ' today in ' + place.name, sym: a.which === 'sunset' ? 'wMoon' : 'wSun', acts: [opens('weather', 'Weather')] };
      return weather(Object.assign({ name: place.name, temp: nw.temp, now: nw.text, nowIcon: nw.icon }, day), a.tomorrow);
    }
    return null;
  }
  function weather(x, tomorrow) {
    var range = x.hi + ' / ' + x.lo + (x.rain >= 20 ? ', ' + x.rain + '% chance of rain or snow' : '');
    return { title: tomorrow ? x.text + ', ' + x.hi + ' / ' + x.lo : x.temp + ' ' + x.now, sub: (tomorrow ? 'Tomorrow in ' : 'Now in ') + x.name + (tomorrow ? (x.rain >= 20 ? ', ' + x.rain + '% chance of rain or snow' : '') : '. Today ' + range), sym: tomorrow ? x.icon : x.nowIcon, from: 'Weather data by Open-Meteo.com', acts: [opens('weather', 'Weather')] };
  }

  // ===================== Answers from the internet =====================
  function get(url) {
    return fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) { if (r.status === 404) return null; if (r.status === 429) throw new Error('The service is busy. Try again in a minute.'); if (!r.ok) throw new Error('The service answered with an error (' + r.status + ').'); return r.json(); }, function () { throw new Error(navigator.onLine === false ? 'You are offline.' : 'The service can\u2019t be reached right now.'); });
  }
  function plain(html) { var d = new DOMParser().parseFromString(String(html), 'text/html'); Array.prototype.forEach.call(d.querySelectorAll('style, script'), function (x) { x.remove(); }); return str(d.body.textContent, 400); }
  var rates = null;
  var ASK = {
    weather: function (a) { return OS.world.findPlaces(a.place).then(function (l) { return l.length ? OS.world.at(l[0]).then(function (x) { x.name = l[0].name + (l[0].more ? ', ' + l[0].more : ''); var out = weather(a.tomorrow ? Object.assign(x, x.next) : x, a.tomorrow); out.acts = OS.world.place() ? [] : [{ label: 'Make this my town', fn: function () { OS.world.setPlace(l[0]).catch(function () {}); OS.registry.open('weather'); } }]; return out; }) : null; }); },
    money: function (a) {
      var fresh = rates && Date.now() - rates.at < 6 * 36e5 ? Promise.resolve(rates) : get('https://api.frankfurter.dev/v1/latest?base=EUR').then(function (d) { if (!d || !d.rates || typeof d.rates !== 'object') throw new Error('The rates could not be read.'); rates = { at: Date.now(), date: str(d.date, 10), r: Object.assign({}, d.rates, { EUR: 1 }) }; return rates; });
      return fresh.then(function (t) {
        var x = has(t.r, a.from) && t.r[a.from], y = has(t.r, a.to) && t.r[a.to]; if (!(x > 0) || !(y > 0)) return null;
        var f = function (n, c) { return n.toLocaleString(OS.time.locale(), { style: 'currency', currency: c, currencyDisplay: 'code', maximumFractionDigits: Math.abs(n) < 1 && n ? 4 : undefined }).replace(/\u00a0/g, ' '); }, v = f(a.n / x * y, a.to);
        return { title: v, sub: f(a.n, a.from) + ' at the reference rate of ' + (/^\d{4}-\d\d-\d\d$/.test(t.date) ? new Date(t.date + 'T12:00').toLocaleDateString(OS.time.locale()) : 'today') + '. Banks charge their own.', sym: 'calculator', from: 'Central bank rates, through Frankfurter', acts: [copy(v)] };
      });
    },
    word: function (a) {
      var ask = function (w) { return get('https://en.wiktionary.org/api/rest_v1/page/definition/' + encodeURIComponent(w.replace(/ /g, '_'))); };
      return ask(a.word).then(function (d) { return d || a.word === a.word.toLowerCase() ? d : ask(a.word.toLowerCase()); }).then(function (d) {
        var l = d && Array.isArray(d.en) ? d.en : [], lines = [];
        l.forEach(function (p) { (Array.isArray(p.definitions) ? p.definitions : []).map(function (x) { return plain(x && x.definition); }).filter(Boolean).slice(0, 2).forEach(function (t) { lines.push(str(p.partOfSpeech, 30) + ': ' + t); }); });
        return lines.length ? { title: a.word, sub: lines[0], lines: lines.slice(1, 6), sym: 'learn', from: 'Wiktionary, CC BY-SA 4.0', acts: [copy(lines[0]), { label: 'Open in a new tab', fn: function () { OS.security.openOutside('https://en.wiktionary.org/wiki/' + encodeURIComponent(a.word.replace(/ /g, '_'))); } }] } : null;
      });
    },
    about: function (a) {
      return get('https://en.wikipedia.org/w/api.php?format=json&formatversion=2&origin=*&action=query&generator=search&gsrlimit=3&prop=extracts%7Cdescription&exintro=1&explaintext=1&exsentences=3&exlimit=3&gsrsearch=' + encodeURIComponent(a.about)).then(function (d) {
        if (d && d.error) throw new Error('Wikipedia is busy. Try again in a minute.'); // it says so with status 200
        var l = d && d.query && Array.isArray(d.query.pages) ? d.query.pages.slice().sort(function (x, y) { return x.index - y.index; }) : [], x = l.filter(function (p) { return p.extract && !/may refer to:?/.test(String(p.extract).slice(0, 200)); })[0];
        if (!x) return null; var t = str(x.title, 200), app = OS.registry.get('net-wikipedia');
        return { title: t, sub: str(x.extract, 600), sym: 'learn', from: 'Wikipedia, CC BY-SA 4.0', acts: [app ? opens('net-wikipedia', 'Wikipedia', { article: t }) : { label: 'Get Wikipedia', fn: function () { OS.registry.open('library', 'net-wikipedia'); } }, copy(str(x.extract, 600))] };
      });
    }
  };

  // ===================== In search =====================
  var known = new Map(), timer = null, waiting = '';
  function item(k, r) { return { id: 'answer:' + k, group: 'Answer', type: 'answer', answer: true, title: r.title, subtitle: r.sub, lines: r.lines, from: r.from, sym: r.sym, score: 1000, quickActions: r.acts || [], action: r.acts && r.acts[0] && r.acts[0].fn, stay: !!r.stay }; }
  function ask(k, a) {
    clearTimeout(timer); waiting = k;
    timer = setTimeout(function () {
      known.set(k, { at: Date.now(), busy: true }); if (known.size > 60) known.delete(known.keys().next().value);
      ASK[a.kind](a).then(function (r) { return { r: r }; }, function (e) { return { r: { title: 'No answer this time', sub: e && e.message || 'Something went wrong.', sym: 'offline' }, bad: true }; }).then(function (v) { v.at = Date.now(); known.set(k, v); if (waiting === k) OS.search.refresh(); });
    }, WAIT);
  }
  OS.search.registerSearchProvider('answers', function (ctx) {
    var f = ctx.filters; if (f.type || f.tag || f.after || f.before) return [];
    var a = parse(ctx.raw); if (!a) { clearTimeout(timer); waiting = ''; return []; }
    var k = a.kind + ':' + ctx.raw.toLowerCase().replace(/[?!.\s]+$/, '');
    if (!has(ASK, a.kind)) { clearTimeout(timer); waiting = ''; var r = local(a); return r ? [item(k, r)] : []; }
    var on = P.get('search.online'); if (on === 'off') return [];
    if (on !== 'on') return [item(k, { title: 'Get answers from the internet?', sub: 'Questions like this one then go to Open-Meteo, Frankfurter, Wiktionary or Wikipedia. Everything else you type stays here. You can change this in Settings.', sym: 'online', stay: true, acts: [{ label: 'Allow', fn: function () { P.set('search.online', 'on'); OS.search.refresh(); } }, { label: 'Never', fn: function () { P.set('search.online', 'off'); OS.search.refresh(); } }] })];
    var v = known.get(k), old = v && !v.busy && Date.now() - v.at > (v.bad ? 15e3 : OLD);
    if (v && !v.busy && !old) { waiting = k; clearTimeout(timer); return v.r ? [item(k, v.r)] : []; }
    if (v && v.busy) { waiting = k; clearTimeout(timer); } else ask(k, a);
    return [item(k, { title: 'Looking for an answer\u2026', sub: '', sym: 'search' })];
  }, { group: 'Answer', priority: 5 });

  OS.answers = Object.freeze({ parse: parse });
})();
