// Uiohjo browser server: a real Chromium for each person with a key, shown in the Browser window of the desktop.
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { accept } from './ws.mjs';
import { makeGate } from './net.mjs';
import { startSound } from './sound.mjs';
import { Session } from './session.mjs';
import { DATA, whoHas, readKeys } from './keys.mjs';

const list = (v) => String(v || '').split(',').map((s) => s.trim()).filter(Boolean);
export async function start({ port = +(process.env.PORT || 8790), host = process.env.HOST || '127.0.0.1', origins = list(process.env.ORIGINS || 'https://sueur.info,https://www.sueur.info'), most = +(process.env.MAX_PEOPLE || 3), idle = +(process.env.IDLE_MINUTES || 5) * 60000, allow = list(process.env.ALLOW_PRIVATE), data = DATA } = {}) {
  const gate = await makeGate(allow), sound = await startSound(path.join(data, 'sound')), people = new Map(), sockets = new Set();
  let waiting = 0;
  async function session(name) {
    for (;;) {
      const old = people.get(name);
      if (old) { const s = await old; if (!s.ended && !s.stopping) return s; await s.stopping; if (people.get(name) === old) people.delete(name); continue; }
      if (people.size >= most) return null;
      const s = new Session({ name, dir: path.join(data, 'people', name), gate, sound, onEnd: () => { if (people.get(name) === job) people.delete(name); } });
      const job = s.start().then(() => s, (e) => { if (people.get(name) === job) people.delete(name); s.end(); throw e; });
      people.set(name, job); return job;
    }
  }
  const halt = (s) => s.stopping || (s.stopping = s.stop());
  const server = http.createServer((req, res) => { res.writeHead(req.url === '/' ? 200 : 404, { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff' }).end(req.url === '/' ? 'The Uiohjo browser server is running.\n' : 'Not found\n'); });
  server.on('upgrade', (req, sock, head) => {
    sock.on('error', () => {});
    if (!origins.includes(req.headers.origin) || waiting >= 50) { sock.end('HTTP/1.1 403 Forbidden\r\n\r\n'); return; }
    const ws = accept(req, sock, head); if (!ws) return;
    sockets.add(ws); waiting++; let known = false; const settle = () => { if (!known) { known = true; waiting--; clearTimeout(slow); } };
    const slow = setTimeout(() => ws.close(4001), 10000);
    ws.onclose = settle;
    ws.onmessage = async (m) => {
      ws.onmessage = null; settle();
      const who = m.t === 'hello' ? whoHas(m.key, data) : null;
      if (!who) { ws.send({ t: 'no', why: 'key' }); ws.close(4003); return; }
      try {
        let s = await session(who.name);
        if (s && m.wipe === true) { await halt(s); fs.rmSync(s.dir, { recursive: true, force: true }); s = await session(who.name); } // "Clear browsing data"
        if (!s) { ws.send({ t: 'no', why: 'full' }); ws.close(4004); return; }
        if (ws.open) { ws.who = who; s.join(ws, m); } else s.lastUsed = Date.now();
      } catch (e) { console.error('Chromium did not start: ' + e.message); ws.send({ t: 'no', why: 'start' }); ws.close(4005); }
    };
  });
  const tick = setInterval(async () => {
    const keys = readKeys(data);
    for (const ws of sockets) { if (!ws.open) sockets.delete(ws); else if (ws.who && !keys.some((k) => k.hash === ws.who.hash)) ws.close(4003); else ws.ping(); }
    for (const job of people.values()) { const s = await job.catch(() => null); if (s && !s.stopping && !s.ws && Date.now() - s.lastUsed > idle) halt(s); }
  }, Math.min(25000, Math.max(200, idle / 2)));
  await new Promise((r, no) => { server.once('error', no); server.listen(port, host, r); });
  return { port: server.address().port, sound: !!sound, people, async close() { clearInterval(tick); server.close(); await Promise.all([...people.values()].map((j) => j.then(halt, () => {}))); for (const ws of sockets) ws.close(); server.closeAllConnections(); gate.close(); if (sound) sound.stop(); } };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const s = await start();
  console.log('Browser server on port ' + s.port + (s.sound ? ', with sound' : ', without sound (PulseAudio was not found)') + '. ' + readKeys().length + ' key(s).');
  let going = false; for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, async () => { if (going) return; going = true; setTimeout(() => process.exit(1), 8000).unref(); await s.close(); process.exit(0); });
}
