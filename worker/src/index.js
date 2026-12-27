/*
 * BYOG accounts API (Cloudflare Worker + D1).
 *
 * Endpoints (also reachable with an /api prefix, e.g. /api/me):
 *   POST /signup  {username, password}  -> 201 {user}  + session cookie
 *   POST /login   {username, password}  -> 200 {user}  + session cookie
 *   POST /logout                        -> 200 {ok}    (session deleted, cookie cleared)
 *   GET  /me                            -> 200 {user} or {user:null}
 *   GET  /health                        -> 200 {ok:true}
 *   POST /change-password {currentPassword, newPassword} -> 200 {ok}  (keeps this session, ends the user's other sessions)
 *   POST /delete-account  {password}    -> 200 {ok}    (deletes the user and all their sessions, clears cookie)
 *   POST /logout-all                    -> 200 {ok}    (ends every session for the user, including this one, clears cookie)
 *   GET  /sessions                      -> 200 {sessions:[{id, name, createdAt, lastSeen, current}]}
 *   POST /sessions/revoke {id}          -> 200 {ok}    (ends one other session of this user)
 *   GET  /recovery                      -> 200 {total, left, createdAt}
 *   POST /recovery/create {password}    -> 200 {codes:[...]} (10 one-time codes, shown once; cancels the old set)
 *   POST /recover {username, code, newPassword} -> 200 {user} + session cookie (uses the code up, ends every other session)
 *     These need the tables in schema-devices-recovery.sql. GET /me lists what is available in "features".
 *   GET  /saves                         -> 200 {saves:[{hash, rev, updatedAt, size}]}
 *   POST /saves/get    {hash}           -> 200 {save:{hash, entries, rev, updatedAt} | null}
 *   POST /saves/put    {hash, entries, baseRev, name?} -> 200 {save} | 409 {conflict:true, save} when baseRev is stale
 *   GET  /shelf                         -> 200 {games:[{hash, name, type, size, updatedAt}]}
 *   POST /shelf/get    {hash}           -> 200 {game:{hash, name, type, size, data(base64)}}
 *   POST /shelf/put    {hash, name, type, data(base64)} -> 200 {ok}
 *   POST /shelf/remove {hash}           -> 200 {ok}
 *   GET  /desktop                       -> 200 {items:[{kind, key, rev, updatedAt, deleted, size}], limits}
 *   POST /desktop/get  {items:[{kind, key}]} -> 200 {items:[{kind, key, rev, updatedAt, deleted, data}], more}
 *   POST /desktop/put  {kind, key, data?, deleted?, baseRev, force?} -> 200 {item} | 409 {conflict:true, item} when baseRev is stale
 *     Files and shortcut games over ~1.9 MB are stored in the R2 bucket bound as DESKTOP_FILES (up to 90 MB each, 1 GB per account).
 *     Desktop sync (settings, icon positions, Files and game shortcuts). kind is "settings", "file" or "shortcut".
 *   POST /people/sync   {active, hidden, doing} -> 200 {friends, asked, asking, blocked, inbox, outbox, invites}
 *   POST /people/friend {name, do: add|remove|block|unblock} -> 200 {ok, friends?}   (add also accepts a request)
 *   POST /people/send   {to, name, size} -> 200 {id}, then POST /people/upload?id= with the file's bytes -> 200 {ok}
 *   POST /people/take   {id}            -> 200 the file's bytes; POST /people/done {id, kept} then removes it from the server
 *   POST /people/room   {do: start|invite|join|sync|set|leave, ...} -> 200 {room}
 *     These need the tables in schema-people.sql and, for files, the R2 bucket. Only accepted friends see or reach each other.
 * The /saves, /shelf, /desktop and /people endpoints need a signed-in session (cookie or Bearer).
 *
 * Passwords: PBKDF2-SHA256 via Web Crypto, 100,000 iterations (the Workers
 * maximum), 16-byte random salt per user. Only the hash is stored.
 * Sessions: random 32-byte token in an HttpOnly; Secure; SameSite=Strict cookie.
 * Only a SHA-256 of the token is stored, so a database leak does not leak sessions.
 * Cross-origin: only origins in ALLOWED_ORIGINS get CORS access; POSTs from any
 * other Origin (including "null", which sandboxed games send) are refused.
 */

const COOKIE = 'byog_session';
const ITERATIONS = 100000;
const USERNAME_RE = /^[A-Za-z0-9_-]{3,20}$/;
const MIN_PW = 8, MAX_PW = 200;
const LOGIN_WINDOW = 15 * 60;      // seconds
const MAX_FAILS_PER_USER = 5;      // per window
const MAX_FAILS_PER_IP = 30;       // per window
const SIGNUP_WINDOW = 60 * 60;
const MAX_SIGNUPS_PER_IP = 10;     // per window

const RECOVERY_CODES = 10;
const MAX_RECOVER_PER_IP = 20;     // per LOGIN_WINDOW; a code has 80 random bits, so this is only against noise
const SEEN_EVERY = 3600;           // a device's "last used" is written at most this often (seconds)

const enc = new TextEncoder();
const now = () => Math.floor(Date.now() / 1000);

function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
  const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
function hex(buf) {
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
function timingSafeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

async function pbkdf2(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, key, 256);
  return new Uint8Array(bits);
}
export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await pbkdf2(password, salt, ITERATIONS);
  return 'pbkdf2-sha256$' + ITERATIONS + '$' + b64url(salt) + '$' + b64url(hash);
}
export async function verifyPassword(password, stored) {
  const parts = String(stored).split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const hash = await pbkdf2(password, fromB64url(parts[2]), Number(parts[1]));
  return timingSafeEqual(hash, fromB64url(parts[3]));
}
// Used for unknown usernames so response time does not reveal which names exist.
const DUMMY_HASH = 'pbkdf2-sha256$' + ITERATIONS + '$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

async function sha256Hex(s) {
  return hex(await crypto.subtle.digest('SHA-256', enc.encode(s)));
}

function allowedOrigins(env) {
  return String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
}
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin');
  const h = { 'Vary': 'Origin' };
  if (origin && allowedOrigins(env).includes(origin)) {
    h['Access-Control-Allow-Origin'] = origin;
    h['Access-Control-Allow-Credentials'] = 'true';
  }
  return h;
}
function json(request, env, status, body, extra) {
  const headers = Object.assign({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }, corsHeaders(request, env), extra || {});
  return new Response(JSON.stringify(body), { status, headers });
}

function sessionDays(env) {
  const d = Number(env.SESSION_DAYS);
  return d > 0 && d <= 365 ? d : 30;
}
function cookieAttrs(env) {
  // COOKIE_SECURE="false" only for plain-http local testing outside localhost.
  return (env.COOKIE_SECURE === 'false' ? '' : '; Secure') + '; HttpOnly; SameSite=Strict; Path=/';
}
function setCookie(env, token, maxAge) {
  return COOKIE + '=' + token + cookieAttrs(env) + '; Max-Age=' + maxAge;
}
function clearCookie(env) {
  return COOKIE + '=' + cookieAttrs(env) + '; Max-Age=0';
}
function readCookie(request) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === COOKIE) return part.slice(i + 1).trim();
  }
  return null;
}
// GitHub Pages is a different site, so its browser will not send the SameSite=Strict cookie.
// Those pages send the same session token as Authorization: Bearer instead.
function readBearer(request) {
  const raw = request.headers.get('Authorization') || '';
  const m = raw.match(/^Bearer\s+(\S+)$/i);
  return m ? m[1] : null;
}
function readToken(request) {
  return readCookie(request) || readBearer(request);
}
function crossSiteOrigin(request) {
  const origin = request.headers.get('Origin') || '';
  try {
    const host = new URL(origin).hostname;
    return !(host === 'sueur.info' || host.endsWith('.sueur.info'));
  } catch (e) {
    return false;
  }
}
function clientIp(request) {
  return request.headers.get('CF-Connecting-IP') || 'unknown';
}

async function readCreds(request) {
  let body;
  try { body = await request.json(); } catch (e) { return { error: 'Send JSON with username and password.' }; }
  const username = typeof body?.username === 'string' ? body.username.trim() : '';
  const password = typeof body?.password === 'string' ? body.password : '';
  return { username, password };
}

