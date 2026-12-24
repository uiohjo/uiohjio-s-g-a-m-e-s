#!/usr/bin/env python3
"""Builds the site behind apps.sueur.info: our copies of open-source apps for Storefront.

  python3 hosted-apps/build.py          downloads the pinned versions and writes hosted-apps/out/ (not in git)
  python3 hosted-apps/build.py --pin    the same, but prints new checksums instead of checking them (after changing a version)

Only the version named in APPS is used, and its files must match the checksum. out/ holds one folder per app, its license, a page that
lists every app with its source and our changes, and _headers: the policy that keeps every app from contacting any other site.
"""
import fnmatch, hashlib, html, io, os, re, shutil, sys, tarfile, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'out')
MAX = 25 * 1024 * 1024  # Cloudflare's limit for one file
GH = 'https://codeload.github.com/%s/tar.gz/%s'

# keep / drop: patterns of paths in the download. base: the folder that becomes the app's folder. edits: (file, regex, replacement).
APPS = [
    dict(id='minipaint', name='miniPaint', license='MIT', license_file='MIT-LICENSE.txt', home='https://github.com/viliusle/miniPaint',
         url=GH % ('viliusle/miniPaint', 'fc921f0dc64e58c8d30118b0c7d46f65e2efd1c4'), sha='9ea242b886b6cf3e66578b79e7be2ca0e08782bc6cfdd5ddfa3d9a924f0242bb',
         base='', keep=['index.html', 'dist/*', 'images/*'], drop=['*.map', '*.wasm', '*.onnx', '*.mjs', 'images/preview*', 'images/sample.json'],
         changes='The AI models for removing backgrounds, selecting subjects and enlarging were left out, with their menu entries.',
         edits=[('dist/bundle.js', r'\{name:"AI Upscale",ellipsis:!0,target:"image/upscale\.upscale"\},', ''), ('dist/bundle.js', r'\{name:"Remove Background",target:"image/remove_background\.remove_background"\},\{divider:!0\},', '')]),
    dict(id='svgedit', name='SVG-Edit', license='MIT', license_file='LICENSE-MIT.txt', home='https://github.com/SVG-Edit/svgedit',
         url='https://registry.npmjs.org/svgedit/-/svgedit-7.5.0.tgz', sha='a01cd56fac4c0e9a07a31afef928666056b7effabf25d83248559542f3e926a3',
         base='dist/editor/', keep=['dist/editor/*'], drop=['*.map', '*/tests/*', '*iife-*', '*xdomain-*', '*browser-not-supported.html'], changes='', edits=[]),
    dict(id='audiomass', name='AudioMass', license='MIT', license_file='LICENSE', more=['THIRD_PARTY_NOTICES.md'], home='https://github.com/pkalogiros/AudioMass',
         url=GH % ('pkalogiros/AudioMass', '21f5ee1362a47be6f0dbe6e4969a15e43d21b044'), sha='05b86d7bc5af2c4a3768a70a78df4a7ded5d0eca217c29f2d601ba0b0ddb264e',
         base='src/', keep=['src/*'], drop=['src/about*', '*.go', '*.py', '*.br', '*.appcache', 'src/index-*', 'src/sw.js'],
         changes='', edits=[]),
    dict(id='2048', name='2048', license='MIT', license_file='LICENSE.txt', home='https://github.com/gabrielecirulli/2048',
         url=GH % ('gabrielecirulli/2048', '478b6ec346e3787f589e4af751378d06ded4cbbc'), sha='d020360732defc324f9dde5e0a9803665c5f74bf9d235dcd5b4b2ab46989bb69',
         base='', keep=['index.html', 'favicon.ico', 'js/*', 'style/*', 'meta/*'], drop=['*.scss'], changes='', edits=[]),
    dict(id='hextris', name='Hextris', license='GPL-3.0', license_file='LICENSE.md', home='https://github.com/Hextris/hextris',
         url=GH % ('Hextris/hextris', '3f4847dc8fd7dab3d1c87e6324b9159d92fbd396'), sha='720b3081d925f376fc993915381141385f11eb17a45967124cfb31370caeb0f7',
         base='', keep=['index.html', 'favicon.ico', 'images/*', 'js/*', 'style/*', 'vendor/*'], drop=['*opengraph*', '*rrssb*', 'images/android.png', 'images/appstore.svg', 'images/btn_facebook.svg', 'images/btn_twitter.svg'],
         changes='The ads, the visitor statistics, a script from hextris.io, the web font from Google and the share and app store buttons were removed.',
         edits=[('index.html', r'<script data-ad-client[^>]*></script>', ''), ('index.html', r'<script> \(function\(i,s,o,g,r,a,m\).*?</script>', ''),
                ('index.html', r"<link href='http://fonts\.googleapis[^>]*>", ''), ('index.html', r'<link rel="(?:stylesheet" href="style/rrssb\.css"|manifest" href="manifest\.webmanifest")/?>', ''),
                ('index.html', r"<div id='socialShare'>.*?</svg>\s*</div>", "<div id='socialShare'></div>"), ('index.html', r"<div id='buttonCont'>.*?</ul>\s*<div id='badges'>.*?</div>\s*</div>", "<div id='buttonCont'></div>"),
                ('index.html', r'<script type="text/javascript">\s*\(function addRussianSocialShare.*?</script>', ''), ('index.html', r"<script type=\"text/javascript\" src='vendor/rrssb\.min\.js'></script>", ''),
                ('js/main.js', r"\(function\(\)\{\s*var script = document\.createElement\('script'\);\s*script\.src = 'http://hextris\.io/a\.js';.*?\}\)\(\)", ''),
                ('js/initialization.js', r"\(function\(i, s, o, g, r, a, m\) \{.*?ga\('send', 'pageview'\);", ''),
                ('index.html', r'<meta (?:property|name)="(?:og:|twitter:|apple-itunes)[^>]*>\s*', '')]),
]

