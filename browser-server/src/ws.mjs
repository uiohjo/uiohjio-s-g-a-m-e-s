// The server side of WebSocket (RFC 6455), as much as is needed here: Node has a client but no server of its own.
import { createHash } from 'node:crypto';

const MAX = 1024 * 1024; // the largest message a client may send
export function accept(req, sock, head) {
  const key = req.headers['sec-websocket-key'];
  if (!/^websocket$/i.test(req.headers.upgrade || '') || req.headers['sec-websocket-version'] !== '13' || !/^[A-Za-z0-9+/]{22}==$/.test(key || '')) { sock.end('HTTP/1.1 400 Bad Request\r\n\r\n'); return null; }
  sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ' + createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64') + '\r\n\r\n');
  sock.setNoDelay(true); sock.setTimeout(0);
  const ws = { onmessage: null, onclose: null, open: true, alive: true };
  let buf = Buffer.alloc(0), parts = [], size = 0;
  const frame = (op, data) => {
    if (!ws.open || sock.destroyed) return;
    const n = data.length, h = n < 126 ? Buffer.from([0x80 | op, n]) : n < 65536 ? Buffer.from([0x80 | op, 126, n >> 8, n & 255]) : Buffer.alloc(10);
    if (n >= 65536) { h[0] = 0x80 | op; h[1] = 127; h.writeBigUInt64BE(BigInt(n), 2); }
    sock.cork(); sock.write(h); sock.write(data); sock.uncork();
  };
  const end = () => { if (!ws.open) return; ws.open = false; sock.destroy(); if (ws.onclose) ws.onclose(); };
  ws.send = (o) => frame(1, Buffer.from(JSON.stringify(o)));
  ws.sendBytes = (b) => frame(2, b);
  ws.waiting = () => sock.writableLength;
  ws.close = (code = 1000) => { frame(8, Buffer.from([code >> 8, code & 255])); setTimeout(end, 200).unref(); };
  ws.ping = () => { if (!ws.alive) { end(); return; } ws.alive = false; frame(9, Buffer.alloc(0)); };
  const feed = (d) => {
    buf = buf.length ? Buffer.concat([buf, d]) : d;
    while (ws.open && buf.length >= 2) {
      const fin = buf[0] & 0x80, op = buf[0] & 15, masked = buf[1] & 0x80; let n = buf[1] & 127, at = 2;
      if (n === 126) { if (buf.length < 4) return; n = buf.readUInt16BE(2); at = 4; } else if (n === 127) { if (buf.length < 10) return; n = Number(buf.readBigUInt64BE(2)); at = 10; }
      if (!masked || (buf[0] & 0x70) || n > MAX || size + n > MAX) { end(); return; }
      if (buf.length < at + 4 + n) return;
      const mask = buf.subarray(at, at + 4), data = Buffer.from(buf.subarray(at + 4, at + 4 + n));
      for (let i = 0; i < n; i++) data[i] ^= mask[i & 3];
      buf = buf.subarray(at + 4 + n);
      if (op === 8) { frame(8, data.subarray(0, 2)); end(); return; }
      if (op === 9) { frame(10, data); continue; }
      if (op === 10) { ws.alive = true; continue; }
      parts.push(data); size += n;
      if (!fin) continue;
      const text = Buffer.concat(parts).toString('utf8'); parts = []; size = 0;
      let o; try { o = JSON.parse(text); } catch { end(); return; }
      if (o && typeof o === 'object' && ws.onmessage) ws.onmessage(o);
    }
  };
  sock.on('data', feed); sock.on('close', end); sock.on('error', end);
  if (head && head.length) setImmediate(feed, head);
  return ws;
}
