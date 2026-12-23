// Browser tests for the desktop. Needs Node 22+ and Playwright with Chromium (not a site dependency).
//   node tests/os.test.mjs            run everything
//   node tests/os.test.mjs offline    run only tests whose name contains "offline"
// SITE_ROOT=/path/to/checkout tests another copy of the site.
// Nothing leaves this computer: the accounts API is the real Worker code running in this process on an
// in-memory database, and every other outside request is blocked.
import http from 'node:http';
import fs from 'node:fs';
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

function makeApi() {
  return { DB: makeD1(':memory:'), ALLOWED_ORIGINS: SITE, SESSION_DAYS: '30', DESKTOP_FILES: makeR2() };
}
// One context is one device. `api` is shared by the devices of one test; without it the API is unreachable.
async function device(options = DESKTOP, api = null) {
  const ctx = await browser.newContext(options);
  let cookie = '';
  const errors = [];
  await ctx.route((u) => /^https?:/.test(u.protocol) && u.origin !== SITE, async (route) => {
    const q = route.request();
    if (!api || !q.url().startsWith(API)) return route.abort();
    const headers = new Headers({ Origin: SITE, 'CF-Connecting-IP': '127.0.0.1' });
    if (q.headers()['content-type']) headers.set('Content-Type', q.headers()['content-type']);
    if (cookie) headers.set('Cookie', cookie);
    const out = await worker.fetch(new Request(q.url(), { method: q.method(), headers, body: q.postData() || undefined }), api);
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
const ready = (page) => page.waitForFunction(() => document.body.classList.contains('byog-os-desk') && window.BYOG_OS_KERNEL.launcher && document.querySelector('.byog-os-svg[data-w10i]'));
// Opens the desktop as a resumed session, so boot and sign-in are skipped. `seed` fills localStorage first.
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
function ok(cond, what) { if (!cond) throw new Error(what); }

const tests = {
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
  async 'every file the page and service worker list exists'() {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'), sw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="((?:js|css|img)\/[^"]+)"/g), ...sw.matchAll(/'((?:js|css|img|sfx)\/[^']+\.\w+)'/g)].map((m) => m[1]);
    ok(refs.length > 100, 'found only ' + refs.length + ' files');
    const gone = refs.filter((f) => !fs.existsSync(path.join(ROOT, f)));
    ok(!gone.length, 'missing: ' + gone.join(', '));
    const uncached = [...html.matchAll(/(?:src|href)="((?:js|css)\/byog-os[^"]+)"/g)].map((m) => m[1]).filter((f) => !sw.includes("'" + f + "'"));
    ok(!uncached.length, 'not precached: ' + uncached.join(', '));
  },
  async 'offline file holds the current desktop scripts'() {
    const built = fs.readFileSync(fileURLToPath(OFFLINE), 'utf8');
    const stale = [...fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8').matchAll(/src="(js\/byog-os[^"]+)"/g)].map((m) => m[1])
      .filter((f) => f !== 'js/byog-os-browser.js' && !built.includes(fs.readFileSync(path.join(ROOT, f), 'utf8')));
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
  async 'search: every settings result opens its own section'() {
    const { ctx, page } = await device();
    await desktop(page);
    for (const name of ['Notifications', 'Appearance', 'Desktop', 'Dock & Launcher', 'Search', 'Sound', 'Clock', 'Accessibility', 'Keyboard shortcuts', 'Storage']) {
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
};

const only = process.argv[2] || '';
const queue = Object.keys(tests).filter((n) => n.includes(only));
if (!queue.length) { console.error('No test matches "' + only + '"'); process.exit(1); }
let failed = 0, total = queue.length;
async function lane() {
  for (let n; (n = queue.shift());) {
    let timer;
    try {
      await Promise.race([tests[n](), new Promise((_, no) => { timer = setTimeout(() => no(new Error('timed out')), 60000); })]);
      console.log('PASS ' + n);
    } catch (e) { failed++; console.log('FAIL ' + n + '\n     ' + String(e.message).split('\n').slice(0, 3).join(' ')); }
    clearTimeout(timer);
  }
}
await Promise.all([lane(), lane(), lane(), lane()]);
await browser.close();
server.close();
console.log('\n' + (total - failed) + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
