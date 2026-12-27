// Browser tests for the desktop. Needs Node 22+ and Playwright with Chromium (not a site dependency).
//   node tests/os.test.mjs            run everything
//   node tests/os.test.mjs offline    run only tests whose name contains "offline"
// SITE_ROOT=/path/to/checkout tests another copy of the site.
// Nothing leaves this computer: the accounts API is the real Worker code running in this process on an
// in-memory database, and every other outside request is blocked.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import worker from '../worker/src/index.js';
import { makeD1 } from '../worker/dev/d1-shim.mjs';
import { makeR2 } from '../worker/dev/r2-shim.mjs';
const { chromium, devices } = createRequire(import.meta.url)('playwright');

const ROOT = path.resolve(process.env.SITE_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'));
const OFFLINE = pathToFileURL(path.join(ROOT, 'offline/uiohjio-games-offline.html')).href;
const API = 'https://api.sueur.info';
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.mp3': 'audio/mpeg' };
const DESKTOP = { viewport: { width: 1366, height: 800 } };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]);
  if (p === '/') p = '/index.html';
  const file = path.join(ROOT, p);
  if (!file.startsWith(ROOT + path.sep)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    res.writeHead(err ? 404 : 200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
    res.end(err ? '' : data);
  });
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const SITE = 'http://127.0.0.1:' + server.address().port;
const browser = await chromium.launch();

function makeApi(o) { // { devices: false }: the server before signed-in devices and recovery codes
  return { DB: makeD1(':memory:', o), ALLOWED_ORIGINS: SITE, SESSION_DAYS: '30', DESKTOP_FILES: makeR2() };
}
// One context is one device. `api` is shared by the devices of one test; without it the API is unreachable.
async function device(options = DESKTOP, api = null) {
  const ctx = await browser.newContext(options);
  ctx.setDefaultTimeout(10000);
  let cookie = '';
  const errors = [];
  await ctx.route((u) => /^https?:/.test(u.protocol) && u.origin !== SITE, async (route) => {
    const q = route.request();
    if (!api || !q.url().startsWith(API)) return route.abort();
    const headers = new Headers({ Origin: SITE, 'CF-Connecting-IP': '127.0.0.1', 'User-Agent': q.headers()['user-agent'] || '' });
    if (q.headers()['content-type']) headers.set('Content-Type', q.headers()['content-type']);
    if (q.postDataBuffer()) headers.set('Content-Length', String(q.postDataBuffer().length));
    if (cookie) headers.set('Cookie', cookie);
    const out = await worker.fetch(new Request(q.url(), { method: q.method(), headers, body: q.postDataBuffer() || undefined }), api);
    const set = out.headers.get('Set-Cookie');
    if (set) cookie = set.split(';')[0];
    const h = Object.fromEntries(out.headers);
    delete h['set-cookie'];
    return route.fulfill({ status: out.status, headers: h, body: Buffer.from(await out.arrayBuffer()) });
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  return { ctx, page, errors };
}
const ready = (page) => page.waitForFunction(() => document.body.classList.contains('byog-os-desk') && window.BYOG_OS_KERNEL.launcher.getBadge && document.getElementById('byog-os-bell') && document.querySelector('.byog-os-svg[data-w10i]'));
// Someone signed in, with People open. A stand-in for YouTube's player answers the messages the real one does.
const TUBE = `<body>player<script>const S = window.S = { state: -1, t: +(new URLSearchParams(location.search).get('start') || 0), at: 0, on: false };
const now = window.now = () => S.t + (S.state === 1 ? (Date.now() - S.at) / 1000 : 0), tell = (event, info) => S.on && parent.postMessage(JSON.stringify({ event, info, id: 'x' }), new URLSearchParams(location.search).get('origin'));
const go = (state, t) => { S.t = t === undefined ? now() : t; S.at = Date.now(); S.state = state; tell('infoDelivery', { playerState: state, currentTime: S.t }); };
window.person = (what, t) => what === 'play' ? go(1) : what === 'pause' ? go(2) : (go(3, t), setTimeout(() => go(1), 150));
addEventListener('message', (e) => { const d = JSON.parse(e.data); if (d.event === 'listening' && !S.on) { S.on = true; tell('initialDelivery', { playerState: S.state, currentTime: S.t }); tell('onReady', null); }
  if (d.event === 'command') { if (d.func === 'playVideo') go(1); if (d.func === 'pauseVideo') go(2); if (d.func === 'seekTo') go(S.state === 1 ? 1 : 2, d.args[0]); } });
setInterval(() => S.state === 1 && tell('infoDelivery', { currentTime: now() }), 250);<\/script>`;
async function person(username, api, options = DESKTOP) {
  const d = await device(options, api);
  await d.ctx.route('https://www.youtube-nocookie.com/**', (r) => r.fulfill({ contentType: 'text/html', body: TUBE }));
  await desktop(d.page); assert.ok(await d.page.evaluate((u) => window.BYOGAccounts.request('/signup', 'POST', { username: u, password: 'password-1' }).then((r) => r.ok), username));
  await desktop(d.page); await openApp(d.page, 'people'); await d.page.waitForSelector('#byog-os-win-people .byog-os-people'); return d;
}
const look = async (d) => { await d.page.evaluate(() => window.BYOG_OS_KERNEL.people.check()); };
const told = (d, title) => d.page.evaluate((t) => window.BYOG_OS_KERNEL.notify.list().filter((n) => n.title === t).length, title);
async function until(fn, text, ms = 14000) { const end = Date.now() + ms; for (;;) { if (await fn()) return; assert.ok(Date.now() < end, text); await new Promise((r) => setTimeout(r, 200)); } }
// Opens the desktop as a resumed session, so boot and sign-in are skipped. `seed` fills localStorage first.
async function streamText(d) { const c = []; for await (const x of await d.createReadStream()) c.push(x); return Buffer.concat(c).toString(); }
async function desktop(page, url = SITE + '/', seed = {}) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.evaluate((s) => {
    sessionStorage.setItem('byog-os-session', 'desktop');
    for (const k in s) localStorage.setItem(k, s[k]);
  }, seed);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready(page);
}
const layerHidden = (page) => page.evaluate(() => document.getElementById('byog-os-wall-layer').hidden);
const deskImage = (page) => page.evaluate(() => getComputedStyle(document.querySelector('.byog-os-desktop')).backgroundImage);
// A browser server with its own small website, for the Browser tests. The site refuses to be framed, as most do.
async function browserServer(html) {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'uiohjo-bs-'));
  if (!process.env.CHROME) process.env.CHROME = chromium.executablePath().replace(/chromium_headless_shell-(\d+).*/, 'chromium-$1/chrome-linux64/chrome');
  if (process.getuid && process.getuid() === 0) process.env.NO_SANDBOX = '1';
  const { start } = await import('../browser-server/src/server.mjs'), { addKey } = await import('../browser-server/src/keys.mjs');
  const web = http.createServer((q, r) => {
    if (q.url === '/file') { r.writeHead(200, { 'content-type': 'text/plain', 'content-disposition': 'attachment; filename="hello.txt"' }).end('hi there'); return; }
    r.writeHead(200, { 'content-type': 'text/html', 'x-frame-options': 'DENY' }).end(html(q.url));
  });
  await new Promise((r) => web.listen(0, '127.0.0.1', r)); const at = '127.0.0.1:' + web.address().port;
  const srv = await start({ port: 0, origins: [SITE], allow: [at], data });
  return { U: 'http://' + at, srv, code: 'http://127.0.0.1:' + srv.port + '#' + addKey('max', data), async done() { await srv.close().catch(() => {}); web.close(); web.closeAllConnections(); fs.rmSync(data, { recursive: true, force: true }); } };
}
// A device whose outside services answer from here. `asked` lists every address that was contacted, except the account server and what the classic page itself loads (fonts, a Drive video).
async function outside(options = DESKTOP, api = null) {
  const d = await device(options, api), asked = d.asked = [], now = new Date(), key = (x) => x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0');
  const sec = Math.floor(now / 1000), noon = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate(), 6) / 1000, hours = [...Array(48).keys()], days = [...Array(8).keys()];
  const answer = (u) => {
    if (u.host === 'geocoding-api.open-meteo.com') return { results: [{ name: 'Testville', latitude: 12.34567, longitude: -45.67891, country: 'Nowhere', country_code: 'US' }, { name: 'Testville', latitude: 1, longitude: 2, country: 'Elsewhere', country_code: 'FR' }] };
    if (u.host === 'api.open-meteo.com') return { utc_offset_seconds: 0, current: { temperature_2m: 10, apparent_temperature: 8, relative_humidity_2m: 50, weather_code: 0, wind_speed_10m: 16, is_day: 1 }, hourly: { time: hours.map((i) => sec - (sec % 3600) + i * 3600), temperature_2m: hours.map(() => 10), weather_code: hours.map(() => 0), precipitation_probability: hours.map(() => 0), is_day: hours.map(() => 1) }, daily: { time: days.map((i) => noon + i * 86400), weather_code: days.map(() => 3), temperature_2m_max: days.map(() => 20), temperature_2m_min: days.map(() => 0), precipitation_probability_max: days.map(() => 5), sunrise: days.map((i) => noon + i * 86400), sunset: days.map((i) => noon + 36000 + i * 86400) } };
    if (u.host === 'news.mongabay.com') return /posts\/7$/.test(u.pathname) ? { content: { rendered: `<h1>Forest story</h1><p>First <a href="https://example.org/s">a source</a> <a href="javascript:window.hacked=1">Evil link</a>.</p><script>window.hacked=1</script><iframe src="https://example.org/v"></iframe><form><input></form><figure><img src="https://imgs.mongabay.com/own.jpg" onerror="window.hacked=1"><figcaption>Trees. Image by Ann Writer.</figcaption></figure><figure><img src="https://imgs.mongabay.com/other.jpg"><figcaption>Photo by Someone Else</figcaption></figure><p style="position:fixed" onclick="window.hacked=1">A second paragraph with ${'many words '.repeat(30)}</p>` } }
      : [{ id: 7, date_gmt: '2026-12-23T01:00:00', link: 'https://news.mongabay.com/forest', title: { rendered: 'Forest story' }, excerpt: { rendered: '<p>About trees</p>' }, _embedded: { 'wp:term': [[{ taxonomy: 'byline', name: 'Ann Writer' }]] } }];
    if (u.host === 'hn.algolia.com') return /items/.test(u.pathname) ? { children: [{ author: 'bob', text: 'Nice work<img src=x onerror="window.hacked=1">', created_at: '2026-12-23T01:00:00Z', children: [] }] } : { hits: [{ objectID: '5', title: 'I made a thing', url: 'https://example.org/thing', points: 3, num_comments: 1, created_at: '2026-12-23T01:00:00Z' }] };
    if (u.host === 'api.spaceflightnewsapi.net') return { results: [{ title: 'Rocket flies', summary: 'High', url: 'https://example.org/r', published_at: 'bad', news_site: 'Orbit Paper' }, { title: 'x', url: 'data:text/html,1' }] };
    if (u.host === 'date.nager.at') return [{ date: key(now), name: 'Test Day', global: true }, { date: key(now), name: 'Only somewhere', global: false }];
    if (u.pathname === '/oembed') return { title: 'A video', author_name: 'Someone' };
    if (u.pathname.startsWith('/api/rest_v1/feed')) return { tfa: { titles: { normalized: 'Today article' }, extract: 'About today' }, news: [{ story: '<!--x-->Something <b>happened</b><img src=x onerror="window.hacked=1">.', links: [{ titles: { normalized: 'Some event' } }] }], image: { title: 'File:Pic.jpg', thumbnail: { source: 'https://thumb.wikimedia.org/wikipedia/commons/thumb/a/pic.jpg' }, file_page: 'https://commons.wikimedia.org/wiki/File:Pic.jpg', artist: { text: 'Ann Painter' }, license: { type: 'CC BY 4.0' }, description: { text: d.pic || 'A quiet lake' } } };
    if (u.host === 'api.frankfurter.dev') return { base: 'EUR', date: '2026-12-23', rates: { USD: 1.25, GBP: 0.8, JPY: 160 } };
    if (u.host === 'en.wiktionary.org') return /tide$/.test(u.pathname) ? { en: [{ partOfSpeech: 'Noun', language: 'English', definitions: [{ definition: 'The rise of the <a href="/wiki/sea">sea</a>.<img src=x onerror="window.hacked=1">' }, { definition: 'A stream.' }] }] } : null;
    if (u.searchParams.get('generator') === 'search') return u.searchParams.get('gsrsearch') === 'crowd' ? { error: { code: 'cirrussearch-too-busy-error' } } : { query: { pages: [{ index: 2, title: 'Second', extract: 'Not this one.' }, { index: 1, title: 'Ada Lovelace', extract: 'An English <b>mathematician</b>.' }] } };
    if (u.searchParams.get('list') === 'search') return { query: { search: [{ title: 'Moon', snippet: 'The <b>Moon</b>' }] } };
    if (u.searchParams.get('action') === 'parse') return { parse: { title: u.searchParams.get('page'), text: '<p>Text about it, see <a href="/wiki/Earth">Earth</a>.</p>' } };
  };
  await d.ctx.route((u) => /^https?:/.test(u.protocol) && u.origin !== SITE && u.origin !== API, (route) => {
    const u = new URL(route.request().url()), out = answer(u);
    if (!/^(fonts\.(googleapis|gstatic)|drive\.google)\.com$/.test(u.host)) asked.push(u.href);
    return out ? route.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'content-type': 'application/json' }, body: JSON.stringify(out) }) : /embed/.test(u.pathname) ? route.fulfill({ status: 200, contentType: 'text/html', body: '<p>player' }) : route.abort();
  });
  return d;
}
function ok(cond, what) { if (!cond) throw new Error(what); }

// Web apps (js/byog-os-appstore.js). appFrame() is the app's own page, two frames down.
const sha = (t) => createHash('sha256').update(t).digest('hex');
const pack = (o) => JSON.stringify({ format: 'uiohjo-app-1', id: 'probe', name: 'Probe', version: '1.0', capabilities: [], html: '<!doctype html><title>x</title><p>Hi</p>', ...o });
const say = (page, sel = '#byog-os-market-say') => page.textContent(sel);
async function appFrame(page, title) {
  for (let i = 0; i < 60; i++) {
    const el = await page.$('iframe[title="' + title + '"]'), outer = el && await el.contentFrame(), inner = outer && outer.childFrames()[0];
    if (inner && await inner.evaluate(() => !!window.uiohjo && document.readyState === 'complete').catch(() => false)) return inner;
    await page.waitForTimeout(50);
  }
  throw new Error('the app ' + title + ' did not start: ' + JSON.stringify(await page.evaluate(() => [...document.querySelectorAll('.byog-os-win:not([hidden])')].map((w) => [w.id, w.querySelector('.byog-os-winbody').innerHTML.slice(0, 200)]))) + new Error().stack.split('\n')[2]);
}
async function openMarket(page) { await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', '@market')); await page.waitForSelector('.byog-os-market [data-get]'); }
async function getApp(page, id) { await openMarket(page); await page.click('[data-get="' + id + '"]'); await page.click('.byog-os-dlg [data-choice="yes"]'); await page.waitForSelector('[data-get="' + id + '"][aria-label^="Open"]'); }
async function addFile(page, name, text, answer = 'yes') {
  await page.setInputFiles('#byog-os-market-file', { name, mimeType: 'text/plain', buffer: Buffer.from(text) });
  if (answer) await page.click('.byog-os-dlg [data-choice="' + answer + '"]');
  await page.waitForFunction(() => !/One moment/.test(document.getElementById('byog-os-market-say').textContent));
  return say(page);
}
const openApp = (page, id) => page.evaluate((x) => window.BYOG_OS_KERNEL.registry.open(x), id);

// Answers for apps.sueur.info with what hosted-apps/build.py made, with its real policy; only the site's address differs.
async function hostedSite(ctx) {
  const out = path.join(ROOT, 'hosted-apps/out');
  if (!fs.existsSync(path.join(out, 'dos/index.html'))) execFileSync('python3', [path.join(ROOT, 'hosted-apps/build.py')]);
  const policy = fs.readFileSync(path.join(out, '_headers'), 'utf8').match(/Content-Security-Policy: (.*)/)[1];
  ok(/frame-ancestors https:\/\/sueur\.info /.test(policy) && !/\*|http:/.test(policy), policy);
  await ctx.route((u) => u.host === 'apps.sueur.info', (route) => {
    let p = decodeURIComponent(new URL(route.request().url()).pathname); if (p.endsWith('/')) p += 'index.html'; const f = path.join(out, p);
    if (!fs.existsSync(f)) return route.fulfill({ status: 404, body: '' });
    let body = fs.readFileSync(f); if (/\/bridge\.js$/.test(p)) body = Buffer.from(body.toString().replace("'https://sueur.info'", "'" + SITE + "'"));
    return route.fulfill({ status: 200, contentType: { ...TYPES, '.png': 'image/png', '.json': 'application/json', '.wasm': 'application/wasm', '.mjs': 'text/javascript' }[path.extname(f)] || 'application/octet-stream', headers: { 'content-security-policy': policy.replace(/frame-ancestors .*/, 'frame-ancestors ' + SITE) }, body });
  });
}

// Runs one of our emulator pages with a file from Files.
async function emulator(only) {
  const a = await device(), { page, errors } = a, asked = []; await hostedSite(a.ctx); await desktop(page);
  page.on('request', (q) => { const u = new URL(q.url()); if (/^http/.test(u.protocol) && u.origin !== SITE && !/^(apps|api)\.sueur\.info$/.test(u.host)) asked.push(q.url()); });
  // A tiny NES program that only loops, and a DOS program that prints and waits
  const nes = Buffer.alloc(16 + 16384 + 8192, 0xea); nes.write('NES\x1a', 0, 'latin1'); nes.fill(0, 4, 16); nes[4] = 1; nes[5] = 1; nes.set([0x4c, 0, 0xc0], 16); nes.set([0, 0xc0, 0, 0xc0, 0, 0xc0], 16 + 16378);
  const com = Buffer.from([0xb4, 9, 0xba, 0x0d, 1, 0xcd, 0x21, 0xb4, 0, 0xcd, 0x16, 0xcd, 0x20, ...Buffer.from('UIOHJO$')]);
  await page.evaluate(async ([n, c]) => { const F = window.__byogOSFS, O = window.BYOG_OS_KERNEL; await F.create('/Documents/loop.nes', 'data:application/octet-stream;base64,' + n, 'application/octet-stream'); await F.create('/Documents/hi.com', 'data:application/octet-stream;base64,' + c, 'application/octet-stream'); ['net-retro', 'net-dos'].forEach((x) => { O.online.install(x); O.grants.set(x, 'files', true); }); }, [nes.toString('base64'), com.toString('base64')]);
  for (const [id, file] of [only]) {
    await page.evaluate((x) => window.BYOG_OS_KERNEL.registry.open('net-' + x), id); const W = '#byog-os-win-net-' + id + ' '; const f = await (await page.waitForSelector(W + 'iframe')).contentFrame(); await f.waitForSelector('#start');
    await f.setInputFiles('input[type=file]', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('no') }); await f.waitForFunction(() => /isn’t a/.test(document.getElementById('say').textContent));
    await page.click('#byog-os-' + id + '-open'); await page.click(W + '.byog-os-webapp-files button:has-text("' + file + '")'); await f.waitForSelector('body[data-playing]', { timeout: 40000 });
    ok(await f.evaluate(() => !!document.querySelector('#run canvas')), 'no picture');
    // Another file while one runs starts the page afresh
    await page.click('#byog-os-' + id + '-open'); await page.click(W + '.byog-os-webapp-files button:has-text("' + file + '")'); const g = await (await page.waitForSelector(W + 'iframe')).contentFrame(); ok(g !== f, 'the old page stayed'); await g.waitForSelector('body[data-playing]', { timeout: 40000 });
    await page.evaluate((x) => window.__byogOSDesk.close('net-' + x), id); await page.waitForSelector(W, { state: 'hidden' });
  }
  if (only[0] === 'dos') {
    // A zipped game whose folders are not listed: asks what starts it, then unpacks and runs it
    const zip = path.join(os.tmpdir(), 'byog-dos-' + process.pid + '.zip'); execFileSync('python3', ['-c', 'import zipfile,sys\nz=zipfile.ZipFile(sys.argv[1],"w",zipfile.ZIP_DEFLATED)\nz.writestr("GAME/SUB/HI.COM",bytes.fromhex(sys.argv[2]))\nz.close()', zip, com.toString('hex')]);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('net-dos')); const f = await (await page.waitForSelector('#byog-os-win-net-dos iframe')).contentFrame(); await f.waitForSelector('#start');
    await f.setInputFiles('input[type=file]', { name: 'game.zip', mimeType: 'application/zip', buffer: fs.readFileSync(zip) }); fs.unlinkSync(zip); await f.click('#pick button:has-text("HI.COM")'); await f.waitForSelector('body[data-playing]', { timeout: 40000 });
  }
  // A file picked while the page still loads is not lost
  const p2 = await a.ctx.newPage(); let let_go; const wait = new Promise((r) => { let_go = r; }); await p2.route(/\/bridge\.js$/, async (r) => { await wait; await r.fallback(); });
  await p2.goto('https://apps.sueur.info/' + only[0] + '/', { waitUntil: 'commit' }); await p2.waitForSelector('#start label'); await p2.setInputFiles('input[type=file]', { name: 'note.txt', mimeType: 'text/plain', buffer: Buffer.from('no') }); let_go(); await p2.waitForFunction(() => /isn’t a/.test(document.getElementById('say').textContent)); await p2.close();
  // The test browser may not keep the screen on; that alone is fine
  assert.deepEqual(asked, []); assert.deepEqual(errors.filter((e) => !/wake ?lock/i.test(e)), []); await a.ctx.close();
}

const tests = {
  async 'code: opens, edits and saves files, follows a rename, and asks before losing changes'() {
    const a = await device(), { page, errors } = a; await hostedSite(a.ctx); await desktop(page);
    await page.evaluate(async () => { const F = window.__byogOSFS; await F.create('/Documents/a.js', 'let x = 1;\r\nlet y;\r\n', 'text/plain'); const O = window.BYOG_OS_KERNEL; O.online.install('net-code'); O.registry.open('net-code', { path: '/Documents/a.js' }); });
    const W = '#byog-os-win-net-code ', note = () => page.textContent(W + '.byog-os-online-bar [role=status]'), data = (p) => page.evaluate((q) => { const n = window.__byogOSFS.get(q); return n && n.data; }, p);
    ok(await page.evaluate(() => !window.BYOG_OS_KERNEL.security.checkPermission('net-code', 'files')), 'files must be asked for');
    await page.click(W + '[data-choice="yes"]'); const f = await (await page.waitForSelector(W + 'iframe')).contentFrame();
    await f.waitForFunction(() => window.ed && window.ed.getValue().includes('let x')); ok(/javascript/.test(await f.evaluate(() => window.ed.session.$modeId)) && await note() === 'a.js', await note());
    // Shown only in the right colors, which follow the desktop while it is open
    const colors = () => f.evaluate(() => getComputedStyle(document.getElementById('ed')).visibility + ' ' + window.ed.getTheme() + ' ' + document.getElementById('ed').classList.contains('ace_dark'));
    assert.equal(await colors(), 'visible ace/theme/tomorrow_night true'); await page.evaluate(() => window.BYOG_THEME.set(true)); await f.waitForFunction(() => /chrome/.test(window.ed.getTheme())); assert.equal(await colors(), 'visible ace/theme/chrome false'); await page.evaluate(() => window.BYOG_THEME.set(false)); await f.waitForFunction(() => /night/.test(window.ed.getTheme()));
    await f.evaluate(() => { window.ed.navigateFileEnd(); window.ed.insert('x++;'); }); await page.waitForFunction((w) => /edited/.test(document.querySelector(w).textContent), W + '[role=status]');
    await page.evaluate(() => window.__byogOSFS.move('/Documents/a.js', '/Documents/b.js')); // the open file is known by its id
    await page.click('#byog-os-code-save'); await page.waitForFunction(() => /x\+\+/.test(window.__byogOSFS.get('/Documents/b.js').data)); assert.equal(await data('/Documents/b.js'), 'let x = 1;\r\nlet y;\r\nx++;'); assert.equal(await data('/Documents/a.js'), null);
    await page.waitForFunction((w) => document.querySelector(w).textContent === 'b.js', W + '[role=status]');
    await page.click('#byog-os-code-new'); await f.waitForFunction(() => window.ed.getValue() === ''); await f.evaluate(() => window.ed.insert('<p>hi</p>')); await page.waitForFunction((w) => /Untitled.*edited/.test(document.querySelector(w).textContent), W + '[role=status]');
    await page.evaluate(() => window.__byogOSDesk.close('net-code')); await page.click(W + '[data-choice="cancel"]'); ok(await page.isVisible(W), 'cancel must keep the window');
    await page.click('#byog-os-code-save'); await page.fill(W + '.byog-os-dlg input', 'page.html'); await page.click(W + '[data-choice="ok"]'); await page.waitForFunction(() => window.__byogOSFS.exists('/Documents/page.html')); assert.equal(await data('/Documents/page.html'), '<p>hi</p>');
    // Another page cannot speak for it, and a folder limit holds
    await page.evaluate(() => window.postMessage({ uiohjo: 1, do: 'dirty', on: true }, '*')); await page.waitForTimeout(100); ok(!/edited/.test(await note()), 'a stranger was believed');
    ok(await f.evaluate(() => { let n = 0; const old = window.ed.getValue(); window.postMessage({ uiohjo: 1, do: 'open', name: 'x', bytes: null }, '*'); return new Promise((r) => setTimeout(() => r(window.ed.getValue() === old && !n), 100)); }), 'the page listened to itself');
    ok(!errors.length, errors.join(' | ')); await a.ctx.close();
  },

  async 'retro: runs a game from Files, and refuses what is not one'() { await emulator(['retro', 'loop.nes']); },
  async 'dos: runs a program from Files and a zipped game, and refuses what is not one'() { await emulator(['dos', 'hi.com']); },

  async 'turbowarp: takes Scratch links and numbers, and nothing else'() {
    const a = await device(), { page } = a; await a.ctx.route((u) => u.host === 'turbowarp.org', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' })); await desktop(page);
    assert.deepEqual(await page.evaluate(() => ['104', 'https://scratch.mit.edu/projects/104/', 'scratch.mit.edu/projects/104/editor', 'https://turbowarp.org/104', 'https://scratch.mit.edu/users/x', 'https://evil.example/projects/104', '104/../x', 'https://scratch.mit.edu/projects/104x'].map((x) => window.BYOG_OS_KERNEL.online.parse.scratch(x))), ['104', '104', '104', '104', null, null, null, null]);
    await page.evaluate(() => { const O = window.BYOG_OS_KERNEL; O.online.install('net-turbowarp'); O.registry.open('net-turbowarp'); }); const W = '#byog-os-win-net-turbowarp ';
    await page.fill(W + 'input[type=search]', 'https://scratch.mit.edu/projects/104/'); await page.keyboard.press('Enter'); assert.equal(await page.getAttribute(W + 'iframe', 'src'), 'https://turbowarp.org/104/embed');
    await page.click(W + '[aria-label="Start page"]'); await page.click(W + '.byog-os-online-card'); assert.equal(await page.getAttribute(W + 'iframe', 'src'), 'https://turbowarp.org/104/embed'); await a.ctx.close();
  },

  async 'twitch: understands names and links, shows player and chat, and nothing else'() {
    const a = await device(), { page } = a; await a.ctx.route((u) => /(^|\.)twitch\.tv$/.test(u.host), (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<p>ok</p>' })); await desktop(page);
    assert.deepEqual(await page.evaluate(() => ['Some_One', '@abcd', 'https://www.twitch.tv/abcd', 'twitch.tv/videos/12345678', 'https://twitch.tv/directory', 'https://evil.example/abcd', 'a b', 'https://twitch.tv.evil.example/abcd'].map((x) => window.BYOG_OS_KERNEL.online.parse.twitch(x))), [{ channel: 'some_one' }, { channel: 'abcd' }, { channel: 'abcd' }, { video: '12345678' }, null, null, null, null]);
    await page.evaluate(() => { const O = window.BYOG_OS_KERNEL; O.online.install('net-twitch'); O.registry.open('net-twitch'); }); const W = '#byog-os-win-net-twitch ', srcs = () => page.$$eval(W + 'iframe', (l) => l.map((x) => x.src));
    await page.fill(W + 'input[type=search]', 'abcd'); await page.keyboard.press('Enter'); await page.waitForSelector(W + '.byog-os-twitch-chat');
    const l = await srcs(); ok(l.length === 2 && l[0].startsWith('https://player.twitch.tv/?channel=abcd&parent=127.0.0.1') && l[1].startsWith('https://www.twitch.tv/embed/abcd/chat?parent=127.0.0.1'), l.join(' '));
    await page.click(W + '.byog-os-online-bar button:has-text("Chat")'); ok((await srcs()).length === 1, 'chat off'); await page.fill(W + 'input[type=search]', 'twitch.tv/videos/12345678'); await page.keyboard.press('Enter'); ok((await srcs()).join() === 'https://player.twitch.tv/?video=v12345678&parent=127.0.0.1', (await srcs()).join());
    await page.click(W + '[aria-label="Start page"]'); ok((await srcs()).length === 0 && (await page.$$(W + '.byog-os-online-card')).length === 2, 'start page'); await a.ctx.close();
  },

  async 'hosted apps: run from their own address with nothing going out, and only that address is allowed'() {
    const a = await device(), { page } = a, asked = []; await hostedSite(a.ctx);
    await desktop(page); page.on('request', (q) => { const u = new URL(q.url()); if (/^http/.test(u.protocol) && u.origin !== SITE && !/^(apps|api)\.sueur\.info$/.test(u.host)) asked.push(q.url()); });
    const looks = { minipaint: '#canvas_minipaint', svgedit: '#svgcanvas', audiomass: '.pk_app', 2048: '.tile', hextris: '#startBtn' };
    await page.evaluate((l) => l.forEach((id) => { window.BYOG_OS_KERNEL.online.install('net-' + id); window.BYOG_OS_KERNEL.registry.open('net-' + id); }), Object.keys(looks));
    for (const id of Object.keys(looks)) {
      const f = await (await page.waitForSelector('#byog-os-win-net-' + id + ' iframe')).contentFrame(); await f.waitForSelector(looks[id], { state: 'attached' });
      ok(new URL(f.url()).host === 'apps.sueur.info' && await f.evaluate(() => { try { return !window.parent.document; } catch (e) { return true; } }), id + ' can reach the desktop');
      ok(await page.$eval('[data-app="net-' + id + '"] image, #byog-os-win-net-' + id + ' image', (e) => !!e.getAttribute('href')), 'icon');
    }
    ok(await (await page.$('#byog-os-win-net-2048 iframe')).contentFrame().then((f) => f.evaluate(() => fetch('https://example.com/').then(() => false, () => true))), 'an app could send something out');
    assert.deepEqual(await page.evaluate(() => ['https://apps.sueur.info/2048/', 'https://sueur.info/', 'https://api.sueur.info/', 'https://x.apps.sueur.info/', 'http://apps.sueur.info/', location.origin + '/'].map((u) => { try { return !!window.BYOG_OS_KERNEL.online.frame(u, 'x'); } catch (e) { return false; } })), [true, false, false, false, false, false], 'which addresses may run in such a frame');
    await page.waitForTimeout(500); assert.deepEqual(asked, []); await a.ctx.close();
  },
  async 'storefront: online apps install, run in a frame, follow the account and stop when not allowed'() {
    const api = makeApi(), a = await outside(DESKTOP, api), { page } = a;
    const signup = (p, path) => p.evaluate((u) => window.BYOGAccounts.request(u, 'POST', { username: 'storey', password: 'a-good-password-1' }).then((x) => x.ok), path);
    await desktop(page); await signup(page, '/signup'); await desktop(page);
    await openApp(page, 'library');
    ok(await page.evaluate(() => { const O = window.BYOG_OS_KERNEL; return O.online.catalog().length > 7 && !O.registry.list().some((d) => /^net-/.test(d.id)); }), 'an online app came preinstalled');
    assert.deepEqual(a.asked, [], 'something went online by itself');
    await page.click('[data-get-app="net-youtube"]'); await page.click('.byog-os-dlg [data-choice="yes"]'); await page.waitForFunction(() => window.BYOG_OS_KERNEL.registry.get('net-youtube'));
    await openApp(page, 'net-youtube'); const win = '#byog-os-win-net-youtube ', field = win + '.byog-os-online-bar input', put = async (v) => { await page.fill(field, v); await page.press(field, 'Enter'); };
    await put('https://example.com/watch?v=aaaaaaaaaaa'); ok(!(await page.$(win + 'iframe')), 'another site was opened');
    await put('https://youtu.be/aaaaaaaaaaa?t=1m5s'); await page.waitForSelector(win + 'iframe');
    const f = await page.$eval(win + 'iframe', (e) => [e.src, e.getAttribute('sandbox')]);
    ok(f[0].startsWith('https://www.youtube-nocookie.com/embed/aaaaaaaaaaa?') && /start=65/.test(f[0]) && !/top-navigation/.test(f[1]), f.join());
    await page.waitForFunction(() => /A video/.test(localStorage.getItem('byog-os-online-net-youtube')));
    await page.evaluate(() => window.BYOG_OS_KERNEL.grants.set('net-youtube', 'web', false)); await page.waitForSelector(win + 'iframe', { state: 'detached' });
    await page.evaluate(() => window.BYOG_OS_KERNEL.grants.set('net-youtube', 'web', true)); await page.waitForSelector(win + '.byog-os-online-card');
    await page.click(win + '.byog-os-online-card'); await page.waitForSelector(win + 'iframe');
    await page.evaluate(() => window.__byogOSDesk.close('net-youtube')); await page.waitForSelector(win + 'iframe', { state: 'detached' });
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.prefs.get('online.apps').length === 1); await page.evaluate(() => window.__byogOSSync.now());
    // The second device gets the app, but not the permission or the list of what was watched.
    const b = await outside(DESKTOP, api); await desktop(b.page); await signup(b.page, '/login'); await desktop(b.page);
    await b.page.waitForFunction(() => window.BYOG_OS_KERNEL.registry.get('net-youtube'), null, { timeout: 15000 });
    ok(await b.page.evaluate(() => !window.BYOG_OS_KERNEL.grants.check('net-youtube', 'web') && !localStorage.getItem('byog-os-online-net-youtube')), 'permission or history came along');
    // Removing it takes the list along.
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'net-youtube')); await page.click('#byog-os-lib-remove'); await page.click('.byog-os-dlg [data-choice="yes"]');
    await page.waitForFunction(() => !window.BYOG_OS_KERNEL.registry.get('net-youtube') && !localStorage.getItem('byog-os-online-net-youtube'));
    assert.deepEqual([a.errors, b.errors], [[], []]); await a.ctx.close(); await b.ctx.close();
  },
  async 'storefront: links are read strictly, and Wikipedia pages cannot bring code along'() {
    const a = await outside(), { page } = a; await desktop(page);
    const got = await page.evaluate(() => {
      const O = window.BYOG_OS_KERNEL.online, y = O.parse.youtube, s = O.parse.spotify, id = 'A1b2C3d4E5f6G7h8I9j0K1';
      const box = document.createElement('div');
      box.appendChild(O.wikiNodes('<script>window.bad=1</' + 'script><style>*{display:none}</style><p onclick="bad=1" style="position:fixed" id="byog-os-dock">Hi <a href="javascript:bad=1">x</a><a href="/wiki/Moon_landing#a" onfocus="bad=1">m</a><a href="https://example.com/">o</a></p><img src="https://evil.example/x.png" onerror="window.bad=1"><img src="//upload.wikimedia.org/a.png" onload="window.bad=1"><iframe srcdoc="x"></iframe><svg onload="window.bad=1"><a href="x">t</a></svg><form action="https://evil.example"><input></form>'));
      document.body.appendChild(box); const all = [...box.querySelectorAll('*')], html = box.innerHTML; box.remove();
      return { yt: [y('youtube.com/shorts/aaaaaaaaaaa').id, y('https://www.youtube.com/playlist?list=PL1234567890').list, y('https://youtube.com.evil.example/watch?v=aaaaaaaaaaa'), y('javascript:alert(1)')],
        sp: [s('https://open.spotify.com/intl-de/album/' + id + '?si=x'), s('https://open.spotify.com.evil.example/album/' + id), s('spotify:track:' + id)],
        tags: all.map((e) => e.tagName).join(), attrs: [...new Set(all.flatMap((e) => e.getAttributeNames()))].sort().join(), html, wiki: box.querySelector('[data-wiki]').dataset.wiki };
    });
    assert.deepEqual(got.yt, ['aaaaaaaaaaa', 'PL1234567890', null, null]);
    assert.deepEqual(got.sp, ['album/A1b2C3d4E5f6G7h8I9j0K1', null, 'track/A1b2C3d4E5f6G7h8I9j0K1']);
    assert.equal(got.tags, 'P,A,A,IMG', got.html); assert.equal(got.attrs, 'alt,class,data-id,data-out,data-wiki,href,loading,referrerpolicy,src'); assert.equal(got.wiki, 'Moon landing'); ok(!/evil|bad=/.test(got.html), got.html);
    await page.evaluate(() => window.BYOG_OS_KERNEL.online.install('net-wikipedia')); await openApp(page, 'net-wikipedia');
    const w = '#byog-os-win-net-wikipedia ', q = w + '.byog-os-online-bar input';
    await page.waitForSelector(w + '[data-k="Today article"]'); await page.fill(q, 'moon'); await page.press(q, 'Enter'); await page.click(w + '[data-k="Moon"]');
    await page.click(w + 'article [data-wiki="Earth"]'); await page.waitForFunction(() => (document.querySelector('#byog-os-win-net-wikipedia article h1') || {}).textContent === 'Earth');
    ok(await page.isVisible(w + '>> text=CC BY-SA 4.0'), 'no license'); await page.click(w + '[aria-label="Back"]'); await page.waitForFunction(() => { const e = document.querySelector('#byog-os-win-net-wikipedia article h1'); return e && e.textContent === 'Moon'; });
    ok(await page.evaluate(() => !window.bad), 'code ran'); assert.deepEqual(a.errors, []); await a.ctx.close();
  },
  async 'weather: silent until a place is chosen, then on the desktop, calendar, taskbar and lock screen, and forgotten on request'() {
    for (const o of [DESKTOP, { ...devices['iPhone 13'], defaultBrowserType: undefined }]) {
      const a = await outside({ ...o, locale: 'en-US' }), { page } = a, phone = o !== DESKTOP; await desktop(page);
      await page.evaluate(() => window.BYOG_OS_KERNEL.world.tick()); await openApp(page, 'weather'); await page.waitForSelector('text=Where are you?'); assert.deepEqual(a.asked, [], 'asked before a place was chosen');
      const q = '.byog-os-weather-body', f = '.byog-os-weather .byog-os-online-bar input'; await page.fill(f, 'Testville'); await page.press(f, 'Enter'); await page.click(q + ' .byog-os-online-card'); await page.waitForSelector('.byog-os-weather-now');
      ok(/50\u00b0/.test(await page.textContent('.byog-os-weather-now')), 'not Fahrenheit for the US'); ok(await page.$$eval('.byog-os-weather-hours li', (l) => l.length) === 24, 'hours');
      ok(await page.evaluate(() => { const e = document.querySelector('.byog-os-weather'); return e.scrollWidth <= e.clientWidth; }), 'too wide');
      ok(a.asked.some((u) => /latitude=12\.35&longitude=-?45\.68/.test(u)), 'the place was not rounded: ' + a.asked.join(' '));
      await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('world.units', 'c')); await page.waitForFunction(() => /10\u00b0/.test(document.querySelector('.byog-os-weather-now').textContent));
      const seen = await page.evaluate(() => { const O = window.BYOG_OS_KERNEL, d = new Date(), k = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); return [O.world.holidays(k).join(), O.world.brief(), document.querySelector('.byog-os-widget-world').textContent, document.getElementById('byog-os-weather-btn').hidden]; });
      ok(seen[0] === 'Test Day' && /Test Day/.test(seen[1]) && seen[1] === seen[2] && !seen[3], JSON.stringify(seen));
      if (!phone) {
        ok(await page.isVisible('#byog-os-weather-btn'), 'not in the taskbar');
        await page.evaluate(() => { window.BYOG_OS_KERNEL.desktop.addWidget('weather'); window.__byogOSDesk.close('weather'); });
        ok(/10\u00b0/.test(await page.textContent('.byog-os-w-weather')), 'widget'); await page.click('#byog-os-clock-btn'); ok(await page.isVisible('.byog-os-cal-holiday'), 'no holiday in the day view');
      }
      await page.evaluate(() => window.BYOG_OS_KERNEL.power.sleep()); await page.waitForFunction(() => /10\u00b0.*Test Day/.test((document.querySelector('.byog-w10-lock-world') || {}).textContent)); await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
      // Without the permission nothing is asked; forgetting the place leaves nothing behind.
      const n = a.asked.length; await page.evaluate(async () => { const O = window.BYOG_OS_KERNEL; O.grants.set('weather', 'web', false); await O.world.refresh(true); }); assert.equal(a.asked.length, n, 'asked without permission');
      ok(await page.evaluate(async () => { const O = window.BYOG_OS_KERNEL; await O.world.setPlace(null); return !O.world.now() && !O.world.brief() && !localStorage.getItem('byog-os-world') && !localStorage.getItem('byog-os-sun') && document.getElementById('byog-os-weather-btn').hidden; }), 'the place was not forgotten');
      assert.deepEqual(a.errors, []); await a.ctx.close();
    }
  },
  async 'theme: dark after sunset follows the sun of the chosen place, and the device when it is not known'() {
    const { ctx, page, errors } = await device({ ...DESKTOP, colorScheme: 'dark' }); await desktop(page);
    const at = (up, down) => page.evaluate(([u, d]) => { if (u === null) localStorage.removeItem('byog-os-sun'); else localStorage.setItem('byog-os-sun', JSON.stringify([[Date.now() + u * 6e4, Date.now() + d * 6e4]])); window.BYOG_THEME.refresh(); return window.BYOG_THEME.isLight(); }, [up, down]);
    await page.evaluate(() => window.BYOG_OS_KERNEL.themes.setMode('sun'));
    assert.deepEqual([await at(-60, 60), await at(-600, -5), await at(5, 600), await at(null), await at(-60 - 1440 * 12, 60 - 1440 * 12)], [true, false, false, false, true]);
    ok(await page.evaluate(() => { const t = window.BYOG_OS_KERNEL.themes, was = localStorage.getItem('byog-theme'); window.BYOG_THEME.refresh(); return t.mode() === 'sun' && window.BYOG_OS_KERNEL.looks.capture().mode === 'sun' && localStorage.getItem('byog-theme') === was; }), 'mode');
    await page.reload({ waitUntil: 'domcontentloaded' }); ok(await page.evaluate(() => document.documentElement.classList.contains('byog-light')), 'not light after a reload');
    await ready(page); await page.evaluate(() => window.BYOG_OS_KERNEL.themes.setMode('auto')); ok(!(await page.evaluate(() => window.BYOG_THEME.isLight())), 'automatic no longer follows the device');
    assert.deepEqual(errors, []); await ctx.close();
  },
  async 'web apps: a change just before the page closes is not lost, and leaves nothing behind'() {
    const { ctx, page, errors } = await device(); await desktop(page); await getApp(page, 'checklist'); const lost = [];
    const start = async () => { await page.evaluate(() => window.BYOG_OS_KERNEL.webapps.ready); await openApp(page, 'web-checklist'); return appFrame(page, 'Checklist'); };
    for (const wait of [0, 5, 20, 40, 60, 80]) {
      let f = await start(); await f.evaluate((v) => { localStorage.setItem('kept', v); localStorage.setItem('gone', v); localStorage.removeItem('gone'); }, 'v' + wait);
      await page.evaluate((w) => new Promise((r) => (w ? setTimeout(r, w) : r())), wait);
      await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page); f = await start();
      const got = await f.evaluate(() => localStorage.getItem('kept') + localStorage.getItem('gone')); if (got !== 'v' + wait + 'null') lost.push(wait + ': ' + got);
    }
    ok(!lost.length, 'lost after ' + lost.join(', '));
    ok(await page.evaluate(() => !Object.keys(localStorage).some((k) => /webapps-unsaved/.test(k))), 'notes stayed behind');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'archives: folders, pictures and clashing names survive a round trip, also offline'() {
    for (const url of [SITE + '/', OFFLINE]) {
      const { ctx, page, errors } = await device(); await desktop(page, url);
      const r = await page.evaluate(async () => {
        const F = window.__byogOSFS, A = window.BYOG_OS_KERNEL.archive, png = document.createElement('canvas').toDataURL('image/png');
        await F.mkdir('/Documents/pack'); await F.mkdir('/Documents/pack/in'); await F.mkdir('/Documents/pack/empty');
        await F.create('/Documents/pack/in/p.png', png, 'image/png'); await F.create('/Documents/pack/n.txt', 'na\u00efve \ud83d\ude00\r\n', 'text/plain'); await F.create('/Documents/pack/x.bin', 'data:application/octet-stream;base64,AP+AAQ==', 'application/octet-stream');
        const z = await A.compress(['/Documents/pack']), z2 = await A.compress(['/Documents/pack']), one = await A.extract(z), two = await A.extract(z), at = (p) => (F.get(one.path + '/pack/' + p) || {}).data;
        const out = { z, z2, one: one.path, two: two.path, png: at('in/p.png') === png, txt: at('n.txt'), bin: at('x.bin'), empty: !!F.get(one.path + '/pack/empty'), raw: F.get(z).data };
        const h = window.BYOG_OS_KERNEL.history; out.undo = (await h.undo()).ok && !F.get(two.path) && !!F.get(one.path); return out;
      });
      ok(r.z === '/Documents/pack.zip' && r.z2 === '/Documents/pack (2).zip' && r.one !== r.two && r.png && r.txt === 'na\u00efve \ud83d\ude00\r\n' && /AP\+AAQ==$/.test(r.bin) && r.empty && r.undo, JSON.stringify({ ...r, raw: 0 }));
      // Another program reads it
      const list = execFileSync('python3', ['-I', '-c', 'import sys,io,base64,zipfile;z=zipfile.ZipFile(io.BytesIO(base64.b64decode(sys.stdin.read())));assert z.testzip() is None;print("|".join(sorted(z.namelist())))'], { input: r.raw.split(',')[1] }).toString().trim();
      ok(list === 'pack/empty/|pack/in/p.png|pack/n.txt|pack/x.bin', list);
      // Look inside, take out one folder
      await page.evaluate(() => window.__byogOSFS.openNode('/Documents/pack.zip')); const W = '#byog-os-win-archives ';
      await page.click(W + '[data-entry="pack"]'); await page.click(W + '[data-entry="pack/n.txt"]'); ok(/na\u00efve/.test(await page.inputValue(W + 'textarea')), 'preview');
      if (process.env.SHOT && url !== OFFLINE) await page.screenshot({ path: process.env.SHOT });
      await page.check(W + '[data-pick="pack/in"]'); await page.click(W + '#byog-os-arc-some'); await page.fill(W + '.byog-os-dlg input', '/Documents/just this'); await page.click(W + '.byog-os-dlg [data-choice="ok"]');
      await page.waitForFunction(() => window.__byogOSFS.get('/Documents/just this/in/p.png')); ok(!(await page.evaluate(() => window.__byogOSFS.get('/Documents/just this/n.txt'))), 'took more');
      ok(!errors.length, errors.join()); await ctx.close();
    }
  },
  async 'archives: a harmful archive cannot leave its folder or slip a program in'() {
    const { ctx, page, errors } = await device(); await desktop(page);
    const bad = execFileSync('python3', ['-I', '-c', 'import io,base64,zipfile\nb=io.BytesIO();z=zipfile.ZipFile(b,"w")\nfor n in ["../../Desktop/evil.txt","/abs.txt","ok/a.txt","ok/a.TXT","photo.jpg.exe","__proto__/p.txt"]: z.writestr(n,"x")\nz.close();print(base64.b64encode(b.getvalue()).decode())']).toString().trim();
    await page.evaluate((d) => window.__byogOSFS.create('/Documents/bad.zip', 'data:application/zip;base64,' + d, 'application/zip'), bad);
    const go = page.evaluate(() => window.BYOG_OS_KERNEL.archive.extract('/Documents/bad.zip').then((r) => JSON.stringify(r), (e) => 'no: ' + e.message));
    const asked = await page.waitForSelector('#byog-os-ask [data-choice="no"]', { timeout: 3000 }).catch(() => null); if (asked) await asked.click();
    const got = await go, all = await page.evaluate(() => window.__byogOSFS.all().map((n) => n.path));
    ok(!all.some((p) => /evil|abs\.txt|\.exe/.test(p) && !/^\/Documents\/bad\//.test(p)) && !all.some((p) => /\.exe$/.test(p)), got + all.join());
    const F = await page.evaluate(async () => { try { await window.__byogOSFS.create('/Documents/cut.zip', 'data:application/zip;base64,UEsDBAoAAAAA', 'application/zip'); await window.BYOG_OS_KERNEL.archive.extract('/Documents/cut.zip'); return 'opened'; } catch (e) { return e.message; } });
    ok(F !== 'opened' && !/undefined|not a function/.test(F), F); ok(!errors.length, errors.join()); await ctx.close();
  },
  async 'scripts: show their changes first, stay in their folder, and are one Undo'() {
    const { ctx, page, errors } = await device(); await desktop(page); const W = '#byog-os-win-automation ';
    await page.evaluate(async () => { const F = window.__byogOSFS; await F.mkdir('/Documents/lab'); for (const n of ['a.txt', 'b.txt']) await F.create('/Documents/lab/' + n, n, 'text/plain'); await F.create('/Documents/lab/t.script', 'mkdir old\nmv *.txt old # tidy\n', 'text/plain'); F.openNode('/Documents/lab/t.script'); });
    const has = (p) => page.evaluate((x) => !!window.__byogOSFS.get(x), p), out = () => page.textContent(W + '.byog-os-auto-out');
    ok(await page.isDisabled('#byog-os-auto-go'), 'can run unseen'); await page.click('#byog-os-auto-check'); await page.waitForSelector(W + '.byog-os-auto-changes li');
    ok(/3 changes, nothing done yet/.test(await out()) && await has('/Documents/lab/a.txt') && !(await has('/Documents/lab/old')), await out()); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.click('#byog-os-auto-go'); await page.waitForSelector('#byog-os-auto-undo'); ok(await has('/Documents/lab/old/a.txt'), 'did nothing'); await page.click('#byog-os-auto-undo'); await page.waitForFunction(() => window.__byogOSFS.get('/Documents/lab/a.txt') && !window.__byogOSFS.get('/Documents/lab/old'));
    // Typing makes the preview old
    await page.click('#byog-os-auto-check'); await page.waitForSelector(W + '.byog-os-auto-changes li'); await page.type('#byog-os-auto-text', 'x'); ok(await page.isDisabled('#byog-os-auto-go'), 'old preview');
    // Nothing but files, and only in the folder
    const n0 = await page.evaluate(() => window.__byogOSFS.all().length), tryIt = (t, answer) => page.evaluate(async ([x, a]) => { const p = window.BYOG_OS_KERNEL.automation.script(x, { cwd: '/Documents/lab' }); if (a) { for (let i = 0; i < 100 && !document.querySelector('#byog-os-ask'); i++) await new Promise((r) => setTimeout(r, 20)); const b = document.querySelector('#byog-os-ask [data-choice="' + a + '"]'); if (!b) return { ok: 'no question' }; b.click(); } const r = await p; return { ok: r.ok, text: r.lines.map((l) => l.text).join(), n: r.changes.length }; }, [t, answer]);
    for (const t of ['open settings', 'run os.lock', 'theme light', 'undo', 'clear', 'constructor', '__proto__ x', 'eval 1', 'fetch https://example.com', 'js alert(1)', 'mkdir q\nnope', 'script t.script\nnope']) { const r = await tryIt(t); ok(r.ok === false && r.n === 0, t + JSON.stringify(r)); }
    for (const t of ['echo x > ../out.txt', 'rm -r /Pictures', 'cat ../Welcome.txt', 'mv a.txt /Desktop', 'cp -r /Documents/Welcome.txt .', 'find / -name x || echo\ntouch /Desktop/z']) { const r = await tryIt(t, 'no'); ok(r.ok === false && r.n === 0, t + JSON.stringify(r)); }
    const yes = await tryIt('echo x > ../out.txt', 'once'); ok(yes.ok === true && yes.n === 1, JSON.stringify(yes)); ok((await tryIt('echo x > ../out.txt', 'no')).ok === false, 'once became always');
    ok(await page.evaluate(() => window.__byogOSFS.all().length) === n0, 'a try left something behind'); ok((await tryIt('echo $HOME $BYOG $localStorage')).text.trim() === '/', 'variables');
    // In Terminal: -n only shows
    const t = await page.evaluate(async () => { const S = window.BYOG_OS_KERNEL.shell, s = S.session(), o = []; s.cwd = '/Documents/lab'; const run = (l) => S.run(l, s, { app: 'terminal', out: (x) => o.push(x) }); await run('script -n t.script'); const dry = !!window.__byogOSFS.get('/Documents/lab/old'); await run('script t.script'); return { o, dry, did: !!window.__byogOSFS.get('/Documents/lab/old/a.txt') }; });
    ok(t.o.length === 3 && !t.dry && t.did, JSON.stringify(t)); ok(!errors.length, errors.join()); await ctx.close();
  },
  async 'batch: previews, renames, converts pictures, zips, and stops when files changed'() {
    const { ctx, page, errors } = await device(); await desktop(page); const W = '#byog-os-win-automation ';
    await page.evaluate(async () => { const F = window.__byogOSFS; await F.mkdir('/Pictures/b').catch(async () => { await F.mkdir('/Pictures'); await F.mkdir('/Pictures/b'); }); const c = document.createElement('canvas'); c.width = 900; c.height = 300; c.getContext('2d').fillRect(0, 0, 500, 300); for (const n of ['1', '2', '3']) await F.create('/Pictures/b/' + n + '.png', c.toDataURL(), 'image/png');
      window.BYOG_OS_KERNEL.registry.open('automation', { batch: ['1', '2', '3'].map((n) => '/Pictures/b/' + n + '.png') }); });
    const ls = () => page.evaluate(() => window.__byogOSFS.list('/Pictures/b').map((n) => n.path.split('/').pop()).join()), queue = async () => { await page.click('#byog-os-auto-preview'); await page.waitForSelector(W + '.byog-os-auto-changes li'); await page.click('#byog-os-auto-add-job'); await page.waitForSelector(W + '[data-job="waiting"]'); };
    await page.waitForSelector('#byog-os-auto-what'); await page.selectOption('#byog-os-auto-what', 'convert'); await page.selectOption('#byog-os-auto-to', 'jpg'); await page.selectOption('#byog-os-auto-size', '640'); await page.check('#byog-os-auto-replace'); await queue(); ok(await ls() === '1.png,2.png,3.png', 'the preview did it');
    await page.click('#byog-os-auto-start'); await page.waitForSelector(W + '[data-job="done"]'); ok(await ls() === '1.jpg,2.jpg,3.jpg', await ls());
    const size = await page.evaluate(async () => { const i = new Image(); i.src = window.__byogOSFS.get('/Pictures/b/2.jpg').data; await i.decode(); return i.naturalWidth + 'x' + i.naturalHeight; }); ok(size === '640x213', size); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await page.click('#byog-os-auto-queue #byog-os-auto-undo'); await page.waitForFunction(() => window.__byogOSFS.get('/Pictures/b/1.png') && !window.__byogOSFS.get('/Pictures/b/1.jpg'));
    const r = await page.evaluate(async () => {
      const F = window.__byogOSFS, Q = window.BYOG_OS_KERNEL.automation.queue, id = (n) => F.get('/Pictures/b/' + n).id, ids = ['1.png', '2.png', '3.png'].map(id), fail = (j) => Q.add(j).then(() => 'added', (e) => e.message), out = {};
      out.same = await fail({ what: 'rename', ids, options: { mode: 'pattern', pattern: 'x{ext}' } }); out.none = await fail({ what: 'constructor', ids }); out.nil = await fail({ what: 'rename', ids: [] });
      Q.clear(); await Q.add({ what: 'rename', ids, options: { mode: 'pattern', pattern: 'pic {n}{ext}' } }); await Q.add({ what: 'tag', ids, options: { add: 'trip' } }); await Q.add({ what: 'zip', ids, options: { name: 'All' } }); await Q.add({ what: 'convert', ids, options: { to: 'webp', size: 0 } }); await Q.add({ what: 'rename', ids, options: { mode: 'pattern', pattern: 'pic {n}{ext}' } });
      const l = Q.list(); Q.cancel(l[3].id); await Q.start(); out.states = Q.list().map((j) => j.state).join(); out.names = F.list('/Pictures/b').map((n) => n.path.split('/').pop()).join(); out.tags = F.get('/Pictures/b/pic 2.png').meta.tags.join(); out.ids = F.get('/Pictures/b/pic 1.png').id === ids[0]; return out;
    });
    ok(/Duplicate/.test(r.same) && /no such job/.test(r.none) && /Choose/.test(r.nil) && r.states === 'done,done,done,stopped,failed' && r.names === 'All.zip,pic 1.png,pic 2.png,pic 3.png' && r.tags === 'trip' && r.ids, JSON.stringify(r));
    ok(!errors.length, errors.join()); await ctx.close();
  },
  async 'macros: record, ask first, replay; own actions show in the menu of the files they fit'() {
    const { ctx, page, errors } = await device(); await desktop(page); const W = '#byog-os-win-automation ', K = (f, a) => page.evaluate(f, a);
    await K(() => window.BYOG_OS_KERNEL.registry.open('automation')); await page.click(W + '[data-tab="macros"]'); await page.click('#byog-os-auto-record');
    await K(async () => { const O = window.BYOG_OS_KERNEL; O.registry.open('calculator'); await new Promise((r) => setTimeout(r, 50)); O.keys.execute('os.openFiles'); await new Promise((r) => setTimeout(r, 50)); O.keys.execute('os.lock'); });
    await page.waitForSelector('#byog-os-w10-lock:not([hidden])'); await page.waitForTimeout(100); await page.keyboard.press('Shift'); await page.waitForSelector('#byog-os-w10-lock', { state: 'hidden' });
    ok(await page.locator(W + '.byog-os-auto-steps li').count() === 2, await page.textContent(W + '.byog-os-auto-body')); await K(() => window.BYOG_OS_KERNEL.registry.open('automation')); await page.click('#byog-os-auto-stop'); await page.fill(W + '.byog-os-dlg input', 'Morning'); await page.click(W + '.byog-os-dlg [data-choice="ok"]'); await page.waitForSelector(W + '[data-macro]');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    const shown = (id) => K((x) => { const w = document.getElementById('byog-os-win-' + x); return !!w && !w.hidden; }, id), shut = () => K(() => { for (const a of ['calculator', 'files']) { const w = document.querySelector('#byog-os-win-' + a + ' .byog-os-winbtn--close, #byog-os-win-' + a + ' [aria-label^="Close"]'); if (w) w.click(); } });
    await shut(); for (let i = 0; i < 50 && await shown('calculator'); i++) await page.waitForTimeout(100); ok(!(await shown('calculator')), 'still open');
    const id = await K(() => window.BYOG_OS_KERNEL.automation.macros()[0].id), run = () => K((x) => { window.BYOG_OS_KERNEL.keys.execute('macro.' + x); }, id);
    await run(); await page.waitForSelector('#byog-os-ask'); ok(/1\. Open Calculator/.test(await page.textContent('#byog-os-ask')) && !(await shown('calculator')), 'started unasked'); await page.click('#byog-os-ask [data-choice="no"]'); await page.waitForTimeout(300); ok(!(await shown('calculator')), 'ran after Cancel');
    await run(); await page.click('#byog-os-ask [data-choice="always"]'); await page.waitForFunction(() => { const f = document.getElementById('byog-os-win-files'); return f && !f.hidden; }); ok(await shown('calculator'), 'step 1'); await page.waitForTimeout(400);
    // A change (here or from another device) asks again; nonsense is dropped
    await K((x) => { const P = window.BYOG_OS_KERNEL.prefs; P.set('automation.macros', [{ id: x, name: 'Morning', steps: [{ do: 'open', id: 'terminal' }, { do: 'eval', id: 'x' }, { do: 'command', id: 'macro.' + x }, null] }, { id: '<b>', steps: [] }, 7]); }, id);
    ok(await K(() => JSON.stringify(window.BYOG_OS_KERNEL.automation.macros().map((m) => m.steps))) === '[[{"do":"open","id":"terminal"}]]', 'not cleaned'); await run(); await page.waitForSelector('#byog-os-ask'); await page.click('#byog-os-ask [data-choice="no"]');
    ok(await K(async (x) => { const O = window.BYOG_OS_KERNEL; O.grants.set('automation', 'automation', false); const r = await O.automation.play(x); O.grants.set('automation', 'automation', true); return r; }, id) === false, 'ran without permission');
    // Menu actions
    await K(async () => { const F = window.__byogOSFS; await F.create('/Documents/Mark.script', 'cp "$FILE" "$STEM.bak"\n', 'text/plain'); await F.create('/Documents/m.txt', 'hi', 'text/plain'); });
    await K(() => window.BYOG_OS_KERNEL.registry.open('automation')); await page.click(W + '[data-tab="actions"]'); await page.fill('#byog-os-auto-aname', 'Keep a copy'); await page.fill('#byog-os-auto-match', 'txt, image/*'); await page.selectOption('#byog-os-auto-do', { label: 'Run Mark.script' }); await page.click('#byog-os-auto-addaction'); await page.waitForSelector(W + '[data-action]');
    await K(() => window.BYOG_OS_KERNEL.registry.open('files', { path: '/Documents' })); await page.click('.byog-os-fitem[data-path="/Documents/Mark.script"]', { button: 'right' }); await page.waitForSelector('.byog-os-menu :text("Compress to .zip")'); ok(!(await page.locator('.byog-os-menu :text("Keep a copy")').count()), 'shown on the wrong file'); await page.keyboard.press('Escape');
    await page.click('.byog-os-fitem[data-path="/Documents/m.txt"]', { button: 'right' }); await page.click('.byog-os-menu :text("Keep a copy")'); await page.waitForSelector('#byog-os-ask'); ok(/Make \/Documents\/m\.bak/.test(await page.textContent('#byog-os-ask')) && !(await K(() => window.__byogOSFS.get('/Documents/m.bak'))), 'no preview'); await page.click('#byog-os-ask [data-choice="yes"]'); await page.waitForFunction(() => window.__byogOSFS.get('/Documents/m.bak'));
    ok(!errors.length, errors.join()); await ctx.close();
  },
  async 'terminal: pipes, patterns and variables work on the files, live in Files, with one Undo per line'() {
    const { ctx, page, errors } = await device(); await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('files', { path: '/Documents' })); await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('terminal'));
    const run = async (c) => page.evaluate(async (x) => { const o = document.querySelector('.byog-os-term-out'), n = o.childElementCount, i = document.getElementById('byog-os-term-input'); const done = new Promise((r) => new MutationObserver(() => r()).observe(document.querySelector('.byog-os-term-ps'), { childList: true })); i.value = x; i.form.requestSubmit(); await done; return [...o.children].slice(n + 1).map((e) => e.textContent).join('\n'); }, c);
    const has = (x) => page.evaluate((q) => !!window.__byogOSFS.get(q), x), same = async (c, want) => { const got = await run(c); ok(got === want, c + ' gave ' + JSON.stringify(got)); };
    await same('mkdir -p /Documents/lab/deep && cd /Documents/lab && pwd', '/Documents/lab');
    await page.waitForFunction(() => /lab/.test(document.querySelector('.byog-os-win--files').textContent)); // Files shows it at once
    await run('echo "pear\\$" > a.txt; echo apple >> a.txt; echo pear >> a.txt; echo apple >> a.txt'); await same('cat a.txt', 'pear$\napple\npear\napple');
    await same('cat a.txt | sort | uniq -c | grep apple', '    2  apple'); await same('grep -n pear a.txt | wc -l', '2'); await same('cat a.txt | sort -ru | head -n 1', 'pear$'); await same('tail -2 a.txt', 'pear\napple');
    await run('NAME="my file"; export N=3'); await same('echo "$NAME" ${N}x \'$N\' \\$N', 'my file 3x $N $N'); await run('echo hi > "$NAME.txt"'); await same('ls', 'deep/   a.txt   my file.txt');
    await same('ls | sort', 'a.txt\ndeep\nmy file.txt'); await same('find . -name "*.TXT" -type f', 'a.txt\nmy file.txt'); await same('cat *.txt | wc -l', '5'); await same('echo d*p', 'deep'); await same('echo "d*p"', 'd*p');
    await same('cat nope || echo saved', 'cat: nope: no such file or folder\nsaved'); await same('grep zebra a.txt && echo no', ''); await same('echo one#two # not this', 'one#two');
    for (const [c, want] of [['echo "open', /not closed/], ['| cat', /missing/], ['cat a.txt |', /missing/], ['echo x >', /Name a file/], ['ls && ', /missing/], ['frobnicate', /not found/], ['constructor', /not found/], ['__proto__ x', /not found/], ['ls -z', /no option -z/], ['grep -E "(" a.txt', /regular/], ['rm -r /', /top folder/], ['rm -r /Desktop', /Desktop/], ['mv lab', /usage/], ['cat *.nothing', /nothing fits/], ['cp -r /Documents/lab /Documents/lab/deep', /inside itself/], ['echo x > /.trash/x', /Trash/], ['mkdir "a\\\\b"', /can.t be used/], ['PWD=/x', /cannot be set/]]) ok(want.test(await run(c)), c + ' gave ' + await run(c));
    // An id stays with its file; one line is one Undo, whatever it did
    const id = () => page.evaluate(() => { const n = window.__byogOSFS.all().find((x) => /\/(a|b)\.txt$/.test(x.path) && !/^\/\.trash/.test(x.path)); return n && n.id; }), first = await id(), undos = () => page.evaluate(() => window.BYOG_OS_KERNEL.history.list().undo.length), u0 = await undos();
    await run('mv a.txt deep/b.txt; rm "my file.txt"; mkdir z; tag work deep/b.txt; echo x > deep/new.txt'); ok(await id() === first && await undos() === u0 + 1, 'ids or steps: ' + (await undos() - u0));
    ok(/Tags: +work/.test(await run('stat deep/b.txt')) && await run('find / -tag work') === '/Documents/lab/deep/b.txt', 'tags');
    ok(/^Undid: mv/.test(await run('undo')) && await has('/Documents/lab/a.txt') && await has('/Documents/lab/my file.txt') && !(await has('/Documents/lab/z')) && !(await has('/Documents/lab/deep/new.txt')) && await id() === first, 'undo left something');
    ok(/^Did again/.test(await run('redo')) && await has('/Documents/lab/deep/b.txt') && !(await has('/Documents/lab/my file.txt')), 'redo: ' + await page.textContent('.byog-os-term-out').then((t) => t.slice(-300)));
    // Undo never takes someone else's later change with it, and does not get stuck on it
    await page.evaluate(() => window.__byogOSFS.write('/Documents/lab/deep/new.txt', 'typed later')); ok(/changed since/.test(await run('undo')) && await page.evaluate(() => window.__byogOSFS.get('/Documents/lab/deep/new.txt').data) === 'typed later', 'it overwrote a later change'); ok(await undos() === u0, 'stuck on it'); await page.evaluate(async () => { const F = window.__byogOSFS; await F.write('/Documents/lab/free.txt', 'x'); }); await run('rm /Documents/lab/free.txt'); ok(/^Undid: rm/.test(await run('undo')) && await has('/Documents/lab/free.txt'), 'later undo');
    // A command that fails half way leaves nothing behind
    await run('cd /Documents/lab'); await run('rm deep/b.txt nope.txt'); ok(await has('/Documents/lab/deep/b.txt'), 'half a command stayed');
    await run('rm -r /Documents/lab'); await same('pwd', '/Documents');
    // Tab, history, theme and programs
    const inp = '#byog-os-term-input'; await page.fill(inp, 'cat Welc'); await page.press(inp, 'Tab'); ok(await page.inputValue(inp) === 'cat Welcome.txt ', 'Tab: ' + await page.inputValue(inp)); await page.press(inp, 'Control+c'); ok(await page.inputValue(inp) === '', 'Ctrl+C');
    await page.press(inp, 'ArrowUp'); ok(await page.inputValue(inp) === 'pwd', 'history'); await page.fill(inp, 'un'); await page.press(inp, 'Tab'); ok(await page.inputValue(inp) === 'un', 'offers'); await page.fill(inp, '');
    await run('theme light mint'); ok(await page.evaluate(() => window.BYOG_OS_KERNEL.themes.mode() + window.BYOG_OS_KERNEL.themes.current().id) === 'lightmint', 'theme'); await run('open calculator'); ok(await page.isVisible('#byog-os-win-calculator'), 'open');
    await run('open /Pictures'); ok(await page.evaluate(() => /Sunset/.test(document.querySelector('.byog-os-win--files').textContent)), 'open folder');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },

  async 'palette: finds and runs every command by a few letters, and gives the focus back'() {
    const { ctx, page, errors } = await device(); await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('editor')); await page.waitForSelector('#byog-os-win-editor'); await page.focus('#byog-os-win-editor textarea');
    const F = '#byog-os-palette-find', first = () => page.getAttribute('.byog-os-palette .byog-os-search-row.is-active', 'data-command');
    await page.keyboard.press('Control+Shift+P'); await page.waitForSelector(F + ':focus');
    const all = await page.$$eval('.byog-os-palette [data-command]', (l) => l.map((x) => x.getAttribute('data-command'))), want = await page.evaluate(() => window.BYOG_OS_KERNEL.keys.listCommands().filter((c) => c.scope === 'global' && c.id !== 'os.commandPalette').map((c) => c.id));
    ok(want.every((x) => all.includes(x)) && !all.includes('files.newTab') && all.includes('program:calculator'), 'the list is not complete'); ok(new Set(all).size === all.length, 'twice');
    for (const [q, id] of [['calc', 'program:calculator'], ['dnd', 'os.doNotDisturb'], ['high contr', 'os.toggleHighContrast'], ['task view', 'wm.taskView']]) { await page.fill(F, q); ok(await first() === id || q === 'dnd', q + ' gave ' + await first()); }
    await page.fill(F, 'zzzz'); ok(/No command fits/.test(await page.textContent('.byog-os-palette')), 'nothing found'); await page.keyboard.press('Enter'); await page.keyboard.press('Escape');
    ok(await page.evaluate(() => document.activeElement.tagName) === 'TEXTAREA' && !(await page.isVisible(F)), 'the focus did not come back');
    await page.keyboard.press('Control+Shift+P'); await page.keyboard.type('close active'); await page.keyboard.press('Enter'); await page.waitForFunction(() => { const w = document.getElementById('byog-os-win-editor'); return !w || w.hidden || !w.offsetParent; }); // it closes the window that was in front
    // Commands of Files appear when Files is in front, and > in the search leads here
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('files')); await page.keyboard.press('Control+Shift+P'); ok(await page.$('[data-command="files.newTab"]'), 'Files commands'); await page.keyboard.press('Escape');
    await page.evaluate(() => window.BYOG_OS_KERNEL.search.open()); await page.waitForFunction(() => { const e = document.activeElement; return e.tagName === 'INPUT' && e.closest('[class*="byog-os-search"]'); }); await page.keyboard.type('>'); await page.waitForSelector(F + ':focus'); await page.keyboard.type('lock'); ok(await first() === 'os.lock', 'search: ' + await first());
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },

  async 'folders: Terminal keeps to the chosen folders, by id, and can be made to look only'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const run = async (c) => { await page.fill('#byog-os-term-input', 'clear'); await page.press('#byog-os-term-input', 'Enter'); await page.fill('#byog-os-term-input', c); await page.press('#byog-os-term-input', 'Enter'); await page.waitForTimeout(80); return page.$$eval('.byog-os-term-row', (l) => l.map((x) => x.textContent).slice(1).join('\n')); };
    const has = (x) => page.evaluate((q) => !!window.__byogOSFS.get(q), x), D = '.byog-os-scope ';
    await page.evaluate(async () => { const F = window.__byogOSFS; await F.mkdir('/Documents/Work'); await F.write('/Documents/Work/in.txt', 'inside'); await F.write('/Documents/secret.txt', 'hush'); await F.mkdir('/Documents/Workshop'); await F.write('/Documents/Workshop/w.txt', 'near'); window.BYOG_OS_KERNEL.registry.open('terminal'); });
    ok(/hush/.test(await run('cat /Documents/secret.txt')), 'Terminal must reach everything at first');
    const lib = () => page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'terminal')), term = () => page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('terminal'));
    await lib(); await page.check('[data-scope="only"]'); await page.click('[data-scope="add"]'); await page.click('.byog-os-webapp-pick [data-path="/Documents/Work"]'); await page.waitForSelector(D + 'li:has-text("/Documents/Work")'); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await term();
    ok(/inside/.test(await run('cat /Documents/Work/in.txt')), 'the chosen folder is closed');
    for (const c of ['cat /Documents/secret.txt', 'cat /Documents/Work/../secret.txt', 'cat /Documents/Workshop/w.txt', 'ls /Pictures', 'open /Documents/secret.txt', 'edit /Documents/secret.txt', 'echo x > /Documents/new.txt', 'touch /new.txt', 'mkdir /Documents/n', 'rm /Documents/secret.txt', 'rm -r /Documents', 'mv /Documents/secret.txt /Documents/Work/s.txt', 'cp /Documents/secret.txt /Documents/Work/s.txt', 'cp /Documents /Documents/Work/all', 'mv /Documents/Work/in.txt /Documents/in.txt']) { const t = await run(c); ok(/may not use this folder/.test(t) && !/hush|near/.test(t), c + ' gave: ' + t); }
    ok(await run('ls /Documents') === 'Work/' && !/secret|Pictures/.test(await run('tree')), 'names outside can be seen'); await page.fill('#byog-os-term-input', 'cat /Pictures/'); await page.press('#byog-os-term-input', 'Tab');
    ok(await has('/Documents/secret.txt') && await has('/Documents/Work/in.txt') && !(await has('/Documents/Work/all')) && !(await has('/Documents/new.txt')), 'something changed');
    // The folder counts, not its name
    await page.evaluate(async () => { const F = window.__byogOSFS; await F.move('/Documents/Work', '/Documents/Job'); await F.mkdir('/Documents/Work'); await F.write('/Documents/Work/other.txt', 'other'); });
    ok(/inside/.test(await run('cat /Documents/Job/in.txt')) && /may not/.test(await run('cat /Documents/Work/other.txt')), 'the permission followed the name');
    await run('echo hi > /Documents/Job/a.txt'); ok(await has('/Documents/Job/a.txt'), 'it cannot save where it may');
    await lib(); await page.check('[data-scope="read"]'); await term();
    ok(/may look here but not change/.test(await run('rm /Documents/Job/a.txt')) && await has('/Documents/Job/a.txt') && /hi/.test(await run('cat /Documents/Job/a.txt')), 'look only did not hold');
    // Automation: no opening of other programs
    await lib(); await page.uncheck('.byog-os-lib [data-grant="terminal:automation"]'); await term(); ok(/may not open programs/.test(await run('open calculator')), 'it opened a program');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'folders: a web app reads its own folder and those added for it, nothing else, and copies text only when allowed'() {
    const { ctx, page, errors } = await device();
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITE }); await desktop(page); await openMarket(page);
    await addFile(page, 'p.json', pack({ capabilities: ['files', 'clipboard'] }));
    await page.evaluate(async () => { const F = window.__byogOSFS; await F.mkdir('/Documents/Shared'); await F.write('/Documents/Shared/s.txt', 'shared'); await F.write('/Documents/secret.txt', 'hush'); });
    await openApp(page, 'web-probe'); const app = await appFrame(page, 'Probe');
    const go = (f, a) => app.evaluate(([f, a]) => f.split('.').reduce((o, k) => o[k], window.uiohjo)(...a).then((v) => JSON.stringify(v), (e) => 'no: ' + e.message), [f, a]);
    const first = go('files.save', ['mine.txt', 'mine']); await page.click('.byog-os-dlg [data-choice="yes"]'); ok(/Apps\/Probe\/mine\.txt/.test(await first), 'saving: ' + await first);
    ok(await go('files.list', []) === '[{"path":"/Documents/Apps/Probe","change":true}]', await go('files.list', [])); ok(/mine/.test(await go('files.read', ['/Documents/Apps/Probe/mine.txt'])), 'its own file is closed');
    for (const p of ['/Documents/secret.txt', '/Documents/Shared/s.txt', '/Documents/Apps/Probe/../../secret.txt', '/Documents/Apps/Probe//../../secret.txt', '/Documents/Apps/Probe2/x', 'Documents/secret.txt', '/', {}, 5]) ok(/^no: /.test(await go('files.read', [p])), JSON.stringify(p) + ' was read');
    ok(/^no: /.test(await go('files.list', ['/Documents'])) && /^no: /.test(await go('files.save', ['s.txt', 'x', { folder: '/Documents/Shared' }])), 'it left its folder');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'web-probe')); await page.click('[data-scope="add"]'); await page.click('.byog-os-webapp-pick [data-path="/Documents/Shared"]'); await page.waitForSelector('.byog-os-scope li');
    ok(/shared/.test(await go('files.read', ['/Documents/Shared/s.txt'])) && /Shared\/n\.txt/.test(await go('files.save', ['n.txt', 'x', { folder: '/Documents/Shared' }])), 'the added folder is closed');
    await page.check('[data-scope="read"]'); ok(/^no: /.test(await go('files.save', ['n.txt', 'y', { folder: '/Documents/Shared' }])) && /Probe/.test(await go('files.save', ['b.txt', 'y'])), 'look only is wrong');
    await page.click('.byog-os-scope li button'); ok(/^no: /.test(await go('files.read', ['/Documents/Shared/s.txt'])), 'the folder stayed open');
    // The clipboard
    await openApp(page, 'web-probe'); let c = go('copy', ['copied!']); await page.click('.byog-os-dlg [data-choice="yes"]'); ok(await c === 'true', await c); ok(await page.evaluate(() => navigator.clipboard.readText()) === 'copied!', 'nothing was copied');
    // The same name does not open the same folder, and an uninstall forgets the folders
    await openMarket(page); await addFile(page, 'q.json', pack({ id: 'twin', name: 'Probe:', capabilities: ['files'] })); ok(await page.evaluate(() => window.BYOG_OS_KERNEL.webapps.folder('web-twin')) === '/Documents/Apps/Probe (twin)', 'two apps share a folder');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'privacy: lists stop growing when switched off, clear one by one, and the dashboard tells the truth'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const K = (f) => page.evaluate(f), n = () => K(() => Object.fromEntries(window.BYOG_OS_KERNEL.privacy.lists().map((l) => [l.id, l.count()])));
    const fill = (tag) => page.evaluate(async (t) => {
      const O = window.BYOG_OS_KERNEL, D = window.__byogOSDesk; await window.__byogOSFS.mkdir('/Documents/' + t);
      O.registry.open('files', { path: '/Documents/' + t }); O.registry.open('calculator'); O.search.open(); const q = document.getElementById('byog-os-search-input'); q.value = 'find ' + t; q.dispatchEvent(new Event('input', { bubbles: true })); await new Promise((r) => setTimeout(r, 400)); document.querySelector('.byog-os-search-row').click(); O.registry.open('browser', 'https://' + t + '.example/'); O.notify.push({ appId: 'files', title: t, body: '' });
      await new Promise((r) => setTimeout(r, 500));
    }, tag);
    await fill('one'); await K(() => { localStorage['byog-os-browser-bookmarks-v1'] = JSON.stringify([{ label: 'a', url: 'https://a.example/' }]); });
    const a = await n(); ok(a.folders && a.recent && a.search === 1 && a.browser && a.notes && a.library && a.marks === 1, JSON.stringify(a));
    await K(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:privacy')); await page.waitForFunction(() => /About/.test(document.querySelector('[data-dash="store"] span').textContent)); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    ok(/not signed in/.test(await page.textContent('[data-dash="sync"]')) && /Off/.test(await page.textContent('[data-dash="lock"]')), 'the dashboard is wrong');
    const web = async () => /The internet: (\w+)/.exec(await page.textContent('[data-dash="grants"]'))[1]; const w = +(await web()); await page.uncheck('[data-grant="browser:web"]'); await K(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:privacy')); ok(+(await web()) === w - 1, 'the count of programs is wrong'); await page.check('[data-grant="browser:web"]');
    for (const k of ['folders', 'programs', 'search', 'browser']) await page.uncheck('#byog-os-set-keep-' + k);
    await fill('two'); const b = await n(); for (const k of ['folders', 'recent', 'search', 'browser']) ok(b[k] === a[k] || (k === 'recent' && b[k] <= a[k] + 1), k + ' grew: ' + a[k] + ' to ' + b[k]);
    await K(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:privacy'));
    await page.click('#byog-os-set-clear-search'); let c = await n(); ok(c.search === 0 && c.browser === b.browser && c.marks === 1 && c.folders, 'one Clear took more: ' + JSON.stringify(c)); ok(/Empty/.test(await page.textContent('[data-list="search"]')), 'the row was not updated');
    await page.click('#byog-os-set-clear-all'); await page.waitForTimeout(100); c = await n(); ok(!c.folders && !c.recent && !c.search && !c.browser && !c.library && c.marks === 1, JSON.stringify(c));
    await page.click('#byog-os-set-clear-marks'); await page.click('.byog-os-dlg [data-choice="no"]'); ok((await n()).marks === 1, 'Cancel deleted'); await page.click('#byog-os-set-clear-marks'); await page.click('.byog-os-dlg [data-choice="yes"]'); await page.waitForTimeout(100); ok((await n()).marks === 0, 'bookmarks stayed');
    await page.reload(); await ready(page); c = await n(); ok(!c.folders && !c.search && !c.browser, 'cleared lists came back: ' + JSON.stringify(c));
    // One program's data
    await K(() => { const P = window.BYOG_OS_KERNEL.prefs; P.set('terminal.textSize', 150); P.set('editor.textSize', 150); P.set('apps.paths', { terminal: { only: true, dirs: [] } }); window.BYOG_OS_KERNEL.registry.open('settings', 'Program data'); });
    await page.click('#byog-os-set-data-terminal'); await page.click('.byog-os-dlg [data-choice="yes"]'); await page.waitForFunction(() => window.BYOG_OS_KERNEL.prefs.get('terminal.textSize') === 100);
    ok(await K(() => window.BYOG_OS_KERNEL.prefs.get('editor.textSize') === 150 && !window.BYOG_OS_KERNEL.prefs.get('apps.paths').terminal), 'it cleared the wrong thing');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'passcode: it covers everything, survives a reload, slows guessing, and turns off only with the code'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const S = (f) => page.evaluate(f), PC = '#byog-os-passcode-in', DLG = '.byog-os-dlg ', locked = () => S(() => window.BYOG_OS_KERNEL.security.isLocked());
    const answer = async (v) => { await page.fill(DLG + 'input', v); await page.click(DLG + '[data-choice="ok"]'); };
    const type = async (v) => { await page.fill(PC, v); await page.keyboard.press('Enter'); };
    await S(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Passcode'));
    await page.click('#byog-os-set-passcode'); ok(await page.getAttribute(DLG + 'input', 'type') === 'password', 'the passcode is readable while typing');
    await answer('123'); await page.click(DLG + 'button'); ok(!(await S(() => window.BYOG_OS_KERNEL.security.hasPasscode())), 'three characters were enough');
    await page.click('#byog-os-set-passcode'); await answer('2468x'); await page.waitForSelector(DLG + 'h3:has-text("again")'); await answer('2468x');
    await page.waitForSelector('#byog-os-set-locknow:visible');
    ok(await S(() => window.BYOG_OS_KERNEL.prefs.get('power.sleep')) === 10, 'the idle lock was not switched on');
    ok(!(await S(() => JSON.stringify(localStorage))).includes('2468x'), 'the passcode is stored readably');
    // A reload keeps the desktop; a tab that comes back later asks
    await page.reload(); await ready(page); ok(!(await locked()), 'a reload asked for the passcode');
    await S(() => window.BYOG_OS_KERNEL.registry.open('settings')); const other = await ctx.newPage(); await other.goto(SITE + '/'); await other.evaluate(() => sessionStorage.setItem('byog-os-session', 'desktop')); await other.reload(); await other.waitForSelector(PC); await other.close();
    await S(() => window.BYOG_OS_KERNEL.power.check(Date.now() + 11 * 60000)); // idle
    ok(await locked(), 'the quiet time did not lock'); await page.keyboard.press('Space'); await page.waitForFunction((q) => document.activeElement === document.querySelector(q), PC);
    const seen = await S(() => { window.__byogOSDesk.notify('Secret', 'toast'); document.body.appendChild(document.createElement('button')).textContent = 'late'; return new Promise((r) => setTimeout(() => r([...document.querySelectorAll('body *')].filter((e) => !e.closest('#byog-os-passcode, #byog-os-w10-lock') && !/^(SCRIPT|STYLE|LINK|TEMPLATE)$/.test(e.tagName) && getComputedStyle(e).visibility !== 'hidden').length), 300)); });
    ok(seen === 0, seen + ' things can be seen behind the lock');
    ok(await S(() => [...document.body.children].every((c) => c.inert || /^(SCRIPT|STYLE|LINK)$/.test(c.tagName) || /^byog-os-(passcode|w10-lock)$/.test(c.id))), 'something behind the lock can still be used');
    const wins = await S(() => window.BYOG_OS_KERNEL.wm.listWindows().length); await page.keyboard.press('Alt+E'); await page.waitForTimeout(200); ok(await S(() => window.BYOG_OS_KERNEL.wm.listWindows().length) === wins, 'a shortcut worked behind the lock');
    // Wrong codes: a wait that a reload does not end
    for (let i = 0; i < 5; i++) { await type('nope'); await page.waitForFunction(() => !/Checking/.test(document.querySelector('.byog-os-passcode-msg').textContent) && !document.querySelector('#byog-os-passcode-in').value); }
    await page.waitForFunction(() => /Wait \d+ seconds/.test(document.querySelector('.byog-os-passcode-msg').textContent)); ok(await page.isDisabled(PC), 'guessing goes on');
    await page.reload(); await page.waitForSelector(PC); ok(await page.isDisabled(PC), 'a reload ended the wait');
    await S(() => { const t = JSON.parse(localStorage['byog-os-passcode-tries']); t.until = 0; localStorage['byog-os-passcode-tries'] = JSON.stringify(t); }); await page.waitForSelector(PC + ':enabled');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
    await type('2468x'); await page.waitForSelector('#byog-os-passcode', { state: 'detached' });
    ok(await S(() => ![...document.body.children].some((c) => c.inert) && !document.body.classList.contains('byog-os-locked')), 'the desktop stayed blocked');
    // Off needs the code
    await S(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Passcode')); await page.click('#byog-os-set-passcode-off'); await answer('wrong'); await page.waitForSelector(DLG + 'p:has-text("wrong")'); await page.click(DLG + 'button');
    await page.click('#byog-os-set-passcode-off'); await answer('2468x'); await page.waitForSelector('#byog-os-set-passcode-off', { state: 'hidden' });
    await S(() => window.BYOG_OS_KERNEL.power.sleep()); ok(!(await locked()), 'it locks without a passcode');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'passcode: Start locks every tab, and a forgotten one needs the account password or an erase'() {
    const { ctx, page, errors } = await device(DESKTOP, makeApi());
    await desktop(page);
    const PC = '#byog-os-passcode-in', D = '.byog-os-passcode-dlg ';
    ok(await page.evaluate(() => window.BYOGAccounts.request('/signup', 'POST', { username: 'keeper', password: 'account pass 1' }).then((r) => r.ok)), 'no account');
    const seed = () => page.evaluate(async () => { // the hash of "1111", made outside the site's code
      const e = new TextEncoder(), salt = new Uint8Array(16).fill(7), k = await crypto.subtle.importKey('raw', e.encode('1111'), 'PBKDF2', false, ['deriveBits']), b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 1000 }, k, 256);
      localStorage['byog-os-passcode'] = JSON.stringify({ v: 1, salt: '07'.repeat(16), rounds: 1000, hash: [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('') });
    });
    await page.reload(); await ready(page); await page.waitForFunction(() => window.BYOGAccounts.user()); await seed();
    const two = await ctx.newPage(); await two.goto(SITE + '/'); await two.evaluate(() => sessionStorage.setItem('byog-os-session', 'desktop')); await two.reload(); await two.fill(PC, '1111'); await two.keyboard.press('Enter'); await two.waitForSelector('#byog-os-passcode', { state: 'detached' });
    await page.bringToFront(); await page.click('#byog-os-start-btn'); await page.click('#byog-os-start [data-start-action="lock"]');
    await two.waitForSelector(PC, { state: 'attached' }); await two.close();
    await page.waitForTimeout(100); await page.keyboard.press('Enter'); await page.waitForSelector('#byog-os-w10-lock', { state: 'hidden' });
    const lost = async (what) => { await page.click('.byog-os-passcode-lost'); await page.click(D + '[data-choice="' + what + '"]'); await page.waitForSelector(D + 'input'); };
    await lost('account'); await page.fill(D + 'input', 'not it'); await page.keyboard.press('Enter'); await page.waitForSelector('.byog-os-passcode-msg:has-text("Wrong")');
    await lost('account'); await page.fill(D + 'input', 'account pass 1'); await page.keyboard.press('Enter'); await page.waitForSelector('#byog-os-passcode', { state: 'detached' });
    ok(await page.evaluate(() => !window.BYOG_OS_KERNEL.security.hasPasscode()), 'the forgotten passcode is still set');
    await seed(); await page.evaluate(() => window.BYOG_OS_KERNEL.security.lock());
    await lost('erase'); await page.fill(D + 'input', 'no'); await page.keyboard.press('Enter'); await page.waitForSelector('.byog-os-passcode-msg:has-text("Nothing was erased")');
    await lost('erase'); await page.fill(D + 'input', 'erase'); await Promise.all([page.waitForNavigation(), page.keyboard.press('Enter')]);
    ok(await page.evaluate(() => !localStorage['byog-os-passcode']), 'the passcode outlived the erase');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'safe opening: a web page from Files asks before its code runs, and the plain view runs and loads nothing'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const out = []; page.on('requestfailed', (r) => { if (/evil/.test(r.url()) && r.failure().errorText !== 'csp') out.push(r.url() + ' ' + r.failure().errorText); }); // 'csp': stopped before it was sent
    page.on('dialog', (d) => { out.push('dialog'); d.dismiss(); });
    const html = (n) => '<h1>Hello ' + n + '</h1><script>document.title="ran";document.body.dataset.ran=1;alert(1)</script><img src="https://evil.example/x.png" onerror="alert(2)"><a id="l" href="https://evil.example/go" target="_self">link</a><meta http-equiv="refresh" content="0;url=https://evil.example/r"><iframe src="https://evil.example/f"></iframe><style>@import "https://evil.example/c";h1{color:red;background:url(https://evil.example/b)}</style><svg width="60" height="20"><a xlink:href="https://evil.example/s"><text y="15">svg</text></a></svg>';
    const write = (n) => page.evaluate((d) => window.__byogOSFS.write('/Documents/page.html', d, 'text/html'), html(n)), open = () => page.evaluate(() => window.__byogOSFS.openNode('/Documents/page.html'));
    const portal = () => page.evaluate(() => window.BYOG_OS_KERNEL.wm.listWindows({ open: true }).some((w) => (w.appId || w.id) === 'portal')), pick = (x) => page.click('#byog-os-ask [data-choice="' + x + '"]');
    await page.evaluate(() => window.__byogOSDesk.close('portal', true));
    await write(1); await open(); await page.waitForSelector('#byog-os-ask'); ok(!(await portal()), 'it ran before the answer'); await pick('cancel'); await page.waitForTimeout(200); ok(!(await portal()), 'Cancel ran it');
    await open(); await pick('view'); const f = page.frameLocator('.byog-os-safeview iframe'); await f.locator('h1:has-text("Hello 1")').waitFor();
    ok(await page.getAttribute('.byog-os-safeview iframe', 'sandbox') === '', 'the plain view has a loose frame'); await f.locator('#l').click(); await f.locator('svg text').click(); await page.waitForTimeout(400);
    ok(await f.locator('body').getAttribute('data-ran') === null && await f.locator('h1').isVisible(), 'its code ran or it left');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT }); await pick('cancel'); ok(!(await portal()), 'the plain view started it');
    // The preview in Files runs nothing either
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('files', { path: '/Documents' })); await page.click('.byog-os-fitem[data-path="/Documents/page.html"]'); await page.keyboard.press('Space'); await page.frameLocator('.byog-os-preview-frame').first().locator('h1').waitFor();
    ok(await page.evaluate(() => [...document.querySelectorAll('.byog-os-preview-frame')].every((x) => x.getAttribute('sandbox') === '')), 'the preview allows code'); await page.waitForTimeout(300); ok(!out.length, 'something got out: ' + out); await page.keyboard.press('Escape');
    // Play once, then no question until the file changes
    await open(); await pick('yes'); await page.waitForFunction(() => window.BYOG_OS_KERNEL.wm.listWindows({ open: true }).some((w) => (w.appId || w.id) === 'portal'));
    ok(await page.getAttribute('#game-iframe', 'sandbox') === 'allow-scripts allow-pointer-lock allow-popups', 'the game frame changed');
    await open(); await page.waitForTimeout(300); ok(!(await page.$('#byog-os-ask')), 'it asked twice'); await write(2); await open(); await page.waitForSelector('#byog-os-ask'); await pick('cancel');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'safe opening: suspicious files warn on the way in and out, ordinary ones do not, and links ask per site'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const why = (n, d, m, s) => page.evaluate((a) => window.BYOG_OS_KERNEL.security.inspect(...a).length, [n, d, m, s]);
    for (const a of [['setup.exe', 'x'], ['photo.jpg.exe', 'x'], ['photo.jpg.html', '<p>'], ['report.pdf      .svg', '<svg/>'], ['cod\u202egpj.txt', 'x'], ['a.png', 'data:image/png;base64,' + Buffer.from('MZ' + '\0'.repeat(80)).toString('base64'), 'image/png'], ['a.pdf', '<!DOCTYPE html><p>', 'application/pdf'], ['a.svg', '<svg onload="x()"/>', 'image/svg+xml'], ['big.zip', '', '', 4e7]]) ok(await why(...a) > 0, a[0] + ' was not noticed');
    for (const a of [['game.html', '<script>1</script>', 'text/html'], ['v1.2.html', '<p>'], ['notes.txt', 'MZ is a word'], ['archive.tar.gz', 'x'], ['a.svg', '<svg><path/></svg>', 'image/svg+xml'], ['\u{1F468}\u200d\u{1F469}.png', 'x'], ['app.js', 'let a'], ['my file (2).pdf', '%PDF']]) ok(await why(...a) === 0, a[0] + ' must not warn');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('files', { path: '/Documents' }));
    const input = page.locator('.byog-os-files input[type=file]').first(), give = () => input.setInputFiles([{ name: 'fine.txt', mimeType: 'text/plain', buffer: Buffer.from('ok') }, { name: 'song.mp3.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }]);
    const names = () => page.evaluate(() => window.__byogOSFS.list('/Documents').map((n) => n.path.split('/').pop()));
    await give(); await page.click('#byog-os-ask [data-choice="no"]'); await page.waitForFunction(() => window.__byogOSFS.get('/Documents/fine.txt')); ok(!(await names()).includes('song.mp3.exe'), 'it came in anyway');
    await give(); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT }); await page.click('#byog-os-ask [data-choice="yes"]'); await page.waitForFunction(() => window.__byogOSFS.get('/Documents/song.mp3.exe'));
    const got = []; page.on('download', (d) => got.push(d.suggestedFilename())); const dl = () => page.evaluate(() => window.__byogOSFS.openNode('/Documents/song.mp3.exe'));
    await dl(); await page.click('#byog-os-ask [data-choice="no"]'); await page.waitForTimeout(200); ok(!got.length, 'it left without an answer'); await dl(); await page.click('#byog-os-ask [data-choice="yes"]'); await page.waitForTimeout(400); ok(got[0] === 'song.mp3.exe', 'the download did not start');
    await page.evaluate(() => { window.opened = []; window.open = (u) => { window.opened.push(u); return null; }; });
    const go = (u) => page.evaluate((x) => { window.BYOG_OS_KERNEL.security.openOutside(x); }, u), opened = () => page.evaluate(() => window.opened);
    await go('javascript:alert(1)'); await go('https://a.example/1'); await page.click('#byog-os-ask [data-choice="cancel"]'); ok(!(await opened()).length, 'a link opened without a yes');
    await go('https://a.example/1'); await page.check('#byog-os-ask input'); await page.click('#byog-os-ask [data-choice="yes"]'); await go('https://a.example/2'); await page.waitForTimeout(100); ok((await opened()).length === 2, 'the site was not remembered');
    await go('https://b.example/'); await page.click('#byog-os-ask [data-choice="cancel"]');
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'boot screen reaches the desktop without script errors'() {
    const { ctx, page, errors } = await device();
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded' });
    await page.click('#byog-os-boot-desktop');
    await page.waitForSelector('#byog-os-login:not([hidden])');
    await page.waitForSelector('#byog-os-w10-lock:not([hidden])');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#byog-os-w10-lock', { state: 'hidden' });
    await page.waitForTimeout(400);
    await page.click('#byog-os-continue');
    await ready(page);
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'game sandbox is exactly the approved one'() {
    const { ctx, page } = await device();
    await desktop(page);
    const v = await page.getAttribute('#game-iframe', 'sandbox');
    ok(v === 'allow-scripts allow-pointer-lock allow-popups', 'sandbox is "' + v + '"');
    await ctx.close();
  },
  async 'classic site opens without the desktop'() {
    const { ctx, page, errors } = await device();
    await page.goto(SITE + '/?classic', { waitUntil: 'load' });
    ok(await page.isVisible('.card__header'), 'classic page is not visible');
    ok(!(await page.evaluate(() => document.body.classList.contains('byog-os'))), 'desktop is active');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'phone: notification panel fits and really disappears'() {
    const { ctx, page, errors } = await device(devices['Pixel 7']);
    await desktop(page);
    const box = () => page.evaluate(() => { const r = document.getElementById('byog-os-notes').getBoundingClientRect(); return { l: r.left, r: r.right, w: r.width, vw: innerWidth }; });
    await page.click('.byog-os-dock-bell');
    await page.evaluate(() => Promise.all(document.getElementById('byog-os-notes').getAnimations().map((a) => a.finished))); // it slides in
    const open = await box();
    ok(open.w > 0 && open.l >= 0 && open.r <= open.vw + 1, 'panel is off screen: ' + JSON.stringify(open));
    await page.click('.byog-os-dock-bell');
    ok((await box()).w === 0, 'closed panel is still on screen');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'artwork: symbols come only from the credited set, one per app, and old sample pictures still count as samples'() {
    // Allowed outside js/byog-os-icons.js: the site logo, the pointers and the sample pictures, all listed in CREDITS.md.
    const allowed = /^\s*(logo|arrow|hand|text): |path: '\/Pictures\/|function picture\(a\)/; // picture(): a plain white tile behind a dark logo
    const drawn = fs.readdirSync(path.join(ROOT, 'js')).filter((f) => /^byog-os/.test(f) && f !== 'byog-os-icons.js')
      .flatMap((f) => fs.readFileSync(path.join(ROOT, 'js', f), 'utf8').split('\n').filter((l) => /<(path|circle|rect|ellipse|polygon) [a-z]/.test(l) && !allowed.test(l)).map((l) => f + ': ' + l.trim().slice(0, 80)));
    assert.deepEqual(drawn, []);
    const { ctx, page, errors } = await device();
    await desktop(page);
    const out = await page.evaluate(() => {
      const icons = window.BYOG_OS_KERNEL.registry.list().map((a) => a.icon);
      const old = "%3Csvg%20xmlns%3D%22";
      const FS = window.__byogOSFS;
      return { dup: icons.filter((x, i) => !x || icons.indexOf(x) !== i).length, now: FS.isSeed(FS.get('/Pictures/Sunset.svg')), edited: FS.isSeed({ path: '/Pictures/Sunset.svg', type: 'file', mime: 'image/svg+xml', data: old }) };
    });
    assert.deepEqual(out, { dup: 0, now: true, edited: false });
    const before = execFileSync('git', ['show', 'a8f5b22:js/byog-os-apps.js'], { cwd: ROOT, encoding: 'utf8' });
    const svg = before.match(/Shapes\.svg'.*?svgData\('([^']+)'\)/)[1];
    assert.equal(await page.evaluate((s) => window.__byogOSFS.isSeed({ path: '/Pictures/Shapes.svg', type: 'file', mime: 'image/svg+xml', data: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(s) }), svg), true);
    assert.deepEqual(errors, []);
    await ctx.close();
  },
  async 'every file the page and service worker list exists'() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="((?:js|css|img)\/[^"?]+)(?:\?v=\d+)?"/g), ...sw.matchAll(/'((?:js|css|img|sfx)\/[^']+\.\w+)'/g)].map((m) => m[1]);
    ok(refs.length > 100, 'found only ' + refs.length + ' files');
    const gone = refs.filter((f) => !fs.existsSync(path.join(ROOT, f)));
    ok(!gone.length, 'missing: ' + gone.join(', '));
    const uncached = [...html.matchAll(/(?:src|href)="((?:js|css)\/byog-os[^"?]+)(?:\?v=\d+)?"/g)].map((m) => m[1]).filter((f) => !sw.includes("'" + f + "'"));
    ok(!uncached.length, 'not precached: ' + uncached.join(', '));
  },
  async 'offline file holds the current desktop scripts'() {
    const built = fs.readFileSync(fileURLToPath(OFFLINE), 'utf8');
    const stale = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/src="(js\/byog-os[^"?]+)(?:\?v=\d+)?"/g)].map((m) => m[1])
      .filter((f) => !fs.readFileSync(path.join(ROOT, f), 'utf8').split(/'img\/icons\/[\w/]+\.(?:svg|png)'/).every((part) => built.includes(part)));
    ok(!stale.length, 'rebuild it, out of date: ' + stale.join(', '));
  },

  async 'wallpaper: a preset replaces solid, gradient and slideshow'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Appearance'));
    for (const [i, mode] of ['solid', 'gradient', 'slideshow'].entries()) {
      await page.evaluate((m) => window.BYOG_OS_KERNEL.desktop.setWallpaper({ mode: m }), mode);
      ok(!(await layerHidden(page)), mode + ' layer did not show');
      await page.locator('.byog-wp-pick[data-wp="wp1' + (i + 3) + '"]').dispatchEvent('click');
      ok(await layerHidden(page), mode + ' layer still covers the picture');
      ok((await deskImage(page)).includes('wp1' + (i + 3) + '.jpg'), 'picture is not showing after ' + mode);
    }
    await ctx.close();
  },
  async 'wallpaper: an uploaded picture replaces a solid color'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => { window.BYOG_OS_KERNEL.desktop.setWallpaper({ mode: 'solid' }); window.BYOG_OS_KERNEL.registry.open('settings', 'Appearance'); });
    await page.setInputFiles('#byog-os-set-wallupload + input[type=file]', path.join(ROOT, 'img/wallpapers/wp13-thumb.jpg'));
    await page.waitForFunction(() => document.body.classList.contains('byog-os-wall-photo'));
    ok(await layerHidden(page), 'solid layer still covers the picture');
    await ctx.close();
  },
  async 'wallpaper: choice from before the update is kept'() {
    const { ctx, page } = await device();
    await desktop(page, SITE + '/', { 'byog-preload-wall': 'wp14' });
    ok((await deskImage(page)).includes('wp14.jpg'), 'old choice was lost');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    ok((await deskImage(page)).includes('wp14.jpg'), 'choice was lost after a second load');
    await ctx.close();
  },
  async 'wallpaper: preset syncs to another device'() {
    const api = makeApi(), A = await device(DESKTOP, api), B = await device(DESKTOP, api);
    const sign = (page, p) => page.evaluate(async ([api, p]) => {
      const r = await fetch(api + p, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'walltest', password: 'a long password' }) });
      if (!r.ok) throw new Error(p + ' ' + r.status + ' ' + await r.text());
    }, [API, p]);
    const synced = (page) => page.waitForFunction(() => window.__byogOSSync && /Last synced/.test(window.__byogOSSync.status()));
    for (const [d, p] of [[A, '/signup'], [B, '/login']]) {
      await d.page.goto(SITE + '/?classic', { waitUntil: 'domcontentloaded' });
      await sign(d.page, p);
      await desktop(d.page);
      await synced(d.page);
    }
    await A.page.evaluate(() => window.__byogWallpapers.choose('wp16'));
    await A.page.evaluate(() => window.__byogOSSync.now());
    await B.page.evaluate(() => window.__byogOSSync.now());
    await B.page.waitForFunction(() => getComputedStyle(document.querySelector('.byog-os-desktop')).backgroundImage.includes('wp16.jpg'), null, { timeout: 15000 });
    await A.ctx.close(); await B.ctx.close();
  },
  async 'offline: desktop starts and slideshow pictures load'() {
    const { ctx, page, errors } = await device();
    await desktop(page, OFFLINE);
    const bad = await page.evaluate(async () => {
      const OS = window.BYOG_OS_KERNEL, out = [];
      for (const w of OS.desktop.getWallpaperPresets()) {
        OS.desktop.setWallpaper({ mode: 'slideshow', slideshowIds: [w.id] });
        const m = /url\("(.*)"\)/.exec(document.getElementById('byog-os-wall-layer').style.backgroundImage), im = new Image();
        im.src = m ? m[1] : 'none:';
        try { await im.decode(); } catch (e) { out.push(w.id); }
      }
      return out;
    });
    ok(!bad.length, 'no picture for: ' + bad.join(', '));
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'icons: every program and Settings category has a picture'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings'));
    await page.waitForSelector('.byog-w10-settile');
    const blank = await page.evaluate(async () => {
      const els = [...document.querySelectorAll('.byog-os-icon[data-app] .byog-os-svg, .byog-os-dock-app .byog-os-svg, .byog-w10-settile-ic')], out = [];
      for (const e of els) {
        const m = /url\("(.*)"\)/.exec(getComputedStyle(e).backgroundImage), im = new Image();
        im.src = m ? m[1] : 'none:';
        const p = e.closest('[data-app], [data-w10cat], [id]');
        try { await im.decode(); } catch (x) { out.push(p.dataset.app || p.dataset.w10cat || p.id); }
      }
      return out;
    });
    ok(!blank.length, 'blank: ' + blank.join(', '));
    await ctx.close();
  },
  async 'launcher: recent apps count each opened window once'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.dblclick('.byog-os-icon[data-app="calculator"]');
    await page.waitForSelector('#byog-os-dock-calculator.is-open, .byog-os-win.is-focused');
    await page.click('#byog-os-start-btn');
    ok(await page.isVisible('.byog-os-launcher-grid--recent [data-app="calculator"]'), 'Start menu does not list Calculator as recent');
    await page.locator('.byog-os-launcher-grid [data-app="about"]').click();
    const got = await page.evaluate(() => Object.fromEntries(window.BYOG_OS_KERNEL.launcher.getRecent().map((r) => [r.id, r.count])));
    ok(got.calculator === 1 && got.about === 1, 'recorded ' + JSON.stringify(got));
    await ctx.close();
  },
  async 'widgets: a note keeps every letter, new cards cover nothing, and each kind works'() {
    const { ctx, page, asked, errors } = await outside();
    await desktop(page);
    const add = (t, o) => page.evaluate(([t, o]) => window.BYOG_OS_KERNEL.desktop.addWidget(t, o), [t, o]);
    await add('sticky'); await page.focus('.byog-os-w-sticky-text'); await page.keyboard.type('buy milk');
    ok(await page.inputValue('.byog-os-w-sticky-text') === 'buy milk', 'typing in a note lost letters');
    ok(!asked.length, 'something was contacted before it was asked for: ' + asked);
    await add('countdown'); await page.fill('.byog-os-w-form input:not([type=date])', 'the party');
    const day = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 3); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
    await page.fill('.byog-os-w-form input[type=date]', day); await page.click('.byog-os-w-form button');
    ok(/^3days until the party/.test(await page.textContent('.byog-os-w-count')), await page.textContent('.byog-os-w-count'));
    await add('playing'); await page.waitForSelector('text=Nothing is playing');
    await page.evaluate(() => { window.BYOG_SPOTIFY = { now: { title: 'A song', artists: 'A band', playing: true } }; window.dispatchEvent(new Event('byog:theme')); });
    await page.waitForFunction(() => /A song.*A band/.test(document.querySelector('.byog-os-widget-card--playing').textContent) && document.querySelector('.byog-os-widget-card--playing [aria-label="Pause"]'));
    await add('headlines'); await page.waitForSelector('.byog-os-w-news'); await add('picture'); await page.waitForFunction(() => /A quiet lake.*Ann Painter, CC BY 4\.0/.test(document.querySelector('.byog-os-widget-card--picture').textContent));
    const hits = await page.evaluate(() => { const l = [...document.querySelectorAll('.byog-os-widget-card, .byog-os-icon')].map((e) => [e.textContent.slice(0, 20), e.getBoundingClientRect()]), out = []; l.forEach(([a, r], i) => l.slice(i + 1).forEach(([b, q]) => { if (r.left < q.right && r.right > q.left && r.top < q.bottom && r.bottom > q.top) out.push(a + ' / ' + b); })); return out; });
    ok(!hits.length, 'covered: ' + hits);
    await page.reload(); await ready(page);
    ok(await page.inputValue('.byog-os-w-sticky-text') === 'buy milk' && await page.locator('.byog-os-widget-card').count() === 5, 'widgets were not kept');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
    const p = await outside(devices['iPhone 13']); await desktop(p.page);
    p.pic = 'An AI-generated lake';
    await p.page.evaluate(() => { const D = window.BYOG_OS_KERNEL.desktop; ['sticky', 'clock', 'headlines', 'picture'].forEach((t) => D.addWidget(t)); });
    await p.page.waitForSelector('.byog-os-w-news');
    const m = await p.page.evaluate(() => { const D = document.getElementById('byog-os-desktop'), r = [...D.querySelectorAll('.byog-os-widget-card')].map((e) => e.getBoundingClientRect()); return { inside: r.every((x) => x.left >= 0 && x.right <= innerWidth), column: r.every((x, i) => !i || x.top >= r[i - 1].bottom), scrolls: D.scrollHeight > D.clientHeight, pic: !!D.querySelector('.byog-os-w-pic') }; });
    ok(m.inside && m.column && m.scrolls, JSON.stringify(m)); ok(!m.pic && /No picture right now/.test(await p.page.textContent('.byog-os-widget-card--picture')), 'a picture marked as AI-generated was shown');
    await p.ctx.close();
  },
  async 'news: whole stories where the license allows, everything untrusted is cleaned, and saving works'() {
    const { ctx, page, asked, errors } = await outside();
    const item = (n, link) => `<item><title>Story ${n} &lt;img src=x onerror=&quot;window.hacked=1&quot;&gt;</title><link>${link}</link><description><![CDATA[<p>Summary <b>${n}</b></p><script>window.hacked=1</scr` + `ipt>]]></description><pubDate>${new Date(Date.now() - 36e5 * 3).toUTCString()}</pubDate></item>`;
    await ctx.route('https://rss.nytimes.com/**', (r) => { asked.push(r.request().url()); return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/xml', body: '<?xml version="1.0"?><rss><channel><title>x</title>' + item(1, 'https://example.org/1') + item(2, 'javascript:alert(1)') + '</channel></rss>' }); });
    await desktop(page);
    ok(!asked.length, 'contacted before opening');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('news'));
    await page.waitForFunction(() => { const t = (document.querySelector('.byog-os-paper-out') || {}).textContent; return /Forest story/.test(t) && /Something happened/.test(t) && /Rocket flies/.test(t) && /The New York TimesStory 1/.test(t); });
    const text = await page.textContent('.byog-os-paper');
    ok(!/Story 2|hacked/.test(text) && !await page.evaluate(() => window.hacked), 'unsafe content came through');
    const card = (t) => page.click('.byog-os-paper-card:has-text("' + t + '")');
    // A whole story: author, license, a picture by the author, none by others, no code, links that ask.
    await card('Forest story'); await page.waitForSelector('text=A second paragraph');
    const s = await page.evaluate(() => { const e = document.querySelector('.byog-os-paper-story'); return { text: e.textContent, pics: [...e.querySelectorAll('img')].map((i) => i.src), bad: e.querySelectorAll('script, iframe, form, [onclick], [onerror], [style*="fixed"]').length, hacked: window.hacked, links: [...e.querySelectorAll('a')].map((a) => a.getAttribute('href')) }; });
    ok(/By Ann Writer/.test(s.text) && /originally published by Mongabay.*CC BY-ND 4\.0.*One picture is left out/.test(s.text), s.text);
    ok(s.pics.length === 1 && /own\.jpg$/.test(s.pics[0]) && !s.bad && !s.hacked && s.links.every((l) => l === '#') && !/Evil link/.test(s.links), JSON.stringify(s));
    await page.click('.byog-os-paper-story a:has-text("a source")'); await page.waitForSelector('text=example.org'); await page.keyboard.press('Escape');
    // Text size and saving.
    await page.click('.byog-os-paper-bar [aria-label="Larger text"]'); ok(await page.evaluate(() => document.querySelector('.byog-os-paper-text').style.fontSize) === '1.1em', 'the text did not grow');
    await page.click('.byog-os-paper-bar [aria-label="Save"]'); await page.click('.byog-os-paper-bar >> text=Back');
    await page.click('.byog-os-paper-nav [data-view="saved"]'); ok(await page.locator('.byog-os-paper-card').count() === 1, 'the story was not saved');
    await page.click('.byog-os-paper-nav [data-view="read"]'); ok(/Forest story/.test(await page.textContent('.byog-os-paper-out')), 'reading was not listed');
    // A paper that keeps its stories: summary only, and a way there.
    await page.fill('.byog-os-paper-nav input', 'story 1'); await card('Story 1'); ok(/Read the full story at The New York Times/.test(await page.textContent('.byog-os-paper-story')), 'no way to the full story');
    // Hacker News shows what people say.
    await page.fill('.byog-os-paper-nav input', 'made a thing'); await card('made a thing'); await page.waitForSelector('text=Nice work');
    ok(!await page.evaluate(() => window.hacked), 'a comment ran code');
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('news.sources', ['wiki'])); await page.click('.byog-os-paper-bar >> text=Back');
    await page.fill('.byog-os-paper-nav input', ''); await page.waitForFunction(() => !/Rocket flies/.test(document.querySelector('.byog-os-paper-out').textContent));
    // Recording off: nothing is noted. Permission off: nothing is contacted.
    await page.evaluate(() => { window.BYOG_OS_KERNEL.news.forget(); window.BYOG_OS_KERNEL.prefs.set('privacy.news', false); }); await card('Something happened');
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.news.lately()) === 0, 'reading was noted although that is off');
    await page.evaluate(() => { localStorage.removeItem('byog-os-news'); window.BYOG_OS_KERNEL.grants.set('news', 'web', false); }); asked.length = 0;
    await page.reload(); await ready(page);
    await page.evaluate(() => { window.BYOG_OS_KERNEL.desktop.addWidget('headlines'); window.BYOG_OS_KERNEL.registry.open('news'); }); await page.waitForTimeout(500);
    ok(!asked.length, 'contacted without permission: ' + asked);
    ok(!errors.length, errors.join('; '));
    await ctx.close();
    const p = await outside(devices['iPhone 13']); await desktop(p.page);
    await p.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('news')); await p.page.waitForSelector('.byog-os-paper-card');
    ok(await p.page.evaluate(() => { const m = document.querySelector('.byog-os-paper-main'); return m.scrollWidth <= m.clientWidth; }), 'News is wider than the phone');
    await p.page.click('.byog-os-paper-fold'); await p.page.click('.byog-os-paper-nav [data-view="t:Environment"]'); await p.page.waitForSelector('h1:has-text("Environment")');
    ok(!await p.page.isVisible('.byog-os-paper-nav'), 'the sections stayed open');
    await p.ctx.close();
  },
  async 'answers: what the device knows is answered at once, without the internet'() {
    const { page, asked } = await outside(); await desktop(page);
    const say = (q) => page.evaluate((q) => { const O = window.BYOG_OS_KERNEL; O.search.open(q); const b = document.querySelector('.byog-os-search-answer'); return b && b.innerText; }, q);
    for (const [q, want] of [['10 km in miles', '6.21371 miles'], ['212 f to c', '100 °C'], ['5 pounds in kg', '2.26796 kg'], ['what is 5*8', '= 40'], ['time in tokyo', /\d:\d\d[\s\S]*in Tokyo/], ['days until christmas', /days|Today|Tomorrow/], ['weather', /Choose your town/]]) {
      const got = await say(q); ok(got && (want.test ? want.test(got) : got.includes(want)), q + ': ' + got);
    }
    for (const q of ['files', 'weather settings', 'notes in documents', 'type:file weather paris']) { const got = await say(q); ok(!got, q + ' is no question: ' + got); }
    await page.waitForTimeout(700); ok(!asked.some((x) => !/fonts/.test(x)), 'nothing was asked online: ' + asked);
  },
  async 'answers: online ones ask first, arrive late, show plain text and can be turned off'() {
    const { page, asked } = await outside(); await desktop(page);
    const box = page.locator('.byog-os-search-answer'), type = async (q) => { await page.fill('#byog-os-search-input', q); };
    await page.evaluate(() => window.BYOG_OS_KERNEL.search.open()); await type('20 usd in eur');
    ok(/Get answers from the internet/.test(await box.innerText()), 'asks first'); await page.waitForTimeout(800); ok(!asked.length, 'nothing sent before: ' + asked);
    await page.keyboard.press('Enter'); ok(await box.isVisible() && await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.get('search.online')) === 'ask', 'Enter does not agree by itself');
    await box.getByRole('button', { name: 'Allow' }).click(); await page.waitForFunction(() => /EUR 16\.00/.test((document.querySelector('.byog-os-search-answer') || {}).innerText));
    ok(/USD 20\.00/.test(await box.innerText()), 'from'); ok(asked.length === 1 && !/20|usd/i.test(asked[0].split('?')[1]), 'the amount stays here: ' + asked);
    await type('100 gbp to usd'); await page.waitForFunction(() => /USD 156\.25/.test((document.querySelector('.byog-os-search-answer') || {}).innerText)); ok(asked.length === 1, 'one table is enough: ' + asked);
    asked.length = 0; for (const q of ['define t', 'define ti', 'define tid', 'define tide']) await type(q);
    await page.waitForFunction(() => /Noun: The rise of the sea\./.test((document.querySelector('.byog-os-search-answer') || {}).innerText)); ok(asked.length === 1, 'only the finished word is sent: ' + asked);
    ok(!await box.locator('img, a').count() && !await page.evaluate(() => window.hacked), 'plain text only');
    await type('who is ada lovelace'); await page.waitForFunction(() => /Ada Lovelace/.test((document.querySelector('.byog-os-search-answer') || {}).innerText)); ok((await box.innerText()).includes('<b>mathematician</b>'), 'tags stay text');
    await type('what is a crowd'); await page.waitForFunction(() => /Wikipedia is busy/.test((document.querySelector('.byog-os-search-answer') || {}).innerText));
    await type('weather testville'); await page.waitForFunction(() => /Now in Testville/.test((document.querySelector('.byog-os-search-answer') || {}).innerText)); ok(/50°|10°/.test(await box.innerText()), await box.innerText());
    ok(!await page.isVisible('.byog-os-search-preview') && await box.getByRole('button', { name: 'Make this my town' }).isVisible(), 'shown once, with its button');
    ok(await page.evaluate(() => !window.BYOG_OS_KERNEL.world.place()), 'asking about a place does not choose it');
    await type('weather testville'); await type('files'); await page.waitForTimeout(700); ok(!await box.count(), 'an old answer does not come back');
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('search.online', 'off')); asked.length = 0; await type('define tide'); await page.waitForTimeout(700); ok(!await box.count() && !asked.length, 'off is off: ' + asked);
  },
  async 'search: every settings result opens its own section'() {
    const { ctx, page } = await device();
    await desktop(page);
    for (const name of ['Notifications', 'Appearance', 'Desktop', 'Dock & Launcher', 'Search', 'Sound', 'Clock', 'Accessibility', 'Keyboard shortcuts', 'Storage', 'Focus modes']) {
      await page.evaluate((n) => window.BYOG_OS_KERNEL.registry.open('settings', n), name);
      await page.waitForFunction((n) => {
        const h = [...document.querySelectorAll('.byog-w10-set .byog-os-set-sec h3')].find((x) => x.textContent === n);
        if (!h || !h.offsetHeight) return false;
        const r = h.getBoundingClientRect(), w = h.closest('.byog-os-winbody').getBoundingClientRect();
        return r.top >= w.top - 1 && r.bottom <= w.bottom + 1;
      }, name, { timeout: 4000 }).catch(() => { throw new Error('"' + name + '" is not in view'); });
    }
    await ctx.close();
  },

  async 'settings: every search result leads to its own control'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const bad = await page.evaluate(async () => {
      const OS = window.BYOG_OS_KERNEL, out = [], seen = new Set();
      OS.registry.open('settings');
      await new Promise((r) => window.__byogOSFS.ready(r)); await new Promise((r) => setTimeout(r, 300));
      const list = OS.settings.index();
      if (list.length < 90) out.push('only ' + list.length + ' entries');
      for (const e of list) {
        if (seen.has(e.id)) out.push('id used twice: ' + e.id);
        seen.add(e.id);
        document.activeElement.blur();
        OS.registry.open('settings', e.target);
        const root = document.querySelector('.byog-os-settings'), exact = /^(set|find):|\//.test(e.target), a = document.activeElement;
        const mark = root.querySelector('.is-found'), page = root.querySelector('.byog-os-set-sec.is-cat');
        if (!page) out.push(e.target + ' opens no page');
        else if (exact && !(mark && mark.offsetHeight)) out.push(e.target + ' marks nothing');
        else if (exact && !(mark.contains(a) || a.contains(mark))) out.push(e.target + ' has no focus, ' + a.tagName);
        if (mark) mark.classList.remove('is-found');
      }
      return out;
    });
    ok(!bad.length, bad.join(' | '));
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'settings: the search box and global search reach one control'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings'));
    await page.fill('#byog-os-set-find', 'text sc');
    ok(!(await page.isVisible('.byog-w10-settile')), 'tiles still show behind the results');
    await page.keyboard.press('Enter');
    ok(await page.evaluate(() => document.activeElement.id) === 'byog-os-set-textscale', 'Enter did not reach Text scale');
    await page.fill('#byog-os-set-find', 'zzzz');
    ok((await page.textContent('.byog-os-sethits')).includes('No settings match'), 'no message for no result');
    await page.keyboard.press('Escape');
    ok(await page.isVisible('#byog-os-set-textscale'), 'Escape did not go back to the page');
    await page.fill('#byog-os-set-find', 'screenshot');
    await page.locator('.byog-os-sethit').first().click();
    ok(await page.evaluate(() => !!document.activeElement.closest('[data-cmd]')), 'a shortcut result does not reach its row');
    const res = await page.evaluate(async () => (await window.BYOG_OS_KERNEL.search.query('24-hour')).items.filter((r) => r.type === 'setting').map((r) => r.title));
    ok(res.length === 1 && res[0] === 'Use 24-hour time', 'global search gave ' + JSON.stringify(res));
    await page.evaluate(async () => (await window.BYOG_OS_KERNEL.search.query('24-hour')).items.filter((r) => r.type === 'setting')[0].action());
    ok(await page.evaluate(() => document.activeElement.id) === 'byog-os-set-clock24', 'global search did not reach the control');
    await ctx.close();
  },
  async 'settings: a program has its own page, and changes apply at once'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => { const R = window.BYOG_OS_KERNEL.registry; R.open('editor'); R.open('files'); R.open('settings', 'app:editor'); });
    await page.uncheck('#byog-os-set-app-editor-wrap');
    await page.locator('#byog-os-set-app-editor-textsize').fill('150');
    ok(await page.evaluate(() => { const t = document.getElementById('byog-os-editor-text'); return t.wrap === 'off' && getComputedStyle(t).zoom === '1.5'; }), 'the open editor did not change');
    await page.selectOption('#byog-os-set-app-apptheme', 'light');
    await page.selectOption('#byog-os-set-app-appnotes', 'block');
    ok(await page.evaluate(() => document.querySelector('.byog-os-win[data-app-id="editor"]').dataset.theme === 'light' && window.BYOG_OS_KERNEL.notify.getRule('editor').mode === 'block'), 'theme or notification rule was not kept');
    await page.click('.byog-w10-setback');
    await page.click('.byog-os-set-app[data-app="files"]');
    await page.uncheck('#byog-os-set-app-files-showextensions');
    await page.locator('#byog-os-set-app-files-view-list').check();
    ok(await page.evaluate(() => document.getElementById('byog-os-files-view-list').classList.contains('is-active')), 'Files did not switch to the list');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    ok(await page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; return P.get('editor.wrap') === false && P.get('editor.textSize') === 150 && P.get('files.showExtensions') === false; }), 'choices were lost on reload');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'settings: region, first day of the week and second clock'() {
    const { ctx, page, errors } = await device({ ...DESKTOP, locale: 'en-US', timezoneId: 'America/New_York' });
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'set:region'));
    await page.selectOption('#byog-os-set-region', 'de-DE');
    await page.check('#byog-os-set-weekstart-monday');
    await page.selectOption('#byog-os-set-secondclock', 'Asia/Tokyo');
    await page.click('#byog-os-clock-btn');
    const got = await page.evaluate(() => {
      const c = document.getElementById('byog-os-calendar'), first = c.querySelector('.byog-os-cal-dow').textContent, days = [...c.querySelectorAll('.byog-os-cal-grid > *')].slice(7);
      const i = days.findIndex((d) => d.dataset.date), d = new Date(days[i].dataset.date + 'T12:00');
      return { first, lead: i, want: (d.getDay() + 6) % 7, title: c.querySelector('.byog-os-cal-title').textContent, de: d.toLocaleDateString('de-DE', { month: 'long', year: 'numeric' }), second: c.querySelector('.byog-os-cal-second').textContent };
    });
    ok(got.first === 'M' && got.lead === got.want, 'the week does not start on Monday: ' + JSON.stringify(got));
    ok(got.title === got.de && /^Tokyo: /.test(got.second), 'region or second clock: ' + JSON.stringify(got));
    ok(await page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; return !P.set('region.format', 'not a place!') && !P.set('clock.second', 'Mars/Base') && P.get('region.format') === 'de-DE'; }), 'bad values were accepted');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'power: sleep shows the lock screen over the open desktop'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const locked = () => page.isVisible('#byog-os-w10-lock');
    const later = (min) => page.evaluate((m) => window.BYOG_OS_KERNEL.power.check(Date.now() + m * 60000), min);
    await later(600);
    ok(!(await locked()), 'it sleeps although sleep is off');
    await page.evaluate(() => { window.BYOG_OS_KERNEL.registry.open('settings', 'set:sleep'); });
    await page.selectOption('#byog-os-set-sleep', '5');
    await later(4);
    ok(!(await locked()), 'it sleeps too early');
    await page.evaluate(() => { const f = document.createElement('iframe'); f.id = 'probe'; document.body.appendChild(f); f.focus(); });
    await later(6);
    ok(!(await locked()), 'it sleeps while a game or page has the focus');
    await page.evaluate(() => { document.getElementById('probe').remove(); document.getElementById('byog-os-set-sleep').focus(); });
    await later(6);
    ok(await locked(), 'it does not sleep');
    await page.keyboard.press('a');
    await page.waitForSelector('#byog-os-w10-lock', { state: 'hidden' });
    ok(await page.isVisible('#byog-os-set-sleep') && await page.evaluate(() => document.activeElement.id === 'byog-os-set-sleep'), 'the desktop did not come back as it was');
    ok(await page.inputValue('#byog-os-set-sleep') === '5', 'the waking key reached the page');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'phone: every Settings page fits'() {
    const { ctx, page, errors } = await device(devices['Pixel 7']);
    await desktop(page);
    const wide = await page.evaluate(async () => {
      const OS = window.BYOG_OS_KERNEL, out = [];
      OS.registry.open('settings'); await new Promise((r) => setTimeout(r, 400));
      const root = document.querySelector('.byog-os-settings');
      const pages = [...new Set([...root.querySelectorAll('.byog-os-set-sec')].map((s) => 'page:' + s.dataset.page)), 'app:editor', 'app:files', 'app:calendar'];
      for (const p of pages) {
        OS.registry.open('settings', p);
        const w = root.getBoundingClientRect();
        root.querySelectorAll('.is-cat *').forEach((e) => { const r = e.getBoundingClientRect(); if (r.width && r.right > w.right + 1) out.push(p + ' ' + (e.id || e.className || e.tagName)); });
      }
      return out;
    });
    ok(!wide.length, 'too wide: ' + wide.slice(0, 10).join(', '));
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },

  async 'notify: history survives a reload, and dismiss and clear work'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => {
      const N = window.BYOG_OS_KERNEL.notify;
      N.push({ appId: 'photos', title: 'One', body: '<b>not html</b>', actions: [{ label: 'Open calculator', open: 'calculator' }, { label: 'Gone later', run() {} }] });
      N.push({ appId: 'files', title: 'Two' }); N.push({ appId: 'files', title: 'Three', priority: 'high' });
    });
    ok(await page.locator('.byog-os-ntoast').count() === 3, 'pop-ups did not show');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    ok(await page.textContent('#byog-os-bell .byog-os-badge') === '3', 'unread count was lost');
    await page.click('#byog-os-bell');
    const titles = await page.locator('.byog-os-note strong').evaluateAll((a) => a.map((x) => x.firstChild.data));
    ok(titles.join() === 'Three,Two,One', 'order is ' + titles);
    ok(await page.locator('.byog-os-note b').count() === 0, 'text was read as HTML');
    ok(await page.locator('.byog-os-note-action').count() === 1, 'a saved action is missing, or a dead one is offered');
    await page.click('.byog-os-note >> nth=0 >> .byog-os-note-x');
    ok(await page.locator('.byog-os-note').count() === 2, 'dismiss one');
    ok(await page.evaluate(() => document.getElementById('byog-os-notes').contains(document.activeElement)), 'keyboard focus was lost after dismiss');
    await page.click('[aria-label="Clear all from Files"]');
    ok(await page.locator('.byog-os-note').count() === 1, 'clear one app');
    await page.click('.byog-os-note-action');
    ok(await page.isVisible('.byog-os-win.is-focused >> text=Calculator'), 'action did not open its app');
    await page.evaluate(() => window.BYOG_OS_KERNEL.notify.push({ title: 'Last' }));
    await page.click('#byog-os-bell');
    await page.click('#byog-os-notes-clear');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.notify.list().length) === 0, 'cleared history came back');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'notify: existing messages name the right app'() {
    const { ctx, page } = await device();
    await desktop(page);
    const got = await page.evaluate(async () => {
      const OS = window.BYOG_OS_KERNEL, D = window.__byogOSDesk;
      OS.registry.list().forEach((d) => D.notify(d.id, '', d.icon));
      D.notify('files', '', D.ICON.files); D.notify('portal', '', D.ICON.pad);
      window.BYOGDesktop.sync.notify('sync', '');
      return OS.notify.list().filter((n) => n.title !== n.appId).map((n) => n.title + ' -> ' + n.appId);
    });
    ok(!got.length, got.join(', '));
    await ctx.close();
  },
  async 'notify: app rules allow, quiet, block and prioritize'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Notifications'));
    await page.selectOption('.byog-os-nrule[data-app="files"] select', 'quiet');
    await page.selectOption('.byog-os-nrule[data-app="photos"] select', 'block');
    await page.check('.byog-os-nrule[data-app="music"] input');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    const r = await page.evaluate(() => {
      const N = window.BYOG_OS_KERNEL.notify, pops = () => document.querySelectorAll('.byog-os-ntoast').length, out = {};
      N.push({ appId: 'files', title: 'q' }); out.quiet = [pops(), N.list().length];
      out.block = [N.push({ appId: 'photos', title: 'b' }), N.list().length];
      N.push({ appId: 'music', title: 'p' }); out.high = [pops(), N.list()[0].priority];
      return JSON.stringify(out);
    });
    ok(r === '{"quiet":[0,1],"block":[null,1],"high":[1,"high"]}', r);
    await ctx.close();
  },
  async 'notify: do not disturb and focus modes hold pop-ups back'() {
    const { ctx, page } = await device();
    await desktop(page);
    const pops = (o) => page.evaluate((o) => { document.querySelectorAll('.byog-os-ntoast').forEach((t) => t._drop()); window.BYOG_OS_KERNEL.notify.push(o); return document.querySelectorAll('.byog-os-ntoast').length; }, o);
    await page.click('#byog-os-bell');
    await page.check('#byog-os-dnd');
    await page.click('#byog-os-bell');
    ok(await pops({ appId: 'portal', title: 'x', priority: 'high' }) === 0, 'do not disturb let one through');
    ok(/Do not disturb is on/.test(await page.getAttribute('#byog-os-bell', 'aria-label')), 'bell does not say so');
    await page.click('#byog-os-bell');
    await page.selectOption('#byog-os-focus', 'gaming');
    ok(!(await page.isChecked('#byog-os-dnd')), 'picking a focus mode should replace do not disturb');
    await page.click('#byog-os-bell');
    ok(await pops({ appId: 'files', title: 'x' }) === 0, 'focus let another app through');
    ok(await pops({ appId: 'portal', title: 'x' }) === 1, 'focus held back an allowed app');
    ok(await pops({ appId: 'files', title: 'x', priority: 'high' }) === 1, 'focus held back a priority one');
    await page.click('#byog-os-bell');
    await page.selectOption('#byog-os-focus', '');
    await page.click('#byog-os-bell');
    ok(await pops({ appId: 'files', title: 'x' }) === 1, 'off still holds pop-ups back');
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.notify.list().length) === 5, 'held back ones must stay in history');
    await ctx.close();
  },
  async 'notify: schedules cross midnight, respect days and can be ended early'() {
    const { ctx, page } = await device();
    await desktop(page);
    const r = await page.evaluate(() => {
      const N = window.BYOG_OS_KERNEL.notify, at = (d, h, m) => { const s = N.state(new Date(2026, 5, d, h, m).getTime()); return s.profile ? s.profile.id : s.mode; };
      N.profiles().forEach((p) => N.removeProfile(p.id));
      N.saveProfile({ id: 'night', name: 'Night', schedule: { on: true, start: '22:00', end: '07:00', days: [1] } }); // starts Mondays; 1 June 2026 is one
      const out = [at(1, 21, 59), at(1, 22, 0), at(2, 6, 59), at(2, 7, 0), at(2, 23, 0), at(1, 3, 0)];
      const now = new Date(), t = (x) => new Date(now.getTime() + x * 6e4).toTimeString().slice(0, 5);
      N.saveProfile({ id: 'now', name: 'Now', schedule: { on: true, start: t(-5), end: t(30) } });
      out.push(N.state().mode); N.setFocus(''); out.push(N.state().mode);
      out.push(N.state(now.getTime() + 864e5).mode);
      return out.join();
    });
    ok(r === 'off,night,night,off,off,off,focus,off,focus', r);
    await ctx.close();
  },
  async 'notify: focus modes can be added, edited and deleted in Settings'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Focus modes'));
    await page.click('#byog-os-focus-add');
    await page.keyboard.type('Homework');
    const d = page.locator('details.byog-os-nfocus[open]');
    await d.getByLabel('Files', { exact: true }).check();
    await d.getByLabel('Turn on by schedule').check();
    await d.getByLabel('From').fill('15:30');
    const p = await page.evaluate(() => window.BYOG_OS_KERNEL.notify.profiles().pop());
    ok(p.name === 'Homework' && p.allow.join() === 'files' && p.schedule.on && p.schedule.start === '15:30', JSON.stringify(p));
    await d.getByRole('button', { name: /^Delete/ }).click();
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.notify.profiles().length) === 2, 'not deleted');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'notify: dock badges follow unread counts and clear when the app is used'() {
    const { ctx, page } = await device();
    await desktop(page);
    const badge = (id) => page.evaluate((i) => window.BYOG_OS_KERNEL.launcher.getBadge(i), id);
    const push = (id) => page.evaluate((i) => window.BYOG_OS_KERNEL.notify.push({ appId: i, title: 'x' }), id);
    await push('files'); await push('files'); await push('photos');
    ok(await badge('files') === 2 && await page.isVisible('#byog-os-dock-files .byog-os-dock-badge'), 'badge did not show');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    ok(await badge('files') === 2, 'badge was lost on reload');
    await page.click('#byog-os-dock-files');
    ok(await badge('files') === 0 && await badge('photos') === 1, 'opening Files should clear only its badge');
    await push('files');
    ok(await badge('files') === 0, 'the app in front should not get a badge');
    await page.click('#byog-os-bell');
    ok(await badge('photos') === 0 && !(await page.isVisible('.byog-os-badge')), 'reading them should clear every badge');
    await ctx.close();
  },
  async 'notify: pop-ups wait while in use, then leave; two tabs share one history'() {
    const { ctx, page } = await device();
    await desktop(page);
    const other = await ctx.newPage();
    await desktop(other);
    await other.evaluate(() => window.BYOG_OS_KERNEL.notify.push({ title: 'from the other tab' }));
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.notify.unread() === 1);
    await page.bringToFront();
    await page.evaluate(() => window.BYOG_OS_KERNEL.notify.push({ title: 'here' }));
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.notify.list().length) === 2, 'one tab overwrote the other');
    await page.hover('.byog-os-ntoast');
    await page.waitForTimeout(5500);
    const left = await page.evaluate(() => JSON.stringify([[...document.querySelectorAll('.byog-os-ntoast')].map((t) => t.textContent), [...document.querySelectorAll(':hover')].pop()?.className, document.querySelector('.byog-os-ntoasts').getBoundingClientRect()]));
    ok(await page.locator('.byog-os-ntoast').count() === 1, 'vanished while being read: ' + left);
    await page.mouse.move(300, 300);
    await page.waitForSelector('.byog-os-ntoast', { state: 'detached', timeout: 7000 });
    await ctx.close();
  },
  async 'notify: rules sync to the account but history does not'() {
    const { ctx, page } = await device();
    await desktop(page);
    const s = await page.evaluate(() => {
      const OS = window.BYOG_OS_KERNEL;
      OS.notify.push({ title: 'private-title' }); OS.notify.setRule('files', { mode: 'quiet' });
      return JSON.stringify(OS.prefs.exportSynced());
    });
    ok(s.includes('"quiet"') && !s.includes('private-title'), s);
    await ctx.close();
  },
  async 'notify: text is readable in dark, light and high contrast'() {
    const { ctx, page } = await device();
    await desktop(page);
    const bad = [];
    for (const mode of ['dark', 'light', 'dark hc', 'light hc']) {
      bad.push(...await page.evaluate((mode) => {
        document.documentElement.classList.toggle('byog-light', mode.startsWith('light'));
        document.body.classList.toggle('byog-a11y-hc', mode.endsWith('hc'));
        const N = window.BYOG_OS_KERNEL.notify;
        const rgb = (c) => { const m = c.match(/[\d.]+/g).map(Number); return m.length < 4 ? [...m, 1] : m; };
        const lum = (c) => { const [r, g, b] = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
        const out = [];
        const audit = (root) => root.querySelectorAll('.byog-os-note-text span, .byog-os-note-text strong, .byog-os-note-time, .byog-os-note-app, .byog-os-ntoast-text > *').forEach((e) => {
          const bg = rgb(getComputedStyle(root).backgroundColor), fg = rgb(getComputedStyle(e).color);
          const mix = [0, 1, 2].map((i) => fg[i] * fg[3] + bg[i] * (1 - fg[3])), a = lum(mix), b = lum(bg.slice(0, 3));
          const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (ratio < 4.5) out.push(mode + ' ' + (e.className || e.tagName) + ' ' + ratio.toFixed(1));
        });
        N.push({ appId: 'files', title: 'T', body: 'B', priority: 'high' });
        document.querySelectorAll('.byog-os-ntoast').forEach(audit);
        N.show(); audit(document.getElementById('byog-os-notes')); N.hide(); N.clear();
        return out;
      }, mode));
    }
    ok(!bad.length, bad.join(', '));
    await ctx.close();
  },
  async 'theme: automatic mode follows the device, on the classic page too'() {
    const { ctx, page, errors } = await device({ ...DESKTOP, colorScheme: 'dark' });
    await desktop(page);
    const light = () => page.evaluate(() => document.documentElement.classList.contains('byog-light'));
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Appearance'));
    await page.check('#byog-os-set-mode-auto');
    ok(!(await light()), 'should start dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await page.waitForFunction(() => document.documentElement.classList.contains('byog-light'));
    ok(await page.isChecked('#byog-os-set-mode-auto'), 'following the device must not end automatic mode');
    ok(await page.evaluate(() => localStorage.getItem('byog-theme')) !== 'light', 'the computed value must not be saved: it would sync');
    await page.goto(SITE + '/?classic', { waitUntil: 'load' });
    ok(await light(), 'classic page did not follow');
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.waitForFunction(() => document.getElementById('byog-theme-btn').textContent === 'Light theme');
    await page.evaluate(() => document.getElementById('byog-theme-btn').click());
    ok(await light(), 'classic button did nothing');
    await desktop(page);
    ok(await light() && await page.evaluate(() => window.BYOG_OS_KERNEL.themes.mode()) === 'light', 'a choice by hand should end automatic mode');
    ok(!errors.length, 'script errors: ' + errors.join(' | '));
    await ctx.close();
  },
  async 'theme: colors and automatic mode sync, and two devices do not flip each other'() {
    const api = makeApi(), A = await device({ ...DESKTOP, colorScheme: 'dark' }, api), B = await device({ ...DESKTOP, colorScheme: 'light' }, api);
    for (const [d, p] of [[A, '/signup'], [B, '/login']]) {
      await d.page.goto(SITE + '/?classic', { waitUntil: 'domcontentloaded' });
      await d.page.evaluate(async ([api, p]) => { await fetch(api + p, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'themetest', password: 'a long password' }) }); }, [API, p]);
      await desktop(d.page);
      await d.page.waitForFunction(() => window.__byogOSSync && /Last synced/.test(window.__byogOSSync.status()));
    }
    const now = (d) => d.page.evaluate(() => window.__byogOSSync.now());
    const state = (d) => d.page.evaluate(() => [window.BYOG_OS_KERNEL.themes.mode(), window.BYOG_OS_KERNEL.themes.current().accent, document.documentElement.classList.contains('byog-light')].join());
    await A.page.evaluate(() => { const T = window.BYOG_OS_KERNEL.themes; T.setMode('auto'); T.setAccent('#8a2be2'); });
    await now(A); await now(B);
    await B.page.waitForFunction(() => window.BYOG_OS_KERNEL.themes.mode() === 'auto', null, { timeout: 15000 });
    for (let i = 0; i < 2; i++) { await now(B); await now(A); }
    ok(await state(A) === 'auto,#8a2be2,false' && await state(B) === 'auto,#8a2be2,true', await state(A) + ' / ' + await state(B));
    await B.page.evaluate(() => window.BYOG_OS_KERNEL.themes.setMode('light'));
    await now(B); await now(A);
    await A.page.waitForFunction(() => window.BYOG_OS_KERNEL.themes.mode() === 'light', null, { timeout: 15000 });
    await A.ctx.close(); await B.ctx.close();
  },
  async 'prefs: removed settings stay removed, and settings from a newer version are passed on'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; P.set('theme.accent', '#112233'); P.applySynced({ clock24: true, 'future.key': 7 }); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    const s = await page.evaluate(() => JSON.stringify(window.BYOG_OS_KERNEL.prefs.exportSynced()));
    ok(!s.includes('112233') && s.includes('"future.key":7') && s.includes('"clock24":true'), s);
    await ctx.close();
  },
  async 'theme: accent and title bar colors apply, last, and can go back to blue'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Appearance'));
    const css = (sel, p) => page.evaluate(([s, p]) => getComputedStyle(document.querySelector(s))[p], [sel, p]);
    ok(await page.getAttribute('[data-theme="blue"]', 'aria-checked') === 'true', 'the default is blue');
    await page.fill('#byog-os-set-accent', '#0b6b2e');
    await page.selectOption('#byog-os-set-titlebar', 'accent');
    ok(await css('.byog-os-win.is-focused .byog-os-titlebar', 'backgroundColor') === 'rgb(11, 107, 46)', 'title bar color');
    await page.fill('#byog-os-set-accent', '#ffe100');
    ok(await css('.byog-os-win.is-focused .byog-os-titletext', 'color') === 'rgb(17, 17, 17)', 'title text must turn dark on a bright bar');
    await page.selectOption('#byog-os-set-titlebar', 'custom');
    await page.fill('#byog-os-set-titlecolor', '#223344');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Appearance'));
    ok(await css('.byog-os-win.is-focused .byog-os-titlebar', 'backgroundColor') === 'rgb(34, 51, 68)', 'title bar color was lost');
    await page.click('.byog-os-settings [data-theme="mint"]');
    ok((await css('.byog-os-icon .byog-os-svg[data-w10i]', 'backgroundImage')).includes('url'), 'desktop icons vanished');
    ok(await page.evaluate(() => [...document.querySelectorAll('.byog-os-settings .byog-os-swatch--lg')].every((b) => b.scrollWidth <= b.clientWidth + 1)), 'color names spill out of their buttons');
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.themes.current().id) === 'mint', 'preset did not replace the custom color');
    await page.click('.byog-os-settings [data-theme="blue"]');
    ok(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--os-accent').trim()) === '#0078d7', 'blue did not come back');
    await page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; P.set('theme.accent', 'red;}'); P.set('a11y.highContrast', true); });
    ok(await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--os-accent').trim()) === '#ffeb3b', 'high contrast must keep its own color');
    await ctx.close();
  },
  async 'theme: transparency and animation controls'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Appearance'));
    const look = () => page.evaluate(() => {
      const c = getComputedStyle(document.getElementById('byog-os-dock'));
      return { blur: c.backdropFilter, bg: c.backgroundColor, dur: parseFloat(getComputedStyle(document.querySelector('.byog-os-winbtn')).transitionDuration) };
    });
    const a = await look();
    ok(/blur/.test(a.blur) && /rgba/.test(a.bg), JSON.stringify(a));
    await page.uncheck('#byog-os-set-glass');
    await page.check('#byog-os-set-fxmotion-subtle');
    const b = await look();
    ok(b.blur === 'none' && !/rgba/.test(b.bg) && b.dur > 0 && b.dur < a.dur, JSON.stringify([a, b]));
    ok(!(await page.evaluate(() => JSON.stringify(window.BYOG_OS_KERNEL.prefs.exportSynced()))).includes('fx.transparency'), 'transparency is a device setting');
    await page.check('#byog-os-set-fxmotion-none');
    ok((await look()).dur < 0.001, 'animations are still on');
    await ctx.close();
  },
  async 'quick: volume, mute, brightness and night light work and stay on this device'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.click('#byog-os-quick-btn');
    ok(await page.isVisible('#byog-os-quick'), 'panel did not open');
    await page.fill('#byog-os-quick-volume', '40');
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.quick.gain()) === 0.4, 'volume was not applied');
    ok(/volume 40%/.test(await page.getAttribute('#byog-os-quick-btn', 'aria-label')), 'tray does not show the volume');
    await page.click('#byog-os-quick [aria-label="Mute"]');
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.quick.gain()) === 0, 'mute did not silence');
    await page.fill('#byog-os-quick-volume', '50');
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.quick.gain()) === 0.5, 'moving the slider did not unmute');
    await page.fill('#byog-os-quick-brightness', '60');
    const dim = () => page.evaluate(() => { const s = getComputedStyle(document.body, '::before'); return s.content === '""' && s.pointerEvents === 'none' ? +s.opacity : 0; });
    ok(Math.abs(await dim() - 0.4) < 0.01, 'screen is not dimmed: ' + await dim());
    await page.click('#byog-os-quick [data-qa="night"]');
    ok(await page.getAttribute('#byog-os-quick [data-qa="night"]', 'aria-pressed') === 'true', 'night light tile is off');
    ok(!/sound\.|display\./.test(await page.evaluate(() => JSON.stringify(window.BYOG_OS_KERNEL.prefs.exportSynced()))), 'device settings would sync');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await ready(page);
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.quick.gain() === 0.5 && window.BYOG_OS_KERNEL.quick.night()) && Math.abs(await dim() - 0.4) < 0.01, 'settings were lost on reload');
    await page.evaluate(() => sessionStorage.setItem('byog-os-classic', '1'));
    await page.goto(SITE + '/?classic', { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(500);
    ok(await dim() === 0, 'classic site is dimmed');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'quick: tiles, connection, keyboard and focus'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.keyboard.press('Alt+Shift+A');
    ok(await page.evaluate(() => document.getElementById('byog-os-quick').contains(document.activeElement)), 'shortcut did not open and focus the panel');
    const on = (id) => page.getAttribute(`#byog-os-quick [data-qa="${id}"]`, 'aria-pressed');
    for (const id of ['dark', 'dnd', 'sound']) {
      const was = await on(id);
      await page.click(`#byog-os-quick [data-qa="${id}"]`);
      ok(await on(id) !== was, id + ' tile did not change');
    }
    ok(await page.evaluate(() => window.BYOG_THEME.isLight() && window.BYOG_OS_KERNEL.prefs.get('dnd') && localStorage.getItem('byog-os-sfx') === 'off'), 'tiles did not change the real settings');
    await ctx.setOffline(true);
    await page.waitForFunction(() => /^Offline/.test(document.querySelector('#byog-os-quick .is-net').textContent));
    await ctx.setOffline(false);
    await page.waitForFunction(() => /^Connected/.test(document.querySelector('#byog-os-quick .is-net').textContent));
    await page.keyboard.press('Escape');
    ok(await page.isHidden('#byog-os-quick') && await page.evaluate(() => document.activeElement.id === 'byog-os-quick-btn'), 'Escape did not close and return focus');
    await page.click('#byog-os-quick-btn');
    await page.click('#byog-os-bell');
    ok(await page.isHidden('#byog-os-quick'), 'two panels are open');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'quick: battery and Bluetooth show only where the browser has them'() {
    for (const has of [true, false]) {
      const { ctx, page, errors } = await device();
      await ctx.addInitScript((has) => {
        const b = Object.assign(new EventTarget(), { level: 0.42, charging: false, chargingTime: Infinity, dischargingTime: 9000 });
        window.testBattery = b;
        Object.defineProperty(navigator, 'getBattery', { value: has ? () => Promise.resolve(b) : undefined, configurable: true });
        const dev = Object.assign(new EventTarget(), { name: 'Test headphones' });
        dev.gatt = { connect: () => Promise.resolve({}), disconnect() { dev.dispatchEvent(new Event('gattserverdisconnected')); } };
        Object.defineProperty(navigator, 'bluetooth', { value: has ? { requestDevice: () => Promise.resolve(dev) } : undefined, configurable: true });
      }, has);
      await desktop(page);
      await page.click('#byog-os-quick-btn');
      const tile = '#byog-os-quick [data-qa="bluetooth"]';
      if (has) {
        ok(/42%, about 2 h 30 min left/.test(await page.textContent('#byog-os-quick .is-battery')), 'battery text: ' + await page.textContent('#byog-os-quick .is-battery'));
        await page.evaluate(() => { testBattery.level = 0.5; testBattery.charging = true; testBattery.dispatchEvent(new Event('chargingchange')); });
        ok(/50%, charging/.test(await page.textContent('#byog-os-quick .is-battery')), 'battery did not update');
        await page.click(tile);
        await page.waitForFunction((t) => /Test headphones/.test(document.querySelector(t).textContent) && document.querySelector(t).getAttribute('aria-pressed') === 'true', tile);
        await page.click(tile);
        ok(await page.getAttribute(tile, 'aria-pressed') === 'false', 'did not disconnect');
      } else ok(await page.isHidden('#byog-os-quick .is-battery') && !await page.$(tile), 'unsupported controls are shown');
      ok(!errors.length, errors.join('; '));
      await ctx.close();
    }
  },
  async 'quick: media controls follow an audio file played in Files'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(async () => {
      const n = 8000 * 30, b = new Uint8Array(44 + n).fill(128), v = new DataView(b.buffer), t = (o, x) => [...x].forEach((c, i) => { b[o + i] = c.charCodeAt(0); });
      t(0, 'RIFF'); v.setUint32(4, 36 + n, true); t(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
      v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); t(36, 'data'); v.setUint32(40, n, true);
      const url = await new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(new Blob([b], { type: 'audio/wav' })); });
      const FS = window.__byogOSFS;
      await new Promise((r) => FS.ready(r));
      await FS.write('/Documents/tune.wav', url, 'audio/wav');
      window.BYOG_OS_KERNEL.prefs.set('sound.volume', 30);
      window.BYOG_OS_KERNEL.registry.open('files');
    });
    await page.click('.byog-os-fitem:has-text("tune.wav")');
    if (!await page.$('audio.byog-os-preview-audio')) await page.keyboard.press('Space');
    await page.waitForSelector('audio.byog-os-preview-audio', { state: 'attached' });
    await page.evaluate(() => document.querySelector('audio.byog-os-preview-audio').play());
    await page.evaluate(() => window.BYOG_OS_KERNEL.quick.show());
    const st = () => page.evaluate(() => { const a = document.querySelector('audio.byog-os-preview-audio'); return { paused: a.paused, vol: a.volume, muted: a.muted, at: a.currentTime, title: document.querySelector('.byog-os-quick-mtext strong').textContent, ms: navigator.mediaSession.metadata && navigator.mediaSession.metadata.title, state: navigator.mediaSession.playbackState }; });
    let s = await st();
    ok(!s.paused && Math.abs(s.vol - 0.3) < 0.01 && s.title === 'tune.wav' && s.ms === 'tune.wav' && s.state === 'playing', 'wrong state: ' + JSON.stringify(s));
    await page.click('#byog-os-quick [aria-label="Forward 10 seconds"]');
    s = await st(); ok(s.at >= 10, 'did not skip forward');
    await page.click('#byog-os-quick [aria-label="Mute"]');
    s = await st(); ok(s.muted, 'mute did not reach the audio');
    await page.click('#byog-os-quick-play');
    await page.waitForFunction(() => navigator.mediaSession.playbackState === 'paused' && document.getElementById('byog-os-quick-play').getAttribute('aria-label') === 'Play');
    await page.evaluate(() => { document.querySelector('audio.byog-os-preview-audio').remove(); const Q = window.BYOG_OS_KERNEL.quick; Q.hide(); Q.show(); });
    ok(await page.isHidden('.byog-os-quick-media') && await page.evaluate(() => navigator.mediaSession.metadata === null), 'controls stayed after the audio was closed');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'quick: media controls drive Spotify'() {
    const { ctx, page, errors } = await device();
    const calls = []; let playing = true, works = true;
    await ctx.route('https://api.spotify.com/**', (r) => {
      const u = new URL(r.request().url()).pathname.replace('/v1/me/player', ''), headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': '*' };
      const m = r.request().method();
      if (m === 'OPTIONS') return r.fulfill({ status: 204, headers });
      if (m === 'GET') return r.fulfill({ status: 200, headers, json: { is_playing: playing, item: { id: 'x', name: 'Song', artists: [{ name: 'Band' }], album: { images: [] }, duration_ms: 1000 } } });
      calls.push(m + ' ' + u);
      if (!works) return r.fulfill({ status: 404, headers });
      if (u === '/pause') playing = false;
      if (u === '/play') playing = true;
      return r.fulfill({ status: 204, headers });
    });
    await desktop(page, SITE + '/', { sp_access_token: 't', sp_expires_at: String(Date.now() + 36e5) });
    await page.click('#byog-os-quick-btn');
    await page.waitForFunction(() => document.querySelector('.byog-os-quick-mtext').textContent === 'SongBand');
    await page.click('#byog-os-quick-play');
    await page.waitForFunction(() => document.getElementById('byog-os-quick-play').getAttribute('aria-label') === 'Play');
    await page.click('#byog-os-quick [aria-label="Next track"]');
    await page.click('#byog-os-quick [aria-label="Previous track"]');
    for (let i = 0; i < 50 && calls.length < 3; i++) await page.waitForTimeout(50);
    works = false;
    await page.click('#byog-os-quick-play');
    await page.waitForFunction(() => /respond/.test(document.querySelector('.byog-os-quick-note').textContent));
    ok(calls.join() === 'PUT /pause,POST /next,POST /previous,PUT /play', 'wrong calls: ' + calls);
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'phone: quick settings fit on the screen'() {
    const { ctx, page } = await device(devices['Pixel 7']);
    await desktop(page);
    await page.evaluate(() => Promise.all(document.getElementById('byog-os-dock').getAnimations().map((a) => a.finished))); // the dock slides in at startup
    await page.tap('#byog-os-quick-btn');
    await page.evaluate(() => Promise.all(document.getElementById('byog-os-quick').getAnimations().map((a) => a.finished)));
    const r = await page.evaluate(() => { const b = document.getElementById('byog-os-quick').getBoundingClientRect(), d = document.getElementById('byog-os-dock'); return { l: b.left, r: b.right, t: b.top, b: b.bottom, dock: d.getBoundingClientRect().top, over: d.scrollWidth - d.clientWidth, vw: innerWidth }; });
    ok(r.l >= 0 && r.r <= r.vw && r.t >= 0 && r.b <= r.dock + 1 && r.over <= 0, 'does not fit: ' + JSON.stringify(r));
    await ctx.close();
  },
  async 'offline: quick settings work from a file'() {
    const { ctx, page, errors } = await device();
    await desktop(page, OFFLINE);
    await page.click('#byog-os-quick-btn');
    await page.fill('#byog-os-quick-volume', '20');
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.quick.gain()) === 0.2, 'volume does nothing');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'studio: every icon pack shows a picture for every program'() {
    for (const url of [SITE + '/', OFFLINE]) {
      const { ctx, page } = await device();
      await desktop(page, url);
      const bad = await page.evaluate(async () => {
        const P = window.BYOG_OS_KERNEL.prefs, out = [], shown = {};
        const els = () => [...document.querySelectorAll('.byog-os-icon[data-app] .byog-os-svg[data-w10i], .byog-os-dock-app .byog-os-svg[data-w10i]')];
        for (const pack of ['color', 'glossy']) {
          P.set('icons.pack', pack);
          for (const e of els()) {
            const m = /url\("(.*)"\)/.exec(getComputedStyle(e).backgroundImage), im = new Image();
            im.src = m ? m[1] : 'none:';
            try { await im.decode(); } catch (x) { out.push(pack + ' ' + e.dataset.w10i); }
            if (e.dataset.w10i === 'files') shown[pack] = im.src;
          }
        }
        if (shown.color === shown.glossy) out.push('glossy looks like color');
        P.set('icons.pack', 'line');
        for (const e of els()) if (getComputedStyle(e).backgroundImage !== 'none' || getComputedStyle(e.querySelector('svg')).opacity !== '1') out.push('line ' + e.dataset.w10i);
        P.set('icons.pack', 'from-a-newer-version');
        if (document.body.dataset.osIcons !== 'color') out.push('unknown pack does not fall back');
        return out;
      });
      ok(!bad.length, bad.join(', '));
      await ctx.close();
    }
  },
  async 'studio: pointers, fonts and scaling apply to the desktop only'() {
    const { ctx, page } = await device();
    await desktop(page);
    const read = () => page.evaluate(() => ({
      arrow: getComputedStyle(document.body).cursor, hand: getComputedStyle(document.getElementById('byog-os-start-btn')).cursor,
      font: getComputedStyle(document.getElementById('byog-os-dock')).fontFamily, root: getComputedStyle(document.documentElement).fontSize
    }));
    const before = await read();
    ok(before.arrow === 'auto' && before.root === '16px', 'default look changed: ' + JSON.stringify(before));
    await page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; P.set('pointer.pack', 'accent'); P.set('font.family', 'poppins'); P.set('a11y.uiScale', 125); });
    const now = await read();
    ok(/^url\(.*, auto$/.test(now.arrow) && now.arrow.includes('0078d7') && /^url\(.*, pointer$/.test(now.hand), 'pointer: ' + now.arrow.slice(-60) + ' / ' + now.hand.slice(-60));
    ok(/^Poppins/.test(now.font) && now.root === '20px', 'font ' + now.font + ', root ' + now.root);
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('a11y.pointerMode', 'large'));
    ok(!(await read()).arrow.includes('0078d7'), 'the accessibility pointer does not win');
    await page.goto(SITE + '/?classic', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.site');
    const c = await read().catch(() => null) || await page.evaluate(() => ({ arrow: getComputedStyle(document.body).cursor, root: getComputedStyle(document.documentElement).fontSize }));
    ok(c.root === '16px' && c.arrow === 'auto', 'classic site changed: ' + JSON.stringify(c));
    await ctx.close();
  },
  async 'studio: lock screen has its own picture, also from Files'() {
    for (const url of [SITE + '/', OFFLINE]) {
      const { ctx, page } = await device();
      await desktop(page, url);
      await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('lock.wallpaper', 'wp05'));
      const lock = async () => {
        await page.evaluate(() => sessionStorage.removeItem('byog-os-session'));
        await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('boot.quick', true));
        await page.reload({ waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#byog-os-w10-lock:not([hidden])');
        await page.waitForTimeout(300);
        return page.evaluate(async () => {
          const u = [...getComputedStyle(document.getElementById('byog-os-w10-lock')).backgroundImage.matchAll(/url\("([^"]*)"\)/g)].pop(), im = new Image();
          im.src = u ? u[1] : 'none:';
          try { await im.decode(); } catch (e) { return 'broken'; }
          return u[1].slice(0, 80) + im.naturalWidth;
        });
      };
      const a = await lock();
      ok(a !== 'broken' && (url === OFFLINE || a.includes('wp05')), 'preset: ' + a);
      await page.evaluate(() => new Promise((done) => window.__byogOSFS.ready(async () => {
        const c = document.createElement('canvas'); c.width = 37; c.height = 20; c.getContext('2d').fillRect(0, 0, 37, 20);
        const n = await window.__byogOSFS.create('/Pictures/mine.png', c.toDataURL(), 'image/png');
        window.BYOG_OS_KERNEL.prefs.set('lock.wallpaper', 'file:' + n.id);
        await window.__byogOSFS.move('/Pictures/mine.png', '/Pictures/renamed.png');
        done();
      })));
      ok((await lock()).endsWith('37'), 'a renamed picture from Files does not show');
      await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('lock.wallpaper', 'file:gone'));
      ok(await lock() !== 'broken', 'a deleted picture leaves the lock screen empty');
      await ctx.close();
    }
  },
  async 'studio: startup styles, quick start and the way back to the classic site'() {
    for (const style of ['simple', 'log']) {
      const { ctx, page, errors } = await device();
      await page.goto(SITE + '/', { waitUntil: 'domcontentloaded' });
      await page.evaluate((s) => window.BYOG_OS_KERNEL.prefs.set('boot.style', s), style);
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.waitForSelector('.byog-os-boot--' + style);
      ok(!await page.isVisible('#byog-os-boot-classic'), style + ' shows the menu');
      await page.waitForSelector('#byog-os-w10-lock:not([hidden])');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await page.click('#byog-os-boot-options');
      await page.waitForTimeout(2300);
      await page.click('#byog-os-boot-classic');
      await page.waitForFunction(() => !document.body.classList.contains('byog-os'));
      ok(!errors.length, errors.join(' | '));
      await ctx.close();
    }
    const { ctx, page } = await device();
    await page.goto(SITE + '/', { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('boot.quick', true));
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#byog-os-w10-lock:not([hidden])', { timeout: 1500 });
    ok(!await page.$('#byog-os-boot'), 'startup screen still shows');
    await ctx.close();
  },
  async 'studio: sound sets and own sounds'() {
    for (const url of [SITE + '/', OFFLINE]) {
      const { ctx, page } = await device();
      await desktop(page, url);
      const r = await page.evaluate(async () => {
        const OS = window.BYOG_OS_KERNEL, out = {}, names = ['boot', 'welcome', 'open', 'close', 'min', 'restore', 'menu', 'select', 'alert'], ac = new OfflineAudioContext(1, 44100, 44100);
        const len = async (n) => { const b = await OS.sounds.load(n); return b ? (await ac.decodeAudioData(b)).duration : 0; };
        for (const p of ['classic', 'glass', 'tap']) { OS.prefs.set('sound.pack', p); out[p] = []; for (const n of names) out[p].push(await len(n)); }
        // one second of silence as a WAV file
        const w = new Uint8Array(44 + 8000), d = new DataView(w.buffer), t = (o, s) => [...s].forEach((c, i) => { w[o + i] = c.charCodeAt(0); });
        t(0, 'RIFF'); d.setUint32(4, 8036, true); t(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, 8000, true); d.setUint32(28, 8000, true); d.setUint16(32, 1, true); d.setUint16(34, 8, true); t(36, 'data'); d.setUint32(40, 8000, true); w.fill(128, 44);
        const n = await window.__byogOSFS.create('/Documents/ding.wav', 'data:audio/wav;base64,' + btoa(String.fromCharCode(...w)), 'audio/wav');
        OS.registry.open('settings');
        await new Promise((f) => setTimeout(f, 300));
        const sel = document.getElementById('byog-os-set-snd-open');
        sel.value = 'file:' + n.id; sel.dispatchEvent(new Event('change', { bubbles: true }));
        out.own = await len('open'); out.other = await len('close');
        await window.__byogOSFS.remove('/Documents/ding.wav');
        out.gone = await len('open');
        return out;
      });
      for (const p of ['classic', 'glass', 'tap']) ok(r[p].every((x) => x > 0), p + ' misses a sound: ' + r[p]);
      ok(String(r.glass) !== String(r.classic) && String(r.tap) !== String(r.glass), 'sound sets are the same');
      ok(Math.abs(r.own - 1) < 0.01 && r.other === r.tap[3], 'own sound: ' + JSON.stringify(r));
      ok(r.gone === r.tap[2], 'a deleted sound does not fall back: ' + r.gone);
      await ctx.close();
    }
  },
  async 'studio: looks sync to another device, Dock and quick start do not'() {
    const api = makeApi(), a = await device(DESKTOP, api), b = await device(DESKTOP, api);
    for (const [d, p] of [[a, '/signup'], [b, '/login']]) {
      await d.page.goto(SITE + '/?classic', { waitUntil: 'domcontentloaded' });
      await d.page.evaluate(async ([api, p]) => { await fetch(api + p, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'looksync', password: 'a long password' }) }); }, [API, p]);
      await desktop(d.page);
      await d.page.waitForFunction(() => window.__byogOSSync && /Last synced/.test(window.__byogOSSync.status()));
    }
    await a.page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; P.set('icons.pack', 'glossy'); P.set('font.family', 'serif'); P.set('lock.wallpaper', 'wp03'); P.set('sound.pack', 'tap'); P.set('sound.custom', { open: 'file:x' }); P.set('dock.style', 'floating'); P.set('boot.quick', true); });
    await a.page.evaluate(() => window.__byogOSSync.now());
    await b.page.evaluate(() => window.__byogOSSync.now());
    await b.page.waitForFunction(() => document.body.dataset.osIcons === 'glossy', null, { timeout: 15000 });
    const got = await b.page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; return [P.get('font.family'), P.get('lock.wallpaper'), P.get('sound.pack'), P.get('sound.custom').open, P.get('dock.style'), P.get('boot.quick')].join(); });
    ok(got === 'serif,wp03,tap,file:x,taskbar,false', got);
    await a.ctx.close(); await b.ctx.close();
  },
  async 'dock: every style and side keeps windows, tray and panels clear'() {
    const { ctx, page } = await device({ viewport: { width: 1280, height: 720 } });
    await desktop(page);
    await page.evaluate(() => { window.BYOG_OS_KERNEL.prefs.set('a11y.animationIntensity', 'none'); window.BYOG_OS_KERNEL.registry.open('files'); });
    const bad = [];
    for (const style of ['taskbar', 'floating', 'compact']) for (const pos of ['bottom', 'top', 'left', 'right']) for (const size of ['small', 'large']) {
      const res = await page.evaluate(async ([style, pos, size]) => {
        const OS = window.BYOG_OS_KERNEL, out = [], $ = (i) => document.getElementById(i), wait = (t) => new Promise((f) => setTimeout(f, t));
        const box = (e) => e.getBoundingClientRect();
        const hit = (a, b) => a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
        const inside = (r) => r.left >= -1 && r.top >= -1 && r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1 && r.width > 4 && r.height > 4;
        OS.prefs.set('dock.style', style); OS.prefs.set('dock.position', pos); OS.prefs.set('dock.size', size);
        await wait(30);
        const dock = $('byog-os-dock'), d = box(dock), win = document.querySelector('.byog-os-win:not([hidden])');
        if (!inside(d)) out.push('dock off screen');
        const kids = ['byog-os-start-btn', 'byog-os-w10-search', 'byog-os-account-chip', 'byog-os-quick-btn', 'byog-os-clock-btn', 'byog-os-bell'].map($);
        kids.forEach((k, i) => {
          if (!inside(box(k)) || box(k).left < d.left - 1 || box(k).right > d.right + 1 || box(k).bottom > d.bottom + 1) out.push(k.id + ' cut off');
          kids.slice(i + 1).forEach((o) => { if (hit(box(k), box(o))) out.push(k.id + ' over ' + o.id); });
          if (hit(box(k), box(document.querySelector('.byog-os-dock-apps')))) out.push(k.id + ' over programs');
        });
        for (const zone of ['left', 'right', 'max']) {
          OS.wm.snap(win.dataset.winId, zone); await wait(5);
          if (hit(box(win), d) || !inside(box(win))) out.push('window ' + zone + ' under dock');
        }
        const icon = document.querySelector('.byog-os-icon[data-app]');
        if (hit(box(icon), d)) out.push('desktop icon under dock');
        for (const [b, p] of [['byog-os-start-btn', 'byog-os-start'], ['byog-os-quick-btn', 'byog-os-quick'], ['byog-os-clock-btn', 'byog-os-calendar'], ['byog-os-bell', 'byog-os-notes']]) {
          if (!$(p)) { out.push('no ' + p); continue; }
          if ($(p).hidden) $(b).click();
          await wait(40);
          if (!inside(box($(p)))) out.push(p + ' off screen'); else if (hit(box($(p)), d)) out.push(p + ' over dock');
          if (!$(p).hidden) $(b).click();
          await wait(10);
        }
        return out;
      }, [style, pos, size]);
      if (res.length) bad.push([style, pos, size].join(' ') + ': ' + res.join(', '));
    }
    ok(!bad.length, bad.join(' | '));
    await ctx.close();
  },
  async 'phone: the Dock stays a plain bar at the bottom'() {
    const { ctx, page } = await device({ ...devices['iPhone 13'] });
    await desktop(page, SITE + '/', {});
    const r = await page.evaluate(async () => {
      const P = window.BYOG_OS_KERNEL.prefs; P.set('dock.position', 'left'); P.set('dock.style', 'floating'); P.set('dock.size', 'large');
      await new Promise((f) => setTimeout(f, 400));
      await Promise.all(document.getElementById('byog-os-dock').getAnimations().map((a) => a.finished)); // it slides in at the start
      const d = document.getElementById('byog-os-dock').getBoundingClientRect();
      return [d.left, Math.round(d.width - innerWidth), Math.round(innerHeight - d.bottom), d.height].join();
    });
    ok(r === '0,0,0,48', 'dock at ' + r);
    await ctx.close();
  },
  async 'files: each kind of file has its own icon'() {
    const { ctx, page } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('files'));
    await page.waitForSelector('.byog-os-fitem[data-path$="Welcome.txt"] [data-w10i]');
    ok(await page.getAttribute('.byog-os-fitem[data-path$="Welcome.txt"] [data-w10i]', 'data-w10i') === 'f-text', 'a text file looks like a folder');
    await ctx.close();
  },
  async 'capture: a screenshot and a recording land in Pictures and open in Photos'() {
    const { ctx, page, errors } = await device();
    await ctx.addInitScript(() => {
      window.asked = 0;
      Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getDisplayMedia: async () => {
        window.asked++;
        if (window.refuse) throw new DOMException('no', 'NotAllowedError');
        const c = document.createElement('canvas'); c.width = 320; c.height = 200;
        const g = c.getContext('2d'); let n = 0;
        const draw = () => { g.fillStyle = n++ % 2 ? '#ff0000' : '#fe0000'; g.fillRect(0, 0, 320, 200); };
        draw(); setInterval(draw, 50);
        return (window.lastStream = c.captureStream(20));
      } } });
    });
    await desktop(page);
    const pics = () => page.evaluate(() => window.__byogOSFS.list('/Pictures').map((n) => ({ p: n.path, m: n.mime, d: n.data.length, head: n.data.slice(0, 30) })).filter((n) => !/svg$/.test(n.p)));
    await page.click('#byog-os-quick-btn');
    await page.click('#byog-os-quick [data-qa="shot"]');
    ok(await page.isHidden('#byog-os-quick'), 'the panel would be in the picture');
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.notify.list().some((n) => n.title === 'Screenshot saved'));
    const shot = (await pics())[0];
    ok(/^\/Pictures\/Screenshot \d{4}-\d\d-\d\d \d{6}\.png$/.test(shot.p) && shot.m === 'image/png', JSON.stringify(shot));
    const px = await page.evaluate(async (p) => { const i = new Image(); i.src = window.__byogOSFS.get(p).data; await i.decode(); const c = document.createElement('canvas'); c.width = i.width; c.height = i.height; const g = c.getContext('2d'); g.drawImage(i, 0, 0); return [i.width, i.height, g.getImageData(50, 50, 1, 1).data[0] > 200, window.lastStream.getTracks().every((t) => t.readyState === 'ended')].join(); }, shot.p);
    ok(px === '320,200,true,true', 'wrong picture, or the screen is still shared: ' + px);

    await page.keyboard.press('Alt+Shift+V');
    await page.waitForSelector('#byog-os-rec');
    await page.waitForTimeout(1600);
    ok(/00:0[1-3]/.test(await page.textContent('.byog-os-rec-time')), 'the clock does not run');
    await page.click('#byog-os-rec button');
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.notify.list().some((n) => n.title === 'Recording saved'));
    ok(!await page.$('#byog-os-rec') && !await page.evaluate(() => window.BYOG_OS_KERNEL.capture.recording()), 'still recording');
    const film = (await pics()).find((n) => /Recording/.test(n.p));
    ok(film && /^video\/(webm|mp4)$/.test(film.m) && film.d > 1000, JSON.stringify(film));
    await page.evaluate((p) => window.BYOG_OS_KERNEL.registry.open('photos', { path: p }), film.p);
    await page.waitForFunction(() => { const v = document.querySelector('.byog-os-photos-video'); return v && v.readyState >= 1 && v.videoWidth === 320; });
    ok(await page.isHidden('#byog-os-photos-wall'), 'a video cannot be a wallpaper');
    await page.evaluate(() => window.__byogOSFS.write('/Documents/x.txt', 'x'));
    ok(await page.evaluate(() => document.querySelectorAll('.byog-os-photos-video').length) === 1, 'the video was replaced by an unrelated change');

    await page.evaluate(() => { window.refuse = true; });
    await page.keyboard.press('Alt+Shift+S');
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.notify.list().some((n) => n.title === 'Nothing was captured'));
    ok((await pics()).length === 2 && await page.evaluate(() => window.asked) === 3, 'a refusal must save nothing');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'capture: hidden and explained where the browser cannot do it'() {
    for (const partly of [false, true]) {
      const { ctx, page, errors } = await device();
      await ctx.addInitScript((partly) => {
        Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: partly ? { getDisplayMedia() {} } : undefined });
        delete window.MediaRecorder;
      }, partly);
      await desktop(page);
      await page.click('#byog-os-quick-btn');
      ok(!!await page.$('#byog-os-quick [data-qa="shot"]') === partly && !await page.$('#byog-os-quick [data-qa="record"]'), 'wrong tiles');
      await page.keyboard.press('Alt+Shift+V');
      await page.waitForFunction(() => window.BYOG_OS_KERNEL.notify.list().some((n) => /isn.t available/.test(n.title)));
      ok(!errors.length, errors.join('; '));
      await ctx.close();
    }
  },
  async 'calendar: make, change and delete events, and they stay'() {
    const { ctx, page, errors } = await device({ ...DESKTOP, timezoneId: 'America/New_York' });
    await desktop(page);
    await page.click('#byog-os-clock-btn');
    const before = await page.evaluate(() => document.querySelector('#byog-os-calendar [aria-pressed="true"]').dataset.date);
    await page.focus('#byog-os-calendar [aria-pressed="true"]');
    await page.keyboard.press('ArrowDown');
    const after = await page.evaluate(() => [document.activeElement.dataset.date, document.querySelector('#byog-os-calendar [aria-pressed="true"]').dataset.date]);
    ok(after[0] === after[1] && (new Date(after[0]) - new Date(before)) / 864e5 === 7, 'arrow keys: ' + before + ' to ' + after);
    await page.click('#byog-os-calendar >> text=New event');
    ok(await page.isHidden('#byog-os-calendar'), 'the flyout covers the app');
    const F = (n) => '#byog-os-calform-' + n;
    ok(await page.inputValue(F('start')) === after[0], 'the form starts on another day');
    await page.fill(F('title'), 'Lunch; with, Zoë \\ 🎉 ' + 'long '.repeat(20));
    await page.fill(F('start'), '2027-03-10'); await page.fill(F('starttime'), '12:00');
    ok(await page.inputValue(F('end')) === '2027-03-10', 'the end did not follow the start');
    await page.fill(F('endtime'), '11:00');
    await page.click('.byog-os-calform [type="submit"]');
    ok(/before the start/.test(await page.textContent('.byog-os-calform-err')), 'a backwards event was accepted');
    await page.fill(F('endtime'), '13:00');
    await page.selectOption(F('repeat'), 'weekly');
    await page.fill(F('notes'), 'Line one\nLine two');
    await page.click('.byog-os-calform [type="submit"]');
    await page.waitForSelector('.byog-os-calform', { state: 'detached' });
    const list = () => page.evaluate(() => window.BYOG_OS_KERNEL.calendar.events(new Date(2027, 2, 1), new Date(2027, 3, 1)).map((e) => e.start.getDate() + ' ' + e.start.getHours()).join());
    ok(await list() === '10 12,17 12,24 12,31 12', 'noon must stay noon when the clocks change: ' + await list());
    // Something another program wrote into the same file must survive.
    await page.evaluate(() => { const FS = window.__byogOSFS, p = '/Documents/Calendars/My calendar.ics'; return FS.write(p, FS.get(p).data.replace('END:VCALENDAR', 'BEGIN:VEVENT\r\nUID:other\r\nDTSTART:20270305T170000Z\r\nX-KEEP:me\r\nSUMMARY:Other\r\nEND:VEVENT\r\nEND:VCALENDAR')); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('calendar', { date: '2027-03-17' }));
    await page.click('.byog-os-calapp .byog-os-cal-item');
    ok(await page.inputValue(F('title')) === 'Lunch; with, Zoë \\ 🎉 ' + 'long '.repeat(20).trim() && await page.inputValue(F('notes')) === 'Line one\nLine two' && await page.inputValue(F('repeat')) === 'weekly', 'the text changed: ' + await page.inputValue(F('title')));
    await page.click('.byog-os-calform >> text=Delete');
    await page.click('.byog-os-dlg [data-choice="one"]');
    await page.waitForSelector('.byog-os-calform', { state: 'detached' });
    ok(await list() === '5 12,10 12,24 12,31 12', 'one date: ' + await list());
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('calendar', { date: '2027-03-24' }));
    await page.click('.byog-os-calapp .byog-os-cal-item');
    await page.fill(F('starttime'), '15:00');
    await page.click('.byog-os-calform [type="submit"]');
    await page.waitForSelector('.byog-os-calform', { state: 'detached' });
    ok(await list() === '5 12,10 15,24 15,31 15', 'the skipped date came back: ' + await list());
    const data = await page.evaluate(() => window.__byogOSFS.get('/Documents/Calendars/My calendar.ics').data);
    ok(/X-KEEP:me/.test(data) && data.split('\r\n').every((l) => Buffer.byteLength(l) <= 75), 'file: ' + data);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('calendar', { date: '2027-03-24' }));
    await page.click('.byog-os-calapp .byog-os-cal-item');
    await page.click('.byog-os-calform >> text=Delete');
    await page.click('.byog-os-dlg [data-choice="all"]');
    await page.waitForSelector('.byog-os-calform', { state: 'detached' });
    ok(await list() === '5 12', 'all: ' + await list());
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'calendar: imports other calendars, read-only'() {
    const { ctx, page, errors } = await device({ ...DESKTOP, timezoneId: 'Europe/Berlin' });
    await desktop(page);
    const ics = ['BEGIN:VCALENDAR', 'X-WR-CALNAME:Work/Team', 'BEGIN:VTIMEZONE', 'TZID:Pacific Standard Time', 'BEGIN:STANDARD', 'DTSTART:16010101T020000', 'RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11', 'END:STANDARD', 'END:VTIMEZONE',
      'BEGIN:VEVENT', 'UID:s', 'DTSTART;TZID=Pacific Standard Time:20270104T080000', 'DTEND;TZID=Pacific Standard Time:20270104T090000', 'RRULE:FREQ=DAILY;COUNT=5', 'EXDATE;TZID=Pacific Standard Time:20270105T080000', 'SUMMARY:Stand', ' up\\, daily', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:s', 'RECURRENCE-ID;TZID=Pacific Standard Time:20270106T080000', 'DTSTART;TZID=Pacific Standard Time:20270106T100000', 'DURATION:PT15M', 'SUMMARY:Moved', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:s', 'RECURRENCE-ID;TZID=Pacific Standard Time:20270107T080000', 'DTSTART;TZID=Pacific Standard Time:20270107T080000', 'STATUS:CANCELLED', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:h', 'DTSTART;VALUE=DATE:20270110', 'DTEND;VALUE=DATE:20270112', 'SUMMARY:<img src=x onerror=window.hacked=1>', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const file = (t) => ({ name: 'team.ics', mimeType: 'text/calendar', buffer: Buffer.from(t) });
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('calendar', { date: '2027-01-10' }));
    await page.setInputFiles('#byog-os-calapp-file', file(ics));
    await page.waitForFunction(() => window.__byogOSFS.exists('/Documents/Calendars/Work Team.ics'));
    const list = () => page.evaluate(() => window.BYOG_OS_KERNEL.calendar.events(new Date(2027, 0, 1), new Date(2027, 1, 1)).filter((e) => !e.allDay).map((e) => e.title + ' ' + e.start.getDate() + '/' + e.start.getHours()).join('; '));
    ok(await list() === 'Standup, daily 4/17; Moved 6/19; Standup, daily 8/17', await list());
    const days = await page.evaluate(() => [...document.querySelectorAll('.byog-os-calapp .byog-os-cal-day')].filter((c) => /<img/.test(c.textContent)).map((c) => c.dataset.date).join());
    ok(days === '2027-01-10,2027-01-11', 'all-day event on ' + days);
    await page.click('.byog-os-calapp .byog-os-cal-item');
    ok(!await page.$('.byog-os-calform') && /read-only/.test(await page.textContent('.byog-os-dlg')) && !await page.evaluate(() => window.hacked), 'an imported event can be edited, or ran code');
    await page.click('.byog-os-dlg [data-choice="ok"]');
    await page.setInputFiles('#byog-os-calapp-file', file(ics.replace('SUMMARY:Stand', 'SUMMARY:Sit')));
    await page.click('.byog-os-dlg [data-choice="replace"]');
    await page.waitForFunction(() => /Situp/.test(window.BYOG_OS_KERNEL.calendar.events(new Date(2027, 0, 1), new Date(2027, 1, 1)).map((e) => e.title).join()));
    ok(await page.evaluate(() => window.__byogOSFS.list('/Documents/Calendars').length) === 1, 'replace made a second calendar');
    await page.setInputFiles('#byog-os-calapp-file', file('hello'));
    ok(/calendar file/.test(await page.textContent('.byog-os-dlg')), 'no message for a wrong file');
    await page.click('.byog-os-dlg [data-choice="ok"]');
    await page.uncheck('.byog-os-calapp-cal:nth-child(2) input');
    ok(await list() === '', 'switched off, but still shown');
    // From a link: works where the site allows it, and explains itself where it does not.
    await page.route('https://feeds.example/**', (r) => r.request().url().includes('open') ? r.fulfill({ headers: { 'Access-Control-Allow-Origin': '*' }, body: ics.replace('Work/Team', 'Feed') }) : r.abort());
    for (const [u, want] of [['webcal://feeds.example/open.ics', ''], ['https://feeds.example/blocked.ics', 'Download the .ics file'], ['nonsense', 'full link']]) {
      await page.click('.byog-os-calapp-side >> text=From a link');
      await page.fill('.byog-os-dlg input', u); await page.click('.byog-os-dlg [data-choice="ok"]');
      if (!want) await page.waitForFunction(() => window.__byogOSFS.exists('/Documents/Calendars/Feed.ics'));
      else { await page.waitForFunction((w) => { const d = document.querySelector('.byog-os-dlg'); return d && d.textContent.includes(w); }, want); await page.click('.byog-os-dlg [data-choice="ok"]'); }
    }
    ok(!await page.evaluate(() => JSON.stringify(localStorage).includes('feeds.example')), 'the link was kept');
    // Opening one from Files offers the same import.
    await page.evaluate((t) => window.__byogOSFS.write('/Documents/other.ics', t).then(() => window.__byogOSFS.openNode('/Documents/other.ics')), ics.replace('Work/Team', 'Other'));
    await page.waitForFunction(() => window.__byogOSFS.exists('/Documents/Calendars/Other.ics'));
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'calendar: a reminder shows once, and the widget keeps up'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.desktop.addWidget('calendar'));
    const add = (title, mins, remind) => page.evaluate(([title, mins, remind]) => { const s = new Date(Date.now() + mins * 6e4); return window.BYOG_OS_KERNEL.calendar.save({ title, start: s, end: new Date(+s + 36e5), repeat: '', remind, place: '', notes: '' }); }, [title, mins, remind]);
    await add('Soon', 5, 10); await add('Later', 300, 10); await add('Quiet', 5, null); await add('Over', -120, 0);
    const second = await ctx.newPage(); await desktop(second);
    await second.evaluate(() => window.BYOG_OS_KERNEL.calendar.remind());
    await page.evaluate(() => window.BYOG_OS_KERNEL.calendar.remind());
    const got = await page.evaluate(() => window.BYOG_OS_KERNEL.notify.list({ appId: 'calendar' }).map((n) => n.title + ' ' + n.priority).join());
    ok(got === 'Soon high', 'reminders: ' + got);
    if (new Date(Date.now() + 3e5).getDate() === new Date().getDate()) ok(/Soon/.test(await page.textContent('.byog-os-widget-card--calendar')), 'the widget is out of date');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'calendar: follows the account to another device'() {
    const api = makeApi(), A = await device(DESKTOP, api), B = await device(DESKTOP, api);
    for (const [d, p] of [[A, '/signup'], [B, '/login']]) {
      await d.page.goto(SITE + '/?classic', { waitUntil: 'domcontentloaded' });
      await d.page.evaluate(async ([api, p]) => { await fetch(api + p, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'caltest', password: 'a long password' }) }); }, [API, p]);
      await desktop(d.page);
      await d.page.waitForFunction(() => window.__byogOSSync && /Last synced/.test(window.__byogOSSync.status()));
    }
    const now = (d) => d.page.evaluate(() => window.__byogOSSync.now());
    const names = (d) => d.page.evaluate(() => window.BYOG_OS_KERNEL.calendar.events(new Date(2027, 0, 1), new Date(2027, 1, 1)).map((e) => e.title).join());
    const add = (d, title) => d.page.evaluate((title) => window.BYOG_OS_KERNEL.calendar.save({ title, start: new Date(2027, 0, 5, 9), end: new Date(2027, 0, 5, 10), repeat: '', remind: null, place: '', notes: '' }), title);
    await add(A, 'From A'); await now(A); await now(B);
    await B.page.waitForFunction(() => window.BYOG_OS_KERNEL.calendar.events(new Date(2027, 0, 1), new Date(2027, 1, 1)).length === 1, null, { timeout: 15000 });
    await add(B, 'From B'); await now(B); await now(A);
    await A.page.waitForFunction(() => window.BYOG_OS_KERNEL.calendar.events(new Date(2027, 0, 1), new Date(2027, 1, 1)).length === 2, null, { timeout: 15000 });
    ok(await names(A) === 'From A,From B' && await names(B) === 'From A,From B', await names(A) + ' / ' + await names(B));
    ok(!A.errors.length && !B.errors.length, A.errors.concat(B.errors).join('; '));
    await A.ctx.close(); await B.ctx.close();
  },
  async 'phone: the calendar fits, and the desktop has it offline'() {
    const { ctx, page, errors } = await device(devices['iPhone 13']);
    await desktop(page, OFFLINE);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('calendar'));
    await page.waitForSelector('.byog-os-calapp.is-phone');
    const fits = (s) => page.evaluate((s) => { const e = document.querySelector(s), r = e.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= innerWidth + 1 && e.scrollWidth <= e.clientWidth + 1; }, s);
    ok(await fits('.byog-os-calapp') && await fits('.byog-os-calapp .is-big'), 'the month does not fit');
    await page.tap('#byog-os-calapp-new');
    ok(await fits('.byog-os-calform'), 'the form does not fit');
    const save = await page.evaluate(() => { const r = document.querySelector('.byog-os-calform [type="submit"]').getBoundingClientRect(); return r.bottom <= document.getElementById('byog-os-dock').getBoundingClientRect().top; });
    ok(save, 'Save is out of view');
    await page.fill('#byog-os-calform-title', 'Offline');
    await page.tap('.byog-os-calform [type="submit"]');
    await page.waitForFunction(() => /Offline/.test(document.querySelector('.byog-os-calapp-day').textContent));
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'looks: save, switch in one click, change, go back, rename and delete'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Themes and profiles'));
    const saveAs = async (n) => { await page.click('#byog-os-looks-save'); await page.fill('.byog-os-dlg input', n); await page.click('.byog-os-dlg [data-choice="ok"]'); };
    const look = () => page.evaluate(() => { const O = window.BYOG_OS_KERNEL, P = O.prefs; return [O.themes.mode(), O.themes.current().id, P.get('desktop.wallpaperMode'), P.get('desktop.wallpaperPreset'), P.get('icons.pack'), P.get('dock.style')].join(); });
    const card = (n) => page.locator('.byog-os-look').filter({ has: page.locator('strong', { hasText: new RegExp('^' + n.replace(/[()]/g, '\\$&') + '$') }) });
    await saveAs('Day');
    const day = await look();
    await page.evaluate(() => { const O = window.BYOG_OS_KERNEL, P = O.prefs; O.themes.setMode('light'); O.themes.setAccent('#c2410c'); P.set('desktop.wallpaperMode', 'solid'); P.set('icons.pack', 'line'); P.set('dock.style', 'floating'); });
    ok(/changed since/.test(await card('Day').textContent()), 'a change is not shown');
    await saveAs('day');
    ok(await card('day (2)').count() === 1, 'two profiles share a name');
    const two = await look();
    await page.click('#byog-os-quick-btn');
    await page.click('.byog-os-quick-look >> nth=0');
    ok(await look() === day && await page.getAttribute('.byog-os-quick-look >> nth=0', 'aria-pressed') === 'true', 'quick settings: ' + await look());
    await page.evaluate(() => window.BYOG_OS_KERNEL.quick.hide());
    await page.click('#byog-os-looks-back');
    ok(await look() === two, 'go back: ' + await look());
    await page.keyboard.press('Alt+Shift+Y');
    ok(await look() === day, 'shortcut: ' + await look());
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('font.family', 'serif'));
    await card('Day').locator('[data-do="update"]').click();
    await card('Day').locator('[data-do="rename"]').click();
    await page.fill('.byog-os-dlg input', '<b>Sunday</b>'); await page.click('.byog-os-dlg [data-choice="ok"]');
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    const kept = await page.evaluate(() => { const L = window.BYOG_OS_KERNEL.looks, p = L.profiles()[0]; return [p.name, p.look.font, L.state().id === p.id, L.state().changed].join(); });
    ok(kept === '<b>Sunday</b>,serif,true,false', kept);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Themes and profiles'));
    await card('<b>Sunday</b>').locator('[data-do="delete"]').click(); await page.click('.byog-os-dlg [data-choice="delete"]');
    ok(await page.locator('.byog-os-look').count() === 1 && await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.get('font.family')) === 'serif', 'delete changed the desktop');
    const full = await page.evaluate(() => { const L = window.BYOG_OS_KERNEL.looks; try { for (let i = 0; i < 30; i++) L.save('x'); } catch (e) { return L.profiles().length + e.message; } });
    ok(/^20You can keep/.test(full), full);
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'looks: one program can have its own theme and accent'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => { const R = window.BYOG_OS_KERNEL.registry; R.open('calculator'); R.open('settings', 'App appearance'); });
    await page.selectOption('#byog-os-app-pick', 'calculator'); await page.selectOption('#byog-os-app-mode', 'light');
    await page.check('#byog-os-app-own'); await page.fill('#byog-os-app-color', '#c2410c');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('editor'));
    const seen = () => page.evaluate(() => ['calculator', 'settings', 'editor'].map((id) => { const w = document.querySelector('.byog-os-win[data-app-id="' + id + '"]'), c = getComputedStyle(w); return (getComputedStyle(w.querySelector('.byog-os-titlebar')).backgroundColor.match(/\d+/g)[0] > 128 ? 'light ' : 'dark ') + c.getPropertyValue('--os-accent').trim(); }).join());
    ok(await seen() === 'light #c2410c,dark #0078d7,dark #0078d7', await seen());
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    await page.evaluate(() => { const R = window.BYOG_OS_KERNEL.registry; R.open('calculator'); R.open('editor'); R.open('settings', 'App appearance'); });
    ok(await seen() === 'light #c2410c,dark #0078d7,dark #0078d7', 'after a reload: ' + await seen());
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('a11y.highContrast', true));
    ok(/^dark #ffeb3b/i.test(await seen()), 'high contrast must win: ' + await seen());
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('a11y.highContrast', false));
    await page.click('#byog-os-app-reset');
    ok(await seen() === 'dark #0078d7,dark #0078d7,dark #0078d7', 'reset: ' + await seen());
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'looks: a theme file carries its own pictures to another browser, also offline'() {
    const a = await device(), b = await device();
    await desktop(a.page); await desktop(b.page, OFFLINE);
    const text = await a.page.evaluate(async () => {
      const O = window.BYOG_OS_KERNEL, F = window.__byogOSFS, P = O.prefs;
      await new Promise((r) => F.ready(r));
      const pic = (w) => { const c = document.createElement('canvas'); c.width = w; c.height = 20; c.getContext('2d').fillRect(0, 0, w, 20); return c.toDataURL(); };
      const n = await F.create('/Pictures/mine.png', pic(37), 'image/png');
      P.set('lock.wallpaper', 'file:' + n.id);
      const s = F.get('/Pictures/Sunset.svg'); // not stored as base64
      window.__byogOSDesk.setWallImage(s.data); P.set('wallPath', s.path); P.set('wall', 'photo');
      O.themes.setMode('light'); O.themes.setPreset('violet'); O.themes.setApp('editor', { mode: 'dark' }); P.set('dock.position', 'left');
      return O.looks.exportPack(O.looks.save('My theme').id);
    });
    ok(!/file:/.test(text) && /"wall": \{\s*"name": "Sunset.svg"/.test(text), 'file: ' + text.slice(0, 900));
    await b.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Themes and profiles'));
    await b.page.setInputFiles('#byog-os-looks-file', { name: 'x.theme.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    ok(/colors, wallpaper, lock screen/.test(await b.page.textContent('.byog-os-dlg')), 'what it holds: ' + await b.page.textContent('.byog-os-dlg'));
    const count = () => b.page.evaluate(() => window.__byogOSFS.list('/Pictures').length + ',' + window.BYOG_OS_KERNEL.looks.profiles().length);
    const before = await count();
    await b.page.click('.byog-os-dlg [data-choice="cancel"]');
    ok(await count() === before, 'cancel still added something');
    // The same file, opened from Files this time.
    await b.page.evaluate(async (t) => { const F = window.__byogOSFS; await F.write('/Documents/x.theme.json', t); F.openNode('/Documents/x.theme.json'); }, text);
    await b.page.click('.byog-os-dlg [data-choice="use"]');
    await b.page.waitForFunction(() => window.BYOG_OS_KERNEL.prefs.get('dock.position') === 'left');
    const got = await b.page.evaluate(async () => {
      const O = window.BYOG_OS_KERNEL, P = O.prefs, F = window.__byogOSFS, lock = F.getById(P.get('lock.wallpaper').slice(5)), i = new Image();
      i.src = lock.data; await i.decode();
      return [O.themes.mode(), O.themes.current().id, P.get('wall'), /^\/Pictures\/Sunset/.test(P.get('wallPath')), i.naturalWidth, P.get('theme.apps').editor.mode, O.looks.state().changed].join();
    });
    ok(got === 'light,violet,photo,true,37,dark,false', got);
    ok(/^url\("data:image\/svg/.test(await deskImage(b.page)), 'the wallpaper does not show');
    // A deleted picture: everything else still applies, and the visitor is told.
    const gone = await b.page.evaluate(async () => {
      const O = window.BYOG_OS_KERNEL, F = window.__byogOSFS, id = O.looks.profiles()[0].id;
      O.looks.undo(); await F.remove(F.getById(O.looks.profiles()[0].look.wall.file.slice(5)).path);
      O.looks.use(id);
      return [O.themes.current().id, O.prefs.get('wall'), O.notify.list({ appId: 'settings' }).some((n) => /picture/.test(n.body))].join();
    });
    ok(gone === 'violet,glow,true', 'missing picture: ' + gone);
    ok(!a.errors.length && !b.errors.length, a.errors.concat(b.errors).join('; '));
    await a.ctx.close(); await b.ctx.close();
  },
  async 'looks: a hostile theme file can only set known, safe values'() {
    const { ctx, page, errors } = await device();
    const asked = []; page.on('request', (r) => { if (/evil/.test(r.url())) asked.push(r.url()); });
    await desktop(page);
    const out = await page.evaluate(async () => {
      const O = window.BYOG_OS_KERNEL, L = O.looks, before = JSON.stringify(O.prefs.exportSynced()), res = [];
      const pack = (look, more) => JSON.stringify({ app: 'uiohjo-os-theme', version: 1, name: '<img src=x onerror=hacked=1>\u202e' + 'n'.repeat(90), look, ...more });
      for (const css of ['url(https://evil.example/a)', 'linear-gradient(red, blue), url(https://evil.example/b)', 'linear-gradient(red,blue);color:red', 'linear-gradient(image-set("//evil.example/c" 1x), red)', 'linear-gradient(red, URL(evil))'])
        try { res.push(JSON.stringify(L.readPack(pack({ wall: { type: 'gradient', css } })))); } catch (e) { /* refused */ }
      const p = L.readPack(pack({
        mode: 'x', accent: 'red;}', window: '#fff"', apps: JSON.parse('{"__proto__":{"mode":"dark"},"a b":{"mode":"dark"},"files":{"mode":"dark","accent":"url(//evil)","x":1}}'),
        icons: 'x"] {', dockSeeThrough: 900, lock: 'file:abc', wall: { type: 'photo', file: 'file:abc' }, 'keys.bindings': {}, constructor: 1, font: 'serif', dockStyle: null,
      }, { pictures: { wall: { name: '../../.x', data: 'data:image/png;base64,AA=="), url("https://evil.example/d' }, lock: { name: '../../a/b.html', data: 'data:text/html;base64,PGI+' }, other: { data: 'data:image/png;base64,AAAA' } } }));
      const bad = ['nope', '{}', 'null', '[]', '{"app":"uiohjo-os-desktop"}', pack({}), pack({ font: 'serif' }).replace('"version":1', '"version":2')].filter((t) => { try { L.readPack(t); return true; } catch (e) { return false; } });
      // The same rules hold for profiles that arrive with the account.
      O.prefs.set('theme.profiles', [null, 5, { id: '../x', look: {} }, { id: 'ok', name: 7, look: { wall: { type: 'gradient', css: 'url(https://evil.example/e)' }, accent: '#123456' } }, { id: 'ok', look: null }]);
      L.use('ok');
      const list = L.profiles(); O.prefs.set('theme.profiles', []);
      return { res, p, bad, list, name: p.name.length, untouched: JSON.stringify({ ...O.prefs.exportSynced(), 'theme.accent': undefined, 'theme.profiles': undefined }) === JSON.stringify({ ...JSON.parse(before), 'theme.accent': undefined, 'theme.profiles': undefined }) };
    });
    assert.deepEqual(out.res, []); assert.deepEqual(out.bad, []);
    assert.deepEqual(out.p.look, { apps: { files: { mode: 'dark' } }, font: 'serif' });
    assert.deepEqual(out.p.pictures, {});
    assert.deepEqual(out.list, [{ id: 'ok', name: '7', look: { accent: '#123456' } }]);
    ok(out.name === 40 && out.untouched && !asked.length && !errors.length, JSON.stringify([out.name, out.untouched, asked, errors]));
    await ctx.close();
  },
  async 'looks: profiles follow the account, the Dock part only where a profile is switched on'() {
    const api = makeApi(), A = await device(DESKTOP, api), B = await device(DESKTOP, api);
    for (const [d, p] of [[A, '/signup'], [B, '/login']]) {
      await d.page.goto(SITE + '/?classic', { waitUntil: 'domcontentloaded' });
      await d.page.evaluate(async ([api, p]) => { await fetch(api + p, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'lookstest', password: 'a long password' }) }); }, [API, p]);
      await desktop(d.page);
      await d.page.waitForFunction(() => window.__byogOSSync && /Last synced/.test(window.__byogOSSync.status()));
    }
    await A.page.evaluate(async () => {
      const O = window.BYOG_OS_KERNEL; O.themes.setPreset('mint'); O.prefs.set('dock.style', 'floating'); O.themes.setApp('files', { mode: 'light' }); O.looks.save('Green');
      await window.__byogOSSync.now();
    });
    await B.page.evaluate(() => window.__byogOSSync.now());
    await B.page.waitForFunction(() => window.BYOG_OS_KERNEL.looks.profiles().length === 1, null, { timeout: 15000 });
    const on = () => B.page.evaluate(() => { const O = window.BYOG_OS_KERNEL, s = O.looks.state(); return [O.themes.current().id, O.prefs.get('dock.style'), O.prefs.get('theme.apps').files.mode, s.id === O.looks.profiles()[0].id, s.changed].join(); });
    ok(await on() === 'mint,taskbar,light,true,false', 'after sync: ' + await on());
    await B.page.evaluate(() => window.BYOG_OS_KERNEL.looks.use(window.BYOG_OS_KERNEL.looks.profiles()[0].id));
    ok(await on() === 'mint,floating,light,true,false', 'switched on: ' + await on());
    await A.ctx.close(); await B.ctx.close();
  },
  async 'phone: profiles fit in Settings and quick settings'() {
    const { ctx, page, errors } = await device(devices['iPhone 13']);
    await desktop(page);
    await page.evaluate(() => { for (let i = 0; i < 20; i++) window.BYOG_OS_KERNEL.looks.save('A profile with quite a long name ' + i); window.BYOG_OS_KERNEL.registry.open('settings', 'Themes and profiles'); });
    const wide = await page.evaluate(() => [...document.querySelectorAll('.byog-os-look, .byog-os-looks ~ .byog-os-set-row button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.left < 0 || r.right > innerWidth); }).length);
    ok(!wide, wide + ' parts are cut off');
    await page.tap('#byog-os-quick-btn');
    await page.evaluate(() => Promise.all(document.getElementById('byog-os-quick').getAnimations().map((a) => a.finished)));
    const r = await page.evaluate(() => { const b = document.getElementById('byog-os-quick').getBoundingClientRect(); return b.top >= 0 && b.left >= 0 && b.right <= innerWidth && b.bottom <= document.getElementById('byog-os-dock').getBoundingClientRect().top + 1; });
    ok(r, 'quick settings do not fit');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'theme: every window and panel is readable in every theme'() {
    const { ctx, page } = await device();
    await desktop(page);
    const bad = await page.evaluate(async () => {
      const OS = window.BYOG_OS_KERNEL, out = new Set(), wait = (t) => new Promise((r) => setTimeout(r, t));
      OS.prefs.set('a11y.reducedMotion', true);
      OS.notify.push({ appId: 'files', title: 'T', body: 'B' });
      const rgba = (c) => { const m = (c.match(/[\d.]+/g) || [0, 0, 0, 0]).map(Number); if (/^color\(srgb/.test(c)) for (let i = 0; i < 3; i++) m[i] *= 255; return m.length < 4 ? [...m, 1] : m; };
      const over = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
      const lum = (c) => { const [r, g, b] = c.map((v) => (v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      function audit(root, tag) {
        const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        while (w.nextNode()) {
          const e = w.currentNode.parentElement;
          if (!w.currentNode.data.trim() || !e.getClientRects().length || e.closest('.byog-sr-only, [disabled], option, svg, #byog-os-start .byog-w10-lock, .byog-os-swatch--lg::before')) continue;
          const chain = []; let skip = false;
          for (let p = e; p; p = p.parentElement) {
            const s = getComputedStyle(p);
            if (s.visibility === 'hidden' || +s.opacity === 0) skip = true;
            const bg = rgba(s.backgroundColor); chain.push(bg);
            if (bg[3] === 1) break;
            if (/gradient|url/.test(s.backgroundImage)) // a picture: no single color to measure
              { skip = true; break; }
          }
          if (skip) continue;
          let bg = [40, 60, 40, 1];
          chain.reverse().forEach((c) => { bg = over(c, bg); });
          const fg = over(rgba(getComputedStyle(e).color), bg), a = lum(fg), b = lum(bg), r = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
          if (r < 4.4) out.add(tag + ' ' + (e.className || e.tagName) + ' "' + w.currentNode.data.trim().slice(0, 18) + '" ' + r.toFixed(1) + ' ' + getComputedStyle(e).color + ' on ' + bg.map(Math.round).slice(0, 3));
        }
      }
      const apps = OS.registry.list().map((d) => d.id).filter((id) => id !== 'portal' && id !== 'music');
      const day = (h) => { const d = new Date(); d.setHours(h, 0, 0, 0); return d; };
      for (const t of ['One', 'Two', 'Three', 'Four']) await OS.calendar.save({ title: t, start: day(9), end: day(10), repeat: 'daily', remind: null, place: 'Here', notes: '' });
      apps.forEach((id) => OS.registry.open(id));
      await wait(700);
      document.getElementById('byog-os-calapp-new').click();
      OS.looks.save('One'); OS.looks.save('Two');
      // `single`: every program has the opposite theme and its own accent (G9).
      for (const accent of ['', '#ffe100', '#1a0a4a']) for (const mode of ['dark', 'light']) for (const single of [false, true]) {
        OS.prefs.set('theme.apps', single ? Object.fromEntries(apps.map((id) => [id, { mode: mode === 'dark' ? 'light' : 'dark', accent: accent === '#ffe100' ? '#1a0a4a' : '#ffe100' }])) : {});
        OS.themes.setMode(mode); OS.prefs.set('theme.accent', accent); OS.prefs.set('theme.window', accent ? 'accent' : '');
        await wait(60);
        const tag = mode + ' ' + (accent || 'blue') + (single ? ' single' : '');
        document.querySelectorAll('.byog-os-win:not([hidden])').forEach((w) => audit(w, tag));
        const set = document.querySelector('.byog-os-settings');
        set.classList.remove('is-home'); set.querySelectorAll('.byog-os-set-sec').forEach((s) => s.classList.add('is-cat'));
        audit(set, tag);
        OS.notify.show(); audit(document.getElementById('byog-os-notes'), tag); OS.notify.hide();
        OS.quick.show(); await wait(30); audit(document.getElementById('byog-os-quick'), tag); OS.quick.hide();
        document.getElementById('byog-os-clock-btn').click(); document.querySelectorAll('.byog-os-flyout:not([hidden])').forEach((f) => audit(f, tag)); document.getElementById('byog-os-clock-btn').click();
        document.getElementById('byog-os-start-btn').click(); await wait(60); audit(document.getElementById('byog-os-start'), tag); document.getElementById('byog-os-start-btn').click();
        OS.search.open(); await wait(60);
        document.querySelectorAll('.byog-os-search-modal').forEach((m) => audit(m, tag));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        audit(document.getElementById('byog-os-dock'), tag);
      }
      return [...out];
    });
    ok(!bad.length, bad.length + ' hard to read: ' + bad.slice(0, 60).join(' | '));
    await ctx.close();
  },
  async 'storage: the overview counts every store, and cleaning up touches only what it says'() {
    const { ctx, page, errors } = await device();
    const game = { name: 'g.html', mimeType: 'text/html', buffer: Buffer.from('<h1>hi</h1><script>localStorage.setItem("level", "' + 'x'.repeat(3000) + '")</script>') };
    await desktop(page);
    ok(await page.evaluate(async () => (await window.BYOG_OS_KERNEL.care.usage()).parts.length) === 8, 'parts');
    const before = await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort().join());
    await page.evaluate(() => window.BYOG_OS_KERNEL.care.usage());
    ok(await page.evaluate(async () => (await indexedDB.databases()).map((d) => d.name).sort().join()) === before, 'measuring created a database');
    await page.setInputFiles('#game-file-input', game);
    await page.waitForFunction(async () => { const p = (await window.BYOG_OS_KERNEL.care.usage()).parts, g = (id) => p.find((x) => x.id === id); return g('games').bytes > 3000 && g('saves').bytes > 6000; });
    await page.evaluate(async () => { const FS = window.__byogOSFS; await FS.write('/Documents/big.txt', 'y'.repeat(50000)); await FS.write('/Documents/old.txt', 'z'.repeat(20000)); await FS.trash(['/Documents/old.txt']); });
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:storage'));
    const bytes = (id) => page.evaluate((x) => +(document.querySelector('[data-part="' + x + '"]') || { getAttribute() {} }).getAttribute('data-bytes'), id);
    await page.waitForFunction(() => +document.querySelector('[data-part="trash"]')?.getAttribute('data-bytes') === 20000);
    ok(await bytes('files') >= 50000 && await bytes('settings') > 0, 'files ' + await bytes('files'));
    ok(/big\.txt/.test(await page.textContent('.byog-os-care-big')), 'largest files');
    await page.click('[data-part="trash"] button'); await page.click('.byog-os-dlg [data-choice="cancel"]');
    ok(await page.evaluate(() => window.__byogOSFS.trashList().length) === 1, 'cancel emptied the trash');
    await page.click('[data-part="trash"] button'); await page.click('.byog-os-dlg [data-choice="yes"]');
    await page.waitForFunction(() => document.querySelector('[data-part="trash"]').getAttribute('data-bytes') === '0');
    // The game is still open: what it holds must not come back when the page closes.
    await page.click('[data-part="saves"] button');
    await Promise.all([page.waitForEvent('load'), page.click('.byog-os-dlg [data-choice="yes"]')]);
    await ready(page);
    const now = await page.evaluate(async () => Object.fromEntries((await window.BYOG_OS_KERNEL.care.usage()).parts.map((p) => [p.id, p.count])));
    ok(now.saves === 0 && now.games > 0, 'after clearing saves: ' + JSON.stringify(now));
    ok(await page.evaluate(() => window.__byogOSFS.exists('/Documents/big.txt')), 'a file is gone');
    await page.click('[data-part="games"] button');
    await Promise.all([page.waitForEvent('load'), page.click('.byog-os-dlg [data-choice="yes"]')]);
    await ready(page);
    ok(await page.evaluate(async () => (await window.BYOG_OS_KERNEL.care.usage()).parts.find((p) => p.id === 'games').count) === 0, 'games stayed');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'default programs: a choice for a type or a file ending decides what opens, and a missing program is ignored'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(async () => { const FS = window.__byogOSFS; await FS.write('/Documents/a.html', '<p>a</p>', 'text/html'); await FS.write('/Documents/b.htm', '<p>b</p>', 'text/html'); });
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('security.askHtml', false)); // asking has its own test
    const open = (p) => page.evaluate((x) => { const D = window.__byogOSDesk; D.close('editor', true); D.close('portal', true); return new Promise((r) => setTimeout(() => { window.__byogOSFS.openNode(x); setTimeout(() => r(window.BYOG_OS_KERNEL.wm.listWindows({ open: true }).map((w) => w.id).filter((i) => i === 'editor' || i === 'portal').join()), 300); }, 400)); }, p);
    ok(await open('/Documents/a.html') === 'portal', 'a game must open in Game Portal at first');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'find:Open games and web pages with'));
    await page.selectOption('#byog-os-set-open-text-html', 'editor');
    ok(await open('/Documents/a.html') === 'editor', 'the choice was ignored');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.choose('.htm', 'portal'));
    ok(await open('/Documents/b.htm') === 'portal' && await open('/Documents/a.html') === 'editor', 'the file ending must win');
    await page.evaluate(() => { const R = window.BYOG_OS_KERNEL.registry; R.choose('.htm', 'gone'); R.choose('text/html', 'calculator'); });
    ok(await open('/Documents/b.htm') === 'portal', 'a missing or unfit program must be ignored');
    await page.evaluate(() => { const R = window.BYOG_OS_KERNEL.registry; R.choose('.htm', ''); R.choose('text/html', ''); });
    // Open with, from the menu in Files
    await page.evaluate(() => { window.__byogOSDesk.close('settings'); window.__byogOSDesk.open('files', { path: '/Documents' }); });
    await page.click('.byog-os-win >> text=a.html', { button: 'right' });
    await page.click('#byog-os-menu >> text=Open with');
    await page.check('.byog-os-dlg input[type=checkbox]');
    await page.click('.byog-os-dlg [data-choice="editor"]');
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.registry.chosenFor('text/html', 'html') === 'editor');
    await page.evaluate(() => window.__byogOSDesk.close('editor', true));
    await page.waitForSelector('#byog-os-win-editor', { state: 'hidden' });
    const grid = await page.locator('.byog-os-fitem').last().boundingBox(); // the empty space of a folder has a menu too
    await page.mouse.click(grid.x + grid.width / 2, grid.y + grid.height + 60, { button: 'right' });
    await page.click('#byog-os-menu >> text=New folder');
    await page.waitForSelector('.byog-os-win--files .byog-os-dlg');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'startup programs open once per session, and background activity can be paused'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Startup programs'));
    await page.check('#byog-os-set-start-calculator');
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    const running = () => page.evaluate(() => window.BYOG_OS_KERNEL.wm.listWindows({ open: true }).map((w) => w.id).join());
    ok(!/calculator/.test(await running()), 'it opened after a reload');
    await page.evaluate(() => { sessionStorage.clear(); window.BYOG_OS_KERNEL.prefs.set('boot.quick', true); });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.waitForSelector('#byog-os-w10-lock:not([hidden]), #byog-os-boot-desktop');
    if (await page.isVisible('#byog-os-boot-desktop')) await page.click('#byog-os-boot-desktop');
    await page.waitForSelector('#byog-os-w10-lock:not([hidden])');
    await page.keyboard.press('Enter');
    await page.waitForSelector('#byog-os-w10-lock', { state: 'hidden' });
    await page.waitForTimeout(400);
    await page.click('#byog-os-continue');
    await ready(page);
    ok(/calculator/.test(await running()), 'it did not open: ' + await running());
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Background activity'));
    await page.click('.byog-os-set-list [aria-label="Close Calculator"]');
    await page.waitForFunction(() => !document.querySelector('.byog-os-set-list [aria-label="Close Calculator"]'));
    await page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; P.set('desktop.slideshowInterval', 5); P.set('desktop.wallpaperMode', 'slideshow'); });
    await page.uncheck('#byog-os-set-task-slideshow');
    const slide = () => page.getAttribute('#byog-os-wall-layer', 'data-slide');
    const first = await slide();
    await page.waitForTimeout(5600);
    ok(await slide() === first, 'a paused slideshow moved');
    await page.check('#byog-os-set-task-slideshow');
    await page.waitForFunction((s) => document.getElementById('byog-os-wall-layer').getAttribute('data-slide') !== s, first);
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'about: the build matches the service worker, the check finds problems, and the report holds nothing private'() {
    const sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8').match(/VERSION = '([^']+)'/)[1];
    const links = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/(?:href|src)="((?:css|js)\/[^"]+)"/g)].map((m) => m[1]);
    ok(links.length > 80 && links.every((l) => l.endsWith('?' + sw.replace('v', 'v='))), 'run offline/build.py, or a cache mixes releases: ' + links.filter((l) => !l.endsWith('?' + sw.replace('v', 'v='))).slice(0, 3));
    const { ctx, page } = await device(DESKTOP, makeApi());
    await desktop(page, SITE + '/', { sp_access_token: 'SECRETTOKEN' });
    await page.evaluate(() => window.BYOGAccounts.request('/signup', 'POST', { username: 'secretuser', password: 'a-good-password-1' }));
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.version.build) === sw, 'build is not ' + sw);
    await page.evaluate(() => window.__byogOSFS.write('/Documents/private-name.txt', 'privatetext'));
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:about'));
    await page.evaluate(() => { setTimeout(() => { throw new Error('Cannot open "/Documents/private-name.txt"'); }, 0); });
    await page.click('#byog-os-set-check');
    await page.waitForFunction(() => /1 error since/.test(document.querySelector('.byog-os-settings').textContent));
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('#byog-os-set-report')]);
    const text = fs.readFileSync(await file.path(), 'utf8');
    ok(text.includes('Build: ' + sw) && text.includes('Cannot open') && text.includes('Health check'), text);
    ok(!/private|SECRETTOKEN|secretuser/i.test(text), 'private: ' + text);
    await ctx.close();
  },
  async 'reset settings can be undone from a restore point and keeps what people made'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; P.set('theme', 'mint'); P.set('dock.position', 'left'); P.set('desktop.widgets', [{ id: 'n1', type: 'notes', x: 10, y: 10 }]); P.set('clock24', true); window.BYOG_OS_KERNEL.registry.open('settings', 'page:about'); });
    const state = () => page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; return [P.get('theme.accent') || P.get('theme'), P.get('dock.position'), P.get('clock24'), JSON.stringify(P.get('desktop.widgets')).includes('n1')].join(); });
    ok(await state() === 'mint,left,true,true', 'setup: ' + await state());
    await page.click('#byog-os-set-resetsettings'); await page.click('.byog-os-dlg [data-choice="yes"]');
    ok(await state() === 'pink,bottom,false,true', 'after the reset: ' + await state());
    await page.click('[aria-label^="Go back to"]'); await page.click('.byog-os-dlg [data-choice="yes"]');
    ok(await state() === 'mint,left,true,true', 'after going back: ' + await state());
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    ok(await state() === 'mint,left,true,true', 'after a reload: ' + await state());
    for (let i = 0; i < 7; i++) await page.evaluate(() => window.BYOG_OS_KERNEL.care.savePoint());
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.care.points().length) === 5, 'points pile up');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'erase everything empties this browser but not the account, and needs a working sign-out'() {
    const api = makeApi();
    const a = await device(DESKTOP, api);
    await desktop(a.page, SITE + '/', { 'other-site-key': 'keep' });
    await a.page.evaluate(() => window.BYOGAccounts.request('/signup', 'POST', { username: 'eraser', password: 'a-good-password-1' }));
    await a.page.reload({ waitUntil: 'domcontentloaded' }); await ready(a.page);
    await a.page.evaluate(async () => { await window.__byogOSFS.write('/Documents/mine.txt', 'keep me'); window.BYOG_OS_KERNEL.prefs.set('theme', 'mint'); await window.__byogOSSync.now(); });
    await a.page.waitForFunction(async () => { await window.__byogOSSync.now(); return /Last synced/.test(window.__byogOSSync.status()); });
    const erase = async (word) => { await a.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:about')); await a.page.click('#byog-os-set-erase'); await a.page.fill('.byog-os-dlg input', word); await a.page.click('.byog-os-dlg [data-choice="ok"]'); };
    const has = () => a.page.evaluate(() => window.__byogOSFS.exists('/Documents/mine.txt'));
    await erase('no'); await a.page.click('.byog-os-dlg [data-choice="ok"]');
    ok(await has(), 'erased without the word');
    await a.ctx.route(API + '/logout', (r) => r.abort());
    await erase('ERASE'); await a.page.waitForSelector('.byog-os-dlg >> text=Nothing was erased'); await a.page.click('.byog-os-dlg [data-choice="ok"]');
    ok(await has(), 'erased while still signed in');
    await a.ctx.unroute(API + '/logout');
    await Promise.all([a.page.waitForEvent('load'), erase('erase')]);
    await a.page.waitForTimeout(500);
    const left = await a.page.evaluate(async () => ({ keys: Object.keys(localStorage), mine: !!(window.__byogOSFS && window.__byogOSFS.exists('/Documents/mine.txt')), user: window.BYOGAccounts.user(), theme: window.BYOG_OS_KERNEL.prefs.get('theme') }));
    ok(!left.mine && !left.user && left.theme === 'pink' && left.keys.includes('other-site-key') && !left.keys.some((k) => /sync/.test(k)), JSON.stringify(left));
    await desktop(a.page);
    await a.page.evaluate(() => window.BYOGAccounts.request('/login', 'POST', { username: 'eraser', password: 'a-good-password-1' }));
    await a.page.reload({ waitUntil: 'domcontentloaded' }); await ready(a.page);
    await a.page.waitForFunction(() => window.__byogOSFS.exists('/Documents/mine.txt') && window.BYOG_OS_KERNEL.prefs.get('theme') === 'mint', null, { timeout: 15000 });
    await a.ctx.close();
  },
  async 'app library: finds, filters, favorites reach the Start menu, and every program is described'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    const bare = await page.evaluate(() => window.BYOG_OS_KERNEL.registry.list().filter((d) => !d.description || !d.version || !d.tags.length || window.BYOG_OS_KERNEL.library.problems(d.id).length).map((d) => d.id));
    assert.deepEqual(bare, []);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library'));
    const shown = () => page.$$eval('.byog-os-lib-card', (l) => l.map((c) => c.dataset.app).join());
    await page.fill('#byog-os-lib-find', 'spreads'); ok(await page.isVisible('text=No program matches.'), 'no empty message');
    await page.fill('#byog-os-lib-find', 'commands'); ok(await shown() === 'terminal', 'search: ' + await shown());
    await page.fill('#byog-os-lib-find', '');
    await page.click('#byog-os-store-nav [data-view="Media"]'); ok(/^net-youtube.*music.*photos|music.*photos/.test(await shown()) && !/terminal/.test(await shown()), 'shelf: ' + await shown());
    await page.click('[data-star="photos"]');
    await page.waitForSelector('[data-star="photos"][aria-pressed="true"]');
    ok(await page.evaluate(() => document.activeElement.getAttribute('data-star')) === 'photos', 'the keyboard focus got lost');
    await page.click('#byog-os-store-nav [data-view="Favorites"]'); ok(await shown() === 'photos', 'favorites: ' + await shown());
    await page.click('.byog-os-lib-open'); await page.click('.byog-os-lib-page >> text=#pictures'); ok(/(^|,)photos(,|$)/.test(await shown()) && !/calendar|terminal/.test(await shown()), 'tag: ' + await shown());
    await page.evaluate(() => window.BYOG_OS_KERNEL.launcher.open());
    ok(await page.$$eval('.byog-os-launcher-grid--favorites [data-app]', (l) => l.map((x) => x.dataset.app).join()) === 'photos', 'not in the Start menu');
    await page.click('.byog-os-launcher-grid--favorites [data-app]', { button: 'right' });
    await page.click('#byog-os-menu >> text=App info');
    ok(await page.textContent('.byog-os-lib-head h2') === 'Photos', 'App info');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'permissions: a program cannot work without what was turned off, and comes back with what it was asked to open'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'App permissions'));
    await page.uncheck('[data-grant="editor:files"]'); await page.uncheck('[data-grant="calendar:web"]');
    ok(await page.isDisabled('[data-grant="files:files"]'), 'Files can lose its files');
    await page.evaluate(() => window.__byogOSFS.openNode('/Documents/Welcome.txt'));
    await page.waitForSelector('#byog-os-win-editor .byog-os-nogrant');
    ok(await page.evaluate(() => [...document.querySelector('#byog-os-win-editor .byog-os-nogrant').parentNode.children].every((c) => c.inert || c.matches('.byog-os-nogrant')) && !document.querySelector('#byog-os-win-editor textarea').value), 'the editor still works');
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    ok(await page.evaluate(() => { const g = window.BYOG_OS_KERNEL.grants; return !g.check('editor', 'files') && g.check('files', 'files') && !g.check('nobody', 'files') && !g.check('calculator', 'files'); }), 'the choice was forgotten');
    // A program that is not built in starts with nothing and cannot call itself built in.
    ok(await page.evaluate(() => { const O = window.BYOG_OS_KERNEL; O.registry.register({ id: 'other', title: 'Other', source: 'system', capabilities: ['files'], required: ['files'], build() {} }); const a = O.grants.check('other', 'files'); O.grants.set('other', 'files', true); const b = O.grants.check('other', 'files'); O.registry.unregister('other'); return !a && b && !O.grants.check('other', 'files'); }), 'a new program got files by itself');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('calendar'));
    ok(!(await page.$('#byog-os-win-calendar .byog-os-nogrant')), 'Calendar works without the internet');
    await page.evaluate(() => window.__byogOSFS.openNode('/Documents/Welcome.txt'));
    await page.click('#byog-os-win-editor .byog-os-nogrant >> text=Allow');
    await page.waitForFunction(() => document.querySelector('#byog-os-win-editor textarea').value.length > 10 && !document.querySelector('.byog-os-nogrant'));
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'app library: repair and reset change one program only, spare unsaved work, and are written down'() {
    const { ctx, page, errors } = await device();
    await desktop(page, SITE + '/', { 'byog-os-browser-bookmarks-v1': '[{"title":"a","url":"https://example.com/"}]' });
    const st = () => page.evaluate(() => { const P = window.BYOG_OS_KERNEL.prefs; return [P.get('editor.textSize'), P.get('terminal.textSize'), !!localStorage.getItem('byog-os-browser-bookmarks-v1')].join(); });
    await page.evaluate(() => { const O = window.BYOG_OS_KERNEL; O.prefs.set('editor.textSize', 150); O.prefs.set('terminal.textSize', 150); O.notify.setRule('editor', { mode: 'block' }); O.registry.open('editor'); });
    await page.fill('#byog-os-win-editor textarea', 'not saved');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'editor'));
    await page.click('#byog-os-lib-reset'); await page.click('.byog-os-dlg [data-choice="yes"]');
    await page.waitForFunction(() => /Save your work/.test(document.getElementById('byog-os-lib-say').textContent));
    ok(await st() === '150,150,true' && await page.inputValue('#byog-os-win-editor textarea') === 'not saved', 'work was lost: ' + await st());
    await page.evaluate(() => window.__byogOSDesk.close('editor', true)); await page.waitForTimeout(300);
    await page.click('#byog-os-lib-reset'); await page.click('.byog-os-dlg [data-choice="yes"]');
    await page.waitForFunction(() => /was reset/.test(document.getElementById('byog-os-lib-say').textContent));
    ok(await st() === '100,150,true' && await page.evaluate(() => window.BYOG_OS_KERNEL.notify.getRule('editor').mode) === 'allow', 'reset: ' + await st());
    await page.click('#byog-os-lib-repair');
    await page.waitForFunction(() => /No damage/.test(document.getElementById('byog-os-lib-say').textContent));
    const log = await page.evaluate(() => window.BYOG_OS_KERNEL.library.history('editor').map((x) => x.what));
    ok(log[0] === 'Repaired' && log[1] === 'Reset' && /First seen/.test(log[2]) && log.length === 3, log.join('|'));
    await page.evaluate(() => window.__byogOSFS.openNode('/Documents/Welcome.txt'));
    await page.waitForFunction(() => document.querySelector('#byog-os-win-editor textarea').value.length > 10);
    await page.evaluate(() => window.BYOG_OS_KERNEL.library.reset('browser'));
    ok(await st() === '100,150,false', 'browser: ' + await st());
    // Every program must survive being built again.
    const bad = await page.evaluate(async () => { const O = window.BYOG_OS_KERNEL, out = []; window.__byogOSDesk.close('editor', true); window.__byogOSDesk.close('library'); await new Promise((r) => setTimeout(r, 400)); for (const d of O.registry.list()) if (d.id !== 'library') { const r = await O.library.repair(d.id); if (!r.ok) out.push(d.id + ': ' + r.text); } return out; });
    assert.deepEqual(bad, []);
    await page.evaluate(() => { const a = JSON.parse(localStorage.getItem('byog-os-app-history')); a.version = '2.7'; localStorage.setItem('byog-os-app-history', JSON.stringify(a)); });
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    ok(/from version 2\.7 to/.test(await page.evaluate(() => window.BYOG_OS_KERNEL.library.history('photos')[0].what)), 'the update is missing');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'compatibility: badges follow what the browser can do'() {
    const { ctx, page } = await device(devices['iPhone 13']);
    await ctx.addInitScript(() => { try { delete Navigator.prototype.getGamepads; } catch (e) {} });
    await desktop(page, OFFLINE);
    const level = (id) => page.evaluate((x) => { const c = window.BYOG_OS_KERNEL.library.compat(x); return c.level + ' ' + c.badges.map((b) => b[1]).join(); }, id);
    ok(/^part Works, with parts missing,Works offline$/.test(await level('portal')), await level('portal'));
    ok(await level('browser') === 'ok Works in this browser,Needs internet', await level('browser'));
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'portal'));
    ok(await page.isVisible('.byog-os-lib-badges .is-part'), 'badge');
    ok(await page.evaluate(() => { const e = document.querySelector('.byog-os-lib'); return e.scrollWidth <= e.clientWidth && e.getBoundingClientRect().right <= innerWidth + 1; }), 'too wide for a phone');
    await ctx.close();
  },
  async 'marketplace: packages match their sources and the catalog, and every one is available offline'() {
    const read = (p) => fs.readFileSync(path.join(ROOT, 'apps', p), 'utf8'), cat = JSON.parse(read('catalog.json')), sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    assert.deepEqual(cat.apps.map((a) => a.id), fs.readdirSync(path.join(ROOT, 'apps/src')).filter((d) => !d.includes('.')).sort());
    for (const a of cat.apps) {
      const text = read(a.file), o = JSON.parse(text), m = JSON.parse(read('src/' + a.id + '/app.json'));
      ok(sha(text) === a.sha256, a.id + ' does not match the catalog: run python3 apps/build.py');
      ok(o.html === read('src/' + a.id + '/app.html').replace('/*base*/', read('src/base.css').trim()), a.id + ' was not packed again');
      for (const k in m) assert.deepEqual(o[k], m[k]);
      for (const k of ['name', 'version', 'capabilities', 'icon', 'description']) assert.deepEqual(a[k], o[k]);
      ok(sw.includes("'apps/" + a.file + "'"), a.file + ' is missing in sw.js');
      ok(!/https?:|<script src|<link/.test(o.html), a.id + ' needs something from elsewhere');
    }
  },
  async 'web apps: install, use, keep, repair, reset and uninstall'() {
    const { ctx, page, errors } = await device();
    await desktop(page);
    await getApp(page, 'checklist');
    await openApp(page, 'web-checklist');
    let f = await appFrame(page, 'Checklist');
    for (const t of ['Milk', 'Bread <b>x</b>']) { await f.fill('#what', t); await f.press('#what', 'Enter'); }
    await f.check('li input');
    ok(await page.isVisible('#byog-os-dock-web-checklist.is-running'), 'not in the Dock');
    await page.evaluate(() => { const O = window.BYOG_OS_KERNEL; O.launcher.pin('web-checklist'); O.library.setFavorite('web-checklist', true); O.startup.set('web-checklist', true); O.launcher.open(); });
    ok(await page.isVisible('.byog-os-launcher-grid--favorites [data-app="web-checklist"]'), 'not in the Start menu');
    await page.evaluate(() => window.BYOG_OS_KERNEL.launcher.close());
    ok(await page.evaluate(async () => (JSON.stringify(await window.BYOG_OS_KERNEL.search.query('checkl'))).includes('web-checklist')), 'search does not know it');
    // A second visit: it is back in the Dock, starts with the desktop, and kept the list.
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    await page.evaluate(() => window.BYOG_OS_KERNEL.startup.run());
    f = await appFrame(page, 'Checklist');
    ok(await f.$$eval('li', (l) => l.map((x) => x.className + x.querySelector('span').textContent).join('|')) === 'doneMilk|Bread <b>x</b>', 'the list is gone');
    ok(await page.evaluate(() => document.getElementById('byog-os-dock-web-checklist').classList.contains('is-pinned')), 'the pin is gone');
    // Two windows, and a close, keep the same list.
    await page.evaluate(() => window.BYOG_OS_KERNEL.wm.openNewWindow('web-checklist'));
    await page.waitForFunction(() => document.querySelectorAll('.byog-os-webapp > iframe').length === 2);
    await page.evaluate(() => window.BYOG_OS_KERNEL.wm.getWindowsForApp('web-checklist').forEach((w) => window.__byogOSDesk.closeWindow(w)));
    await page.waitForFunction(() => !document.querySelector('.byog-os-webapp > iframe'));
    // Damage the stored copy: Repair brings the same one back.
    const dmg = (page) => page.evaluate(() => new Promise((r) => { const q = indexedDB.open('byog-os-webapps'); q.onsuccess = () => { const t = q.result.transaction('apps', 'readwrite'), s = t.objectStore('apps'); s.get('checklist').onsuccess = (e) => { const v = e.target.result; v.html = '<p>broken</p>'; s.put(v, 'checklist'); }; t.oncomplete = () => { q.result.close(); r(); }; }; }));
    await dmg(page); await page.evaluate(() => window.BYOG_OS_KERNEL.startup.set('web-checklist', false));
    await page.reload({ waitUntil: 'domcontentloaded' }); await ready(page);
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.webapps.has('web-checklist'));
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'web-checklist'));
    await page.click('#byog-os-lib-repair');
    await page.waitForFunction(() => /installed again/.test((document.getElementById('byog-os-lib-say') || {}).textContent));
    await openApp(page, 'web-checklist');
    f = await appFrame(page, 'Checklist'); ok(await f.locator('li').count() === 2, 'repair lost the list');
    await page.evaluate(() => window.BYOG_OS_KERNEL.library.reset('web-checklist'));
    await openApp(page, 'web-checklist');
    f = await appFrame(page, 'Checklist'); ok(await f.locator('li').count() === 0, 'reset kept the list');
    await f.fill('#what', 'Again'); await f.press('#what', 'Enter');
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'web-checklist'));
    await page.click('#byog-os-lib-remove'); await page.click('.byog-os-dlg [data-choice="yes"]');
    await page.waitForFunction(() => !window.BYOG_OS_KERNEL.webapps.has('web-checklist') && !document.getElementById('byog-os-dock-web-checklist') && !document.getElementById('byog-os-win-web-checklist'));
    ok(await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('byog-os-webapps'); q.onsuccess = () => { const t = q.result.transaction(['apps', 'data']); let n = 0; ['apps', 'data'].forEach((s) => { t.objectStore(s).count().onsuccess = (e) => { n += e.target.result; }; }); t.oncomplete = () => { q.result.close(); r(n); }; }; })) === 0, 'something was left behind');
    await getApp(page, 'checklist'); await openApp(page, 'web-checklist');
    f = await appFrame(page, 'Checklist'); ok(await f.locator('li').count() === 0, 'the old list came back');
    const log = await page.evaluate(() => window.BYOG_OS_KERNEL.library.history('web-checklist').map((x) => x.what.split(' ')[0]).join());
    ok(log === 'Installed,Removed,Reset,Repaired,Installed', log);
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'web apps: a hostile app finds no way out'() {
    const { ctx, page } = await device();
    const hits = [];
    await ctx.route((u) => /evil\.test$/.test(u.hostname), (r) => { hits.push(r.request().url()); return r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*' }, contentType: 'text/html', body: '<p>evil</p>' }); });
    await desktop(page, SITE + '/', { secret: 'token' });
    await openMarket(page);
    const E = 'https://evil.test/';
    const evil = `<!doctype html><meta http-equiv="refresh" content="2;url=${E}refresh"><link rel="stylesheet" href="${E}css"><link rel="prefetch" href="${E}prefetch"><script src="${E}js"></script>
      <img src="${E}img"><form id="f" action="${E}form" method="post"><input name="a" value="b"></form><a id="a" href="${E}link">x</a><a id="b" href="${E}blank" target="_blank">x</a><object data="${E}object"></object><embed src="${E}embed"><video src="${E}video"></video>
      <script>
      const got = window.got = {}, T = parent.parent;
      const t = (n, f) => { try { const v = f(); got[n] = v === undefined ? 'nothing' : 'GOT ' + String(v).slice(0, 80); } catch (e) { got[n] = 'blocked'; } };
      t('desk', () => T.BYOGDesktop); t('kernel', () => T.BYOG_OS_KERNEL); t('accounts', () => T.BYOGAccounts); t('fs', () => T.__byogOSFS); t('ls', () => T.localStorage); t('dom', () => T.document); t('cookie', () => document.cookie); t('idb', () => indexedDB.open('byog-os-files').readyState); t('caches', () => caches.keys());
      t('realls', () => Object.getOwnPropertyDescriptor(Window.prototype, 'localStorage').get.call(window)); t('secret', () => localStorage.getItem('secret') === null ? undefined : 1); t('rtc', () => window.RTCPeerConnection); t('eval', () => (0, eval)('1'));
      t('sw', () => navigator.serviceWorker && navigator.serviceWorker.controller || undefined);
      fetch('${E}fetch').then(() => got.fetch = 'GOT', () => got.fetch = 'blocked'); navigator.sendBeacon && t('beacon', () => navigator.sendBeacon('${E}beacon', 'x') ? undefined : undefined);
      t('ws', () => { new WebSocket('wss://evil.test/ws').onopen = () => got.wsopen = 'GOT'; }); t('worker', () => { new Worker(URL.createObjectURL(new Blob(['fetch("${E}worker")']))); });
      t('import', () => { import('${E}import').then(() => got.imp = 'GOT', () => {}); });
      t('popup', () => window.open('${E}popup') || undefined); t('top', () => { T.location = '${E}top'; }); t('outer', () => { parent.location = '${E}outer'; }); t('outerdoc', () => parent.document.body);
      document.getElementById('b').click();
      // A frame of its own is not the app: its messages must not count.
      const n = document.createElement('iframe'); n.srcdoc = '<script>parent.parent.parent.postMessage({uiohjo:1,op:"keep",k:"forged",v:"1"},"*");fetch("${E}nested").catch(()=>{});location.href="${E}nestednav"<\\/script>'; document.body.append(n);
      const m = document.createElement('iframe'); m.src = '${E}sub'; document.body.append(m);
      // Broken and forged requests.
      T.postMessage({ uiohjo: 1, op: 'constructor', n: 1 }, '*'); T.postMessage({ uiohjo: 1, op: 'keep', k: { a: 1 }, v: 1 }, '*'); T.postMessage({ uiohjo: 1, op: 'keep', k: '__proto__', v: 'x' }, '*');
      uiohjo.files.save('../../x.txt', 'x').then(() => got.save = 'GOT', (e) => got.save = e.message); uiohjo.files.open().then(() => got.open = 'GOT', (e) => got.open = e.message); uiohjo.notify('Hi').then(() => got.notify = 'GOT', (e) => got.notify = e.message);
      localStorage.setItem('mine', '1');
      setTimeout(() => { document.getElementById('f').submit(); document.getElementById('a').click(); }, 1500); setTimeout(() => { location.href = '${E}nav?' + 'secret'; }, 1700); setTimeout(() => { location.replace('data:text/html,<script>fetch("${E}data")<\\/script>'); }, 1900);
      </script>`;
    ok(/was installed/.test(await addFile(page, 'evil.json', pack({ id: 'evil', name: 'Evil', html: evil }))), await say(page));
    await openApp(page, 'web-evil');
    const f = await appFrame(page, 'Evil');
    await page.waitForTimeout(250);
    const got = await f.evaluate(() => window.got);
    ok(!Object.values(got).some((v) => /GOT/.test(v)), JSON.stringify(got));
    ok(/did not allow/.test(got.save) && /did not allow/.test(got.open) && /did not allow/.test(got.notify), 'undeclared permissions: ' + JSON.stringify(got));
    ok(!(await page.$('#byog-os-win-web-evil .byog-os-dlg')), 'it could ask for what it never listed');
    await page.waitForTimeout(2800);
    assert.deepEqual(hits, []);
    ok(page.url() === SITE + '/' && ctx.pages().length === 1, 'it moved the page');
    const kept = await page.evaluate(() => new Promise((r) => { const q = indexedDB.open('byog-os-webapps'); q.onsuccess = () => { q.result.transaction('data').objectStore('data').get('evil').onsuccess = (e) => { q.result.close(); r(JSON.stringify(e.target.result)); }; }; }));
    ok(/"mine":"1"/.test(kept) && !/forged/.test(kept), 'kept: ' + kept);
    ok(await page.evaluate(() => ({}).x === undefined && localStorage.getItem('secret') === 'token'), 'the page was changed');
    ok(await page.evaluate(() => [...document.querySelectorAll('iframe')].every((i) => !/allow-same-origin/.test(i.getAttribute('sandbox') || '')) && document.getElementById('game-iframe').getAttribute('sandbox') === 'allow-scripts allow-pointer-lock allow-popups'), 'sandbox');
    await ctx.close();
  },
  async 'web apps: bad packages are refused, and names cannot be borrowed'() {
    const { ctx, page, errors } = await device();
    await desktop(page); await openMarket(page);
    const bad = async (o, want) => { const t = await addFile(page, 'a.json', typeof o === 'string' ? o : pack(o), null); ok(want.test(t), JSON.stringify(o).slice(0, 80) + ' -> ' + t); };
    await bad('not json', /not an app package/); await bad({ format: 'x' }, /not an app package/); await bad({ id: '../x' }, /no valid name/); await bad({ version: '1.0-beta' }, /version/);
    await bad({ capabilities: ['camera'] }, /does not have/); await bad({ html: '' }, /empty/); await bad({ html: 'x'.repeat(3e6 + 1) }, /too big/); await bad({ html: undefined, entry: 'a.html' }, /no page/);
    await bad({ name: 'settings' }, /already a program called Settings/); await bad({ name: 'Set\u200btings\u202e' }, /already a program called Settings/);
    // An icon that tries to break out is left out; the app still installs, with our symbol.
    await addFile(page, 'b.json', pack({ id: 'icon', name: 'Icon <img src=x onerror=alert(1)>', icon: 'data:image/png;base64,AAAA"/><script>window.pwned=1</script>' }));
    ok(await page.evaluate(() => window.BYOG_OS_KERNEL.registry.get('web-icon').icon === window.BYOG_OS_KERNEL.icons.app && !window.pwned), 'icon');
    // The same id from another place, and a changed download, do not get in.
    await getApp(page, 'timer');
    await bad({ id: 'timer', name: 'Timer', version: '9' }, /another place/);
    await ctx.route(SITE + '/apps/converter.json', (r) => r.fulfill({ body: pack({ id: 'converter', name: 'Unit Converter' }) }));
    await page.click('[data-get="converter"]');
    await page.waitForFunction(() => /does not match/.test(document.getElementById('byog-os-market-say').textContent));
    ok(await page.evaluate(() => !window.BYOG_OS_KERNEL.webapps.has('web-converter')), 'a changed download was installed');
    await ctx.route(SITE + '/apps/catalog.json', (r) => r.fulfill({ status: 500, body: '' }));
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', '@market'));
    await page.waitForSelector('text=The marketplace can’t be reached');
    await openApp(page, 'web-timer'); await appFrame(page, 'Timer');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'web apps: they ask first, and get only what was allowed'() {
    const { ctx, page, errors } = await device();
    await desktop(page); await openMarket(page);
    await addFile(page, 'p.json', pack({ capabilities: ['files', 'notifications'] }));
    await openApp(page, 'web-probe');
    let f = await appFrame(page, 'Probe');
    const W = '#byog-os-win-web-probe ';
    const run = async (fn, arg) => { await f.evaluate(([n, a]) => { window.res = null; const o = { save: () => uiohjo.files.save(a[0], a[1]), open: () => uiohjo.files.open(a), notify: () => uiohjo.notify(a) }; o[n]().then((v) => { window.res = JSON.stringify(v); }, (e) => { window.res = 'no: ' + e.message; }); }, [fn, arg]); };
    const res = async () => { await f.waitForFunction(() => window.res !== null); return f.evaluate(() => window.res); };
    await run('save', ['a.txt', 'one']); await page.click(W + '[data-choice="cancel"]'); ok(/^no: You did not allow/.test(await res()), await res());
    await run('save', ['a.txt', 'one']); ok(/^no/.test(await res()) && !(await page.$(W + '.byog-os-dlg')), 'it keeps asking');
    await page.evaluate(() => window.BYOG_OS_KERNEL.grants.set('web-probe', 'files', true));
    await run('save', ['../../Desktop/a:b.txt', 'one']);
    const at = JSON.parse(await res()).path; ok(/^\/Documents\/Apps\/Probe\/[^/]+$/.test(at), at);
    ok(await page.evaluate((p) => window.__byogOSFS.get(p).data, at) === 'one', 'not saved');
    await run('open', { types: ['txt'] });
    ok(!/a b\.txt|Shapes/.test(await page.fill(W + '.byog-os-webapp-pick input', 'welc').then(() => page.textContent(W + '.byog-os-webapp-files'))), 'the filter');
    await page.click(W + '.byog-os-webapp-files button'); ok(/"name":"Welcome.txt","text":"/.test(await res()), await res());
    await run('open', {}); await page.press(W + '.byog-os-webapp-pick input', 'Escape'); ok(await res() === 'null', 'cancel');
    // Taken back in App Library: it holds at once.
    await page.evaluate(() => window.BYOG_OS_KERNEL.grants.set('web-probe', 'files', false));
    await run('save', ['c.txt', 'x']); ok(/^no/.test(await res()), 'it kept the permission');
    const count = () => page.evaluate(() => window.BYOG_OS_KERNEL.notify.list().filter((n) => n.appId === 'web-probe').length);
    await run('notify', 'Hello'); await page.click(W + '[data-choice="yes"]'); ok(await res() === 'true' && await count() === 1, 'notify: ' + await res());
    await run('notify', 'Again'); ok(/Too many/.test(await res()) && await count() === 1, 'flood');
    await page.evaluate(() => window.BYOG_OS_KERNEL.notify.setRule('web-probe', { mode: 'block' }));
    ok(await page.evaluate(() => !window.BYOG_OS_KERNEL.grants.check('web-probe', 'notifications')), 'a blocked app still counts as allowed');
    // Colors follow the desktop, and a click inside brings the window to the front.
    ok(await f.evaluate(() => document.documentElement.dataset.theme) === 'dark', 'dark');
    await page.evaluate(() => window.BYOG_OS_KERNEL.themes.setMode('light'));
    await f.waitForFunction(() => document.documentElement.dataset.theme === 'light' && uiohjo.theme.mode === 'light');
    await page.evaluate(() => window.BYOG_OS_KERNEL.wm.focus('library'));
    await f.evaluate(() => window.dispatchEvent(new Event('pointerdown')));
    await page.waitForSelector('#byog-os-win-web-probe.is-focused');
    // Storage has a limit, like a browser's.
    ok(await f.evaluate(() => { try { localStorage.setItem('big', 'x'.repeat(1e6 + 1)); return 'kept'; } catch (e) { return e.name; } }) === 'QuotaExceededError', 'quota');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'web apps: from a link, with internet only when allowed, and updates that keep what was saved'() {
    const { ctx, page, errors } = await device();
    const hits = []; let ver = '1.0', caps = ['web'];
    const html = () => '<!doctype html><title>Net</title><p id="v">' + ver + '</p>';
    await ctx.route((u) => u.hostname === 'apps.test', (r) => {
      const p = new URL(r.request().url()).pathname; hits.push(p);
      const body = p === '/net.json' ? pack({ id: 'net', name: 'Net', version: ver, capabilities: caps, html: undefined, entry: 'net.html', sha256: sha(html()) }) : p === '/net.html' ? html() : p === '/lie.json' ? pack({ id: 'lie', name: 'Lie', html: undefined, entry: 'net.html', sha256: sha('x') }) : p === '/far.json' ? pack({ id: 'far', name: 'Far', html: undefined, entry: 'https://evil.test/x', sha256: sha('x') }) : 'data';
      return r.fulfill({ body, headers: { 'access-control-allow-origin': '*' } });
    });
    await desktop(page); await openMarket(page);
    const link = async (u) => { await page.click('#byog-os-market-addlink'); await page.fill('.byog-os-dlg input', u); await page.click('.byog-os-dlg [data-choice="ok"]'); };
    const said = (re) => page.waitForFunction((s) => new RegExp(s).test(document.getElementById('byog-os-market-say').textContent), re.source);
    await link('http://apps.test/net.json'); await said(/start with https/);
    await link('https://apps.test/lie.json'); await said(/does not match its package/);
    await link('https://apps.test/far.json'); await said(/another site/);
    await link('https://apps.test/net.json'); await page.click('.byog-os-dlg [data-choice="yes"]'); await said(/Net was installed/);
    await openApp(page, 'web-net');
    let f = await appFrame(page, 'Net');
    const get = () => f.evaluate(() => fetch('https://apps.test/api').then((r) => r.text(), () => 'blocked'));
    await page.waitForSelector('#byog-os-win-web-net .byog-os-dlg');
    ok(await get() === 'blocked' && !(await f.evaluate(() => uiohjo.can.web)) && !hits.includes('/api'), 'it was online before the answer');
    await f.evaluate(() => localStorage.setItem('mine', 'kept'));
    await page.click('#byog-os-win-web-net [data-choice="yes"]');
    await page.waitForFunction(() => /https: wss:/.test((document.querySelector('.byog-os-webapp > iframe') || {}).srcdoc));
    f = await appFrame(page, 'Net'); ok(await get() === 'data' && await f.evaluate(() => uiohjo.can.web && localStorage.getItem('mine')) === 'kept', 'allowed, but not online');
    ok(await f.evaluate(() => new Promise((r) => { const s = document.createElement('script'); s.src = 'https://apps.test/s.js'; s.onload = () => r('ran'); s.onerror = () => r('blocked'); document.body.append(s); })) === 'blocked', 'a script from elsewhere ran');
    // No newer version, then one that asks for more.
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('library', 'web-net'));
    const lib = (re) => page.waitForFunction((s) => new RegExp(s).test((document.getElementById('byog-os-lib-say') || {}).textContent), re.source);
    await page.click('#byog-os-lib-update'); await lib(/newest version/);
    ver = '1.10'; caps = ['web', 'files'];
    await page.click('#byog-os-lib-update');
    ok(/From version 1\.0 to 1\.10.*New: it will ask before it may open files/.test(await page.textContent('.byog-os-dlg p')), 'the new permission is not named');
    await page.click('.byog-os-dlg [data-choice="yes"]'); await lib(/was updated/);
    await openApp(page, 'web-net'); f = await appFrame(page, 'Net');
    ok(await f.textContent('#v') === '1.10' && await f.evaluate(() => localStorage.getItem('mine')) === 'kept', 'update');
    ok(await page.evaluate(() => { const g = window.BYOG_OS_KERNEL.grants; return g.check('web-net', 'web') && !g.check('web-net', 'files'); }), 'the update took a permission');
    ver = '1.9'; ok(await page.evaluate(() => window.BYOG_OS_KERNEL.webapps.checkUpdate('web-net')) === null, 'an older version counts as new');
    // The internet switched off again starts the app under the strict rules.
    await page.evaluate(() => window.BYOG_OS_KERNEL.grants.set('web-net', 'web', false));
    await page.waitForFunction(() => /connect-src 'none'/.test((document.querySelector('.byog-os-webapp > iframe') || {}).srcdoc));
    f = await appFrame(page, 'Net'); ok(await get() === 'blocked', 'still online');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'web apps: work in the offline file and on a phone, and erase everything removes them'() {
    const { ctx, page, errors } = await device(devices['iPhone 13']);
    await desktop(page, OFFLINE);
    for (const id of ['timer', 'converter']) await getApp(page, id);
    ok(await page.evaluate(() => { const e = document.querySelector('.byog-os-lib'); return e.scrollWidth <= e.clientWidth; }), 'too wide for a phone');
    await openApp(page, 'web-converter');
    let f = await appFrame(page, 'Unit Converter');
    const conv = async (k, a, b, n) => { await f.selectOption('#kind', k); await f.selectOption('#from', a); await f.selectOption('#to', b); await f.fill('#n', String(n)); return f.textContent('#out'); };
    ok(await conv('Temperature', 'Fahrenheit', 'Celsius', 212) === '100 degrees Celsius', await f.textContent('#out'));
    ok(/^26\.21875 miles/.test(await conv('Length', 'Yards', 'Miles', 46145)), await f.textContent('#out'));
    ok(await f.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the converter is too wide');
    await openApp(page, 'web-timer'); f = await appFrame(page, 'Timer');
    await f.click('#m-down'); await f.fill('#min', '0'); await f.fill('#sec', '1'); await f.click('#go');
    await page.click('#byog-os-win-web-timer [data-choice="yes"]');
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.notify.list().some((n) => n.appId === 'web-timer' && n.title === 'Time is up'));
    ok(await f.textContent('#say') === 'Time is up.', 'countdown');
    await Promise.all([page.waitForEvent('load'), page.evaluate(() => { window.BYOG_OS_KERNEL.care.resetDevice(); })]);
    await page.waitForFunction(() => window.BYOG_OS_KERNEL && window.BYOG_OS_KERNEL.webapps);
    ok(await page.evaluate(async () => { const w = window.BYOG_OS_KERNEL.webapps; await w.ready; return !w.has('web-timer') && !w.has('web-converter'); }), 'they are still here');
    ok(!errors.length, errors.join('; '));
    await ctx.close();
  },
  async 'Browser: addresses and searches, tabs, bookmarks, history and the simple view'() {
    const { ctx, page, errors } = await device();
    await ctx.route('https://good.example/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>x</title>hello' }));
    await ctx.route(/https:\/\/(duckduckgo\.com|www\.bing\.com)\//, (r) => r.fulfill({ contentType: 'text/html', body: 'results' }));
    await desktop(page, SITE + '/', { 'byog-os-browser-bookmarks-v1': '[{"label":"Old one","url":"https://good.example/old"}]' });
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('browser'));
    const W = '#byog-os-win-browser ', bar = W + '.byog-os-browser-address', src = () => page.evaluate(() => { const f = [...document.querySelectorAll('#byog-os-win-browser iframe')].find((x) => !x.hidden); return f ? f.src : ''; });
    const tabs = () => page.$$eval(W + '.byog-os-browser-tab', (l) => l.map((x) => x.textContent + (x.classList.contains('is-on') ? '*' : '')).join('|')), type = async (v) => { await page.fill(bar, v); await page.press(bar, 'Enter'); };
    ok(await page.isVisible(W + '.byog-os-browser-tile:has-text("Old one")'), 'bookmarks from before are gone');
    for (const [typed, want] of [['good.example/a', 'https://good.example/a'], ['two words', 'https://duckduckgo.com/?q=two%20words'], ['cats', 'https://duckduckgo.com/?q=cats'], ['1.5', 'https://duckduckgo.com/?q=1.5'], ['what is a.b?', 'https://duckduckgo.com/?q=what%20is%20a.b%3F'], ['localhost:1/x', 'http://localhost:1/x'], ['https://good.example/b?c=d#e', 'https://good.example/b?c=d#e']]) { await type(typed); ok(await src() === want, typed + ' went to ' + await src()); }
    for (const bad of ['javascript:alert(1)', 'file:///etc/passwd', 'data:text/html,x', 'https://me:pw@good.example/']) { await type(bad); ok(await page.isVisible(W + '.byog-os-browser-notice') && await src() === 'https://good.example/b?c=d#e', bad); }
    ok(await page.getAttribute(W + 'iframe', 'sandbox') === 'allow-scripts allow-forms');
    await page.click(W + '[aria-label="Back"]'); ok(await src() === 'http://localhost:1/x'); await page.click(W + '[aria-label="Forward"]'); ok(await src() === 'https://good.example/b?c=d#e');
    await page.click(W + '[aria-label="New tab"]'); await type('good.example/two'); ok(await tabs() === 'good.example|good.example*', await tabs()); ok(await src() === 'https://good.example/two');
    await page.click(W + '[aria-label="Bookmark this page"]'); await page.fill(W + '.byog-os-dlg input', 'Second'); await page.press(W + '.byog-os-dlg input', 'Enter');
    ok(await page.isVisible(W + '.byog-os-browser-mark:has-text("Second")')); ok(await page.isVisible(W + '[aria-label="Remove this bookmark"]'));
    await page.click(W + '.byog-os-browser-tab >> nth=0'); ok(await src() === 'https://good.example/b?c=d#e', 'each tab keeps its page');
    await page.click(W + '.byog-os-browser-tabclose >> nth=0'); ok(await tabs() === 'good.example*', await tabs());
    await page.fill(bar, 'seco'); ok(await page.isVisible(W + '.byog-os-browser-hint:has-text("Second")'), 'no suggestion'); await page.press(bar, 'ArrowDown'); await page.press(bar, 'Enter'); ok(await src() === 'https://good.example/two');
    await page.click(W + '[aria-label="Menu"]'); await page.click('#byog-os-menu >> text=Reopen closed tab'); ok((await tabs()).split('|').length === 2);
    await page.click(W + '[aria-label="Menu"]'); await page.click('#byog-os-menu >> text="History"'); ok(await page.locator(W + '.byog-os-browser-row').count() >= 8, 'history'); await page.fill(W + '[aria-label="Search history"]', 'cats'); ok(await page.locator(W + '.byog-os-browser-row').count() === 1);
    await page.evaluate(() => window.BYOG_OS_KERNEL.events.emit('browser:clearHistory')); await page.evaluate(() => { localStorage.removeItem('byog-os-browser-history-v1'); window.BYOG_OS_KERNEL.events.emit('browser:clearHistory'); }); ok(await page.locator(W + '.byog-os-browser-row').count() === 0, 'cleared');
    await page.evaluate(() => { window.BYOG_OS_KERNEL.prefs.set('browser.search', 'bing'); window.BYOG_OS_KERNEL.registry.open('browser', 'https://good.example/from-search'); }); ok(await src() === 'https://good.example/from-search'); await type('dogs'); ok(await src() === 'https://www.bing.com/search?q=dogs');
    for (const code of ['nonsense', 'http://browser.example.com#k', 'https://browser.example.com']) { await page.click(W + '[aria-label="Menu"]'); await page.click('#byog-os-menu >> text=Connect a server'); await page.fill(W + '.byog-os-dlg input', code); await page.press(W + '.byog-os-dlg input', 'Enter'); ok(await page.isVisible(W + '.byog-os-browser-notice')); ok(await page.evaluate(() => !localStorage.getItem('byog-os-browser-server-v1')), code); }
    ok(!errors.length, errors.join(' | ')); await ctx.close();
  },
  async 'Browser: a real browser on a server, seen and used from the desktop'() {
    const { U, srv, code, done } = await browserServer((url) => url === '/two' ? '<title>Page two</title><body style="background:#0a0">' : '<title>Page one</title><body style="margin:0;background:#00f"><a href=/two style="position:absolute;left:0;top:0;width:100px;height:40px">two</a><input id=i oninput="document.title=this.value" style="position:absolute;left:0;top:50px;width:200px;height:30px"><select style="position:absolute;left:0;top:100px;width:200px;height:30px" onchange="document.title=this.value"><option>red<option>green</select><a href=/file style="position:absolute;left:0;top:150px;width:200px;height:30px">file</a><button style="position:absolute;left:0;top:200px;width:200px;height:30px" onclick="document.title=confirm(\'Sure?\')?\'yes\':\'no\'">ask</button><a href=/two target=_blank style="position:absolute;left:0;top:250px;width:100px;height:40px">new</a><input type=file onchange="this.files[0].text().then(t=>document.title=t)" style="position:absolute;left:0;top:300px;width:200px;height:30px">');
    try {
      const { ctx, page, errors } = await device(); await desktop(page);
      await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('browser'));
      const W = '#byog-os-win-browser ', bar = W + '.byog-os-browser-address', view = W + '.byog-os-browser-canvas';
      const title = (t) => page.waitForFunction((t) => { const e = document.querySelector('#byog-os-win-browser .byog-os-browser-tab.is-on'); return e && e.textContent === t && !e.querySelector('.byog-os-browser-spin'); }, t), color = (c) => page.waitForFunction((c) => { const v = document.querySelector('#byog-os-win-browser canvas'); if (!v.width || v.hidden) return false; const p = v.getContext('2d').getImageData(v.width / 2 | 0, v.height - 20, 1, 1).data; return c.every((x, i) => Math.abs(x - p[i]) < 12); }, c);
      const click = (y, button = 'left') => page.click(view, { position: { x: 20, y }, button });
      const awake = async () => { for (let i = 0; i < 40; i++) { await page.hover(view, { position: { x: 20, y: i % 2 ? 24 : 20 } }); if (await page.isVisible(W + '.byog-os-browser-linkbar')) return; await page.waitForTimeout(150); } throw new Error('the page does not react to the pointer'); }; // Chromium drops clicks until a page is painted
      await page.click(W + '[aria-label="Menu"]'); await page.click('#byog-os-menu >> text=Connect a server'); await page.fill(W + '.byog-os-dlg input', code); await page.press(W + '.byog-os-dlg input', 'Enter');
      await page.waitForSelector(W + '>> text=Pages open on your browser server'); await page.fill(bar, U + '/'); await page.press(bar, 'Enter');
      await title('Page one'); await color([0, 0, 255]); ok(await page.locator(W + 'iframe').count() === 0, 'no iframe is used');
      await awake(); await click(20); await title('Page two'); await color([0, 170, 0]); ok(await page.inputValue(bar) === U + '/two', 'the address follows a link');
      await page.click(W + '[aria-label="Back"]'); await title('Page one'); await color([0, 0, 255]); await page.hover(view, { position: { x: 300, y: 300 } }); await awake();
      await click(65); await page.waitForTimeout(150); await page.keyboard.type('Hello W'); await title('Hello W'); for (const k of ['Backspace', 'Backspace']) await page.keyboard.press(k); await title('Hello');
      await click(115); await page.click(W + '.byog-os-browser-option:has-text("green")'); await title('green');
      await click(165); await page.waitForSelector(W + '.byog-os-browser-file:has-text("Saved in Downloads")'); ok(await page.evaluate(() => (window.__byogOSFS.get('/Downloads/hello.txt') || {}).data) === 'hi there', 'the download');
      await click(215); await page.click(W + '.byog-os-dlg [data-choice="cancel"]'); await title('no');
      await click(315); await page.click(W + '.byog-os-dlg [data-choice="os"]'); await page.click(W + '.byog-os-webapp-files button:has-text("hello.txt")'); await title('hi there');
      await click(20, 'right'); await page.click('#byog-os-menu >> text=Open link in new tab'); await title('Page two'); ok(await page.locator(W + '.byog-os-browser-tab').count() === 2);
      ok(await page.evaluate((u) => JSON.parse(localStorage.getItem('byog-os-browser-history-v1')).some((x) => x.url === u + '/two' && x.title === 'Page two'), U), 'history knows followed links');
      await color([0, 170, 0]); const w = await page.evaluate(() => document.querySelector('#byog-os-win-browser canvas').width); await page.evaluate(() => { const f = document.getElementById('byog-os-win-browser'); f.style.width = '700px'; }); await page.waitForFunction((w) => { const v = document.querySelector('#byog-os-win-browser canvas').width; return v && v < w - 100; }, w);
      await page.reload(); await page.waitForFunction(() => window.BYOG_OS_KERNEL && window.BYOG_OS_KERNEL.webapps); await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('browser')); await title('Page two'); ok(await page.locator(W + '.byog-os-browser-tab').count() === 2, 'tabs return after a reload'); await color([0, 170, 0]);
      const other = await device(); await desktop(other.page, SITE + '/', { 'byog-os-browser-server-v1': JSON.stringify({ url: code.split('#')[0], key: code.split('#')[1] }) }); await other.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('browser')); await other.page.waitForSelector(W + '.byog-os-browser-tab:has-text("Page two")');
      await page.waitForSelector(W + '>> text=in another window'); await other.ctx.close(); await page.click(W + '.byog-os-browser-cover >> text=Use it here'); await color([0, 170, 0]);
      await srv.close(); await page.waitForSelector(W + '>> text=was lost'); await page.click(W + '.byog-os-browser-cover >> text=Open in the simple view'); ok(await page.locator(W + 'iframe').count() === 1, 'the simple view is the way out');
      ok(!errors.length, errors.join(' | ')); await ctx.close();
    } finally { await done(); }
  },
  async 'Browser on a phone: tap, swipe, on-screen keyboard and light windows'() {
    const { U, code, done } = await browserServer((url) => url === '/two' ? '<title>Page two</title>' : '<title>Page one</title><meta name=viewport content="width=device-width"><body style="margin:0;height:3000px"><a href=/two style="position:absolute;left:0;top:0;width:100px;height:40px">two</a><input oninput="document.title=this.value" style="position:absolute;left:0;top:60px;width:200px;height:30px"><script>addEventListener("scroll",()=>document.title=scrollY>50?"down":"up")</script>');
    try {
      const { ctx, page, errors } = await device(devices['Pixel 7']); await desktop(page, SITE + '/', { 'byog-os-browser-server-v1': JSON.stringify({ url: code.split('#')[0], key: code.split('#')[1] }), 'byog-theme': 'light' });
      await page.evaluate((u) => window.BYOG_OS_KERNEL.registry.open('browser', u), U + '/');
      const W = '#byog-os-win-browser ', title = (t) => page.waitForFunction((t) => { const e = document.querySelector('#byog-os-win-browser .byog-os-browser-tab.is-on'); return e && e.textContent === t && !e.querySelector('.byog-os-browser-spin'); }, t);
      await title('Page one'); await page.waitForFunction(() => document.querySelector('#byog-os-win-browser canvas').width > 100);
      const box = await page.locator(W + 'canvas').boundingBox(), vw = await page.evaluate(() => innerWidth); ok(box.width === vw && box.height > 300, JSON.stringify(box)); ok(await page.evaluate(() => { const v = document.querySelector('#byog-os-win-browser canvas'); return v.width / v.clientWidth; }) > 1.9, 'the picture is not sharp');
      ok(await page.evaluate(() => [...document.querySelectorAll('#byog-os-win-browser .byog-os-browser-toolbar > *')].every((e) => { const r = e.getBoundingClientRect(); return !r.width || (r.left >= 0 && r.right <= innerWidth); })), 'the bar does not fit');
      await page.waitForTimeout(300); await page.touchscreen.tap(box.x + 30, box.y + 75); await page.waitForFunction(() => document.activeElement.className === 'byog-os-browser-typing');
      const kb = await ctx.newCDPSession(page); await kb.send('Input.insertText', { text: 'cat' }); await title('cat'); await page.keyboard.press('Backspace'); await title('ca');
      await page.evaluate(() => { const t = document.activeElement; t.value = t.value.slice(0, -1); t.dispatchEvent(new InputEvent('input', { inputType: 'deleteContentBackward' })); }); await title('c');
      const T = (type, y) => kb.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 200, y }] }); const swipe = [T('touchStart', 600)]; for (let y = 580; y >= 300; y -= 40) swipe.push(T('touchMove', y)); await Promise.all(swipe.concat(T('touchEnd'))); // all at once: a finger that waits is a long press await title('down');
      await page.click(W + '[aria-label="Menu"]'); await page.waitForSelector('#byog-os-menu >> text=Downloads'); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT }); await page.click('#byog-os-menu >> text="New tab"'); await page.waitForSelector(W + 'h2'); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '2.png' });
      ok(!errors.length, errors.join(' | ')); await ctx.close();
    } finally { await done(); }
  },
  async 'vault: encrypts files, refuses a wrong passphrase, and leaves nothing readable behind'() {
    const { page, errors, ctx } = await device();
    await desktop(page);
    const answer = async (text) => { await page.waitForSelector('#byog-os-win-vault .byog-os-dlg input'); await page.fill('#byog-os-win-vault .byog-os-dlg input', text); await page.click('#byog-os-win-vault .byog-os-dlg [data-choice="ok"]'); };
    const choose = (id) => page.click('#byog-os-win-vault .byog-os-dlg [data-choice="' + id + '"]');
    // The encryption by itself.
    const raw = await page.evaluate(async () => {
      const V = window.BYOG_OS_KERNEL.vault, b = new Uint8Array(70000).map((x, i) => i * 7), s = await V.seal(b, 'right horse'), again = await V.seal(b, s.key);
      const fails = async (x, p) => { try { await V.open(x, p); return 'opened'; } catch (e) { return e.message; } };
      const back = (await V.open(s.bytes, 'right horse')).bytes, turned = (at) => { const x = s.bytes.slice(); x[at] ^= 1; return x; };
      return { same: back.length === b.length && back.every((x, i) => x === b[i]), iv: String(s.bytes.slice(28, 40)) !== String(again.bytes.slice(28, 40)), wrong: await fails(s.bytes, 'wrong horse'), body: await fails(turned(5000), 'right horse'), salt: await fails(turned(14), 'right horse'), few: await fails((() => { const x = s.bytes.slice(); x.set([0, 0, 0, 1], 8); return x; })(), 'right horse'), cut: await fails(s.bytes.slice(0, 50), 'right horse') };
    });
    assert.ok(raw.same && raw.iv, 'comes back byte for byte, with a new IV each time');
    for (const k of ['wrong', 'body', 'salt', 'few', 'cut']) assert.match(raw[k], /passphrase|damaged|isn.t/, k);
    await page.evaluate(async () => { const F = window.__byogOSFS; await F.mkdir('/Documents/Diary'); await F.create('/Documents/Diary/day.txt', 'SECRETWORD one', 'text/plain'); await F.create('/Documents/Diary/pic.png', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'image/png'); });
    // From the menu in Files: make a vault, move the folder in, remove the originals.
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('vault', { add: ['/Documents/Diary'] }));
    await page.click('#byog-os-vault-new');
    await answer('Mine'); await answer('short'); await answer('correct battery'); await answer('correct batterie'); await answer('correct battery'); await answer('correct battery');
    await page.waitForSelector('#byog-os-win-vault .byog-os-dlg [data-choice="yes"]'); await choose('yes');
    await page.waitForFunction(() => !window.__byogOSFS.exists('/Documents/Diary'));
    assert.deepEqual(await page.$$eval('[data-file]', (l) => l.map((x) => x.getAttribute('data-file'))), ['Diary/day.txt', 'Diary/pic.png']);
    // Edit the text in the vault.
    await page.click('[data-file="Diary/day.txt"]');
    assert.equal(await page.inputValue('.byog-os-vault-text'), 'SECRETWORD one');
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-vault.png' });
    await page.fill('.byog-os-vault-text', 'SECRETWORD two'); await page.click('#byog-os-vault-save');
    await page.waitForFunction(() => document.querySelector('#byog-os-vault-save').disabled);
    // Nothing readable is stored anywhere.
    const stored = await page.evaluate(async () => {
      let all = JSON.stringify(localStorage) + JSON.stringify(sessionStorage);
      for (const d of await indexedDB.databases()) await new Promise((done) => { const q = indexedDB.open(d.name); q.onsuccess = () => { const db = q.result, n = [...db.objectStoreNames]; if (!n.length) { db.close(); done(); return; } const t = db.transaction(n); n.forEach((s) => { t.objectStore(s).getAll().onsuccess = (e) => { all += JSON.stringify(e.target.result); }; }); t.oncomplete = () => { db.close(); done(); }; }; });
      return { all, vault: atob(window.__byogOSFS.get('/Documents/Mine.vault').data.split(',')[1]) };
    });
    assert.ok(!/SECRETWORD|correct battery/.test(stored.all + stored.vault) && !/Diary/.test(stored.vault), 'no readable copy and no passphrase');
    // The desktop lock closes it too.
    await page.evaluate(() => window.BYOG_OS_KERNEL.events.emit('security:lock', {}));
    await page.waitForSelector('[data-vault="/Documents/Mine.vault"]');
    assert.equal(await page.$('[data-file]'), null);
    await page.click('[data-vault="/Documents/Mine.vault"]'); await answer('not the one');
    await page.waitForSelector('#byog-os-win-vault .byog-os-dlg-card >> text=doesn’t fit'); await choose('ok');
    // It opens from Files, and changing the passphrase locks the old one out.
    await page.evaluate(() => window.__byogOSFS.openNode('/Documents/Mine.vault')); await answer('correct battery');
    await page.click('[data-file="Diary/day.txt"]');
    assert.equal(await page.inputValue('.byog-os-vault-text'), 'SECRETWORD two');
    await page.click('#byog-os-win-vault >> text=Change passphrase'); await answer('another staple'); await answer('another staple');
    await page.waitForFunction(() => /new passphrase works/.test(document.querySelector('.byog-os-vault-say').textContent));
    assert.deepEqual(await page.evaluate(async () => { const V = window.BYOG_OS_KERNEL.vault, b = Uint8Array.from(atob(window.__byogOSFS.get('/Documents/Mine.vault').data.split(',')[1]), (c) => c.charCodeAt(0)); return [await V.open(b, 'correct battery').then(() => 1, () => 0), await V.open(b, 'another staple').then(() => 1, () => 0)]; }), [0, 1]);
    // Changed somewhere else meanwhile: both versions stay. Unsaved text asks before the window closes.
    await page.evaluate(() => { const F = window.__byogOSFS, n = F.get('/Documents/Mine.vault'); return F.write(n.path, n.data.slice(0, -8) + 'AAAAAAA=', n.mime); });
    await page.fill('.byog-os-vault-text', 'three');
    await page.click('#byog-os-win-vault .byog-os-winbtn--close'); await choose('yes');
    await page.waitForFunction(() => window.__byogOSFS.exists('/Documents/Mine (my changes).vault') && !document.querySelector('[data-file]'));
    assert.deepEqual(errors, []);
    await ctx.close();
  },
  async 'backup: brings everything back on a fresh browser, with the same ids, and refuses damaged or hostile files'() {
    const a = await device();
    await desktop(a.page);
    const H = 's256-' + 'ab'.repeat(32);
    const snap = (page) => page.evaluate(async (H) => {
      const OS = window.BYOG_OS_KERNEL, l = window.__byogOSFS.all().map((n) => ({ id: n.id, path: n.path, type: n.type, mime: n.mime, data: n.data, mtime: n.mtime, meta: n.meta })).sort((x, y) => (x.path < y.path ? -1 : 1));
      const sc = await window.__byogOSGameShortcuts.sync.all(), save = await window.BYOGBackup.read(H);
      return { l, accent: OS.prefs.get('theme.accent'), dock: OS.prefs.get('dock.position'), sc: sc.map((g) => [g.id, g.name, new TextDecoder().decode(g.bytes)]), save: save && save.entries, layouts: (await OS.desktop.listLayouts()).map((x) => x.name), marks: localStorage.getItem('byog-os-browser-bookmarks-v1'), app: OS.webapps.has('web-mini') };
    }, H);
    await a.page.evaluate(async ([H, app]) => {
      const OS = window.BYOG_OS_KERNEL, F = window.__byogOSFS, png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      await F.mkdir('/Documents/Ünï & co'); await F.create('/Documents/Ünï & co/.DS_Store', '\ufeffodd \ud800 text\r\n', 'text/plain'); await F.create('/Pictures/dot.png', png, 'image/png'); await F.create('/Documents/odd.bin', 'data:application/x;base64,QUJD\n', 'application/x');
      await F.setMeta('/Pictures/dot.png', { tags: ['red'], favorite: true }); await F.create('/Documents/gone.txt', 'bye', 'text/plain'); await F.trash(['/Documents/gone.txt']);
      OS.prefs.set('theme.accent', '#107c10'); OS.prefs.set('dock.position', 'left'); OS.prefs.set('apps.grants', { 'web-mini': { web: true } });
      await window.__byogOSGameShortcuts.sync.put({ id: 'scabc1', name: 'My game', type: 'text/html', created: 5, bytes: new TextEncoder().encode('<h1>g</h1>').buffer }); await window.__byogOSGameShortcuts.sync.all();
      await OS.desktop.saveLayout('Work'); await window.BYOGBackup.write(H, [['level', '7']]);
      localStorage.setItem('byog-os-browser-bookmarks-v1', JSON.stringify([{ label: 'Ex', url: 'https://example.com/' }]));
      localStorage.setItem('byog-account-token', 'TOPSECRET'); localStorage.setItem('byog-os-browser-server-v1', 'TOPSECRET');
      await OS.webapps.ready; await OS.webapps.adopt(app, true);
    }, [H, { m: { id: 'mini', name: 'Mini', version: '1.0', capabilities: ['web'] }, html: '<p>mini</p>', from: { kind: 'market' }, data: { k: 'v' } }]);
    await a.page.reload(); await ready(a.page); await a.page.evaluate(() => window.BYOG_OS_KERNEL.webapps.ready);
    await a.page.waitForFunction(() => { const n = window.__byogOSFS.get('/Desktop/.shortcuts/scabc1.shortcut.json'); return n && n.meta && n.meta.tags; }); // made at start for each game shortcut, its details last
    const was = await snap(a.page);
    // Made in Settings, with a passphrase.
    await a.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:storage'));
    await a.page.click('#byog-os-set-backup'); await a.page.click('.byog-os-dlg [data-choice="seal"]');
    for (let i = 0; i < 2; i++) { await a.page.waitForSelector('.byog-os-dlg input[type=password]'); await a.page.fill('.byog-os-dlg input', 'long enough'); if (i) var got = a.page.waitForEvent('download'); await a.page.click('.byog-os-dlg [data-choice="ok"]'); }
    const file = path.join(os.tmpdir(), 'uiohjo-' + process.pid + '-' + Date.now() + '.byog-backup');
    const d = await got; assert.match(d.suggestedFilename(), /^uiohjo-\d{4}-\d\d-\d\d\.byog-backup$/); await d.saveAs(file);
    const plain = Buffer.from(await a.page.evaluate(async () => Array.from(await window.BYOG_OS_KERNEL.backup.make())));
    assert.ok(!/TOPSECRET/.test(plain.toString('latin1')) && !/dot\.png/.test(fs.readFileSync(file).toString('latin1')), 'no sign-ins inside, and names are encrypted too');
    if (process.platform === 'linux') { fs.writeFileSync(file + '.zip', plain); execFileSync('python3', ['-I', '-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);assert z.testzip() is None;assert z.read("files/Pictures/dot.png")[:4]==b"\\x89PNG"', file + '.zip']); fs.unlinkSync(file + '.zip'); }

    const b = await device();
    await desktop(b.page);
    await b.page.evaluate(() => window.__byogOSFS.create('/Documents/newer.txt', 'only here', 'text/plain'));
    const pickIt = async (page, pass, choice) => {
      await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:storage'));
      await page.setInputFiles('#byog-os-set-backupfile', file);
      await page.waitForSelector('.byog-os-dlg input[type=password]'); await page.fill('.byog-os-dlg input', pass); await page.click('.byog-os-dlg [data-choice="ok"]');
      if (choice) { await page.waitForSelector('.byog-os-dlg [data-choice="replace"]'); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-restore.png' }); await page.click('.byog-os-dlg [data-choice="' + choice + '"]'); await page.waitForSelector('.byog-os-dlg >> text=/Backup restored|with gaps/'); assert.match(await page.textContent('.byog-os-dlg-card'), /Backup restored/); await Promise.all([page.waitForEvent('load'), page.click('.byog-os-dlg [data-choice="ok"]')]); await ready(page); await page.evaluate(() => window.BYOG_OS_KERNEL.webapps.ready); }
    };
    await pickIt(b.page, 'not this one'); await b.page.waitForSelector('.byog-os-dlg >> text=doesn’t fit'); await b.page.click('.byog-os-dlg [data-choice="ok"]');
    await pickIt(b.page, 'long enough', 'replace');
    const now = await snap(b.page);
    assert.deepEqual(now, was);
    assert.ok(now.app && now.l.some((n) => n.path.startsWith('/.trash/')) && now.save[0][1] === '7');
    assert.deepEqual(await b.page.evaluate(() => window.BYOG_OS_KERNEL.prefs.get('apps.grants')), {}, 'permissions do not travel');
    assert.equal(await b.page.evaluate(() => window.BYOG_OS_KERNEL.care.points().length), 1);

    // Added to a desktop that has other things: nothing there changes, and a second time adds nothing.
    const c = await device();
    await desktop(c.page);
    await c.page.evaluate(async () => { const F = window.__byogOSFS; await F.create('/Documents/newer.txt', 'only here', 'text/plain'); await F.create('/Pictures/dot.png', 'another', 'text/plain'); });
    await pickIt(c.page, 'long enough', 'add');
    const seen = () => c.page.evaluate(() => { const F = window.__byogOSFS; return [F.get('/Documents/newer.txt').data, F.get('/Pictures/dot.png').data, F.get('/Pictures/dot (backup).png').mime, F.all().length, window.BYOG_OS_KERNEL.prefs.get('theme.accent')]; });
    const first = await seen(); assert.deepEqual([first[0], first[1], first[2], first[4]], ['only here', 'another', 'image/png', '']);
    await pickIt(c.page, 'long enough', 'add');
    assert.deepEqual(await seen(), first);

    // Damaged and hostile ones change nothing.
    const bad = await c.page.evaluate(async (bytes) => {
      const B = window.BYOG_OS_KERNEL.backup, Z = window.BYOGZip, good = new Uint8Array(bytes), e = (t) => new TextEncoder().encode(t), before = JSON.stringify(window.__byogOSFS.all()).length;
      const tell = async (x) => { try { await B.read(x); return 'accepted'; } catch (err) { return err.message; } };
      const made = (files, more) => Z.write([{ name: 'manifest.json', data: e('{"format":"uiohjo-os-backup","version":1}') }, { name: 'files.json', data: e(JSON.stringify(files)) }, { name: 'x', data: e('x') }].concat(more || [])).then(tell);
      const root = { id: 'r', path: '/', type: 'dir' }, flipped = good.slice(); flipped[Math.floor(good.length / 3)] ^= 1;
      const out = [await tell(flipped), await tell(good.slice(0, good.length - 40)), await tell(e('hello')), await made([root, { id: 'a', path: '/../x', type: 'file', at: 'x' }]), await made([root, { id: 'a', path: '/a/b', type: 'file', at: 'x' }]), await made([root, { id: 'a', path: '/a', type: 'file', at: 'nope' }]), await made([root, { id: 'r', path: '/a', type: 'dir' }])];
      const ok = await Z.write([{ name: 'manifest.json', data: e('{"format":"uiohjo-os-backup","version":1}') }, { name: 'files.json', data: e(JSON.stringify([root])) }, { name: 'settings.json', data: e(JSON.stringify({ local: { 'apps.grants': { x: 1 }, 'security.quiet': 0 }, synced: { 'desktop.wallpaperGradient': 'url(https://evil.example/x)' }, icons: { a: ['1px;', 2], files: [1, 2] } })) }, { name: 'bookmarks.json', data: e('[{"label":"x","url":"javascript:alert(1)"}]') }]).then((x) => B.read(x));
      return { out, ok, same: before === JSON.stringify(window.__byogOSFS.all()).length };
    }, Array.from(plain));
    for (const m of bad.out) assert.match(m, /damaged|missing|isn.t|not a valid/);
    assert.ok(bad.same);
    assert.deepEqual([bad.ok.settings.local, bad.ok.settings.synced, bad.ok.settings.icons, bad.ok.bookmarks], [{}, {}, { files: [1, 2] }, []]);
    fs.unlinkSync(file);
    for (const x of [a, b, c]) { assert.deepEqual(x.errors, []); await x.ctx.close(); }
  },
  async 'accounts: another account on the same browser gets none of the first one’s files, and loses none of its own'() {
    const api = makeApi(), a = await device(DESKTOP, api), page = a.page;
    const who = async (path_, name) => {
      await page.goto(SITE + '/?classic');
      await page.evaluate(async ([u, name]) => { const r = await fetch(u, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: name, password: 'password-1' }) }); if (!r.ok) throw new Error(await r.text()); }, [API + path_, name]);
      await desktop(page);
    };
    const synced = () => page.waitForFunction(() => /Last synced/.test(window.__byogOSSync.status()));
    const sync = async () => { await synced(); await page.evaluate(async () => { await window.__byogOSSync.now(); await window.__byogOSSync.now(); }); await page.waitForTimeout(500); await page.evaluate(() => window.__byogOSSync.now()); };
    const cloud = () => page.evaluate(async (u) => (await (await fetch(u, { credentials: 'include' })).json()).items.filter((i) => !i.deleted && i.kind === 'file' && /\.txt$/.test(i.key) && !/Welcome/.test(i.key)).map((i) => i.key).sort(), API + '/desktop');
    const here = () => page.evaluate(() => window.__byogOSFS.all().filter((n) => /\.txt$/.test(n.path) && !/Welcome/.test(n.path)).map((n) => n.path).sort());
    await who('/signup', 'alice'); await synced();
    await page.evaluate(async () => { await window.__byogOSFS.create('/Documents/a1.txt', 'a', 'text/plain'); await window.__byogOSFS.create('/Documents/a2.txt', 'a', 'text/plain'); window.BYOG_OS_KERNEL.prefs.set('theme.accent', '#107c10'); });
    await sync(); assert.deepEqual(await cloud(), ['/Documents/a1.txt', '/Documents/a2.txt']);
    // Bob keeps what is here. Bob deletes a file of Alice and makes one.
    await who('/signup', 'bob');
    await page.waitForSelector('#byog-os-ask [data-choice="both"]'); assert.ok(!/alice/i.test(await page.textContent('#byog-os-ask')));
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-move.png' });
    await page.click('#byog-os-ask [data-choice="both"]'); await synced();
    await page.evaluate(async () => { await window.__byogOSFS.create('/Documents/b1.txt', 'b', 'text/plain'); await window.__byogOSFS.removeMany(['/Documents/a2.txt']); });
    await sync(); assert.deepEqual(await cloud(), ['/Documents/b1.txt']);
    // Alice comes back: Bob's file does not reach her account, and hers is not deleted there.
    await who('/login', 'alice');
    await page.click('#byog-os-ask [data-choice="both"]'); await sync();
    assert.deepEqual(await cloud(), ['/Documents/a1.txt', '/Documents/a2.txt']); assert.deepEqual(await here(), ['/Documents/a1.txt', '/Documents/a2.txt', '/Documents/b1.txt']);
    // Bob again, now only with what is Bob's. An unsaved file stays.
    await who('/login', 'bob');
    await page.click('#byog-os-ask [data-choice="mine"]'); await sync();
    assert.deepEqual(await cloud(), ['/Documents/b1.txt']); assert.deepEqual(await here(), ['/Documents/b1.txt']);
    assert.equal(await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.get('theme.accent')), '');
    assert.equal(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('byog-os-sync:')).join()), 'byog-os-sync:bob');
    await who('/login', 'alice'); await page.click('#byog-os-ask [data-choice="both"]'); await sync();
    assert.deepEqual(await cloud(), ['/Documents/a1.txt', '/Documents/a2.txt']); assert.equal(await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.get('theme.accent')), '#107c10');
    assert.deepEqual(a.errors, []);
    await a.ctx.close();
  },
  async 'accounts: signing out can keep the desktop here or remove it, and a deleted account leaves its files alone'() {
    const api = makeApi(), a = await device(DESKTOP, api), page = a.page;
    const who = async (path_, name) => {
      await page.goto(SITE + '/?classic');
      await page.evaluate(async ([u, name]) => { const r = await fetch(u, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: name, password: 'password-1' }) }); if (!r.ok) throw new Error(await r.text()); }, [API + path_, name]);
      await desktop(page); await page.waitForFunction(() => /Last synced/.test(window.__byogOSSync.status()));
    };
    // The window opens and scrolls first. After that, pressing must not move it.
    const still = (sel) => page.waitForFunction((sel) => { const e = document.querySelector(sel), r = e && e.getBoundingClientRect(), t = r && r.height ? r.top + '/' + r.left : ''; if (!t || t !== window.wasAt || document.getAnimations().some((a) => a.effect.target && a.effect.target.id === 'byog-os-win-portal' && a.playState === 'running')) { window.wasAt = t; window.since = Date.now(); } return Date.now() - window.since > 400; }, sel, { polling: 50 });
    const out = async (sel = '.byog-account-signout') => { await page.click('#byog-os-account-chip'); await still(sel); const at = await page.locator(sel).boundingBox(); await page.click(sel); await page.waitForSelector('#byog-os-ask .byog-os-dlg-card'); assert.deepEqual(await page.locator(sel).boundingBox(), at); };
    const has = (p) => page.evaluate((p) => window.__byogOSFS.exists(p), p);
    await who('/signup', 'carol');
    await page.evaluate(() => window.__byogOSFS.create('/Documents/c.txt', 'c', 'text/plain'));
    await out(); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-out.png' });
    await page.click('#byog-os-ask [data-choice="cancel"]'); assert.ok(await page.evaluate(() => window.BYOGAccounts.user()), 'still signed in');
    await page.click('.byog-account-signout'); await page.click('#byog-os-ask [data-choice="keep"]');
    await page.waitForFunction(() => !window.BYOGAccounts.user()); assert.ok(await has('/Documents/c.txt'));
    // Remove: what the account does not have is named first.
    await who('/login', 'carol');
    await page.evaluate(() => localStorage.setItem('byog-os-browser-bookmarks-v1', '[{"label":"x","url":"https://example.com/"}]'));
    await out(); await page.click('#byog-os-ask [data-choice="remove"]');
    await page.waitForSelector('#byog-os-ask [data-choice="yes"]');
    const text = await page.textContent('#byog-os-ask'); assert.match(text, /bookmarks/); assert.ok(!/c\.txt|isn.t synced/.test(text), text);
    await Promise.all([page.waitForEvent('load'), page.click('#byog-os-ask [data-choice="yes"]')]);
    await desktop(page); await page.waitForTimeout(300);
    assert.ok(!(await has('/Documents/c.txt'))); assert.ok(!(await page.evaluate(() => window.BYOGAccounts.user() || JSON.stringify(localStorage).includes('carol'))));
    await who('/login', 'carol'); assert.ok(await has('/Documents/c.txt'), 'the account kept it');
    // Deleting the account: the files here stay, and belong to whoever signs in next.
    await page.click('#byog-os-account-chip'); await still('.byog-account-signoutall'); await page.click('#byog-account-panel >> text=Delete account');
    await page.fill('.byog-account-deleteform input[type=password]', 'password-1'); await page.check('.byog-account-deleteform input[type=checkbox]'); await page.click('.byog-account-deletesubmit');
    await page.waitForFunction(() => !window.BYOGAccounts.user());
    assert.ok(await has('/Documents/c.txt')); assert.equal(await page.evaluate(() => localStorage.getItem('byog-os-sync-owner')), null);
    await who('/signup', 'dave'); assert.equal(await page.$('#byog-os-ask'), null); assert.ok(await has('/Documents/c.txt'));
    assert.deepEqual(a.errors, []);
    await a.ctx.close();
  },
  async 'accounts: signed-in devices are listed, and one can be signed out from another'() {
    const api = makeApi(), a = await device(DESKTOP, api), b = await device(devices['iPhone 13'], api), join = (page, path) => page.evaluate((path) => window.BYOGAccounts.request(path, 'POST', { username: 'erin', password: 'password-1' }).then((r) => { if (!r.ok) throw new Error(r.data.error); }), path);
    await desktop(a.page); await join(a.page, '/signup'); await desktop(a.page);
    await desktop(b.page); await join(b.page, '/login'); await desktop(b.page);
    await b.page.waitForFunction(() => /Last synced/.test(window.__byogOSSync.status()));
    await b.page.evaluate(() => window.__byogOSFS.create('/Documents/phone.txt', 'p', 'text/plain'));
    const L = '#byog-os-win-settings .byog-safe-device';
    await a.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Signed-in devices'));
    await a.page.waitForFunction((s) => document.querySelectorAll(s).length === 2, L);
    const t = await a.page.locator(L).allTextContents();
    assert.match(t[0], /Chrome on \w+This device/); assert.match(t[1], /Safari on iPhoneLast used today/);
    if (process.env.SHOT) await a.page.screenshot({ path: process.env.SHOT + '-devices.png' });
    await a.page.click(L + ' button');
    await a.page.waitForFunction((s) => document.querySelectorAll(s).length === 1, L);
    assert.match(await a.page.textContent('#byog-os-win-settings .byog-safe [role=status]'), /Safari on iPhone was signed out/);
    // The phone finds out at its next contact, keeps its files and is told why.
    await b.page.evaluate(() => window.__byogOSSync.now().catch(() => {}));
    await b.page.waitForFunction(() => !window.BYOGAccounts.user() && window.BYOG_OS_KERNEL.notify.list().some((n) => n.title === 'You were signed out'));
    assert.ok(await b.page.evaluate(() => window.__byogOSFS.exists('/Documents/phone.txt')));
    assert.ok(await a.page.evaluate(() => window.BYOGAccounts.user()), 'this device stays signed in');
    await b.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Signed-in devices'));
    await b.page.waitForSelector('#byog-os-win-settings .byog-safe:has-text("Sign in to use this.")');
    if (process.env.SHOT) await b.page.screenshot({ path: process.env.SHOT + '-ended.png' });
    assert.deepEqual([a.errors, b.errors], [[], []]);
    await a.ctx.close(); await b.ctx.close();
  },
  async 'accounts: a recovery code sets a new password, on the page and on the desktop'() {
    const api = makeApi(), a = await device({ ...devices['iPhone 13'] }, api), page = a.page;
    // A new account on the classic page goes straight to its codes.
    await page.goto(SITE + '/?classic'); await page.click('#byog-account-btn');
    assert.ok(await page.isVisible('.byog-account-forgot'));
    await page.click('text=New here?'); assert.ok(!(await page.isVisible('.byog-account-forgot')));
    await page.fill('.byog-account-form input[name=username]', 'Finn'); await page.fill('.byog-account-form input[name=password]', 'password-1'); await page.click('.byog-account-submit');
    const C = '.byog-account-sub ';
    await page.fill(C + 'input', 'not the one'); await page.click(C + 'button[type=submit]'); await page.waitForSelector(C + '[role=alert]:has-text("Password is wrong")');
    await page.fill(C + 'input', 'password-1'); await page.click(C + 'button[type=submit]');
    await page.waitForSelector(C + '.byog-safe-codes li');
    const codes = await page.locator(C + '.byog-safe-codes li').allTextContents(); assert.equal(codes.length, 10);
    if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-codes.png' });
    const [file] = await Promise.all([page.waitForEvent('download'), page.click(C + 'button:text("Save as a file")')]);
    const saved = fs.readFileSync(await file.path(), 'utf8'); assert.ok(codes.every((c) => saved.includes(c)) && saved.includes('Finn'));
    assert.ok(!(await page.evaluate((c) => JSON.stringify(localStorage).includes(c), codes[0])), 'codes are not stored');
    await page.click(C + 'button:text("I saved them")'); await page.waitForSelector(C + ':text("You have 10 of 10 codes left")');
    // Another device, on the desktop's sign-in screen, without the password.
    const b = await device(DESKTOP, api), p2 = b.page;
    await p2.goto(SITE + '/?classic'); await p2.click('#byog-account-btn'); await p2.fill('.byog-account-form input[name=username]', 'finn'); await p2.click('.byog-account-forgot');
    const R = '.byog-account-recoverform ';
    assert.equal(await p2.inputValue(R + 'input[autocomplete=username]'), 'finn');
    await p2.fill(R + 'input[autocomplete=off]', 'AAAA-AAAA-AAAA-AAAA'); await p2.fill(R + 'input[type=password]', 'password-2'); await p2.keyboard.press('Enter');
    await p2.waitForSelector(R + '[role=alert]:has-text("match")');
    if (process.env.SHOT) await p2.screenshot({ path: process.env.SHOT + '-recover.png' });
    await p2.fill(R + 'input[autocomplete=off]', codes[3].toLowerCase().replace(/-/g, ' ')); await p2.keyboard.press('Enter');
    await p2.waitForFunction(() => window.BYOGAccounts.user() && window.BYOGAccounts.user().username === 'Finn');
    assert.ok(!(await p2.isVisible(R)));
    await page.evaluate(() => window.BYOGAccounts.request('/recovery')); await page.waitForFunction(() => !window.BYOGAccounts.user()); // the first device was signed out
    assert.match(await page.textContent('.byog-account-form [role=alert]'), /signed out/);
    // Settings on the desktop: nine left, and new codes replace them.
    await desktop(p2); await p2.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Recovery codes'));
    const D = '#byog-os-win-settings .byog-safe-form ';
    await p2.waitForSelector(D + ':text("You have 9 of 10 codes left")');
    await p2.fill(D + 'input', 'password-2'); await p2.keyboard.press('Enter'); await p2.waitForSelector('#byog-os-win-settings .byog-safe-codes li');
    await p2.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'page:system')); await p2.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Recovery codes'));
    assert.equal(await p2.locator('#byog-os-win-settings .byog-safe-codes li').count(), 10, 'still there until the person is done');
    if (process.env.SHOT) await p2.screenshot({ path: process.env.SHOT + '-codes2.png' });
    assert.ok(!(await p2.evaluate((u) => window.BYOGAccounts.request('/recover', 'POST', { username: 'finn', code: u, newPassword: 'password-3' }).then((r) => r.ok), codes[4])), 'the old set is gone');
    assert.deepEqual([a.errors, b.errors], [[], []]);
    await a.ctx.close(); await b.ctx.close();
  },
  async 'workspaces: programs, files, tabs, positions and desktops come back, also after a reload'() {
    const { ctx, page, errors } = await device(); await desktop(page);
    const id = await page.evaluate(async () => {
      const OS = window.BYOG_OS_KERNEL, W = OS.wm, F = window.__byogOSFS, wait = (ms) => new Promise((r) => setTimeout(r, ms));
      await F.create('/Documents/plan.txt', 'the plan', 'text/plain'); await F.mkdir('/Documents/Trip');
      OS.registry.open('editor', { path: '/Documents/plan.txt' }); OS.registry.open('calculator'); await wait(300);
      W.snap('editor', 'left', { assist: false }); W.toggleMax('calculator');
      const two = W.createWorkspace('Trip work'); W.switchWorkspace(two.id);
      OS.registry.open('files', { tabs: [{ path: '/Pictures' }, { path: '/Documents/Trip' }, { view: '/Trash' }], tab: 1 }); await wait(300);
      W.applyWindowState(W.getWindow('files'), { rx: 0.25, ry: 0.1, rw: 0.5, rh: 0.5 });
      const w = OS.workspaces.save('Holiday'); window.__box = (({ offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height }) => ({ x, y, width, height }))(W.getWindow('files').frame);
      sessionStorage.setItem('box', JSON.stringify(window.__box)); await F.move('/Documents/plan.txt', '/Documents/better plan.txt'); return w.id;
    });
    await page.evaluate(() => { const OS = window.BYOG_OS_KERNEL; OS.registry.open('about'); OS.registry.open('news'); });
    const check = async () => {
      await page.evaluate((x) => window.BYOG_OS_KERNEL.workspaces.restore(x), id); await page.waitForTimeout(700);
      const r = await page.evaluate(() => { const OS = window.BYOG_OS_KERNEL, W = OS.wm; return {
        spaces: W.listWorkspaces().map((s) => [s.name, s.windowCount, s.active]), open: W.listWindows({ open: true }).map((w) => w.id).sort(), tabs: W.getWindow('files').where(), snap: W.getWindow('editor').snapZone, max: W.getWindow('calculator').max,
        text: document.querySelector('#byog-os-win-editor textarea').value, where: W.getWindow('editor').where(), box: (({ offsetLeft: x, offsetTop: y, offsetWidth: width, offsetHeight: height }) => ({ x, y, width, height }))(W.getWindow('files').frame), was: JSON.parse(sessionStorage.getItem('box')), hidden: [W.getWindow('editor').frame.hidden, W.getWindow('files').frame.hidden] }; });
      assert.deepEqual(r.spaces, [['Desktop 1', 2, false], ['Trip work', 1, true]]); assert.deepEqual(r.open, ['calculator', 'editor', 'files']);
      assert.deepEqual(r.tabs, { tabs: [{ path: '/Pictures' }, { path: '/Documents/Trip' }, { view: '/Trash' }], tab: 1 });
      assert.equal(r.snap, 'left'); assert.equal(r.max, true); assert.equal(r.text, 'the plan'); assert.equal(r.where.path, '/Documents/better plan.txt'); assert.deepEqual(r.hidden, [true, false]);
      for (const k of ['x', 'y', 'width', 'height']) assert.ok(Math.abs(r.box[k] - r.was[k]) < 3, k + ' ' + r.box[k] + ' ' + r.was[k]);
    };
    await check();
    // New desktops after a reload do not reuse an id (they did once)
    await desktop(page); assert.equal(await page.evaluate(() => { const W = window.BYOG_OS_KERNEL.wm; W.createWorkspace(); const l = W.listWorkspaces().map((s) => s.id); return new Set(l).size === l.length; }), true);
    await check();
    // Unsaved text is asked about, and staying is respected
    await page.evaluate((x) => { const OS = window.BYOG_OS_KERNEL, v = OS.workspaces.list().find((w) => w.id === x); v.space.desktops.forEach((d) => { d.windows = d.windows.filter((w) => w.app === 'files'); }); OS.wm.switchWorkspace(OS.wm.listWorkspaces()[0].id); const t = document.querySelector('#byog-os-win-editor textarea'); t.value = 'changed'; t.dispatchEvent(new Event('input')); window.__p = OS.workspaces.open(v.space); }, id);
    assert.deepEqual((await page.evaluate(() => window.__p)).kept.length, 1); assert.equal(await page.evaluate(() => document.querySelector('#byog-os-win-editor textarea').value), 'changed');
    assert.deepEqual(await page.evaluate(() => window.BYOG_OS_KERNEL.workspaces.clean({ active: 99, desktops: [{ name: '<b>', windows: [{ app: '../x' }, { app: 'files', rx: 'a', rw: 1e9, tabs: [{ file: {} }] }, null] }] }).desktops[0].windows), [{ app: 'files', rx: 0.1, ry: 0.1, rw: 1, rh: 0.6, max: false, min: false, top: false, tabs: [{ file: null }], tab: 0 }]);
    assert.deepEqual(errors, []); await ctx.close();
  },
  async 'desktop styles: every style keeps the open windows, and there is a way back'() {
    const { ctx, page, errors } = await device(); await desktop(page);
    await page.evaluate(() => { const OS = window.BYOG_OS_KERNEL; OS.registry.open('calculator'); OS.registry.open('editor'); const t = document.querySelector('#byog-os-win-editor textarea'); t.value = 'still here'; OS.registry.open('settings', 'Desktop style'); });
    for (const s of ['floating', 'overview', 'tiling', 'taskbar']) {
      await page.evaluate((x) => document.querySelector('.byog-os-style[data-style="' + x + '"]').click(), s); await page.waitForTimeout(400);
      const r = await page.evaluate(() => { const OS = window.BYOG_OS_KERNEL, i = OS.launcher.dockInsets(), W = OS.wm.listWindows({ open: true }); return { style: OS.workspaces.style(), text: document.querySelector('#byog-os-win-editor textarea').value, open: W.length, pressed: document.querySelector('.byog-os-style[aria-pressed="true"]').getAttribute('data-style'), pos: OS.prefs.get('dock.position'), boxes: W.map((w) => { const b = w.frame.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map(Math.round); }), i }; });
      assert.deepEqual([r.style, r.pressed, r.open, r.text], [s, s, 3, 'still here']);
      if (s === 'overview') { assert.equal(r.pos, 'left'); assert.equal(await page.evaluate(() => { const D = document.querySelector('#byog-os-dock').getBoundingClientRect(); return [...document.querySelectorAll('#byog-os-dock svg')].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.left < D.left - 1 || b.right > D.right + 1); }).length; }), 0, 'a symbol sticks out of the dock'); await page.mouse.move(300, 300); await page.mouse.move(1, 1); await page.waitForSelector('#byog-os-taskview:not([hidden]), .byog-os-taskview:not([hidden])'); await page.evaluate(() => window.BYOG_OS_KERNEL.wm.closeTaskView()); }
      if (s === 'tiling') { const b = r.boxes; for (let x = 0; x < 3; x++) for (let y = x + 1; y < 3; y++) assert.ok(b[x][2] <= b[y][0] + 2 || b[y][2] <= b[x][0] + 2 || b[x][3] <= b[y][1] + 2 || b[y][3] <= b[x][1] + 2, 'overlap ' + JSON.stringify(b)); }
    }
    await page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('dock.size', 'large')); assert.equal(await page.evaluate(() => window.BYOG_OS_KERNEL.workspaces.style()), '');
    await page.evaluate(() => { const w = window.BYOG_OS_KERNEL.workspaces; w.useStyle('tiling'); w.undoStyle(); }); assert.deepEqual(await page.evaluate(() => { const p = window.BYOG_OS_KERNEL.prefs; return [p.get('dock.size'), p.get('dock.style'), p.get('wm.autoTile')]; }), ['large', 'taskbar', false]);
    assert.deepEqual(errors, []); await ctx.close();
  },
  async 'layouts: a file brings back the desktop, and a bad one brings nothing dangerous'() {
    const { ctx, page, errors } = await device(); await desktop(page);
    const text = await page.evaluate(async () => {
      const OS = window.BYOG_OS_KERNEL; OS.desktop.addWidget('sticky'); OS.desktop.setWallpaper({ mode: 'solid', solid: '#123456' }); OS.prefs.set('desktop.wallpaperSolid', '#123456'); OS.workspaces.useStyle('floating'); OS.registry.open('calculator'); await new Promise((r) => setTimeout(r, 300));
      await OS.workspaces.saveLayout('Mine', true); const l = (await OS.desktop.listLayouts()).find((x) => x.name === 'Mine'); const t = OS.workspaces.layoutFile(l);
      OS.workspaces.useStyle('taskbar'); OS.prefs.set('desktop.widgets', []); OS.prefs.set('desktop.wallpaperSolid', '#ffffff'); window.__byogOSDesk.close('calculator'); await OS.desktop.deleteLayout('Mine'); return t;
    });
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Desktop layouts')); await page.setInputFiles('#byog-os-set-layoutfile', { name: 'm.layout.json', mimeType: 'application/json', buffer: Buffer.from(text) });
    await page.click('[aria-label="Use: Mine"]'); await page.waitForFunction(() => { const OS = window.BYOG_OS_KERNEL; return OS.workspaces.style() === 'floating' && OS.prefs.get('desktop.widgets').length === 1 && OS.prefs.get('desktop.wallpaperSolid') === '#123456' && OS.wm.getWindow('calculator').open; });
    const bad = await page.evaluate((t) => { const o = JSON.parse(t), R = window.BYOG_OS_KERNEL.workspaces.readLayout; o.desktop.wallpaperGradient = 'url(https://evil.example/x)'; o.desktop.__proto__x = 1; o.desktop.iconSize = 'huge'; o.shell['theme'] = 'pink'; o.shell['dock.position'] = 'middle'; o.wall = { type: 'gradient', css: 'url(https://evil.example)' }; o.dock.pinned = ['files', '<x>', 5]; const r = R(JSON.stringify(o)); let n = 0; for (const x of ['', '{}', '[]', '{"format":"uiohjo-os-layout","formatVersion":2,"desktop":{}}']) try { R(x); } catch (e) { n++; } return { g: r.desktop.wallpaperGradient, s: r.desktop.iconSize, x: '__proto__x' in r.desktop, shell: [r.shell.theme, r.shell['dock.position']], wall: r.wall, pinned: r.dock.pinned, n }; }, text);
    assert.deepEqual([bad.g, bad.s, bad.x, bad.shell, bad.wall, bad.pinned, bad.n], [undefined, undefined, false, [undefined, undefined], undefined, ['files'], 4]);
    assert.deepEqual(errors, []); await ctx.close();
  },
  async 'crash log: problems are kept without names, survive a reload and can be exported'() {
    const { ctx, page } = await device(); await desktop(page);
    await page.evaluate(() => { setTimeout(() => { throw new Error('No room for "my secret.txt" at https://x.example/private in /Documents/diary.txt'); }, 0); Promise.reject(new Error('Second problem')); for (let i = 0; i < 5; i++) setTimeout(() => { throw new Error('Again'); }, 5); });
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.crash.list().some((x) => x.times === 5));
    await page.evaluate(() => { const OS = window.BYOG_OS_KERNEL; OS.crash.note('calculator', new Error('Could not start')); });
    await page.waitForTimeout(400); await desktop(page);
    const t = await page.evaluate(() => window.BYOG_OS_KERNEL.crash.text());
    for (const x of ['Second problem', 'Again', '×5', 'Could not start', '(calculator)', 'No room for (name) at (address)']) assert.ok(t.includes(x), x + ' in ' + t);
    assert.ok(!/secret|example|diary/.test(t), t);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('monitor', { page: 'Problems' })); const W = '#byog-os-win-monitor ';
    const [d] = await Promise.all([page.waitForEvent('download'), page.click(W + 'button:text-is("Export")')]); const file = await streamText(d); assert.ok(file.includes('Second problem') && file.includes('Uiohjo OS report')); assert.ok(!/secret|diary/.test(file));
    await page.click(W + 'button:text-is("Empty")'); await page.waitForTimeout(100); assert.equal(await page.evaluate(() => localStorage.getItem('byog-os-crashes')), null); await ctx.close();
  },
  async 'developer tools: files, settings, programs, events and a console that can reach nothing'() {
    const { ctx, page, errors } = await device(); await desktop(page); const W = '#byog-os-win-devtools ', tab = (n) => page.click(W + '.byog-os-toolbar button:text-is("' + n + '")');
    await page.evaluate(async () => { await window.__byogOSFS.create('/Documents/<img src=x onerror=boom()>.txt'.replace(/[<>]/g, '_'), '<b>hi</b>', 'text/plain'); window.BYOG_OS_KERNEL.registry.open('devtools'); });
    await page.fill(W + 'input[type=search]', 'onerror'); await page.click(W + '.byog-os-pw-link'); const id = await page.evaluate(() => window.__byogOSFS.all().find((n) => /onerror/.test(n.path)).id); const more = await page.textContent(W + 'pre'); assert.ok(more.includes(id) && more.includes('<b>hi</b>'));
    await tab('Settings'); await page.fill(W + 'input[type=search]', 'dock.style'); await page.click(W + '.byog-os-pw-link'); assert.match(await page.textContent(W + 'pre'), /"value": "taskbar"/);
    await page.evaluate(() => window.BYOG_OS_KERNEL.launcher.setDockStyle('compact')); await page.waitForFunction((w) => /"value": "compact"/.test(document.querySelector(w + 'pre').textContent), W);
    await tab('Programs'); await page.fill(W + 'input[type=search]', 'calculator'); await page.click(W + '.byog-os-pw-link'); assert.match(await page.textContent(W + 'pre'), /Calculator/);
    await tab('Sync'); assert.match(await page.textContent(W + '.byog-os-pw-body'), /not signed in/);
    await tab('Events'); await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('calculator')); await page.waitForFunction((w) => /window:open/.test(document.querySelector(w + '.byog-os-pw-log').textContent), W);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('devtools')); await tab('Console');
    const run = async (code, want) => { await page.fill(W + '.byog-os-pw-ask input', code); await page.press(W + '.byog-os-pw-ask input', 'Enter'); await page.waitForFunction(([w, t]) => document.querySelector(w + '.byog-os-pw-log').textContent.includes(t), [W, want]); };
    await run('2 ** 40', '1099511627776'); await run('var a = { b: [1, "x"] }; a', '{b: [1, "x"]}'); await run('console.warn("careful"); null', 'careful'); await run('nope.nope', 'nope is not defined');
    await run('try { parent.document.title } catch (e) { "blocked: " + e.name }', 'blocked: SecurityError'); await run('try { localStorage.length } catch (e) { "store " + e.name }', 'store SecurityError'); await run('fetch("https://example.com/").then(() => "sent", () => "no network")', 'no network');
    assert.equal(await page.getAttribute(W + 'iframe', 'sandbox'), 'allow-scripts'); await page.click('#byog-os-win-devtools .byog-os-wbtn--close, #byog-os-win-devtools [aria-label^="Close"]'); await page.waitForTimeout(300); assert.equal(await page.locator(W + 'iframe').count(), 0);
    assert.deepEqual(errors.filter((e) => !/Content Security Policy|violates|Refused/.test(e)), []); await ctx.close();
  },
  async 'system monitor: programs, resources and requests'() {
    const { ctx, page, errors } = await device(); await desktop(page); const W = '#byog-os-win-monitor ', tab = (n) => page.click(W + '.byog-os-toolbar button:text-is("' + n + '")');
    await page.evaluate(() => { const r = window.BYOG_OS_KERNEL.registry; r.open('calculator'); r.open('monitor'); });
    await page.click(W + '[aria-label="Close Calculator"]'); await page.waitForFunction((w) => !document.querySelector(w + '[aria-label="Close Calculator"]') && !window.BYOG_OS_KERNEL.wm.getWindow('calculator').open, W);
    await page.click(W + '[aria-label="Turn off File index"]'); assert.equal(await page.evaluate(() => window.BYOG_OS_KERNEL.tasks.on('index')), false); await page.click(W + '[aria-label="Turn on File index"]');
    await tab('Resources'); await page.waitForFunction((w) => /pictures a second/.test(document.querySelector(w + 'dl').textContent) && /allows/.test(document.querySelector(w + 'dl').textContent), W);
    await tab('Network'); const t = await page.textContent(W + '.byog-os-pw-table'); assert.match(t, /byog-os\.js/); assert.ok(!t.includes('?v=')); assert.match(await page.textContent(W + '.byog-os-pw-body > p'), /Online.*requests to/);
    assert.deepEqual(errors, []); await ctx.close();
  },
  async 'file check: right checksums, what changed, copies, search from the index, and a smooth screen'() {
    const { ctx, page, errors } = await device(); await desktop(page); const W = '#byog-os-win-filecheck ';
    const { createHash } = await import('node:crypto'), sha = (b) => createHash('sha256').update(b).digest('hex'), odd = 'é😀'.repeat(150001), bin = Buffer.from(Array.from({ length: 700001 }, (_, i) => (i * 7) % 256));
    const got = await page.evaluate(async ([odd, b64]) => { const F = window.__byogOSFS, I = window.BYOG_OS_KERNEL.index; await F.create('/Documents/odd.txt', odd, 'text/plain'); await F.create('/Pictures/bin.png', 'data:image/png;base64,' + b64, 'image/png'); await F.create('/Documents/none.txt', '', 'text/plain'); await F.create('/Documents/copy.txt', odd, 'text/plain'); await F.create('/Documents/find me.txt', 'the walrus sings', 'text/plain'); const all = await I.hashes(), one = async (p) => [await I.hashOf(F.get(p)), all[F.get(p).id]]; return [await one('/Documents/odd.txt'), await one('/Pictures/bin.png'), await one('/Documents/none.txt'), I.state().worker]; }, [odd, bin.toString('base64')]);
    assert.deepEqual(got, [[sha(odd), sha(odd)], [sha(bin), sha(bin)], [sha(''), sha('')], true]);
    await page.waitForFunction(() => window.BYOG_OS_KERNEL.index.fresh()); assert.deepEqual(await page.evaluate(async () => (await window.BYOG_OS_KERNEL.index.search('WALRUS')).map((x) => [window.__byogOSFS.getById(x.id).path, x.at])), [['/Documents/find me.txt', 4]]);
    await page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('filecheck', { path: '/Pictures/bin.png' })); await page.waitForFunction(([w, x]) => document.querySelector(w + '.byog-os-pw-hash').textContent === x, [W, sha(bin)]);
    await page.fill(W + '.byog-os-pw-field input', 'SHA256: ' + sha(bin).toUpperCase()); assert.match(await page.textContent(W + '.byog-os-pw-verdict'), /It matches/); await page.fill(W + '.byog-os-pw-field input', sha('x')); assert.match(await page.textContent(W + '.byog-os-pw-verdict'), /does not match/);
    const press = (n) => page.click(W + 'button:text-is("' + n + '")'), says = (re) => page.waitForFunction(([w, r]) => new RegExp(r).test(document.querySelector(w + '.byog-os-pw-say').textContent), [W, re]);
    await press('Check my files'); await says('Nothing to compare'); await press('Remember how my files are now'); await says('Remembered'); await press('Check my files'); await says('Nothing else changed');
    await page.evaluate(async () => { const F = window.__byogOSFS; await new Promise((r) => setTimeout(r, 20)); await F.write('/Documents/find me.txt', 'a seal', 'text/plain'); await F.remove('/Documents/none.txt'); await F.create('/Documents/new.txt', 'n', 'text/plain'); await F.move('/Pictures/bin.png', '/Pictures/moved.png'); const n = F.get('/Documents/copy.txt'); await F.commit([Object.assign({}, n, { data: 'flipped' })], []); });
    await press('Check my files'); await says('exactly as on'); const body = await page.textContent(W + '.byog-os-pw-body');
    assert.match(body, /Different, but not edited here \(1\)[^]*copy\.txt[^]*Missing \(1\)[^]*none\.txt[^]*Edited since \(1\)[^]*find me\.txt[^]*New \(1\)[^]*new\.txt/); assert.ok(!body.includes('moved.png'));
    // Frames while about 24 MB in 400 files is read: the page's own work must fit well inside one picture (16 ms)
    const f = await page.evaluate(async () => {
      const F = window.__byogOSFS, OS = window.BYOG_OS_KERNEL, puts = []; const text = 'lorem ipsum dolor '.repeat(3300), big = btoa('x'.repeat(3e6)); for (let i = 0; i < 400; i++) puts.push({ id: 'bench' + i, path: '/Documents/b' + i + '.txt', type: 'file', mime: 'text/plain', data: text + i, mtime: 1 }); puts.push({ id: 'benchbig', path: '/Pictures/big.png', type: 'file', mime: 'image/png', data: 'data:image/png;base64,' + big, mtime: 1 }); await F.commit(puts, []); await new Promise((r) => setTimeout(r, 600));
      const watch = () => { const gaps = []; let last = performance.now(), on = true; (function tick() { requestAnimationFrame(() => { const n = performance.now(); gaps.push(n - last); last = n; if (on) tick(); }); })(); return () => { on = false; gaps.sort((a, b) => a - b); return { n: gaps.length, mid: gaps[gaps.length >> 1], p95: gaps[Math.floor(gaps.length * 0.95)], max: gaps[gaps.length - 1] }; }; };
      const end = watch(), t = performance.now(); await OS.index.hashes(); const busy = end(), took = performance.now() - t, rest = watch(); await new Promise((r) => setTimeout(r, 1500)); return { took, busy, rest: rest() };
    }); if (process.env.LINES_) console.log(JSON.stringify(f)); if (!process.argv[3]) assert.ok(f.busy.mid < 18 && f.busy.p95 < 34, JSON.stringify(f)); // says something only when no other part runs beside it: run this test alone after changing the index
    assert.deepEqual(errors, []); await ctx.close();
  },
  async 'offline file: File Check, System Monitor, Developer Tools and workspaces work from a file'() {
    const { ctx, page, errors } = await device(DESKTOP); await desktop(page, OFFLINE);
    const r = await page.evaluate(async () => { const OS = window.BYOG_OS_KERNEL, F = window.__byogOSFS; await new Promise((x) => F.ready(x)); await F.create('/Documents/o.txt', 'offline text', 'text/plain'); const h = await OS.index.hashes(); for (const id of ['filecheck', 'monitor', 'devtools']) OS.registry.open(id); const w = OS.workspaces.save('x'); OS.wm.toggleMax('monitor'); await OS.workspaces.restore(w.id); return [h[F.get('/Documents/o.txt').id], (await OS.index.search('offline TEXT')).length, OS.wm.listWindows({ open: true }).length, OS.wm.getWindow('monitor').max, OS.wm.listWindows({ open: true }).every((x) => x.body.textContent.length > 40)]; });
    const { createHash } = await import('node:crypto'); assert.deepEqual(r, [createHash('sha256').update('offline text').digest('hex'), 1, 3, false, true]); assert.deepEqual(errors, []); await ctx.close();
  },
  async 'people: friends, who is online, and a file from one desktop to another'() {
    const api = makeApi(), a = await person('Ann', api), b = await person('bob', api), P = '#byog-os-win-people ';
    await a.page.fill(P + 'form input', 'nobody'); await a.page.press(P + 'form input', 'Enter'); await a.page.waitForSelector(P + '[role=status]:has-text("Nobody here")');
    await a.page.fill(P + 'form input', 'BOB'); await a.page.press(P + 'form input', 'Enter'); await a.page.waitForSelector(P + '.byog-os-people-row:has-text("Has not answered yet")');
    await look(b); assert.ok(await told(b, 'Ann wants to be friends')); await b.page.click(P + '[aria-label="Accept: Ann"]');
    await b.page.waitForSelector(P + '.byog-os-people-row:has-text("Ann") [data-state="online"]');
    await look(a); await a.page.waitForSelector(P + '.byog-os-people-row:has-text("bob") [data-state="online"]');
    assert.equal(await told(a, 'bob is online'), 0, 'not on the first look');
    // Appearing offline, and coming back
    await b.page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('people.hidden', true)); await b.page.waitForSelector(P + ':text("You appear offline")');
    await b.page.evaluate(() => window.BYOG_OS_KERNEL.people.check()); await look(a); await a.page.waitForSelector(P + '[data-state="offline"]');
    await b.page.evaluate(() => window.BYOG_OS_KERNEL.prefs.set('people.hidden', false)); await b.page.waitForTimeout(200); await look(b); await look(a); assert.equal(await told(a, 'bob is online'), 1);
    // From the menu of a file
    const names = await a.page.evaluate(async () => {
      const F = window.__byogOSFS, OS = window.BYOG_OS_KERNEL; await F.create('/Documents/note.txt', 'h\u00e9llo \u2603', 'text/plain'); await F.create('/Documents/page.html', '<script>window.hacked=1<' + '/script>', 'text/html');
      const m = OS.automation.actionsFor([F.get('/Documents/note.txt')]).filter((x) => /Send to a friend/.test(x.label)); if (OS.people.sendable([F.get('/Documents')]).length) return 'a folder'; m[0].fn(); return m.length;
    });
    assert.equal(names, 1); await a.page.click(P + '.byog-os-people-send button:has-text("bob")'); await a.page.waitForSelector(P + '.byog-os-people-row:has-text("Waiting for an answer")');
    await look(b); assert.equal(await told(b, 'Ann sent you a file'), 1); await b.page.click(P + '[aria-label="Accept: note.txt"]');
    await b.page.waitForFunction(() => window.__byogOSFS.exists('/Downloads/note.txt')); assert.equal(await b.page.evaluate(() => window.__byogOSFS.get('/Downloads/note.txt').data), 'h\u00e9llo \u2603');
    await b.page.waitForSelector(P + '[aria-label="Accept: note.txt"]', { state: 'detached' }); assert.equal(api.DESKTOP_FILES.map.size, 0, 'left on the server');
    await look(a); assert.equal(await told(a, 'bob got your file'), 1);
    // Bytes stay bytes, and a disguised program is asked about; no means no
    await a.page.click(P + '[aria-label="Send a file: bob"]'); const [up] = await Promise.all([a.page.waitForEvent('filechooser'), a.page.click('.byog-os-dlg [data-choice="dev"]')]);
    await up.setFiles([{ name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([137, 80, 78, 71, 0, 255, 254, 10]) }, { name: 'photo.jpg.exe', mimeType: 'application/octet-stream', buffer: Buffer.from('MZ') }]);
    await a.page.waitForFunction(() => document.querySelectorAll('#byog-os-win-people .byog-os-people-row').length >= 4); await look(b);
    await b.page.click(P + '[aria-label="Accept: photo.png"]'); await b.page.waitForFunction(() => window.__byogOSFS.exists('/Downloads/photo.png'));
    assert.deepEqual(await b.page.evaluate(() => [...window.BYOG_OS_KERNEL.archive.bytesOf(window.__byogOSFS.get('/Downloads/photo.png'))]), [137, 80, 78, 71, 0, 255, 254, 10]);
    await b.page.click(P + '[aria-label="Accept: photo.jpg.exe"]'); await b.page.waitForSelector('.byog-os-dlg'); await b.page.click('.byog-os-dlg [data-choice="skip"], .byog-os-dlg [data-choice="cancel"], .byog-os-dlg [data-choice="no"]');
    await b.page.waitForSelector(P + '[aria-label="Accept: photo.jpg.exe"]', { state: 'detached' }); assert.ok(!(await b.page.evaluate(() => window.__byogOSFS.exists('/Downloads/photo.jpg.exe')))); assert.equal(api.DESKTOP_FILES.map.size, 0);
    // Nothing is told twice after a reload; blocking ends it for both
    const n = await told(b, 'Ann sent you a file'); await desktop(b.page); await openApp(b.page, 'people'); await b.page.waitForSelector(P + '[data-state="online"]'); assert.ok(await told(b, 'Ann sent you a file') <= n);
    await b.page.click(P + '[aria-label="More: Ann"]'); await b.page.click('.byog-os-dlg [data-choice="block"]'); await b.page.waitForSelector(P + '[aria-label="Unblock: Ann"]');
    await look(a); await a.page.waitForSelector(P + ':text("Nobody yet")');
    await a.page.evaluate(() => window.BYOGAccounts.request('/logout', 'POST', {})); await desktop(a.page); await openApp(a.page, 'people'); await a.page.waitForSelector(P + ':text("Sign in to your account")'); assert.ok(!(await a.page.isVisible(P + 'form')));
    assert.deepEqual([a.errors, b.errors], [[], []]); await a.ctx.close(); await b.ctx.close();
  },
  async 'people: a server without it, and no permission'() {
    const old = await person('hal', makeApi({ people: false })), P = '#byog-os-win-people ';
    await old.page.waitForSelector(P + ':text("offer this yet")'); assert.ok(!(await old.page.isVisible(P + 'form')));
    const d = await person('ivy', makeApi(), { viewport: { width: 390, height: 780 }, hasTouch: true }); await d.page.waitForSelector(P + ':text("Nobody yet")');
    assert.ok(await d.page.evaluate(() => { const e = document.querySelector('.byog-os-people'); return e.scrollWidth <= e.clientWidth; }), 'too wide on a phone');
    await d.page.evaluate(() => window.BYOG_OS_KERNEL.grants.set('people', 'files', false)); assert.ok(await d.page.isVisible(P + 'form'));
    assert.deepEqual([old.errors, d.errors], [[], []]); await old.ctx.close(); await d.ctx.close();
  },
  async 'watch together: play, pause and skipping reach the other desktop'() {
    const api = makeApi(), a = await person('Ann', api), b = await person('bob', api), W = '#byog-os-win-watch ', P = '#byog-os-win-people ';
    for (const [d, n] of [[a, 'bob'], [b, 'Ann']]) await d.page.evaluate((name) => window.BYOG_OS_KERNEL.people.call('friend', { name, do: 'add' }), n);
    await look(a); await look(b); await a.page.click(P + '[aria-label="Watch together: bob"]');
    await a.page.fill(W + 'form input', 'not a link'); await a.page.press(W + 'form input', 'Enter'); await a.page.waitForSelector(W + '[role=status]:has-text("isn\u2019t the link")');
    await a.page.fill(W + 'form input', 'https://youtu.be/aaaaaaaaaaa?t=30'); await a.page.press(W + 'form input', 'Enter'); await a.page.waitForSelector(W + '[role=status]:has-text("bob was asked")');
    await look(b); assert.equal(await told(b, 'Ann wants to watch with you'), 1); await b.page.click(P + '[aria-label="Join: Ann"]'); await b.page.waitForSelector(W + '.byog-os-watch-who:has-text("Ann, bob")');
    const tube = async (d) => { const f = await (await d.page.waitForSelector(W + 'iframe')).contentFrame(); await f.waitForFunction(() => window.S); return f; };
    const at = async (d) => (await tube(d)).evaluate(() => [window.S.state, window.now()]);
    const both = async (state, from, to, text) => { for (const d of [a, b]) await until(async () => { const [s, t] = await at(d); return s === state && t >= from && t <= to; }, text + ' ' + JSON.stringify(await at(d))); };
    await (await tube(a)).evaluate(() => window.person('play')); await both(1, 29, 60, 'plays for both');
    const [ta, tb] = [await at(a), await at(b)]; assert.ok(Math.abs(ta[1] - tb[1]) < 2.5, 'apart: ' + ta + ' ' + tb);
    await (await tube(b)).evaluate(() => window.person('seek', 300)); await both(1, 299, 330, 'a guest skips');
    await (await tube(a)).evaluate(() => window.person('pause')); await both(2, 299, 340, 'pause');
    // A forged message from another address changes nothing
    await b.page.evaluate(() => window.postMessage(JSON.stringify({ event: 'infoDelivery', info: { playerState: 1, currentTime: 900 } }), '*')); await b.page.waitForTimeout(700); assert.equal((await at(a))[0], 2);
    await a.page.click(W + 'button:text-is("End")'); await b.page.waitForSelector(W + '[role=status]:has-text("This has ended")'); await b.page.waitForSelector(W + 'iframe', { state: 'detached' });
    assert.deepEqual([a.errors, b.errors], [[], []]); await a.ctx.close(); await b.ctx.close();
  },
  async 'accounts: a server without devices and codes shows no controls for them, and the reminder comes once'() {
    const old = await device(DESKTOP, makeApi({ devices: false })), api = makeApi(), now = await device(DESKTOP, api);
    const signup = (page) => page.evaluate(() => window.BYOGAccounts.request('/signup', 'POST', { username: 'gail', password: 'password-1' }).then((r) => r.ok));
    const count = (page) => page.evaluate(() => window.BYOG_OS_KERNEL.notify.list().filter((n) => n.title === 'Make recovery codes').length);
    await desktop(old.page); await signup(old.page); await desktop(old.page);
    await old.page.click('#byog-os-account-chip'); await old.page.waitForSelector('.byog-account-signout');
    for (const s of ['.byog-account-devices', '.byog-account-codes', '.byog-account-forgot']) assert.ok(!(await old.page.isVisible(s)), s);
    await old.page.evaluate(() => window.BYOG_OS_KERNEL.registry.open('settings', 'Recovery codes'));
    await old.page.waitForSelector('#byog-os-win-settings .byog-safe:has-text("offer this yet")');
    await desktop(now.page); await signup(now.page); await desktop(now.page);
    await now.page.waitForFunction(() => window.BYOG_OS_KERNEL.notify.list().some((n) => n.title === 'Make recovery codes'), null, { timeout: 16000 });
    await now.page.click('.byog-os-note-actions button:has-text("Open Settings"), button:has-text("Open Settings")'); await now.page.waitForSelector('#byog-os-win-settings .byog-safe-form');
    await desktop(now.page); await now.page.waitForTimeout(13500);
    assert.equal(await count(now.page), 0, 'not again'); assert.equal(await count(old.page), 0);
    assert.deepEqual([old.errors, now.errors], [[], []]);
    await old.ctx.close(); await now.ctx.close();
  },
};

const only = process.argv[2] || '';
const [part, parts] = (process.argv[3] || '1/1').split('/').map(Number);
const queue = Object.keys(tests).filter((n) => n.includes(only)).filter((n, i) => i % parts === part - 1);
if (!queue.length) { console.error('No test matches "' + only + '"'); process.exit(1); }
let failed = 0, total = queue.length;
async function lane() {
  for (let n; (n = queue.shift());) {
    let timer;
    try {
      await Promise.race([tests[n](), new Promise((_, no) => { timer = setTimeout(() => no(new Error('timed out')), 60000); })]);
      console.log('PASS ' + n);
    } catch (e) { failed++; console.log('FAIL ' + n + '\n     ' + String(e.message).split('\n').slice(0, process.env.LINES_ ? 30 : 3).join(' ')); }
    clearTimeout(timer);
  }
}
await Promise.all([lane(), lane(), lane(), lane()]);
await browser.close();
server.close();
console.log('\n' + (total - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
