# Setting up on Oracle's free server

For up to four people. You need about an hour, a computer with a terminal (Terminal on a Mac, PowerShell on Windows), and the Cloudflare account that manages `sueur.info`. Oracle moves its buttons around now and then, so names can differ a little.

The free offer is one Ampere A1 server with 2 OCPUs and 12 GB of memory. Oracle can stop a server that is hardly used for a week, and can change the offer. Nothing on sueur.info depends on this server, and the same steps from part 3 on work on any other Ubuntu server.

## 1. Make the server
1. Sign up at [oracle.com/cloud/free](https://www.oracle.com/cloud/free/). Oracle asks for a payment card to check who you are. **Choose the home region closest to all of you: it cannot be changed later**, and free servers only work there. Stay on the free account; do not upgrade.
2. In the menu, open **Compute, Instances**, then **Create instance**.
3. Image and shape:
   - **Change image**: Ubuntu, **Canonical Ubuntu 24.04** (not "Minimal").
   - **Change shape**: Ampere, **VM.Standard.A1.Flex**, with **2** OCPUs and **12** GB. It should say "Always Free-eligible".
4. Networking: let it create a new network with a **public** subnet, and turn on **Assign a public IPv4 address**.
5. SSH keys: **Generate a key pair for me**, then **Download private key**. You cannot download it later. Never send it to anyone.
6. Leave the disk as it is and choose **Create**.
7. When it is running, write down the **public IP address**.

**"Out of capacity"?** Oracle has no free server left there right now. Try another availability domain if your region has one, or try again later or the next day.

## 2. Open the door
1. On the server's page, open its **subnet**, then its **security list** (Default Security List).
2. **Add ingress rules**, with these values and nothing else changed:
   - Source CIDR: `0.0.0.0/0`
   - IP protocol: TCP
   - Destination port range: `80,443`
3. In Cloudflare, open `sueur.info`, **DNS**, **Add record**:
   - Type **A**, name `browser`, address: the public IP address
   - Proxy status: **DNS only** (grey cloud). This matters: the server gets its own certificate.

## 3. Install
1. Connect from your computer. Put in the name of the key file you downloaded and your server's address. On a Mac or Linux, lock the key file first:

   ```bash
   chmod 600 ~/Downloads/YOUR-KEY.key
   ```

   ```bash
   ssh -i ~/Downloads/YOUR-KEY.key ubuntu@YOUR-IP-ADDRESS
   ```

   The first time, answer `yes`. From here on, everything is typed in that window.
2. Fetch the browser server:

   ```bash
   git clone --depth 1 --filter=blob:none --sparse -b BYOG https://github.com/uiohjo/uiohjio-s-g-a-m-e-s.git uiohjo && cd uiohjo && git sparse-checkout set browser-server && cd browser-server
   ```

3. Run the setup with your address and a short name for each person (small letters and digits). Change the four names first:

   ```bash
   ./setup.sh browser.sueur.info name1 name2 name3 name4
   ```

   It installs Docker, builds the server, checks that Chromium's sandbox works, starts everything, sets up a weekly update, and shows one connection code for each person. The codes are shown only once, so keep the window open.
4. Open `https://browser.sueur.info` in a normal browser. It should say that the browser server is running.

## 4. Connect
Give each person their own code, privately: it works like a password. On sueur.info they open **Browser**, the menu (three dots), **Connect a server**, and paste it, once on each device.

Tell them that whoever runs the server can technically see what is opened there, so nobody should use it for banking.

## Later
These are typed on the server, in the folder `~/uiohjo/browser-server`.

- Another person, or a new code for someone (the old one stops working):

  ```bash
  sudo docker compose exec browser node src/keys.mjs add name5
  ```

- Take someone's access away:

  ```bash
  sudo docker compose exec browser node src/keys.mjs remove name5
  ```

- Chromium updates itself every Monday at 04:30 server time (UTC). To do it now:

  ```bash
  ./update.sh
  ```

- After a change to the browser server itself:

  ```bash
  git pull && ./update.sh
  ```

- Once a month, restart the server so Ubuntu's own updates take effect. It comes back by itself:

  ```bash
  sudo reboot
  ```

More than four at once: raise `MAX_PEOPLE` in the file `.env`, then run `sudo docker compose up -d`. With 2 cores it will be slow.

## If something is wrong
- **The address does not open.** Check the three things in part 2: ports 80 and 443, the right IP address, and the grey cloud. After fixing one, wait a few minutes. Then look at the certificate messages:

  ```bash
  sudo docker compose logs --tail 30 caddy
  ```

- **The address opens, but Browser does not connect.** Look here:

  ```bash
  sudo docker compose logs --tail 30 browser
  ```

- **Oracle writes that the server is idle, or stopped it.** Start it again on its page under Compute, Instances. If its IP address changed, change the DNS record. If it keeps happening, move to a paid server: part 2 point 3 and part 3 are the same there.

These messages contain no keys, so they are fine to share. Never share a connection code or the private key.
