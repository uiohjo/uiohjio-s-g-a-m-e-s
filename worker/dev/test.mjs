// API tests: node worker/dev/test.mjs  (Node 22.5+; no npm install needed)
import worker from '../src/index.js';
import { makeD1 } from './d1-shim.mjs';

const ORIGIN = 'https://sueur.info';
const env = { DB: makeD1(':memory:'), ALLOWED_ORIGINS: ORIGIN + ',https://www.sueur.info' };
let pass = 0, fail = 0;
const check = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); };

async function call(method, path, { body, cookie, origin = ORIGIN, ip = '1.1.1.1', type = 'application/json' } = {}) {
  const headers = { 'CF-Connecting-IP': ip };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = type;
  const res = await worker.fetch(new Request('https://api.sueur.info' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  const setc = res.headers.get('Set-Cookie') || '';
  return { status: res.status, json: res.status === 204 ? null : await res.json(), setc, cookie: setc.split(';')[0], headers: res.headers };
}

// signup
let r = await call('POST', '/signup', { body: { username: 'MaxTest', password: 'correct horse 1' } });
check('signup -> 201 with user', r.status === 201 && r.json.user.username === 'MaxTest', r);
check('cookie is HttpOnly; Secure; SameSite=Strict', /HttpOnly/.test(r.setc) && /Secure/.test(r.setc) && /SameSite=Strict/.test(r.setc), r.setc);
check('CORS allows the site origin with credentials', r.headers.get('Access-Control-Allow-Origin') === ORIGIN && r.headers.get('Access-Control-Allow-Credentials') === 'true');
const c1 = r.cookie;

r = await call('GET', '/me', { cookie: c1 });
check('me with session -> MaxTest', r.json.user && r.json.user.username === 'MaxTest', r.json);
r = await call('GET', '/api/me', { cookie: c1 });
check('/api prefix also works', r.json.user && r.json.user.username === 'MaxTest', r.json);
r = await call('GET', '/me');
check('me without cookie -> user null', r.status === 200 && r.json.user === null, r);

// duplicate (case-insensitive)
r = await call('POST', '/signup', { body: { username: 'maxtest', password: 'another pass 2' } });
check('duplicate username (any case) -> 409', r.status === 409, r);
r = await call('POST', '/signup', { body: { username: 'a', password: 'short' } });
check('bad username/password -> 400', r.status === 400, r);

// hashing
const row = env.DB.raw.prepare('SELECT password_hash FROM users WHERE username_lower = ?').get('maxtest');
check('stored hash is PBKDF2 with salt, no plaintext', /^pbkdf2-sha256\$100000\$[\w-]{22}\$[\w-]{43}$/.test(row.password_hash) && !row.password_hash.includes('correct horse'), row);
r = await call('POST', '/signup', { body: { username: 'Other1', password: 'correct horse 1' } });
const row2 = env.DB.raw.prepare('SELECT password_hash FROM users WHERE username_lower = ?').get('other1');
check('same password, different salt and hash', row2.password_hash !== row.password_hash);
const raw = JSON.stringify(env.DB.raw.prepare('SELECT * FROM sessions').all());
check('session table stores token hashes, not cookie tokens', !raw.includes(c1.split('=')[1]));

// login / wrong password
r = await call('POST', '/login', { body: { username: 'maxtest', password: 'wrong password' }, ip: '2.2.2.2' });
check('wrong password -> 401, no cookie', r.status === 401 && !r.setc, r);
r = await call('POST', '/login', { body: { username: 'nobody', password: 'whatever123' }, ip: '2.2.2.2' });
check('unknown user -> same 401 message', r.status === 401 && r.json.error === 'Wrong username or password.', r);
r = await call('POST', '/login', { body: { username: 'MAXTEST', password: 'correct horse 1' }, ip: '2.2.2.2' });
check('login (case-insensitive name) -> 200 + cookie', r.status === 200 && r.cookie.startsWith('byog_session='), r);
const c2 = r.cookie;

// logout invalidates server-side
r = await call('POST', '/logout', { cookie: c2, body: {} });
check('logout -> 200 and clears cookie', r.status === 200 && /Max-Age=0/.test(r.setc), r);
r = await call('GET', '/me', { cookie: c2 });
check('old cookie after logout -> user null', r.json.user === null, r.json);
r = await call('GET', '/me', { cookie: c1 });
check('other session still valid', r.json.user && r.json.user.username === 'MaxTest');

// expiry
env.DB.raw.prepare('UPDATE sessions SET expires_at = 0').run();
const before = env.DB.raw.prepare('SELECT COUNT(*) n FROM sessions').get().n;
r = await call('GET', '/me', { cookie: c1 });
check('expired session -> user null', r.json.user === null, r.json);
check('expired session row deleted', env.DB.raw.prepare('SELECT COUNT(*) n FROM sessions').get().n === before - 1);

// abuse limits
for (let i = 0; i < 5; i++) await call('POST', '/login', { body: { username: 'Other1', password: 'nope nope ' + i }, ip: '3.3.3.' + i });
r = await call('POST', '/login', { body: { username: 'Other1', password: 'correct horse 1' }, ip: '3.3.3.9' });
check('6th try after 5 failures is locked (429) even with right password', r.status === 429 && r.headers.get('Retry-After'), r);
env.DB.raw.prepare("UPDATE auth_attempts SET at = at - 1000 WHERE key = 'login-user:other1'").run();
r = await call('POST', '/login', { body: { username: 'Other1', password: 'correct horse 1' }, ip: '3.3.3.9' });
check('lock lifts after the 15-minute window', r.status === 200, r);
for (let i = 0; i < 30; i++) await call('POST', '/login', { body: { username: 'spray' + i, password: 'guess guess' }, ip: '4.4.4.4' });
r = await call('POST', '/login', { body: { username: 'MaxTest', password: 'correct horse 1' }, ip: '4.4.4.4' });
check('per-IP limit (30 failures) -> 429', r.status === 429, r);
for (let i = 0; i < 10; i++) await call('POST', '/signup', { body: { username: 'bulk' + i, password: 'bulk password' }, ip: '5.5.5.5' });
r = await call('POST', '/signup', { body: { username: 'bulk99', password: 'bulk password' }, ip: '5.5.5.5' });
check('signup limit per IP -> 429', r.status === 429, r);

// origin / sandbox protections
r = await call('POST', '/login', { body: { username: 'MaxTest', password: 'correct horse 1' }, origin: 'null', ip: '6.6.6.6' });
check('POST from sandboxed game (Origin: null) -> 403', r.status === 403 && !r.headers.get('Access-Control-Allow-Origin'), r);
r = await call('POST', '/login', { body: { username: 'MaxTest', password: 'correct horse 1' }, origin: 'https://evil.example', ip: '6.6.6.6' });
check('POST from another site -> 403', r.status === 403, r);
r = await call('GET', '/me', { origin: 'null' });
check('GET from Origin null gets no CORS headers', !r.headers.get('Access-Control-Allow-Origin'));
r = await call('POST', '/login', { body: { username: 'MaxTest', password: 'correct horse 1' }, ip: '6.6.6.6', type: 'text/plain' });
check('non-JSON POST -> 415', r.status === 415, r);
r = await call('OPTIONS', '/login');
check('preflight from site origin -> 204 with methods', r.status === 204 && /POST/.test(r.headers.get('Access-Control-Allow-Methods') || ''));

console.log('\n' + pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
