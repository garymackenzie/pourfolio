# Pourfolio

Your portfolio of pours: a self-hosted cellar for wine, beer and cider.

Photograph a label and Pourfolio reads it, then looks up the rest: ratings from critics and
community sites (with links to where each score came from), tasting notes, food pairings, the
producer and region, the drinking window, a typical price and where to re-order. It also tracks
which shelf of which fridge each bottle is on, and can recommend what to open from what you have.

It runs as one small container with a SQLite file, and installs to your phone's home screen.

## What it does

- **Scan a label** with your phone camera; check the details it read and save.
- **Research** each bottle with web search: ratings by source, pairings, origin, serving advice,
  drinking window, typical price and retailers in your country, checking your favourite shops first.
- **A drawing of your fridge**: say how many shelves and slots per shelf it has (and which shelves
  differ), and see every bottle in its slot. Racks that alternate neck-in and neck-out are drawn
  that way, and Champagne-shaped bottles take two slots.
- **Temperature zones and suggested slots**: mark which shelves run at which temperature and
  Pourfolio suggests where each bottle should go, and flags bottles sitting in the wrong zone.
- **A shared cellar**: everyone has a profile with their own ratings and notes, switched with one
  tap on a shared tablet. The history shows who added, moved, rated and poured what.
- **Pour one**: take a bottle out of stock and free its slot, rate it, leave a note.
- **Tried elsewhere**: record and rate something you had out, without adding it to stock.
- **Ask the sommelier**, two ways: "what should I open?" from your stock, and "what should I
  order?", which brings back bottles you have had and liked and searches for new ones matched to
  your household's ratings.
- Works for wine, beer, cider and anything else in a bottle or can, on a phone or an iPad.
- Your data stays on your server and can be downloaded as JSON from Settings.

Label scanning, research and the sommelier use the Claude API and need an Anthropic API key.
Without one, Pourfolio still works as a manual catalogue with photos.

## Run it

Pourfolio is one container. It needs one folder for its data and, optionally, an API key.
A ready-built image for Intel/AMD and ARM machines is published on every change to `main`:

```
ghcr.io/garymackenzie/pourfolio:latest
```

| Setting | Value |
|---|---|
| Port | `8080` in the container |
| Volume | a folder of yours mounted at `/data` (database and photos; back this up) |
| Environment | `ANTHROPIC_API_KEY`, and optionally `POURFOLIO_PASSWORD` |
| Health check | `GET /healthz` (built into the image) |

### Synology Container Manager

1. Create a folder for the data in File Station, for example `docker/pourfolio`.
2. In Container Manager, open **Registry**, choose **Settings**, **Add**, and add a registry
   named `ghcr` with the URL `https://ghcr.io`, then select it and choose **Use**.
