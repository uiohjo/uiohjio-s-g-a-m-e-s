// Tests for the account features: node worker/dev/test-account-features.mjs
import worker from '../src/index.js';
import { makeD1 } from './d1-shim.mjs';

const ORIGIN = 'https://sueur.info';
const GH = 'https://uiohjo.github.io';
const env = { DB: makeD1(':memory:'), ALLOWED_ORIGINS: ORIGIN + ',https://www.sueur.info,' + GH };
let pass = 0, fail = 0;
const check = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); };

async function call(method, path, { body, cookie, bearer, origin = ORIGIN, ip = '9.9.9.9', type = 'application/json', raw } = {}) {
  const headers = { 'CF-Connecting-IP': ip };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (bearer) headers.Authorization = 'Bearer ' + bearer;
  if (body !== undefined || raw !== undefined) headers['Content-Type'] = type;
  const res = await worker.fetch(new Request('https://api.sueur.info' + path, { method, headers, body: raw !== undefined ? raw : body === undefined ? undefined : JSON.stringify(body) }), env);
  let json = null; try { json = await res.json(); } catch (e) {}
  const setc = res.headers.get('Set-Cookie') || '';
  return { status: res.status, json, setc, cookie: setc.split(';')[0], headers: res.headers };
}
const me = async (auth) => (await call('GET', '/me', auth)).json.user;
const sessionsOf = (lower) => env.DB.raw.prepare('SELECT COUNT(*) n FROM sessions WHERE user_id = (SELECT id FROM users WHERE username_lower = ?)').get(lower).n;

// ---------- created date ----------
let r = await call('POST', '/signup', { body: { username: 'acct1', password: 'password one' } });
check('signup returns createdAt', r.status === 201 && typeof r.json.user.createdAt === 'number' && r.json.user.createdAt > 1e9, r.json);
const a1 = r.cookie;
r = await call('GET', '/me', { cookie: a1 });
check('me returns createdAt', r.json.user && typeof r.json.user.createdAt === 'number', r.json);
r = await call('POST', '/login', { body: { username: 'acct1', password: 'password one' } });
check('login returns createdAt', r.status === 200 && typeof r.json.user.createdAt === 'number', r.json);
const a1b = r.cookie;
r = await call('POST', '/login', { body: { username: 'acct1', password: 'password one' }, origin: GH });
check('GitHub Pages login returns a bearer token', r.status === 200 && typeof r.json.token === 'string', r.json);
const ghTok = r.json.token;
check('acct1 has 3 sessions', sessionsOf('acct1') === 3, sessionsOf('acct1'));

// ---------- change password ----------
r = await call('POST', '/change-password', { body: { currentPassword: 'password one', newPassword: 'password two' } });
check('change password without session -> 401', r.status === 401, r);
r = await call('POST', '/change-password', { cookie: a1, body: { currentPassword: 'wrong wrong', newPassword: 'password two' } });
check('change password with wrong current password -> 401', r.status === 401 && r.json.error === 'Current password is wrong.', r);
r = await call('POST', '/change-password', { cookie: a1, body: { currentPassword: 'password one', newPassword: 'short' } });
check('change password with short new password -> 400', r.status === 400, r);
r = await call('POST', '/change-password', { cookie: a1, body: { currentPassword: 'password one', newPassword: 'password two' }, origin: 'null' });
check('change password from Origin null -> 403', r.status === 403, r);
r = await call('POST', '/change-password', { cookie: a1, body: { currentPassword: 'password one', newPassword: 'password two' }, origin: 'https://evil.example' });
check('change password from another site -> 403', r.status === 403, r);
r = await call('POST', '/change-password', { cookie: a1, body: { currentPassword: 'password one', newPassword: 'password two' }, type: 'text/plain' });
check('change password non-JSON -> 415', r.status === 415, r);
r = await call('POST', '/change-password', { cookie: a1, raw: '{bad', body: undefined });
check('change password bad JSON -> 400', r.status === 400, r);
check('failed attempts did not change the password', (await call('POST', '/login', { body: { username: 'acct1', password: 'password one' } })).status === 200);
// that login added a session
r = await call('POST', '/change-password', { cookie: a1, body: { currentPassword: 'password one', newPassword: 'password two' } });
check('change password -> 200', r.status === 200 && r.json.ok === true, r);
check('current session kept after change', (await me({ cookie: a1 }))?.username === 'acct1');
check('other sessions ended after change', (await me({ cookie: a1b })) === null && (await me({ bearer: ghTok, origin: GH })) === null);
check('only the current session remains', sessionsOf('acct1') === 1, sessionsOf('acct1'));
r = await call('POST', '/login', { body: { username: 'acct1', password: 'password one' } });
check('old password no longer signs in', r.status === 401, r);
r = await call('POST', '/login', { body: { username: 'acct1', password: 'password two' }, origin: GH });
check('new password signs in', r.status === 200, r);
const ghTok2 = r.json.token;

