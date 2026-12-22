Bing.

# uiohjio's games

A bring-your-own-game (BYOG) site with a full desktop built into the browser. You load your own HTML games, ZIPs or folders and play them in a locked-down sandbox. There's no built-in game library and nothing to download.

**Play it:** [sueur.info](https://sueur.info/) · [GitHub Pages mirror](https://uiohjo.github.io/uiohjio-s-g-a-m-e-s/)

## Features

- **Bring your own game:** open an `.html` file, a `.zip` or a whole folder, and it runs in a sandboxed frame (`allow-scripts allow-pointer-lock allow-popups`). Games can't reach the site's storage.
- **Uiohjo OS desktop:** a Windows 10-style desktop with a Start menu, taskbar, Action Center, lock screen, Explorer-style Files, Settings, a right-click menu, notifications and colorful icons.
- **Classic site:** the original single-page site if you'd rather skip the desktop.
- **Game shortcuts and saves:** pin games to the desktop, resume recent games, and back up your saves.
- **Accounts and sync:** sign in to sync settings, icons, files and shortcuts across devices. Large files are stored in the cloud, with up to 1 GB per account.
- **Music:** built-in background music plus Spotify controls.
- **Extras:** gamepad and touch support, theater mode, themes, accessibility options and a guide.

## Offline version

[Download the offline version](https://sueur.info/offline/uiohjio-games-offline.html) (about 48 MB), or use **Settings › Storage › Download offline version** on the site. It's one HTML file that has the whole site in it, including the music, video, fonts, icons and sounds, and it works with no internet. Sign-in, sync and Spotify need a connection, so they're off in that version.

## Repo layout

| Path | What's there |
| --- | --- |
| `index.html` | The site |
| `js/`, `css/` | Site scripts and styles (`byog-os*` is the desktop) |
| `img/`, `sfx/`, `audio/`, `video/` | Icons, wallpaper, sounds, music and video |
| `offline/` | The single-file offline build |
| `worker/` | Cloudflare Worker for the accounts backend |
| `callback/` | Spotify sign-in callback |

## Credits

- Icons: Microsoft Fluent Emoji and Fluent UI icons (MIT). See `img/icons/CREDITS.md`.
- Sound effects: [Kenney](https://kenney.nl/) (CC0).
- Fonts: Poppins and Syne from Google Fonts (SIL Open Font License).
- Default wallpaper: a photo by the site's owner.

### Preloaded backgrounds

Settings › Wallpaper has 20 preloaded backgrounds to choose from:

| # | File | Credit |
|---|------|--------|
| 1–11 | `img/wallpapers/wp01.jpg` – `wp11.jpg` | *Honkai: Star Rail* artwork — © All rights reserved by miHoYo / COGNOSPHERE PTE. LTD. (HoYoverse) |
| 12 | `img/wallpapers/wp12.jpg` | Art by Myles O'Malley ([@myles_omalley](https://www.instagram.com/myles_omalley/) on Instagram) |
| 13–16 | `img/wallpapers/wp13.jpg` – `wp16.jpg` | Photo by uiohjio |
| 17 | `img/wallpapers/wp17.jpg` | NASA astronaut Christina Koch peering out an Orion cabin window at Earth during Artemis II (April 2, 2026) — Credit: [NASA](https://www.nasa.gov/centers-and-facilities/johnson/artemis-ii-mission-milestones-an-image-and-video-recap/) (public domain) |
| 18–19 | `img/wallpapers/wp18.jpg` – `wp19.jpg` | Photo by uiohjio |
| 20 | `img/wallpapers/field.jpg` | Photo by uiohjio (default) |

*Honkai: Star Rail notice:* Other properties and any right, title, and interest thereof and therein (intellectual property rights included) not derived from *Honkai: Star Rail* belong to their respective owners.
