(function () {
  'use strict';
  var defs = window.__byogOSAppDefs = window.__byogOSAppDefs || [];
  if (defs.some(function (item) { return item.id === 'windows-cloud'; })) return;
  defs.push({
    id: 'windows-cloud', title: 'Windows Cloud', w: 820, h: 560,
    icon: '<rect x="2" y="3" width="9" height="8"/><rect x="13" y="3" width="9" height="8"/><rect x="2" y="13" width="9" height="8"/><rect x="13" y="13" width="9" height="8"/>',
    build: function (app) {
      var root = document.createElement('section'); root.className = 'byog-wc';
      var status = document.createElement('div'); status.className = 'byog-wc-status'; status.setAttribute('role', 'status');
      var title = document.createElement('strong'); title.textContent = 'Disconnected';
      var hint = document.createElement('span'); hint.textContent = 'Mock session · no Windows host is connected';
      status.append(title, hint);
      var actions = document.createElement('div'); actions.className = 'byog-wc-actions';
      var button = document.createElement('button'); button.type = 'button'; button.textContent = 'Connect to demo';
      var connected = false;
      button.addEventListener('click', function () {
        if (document.documentElement.classList.contains('byog-offline-build') || !navigator.onLine) {
          title.textContent = 'Offline'; hint.textContent = 'An internet connection is required for Windows Cloud.'; root.dataset.state = 'offline'; return;
        }
        if (connected) { connected = false; title.textContent = 'Disconnected'; hint.textContent = 'Mock session · no Windows host is connected'; root.dataset.state = 'disconnected'; button.textContent = 'Connect to demo'; return; }
        title.textContent = 'Connecting'; hint.textContent = 'Starting a local interface demonstration…'; root.dataset.state = 'connecting'; button.disabled = true;
        setTimeout(function () { connected = true; title.textContent = 'Connected · mock'; hint.textContent = 'Demo viewport only. No remote input or host connection is active.'; root.dataset.state = 'connected'; button.disabled = false; button.textContent = 'Disconnect demo'; }, 500);
      });
      actions.appendChild(button);
      var viewport = document.createElement('div'); viewport.className = 'byog-wc-viewport'; viewport.tabIndex = 0; viewport.setAttribute('role', 'application'); viewport.setAttribute('aria-label', 'Mock remote desktop viewport');
      viewport.innerHTML = '<div class="byog-wc-screen"><span>Windows Cloud</span><small>Mock desktop · input is not sent anywhere</small></div>';
      viewport.addEventListener('focus', function () { viewport.classList.add('is-focused'); }); viewport.addEventListener('blur', function () { viewport.classList.remove('is-focused'); });
      viewport.addEventListener('keydown', function (event) { if (event.key === 'Tab' || event.key === 'Escape') event.stopPropagation(); });
      root.append(status, actions, viewport);
      if (document.documentElement.classList.contains('byog-offline-build') || !navigator.onLine) { root.dataset.state = 'offline'; title.textContent = 'Offline'; hint.textContent = 'An internet connection is required for Windows Cloud.'; button.disabled = true; }
      else root.dataset.state = 'disconnected';
      app.body.appendChild(root);
    }
  });
})();