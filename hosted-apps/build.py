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

# also: more downloads whose files go into the same folder (to: a subfolder there). pages: our own files from pages/. licenses: where a license is
# published when the download has none.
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
    dict(id='code', name='Ace', license='BSD-3-Clause', license_file='LICENSE', home='https://github.com/ajaxorg/ace',
         url='https://registry.npmjs.org/ace-builds/-/ace-builds-1.45.2.tgz', sha='b7d6416669960ccf374382da24202fd05b1781cfe3181d84efa5d4387a81a95c', base='src-min-noconflict/', to='ace/',
         keep=['src-min-noconflict/ace.js', 'src-min-noconflict/mode-*', 'src-min-noconflict/worker-*', 'src-min-noconflict/snippets/*', 'src-min-noconflict/ext-modelist.js', 'src-min-noconflict/ext-language_tools.js',
               'src-min-noconflict/ext-searchbox.js', 'src-min-noconflict/theme-chrome.js', 'src-min-noconflict/theme-tomorrow_night.js'], drop=[],
         pages=['bridge.js', 'code/index.html'], changes='Ace is the editor inside our Code app; its own files are unchanged.', edits=[]),
    dict(id='retro', name='EmulatorJS', license='GPL-3.0', license_file='LICENSE', home='https://github.com/EmulatorJS/EmulatorJS',
         url='https://registry.npmjs.org/@emulatorjs/emulatorjs/-/emulatorjs-4.2.3.tgz', sha='8575eeafacfa57e9fdd6dcfbab2510e6b7447905198b69bc525963fd35b7c782', base='', keep=['data/*'], drop=['data/localization/*', '*socket.io*'],
         also=[
                dict(url='https://registry.npmjs.org/@emulatorjs/core-fceumm/-/core-fceumm-4.2.3.tgz', sha='30d4a5e46108328ac0434c14966c1af6c3cf1285c7e171b009bcba1bfbf06e43', keep=['*-wasm.data', 'reports/*'], drop=['*-thread-*'], to='data/cores/'),
                dict(url='https://registry.npmjs.org/@emulatorjs/core-gambatte/-/core-gambatte-4.2.3.tgz', sha='0df3d14845d81c04e8c2b0c968c59b867607244a4bdef9cd54899a0d152f43c0', keep=['*-wasm.data', 'reports/*'], drop=['*-thread-*'], to='data/cores/'),
                dict(url='https://registry.npmjs.org/@emulatorjs/core-mgba/-/core-mgba-4.2.3.tgz', sha='f7f012412b110f2c2b605044b21f892950d1e6ba3e5f2cab1b5d6d2a81ef58f7', keep=['*-wasm.data', 'reports/*'], drop=['*-thread-*'], to='data/cores/'),
                dict(url='https://registry.npmjs.org/@emulatorjs/core-smsplus/-/core-smsplus-4.2.3.tgz', sha='2976cf9cc575609654a3d667298e7acdc9c6cad0dbff7b3ce4d3fc647ed79673', keep=['*-wasm.data', 'reports/*'], drop=['*-thread-*'], to='data/cores/'),
                dict(url='https://registry.npmjs.org/@emulatorjs/core-stella2014/-/core-stella2014-4.2.3.tgz', sha='e5d8cefab7ea499e257e2acf6e6a6ce94fbe36d3af5213eec33b37d420fca682', keep=['*-wasm.data', 'reports/*'], drop=['*-thread-*'], to='data/cores/'),
         ],
         licenses={'fceumm': 'https://raw.githubusercontent.com/libretro/libretro-fceumm/HEAD/Copying', 'gambatte': 'https://raw.githubusercontent.com/libretro/gambatte-libretro/HEAD/COPYING', 'mgba': 'https://raw.githubusercontent.com/mgba-emu/mgba/HEAD/LICENSE', 'smsplus': 'https://raw.githubusercontent.com/libretro/smsplus-gx/HEAD/docs/license', 'stella2014': 'https://raw.githubusercontent.com/libretro/stella2014-libretro/HEAD/stella/license.txt'},
         pages=['bridge.js', 'page.css', 'retro/index.html'], changes='The start page is ours. Only five emulators are included, and playing together online was left out.',
         edits=[('data/loader.js', r'\s*"socket\.io\.min\.js",', ''),
                ('data/loader.js', r'\("undefined" != typeof EJS_DEBUG_XX && true === EJS_DEBUG_XX\)', 'true')]),
    dict(id='dos', name='js-dos', license='GPL-2.0', license_file='', home='https://github.com/caiiiycuk/js-dos',
         url='https://registry.npmjs.org/js-dos/-/js-dos-8.5.4.tgz', sha='cc4e9f22df73e925b237d58d5c9ac625ab5df6bf79b9d56be4ae3334893fc213', base='dist/', keep=['dist/js-dos.js', 'dist/js-dos.css', 'dist/emulators/*'], drop=['*.map', '*.symbols', '*wdosbox-x*', '*.d.ts'],
         licenses={'': 'https://raw.githubusercontent.com/caiiiycuk/emulators/HEAD/LICENSE'}, pages=['bridge.js', 'page.css', 'dos/index.html'], changes='The start page is ours. DOSBox-X, for running Windows 9x, was left out.', edits=[]),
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


def get(url): return urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'app-builder'}), timeout=90).read()


def fetch(app):
    raw = get(app['url'])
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
        kept, first = {}, None
        for part in [app] + app.get('also', []):
            files, sha = fetch(part); first = first or files
            if pin: print('PIN', part['url'], sha)
            elif sha != part['sha']: sys.exit('%s: the download does not match its checksum: %s' % (app['id'], part['url']))
            kept.update({part.get('to', '') + p[len(part.get('base', '')):]: d for p, d in files.items() if hit(p, part['keep']) and not hit(p, part['drop'])})
        for name, find, put in app['edits']:
            text, n = re.subn(find, put, kept[name].decode('utf-8'), flags=re.S)
            if not n: sys.exit('%s: an edit no longer matches %s: %s' % (app['id'], name, find))
            kept[name] = text.encode('utf-8')
        if app['license_file']: kept['LICENSE.txt'] = first[app['license_file']]
        for m in app.get('more', []): kept[m] = first[m]
        for part, url in app.get('licenses', {}).items(): kept['LICENSE%s.txt' % ('-' + part if part else '')] = get(url)
        for f in app.get('pages', []):
            with open(os.path.join(HERE, 'pages', f), 'rb') as h: kept[f.split('/')[-1]] = h.read()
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
