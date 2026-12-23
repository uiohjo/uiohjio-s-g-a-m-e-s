// The way out. Every connection Chromium makes goes through this small proxy, which refuses addresses that are not on the
// public internet. Without it, anyone with a key could open the router, a printer or another server in the house.
// The name is looked up here and the connection goes to that very address, so a name cannot change its answer in between.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import dns from 'node:dns/promises';

const closed = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4]]) closed.addSubnet(a, n, 'ipv4');
const global6 = new net.BlockList(); global6.addSubnet('2000::', 3, 'ipv6'); // only this part of IPv6 is the public internet
const closed6 = new net.BlockList(); for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) closed6.addSubnet(a, n, 'ipv6'); // tunnels can hide an IPv4 address

export function isPublic(ip) {
  const v = net.isIP(ip);
  if (v === 4) return !closed.check(ip, 'ipv4');
  return v === 6 && global6.check(ip, 'ipv6') && !closed6.check(ip, 'ipv6'); // ::1, fc00::, fe80:: and ::ffff:10.0.0.1 are all outside 2000::/3
}

export function makeGate(allow = []) { // allow: 'host:port' entries that may be private, for tests or on the owner's wish
  async function find(host, port) {
    host = host.replace(/^\[|\]$/g, '').replace(/\.$/, '').toLowerCase();
    const all = net.isIP(host) ? [{ address: host }] : await dns.lookup(host, { all: true, verbatim: false });
    if (allow.includes(host + ':' + port)) return all[0].address;
    const good = all.filter((a) => isPublic(a.address));
    if (!good.length || good.length !== all.length) throw Object.assign(new Error('This address is not on the public internet.'), { code: 'PRIVATE' });
    return good[0].address;
  }
  const server = http.createServer(async (req, res) => {
    let u; try { u = new URL(req.url); } catch { res.writeHead(400).end(); return; }
    if (u.protocol !== 'http:') { res.writeHead(400).end(); return; }
    try {
      const port = +u.port || 80, ip = await find(u.hostname, port), headers = { ...req.headers };
      for (const h of ['proxy-connection', 'proxy-authorization', 'connection', 'keep-alive', 'te', 'upgrade']) delete headers[h];
      const out = http.request({ host: ip, port, method: req.method, path: u.pathname + u.search, headers, setHost: false, agent: false }, (r) => {
        const h = { ...r.headers }; delete h.connection; delete h['keep-alive'];
        res.writeHead(r.statusCode, r.statusMessage, h); r.pipe(res);
      });
      out.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      res.on('close', () => out.destroy());
      req.pipe(out);
    } catch (e) { res.writeHead(e.code === 'PRIVATE' ? 403 : 502, { 'content-type': 'text/plain; charset=utf-8' }).end(e.code === 'PRIVATE' ? e.message : 'This site could not be found.'); }
  });
  server.on('connect', async (req, sock, head) => {
    sock.on('error', () => {});
    const m = /^(.+):(\d+)$/.exec(req.url);
    try {
      if (!m) throw new Error('bad');
      const ip = await find(m[1], +m[2]);
      if (sock.destroyed) return;
      const up = net.connect(+m[2], ip, () => { sock.write('HTTP/1.1 200 OK\r\n\r\n'); if (head.length) up.write(head); up.pipe(sock); sock.pipe(up); });
      up.on('error', () => sock.destroy()); up.on('close', () => sock.destroy()); sock.on('close', () => up.destroy());
    } catch (e) { sock.end('HTTP/1.1 ' + (e.code === 'PRIVATE' ? '403 Forbidden' : '502 Bad Gateway') + '\r\n\r\n'); }
  });
  server.on('clientError', (e, s) => s.destroy());

  // A site's small icon, as a data URL. No cookies are sent.
  async function icon(url, hops = 3) {
    const u = new URL(url);
    if (!/^https?:$/.test(u.protocol) || !hops) throw new Error('no icon');
    const port = +u.port || (u.protocol === 'https:' ? 443 : 80), ip = await find(u.hostname, port);
    return new Promise((yes, no) => {
      const q = (u.protocol === 'https:' ? https : http).get({ host: ip, port, path: u.pathname + u.search, servername: net.isIP(u.hostname) ? undefined : u.hostname, headers: { host: u.host, 'user-agent': 'Mozilla/5.0', accept: 'image/*' }, agent: false, timeout: 6000 }, (r) => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location) { r.destroy(); icon(new URL(r.headers.location, u).href, hops - 1).then(yes, no); return; }
        const type = String(r.headers['content-type'] || '').split(';')[0].trim().toLowerCase(), parts = []; let size = 0;
        if (r.statusCode !== 200 || !/^image\/(png|jpeg|gif|webp|svg\+xml|x-icon|vnd\.microsoft\.icon)$/.test(type)) { r.destroy(); no(new Error('no icon')); return; }
        r.on('data', (d) => { size += d.length; if (size > 60000) { r.destroy(); no(new Error('too big')); } else parts.push(d); });
        r.on('end', () => yes('data:' + type + ';base64,' + Buffer.concat(parts).toString('base64'))); r.on('error', no);
      });
      q.on('timeout', () => q.destroy(new Error('slow'))); q.on('error', no);
    });
  }
  return new Promise((done) => server.listen(0, '127.0.0.1', () => done({ port: server.address().port, icon, close: () => { server.close(); server.closeAllConnections(); } })));
}