async function countSince(env, key, since) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM auth_attempts WHERE key = ? AND at > ?').bind(key, since).first();
  return row ? Number(row.n) : 0;
}
async function record(env, key) {
  await env.DB.prepare('INSERT INTO auth_attempts (key, at) VALUES (?, ?)').bind(key, now()).run();
}

// The devices and recovery tables came later. Without them everything else keeps working as before.
const readyDbs = new WeakSet();
async function hasDevices(env) {
  if (readyDbs.has(env.DB)) return true;
  try {
    await env.DB.prepare('SELECT 1 FROM session_devices LIMIT 1').first();
    await env.DB.prepare('SELECT 1 FROM recovery_codes LIMIT 1').first();
  } catch (e) { return false; }
  readyDbs.add(env.DB);
  return true;
}
// "Safari on iPhone". Only the kind of browser and system: no version, address or location.
export function deviceName(ua) {
  ua = String(ua || '');
  const first = (list) => { for (const [re, name] of list) if (re.test(ua)) return name; return ''; };
  const browser = first([[/EdgA?\/|EdgiOS\//, 'Edge'], [/OPR\/|OPiOS\//, 'Opera'], [/SamsungBrowser\//, 'Samsung Internet'], [/Firefox\/|FxiOS\//, 'Firefox'], [/Chrome\/|CriOS\/|Chromium\//, 'Chrome'], [/Version\/.*Safari\//, 'Safari']]);
  const system = first([[/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Android/, 'Android'], [/CrOS/, 'Chromebook'], [/Windows/, 'Windows'], [/Macintosh|Mac OS X/, 'Mac'], [/Linux/, 'Linux']]);
  if (browser && system) return browser + ' on ' + system;
  return browser || system || 'Unknown device';
}
async function seen(request, env, sid) {
  try {
    await env.DB.prepare('INSERT INTO session_devices (session_id, name, last_seen) VALUES (?, ?, ?) ON CONFLICT(session_id) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen')
      .bind(sid, deviceName(request.headers.get('User-Agent')), now()).run();
  } catch (e) {} // never a reason to refuse a request
}

async function startSession(request, env, user, status) {
  // This browser's own previous session: its token is replaced below, so nobody could use or end it any more.
  const old = readToken(request);
  if (old) await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(old)).run();
  const token = b64url(crypto.getRandomValues(new Uint8Array(32)));
  const t = now();
  const maxAge = sessionDays(env) * 86400;
  const sid = await sha256Hex(token);
  await env.DB.prepare('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(sid, user.id, t, t + maxAge).run();
  if (await hasDevices(env)) await seen(request, env, sid);
  // createdAt (unix seconds) lets the site show the account creation date right after sign-in.
  const body = { user: { username: user.username, createdAt: Number(user.created_at) || undefined } };
  if (body.user.createdAt === undefined) delete body.user.createdAt;
  // Only the GitHub Pages copy needs the token in the response. sueur.info keeps using the cookie.
  if (crossSiteOrigin(request)) body.token = token;
  return json(request, env, status, body, { 'Set-Cookie': setCookie(env, token, maxAge) });
}

async function currentSession(request, env) {
  const token = readToken(request);
  if (!token) return null;
  const id = await sha256Hex(token);
  const devices = await hasDevices(env);
  const row = await env.DB.prepare(
    'SELECT s.id AS sid, s.expires_at AS exp, u.id AS uid, u.username AS username, u.created_at AS created' + (devices ? ', d.last_seen AS seen' : '') +
    ' FROM sessions s JOIN users u ON u.id = s.user_id' + (devices ? ' LEFT JOIN session_devices d ON d.session_id = s.id' : '') + ' WHERE s.id = ?'
  ).bind(id).first();
  if (!row) return null;
  if (Number(row.exp) <= now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(id).run();
    return null;
  }
  if (devices && !(Number(row.seen) > now() - SEEN_EVERY)) await seen(request, env, id);
  return row;
}

async function signup(request, env) {
  const ip = clientIp(request);
  if (await countSince(env, 'signup-ip:' + ip, now() - SIGNUP_WINDOW) >= MAX_SIGNUPS_PER_IP) {
    return json(request, env, 429, { error: 'Too many new accounts from this network. Try again later.' }, { 'Retry-After': String(SIGNUP_WINDOW) });
  }
  const c = await readCreds(request);
  if (c.error) return json(request, env, 400, { error: c.error });
  if (!USERNAME_RE.test(c.username)) return json(request, env, 400, { error: 'Usernames are 3 to 20 letters, numbers, _ or -.' });
  if (c.password.length < MIN_PW || c.password.length > MAX_PW) return json(request, env, 400, { error: 'Passwords need at least 8 characters.' });
  const lower = c.username.toLowerCase();
  const exists = await env.DB.prepare('SELECT id FROM users WHERE username_lower = ?').bind(lower).first();
  if (exists) return json(request, env, 409, { error: 'That username is taken.' });
  await record(env, 'signup-ip:' + ip);
  const hash = await hashPassword(c.password);
  const createdAt = now();
  let res;
  try {
    res = await env.DB.prepare('INSERT INTO users (username, username_lower, password_hash, created_at) VALUES (?, ?, ?, ?)')
      .bind(c.username, lower, hash, createdAt).run();
  } catch (e) {
    // UNIQUE race: two signups for the same name at once.
    return json(request, env, 409, { error: 'That username is taken.' });
  }
  return startSession(request, env, { id: res.meta.last_row_id, username: c.username, created_at: createdAt }, 201);
}

async function login(request, env) {
  const c = await readCreds(request);
  if (c.error) return json(request, env, 400, { error: c.error });
  const lower = c.username.toLowerCase();
  const ip = clientIp(request);
  const since = now() - LOGIN_WINDOW;
  const [userFails, ipFails] = await Promise.all([
    countSince(env, 'login-user:' + lower, since),
    countSince(env, 'login-ip:' + ip, since),
  ]);
  if (userFails >= MAX_FAILS_PER_USER || ipFails >= MAX_FAILS_PER_IP) {
    return json(request, env, 429, { error: 'Too many sign-in attempts. Wait 15 minutes and try again.' }, { 'Retry-After': String(LOGIN_WINDOW) });
  }
  const user = c.username && c.password
    ? await env.DB.prepare('SELECT id, username, password_hash, created_at FROM users WHERE username_lower = ?').bind(lower).first()
    : null;
  const ok = await verifyPassword(c.password || '', user ? user.password_hash : DUMMY_HASH);
  if (!user || !ok) {
    await Promise.all([record(env, 'login-user:' + lower), record(env, 'login-ip:' + ip)]);
    return json(request, env, 401, { error: 'Wrong username or password.' });
  }
  await env.DB.prepare('DELETE FROM auth_attempts WHERE key = ?').bind('login-user:' + lower).run();
  // Housekeeping: drop old attempt rows and expired sessions.
  await env.DB.prepare('DELETE FROM auth_attempts WHERE at < ?').bind(now() - 86400).run();
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?').bind(now()).run();
  return startSession(request, env, user, 200);
}

// Reads a JSON object body; null if it is not valid JSON.
async function readJsonObject(request) {
  try {
    const body = await request.json();
    return body && typeof body === 'object' ? body : {};
  } catch (e) {
    return null;
  }
}

// Password checks on the signed-in endpoints share the sign-in failure limits,
// so a stolen session cannot be used to guess the password without limit.
async function pwLimitReached(env, lower, ip) {
  const since = now() - LOGIN_WINDOW;
  const [userFails, ipFails] = await Promise.all([
    countSince(env, 'login-user:' + lower, since),
    countSince(env, 'login-ip:' + ip, since),
  ]);
  return userFails >= MAX_FAILS_PER_USER || ipFails >= MAX_FAILS_PER_IP;
}
function pwLocked(request, env) {
  return json(request, env, 429, { error: 'Too many wrong passwords. Wait 15 minutes and try again.' }, { 'Retry-After': String(LOGIN_WINDOW) });
}
async function checkCurrentPassword(env, session, password) {
  const row = await env.DB.prepare('SELECT password_hash, username_lower FROM users WHERE id = ?').bind(session.uid).first();
  if (!row) return { ok: false, lower: String(session.username).toLowerCase() };
  const ok = typeof password === 'string' && password.length > 0 && password.length <= MAX_PW
    ? await verifyPassword(password, row.password_hash)
    : false;
  return { ok, lower: row.username_lower };
}
async function recordPwFailure(env, lower, ip) {
  await Promise.all([record(env, 'login-user:' + lower), record(env, 'login-ip:' + ip)]);
}
const notSignedIn = (request, env) => json(request, env, 401, { error: 'You are not signed in.' });

async function changePassword(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body) return json(request, env, 400, { error: 'Send JSON with currentPassword and newPassword.' });
  const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  const next = typeof body.newPassword === 'string' ? body.newPassword : '';
  const ip = clientIp(request);
  const lower = String(s.username).toLowerCase();
  if (await pwLimitReached(env, lower, ip)) return pwLocked(request, env);
  const v = await checkCurrentPassword(env, s, current);
  if (!v.ok) {
    await recordPwFailure(env, lower, ip);
    return json(request, env, 401, { error: 'Current password is wrong.' });
  }
  if (next.length < MIN_PW || next.length > MAX_PW) return json(request, env, 400, { error: 'Passwords need at least 8 characters.' });
  if (next === current) return json(request, env, 400, { error: 'Choose a new password that is different from the current one.' });
  const hash = await hashPassword(next);
  await env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, s.uid).run();
  // Keep the session that made the change; end the user's other sessions.
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').bind(s.uid, s.sid).run();
  await env.DB.prepare('DELETE FROM auth_attempts WHERE key = ?').bind('login-user:' + lower).run();
  return json(request, env, 200, { ok: true });
}

async function deleteAccount(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body) return json(request, env, 400, { error: 'Send JSON with password.' });
  const password = typeof body.password === 'string' ? body.password : '';
  const ip = clientIp(request);
  const lower = String(s.username).toLowerCase();
  if (await pwLimitReached(env, lower, ip)) return pwLocked(request, env);
  const v = await checkCurrentPassword(env, s, password);
  if (!v.ok) {
    await recordPwFailure(env, lower, ip);
    return json(request, env, 401, { error: 'Password is wrong.' });
  }
  // Sessions are deleted explicitly as well as by ON DELETE CASCADE.
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(s.uid).run();
  await env.DB.prepare('DELETE FROM cloud_saves WHERE user_id = ?').bind(s.uid).run();
  await env.DB.prepare('DELETE FROM shelf_games WHERE user_id = ?').bind(s.uid).run();
  // Desktop sync rows; tolerate the table not existing yet if this Worker runs before its migration.
  try { await env.DB.prepare('DELETE FROM desktop_items WHERE user_id = ?').bind(s.uid).run(); } catch (e) {}
  try { await env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(s.uid).run(); } catch (e) {}
  try { await dropTransfers(env, 'from_id = ?1 OR to_id = ?1', s.uid); } catch (e) {}
  // Large desktop files and shortcut games kept in R2 (binding DESKTOP_FILES).
  if (env.DESKTOP_FILES) { try { await deskR2DeletePrefix(env, s.uid); } catch (e) {} }
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(s.uid).run();
  await env.DB.prepare('DELETE FROM auth_attempts WHERE key = ?').bind('login-user:' + lower).run();
  return json(request, env, 200, { ok: true }, { 'Set-Cookie': clearCookie(env) });
}

