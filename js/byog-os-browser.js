/* Uiohjo OS Browser: a small, sandboxed iframe viewer (not a browser engine). */
(function () {
  'use strict';
  var defs = window.__byogOSAppDefs = window.__byogOSAppDefs || [];
  function registerApp(d) { var OS = window.BYOG_OS_KERNEL; if (OS && OS.registry) OS.registry.register(d); else defs.push(d); }
  var STORAGE_KEY = 'byog-os-browser-bookmarks-v1';
  var HISTORY_KEY = 'byog-os-browser-history-v1';
  var icon = window.BYOG_OS_KERNEL.icons.browser;
  var examples = [
    { label: 'Example Domain', url: 'https://example.com' },
    { label: 'Wikipedia', url: 'https://www.wikipedia.org' },
    { label: 'MDN Web Docs', url: 'https://developer.mozilla.org' }
  ];

  function readBookmarks() {
    try {
      var value = JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      return Array.isArray(value) ? value.filter(function (x) { return x && typeof x.url === 'string' && typeof x.label === 'string'; }).slice(0, 30) : [];
    } catch (e) { return []; }
  }
  function saveBookmarks(items) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(items)); return true; }
    catch (e) { return false; }
  }
  function readHistory() {
    try { var v = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]'); return Array.isArray(v) ? v.filter(function (x) { return x && typeof x.url === 'string' && typeof x.time === 'number'; }).slice(0, 50) : []; } catch (e) { return []; }
  }
  function saveHistory(items) { try { localStorage.setItem(HISTORY_KEY, JSON.stringify(items)); return true; } catch (e) { return false; } }
  function parseAddress(value) {
    var input = String(value || '').trim();
    if (!input) throw new Error('Enter a web address to continue.');
    if (/^[a-z][a-z\d+.-]*:\/\//i.test(input)) {
      if (!/^https?:\/\//i.test(input)) throw new Error('Only HTTP and HTTPS web addresses are supported.');
    } else {
      var scheme = input.match(/^([a-z][a-z\d+.-]*):/i);
      var hostPort = /^[^\s/:?#]+:\d+(?:[/?#]|$)/.test(input);
      if (scheme && !hostPort) throw new Error('Only HTTP and HTTPS web addresses are supported.');
      if (/^(?:\/|\\)/.test(input)) throw new Error('Enter a domain such as example.com.');
      input = 'https://' + input;
    }
    var url;
    try { url = new URL(input); } catch (e) { throw new Error('That does not look like a valid web address.'); }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || !url.hostname) throw new Error('Only HTTP and HTTPS web addresses are supported.');
    if (url.username || url.password) throw new Error('Web addresses containing a username or password are not allowed.');
    return url.href;
  }

  registerApp({
    id: 'browser', title: 'Browser', icon: icon, w: 900, h: 620, minW: 380,
    settings: [{ button: 'Clear Browser history', keywords: 'web pages visited', run: function () { try { localStorage.removeItem(HISTORY_KEY); } catch (e) {} window.BYOG_OS_KERNEL.events.emit('browser:clearHistory'); } }],
    keywords: 'web browser internet address website',
    build: function (app, api) {
      var root = document.createElement('div'); root.className = 'byog-os-app byog-os-browser';
      var toolbar = document.createElement('div'); toolbar.className = 'byog-os-browser-toolbar';
      var nav = document.createElement('div'); nav.className = 'byog-os-browser-nav'; nav.setAttribute('role', 'group'); nav.setAttribute('aria-label', 'Page navigation');
      function button(text, title, cls) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'byog-os-tool byog-os-browser-btn' + (cls ? ' ' + cls : ''); b.textContent = text; b.title = title; b.setAttribute('aria-label', title); return b;
      }
      var back = button('‹', 'Back to the previous address submitted in Browser'); var forward = button('›', 'Forward to the next address submitted in Browser');
      var home = button('⌂', 'Home'); var reload = button('↻', 'Reload');
      nav.appendChild(back); nav.appendChild(forward); nav.appendChild(home); nav.appendChild(reload);
      var form = document.createElement('form'); form.className = 'byog-os-browser-form'; form.noValidate = true;
      var address = document.createElement('input'); address.className = 'byog-os-input byog-os-browser-address'; address.type = 'text'; address.inputMode = 'url'; address.autocomplete = 'url'; address.spellcheck = false; address.placeholder = 'Enter a web address'; address.setAttribute('aria-label', 'Web address');
      var go = button('Go', 'Go to address', 'byog-os-browser-go'); form.appendChild(address); form.appendChild(go);
      var external = button('Open externally', 'Open this address in your system browser', 'byog-os-browser-external');
      var bookmark = button('☆', 'Bookmark this address', 'byog-os-browser-bookmark');
      toolbar.appendChild(nav); toolbar.appendChild(form); toolbar.appendChild(bookmark); toolbar.appendChild(external);
      var status = document.createElement('div'); status.className = 'byog-os-browser-status'; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite');
      var stage = document.createElement('div'); stage.className = 'byog-os-browser-stage';
      var homePage = document.createElement('section'); homePage.className = 'byog-os-browser-home';
      var homeCard = document.createElement('div'); homeCard.className = 'byog-os-browser-homecard';
      var mark = document.createElement('div'); mark.className = 'byog-os-browser-mark'; mark.setAttribute('aria-hidden', 'true'); mark.textContent = '↗';
      var heading = document.createElement('h2'); heading.textContent = 'Where to?';
      var intro = document.createElement('p'); intro.className = 'byog-os-browser-intro'; intro.textContent = 'Enter a web address above. Some websites do not allow themselves to be shown inside another site. Back and Forward track addresses submitted here, not links followed inside a website.';
      var homeForm = document.createElement('form'); homeForm.className = 'byog-os-browser-homeform'; homeForm.noValidate = true;
      var homeAddress = document.createElement('input'); homeAddress.className = 'byog-os-input'; homeAddress.type = 'text'; homeAddress.inputMode = 'url'; homeAddress.autocomplete = 'url'; homeAddress.placeholder = 'example.com'; homeAddress.setAttribute('aria-label', 'Web address');
      var homeGo = button('Visit', 'Visit this address'); homeForm.appendChild(homeAddress); homeForm.appendChild(homeGo);
      var message = document.createElement('p'); message.className = 'byog-os-browser-message'; message.hidden = true;
      var examplesTitle = document.createElement('h3'); examplesTitle.textContent = 'Try a destination';
      var exampleList = document.createElement('div'); exampleList.className = 'byog-os-browser-links';
      var bookmarksTitle = document.createElement('h3'); bookmarksTitle.textContent = 'Bookmarks';
      var bookmarksList = document.createElement('div'); bookmarksList.className = 'byog-os-browser-links';
      var historyTitle = document.createElement('h3'); historyTitle.textContent = 'Recently visited';
      var historyList = document.createElement('div'); historyList.className = 'byog-os-browser-history';
      var clearHistory = button('Clear history', 'Clear local browsing history');
      var clearWrap = document.createElement('div'); clearWrap.className = 'byog-os-browser-clearwrap';
      var clearBookmarks = button('Clear bookmarks', 'Remove all locally saved bookmarks'); clearWrap.appendChild(clearBookmarks);
      var note = document.createElement('p'); note.className = 'byog-os-browser-note'; note.textContent = 'This is an iframe web viewer, not a full browser. Uiohjo does not pass your sign-in token or local bookmarks to embedded pages.';
      homeCard.appendChild(mark); homeCard.appendChild(heading); homeCard.appendChild(intro); homeCard.appendChild(homeForm); homeCard.appendChild(message); homeCard.appendChild(examplesTitle); homeCard.appendChild(exampleList); homeCard.appendChild(bookmarksTitle); homeCard.appendChild(bookmarksList); homeCard.appendChild(clearWrap); homeCard.appendChild(historyTitle); homeCard.appendChild(historyList); homeCard.appendChild(clearHistory); homeCard.appendChild(note); homePage.appendChild(homeCard);
      var frame = document.createElement('iframe'); frame.className = 'byog-os-browser-frame'; frame.title = 'Web page'; frame.setAttribute('sandbox', 'allow-scripts allow-forms'); frame.setAttribute('referrerpolicy', 'no-referrer'); frame.setAttribute('loading', 'eager'); frame.hidden = true;
      stage.appendChild(homePage); stage.appendChild(frame);
      root.appendChild(toolbar); root.appendChild(status); root.appendChild(stage); app.body.appendChild(root);

      var bookmarks = readBookmarks(), historyItems = readHistory(), current = '', entries = [null], cursor = 0, loadTimer = null, offline = !navigator.onLine;
      function say(text, kind) { status.textContent = text; status.setAttribute('data-kind', kind || 'info'); }
      function syncControls() { back.disabled = cursor <= 0; forward.disabled = cursor >= entries.length - 1; reload.disabled = !current; bookmark.disabled = !current; external.disabled = !current && !address.value.trim(); }
      function updateHomeMessage(text, isError) { message.textContent = text || ''; message.hidden = !text; message.setAttribute('data-error', isError ? 'true' : 'false'); }
      function showHome(push) {
        if (push && entries[cursor] !== null) { entries = entries.slice(0, cursor + 1); entries.push(null); cursor++; }
        current = ''; address.value = ''; frame.hidden = true; homePage.hidden = false; frame.removeAttribute('src');
        updateHomeMessage(offline ? 'You appear to be offline. The Browser home screen is available; external websites need an internet connection.' : '', false);
        say(offline ? 'Offline — external websites need an internet connection.' : 'Ready'); syncControls(); renderBookmarks();
      }
      function setBusy() {
        say(offline ? 'Offline — the website cannot be reached without an internet connection.' : 'Opening address… The page’s actual loading status is not available to Uiohjo.', offline ? 'warning' : 'loading');
        window.clearTimeout(loadTimer);
        loadTimer = window.setTimeout(function () {
          if (current) say('Still waiting. The page may be loading or may prohibit embedding; its status cannot be confirmed here.', 'warning');
        }, 12000);
      }
      function navigate(value, addEntry, recordHistory) {
        var target;
        try { target = parseAddress(value); }
        catch (e) { updateHomeMessage(e.message, true); say(e.message, 'error'); address.focus(); syncControls(); return false; }
        updateHomeMessage('', false);
        if (addEntry) { entries = entries.slice(0, cursor + 1); entries.push(target); cursor++; }
        current = target; address.value = target; homeAddress.value = target; homePage.hidden = true; frame.hidden = false;
        if (recordHistory) { historyItems = historyItems.filter(function (x) { return x.url !== target; }); historyItems.unshift({ url: target, time: Date.now() }); historyItems = historyItems.slice(0, 50); saveHistory(historyItems); renderHistory(); }
        frame.src = target; setBusy(); syncControls(); return true;
      }
      function visitInput(input) { var v = input.value; address.value = v; if (navigate(v, true, true)) { input.value = ''; } }
      function goHome() { window.clearTimeout(loadTimer); showHome(true); }
      function openExternal() {
        var target;
        try { target = current || parseAddress(address.value); }
        catch (e) { updateHomeMessage(e.message, true); say(e.message, 'error'); return; }
        try { window.open(target, '_blank', 'noopener,noreferrer'); }
        catch (e) { say('Could not request the system browser. Check popup settings and try again.', 'warning'); return; }
        say('Requested in your system browser. If no new tab appears, popup settings may have blocked it.', 'info');
      }
      function renderBookmarks() {
        bookmarksList.textContent = '';
        bookmarksTitle.hidden = !bookmarks.length; clearWrap.hidden = !bookmarks.length;
        if (!bookmarks.length) { var empty = document.createElement('p'); empty.className = 'byog-os-browser-empty'; empty.textContent = 'Bookmarks you add will be saved on this device only.'; bookmarksList.appendChild(empty); return; }
        bookmarks.forEach(function (item, index) {
          var row = document.createElement('div'); row.className = 'byog-os-browser-bookmark-row';
          var link = document.createElement('button'); link.type = 'button'; link.className = 'byog-os-browser-link'; link.textContent = item.label; link.title = item.url; link.addEventListener('click', function () { navigate(item.url, true); });
          var edit = button('Edit', 'Edit bookmark name', 'byog-os-browser-edit'); edit.addEventListener('click', function () { var name = window.prompt('Bookmark name', item.label); if (name == null) return; name = name.trim().slice(0, 80); if (!name) { say('Name cannot be empty.', 'error'); return; } item.label = name; saveBookmarks(bookmarks); renderBookmarks(); });
          var remove = document.createElement('button'); remove.type = 'button'; remove.className = 'byog-os-browser-remove'; remove.textContent = '×'; remove.title = 'Remove ' + item.label; remove.setAttribute('aria-label', 'Remove bookmark ' + item.label); remove.addEventListener('click', function () { bookmarks.splice(index, 1); saveBookmarks(bookmarks); renderBookmarks(); });
          row.appendChild(link); row.appendChild(edit); row.appendChild(remove); bookmarksList.appendChild(row);
        });
      }
      function renderHistory() {
        historyList.textContent = ''; historyTitle.hidden = !historyItems.length;
        if (!historyItems.length) { var empty = document.createElement('p'); empty.className = 'byog-os-browser-empty'; empty.textContent = 'Submitted addresses appear here. Only Browser submissions are recorded.'; historyList.appendChild(empty); return; }
        historyItems.slice(0, 12).forEach(function (item, index) {
          var row = document.createElement('div'); row.className = 'byog-os-browser-history-row';
          var open = button(item.url, 'Open ' + item.url, 'byog-os-browser-history-open'); open.addEventListener('click', function () { navigate(item.url, true); });
          var time = document.createElement('time'); time.textContent = new Date(item.time).toLocaleString(window.BYOG_OS_KERNEL.time.locale());
          var remove = button('×', 'Remove from history', 'byog-os-browser-remove'); remove.addEventListener('click', function () { historyItems.splice(index, 1); saveHistory(historyItems); renderHistory(); });
          row.appendChild(open); row.appendChild(time); row.appendChild(remove); historyList.appendChild(row);
        });
        var clear = button('Clear history', 'Clear all local browsing history'); clear.addEventListener('click', function () { historyItems = []; saveHistory(historyItems); renderHistory(); }); historyList.appendChild(clear);
      }
      window.BYOG_OS_KERNEL.events.on('browser:clearHistory', function () { historyItems = []; renderHistory(); });
      function addBookmark() {
        if (!current) return;
        var existing = bookmarks.filter(function (b) { return b.url === current; })[0];
        if (existing) { var name = window.prompt('Bookmark name', existing.label); if (name == null) return; name = name.trim().slice(0, 80); if (!name) { say('Name cannot be empty.', 'error'); return; } existing.label = name; saveBookmarks(bookmarks); renderBookmarks(); return; }
        var label = new URL(current).hostname;
        bookmarks.unshift({ label: label, url: current }); bookmarks = bookmarks.slice(0, 30);
        if (saveBookmarks(bookmarks)) say('Bookmark saved on this device only.');
        else say('Storage is unavailable; this bookmark will last only until the page closes.', 'warning');
        renderBookmarks();
      }
      examples.forEach(function (item) {
        var b = document.createElement('button'); b.type = 'button'; b.className = 'byog-os-browser-link'; b.textContent = item.label; b.title = item.url; b.addEventListener('click', function () { navigate(item.url, true); }); exampleList.appendChild(b);
      });
      form.addEventListener('submit', function (e) { e.preventDefault(); visitInput(address); });
      homeForm.addEventListener('submit', function (e) { e.preventDefault(); visitInput(homeAddress); });
      back.addEventListener('click', function () { if (cursor > 0) { cursor--; var entry = entries[cursor]; if (entry) navigate(entry, false); else showHome(false); } });
      forward.addEventListener('click', function () { if (cursor < entries.length - 1) { cursor++; var entry = entries[cursor]; if (entry) navigate(entry, false); else showHome(false); } });
      home.addEventListener('click', goHome);
      reload.addEventListener('click', function () { if (!current) return; setBusy(); try { frame.contentWindow.location.reload(); } catch (e) { frame.src = current; } });
      external.addEventListener('click', openExternal);
      bookmark.addEventListener('click', addBookmark);
      clearBookmarks.addEventListener('click', function () { bookmarks = []; saveBookmarks(bookmarks); renderBookmarks(); say('Bookmarks cleared from this device.'); });
      clearHistory.addEventListener('click', function () { historyItems = []; saveHistory(historyItems); renderHistory(); say('Local history cleared.'); });
      frame.addEventListener('load', function () {
        if (!current) return;
        window.clearTimeout(loadTimer);
        say('The frame responded. The page may still block embedding; if it is blank, try Open externally.', 'warning');
      });
      window.addEventListener('online', function () { offline = false; if (current) say('Connection restored. Reload the page if needed.', 'info'); else updateHomeMessage('', false); });
      window.addEventListener('offline', function () { offline = true; if (current) say('You are offline. External websites need an internet connection.', 'warning'); else updateHomeMessage('You appear to be offline. The Browser home screen is available; external websites need an internet connection.', false); });
      root.addEventListener('keydown', function (e) {
        if (e.defaultPrevented || e.target === frame || frame.contains(e.target)) return;
        if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'l') { e.preventDefault(); address.focus(); address.select(); }
        else if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'r' && current) { e.preventDefault(); reload.click(); }
        else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowLeft' && cursor > 0) { e.preventDefault(); back.click(); }
        else if (e.altKey && !e.ctrlKey && !e.metaKey && e.key === 'ArrowRight' && cursor < entries.length - 1) { e.preventDefault(); forward.click(); }
        else if (e.key === 'Escape' && current) { window.clearTimeout(loadTimer); say('Stopped waiting; embedded page status is unavailable.', 'info'); }
      });
      address.addEventListener('input', syncControls);
      app.onClose = function () { window.clearTimeout(loadTimer); frame.removeAttribute('src'); frame.hidden = true; current = ''; entries = [null]; cursor = 0; showHome(false); };
      renderBookmarks(); renderHistory(); showHome(false); syncControls();
    }
  });
})();

