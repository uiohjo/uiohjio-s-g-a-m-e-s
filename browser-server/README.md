# Browser server

Runs a real Chromium for the desktop's Browser. The server loads the page and sends its picture and sound to the Browser window; clicks, typing and files go back. Because the page never runs inside sueur.info, every site opens, also those that refuse to be shown in another page.

Nothing here is part of the live site. Without a server, Browser uses its simple view.

## What you need
- A computer that stays on, with [Docker](https://docs.docker.com/engine/install/). Linux is best; a rented server or a PC at home both work. As a rough guide, allow 2 processor cores and 1 to 2 GB of memory for each person using it at the same time.
- An address for it, such as `browser.sueur.info`. It must be https, which both ways below take care of.

## Set it up
**On Oracle's free server, or any fresh Ubuntu server with its own address:** follow [ORACLE.md](ORACLE.md). A script (`setup.sh`) does most of it, including weekly updates. The steps below are the long way, for everything else.

1. Copy this folder to the computer and open a terminal in it.
2. Make a file named `.env` with your address: `DOMAIN=browser.sueur.info`
3. Choose one way to make it reachable.

   **A computer at home: Cloudflare Tunnel.** No ports to open. In the Cloudflare dashboard, under Zero Trust, Networks, Tunnels, create a tunnel, choose Docker, and copy the token. Give it a public hostname with your address and the service `http://browser:8790`. Add `TUNNEL_TOKEN=...` to `.env`, then:

   ```bash
   docker compose --profile tunnel up -d --build
   ```

   **A rented server with its own address.** Point the DNS name at the server (in Cloudflare: "DNS only"), open ports 80 and 443, then:

   ```bash
   docker compose --profile web up -d --build
   ```

4. Make a key for each person. Names use letters and digits:

   ```bash
   docker compose exec browser node src/keys.mjs add max
   ```

5. On the desktop, open Browser, then the menu (three dots), then **Connect a server**, and paste the code. Do this once on each device.

`node src/keys.mjs list` shows the keys. `remove max` takes one away; add `--data` to delete that person's browser data as well.

## Settings (in `.env`)
| Name | Start value | What it does |
| --- | --- | --- |
| `MAX_PEOPLE` | 3 | How many people can use it at the same time |
| `IDLE_MINUTES` | 5 | How long a browser keeps running after its window is closed. Tabs come back later either way |
| `MEMORY` | 4g | The most memory all browsers may use together |
| `ORIGINS` | sueur.info, www.sueur.info | The sites whose desktop may connect |

## Updating
If you used `setup.sh`, this happens every Monday, and `./update.sh` does it right away. Otherwise:

Chromium gets security fixes often. Do this every week or two, and always after news of a Chromium problem:

```bash
docker compose build --pull --no-cache browser
```
```bash
docker compose --profile tunnel up -d
```

(Use `--profile web` if that is your way.)

## Safety
- A connection needs a key. Keys are 192 random bits; the server keeps only their fingerprints. A code works like a password: do not post it.
- Everyone has their own Chromium with their own cookies. Whoever runs the server can technically see what is opened there, so do not use it for banking.
- Every connection goes through `src/net.mjs`, which refuses addresses inside your network and the server itself. Do not remove it: without it a page could reach your router.
- Chromium's own sandbox is on, and the program runs without root or extra rights. It needs `seccomp=unconfined`, because Docker's standard filter blocks the calls that sandbox is made of. Never set `NO_SANDBOX`; that is only for the tests.
- Give keys only to people you trust: what they do on the web comes from your internet address.

## Limits
- Protected video (Netflix and the like), cameras, microphones and video calls do not work.
- Some sites show extra "are you human" checks. Google sometimes refuses to sign in.
- Files are limited to 64 MB, tabs to 20 each. Sites that ask for a password in a browser pop-up (HTTP sign-in) do not work.
- Moving pictures need roughly 8 Mbit/s or more. If you play a lot of video through a Cloudflare Tunnel, check that Cloudflare's terms allow it for your plan.

## If it does not work
```bash
docker compose logs browser
```
- "Chromium did not start": the computer may forbid the calls the sandbox needs. On Ubuntu 23.10 or later, try `sudo sysctl kernel.apparmor_restrict_unprivileged_userns=0`.
- Opening your address in a normal browser should say "The Uiohjo browser server is running."

## For developers
`node test.mjs` needs Node 22, Chromium (`CHROME=/path`) and, for sound, PulseAudio. There are no npm packages. The message format is in `Session.command` and `Session.event` (`src/session.mjs`); the other side is `js/byog-os-browser.js`.
