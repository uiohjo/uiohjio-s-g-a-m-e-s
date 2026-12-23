// One person's browser: a Chromium with its own profile, its tabs, and the one desktop that is connected to it.
import fs from 'node:fs';
import path from 'node:path';
import { startChrome } from './chrome.mjs';

const PAGE = fs.readFileSync(new URL('./page.js', import.meta.url), 'utf8');
// "Copy" buttons use this call. The text would stay on the server, so page.js is told about it as well.
const COPY = "(function(){var c=navigator.clipboard;if(!c)return;var w=c.writeText.bind(c);c.writeText=function(t){try{window.dispatchEvent(new CustomEvent('uiohjo-copy',{detail:String(t)}))}catch(e){}return w(t)}})()";
export const MAX_FILE = 64 * 1024 * 1024, MAX_TABS = 20; // Files on the desktop takes files up to the same size
const OWN = 'about:blank#uiohjo'; // tells tabs opened here from those a site opened
const BUTTONS = ['left', 'middle', 'right', 'back', 'forward'];
const num = (v, lo, hi, or = lo) => typeof v === 'number' && isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or;
const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : '';
export function address(v) { try { const u = new URL(str(v, 8000)); return /^https?:$/.test(u.protocol) && u.hostname ? u.href : ''; } catch { return ''; } }

