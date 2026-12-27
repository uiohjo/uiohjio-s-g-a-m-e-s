/*
 * BYOG batch 19: offline support (service worker).
 *
 * Caches the site's own files so the player still opens and loads local games
 * when offline, including the installed home-screen app.
 *
 * Strategy: network-first. Every same-origin GET goes to the network first; a
 * successful response is stored in the cache, and if the network fails (or does
 * not answer within a few seconds) the cached copy is used. Online visitors
 * therefore always get the latest files after a push. Only when offline do they
 * see the last version they loaded.
 *
 * Only same-origin GET requests are handled. Spotify, Google Drive, Google
 * Fonts and any other third-party requests are left alone. Saved games and
 * stored games live in IndexedDB, which this worker never touches.
 *
 * The cache is versioned; old byog-offline-* caches are deleted on activate.
 */
'use strict';

var VERSION = 'v32';
var CACHE = 'byog-offline-' + VERSION;
var PREFIX = 'byog-offline-';

var PRECACHE = [
  './',
  'index.html',
  'css/style.css',
  'js/script.js',
  'js/game-saves.js',
  'js/byog-keycount.js',
  'js/byog-gamepad.js',
  'js/byog-zip.js',
  'js/byog-extras.js',
  'js/byog-resume.js',
  'js/byog-recent.js',
  'js/byog-storage.js',
  'js/byog-backup.js',
  'js/byog-folder.js',
  'js/byog-play.js',
  'js/byog-theater.js',
  'js/byog-touch.js',
  'js/byog-loading.js',
  'js/byog-a11y.js',
  'js/byog-guide.js',
  'js/byog-hints.js',
  'js/byog-offline.js',
  'byog.webmanifest',
  // BYOG desktop files, so the desktop also starts offline.
  'js/byog-os-icons.js',
  'js/byog-os-prefs.js',
  'js/byog-os-system.js',
  'js/byog-os-registry.js',
  'js/byog-os-keys.js',
  'js/byog-os-a11y.js',
  'js/byog-os-wm.js',
  'js/byog-os-desktop-env.js',
  'js/byog-os-launcher.js',
  'js/byog-os-search.js',
  'js/byog-os-notify.js',
  'js/byog-os-themes.js',
  'js/byog-os-quick.js',
  'js/byog-os-studio.js',
  'js/byog-os.js',
  'js/byog-os-files-ops.js',
  'js/byog-os-files-ui.js',
  'js/byog-os-apps.js',
  'js/byog-os-care.js',
  'js/byog-os-library.js',
  'js/byog-os-security.js',
  'js/byog-os-privacy.js',
  'js/byog-os-appstore.js', 'js/byog-os-online.js', 'js/byog-os-world.js', 'js/byog-os-answers.js', 'js/byog-os-widgets.js', 'js/byog-os-news.js', 'js/byog-os-vault.js', 'js/byog-os-backup.js',
  'js/byog-os-shell.js', 'js/byog-os-terminal.js', 'js/byog-os-archives.js', 'js/byog-os-automation.js',
  'apps/catalog.json', 'apps/timer.json', 'apps/checklist.json', 'apps/converter.json',
  'js/byog-os-settings-app.js',
  'js/byog-os-browser.js',
  'js/byog-os-capture.js',
  'js/byog-os-calendar.js', 'js/byog-os-people.js', 'js/byog-os-workspaces.js', 'js/byog-os-crash.js', 'js/byog-os-index.js', 'js/byog-os-devtools.js', 'js/byog-os-watch.js',
  'js/byog-os-looks.js',
  'css/byog-os-events.css',
  'js/byog-os-shortcuts.js',
  'js/byog-os-sync.js',
  'css/byog-os.css',
  'css/byog-os-browser.css',
  'css/byog-os-files.css',
  'css/byog-os-tokens.css',
  'css/byog-os-wm.css',
  'css/byog-os-shell.css',
  'css/byog-os-notify.css',
  'css/byog-os-themes.css',
  'css/byog-os-quick.css',
  'css/byog-os-studio.css',
  'css/byog-os-security.css', 'css/byog-os-news.css', 'css/byog-os-people.css', 'css/byog-os-power.css',
  'css/byog-os-win10.css',
  'js/byog-os-win10.js',
  'js/byog-wallpapers.js',
  'img/icons/alarm_clock.svg',
  'img/icons/artist_palette.svg',
  'img/icons/bell_with_slash.svg',
  'img/icons/bust_in_silhouette.svg',
  'img/icons/calculator.svg',
  'img/icons/calendar.svg', 'img/icons/package.svg',
  'img/icons/camera.svg',
  'img/icons/red_circle.svg',
  'img/icons/glossy/calendar.svg', 'img/icons/glossy/package.svg', 'img/icons/glossy/locked_with_key.svg', 'img/icons/glossy/clamp.svg', 'img/icons/glossy/magic_wand.svg',
  'img/icons/computer_disk.svg',
  'img/icons/computer_mouse.svg', 'img/icons/globe_with_meridians.svg', 'img/icons/locked.svg', 'img/icons/locked_with_key.svg', 'img/icons/puzzle_piece.svg', 'img/icons/clamp.svg', 'img/icons/magic_wand.svg',
  'img/icons/hammer_and_wrench.svg', 'img/icons/glossy/hammer_and_wrench.svg', 'img/icons/bar_chart.svg', 'img/icons/glossy/bar_chart.svg', 'img/icons/magnifying_glass_tilted_left.svg', 'img/icons/glossy/magnifying_glass_tilted_left.svg',
  'img/icons/shopping_bags.svg', 'img/icons/sun_behind_cloud.svg', 'img/icons/newspaper.svg', 'img/icons/busts_in_silhouette.svg', 'img/icons/glossy/busts_in_silhouette.svg', 'img/icons/clapper_board.svg', 'img/icons/glossy/clapper_board.svg', 'img/icons/glossy/newspaper.svg', 'img/icons/radio.svg', 'img/icons/glossy/shopping_bags.svg', 'img/icons/glossy/sun_behind_cloud.svg',
  'img/icons/brands/youtube.svg', 'img/icons/brands/wikipedia.svg', 'img/icons/brands/spotify.svg', 'img/icons/brands/photopea.svg',
  'img/icons/brands/openstreetmap.svg', 'img/icons/brands/geogebra.svg', 'img/icons/brands/internet_archive.svg',
  'img/icons/brands/minipaint.svg', 'img/icons/brands/svgedit.svg', 'img/icons/brands/audiomass.png', 'img/icons/brands/2048.png', 'img/icons/brands/hextris.svg', 'img/icons/brands/emulatorjs.png', 'img/icons/brands/twitch.png', 'img/icons/brands/turbowarp.png', 'img/icons/keyboard.svg', 'img/icons/floppy_disk.svg',
  'img/icons/crescent_moon.svg',
  'img/icons/desktop_computer.svg',
  'img/icons/file_folder.svg',
  'img/icons/framed_picture.svg',
  'img/icons/gear.svg',
  'img/icons/headphone.svg',
  'img/icons/inbox_tray.svg',
  'img/icons/information.svg',
  'img/icons/laptop.svg',
  'img/icons/memo.svg',
  'img/icons/page_facing_up.svg',
  'img/icons/settings_color.svg',
  'img/icons/speaker_high_volume.svg',
  'img/icons/star.svg',
  'img/icons/sun.svg',
  'img/icons/terminal.svg',
  'img/icons/video_game.svg',
  'img/icons/wheelchair_symbol.svg',
  'sfx/boot.mp3', 'sfx/welcome.mp3', 'sfx/open.mp3', 'sfx/close.mp3', 'sfx/min.mp3',
  'sfx/restore.mp3', 'sfx/menu.mp3', 'sfx/select.mp3', 'sfx/alert.mp3',
  'sfx/glass/boot.mp3', 'sfx/glass/welcome.mp3', 'sfx/glass/open.mp3', 'sfx/glass/close.mp3',
  'sfx/glass/min.mp3', 'sfx/glass/restore.mp3', 'sfx/glass/menu.mp3', 'sfx/glass/select.mp3',
  'sfx/glass/alert.mp3', 'sfx/tap/boot.mp3', 'sfx/tap/welcome.mp3', 'sfx/tap/open.mp3',
  'sfx/tap/close.mp3', 'sfx/tap/min.mp3', 'sfx/tap/restore.mp3', 'sfx/tap/menu.mp3',
  'sfx/tap/select.mp3', 'sfx/tap/alert.mp3', 'img/icons/glossy/file_folder.svg', 'img/icons/glossy/framed_picture.svg',
  'img/icons/glossy/gear.svg', 'img/icons/glossy/headphone.svg', 'img/icons/glossy/information.svg', 'img/icons/glossy/laptop.svg',
  'img/icons/glossy/memo.svg', 'img/icons/glossy/page_facing_up.svg', 'img/icons/glossy/video_game.svg'
];
// If the network has not answered within this time and a cached copy exists,
// the cached copy is used (a stalled connection should not hang the page).
var NETWORK_TIMEOUT_MS = 4000;