async function logoutAll(request, env) {
  const s = await currentSession(request, env);
  if (s) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(s.uid).run();
  return json(request, env, 200, { ok: true, signedIn: !!s }, { 'Set-Cookie': clearCookie(env) });
}

async function logout(request, env) {
  const token = readToken(request);
  if (token) await env.DB.prepare('DELETE FROM sessions WHERE id = ?').bind(await sha256Hex(token)).run();
  return json(request, env, 200, { ok: true }, { 'Set-Cookie': clearCookie(env) });
}

async function me(request, env) {
  const features = await hasDevices(env) ? ['devices', 'recovery'] : [];
  if (await hasPeople(env)) features.push('people');
  const s = await currentSession(request, env);
  if (!s) return json(request, env, 200, { user: null, features });
  return json(request, env, 200, { user: { username: s.username, createdAt: Number(s.created) }, features });
}

// ---------- Signed-in devices ----------
const PUBLIC_ID = 24; // characters of the session row's id that name a device. The id is a hash of the token, so it opens nothing.
const notReady = (request, env) => json(request, env, 404, { error: 'Not found.' });

async function listSessions(request, env) {
  if (!await hasDevices(env)) return notReady(request, env);
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const rows = await env.DB.prepare(
    'SELECT s.id AS id, s.created_at AS created, d.name AS name, d.last_seen AS seen FROM sessions s LEFT JOIN session_devices d ON d.session_id = s.id ' +
    'WHERE s.user_id = ? AND s.expires_at > ? ORDER BY s.id = ? DESC, COALESCE(d.last_seen, s.created_at) DESC LIMIT 100'
  ).bind(s.uid, now(), s.sid).all();
  return json(request, env, 200, { sessions: (rows.results || []).map((r) => ({
    id: r.id.slice(0, PUBLIC_ID), name: r.name || 'Unknown device', createdAt: Number(r.created), lastSeen: r.seen ? Number(r.seen) : null, current: r.id === s.sid,
  })) });
}

async function revokeSession(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  const id = body && typeof body.id === 'string' ? body.id : '';
  if (!/^[0-9a-f]{24}$/.test(id)) return json(request, env, 400, { error: 'Unknown device.' });
  if (s.sid.startsWith(id)) return json(request, env, 400, { error: 'That is this device. Use Sign out.' });
  // Only this user's sessions. One that is already gone counts as done.
  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND substr(id, 1, 24) = ?').bind(s.uid, id).run();
  return json(request, env, 200, { ok: true });
}

// ---------- Recovery codes ----------
const CODE_LETTERS = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 of them; no I, L, O or U, which are easy to misread
function newCode() {
  const c = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => CODE_LETTERS[b & 31]).join('');
  return c.match(/.{4}/g).join('-');
}
export function cleanCode(v) { // as typed: any case, spaces or dashes, and look-alikes
  const c = String(v || '').slice(0, 100).toUpperCase().replace(/[^0-9A-Z]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  return /^[0-9A-HJKMNP-TV-Z]{16}$/.test(c) ? c : '';
}

async function recoveryState(request, env) {
  if (!await hasDevices(env)) return notReady(request, env);
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const r = await env.DB.prepare('SELECT COUNT(*) AS total, COALESCE(SUM(CASE WHEN used_at IS NULL THEN 1 ELSE 0 END), 0) AS unused, MAX(created_at) AS created FROM recovery_codes WHERE user_id = ?').bind(s.uid).first();
  return json(request, env, 200, { total: Number(r.total), left: Number(r.unused), createdAt: r.created ? Number(r.created) : null });
}

async function createRecovery(request, env) {
  if (!await hasDevices(env)) return notReady(request, env);
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body) return json(request, env, 400, { error: 'Send JSON with password.' });
  const ip = clientIp(request);
  const lower = String(s.username).toLowerCase();
  if (await pwLimitReached(env, lower, ip)) return pwLocked(request, env);
  const v = await checkCurrentPassword(env, s, body.password);
  if (!v.ok) {
    await recordPwFailure(env, lower, ip);
    return json(request, env, 401, { error: 'Password is wrong.' });
  }
  const codes = Array.from({ length: RECOVERY_CODES }, newCode);
  const hashes = await Promise.all(codes.map((c) => sha256Hex(cleanCode(c))));
  const t = now();
  // All or nothing, so there is never a mix of an old and a new set.
  await env.DB.batch([
    env.DB.prepare('DELETE FROM recovery_codes WHERE user_id = ?').bind(s.uid),
    ...hashes.map((h) => env.DB.prepare('INSERT INTO recovery_codes (user_id, code_hash, created_at) VALUES (?, ?, ?)').bind(s.uid, h, t)),
  ]);
  return json(request, env, 200, { codes });
}

