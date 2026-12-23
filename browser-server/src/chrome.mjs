// Starts Chromium and talks to it over a pipe (the DevTools protocol), so no debugging port is ever open.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export function findChrome() {
  const all = [process.env.CHROME, '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium'];
  const hit = all.filter(Boolean).find((p) => fs.existsSync(p));
  if (!hit) throw new Error('Chromium was not found. Install it, or set CHROME to its full path.');
  return hit;
}
export async function startChrome({ profile, proxy, env = {}, onEvent, onExit }) {
  const args = ['--headless=new', '--remote-debugging-pipe', '--user-data-dir=' + profile, '--force-device-scale-factor=2', '--window-size=1280,800',
    '--proxy-server=http://127.0.0.1:' + proxy, '--proxy-bypass-list=<-loopback>', // even "localhost" goes through the gate
    '--webrtc-ip-handling-policy=disable_non_proxied_udp', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp', // calls would go around it
    '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync', '--disable-dev-shm-usage', '--hide-crash-restore-bubble', '--password-store=basic', '--use-mock-keychain', 'about:blank'];
  if (process.env.NO_SANDBOX === '1') args.unshift('--no-sandbox');
  const keep = {}; for (const k of ['PATH', 'HOME', 'LANG', 'TZ', 'TMPDIR', 'XDG_RUNTIME_DIR', 'FONTCONFIG_PATH']) if (process.env[k]) keep[k] = process.env[k];
  const child = spawn(findChrome(), args, { stdio: ['ignore', 'ignore', process.env.DEBUG ? 'inherit' : 'ignore', 'pipe', 'pipe'], env: { ...keep, ...env } });
  const wait = new Map(); let n = 0, parts = [], dead = false;
  const gone = () => { if (dead) return; dead = true; for (const w of wait.values()) w[1](new Error('The browser stopped.')); wait.clear(); onExit(); };
  child.on('exit', gone); child.on('error', gone); child.stdio[3].on('error', () => {}); child.stdio[4].on('error', () => {});
  child.stdio[4].on('data', (d) => {
    let i;
    while ((i = d.indexOf(0)) >= 0) {
      parts.push(d.subarray(0, i)); d = d.subarray(i + 1);
      const m = JSON.parse(Buffer.concat(parts).toString('utf8')); parts = [];
      if (m.id) { const w = wait.get(m.id); wait.delete(m.id); if (w) { if (m.error) w[1](new Error(m.error.message)); else w[0](m.result); } }
      else try { onEvent(m.method, m.params, m.sessionId); } catch (e) { console.error(e); }
    }
    if (d.length) parts.push(d);
  });
  const send = (method, params = {}, sessionId) => dead ? Promise.reject(new Error('The browser stopped.')) : new Promise((yes, no) => { wait.set(++n, [yes, no]); child.stdio[3].write(JSON.stringify({ id: n, method, params, sessionId }) + '\0'); });
  const agent = (await send('Browser.getVersion')).userAgent.replace('HeadlessChrome', 'Chrome'); // it is driven by a person; many sites turn the headless name away
  return { send, agent, stop: () => new Promise((r) => { if (dead) return r(); child.once('exit', () => r()); send('Browser.close').catch(() => {}); setTimeout(() => child.kill('SIGKILL'), 4000).unref(); }) };
}
