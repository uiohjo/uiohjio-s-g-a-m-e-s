# Web apps for Uiohjo OS

An app is one web page with everything in it: no other files, no scripts from elsewhere. It runs in a closed frame without access to the desktop, your files, the account or other sites.

## Try your own

Open Storefront, choose **Made for Uiohjo**, then **Install from file** and pick a single `.html` page. For a name, icon, permissions and updates, make a package:

```json
{
  "format": "uiohjo-app-1",
  "id": "my-app",
  "name": "My App",
  "version": "1.0",
  "author": "You",
  "description": "What it does, in one sentence.",
  "shelf": "Tools",
  "tags": ["math"],
  "capabilities": ["files", "web", "clipboard", "notifications"],
  "icon": "data:image/png;base64,...",
  "w": 440, "h": 470,
  "html": "<!doctype html>..."
}
```

- `id`: 2 to 40 lowercase letters, digits and dashes. `version`: numbers with dots. `shelf`: Games, Media, Work or Tools.
- `capabilities`: list only what the app needs. The person is asked the first time it is used, and can say no.
- `icon`: PNG, WebP, JPEG or SVG as a base64 data URL, up to 90 KB.
- Instead of `html`, a package on a web address may have `"entry": "app.html"` (same site) and `"sha256"` of that file.
- **Install from link** needs an `https://` address that lets other sites read it (CORS). Uiohjo OS looks there again for a higher `version` when the person checks for updates.

## What an app can use

- `localStorage` with `getItem`, `setItem`, `removeItem`, `clear`, `key` and `length`: up to 1 MB, kept in this browser.
- `uiohjo.files.open({ types: ['txt'] })`: the person picks a file. Gives `{ name, text }`, `{ name, dataUrl }`, or `null`.
- `uiohjo.files.save(name, textOrDataUrl)`: saves into `/Documents/Apps/<app name>`, replacing a file of the same name. Gives `{ path }`. With `{ folder: path }` as a third argument it saves into a folder the person added for the app.
- `uiohjo.files.list()`: the folders the app may use, `[{ path, change }]`: its own, and those added on its page in Storefront. `uiohjo.files.list(path)`: `[{ name, path, folder }]`. `uiohjo.files.read(path)`: a file in them, like `open`.
- `uiohjo.copy(text)`: puts text on the clipboard (`clipboard`). Call it from a click.
- `uiohjo.notify(title, body)`: at most one every three seconds, while the app is open.
- `uiohjo.can.web`: whether it may use the internet (`https:` and `wss:` connections, pictures and media).
- `uiohjo.theme` (`{ mode, accent, onAccent }`) and `uiohjo.onTheme(fn)`. Also set as `data-theme`, `--accent` and `--on-accent` on the page.

Requests give promises, which fail when the person says no. Not available: other scripts, frames, popups, `alert`, downloads, `eval`, IndexedDB and cookies.

## The marketplace

`src/<id>/` holds `app.json`, `app.html` and `icon.svg`. Raise `version`, then run `python3 apps/build.py`: it writes the packages and `catalog.json` with the SHA-256 of each. Add a new package to `PRECACHE` in `sw.js`, and its icon to `img/icons/CREDITS.md`. Publishing happens with the site.
