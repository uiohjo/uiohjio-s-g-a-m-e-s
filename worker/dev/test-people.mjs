// Tests for friends, presence, files and watch rooms: node worker/dev/test-people.mjs
import worker from '../src/index.js';
import { makeD1 } from './d1-shim.mjs';
import { makeR2 } from './r2-shim.mjs';

const ORIGIN = 'https://sueur.info';
const make = (o) => ({ DB: makeD1(':memory:', o), DESKTOP_FILES: makeR2(), ALLOWED_ORIGINS: ORIGIN });
let env = make(), pass = 0, fail = 0;
const check = (name, cond, extra) => { cond ? pass++ : fail++; console.log((cond ? 'PASS ' : 'FAIL ') + name + (cond || extra === undefined ? '' : '  -> ' + JSON.stringify(extra))); };
async function send(path, { cookie, body, raw, method = 'POST', origin = ORIGIN, length } = {}) {
  const headers = { 'CF-Connecting-IP': '9.9.9.9', Origin: origin }; if (cookie) headers.Cookie = cookie;
  if (raw) { headers['Content-Type'] = 'application/octet-stream'; headers['Content-Length'] = String(length ?? raw.length); } else if (method === 'POST') headers['Content-Type'] = 'application/json';
  return worker.fetch(new Request('https://api.sueur.info' + path, { method, headers, body: method === 'GET' ? undefined : raw || JSON.stringify(body || {}) }), env);
}
async function call(path, o) { const r = await send(path, o); return { status: r.status, json: await r.json().catch(() => null), cookie: (r.headers.get('Set-Cookie') || '').split(';')[0] }; }
const sql = (q, ...a) => env.DB.raw.prepare(q).run(...a), one = (q, ...a) => env.DB.raw.prepare(q).get(...a);
const who = {};
for (const n of ['Ann', 'bob', 'cat', 'dan']) who[n] = (await call('/signup', { body: { username: n, password: 'password one' } })).cookie;
const as = (n) => ({ sync: async (b) => (await call('/people/sync', { cookie: who[n], body: b || { active: true } })).json, friend: (name, d) => call('/people/friend', { cookie: who[n], body: { name, do: d } }), post: (p, body) => call('/people/' + p, { cookie: who[n], body }) });
const ann = as('Ann'), bob = as('bob'), cat = as('cat'), dan = as('dan');
let r;

// ---------- who may ask ----------
check('me lists people', (await call('/me', { method: 'GET' })).json.features.includes('people'));
for (const p of ['sync', 'friend', 'send', 'take', 'done', 'room', 'upload?id=' + 'a'.repeat(22)]) {
  check(p + ' without a session -> 401', (await call('/people/' + p, p.startsWith('upload') ? { raw: Buffer.from('x') } : {})).status === 401);
  check(p + ' from a sandboxed game -> 403', (await call('/people/' + p, { cookie: who.Ann, origin: 'null' })).status === 403);
}
{ const keep = env; env = make({ people: false }); const c = (await call('/signup', { body: { username: 'old', password: 'password one' } })).cookie;
  check('without the tables: not offered, 404, the rest works', !(await call('/me', { method: 'GET' })).json.features.includes('people') && (await call('/people/sync', { cookie: c })).status === 404 && (await call('/desktop', { method: 'GET', cookie: c })).status === 200
    && (await call('/delete-account', { cookie: c, body: { password: 'password one' } })).status === 200); env = keep; }

// ---------- friends ----------
await ann.sync(); await bob.sync();
check('nobody sees anybody at first', (await ann.sync()).friends.length === 0);
check('unknown name', (await ann.friend('nobody', 'add')).status === 404 && (await ann.friend({}, 'add')).status === 404 && (await ann.friend('ann', 'add')).status === 400);
r = await ann.friend('BOB', 'add');
check('asks', r.json.ok && r.json.friends === false && r.json.name === 'bob', r);
check('a request shows on both sides, and no state', JSON.stringify((await bob.sync()).asked) === '["Ann"]' && JSON.stringify((await ann.sync()).asking) === '["bob"]' && !(await ann.sync()).friends.length);
check('no files before accepting', (await ann.post('send', { to: 'bob', name: 'a.txt', size: 1 })).status === 403);
check('accepts', (await bob.friend('ann', 'add')).json.friends === true);
r = (await ann.sync()).friends;
check('both are friends', r.length === 1 && r[0].name === 'bob' && r[0].state === 'online' && (await bob.sync()).friends[0].name === 'Ann', r);
check('a friend has nothing but these fields', Object.keys(r[0]).sort().join() === 'doing,name,state');
await ann.friend('cat', 'add'); await cat.friend('ann', 'remove');
check('declined', !(await ann.sync()).asking.length && !(await cat.sync()).asked.length);
await ann.friend('cat', 'add'); await cat.friend('ann', 'block'); r = await ann.friend('cat', 'add');
check('blocked: the answer does not tell, no request arrives', r.status === 200 && !(await cat.sync()).asked.length && (await cat.sync()).blocked[0] === 'Ann' && (await ann.sync()).asking[0] === 'cat');
await cat.friend('ann', 'unblock'); check('unblocked', !(await cat.sync()).blocked.length);
check('unknown action', (await ann.friend('bob', 'x')).status === 400);

