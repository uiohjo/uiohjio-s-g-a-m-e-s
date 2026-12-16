/* Windows 10-style look for the desktop (additive). Adds a taskbar search box, a date line under
   the clock, and a Start menu rail + tiles. It only adds elements and moves existing ones into
   wrappers, so every existing button keeps its own behaviour. No features are removed. */
(function () {
  'use strict';
  var SET_KEY = 'byog-os-settings';
  function settings() { try { return JSON.parse(localStorage.getItem(SET_KEY) || '{}') || {}; } catch (e) { return {}; } }

  // Default look: blue accent, unless the user picked a colour theme in Settings.
  function paintTheme() {
    var t = settings().theme;
    document.body.classList.toggle('byog-os-w10-blue', !t);
  }

  function start() {
    var dock = document.getElementById('byog-os-dock');
    var startEl = document.getElementById('byog-os-start');
    var startBtn = document.getElementById('byog-os-start-btn');
    if (!dock || !startEl || !startBtn || dock.getAttribute('data-w10')) return;
    dock.setAttribute('data-w10', '1');
    document.body.classList.add('byog-os-w10');
    paintTheme();

    // Taskbar search box: opens the Start menu with its search focused.
    var search = document.createElement('button');
    search.type = 'button';
    search.id = 'byog-os-w10-search';
    search.className = 'byog-os-w10-search';
    search.setAttribute('aria-label', 'Type here to search');
    var glass = startEl.querySelector('.byog-os-start-search .byog-os-svg');
    if (glass) search.appendChild(glass.cloneNode(true));
    var st = document.createElement('span');
    st.textContent = 'Type here to search';
    search.appendChild(st);
    startBtn.parentNode.insertBefore(search, startBtn.nextSibling);
    search.addEventListener('pointerdown', function (e) { e.stopPropagation(); });
    search.addEventListener('click', function () {
      if (startEl.hidden) startBtn.click();
      var inp = document.getElementById('byog-os-start-search');
      if (inp) setTimeout(function () { inp.focus({ preventScroll: true }); }, 0);
    });

    // Tray order: account, sound, clock, notifications at the far right edge.
    var bell = document.getElementById('byog-os-bell');
    if (bell) dock.appendChild(bell);

    // Date under the time.
    var clockBtn = document.getElementById('byog-os-clock-btn');
    var clock = clockBtn && clockBtn.querySelector('.byog-os-clock');
    if (clock) {
      var date = document.createElement('span');
      date.className = 'byog-os-w10-date';
      clockBtn.appendChild(date);
      var upd = function () { var d = new Date(); date.textContent = (d.getMonth() + 1) + '/' + d.getDate() + '/' + d.getFullYear(); };
      upd(); setInterval(upd, 30000);
    }

    // Focused app: lighter highlight on its taskbar icon.
    var apps = dock.querySelector('.byog-os-dock-apps');
    function paintFocus() {
      Array.prototype.forEach.call(dock.querySelectorAll('.byog-os-dock-app'), function (b) {
        var w = document.getElementById('byog-os-win-' + b.id.replace('byog-os-dock-', ''));
        b.classList.toggle('is-focused', !!(w && !w.hidden && w.classList.contains('is-focused') && b.classList.contains('is-running') && !b.classList.contains('is-min')));
      });
    }
    if (window.MutationObserver) {
      var mo = new MutationObserver(paintFocus);
      Array.prototype.forEach.call(document.querySelectorAll('.byog-os-win'), function (w) { mo.observe(w, { attributes: true, attributeFilter: ['class', 'hidden'] }); });
      if (apps) mo.observe(apps, { attributes: true, subtree: true, attributeFilter: ['class'] });
    }
    paintFocus();

    // Start menu: left rail (user, settings, power), middle app list, right tiles.
    var list = document.createElement('div');
    list.className = 'byog-os-w10-list';
    while (startEl.firstChild) list.appendChild(startEl.firstChild);
    var user = list.querySelector('.byog-os-start-user');

    var items = Array.prototype.slice.call(list.querySelectorAll('.byog-os-start-item'));
    function byText(re) { for (var i = 0; i < items.length; i++) if (re.test(items[i].textContent.trim())) return items[i]; return null; }
    var settingsItem = byText(/^Settings$/), powerItem = byText(/^Restart$/), accountItem = byText(/^Account$/);

    var rail = document.createElement('div');
    rail.className = 'byog-os-w10-rail';
    function railBtn(label, iconFrom, target, cls) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'byog-os-w10-railbtn' + (cls ? ' ' + cls : '');
      b.title = label;
      b.setAttribute('aria-label', label);
      var ic = iconFrom && iconFrom.querySelector('.byog-os-svg, .byog-os-avatar');
      if (ic) b.appendChild(ic.cloneNode(true));
      b.addEventListener('click', function () { if (target) target.click(); });
      return b;
    }
    var userBtn = railBtn('Account', null, accountItem, 'byog-os-w10-railuser');
    // The user avatar is painted each time the Start menu opens, so mirror it then.
    function mirrorUser() {
      var av = user && user.querySelector('.byog-os-avatar');
      if (!av) return;
      var cur = userBtn.firstChild;
      if (cur && cur.getAttribute('data-sig') === av.innerHTML + av.textContent) return;
      var c = av.cloneNode(true);
      c.setAttribute('data-sig', av.innerHTML + av.textContent);
      userBtn.textContent = '';
      userBtn.appendChild(c);
    }
    mirrorUser();
    if (user && window.MutationObserver) new MutationObserver(mirrorUser).observe(user, { childList: true, subtree: true });
    startBtn.addEventListener('click', function () { setTimeout(mirrorUser, 0); });
    // Close button at the top of the rail, so the menu can always be dismissed (also on phones,
    // where the menu fills the screen).
    var closeBtn = document.createElement('button');
    closeBtn.type = 'button'; closeBtn.className = 'byog-os-w10-railbtn byog-os-w10-close';
    closeBtn.title = 'Close Start'; closeBtn.setAttribute('aria-label', 'Close Start');
    closeBtn.innerHTML = '<svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/></svg>';
    closeBtn.addEventListener('click', function () { if (!startEl.hidden) startBtn.click(); });
    rail.appendChild(closeBtn);
    rail.appendChild(userBtn);
    var spacer = document.createElement('div'); spacer.className = 'byog-os-w10-railspace'; rail.appendChild(spacer);
    if (settingsItem) rail.appendChild(railBtn('Settings', settingsItem, settingsItem));
    if (powerItem) rail.appendChild(railBtn('Restart', powerItem, powerItem));

    var tiles = document.createElement('div');
    tiles.className = 'byog-os-w10-tiles';
    var th = document.createElement('p');
    th.className = 'byog-os-w10-tiles-head';
    th.textContent = 'Programs';
    tiles.appendChild(th);
    var grid = document.createElement('div');
    grid.className = 'byog-os-w10-tiles-grid';
    tiles.appendChild(grid);
    var tileOf = [];
    items.forEach(function (it, i) {
      if (/^(Task view|Account|Back to sign-in screen|Classic site \(no desktop\)|Sound effects|Restart)/.test(it.textContent.trim())) return;
      var t = document.createElement('button');
      t.type = 'button';
      t.className = 'byog-os-w10-tile byog-os-w10-tile--' + (i % 4);
      t.tabIndex = -1;
      var ic = it.querySelector('.byog-os-svg');
      if (ic) t.appendChild(ic.cloneNode(true));
      var lab = document.createElement('span');
      lab.textContent = it.textContent.trim();
      t.appendChild(lab);
      t.addEventListener('click', function () { it.click(); });
      grid.appendChild(t);
      tileOf.push([t, it]);
    });
    function paintTiles() {
      var any = false;
      tileOf.forEach(function (p) { p[0].hidden = p[1].hidden; if (!p[1].hidden) any = true; });
      th.hidden = !any;
    }
    var inp = document.getElementById('byog-os-start-search');
    if (inp) inp.addEventListener('input', function () { setTimeout(paintTiles, 0); });
    if (window.MutationObserver) new MutationObserver(paintTiles).observe(list, { attributes: true, subtree: true, attributeFilter: ['hidden'] });

    startEl.appendChild(rail);
    startEl.appendChild(list);
    startEl.appendChild(tiles);
    startEl.classList.add('byog-os-w10-start');

    // Keep the default-blue class in step with Settings / synced settings changes.
    document.addEventListener('click', function () { setTimeout(paintTheme, 0); }, true);
    window.addEventListener('storage', paintTheme);
    setInterval(paintTheme, 3000);
  }

  function wait() {
    if (document.getElementById('byog-os-start')) start();
    else setTimeout(wait, 300);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', wait); else wait();
})();