async function recover(request, env) {
  if (!await hasDevices(env)) return notReady(request, env);
  const body = await readJsonObject(request);
  if (!body) return json(request, env, 400, { error: 'Send JSON with username, code and newPassword.' });
  const ip = clientIp(request);
  // Not limited by username: the codes cannot be guessed, and otherwise anyone could keep a person out.
  if (await countSince(env, 'recover-ip:' + ip, now() - LOGIN_WINDOW) >= MAX_RECOVER_PER_IP) {
    return json(request, env, 429, { error: 'Too many tries. Wait 15 minutes and try again.' }, { 'Retry-After': String(LOGIN_WINDOW) });
  }
  const next = typeof body.newPassword === 'string' ? body.newPassword : '';
  if (next.length < MIN_PW || next.length > MAX_PW) return json(request, env, 400, { error: 'Passwords need at least 8 characters.' });
  const lower = typeof body.username === 'string' ? body.username.trim().toLowerCase().slice(0, 100) : '';
  const codeHash = await sha256Hex(cleanCode(body.code));
  const hash = await hashPassword(next); // before the lookup, so every answer takes as long
  const user = await env.DB.prepare(
    'SELECT u.id, u.username, u.created_at FROM users u JOIN recovery_codes r ON r.user_id = u.id WHERE u.username_lower = ? AND r.code_hash = ? AND r.used_at IS NULL'
  ).bind(lower, codeHash).first();
  // Used up in one step: two tries at the same moment cannot both get in.
  const took = user && await env.DB.prepare('UPDATE recovery_codes SET used_at = ? WHERE user_id = ? AND code_hash = ? AND used_at IS NULL').bind(now(), user.id, codeHash).run();
  if (!took || Number(took.meta.changes) < 1) {
    await record(env, 'recover-ip:' + ip);
    return json(request, env, 401, { error: 'That username and code don\u2019t match, or the code was used before.' });
  }
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(hash, user.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id),
    env.DB.prepare('DELETE FROM auth_attempts WHERE key = ?').bind('login-user:' + lower),
  ]);
  return startSession(request, env, user, 200);
}


// ---------- Cloud saves and account game shelf (signed-in users only) ----------
const HASH_RE = /^(s256-[0-9a-f]{64}|fnv-[0-9a-f]{1,8}[0-9a-f]{1,8}-\d{1,12})$/;
const SAVE_MAX_KEY = 1024;
const SAVE_MAX_KEYS = 2000;
const SAVE_MAX_CHARS = 5 * 1024 * 1024;   // same per-game limit as the site's local saves
const SAVE_MAX_JSON = 1900000;            // stays under D1's 2 MB row limit
const MAX_SAVE_GAMES = 500;
const SHELF_MAX_BYTES = 1500000;          // raw file size; base64 stays under D1's 2 MB row limit
const SHELF_MAX_GAMES = 20;
const SHELF_MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const nowMs = () => Date.now();

function cleanEntries(raw) {
  if (!Array.isArray(raw)) return null;
  const out = [];
  let total = 0;
  for (const p of raw) {
    if (!Array.isArray(p) || p.length !== 2 || typeof p[0] !== 'string' || typeof p[1] !== 'string') return null;
    if (p[0].length > SAVE_MAX_KEY) return null;
    total += p[0].length + p[1].length;
    if (total > SAVE_MAX_CHARS || out.length >= SAVE_MAX_KEYS) return null;
    out.push([p[0], p[1]]);
  }
  return out;
}
function cleanName(v, max = 200) {
  if (typeof v !== 'string') return null;
  const n = v.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return n ? n.slice(0, max) : null;
}
function saveRow(row) {
  if (!row) return null;
  let entries = [];
  try { entries = JSON.parse(row.entries); } catch (e) { entries = []; }
  return { hash: row.game_hash, name: row.name || null, entries, rev: Number(row.rev), updatedAt: Number(row.updated_at) };
}
async function getSaveRow(env, uid, hash) {
  return env.DB.prepare('SELECT game_hash, name, entries, rev, updated_at FROM cloud_saves WHERE user_id = ? AND game_hash = ?').bind(uid, hash).first();
}

async function listSaves(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const rows = await env.DB.prepare('SELECT game_hash, name, rev, updated_at, LENGTH(entries) AS size FROM cloud_saves WHERE user_id = ? ORDER BY updated_at DESC')
    .bind(s.uid).all();
  return json(request, env, 200, { saves: (rows.results || []).map((r) => ({ hash: r.game_hash, name: r.name || null, rev: Number(r.rev), updatedAt: Number(r.updated_at), size: Number(r.size) })) });
}

async function getSave(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body || typeof body.hash !== 'string' || !HASH_RE.test(body.hash)) return json(request, env, 400, { error: 'Unknown game.' });
  return json(request, env, 200, { save: saveRow(await getSaveRow(env, s.uid, body.hash)) });
}

// Optimistic concurrency: the client sends the rev it last saw (0 if none).
// If the stored rev differs, another device wrote in between: 409 with the stored copy.
async function putSave(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body || typeof body.hash !== 'string' || !HASH_RE.test(body.hash)) return json(request, env, 400, { error: 'Unknown game.' });
  const entries = cleanEntries(body.entries);
  if (!entries) return json(request, env, 400, { error: 'Save data is not valid.' });
  const text = JSON.stringify(entries);
  if (text.length > SAVE_MAX_JSON) return json(request, env, 413, { error: 'These saves are too large to sync.' });
  const baseRev = Number.isInteger(body.baseRev) && body.baseRev >= 0 ? body.baseRev : 0;
  const name = cleanName(body.name);
  const existing = await getSaveRow(env, s.uid, body.hash);
  const curRev = existing ? Number(existing.rev) : 0;
  if (curRev !== baseRev && body.force !== true) {
    return json(request, env, 409, { conflict: true, save: saveRow(existing) });
  }
  if (!existing) {
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM cloud_saves WHERE user_id = ?').bind(s.uid).first();
    if (n && Number(n.n) >= MAX_SAVE_GAMES) return json(request, env, 409, { error: 'Your account already syncs saves for ' + MAX_SAVE_GAMES + ' games.' });
  }
  const rev = curRev + 1;
  const t = nowMs();
  await env.DB.prepare(
    'INSERT INTO cloud_saves (user_id, game_hash, name, entries, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?) ' +
    'ON CONFLICT(user_id, game_hash) DO UPDATE SET name = COALESCE(excluded.name, cloud_saves.name), entries = excluded.entries, rev = excluded.rev, updated_at = excluded.updated_at'
  ).bind(s.uid, body.hash, name, text, rev, t).run();
  return json(request, env, 200, { save: { hash: body.hash, rev, updatedAt: t } });
}

async function listShelf(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const rows = await env.DB.prepare('SELECT game_hash, name, type, size, updated_at FROM shelf_games WHERE user_id = ? ORDER BY updated_at DESC')
    .bind(s.uid).all();
  return json(request, env, 200, { games: (rows.results || []).map((r) => ({ hash: r.game_hash, name: r.name, type: r.type, size: Number(r.size), updatedAt: Number(r.updated_at) })),
    limits: { maxBytes: SHELF_MAX_BYTES, maxGames: SHELF_MAX_GAMES } });
}

async function getShelfGame(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body || typeof body.hash !== 'string' || !HASH_RE.test(body.hash)) return json(request, env, 400, { error: 'Unknown game.' });
  const row = await env.DB.prepare('SELECT game_hash, name, type, size, data FROM shelf_games WHERE user_id = ? AND game_hash = ?').bind(s.uid, body.hash).first();
  if (!row) return json(request, env, 404, { error: 'That game is not on your shelf.' });
  return json(request, env, 200, { game: { hash: row.game_hash, name: row.name, type: row.type, size: Number(row.size), data: row.data } });
}