3. Search for `garymackenzie/pourfolio`, download it and pick the `latest` tag.
4. In **Image**, select it and choose **Run**. Turn on auto-restart, then on the next page:
   - Port: a local port of your choice (say `8080`) to container port `8080`.
   - Volume: your `docker/pourfolio` folder mounted at `/data`, read/write.
   - Environment: add `ANTHROPIC_API_KEY` with your key (create one at
     https://platform.claude.com).
5. Open `http://<your-nas>:8080`.

To update by hand: download the `latest` tag again in **Registry**, then in **Container** choose
**Action**, **Reset** (your data is in the mounted folder, not the container). Or set up automatic
updates, below.

### Automatic updates

Every change merged to `main` is published as a new `latest` image. A small updater container,
[Watchtower](https://github.com/nicholas-fedor/watchtower) (the maintained fork), can run beside
Pourfolio, check for a new image every few minutes, and recreate the Pourfolio container with the
same port, volume and environment when one appears. Nothing on your network is opened to the
internet: the NAS only makes outgoing requests to the registry.

The Pourfolio image carries the label `com.centurylinklabs.watchtower.enable=true`, and the
settings below tell Watchtower to touch only labelled containers, so your other containers are
left alone.

On a Synology, in Container Manager:

1. In **Registry**, switch back to Docker Hub, search for `nickfedor/watchtower`, and download
   the `latest` tag.
2. In **Image**, select it and choose **Run**. Name it `watchtower` and turn on auto-restart.
3. Volume: choose **Add File** and map `/var/run/docker.sock` to `/var/run/docker.sock`. If the
   file picker will not offer it, use the SSH command below instead.
4. Environment:
   - `WATCHTOWER_LABEL_ENABLE` = `true` (only update labelled containers)
   - `WATCHTOWER_POLL_INTERVAL` = `300` (check every 5 minutes)
   - `WATCHTOWER_CLEANUP` = `true` (remove the old image after updating)
   - `TZ` = your time zone, for example `Europe/London`

Or over SSH, on a Synology or any other Docker host:

```bash
sudo docker run -d --name watchtower --restart unless-stopped -v /var/run/docker.sock:/var/run/docker.sock -e WATCHTOWER_LABEL_ENABLE=true -e WATCHTOWER_POLL_INTERVAL=300 -e WATCHTOWER_CLEANUP=true nickfedor/watchtower
```

Things to know:

- **The image must be pullable.** GitHub makes a new package private. Either make it public (on
  GitHub: your profile, **Packages**, `pourfolio`, **Package settings**, **Change visibility**),
  or give Watchtower a login: create a GitHub token with only the `read:packages` scope, put it
  in a Docker `config.json` with an entry for `ghcr.io`, mount that file at `/config.json` in the
  Watchtower container, and see Watchtower's registry documentation for the details.
- **Your data is safe across updates.** It lives in the mounted `/data` folder. When an update
  changes the database, Pourfolio first saves it as it was as a "before an update" backup, listed
  in Settings with the others.
- **Checking it worked.** Settings shows the build that is running. Watchtower's log (in
  Container Manager, **Container**, `watchtower`, **Log**) records each check and update.
- **Pinning a version.** To stop following `main`, run a fixed tag such as `sha-1a2b3c4` instead
  of `latest`; Watchtower only updates when the tag you run changes.
- Watchtower has access to the Docker socket, which is full control of Docker on the NAS. That is
  what lets it recreate containers; it is also why it is limited to labelled containers here.

### Any other Docker host

```bash
docker run -d --name pourfolio --restart unless-stopped -p 8080:8080 -v "$PWD/data:/data" -e ANTHROPIC_API_KEY=your-key ghcr.io/garymackenzie/pourfolio:latest
```

Or build from source with the included compose file: copy `.env.example` to `.env`, add your
key, and run `docker compose up -d --build`.

On your phone or tablet, open the address and use "Add to Home Screen".

### HTTPS and access from outside your home

Pourfolio speaks plain HTTP inside the container; something in front of it provides HTTPS. On a
Synology that is the built-in reverse proxy with a free Let's Encrypt certificate, which gives one
address, `https://something.synology.me`, that works at home and away.

First, in the Pourfolio container's environment, set:

- `POURFOLIO_PASSWORD` to a long password. Anyone opening the address is asked for it once per
  device and stays signed in for six months. After 8 wrong passwords an address is locked out
  for 15 minutes.
- `POURFOLIO_TRUST_PROXY` = `true`, so the lockout counts the visitor's address and not the
  reverse proxy's.

Then, in DSM:

1. **A name.** Control Panel, **External Access**, **DDNS**, **Add**. Choose Synology as the
   provider and pick a hostname, for example `yourname.synology.me`. Leave "Get a certificate
   from Let's Encrypt" ticked, which also creates the certificate. For a subdomain just for
   Pourfolio such as `wine.yourname.synology.me`, a wildcard certificate for `*.yourname.synology.me`
   is offered in Control Panel, **Security**, **Certificate**.
2. **The reverse proxy.** Control Panel, **Login Portal**, **Advanced**, **Reverse Proxy**,
   **Create**. Source: protocol HTTPS, your hostname, port `443`, and tick **Enable HSTS**.
   Destination: protocol HTTP, hostname `localhost`, the local port you gave the container
   (say `8080`).
3. **The certificate.** Control Panel, **Security**, **Certificate**, **Settings**, and choose the
   Let's Encrypt certificate for the reverse proxy entry you just made.
4. **The router.** Forward port `443` from the internet to the NAS. Forward port `80` too if you
   want DSM to renew the certificate by itself. Forward nothing else: not the container's own
   port and not DSM's.
5. Open `https://yourname.synology.me`, sign in, and add it to your home screen again from that
   address.

Once that works, use the HTTPS address everywhere, at home too. If it does not open from inside
your home network, your router does not loop back to itself: add the hostname to your router's
local DNS pointing at the NAS's local address.

Things to know:

- The password is the only thing between the internet and your cellar, so make it long. Profiles
  have no passwords of their own.
- To keep Pourfolio off the public internet entirely, use a private network such as Tailscale on
  the NAS and your phones instead of steps 1 to 4, and reach it over that. It is more private,
  but every phone needs the Tailscale app running.
- Scripts can still use HTTP basic auth with the username `pourfolio`.

## Configuration

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Enables scanning, research and the sommelier |
| `POURFOLIO_PASSWORD` | Optional shared password; each device signs in once. Set it before allowing access from outside |
| `POURFOLIO_TRUST_PROXY` | Set to `true` behind a reverse proxy, so wrong-password lockouts count the visitor's address |
| `POURFOLIO_MODEL` | Claude model to use, default `claude-opus-5-5` |
| `POURFOLIO_DATA` | Data folder, default `./data` (`/data` in Docker) |
| `PORT` | Default `8080` |
| `POURFOLIO_BACKUP_DIR` | Where automatic backups are kept, default `backups` inside the data folder |
| `POURFOLIO_BACKUP_HOURS` | Hours between automatic backups, default `24` |
| `POURFOLIO_BACKUP_KEEP` | How many automatic backups to keep, default `14` |

Set your country, currency and favourite shops in the app's Settings so prices and retailers are local.

Profiles have no passwords: they say who did what, they do not restrict access. Use
`POURFOLIO_PASSWORD` to keep the whole app private.

Each scan is one small vision request. Each research run is one request with up to eight web
searches, and is the main cost; it runs once when a bottle is added and again only if you ask.

## Backups

A backup is one zip file with the whole cellar: the database (bottles, ratings, history, fridge
layouts, settings) and every photo.

- **Download a backup** and **Restore from a file** are in Settings. Restoring replaces
  everything, after first saving the cellar as it was as a "before a restore" backup, so a
  mistaken restore can be undone from the same screen.
- **Automatic backups** are made every 24 hours while the app is running and the newest 14 are
  kept. They are listed in Settings, where each can be downloaded or restored.
- **Before an update** changes the database, a copy of it as it was is saved automatically (the
  newest 3 are kept).
- A backup from an older version of Pourfolio restores into a newer one; the reverse is refused.

Automatic backups live in `backups` inside the data folder, which is the same disk as the cellar.
To protect against that disk failing, mount a folder from another drive into the container
(for example at `/backups`) and set `POURFOLIO_BACKUP_DIR=/backups`, or include the data folder
in your NAS's own backup job (Hyper Backup on a Synology).

## Develop

```bash
npm install
npm run dev
```

The web app is on http://localhost:5173 and proxies to the API on port 8080.
`npm test` runs the database tests, `npm run typecheck` checks both halves, and
`npm run build && npm start` runs the production build.

- `server/` Hono API, SQLite via better-sqlite3, Claude calls in `server/ai.ts`
- `client/` React app built with Vite
- `shared/` types, plus the slot, zone and suggestion logic used by both

The database schema is versioned: add a new entry to `MIGRATIONS` in `server/db.ts` to change it.

## Licence

Apache 2.0, see `LICENSE`.