// ---------- presence ----------
const bobIs = async () => (await ann.sync()).friends.find((f) => f.name === 'bob');
await bob.sync({ active: true, doing: '  Big\u0000 Game ' }); check('shares the game', (await bobIs()).doing === 'Big Game');
await bob.sync({ active: false }); check('an idle second device does not change that', (await bobIs()).doing === 'Big Game' && (await bobIs()).state === 'online');
await bob.sync({ active: true, hidden: true, doing: 'Big Game' }); r = await bobIs(); check('hidden looks offline', r.state === 'offline' && r.doing === '', r);
await bob.sync({ active: true });
const T = Math.floor(Date.now() / 1000), bobId = one("SELECT id FROM users WHERE username = 'bob'").id, annId = one("SELECT id FROM users WHERE username = 'Ann'").id;
sql('UPDATE presence SET active_at = ? WHERE user_id = ?', T - 100, bobId); check('away', (await bobIs()).state === 'away');
sql('UPDATE presence SET seen_at = ? WHERE user_id = ?', T - 200, bobId); check('offline', (await bobIs()).state === 'offline');
await bob.sync(); sql('UPDATE presence SET seen_at = ?, active_at = ? WHERE user_id = ?', T - 20, T - 20, bobId); await bob.sync(); check('not written again within 45 seconds', one('SELECT seen_at n FROM presence WHERE user_id = ?', bobId).n === T - 20);

// ---------- files ----------
const bytes = Buffer.from([0, 255, 1, 254, 13, 10, 200]);
const give = async (name, data = bytes, to = 'bob') => { const x = await ann.post('send', { to, name, size: data.length }); const u = await call('/people/upload?id=' + x.json.id, { cookie: who.Ann, raw: data }); return { id: x.json.id, status: u.status }; };
let f = await ann.post('send', { to: 'bob', name: '../a\u202egpj.exe', size: 7 });
check('not shown before it arrived', !(await bob.sync()).inbox.length);
check('only the sender uploads', (await call('/people/upload?id=' + f.json.id, { cookie: who.bob, raw: bytes })).status === 404);
check('another size is refused', (await call('/people/upload?id=' + f.json.id, { cookie: who.Ann, raw: Buffer.from('123') })).status === 400);
check('uploads', (await call('/people/upload?id=' + f.json.id, { cookie: who.Ann, raw: bytes })).status === 200);
check('not twice', (await call('/people/upload?id=' + f.json.id, { cookie: who.Ann, raw: bytes })).status === 404);
r = (await bob.sync()).inbox; check('waits, with a clean name', r.length === 1 && r[0].who === 'Ann' && r[0].size === 7 && !/[\\/\u202e]/.test(r[0].name) && r[0].name[0] !== '.', r);
check('nobody else can take or end it', (await cat.post('take', { id: f.json.id })).status === 404 && (await cat.post('done', { id: f.json.id })).status === 200 && (await bob.sync()).inbox.length === 1);
let res = await send('/people/take', { cookie: who.bob, body: { id: f.json.id } });
check('arrives byte for byte', Buffer.from(await res.arrayBuffer()).equals(bytes) && res.headers.get('Content-Type') === 'application/octet-stream' && res.headers.get('X-Content-Type-Options') === 'nosniff');
await bob.post('done', { id: f.json.id, kept: true });
check('then it is gone from the server, and the sender sees it', env.DESKTOP_FILES.map.size === 0 && (await ann.sync()).outbox[0].state === 'taken' && (await bob.post('take', { id: f.json.id })).status === 404);
await ann.post('done', { id: f.json.id }); check('the sender clears the entry', !(await ann.sync()).outbox.length);
f = await give('b.txt'); await ann.post('done', { id: f.id }); check('the sender takes one back', !(await bob.sync()).inbox.length && env.DESKTOP_FILES.map.size === 0);
check('limits', (await ann.post('send', { to: 'bob', name: 'x', size: 65 * 1048576 })).status === 413 && (await ann.post('send', { to: 'bob', name: 'x', size: 0 })).status === 400 && (await ann.post('send', { to: 'bob', name: '', size: 1 })).status === 400 && (await ann.post('send', { to: 'dan', name: 'x', size: 1 })).status === 403);
for (let i = 0; i < 3; i++) await ann.post('send', { to: 'bob', name: 'x', size: 60 * 1048576 });
check('200 MB may wait', (await ann.post('send', { to: 'bob', name: 'x', size: 60 * 1048576 })).status === 409); sql('DELETE FROM transfers');
f = await give('c.txt'); await bob.friend('ann', 'remove'); check('no friends any more: waiting files go', env.DESKTOP_FILES.map.size === 0 && !one('SELECT id FROM transfers') && !(await ann.sync()).friends.length);
await ann.friend('bob', 'add'); await bob.friend('ann', 'add');
f = await ann.post('send', { to: 'bob', name: 'd', size: 7 }); await bob.friend('ann', 'block'); check('blocked during the upload', (await call('/people/upload?id=' + f.json.id, { cookie: who.Ann, raw: bytes })).status === 404 && env.DESKTOP_FILES.map.size === 0);
await bob.friend('ann', 'unblock'); await ann.friend('bob', 'add'); await bob.friend('ann', 'add');

