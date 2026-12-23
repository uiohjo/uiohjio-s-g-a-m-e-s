// Who may use the server. One key per person; only a fingerprint (SHA-256) of each key is kept.
//   node src/keys.mjs add <name>      make a key and print the code to paste into Browser
//   node src/keys.mjs remove <name>   take it away (add "--data" to delete their browser data too)
//   node src/keys.mjs list
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

export const DATA = path.resolve(process.env.DATA || 'data');
const at = (dir) => path.join(dir, 'keys.json');
const hash = (k) => createHash('sha256').update(k).digest('hex');
export function readKeys(dir = DATA) { try { return JSON.parse(fs.readFileSync(at(dir), 'utf8')); } catch (e) { if (e.code === 'ENOENT') return []; throw e; } }
function write(list, dir = DATA) { fs.mkdirSync(dir, { recursive: true, mode: 0o700 }); fs.writeFileSync(at(dir) + '.new', JSON.stringify(list, null, 1), { mode: 0o600 }); fs.renameSync(at(dir) + '.new', at(dir)); }
export function whoHas(key, dir = DATA) { const h = typeof key === 'string' && key.length < 200 ? hash(key) : ''; return h ? readKeys(dir).find((k) => k.hash === h) || null : null; }
export function addKey(name, dir = DATA) {
  name = String(name || '').toLowerCase(); if (!/^[a-z0-9]{1,20}$/.test(name)) throw new Error('Use 1 to 20 letters and digits for the name.');
  const key = randomBytes(24).toString('base64url'); write(readKeys(dir).filter((k) => k.name !== name).concat({ name, hash: hash(key), made: new Date().toISOString() }), dir); return key;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [cmd, name, flag] = process.argv.slice(2);
  try {
    if (cmd === 'add') { const key = addKey(name); console.log('\nPaste this into Browser, Connect a server. It is shown only once, and it works like a password:\n\n  ' + (process.env.PUBLIC_URL || 'https://YOUR-ADDRESS').replace(/\/+$/, '') + '#' + key + '\n'); }
    else if (cmd === 'remove') { const n = String(name || '').toLowerCase(); if (!readKeys().some((k) => k.name === n)) throw new Error('There is no key with that name.'); write(readKeys().filter((k) => k.name !== n)); if (flag === '--data') fs.rmSync(path.join(DATA, 'people', n), { recursive: true, force: true }); console.log('Removed. A running browser stops within half a minute.'); }
    else if (cmd === 'list') for (const k of readKeys()) console.log(k.name + '  ' + k.made);
    else console.log('Use: add <name>, remove <name> [--data], list');
  } catch (e) { console.error(e.message); process.exit(1); }
}
