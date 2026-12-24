/*
 * Uiohjo OS — Settings (Milestone 8: H1, H2, H8).
 *
 * window.BYOG_OS_KERNEL.settings (OS.settings):
 *   build(app, api)  draws a Settings window      index()  every setting, for Settings search and global search
 *   hasPage(id)      whether a program has its own page
 *
 * Everything shown comes from PAGES below, or from the `settings` list of a program (OS.registry.register).
 * One item: { key, label, options | min/max/step/unit, id, name, keywords, note, get, set, when }
 *        or { button, run } / { link, to } / { note } / { build: fn(box, ctx), finds: [[label, selector, keywords]] }.
 * `module` sections are drawn by their own service and listed here so that search finds them.
 * Open one place with OS.registry.open('settings', x): a section title, 'page:<id>', 'app:<program>' or 'set:<item>'.
 * Plain JS, no build step.
 */
(function () {
  'use strict';
  var OS = window.BYOG_OS_KERNEL = window.BYOG_OS_KERNEL || {};
  if (OS.settings || !OS.prefs) return;
  var P = OS.prefs, A = null, K = null; // A: the desktop's api, K: OS.appKit
  var FIXED = { portal: 1, music: 1, settings: 1 }; // the first two follow the site and have no window of their own
  function h(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function btn(text, cls, fn) { var b = h('button', cls || 'byog-os-btn byog-os-btn--ghost', text); b.type = 'button'; b.addEventListener('click', fn); return b; }
  function say(title, body) { A.notify(title, body, A.ICON.settings); }
  function fs() { return window.__byogOSFS; }

  // ===================== What Settings holds =====================
  var LOCALES = ['en-US', 'en-GB', 'en-AU', 'en-CA', 'en-IN', 'ar', 'cs-CZ', 'da-DK', 'de-DE', 'el-GR', 'es-ES', 'es-MX', 'fi-FI', 'fr-FR', 'fr-CA', 'he-IL', 'hi-IN', 'hu-HU', 'id-ID', 'it-IT', 'ja-JP', 'ko-KR', 'nb-NO', 'nl-NL', 'pl-PL', 'pt-BR', 'pt-PT', 'ro-RO', 'ru-RU', 'sv-SE', 'th-TH', 'tr-TR', 'uk-UA', 'vi-VN', 'zh-CN', 'zh-TW'];
  function regions() {
    var names, day = new Date(2026, 11, 31);
    try { names = new Intl.DisplayNames(['en'], { type: 'language' }); } catch (e) {}
    return [['', 'Same as this browser']].concat(LOCALES.map(function (l) { return [l, (names ? names.of(l) : l) + ' (' + day.toLocaleDateString(l) + ')']; }));
  }
  function zones() {
    var all = [];
    try { all = Intl.supportedValuesOf('timeZone'); } catch (e) {}
    var now = P.get('clock.second');
    if (now && all.indexOf(now) === -1) all.unshift(now);
    return [['', 'None']].concat(all.map(function (z) { return [z, z.replace(/_/g, ' ').replace(/\//g, ' / ')]; }));
  }
  function online() {
    var c = navigator.connection, t = navigator.onLine ? 'This device is online.' : 'This device is offline. Files, programs and games you already have keep working.';
    return navigator.onLine && c && c.saveData ? t + ' Data saver is on.' : t;
  }
  function syncText() { return (window.__byogOSSync && window.__byogOSSync.status()) || 'Not signed in. Your settings and files stay in this browser.'; }
  var SIZES = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large']];

  var PAGES = [
    { id: 'system', t: 'System', d: 'Display, sound, notifications, power', secs: [
      { t: 'Display', items: [
        { key: 'display.brightness', id: 'brightness', label: 'Brightness of the desktop (this device)', min: 40, max: 100, step: 1, unit: '%', keywords: 'screen dim dark' },
        { id: 'night', label: 'Night light (warmer colors)', keywords: 'blue light eyes warm', get: function () { return OS.quick.night(); }, set: function (v) { OS.quick.setNight(v); } },
        { link: 'Change the size of text and everything else', to: 'set:uiscale', keywords: 'zoom scaling' }
      ] },
      { t: 'Sound', items: [{ build: soundPart, finds: [['Volume', '#byog-os-set-volume', 'audio mute loud quiet'], ['Sound effects for windows and menus', '#byog-os-set-sfx', 'audio mute'], ['Sound set', '#byog-os-set-soundpack-classic', 'audio pack classic glass tap'], ['Choose your own sounds', '.byog-os-soundlist', 'custom audio file']] }] },
      { t: 'Notifications', items: [
        { key: 'dnd', label: 'Do not disturb (keep them in the notification center, no pop-ups)', keywords: 'silent quiet alerts' },
        { button: 'Send a test notification', run: function () { say('Test notification', 'Notifications show here and in the bell menu.'); } },
        { build: function (box, ctx) { box.className = 'byog-os-nrules'; ctx.rules = box; }, finds: [['Notifications for each program', '', 'allow quiet block priority alerts']] }
      ] },
      { t: 'Focus modes', keywords: 'quiet hours schedule gaming do not disturb allow', items: [{ build: function (box, ctx) { OS.notify.settingsUI(ctx.rules, box); } }] },
      { t: 'Desktop', items: [
        { button: 'Arrange desktop icons', keywords: 'sort align', run: function () { A.resetIcons(); OS.desktop.arrangeIcons('name'); } },
        { key: 'desktop.iconSize', name: 'deskIconSize', label: 'Desktop icon size', options: SIZES, set: function (v) { OS.desktop.setIconSize(v); } },
        { key: 'desktop.showIcons', id: 'showicons', label: 'Show desktop icons', keywords: 'hide', set: function (v) { OS.desktop.setShowIcons(v); } },
        { key: 'desktop.wallpaperMode', name: 'wallMode', label: 'Wallpaper mode', keywords: 'background', options: [['preset', 'Preset'], ['solid', 'Solid Color'], ['gradient', 'Gradient'], ['slideshow', 'Slideshow']], set: function (v) { OS.desktop.setWallpaper({ mode: v }); } },
        { button: 'Add a clock widget', run: function () { OS.desktop.addWidget('clock'); } },
        { button: 'Add a weather widget', keywords: 'forecast', run: function () { OS.desktop.addWidget('weather'); } },
        { button: 'Add a calendar widget', run: function () { OS.desktop.addWidget('calendar'); } },
        { button: 'Add a headlines widget', keywords: 'news', run: function () { OS.desktop.addWidget('headlines'); } },
        { button: 'Add the picture of the day', keywords: 'widget photo wikimedia', run: function () { OS.desktop.addWidget('picture'); } },
        { button: 'Add a countdown', keywords: 'widget days until', run: function () { OS.desktop.addWidget('countdown'); } },
        { button: 'Add a now playing widget', keywords: 'music media', run: function () { OS.desktop.addWidget('playing'); } },
        { button: 'Add a sticky note', keywords: 'widget', run: function () { OS.desktop.addWidget('sticky'); } },
        { build: layoutsPart, finds: [['Desktop layouts', '#byog-os-set-savelayout', 'save load profile widgets icons']] }
      ] },
      { t: 'Power and sleep', items: [
        { key: 'power.sleep', id: 'sleep', select: true, label: 'Show the lock screen after a quiet time (this device)', keywords: 'idle timeout screen saver lock', options: [['0', 'Never'], ['1', '1 minute'], ['5', '5 minutes'], ['10', '10 minutes'], ['15', '15 minutes'], ['30', '30 minutes'], ['60', '1 hour'], ['240', '4 hours']],
          get: function () { return String(P.get('power.sleep')); }, set: function (v) { P.set('power.sleep', +v); } },
        { note: 'It never starts during a game, a video, music or a recording. Any key or click brings the desktop back, unless you set a passcode.' },
        { link: 'Set a passcode', to: 'Passcode' },
        { key: 'power.awake', id: 'awake', label: 'Keep the screen on while the desktop is open (this device)', keywords: 'wake lock dim', when: function () { return OS.power.canStayAwake(); } },
        { button: 'Sleep now', keywords: 'lock screen', run: function () { OS.power.sleep(); } }
      ] },
      { t: 'Search', items: [
        { key: 'search.webEngine', name: 'searchEngine', label: 'Web search engine', options: [['duckduckgo', 'DuckDuckGo'], ['google', 'Google'], ['bing', 'Bing']] },
        { key: 'search.online', id: 'answers', label: 'Answer questions from the internet (this device)', keywords: 'weather currency definition wikipedia online smart', options: [['ask', 'Ask me first'], ['on', 'On'], ['off', 'Off']] },
        { note: 'Only questions such as \u201cweather in Paris\u201d, \u201c20 usd in eur\u201d, \u201cdefine tide\u201d or \u201cwho is Ada Lovelace\u201d are sent, to Open-Meteo, Frankfurter, Wiktionary or Wikipedia. Sums, units, dates and times in other cities are worked out here.' },
        { link: 'Clear search history', to: 'find:Clear search history' }
      ] }
    ] },
    { id: 'personalization', t: 'Personalization', d: 'Theme, background, icons, taskbar', secs: [
      { t: 'Appearance', items: [
        { name: 'mode', label: 'Theme (also changes the Game Portal page)', keywords: 'dark light mode automatic', options: [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Automatic (follows this device)'], ['sun', 'Dark after sunset (needs a place in Weather)']], get: function () { return OS.themes.mode(); }, set: function (v) { OS.themes.setMode(v); } },
        { build: function (box, ctx) { OS.themes.settingsUI(box, ctx.syncers); }, finds: [['Accent color', '.byog-os-swatch', 'theme colour'], ['Custom color', '#byog-os-set-accent', 'accent colour'], ['Title bar of the active window', '#byog-os-set-titlebar', 'color colour'], ['Transparency and blur', '#byog-os-set-glass', 'glass see-through']] },
        { key: 'a11y.animationIntensity', name: 'fxmotion', label: 'Animations', keywords: 'motion intensity effects speed', options: [['none', 'Off'], ['subtle', 'Quick'], ['full', 'Full']] },
        { name: 'wall', label: 'Wallpaper', keywords: 'background picture desktop photo', options: function () { return A.walls.map(function (w) { return [w.id, w.label]; }).concat([['photo', 'Photo']]); }, get: function () { return A.get('wall', 'glow'); }, set: setWall },
        { build: uploadPart, finds: [['Upload a wallpaper picture', '#byog-os-set-wallupload', 'background own photo']] }
      ] },
      { t: 'Icons, pointer and font', module: 'studio', finds: [['Icons', '#byog-os-set-iconpack-', 'icon pack set'], ['Mouse pointer color', '#byog-os-set-pointer-', 'cursor'], ['Font', '#byog-os-set-font-', 'typeface text']] },
      { t: 'Lock screen', module: 'studio', finds: [['Lock screen picture', '#byog-os-set-lock', 'wallpaper background sign in']] },
      { t: 'Startup', module: 'studio', finds: [['Startup screen', '#byog-os-set-boot-', 'boot log menu splash'], ['Skip the startup screen', '#byog-os-set-bootquick', 'fast boot']] },
      { t: 'Themes and profiles', module: 'looks', keywords: 'theme pack share switch', finds: [['Save current look', '#byog-os-looks-save', 'profile'], ['Import theme', '#byog-os-looks-import', 'pack']] },
      { t: 'App appearance', module: 'looks', keywords: 'program window own accent color', finds: [['Theme of one program', '#byog-os-app-mode', 'dark light']] },
      { t: 'Dock & Launcher', keywords: 'taskbar', items: [
        { key: 'dock.style', name: 'dockStyle', label: 'Dock style (this device)', keywords: 'taskbar', options: [['taskbar', 'Taskbar'], ['floating', 'Floating Dock'], ['compact', 'Compact bar']], set: function (v) { OS.launcher.setDockStyle(v); } },
        { key: 'dock.position', name: 'dockPos', label: 'Dock position', keywords: 'taskbar side', options: [['bottom', 'Bottom'], ['left', 'Left'], ['right', 'Right'], ['top', 'Top']], set: function (v) { OS.launcher.setDockPosition(v); } },
        { key: 'dock.size', name: 'dockSize', label: 'Dock size', keywords: 'taskbar', options: SIZES, set: function (v) { OS.launcher.setDockSize(v); } },
        { key: 'dock.density', name: 'dockDensity', label: 'Space between Dock icons', keywords: 'taskbar', options: [['tight', 'Tight'], ['normal', 'Normal'], ['roomy', 'Roomy']] },
        { build: function (box, ctx) { OS.studio.dockUI(box, ctx.syncers); }, finds: [['See-through Dock', '#byog-os-set-dockglass', 'taskbar transparency']] },
        { key: 'dock.autoHide', id: 'dockhide', label: 'Auto-hide Dock', keywords: 'taskbar', set: function (v) { OS.launcher.setDockAutoHide(v); } },
        { key: 'dock.magnify', id: 'dockmag', label: 'Dock icon magnification', keywords: 'taskbar zoom', set: function (v) { OS.launcher.setDockMagnify(v); } }
      ] }
    ] },
    { id: 'apps', t: 'Apps', d: 'Program settings, defaults, startup', secs: [
      { t: 'Program settings', items: [{ build: appsPart }, { button: 'Open Storefront', id: 'openlibrary', keywords: 'favorites repair reset history versions compatibility', run: function () { A.open('library'); } }] },
      { t: 'Default programs', keywords: 'open with file type extension mime', items: [
        { note: 'Which program opens a file when you double-click it. To choose for one kind of file ending, right-click a file and pick Open with.' },
        { build: defaultsPart, finds: [['Open pictures with', '#byog-os-set-open-image', 'photos default program'], ['Open videos with', '#byog-os-set-open-video', 'default program'], ['Open music and sounds with', '#byog-os-set-open-audio', 'default program'], ['Open games and web pages with', '#byog-os-set-open-text-html', 'html default program'], ['Open text with', '#byog-os-set-open-text', 'editor default program'], ['Open calendars with', '#byog-os-set-open-text-calendar', 'ics default program']] }
      ] },
      { t: 'Startup programs', keywords: 'auto launch start boot open automatically', items: [
        { note: 'These open when the desktop starts (this device). Reloading the page doesn\u2019t open them again.' },
        { build: startupPart }
      ] },
      { t: 'Background activity', keywords: 'running tasks processes programs close', items: [
        { note: 'This is what runs while the page is open. Nothing runs after you close it.' },
        { build: tasksPart }
      ] }
    ] },
    { id: 'devices', t: 'Devices', d: 'Mouse, touch, keyboard', secs: [
      { t: 'Mouse and touch', items: [
        { key: 'a11y.pointerMode', name: 'pointersize', label: 'Pointer size', keywords: 'mouse cursor large visible', options: [['default', 'Default'], ['large', 'Large'], ['high-vis', 'High-visibility']] },
        { link: 'Pointer color', to: 'Icons, pointer and font', keywords: 'mouse cursor' },
        { key: 'a11y.largeTargets', id: 'targets', label: 'Larger click targets (44px minimum, this device)', keywords: 'touch buttons big' },
        { note: 'Pointer speed and double-click time belong to this device\u2019s own settings.' }
      ] },
      { t: 'Keyboard shortcuts', keywords: 'hotkeys keybindings rebind', items: [{ build: keysPart }] }
    ] },
    { id: 'network', t: 'Network', d: 'Connection, offline use', secs: [
      { t: 'Connection', keywords: 'internet wifi online offline status', items: [
        { note: online, live: true },
        { note: 'A web page can see whether this device is online, but it can\u2019t choose the Wi-Fi network.' },
        { link: 'Account sync', to: 'Sync', keywords: 'cloud' }, { link: 'Download the offline version', to: 'Storage', when: function () { return location.protocol !== 'file:'; } }
      ] }
    ] },
    { id: 'accounts', t: 'Accounts', d: 'Your account, sync, back up settings', secs: [
      { t: 'Your account', keywords: 'sign in sign out password user', items: [
        { note: 'Sign in, sign out or manage your Uiohjo\u2019s Games account. Signed-in accounts keep desktop settings and files in sync across devices.' },
        { button: 'Open account', run: function () { var c = document.getElementById('byog-os-account-chip'); if (c) c.click(); } }
      ] },
      { t: 'Signed-in devices', keywords: 'sessions sign out remote phone computer security', items: [{ build: function (box, ctx) { safetyPart('devices', box, ctx); } }] },
      { t: 'Recovery codes', keywords: 'forgot password account recovery backup codes reset lost', items: [{ build: function (box, ctx) { safetyPart('codes', box, ctx); } }] },
      { t: 'Sync', keywords: 'cloud devices', items: [{ note: syncText, live: true, id: 'sync' }] },
      { t: 'Back up desktop settings', items: [{ build: backupPart, finds: [['Export settings', '#byog-os-set-export', 'backup save'], ['Import settings', '#byog-os-set-import', 'restore load']] }] }
    ] },
    { id: 'time', t: 'Time & language', d: 'Clock, region, time zones', secs: [
      { t: 'Clock', items: [
        { key: 'clock24', label: 'Use 24-hour time', keywords: 'hour format am pm' },
        { key: 'widget', label: 'Show the clock and welcome card on the desktop' },
        { key: 'clock.second', id: 'secondclock', label: 'Second clock (shown when you open the taskbar clock)', keywords: 'time zone timezone city world', options: zones, select: true },
        { note: function () { var z; try { z = Intl.DateTimeFormat().resolvedOptions().timeZone; } catch (e) {} return 'The main clock follows this device' + (z ? ': ' + z.replace(/_/g, ' ') : '') + '.'; } }
      ] },
      { t: 'Language and region', items: [
        { key: 'region.format', id: 'region', label: 'Dates and times', keywords: 'language locale country format', options: regions, select: true },
        { key: 'region.weekStart', id: 'weekstart', label: 'First day of the week', keywords: 'calendar monday sunday', options: [['sunday', 'Sunday'], ['monday', 'Monday'], ['saturday', 'Saturday']] },
        { button: 'Your place, for weather, sunset and holidays', id: 'place', keywords: 'location town city sunrise holiday', run: function () { OS.registry.open('weather'); } },
        { note: 'Uiohjo OS itself is in English for now. This changes how dates, days and months are written.' }
      ] }
    ] },
    { id: 'accessibility', t: 'Accessibility', d: 'High contrast, scaling, motion, pointer', secs: [
      { t: 'Accessibility', items: [
        { key: 'a11y.highContrast', id: 'hc', label: 'High-contrast mode (WCAG AAA borders and text)', set: function (v) { P.set('a11y.highContrast', v); tell('High-contrast mode ', v); } },
        { key: 'a11y.uiScale', id: 'uiscale', label: 'UI scale (this device)', keywords: 'size zoom display bigger smaller', min: 85, max: 150, step: 5, unit: '%' },
        { key: 'a11y.textScale', id: 'textscale', label: 'Text scale (this device)', keywords: 'font size zoom bigger smaller', min: 85, max: 150, step: 5, unit: '%' },
        { key: 'a11y.reducedMotion', id: 'rm', label: 'Reduced motion (disable transitions and animations)', set: function (v) { P.set('a11y.reducedMotion', v); tell('Reduced motion ', v); } },
        { link: 'Animation speed', to: 'set:fxmotion', keywords: 'intensity' },
        { link: 'Pointer size and larger click targets', to: 'Mouse and touch', keywords: 'mouse cursor' }
      ] }
    ] },
    { id: 'privacy', t: 'Privacy', d: 'Passcode, app permissions, clear activity', secs: [
      { t: 'Privacy dashboard', keywords: 'overview stored permissions sync status', items: [{ build: function (box, ctx) { OS.privacy.dashboardUI(box, ctx); }, finds: [['Privacy overview', '[data-dash="grants"]', 'dashboard stored data']] }] },
      { t: 'Passcode', keywords: 'lock password pin security sign in', items: [{ build: function (box, ctx) { OS.security.passcodeUI(box, ctx); }, finds: [['Set or change the passcode', '#byog-os-set-passcode', 'lock password pin security']] }] },
      { t: 'Opening files and links', keywords: 'security safe virus warning', items: [
        { key: 'security.askHtml', id: 'askhtml', label: 'Ask before a web page or game from Files runs (this device)', keywords: 'html safe' },
        { key: 'security.askLinks', id: 'asklinks', label: 'Ask before a link opens outside Uiohjo OS (this device)', keywords: 'external new tab' },
        { note: 'Files you import or download are also checked for risky types and misleading names. This is not a virus scanner.' },
        { button: 'Ask again about everything I allowed', id: 'forget-allowed', keywords: 'reset trusted files sites', run: function () { OS.security.forgetAllowed(); say('Allowed files and sites cleared', 'You will be asked again.'); } }
      ] },
      { t: 'App permissions', keywords: 'grants access revoke allow block capabilities', items: [
        { note: 'What each program may use on this device. A program that needs something you turn off says so when you open it. For notifications, see System.' },
        { build: function (box, ctx) { OS.grants.settingsUI(box, ctx); }, finds: [['Which programs may use your files', '[data-grant="files:files"]', 'permission access documents'], ['Which programs may use the internet', '[data-grant="browser:web"]', 'permission access network']] }
      ] },
      { t: 'Activity on this device', keywords: 'history recent clear record tracking', items: [{ build: function (box, ctx) { OS.privacy.activityUI(box, ctx); }, finds: [['Clear search history', '#byog-os-set-clear-search'], ['Clear Browser history', '#byog-os-set-clear-browser', 'web pages visited'], ['Clear Browser bookmarks', '#byog-os-set-clear-marks'], ['Clear recent folders', '#byog-os-set-clear-folders', 'files'], ['Clear recent programs', '#byog-os-set-clear-recent', 'start menu frequent'], ['Clear program history', '#byog-os-set-clear-library', 'app library log'], ['Clear notification history', '#byog-os-set-clear-notes'], ['Clear all activity', '#byog-os-set-clear-all', 'everything'], ['Remember recent folders and files', '#byog-os-set-keep-folders', 'record tracking'], ['Remember recent programs', '#byog-os-set-keep-programs', 'record tracking'], ['Remember searches', '#byog-os-set-keep-search', 'record tracking'], ['Remember visited pages', '#byog-os-set-keep-browser', 'record tracking history private']] }] },
      { t: 'Program data', keywords: 'clear reset app storage', items: [{ build: function (box, ctx) { OS.privacy.programDataUI(box, ctx); }, finds: [['Clear the data of a program', '#byog-os-set-data-terminal', 'reset app storage']] }] },
      { t: 'What is kept where', keywords: 'data cookies tracking', items: [
        { note: 'Search, Browser, notification and program history and the list of recent programs stay in this browser. Files, settings and game shortcuts also go to your account while you are signed in.' },
        { note: 'Games and web pages run in a closed frame and can\u2019t read your files, settings or account.' }
      ] }
    ] },
    { id: 'storage', t: 'Storage', d: 'Space used, cleanup, offline copy', secs: [
      { t: 'Space used', keywords: 'storage disk cleanup free clear quota', items: [{ build: function (box, ctx) { OS.care.storageUI(box, ctx); }, finds: [['Empty Trash', '[data-part="trash"]', 'cleanup delete'], ['Clear stored games', '[data-part="games"]', 'cleanup recent'], ['Clear saved progress', '[data-part="saves"]', 'cleanup game saves'], ['Rebuild the offline copy', '[data-part="offline"]', 'cache cleanup service worker'], ['Largest files', '.byog-os-care-big', 'big cleanup']] }] },
      { t: 'Full backup', keywords: 'export save copy zip encrypted', items: [{ build: function (box, ctx) { OS.backup.ui(box, ctx); }, finds: [['Make a backup', '#byog-os-set-backup', 'export save everything encrypt'], ['Restore a backup', '#byog-os-set-restore', 'import load recover']] }] },
      { t: 'Storage', keywords: 'space disk', items: [{ build: storagePart, finds: [['Download offline version', '#byog-os-set-offline', 'copy file'], ['Reset Files', '#byog-os-set-resetfiles', 'delete erase']] }] }
    ] },
    { id: 'about', t: 'About', d: 'Version, health check, reset', secs: [
      { t: 'Uiohjo OS', keywords: 'version build system information', items: [{ build: function (box) { OS.care.systemUI(box); } }, { button: 'Credits and licenses', id: 'credits', keywords: 'about', run: function () { A.open('about'); } }] },
      { t: 'This browser', keywords: 'system information capabilities compatibility screen', items: [{ build: function (box, ctx) { OS.care.browserUI(box, ctx); } }] },
      { t: 'Health check', keywords: 'diagnostics problems troubleshoot', items: [{ build: function (box, ctx) { OS.care.checkUI(box, ctx); }, finds: [['Run health check', '#byog-os-set-check', 'diagnostics repair'], ['Save report', '#byog-os-set-report', 'diagnostics dump support']] }] },
      { t: 'Restore points', keywords: 'undo back up recovery', items: [{ build: function (box, ctx) { OS.care.pointsUI(box, ctx); }, finds: [['Create a restore point', '#byog-os-set-point', 'backup']] }] },
      { t: 'Reset', keywords: 'factory defaults', items: [{ build: function (box, ctx) { OS.care.resetUI(box, ctx); }, finds: [['Reset settings', '#byog-os-set-resetsettings', 'defaults'], ['Erase everything in this browser', '#byog-os-set-erase', 'factory reset delete all']] }] }
    ] }
  ];
  function tell(what, on) { if (OS.a11y) OS.a11y.announce(what + (on ? 'enabled' : 'disabled')); }

  // ===================== Hand-built parts =====================
  function setWall(v) {
    if (v === 'photo') {
      var n = fs().get(A.get('wallPath', ''));
      if (!n) { A.open('photos'); A.notify('Pick a photo', 'Open a picture in Photos and choose Set as wallpaper.', A.ICON.photos); return; }
      A.setWallImage(n.data);
    }
    K.showPictureWall();
    A.set('wall', v);
  }
  function filePick(accept, fn) {
    var i = h('input'); i.type = 'file'; i.accept = accept; i.hidden = true;
    i.addEventListener('change', function () { var f = i.files && i.files[0]; i.value = ''; if (f) fn(f); });
    return i;
  }
  function uploadPart(box, ctx) {
    var input = filePick('image/*', function (f) {
      if (f.size > K.max) { ctx.fail(new Error(f.name + ' is too big (the limit is 64 MB).')); return; }
      K.readFile(f).then(function (d) { return new Promise(function (done) { fs().ready(function () { done(fs().create(K.uniqueName('/Pictures', f.name), d, f.type)); }); }); }).then(K.setWallpaper).catch(ctx.fail);
    });
    var up = btn('Upload a wallpaper picture', null, function () { input.click(); });
    up.id = 'byog-os-set-wallupload';
    box.appendChild(up); box.appendChild(input);
  }
  function soundPart(box, ctx) {
    box.appendChild(h('p', 'byog-os-set-note', 'Volume of desktop sounds and audio files on this device. Games and Spotify have their own.'));
    box.appendChild(OS.quick.volumeRow('byog-os-set-volume'));
    ctx.check(box, 'byog-os-set-sfx', 'Sound effects for windows and menus', A.sfxOn, function (v) { A.setSfx(v); });
    OS.sounds.settingsUI(box, ctx);
  }
  function layoutsPart(box, ctx) {
    var list = h('ul', 'byog-os-set-list'), save = btn('Save this layout', null, function () {
      K.dialog(ctx.app, { title: 'Name this layout', text: 'It keeps the icons, widgets and wallpaper of the desktop on this device.', value: 'Layout ' + new Date().toLocaleDateString(OS.time.locale()), ok: 'Save' }).then(function (name) {
        if (name && name.trim()) return OS.desktop.saveLayout(name.trim()).then(paint);
      }).catch(ctx.fail);
    });
    save.id = 'byog-os-set-savelayout';
    function paint() {
      return OS.desktop.listLayouts().then(function (all) {
        list.textContent = '';
        all.forEach(function (l) {
          var li = h('li'), use = btn('Use', 'byog-os-tool', function () { OS.desktop.loadLayout(l.name).catch(ctx.fail); }), del = btn('Delete', 'byog-os-tool', function () { OS.desktop.deleteLayout(l.name).then(paint).then(function () { save.focus(); }); });
          use.setAttribute('aria-label', 'Use layout ' + l.name); del.setAttribute('aria-label', 'Delete layout ' + l.name);
          li.appendChild(h('span', '', l.name)); li.appendChild(use); li.appendChild(del); list.appendChild(li);
        });
        list.hidden = !all.length;
      });
    }
    box.appendChild(h('p', 'byog-os-set-label', 'Desktop layouts')); box.appendChild(list); box.appendChild(save);
    list.hidden = true; paint();
  }
  function keysPart(box, ctx) {
    var msg = h('p', 'byog-os-keys-msg', ''), list = h('div', 'byog-os-keys-list'), waiting = null;
    msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite');
    function note(text, bad) { msg.textContent = text; msg.classList.toggle('is-error', !!bad); if (text && OS.a11y) OS.a11y.announce(text, bad ? 'assertive' : 'polite'); }
    function stop() { waiting = null; OS.keys.setPaused(false); }
    function paint() {
      var a = document.activeElement, row = list.contains(a) && a.closest('[data-cmd]'), at = row && [row.getAttribute('data-cmd'), a.getAttribute('data-do')];
      list.textContent = '';
      OS.keys.listCommands().forEach(function (cmd) {
        var r = h('div', 'byog-os-keys-row'), info = h('div', 'byog-os-keys-info'), on = waiting === cmd.id;
        r.setAttribute('data-cmd', cmd.id);
        info.appendChild(h('div', 'byog-os-keys-title', cmd.title)); r.appendChild(info);
        r.appendChild(h('span', 'byog-os-keys-chord', on ? 'Press keys\u2026' : (cmd.chord || 'Unbound')));
        var change = btn(on ? 'Cancel' : 'Rebind', null, function () {
          if (on) { stop(); note(''); } else { waiting = cmd.id; OS.keys.setPaused(true); note('Press a new shortcut for "' + cmd.title + '" (Esc to cancel)\u2026'); }
          paint();
        });
        change.setAttribute('aria-label', (on ? 'Cancel ' : 'Rebind ') + cmd.title); change.setAttribute('data-do', 'change'); r.appendChild(change);
        if (cmd.customized) {
          var back = btn('Reset', null, function () { OS.keys.resetBinding(cmd.id); note('Reset "' + cmd.title + '" to ' + (cmd.defaultChord || 'default') + '.'); paint(); });
          back.setAttribute('aria-label', 'Reset ' + cmd.title); back.setAttribute('data-do', 'reset'); r.appendChild(back);
        }
        list.appendChild(r);
      });
      if (at) { var same = list.querySelector('[data-cmd="' + at[0] + '"]'); if (same) (same.querySelector('[data-do="' + at[1] + '"]') || same.querySelector('button')).focus({ preventScroll: true }); }
    }
    document.addEventListener('keydown', function (e) {
      if (!waiting) return;
      e.preventDefault(); e.stopPropagation();
      if (e.key === 'Escape') { stop(); note('Rebind cancelled.'); paint(); return; }
      var chord = OS.keys.eventToChord(e);
      if (!chord) return;
      var res = OS.keys.rebind(waiting, chord);
      stop();
      note(res.ok ? 'Shortcut updated to ' + res.chord + '.' : (res.error || 'Could not assign shortcut.'), !res.ok);
      paint();
    }, true);
    ctx.leave.push(function () { if (waiting) { stop(); note(''); paint(); } });
    var all = btn('Reset all shortcuts', null, function () { OS.keys.resetAllBindings(); note('All keyboard shortcuts reset to defaults.'); paint(); });
    all.id = 'byog-os-set-keys-reset';
    box.appendChild(msg); box.appendChild(list); box.appendChild(all);
    ['keys:rebind', 'keys:reset', 'keys:registered'].forEach(function (t) { OS.events.on(t, paint); });
    paint();
  }
  var TEXT_KEYS = ['theme.accent', 'theme.window', 'icons.pack', 'pointer.pack', 'font.family', 'lock.wallpaper', 'boot.style', 'sound.pack', 'region.format', 'region.weekStart', 'clock.second', 'calendar.remind'];
  var FLAG_KEYS = ['clock24', 'widget', 'dnd', 'theme.auto', 'editor.wrap', 'editor.spellcheck'];
  function safetyPart(which, box, ctx) { // K5, K13: js/byog-account-safety.js draws them; read again when the page opens or the account changes
    var S = window.BYOGAccountSafety, read;
    if (!S) { box.appendChild(h('p', 'byog-os-set-note', 'Accounts aren\u2019t available right now.')); return; }
    function changed() { if (!box.isConnected) { window.removeEventListener('byog:account', changed); return; } if (read) read(true); }
    window.addEventListener('byog:account', changed);
    ctx.enter['accounts ' + which] = function () {
      if (read) read(); else read = S[which](box, { note: 'byog-os-set-note', button: 'byog-os-btn byog-os-btn--ghost', main: 'byog-os-btn', input: 'byog-os-input' });
    };
  }
  function backupPart(box, ctx) {
    box.appendChild(h('p', 'byog-os-set-note', 'Save your desktop look and preferences to a file, or load them on another browser. Files and game saves are not included; Storage has a full backup.'));
    var ex = btn('Export settings', null, function () {
      var o = { app: 'uiohjo-os-desktop', version: 1, sfx: A.sfxOn() };
      ['theme', 'wall', 'theme.apps', 'theme.profiles'].concat(TEXT_KEYS, FLAG_KEYS).forEach(function (k) { var v = A.get(k); if (v !== undefined) o[k] = v; });
      K.download({ path: '/desktop-settings.json', mime: 'application/json', data: JSON.stringify(o, null, 2) });
    });
    var input = filePick('.json,application/json', function (f) {
      f.text().then(function (t) {
        var o = JSON.parse(t);
        if (!o || o.app !== 'uiohjo-os-desktop') throw new Error('That isn\u2019t a desktop settings file.');
        if (typeof o.theme === 'string') OS.themes.setPreset(o.theme);
        TEXT_KEYS.forEach(function (k) { if (typeof o[k] === 'string') A.set(k, o[k]); }); // bad values are refused
        if (o['theme.apps']) A.set('theme.apps', OS.themes.cleanApps(o['theme.apps']));
        if (Array.isArray(o['theme.profiles'])) A.set('theme.profiles', o['theme.profiles']); // checked whenever it is read
        if (typeof o.wall === 'string' && (o.wall === 'photo' ? fs().get(A.get('wallPath', '')) : A.walls.some(function (x) { return x.id === o.wall; }))) A.set('wall', o.wall);
        FLAG_KEYS.forEach(function (k) { if (typeof o[k] === 'boolean') A.set(k, o[k]); });
        if (typeof o.sfx === 'boolean') A.setSfx(o.sfx);
        say('Settings imported', f.name);
      }).catch(function (e) { ctx.fail(e instanceof SyntaxError ? new Error('That file couldn\u2019t be read.') : e); });
    });
    var im = btn('Import settings', null, function () { input.click(); });
    ex.id = 'byog-os-set-export'; im.id = 'byog-os-set-import';
    [ex, im, input].forEach(function (x) { box.appendChild(x); });
  }
  function storagePart(box, ctx) {
    if (location.protocol !== 'file:') { // the offline copy is built by offline/build.py
      var off = h('div', 'byog-os-set-offline'), a = h('a', 'byog-os-btn byog-os-set-offline-link', 'Download offline version');
      a.href = 'offline/uiohjio-games-offline.html'; a.setAttribute('download', 'uiohjio-games-offline.html'); a.id = 'byog-os-set-offline';
      off.appendChild(a); off.appendChild(h('p', 'byog-os-set-note', 'The offline version is one file that runs from your computer. Sign-in, sync and Spotify need the internet.'));
      box.appendChild(off);
    }
    var reset = btn('Reset Files', 'byog-os-btn byog-os-btn--danger', function () {
      K.dialog(ctx.app, { title: 'Reset Files?', text: 'All files and folders you made in Files will be deleted from this browser, and the starting folders come back. Game saves are not affected.' + (window.__byogOSSync && window.__byogOSSync.on() ? ' You\u2019re signed in, so your account\u2019s desktop files are reset too.' : ''), choices: [{ id: 'reset', label: 'Reset', primary: true }, { id: 'cancel', label: 'Cancel' }] }).then(function (c) {
        if (c !== 'reset') return;
        return fs().reset().then(function () {
          if (A.get('wall', 'glow') === 'photo') { A.setWallImage(null); A.set('wall', 'glow'); }
          A.notify('Files reset', 'The starting folders are back.', A.ICON.files);
        });
      }).catch(ctx.fail);
    });
    reset.id = 'byog-os-set-resetfiles';
    box.appendChild(reset);
  }
  function programs() { return OS.registry.list().filter(function (d) { return !FIXED[d.id]; }); }
  function appsPart(box, ctx) {
    var list = h('div', 'byog-os-set-apps');
    function paint() {
      list.textContent = '';
      programs().forEach(function (d) {
        var b = btn('', 'byog-os-set-app', function () { ctx.go('app:' + d.id); });
        b.setAttribute('data-app', d.id); b.appendChild(A.svg(d.icon)); b.appendChild(h('span', '', d.title)); list.appendChild(b);
      });
    }
    OS.events.on('registry:change', paint); paint();
    box.appendChild(list);
  }
  function defaultsPart(box, ctx) {
    var R = OS.registry, own = h('div');
    K.fileTypes.forEach(function (t) {
      var id = 'byog-os-set-open-' + t[0].replace('/*', '').replace('/', '-'), wrap = h('div', 'byog-os-set-item'), l = h('label', 'byog-os-set-label byog-os-stack', t[1]), s = h('select', 'byog-a11y-select byog-os-set-select');
      l.htmlFor = s.id = id; wrap.appendChild(l); wrap.appendChild(s); box.appendChild(wrap);
      s.addEventListener('change', function () { R.choose(t[0], s.value === t[2] ? '' : s.value); });
      ctx.syncers.push(function () {
        var list = K.openers(t[0]), key = JSON.stringify(list);
        if (s._key !== key) { s._key = key; s.textContent = ''; list.forEach(function (o) { var e = h('option', '', o[1]); e.value = o[0]; s.appendChild(e); }); }
        s.value = R.chosenFor(t[0]) || t[2];
        if (s.selectedIndex === -1) s.value = t[2];
      });
    });
    box.appendChild(own);
    ctx.syncers.push(function () {
      var all = P.get('mime.defaults', {}), ends = Object.keys(all).filter(function (k) { return k[0] === '.'; }).sort(), key = JSON.stringify(all);
      if (own._key === key) return;
      own._key = key; own.textContent = '';
      if (!ends.length) return;
      own.appendChild(h('p', 'byog-os-set-label', 'Your own choices by file ending'));
      var ul = h('ul', 'byog-os-set-list'); own.appendChild(ul);
      ends.forEach(function (k) {
        var li = h('li'), d = R.get(all[k]), b = btn('Remove', 'byog-os-tool', function () { R.choose(k, ''); }); b.setAttribute('aria-label', 'Remove the choice for ' + k + ' files');
        li.appendChild(h('span', '', k + ' \u2192 ' + (all[k] === '@download' ? 'Download to this device' : d ? d.title : 'A program that isn\u2019t on this device'))); li.appendChild(b); ul.appendChild(li);
      });
    });
  }
  function startupPart(box, ctx) {
    function paint() {
      box.textContent = '';
      OS.registry.list().filter(function (d) { return d.id !== 'settings' && d.id !== 'about'; }).forEach(function (d) {
        var l = h('label', 'byog-os-check'), i = h('input'); i.type = 'checkbox'; i.id = 'byog-os-set-start-' + d.id; i.setAttribute('data-app', d.id);
        i.addEventListener('change', function () { OS.startup.set(d.id, i.checked); });
        l.appendChild(i); l.appendChild(h('span', '', d.title)); box.appendChild(l);
      });
      mark();
    }
    function mark() { var on = OS.startup.list(); Array.prototype.forEach.call(box.querySelectorAll('input'), function (i) { i.checked = on.indexOf(i.getAttribute('data-app')) !== -1; }); }
    OS.events.on('registry:change', paint); paint(); ctx.syncers.push(mark);
  }
  function tasksPart(box, ctx) {
    var open = h('ul', 'byog-os-set-list'), list = h('div'), last = '';
    box.appendChild(h('p', 'byog-os-set-label', 'Open programs')); box.appendChild(open); box.appendChild(h('p', 'byog-os-set-label', 'In the background')); box.appendChild(list);
    function windows() {
      var all = OS.wm.listWindows({ open: true }), key = JSON.stringify(all.map(function (w) { return [w.id, w.title, w.min]; }));
      if (key === last) return;
      last = key; open.textContent = '';
      all.forEach(function (w) {
        var li = h('li'), b = btn('Close', 'byog-os-tool', function () { A.close(w.id); }); b.setAttribute('aria-label', 'Close ' + w.title);
        li.appendChild(h('span', '', w.title + (w.min ? ' (minimized)' : ''))); if (w.id !== ctx.app.id) li.appendChild(b); open.appendChild(li);
      });
    }
    function paint() {
      windows(); list.textContent = '';
      OS.tasks.list().concat([{ id: 'sync', title: 'Account sync', fixed: true, note: syncText }, { id: 'offline', title: 'Offline copy', fixed: true, note: function () { return location.protocol === 'file:' || !navigator.serviceWorker ? 'Not used here.' : 'Keeps the site\u2019s files up to date for use without internet.'; } }]).forEach(function (t) {
        var row = h('div', 'byog-os-set-item'), id = 'byog-os-set-task-' + t.id;
        if (t.fixed) row.appendChild(h('p', 'byog-os-set-label', t.title));
        else { var l = h('label', 'byog-os-check'), i = h('input'); i.type = 'checkbox'; i.id = id; i.checked = OS.tasks.on(t.id); i.addEventListener('change', function () { OS.tasks.set(t.id, i.checked); }); l.appendChild(i); l.appendChild(h('span', '', t.title)); row.appendChild(l); }
        row.appendChild(h('p', 'byog-os-set-note', t.note())); list.appendChild(row);
      });
    }
    ctx.enter['apps tasks'] = paint;
    ['window:open', 'window:close', 'window:minimize', 'window:focus'].forEach(function (t) { OS.events.on(t, function () { if (box.offsetHeight) setTimeout(windows, 0); }); });
    ctx.syncers.push(windows);
  }
  // What every program has, after its own settings (H2).
  function appSections(d) {
    return [
      { t: d.title, items: d.settings.length ? d.settings : [{ note: d.title + ' has no settings of its own.' }] },
      { t: 'In Uiohjo OS', items: [
        { id: 'apptheme', label: 'Theme of its windows', keywords: 'dark light', options: [['', 'Same as the desktop'], ['light', 'Light'], ['dark', 'Dark']], select: true, get: function () { return (P.get('theme.apps')[d.id] || {}).mode || ''; }, set: function (v) { OS.themes.setApp(d.id, { mode: v, accent: (P.get('theme.apps')[d.id] || {}).accent }); } },
        { id: 'appnotes', label: 'Notifications', options: [['allow', 'Allow'], ['quiet', 'Quiet'], ['block', 'Block']], select: true, get: function () { return OS.notify.getRule(d.id).mode; }, set: function (v) { OS.notify.setRule(d.id, { mode: v }); } },
        { button: 'Permissions, repair and history', id: 'appinfo', keywords: 'app library reset', run: function () { OS.registry.open('library', d.id); } },
        { button: 'Open ' + d.title, id: 'appopen', run: function () { OS.registry.open(d.id); } }
      ] }
    ];
  }

  // ===================== Index =====================
  function idOf(it) { return it.id || it.name || (it.key || it.button || it.link || '').replace(/[^A-Za-z0-9]+/g, '-').toLowerCase(); }
  function index() {
    var out = [];
    function add(sec, page, where, pre) {
      out.push({ id: pre + 'sec:' + sec.t, title: sec.t, section: where, description: '', keywords: sec.keywords || '', target: pre || sec.t });
      (sec.items || [sec]).forEach(function (it) {
        if (it.when && !it.when()) return;
        var label = it.label || it.button;
        if (label) out.push({ id: pre + idOf(it), title: label, section: where + ' \u203a ' + sec.t, description: '', keywords: it.keywords || '', target: pre ? pre + '/' + idOf(it) : 'set:' + idOf(it) });
        (it.finds || []).forEach(function (f) { out.push({ id: sec.t + ':' + f[0], title: f[0], section: where + ' \u203a ' + sec.t, description: '', keywords: f[2] || '', target: pre || sec.t, sel: pre ? '' : f[1] }); });
      });
    }
    PAGES.forEach(function (p) { p.secs.forEach(function (s) { add(s, p.id, p.t, ''); }); });
    programs().forEach(function (d) { add({ t: d.title, items: d.settings, keywords: 'program app settings' }, 'apps', 'Apps', 'app:' + d.id); });
    // A control inside a hand-built part is reached by its selector.
    out.forEach(function (e) { if (e.sel) e.target = 'find:' + e.title; });
    return out;
  }
  function match(q, list) {
    var words = q.toLowerCase().split(/\s+/).filter(Boolean);
    function score(e) { var t = e.title.toLowerCase(); return t.indexOf(words.join(' ')) === 0 ? 3 : words.every(function (w) { return t.indexOf(w) !== -1; }) ? 2 : 1; }
    return list.filter(function (e) { var hay = (e.title + ' ' + e.section + ' ' + e.keywords).toLowerCase(); return words.every(function (w) { return hay.indexOf(w) !== -1; }); })
      .map(function (e, i) { return [score(e), i, e]; }).sort(function (a, b) { return b[0] - a[0] || a[1] - b[1]; }).map(function (x) { return x[2]; });
  }

  // ===================== The window =====================
  function build(app, api) {
    A = api; K = OS.appKit;
    var root = h('div', 'byog-os-app byog-os-settings byog-w10-set is-home');
    app.body.appendChild(root);
    var syncers = [], appSyncers = [], here = null;
    var uid = 'set' + app.id; // radio groups of two Settings windows must not share a name
    function check(box, id, label, get, set, into) {
      var l = h('label', 'byog-os-check'), i = h('input'); i.type = 'checkbox'; i.id = id;
      l.appendChild(i); l.appendChild(h('span', '', label)); box.appendChild(l);
      i.addEventListener('change', function () { set(i.checked); });
      (into || syncers).push(function () { i.checked = !!get(); });
      return i;
    }
    function radios(box, name, label, opts, get, set, into) {
      var g = h('div', 'byog-os-radios'); g.setAttribute('role', 'radiogroup'); g.setAttribute('aria-label', label);
      opts.forEach(function (o) {
        var l = h('label', 'byog-os-radio'), i = h('input'); i.type = 'radio'; i.name = uid + name; i.value = o.id; i.id = 'byog-os-set-' + name + '-' + o.id;
        l.appendChild(i); l.appendChild(h('span', '', o.label)); g.appendChild(l);
        i.addEventListener('change', function () { if (i.checked) { set(o.id); sync(); } });
      });
      box.appendChild(h('p', 'byog-os-set-label', label)); box.appendChild(g);
      (into || syncers).push(function () { var v = get(); Array.prototype.forEach.call(g.querySelectorAll('input'), function (i) { i.checked = i.value === v; }); });
    }
    function field(box, id, label, el) { var l = h('label', 'byog-os-set-label byog-os-stack', label); l.htmlFor = el.id = id; box.appendChild(l); box.appendChild(el); }
    function range(box, id, it, get, set, into) {
      var row = h('div', 'byog-os-range-row'), i = h('input'), out = h('span', 'byog-os-range-val');
      i.type = 'range'; i.min = it.min; i.max = it.max; i.step = it.step || 1;
      var l = h('label', 'byog-os-set-label byog-os-stack', it.label); l.htmlFor = i.id = id;
      i.addEventListener('input', function () { set(+i.value); });
      row.appendChild(i); row.appendChild(out); box.appendChild(l); box.appendChild(row);
      into.push(function () { i.value = get(); out.textContent = get() + (it.unit || ''); });
    }
    function place(sec, it, into, pre) {
      if (it.when && !it.when()) return;
      var box = h('div', 'byog-os-set-item'), id = 'byog-os-set-' + (pre || '') + idOf(it);
      if (it.label || it.button) box.setAttribute('data-set', idOf(it));
      var get = it.get || function () { return P.get(it.key); }, set = it.set || function (v) { P.set(it.key, v); };
      sec.appendChild(box);
      if (it.build) it.build(box, ctx);
      else if (it.button) { var b = btn(it.button, null, function () { it.run(); }); b.id = id; box.appendChild(b); }
      else if (it.link) box.appendChild(btn(it.link, 'byog-os-linkbtn', function () { open(it.to); }));
      else if (it.note) {
        var n = h('p', 'byog-os-set-note'); if (it.id) n.id = id;
        var fill = function () { n.textContent = typeof it.note === 'function' ? it.note() : it.note; };
        box.appendChild(n); if (it.live) into.push(fill); fill();
      } else if (it.options) {
        var opts = typeof it.options === 'function' ? it.options() : it.options;
        if (it.select || opts.length > 5) {
          var s = h('select', 'byog-a11y-select byog-os-set-select');
          opts.forEach(function (o) { var e = h('option', '', o[1]); e.value = o[0]; s.appendChild(e); });
          s.addEventListener('change', function () { set(s.value); sync(); });
          field(box, id, it.label, s);
          into.push(function () { s.value = get(); });
        } else radios(box, (pre || '') + idOf(it), it.label, opts.map(function (o) { return { id: o[0], label: o[1] }; }), get, set, into);
      } else if (it.min !== undefined) range(box, id, it, get, set, into);
      else check(box, id, it.label, get, set, into);
    }

    // ----- head: back, title, search -----
    var top = h('div', 'byog-w10-sethead'), back = btn('\u2190', 'byog-w10-setback', function () { go(here && here.indexOf('app:') === 0 ? 'apps' : null); });
    var title = h('h2', 'byog-w10-settitle', 'Settings'), find = h('input', 'byog-os-input byog-os-setfind');
    title.tabIndex = -1;
    find.type = 'search'; find.id = 'byog-os-set-find'; find.placeholder = 'Find a setting'; find.setAttribute('aria-label', 'Find a setting'); find.autocomplete = 'off';
    top.appendChild(back); top.appendChild(title); top.appendChild(find);
    var home = h('div', 'byog-w10-sethome'), nav = h('nav', 'byog-w10-setnav'), hits = h('div', 'byog-os-sethits'), count = h('p', 'byog-os-set-note');
    count.setAttribute('role', 'status'); nav.setAttribute('aria-label', 'Settings categories'); hits.hidden = true;
    nav.appendChild(btn('Home', 'byog-w10-setnav-item is-home', function () { go(null); }));
    PAGES.forEach(function (p) {
      var t = btn('', 'byog-w10-settile', function () { go(p.id); }), tx = h('span', 'byog-w10-settile-tx'), n = btn(p.t, 'byog-w10-setnav-item', function () { go(p.id); });
      t.setAttribute('data-w10cat', p.id); n.setAttribute('data-w10cat', p.id);
      t.appendChild(h('span', 'byog-w10-settile-ic')); tx.appendChild(h('strong', '', p.t)); tx.appendChild(h('span', '', p.d)); t.appendChild(tx);
      home.appendChild(t); nav.appendChild(n);
    });
    [top, hits, home, nav].forEach(function (x) { root.appendChild(x); });

    // ----- pages -----
    function pageOf(name) { return PAGES.filter(function (p) { return p.secs.some(function (s) { return s.t === name; }); })[0]; }
    function section(name, page) {
      var s = h('section', 'byog-os-set-sec'), hd = h('h3', '', name);
      hd.tabIndex = -1; s.setAttribute('data-page', page || (pageOf(name) || PAGES[0]).id);
      s.appendChild(hd); root.appendChild(s);
      return s;
    }
    var ctx = {
      app: app, api: api, fs: fs(), syncers: syncers, section: section, check: check, radios: radios, max: K.max, readFile: K.readFile, uniqueName: K.uniqueName,
      fail: function (e) { K.fail(app, e); }, leave: [], enter: {}, go: function (x) { open(x); }
    };
    var modules = { studio: function () { OS.studio.settingsUI(ctx); }, looks: function () { OS.looks.settingsUI(ctx); } }, done = {};
    PAGES.forEach(function (p) {
      p.secs.forEach(function (s) {
        if (s.module) { if (!done[s.module]) { done[s.module] = true; modules[s.module](); } return; }
        var el = section(s.t, p.id);
        s.items.forEach(function (it) { place(el, it, syncers); });
      });
    });
    function drawApp(id) {
      Array.prototype.forEach.call(root.querySelectorAll('[data-page^="app:"]'), function (s) { s.remove(); });
      appSyncers.length = 0;
      var d = OS.registry.get(id);
      if (!d || FIXED[id]) return false;
      appSections(d).forEach(function (s) { var el = section(s.t, 'app:' + id); s.items.forEach(function (it) { place(el, it, appSyncers, 'app-'); }); });
      return d;
    }

    function sync() { syncers.concat(appSyncers).forEach(function (f) { f(); }); }
    function go(id) {
      var d = id && id.indexOf('app:') === 0 ? drawApp(id.slice(4)) : null, page = PAGES.filter(function (p) { return p.id === (d ? 'apps' : id); })[0];
      if (!page) id = null; else if (!d && id.indexOf('app:') === 0) id = 'apps';
      here = id; ctx.leave.forEach(function (f) { f(); });
      find.value = ''; hits.hidden = true;
      root.classList.remove('is-finding'); root.classList.toggle('is-home', !id);
      title.textContent = d ? d.title : page ? page.t : 'Settings';
      back.setAttribute('aria-label', d ? 'Back to Apps' : 'Back to Settings home');
      Array.prototype.forEach.call(root.querySelectorAll('.byog-os-set-sec'), function (s) { s.classList.toggle('is-cat', s.getAttribute('data-page') === id); });
      Array.prototype.forEach.call(nav.querySelectorAll('[data-w10cat]'), function (n) { var on = !!page && n.getAttribute('data-w10cat') === page.id; n.classList.toggle('is-current', on); if (on) n.setAttribute('aria-current', 'page'); else n.removeAttribute('aria-current'); });
      app.body.scrollTop = 0; root.scrollTop = 0;
      sync();
      Object.keys(ctx.enter).forEach(function (k) { if (k.split(' ')[0] === id) ctx.enter[k](); }); // storage is measured, and lists are redrawn, only when a page opens
      if (root.contains(document.activeElement) && !document.activeElement.offsetWidth) title.focus({ preventScroll: true });
    }
    // Goes to one control: opens what hides it, brings it into view, focuses it and marks it for a moment.
    function show(el, exact) {
      for (var d = el.closest('details'); d; d = d.parentElement.closest('details')) d.open = true;
      var box = exact ? el.closest('.byog-os-check, .byog-os-radios, .byog-os-set-item, .byog-os-keys-row') || el : el;
      var c = exact ? (el.matches('input:not([hidden]), select, button, a, summary') ? el : el.querySelector('input:checked, input:not([type=radio]):not([hidden]), select, button, a, summary')) : el.querySelector('h3');
      if (c && c.type === 'radio') c = c.closest('.byog-os-radios').querySelector('input:checked') || c;
      (box.offsetHeight ? box : el).scrollIntoView({ block: exact ? 'center' : 'start' });
      if (c) c.focus({ preventScroll: true });
      if (exact) { box.classList.remove('is-found'); void box.offsetWidth; box.classList.add('is-found'); setTimeout(function () { box.classList.remove('is-found'); }, 2500); }
    }
    function open(target) {
      target = String(target);
      if (target.indexOf('page:') === 0) { go(target.slice(5)); return; }
      if (target.indexOf('app:') === 0) {
        var at = target.split('/'); go(at[0]);
        var one = at[1] && root.querySelector('[data-page="' + at[0] + '"] [data-set="' + at[1] + '"]');
        if (one) show(one, true);
        return;
      }
      var el = null, sec = null, exact = true;
      if (target.indexOf('set:') === 0) el = Array.prototype.filter.call(root.querySelectorAll('[data-set]'), function (x) { return x.getAttribute('data-set') === target.slice(4); })[0];
      else if (target.indexOf('key:') === 0) el = root.querySelector('[data-cmd="' + target.slice(4) + '"]');
      else if (target.indexOf('find:') === 0) {
        var e = index().filter(function (x) { return x.target === target; })[0];
        if (e) {
          sec = byTitle(e.section.split(' \u203a ')[1]);
          el = sec && e.sel && sec.querySelector(/-$/.test(e.sel) ? '[id^="' + e.sel.slice(1) + '"]' : e.sel);
          if (el && el.hidden) el = null;
        }
      } else sec = byTitle(target);
      if (!el) { el = sec; exact = false; }
      if (!el) { go(null); return; }
      go(el.closest('.byog-os-set-sec').getAttribute('data-page'));
      show(el, exact);
    }
    function byTitle(t) { return Array.prototype.filter.call(root.querySelectorAll('.byog-os-set-sec'), function (s) { return s.getAttribute('data-page').indexOf('app:') !== 0 && s.querySelector('h3').textContent === t; })[0]; }

    // ----- search -----
    function search() {
      var q = find.value.trim();
      hits.hidden = !q; root.classList.toggle('is-finding', !!q);
      hits.textContent = '';
      if (!q) return;
      var keys = OS.keys.listCommands().map(function (c) { return { title: c.title, section: 'Devices \u203a Keyboard shortcuts', keywords: 'shortcut ' + (c.chord || ''), target: 'key:' + c.id }; });
      var list = match(q, index().concat(keys)).slice(0, 40);
      count.textContent = list.length ? list.length === 1 ? '1 setting' : list.length + ' settings' : 'No settings match \u201c' + q + '\u201d.';
      hits.appendChild(count);
      list.forEach(function (e) {
        var b = btn('', 'byog-os-sethit', function () { open(e.target); });
        b.appendChild(h('strong', '', e.title)); b.appendChild(h('span', '', e.section)); hits.appendChild(b);
      });
    }
    find.addEventListener('input', search);
    root.addEventListener('keydown', function (e) {
      var all = [find].concat(Array.prototype.slice.call(hits.querySelectorAll('button'))), i = all.indexOf(e.target);
      if (hits.hidden || i === -1) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); all[Math.max(0, Math.min(all.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))].focus(); }
      else if (e.key === 'Enter' && !i && all[1]) { e.preventDefault(); all[1].click(); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); find.value = ''; search(); find.focus(); }
    });

    P.watch('*', sync); fs().watch(sync);
    ['byog:theme', 'byog:desktop-sync', 'online', 'offline'].forEach(function (t) { window.addEventListener(t, sync); });
    new MutationObserver(sync).observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
    OS.events.on('sound:effects', sync);
    OS.events.on('window:close', function (e) { if (e && e.id === app.id) ctx.leave.forEach(function (f) { f(); }); });
    OS.events.on('registry:change', function (e) { if (here === 'app:' + e.id) go(OS.registry.get(e.id) ? here : 'apps'); });
    app.onOpen = sync;
    app.onArg = open;
    go(null);
    fs().ready(sync);
  }

  OS.settings = Object.freeze({ build: build, index: index, hasPage: function (id) { return !FIXED[id] && !!OS.registry.get(id); } });
})();
