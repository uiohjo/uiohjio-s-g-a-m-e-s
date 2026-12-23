// Sound: one PulseAudio with an output of its own for each person, read back as plain 16-bit stereo at 48 kHz.
import { spawn, execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export async function startSound(dir) {
  if (process.env.SOUND === '0') return null;
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.chmodSync(dir, 0o700);
  const sock = path.join(dir, 'pulse'); fs.rmSync(sock, { force: true });
  const env = { ...process.env, PULSE_SERVER: 'unix:' + sock, PULSE_RUNTIME_PATH: dir, PULSE_COOKIE: path.join(dir, 'cookie') };
  let ok = true;
  const p = spawn('pulseaudio', ['--daemonize=no', '--exit-idle-time=-1', '--disallow-exit', '--log-level=error', '-n', '-L', 'module-native-protocol-unix auth-anonymous=1 socket=' + sock], { env, stdio: 'ignore' });
  p.on('error', () => { ok = false; }); p.on('exit', () => { ok = false; });
  for (let i = 0; i < 50 && ok && !fs.existsSync(sock); i++) await new Promise((r) => setTimeout(r, 100));
  if (!ok || !fs.existsSync(sock)) return null;
  const ctl = (...a) => new Promise((yes, no) => execFile('pactl', a, { env }, (e, out) => e ? no(e) : yes(out.trim())));
  return {
    async output(name) { // name: letters and digits only
      const id = await ctl('load-module', 'module-null-sink', 'sink_name=' + name, 'rate=48000', 'channels=2');
      return { env: { PULSE_SERVER: env.PULSE_SERVER, PULSE_COOKIE: env.PULSE_COOKIE, PULSE_SINK: name }, close: () => ctl('unload-module', id).catch(() => {}),
        read(onData) {
          const r = spawn('parec', ['-d', name + '.monitor', '--format=s16le', '--rate=48000', '--channels=2', '--latency-msec=20'], { env, stdio: ['ignore', 'pipe', 'ignore'] });
          let rest = Buffer.alloc(0); const SIZE = 3840; // 20 ms
          r.on('error', () => {});
          r.stdout.on('data', (d) => { rest = Buffer.concat([rest, d]); while (rest.length >= SIZE) { const c = rest.subarray(0, SIZE); rest = rest.subarray(SIZE); if (c.some((x) => x)) onData(c); } });
          return () => r.kill();
        } };
    },
    stop: () => p.kill()
  };
}