// change password using GitHub bearer auth
r = await call('POST', '/change-password', { bearer: ghTok2, origin: GH, body: { currentPassword: 'password two', newPassword: 'password three' } });
check('change password with GitHub bearer -> 200', r.status === 200, r);
check('bearer session kept after change', (await me({ bearer: ghTok2, origin: GH }))?.username === 'acct1');
check('cookie session ended by bearer change', (await me({ cookie: a1 })) === null);
r = await call('POST', '/login', { body: { username: 'acct1', password: 'password three' }, origin: GH });
check('password three signs in', r.status === 200, r);

// rate limit
for (let i = 0; i < 5; i++) await call('POST', '/change-password', { bearer: ghTok2, origin: GH, body: { currentPassword: 'bad bad ' + i, newPassword: 'password four' }, ip: '8.8.8.' + i });
r = await call('POST', '/change-password', { bearer: ghTok2, origin: GH, body: { currentPassword: 'password three', newPassword: 'password four' } });
check('change password locked after 5 wrong current passwords (429)', r.status === 429 && r.headers.get('Retry-After'), r);
env.DB.raw.prepare("DELETE FROM auth_attempts WHERE key = 'login-user:acct1'").run();

// ---------- sign out everywhere ----------
r = await call('POST', '/login', { body: { username: 'acct1', password: 'password three' } });
const a1c = r.cookie;
r = await call('POST', '/login', { body: { username: 'acct1', password: 'password three' } });
const a1d = r.cookie;
r = await call('POST', '/signup', { body: { username: 'acct2', password: 'password acct2' } });
const b1 = r.cookie;
check('acct1 has several sessions before logout-all', sessionsOf('acct1') >= 3, sessionsOf('acct1'));
r = await call('POST', '/logout-all', { cookie: a1c, body: {}, origin: 'null' });
check('logout-all from Origin null -> 403', r.status === 403, r);
r = await call('POST', '/logout-all', { bearer: ghTok2, origin: GH, body: {} });
check('logout-all with GitHub bearer -> 200 and clears cookie', r.status === 200 && /Max-Age=0/.test(r.setc), r);
check('logout-all ended every acct1 session', sessionsOf('acct1') === 0 && (await me({ cookie: a1c })) === null && (await me({ cookie: a1d })) === null && (await me({ bearer: ghTok2, origin: GH })) === null);
check('logout-all left other users signed in', (await me({ cookie: b1 }))?.username === 'acct2');
r = await call('POST', '/logout-all', { body: {} });
check('logout-all without session -> 200 (nothing to end)', r.status === 200, r);

// ---------- delete account ----------
r = await call('POST', '/login', { body: { username: 'acct2', password: 'password acct2' }, origin: GH });
const bTok = r.json.token;
r = await call('POST', '/delete-account', { body: { password: 'password acct2' } });
check('delete without session -> 401', r.status === 401, r);
r = await call('POST', '/delete-account', { cookie: b1, body: { password: 'not the password' } });
check('delete with wrong password -> 401', r.status === 401 && r.json.error === 'Password is wrong.', r);
r = await call('POST', '/delete-account', { cookie: b1, body: { password: 'password acct2' }, origin: 'null' });
check('delete from Origin null -> 403', r.status === 403, r);
check('acct2 still exists after failed deletes', !!env.DB.raw.prepare("SELECT id FROM users WHERE username_lower = 'acct2'").get());
// give acct2 cloud data to check it is removed too
const H1 = 's256-' + 'a'.repeat(64);
await call('POST', '/saves/put', { cookie: b1, body: { hash: H1, entries: [['k', 'v']], baseRev: 0 } });
await call('POST', '/shelf/put', { cookie: b1, body: { hash: H1, name: 'g.html', type: 'text/html', data: Buffer.from('<p>hi</p>').toString('base64') } });
r = await call('POST', '/delete-account', { bearer: bTok, origin: GH, body: { password: 'password acct2' } });
check('delete with GitHub bearer and right password -> 200, cookie cleared', r.status === 200 && r.json.ok && /Max-Age=0/.test(r.setc), r);
check('deleted user is gone', !env.DB.raw.prepare("SELECT id FROM users WHERE username_lower = 'acct2'").get());
check('deleted user sessions are gone', (await me({ cookie: b1 })) === null && (await me({ bearer: bTok, origin: GH })) === null);
check('deleted user cloud saves and shelf are gone', env.DB.raw.prepare('SELECT COUNT(*) n FROM cloud_saves').get().n === 0 && env.DB.raw.prepare('SELECT COUNT(*) n FROM shelf_games').get().n === 0);
r = await call('POST', '/login', { body: { username: 'acct2', password: 'password acct2' } });
check('deleted user cannot sign in', r.status === 401, r);
r = await call('POST', '/signup', { body: { username: 'acct2', password: 'password acct2' } });
check('deleted username can be used again', r.status === 201, r);

