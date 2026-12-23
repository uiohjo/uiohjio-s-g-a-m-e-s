/*
 * Uiohjo OS — Global Shortcut & Command Registry (Milestone 3).
 *
 * Central keyboard shortcut and command routing:
 *   OS.keys.registerCommand({ id, title, category, description, defaultChord, scope, allowInInput, run })
 *   OS.keys.unregisterCommand(id)
 *   OS.keys.listCommands(filter?)
 *   OS.keys.getChord(id)
 *   OS.keys.findConflicts(chord, { scope, excludeId })
 *   OS.keys.rebind(id, newChord, { force })
 *   OS.keys.resetBinding(id) / resetAllBindings()
 *   OS.keys.execute(id, context?)
 *   OS.keys.normalizeChord(str) / eventToChord(e)
 *
 * Persists custom bindings in OS.prefs ('keys.bindings', scope: accountSynced).
 * Active only during desktop phase (never interferes with the classic site).
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.keys) return;

  var commands = Object.create(null);
  var order = [];
  var contextProvider = null;

  var KEY_ALIASES = {
    'esc': 'Escape', 'escape': 'Escape',
    'return': 'Enter', 'enter': 'Enter',
    'space': 'Space', 'spacebar': 'Space', ' ': 'Space',
    'tab': 'Tab',
    'backspace': 'Backspace', 'bs': 'Backspace',
    'del': 'Delete', 'delete': 'Delete',
    'up': 'ArrowUp', 'arrowup': 'ArrowUp',
    'down': 'ArrowDown', 'arrowdown': 'ArrowDown',
    'left': 'ArrowLeft', 'arrowleft': 'ArrowLeft',
    'right': 'ArrowRight', 'arrowright': 'ArrowRight',
    'home': 'Home', 'end': 'End',
    'pageup': 'PageUp', 'pagedown': 'PageDown',
    'backquote': '`', '`': '`', '~': '`',
    'comma': ',', ',': ',', '<': ',',
    'period': '.', '.': '.', '>': '.',
    'slash': '/', '/': '/',
    'minus': '-', '-': '-',
    'equal': '=', '=': '=',
    'contextmenu': 'ContextMenu'
  };

  function canonicalKey(raw) {
    if (!raw) return '';
    var s = String(raw).trim();
    if (!s) return '';
    var low = s.toLowerCase();
    if (KEY_ALIASES[low]) return KEY_ALIASES[low];
    if (/^f([1-9]|1[0-2])$/i.test(s)) return s.toUpperCase();
    if (s.length === 1) return s.toUpperCase();
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function normalizeChord(chord) {
    if (!chord || typeof chord !== 'string') return '';
    var parts = chord.split('+').map(function (p) { return p.trim(); }).filter(Boolean);
    if (!parts.length) return '';
    var mods = { Ctrl: false, Alt: false, Shift: false, Meta: false };
    var key = '';
    for (var i = 0; i < parts.length; i++) {
      var low = parts[i].toLowerCase();
      if (low === 'ctrl' || low === 'control') mods.Ctrl = true;
      else if (low === 'alt' || low === 'option') mods.Alt = true;
      else if (low === 'shift') mods.Shift = true;
      else if (low === 'meta' || low === 'cmd' || low === 'command' || low === 'win' || low === 'super') mods.Meta = true;
      else key = canonicalKey(parts[i]);
    }
    if (!key) return '';
    var out = [];
    if (mods.Ctrl) out.push('Ctrl');
    if (mods.Alt) out.push('Alt');
    if (mods.Shift) out.push('Shift');
    if (mods.Meta) out.push('Meta');
    out.push(key);
    return out.join('+');
  }

  function eventToChord(e) {
    if (!e) return '';
    var k = e.key || '';
    if (k === 'Control' || k === 'Alt' || k === 'Shift' || k === 'Meta') return '';
    var key = '';
    if (e.code === 'Backquote') key = '`';
    else if (e.code === 'Space' || k === ' ') key = 'Space';
    else if (e.code === 'Comma') key = ',';
    else if (e.code === 'Period') key = '.';
    else if (/^Key([A-Z])$/.test(e.code || '')) key = e.code.slice(3);
    else if (/^Digit([0-9])$/.test(e.code || '')) key = e.code.slice(5);
    else key = canonicalKey(k);
    if (!key) return '';
    var out = [];
    if (e.ctrlKey) out.push('Ctrl');
    if (e.altKey) out.push('Alt');
    if (e.shiftKey) out.push('Shift');
    if (e.metaKey) out.push('Meta');
    out.push(key);
    return out.join('+');
  }

  function isSafeRebindChord(chord, scope) {
    var norm = normalizeChord(chord);
    if (!norm) return { ok: false, error: 'Invalid shortcut chord.' };
    var parts = norm.split('+');
    var key = parts[parts.length - 1];
    var hasMod = parts.length > 1;
    // Disallow bare printable characters in global/desktop/window scopes so typing isn't hijacked
    if (!hasMod && !/^(F[1-9]|F1[0-2]|Escape|ContextMenu|Delete|Home|End|PageUp|PageDown)$/.test(key)) {
      return { ok: false, error: 'Include Ctrl, Alt, or a function key (F1-F12) for OS shortcuts.' };
    }
    return { ok: true, chord: norm };
  }

  function savedBindings() {
    if (!OS.prefs) return {};
    return OS.prefs.get('keys.bindings', {}) || {};
  }

  function saveBindings(mapObj) {
    if (!OS.prefs) return false;
    return OS.prefs.set('keys.bindings', mapObj);
  }

  function getChord(id) {
    var cmd = commands[id];
    if (!cmd) return '';
    var saved = savedBindings();
    if (Object.prototype.hasOwnProperty.call(saved, id)) {
      return saved[id] ? normalizeChord(saved[id]) : '';
    }
    return cmd.defaultChord;
  }

  function scopesOverlap(a, b) {
    a = a || 'global';
    b = b || 'global';
    return a === 'global' || b === 'global' || a === b;
  }

  function findConflicts(chord, opts) {
    var norm = normalizeChord(chord);
    if (!norm) return [];
    var o = opts || {};
    var scope = o.scope || (o.excludeId && commands[o.excludeId] ? commands[o.excludeId].scope : 'global');
    var hits = [];
    order.forEach(function (id) {
      if (o.excludeId && id === o.excludeId) return;
      var cmd = commands[id];
      if (!cmd) return;
      if (!scopesOverlap(scope, cmd.scope)) return;
      if (getChord(id) === norm) hits.push(cmd);
    });
    return hits;
  }

  function registerCommand(spec) {
    if (!spec || !spec.id || typeof spec.id !== 'string') {
      throw new Error('Command requires a string id.');
    }
    var id = spec.id.trim();
    var isNew = !commands[id];
    var cmd = {
      id: id,
      title: String(spec.title || id),
      category: String(spec.category || 'System'),
      description: String(spec.description || ''),
      defaultChord: spec.defaultChord ? normalizeChord(spec.defaultChord) : '',
      scope: spec.scope || 'global',
      allowInInput: !!spec.allowInInput,
      run: typeof spec.run === 'function' ? spec.run : function () {}
    };
    commands[id] = cmd;
    if (isNew) order.push(id);
    if (OS.events) OS.events.emit('keys:registered', { id: id, command: cmd });
    return cmd;
  }

  function unregisterCommand(id) {
    if (!commands[id]) return false;
    delete commands[id];
    var i = order.indexOf(id);
    if (i !== -1) order.splice(i, 1);
    return true;
  }

  function getCommand(id) {
    return commands[id] || null;
  }

  function listCommands(filter) {
    var list = order.map(function (id) {
      var c = commands[id];
      return {
        id: c.id,
        title: c.title,
        category: c.category,
        description: c.description,
        defaultChord: c.defaultChord,
        chord: getChord(c.id),
        scope: c.scope,
        allowInInput: c.allowInInput,
        customized: Object.prototype.hasOwnProperty.call(savedBindings(), c.id)
      };
    });
    if (!filter) return list;
    return list.filter(function (c) {
      if (filter.category && c.category !== filter.category) return false;
      if (filter.scope && c.scope !== filter.scope) return false;
      if (filter.query) {
        var q = String(filter.query).toLowerCase();
        var hay = (c.id + ' ' + c.title + ' ' + c.category + ' ' + c.description + ' ' + c.chord).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    });
  }

  function rebind(id, newChord, opts) {
    var cmd = commands[id];
    if (!cmd) return { ok: false, error: 'Unknown command: ' + id };
    var o = opts || {};
    var norm = '';
    if (newChord !== '' && newChord !== null) {
      var check = isSafeRebindChord(newChord, cmd.scope);
      if (!check.ok) return { ok: false, error: check.error };
      norm = check.chord;
      var conflicts = findConflicts(norm, { scope: cmd.scope, excludeId: id });
      if (conflicts.length && !o.force) {
        return {
          ok: false,
          conflict: conflicts[0],
          conflicts: conflicts,
          chord: norm,
          error: 'Shortcut "' + norm + '" is already assigned to "' + conflicts[0].title + '".'
        };
      }
      var bindings = savedBindings();
      if (conflicts.length && o.force) {
        conflicts.forEach(function (c) { bindings[c.id] = ''; });
      }
      if (norm === cmd.defaultChord) delete bindings[id];
      else bindings[id] = norm;
      saveBindings(bindings);
    } else {
      var b2 = savedBindings();
      b2[id] = '';
      saveBindings(b2);
    }
    if (OS.events) OS.events.emit('keys:rebind', { id: id, chord: norm });
    return { ok: true, id: id, chord: norm };
  }

  function resetBinding(id) {
    if (!commands[id]) return false;
    var bindings = savedBindings();
    delete bindings[id];
    saveBindings(bindings);
    if (OS.events) OS.events.emit('keys:rebind', { id: id, chord: commands[id].defaultChord });
    return true;
  }

  function resetAllBindings() {
    saveBindings({});
    if (OS.events) OS.events.emit('keys:reset', {});
    return true;
  }

  function execute(id, ctx) {
    var cmd = commands[id];
    if (!cmd) return false;
    try {
      cmd.run(ctx || (contextProvider ? contextProvider() : {}));
      if (OS.events) OS.events.emit('keys:execute', { id: id });
      return true;
    } catch (e) {
      return false;
    }
  }

  function isEditableTarget(el) {
    if (!el || !el.tagName) return false;
    var tag = el.tagName.toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (el.isContentEditable) return true;
    return false;
  }

  function setContextProvider(fn) {
    contextProvider = typeof fn === 'function' ? fn : null;
  }

  var paused = false;
  function setPaused(v) { paused = !!v; }

  document.addEventListener('keydown', function (e) {
    if (paused) return;
    if (!document.body || !document.body.classList.contains('byog-os')) return;
    if (window.BYOGDesktop && window.BYOGDesktop.phase && window.BYOGDesktop.phase() !== 'desktop') return;
    // Do not hijack keystrokes while a modal dialog is capturing keys (except Escape handled by dialog)
    if (document.querySelector('.byog-a11y-dialog-backdrop:not([hidden])')) return;

    var chord = eventToChord(e);
    if (!chord) return;

    var inInput = isEditableTarget(e.target);
    var ctx = contextProvider ? contextProvider() : {};
    var activeScope = ctx.scope || 'desktop';

    // Prefer narrower scope (files/window/desktop) before global
    var matched = null;
    for (var pass = 0; pass < 2 && !matched; pass++) {
      for (var i = 0; i < order.length; i++) {
        var cmd = commands[order[i]];
        if (!cmd) continue;
        var isGlobal = cmd.scope === 'global';
        if (pass === 0 && (isGlobal || cmd.scope !== activeScope)) continue;
        if (pass === 1 && !isGlobal) continue;
        if (inInput && !cmd.allowInInput) continue;
        if (getChord(cmd.id) === chord) {
          matched = cmd;
          break;
        }
      }
    }

    if (matched) {
      e.preventDefault();
      e.stopPropagation();
      try {
        matched.run(ctx, e);
        if (OS.events) OS.events.emit('keys:execute', { id: matched.id, chord: chord });
      } catch (err) {}
    }
  });

  OS.keys = Object.freeze({
    normalizeChord: normalizeChord,
    eventToChord: eventToChord,
    registerCommand: registerCommand,
    unregisterCommand: unregisterCommand,
    getCommand: getCommand,
    listCommands: listCommands,
    getChord: getChord,
    findConflicts: findConflicts,
    rebind: rebind,
    resetBinding: resetBinding,
    resetAllBindings: resetAllBindings,
    execute: execute,
    setContextProvider: setContextProvider,
    context: function () { return contextProvider ? contextProvider() : { scope: 'desktop' }; },
    setPaused: setPaused
  });
})();