async function putShelfGame(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body || typeof body.hash !== 'string' || !HASH_RE.test(body.hash)) return json(request, env, 400, { error: 'Unknown game.' });
  const name = cleanName(body.name);
  if (!name) return json(request, env, 400, { error: 'Missing game name.' });
  const type = typeof body.type === 'string' && /^[\w.+-]{0,60}\/?[\w.+-]{0,60}$/.test(body.type) && body.type ? body.type : 'text/html';
  const data = typeof body.data === 'string' ? body.data : '';
  if (!data || !/^[A-Za-z0-9+/]+={0,2}$/.test(data) || data.length % 4 !== 0) return json(request, env, 400, { error: 'Game data is not valid.' });
  const size = Math.floor(data.length / 4) * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0);
  if (size > SHELF_MAX_BYTES) return json(request, env, 413, { error: 'This game file is too large for your account shelf.' });
  const existing = await env.DB.prepare('SELECT size FROM shelf_games WHERE user_id = ? AND game_hash = ?').bind(s.uid, body.hash).first();
  const totals = await env.DB.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM shelf_games WHERE user_id = ?').bind(s.uid).first();
  if (!existing && totals && Number(totals.n) >= SHELF_MAX_GAMES) {
    return json(request, env, 409, { error: 'Your account shelf is full (' + SHELF_MAX_GAMES + ' games). Remove one first.' });
  }
  const otherBytes = (totals ? Number(totals.bytes) : 0) - (existing ? Number(existing.size) : 0);
  if (otherBytes + size > SHELF_MAX_TOTAL_BYTES) return json(request, env, 409, { error: 'Your account shelf is out of space. Remove a game first.' });
  await env.DB.prepare(
    'INSERT INTO shelf_games (user_id, game_hash, name, type, size, data, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
    'ON CONFLICT(user_id, game_hash) DO UPDATE SET name = excluded.name, type = excluded.type, size = excluded.size, data = excluded.data, updated_at = excluded.updated_at'
  ).bind(s.uid, body.hash, name, type, size, data, nowMs()).run();
  return json(request, env, 200, { ok: true });
}

async function removeShelfGame(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body || typeof body.hash !== 'string' || !HASH_RE.test(body.hash)) return json(request, env, 400, { error: 'Unknown game.' });
  await env.DB.prepare('DELETE FROM shelf_games WHERE user_id = ? AND game_hash = ?').bind(s.uid, body.hash).run();
  return json(request, env, 200, { ok: true });
}

// ---------- Desktop sync: settings, icon positions, Files and game shortcuts (signed-in users only) ----------
// One row per item. Deletions are kept as small "deleted" rows so other devices remove the item too.
// Each write bumps rev; a write must name the rev it started from (baseRev), else 409 with the stored copy.
const DESK_KINDS = { settings: /^(desktop|icons)$/, file: /^\/[^\u0000-\u001f\u007f]{0,999}$/, shortcut: /^sc[a-z0-9]{1,40}$/ };
const DESK_INLINE_MAX = 1900000;          // characters kept in the D1 row; stays under D1's 2 MB row limit
const DESK_MAX_ITEM = 90 * 1024 * 1024;   // characters of one file or shortcut; bigger ones go to R2. The JSON request stays under the 100 MB body limit
const DESK_R2_PREFIX = 'r2:';             // D1 data for an R2 item is "r2:" + the object key
const DESK_MAX_SETTINGS = 100000;
const DESK_MAX_LIVE = 2000;               // live items per account
const DESK_MAX_SHORTCUTS = 200;
const DESK_MAX_TOTAL = 1024 * 1024 * 1024; // characters across live items (1 GB)
const DESK_MAX_ROWS = 6000;               // including deletion markers
const DESK_GET_MAX = 50;                  // items per /desktop/get
const DESK_GET_BYTES = 6 * 1024 * 1024;   // data per /desktop/get response; the rest is fetched next time
const DESK_TOMBSTONE_MS = 90 * 24 * 3600 * 1000;

function deskKey(kind, key) {
  return typeof kind === 'string' && Object.prototype.hasOwnProperty.call(DESK_KINDS, kind) && typeof key === 'string' && DESK_KINDS[kind].test(key);
}
function deskR2Key(uid, kind, key, rev) {
  return 'u/' + uid + '/' + kind + '/' + encodeURIComponent(key) + '/' + rev + '-' + crypto.randomUUID();
}
function deskR2Ref(data) { const d = String(data || ''); return d.startsWith(DESK_R2_PREFIX) ? d.slice(DESK_R2_PREFIX.length) : null; }
async function deskR2Delete(env, objKey) {
  if (!objKey || !env.DESKTOP_FILES) return;
  try { await env.DESKTOP_FILES.delete(objKey); } catch (e) { console.error('desktop r2 delete failed', e); }
}
async function deskR2DeletePrefix(env, uid) {
  let cursor;
  do {
    const page = await env.DESKTOP_FILES.list({ prefix: 'u/' + uid + '/', cursor });
    const keys = (page.objects || []).map((o) => o.key);
    if (keys.length) await env.DESKTOP_FILES.delete(keys);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
}
async function deskLoad(env, row) {
  const ref = deskR2Ref(row.data);
  if (!ref) return row.data || '';
  if (!env.DESKTOP_FILES) return null;
  const obj = await env.DESKTOP_FILES.get(ref);
  return obj ? await obj.text() : null;
}

function deskMeta(r) {
  return { kind: r.kind, key: r.item_key, rev: Number(r.rev), updatedAt: Number(r.updated_at), deleted: !!Number(r.deleted), size: Number(r.size) };
}

async function listDesktop(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  // Old deletion markers are no longer needed once every device has had months to see them.
  await env.DB.prepare('DELETE FROM desktop_items WHERE user_id = ? AND deleted = 1 AND updated_at < ?').bind(s.uid, nowMs() - DESK_TOMBSTONE_MS).run();
  const rows = await env.DB.prepare('SELECT kind, item_key, rev, updated_at, deleted, size FROM desktop_items WHERE user_id = ?').bind(s.uid).all();
  return json(request, env, 200, { items: (rows.results || []).map(deskMeta),
    limits: { maxItem: DESK_MAX_ITEM, maxLive: DESK_MAX_LIVE, maxShortcuts: DESK_MAX_SHORTCUTS, maxTotal: DESK_MAX_TOTAL } });
}

async function getDesktop(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body || !Array.isArray(body.items) || body.items.length > DESK_GET_MAX) return json(request, env, 400, { error: 'Ask for up to ' + DESK_GET_MAX + ' items.' });
  const out = [];
  let bytes = 0, more = false;
  for (const it of body.items) {
    if (!it || !deskKey(it.kind, it.key)) return json(request, env, 400, { error: 'Unknown item.' });
    const r = await env.DB.prepare('SELECT kind, item_key, rev, updated_at, deleted, size, data FROM desktop_items WHERE user_id = ? AND kind = ? AND item_key = ?').bind(s.uid, it.kind, it.key).first();
    if (!r) continue;
    const len = Number(r.size) || String(r.data || '').length;
    if (out.length && bytes + len > DESK_GET_BYTES) { more = true; break; }
    const loaded = await deskLoad(env, r);
    if (loaded === null) continue; // R2 object unavailable; the device asks again later
    bytes += len;
    const m = deskMeta(r); m.data = loaded;
    out.push(m);
  }
  return json(request, env, 200, { items: out, more });
}

