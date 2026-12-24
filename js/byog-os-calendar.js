/*
 * Uiohjo OS — Calendar (Milestone 7, F9): the Calendar app, the taskbar flyout's agenda, the desktop widget
 * and reminders.
 *
 * Every calendar is a normal .ics file in /Documents/Calendars, so it is saved, synced and backed up like any
 * other file. "My calendar.ics" can be edited here; imported calendars are read-only. Nothing is sent anywhere:
 * "From a link" downloads once, straight from the site, and the link is not kept.
 *
 * window.BYOG_OS_KERNEL.calendar (OS.calendar):
 *   events(from, to)            what happens between two Dates: [{ uid, title, start, end, allDay, own, color, ... }]
 *   save(fields, uid?) / remove(uid, start?)     change "My calendar"
 *   importText(text, name, mode?) / parse(text)
 *   month(el, { month, selected, onSelect }) / agenda(el, day)     shared by the app, the flyout and the widget
 * Event: calendar:changed. Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  var FS = window.__byogOSFS;
  if (OS.calendar || !OS.prefs || !OS.registry || !FS) return;
  var P = OS.prefs;
  var DIR = '/Documents/Calendars', OWN = DIR + '/My calendar.ics', DAY = 864e5;
  var COLORS = ['#c239b3', '#e3a21a', '#00a3a3', '#8e8cd8', '#d13438', '#5a9e2f'];
  var DOW = { SU: 0, MO: 1, TU: 2, WE: 3, TH: 4, FR: 5, SA: 6 };
  P.define('calendar.remind', { type: 'enum', scope: 'accountSynced', default: '', values: ['', '0', '10', '60', '1440'] });
  P.define('calendar.hidden', { type: 'array', scope: 'accountSynced', default: [] }); // file names of calendars switched off
  var FIRED_KEY = 'byog-os-calendar-reminded'; // this device only

  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(cls, text, label) { var b = h('button', cls, text); b.type = 'button'; if (label) b.setAttribute('aria-label', label); return b; }
  function pad(n) { return (n < 10 ? '0' : '') + n; }
  function midnight(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function dayKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
  function fromKey(s) { var m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(s || ''); return m ? new Date(+m[1], m[2] - 1, +m[3]) : null; }
  function timeText(d) { return d.toLocaleTimeString(OS.time.locale(), { hour: 'numeric', minute: '2-digit', hour12: !P.get('clock24', false) }); }

  // ===================== Time zones =====================
  // A "wall" time is what a clock shows, kept as Date.UTC(...) so it can be counted with.
  var FMT = Object.create(null);
  // Outlook writes Windows names; these are the common ones.
  var WIN = { 'Eastern Standard Time': 'America/New_York', 'Central Standard Time': 'America/Chicago', 'Mountain Standard Time': 'America/Denver', 'US Mountain Standard Time': 'America/Phoenix', 'Pacific Standard Time': 'America/Los_Angeles', 'Alaskan Standard Time': 'America/Anchorage', 'Hawaiian Standard Time': 'Pacific/Honolulu', 'Atlantic Standard Time': 'America/Halifax', 'E. South America Standard Time': 'America/Sao_Paulo', 'GMT Standard Time': 'Europe/London', 'W. Europe Standard Time': 'Europe/Berlin', 'Romance Standard Time': 'Europe/Paris', 'Central Europe Standard Time': 'Europe/Budapest', 'Central European Standard Time': 'Europe/Warsaw', 'E. Europe Standard Time': 'Europe/Chisinau', 'FLE Standard Time': 'Europe/Kiev', 'GTB Standard Time': 'Europe/Bucharest', 'Russian Standard Time': 'Europe/Moscow', 'Turkey Standard Time': 'Europe/Istanbul', 'Israel Standard Time': 'Asia/Jerusalem', 'Arabian Standard Time': 'Asia/Dubai', 'India Standard Time': 'Asia/Kolkata', 'SE Asia Standard Time': 'Asia/Bangkok', 'China Standard Time': 'Asia/Shanghai', 'Singapore Standard Time': 'Asia/Singapore', 'Tokyo Standard Time': 'Asia/Tokyo', 'Korea Standard Time': 'Asia/Seoul', 'AUS Eastern Standard Time': 'Australia/Sydney', 'New Zealand Standard Time': 'Pacific/Auckland' };
  function zone(id) {
    if (!id) return 'local';
    id = WIN[id] || id.replace(/^\/[^/]+\/(?:[^/]+\/)?(?=[A-Z][a-z]+\/)/, '');
    if (/^(UTC|GMT|Etc\/UTC)$/i.test(id)) return 'utc';
    if (FMT[id]) return id;
    try { FMT[id] = new Intl.DateTimeFormat('en-US', { timeZone: id, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }); return id; }
    catch (e) { return 'local'; }
  }
  function wallOf(ms, tz) {
    if (tz === 'utc') return ms;
    if (tz === 'local') { var d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()); }
    var o = {}; FMT[tz].formatToParts(new Date(ms)).forEach(function (p) { o[p.type] = +p.value; });
    return Date.UTC(o.year, o.month - 1, o.day, o.hour, o.minute, o.second);
  }
  function toMs(wall, tz) {
    if (tz === 'utc') return wall;
    if (tz === 'local') { var d = new Date(wall); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime(); }
    var ms = wall - (wallOf(wall, tz) - wall);
    return ms - (wallOf(ms, tz) - wall); // a second pass settles the hours around a clock change
  }

  // ===================== Reading .ics =====================
  function unesc(s) { return s.replace(/\\([\\;,nN])/g, function (m, c) { return c === 'n' || c === 'N' ? '\n' : c; }); }
  function esc(s) { return String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/([;,])/g, '\\$1'); }
  function prop(line) {
    var m = /^([A-Za-z0-9-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:]*))*):([\s\S]*)$/.exec(line);
    if (!m) return null;
    var par = {};
    m[2].replace(/;([^=;:]+)=("[^"]*"|[^;:]*)/g, function (x, k, v) { par[k.toUpperCase()] = v.replace(/^"|"$/g, ''); return ''; });
    return { name: m[1].toUpperCase(), par: par, value: m[3] };
  }
  function when(p, value) {
    var m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?$/.exec(String(value === undefined ? p.value : value).trim());
    if (!m) return null;
    return { wall: Date.UTC(+m[1], m[2] - 1, +m[3], +m[4] || 0, +m[5] || 0, +m[6] || 0), day: m[4] === undefined, tz: m[4] === undefined ? 'local' : m[7] ? 'utc' : zone(p.par.TZID) };
  }
  function duration(s) {
    var m = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(String(s).trim());
    return m ? (m[1] === '-' ? -1 : 1) * ((+m[2] || 0) * 7 * DAY + (+m[3] || 0) * DAY + (+m[4] || 0) * 36e5 + (+m[5] || 0) * 6e4 + (+m[6] || 0) * 1e3) : null;
  }
  function rule(s) {
    var o = {}; s.split(';').forEach(function (x) { var i = x.indexOf('='); if (i > 0) o[x.slice(0, i).toUpperCase()] = x.slice(i + 1).toUpperCase(); });
    function nums(k) { return o[k] ? o[k].split(',').map(Number).filter(function (n) { return n; }) : null; }
    var u = o.UNTIL ? when({ par: {} }, o.UNTIL) : null;
    return {
      text: s, freq: o.FREQ, every: Math.max(1, parseInt(o.INTERVAL, 10) || 1), count: parseInt(o.COUNT, 10) || 0, until: u, wkst: DOW[o.WKST] === undefined ? 1 : DOW[o.WKST],
      days: o.BYDAY ? o.BYDAY.split(',').map(function (d) { var m = /^([+-]?\d+)?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d); return m && { n: +m[1] || 0, d: DOW[m[2]] }; }).filter(Boolean) : null,
      dates: nums('BYMONTHDAY'), months: nums('BYMONTH'), pos: nums('BYSETPOS'),
      // Rules this calendar cannot follow show only their first date instead of wrong ones.
      odd: !/^(DAILY|WEEKLY|MONTHLY|YEARLY)$/.test(o.FREQ || '') || !!(o.BYWEEKNO || o.BYYEARDAY || o.BYHOUR || o.BYMINUTE || o.BYSECOND)
    };
  }
  function parse(text) {
    text = String(text || '').replace(/^\uFEFF/, '');
    if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('That isn\u2019t a calendar file (.ics).');
    var out = { name: '', events: [] }, ev = null, alarm = null, skip = 0;
    text.replace(/\r?\n[ \t]/g, '').split(/\r?\n/).forEach(function (line) {
      var p = prop(line); if (!p) return;
      var v = p.value.trim().toUpperCase();
      if (p.name === 'BEGIN') { if (v === 'VEVENT') ev = { uid: '', title: '', place: '', notes: '', ex: [], alarm: null }; else if (v === 'VALARM' && ev) alarm = {}; else if (v !== 'VCALENDAR') skip++; return; }
      if (p.name === 'END') {
        if (v === 'VEVENT') { if (ev && ev.at && !ev.off) finish(ev); else if (ev && ev.at && ev.rid) { ev.gone = true; finish(ev); } ev = null; }
        else if (v === 'VALARM') alarm = null; else if (v !== 'VCALENDAR') skip = Math.max(0, skip - 1);
        return;
      }
      if (alarm) { if (p.name === 'TRIGGER' && ev.alarm === null && p.par.RELATED !== 'END') ev.alarm = duration(p.value); return; }
      if (!ev) { if (!skip && p.name === 'X-WR-CALNAME') out.name = unesc(p.value).trim(); return; }
      if (p.name === 'UID') ev.uid = p.value.trim();
      else if (p.name === 'SUMMARY') ev.title = unesc(p.value).trim();
      else if (p.name === 'LOCATION') ev.place = unesc(p.value).trim();
      else if (p.name === 'DESCRIPTION') ev.notes = unesc(p.value).trim();
      else if (p.name === 'DTSTART') ev.at = when(p);
      else if (p.name === 'DTEND') ev.to = when(p);
      else if (p.name === 'DURATION') ev.dur = duration(p.value);
      else if (p.name === 'RRULE') ev.rule = rule(p.value.trim());
      else if (p.name === 'EXDATE') p.value.split(',').forEach(function (x) { var w = when(p, x); if (w) ev.ex.push(w); });
      else if (p.name === 'RECURRENCE-ID') ev.rid = when(p);
      else if (p.name === 'STATUS' && v === 'CANCELLED') ev.off = true;
    });
    function finish(e) {
      e.allDay = e.at.day; e.tz = e.at.tz;
      if (!e.uid) e.uid = 'no-uid-' + e.at.wall + '-' + e.title;
      if (e.allDay) e.len = Math.max(DAY, e.to ? e.to.wall - e.at.wall : e.dur || DAY);
      else e.len = Math.max(0, e.to ? toMs(e.to.wall, e.to.tz) - toMs(e.at.wall, e.tz) : e.dur || 0);
      out.events.push(e);
    }
    // A changed or cancelled single repeat replaces that date of its series.
    var moved = {};
    out.events.forEach(function (e) { if (e.rid) (moved[e.uid] = moved[e.uid] || []).push(e.rid); });
    out.events = out.events.filter(function (e) { if (!e.rid && moved[e.uid]) e.ex = e.ex.concat(moved[e.uid]); return !e.gone; });
    return out;
  }

  // ===================== Repeats =====================
  function utc(w) { return new Date(w); }
  function monthDays(y, m) { return new Date(Date.UTC(y, m + 1, 0)).getUTCDate(); }
  // The days (as wall midnights) of one month, or of a whole year when `m` is null, that a rule picks.
  function pick(r, y, m, dom) {
    var a = Date.UTC(y, m === null ? 0 : m, 1), n = m === null ? (Date.UTC(y + 1, 0, 1) - a) / DAY : monthDays(y, m), list = [];
    for (var i = 0; i < n; i++) {
      var w = a + i * DAY, d = utc(w), inMonth = monthDays(d.getUTCFullYear(), d.getUTCMonth());
      if (r.dates) { if (r.dates.indexOf(d.getUTCDate()) < 0 && r.dates.indexOf(d.getUTCDate() - inMonth - 1) < 0) continue; }
      else if (!r.days && d.getUTCDate() !== dom) continue;
      if (r.days && !r.days.some(function (x) {
        return x.d === d.getUTCDay() && (!x.n || (x.n > 0 ? Math.floor(i / 7) + 1 === x.n : -(Math.floor((n - 1 - i) / 7) + 1) === x.n));
      })) continue;
      list.push(w);
    }
    return list;
  }
  // Start walls of an event between two walls.
  function starts(e, from, to) {
    var first = e.at.wall, r = e.rule;
    if (!r || r.odd) return first >= from && first <= to ? [first] : [];
    var day0 = Math.floor(first / DAY) * DAY, clock = first - day0, d0 = utc(day0), out = [], seen = 0, k = 0, done = false;
    var y0 = d0.getUTCFullYear(), m0 = d0.getUTCMonth(), week0 = day0 - ((d0.getUTCDay() - r.wkst + 7) % 7) * DAY;
    if (!r.count && from > first) { // jump close to the wanted dates
      var span = { DAILY: DAY, WEEKLY: 7 * DAY, MONTHLY: 31 * DAY, YEARLY: 366 * DAY }[r.freq] * r.every;
      k = Math.max(0, Math.floor((from - first) / span) - 1);
    }
    for (var guard = 0; !done && guard < 30000; guard++, k++) {
      var list, base;
      if (r.freq === 'DAILY') { base = day0 + k * r.every * DAY; list = [base]; }
      else if (r.freq === 'WEEKLY') {
        base = week0 + k * 7 * r.every * DAY; list = [];
        for (var i = 0; i < 7; i++) { var wd = utc(base + i * DAY).getUTCDay(); if (r.days ? r.days.some(function (x) { return x.d === wd; }) : wd === d0.getUTCDay()) list.push(base + i * DAY); }
      } else if (r.freq === 'MONTHLY') { base = Date.UTC(y0, m0 + k * r.every, 1); list = pick(r, utc(base).getUTCFullYear(), utc(base).getUTCMonth(), d0.getUTCDate()); }
      else {
        var y = y0 + k * r.every; base = Date.UTC(y, 0, 1);
        if (r.days && !r.months && !r.dates) list = pick(r, y, null);
        else { list = []; (r.months || (r.dates ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] : [m0 + 1])).slice().sort(function (p, q) { return p - q; }).forEach(function (m) { list = list.concat(pick(r, y, m - 1, d0.getUTCDate())); }); }
      }
      if (r.freq === 'DAILY' || r.freq === 'WEEKLY') list = list.filter(function (w) {
        var d = utc(w), last = monthDays(d.getUTCFullYear(), d.getUTCMonth());
        return (r.freq === 'WEEKLY' || !r.days || r.days.some(function (x) { return x.d === d.getUTCDay(); })) && (!r.dates || r.dates.indexOf(d.getUTCDate()) >= 0 || r.dates.indexOf(d.getUTCDate() - last - 1) >= 0);
      });
      if (r.months && r.freq !== 'YEARLY') list = list.filter(function (w) { return r.months.indexOf(utc(w).getUTCMonth() + 1) >= 0; });
      if (r.pos) list = list.filter(function (w, i, all) { return r.pos.indexOf(i + 1) >= 0 || r.pos.indexOf(i - all.length) >= 0; });
      for (var j = 0; j < list.length; j++) {
        var w = list[j] + clock;
        if (w < first) continue;
        if (r.until && (r.until.day ? list[j] > r.until.wall : r.until.tz === 'utc' ? toMs(w, e.tz) > r.until.wall : w > r.until.wall)) { done = true; break; }
        if (r.count && ++seen > r.count) { done = true; break; }
        if (w > to) { done = true; break; }
        if (w >= from) out.push(w);
      }
      if (base > to) done = true;
    }
    return out;
  }
  function expand(cal, from, to) { // from, to: ms
    var out = [];
    cal.data.events.forEach(function (e) {
      starts(e, from - e.len - 2 * DAY, to + 2 * DAY).forEach(function (w) {
        var s = toMs(w, e.tz), f = e.allDay ? toMs(w + e.len, 'local') : s + e.len;
        if (s >= to || (f <= from && !(f === s && s >= from))) return;
        if (e.ex.some(function (x) { return x.day ? Math.floor(x.wall / DAY) === Math.floor(w / DAY) : toMs(x.wall, x.tz) === s; })) return;
        out.push({ uid: e.uid, title: e.title || '(No title)', place: e.place, notes: e.notes, start: new Date(s), end: new Date(f), allDay: e.allDay, repeats: !!e.rule || !!e.rid, alarm: e.alarm, own: cal.own, color: cal.color, calendar: cal.name });
      });
    });
    return out;
  }

  // ===================== The calendars =====================
  var cache = Object.create(null);
  function textOf(n) {
    var d = n.data || '';
    if (!/^data:/.test(d)) return d;
    var i = d.indexOf(','), raw = d.slice(i + 1);
    if (!/;base64/.test(d.slice(0, i))) return decodeURIComponent(raw);
    return new TextDecoder().decode(Uint8Array.from(atob(raw), function (c) { return c.charCodeAt(0); }));
  }
  function nameOf(path) { return path.slice(path.lastIndexOf('/') + 1).replace(/\.ics$/i, ''); }
  function calendars() {
    var hidden = P.get('calendar.hidden', []), i = 0;
    var files = FS.exists(DIR) ? FS.list(DIR).filter(function (n) { return n.type === 'file' && /\.ics$/i.test(n.path); }) : [];
    files.sort(function (a, b) { return a.path === OWN ? -1 : b.path === OWN ? 1 : a.path.localeCompare(b.path); });
    var list = files.map(function (n) {
      var c = cache[n.path];
      if (!c || c.src !== n.data) {
        c = cache[n.path] = { src: n.data, data: { name: '', events: [] }, bad: false };
        try { c.data = parse(textOf(n)); } catch (e) { c.bad = true; }
      }
      var own = n.path === OWN, name = nameOf(n.path);
      return { path: n.path, name: name, own: own, data: c.data, bad: c.bad, on: hidden.indexOf(name) < 0, color: own ? 'var(--os-accent)' : COLORS[i++ % COLORS.length] };
    });
    if (!list.length || !list[0].own) list.unshift({ path: OWN, name: nameOf(OWN), own: true, data: { name: '', events: [] }, on: hidden.indexOf(nameOf(OWN)) < 0, color: 'var(--os-accent)' });
    return list;
  }
  function events(from, to) {
    var out = [];
    calendars().forEach(function (c) { if (c.on) out = out.concat(expand(c, +from, +to)); });
    return out.sort(function (a, b) { return (b.allDay - a.allDay) || (a.start - b.start) || a.title.localeCompare(b.title); });
  }
  function onDay(list, day) {
    var a = +midnight(day), b = +addDays(day, 1);
    return list.filter(function (e) { return e.start < b && (e.end > a || (+e.end === +e.start && +e.start >= a)); });
  }

  // ----- writing "My calendar" -----
  function fold(line) {
    var enc = new TextEncoder(), out = '', n = 0;
    Array.from(line).forEach(function (c) { var b = enc.encode(c).length; if (n + b > 74) { out += '\r\n '; n = 1; } out += c; n += b; });
    return out;
  }
  function stamp(w, z) { return new Date(w).toISOString().replace(/[-:]|\.\d+/g, '').slice(0, 15) + (z ? 'Z' : ''); }
  function dateOnly(w) { return stamp(w).slice(0, 8); }
  function ownText() {
    var n = FS.get(OWN), t = n ? textOf(n) : '';
    return /END:VCALENDAR/i.test(t) ? t : 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Uiohjo OS//Calendar//EN\r\nX-WR-CALNAME:My calendar\r\nEND:VCALENDAR\r\n';
  }
  function without(text, uid) {
    return text.replace(/BEGIN:VEVENT[\s\S]*?END:VEVENT\r?\n?/gi, function (b) { var m = /^UID:(.*)$/mi.exec(b.replace(/\r?\n[ \t]/g, '')); return m && m[1].trim() === uid ? '' : b; });
  }
  function write(path, text) {
    return Promise.resolve().then(function () { return FS.exists('/Documents') || FS.mkdir('/Documents'); })
      .then(function () { return FS.exists(DIR) || FS.mkdir(DIR); })
      .then(function () { return FS.write(path, text, 'text/calendar'); });
  }
  function ownEvent(uid) { return calendars()[0].data.events.filter(function (e) { return e.uid === uid && !e.rid; })[0] || null; }
  function put(e) {
    var L = ['BEGIN:VEVENT', 'UID:' + e.uid, 'DTSTAMP:' + stamp(Date.now(), true)], tz = '';
    if (e.allDay) L.push('DTSTART;VALUE=DATE:' + dateOnly(e.wall), 'DTEND;VALUE=DATE:' + dateOnly(e.wall + e.len));
    else {
      // A repeat keeps its zone, so 9:00 stays 9:00 when the clocks change.
      try { if (e.rule) tz = zone(e.tz || Intl.DateTimeFormat().resolvedOptions().timeZone); } catch (x) {}
      if (tz === 'local') tz = '';
      var line = function (n, ms) { return tz && tz !== 'utc' ? n + ';TZID=' + tz + ':' + stamp(wallOf(ms, tz)) : n + ':' + stamp(ms, true); };
      var s = toMs(e.wall, e.tz || 'local');
      L.push(line('DTSTART', s), line('DTEND', s + e.len));
    }
    if (e.rule) L.push('RRULE:' + e.rule);
    (e.ex || []).forEach(function (w) { L.push(e.allDay ? 'EXDATE;VALUE=DATE:' + dateOnly(w) : 'EXDATE:' + stamp(toMs(w, e.tz || 'local'), true)); });
    L.push('SUMMARY:' + esc(e.title));
    if (e.place) L.push('LOCATION:' + esc(e.place));
    if (e.notes) L.push('DESCRIPTION:' + esc(e.notes));
    if (e.alarm !== null && e.alarm !== undefined) {
      var m = Math.round(Math.abs(e.alarm) / 6e4);
      L.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + esc(e.title), 'TRIGGER:' + (e.alarm < 0 ? '-' : '') + 'PT' + m + 'M', 'END:VALARM');
    }
    L.push('END:VEVENT');
    var text = without(ownText(), e.uid), i = text.toUpperCase().lastIndexOf('END:VCALENDAR');
    return write(OWN, text.slice(0, i) + L.map(fold).join('\r\n') + '\r\n' + text.slice(i));
  }
  // fields: { title, allDay, start: Date, end: Date (last day for all-day), repeat, until: Date|null, remind: minutes|null, place, notes }
  function save(f, uid) {
    var old = uid && ownEvent(uid), id = uid || Date.now().toString(36) + Math.random().toString(36).slice(2, 10) + '@uiohjo-os';
    var wall = wallOf(f.allDay ? +midnight(f.start) : +f.start, 'local');
    var len = f.allDay ? wallOf(+midnight(f.end), 'local') - wall + DAY : f.end - f.start;
    if (!(len >= (f.allDay ? DAY : 0))) return Promise.reject(new Error('The end is before the start.'));
    var r = '';
    if (f.repeat === 'custom') r = old && old.rule ? old.rule.text : '';
    else if (f.repeat) r = 'FREQ=' + f.repeat.toUpperCase() + (f.until ? ';UNTIL=' + (f.allDay ? dateOnly(wallOf(+f.until, 'local')) : stamp(+addDays(f.until, 1) - 1000, true)) : '');
    var ex = [];
    // Skipped dates move with the series.
    if (old && r && old.rule) ex = old.ex.map(function (x) { return (x.day ? x.wall + (old.allDay ? 0 : old.at.wall % DAY) : wallOf(toMs(x.wall, x.tz), old.tz)) + wall - old.at.wall; });
    return put({ uid: id, wall: wall, len: len, allDay: f.allDay, rule: r, ex: ex, title: f.title.trim() || '(No title)', place: f.place, notes: f.notes, alarm: f.remind === null || f.remind === undefined ? null : (f.allDay ? 540 - f.remind : -f.remind) * 6e4 }).then(function () { return id; });
  }
  // With `start`, only that date of a repeating event goes.
  function remove(uid, start) {
    var e = ownEvent(uid);
    if (!e) return Promise.resolve(false);
    if (!start) return write(OWN, without(ownText(), uid)).then(function () { return true; });
    var ex = e.ex.map(function (x) { return x.day ? x.wall : wallOf(toMs(x.wall, x.tz), e.tz); }).concat(wallOf(+start, e.tz));
    return put({ uid: uid, wall: e.at.wall, tz: e.tz, len: e.len, allDay: e.allDay, rule: e.rule ? e.rule.text : '', ex: ex, title: e.title, place: e.place, notes: e.notes, alarm: e.alarm }).then(function () { return true; });
  }
  // mode: 'replace' or 'keep' when a calendar with that name is there already; without it the result is { exists: name }.
  function importText(text, name, mode) {
    return Promise.resolve().then(function () {
      var data = parse(text);
      name = (data.name || nameOf('/' + (name || '')) || 'Calendar').replace(/[\/\\\x00-\x1f]+/g, ' ').trim().slice(0, 80) || 'Calendar';
      var p = DIR + '/' + name + '.ics';
      if (p === OWN || (FS.exists(p) && mode !== 'replace')) {
        if (FS.exists(p) && p !== OWN && !mode) return { exists: name };
        p = FS.uniqueName(DIR, name + (p === OWN ? ' (imported)' : '') + '.ics');
      }
      return write(p, text).then(function () { return { name: nameOf(p), count: data.events.length }; });
    });
  }
  function fetchLink(url) {
    if (!OS.security.checkPermission('calendar', 'web')) return Promise.reject(new Error('Calendar can\u2019t use the internet. You can allow it in Storefront.'));
    url = String(url).trim().replace(/^webcals?:\/\//i, 'https://');
    if (!/^https?:\/\/[^\s/]+/i.test(url)) return Promise.reject(new Error('Enter the full link, starting with https:// or webcal://.'));
    return fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).then(function (r) {
      if (!r.ok) throw new Error('The site answered with an error (' + r.status + ').');
      return r.text();
    }, function () { throw new Error('Your browser couldn\u2019t read that link. Many calendar sites don\u2019t let other sites open their links. Download the .ics file there, then use Import file.'); });
  }

  // ===================== Shared views =====================
  function whenText(e, day) {
    if (e.allDay) return 'All day';
    var a = +midnight(day), b = +addDays(day, 1);
    if (e.start < a && e.end >= b) return 'All day';
    if (e.start < a) return 'Until ' + timeText(e.end);
    if (+e.end === +e.start) return timeText(e.start);
    return e.end > b ? 'From ' + timeText(e.start) : timeText(e.start) + ' \u2013 ' + timeText(e.end);
  }
  function month(el, o) {
    var had = el.contains(document.activeElement), today = dayKey(new Date()), m = o.month, sel = o.selected ? dayKey(o.selected) : '';
    var first = OS.time.weekStart(), lead = (new Date(m.getFullYear(), m.getMonth(), 1).getDay() - first + 7) % 7, n = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
    var list = events(new Date(m.getFullYear(), m.getMonth(), 1), new Date(m.getFullYear(), m.getMonth() + 1, 1));
    el.textContent = '';
    for (var i = 0; i < 7; i++) { var w = h('span', 'byog-os-cal-dow', new Date(2024, 0, 7 + first + i).toLocaleDateString(OS.time.locale(), { weekday: o.big ? 'short' : 'narrow' })); w.setAttribute('aria-hidden', 'true'); el.appendChild(w); }
    for (var j = 0; j < lead; j++) el.appendChild(h('span', 'byog-os-cal-day is-blank'));
    var tabDay = sel.slice(0, 7) === dayKey(m).slice(0, 7) ? sel : today.slice(0, 7) === dayKey(m).slice(0, 7) ? today : dayKey(new Date(m.getFullYear(), m.getMonth(), 1));
    for (var d = 1; d <= n; d++) (function (date) {
      var key = dayKey(date), evs = onDay(list, date), c = btn('byog-os-cal-day');
      c.setAttribute('data-date', key); c.tabIndex = key === tabDay ? 0 : -1;
      c.appendChild(h('span', 'byog-os-cal-num', String(date.getDate())));
      c.setAttribute('aria-label', date.toLocaleDateString(OS.time.locale(), { weekday: 'long', month: 'long', day: 'numeric' }) + (evs.length ? ', ' + evs.length + (evs.length === 1 ? ' event' : ' events') : ''));
      var free = OS.world ? OS.world.holidays(key) : [];
      if (free.length) { c.classList.add('is-holiday'); c.setAttribute('aria-label', c.getAttribute('aria-label') + ', ' + free.join(', ')); if (o.big) c.appendChild(h('span', 'byog-os-cal-free', free[0])); }
      if (key === today) { c.classList.add('is-today'); c.setAttribute('aria-current', 'date'); }
      if (sel) { c.classList.toggle('is-selected', key === sel); c.setAttribute('aria-pressed', String(key === sel)); }
      var dots = h('span', 'byog-os-cal-dots');
      evs.slice(0, 3).forEach(function (e) { var s = h('i'); s.style.setProperty('--cal', e.color); dots.appendChild(s); });
      c.appendChild(dots);
      if (o.big) evs.slice(0, evs.length > 3 ? 2 : 3).concat(evs.length > 3 ? [null] : []).forEach(function (e) {
        var s = h('span', 'byog-os-cal-chip', e ? e.title : '+' + (evs.length - 2) + ' more');
        if (e) s.style.setProperty('--cal', e.color); else s.classList.add('is-more');
        c.appendChild(s);
      });
      c.addEventListener('click', function () { o.onSelect(date); });
      if (o.onOpen) c.addEventListener('dblclick', function () { o.onOpen(date); });
      el.appendChild(c);
      if (had && key === tabDay) c.focus({ preventScroll: true });
    })(new Date(m.getFullYear(), m.getMonth(), d));
    el.onkeydown = function (e) {
      var at = fromKey(e.target.getAttribute && e.target.getAttribute('data-date')), step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key], to;
      if (!at || e.altKey || e.ctrlKey || e.metaKey) return;
      if (step) to = addDays(at, step);
      else if (e.key === 'PageUp' || e.key === 'PageDown') { var x = e.key === 'PageUp' ? -1 : 1; to = new Date(at.getFullYear(), at.getMonth() + x, Math.min(at.getDate(), new Date(at.getFullYear(), at.getMonth() + x + 1, 0).getDate())); }
      if (to) { e.preventDefault(); o.onSelect(to); }
    };
  }
  function agenda(el, day, onPick, empty) {
    var list = onDay(events(midnight(day), addDays(day, 1)), day);
    el.textContent = '';
    var free = OS.world ? OS.world.holidays(dayKey(day)) : [], sky = OS.world && OS.world.day(dayKey(day));
    free.forEach(function (x) { el.appendChild(h('p', 'byog-os-cal-holiday', x)); });
    if (sky) { var s = h('p', 'byog-os-cal-sky'); s.appendChild(OS.world.sym(sky.icon)); s.appendChild(h('span', '', sky.text + ', ' + sky.hi + ' / ' + sky.lo)); el.appendChild(s); }
    if (!list.length) el.appendChild(h('p', 'byog-os-cal-none', empty || 'Nothing planned.'));
    list.forEach(function (e) {
      var b = btn('byog-os-cal-item'); b.style.setProperty('--cal', e.color);
      b.appendChild(h('strong', '', e.title));
      b.appendChild(h('span', '', whenText(e, day) + (e.place ? ' \u00b7 ' + e.place : '')));
      b.addEventListener('click', function () { if (onPick) onPick(e); else OS.registry.open('calendar', { date: dayKey(day), uid: e.uid, start: +e.start }); });
      el.appendChild(b);
    });
  }

  // ===================== Desktop widget =====================
  var widgets = [];
  function fillWidget(body) {
    var now = new Date(), grid = h('div', 'byog-os-w-cal-grid'), ag = h('div', 'byog-os-cal-agenda');
    body.textContent = '';
    body.appendChild(h('div', 'byog-os-w-cal-month', now.toLocaleDateString(OS.time.locale(), { month: 'long', year: 'numeric' })));
    month(grid, { month: now, onSelect: function (d) { OS.registry.open('calendar', { date: dayKey(d) }); } });
    body.appendChild(grid); body.appendChild(ag);
    agenda(ag, now, null, 'Nothing planned today.');
  }
  function widget(body) { widgets = widgets.filter(function (w) { return w.isConnected; }); widgets.push(body); fillWidget(body); }

  // ===================== Reminders (only while the desktop is open) =====================
  function fired() { try { return JSON.parse(localStorage.getItem(FIRED_KEY)) || {}; } catch (e) { return {}; } }
  function remind() {
    if (!document.body.classList.contains('byog-os-desk')) return;
    var now = Date.now(), own = calendars()[0];
    if (!own.on || !OS.tasks.on('reminders')) return;
    expand(own, now - DAY, now + 8 * DAY).forEach(function (e) {
      if (e.alarm === null || +e.start + e.alarm > now) return;
      if (now > Math.max(+e.end, +e.start + 9e5)) return; // over: a late reminder helps nobody
      var done = fired(), key = e.uid + '@' + (+e.start + e.alarm);
      if (done[key]) return;
      Object.keys(done).forEach(function (k) { if (done[k] < now - 14 * DAY) delete done[k]; });
      done[key] = now;
      try { localStorage.setItem(FIRED_KEY, JSON.stringify(done)); } catch (x) {}
      var same = dayKey(e.start) === dayKey(new Date());
      OS.notify.push({ appId: 'calendar', priority: 'high', title: e.title, body: (same ? 'Today' : e.start.toLocaleDateString(OS.time.locale(), { weekday: 'long', month: 'short', day: 'numeric' })) + (e.allDay ? '' : ', ' + timeText(e.start)) + (e.place ? ' \u00b7 ' + e.place : ''), actions: [{ label: 'Open Calendar', open: 'calendar', args: { date: dayKey(e.start) } }] });
    });
  }

  OS.tasks.add({ id: 'reminders', title: 'Calendar reminders', note: function () { return 'Checks for due reminders every 20 seconds.'; } });
  var last = '', today = dayKey(new Date());
  function changed() {
    widgets = widgets.filter(function (w) { if (w.isConnected) fillWidget(w); return w.isConnected; });
    OS.events.emit('calendar:changed', {});
    remind();
  }
  function check() { // Files changes often; only a change to a calendar matters here
    var now = FS.exists(DIR) ? FS.list(DIR).map(function (n) { return n.path + '|' + n.mtime + '|' + (n.data || '').length; }).join('\n') : '';
    if (now !== last) { last = now; changed(); }
  }
  FS.ready(function () { check(); FS.watch(check); setInterval(function () { remind(); if (dayKey(new Date()) !== today) { today = dayKey(new Date()); changed(); } }, 20000); setTimeout(remind, 3000); });
  OS.events.on('world:change', function () { widgets = widgets.filter(function (w) { if (w.isConnected) fillWidget(w); return w.isConnected; }); });
  ['calendar.hidden', 'clock24', 'region.format', 'region.weekStart'].forEach(function (k) { P.watch(k, changed); });

  // ===================== The app =====================
  function buildApp(app, api) {
    var sel = midnight(new Date()), view = new Date(sel.getFullYear(), sel.getMonth(), 1);
    var root = h('div', 'byog-os-app byog-os-calapp'), bar = h('div', 'byog-os-toolbar'), side = h('aside', 'byog-os-calapp-side'), grid = h('div', 'byog-os-cal-grid is-big'), day = h('section', 'byog-os-calapp-day');
    var bNew = btn('byog-os-btn', '+ New event'), bPrev = btn('byog-os-tool', '\u2039', 'Previous month'), bNext = btn('byog-os-tool', '\u203a', 'Next month'), bToday = btn('byog-os-tool', 'Today'), title = h('h2', 'byog-os-calapp-title');
    bNew.id = 'byog-os-calapp-new'; title.setAttribute('aria-live', 'polite');
    [bNew, bToday, bPrev, bNext, title].forEach(function (x) { bar.appendChild(x); });
    var dayTitle = h('h3'), ag = h('div', 'byog-os-cal-agenda');
    day.appendChild(dayTitle); day.appendChild(ag);
    var main = h('div', 'byog-os-calapp-main'); main.appendChild(grid); main.appendChild(day);
    var row = h('div', 'byog-os-calapp-row'); row.appendChild(side); row.appendChild(main);
    root.appendChild(bar); root.appendChild(row); app.body.appendChild(root);

    var file = h('input'); file.type = 'file'; file.accept = '.ics,text/calendar'; file.hidden = true; file.id = 'byog-os-calapp-file';
    side.appendChild(h('h3', '', 'Calendars'));
    var cals = h('div', 'byog-os-calapp-list'); side.appendChild(cals);
    [['Import file', function () { file.click(); }], ['From a link', link], ['Save a copy', function () { OS.appKit.download({ path: '/My calendar.ics', mime: 'text/calendar', data: ownText() }); }]].forEach(function (x) {
      var b = btn('byog-os-btn byog-os-btn--ghost', x[0]); b.addEventListener('click', x[1]); side.appendChild(b);
    });
    side.appendChild(file);
    side.appendChild(h('p', 'byog-os-calapp-note', 'Imported calendars are read-only copies. Reminders appear while this desktop is open.'));

    function paint() {
      title.textContent = view.toLocaleDateString(OS.time.locale(), { month: 'long', year: 'numeric' });
      month(grid, { month: view, selected: sel, big: true, onSelect: pickDay, onOpen: function (d) { pickDay(d); edit(null); } });
      dayTitle.textContent = sel.toLocaleDateString(OS.time.locale(), { weekday: 'long', month: 'long', day: 'numeric' });
      agenda(ag, sel, details);
      cals.textContent = '';
      calendars().forEach(function (c) {
        var r = h('div', 'byog-os-calapp-cal'), l = h('label'), i = h('input'), s = h('i');
        i.type = 'checkbox'; i.checked = c.on; s.style.setProperty('--cal', c.color);
        i.addEventListener('change', function () { var x = P.get('calendar.hidden', []).filter(function (n) { return n !== c.name; }); if (!i.checked) x.push(c.name); P.set('calendar.hidden', x); });
        l.appendChild(i); l.appendChild(s); l.appendChild(h('span', '', c.name + (c.bad ? ' (can\u2019t be read)' : ''))); r.appendChild(l);
        if (!c.own) {
          var x = btn('byog-os-tool', '\u00d7', 'Remove ' + c.name); x.title = 'Remove';
          x.addEventListener('click', function () { FS.trash([c.path]).then(function () { api.notify('Calendar removed', c.name + ' is in the trash in Files.', OS.icons.calendar); }).catch(oops); });
          r.appendChild(x);
        }
        cals.appendChild(r);
      });
    }
    function pickDay(d) { sel = midnight(d); view = new Date(d.getFullYear(), d.getMonth(), 1); paint(); }
    function shift(n) { view = new Date(view.getFullYear(), view.getMonth() + n, 1); paint(); }
    function oops(e) { ask({ title: 'That didn\u2019t work', text: e && e.message || String(e), choices: [{ id: 'ok', label: 'OK', primary: true }] }); }
    function ask(o) { return OS.appKit.dialog(app, o); }
    function link() {
      ask({ title: 'Add a calendar from a link', text: 'This downloads the calendar once. It won\u2019t update by itself, and the link isn\u2019t saved.', value: '', ok: 'Add' }).then(function (u) {
        if (u) return fetchLink(u).then(function (t) { return bring(t, new URL(u.trim()).hostname); });
      }).catch(oops);
    }
    function bring(text, name) {
      return importText(text, name).then(function (r) {
        if (!r.exists) return r;
        return ask({ title: r.exists + ' is already here', text: 'Replace it with this version, or keep both?', choices: [{ id: 'replace', label: 'Replace', primary: true }, { id: 'keep', label: 'Keep both' }, { id: 'cancel', label: 'Cancel' }] })
          .then(function (c) { return c === 'cancel' ? null : importText(text, name, c); });
      }).then(function (r) { if (r) api.notify('Calendar added', r.name + ': ' + r.count + (r.count === 1 ? ' event.' : ' events.'), OS.icons.calendar); }).catch(oops);
    }
    function details(e) {
      if (e.own && ownEvent(e.uid)) { edit(e); return; }
      ask({ title: e.title, text: [e.start.toLocaleDateString(OS.time.locale(), { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }) + ', ' + whenText(e, e.start), e.place, e.notes, 'From ' + e.calendar + ' (read-only)'].filter(Boolean).join('\n'), choices: [{ id: 'ok', label: 'Close', primary: true }] });
    }

    // ----- the event form -----
    function edit(e) {
      var src = e && ownEvent(e.uid), old = root.parentNode.querySelector('.byog-os-dlg'); if (old) old.remove();
      var back = h('div', 'byog-os-dlg'), f = h('form', 'byog-os-dlg-card byog-os-calform');
      f.setAttribute('role', 'dialog'); f.setAttribute('aria-modal', 'true'); f.setAttribute('aria-label', e ? 'Edit event' : 'New event');
      f.appendChild(h('h3', '', e ? 'Edit event' : 'New event'));
      function field(label, el, id, cls) { var l = h('label', cls || '', null); l.appendChild(h('span', '', label)); el.id = 'byog-os-calform-' + id; l.appendChild(el); f.appendChild(l); return el; }
      function input(type, v) { var i = h('input', type === 'checkbox' ? '' : 'byog-os-input'); i.type = type; if (type === 'checkbox') i.checked = v; else i.value = v; return i; }
      function select(opts, v) { var s = h('select', 'byog-os-input'); opts.forEach(function (o) { var x = h('option', '', o[1]); x.value = o[0]; s.appendChild(x); }); s.value = v; return s; }
      var s0, e0;
      if (src) { // the whole series is edited, so show its first date
        s0 = new Date(toMs(src.at.wall, src.tz)); e0 = src.allDay ? new Date(toMs(src.at.wall + src.len - DAY, 'local')) : new Date(+s0 + src.len);
      } else { var n = new Date(); s0 = new Date(sel.getFullYear(), sel.getMonth(), sel.getDate(), dayKey(sel) === dayKey(n) ? Math.min(22, n.getHours() + 1) : 9); e0 = new Date(+s0 + 36e5); }
      var hm = function (d) { return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
      var simple = src && src.rule && /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(;UNTIL=[^;]+)?$/i.exec(src.rule.text);
      var name = field('Title', input('text', src ? src.title : ''), 'title'); name.maxLength = 200;
      var all = field('All day', input('checkbox', !!src && src.allDay), 'allday', 'is-check');
      var sd = field('Starts', input('date', dayKey(s0)), 'start'), st = input('time', src && src.allDay ? '09:00' : hm(s0)); st.id = 'byog-os-calform-starttime'; st.setAttribute('aria-label', 'Start time'); sd.parentNode.appendChild(st);
      var ed = field('Ends', input('date', dayKey(e0)), 'end'), et = input('time', src && src.allDay ? '10:00' : hm(e0)); et.id = 'byog-os-calform-endtime'; et.setAttribute('aria-label', 'End time'); ed.parentNode.appendChild(et);
      sd.required = ed.required = true;
      var rep = field('Repeat', select([['', 'Never'], ['daily', 'Every day'], ['weekly', 'Every week'], ['monthly', 'Every month'], ['yearly', 'Every year']].concat(src && src.rule && !simple ? [['custom', 'Custom (kept as it is)']] : []), src && src.rule ? (simple ? simple[1].toLowerCase() : 'custom') : ''), 'repeat');
      var until = field('Repeat until (optional)', input('date', simple && src.rule.until ? dayKey(new Date(toMs(src.rule.until.wall, src.rule.until.tz))) : ''), 'until');
      var mins = src && src.alarm !== null ? Math.round(-src.alarm / 6e4) + (src.allDay ? 540 : 0) : '';
      var opts = [['', 'None'], ['0', 'At the start (9:00 for all-day events)'], ['10', '10 minutes before'], ['60', '1 hour before'], ['1440', '1 day before']];
      if (mins !== '' && !opts.some(function (o) { return o[0] === String(mins); })) opts.push([String(mins), mins + ' minutes before']);
      var rem = field('Reminder', select(opts, src ? String(mins) : P.get('calendar.remind')), 'remind');
      var place = field('Place', input('text', src ? src.place : ''), 'place');
      var notes = h('textarea', 'byog-os-input'); notes.value = src ? src.notes : ''; field('Notes', notes, 'notes');
      if (src && src.rule) f.appendChild(h('p', '', 'Changes apply to every repeat.'));
      var err = h('p', 'byog-os-calform-err'); err.setAttribute('role', 'alert'); f.appendChild(err);
      var acts = h('div', 'byog-os-dlg-actions'), ok = btn('byog-os-btn', 'Save'), no = btn('byog-os-btn byog-os-btn--ghost', 'Cancel'); ok.type = 'submit';
      acts.appendChild(ok); acts.appendChild(no);
      if (src) { var del = btn('byog-os-btn byog-os-btn--danger', 'Delete'); del.addEventListener('click', function () { drop(e, src); }); acts.appendChild(del); }
      f.appendChild(acts); back.appendChild(f); app.body.appendChild(back);
      function show() { st.hidden = et.hidden = all.checked; until.parentNode.hidden = !rep.value || rep.value === 'custom'; }
      all.addEventListener('change', show); rep.addEventListener('change', show); show();
      // Moving the start moves the end with it.
      var gap = 0;
      function at(d, t) { var x = fromKey(d.value), m = /^(\d\d):(\d\d)/.exec(t.value); if (!x) return null; if (!all.checked) { if (!m) return null; x.setHours(+m[1], +m[2]); } return x; }
      function measure() { var a = at(sd, st), b = at(ed, et); if (a && b && b >= a) gap = b - a; }
      function follow() { var a = at(sd, st); if (!a) return; var b = new Date(+a + gap); ed.value = dayKey(b); if (!all.checked) et.value = hm(b); }
      measure(); [ed, et, all].forEach(function (x) { x.addEventListener('change', measure); }); [sd, st].forEach(function (x) { x.addEventListener('change', follow); });
      function close() { back.remove(); var c = grid.querySelector('[tabindex="0"]'); if (c) c.focus({ preventScroll: true }); }
      no.addEventListener('click', close);
      f.addEventListener('keydown', function (x) { if (x.key === 'Escape') { x.preventDefault(); x.stopPropagation(); close(); } });
      f.addEventListener('submit', function (x) {
        x.preventDefault();
        var a = at(sd, st), b = at(ed, et);
        if (!a || !b) { err.textContent = 'Fill in the dates and times.'; return; }
        ok.disabled = true;
        save({ title: name.value, allDay: all.checked, start: a, end: b, repeat: rep.value, until: until.parentNode.hidden ? null : fromKey(until.value), remind: rem.value === '' ? null : +rem.value, place: place.value.trim(), notes: notes.value.trim() }, src ? src.uid : undefined)
          .then(function () { if (!src || !src.rule) { sel = midnight(a); view = new Date(a.getFullYear(), a.getMonth(), 1); } close(); paint(); })
          .catch(function (z) { ok.disabled = false; err.textContent = z && z.message || String(z); });
      });
      name.focus({ preventScroll: true });
      function drop(ev, s) {
        ask(s.rule ? { title: 'Delete ' + ev.title + '?', text: 'It repeats.', choices: [{ id: 'one', label: 'Only ' + ev.start.toLocaleDateString(OS.time.locale(), { month: 'short', day: 'numeric' }), primary: true }, { id: 'all', label: 'Every repeat', danger: true }, { id: 'cancel', label: 'Cancel' }] }
          : { title: 'Delete ' + ev.title + '?', choices: [{ id: 'all', label: 'Delete', danger: true }, { id: 'cancel', label: 'Cancel' }] })
          .then(function (c) { if (c !== 'cancel') return remove(ev.uid, c === 'one' ? ev.start : null).then(close); }).catch(oops);
      }
    }

    bNew.addEventListener('click', function () { edit(null); });
    bPrev.addEventListener('click', function () { shift(-1); }); bNext.addEventListener('click', function () { shift(1); });
    bToday.addEventListener('click', function () { pickDay(new Date()); });
    file.addEventListener('change', function () { var x = file.files && file.files[0]; file.value = ''; if (x) x.text().then(function (t) { return bring(t, x.name); }).catch(oops); });
    OS.events.on('calendar:changed', function () { if (app.open) paint(); });
    OS.events.on('world:change', function () { if (app.open) paint(); });
    if (window.ResizeObserver) new ResizeObserver(function (r) { var w = r[0].contentRect.width; root.classList.toggle('is-narrow', w < 720); root.classList.toggle('is-phone', w < 480); }).observe(root);
    app.onOpen = function () { FS.ready(paint); };
    app.onArg = function (a) {
      if (!a) return;
      FS.ready(function () {
        if (fromKey(a.date)) pickDay(fromKey(a.date));
        if (a.create) edit(null);
        if (a.uid) { var e = onDay(events(midnight(sel), addDays(sel, 1)), sel).filter(function (x) { return x.uid === a.uid && (!a.start || +x.start === a.start); })[0]; if (e) details(e); }
        if (a.path && a.path.indexOf(DIR + '/') !== 0 && FS.get(a.path)) bring(textOf(FS.get(a.path)), a.path);
      });
    };
    FS.ready(paint);
  }
  OS.registry.register({ id: 'calendar', title: 'Calendar', icon: OS.icons.calendar, w: 960, h: 640, minW: 320, mimeTypes: ['text/calendar'],
    settings: [
      { key: 'calendar.remind', label: 'Reminder for new events', options: [['', 'None'], ['0', 'When it starts'], ['10', '10 minutes before'], ['60', '1 hour before'], ['1440', '1 day before']] },
      { key: 'region.weekStart', label: 'First day of the week', options: [['sunday', 'Sunday'], ['monday', 'Monday'], ['saturday', 'Saturday']] }
    ],
    keywords: 'events agenda appointments schedule reminders ics month date', build: buildApp });

  OS.calendar = Object.freeze({ events: events, save: save, remove: remove, importText: importText, parse: parse, month: month, agenda: agenda, widget: widget, remind: remind, dayKey: dayKey });
})();