# No app may reach another site, be framed by one, or send a form. Everything it needs is in its own folder.
POLICY = "default-src 'self' data: blob:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'none'; frame-ancestors %s"
SITES = 'https://sueur.info https://www.sueur.info https://preview.sueur.info'
HEADERS = """/*
  Content-Security-Policy: %s
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), geolocation=(), payment=(), usb=()
  Cross-Origin-Resource-Policy: same-origin
  X-Robots-Tag: noindex
""" % (POLICY % SITES)


def hit(path, pats): return any(fnmatch.fnmatch(path, p) for p in pats)


def fetch(app):
    raw = urllib.request.urlopen(urllib.request.Request(app['url'], headers={'User-Agent': 'app-builder'}), timeout=90).read()
    files = {}
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:gz') as t:
        for m in t:
            p = m.name.split('/', 1)[-1]
            if m.isfile() and '..' not in p.split('/') and not p.startswith('/'): files[p] = t.extractfile(m).read()
    # Over the files, not the archive: a host may pack the same files differently.
    h = hashlib.sha256()
    for p in sorted(files): h.update(p.encode() + b'\0' + hashlib.sha256(files[p]).digest())
    return files, h.hexdigest()


def main():
    pin = '--pin' in sys.argv
    shutil.rmtree(OUT, ignore_errors=True); os.makedirs(OUT)
    rows = []
    for app in APPS:
        files, sha = fetch(app)
        if pin: print(app['id'], sha)
        elif sha != app['sha']: sys.exit('%s: the download does not match its checksum' % app['id'])
        kept = {p[len(app['base']):]: d for p, d in files.items() if hit(p, app['keep']) and not hit(p, app['drop'])}
        for name, find, put in app['edits']:
            text, n = re.subn(find, put, kept[name].decode('utf-8'), flags=re.S)
            if not n: sys.exit('%s: an edit no longer matches %s: %s' % (app['id'], name, find))
            kept[name] = text.encode('utf-8')
        kept['LICENSE.txt'] = files[app['license_file']]
        for m in app.get('more', []): kept[m] = files[m]
        for p, d in kept.items():
            if len(d) > MAX: sys.exit('%s: %s is too big' % (app['id'], p))
            to = os.path.join(OUT, app['id'], p); os.makedirs(os.path.dirname(to), exist_ok=True)
            with open(to, 'wb') as f: f.write(d)
        size = sum(map(len, kept.values())); print('%-10s %4d files %5.1f MB' % (app['id'], len(kept), size / 1e6))
        e = html.escape
        rows.append('<li><h2>%s</h2><p>License: <a href="%s/LICENSE.txt">%s</a>. Source of this version: <a href="%s">%s</a>. Project: <a href="%s">%s</a>.</p><p>%s</p></li>' % (
            e(app['name']), app['id'], e(app['license']), e(app['url']), e(app['url'].rsplit('/', 1)[-1][:12]), e(app['home']), e(app['home']), e('Our changes: ' + app['changes'] if app['changes'] else 'Files that the app does not need were left out; nothing else was changed.')))
    with open(os.path.join(OUT, 'index.html'), 'w', encoding='utf-8') as f:
        f.write('<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Open-source apps for Uiohjo OS</title><h1>Open-source apps for Uiohjo OS</h1><p>These apps were made by others. Uiohjo OS offers copies of them in Storefront.</p><ul>' + ''.join(rows) + '</ul></html>\n')
    with open(os.path.join(OUT, '_headers'), 'w', encoding='utf-8') as f: f.write(HEADERS)


main()
