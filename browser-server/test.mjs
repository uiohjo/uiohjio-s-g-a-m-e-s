// Tests for the browser server. Needs Chromium (CHROME=/path if it is not in the usual place); add NO_SANDBOX=1 when run as root.
//   node test.mjs [name filter]
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uiohjo-browser-')); process.env.DATA = dir;
const { start } = await import('./src/server.mjs'); const { addKey } = await import('./src/keys.mjs'); const { isPublic } = await import('./src/net.mjs');
const ORIGIN = 'https://sueur.info', ok = assert.ok, sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let uploaded = '';
const PAGES = {
  '/': '<title>First page</title><link rel=icon href=/i.png><body style="margin:0;font:20px sans-serif"><a id=a href="/two" style="position:absolute;left:0;top:0;width:200px;height:40px">Go to two</a><a href="/two?n" target=_blank style="position:absolute;left:0;top:50px;width:200px;height:40px">New tab</a><input id=i style="position:absolute;left:0;top:100px;width:200px;height:30px" oninput="document.title=this.value"><select id=s style="position:absolute;left:0;top:150px;width:200px;height:30px" onchange="document.title=\'picked \'+this.value"><option>one<option>two<option>three</select><button style="position:absolute;left:0;top:200px;width:200px;height:30px" onclick="document.title=\'said \'+prompt(\'Name?\',\'x\')">ask</button><a href=/file style="position:absolute;left:0;top:250px;width:200px;height:30px">download</a><input type=file id=f style="position:absolute;left:0;top:300px;width:200px;height:30px" onchange="this.files[0].text().then(t=>document.title=this.files[0].name+\':\'+t)"><button style="position:absolute;left:0;top:350px;width:200px;height:30px" onclick="navigator.clipboard.writeText(\'from a button\')">copy</button>',
  '/two': '<title>Second page</title><body>two<div style="height:4000px"></div><script>addEventListener("scroll",()=>document.title="y"+Math.round(scrollY))</script>',
  '/cookie': '<body><script>document.title="had "+document.cookie;document.cookie="a=1;max-age=9999"</script>',
  '/outer': 'OUTER', '/inner': '<body style="margin:0"><select style="position:absolute;left:0;top:0;width:150px;height:30px" onchange="document.body.style.background=\'#0f0\';parent.postMessage(this.value,\'*\')"><option>a<option>b</select><input style="position:absolute;left:0;top:50px;width:150px;height:30px" oninput="parent.postMessage(this.value,\'*\')">', '/sound': '<title>s</title><button style="position:absolute;left:0;top:0;width:200px;height:40px" onclick="const c=new AudioContext(),o=c.createOscillator();o.connect(c.destination);o.start()">play</button>'
};
const site = http.createServer((q, r) => {
  const p = q.url.split('?')[0];
  if (p === '/file') { r.writeHead(200, { 'content-type': 'application/octet-stream', 'content-disposition': 'attachment; filename="note.bin"' }).end(Buffer.alloc(300000, 7)); return; }
  if (p === '/i.png') { r.writeHead(200, { 'content-type': 'image/png' }).end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')); return; }
  r.writeHead(PAGES[p] ? 200 : 404, { 'content-type': 'text/html', ...(p === '/inner' ? {} : { 'x-frame-options': 'DENY' }) }).end(p === '/outer' ? '<title>outer</title><body style="margin:0"><iframe src="http://localhost:' + site.address().port + '/inner" style="position:absolute;left:100px;top:100px;width:300px;height:200px;border:0"></iframe><script>onmessage=(e)=>document.title="got "+e.data</script>' : PAGES[p] || 'none');
});
await new Promise((r) => site.listen(0, '127.0.0.1', r)); const S = 'http://127.0.0.1:' + site.address().port;
const secret = http.createServer((q, r) => { r.end('<title>SECRET</title>'); }); await new Promise((r) => secret.listen(0, '127.0.0.1', r));
const srv = await start({ port: 0, allow: ['127.0.0.1:' + site.address().port, 'localhost:' + site.address().port], idle: 1500, most: 2 });

async function join(key, more = {}, origin = ORIGIN) {
  const ws = new WebSocket('ws://127.0.0.1:' + srv.port, { headers: { origin } }); ws.binaryType = 'arraybuffer';
  const d = { ws, all: [], frames: 0, frame: null, sound: 0, files: {}, tabs: [], active: null, closed: 0 };
  ws.onmessage = (e) => {
    if (typeof e.data !== 'string') { const b = Buffer.from(e.data); if (b[0] === 1) { d.frames++; d.frame = b.subarray(1); d.send({ t: 'ack' }); } else if (b[0] === 2) d.sound += b.length - 2; else { const id = b.readUInt32BE(1); d.files[id] = (d.files[id] || 0) + b.length - 5; } return; }
    const m = JSON.parse(e.data); d.all.push(m); if (m.t === 'tabs') { d.tabs = m.tabs; d.active = m.active; }
  };
  ws.onclose = (e) => { d.closed = e.code || 1; }; ws.onerror = () => { d.closed = d.closed || 1; };
  d.send = (o) => { if (ws.readyState === 1) ws.send(JSON.stringify(o)); };
  d.until = async (f, what) => { for (let i = 0; i < 400; i++) { const v = f(); if (v) return v; await sleep(25); } throw new Error('waited for ' + what + '; tabs ' + JSON.stringify(d.tabs).slice(0, 500) + ' last ' + JSON.stringify(d.all.at(-1)).slice(0, 200)); };
  d.got = (t, n = 0) => d.until(() => d.all.slice(n).find((m) => m.t === t), t);
  d.tab = () => d.tabs.find((t) => t.id === d.active) || {};
  d.title = (t) => d.until(() => d.tab().title === t && !d.tab().loading, 'the title ' + t);
  let n = 0; d.visit = async (url, title) => { const ref = 'r' + (++n) + Math.random(); d.send({ t: 'new', url, ref }); await d.until(() => d.tab().ref === ref && !d.tab().loading && (title === undefined ? d.tab().title : d.tab().title === title), url); return ref; };
  d.click = (x, y, b = 0) => { d.send({ t: 'move', x, y }); d.send({ t: 'down', x, y, b, bs: 1, n: 1 }); d.send({ t: 'up2', x, y, b, n: 1 }); };
  await new Promise((r) => { ws.onopen = r; setTimeout(r, 3000); });
  if (key) d.send({ t: 'hello', key, w: 800, h: 600, dpr: 1, ...more });
  return d;
}
const size = (b) => { let i = 2; while (!(b[i] === 0xff && b[i + 1] >= 0xc0 && b[i + 1] <= 0xc2)) i += 2 + b.readUInt16BE(i + 2); return b.readUInt16BE(i + 7) + 'x' + b.readUInt16BE(i + 5); };
const max = addKey('max'), ann = addKey('ann');

const tests = {
  async 'only a known key from an allowed page gets in'() {
    const a = await join('wrong'); ok((await a.got('no')).why === 'key'); await a.until(() => a.closed, 'close');
    const b = await join(max, {}, 'https://evil.example'); await b.until(() => b.closed, 'refusal'); ok(!b.all.length);
    ok(!fs.readFileSync(path.join(dir, 'keys.json'), 'utf8').includes(max), 'the key itself is stored');
    for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '172.20.0.1', '169.254.169.254', '100.100.1.1', '::1', 'fd00::1', 'fe80::1', '::ffff:10.0.0.1', '64:ff9b::a00:1', '2002:a00:1::', '0.0.0.0']) ok(!isPublic(ip), ip);
    for (const ip of ['1.1.1.1', '140.82.121.4', '2606:4700::1111']) ok(isPublic(ip), ip);
  },
  async 'browsing: picture, links, history, new tabs, typing, zoom'() {
    const d = await join(max); await d.got('ready');
    const ref = await d.visit(S + '/', 'First page');
    ok(d.tab().ref === ref && d.tab().url === S + '/' && !d.tab().back, JSON.stringify(d.tab()));
    await d.until(() => d.frame && size(d.frame) === '800x600', 'a picture');
    await d.until(() => /^data:image\/png/.test(d.tab().icon), 'the icon');
    d.click(20, 110); await d.until(() => d.all.some((m) => m.t === 'edit' && m.on), 'focus');
    for (const k of 'Hi') { d.send({ t: 'key', key: k, code: 'Key' + k.toUpperCase(), kc: k.toUpperCase().charCodeAt(0) }); d.send({ t: 'key', up: true, key: k, kc: k.toUpperCase().charCodeAt(0) }); }
    d.send({ t: 'text', text: ' ünd ✓' }); await d.until(() => d.tab().title === 'Hi ünd ✓', 'typed text');
    let n = d.all.length; for (const k of ['a', 'c']) d.send({ t: 'key', key: k, code: 'Key' + k.toUpperCase(), kc: k.toUpperCase().charCodeAt(0), mod: 2 }); ok((await d.got('copy', n)).text === 'Hi ünd ✓');
    d.send({ t: 'move', x: 30, y: 20 }); await d.until(() => d.all.some((m) => m.t === 'cursor' && m.cursor === 'pointer' && m.link === S + '/two'), 'the hand and the link');
    n = d.all.length; d.click(30, 20, 2); ok((await d.got('menu', n)).link === S + '/two');
    d.click(30, 20); await d.title('Second page'); ok(d.tab().back && !d.tab().forward, 'back is possible');
    d.send({ t: 'wheel', x: 100, y: 100, dx: 0, dy: 300 }); await d.until(() => d.tab().title === 'y300', 'scrolling');
    d.send({ t: 'back' }); await d.title('Hi ünd ✓'); await d.until(() => d.tab().forward && !d.tab().back, 'only forward is left'); d.send({ t: 'forward' }); await d.until(() => d.tab().url === S + '/two', 'forward'); d.send({ t: 'back' }); await d.title('Hi ünd ✓');
    await sleep(400); const was = d.active, many = d.tabs.length; d.click(30, 70); await d.title('Second page'); ok(d.tabs.length === many + 1 && d.active !== was);
    d.send({ t: 'close', id: d.active }); await d.until(() => d.tabs.length === many && d.active === was, 'back to the opener');
    d.click(30, 70, 1); await d.until(() => d.tabs.length === many + 1 && d.tabs.every((t) => t.title), 'a tab behind'); ok(d.active === was, 'the middle button keeps this tab in front');
    d.send({ t: 'close', id: d.tabs.at(-1).id }); d.send({ t: 'zoom', z: 2 }); await d.until(() => d.tab().zoom === 2, 'zoom'); await sleep(500); d.click(60, 40); await d.title('Second page');
    d.send({ t: 'zoom', z: 1 }); d.send({ t: 'size', w: 640, h: 400, dpr: 2 }); await d.until(() => size(d.frame) === '1280x800', 'a sharp picture'); d.ws.close();
  },
  async 'lists, questions, downloads, uploads, copy buttons'() {
    const d = await join(max); await d.got('ready'); await d.visit(S + '/', 'First page'); await d.until(() => d.frames, 'a picture');
    let n = d.all.length; d.click(20, 160); const s = await d.got('select', n); ok(s.options.map((o) => o.t).join() === 'one,two,three' && s.index === 0); d.send({ t: 'pick', i: 2 }); await d.until(() => d.tab().title === 'picked three', 'the choice');
    d.click(20, 210); const q = await d.got('dialog'); ok(q.kind === 'prompt' && q.text === 'Name?' && q.value === 'x'); d.send({ t: 'dialog', id: q.id, ok: true, text: 'Max' }); await d.until(() => d.tab().title === 'said Max', 'the answer');
    d.click(20, 260); const f = await d.until(() => d.all.find((m) => m.t === 'file' && m.state === 'done'), 'the download'); ok(f.name === 'note.bin' && d.files[f.id] === 300000, d.files[f.id]);
    d.click(20, 310); ok((await d.got('files')).many === false); d.send({ t: 'up', n: 0, name: '../../x.txt', data: Buffer.from('hello').toString('base64') }); d.send({ t: 'upend' }); await d.until(() => /x\.txt:hello$/.test(d.tab().title), 'the upload');
    n = d.all.length; d.click(20, 360); ok((await d.got('copy', n)).text === 'from a button');
    n = d.all.length; d.send({ t: 'find', text: 'New tab' }); ok((await d.got('found', n)).ok); n = d.all.length; d.send({ t: 'find', text: 'nowhere' }); ok(!(await d.got('found', n)).ok);
    d.ws.close();
  },
  async 'frames of another site inside a page: lists, typing, pointer'() {
    const d = await join(max); await d.got('ready'); await d.visit(S + '/outer', 'outer'); await sleep(500);
    const n = d.all.length; d.click(120, 110); await d.got('select', n); d.send({ t: 'pick', i: 1 }); await d.until(() => d.tab().title === 'got b', 'the choice in the frame');
    d.click(120, 160); await d.until(() => d.all.slice(n).some((m) => m.t === 'edit' && m.on), 'focus in the frame'); await sleep(100); d.send({ t: 'text', text: 'hey' }); await d.until(() => d.tab().title === 'got hey', 'typing in the frame'); await d.until(() => d.all.slice(n).some((m) => m.t === 'cursor' && m.cursor === 'text'), 'the text pointer'); d.ws.close();
  },
  async 'closed doors: this computer, the home network, files and Chromium pages'() {
    const d = await join(max); await d.got('ready'); await d.visit(S + '/', 'First page');
    for (const url of ['http://127.0.0.1:' + secret.address().port + '/', 'http://localhost:' + secret.address().port + '/', 'http://[::1]:' + secret.address().port + '/', 'http://2130706433:' + secret.address().port + '/']) {
      d.send({ t: 'go', url }); await d.until(() => d.tab().url === new URL(url).href && !d.tab().loading, url); await sleep(150); ok(!/SECRET/.test(d.tab().title), url + ' was reached');
    }
    d.send({ t: 'go', url: S + '/two' }); await d.title('Second page');
    for (const url of ['file:///etc/passwd', 'chrome://version', 'javascript:document.title=1', 'view-source:' + S, 'data:text/html,x']) d.send({ t: 'go', url }); await sleep(400); ok(d.tab().title === 'Second page' && d.tab().url === S + '/two', d.tab().url);
    d.ws.close();
  },
  async 'two people are apart, tabs and cookies return, one can start over, and a removed key ends it'() {
    const a = await join(max); await a.got('ready'); await a.visit(S + '/cookie', 'had');
    const b = await join(ann); await b.got('ready'); ok(!b.tabs.length); await b.visit(S + '/cookie', 'had');
    const a2 = await join(max); await a2.got('ready'); await a.got('taken'); await a2.until(() => a2.tabs.length, 'the same tabs');
    const count = a2.tabs.length; a2.ws.close(); await a.until(() => !srv.people.has('max'), 'the browser to stop when nobody is there');
    const a3 = await join(max); await a3.until(() => a3.tabs.length === count && a3.tabs.some((t) => t.title === 'had a=1'), 'tabs and cookies'); a3.ws.close();
    const a4 = await join(max, { wipe: true }); await a4.got('ready'); await a4.visit(S + '/cookie', 'had'); ok(a4.tabs.length === 1, 'a clean start');
    fs.writeFileSync(path.join(dir, 'keys.json'), JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, 'keys.json'))).filter((k) => k.name !== 'ann'))); await b.until(() => b.closed, 'the end of a removed key'); a4.ws.close();
  },
  async 'sound'() {
    if (!srv.sound) { console.log('     (skipped: PulseAudio is not installed)'); return; }
    const d = await join(max); await d.got('ready'); await d.visit(S + '/sound', 's'); const quiet = d.sound; await sleep(300); ok(d.sound === quiet, 'silence is not sent'); d.click(20, 20); await d.until(() => d.sound > 96000, 'half a second of sound'); d.ws.close();
  }
};
let bad = 0;
for (const [name, fn] of Object.entries(tests)) { if (process.argv[2] && !name.includes(process.argv[2])) continue; const t = Date.now(); try { await fn(); console.log('PASS ' + name + ' (' + (Date.now() - t) + ' ms)'); } catch (e) { bad++; console.log('FAIL ' + name + '\n  ' + e.message); } }
await srv.close(); site.close(); secret.close(); site.closeAllConnections(); secret.closeAllConnections(); fs.rmSync(dir, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