// cookie-auth delete
r = await call('POST', '/signup', { body: { username: 'acct3', password: 'password acct3' } });
const c3 = r.cookie;
r = await call('POST', '/delete-account', { cookie: c3, body: { password: 'password acct3' } });
check('delete with cookie auth -> 200', r.status === 200 && !env.DB.raw.prepare("SELECT id FROM users WHERE username_lower = 'acct3'").get(), r);

// ---------- cloud saves ----------
r = await call('POST', '/signup', { body: { username: 'saver', password: 'password saver' } });
const s1 = r.cookie;
r = await call('POST', '/login', { body: { username: 'saver', password: 'password saver' }, origin: GH });
const sTok = r.json.token;
r = await call('POST', '/signup', { body: { username: 'other', password: 'password other' } });
const o1 = r.cookie;
const H2 = 's256-' + 'b'.repeat(64);
r = await call('GET', '/saves');
check('list saves without session -> 401', r.status === 401, r);
r = await call('GET', '/saves', { cookie: s1 });
check('list saves empty at first', r.status === 200 && Array.isArray(r.json.saves) && r.json.saves.length === 0, r.json);
r = await call('POST', '/saves/get', { cookie: s1, body: { hash: H2 } });
check('get unknown save -> null', r.status === 200 && r.json.save === null, r.json);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: H2, entries: [['level', '3'], ['score', '900']], baseRev: 0, name: 'game.html' } });
check('put save (cookie) -> rev 1', r.status === 200 && r.json.save.rev === 1, r.json);
r = await call('POST', '/saves/get', { bearer: sTok, origin: GH, body: { hash: H2 } });
check('same save read with GitHub bearer', r.status === 200 && r.json.save && JSON.stringify(r.json.save.entries) === '[["level","3"],["score","900"]]' && r.json.save.rev === 1, r.json);
r = await call('POST', '/saves/get', { cookie: o1, body: { hash: H2 } });
check('another account cannot read it', r.status === 200 && r.json.save === null, r.json);
r = await call('GET', '/saves', { bearer: sTok, origin: GH });
check('list shows the save', r.json.saves.length === 1 && r.json.saves[0].hash === H2 && r.json.saves[0].name === 'game.html', r.json);
r = await call('POST', '/saves/put', { bearer: sTok, origin: GH, body: { hash: H2, entries: [['level', '4']], baseRev: 1 } });
check('update with current rev -> rev 2', r.status === 200 && r.json.save.rev === 2, r.json);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: H2, entries: [['level', '5']], baseRev: 1 } });
check('stale baseRev -> 409 with the stored copy', r.status === 409 && r.json.conflict && r.json.save.rev === 2 && r.json.save.entries[0][1] === '4', r.json);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: H2, entries: [['level', '5']], baseRev: 1, force: true } });
check('force write -> rev 3', r.status === 200 && r.json.save.rev === 3, r.json);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: 'not-a-hash', entries: [], baseRev: 0 } });
check('bad hash -> 400', r.status === 400, r);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: H2, entries: [['x', 5]], baseRev: 3 } });
check('bad entries -> 400', r.status === 400, r);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: H2, entries: [['big', 'x'.repeat(1900000)]], baseRev: 3 } });
check('too-large save -> 413 or 400', r.status === 413 || r.status === 400, r.status);
r = await call('POST', '/saves/put', { body: { hash: H2, entries: [], baseRev: 0 } });
check('put save without session -> 401', r.status === 401, r);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: H2, entries: [], baseRev: 3 }, origin: 'null' });
check('put save from Origin null -> 403', r.status === 403, r);
r = await call('POST', '/saves/get', { cookie: s1, body: { hash: H2 }, origin: 'null' });
check('get save from Origin null -> 403', r.status === 403, r);
r = await call('POST', '/saves/put', { cookie: s1, body: { hash: H2, entries: [], baseRev: 3 }, type: 'text/plain' });
check('put save non-JSON -> 415', r.status === 415, r);
r = await call('GET', '/saves', { cookie: s1, origin: 'null' });
check('GET saves from Origin null gets no CORS headers', !r.headers.get('Access-Control-Allow-Origin'));
r = await call('GET', '/saves', { bearer: sTok, origin: GH });
check('GET saves from GitHub Pages gets CORS', r.headers.get('Access-Control-Allow-Origin') === GH, r.headers.get('Access-Control-Allow-Origin'));