self.addEventListener('install', function (event) {
  event.waitUntil((async function () {
    var cache = await caches.open(CACHE);
    // Cache each file separately so one missing file does not block install.
    await Promise.all(PRECACHE.map(function (path) {
      // Styles and scripts under the address index.html uses (?v=, see offline/build.py), or a cache on the way could hand out older ones.
      var url = new URL(/\.(js|css)$/.test(path) ? path + '?v=' + VERSION.slice(1) : path, self.registration.scope).href;
      return fetch(url, { cache: 'no-cache' }).then(function (res) {
        if (res && res.ok && res.status === 200) return cache.put(url, res);
      }).catch(function () {});
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (event) {
  event.waitUntil((async function () {
    var keys = await caches.keys();
    await Promise.all(keys.map(function (k) {
      if (k.indexOf(PREFIX) === 0 && k !== CACHE) return caches.delete(k);
    }));
    await self.clients.claim();
  })());
});

function cacheKeyFor(request, url) {
  // Page navigations are stored under the page URL without query/hash.
  if (request.mode === 'navigate') return new URL('./', self.registration.scope).href;
  return request.url;
}

function isCacheable(response) {
  return !!(response && response.ok && response.status === 200 && response.type === 'basic');
}

// Resolves to the network response, or to TIMEOUT if headers take too long.
// Network errors reject as usual.
var TIMEOUT = {};
// Returns { network, timed }: network is the fetch promise; timed resolves to
// the response, rejects on network error, or resolves to TIMEOUT after the limit.
function fetchWithTimeout(request) {
  var network = fetch(request);
  var timed = new Promise(function (resolve, reject) {
    var timer = setTimeout(function () { timer = null; resolve(TIMEOUT); }, NETWORK_TIMEOUT_MS);
    network.then(function (res) {
      if (timer !== null) { clearTimeout(timer); resolve(res); }
    }, function (err) {
      if (timer !== null) { clearTimeout(timer); reject(err); }
    });
  });
  return { network: network, timed: timed };
}

// Serve part of a cached full (200) file as a 206 response for a Range request.
async function rangedFromCache(request, cached) {
  var range = request.headers.get('range') || '';
  var m = /^bytes=(\d*)-(\d*)$/.exec(range.trim());
  var encoding = cached.headers.get('Content-Encoding');
  if (!m || (encoding && encoding !== 'identity') || (m[1] === '' && m[2] === '')) return cached;
  var buf = await cached.clone().arrayBuffer();
  var size = buf.byteLength;
  var start, end;
  if (m[1] === '') { // suffix range: last N bytes
    var n = parseInt(m[2], 10);
    if (n === 0) return rangeNotSatisfiable(size);
    start = Math.max(size - n, 0);
    end = size - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] === '' ? size - 1 : Math.min(parseInt(m[2], 10), size - 1);
  }
  if (start >= size || start > end) return rangeNotSatisfiable(size);
  var headers = new Headers(cached.headers);
  headers.set('Content-Range', 'bytes ' + start + '-' + end + '/' + size);
  headers.set('Content-Length', String(end - start + 1));
  headers.set('Accept-Ranges', 'bytes');
  return new Response(buf.slice(start, end + 1), { status: 206, statusText: 'Partial Content', headers: headers });
}

function rangeNotSatisfiable(size) {
  return new Response(null, { status: 416, statusText: 'Range Not Satisfiable', headers: { 'Content-Range': 'bytes */' + size } });
}

async function fromCache(request, cached) {
  if (request.headers.has('range') && cached.status === 200) {
    try { return await rangedFromCache(request, cached); } catch (e) { return cached; }
  }
  return cached;
}

// A Range request answered with 206 is not stored as-is. Fetch the whole file
// once (without Range) so it can be served offline later.
async function cacheFullFile(cache, url) {
  try {
    if (await cache.match(url)) return;
    var res = await fetch(url, { cache: 'no-cache' });
    if (isCacheable(res)) await cache.put(url, res);
  } catch (e) {}
}

self.addEventListener('fetch', function (event) {
  var request = event.request;
  if (request.method !== 'GET') return;
  var url;
  try { url = new URL(request.url); } catch (e) { return; }
  if (url.origin !== self.location.origin) return;
  // Only handle files within this worker's scope.
  if (url.href.indexOf(self.registration.scope) !== 0) return;

  event.respondWith((async function () {
    var cache = await caches.open(CACHE);
    var key = cacheKeyFor(request, url);
    var ignoreSearch = request.mode === 'navigate';
    var hasRange = request.headers.has('range');
    var started = fetchWithTimeout(request);
    var pending = started.timed;
    var networkPromise = started.network;
    var outcome;
    try {
      outcome = await pending;
    } catch (e) {
      outcome = null; // network failed (e.g. offline)
    }
    if (outcome === TIMEOUT) {
      var early = await cache.match(key, { ignoreSearch: ignoreSearch });
      if (early) {
        // Let the slow request finish and refresh the cache if it succeeds.
        event.waitUntil(networkPromise.then(function (late) {
          if (!hasRange && isCacheable(late)) return cache.put(key, late.clone());
        }).catch(function () {}));
        return fromCache(request, early);
      }
      try { outcome = await networkPromise; } catch (e) { outcome = null; }
    }
    if (outcome) {
      if (!hasRange && isCacheable(outcome)) {
        try { await cache.put(key, outcome.clone()); } catch (e) {}
      } else if (hasRange && isCacheable(outcome)) {
        // Server ignored the Range header and sent the whole file.
        try { await cache.put(key, outcome.clone()); } catch (e) {}
      } else if (hasRange && outcome.status === 206 && outcome.type === 'basic') {
        event.waitUntil(cacheFullFile(cache, key));
      }
      return outcome;
    }
    var cached = await cache.match(key, { ignoreSearch: ignoreSearch });
    if (cached) return fromCache(request, cached);
    if (request.mode === 'navigate') {
      var page = await cache.match(new URL('index.html', self.registration.scope).href);
      if (page) return page;
    }
    return new Response('Offline and not cached.', { status: 503, statusText: 'Offline' });
  })());
});

