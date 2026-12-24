#!/usr/bin/env python3
"""Build a single self-contained offline HTML file of the BYOG site.
Usage: python3 build.py [repo_dir] [output_html]
Inlines local CSS/JS in index.html order, turns local images/icons/wallpaper/sfx into data: URIs,
drops Google Fonts (system fallbacks are in the font stacks), removes the Google Drive video iframe src,
guards the service worker, and serves embedded sfx through a fetch shim (fetch() of file:// fails in Chrome)."""
import base64, mimetypes, os, re, sys, json

REPO = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else '/workspace/byog-win10-look/repo')
OUT = os.path.abspath(sys.argv[2] if len(sys.argv) > 2 else '/workspace/byog-offline/uiohjio-games-offline.html')

def rd(p):
    with open(os.path.join(REPO, p), encoding='utf-8') as f: return f.read()

def data_uri(rel):
    path = os.path.normpath(os.path.join(REPO, rel))
    mime = {'.svg': 'image/svg+xml', '.mp3': 'audio/mpeg', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
            '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif'}.get(os.path.splitext(path)[1].lower()) \
           or mimetypes.guess_type(path)[0] or 'application/octet-stream'
    with open(path, 'rb') as f: b = f.read()
    if mime == 'image/svg+xml':
        from urllib.parse import quote
        return 'data:image/svg+xml,' + quote(b.decode('utf-8'), safe="=:/,;()' ")
    return 'data:%s;base64,%s' % (mime, base64.b64encode(b).decode('ascii'))

ASSET = re.compile(r'\.(svg|png|jpe?g|webp|gif|mp3|ogg|wav)(\?[^\'")]*)?$', re.I)

def inline_css_urls(css, base_dir):
    def rep(m):
        q, u = m.group(1) or '', m.group(2).strip()
        if re.match(r'^(data:|https?:|#|blob:)', u) or not ASSET.search(u): return m.group(0)
        rel = os.path.normpath(os.path.join(base_dir, u))
        if not os.path.exists(os.path.join(REPO, rel)): return m.group(0)
        return 'url("%s")' % data_uri(rel)
    return re.sub(r'url\(\s*([\'"]?)([^\'")]+)\1\s*\)', rep, css)

# index.html asks for each style and script with ?v=<version of sw.js>: caches on the way then never mix two releases. Stamped here.
VER = re.search(r"VERSION = 'v(\d+)'", rd('sw.js')).group(1)
LOCAL = r'((?:href|src)="(?:css|js)/[\w.-]+\.(?:css|js))(?:\?v=\d+)?"'
stamped = re.sub(LOCAL, r'\1?v=%s"' % VER, rd('index.html'))
if stamped != rd('index.html'):
    with open(os.path.join(REPO, 'index.html'), 'w', encoding='utf-8') as f: f.write(stamped)
html = re.sub(LOCAL, r'\1"', stamped)
moved = []

# Google Fonts: drop, font stacks already fall back to system fonts.
html = re.sub(r'\s*<link[^>]+fonts\.(googleapis|gstatic)\.com[^>]*>', '', html)
import subprocess, base64 as _b64
_UA='Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36'
_fcss=subprocess.run(['curl','-s','-A',_UA,'https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;600;700;800&family=Syne:wght@700;800&display=swap'],capture_output=True,text=True).stdout
def _font(m):
    b=subprocess.run(['curl','-s',m.group(1)],capture_output=True).stdout
    return 'url(data:font/woff2;base64,'+_b64.b64encode(b).decode()+')'
_fcss=re.sub(r'url\((https://fonts\.gstatic\.com/[^)]+)\)',_font,_fcss)
if '@font-face' in _fcss: html=html.replace('</head>','<style data-src="google-fonts (SIL OFL)">'+_fcss+'</style>\n</head>',1)
# Web manifest link, if any.
html = re.sub(r'\s*<link[^>]+rel=["\']manifest["\'][^>]*>', '', html)
# Google Drive video iframe: needs the network; remove its src so nothing is requested offline.
html = re.sub(r'<iframe\s+id="mcqueen-video"[\s\S]*?</iframe>', lambda m: '<video id="mcqueen-video" src="%s" controls autoplay playsinline style="width:100%%;height:100%%;background:#000"></video>' % data_uri('video/mejiro.mp4'), html)

# Inline stylesheets (in document order).
def css_rep(m):
    href = m.group(1)
    return '<style data-src="%s">\n%s\n</style>' % (href, inline_css_urls(rd(href), os.path.dirname(href)))
html = re.sub(r'<link\s+rel="stylesheet"\s+href="((?!https?:)[^"]+)"\s*/?>', css_rep, html)