async function putDesktop(request, env) {
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const body = await readJsonObject(request);
  if (!body || !deskKey(body.kind, body.key)) return json(request, env, 400, { error: 'Unknown item.' });
  const deleted = body.deleted === true;
  const data = deleted ? '' : body.data;
  if (!deleted) {
    if (typeof data !== 'string' || !data) return json(request, env, 400, { error: 'Missing data.' });
    if (data.length > (body.kind === 'settings' ? DESK_MAX_SETTINGS : DESK_MAX_ITEM)) return json(request, env, 413, { error: 'This item is too large to sync.' });
    if (data.length > DESK_INLINE_MAX && !env.DESKTOP_FILES) return json(request, env, 503, { error: 'Large files cannot be saved to your account right now.' });
    try { const o = JSON.parse(data); if (body.kind !== 'settings' && (!o || typeof o !== 'object')) throw new Error('bad'); } catch (e) { return json(request, env, 400, { error: 'Data is not valid.' }); }
  }
  const baseRev = Number.isInteger(body.baseRev) && body.baseRev >= 0 ? body.baseRev : 0;
  const existing = await env.DB.prepare('SELECT kind, item_key, rev, updated_at, deleted, size, data FROM desktop_items WHERE user_id = ? AND kind = ? AND item_key = ?').bind(s.uid, body.kind, body.key).first();
  const curRev = existing ? Number(existing.rev) : 0;
  if (curRev !== baseRev && body.force !== true) return json(request, env, 409, { conflict: true, item: existing ? deskMeta(existing) : null });
  if (!existing && deleted) return json(request, env, 200, { item: { kind: body.kind, key: body.key, rev: 0, updatedAt: 0, deleted: true, size: 0 } });
  if (!deleted) {
    const t = await env.DB.prepare(
      'SELECT COUNT(*) AS rows_n, COALESCE(SUM(CASE WHEN deleted = 0 THEN 1 ELSE 0 END), 0) AS live, COALESCE(SUM(CASE WHEN deleted = 0 THEN size ELSE 0 END), 0) AS bytes, ' +
      'COALESCE(SUM(CASE WHEN deleted = 0 AND kind = \'shortcut\' THEN 1 ELSE 0 END), 0) AS shortcuts FROM desktop_items WHERE user_id = ?'
    ).bind(s.uid).first();
    const wasLive = existing && !Number(existing.deleted);
    const otherBytes = Number(t.bytes) - (wasLive ? Number(existing.size) : 0);
    if (!existing && Number(t.rows_n) >= DESK_MAX_ROWS) return json(request, env, 409, { error: 'Your account desktop has too many items. Remove some first.', limit: true });
    if (!wasLive && Number(t.live) >= DESK_MAX_LIVE) return json(request, env, 409, { error: 'Your account desktop is full (' + DESK_MAX_LIVE + ' items).', limit: true });
    if (!wasLive && body.kind === 'shortcut' && Number(t.shortcuts) >= DESK_MAX_SHORTCUTS) return json(request, env, 409, { error: 'Your account already syncs ' + DESK_MAX_SHORTCUTS + ' game shortcuts.', limit: true });
    if (otherBytes + data.length > DESK_MAX_TOTAL) return json(request, env, 409, { error: 'Your account desktop is out of space.', limit: true });
  }
  const rev = curRev + 1;
  const at = Math.max(nowMs(), existing ? Number(existing.updated_at) + 1 : 0);
  let stored = deleted ? '' : data;
  let newObj = null;
  if (!deleted && data.length > DESK_INLINE_MAX) {
    newObj = deskR2Key(s.uid, body.kind, body.key, rev);
    await env.DESKTOP_FILES.put(newObj, data, { httpMetadata: { contentType: 'application/json' } });
    stored = DESK_R2_PREFIX + newObj;
  }
  try {
    await env.DB.prepare(
      'INSERT INTO desktop_items (user_id, kind, item_key, data, size, deleted, rev, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ' +
      'ON CONFLICT(user_id, kind, item_key) DO UPDATE SET data = excluded.data, size = excluded.size, deleted = excluded.deleted, rev = excluded.rev, updated_at = excluded.updated_at'
    ).bind(s.uid, body.kind, body.key, stored, deleted ? 0 : data.length, deleted ? 1 : 0, rev, at).run();
  } catch (e) {
    await deskR2Delete(env, newObj);
    throw e;
  }
  // The previous version's R2 object (if any) is no longer referenced.
  if (existing) await deskR2Delete(env, deskR2Ref(existing.data));
  return json(request, env, 200, { item: { kind: body.kind, key: body.key, rev, updatedAt: at, deleted, size: deleted ? 0 : data.length } });
}

// ---------- People: friends, who is online, files for a friend, watching together ----------
const MAX_FRIENDS = 100, MAX_ASKING = 30, ASKS_PER_HOUR = 30;
const ONLINE_FOR = 150;                   // seconds after the last sign of life; a tab in the background checks in once a minute
const AWAY_AFTER = 90;                    // seconds since the last check-in that said the person is there
const PRESENCE_EVERY = 45;                // presence that did not change is written at most this often (seconds)
const SEND_MAX = 64 * 1024 * 1024, SEND_WAITING = 200 * 1024 * 1024, SEND_MAX_FILES = 50; // per file, and waiting for one person
const SEND_DAYS = 7;
const ROOM_HOST_GONE = 150, ROOM_IN = 40, ROOM_HOURS = 12;
const ID_RE = /^[A-Za-z0-9_-]{22}$/;
const newId = () => b64url(crypto.getRandomValues(new Uint8Array(16)));

const peopleDbs = new WeakSet();
async function hasPeople(env) {
  if (peopleDbs.has(env.DB)) return true;
  try { for (const t of ['friends', 'presence', 'transfers', 'rooms']) await env.DB.prepare('SELECT 1 FROM ' + t + ' LIMIT 1').first(); } catch (e) { return false; }
  peopleDbs.add(env.DB);
  return true;
}
// The signed-in person and the request's JSON, or the answer that refuses it.
async function person(request, env) {
  if (!await hasPeople(env)) return { no: notReady(request, env) };
  const s = await currentSession(request, env);
  if (!s) return { no: notSignedIn(request, env) };
  const body = await readJsonObject(request);
  if (!body) return { no: json(request, env, 400, { error: 'Send JSON.' }) };
  return { s, body };
}
async function userNamed(env, name) {
  return typeof name === 'string' && USERNAME_RE.test(name) ? await env.DB.prepare('SELECT id, username FROM users WHERE username_lower = ?').bind(name.toLowerCase()).first() : null;
}
async function areFriends(env, a, b) {
  return !!await env.DB.prepare("SELECT 1 FROM friends WHERE user_id = ? AND other_id = ? AND state = 'friends'").bind(a, b).first();
}
// Removes files between or of people: the rows first, so nobody can start to fetch one that is going.
async function dropTransfers(env, where, ...args) {
  const rows = (await env.DB.prepare('SELECT id FROM transfers WHERE ' + where).bind(...args).all()).results || [];
  if (!rows.length) return;
  await env.DB.prepare('DELETE FROM transfers WHERE ' + where).bind(...args).run();
  await Promise.all(rows.map((r) => deskR2Delete(env, 't/' + r.id)));
}
let sweptAt = 0;
async function sweep(env) { // now and then: old files, uploads that never finished, old rooms
  if (now() - sweptAt < 3600) return;
  sweptAt = now();
  await dropTransfers(env, "id IN (SELECT id FROM transfers WHERE created_at < ?1 OR (state = 'new' AND created_at < ?2) LIMIT 40)", now() - SEND_DAYS * 86400, now() - 3600);
  await env.DB.prepare('DELETE FROM rooms WHERE created_at < ?').bind(now() - ROOM_HOURS * 3600).run();
}

async function syncPeople(request, env) {
  const { no, s, body } = await person(request, env);
  if (no) return no;
  const t = now(), hidden = body.hidden === true ? 1 : 0, active = body.active === true;
  await sweep(env);
  const old = await env.DB.prepare('SELECT seen_at, active_at, hidden, doing FROM presence WHERE user_id = ?').bind(s.uid).first();
  // Only the device in use says what is being played; another one that lies idle leaves it alone while the first is in use.
  const doing = active ? cleanName(typeof body.doing === 'string' ? body.doing : '', 80) || '' : old && t - Number(old.active_at) < AWAY_AFTER ? old.doing : '';
  if (!old || t - Number(old.seen_at) >= PRESENCE_EVERY || Number(old.hidden) !== hidden || old.doing !== doing || (active && t - Number(old.active_at) >= PRESENCE_EVERY)) {
    await env.DB.prepare('INSERT INTO presence (user_id, seen_at, active_at, hidden, doing) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET seen_at = excluded.seen_at, active_at = MAX(active_at, excluded.active_at), hidden = excluded.hidden, doing = excluded.doing')
      .bind(s.uid, t, active ? t : 0, hidden, doing).run();
  }
  const rows = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).all()).results || [];
  const mine = await rows('SELECT f.state AS state, u.username AS name, p.seen_at AS seen, p.active_at AS active, p.hidden AS hidden, p.doing AS doing FROM friends f JOIN users u ON u.id = f.other_id LEFT JOIN presence p ON p.user_id = f.other_id WHERE f.user_id = ? ORDER BY u.username_lower', s.uid);
  const asked = await rows("SELECT u.username AS name FROM friends f JOIN users u ON u.id = f.user_id WHERE f.other_id = ?1 AND f.state = 'asked' AND NOT EXISTS (SELECT 1 FROM friends b WHERE b.user_id = ?1 AND b.other_id = f.user_id) ORDER BY f.created_at DESC LIMIT 50", s.uid);
  const files = await rows("SELECT t.id AS id, t.name AS name, t.size AS size, t.state AS state, t.created_at AS at, t.from_id = ?1 AS out, u.username AS who FROM transfers t JOIN users u ON u.id = CASE WHEN t.from_id = ?1 THEN t.to_id ELSE t.from_id END WHERE (t.to_id = ?1 AND t.state = 'waiting') OR (t.from_id = ?1 AND t.state <> 'new') ORDER BY t.created_at DESC LIMIT 100", s.uid);
  const rooms = await rows("SELECT r.id AS id, r.title AS title, r.video AS video, r.invited AS invited, u.username AS host FROM rooms r JOIN friends f ON f.user_id = ?1 AND f.other_id = r.host_id AND f.state = 'friends' JOIN users u ON u.id = r.host_id JOIN presence p ON p.user_id = r.host_id AND p.room_id = r.id AND p.room_at > ?2", s.uid, t - ROOM_HOST_GONE);
  const named = (state) => mine.filter((f) => f.state === state).map((f) => f.name);
  const file = (f) => ({ id: f.id, name: f.name, size: Number(f.size), at: Number(f.at), who: f.who, state: f.state });
  return json(request, env, 200, {
    friends: mine.filter((f) => f.state === 'friends').map((f) => {
      const on = !Number(f.hidden) && t - Number(f.seen || 0) < ONLINE_FOR;
      return { name: f.name, state: !on ? 'offline' : t - Number(f.active) < AWAY_AFTER ? 'online' : 'away', doing: on ? f.doing : '' };
    }),
    asked: asked.map((f) => f.name), asking: named('asked'), blocked: named('blocked'),
    inbox: files.filter((f) => !Number(f.out)).map(file), outbox: files.filter((f) => Number(f.out)).map(file),
    invites: rooms.filter((r) => JSON.parse(r.invited).includes(Number(s.uid))).map((r) => ({ id: r.id, title: r.title, video: r.video, host: r.host })),
  });
}

