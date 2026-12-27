# Uiohjo OS: working notes

Bring-your-own-game site plus a browser desktop. Static HTML/CSS/JS, no framework, no build step for the live site.

- Primary branch: `BYOG`. GitHub Pages serves the live site (https://sueur.info/) from it, so **a push to BYOG is a production release**. Work on a feature branch; merge only with the owner's OK.
- Approved scope: https://uiohjo-os-master-roadmap-and-ntei.pages.grok.bot/ (123 features, M3-M11). Expand a milestone's section to see its spec. It loads its content in an iframe, so use a real browser, not curl.
- Order of authority: roadmap for future features, source code for what exists, README/DESIGN for intent (both predate M2-M6).
- Status: M1-M10 and M8.5 (outside the roadmap: Browser as an actual browser) shipped. The browser server was never set up and further Browser work is dropped. M10.5 (outside the roadmap: Storefront, online apps, Weather, News, People) shipped. M11, the last milestone on the roadmap, is built (`v32`); sending crash reports to a server is not, it needs the owner's approval.
- The live Worker is `byog-accounts` (api.sueur.info); its code equals `worker/src/index.js`, its settings differ from `worker/wrangler.toml`. How to update it: `worker/README.md`.

## Never break

- Game iframe sandbox is exactly `allow-scripts allow-pointer-lock allow-popups`. Never add `allow-same-origin`.
- The classic site (`?classic`) keeps working. OS code and CSS stay behind the desktop phase / `body.byog-os`.
- VFS node IDs stay stable; sync stays compatible with existing accounts.
- No new frameworks or dependencies. No Microsoft branding. No AI-generated or synthesized art/audio; credit every asset.
- D1 migrations, Worker deploys, R2 changes and any other production change need the owner's explicit approval.
- Do not claim a feature works without testing it in a browser.

## Architecture

Scripts load with `defer` in `index.html` order. Kernel services hang off `window.BYOG_OS_KERNEL` (`OS`):

| Service | File |
| --- | --- |
| `OS.events`, `OS.prefs` | `js/byog-os-prefs.js` |
| `OS.icons` (interface symbols; loads first) | `js/byog-os-icons.js` |
| `OS.registry` | `js/byog-os-registry.js` |
| `OS.keys` | `js/byog-os-keys.js` |
| `OS.a11y` + tokens | `js/byog-os-a11y.js`, `css/byog-os-tokens.css` |
| `OS.wm` | `js/byog-os-wm.js` |
| `OS.desktop` (icons, wallpaper modes, widgets, layouts) | `js/byog-os-desktop-env.js` |
| `OS.launcher` (dock, Start, badges) | `js/byog-os-launcher.js` |
| `OS.search` | `js/byog-os-search.js` |
| `OS.themes` (accent, title bar, transparency, light surfaces) | `js/byog-os-themes.js`, `css/byog-os-themes.css` |
| `OS.looks` (appearance profiles, `.theme.json` packs) | `js/byog-os-looks.js` |
| `OS.notify` (history, app rules, focus modes) | `js/byog-os-notify.js`, `css/byog-os-notify.css` |
| `OS.quick` (volume, brightness, battery, media, tray panel) | `js/byog-os-quick.js`, `css/byog-os-quick.css` |
| `OS.studio` (icon packs, pointers, fonts, lock screen, startup), `OS.sounds` (sound sets, own files) | `js/byog-os-studio.js`, `css/byog-os-studio.css` |
| `OS.capture` (screenshot, recording to `/Pictures`) | `js/byog-os-capture.js` |
| `OS.calendar` (events, .ics, reminders; month grid shared by the app, flyout and widget) | `js/byog-os-calendar.js`, `css/byog-os-events.css` |
| `OS.settings` (the Settings app, its index for search) | `js/byog-os-settings-app.js` |
| `OS.online` (online apps for Storefront: YouTube, Wikipedia and so on) | `js/byog-os-online.js`, `img/icons/brands/` |
| `OS.world` (place, weather, sun, holidays; the Weather program) | `js/byog-os-world.js` |
| `OS.news` (News, headlines and picture of the day widgets) | `js/byog-os-news.js`, `css/byog-os-news.css` |
| `OS.people` (friends, who is online, files to a friend) | `js/byog-os-people.js`, `css/byog-os-people.css` |
| Watch together (id `watch`; YouTube in step) | `js/byog-os-watch.js` |
| Countdown and now playing widgets | `js/byog-os-widgets.js` |
| `OS.answers` (questions typed into search: units, times, dates, weather, currency, definitions, Wikipedia) | `js/byog-os-answers.js` |
| `OS.library` (Storefront, id `library`; favorites, repair, reset, history), `OS.grants` (what each program may use) | `js/byog-os-library.js` |
| `OS.webapps` (web apps in a closed frame, their broker, updates, marketplace) | `js/byog-os-appstore.js`, `apps/` |
| Browser app (tabs, server connection, simple iframe view) | `js/byog-os-browser.js`, `browser-server/` |
| `OS.privacy` (dashboard, what is recorded, clearing) | `js/byog-os-privacy.js` |
| `OS.security` (passcode lock, permission checks, folder limits, questions before files and links open, suspicious files) | `js/byog-os-security.js`, `css/byog-os-security.css` |
| `OS.vault` (encryption, the Vault program for `.vault` files) | `js/byog-os-vault.js` |
| `BYOGAccountSafety` (signed-in devices, recovery codes; account panel and Settings) | `js/byog-account-safety.js` |
| `OS.backup` (`.byog-backup`: make, read, restore) | `js/byog-os-backup.js`, `js/byog-zip.js` |
| `OS.time` (region, first weekday, second clock), `OS.power` (sleep, keep awake), `OS.version`, `OS.startup`, `OS.tasks` (in-page background jobs) | `js/byog-os-system.js` |
| `OS.care` (storage use and cleanup, health check, report, restore points, reset) | `js/byog-os-care.js` |
| `OS.shell` (commands for Terminal and scripts), Terminal, `OS.palette` (command palette) | `js/byog-os-shell.js`, `js/byog-os-terminal.js`, `css/byog-os-shell.css` |
| `OS.archive` (.zip: make, browse, unpack) | `js/byog-os-archives.js`, `js/byog-zip.js` |
| `OS.automation` (file scripts, macros, menu actions, batch queue) | `js/byog-os-automation.js` |
| `OS.workspaces` (saved workspaces, desktop styles, layout files, automatic tiling) | `js/byog-os-workspaces.js`, `css/byog-os-power.css` |
| `OS.crash` (the last 50 problems; loads early) | `js/byog-os-crash.js` |
| `OS.index` (SHA-256 and text index in a worker), File Check | `js/byog-os-index.js` |
| Developer Tools (id `devtools`), System Monitor (id `monitor`) | `js/byog-os-devtools.js` |
| `OS.history`, file operations, `draft()` | `js/byog-os-files-ops.js` |

- `js/byog-os.js`: boot, sign-in, shell, `notify()`, flyouts, theme application. `js/byog-os-apps.js`: VFS and built-in apps. `js/byog-os-win10.js`: observer-driven overlay (quick actions, lock screen, color icons).
- `js/byog-os-sync.js` syncs all `accountSynced` prefs as ONE item, last writer wins. Keep it small: store VFS references, never images or audio.

## Traps

- Clients from before M7 step 2 drop pref keys they do not know when they push settings; later ones pass them on. Every client drops unknown *enum values*. Add new keys instead of widening existing enums such as `theme`.
- Light/dark/auto belongs to `js/byog-theme.js` (`window.BYOG_THEME`), shared with the classic page. `sync` sends `localStorage['byog-theme']`, so automatic mode must never write its computed value there.
- An unset `theme` renders blue; an explicit `'pink'` renders pink. A non-empty `theme.accent` wins over both.
- Symbols: use `OS.icons` (`js/byog-os-icons.js`), copied from Fluent UI System Icons to keep the Windows look. Never draw or generate one; copy it from that set and list it in `img/icons/CREDITS.md`. A test checks this.
- Asset paths built at runtime in JS break in the offline file unless `offline/build.py` embeds them.
- Wallpaper: `desktop.wallpaperMode` draws a layer over the picture. Anything that sets a picture must also set the mode to `preset`.
- New app icons need a `[data-w10i="<app id>"]` rule in `css/byog-os-win10.css`, or they render blank.
- Send notifications with `OS.notify.push({ appId, title, body, priority, actions })`. History is device-only on purpose; rules and focus modes sync.
- Sound: play it at `OS.quick.gain()`, or use an `<audio>`/`<video>` in the page with a `data-title`; quick settings then controls it. Spotify state comes from `window.BYOG_SPOTIFY` (`js/script.js`).
- Colors: tint with `rgba(var(--os-ink), x)`, never white; accent as text is `--os-accent-ink`, text on accent is `--os-on-accent`. A new window-like surface must join the light list in `css/byog-os-themes.css`. Durations are multiplied by `--os-motion-scale`.
- Looks: a new appearance preference belongs in `KEYS` of `js/byog-os-looks.js`, or profiles and theme packs miss it. Theme files are untrusted: every value goes through `clean()`.
- One window can be light on a dark desktop, or the reverse (`data-theme` on `.byog-os-win`). Never style window content by `html.byog-light` alone; use the `--os-*` variables.
- Dock: it can be on any side, in three styles. Never assume a 40px bar at the bottom: in JS use `OS.launcher.dockInsets()` and `besideDock()`, in CSS `--dock-t/r/b/l` and `--dock-h`. Phones always get the plain bottom bar.
- Calendars are `.ics` files in `/Documents/Calendars`; only `My calendar.ics` is edited, one VEVENT at a time, so the rest of the file stays as it was. Live feeds are not built: most block cross-site reads, so they need a Worker change and the owner's approval.
- Settings: everything comes from `PAGES` in `js/byog-os-settings-app.js`; a program adds its own controls with `settings: [...]` in its `registerApp`. Both then show up in Settings search and global search. Open one place with `OS.registry.open('settings', 'set:<item>' | 'app:<program>' | 'page:<id>' | '<Section title>')`. A test opens every entry.
- `index.html` asks for every style and script with `?v=<VERSION>`: Cloudflare keeps those files for hours, and without it a release mixes with the one before. `offline/build.py` stamps it (a test checks), so run it after raising `VERSION`; `sw.js` saves them under the same address.
- Widgets: a program adds a kind with `OS.desktop.defineWidget(type, { title, h, fill(body, widget, save) })`; the desktop menu lists them by itself, Settings buttons are in `PAGES`. A card is only rebuilt when what it shows changes, so `fill()` keeps its own content fresh. On phones cards stand in one column below the icons.
- News: what each publisher allows is at the top of `js/byog-os-news.js`. Whole stories only where the license says so, with author, link and license, unchanged; pictures only where `pics()` allows them. Read a new publisher's terms first. Stories go through `article()`. The picture of the day skips anything marked as made by a computer.
- `OS.version.build` must equal `VERSION` in `sw.js` (a test checks). `OS.version.os` is `2.<milestone>`.
- A program's description, tags, version, `capabilities`, `required`, `uses` (browser features) and `data` (what a reset clears) are in its registry descriptor; the built-in ones are listed in `ABOUT` in `js/byog-os-library.js`. A test fails when one is missing.
- Ask `OS.security.checkPermission(appId, cap, { path, write })` before a program uses files, the internet, the clipboard or opens others (`automation`); it combines `OS.grants` with the folder limits. Built-in programs start allowed, all others start with nothing; only `ABOUT` decides what is built in. Grants stay on the device.
- Folder limits are in `apps.paths` by node id, never by path: a renamed folder stays allowed. Terminal reaches files only through `OS.security.guardFS('terminal')`; paths from web apps go through `place()` and `may()`.
- A new list of what someone did needs an entry in `LISTS` in `js/byog-os-privacy.js`, and asks `OS.privacy.records(kind)` before it writes.
- Web apps: registry ids start with `web-`. They run in two nested frames with sandbox `allow-scripts allow-forms` and a strict CSP on the outer one; the CSP is what keeps an app from sending data out by navigating, so never drop a rule from `policy()` or add `allow-same-origin`, popups or top navigation. Every request goes through `OPS`, which checks the sender frame and `OS.grants` on the page's side. Package values are untrusted: use only what `clean()` returns.
- Web apps load from IndexedDB after the page: wait for `OS.webapps.ready`. They come and go while the desktop runs, so do not cache `OS.registry.list()`. They stay on the device; pins and favorites sync.
- Online apps: registry ids start with `net-`, the list is in `js/byog-os-online.js`. Add one only if it does its main job inside its window through an official embed or open data, never as a link out. Logos are official files, unchanged, in `img/icons/brands/` and `CREDITS.md`. `frame()` is the only place that may use `allow-same-origin`, and only for another host over https; never use it for files, games or web apps. Text from a service goes in as text or through `wikiNodes()`.
- Hosted apps: pinned copies of open-source apps, built by `python3 hosted-apps/build.py` into `out/` (not in git), served by the Worker `uiohjo-apps` at `apps.sueur.info` (files only). Never serve them from sueur.info itself: they would share its storage. The policy in `_headers` keeps them from contacting any other site; do not loosen it. Cloudflare builds it from `BYOG` on every push there (Workers Builds: path `hosted-apps`, build `python3 build.py`, deploy `npx wrangler deploy`), so a merge also releases the apps. Uploading from a Claude session does not work: its proxy replaces the upload pass.
- Pages of our own in `hosted-apps/pages/` (Code, EmulatorJS, js-dos) talk to their window only through `bridge.js` and `bridged()` in `js/byog-os-online.js`. Both sides check the sender's window and address; a page gets only the file a person picked. The site and the pages go live separately, so keep the messages compatible.
- `online.apps` syncs, permission does not: on a second device the app asks again.
- Answers in search: `parse()` decides what counts as a question; only those go online, half a second after the last key, and only once `search.online` is `on` (this device only, never in a backup). Never send anything else a person types into search. The amount in a currency question stays here. A search provider returns at once; a late answer calls `OS.search.refresh()`.
- Nothing asks the internet about weather before a person chose a place, or asked about one in search (`world.place`: this device only, rounded, never in a backup or the report). Holidays, weather and sun reach other parts through `OS.world` and `world:change`. `js/byog-theme.js` reads the sun times from `byog-os-sun`.
- People: only accepted friends see or reach each other, and the server checks that again for every request. Anything new that a friend can see needs its own switch, off by default. Names and file names from others go in as text; an incoming file goes through `OS.security.vet()` before it is kept, and leaves the server only after that. File bytes are streamed to R2, never read into the Worker's memory.
- Watch together steers YouTube's embed by messages, without YouTube's script. `follow()` moves the player, `decide()` finds out what the person did; a change to one needs the "watch together" test and a look at the other.
- Tests answer outside services with `outside()`; never let a test use the real ones.
- Marketplace: edit `apps/src/<id>/`, raise `version`, run `python3 apps/build.py`, add a new package to `sw.js`. The format is in `apps/README.md`. A test fails when a package does not match its source.
- Repair builds a program's window again, so `build()` must cope with running twice.
- Opening a file: `openNode` in `js/byog-os-apps.js` follows `mime.defaults` through `OS.registry.chosenFor(type, ext)`. Offer only programs whose `mimeTypes` cover the type; another one could overwrite the file.
- Passcode: a hash in `byog-os-passcode`, on this device only. Never make it a preference (restore points and sync would carry it). Locking hides and blocks every child of `body`; only `#byog-os-passcode` and `#byog-os-w10-lock` stay. It covers the screen and encrypts nothing.
- Files coming in go through `OS.security.vet(files)`, HTML that runs through `mayRun(node)`, new browser tabs through `openOutside(url)`. Show an HTML file with `OS.security.frame()`; never give a preview `allow-scripts`.
- A repeating job in the page registers with `OS.tasks.add()` and checks `OS.tasks.on(id)`.
- Account server: `/me` lists `features`; show a newer control only when its feature is there, because the site and the Worker go live separately. New tables go in their own additive `worker/schema-*.sql`, and the Worker must work without them (`hasDevices`).
- Recovery codes: the server keeps hashes only, the site shows a set once. Never store, sync, log or back them up. A 401 "You are not signed in." on any account request signs the page out (`ended()` in `js/byog-accounts.js`).
- Encryption: always through `OS.vault.seal()`/`open()`. Never store, sync or log a passphrase, a key or decrypted content; the header layout and the format of `.vault` files must keep opening old ones.
- Backup: new storage of something people made also belongs in `make()`, `read()` and `restore()` in `js/byog-os-backup.js`. A backup can come from anyone: `read()` checks every value, and permissions, `security.*`, sign-ins and the browser server's code never go in or come out.
- Sync belongs to one account at a time (`byog-os-sync-owner`). When the owner changes, everything remembered about the new account here is dropped, and the previous account's items are held (`rev: -1`), never uploaded. Removing them is always the person's choice (`askMove`, `OS.care.leave`).
- Wiping local data while signed in syncs as "deleted" and empties the account too. `OS.care.resetDevice()` signs out and cuts sync off first. An open game writes its save on page close, so stop it before clearing saves.
- A new IndexedDB database must be added to `DBS` in `js/byog-os-care.js`, or erase and the storage overview miss it. Never open a database just to look: that creates it empty and breaks its owner.
- A preference holding something people made (not a choice) belongs in `KEEP` there, or a settings reset deletes it.
- The report must stay free of usernames, file names and content.
- Dates and times on screen use `OS.time.locale()`, never `[]`.
- Apps in their own file get dialogs and downloads from `OS.appKit`.
- Pictures and sounds from Files are stored as `file:<node id>` (`lock.wallpaper`, `sound.custom`), so a rename keeps them.
- Sizes in rem follow the Accessibility sliders on the desktop; px sizes do not.
- `js/byog-os-studio.js` names its glossy icons as plain `'img/icons/glossy/x.svg'` strings; `offline/build.py` replaces those. Sound sets live in `sfx/glass` and `sfx/tap`.
- CSS `display` rules can override `[hidden]`. Check on screen, especially on phones.

- Terminal lines, file scripts, batch jobs and archives change files only through `__byogOSFilesOps.draft(FS, guard)`: work on the draft, show `changes()`, then `commit(label)`: all or nothing, one Undo. Never write to the VFS directly there.
- File scripts are lines of `OS.shell`, never JS. A command that reaches past the files must be added with `{ live: true }`, which scripts cannot use. A script asks before it leaves its folder; a preview is required before it, or a batch job, changes anything.
- Macros and menu actions sync and are untrusted: read them with `macros()`/`actions()`. A macro asks before its first run on a device and after any change; what was allowed (`automation.allowed`, `automation.folders`) never syncs or goes into a backup.
- Browser has two engines. With a browser server (`browser-server/`, run by the owner on their own machine, no npm packages) a tab is a picture from a real Chromium; without one it is an iframe with sandbox `allow-scripts allow-forms`. The connection code (address and key) stays on the device in `byog-os-browser-server-v1`: never sync, log or report it.
- Browser server: all of Chromium's traffic must go through `src/net.mjs` (blocks private addresses). `src/page.js` runs in every page in its own world; treat everything it sends as untrusted. Its messages arrive only while `Runtime.enable` is on. Changing a message means changing both sides, and the owner has to update the server.

- Saved workspaces: a window tells what it shows with `app.where()`, the argument its `onArg` takes; files are kept as ids. Workspaces and desktop styles only use existing window and dock settings (`SHELL`). A new desktop style goes in `STYLES`, without a brand name.
- `.layout.json` files are untrusted: only what `readLayout()` returns may be used.
- The crash log takes out quoted text, paths and addresses before it keeps anything. Write error messages with names in quotes, or they end up in it.
- The "file check" test measures frame time only when it does not run as a part (`1/3`): run `node tests/os.test.mjs 'file check'` alone after changing the index.
- The index worker is made from the source text of `engine()` and `boss()`: they cannot use anything from outside themselves. Content goes over in pieces, or the screen stutters. In search use the index only while `OS.index.fresh()`.
- The console in Developer Tools runs code only in its closed frame. Never run typed code in the page, and never give that frame a network or `allow-same-origin`.

## Adding a module

1. Add it to `index.html` (order matters) and `PRECACHE` in `sw.js`; bump `VERSION` in `sw.js`.
2. Rebuild offline: `python3 offline/build.py . offline/uiohjio-games-offline.html` (always pass both paths; needs network for fonts).
3. Test desktop, phone, offline from `file://`, and `?classic`.

## Tests

- Worker: `cd worker/dev && node test.mjs && node test-account-features.mjs && node test-desktop-sync.mjs && node test-devices-recovery.mjs && node test-people.mjs`
- Browser: `node tests/os.test.mjs [name filter] [part/parts]` (`'' 1/3`, `'' 2/3`, `'' 3/3` side by side are quickest; four at once overload a 4-core machine and timing tests then fail) (needs Playwright + Chromium; runs the real Worker in-process, no network). Rebuild the offline file first, or its tests fail. Add a test with every feature.
- Browser server: `cd browser-server && node test.mjs [name filter]` (`NO_SANDBOX=1` only when root, `CHROME=/path`). The site suite also runs it for the "Browser" tests.
- Setting `sessionStorage['byog-os-session'] = 'desktop'` before load skips boot and sign-in.