export class Session {
  constructor({ name, dir, gate, sound, onEnd }) {
    Object.assign(this, { name, dir, gate, sound, onEnd });
    this.profile = path.join(dir, 'profile'); this.temp = path.join(dir, 'temp'); this.list = path.join(dir, 'tabs.json');
    this.tabs = new Map(); this.frames = new Map(); this.active = null; this.ws = null; this.view = { w: 1000, h: 700, dpr: 1 };
    this.watching = true; this.flight = 0; this.held = []; this.downloads = new Map(); this.lastMouse = {}; this.lastUsed = Date.now(); this.ended = false; this.nextFile = 1;
  }
  async start() {
    fs.mkdirSync(this.profile, { recursive: true, mode: 0o700 });
    fs.rmSync(this.temp, { recursive: true, force: true }); fs.mkdirSync(this.temp, { mode: 0o700 });
    for (const f of fs.readdirSync(this.profile)) if (/^Singleton/.test(f)) fs.rmSync(path.join(this.profile, f), { force: true }); // left by a crash
    this.out = this.sound ? await this.sound.output('u' + this.name.replace(/[^a-z0-9]/g, '')).catch(() => null) : null;
    this.chrome = await startChrome({ profile: this.profile, proxy: this.gate.port, env: this.out ? this.out.env : {}, onEvent: (m, p, s) => this.event(m, p, s), onExit: () => this.end() });
    const c = this.chrome;
    await c.send('Browser.setDownloadBehavior', { behavior: 'allowAndName', downloadPath: this.temp, eventsEnabled: true });
    for (const name of ['geolocation', 'notifications', 'midi', 'camera', 'microphone', 'clipboard-read']) c.send('Browser.setPermission', { permission: { name }, setting: 'denied' }).catch(() => {}); // nobody could see the question
    // The empty tab Chromium starts with stays out of sight. It keeps the browser running when the last tab is closed.
    for (let i = 0; !this.spare && i < 100; i++) { const { targetInfos } = await c.send('Target.getTargets'); const x = targetInfos.find((t) => t.type === 'page'); if (x) this.spare = x.targetId; else await new Promise((r) => setTimeout(r, 50)); }
    this.starting = true;
    await c.send('Target.setDiscoverTargets', { discover: true });
    await c.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'page' }] });
    let urls = []; try { urls = JSON.parse(fs.readFileSync(this.list, 'utf8')).map(address).filter(Boolean).slice(0, MAX_TABS); } catch {}
    for (const url of urls) await this.open(url).catch(() => {});
    this.starting = false;
    const first = [...this.tabs.values()].find((t) => t.shown);
    if (first) this.show(first.id);
  }
  end() { if (this.ended) return; this.ended = true; if (this.quiet) this.quiet(); if (this.out) this.out.close(); if (this.ws) this.ws.close(1001); fs.rmSync(this.temp, { recursive: true, force: true }); this.onEnd(this); }
  async stop() { this.save(); clearTimeout(this.saving); this.saving = this.halting = 1; if (this.ws) this.ws.close(1001); await this.chrome.stop(); this.end(); }
  save() { fs.writeFileSync(this.list, JSON.stringify([...this.tabs.values()].filter((t) => t.shown).map((t) => t.url).filter(address)), { mode: 0o600 }); }

  // ---- tabs
  async open(url, ref) {
    if (this.tabs.size >= MAX_TABS) { this.tell({ t: 'note', text: 'You can have ' + MAX_TABS + ' tabs open. Close one first.', ref }); return null; }
    const { targetId } = await this.chrome.send('Target.createTarget', { url: OWN });
    const tab = this.tab(targetId); tab.ref = ref; tab.shown = true; tab.url = url; await tab.ready;
    this.go(tab, url); if (!this.starting) this.show(tab.id); this.changed(); return tab;
  }
  tab(id) {
    let t = this.tabs.get(id); if (t) return t;
    t = { id, url: '', title: '', icon: '', loading: false, back: false, forward: false, zoom: 1, shown: false, sid: '', main: id };
    t.ready = new Promise((r) => { t.isReady = r; }); this.tabs.set(id, t); return t;
  }
  go(tab, url) { tab.loading = true; tab.url = url; this.chrome.send('Page.navigate', { url }, tab.sid).catch(() => {}).then(() => this.where(tab)); }
  async where(tab) { try { const h = await this.chrome.send('Page.getNavigationHistory', {}, tab.sid), real = (e) => e && !/^about:blank/.test(e.url); tab.back = real(h.entries[h.currentIndex - 1]); tab.forward = !!h.entries[h.currentIndex + 1]; tab.back = !!tab.back; this.changed(); } catch {} }
  async step(tab, by) { const h = await this.chrome.send('Page.getNavigationHistory', {}, tab.sid), e = h.entries[h.currentIndex + by]; if (e) await this.chrome.send('Page.navigateToHistoryEntry', { entryId: e.id }, tab.sid); }
  show(id) {
    const t = this.tabs.get(id); if (!t || !t.sid) return;
    const old = this.active; this.active = id; this.held = []; this.flight = 0;
    if (old && old !== id && this.tabs.has(old)) this.chrome.send('Page.stopScreencast', {}, this.tabs.get(old).sid).catch(() => {});
    this.chrome.send('Page.bringToFront', {}, t.sid).catch(() => {}); this.size(t); this.changed();
  }
  size(t) {
    const { w, h, dpr } = this.view, c = this.chrome, fail = () => {};
    c.send('Emulation.setDeviceMetricsOverride', { width: Math.round(w / t.zoom), height: Math.round(h / t.zoom), deviceScaleFactor: 0, mobile: false }, t.sid).catch(fail);
    if (t.id !== this.active) return;
    c.send('Page.stopScreencast', {}, t.sid).catch(fail); this.flight = 0; this.held = [];
    if (this.ws && this.watching) c.send('Page.startScreencast', { format: 'jpeg', quality: 82, maxWidth: Math.round(w * dpr), maxHeight: Math.round(h * dpr) }, t.sid).catch(fail);
  }
  changed() {
    if (!this.pending) this.pending = setTimeout(() => { this.pending = 0; this.tell({ t: 'tabs', active: this.active, tabs: [...this.tabs.values()].filter((t) => t.shown).map((t) => ({ id: t.id, ref: t.ref, url: /^about:blank/.test(t.url) ? '' : t.url, title: t.title, icon: t.icon, loading: t.loading, back: t.back, forward: t.forward, zoom: t.zoom })) }); }, 15);
    if (!this.saving) this.saving = setTimeout(() => { this.saving = 0; if (!this.ended) this.save(); }, 2000);
  }
  tell(o) { if (this.ws) this.ws.send(o); }

  // ---- what Chromium reports
  event(m, p, sid) {
    if (this.halting) return; // tabs that go down with the browser were not closed by anyone
    const c = this.chrome, tab = this.frames.get(sid);
    if (m === 'Target.attachedToTarget') { this.attach(p.sessionId, p.targetInfo, tab); return; }
    if (m === 'Target.detachedFromTarget') { this.frames.delete(p.sessionId); return; }
    if (m === 'Target.targetInfoChanged') {
      const t = this.tabs.get(p.targetInfo.targetId); if (!t) return;
      if (/^(file|chrome|devtools|view-source):/.test(p.targetInfo.url)) { c.send('Page.navigate', { url: 'about:blank' }, t.sid).catch(() => {}); return; }
      if (t.url !== p.targetInfo.url && p.targetInfo.url && !(/^about:blank/.test(p.targetInfo.url) && t.loading)) { t.url = p.targetInfo.url; this.where(t); }
      this.changed(); return;
    }
    if (m === 'Target.targetDestroyed' || m === 'Target.targetCrashed') {
      const t = this.tabs.get(p.targetId); if (!t) return;
      if (m === 'Target.targetCrashed') { this.tell({ t: 'note', text: 'A page stopped working and was closed.' }); c.send('Target.closeTarget', { targetId: t.id }).catch(() => {}); }
      const all = [...this.tabs.keys()], next = this.tabs.get(all[all.indexOf(t.id) + 1]) || this.tabs.get(all[all.indexOf(t.id) - 1]);
      this.tabs.delete(t.id); t.isReady();
      if (this.active === t.id) { this.active = null; const o = t.opener && this.tabs.get(t.opener) || next; if (o) this.show(o.id); }
      this.changed(); return;
    }
    if (m === 'Browser.downloadWillBegin') { const d = { id: this.nextFile++, guid: p.guid, name: str(p.suggestedFilename, 200) || 'download', got: 0, total: 0, state: 'busy' }; this.downloads.set(p.guid, d); this.fileState(d); return; }
    if (m === 'Browser.downloadProgress') {
      const d = this.downloads.get(p.guid); if (!d || d.state !== 'busy') return; d.got = p.receivedBytes; d.total = p.totalBytes;
      if (d.got > MAX_FILE || d.total > MAX_FILE) { d.state = 'big'; c.send('Browser.cancelDownload', { guid: d.guid }).catch(() => {}); this.fileState(d); this.dropFile(d); }
      else if (p.state === 'canceled') { d.state = 'failed'; this.fileState(d); this.dropFile(d); }
      else if (p.state === 'completed') { d.state = 'ready'; this.sendFile(d); }
      else if (Date.now() - (d.told || 0) > 300) { d.told = Date.now(); this.fileState(d); }
      return;
    }
    if (!tab) return;
    if (m === 'Page.screencastFrame') {
      const ack = () => c.send('Page.screencastFrameAck', { sessionId: p.sessionId }, sid).catch(() => {});
      if (tab.id !== this.active || !this.ws) { ack(); return; }
      const b = Buffer.from(p.data, 'base64'); this.ws.sendBytes(Buffer.concat([Buffer.from([1]), b]));
      if (++this.flight < 4) ack(); else this.held.push(ack); // a slow connection gets fewer pictures, not older ones
    } else if (m === 'Page.frameStartedLoading' || m === 'Page.frameStoppedLoading') { if (p.frameId === tab.main) { tab.loading = m === 'Page.frameStartedLoading'; if (!tab.loading) this.where(tab); this.changed(); } }
    else if (m === 'Page.navigatedWithinDocument') { if (p.frameId === tab.main) this.where(tab); }
    else if (m === 'Page.frameNavigated') { if (!p.frame.parentId) { if (p.type !== 'BackForwardCacheRestore') { tab.icon = ''; tab.title = ''; } tab.main = p.frame.id; this.where(tab); } }
    else if (m === 'Page.javascriptDialogOpening') { tab.dialog = true; if (tab.id !== this.active) this.show(tab.id); this.tell({ t: 'dialog', id: tab.id, kind: p.type, text: str(p.message, 2000), value: str(p.defaultPrompt, 2000), from: p.url }); if (!this.ws) c.send('Page.handleJavaScriptDialog', { accept: p.type === 'beforeunload' }, tab.sid).catch(() => {}); }
    else if (m === 'Page.javascriptDialogClosed') { tab.dialog = false; this.tell({ t: 'dialogdone', id: tab.id }); }
    else if (m === 'Page.fileChooserOpened') { this.choose = { sid, node: p.backendNodeId, files: [] }; this.tell({ t: 'files', many: p.mode === 'selectMultiple' }); }
    else if (m === 'Input.dragIntercepted') { this.drag = p.data; }
    else if (m === 'Runtime.bindingCalled' && p.name === 'uiohjoSend') { let o; try { o = JSON.parse(p.payload); } catch { return; } if (o && typeof o === 'object') this.said(tab, sid, p.executionContextId, o); }
  }
  async attach(sid, info, parent) {
    const c = this.chrome, frame = info.type === 'iframe', t = frame ? parent : info.type === 'page' && info.targetId !== this.spare ? this.tab(info.targetId) : null;
    const run = () => c.send('Runtime.runIfWaitingForDebugger', {}, sid).catch(() => {});
    if (!t) { run(); return; }
    this.frames.set(sid, t);
    if (!frame) t.sid = sid;
    const s = (m, p) => c.send(m, p, sid).catch(() => {});
    const jobs = [s('Page.enable'), s('Runtime.enable'), s('Runtime.addBinding', { name: 'uiohjoSend', executionContextName: 'uiohjo' }), s('Page.addScriptToEvaluateOnNewDocument', { source: PAGE, worldName: 'uiohjo', runImmediately: true }), s('Page.addScriptToEvaluateOnNewDocument', { source: COPY, runImmediately: true }),
      s('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true, filter: [{ type: 'iframe' }] }), s('Emulation.setUserAgentOverride', { userAgent: c.agent }), s('Page.setInterceptFileChooserDialog', { enabled: true })];
    if (!frame) jobs.push(s('Emulation.setFocusEmulationEnabled', { enabled: true }), s('Input.setInterceptDrags', { enabled: true }));
    run(); await Promise.all(jobs);
    if (frame) return;
    this.size(t); t.isReady();
    if (info.url !== OWN && !t.shown) { // a link or script opened it
      if (this.tabs.size > MAX_TABS) { c.send('Target.closeTarget', { targetId: t.id }).catch(() => {}); return; }
      t.shown = true; t.opener = info.openerId || this.active; t.url = info.url; t.loading = true;
      if (!this.lastMouse.behind) this.show(t.id);
      this.where(t);
    }
  }
  said(tab, sid, ctx, o) { // from page.js. A site cannot reach it, but every value is checked all the same.
    if (o.hi !== undefined) { if (o.hi === true && sid === tab.sid) tab.ctx = ctx; return; }
    if (typeof o.title === 'string') { if (sid === tab.sid) { tab.title = str(o.title, 300); this.changed(); } return; }
    if (typeof o.icon === 'string') { this.icon(tab, o.icon); return; }
    if (tab.id !== this.active) return;
    if (typeof o.cursor === 'string') this.tell({ t: 'cursor', cursor: /^[a-z-]{1,20}$/.test(o.cursor) ? o.cursor : 'default', link: address(o.hover) });
    else if (typeof o.edit === 'boolean') this.tell({ t: 'edit', on: o.edit });
    else if (typeof o.copy === 'string') { if (Date.now() - this.lastUsed < 5000) this.tell({ t: 'copy', text: str(o.copy, 500000) }); }
    else if (o.select && Array.isArray(o.select.options)) { this.picking = { sid, ctx, id: o.select.id | 0 }; this.tell({ t: 'select', index: o.select.index | 0, options: o.select.options.slice(0, 1000).map((x) => ({ t: str(x && x.t, 200), off: !!(x && x.off), g: str(x && x.g, 100) })) }); }
    else if (o.menu) this.tell({ t: 'menu', link: address(o.menu.link), image: address(o.menu.image), text: str(o.menu.text, 100000), edit: !!o.menu.edit });
  }
  async icon(tab, url) {
    if (tab.iconUrl === url && tab.icon) return; tab.iconUrl = url;
    let data = ''; try { data = /^data:image\/(png|jpeg|gif|webp|svg\+xml|x-icon)[;,]/.test(url) && url.length < 80000 ? url : address(url) ? await this.gate.icon(url) : ''; } catch {}
    if (tab.iconUrl === url && this.tabs.has(tab.id)) { tab.icon = data; this.changed(); }
  }

  // ---- downloads and uploads
  fileState(d) { this.tell({ t: 'file', id: d.id, name: d.name, got: d.got, total: d.total, state: d.state }); }
  dropFile(d) { this.downloads.delete(d.guid); fs.rm(path.join(this.temp, d.guid), { force: true }, () => {}); }
  async sendFile(d) {
    if (!this.ws || d.sending) return; d.sending = true; const ws = this.ws, head = Buffer.alloc(5); head[0] = 3; head.writeUInt32BE(d.id, 1);
    try {
      d.state = 'sending'; d.total = fs.statSync(path.join(this.temp, d.guid)).size; this.fileState(d);
      for await (const b of fs.createReadStream(path.join(this.temp, d.guid), { highWaterMark: 128 * 1024 })) {
        ws.sendBytes(Buffer.concat([head, b]));
        while (ws.open && ws.waiting() > 512 * 1024) await new Promise((r) => setTimeout(r, 15)); // the picture has to get through as well
        if (!ws.open) { d.sending = false; d.state = 'ready'; return; } // sent again after a reconnect
      }
      d.state = 'done'; this.fileState(d); this.dropFile(d);
    } catch { d.state = 'failed'; this.fileState(d); this.dropFile(d); }
  }

  // ---- the desktop
  join(ws, m) {
    if (this.ws) { this.ws.send({ t: 'taken' }); this.ws.onclose = null; this.ws.close(); if (this.quiet) this.quiet(); }
    this.ws = ws; this.watching = true; this.lastUsed = Date.now(); this.setView(m);
    ws.onmessage = (o) => { this.command(o).catch((e) => { if (process.env.DEBUG) console.error(e); }); };
    ws.onclose = () => { this.ws = null; this.lastUsed = Date.now(); if (this.quiet) this.quiet(); this.quiet = null; const t = this.tabs.get(this.active); if (t) this.chrome.send('Page.stopScreencast', {}, t.sid).catch(() => {}); };
    this.tell({ t: 'ready', name: this.name, sound: !!this.out, maxFile: MAX_FILE });
    if (this.out) this.quiet = this.out.read((b) => { if (this.ws && this.ws.waiting() < 256 * 1024) this.ws.sendBytes(Buffer.concat([Buffer.from([2, 0]), b])); }); // two bytes, so the samples stay aligned
    const t = this.tabs.get(this.active); if (t) this.size(t);
    this.changed(); for (const d of this.downloads.values()) if (d.state === 'ready') this.sendFile(d); else this.fileState(d);
  }
  setView(m) { this.view = { w: Math.round(num(m.w, 200, 2560, 1000)), h: Math.round(num(m.h, 150, 1600, 700)), dpr: num(m.dpr, 1, 2) }; }
  async command(o) {
    const c = this.chrome, t = this.tabs.get(str(o.id, 100) || this.active), a = this.tabs.get(this.active);
    if (!['ack', 'watch', 'size'].includes(o.t)) this.lastUsed = Date.now();
    const at = (z) => ({ x: num(o.x, -10, 4000) / z, y: num(o.y, -10, 4000) / z, modifiers: num(o.mod, 0, 15) | 0 });
    switch (o.t) {
      case 'ack': this.flight = Math.max(0, this.flight - 1); if (this.held.length) this.held.shift()(); return;
      case 'size': this.setView(o); if (a) this.size(a); return;
      case 'watch': this.watching = !!o.on; if (a) this.size(a); return;
      case 'new': { const url = address(o.url); if (url) await this.open(url, str(String(o.ref), 40)); return; }
      case 'show': if (t) this.show(t.id); return;
      case 'close': if (t) await c.send('Target.closeTarget', { targetId: t.id }); return;
      case 'go': { const url = address(o.url); if (t && url) { this.go(t, url); this.changed(); } return; }
      case 'back': if (t) await this.step(t, -1); return;
      case 'forward': if (t) await this.step(t, 1); return;
      case 'reload': if (t) { t.loading = true; this.changed(); await c.send('Page.reload', { ignoreCache: !!o.hard }, t.sid); } return;
      case 'stop': if (t) await c.send('Page.stopLoading', {}, t.sid); return;
      case 'zoom': if (t) { t.zoom = num(o.z, .25, 4, 1); this.size(t); this.changed(); } return;
      case 'dialog': if (t && t.dialog) await c.send('Page.handleJavaScriptDialog', { accept: !!o.ok, promptText: str(o.text, 5000) }, t.sid); return;
      case 'pick': if (this.picking) { const p = this.picking; this.picking = null; await c.send('Runtime.evaluate', { contextId: p.ctx, expression: '__uiohjo.pick(' + p.id + ',' + (o.i | 0) + ')', userGesture: true }, p.sid); } return;
      case 'find': if (a && a.ctx) { const r = await c.send('Runtime.evaluate', { contextId: a.ctx, expression: '__uiohjo.find(' + JSON.stringify(str(o.text, 300)) + ',' + !!o.back + ')', returnByValue: true }, a.sid); this.tell({ t: 'found', ok: !!(r.result && r.result.value) }); } return;
      case 'up': { // one piece of a file for the open file chooser
        const f = this.choose; if (!f) return; const i = o.n | 0; if (i < 0 || i > 19) return;
        if (!f.files[i]) { const d = path.join(this.temp, 'up' + this.nextFile++); fs.mkdirSync(d); f.files[i] = { path: path.join(d, str(o.name, 150).replace(/[\/\\\0]/g, '_').replace(/^\.+$/, '_') || 'file'), size: 0 }; }
        const b = Buffer.from(str(o.data, 700000), 'base64'); f.files[i].size += b.length; if (f.files[i].size > MAX_FILE) { this.choose = null; return; }
        fs.appendFileSync(f.files[i].path, b); return;
      }
      case 'upend': { const f = this.choose; this.choose = null; if (f && f.files.length) await c.send('DOM.setFileInputFiles', { files: f.files.filter(Boolean).map((x) => x.path), backendNodeId: f.node }, f.sid); return; }
    }
    if (!a || !a.sid) return;
    const send = (m, p) => c.send(m, p, a.sid).catch(() => {});
    switch (o.t) {
      case 'move': case 'down': case 'up2': {
        const p = at(a.zoom), button = BUTTONS[o.b] || 'none';
        if (this.drag) {
          const d = this.drag, base = { ...p, data: d };
          if (!d.in) { d.in = true; await send('Input.dispatchDragEvent', { type: 'dragEnter', ...base }); }
          await send('Input.dispatchDragEvent', { type: 'dragOver', ...base });
          if (o.t !== 'up2') return;
          this.drag = null; await send('Input.dispatchDragEvent', { type: 'drop', ...base });
        }
        if (o.t === 'down') this.lastMouse = { behind: o.b === 1 || !!(p.modifiers & 2) };
        send('Input.dispatchMouseEvent', { type: o.t === 'move' ? 'mouseMoved' : o.t === 'down' ? 'mousePressed' : 'mouseReleased', ...p, button, buttons: num(o.bs, 0, 31) | 0, clickCount: o.t === 'move' ? 0 : num(o.n, 1, 3) | 0 }); return;
      }
      case 'wheel': send('Input.dispatchMouseEvent', { type: 'mouseWheel', ...at(a.zoom), deltaX: num(o.dx, -5000, 5000, 0), deltaY: num(o.dy, -5000, 5000, 0) }); return;
      case 'key': {
        const key = str(o.key, 40), mod = num(o.mod, 0, 15) | 0, text = o.up || (mod & 6 && !(mod & 2 && mod & 1)) ? '' : key === 'Enter' ? '\r' : [...key].length === 1 ? key : '';
        send('Input.dispatchKeyEvent', { type: o.up ? 'keyUp' : text ? 'keyDown' : 'rawKeyDown', key, code: str(o.code, 40), windowsVirtualKeyCode: num(o.kc, 0, 255) | 0, modifiers: mod, autoRepeat: !!o.rep, location: num(o.loc, 0, 3) | 0, isKeypad: o.loc === 3, ...(text ? { text, unmodifiedText: text } : {}) }); return;
      }
      case 'text': send('Input.insertText', { text: str(o.text, 500000) }); return;
    }
  }
}