async function friend(request, env) {
  const { no, s, body } = await person(request, env);
  if (no) return no;
  const u = await userNamed(env, body.name);
  if (!u) return json(request, env, 404, { error: 'Nobody here has that username.' });
  const me = Number(s.uid), other = Number(u.id), t = now();
  if (other === me) return json(request, env, 400, { error: 'That is you.' });
  const get = async (a, b) => ((await env.DB.prepare('SELECT state FROM friends WHERE user_id = ? AND other_id = ?').bind(a, b).first()) || {}).state;
  const put = (a, b, state) => env.DB.prepare('INSERT INTO friends (user_id, other_id, state, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(user_id, other_id) DO UPDATE SET state = excluded.state').bind(a, b, state, t);
  const drop = (a, b) => env.DB.prepare("DELETE FROM friends WHERE user_id = ? AND other_id = ? AND state <> 'blocked'").bind(a, b);
  const mine = await get(me, other), theirs = await get(other, me);
  if (body.do === 'add') {
    if (mine === 'friends') return json(request, env, 200, { ok: true, friends: true, name: u.username });
    const n = await env.DB.prepare("SELECT COALESCE(SUM(state = 'friends'), 0) AS friends, COALESCE(SUM(state = 'asked'), 0) AS asking FROM friends WHERE user_id = ?").bind(me).first();
    if (Number(n.friends) >= MAX_FRIENDS) return json(request, env, 409, { error: 'You have ' + MAX_FRIENDS + ' friends here already, which is the limit.' });
    if (theirs === 'asked') { await env.DB.batch([put(me, other, 'friends'), put(other, me, 'friends')]); return json(request, env, 200, { ok: true, friends: true, name: u.username }); }
    if (Number(n.asking) >= MAX_ASKING || await countSince(env, 'friend:' + me, t - 3600) >= ASKS_PER_HOUR) return json(request, env, 429, { error: 'That is a lot of requests. Wait for some answers first.' });
    await record(env, 'friend:' + me);
    await put(me, other, 'asked').run(); // someone who blocked this person gets no request; the answer does not tell
    return json(request, env, 200, { ok: true, friends: false, name: u.username });
  }
  if (body.do === 'unblock') { await env.DB.prepare("DELETE FROM friends WHERE user_id = ? AND other_id = ? AND state = 'blocked'").bind(me, other).run(); return json(request, env, 200, { ok: true }); }
  if (body.do !== 'remove' && body.do !== 'block') return json(request, env, 400, { error: 'Unknown action.' });
  await env.DB.batch([drop(me, other), drop(other, me)].concat(body.do === 'block' ? [put(me, other, 'blocked')] : []));
  await dropTransfers(env, '(from_id = ?1 AND to_id = ?2) OR (from_id = ?2 AND to_id = ?1)', me, other);
  return json(request, env, 200, { ok: true });
}

async function sendFile(request, env) {
  const { no, s, body } = await person(request, env);
  if (no) return no;
  if (!env.DESKTOP_FILES) return json(request, env, 503, { error: 'Files can\u2019t be sent right now.' });
  const u = await userNamed(env, body.to), size = body.size;
  if (!u || !await areFriends(env, s.uid, u.id)) return json(request, env, 403, { error: 'You can only send files to friends.' });
  const name = String(cleanName(typeof body.name === 'string' ? body.name : '', 150) || '').replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^[.\s]+/, '');
  if (!name || !Number.isInteger(size) || size < 1) return json(request, env, 400, { error: 'This file can\u2019t be sent.' });
  if (size > SEND_MAX) return json(request, env, 413, { error: 'Files can be up to 64 MB.' });
  const w = await env.DB.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(size), 0) AS bytes FROM transfers WHERE to_id = ? AND state IN ('new', 'waiting')").bind(u.id).first();
  if (Number(w.n) >= SEND_MAX_FILES || Number(w.bytes) + size > SEND_WAITING) return json(request, env, 409, { error: 'Too much is waiting for ' + u.username + ' already. They have to accept or decline some first.' });
  const id = newId();
  await env.DB.prepare("INSERT INTO transfers (id, from_id, to_id, name, size, state, created_at) VALUES (?, ?, ?, ?, ?, 'new', ?)").bind(id, s.uid, u.id, name, size, now()).run();
  return json(request, env, 200, { id });
}
async function uploadFile(request, env, id) {
  if (!await hasPeople(env) || !env.DESKTOP_FILES) return notReady(request, env);
  const s = await currentSession(request, env);
  if (!s) return notSignedIn(request, env);
  const row = ID_RE.test(id || '') ? await env.DB.prepare("SELECT id, to_id, size FROM transfers WHERE id = ? AND from_id = ? AND state = 'new'").bind(id, s.uid).first() : null;
  if (!row) return json(request, env, 404, { error: 'Not found.' });
  // The bytes go straight to R2: never held in memory, and never more than was announced.
  if (Number(request.headers.get('Content-Length')) !== Number(row.size) || !request.body) return json(request, env, 400, { error: 'The file is not the size it said.' });
  const key = 't/' + id;
  let put = null;
  try { put = await env.DESKTOP_FILES.put(key, request.body, { httpMetadata: { contentType: 'application/octet-stream' } }); } catch (e) { console.error('send failed', e); }
  // It may have been cancelled, or the friendship ended, while it was uploading.
  const ok = put && Number(put.size) === Number(row.size) && await areFriends(env, s.uid, row.to_id) && (await env.DB.prepare("UPDATE transfers SET state = 'waiting', created_at = ? WHERE id = ? AND state = 'new'").bind(now(), id).run()).meta.changes;
  if (ok) return json(request, env, 200, { ok: true });
  await dropTransfers(env, 'id = ?', id);
  await deskR2Delete(env, key);
  return json(request, env, 502, { error: 'The file did not arrive whole. Try again.' });
}
async function takeFile(request, env) {
  const { no, s, body } = await person(request, env);
  if (no) return no;
  const row = await env.DB.prepare("SELECT id, size FROM transfers WHERE id = ? AND to_id = ? AND state = 'waiting'").bind(String(body.id || ''), s.uid).first();
  const obj = row && env.DESKTOP_FILES ? await env.DESKTOP_FILES.get('t/' + row.id) : null;
  if (!obj) return json(request, env, 404, { error: 'This file is no longer there.' });
  return new Response(obj.body, { status: 200, headers: Object.assign({ 'Content-Type': 'application/octet-stream', 'Content-Length': String(row.size), 'Content-Disposition': 'attachment', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }, corsHeaders(request, env)) });
}
// The person who gets a file accepted or declined it; the one who sent it may take it back, or clear it from the list.
async function doneFile(request, env) {
  const { no, s, body } = await person(request, env);
  if (no) return no;
  const id = String(body.id || '');
  const got = await env.DB.prepare("UPDATE transfers SET state = ? WHERE id = ? AND to_id = ? AND state = 'waiting'").bind(body.kept === true ? 'taken' : 'declined', id, s.uid).run();
  if (got.meta.changes) await deskR2Delete(env, 't/' + id);
  else await dropTransfers(env, 'id = ? AND from_id = ?', id, s.uid);
  return json(request, env, 200, { ok: true });
}

