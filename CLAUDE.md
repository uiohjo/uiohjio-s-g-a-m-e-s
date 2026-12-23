# Uiohjo OS: working notes

Bring-your-own-game site plus a browser desktop. Static HTML/CSS/JS, no framework, no build step for the live site.

- Primary branch: `BYOG`. GitHub Pages serves the live site (https://sueur.info/) from it, so **a push to BYOG is a production release**. Work on a feature branch; merge only with the owner's OK.
- Approved scope: https://uiohjo-os-master-roadmap-and-ntei.pages.grok.bot/ (123 features, M3-M11). Expand a milestone's section to see its spec. It loads its content in an iframe, so use a real browser, not curl.
- Order of authority: roadmap for future features, source code for what exists, README/DESIGN for intent (both predate M2-M6).
- Status: M1-M6 shipped (`a8f5b22`). M7 step 0 (tests, fixes) and step 1 (F1-F3 notifications, `js/byog-os-notify.js`) are done on the feature branch. Next: `js/byog-os-themes.js` (G1, G2, G5), then F4-F7, the other G items, F8-F9, and G9-G10 last.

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
| `OS.registry` | `js/byog-os-registry.js` |
| `OS.keys` | `js/byog-os-keys.js` |
| `OS.a11y` + tokens | `js/byog-os-a11y.js`, `css/byog-os-tokens.css` |
| `OS.wm` | `js/byog-os-wm.js` |
| `OS.desktop` (icons, wallpaper modes, widgets, layouts) | `js/byog-os-desktop-env.js` |
| `OS.launcher` (dock, Start, badges) | `js/byog-os-launcher.js` |
| `OS.search` | `js/byog-os-search.js` |
| `OS.notify` (history, app rules, focus modes) | `js/byog-os-notify.js`, `css/byog-os-notify.css` |
| `OS.history`, file operations | `js/byog-os-files-ops.js` |

- `js/byog-os.js`: boot, sign-in, shell, `notify()`, flyouts, theme application. `js/byog-os-apps.js`: VFS and built-in apps, including Settings. `js/byog-os-win10.js`: observer-driven overlay (Settings categories, quick actions, lock screen, color icons).
- `js/byog-os-sync.js` syncs all `accountSynced` prefs as ONE item, last writer wins. Keep it small: store VFS references, never images or audio.

## Traps

- An unknown pref *key* survives an older client; an unknown *enum value* is dropped and the loss syncs back. Add new keys instead of widening existing enums such as `theme`.
- `sync` also sends `localStorage['byog-theme']` (resolved light/dark). An automatic mode must not sync its resolved value.
- An unset `theme` renders Windows blue; an explicit `'pink'` renders pink. They are different states.
- Asset paths built at runtime in JS break in the offline file unless `offline/build.py` embeds them.
- Wallpaper: `desktop.wallpaperMode` draws a layer over the picture. Anything that sets a picture must also set the mode to `preset`.
- New app icons need a `[data-w10i="<app id>"]` rule in `css/byog-os-win10.css`, or they render blank.
- Send notifications with `OS.notify.push({ appId, title, body, priority, actions })`. History is device-only on purpose; rules and focus modes sync.
- `--os-muted` is for dark surfaces. Panels that follow the light theme need `--w10-muted`.
- CSS `display` rules can override `[hidden]`. Check on screen, especially on phones.

## Adding a module

1. Add it to `index.html` (order matters) and `PRECACHE` in `sw.js`; bump `VERSION` in `sw.js`.
2. Rebuild offline: `python3 offline/build.py . offline/uiohjio-games-offline.html` (always pass both paths; needs network for fonts).
3. Test desktop, phone, offline from `file://`, and `?classic`.

## Tests

- Worker: `cd worker/dev && node test.mjs && node test-account-features.mjs && node test-desktop-sync.mjs`
- Browser: `node tests/os.test.mjs [name filter]` (needs Playwright + Chromium; runs the real Worker in-process, no network). Rebuild the offline file first, or its tests fail. Add a test with every feature.
- Setting `sessionStorage['byog-os-session'] = 'desktop'` before load skips boot and sign-in.