// ---------- shelf ----------
const H3 = 's256-' + 'c'.repeat(64);
const gameHtml = '<!doctype html><title>Shelf game</title><p>hello shelf</p>';
const b64 = Buffer.from(gameHtml).toString('base64');
r = await call('GET', '/shelf');
check('list shelf without session -> 401', r.status === 401, r);
r = await call('POST', '/shelf/put', { cookie: s1, body: { hash: H3, name: 'shelf.html', type: 'text/html', data: b64 } });
check('shelf put (cookie) -> 200', r.status === 200, r);
r = await call('GET', '/shelf', { bearer: sTok, origin: GH });
check('shelf list with GitHub bearer shows it', r.status === 200 && r.json.games.length === 1 && r.json.games[0].name === 'shelf.html' && r.json.games[0].size === gameHtml.length && !('data' in r.json.games[0]), r.json);
r = await call('POST', '/shelf/get', { bearer: sTok, origin: GH, body: { hash: H3 } });
check('shelf get returns the same bytes', r.status === 200 && Buffer.from(r.json.game.data, 'base64').toString() === gameHtml, r.json);
r = await call('POST', '/shelf/get', { cookie: o1, body: { hash: H3 } });
check('another account cannot get it', r.status === 404, r);
r = await call('GET', '/shelf', { cookie: o1 });
check('another account sees an empty shelf', r.json.games.length === 0, r.json);
r = await call('POST', '/shelf/put', { cookie: s1, body: { hash: H3, name: 'renamed.html', type: 'text/html', data: b64 } });
r = await call('GET', '/shelf', { cookie: s1 });
check('putting the same game again updates it, no duplicate', r.json.games.length === 1 && r.json.games[0].name === 'renamed.html', r.json);
r = await call('POST', '/shelf/put', { cookie: s1, body: { hash: 's256-' + 'd'.repeat(64), name: 'big.html', type: 'text/html', data: Buffer.alloc(1500001, 65).toString('base64') } });
check('shelf file over 1.5 MB -> 413', r.status === 413, r.status);
r = await call('POST', '/shelf/put', { cookie: s1, body: { hash: H3, name: 'x.html', type: 'text/html', data: 'not base64!!' } });
check('shelf bad data -> 400', r.status === 400, r.status);
for (let i = 0; i < 19; i++) await call('POST', '/shelf/put', { cookie: s1, body: { hash: 's256-' + i.toString(16).padStart(2, '0').repeat(32), name: 'g' + i + '.html', type: 'text/html', data: b64 } });
r = await call('GET', '/shelf', { cookie: s1 });
check('shelf holds 20 games', r.json.games.length === 20, r.json.games.length);
r = await call('POST', '/shelf/put', { cookie: s1, body: { hash: 's256-' + 'e'.repeat(64), name: 'one-too-many.html', type: 'text/html', data: b64 } });
check('21st shelf game -> 409', r.status === 409, r);
r = await call('POST', '/shelf/put', { cookie: s1, body: { hash: H3, name: 'shelf.html', type: 'text/html', data: b64 }, origin: 'null' });
check('shelf put from Origin null -> 403', r.status === 403, r);
r = await call('POST', '/shelf/remove', { cookie: o1, body: { hash: H3 } });
r = await call('GET', '/shelf', { cookie: s1 });
check('another account cannot remove it', r.json.games.length === 20, r.json.games.length);
r = await call('POST', '/shelf/remove', { bearer: sTok, origin: GH, body: { hash: H3 } });
r = await call('GET', '/shelf', { cookie: s1 });
check('shelf remove (bearer) -> 19 left', r.json.games.length === 19 && !r.json.games.some((g) => g.hash === H3), r.json.games.length);

// existing behaviour still works
r = await call('POST', '/logout', { cookie: s1, body: {} });
check('logout still works', r.status === 200 && (await me({ cookie: s1 })) === null, r);
r = await call('GET', '/health');
check('health still works', r.status === 200 && r.json.ok === true, r);

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