async function watchRoom(request, env) {
  const { no, s, body } = await person(request, env);
  if (no) return no;
  const me = Number(s.uid), t = now(), DO = body.do;
  const enter = (id) => env.DB.prepare('INSERT INTO presence (user_id, seen_at, active_at, room_id, room_at) VALUES (?1, ?2, 0, ?3, ?2) ON CONFLICT(user_id) DO UPDATE SET room_id = excluded.room_id, room_at = excluded.room_at').bind(me, id ? t : 0, id).run();
  const video = typeof body.video === 'string' && /^[\w-]{11}$/.test(body.video) ? body.video : '';
  const position = Number.isFinite(body.position) ? Math.min(Math.max(body.position, 0), 360000) : 0;
  let id = String(body.id || '');
  if (DO === 'start') {
    if (!video) return json(request, env, 400, { error: 'That isn\u2019t a YouTube video.' });
    id = newId();
    await env.DB.batch([env.DB.prepare('DELETE FROM rooms WHERE host_id = ?').bind(me),
      env.DB.prepare('INSERT INTO rooms (id, host_id, video, title, playing, position, set_at, created_at) VALUES (?, ?, ?, ?, 0, ?, ?, ?)').bind(id, me, video, cleanName(typeof body.title === 'string' ? body.title : '', 160) || '', position, nowMs(), t)]);
    await enter(id);
  }
  const r = await env.DB.prepare('SELECT r.*, u.username AS host, p.room_id AS host_room, p.room_at AS host_at FROM rooms r JOIN users u ON u.id = r.host_id LEFT JOIN presence p ON p.user_id = r.host_id WHERE r.id = ?').bind(id).first();
  const mine = r && Number(r.host_id) === me;
  // The room lasts as long as its host is in it. Someone invited must still be the host's friend.
  if (!r || (!mine && (r.host_room !== id || t - Number(r.host_at) > ROOM_HOST_GONE || !JSON.parse(r.invited).includes(me) || !await areFriends(env, r.host_id, me)))) {
    return json(request, env, 404, { error: 'This has ended.' });
  }
  if (DO === 'leave') {
    await env.DB.prepare('UPDATE presence SET room_id = NULL, room_at = 0 WHERE user_id = ? AND room_id = ?').bind(me, id).run();
    if (mine) await env.DB.prepare('DELETE FROM rooms WHERE id = ?').bind(id).run();
    return json(request, env, 200, { ok: true });
  }
  if (DO === 'invite') {
    if (!mine) return json(request, env, 403, { error: 'Only the person who started it can invite.' });
    const list = new Set(JSON.parse(r.invited));
    for (const name of (Array.isArray(body.names) ? body.names : []).slice(0, 20)) { const u = await userNamed(env, name); if (u && await areFriends(env, me, u.id)) list.add(Number(u.id)); }
    await env.DB.prepare('UPDATE rooms SET invited = ? WHERE id = ?').bind(JSON.stringify([...list].slice(0, 50)), id).run();
  } else if (DO === 'set') { // anyone in the room may play, pause, skip or change the video; a change made on an old state is refused
    const done = await env.DB.prepare('UPDATE rooms SET video = ?, title = ?, playing = ?, position = ?, set_at = ?, rev = rev + 1 WHERE id = ? AND rev = ?')
      .bind(video || r.video, video && video !== r.video ? cleanName(typeof body.title === 'string' ? body.title : '', 160) || '' : r.title, body.playing === true ? 1 : 0, position, nowMs(), id, Number.isInteger(body.rev) ? body.rev : -1).run();
    if (done.meta.changes) Object.assign(r, await env.DB.prepare('SELECT video, title, playing, position, set_at, rev FROM rooms WHERE id = ?').bind(id).first());
  } else if (!['start', 'join', 'sync'].includes(DO)) return json(request, env, 400, { error: 'Unknown action.' });
  const in_ = await env.DB.prepare('SELECT room_id, room_at FROM presence WHERE user_id = ?').bind(me).first();
  if (!in_ || in_.room_id !== id || t - Number(in_.room_at) >= 15) await enter(id);
  const people = (await env.DB.prepare('SELECT u.username AS name FROM presence p JOIN users u ON u.id = p.user_id WHERE p.room_id = ? AND p.room_at > ? ORDER BY u.username_lower').bind(id, t - ROOM_IN).all()).results || [];
  return json(request, env, 200, { room: { id, host: r.host, mine: !!mine, video: r.video, title: r.title, playing: !!Number(r.playing), position: Number(r.position), at: Number(r.set_at), now: nowMs(), rev: Number(r.rev), people: people.map((p) => p.name) } });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname.replace(/^\/api(?=\/)/, '').replace(/\/+$/, '') || '/';
    const method = request.method;

    if (method === 'OPTIONS') {
      const h = corsHeaders(request, env);
      if (h['Access-Control-Allow-Origin']) {
        h['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS';
        h['Access-Control-Allow-Headers'] = 'Content-Type, Authorization';
        h['Access-Control-Max-Age'] = '600';
      }
      return new Response(null, { status: 204, headers: h });
    }

    try {
      if (method === 'GET' && path === '/health') return json(request, env, 200, { ok: true });
      if (method === 'GET' && path === '/me') return await me(request, env);
      if (method === 'GET' && path === '/sessions') return await listSessions(request, env);
      if (method === 'GET' && path === '/recovery') return await recoveryState(request, env);
      if (method === 'GET' && path === '/saves') return await listSaves(request, env);
      if (method === 'GET' && path === '/shelf') return await listShelf(request, env);
      if (method === 'GET' && path === '/desktop') return await listDesktop(request, env);
      if (method === 'POST') {
        // CSRF / sandboxed-game guard: POSTs must come from an allowed site origin with JSON.
        const origin = request.headers.get('Origin');
        if (!origin || !allowedOrigins(env).includes(origin)) return json(request, env, 403, { error: 'Origin not allowed.' });
        if (path === '/people/upload') return await uploadFile(request, env, url.searchParams.get('id')); // the only one that takes bytes
        if (!(request.headers.get('Content-Type') || '').toLowerCase().startsWith('application/json')) {
          return json(request, env, 415, { error: 'Send JSON.' });
        }
        if (path === '/signup') return await signup(request, env);
        if (path === '/login') return await login(request, env);
        if (path === '/logout') return await logout(request, env);
        if (path === '/change-password') return await changePassword(request, env);
        if (path === '/delete-account') return await deleteAccount(request, env);
        if (path === '/logout-all') return await logoutAll(request, env);
        if (path === '/sessions/revoke') return await revokeSession(request, env);
        if (path === '/recovery/create') return await createRecovery(request, env);
        if (path === '/recover') return await recover(request, env);
        if (path === '/saves/get') return await getSave(request, env);
        if (path === '/saves/put') return await putSave(request, env);
        if (path === '/shelf/get') return await getShelfGame(request, env);
        if (path === '/shelf/put') return await putShelfGame(request, env);
        if (path === '/shelf/remove') return await removeShelfGame(request, env);
        if (path === '/desktop/get') return await getDesktop(request, env);
        if (path === '/desktop/put') return await putDesktop(request, env);
        if (path === '/people/sync') return await syncPeople(request, env);
        if (path === '/people/friend') return await friend(request, env);
        if (path === '/people/send') return await sendFile(request, env);
        if (path === '/people/take') return await takeFile(request, env);
        if (path === '/people/done') return await doneFile(request, env);
        if (path === '/people/room') return await watchRoom(request, env);
      }
      return json(request, env, 404, { error: 'Not found.' });
    } catch (e) {
      console.error('accounts error', e && e.stack || e);
      return json(request, env, 500, { error: 'Something went wrong. Try again.' });
    }
  },
};
