/*
 * Uiohjo OS: the command language of Terminal and file scripts (Milestone 10: L1, L4).
 *
 *   OS.shell.session({ user })                 where someone is: folder, variables, history
 *   OS.shell.run(line, session, { app })       does one line; the files change in one step with one Undo
 *   OS.shell.complete(text, session, { app })  what Tab offers
 *   OS.shell.add(name, [usage, help, fn, { live }])   for commands in other files
 *
 * It is a small language of its own: words, quotes, $variables, * and ?, pipes, > and >>, ; && ||. Nothing is ever
 * handed to eval, the page or the computer. Commands reach files only through a draft (js/byog-os-files-ops.js) with
 * the program's folder limits. "live" commands act outside the files (open a program, change the theme, undo); they
 * need the automation permission where they start something, and scripts cannot use them.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {}, Ops = window.__byogOSFilesOps;
  if (OS.shell || !Ops) return;
  var norm = Ops.norm, base = Ops.base, parent = Ops.parent, MAX_OUT = 5000000;
  function FS() { return window.__byogOSFS; }
  function fail(m) { throw new Error(m); }

  // ===================== Reading a line =====================
  // Gives [{ op: '' | '&&' | '||' | ';', pipe: [{ words: [word], redir: [{ mode, word }] }] }]; a word is [{ t | v, q }].
  function parse(src) {
    var i = 0, list = [], cmd, pipe, op = '';
    function fresh() { cmd = { words: [], redir: [] }; }
    function endCmd() { if (!cmd.words.length) fail(cmd.redir.length ? 'A command is missing before >.' : 'A command is missing.'); pipe.push(cmd); fresh(); }
    function endPipe(next) { if (!pipe.length && !cmd.words.length && !cmd.redir.length) { if (next !== ';' && next !== '') fail('A command is missing before ' + next + '.'); if (op === '&&' || op === '||') fail('A command is missing after ' + op + '.'); } else { endCmd(); list.push({ op: op, pipe: pipe }); } pipe = []; op = next; }
    function variable(q) {
      var m = /^\$(?:\{([A-Za-z_]\w*)\}|([A-Za-z_]\w*))/.exec(src.slice(i));
      if (!m) { i++; return { t: '$', q: q }; }
      i += m[0].length; return { v: m[1] || m[2], q: q };
    }
    function word() {
      var w = [], t = '', c;
      function flush() { if (t) w.push({ t: t, q: false }); t = ''; }
      while (i < src.length && !/[\s;|<>]/.test(c = src[i]) && !(c === '&' && src[i + 1] === '&')) {
        if (c === '\\') { flush(); if (i + 1 < src.length) w.push({ t: src[i + 1], q: true }); i += 2; }
        else if (c === '\'') { flush(); var e = src.indexOf('\'', i + 1); if (e < 0) fail('A quote (\') is not closed.'); w.push({ t: src.slice(i + 1, e), q: true }); i = e + 1; }
        else if (c === '"') {
          flush(); i++; var s = '', any = false;
          while (i < src.length && src[i] !== '"') {
            if (src[i] === '\\' && /["\\$]/.test(src[i + 1] || '')) { s += src[i + 1]; i += 2; }
            else if (src[i] === '$') { if (s) w.push({ t: s, q: true }); s = ''; any = true; w.push(variable(true)); }
            else s += src[i++];
          }
          if (i >= src.length) fail('A quote (") is not closed.');
          i++; if (s || !any) w.push({ t: s, q: true });
        }
        else if (c === '$') { flush(); w.push(variable(false)); }
        else { t += c; i++; }
      }
      flush(); return w;
    }
    fresh(); pipe = [];
    while (i < src.length) {
      var c = src[i];
      if (/\s/.test(c)) i++;
      else if (c === '#') break;
      else if (c === ';') { i++; endPipe(';'); }
      else if (c === '&' && src[i + 1] === '&') { i += 2; endPipe('&&'); }
      else if (c === '|' && src[i + 1] === '|') { i += 2; endPipe('||'); }
      else if (c === '|') { i++; endCmd(); cmd.piped = true; }
      else if (c === '<') fail('< is not supported. Use cat and a pipe.');
      else if (c === '>') {
        var mode = src[i + 1] === '>' ? '>>' : '>'; i += mode.length;
        while (/\s/.test(src[i] || '')) i++;
        var to = word(); if (!to.length) fail('Name a file after ' + mode + '.');
        cmd.redir.push({ mode: mode, word: to });
      }
      else cmd.words.push(word());
    }
    if (cmd.piped && !cmd.words.length) fail('A command is missing after |.');
    endPipe('');
    return list;
  }

  // * is any text and ? is one character. Written out, because a pattern turned into a regular expression can hang the page.
  function like(text, pat) {
    var t = 0, p = 0, star = -1, back = 0;
    while (t < text.length) {
      if (p < pat.length && pat[p] === '*') { star = p++; back = t; }
      else if (p < pat.length && (pat[p] === '?' || pat[p] === text[t])) { p++; t++; }
      else if (star >= 0) { p = star + 1; t = ++back; }
      else return false;
    }
    while (pat[p] === '*') p++;
    return p === pat.length;
  }
  function value(name, s) { return name === 'PWD' ? s.cwd : Object.prototype.hasOwnProperty.call(s.env, name) ? String(s.env[name]) : ''; }
  function plain(w, s) { return w.map(function (x) { return x.v ? value(x.v, s) : x.t; }).join(''); }
  function expand(w, s, d) {
    var text = plain(w, s), wild = w.some(function (x) { return !x.q && !x.v && /[*?]/.test(x.t); });
    if (!wild) return w.length === 1 && w[0].v && !w[0].q && !text ? [] : [text];
    var rooted = /^[\/~]/.test(text), parts = text.replace(/^~?\//, '').split('/').filter(Boolean), at = [{ path: rooted ? '/' : s.cwd, shown: rooted ? '/' : '' }];
    parts.forEach(function (part, i) {
      var last = i === parts.length - 1, next = [];
      at.forEach(function (a) {
        if (!/[*?]/.test(part)) { var p = norm(part, a.path); if (d.get(p)) next.push({ path: p, shown: a.shown + part + (last ? '' : '/') }); return; }
        d.list(a.path).forEach(function (n) { var b = base(n.path); if ((b[0] !== '.' || part[0] === '.') && (last || n.type === 'dir') && like(b, part)) next.push({ path: n.path, shown: a.shown + b + (last ? '' : '/') }); });
      });
      at = next;
    });
    if (!at.length) fail(text + ': nothing fits');
    return at.map(function (a) { return a.shown; });
  }

  // ===================== Commands =====================
  function need(c, n) { if (c.args.length < n) fail('usage: ' + c.usage); }
  function flags(c, known) { // -la or -l -a; -- ends them
    var f = {}, rest = [], open = true;
    c.args.forEach(function (a) {
      if (open && a === '--') { open = false; return; }
      if (open && /^-[A-Za-z]+$/.test(a)) a.slice(1).split('').forEach(function (x) { if (known.indexOf(x) < 0) fail('no option -' + x + ' (usage: ' + c.usage + ')'); f[x] = true; });
      else rest.push(a);
    });
    c.args = rest; return f;
  }
  function count(c, def) { // head -n 5, head -5
    var n = def, rest = [];
    for (var i = 0; i < c.args.length; i++) {
      var m = /^-(?:n)?(\d+)$/.exec(c.args[i]);
      if (m) n = +m[1]; else if (c.args[i] === '-n') { n = parseInt(c.args[++i], 10); if (!(n >= 0)) fail('usage: ' + c.usage); } else rest.push(c.args[i]);
    }
    c.args = rest; return n;
  }
  function at(c, a) { return norm(a, c.s.cwd); }
  function node(c, a) { var n = c.d.get(at(c, a)); if (!n) fail(a + ': no such file or folder'); return n; }
  function isText(n) { return n.type === 'file' && !/^data:/.test(n.data || ''); }
  function text(c, a) {
    var n = node(c, a);
    if (n.type === 'dir') fail(a + ': is a folder');
    if (!isText(n)) fail(a + ': not a text file (try: open ' + a + ')');
    return String(n.data || '');
  }
  function lines(t) { if (!t) return []; var l = t.replace(/\r\n/g, '\n').split('\n'); if (l[l.length - 1] === '') l.pop(); return l; }
  function input(c) { // the files named, or what comes through the pipe
    if (c.args.length) return c.args.reduce(function (all, a) { return all.concat(lines(text(c, a))); }, []);
    if (c.input === null) fail('usage: ' + c.usage);
    return lines(c.input);
  }
  function size(n) { var d = String(n.data || ''), m = /^data:[^,]*;base64,/.exec(d); return m ? Math.floor((d.length - m[0].length) * 3 / 4) : isText(n) ? new Blob([d]).size : d.length; }
  function when(n) { return n.mtime ? new Date(n.mtime).toLocaleString(OS.time ? OS.time.locale() : undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''; }
  function pad(t, n, left) { t = String(t); while (t.length < n) t = left ? ' ' + t : t + ' '; return t; }
  function mayStart(c) { if (!OS.security.checkPermission(c.app, 'automation')) fail('Terminal may not open programs (see its page in App Library)'); }

  var CMDS = Object.create(null);
  function add(name, def) { CMDS[name] = { usage: def[0], help: def[1], fn: def[2], live: !!(def[3] && def[3].live) }; }

  add('help', ['help [command]', 'list the commands, or explain one', function (c) {
    if (c.args[0]) { var h = CMDS[c.args[0]]; if (!h) fail(c.args[0] + ': no such command'); c.out(h.usage + '\n  ' + h.help); return; }
    Object.keys(CMDS).sort().forEach(function (k) { c.out('  ' + pad(CMDS[k].usage, 34) + ' ' + CMDS[k].help); });
    c.out('');
    c.out('Join commands with | (use the result), && (then), || (otherwise) and ; (next). > writes to a file and >> adds to it.');
    c.out('* and ? stand for parts of names, and $NAME for a variable. Tab completes names. undo takes the last line back.');
    c.out('Files are the same ones the Files program shows. Nothing here runs on your computer.');
  }]);
  add('ls', ['ls [-l] [-a] [path…]', 'list a folder (-l details, -a hidden too)', function (c) {
    var f = flags(c, 'la'), l = c.args.length ? c.args : ['.'], many = l.length > 1, files = [];
    function show(list) {
      if (f.l) list.forEach(function (n) { c.out(pad(n.type === 'dir' ? '-' : Ops.formatBytes(size(n)), 9, true) + '  ' + pad(when(n), 22) + '  ' + base(n.path) + (n.type === 'dir' ? '/' : '')); });
      else if (c.piped) list.forEach(function (n) { c.out(base(n.path)); });
      else if (list.length) c.out(list.map(function (n) { return base(n.path) + (n.type === 'dir' ? '/' : ''); }).join('   '));
    }
    var dirs = l.map(function (a) { return [a, node(c, a)]; }).filter(function (x) { if (x[1].type !== 'dir') { files.push(x[1]); return false; } return true; });
    show(files);
    dirs.forEach(function (x) { if (many) c.out(x[0] + ':'); show(c.d.list(x[1].path).filter(function (n) { return f.a || base(n.path)[0] !== '.'; })); });
  }]);
  add('cd', ['cd [folder]', 'change folder', function (c) { var p = at(c, c.args[0] || '~'), n = node(c, c.args[0] || '~'); if (n.type !== 'dir') fail(c.args[0] + ': not a folder'); c.s.cwd = p; }]);
  add('pwd', ['pwd', 'show the current folder', function (c) { c.out(c.s.cwd); }]);
  add('tree', ['tree [folder]', 'show folders and files below here', function (c) {
    (function go(p, gap) { c.d.list(p).forEach(function (n) { c.out(gap + base(n.path) + (n.type === 'dir' ? '/' : '')); if (n.type === 'dir') go(n.path, gap + '  '); }); })(at(c, c.args[0] || '.'), '');
  }]);
  add('cat', ['cat <file…>', 'show text files', function (c) { if (!c.args.length && c.input === null) need(c, 1); input(c).forEach(c.out); }]);
  add('head', ['head [-n 10] [file…]', 'the first lines', function (c) { var n = count(c, 10); input(c).slice(0, n).forEach(c.out); }]);
  add('tail', ['tail [-n 10] [file…]', 'the last lines', function (c) { var n = count(c, 10), l = input(c); l.slice(Math.max(0, l.length - n)).forEach(c.out); }]);
  add('sort', ['sort [-r] [-n] [-u] [file…]', 'sort lines (-r backwards, -n by number, -u once each)', function (c) {
    var f = flags(c, 'rnu'), l = input(c).slice().sort(function (a, b) { return f.n && (parseFloat(a) || 0) - (parseFloat(b) || 0) || a.localeCompare(b); });
    if (f.r) l.reverse(); if (f.u) l = l.filter(function (x, i) { return !i || x !== l[i - 1]; }); l.forEach(c.out);
  }]);
  add('uniq', ['uniq [-c] [file…]', 'drop repeated lines next to each other (-c count them)', function (c) {
    var f = flags(c, 'c'), l = input(c), n = 0;
    l.forEach(function (x, i) { n++; if (l[i + 1] !== x) { c.out((f.c ? pad(n, 5, true) + '  ' : '') + x); n = 0; } });
  }]);
  add('wc', ['wc [-l] [-w] [-c] [file…]', 'count lines, words and characters', function (c) {
    var f = flags(c, 'lwc'), t = c.args.length ? c.args.map(function (a) { return text(c, a); }).join('') : c.input; if (t === null) need(c, 1);
    var r = [['l', lines(t).length], ['w', (t.match(/\S+/g) || []).length], ['c', t.length]].filter(function (x) { return !(f.l || f.w || f.c) || f[x[0]]; });
    c.out(r.map(function (x) { return x[1]; }).join('  '));
  }]);
  add('grep', ['grep [-i] [-v] [-n] [-c] [-l] [-r] [-E] <text> [file…]', 'find lines with a text (-r in folders, -E a regular expression)', function (c) {
    var f = flags(c, 'ivnclrE'); need(c, 1);
    var q = c.args.shift(), test, files = [], hits = 0;
    if (f.E) {
      if (!c.typed) fail('-E works only when you type it in Terminal');
      var re; try { re = new RegExp(q, f.i ? 'i' : ''); } catch (e) { fail('that is not a regular expression'); }
      test = function (x) { return re.test(x); };
    } else { if (f.i) q = q.toLowerCase(); test = function (x) { return (f.i ? x.toLowerCase() : x).indexOf(q) !== -1; }; }
    if (!c.args.length && f.r) c.args = ['.'];
    c.args.forEach(function (a) {
      var n = node(c, a);
      if (n.type !== 'dir') { text(c, a); files.push([a, n]); return; }
      if (!f.r) fail(a + ': is a folder (use grep -r)');
      c.d.walk(n.path, function (x) { if (isText(x)) files.push([(a === '.' ? '' : a.replace(/\/$/, '') + '/') + x.path.slice(n.path === '/' ? 1 : n.path.length + 1), x]); });
    });
    if (!c.args.length) { if (c.input === null) need(c, 9); files = [['', { data: c.input }]]; }
    var named = f.r || files.length > 1;
    files.forEach(function (x) {
      var got = lines(String(x[1].data || '')).map(function (t, i) { return [t, i + 1]; }).filter(function (t) { return test(t[0]) !== !!f.v; });
      hits += got.length;
      if (f.l) { if (got.length) c.out(x[0]); } else if (f.c) c.out((named ? x[0] + ':' : '') + got.length);
      else got.forEach(function (t) { c.out((named ? x[0] + ':' : '') + (f.n ? t[1] + ':' : '') + t[0]); });
    });
    if (!hits) c.no();
  }]);
  add('find', ['find [folder] [-name <pattern>] [-type f|d] [-tag <tag>]', 'find files and folders by name, kind or tag', function (c) {
    var a = c.args, from = '.', name = '', type = '', tag = '';
    for (var i = 0; i < a.length; i++) {
      if (/^-(name|type|tag)$/.test(a[i])) { if (a[i + 1] === undefined) fail('usage: ' + c.usage); if (a[i] === '-name') name = a[++i]; else if (a[i] === '-type') type = a[++i]; else tag = a[++i].toLowerCase(); }
      else if (i === 0) from = a[i]; else fail('usage: ' + c.usage);
    }
    if (type && !/^[fd]$/.test(type)) fail('-type is f for files or d for folders');
    var root = node(c, from); if (root.type !== 'dir') fail(from + ': not a folder');
    var pre = from === '.' ? '' : from.replace(/\/$/, '') + '/', hit = 0;
    c.d.walk(root.path, function (n) {
      if (name && !like(base(n.path).toLowerCase(), name.toLowerCase()) || type && (type === 'd') !== (n.type === 'dir')) return;
      if (tag && !(n.meta && n.meta.tags || []).some(function (t) { return t.toLowerCase() === tag; })) return;
      hit++; c.out(pre + n.path.slice(root.path === '/' ? 1 : root.path.length + 1));
    });
    if (!hit) c.no();
  }]);
  add('stat', ['stat <path…>', 'show the details of a file or folder', function (c) {
    need(c, 1);
    c.args.forEach(function (a) {
      var n = node(c, a), inside = 0; if (n.type === 'dir') c.d.walk(n.path, function () { inside++; });
      c.out('Name:     ' + base(n.path)); c.out('Place:    ' + n.path); c.out('Kind:     ' + (n.type === 'dir' ? 'folder, ' + inside + ' inside' : n.mime || 'file'));
      if (n.type !== 'dir') c.out('Size:     ' + Ops.formatBytes(size(n)));
      c.out('Changed:  ' + when(n)); if (n.meta && n.meta.tags) c.out('Tags:     ' + n.meta.tags.join(', ')); c.out('Id:       ' + n.id);
    });
  }]);
  add('echo', ['echo <text>', 'print text; with > file it is written there', function (c) { c.out(c.args.join(' ')); }]);
  add('touch', ['touch <file…>', 'make empty files', function (c) { need(c, 1); c.args.forEach(function (a) { var p = at(c, a); if (!c.d.get(p)) c.d.write(p, '', 'text/plain'); }); }]);
  add('mkdir', ['mkdir [-p] <folder…>', 'make folders (-p with the ones above)', function (c) { var f = flags(c, 'p'); need(c, 1); c.args.forEach(function (a) { c.d.mkdir(at(c, a), f.p); }); }]);
  add('rm', ['rm [-r] [-f] <path…>', 'move files to Trash (-r folders too)', function (c) {
    var f = flags(c, 'rf'); need(c, 1);
    c.args.forEach(function (a) { var n = c.d.get(at(c, a)); if (!n) { if (f.f) return; fail(a + ': no such file or folder'); } if (n.type === 'dir' && !f.r) fail(a + ': is a folder (use rm -r)'); c.d.trash(n.path); });
  }]);
  function many(c, keep) {
    var f = flags(c, 'rf'); need(c, 2);
    var to = c.args.pop(), t = c.d.get(at(c, to));
    if (c.args.length > 1 && !(t && t.type === 'dir')) fail(to + ': not a folder');
    if (/\/$/.test(to) && !t) fail(to + ': no such folder');
    c.args.forEach(function (a) {
      var from = at(c, a), n = node(c, a), dst = t && t.type === 'dir' ? norm(base(from), t.path) : at(c, to), there = c.d.get(dst);
      if (there && f.f && dst !== from && there.type === 'file' && n.type === 'file') c.d.trash(dst); // the old one stays in Trash
      if (keep) c.d.copy(from, dst); else c.d.move(from, dst);
    });
  }
  add('mv', ['mv [-f] <from…> <to>', 'move or rename (-f replaces a file)', function (c) { many(c, false); }]);
  add('cp', ['cp [-f] <from…> <to>', 'copy files or folders (-f replaces a file)', function (c) { many(c, true); }]);
  add('tag', ['tag [-d] <tag> <path…>', 'add a tag (-d takes it off)', function (c) { var f = flags(c, 'd'); need(c, 2); var t = c.args.shift(); c.args.forEach(function (a) { c.d.tag(at(c, a), f.d ? [] : [t], f.d ? [t] : []); }); }]);
  add('env', ['env', 'show the variables', function (c) { ['PWD'].concat(Object.keys(c.s.env)).sort().forEach(function (k) { c.out(k + '=' + value(k, c.s)); }); }]);
  add('export', ['export NAME=text', 'set a variable', function (c) { need(c, 1); c.args.forEach(function (a) { if (!assign(a, c.s)) fail('usage: export NAME=text'); }); }]);
  add('unset', ['unset NAME', 'remove a variable', function (c) { need(c, 1); c.args.forEach(function (a) { delete c.s.env[a]; }); }]);
  add('date', ['date', 'show the date and time', function (c) { c.out(new Date().toString()); }]);
  add('whoami', ['whoami', 'show who is signed in', function (c) { c.out(c.s.env.USER); }]);
  add('uname', ['uname', 'show the system name', function (c) { c.out('Uiohjo OS ' + OS.version.os + ' (browser desktop)'); }]);
  add('history', ['history', 'show earlier commands', function (c) { c.s.hist.forEach(function (h, i) { c.out(pad(i + 1, 5, true) + '  ' + h); }); }]);
  add('clear', ['clear', 'clear the screen', function (c) { c.clear(); }, { live: true }]);
  add('open', ['open <file or program>', 'open a file or a program', function (c) {
    need(c, 1);
    var n = null, no = null;
    try { n = c.d.get(at(c, c.args[0])); } catch (e) { no = e; }
    if (n && c.args.length === 1) { if (n.type === 'dir') { mayStart(c); OS.registry.open('files', { path: n.path }); } else FS().openNode(n.path); return; }
    var q = c.args.join(' ').toLowerCase(), hit = OS.registry.list().filter(function (x) { return x.id === q || x.title.toLowerCase() === q || x.title.toLowerCase().split(' ')[0] === q; })[0];
    if (!hit) throw no || new Error(c.args.join(' ') + ': no such file or program');
    mayStart(c); OS.registry.open(hit.id);
  }, { live: true }]);
  add('edit', ['edit <file>', 'open a file in Text Editor', function (c) {
    need(c, 1); var p = at(c, c.args[0]), go = function () { OS.registry.open('editor', { path: p }); };
    if (c.d.get(p)) { text(c, c.args[0]); return go(); }
    c.d.write(p, '', 'text/plain'); return c.save('New file ' + base(p)).then(go);
  }, { live: true }]);
  add('theme', ['theme [light|dark|auto|<color>]', 'show or change the look', function (c) {
    var T = OS.themes, all = T.list().map(function (x) { return x.id; });
    if (!c.args.length) { c.out(T.mode() + ', ' + T.current().id); c.out('Colors: ' + all.join(', ')); return; }
    mayStart(c);
    c.args.forEach(function (a) { a = a.toLowerCase(); if (/^(light|dark|auto)$/.test(a)) T.setMode(a); else if (all.indexOf(a) !== -1) T.setPreset(a); else fail(a + ': no such look'); });
  }, { live: true }]);
  add('run', ['run [command id]', 'do a desktop command, or list them', function (c) {
    if (!c.args.length) { OS.keys.listCommands().forEach(function (k) { c.out(pad(k.id, 28) + ' ' + k.title); }); return; }
    mayStart(c);
    if (!OS.keys.getCommand(c.args[0])) fail(c.args[0] + ': no such command (type run to list them)');
    if (!OS.keys.execute(c.args[0])) fail(c.args[0] + ': it did not work');
  }, { live: true }]);
  ['undo', 'redo'].forEach(function (w) {
    add(w, [w, w === 'undo' ? 'take back the last change to files' : 'do again what was undone', function (c) {
      var S = OS.security;
      if (!S.checkPermission(c.app, 'files', { path: '/', write: true })) fail('Terminal has folder limits, and ' + w + ' could reach outside them. Use Files.');
      return OS.history[w]().then(function (r) { if (!r.ok) fail(r.empty ? 'nothing to ' + w : r.error); c.out((w === 'undo' ? 'Undid: ' : 'Did again: ') + r.label); });
    }, { live: true }]);
  });

  function assign(a, s) { var m = /^([A-Za-z_]\w*)=([\s\S]*)$/.exec(a); if (!m || m[1] === 'PWD') return false; s.env[m[1]] = m[2]; return true; }

  // ===================== Doing it =====================
  function session(o) { return { cwd: '/', env: { HOME: '/', USER: o && o.user || 'guest' }, hist: [] }; }

  // Does a parsed line on a draft. h: { app, typed, live, out(text, isError), clear() }. Gives true when the last command worked.
  async function exec(list, s, d, h) {
    var good = true;
    for (var i = 0; i < list.length; i++) {
      var step = list[i];
      if (step.op === '&&' && !good || step.op === '||' && good) continue;
      var data = null, mark = h.draft().mark(), name = '';
      try {
        good = true;
        for (var j = 0; j < step.pipe.length; j++) {
          var one = step.pipe[j], last = j === step.pipe.length - 1, words = [];
          one.words.forEach(function (w) { words.push.apply(words, expand(w, s, h.draft())); });
          if (step.pipe.length === 1 && words.length && one.words[0][0].t && !one.words[0][0].q && words.every(function (w) { return /^[A-Za-z_]\w*=/.test(w); })) { words.forEach(function (w) { if (!assign(w, s)) fail('PWD cannot be set. Use cd.'); }); continue; }
          name = (words.shift() || '').toLowerCase();
          var def = CMDS[name], buf = [], len = 0, toFile = one.redir.length > 0;
          if (!def) { var bad = name; name = ''; fail(bad + ': command not found. Type help for the list.'); }
          if (def.live && !h.live) fail('scripts can\u2019t use this');
          var ok = true, ctx = {
            args: words, usage: def.usage, input: data, piped: !last || toFile, s: s, d: h.draft(), app: h.app, typed: h.typed, clear: h.clear, save: h.save,
            out: function (t) { t = String(t); len += t.length + 1; if (len > MAX_OUT) fail('that is too much text'); buf.push(t); }, no: function () { ok = false; }
          };
          if (def.live) { await h.save(); ctx.d = h.draft(); mark = ctx.d.mark(); }
          await def.fn(ctx);
          good = ok;
          var text = buf.length ? buf.join('\n') + '\n' : '';
          one.redir.forEach(function (r) {
            var p = norm(plain(r.word, s), s.cwd), o = h.draft().get(p);
            if (r.mode === '>>' && o && /^data:/.test(o.data || '')) fail(base(p) + ': not a text file');
            var was = r.mode === '>>' && o ? String(o.data || '') : ''; if (was && !/\n$/.test(was)) was += '\n';
            h.draft().write(p, was + text, o && !/^data:/.test(o.data || '') ? o.mime : 'text/plain');
          });
          data = toFile ? '' : text;
          if (last && buf.length && !toFile) buf.forEach(function (t) { h.out(t); });
        }
      } catch (e) {
        good = false; h.draft().rollback(mark);
        h.out((name ? name + ': ' : '') + (e && e.message ? e.message : e), true);
        if (h.stop) return false;
      }
    }
    return good;
  }

  function settle(s) { var F = FS(); while (s.cwd !== '/' && !(F.get(s.cwd) && F.get(s.cwd).type === 'dir')) s.cwd = parent(s.cwd); }

  function run(line, s, o) {
    var guard = OS.security.guardFS(o.app), d = Ops.draft(FS(), guard), list;
    var h = {
      app: o.app, typed: true, live: true, out: o.out, clear: o.clear || function () {}, draft: function () { return d; },
      save: function (label) { return d.commit(label || line).then(function (r) { d = Ops.draft(FS(), guard); return r; }); }
    };
    try { list = parse(line); } catch (e) { o.out(e.message, true); return Promise.resolve(false); }
    return exec(list, s, d, h).then(function (good) {
      return h.save().then(function () { settle(s); return good; }, function (e) { settle(s); o.out(e && e.message || String(e), true); return false; });
    });
  }

  function complete(textIn, s, o) {
    var m = /(?:^|.*[\s|;&>])((?:\\.|[^\s|;&>\\])*)$/.exec(textIn), last = m ? m[1] : textIn, head = textIn.slice(0, textIn.length - last.length), first = /(^|[|;&])\s*$/.test(head);
    if (first) { var c = Object.keys(CMDS).filter(function (k) { return k.indexOf(last) === 0; }).sort(); return { text: head + (c.length === 1 ? c[0] + ' ' : shared(c) || last), offers: c.length > 1 ? c : [] }; }
    var raw = last.replace(/\\(.)/g, '$1'), cut = raw.lastIndexOf('/') + 1, dir = raw.slice(0, cut), part = raw.slice(cut).toLowerCase(), hits = [];
    try { var d = Ops.draft(FS(), OS.security.guardFS(o.app)), p = norm(dir || '.', s.cwd); if (d.get(p)) hits = d.list(p).filter(function (n) { var b = base(n.path); return b.toLowerCase().indexOf(part) === 0 && (part || b[0] !== '.'); }); } catch (e) {} // a folder Terminal may not use
    function esc(t) { return t.replace(/[\s"'\\$*?;&|<>#]/g, '\\$&'); }
    if (!hits.length) return { text: textIn, offers: [] };
    if (hits.length === 1) return { text: head + esc(dir + base(hits[0].path)) + (hits[0].type === 'dir' ? '/' : ' '), offers: [] };
    var names = hits.map(function (n) { return base(n.path); }), more = shared(names);
    return { text: more.length > part.length ? head + esc(dir + more) : textIn, offers: names };
  }
  function shared(l) { // what all of them start with
    if (!l.length) return ''; var a = l[0];
    l.forEach(function (x) { while (x.toLowerCase().indexOf(a.toLowerCase()) !== 0) a = a.slice(0, -1); });
    return a;
  }

  OS.shell = Object.freeze({ parse: parse, like: like, session: session, run: run, exec: exec, complete: complete, add: add, commands: function () { return Object.keys(CMDS); }, node: node, at: at, flags: flags, need: need });
})();
