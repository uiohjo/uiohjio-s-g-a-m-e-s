# BYOG accounts API (Cloudflare Worker + D1)

First backend feature: username/password accounts. Nothing here is deployed.
The front end (`byog-accounts.js`) stays switched off until `ACCOUNTS_API`
at the top of that file is set to this Worker's address.

## Files
- `src/index.js` - the Worker (signup, login, logout, me, health)
- `schema.sql` - D1 tables (users, sessions, auth_attempts)
- `wrangler.toml` - Worker + D1 config (database id still a placeholder)
- `dev/local-server.mjs` - runs the same Worker code on Node with SQLite standing in for D1
- `dev/test.mjs` - API tests
- `dev/d1-shim.mjs` - the tiny D1 stand-in used by the two scripts above

## API
All paths also work with an `/api` prefix (for a `sueur.info/api/*` route).

| Method | Path | Body | Result |
|---|---|---|---|
| POST | /signup | {username, password} | 201 {user} + session cookie; 409 if taken |
| POST | /login | {username, password} | 200 {user} + cookie; 401 wrong; 429 locked |
| POST | /logout | {} | 200, session deleted server-side, cookie cleared |
| GET | /me | - | 200 {user} or {user: null} |
| GET | /health | - | 200 {ok: true} |
| GET | /sessions | - | 200 {sessions: [{id, name, createdAt, lastSeen, current}]} |
| POST | /sessions/revoke | {id} | 200; ends one other session of this user |
| GET | /recovery | - | 200 {total, left, createdAt} |
| POST | /recovery/create | {password} | 200 {codes}: 10 one-time codes, shown once; cancels the old set |
| POST | /recover | {username, code, newPassword} | 200 {user} + cookie; 401 wrong or used; 429 too many tries |

`src/index.js` starts with the full list. `/me` also gives `features`, so the site knows what this server offers.

## Security choices
- Passwords: PBKDF2-SHA256, 100,000 iterations (the most Workers allows), 16-byte random salt per user. Only `pbkdf2-sha256$iter$salt$hash` is stored.
- Usernames: 3-20 of A-Z a-z 0-9 _ -, unique ignoring case. Passwords 8-200 chars. No email.
- Sessions: 32 random bytes in a `byog_session` cookie, `HttpOnly; Secure; SameSite=Strict; Path=/`, 30 days (SESSION_DAYS). The database stores only a SHA-256 of the token. Logout deletes the row; expired rows are refused and deleted.
- Same-site deployment: the API is meant to live at `api.sueur.info` (same site as `sueur.info`), so the Strict cookie is first-party and is not hit by third-party cookie blocking. A route at `sueur.info/api/*` also works.
- CORS/CSRF: only origins in ALLOWED_ORIGINS get credentialed CORS. Every POST must carry an allowed Origin and a JSON content type, otherwise 403/415. Sandboxed games send `Origin: null`, so they cannot sign in, sign out, or read /me.
- Abuse limits: 5 failed sign-ins per username per 15 min, 30 failed sign-ins per IP per 15 min (429 + Retry-After), 10 new accounts per IP per hour. Unknown usernames still run a hash so timing does not reveal which names exist. For more protection, add a Cloudflare WAF rate-limiting rule or Turnstile later.

- Signed-in devices: only the browser and system name and the time of last use (written at most once an hour). No IP address, version or location.
- Recovery codes: 80 random bits each, stored as SHA-256. Using one is a single conditional update, so it works once. It sets a new password and ends every session. Tries are limited per network, not per username, so nobody can keep a person out.

## People (`schema-people.sql`)
- Friends: a request is one row, a friendship a row each way, a block a row of the blocker. Someone blocked is not told.
- Presence: the desktop checks in (`/people/sync`); unchanged presence is written at most every 45 seconds. "Appear offline" is applied on the server.
- Files: `/people/send` announces one, `/people/upload` streams it to R2 (`t/<id>`, 64 MB each, 200 MB waiting per person). It is deleted when accepted, declined or taken back, when the friendship ends, or after 7 days. Whoever runs the server could read a waiting file.
- Watch rooms: the state of the video and when it was set. A change based on an old `rev` is refused. A room ends with its host.

## Updating the live server
Needs the owner's OK each time. Signed-in devices and recovery codes went live this way on 2026-12-23.
1. Download the live Worker's code and keep it. Compare it with the last released `src/index.js`; if they differ, stop and find out why.
2. Run any new `schema-*.sql` on the live D1 database first. They only add tables.
3. Replace the Worker's code only (`PUT /accounts/{id}/workers/scripts/byog-accounts/content`). Keep its live variables and bindings; do not deploy `wrangler.toml` from here, which is incomplete.
4. Check `/health`, `/me` (its `features`) and that the settings are the same. For some seconds the earlier code can still answer. Then release the site.
To undo: put the saved code back. Added tables can stay; an earlier Worker ignores them.

## Run locally (Node 22.5+, no npm install)
```
node worker/dev/test.mjs                      # API tests
node worker/dev/test-devices-recovery.mjs     # signed-in devices and recovery codes
node worker/dev/test-people.mjs               # friends, files, watching together
node worker/dev/local-server.mjs 8787         # API on http://localhost:8787 (data in worker/dev/local.sqlite)
python3 -m http.server 8080                   # site on http://localhost:8080 (from the repo root)
```
Then temporarily set `var ACCOUNTS_API = 'http://localhost:8787';` in byog-accounts.js (do not commit that).
ALLOWED_ORIGINS defaults to http://localhost:8080 and http://127.0.0.1:8080 for the local server.
With wrangler installed, `npx wrangler d1 execute byog-accounts --local --file=schema.sql` then `npx wrangler dev` runs it in the real Workers runtime
(put `ALLOWED_ORIGINS=http://localhost:8080` in a `.dev.vars` file).

## Deploy later (needs Max's Cloudflare account)
1. `npx wrangler login` with the Cloudflare account that has the sueur.info zone.
2. `npx wrangler d1 create byog-accounts` and paste the id into `wrangler.toml`.
3. `npx wrangler d1 execute byog-accounts --remote --file=schema.sql`
4. Uncomment the `api.sueur.info` custom-domain route in `wrangler.toml`, and check ALLOWED_ORIGINS lists the exact address the site is opened at.
5. `npx wrangler deploy` (from this worker folder), then check https://api.sueur.info/health.
6. Set `ACCOUNTS_API = 'https://api.sueur.info'` in byog-accounts.js and push the site.
Workers Free and D1 Free cover this. The site must be served over HTTPS from an origin listed in ALLOWED_ORIGINS.
