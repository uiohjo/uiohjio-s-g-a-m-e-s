# How uiohjio's games was built, and why

This guide is for anyone looking in on the site who wants to understand what it is, the ideas behind it, and the rules it's built on. For a quick overview, see the [README](README.md).

## 1. What the site is

uiohjio's games is a **bring-your-own-game (BYOG)** site. You bring the games, as an HTML file, a ZIP or a folder, and the site gives them a safe, comfortable place to run. It started as a single-page game site (the "classic site") and grew a full desktop environment, **Uiohjo OS**, that runs in the browser tab.

It ships with no game library on purpose. There's no catalog, no downloads and no hosted games. The site is the console, and you supply the cartridges. That keeps the site small and legally clean, and it puts the user in control of what they play.

## 2. Core principles

These rules shaped every decision. Anyone changing the site should keep them.

1. **Safety comes first: games run in a strict sandbox.** Every game runs in an iframe with exactly `sandbox="allow-scripts allow-pointer-lock allow-popups"`. `allow-same-origin` is never added. Without it, a game can't read the site's storage, accounts or saves. Games are never opened outside that sandboxed frame.
2. **Changes only add, they never remove.** New work builds on the original code rather than replacing it. The classic site still exists next to the desktop, and old features keep working.
3. **The site is BYOG only.** Requests for a built-in library, game downloads, movies or similar were turned down on purpose.
4. **No AI-generated art or audio.** Icons, sounds and images come from openly licensed sources and are credited. Hand-written CSS and simple SVG are fine. Even synthesized browser beep sounds were avoided in favor of real recorded sound effects.
5. **No borrowed branding.** The desktop *feels* like Windows 10 but never uses Microsoft's name, logo, wallpapers or product icons. Ideas taken from other web-OS projects (NautilusOS, Cherri, GUST) were rebuilt from scratch, without their names or branding.
6. **Nothing shady.** No proxy or unblocker browsers, no tab cloaking, and no fake school pages. Those ideas were rejected.
7. **Keep it lean.** The site is static files plus one small backend. There's no framework, no build step for the live site, and only plain JavaScript and CSS.

## 3. How it grew

Roughly in order:

1. **Classic site.** The original page has the game launcher, background music (Wii U-style menu tracks), Spotify controls, a hidden video easter egg, themes and quality-of-life scripts (`js/byog-*.js`), such as gamepad support, touch controls, theater mode, wake lock, save backups, recent games and an accessibility panel.
2. **Uiohjo OS.** A desktop in the browser, chosen at boot: *Uiohjo OS* or *Classic site (no desktop)*. It has windows, a taskbar, a Start menu and built-in apps (Files, Settings, a calculator, a terminal and more), with the site's account as the login.
3. **Game shortcuts.** Games can be pinned to the desktop and Start menu like installed apps.
4. **Accounts and sync.** Signed-in users get their settings, icons, files and shortcuts synced across devices.
5. **Bigger storage.** Large files moved to cloud object storage, so each account gets 1 GB and files up to about 64 MB. The site is sized for a handful of accounts (about 5).
6. **Windows 10 look.** The first desktop felt "Linux-like", so it was reworked in two rounds to feel like Windows 10, as described in section 4.
7. **Personal wallpaper.** The owner's own field photo became the default desktop and lock screen background.
8. **Offline version.** The whole site, packed into one HTML file that runs with no internet.

## 4. Design direction: the desktop

The goal is that using the desktop should *feel* like using a Windows 10 PC, not like a Linux desktop wearing a Windows skin. Feedback that drove this:

- "It looks very Linux like." This led to a flat dark taskbar, square windows and a blue accent.
- "It just feels like a windows skin for linux." This led to a second, deeper round that changed behavior, not just looks.
- "The icons are a big part of it." This led to full-color icons everywhere instead of monochrome glyphs.

What makes it feel right:

| Area | Choice |
| --- | --- |
| Taskbar | Dark, 40px, Start button, search box, pinned apps, two-line clock and a notifications button on the right |
| Start menu | A–Z app list with letter headers, live-style tiles (including wide tiles), a power flyout and a visible close button |
| Windows | Flat and square, with the app icon in the title bar and a red hover on the close button |
| Lock screen | Big clock first, then a centered sign-in |
| Files | Explorer-style, with tabs, breadcrumbs, search, a navigation pane, and Large icons, Details and List views |
| Settings | A home grid of categories, like Windows 10 Settings |
| Action Center | Quick action tiles (including a Night light overlay) and toasts in the bottom-right corner |
| Desktop menu | Right-click for View, Sort by, Refresh, New, Display settings and Personalize |
| Type and color | A Segoe-style system font stack and the classic blue accent `#0078d7` by default |

The desktop is built in `js/byog-os.js` and `css/byog-os.css`. The Windows 10 layer sits on top in `js/byog-os-win10.js` and `css/byog-os-win10.css`, so it adds to the original desktop instead of rewriting it. Phones get the same desktop, with touch-friendly spacing and a gap at the top of the Start menu.

## 5. How the parts fit together

- **Front end:** static `index.html`, `css/` and `js/`, hosted on GitHub Pages from this repo's BYOG branch, with `sueur.info` in front of it.
- **Accounts backend:** a Cloudflare Worker at `api.sueur.info` (source in `worker/`) with a D1 database for accounts and desktop items and an R2 bucket for large files. Sessions last 30 days. Only the site's own domains may call it.
- **Sync rules:** up to 2,000 items and 200 shortcuts per account, and 1 GB in total. Big items go to R2 automatically.
- **Music:** local background tracks in `audio/`, plus Spotify through its official sign-in (`callback/`).
- **Offline build:** `offline/build.py` turns the whole site into one HTML file, `offline/uiohjio-games-offline.html`. It inlines every script and stylesheet, embeds the images, sounds, music, video and fonts, and turns off the service worker and network-only features (sign-in, sync and Spotify). The download link in Settings › Storage hides itself when you're already in the offline file.

## 6. Ideas considered and turned down

These ideas came up and were deliberately not built, so they don't need to be proposed again:

- Sharing games by link, leaderboards, and rooms for playing together
- AirPlay or screen sharing, and pause or slow-motion for games
- A game-making studio and "living portal" style features
- A built-in game library or downloads, movies, AI image generation and slot machines
- Proxy browsers, tab cloaking and fake school pages
- Apple Music (it was built, then removed)

## 7. Guidelines for future changes

- Keep the iframe sandbox exactly as it is.
- Add to the existing code instead of replacing it, and keep the classic site working.
- Use only openly licensed art and sound, credit it in `img/icons/CREDITS.md` or the README, and never use AI-generated assets.
- Keep the Windows 10 feel without Microsoft branding.
- Treat backend changes (database migrations, Worker deploys, storage) as production changes that need the owner's OK.
- On phones, check that panels actually disappear on screen, not just that they're marked hidden, because CSS display rules can override `[hidden]`.
- After a big change, rebuild the offline file with `python3 offline/build.py . offline/uiohjio-games-offline.html` so it stays complete.
