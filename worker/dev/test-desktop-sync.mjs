// Tests for desktop sync: node worker/dev/test-desktop-sync.mjs
import worker from '../src/index.js';
import { makeD1 } from './d1-shim.mjs';

const ORIGIN = 'https://sueur.info';
const env = { DB: makeD1(':memory:'), ALLOWED_ORIGINS: ORIGIN + ',https://uiohjo.github.io' };
let pass = 0, fail = 0;
const check = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); };
async function call(method, path, { body, cookie, origin = ORIGIN, ip = '8.8.8.8' } = {}) {
  const headers = { 'CF-Connecting-IP': ip };
  if (origin) headers.Origin = origin;
  if (cookie) headers.Cookie = cookie;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await worker.fetch(new Request('https://api.sueur.info' + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), env);
  let json = null; try { json = await res.json(); } catch (e) {}
  return { status: res.status, json, cookie: (res.headers.get('Set-Cookie') || '').split(';')[0] };
}
const a = (await call('POST', '/signup', { body: { username: 'desk1', password: 'password one' } })).cookie;
const b = (await call('POST', '/signup', { body: { username: 'desk2', password: 'password two' } })).cookie;

let r = await call('GET', '/desktop');
check('list needs sign-in', r.status === 401, r);
r = await call('GET', '/desktop', { cookie: a });
check('empty list', r.status === 200 && Array.isArray(r.json.items) && r.json.items.length === 0 && r.json.limits.maxItem > 0, r.json);
const file = JSON.stringify({ type: 'file', mime: 'text/plain', data: 'hello', mtime: 1 });
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'file', key: '/Documents/a.txt', data: file, baseRev: 0 } });
check('put file', r.status === 200 && r.json.item.rev === 1, r.json);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'file', key: '/Documents/a.txt', data: file, baseRev: 0 } });
check('stale baseRev -> 409 with stored meta', r.status === 409 && r.json.conflict && r.json.item.rev === 1, r.json);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'file', key: '/Documents/a.txt', data: file, baseRev: 0, force: true } });
check('force overwrites', r.status === 200 && r.json.item.rev === 2, r.json);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'settings', key: 'desktop', data: JSON.stringify({ os: { theme: 'ocean' } }), baseRev: 0 } });
check('put settings', r.status === 200, r.json);
r = await call('POST', '/desktop/get', { cookie: a, body: { items: [{ kind: 'file', key: '/Documents/a.txt' }, { kind: 'settings', key: 'desktop' }, { kind: 'file', key: '/nope' }] } });
check('get returns data for existing items only', r.status === 200 && r.json.items.length === 2 && r.json.items[0].data === file, r.json);
r = await call('GET', '/desktop', { cookie: b });
check('other account sees nothing', r.json.items.length === 0, r.json);
r = await call('POST', '/desktop/get', { cookie: b, body: { items: [{ kind: 'file', key: '/Documents/a.txt' }] } });
check('other account cannot read it', r.json.items.length === 0, r.json);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'file', key: '/Documents/a.txt', deleted: true, baseRev: 2 } });
check('delete keeps a marker', r.status === 200 && r.json.item.deleted === true && r.json.item.rev === 3, r.json);
r = await call('GET', '/desktop', { cookie: a });
const m = r.json.items.find((x) => x.key === '/Documents/a.txt');
check('list shows deleted marker', m && m.deleted === true && m.size === 0, r.json);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'evil', key: 'x', data: '{}', baseRev: 0 } });
check('unknown kind 400', r.status === 400);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'file', key: 'no-slash', data: file, baseRev: 0 } });
check('bad path 400', r.status === 400);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'shortcut', key: 'sc1abc', data: 'not json', baseRev: 0 } });
check('non-JSON data 400', r.status === 400);
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'file', key: '/big.txt', data: JSON.stringify({ type: 'file', data: 'x'.repeat(1900001) }), baseRev: 0 } });
check('too big 413', r.status === 413);
r = await call('POST', '/desktop/put', { cookie: a, origin: 'null', body: { kind: 'file', key: '/x.txt', data: file, baseRev: 0 } });
check('sandboxed game origin "null" refused', r.status === 403);
r = await call('POST', '/desktop/put', { cookie: a, origin: 'https://evil.example', body: { kind: 'file', key: '/x.txt', data: file, baseRev: 0 } });
check('other site refused', r.status === 403);
let ok = true;
for (let i = 0; i < 50; i++) { const x = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'shortcut', key: 'sc' + i, data: '{"name":"g"}', baseRev: 0 } }); ok = ok && x.status === 200; }
r = await call('POST', '/desktop/put', { cookie: a, body: { kind: 'shortcut', key: 'sc99', data: '{"name":"g"}', baseRev: 0 } });
check('shortcut limit', ok && r.status === 409 && r.json.limit === true, r.json);
// old deletion markers are cleaned up on list
env.DB.raw.prepare("UPDATE desktop_items SET updated_at = 1 WHERE deleted = 1").run();
r = await call('GET', '/desktop', { cookie: a });
check('old deletion markers purged', !r.json.items.some((x) => x.deleted), r.json.items.filter((x) => x.deleted));
r = await call('POST', '/delete-account', { cookie: a, body: { password: 'password one' } });
check('delete account ok', r.status === 200);
check('delete account removes desktop rows', env.DB.raw.prepare('SELECT COUNT(*) n FROM desktop_items').get().n === 0);
// Worker running before the migration: delete-account still works
env.DB.raw.exec('DROP TABLE desktop_items');
r = await call('POST', '/delete-account', { cookie: b, body: { password: 'password two' } });
check('delete account works without the desktop table', r.status === 200, r);
console.log(pass + ' passed, ' + fail + ' failed');
process.exit(fail ? 1 : 0);
