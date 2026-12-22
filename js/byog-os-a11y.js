/*
 * Uiohjo OS — Design Token Engine & Accessibility Core (Milestone 3).
 *
 * Provides:
 *   - OS.a11y.announce(text, priority?)  // polite/assertive ARIA live regions
 *   - OS.a11y.trapFocus(el, opts?)       // modal Tab/Shift+Tab focus trap + Escape
 *   - OS.a11y.openDialog(opts)           // accessible role="dialog" aria-modal="true"
 *   - OS.a11y.enhanceMenu(el, opts?)     // Arrow/Home/End/Escape role="menu" helper
 *   - OS.a11y.rovingTabindex(el, sel, opts?) // roving tabindex for grids/toolbars/dock
 *   - OS.a11y.applyTokens()              // drives css/byog-os-tokens.css from OS.prefs
 *   - OS.a11y.openTransferDialog(opts)   // keyboard-only Move/Copy-to-folder alternative
 *
 * Plain JS, no build step, zero network dependencies.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.a11y) return;

  var FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  var livePolite = null, liveAssertive = null, announceTimer = null;
  var activeDialogs = [];

  function ensureLiveRegions() {
    if (!document.body) return;
    if (!livePolite || !livePolite.parentNode) {
      livePolite = document.createElement('div');
      livePolite.id = 'byog-os-live-polite';
      livePolite.className = 'byog-sr-only';
      livePolite.setAttribute('role', 'status');
      livePolite.setAttribute('aria-live', 'polite');
      livePolite.setAttribute('aria-atomic', 'true');
      document.body.appendChild(livePolite);
    }
    if (!liveAssertive || !liveAssertive.parentNode) {
      liveAssertive = document.createElement('div');
      liveAssertive.id = 'byog-os-live-assertive';
      liveAssertive.className = 'byog-sr-only';
      liveAssertive.setAttribute('role', 'alert');
      liveAssertive.setAttribute('aria-live', 'assertive');
      liveAssertive.setAttribute('aria-atomic', 'true');
      document.body.appendChild(liveAssertive);
    }
  }

  function announce(text, priority) {
    var msg = String(text || '').trim();
    if (!msg) return;
    ensureLiveRegions();
    var target = priority === 'assertive' ? liveAssertive : livePolite;
    if (!target) return;
    // Clear then set so repeated identical announcements are still spoken by screen readers
    target.textContent = '';
    clearTimeout(announceTimer);
    announceTimer = setTimeout(function () {
      target.textContent = msg;
    }, 20);
    if (OS.events) OS.events.emit('a11y:announce', { text: msg, priority: priority === 'assertive' ? 'assertive' : 'polite' });
  }

  function getFocusable(container) {
    if (!container) return [];
    return Array.prototype.slice.call(container.querySelectorAll(FOCUSABLE)).filter(function (el) {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return false;
      var style = window.getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden';
    });
  }

  function trapFocus(container, opts) {
    var o = opts || {};
    var prevFocus = document.activeElement;
    var active = true;

    function onKeyDown(e) {
      if (!active) return;
      if (e.key === 'Escape') {
        if (typeof o.onEscape === 'function') {
          e.preventDefault();
          e.stopPropagation();
          o.onEscape();
        }
        return;
      }
      if (e.key !== 'Tab') return;
      var list = getFocusable(container);
      if (!list.length) {
        e.preventDefault();
        return;
      }
      var first = list[0];
      var last = list[list.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first || !container.contains(document.activeElement)) {
          e.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else {
        if (document.activeElement === last || !container.contains(document.activeElement)) {
          e.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    }

    container.addEventListener('keydown', onKeyDown, true);
    var initTarget = o.initialFocus || getFocusable(container)[0] || container;
    if (initTarget && typeof initTarget.focus === 'function') {
      if (!initTarget.hasAttribute('tabindex') && !initTarget.matches(FOCUSABLE)) {
        initTarget.setAttribute('tabindex', '-1');
      }
      setTimeout(function () {
        if (active) try { initTarget.focus({ preventScroll: true }); } catch (e) {}
      }, 0);
    }

    return {
      release: function (restore) {
        if (!active) return;
        active = false;
        container.removeEventListener('keydown', onKeyDown, true);
        if (restore !== false && o.restoreFocus !== false && prevFocus && typeof prevFocus.focus === 'function' && document.contains(prevFocus)) {
          try { prevFocus.focus({ preventScroll: true }); } catch (e) {}
        }
      }
    };
  }

  function openDialog(opts) {
    var o = opts || {};
    var id = 'byog-a11y-dlg-' + Math.random().toString(36).slice(2, 8);
    var backdrop = document.createElement('div');
    backdrop.className = 'byog-a11y-dialog-backdrop';
    var dlg = document.createElement('div');
    dlg.className = 'byog-a11y-dialog';
    dlg.setAttribute('role', 'dialog');
    dlg.setAttribute('aria-modal', 'true');
    dlg.setAttribute('aria-labelledby', id + '-title');

    var head = document.createElement('div');
    head.className = 'byog-a11y-dialog-head';
    var titleEl = document.createElement('h2');
    titleEl.id = id + '-title';
    titleEl.className = 'byog-a11y-dialog-title';
    titleEl.textContent = o.title || 'Dialog';
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'byog-a11y-dialog-close';
    closeBtn.setAttribute('aria-label', 'Close dialog');
    closeBtn.textContent = '×';
    head.appendChild(titleEl);
    head.appendChild(closeBtn);
    dlg.appendChild(head);

    var body = document.createElement('div');
    body.className = 'byog-a11y-dialog-body';
    if (o.message) {
      var p = document.createElement('p');
      p.id = id + '-desc';
      p.textContent = o.message;
      dlg.setAttribute('aria-describedby', id + '-desc');
      body.appendChild(p);
    }
    if (o.content instanceof Node) body.appendChild(o.content);
    dlg.appendChild(body);

    var foot = document.createElement('div');
    foot.className = 'byog-a11y-dialog-foot';
    var actions = Array.isArray(o.actions) && o.actions.length ? o.actions : [{ label: 'Close', primary: true }];
    var closed = false;
    var trap = null;

    function close(reason) {
      if (closed) return;
      closed = true;
      if (trap) trap.release(true);
      if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      var idx = activeDialogs.indexOf(handle);
      if (idx !== -1) activeDialogs.splice(idx, 1);
      if (typeof o.onClose === 'function') { try { o.onClose(reason); } catch (e) {} }
    }

    actions.forEach(function (act) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'byog-os-btn' + (act.primary ? '' : ' byog-os-btn--ghost');
      b.textContent = act.label || 'OK';
      b.addEventListener('click', function () {
        var keepOpen = typeof act.onClick === 'function' ? act.onClick(handle) === false : false;
        if (!keepOpen) close(act.value || act.label);
      });
      foot.appendChild(b);
    });
    dlg.appendChild(foot);
    backdrop.appendChild(dlg);

    closeBtn.addEventListener('click', function () { close('close'); });
    backdrop.addEventListener('pointerdown', function (e) {
      if (e.target === backdrop && o.closeOnBackdrop !== false) close('backdrop');
    });

    document.body.appendChild(backdrop);
    trap = trapFocus(dlg, {
      initialFocus: o.initialFocus,
      onEscape: function () { close('escape'); }
    });

    var handle = {
      el: dlg,
      backdrop: backdrop,
      close: close
    };
    activeDialogs.push(handle);
    announce((o.title || 'Dialog') + ' opened', 'polite');
    return handle;
  }

  function enhanceMenu(menuEl, opts) {
    if (!menuEl || menuEl.getAttribute('data-a11y-menu')) return;
    menuEl.setAttribute('data-a11y-menu', '1');
    menuEl.setAttribute('role', 'menu');
    var o = opts || {};
    menuEl.addEventListener('keydown', function (e) {
      var items = Array.prototype.slice.call(menuEl.querySelectorAll('[role="menuitem"]:not([disabled]), button:not([disabled])'));
      if (!items.length) return;
      var i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        items[(i + 1 + items.length) % items.length].focus({ preventScroll: true });
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        items[(i - 1 + items.length) % items.length].focus({ preventScroll: true });
      } else if (e.key === 'Home') {
        e.preventDefault();
        items[0].focus({ preventScroll: true });
      } else if (e.key === 'End') {
        e.preventDefault();
        items[items.length - 1].focus({ preventScroll: true });
      } else if (e.key === 'Escape' || e.key === 'Tab') {
        if (typeof o.onClose === 'function') {
          e.preventDefault();
          e.stopPropagation();
          o.onClose(true);
        }
      }
    });
  }

  function rovingTabindex(container, itemSelector, opts) {
    if (!container || !itemSelector) return { sync: function () {} };
    var o = opts || {};
    var orientation = o.orientation || 'both'; // 'horizontal' | 'vertical' | 'both'
    var wrap = o.wrap !== false;

    function getItems() {
      return Array.prototype.slice.call(container.querySelectorAll(itemSelector)).filter(function (el) {
        return !el.hidden && !el.disabled && el.offsetParent !== null;
      });
    }

    function setActive(el) {
      var items = getItems();
      items.forEach(function (it) { it.tabIndex = it === el ? 0 : -1; });
    }

    function sync() {
      var items = getItems();
      if (!items.length) return;
      var zeros = items.filter(function (it) { return it.getAttribute('tabindex') === '0'; });
      if (zeros.length !== 1) setActive(zeros[0] || items[0]);
    }

    container.addEventListener('focusin', function (e) {
      var hit = e.target && e.target.closest ? e.target.closest(itemSelector) : null;
      if (hit && container.contains(hit)) setActive(hit);
    });

    container.addEventListener('keydown', function (e) {
      var items = getItems();
      if (!items.length) return;
      var idx = items.indexOf(document.activeElement);
      if (idx === -1) return;
      var next = -1;
      if (e.key === 'Home') next = 0;
      else if (e.key === 'End') next = items.length - 1;
      else if ((orientation === 'horizontal' || orientation === 'both') && e.key === 'ArrowRight') next = idx + 1;
      else if ((orientation === 'horizontal' || orientation === 'both') && e.key === 'ArrowLeft') next = idx - 1;
      else if ((orientation === 'vertical' || orientation === 'both') && e.key === 'ArrowDown') next = idx + 1;
      else if ((orientation === 'vertical' || orientation === 'both') && e.key === 'ArrowUp') next = idx - 1;
      if (next === -1) return;
      e.preventDefault();
      if (wrap) next = (next + items.length) % items.length;
      else next = Math.max(0, Math.min(items.length - 1, next));
      setActive(items[next]);
      items[next].focus({ preventScroll: true });
    });

    sync();
    return { sync: sync, setActive: setActive };
  }

  // ===================== Design Tokens & A11y Preference Applier =====================
  var reducedMotionMQ = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function applyTokens() {
    if (!document.body || !OS.prefs) return;
    var body = document.body;
    var root = document.documentElement;
    var hc = !!OS.prefs.get('a11y.highContrast', false);
    var uiScale = Number(OS.prefs.get('a11y.uiScale', 100)) || 100;
    var textScale = Number(OS.prefs.get('a11y.textScale', 100)) || 100;
    var rmPref = !!OS.prefs.get('a11y.reducedMotion', false);
    var osRm = !!(reducedMotionMQ && reducedMotionMQ.matches);
    var intensity = OS.prefs.get('a11y.animationIntensity', 'full');
    var pointer = OS.prefs.get('a11y.pointerMode', 'default');
    var largeTargets = !!OS.prefs.get('a11y.largeTargets', false);

    uiScale = Math.max(85, Math.min(150, uiScale));
    textScale = Math.max(85, Math.min(150, textScale));

    var effectiveReduced = rmPref || osRm || intensity === 'none';
    var motionScale = effectiveReduced ? 0 : (intensity === 'subtle' ? 0.35 : 1);

    body.classList.toggle('byog-a11y-hc', hc);
    body.classList.toggle('byog-a11y-rm', effectiveReduced);
    body.classList.toggle('byog-a11y-targets', largeTargets);
    body.setAttribute('data-os-motion', effectiveReduced ? 'none' : intensity);
    body.setAttribute('data-os-pointer', pointer);

    root.style.setProperty('--os-ui-scale', String(uiScale / 100));
    root.style.setProperty('--os-text-scale', String(textScale / 100));
    root.style.setProperty('--os-motion-scale', String(motionScale));

    if (OS.events) {
      OS.events.emit('a11y:tokens', {
        highContrast: hc,
        uiScale: uiScale,
        textScale: textScale,
        reducedMotion: effectiveReduced,
        animationIntensity: intensity,
        pointerMode: pointer,
        largeTargets: largeTargets
      });
    }
  }

  // ===================== Keyboard Alternative for Drag-and-Drop (Move/Copy to Folder) =====================
  function openTransferDialog(opts) {
    var o = opts || {};
    var mode = o.mode === 'copy' ? 'copy' : 'move';
    var paths = Array.isArray(o.paths) ? o.paths.filter(Boolean) : [];
    var FS = window.__byogOSFS;
    var Ops = window.__byogOSFilesOps;
    if (!FS || !Ops || !paths.length) {
      announce('Select one or more files or folders first.', 'assertive');
      return null;
    }
    var folders = ['/'].concat(
      FS.all().filter(function (n) { return n && n.type === 'dir'; }).map(function (n) { return n.path; }).sort()
    );
    var wrap = document.createElement('div');
    wrap.className = 'byog-a11y-transfer';
    var label = document.createElement('label');
    label.setAttribute('for', 'byog-a11y-transfer-dest');
    label.textContent = (mode === 'copy' ? 'Copy ' : 'Move ') + paths.length + (paths.length === 1 ? ' item' : ' items') + ' to folder:';
    var sel = document.createElement('select');
    sel.id = 'byog-a11y-transfer-dest';
    sel.className = 'byog-a11y-select';
    folders.forEach(function (dir) {
      var opt = document.createElement('option');
      opt.value = dir;
      opt.textContent = dir === '/' ? '/ (Home)' : dir;
      if (o.defaultDir && o.defaultDir === dir) opt.selected = true;
      sel.appendChild(opt);
    });
    var errEl = document.createElement('p');
    errEl.className = 'byog-a11y-error';
    errEl.setAttribute('role', 'alert');
    errEl.hidden = true;
    wrap.appendChild(label);
    wrap.appendChild(sel);
    wrap.appendChild(errEl);

    return openDialog({
      title: mode === 'copy' ? 'Copy to folder' : 'Move to folder',
      content: wrap,
      initialFocus: sel,
      actions: [
        { label: 'Cancel', primary: false },
        {
          label: mode === 'copy' ? 'Copy here' : 'Move here',
          primary: true,
          onClick: function (dlg) {
            var dest = sel.value || '/';
            var p = Ops.performTransfer(FS, paths, dest, { mode: mode });
            Promise.resolve(p).then(function (res) {
              var n = res && res.transferred ? res.transferred.length : paths.length;
              announce((mode === 'copy' ? 'Copied ' : 'Moved ') + n + (n === 1 ? ' item' : ' items') + ' to ' + dest, 'polite');
              dlg.close('ok');
            }).catch(function (err) {
              errEl.textContent = (err && err.message) || String(err);
              errEl.hidden = false;
              announce(errEl.textContent, 'assertive');
            });
            return false; // wait for promise
          }
        }
      ]
    });
  }

  function boot() {
    ensureLiveRegions();
    applyTokens();
    if (OS.prefs) {
      ['a11y.highContrast', 'a11y.uiScale', 'a11y.textScale', 'a11y.reducedMotion', 'a11y.animationIntensity', 'a11y.pointerMode', 'a11y.largeTargets'].forEach(function (k) {
        OS.prefs.watch(k, applyTokens);
      });
    }
    if (reducedMotionMQ) {
      if (reducedMotionMQ.addEventListener) reducedMotionMQ.addEventListener('change', applyTokens);
      else if (reducedMotionMQ.addListener) reducedMotionMQ.addListener(applyTokens);
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  OS.a11y = Object.freeze({
    announce: announce,
    trapFocus: trapFocus,
    openDialog: openDialog,
    enhanceMenu: enhanceMenu,
    rovingTabindex: rovingTabindex,
    applyTokens: applyTokens,
    openTransferDialog: openTransferDialog
  });
})();
