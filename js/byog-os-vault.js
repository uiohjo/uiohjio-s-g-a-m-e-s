/*
 * Uiohjo OS — encryption and the Vault program (Milestone 9: K11): window.BYOG_OS_KERNEL.vault (OS.vault).
 *
 *   supported()                 Web Crypto works here (https, localhost or a local file)
 *   seal(bytes, pass | key)     gives { bytes, key }: header + AES-GCM. The key is only reused to save the same vault again.
 *   open(bytes, pass)           gives { bytes, key }, or fails when the passphrase is wrong or a byte changed
 *   isSealed(bytes)             does it start like something seal() made?
 *   askNew(app, title)          asks for a new passphrase twice; null when cancelled
 *
 * Layout: 'UIOHJOv1', rounds (4 bytes), salt (16), iv (12), then AES-256-GCM over the content, with the header as
 * additional data. The key is PBKDF2-SHA-256 of the passphrase. The passphrase and key are never stored anywhere.
 * A vault is an ordinary file in Files (name.vault), so sync, Trash and backups only ever see the encrypted form.
 * What is inside is decrypted in memory, only while the Vault window shows it. Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.vault || !OS.registry) return;
  var MAGIC = 'UIOHJOv1', HEAD = 40, ROUNDS = 600000, MIME = 'application/x-uiohjo-vault', MAX = 60 * 1024 * 1024, IDLE = 10 * 60 * 1000, MIN = 8;
  function K() { return OS.appKit; }
  function FS() { return window.__byogOSFS; }
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, fn, cls) { var b = h('button', cls || 'byog-os-tool', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function base(p) { return p.slice(p.lastIndexOf('/') + 1); }
  function plural(n, one, more) { return n + ' ' + (n === 1 ? one : more); }

  // ===================== Encryption =====================
  function supported() { return !!(window.crypto && crypto.subtle && crypto.getRandomValues); }
  function need() { if (!supported()) throw new Error('This browser can\u2019t encrypt here. Open the site over https and try again.'); }
  function derive(pass, salt, rounds) {
    return crypto.subtle.importKey('raw', new TextEncoder().encode(String(pass).normalize('NFC')), 'PBKDF2', false, ['deriveKey']).then(function (k) {
      return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: salt, iterations: rounds }, k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
    }).then(function (key) { return { key: key, salt: salt, rounds: rounds }; });
  }
  async function seal(bytes, by) {
    need();
    var k = by && by.key ? by : await derive(by, crypto.getRandomValues(new Uint8Array(16)), ROUNDS), head = new Uint8Array(HEAD), iv = crypto.getRandomValues(new Uint8Array(12));
    for (var i = 0; i < 8; i++) head[i] = MAGIC.charCodeAt(i);
    new DataView(head.buffer).setUint32(8, k.rounds); head.set(k.salt, 12); head.set(iv, 28);
    var body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: iv, additionalData: head }, k.key, bytes)), out = new Uint8Array(HEAD + body.length);
    out.set(head); out.set(body, HEAD);
    return { bytes: out, key: k };
  }
  function isSealed(bytes) { for (var i = 0; i < 8; i++) if (bytes[i] !== MAGIC.charCodeAt(i)) return false; return true; }
  async function open(bytes, pass) {
    need();
    if (bytes.length < HEAD + 16 || !isSealed(bytes)) throw new Error('This isn\u2019t an encrypted file from Uiohjo OS.');
    var head = bytes.slice(0, HEAD), rounds = new DataView(head.buffer).getUint32(8);
    if (rounds < 100000 || rounds > 5000000) throw new Error('This file is damaged.'); // a made-up number could freeze the page or weaken the key
    var k = await derive(pass, head.slice(12, 28), rounds), out;
    try { out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: head.slice(28, 40), additionalData: head }, k.key, bytes.subarray(HEAD)); }
    catch (e) { throw new Error('That passphrase doesn\u2019t fit, or the file is damaged.'); }
    return { bytes: new Uint8Array(out), key: k };
  }
  async function askNew(app, title) {
    for (var why = ''; ;) {
      var a = await K().dialog(app, { title: title, text: why + 'Use at least ' + MIN + ' characters; a few unrelated words work well. Nobody can bring it back: without it, what is inside is lost.', value: '', type: 'password', ok: 'Next' });
      if (a === null) return null;
      if (a.length < MIN) { why = 'That one is too short. '; continue; }
      var b = await K().dialog(app, { title: 'Type the passphrase again', value: '', type: 'password', ok: 'Done' });
      if (b === null) return null;
      if (a.normalize('NFC') === b.normalize('NFC')) return a;
      why = 'The two didn\u2019t match. ';
    }
  }

  // ===================== A vault file =====================
  function toData(bytes) { return new Promise(function (yes, no) { var r = new FileReader(); r.onload = function () { yes(String(r.result)); }; r.onerror = function () { no(new Error('The vault could not be saved.')); }; r.readAsDataURL(new Blob([bytes], { type: MIME })); }); }
  function toBytes(data) {
    var s; try { s = atob(String(data).slice(String(data).indexOf(',') + 1)); } catch (e) { throw new Error('This file is damaged.'); }
    var a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a;
  }
  function pack(files) {
    var b = new TextEncoder().encode(JSON.stringify({ v: 1, files: files }));
    if (b.length > MAX) throw new Error('That is too much for one vault (the limit is about 60 MB). Make a second one.');
    return b;
  }
  function unpack(bytes) {
    var o = JSON.parse(new TextDecoder().decode(bytes));
    if (!o || o.v !== 1 || !Array.isArray(o.files)) throw new Error('This vault was made by a newer version. Reload the page and try again.');
    return o.files.filter(function (f) { return f && typeof f.name === 'string' && typeof f.data === 'string'; }).map(function (f) { return { name: f.name, mime: String(f.mime || ''), data: f.data, mtime: +f.mtime || 0 }; });
  }
  function vaults() { return FS().all().filter(function (n) { return n.type === 'file' && /\.vault$/i.test(n.path) && !FS().isTrashed(n.path); }).sort(function (a, b) { return a.path < b.path ? -1 : 1; }); }

  // ===================== The program =====================
  function build(app) {
    var cur = null, msg = '', shown = -1, dirty = false, waiting = [], timer = 0, busy = false, media = null; // cur: { id, data, key, files }, only while unlocked
    var root = h('div', 'byog-os-app byog-os-vault'), bar = h('div', 'byog-os-toolbar'), main = h('div', 'byog-os-vault-main'), list = h('div', 'byog-os-vault-list'), pane = h('div', 'byog-os-vault-pane'), say = h('p', 'byog-os-vault-say'), file = h('input');
    file.type = 'file'; file.multiple = true; file.hidden = true; file.id = 'byog-os-vault-file'; say.setAttribute('role', 'status');
    main.appendChild(list); main.appendChild(pane); [bar, say, main, file].forEach(function (x) { root.appendChild(x); }); app.body.appendChild(root);

    function job(fn) { // one at a time: two saves at once could drop a change
      if (busy) return Promise.resolve();
      busy = true; root.classList.add('is-busy'); root.setAttribute('aria-busy', 'true');
      return Promise.resolve().then(fn).catch(function (e) { K().fail(app, e); }).then(function (x) { busy = false; root.classList.remove('is-busy'); root.removeAttribute('aria-busy'); return x; });
    }
    function lock(why) {
      cur = null; shown = -1; dirty = false; clearTimeout(timer); media = null; paint();
      if (why) say.textContent = why;
    }
    function later() { clearTimeout(timer); if (cur) timer = setTimeout(function () { putAway('Locked after 10 quiet minutes.'); }, IDLE); }
    function putAway(why) { // keeps what was typed
      if (!cur) return Promise.resolve();
      if (!dirty) { lock(why); return Promise.resolve(); }
      if (busy) { timer = setTimeout(function () { putAway(why); }, 500); return Promise.resolve(); }
      return job(keepText).then(function () { if (dirty) later(); else lock(why); });
    }
    // Writes the whole vault again. When it changed elsewhere meanwhile, both versions stay.
    async function save(files) {
      var c = cur, F = FS(), out = await toData((await seal(pack(files), c.key)).bytes), n = F.getById(c.id), p;
      if (n && n.data === c.data) n = await F.write(n.path, out, MIME);
      else {
        p = F.uniqueName(n ? n.path.slice(0, n.path.lastIndexOf('/')) || '/' : '/Documents', n ? base(n.path).replace(/\.vault$/i, '') + ' (my changes).vault' : 'My vault.vault');
        n = await F.create(p, out, MIME);
        say.textContent = msg = 'This vault changed or moved somewhere else, so your version is now ' + base(p) + '.';
      }
      c.id = n.id; c.data = n.data; c.files = files;
    }
    async function keepText() {
      var t = pane.querySelector('textarea'), f = cur.files.slice(), o = f[shown];
      if (!t || !o) { dirty = false; return; }
      f[shown] = { name: o.name, mime: o.mime, data: t.value, mtime: Date.now() };
      await save(f); dirty = false; if (cur) draw();
    }
    function free(name, files) {
      var d = name.lastIndexOf('.'), stem = d > 0 ? name.slice(0, d) : name, x = d > 0 ? name.slice(d) : '', used = {};
      files.forEach(function (f) { used[f.name.toLowerCase()] = 1; });
      for (var i = 2, n = name; used[n.toLowerCase()]; i++) n = stem + ' (' + i + ')' + x;
      return n;
    }
    async function add(items) {
      var f = cur.files.slice();
      items.forEach(function (x) { f.push({ name: free(x.name, f), mime: x.mime || '', data: x.data, mtime: x.mtime || Date.now() }); });
      await save(f); paint();
    }
    // Files and whole folders from Files. The readable originals can go right after.
    async function addPaths(paths) {
      var F = FS(), items = [];
      paths = paths.filter(function (p) { return F.get(p) && F.get(p).id !== cur.id; });
      paths.forEach(function (p) {
        var top = p.slice(0, p.lastIndexOf('/') + 1);
        F.all().forEach(function (n) { if (n.type === 'file' && n.id !== cur.id && (n.path === p || n.path.indexOf(p + '/') === 0)) items.push({ name: n.path.slice(top.length), mime: n.mime, data: n.data, mtime: n.mtime }); });
      });
      if (!items.length) throw new Error('There is nothing in there to add.');
      await add(items);
      var gone = paths.filter(function (p) { return p !== '/Desktop' && p !== '/' && !holdsVault(p); }), one = items.length === 1;
      if (!gone.length) return;
      var x = await K().dialog(app, { title: one ? 'Remove the original?' : 'Remove the originals?', text: (one ? base(items[0].name) + ' is' : items.length + ' files are') + ' in the vault now. Outside it ' + (one ? 'the original' : 'they') + ' can still be read. Removing skips Trash.' + (window.__byogOSSync && window.__byogOSSync.on() ? ' Your account removes its copy at the next sync.' : ''), choices: [{ id: 'yes', label: 'Remove', primary: true }, { id: 'no', label: 'Keep' }] });
      if (x === 'yes') await F.removeMany(gone.filter(function (p) { return F.get(p); }));
    }
    function holdsVault(p) { var n = FS().getById(cur.id); return !!n && n.path.indexOf(p + '/') === 0; }

    function pick() { // anything in Files
      var F = FS(), all = F.all().filter(function (n) { return n.path !== '/' && n.id !== cur.id && !F.isTrashed(n.path); }).sort(function (a, b) { return a.path < b.path ? -1 : 1; });
      return new Promise(function (done) {
        var back = h('div', 'byog-os-dlg'), card = h('div', 'byog-os-dlg-card byog-os-webapp-pick'), find = h('input', 'byog-os-input'), l = h('div', 'byog-os-webapp-files'), acts = h('div', 'byog-os-dlg-actions');
        function end(v) { back.remove(); done(v); }
        function show() {
          var q = find.value.trim().toLowerCase(), hits = all.filter(function (n) { return n.path.toLowerCase().indexOf(q) !== -1; }).slice(0, 100); l.textContent = '';
          hits.forEach(function (n) { var b = btn('', function () { end(n.path); }); b.setAttribute('data-path', n.path); b.appendChild(h('strong', '', base(n.path) + (n.type === 'dir' ? ' (folder)' : ''))); b.appendChild(h('span', '', n.path)); l.appendChild(b); });
          if (!hits.length) l.appendChild(h('p', 'byog-os-set-note', 'Nothing fits.'));
        }
        card.setAttribute('role', 'dialog'); card.setAttribute('aria-modal', 'true'); card.setAttribute('aria-label', 'Choose what to add');
        card.appendChild(h('h3', '', 'Choose what to add')); find.type = 'search'; find.placeholder = 'Find a file or folder'; find.setAttribute('aria-label', 'Find a file or folder'); find.addEventListener('input', show);
        acts.appendChild(btn('Cancel', function () { end(null); }, 'byog-os-btn byog-os-btn--ghost')); [find, l, acts].forEach(function (x) { card.appendChild(x); });
        card.addEventListener('keydown', function (e) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(null); } });
        back.appendChild(card); app.body.appendChild(back); show(); setTimeout(function () { find.focus(); }, 0);
      });
    }

    async function make() {
      need();
      var name = await K().dialog(app, { title: 'Name the new vault', value: 'My vault', ok: 'Next' }); if (name === null) return;
      name = name.trim().replace(/\.vault$/i, '') || 'My vault';
      var pass = await askNew(app, 'Choose a passphrase'); if (pass === null) return;
      say.textContent = 'Encrypting\u2026';
      var s = await seal(pack([]), pass), F = FS(), n = await F.create(F.uniqueName(F.get('/Documents') ? '/Documents' : '/', name + '.vault'), await toData(s.bytes), MIME);
      cur = { id: n.id, data: n.data, key: s.key, files: [] }; paint(); await bring();
    }
    async function unlock(id) {
      var n = FS().getById(id), bytes; if (!n) throw new Error('That vault is not there any more.');
      bytes = toBytes(n.data);
      if (!isSealed(bytes)) throw new Error('This isn\u2019t a vault from Uiohjo OS.');
      var pass = await K().dialog(app, { title: 'Open ' + base(n.path), text: 'Type its passphrase.', value: '', type: 'password', ok: 'Open' }); if (pass === null) return;
      say.textContent = 'Opening\u2026';
      var o; try { o = await open(bytes, pass); } catch (e) { say.textContent = ''; throw e; }
      if (!app.open) return; // closed meanwhile
      cur = { id: n.id, data: n.data, key: o.key, files: unpack(o.bytes) }; paint(); await bring();
    }
    function bring() { var w = waiting; waiting = []; return w.length ? addPaths(w) : Promise.resolve(); }
    function guard(fn) { // before leaving text that is not saved
      return function () {
        job(async function () {
          if (dirty) { var x = await K().dialog(app, { title: 'Save your changes?', choices: [{ id: 'yes', label: 'Save', primary: true }, { id: 'no', label: 'Don\u2019t save' }, { id: 'cancel', label: 'Cancel' }] }); if (x === 'cancel') return; if (x === 'yes') await keepText(); dirty = false; }
          await fn();
        });
      };
    }

    function draw() { // one file
      pane.textContent = ''; media = null;
      var f = cur && cur.files[shown]; if (!f) { if (cur) pane.appendChild(h('p', 'byog-os-set-note', cur.files.length ? 'Choose a file.' : 'This vault is empty. Add files from Files or from this device.')); return; }
      var row = h('div', 'byog-os-set-row'), n = { type: 'file', path: '/' + f.name, mime: f.mime, data: f.data }, kind = FS().kind(n), what, bad = OS.security.inspect(base(f.name), f.data, f.mime);
      pane.appendChild(h('h3', '', f.name));
      if ((kind === 'text' || kind === 'game') && !/^data:/.test(f.data)) {
        what = h('textarea', 'byog-os-vault-text'); what.value = f.data; what.spellcheck = false; what.setAttribute('aria-label', 'Text of ' + f.name);
        var keep = btn('Save', function () { job(keepText); }, 'byog-os-btn'); keep.disabled = true; keep.id = 'byog-os-vault-save';
        what.addEventListener('input', function () { dirty = true; keep.disabled = false; });
        row.appendChild(keep);
      } else if (kind === 'image' && !bad.length) { what = h('img'); what.alt = f.name; what.src = f.data; }
      else if (/^data:(audio|video)\//.test(f.data)) { what = h(/^data:audio/.test(f.data) ? 'audio' : 'video'); what.controls = true; what.src = f.data; what.setAttribute('data-title', 'From a vault'); media = what; }
      else what = h('p', 'byog-os-set-note', 'There is no preview for this kind of file.');
      pane.appendChild(what);
      row.appendChild(btn('Copy to Files', guard(async function () { var F = FS(), p = F.uniqueName(F.get('/Documents') ? '/Documents' : '/', base(f.name)); await F.create(p, f.data, f.mime); say.textContent = 'A readable copy is at ' + p + '.'; })));
      row.appendChild(btn('Save to this device', function () { K().download({ path: '/' + base(f.name), mime: f.mime, data: f.data }); }));
      row.appendChild(btn('Rename', guard(async function () {
        var v = await K().dialog(app, { title: 'Rename', value: f.name }); v = v && v.trim(); if (!v || v === f.name) return;
        if (v.length > 300 || /[\\\u0000-\u001f]/.test(v)) throw new Error('That name can\u2019t be used.');
        var all = cur.files.slice(), at = shown; all.splice(at, 1); v = free(v, all); all.splice(at, 0, { name: v, mime: f.mime, data: f.data, mtime: f.mtime }); await save(all); paint();
      })));
      row.appendChild(btn('Delete', guard(async function () {
        if (await K().dialog(app, { title: 'Delete ' + base(f.name) + '?', text: 'It can\u2019t be brought back.', choices: [{ id: 'yes', label: 'Delete', danger: true }, { id: 'no', label: 'Cancel', primary: true }] }) !== 'yes') return;
        await save(cur.files.filter(function (x) { return x !== f; })); shown = -1; paint();
      })));
      pane.appendChild(row);
    }
    function paint() {
      bar.textContent = ''; list.textContent = ''; pane.textContent = ''; say.textContent = msg; msg = '';
      root.classList.toggle('is-open', !!cur);
      if (!cur) {
        var all = vaults();
        var mk = btn('New vault', function () { job(make); }, 'byog-os-btn'); mk.id = 'byog-os-vault-new'; bar.appendChild(mk);
        if (waiting.length) say.textContent = 'Open a vault, or make one, to put ' + (waiting.length === 1 ? base(waiting[0]) : plural(waiting.length, 'item', 'items')) + ' in it.';
        all.forEach(function (n) { var b = btn('', function () { job(function () { return unlock(n.id); }); }, 'byog-os-vault-item'); b.setAttribute('data-vault', n.path); b.appendChild(h('strong', '', base(n.path).replace(/\.vault$/i, ''))); b.appendChild(h('span', '', n.path + ' \u00b7 locked')); list.appendChild(b); });
        pane.appendChild(h('p', 'byog-os-set-note', supported() ? (all.length ? '' : 'A vault is one file that keeps other files encrypted. ') + 'Only your passphrase opens a vault, and Uiohjo OS doesn\u2019t keep it. Your account and backups only get the encrypted file.' : 'This browser can\u2019t encrypt here. Open the site over https.'));
        return;
      }
      var node = FS().getById(cur.id), l = btn('Lock', guard(function () { lock('Locked.'); }), 'byog-os-btn'); l.id = 'byog-os-vault-lock'; bar.appendChild(l);
      var a = btn('Add from Files', guard(async function () { var p = await pick(); if (p) await addPaths([p]); })); a.id = 'byog-os-vault-add'; bar.appendChild(a);
      bar.appendChild(btn('Add from this device', guard(function () { file.value = ''; file.click(); })));
      bar.appendChild(btn('New note', guard(async function () { var v = await K().dialog(app, { title: 'Name the note', value: 'Note.txt' }); v = v && v.trim(); if (!v) return; if (!/\.[a-z0-9]+$/i.test(v)) v += '.txt'; await add([{ name: v, mime: 'text/plain', data: '' }]); shown = cur.files.length - 1; paint(); })));
      bar.appendChild(btn('Change passphrase', guard(async function () {
        var p = await askNew(app, 'Choose the new passphrase'); if (p === null) return;
        var old = cur.key; cur.key = await derive(p, crypto.getRandomValues(new Uint8Array(16)), ROUNDS);
        try { await save(cur.files); } catch (e) { cur.key = old; throw e; }
        say.textContent = 'The new passphrase works from now on. Older copies and backups of this vault keep the old one.';
      })));
      bar.appendChild(h('span', 'byog-os-vault-name', node ? base(node.path) : 'Vault'));
      cur.files.forEach(function (f, i) { var b = btn('', guard(function () { shown = i; paint(); }), 'byog-os-vault-item'); if (i === shown) b.setAttribute('aria-current', 'true'); b.setAttribute('data-file', f.name); b.appendChild(h('strong', '', f.name)); b.appendChild(h('span', '', K().fmtSize(f.data.length))); list.appendChild(b); });
      draw(); later();
    }

    file.addEventListener('change', function () {
      var chosen = file.files;
      if (chosen.length) job(async function () {
        var ok = await OS.security.vet(chosen), items = []; if (!ok.length || !cur) return;
        for (var i = 0; i < ok.length; i++) items.push({ name: ok[i].name, mime: ok[i].type, data: await K().readFile(ok[i]) });
        await add(items);
      });
    });
    ['pointerdown', 'keydown'].forEach(function (t) { root.addEventListener(t, later); });
    FS().watch(function () { if (!cur && !busy && app.open && root.isConnected) paint(); });
    OS.events.on('security:lock', function () { if (cur && root.isConnected) putAway('Locked together with the desktop.'); });
    app.beforeClose = function () {
      if (!dirty) return true;
      guard(function () { window.__byogOSDesk.closeWindow(app, true); })(); return false;
    };
    app.onOpen = function () { if (!cur) paint(); };
    app.onClose = function () { waiting = []; lock(); };
    app.onArg = function (a) {
      if (a && Array.isArray(a.add)) { waiting = a.add.slice(); if (cur) guard(bring)(); else paint(); return; }
      var n = a && a.path && FS().get(a.path);
      if (n && !(cur && cur.id === n.id)) guard(function () { lock(); return unlock(n.id); })();
    };
    FS().ready(paint);
  }
  OS.registry.register({ id: 'vault', title: 'Vault', icon: OS.icons.lock, w: 860, h: 560, minW: 300, desktop: false, pinned: false, mimeTypes: [MIME], keywords: 'encrypt encryption secret private password passphrase locked files', build: build });

  OS.vault = Object.freeze({ supported: supported, seal: seal, open: open, isSealed: isSealed, askNew: askNew });
})();
