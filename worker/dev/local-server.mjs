// Local accounts API: node worker/dev/local-server.mjs [port]
// Runs the real Worker code (src/index.js) on Node with a SQLite file standing in for D1.
// Env: ALLOWED_ORIGINS (default http://localhost:8080,http://127.0.0.1:8080), DB_FILE (default worker/dev/local.sqlite)
import http from 'node:http';
import worker from '../src/index.js';
import { makeD1 } from './d1-shim.mjs';
import { makeR2 } from './r2-shim.mjs';

const port = Number(process.argv[2] || 8787);
const env = {
  DB: makeD1(process.env.DB_FILE || new URL('./local.sqlite', import.meta.url).pathname),
  ALLOWED_ORIGINS: process.env.ALLOWED_ORIGINS || 'http://localhost:8080,http://127.0.0.1:8080',
  SESSION_DAYS: process.env.SESSION_DAYS || '30',
  DESKTOP_FILES: makeR2(),
};

http.createServer(async (req, res) => {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (v != null) headers.set(k, Array.isArray(v) ? v.join(', ') : v);
  headers.set('CF-Connecting-IP', req.socket.remoteAddress || 'local');
  const body = chunks.length && !['GET', 'HEAD'].includes(req.method) ? Buffer.concat(chunks) : undefined;
  const out = await worker.fetch(new Request('http://localhost:' + port + req.url, { method: req.method, headers, body }), env);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  res.end(Buffer.from(await out.arrayBuffer()));
}).listen(port, () => console.log('BYOG accounts API on http://localhost:' + port + ' (origins: ' + env.ALLOWED_ORIGINS + ')'));
