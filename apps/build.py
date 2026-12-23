#!/usr/bin/env python3
"""Packs the marketplace apps: python3 apps/build.py
Each folder in apps/src (app.json, app.html, icon.svg) becomes apps/<id>.json, one self-contained package.
apps/catalog.json lists them with the SHA-256 of each package; the desktop refuses a package that does not match."""
import base64, hashlib, json, os

HERE = os.path.dirname(os.path.abspath(__file__))
SRC = os.path.join(HERE, 'src')

def rd(*p):
    with open(os.path.join(SRC, *p), encoding='utf-8') as f: return f.read()

base, apps = rd('base.css').strip(), []
for d in sorted(os.listdir(SRC)):
    if not os.path.isdir(os.path.join(SRC, d)): continue
    m = json.loads(rd(d, 'app.json'))
    assert m['id'] == d, d
    m['icon'] = 'data:image/svg+xml;base64,' + base64.b64encode(rd(d, 'icon.svg').encode()).decode()
    text = json.dumps(dict(format='uiohjo-app-1', **m, html=rd(d, 'app.html').replace('/*base*/', base)), ensure_ascii=False, indent=1) + '\n'
    with open(os.path.join(HERE, d + '.json'), 'w', encoding='utf-8', newline='\n') as f: f.write(text)
    apps.append(dict({k: m[k] for k in ('id', 'name', 'version', 'author', 'shelf', 'tags', 'description', 'capabilities', 'icon')},
                     file=d + '.json', bytes=len(text.encode()), sha256=hashlib.sha256(text.encode()).hexdigest()))
with open(os.path.join(HERE, 'catalog.json'), 'w', encoding='utf-8', newline='\n') as f:
    f.write(json.dumps(dict(format='uiohjo-catalog-1', apps=apps), ensure_ascii=False, indent=1) + '\n')
print('packed', ', '.join(a['id'] for a in apps))
