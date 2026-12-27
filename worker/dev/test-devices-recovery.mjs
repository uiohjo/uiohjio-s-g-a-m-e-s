// Tests for signed-in devices and recovery codes: node worker/dev/test-devices-recovery.mjs
// OLD_WORKER=<path of an earlier index.js> also runs that Worker on the new tables.
import worker, { deviceName, cleanCode } from '../src/index.js';
import { makeD1 } from './d1-shim.mjs';

const ORIGIN = 'https://sueur.info';
const GH = 'https://uiohjo.github.io';
const make = (o) => ({ DB: makeD1(':memory:', o), ALLOWED_ORIGINS: ORIGIN + ',' + GH });
let env = make(), W = worker, pass = 0, fail = 0;
const check = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
async function call(method, path, { body, cookie, bearer, origin = ORIGIN, ip = '9.9.9.9', ua } = {}) {
  const headers = { 'CF-Connecting-IP': ip, Origin: origin };
  if (cookie) headers.Cookie = cookie;
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  if (ua) headers['User-Agent'] = ua;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await W.fetch(new Request('https://api.sueur.info' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  return { status: res.status, json: await res.json().catch(() => null), cookie: (res.headers.get('Set-Cookie') || '').split(';')[0] };
}
const one = (sql, ...a) => env.DB.raw.prepare(sql).get(...a);
const me = async (cookie) => (await call('GET', '/me', { cookie })).json.user;
const PW = 'password one';

// ---------- names ----------
const UA = { 'Safari on iPhone': IPHONE, 'Chrome on Windows': WIN, 'Edge on Windows': WIN + ' Edg/140.0', 'Firefox on Linux': 'Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0',
  'Safari on Mac': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15', 'Chrome on iPhone': IPHONE.replace('Version/18.0', 'CriOS/140.0'),
  'Chrome on Android': 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 'Unknown device': '' };
for (const [name, ua] of Object.entries(UA)) check('device name ' + name, deviceName(ua) === name, deviceName(ua));

// ---------- devices ----------
let r = await call('POST', '/signup', { body: { username: 'Ann', password: PW }, ua: IPHONE });
const phone = r.cookie;
r = await call('POST', '/login', { body: { username: 'ann', password: PW }, ua: WIN });
const pc = r.cookie;
await call('POST', '/signup', { body: { username: 'bob', password: PW }, ua: WIN }).then((x) => { r = x; });
const bob = r.cookie;
check('me lists the features', JSON.stringify((await call('GET', '/me')).json) === '{"user":null,"features":["devices","recovery","people"]}');
check('no session -> 401', (await call('GET', '/sessions')).status === 401 && (await call('POST', '/sessions/revoke', { body: { id: 'a'.repeat(24) } })).status === 401);
r = await call('GET', '/sessions', { cookie: phone, ua: IPHONE });
const list = r.json.sessions;
check('lists this account\u2019s two devices, this one first', list.length === 2 && list[0].current && list[0].name === 'Safari on iPhone' && !list[1].current && list[1].name === 'Chrome on Windows', list);
check('a device has nothing but these fields', list.every((d) => Object.keys(d).sort().join() === 'createdAt,current,id,lastSeen,name'), list);
const bobId = (await call('GET', '/sessions', { cookie: bob })).json.sessions[0].id;
r = await call('POST', '/sessions/revoke', { cookie: phone, body: { id: bobId } });
check('cannot end another account\u2019s session', (await me(bob))?.username === 'bob', r);
check('cannot end this device this way', (await call('POST', '/sessions/revoke', { cookie: phone, body: { id: list[0].id } })).status === 400 && !!(await me(phone)));
for (const id of ['', '%', list[1].id.slice(0, 8), list[1].id + 'a', 5, null]) check('bad id ' + JSON.stringify(id) + ' -> 400', (await call('POST', '/sessions/revoke', { cookie: phone, body: { id } })).status === 400);
check('refused from another origin', (await call('POST', '/sessions/revoke', { cookie: phone, body: { id: list[1].id }, origin: 'null' })).status === 403 && !!(await me(pc)));
r = await call('POST', '/sessions/revoke', { cookie: phone, body: { id: list[1].id } });
check('ends one device', r.status === 200 && (await me(pc)) === null && !!(await me(phone)), r);
check('the ended device gets 401', (await call('GET', '/desktop', { cookie: pc })).status === 401);
check('its device row goes too', one('SELECT COUNT(*) n FROM session_devices').n === 2);
// last used: at most once an hour
const set = (t) => env.DB.raw.prepare("UPDATE session_devices SET last_seen = ? WHERE name = 'Safari on iPhone'").run(t);
const at = () => one("SELECT last_seen n FROM session_devices WHERE name = 'Safari on iPhone'").n;
const T = Math.floor(Date.now() / 1000);
set(T - 600); await call('GET', '/me', { cookie: phone, ua: IPHONE }); check('not written again within the hour', at() === T - 600);
set(T - 4000); await call('GET', '/me', { cookie: phone, ua: IPHONE }); check('written after an hour', at() >= T);
// a session from before the tables
env.DB.raw.prepare('DELETE FROM session_devices').run();
r = await call('POST', '/login', { body: { username: 'ann', password: PW }, ua: WIN }); const pc2 = r.cookie;
r = await call('GET', '/sessions', { cookie: pc2, ua: WIN });
check('an older session is listed as unknown', r.json.sessions.length === 2 && r.json.sessions[1].name === 'Unknown device' && r.json.sessions[1].lastSeen === null, r.json);
await call('GET', '/me', { cookie: phone, ua: IPHONE });
check('and gets its name when it is used', (await call('GET', '/sessions', { cookie: pc2, ua: WIN })).json.sessions[1].name === 'Safari on iPhone');
// signing in again in the same browser
r = await call('POST', '/login', { cookie: pc2, body: { username: 'ann', password: PW }, ua: WIN });
check('signing in again replaces this browser\u2019s session', one("SELECT COUNT(*) n FROM sessions WHERE user_id = (SELECT id FROM users WHERE username_lower = 'ann')").n === 2 && (await me(pc2)) === null && !!(await me(r.cookie)));
check('a wrong password leaves it alone', (await call('POST', '/login', { cookie: r.cookie, body: { username: 'ann', password: 'wrong wrong' } })).status === 401 && !!(await me(r.cookie)));

// ---------- recovery codes ----------
check('no session -> 401 (codes)', (await call('GET', '/recovery')).status === 401 && (await call('POST', '/recovery/create', { body: { password: PW } })).status === 401);
r = await call('GET', '/recovery', { cookie: phone });
check('none at first', JSON.stringify(r.json) === '{"total":0,"left":0,"createdAt":null}', r.json);
r = await call('POST', '/recovery/create', { cookie: phone, body: { password: 'wrong wrong' } });
check('making codes needs the password', r.status === 401 && r.json.error === 'Password is wrong.' && one('SELECT COUNT(*) n FROM recovery_codes').n === 0, r);
r = await call('POST', '/recovery/create', { cookie: phone, body: { password: PW } });
const first = r.json.codes;
check('ten different codes', first.length === 10 && new Set(first).size === 10 && first.every((c) => /^([0-9A-HJKMNP-TV-Z]{4}-){3}[0-9A-HJKMNP-TV-Z]{4}$/.test(c)), first);
const dump = JSON.stringify(env.DB.raw.prepare('SELECT * FROM recovery_codes').all());
check('the database has no code', !first.some((c) => dump.includes(c) || dump.includes(cleanCode(c))));
check('typed loosely', cleanCode(' ' + first[0].toLowerCase().replace(/-/g, ' ')) === first[0].replace(/-/g, '') && cleanCode('oOiI-lL00-0000-0000') === '0011110000000000' && cleanCode('') === '' && cleanCode({}) === '');
const rec = (o, x) => call('POST', '/recover', { ip: '5.5.5.5', body: { username: 'ann', code: first[0], newPassword: 'password two', ...o }, ...x });
const wrong = [await rec({ code: 'AAAA-AAAA-AAAA-AAAA' }), await rec({ username: 'nobody' }), await rec({ username: 'bob' }), await rec({ code: '' }), await rec({ code: null }), await rec({ username: 7 })];
check('wrong code, unknown name and another name all look the same', wrong.every((w) => w.status === 401 && w.json.error === wrong[0].json.error && !w.cookie), wrong);
check('a short new password does not use the code up', (await rec({ newPassword: 'short' })).status === 400 && one('SELECT COUNT(*) n FROM recovery_codes WHERE used_at IS NOT NULL').n === 0);
check('refused from a game', (await rec({}, { origin: 'null' })).status === 403);
for (let i = 0; i < 6; i++) await call('POST', '/login', { body: { username: 'ann', password: 'wrong wrong' }, ip: '6.6.6.6' });
check('locked out by wrong passwords', (await call('POST', '/login', { body: { username: 'ann', password: PW }, ip: '7.7.7.7' })).status === 429);
const two = await Promise.all([rec({}, { ua: WIN }), rec({ newPassword: 'password three' }, { ua: WIN })]);
const won = two.filter((x) => x.status === 200);
check('a code works once, also at the same moment', won.length === 1 && won[0].json.user.username === 'Ann', two);
const pw2 = two[0].status === 200 ? 'password two' : 'password three';
check('every other device is signed out', (await me(phone)) === null && (await call('GET', '/sessions', { cookie: won[0].cookie })).json.sessions.length === 1);
check('the old password is gone, the new one works, the lock is lifted', (await call('POST', '/login', { body: { username: 'ann', password: pw2 }, ip: '7.7.7.7' })).status === 200 && (await call('POST', '/login', { body: { username: 'ann', password: PW }, ip: '7.7.7.7' })).status === 401);
check('a used code is refused', (await rec({})).status === 401);
r = await call('GET', '/recovery', { cookie: won[0].cookie });
check('nine left', r.json.total === 10 && r.json.left === 9, r.json);
r = await call('POST', '/recovery/create', { cookie: won[0].cookie, body: { password: pw2 } });
check('a new set cancels the old one', (await rec({ code: first[1] })).status === 401 && one('SELECT COUNT(*) n FROM recovery_codes').n === 10);
const gh = await rec({ code: r.json.codes[0], newPassword: 'password four' }, { origin: GH });
check('works on the GitHub Pages copy', gh.status === 200 && typeof gh.json.token === 'string', gh);
check('bob is untouched', !!(await me(bob)) && (await call('POST', '/login', { body: { username: 'bob', password: PW } })).status === 200);
let last; for (let i = 0; i < 21; i++) last = await rec({ code: 'BBBB-BBBB-BBBB-BBBB' }, { ip: '4.4.4.4' });
check('too many tries -> 429', last.status === 429, last);
check('that does not keep the account\u2019s owner out', (await rec({ code: r.json.codes[1], newPassword: 'password five' }, { ip: '3.3.3.3' })).status === 200);
r = await call('POST', '/login', { body: { username: 'ann', password: 'password five' } });
await call('POST', '/delete-account', { cookie: r.cookie, body: { password: 'password five' } });
check('deleting the account removes its codes and devices', one('SELECT COUNT(*) n FROM recovery_codes').n === 0 && one('SELECT COUNT(*) n FROM session_devices').n === one('SELECT COUNT(*) n FROM sessions').n);

// ---------- the new Worker on a database without the new tables ----------
env = make({ devices: false, people: false });
r = await call('POST', '/signup', { body: { username: 'cat', password: PW } });
const cat = r.cookie;
check('without the tables: accounts still work', r.status === 201 && (await me(cat)).username === 'cat' && (await call('POST', '/login', { body: { username: 'cat', password: PW } })).status === 200);
check('without the tables: no features, 404', (await call('GET', '/me')).json.features.length === 0 && (await call('GET', '/sessions', { cookie: cat })).status === 404 && (await call('GET', '/recovery', { cookie: cat })).status === 404 && (await rec({})).status === 404);
check('without the tables: delete works', (await call('POST', '/delete-account', { cookie: cat, body: { password: PW } })).status === 200);

// ---------- going back to the earlier Worker with the tables in place ----------
if (process.env.OLD_WORKER) {
  env = make(); r = await call('POST', '/signup', { body: { username: 'dan', password: PW } }); const dan = r.cookie;
  await call('POST', '/recovery/create', { cookie: dan, body: { password: PW } });
  W = (await import(process.env.OLD_WORKER)).default;
  check('earlier Worker: session, sign-in and sign-out work', !!(await me(dan)) && (await call('POST', '/login', { body: { username: 'dan', password: PW } })).status === 200 && (await call('POST', '/logout', { cookie: dan, body: {} })).status === 200 && (await me(dan)) === null);
  check('earlier Worker: new endpoints are 404', (await call('GET', '/sessions')).status === 404);
  r = await call('POST', '/login', { body: { username: 'dan', password: PW } });
  check('earlier Worker: delete removes everything', (await call('POST', '/delete-account', { cookie: r.cookie, body: { password: PW } })).status === 200 && one('SELECT COUNT(*) n FROM recovery_codes').n === 0 && one('SELECT COUNT(*) n FROM session_devices').n === 0);
}
console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