# Inline scripts (in document order).
def safe_js(js):
    return re.sub(r'</script', r'<\\/script', js, flags=re.I)
def js_rep(m):
    src = m.group(1)
    js = rd(src)
    if src == 'js/byog-offline.js':
        js = "/* offline build: service worker not used from file:// */\n"
    if src == 'js/byog-wallpapers.js':
        # Picker thumbnails are paths built in JS; embed each one as a data URI.
        for t in sorted(os.listdir(os.path.join(REPO, 'img', 'wallpapers'))):
            js = js.replace("'img/wallpapers/" + t + "'", "'" + data_uri('img/wallpapers/' + t) + "'")
    if src == 'js/byog-os-studio.js':
        for t in sorted(os.listdir(os.path.join(REPO, 'img', 'icons', 'glossy'))):
            js = js.replace("'img/icons/glossy/" + t + "'", "'" + data_uri('img/icons/glossy/' + t) + "'")
    if src == 'js/byog-os-online.js':
        for t in sorted(set(re.findall(r"'(img/icons/[\w/]+\.(?:svg|png))'", js))):
            js = js.replace("'" + t + "'", "'" + data_uri(t) + "'")
    if src == 'js/byog-play.js':
        js = js.replace("link.href = 'byog.webmanifest';", "/* offline build: no manifest */")
    moved.append('<script data-src="%s">\n%s\n</script>' % (src, safe_js(js)))
    return ''  # deferred scripts are moved to the end of <body> so the DOM exists, as with defer
html = re.sub(r'<script\s+src="((?!https?:)[^"]+)"[^>]*>\s*</script>', js_rep, html)

# Inline local src/href assets left in the markup (e.g. <img src="img/...">, <audio src>).
def attr_rep(m):
    attr, u = m.group(1), m.group(2)
    if not ASSET.search(u) or not os.path.exists(os.path.join(REPO, u)): return m.group(0)
    return '%s="%s"' % (attr, data_uri(u))
html = re.sub(r'\b(src|href|poster)="((?!https?:|data:|#)[^"]+)"', attr_rep, html)

html = html.replace('</body>', '\n'.join(moved) + '\n</body>', 1)

# Embedded sfx + fetch shim for paths built at runtime ('sfx/' + name + '.mp3').
sfx = {}
sfxdir = os.path.join(REPO, 'sfx')
for d in ('', 'glass/', 'tap/'):
    for f in sorted(os.listdir(os.path.join(sfxdir, d))):
        if f.endswith('.mp3'): sfx['sfx/' + d + f] = data_uri('sfx/' + d + f)
for f in sorted(os.listdir(os.path.join(REPO, 'apps'))):
    if f.endswith('.json'): sfx['apps/' + f] = data_uri('apps/' + f)  # the marketplace; asked for by this exact path
shim = r"""<script>
/* offline build: serve embedded files to fetch() and keep network-only features quiet */
(function () {
  var files = %s;
  var orig = window.fetch ? window.fetch.bind(window) : null;
  window.fetch = function (input, init) {
    var u = typeof input === 'string' ? input : (input && input.url) || '';
    var key = String(u).replace(/^\.\//, '').replace(/^.*\/(sfx\/(?:[^\/]+\/)?[^\/]+)$/, '$1');
    if (files[key]) {
      var bin = atob(files[key].split(',')[1]), a = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i);
      return Promise.resolve(new Response(a.buffer, { status: 200, headers: { 'Content-Type': 'audio/mpeg' } }));
    }
    return orig ? orig(input, init) : Promise.reject(new TypeError('offline'));
  };
  window.__BYOG_OFFLINE_BUILD__ = true;
})();
</script>""" % json.dumps(sfx)
html = html.replace('<head>', '<head>\n<!-- Offline single-file build. Works from file:// with no network. -->\n' + shim, 1)
html = html.replace('<html lang="en">', '<html lang="en" class="byog-offline-build">', 1)

os.makedirs(os.path.dirname(OUT), exist_ok=True)
with open(OUT, 'w', encoding='utf-8') as f: f.write(html)

left = [u for u in re.findall(r'(?:src|href)="([^"]+)"', html) if not re.match(r'^(data:|https?:|#|mailto:|javascript:|blob:)', u)]
left += [u for u in re.findall(r'url\(\s*[\'"]?([^\'")]+)', html) if not re.match(r'^(data:|https?:|#)', u)]
print('wrote', OUT, os.path.getsize(OUT), 'bytes')
print('remaining local refs:', sorted(set(left)))
print('network refs:', sorted(set(u for u in re.findall(r'(?:src|href)="(https?://[^"]+)"', html))))