// ---------- watching together ----------
const V = 'aqz-KE-bpKQ', room = async (p, b) => await p.post('room', b);
check('needs a video id', (await room(ann, { do: 'start', video: 'javascript:' })).status === 400);
r = (await room(ann, { do: 'start', video: V, title: 'Bunny', position: 3 })).json.room; const id = r.id;
check('starts paused, with the host in it', r.mine && !r.playing && r.position === 3 && r.people.join() === 'Ann', r);
check('not open to a friend who was not invited', (await room(bob, { do: 'join', id })).status === 404);
await room(ann, { do: 'invite', id, names: ['bob', 'cat', 'nobody', 5] });
check('invites friends only', (await bob.sync()).invites[0].id === id && !(await cat.sync()).invites.length && (await room(cat, { do: 'join', id })).status === 404);
r = (await room(bob, { do: 'join', id })).json.room; check('joins', r.people.join() === 'Ann,bob' && !r.mine && r.host === 'Ann', r);
r = (await room(bob, { do: 'set', id, rev: r.rev, playing: true, position: 10 })).json.room; check('a guest presses play', r.playing && r.position === 10 && r.rev === 2, r);
r = (await room(ann, { do: 'set', id, rev: 1, playing: false, position: 0 })).json.room; check('a change made on an old state is refused', r.playing && r.position === 10 && r.rev === 2, r);
r = (await room(ann, { do: 'set', id, rev: 2, video: 'dQw4w9WgXcQ', title: 'Other', playing: true, position: 0 })).json.room; check('another video', r.video === 'dQw4w9WgXcQ' && r.title === 'Other');
check('a guest cannot invite', (await room(bob, { do: 'invite', id, names: ['dan'] })).status === 403);
await room(bob, { do: 'leave', id }); check('a guest leaves', (await room(ann, { do: 'sync', id })).json.room.people.join() === 'Ann');
await room(bob, { do: 'join', id }); await ann.friend('bob', 'remove'); check('no friends any more: out of the room', (await room(bob, { do: 'sync', id })).status === 404);
await ann.friend('bob', 'add'); await bob.friend('ann', 'add');
sql('UPDATE presence SET room_at = ? WHERE user_id = ?', T - 300, annId); check('ends when the host is gone', (await room(bob, { do: 'sync', id })).status === 404 && !(await bob.sync()).invites.length);
await room(ann, { do: 'sync', id }); await room(ann, { do: 'leave', id }); check('the host ends it', !one('SELECT id FROM rooms'));

// ---------- the end ----------
f = await give('e.txt'); await room(ann, { do: 'start', video: V });
r = await call('/delete-account', { cookie: who.Ann, body: { password: 'password one' } });
check('a deleted account leaves nothing', r.status === 200 && ['friends', 'transfers', 'rooms'].every((t) => one('SELECT COUNT(*) n FROM ' + t).n === 0) && env.DESKTOP_FILES.map.size === 0 && !one('SELECT 1 FROM presence WHERE user_id = ?', annId), r);
for (let i = 0; i < 31; i++) sql('INSERT INTO auth_attempts (key, at) VALUES (?, ?)', 'friend:' + bobId, T);
check('requests are limited', (await bob.friend('dan', 'add')).status === 429);
console.log(pass + ' passed, ' + fail + ' failed'); process.exit(fail ? 1 : 0);
