# Pourfolio

Your portfolio of pours: a self-hosted cellar for wine, beer, cider and spirits.

Photograph a label and Pourfolio reads it, then looks up the rest: ratings from critics and
community sites (with links to where each score came from), tasting notes, food pairings, the
producer and region, the drinking window, a typical price and where to re-order. It also tracks
which shelf of which fridge each bottle is on, and can recommend what to open from what you have.

It runs as one small container with a SQLite file, and installs to your phone's home screen.

## What it does

- **Scan a label** with your phone camera, front and back if you like. Pourfolio reads what is
  printed, looks up what the labels leave out, and colours each field by where it came from so
  you know what to check before saving. Labels are read in the background, so you can scan a
  whole case one bottle after another and check them when they are ready.
- **Scan a barcode** instead, which is quicker for beer and supermarket wine. Photograph the
  barcode (or type its number) and Pourfolio looks it up in [Open Food Facts](https://world.openfoodfacts.org),
  a free public database. Only the barcode number is sent, it works without an Anthropic API
  key and uses no API credit. If the product is not there, scan the label or enter it by hand.
- **Special bottles** can be marked as such, with the reason. They carry a banner, the app asks
  before one is opened, and the sommelier keeps them for occasions that deserve them.
- **Rate it later.** A bottle finished without a rating waits at the top of the cellar for two
  weeks after it was opened, for each person who has not rated it.
- **Research** each bottle with web search: ratings by source, pairings, origin, serving advice,
  drinking window, typical price and retailers in your country, checking your favourite shops first.
- **A drawing of your fridge**: say how many shelves and slots per shelf it has (and which shelves
  differ), and see every bottle in its slot. Racks that alternate neck-in and neck-out are drawn
  that way, and Champagne-shaped bottles take two slots.
- **Temperature zones and suggested slots**: mark which shelves run at which temperature and
  Pourfolio suggests where each bottle should go, and flags bottles sitting in the wrong zone.
- **A shared cellar**: everyone has a profile with their own ratings and notes, switched with one
  tap on a shared tablet. The history shows who added, moved, rated, opened and finished what.
- **Open one**: take a bottle out of stock and free its slot, rate it, leave a note.
- **Open bottles** stay at the top of the cellar, on every device, until someone marks them
  finished: who opened each and when, with a nudge once one has been open longer than it keeps
  (about three days, less for sparkling). Rate it at the first glass, while it is open, or when
  it is finished.
- **Tried elsewhere**: record and rate something you had out, without adding it to stock.
- **Ask the sommelier**, two ways: "what should I open?" from your stock, and "what should I
  order?", which brings back bottles you have had and liked and searches for new ones matched to
  your household's ratings.
- Works for wine, beer, cider, spirits and anything else in a bottle or can, on a phone or an iPad. Spirits get their own fields (age statement, cask or finish) and skip the ones that only suit wine.
- Ideas for you on the Ask page: what your ratings say you like, what to open next, and what to buy because of it, checking your favourite shops for stock and offers. Written on request, or every week if you switch that on.
- Re-read labels (Settings): when a new version can record something it could not before, go back over the photos of bottles you already have and fill in what is missing, without overwriting anything you entered.
- Your data stays on your server and can be downloaded as JSON from Settings.

Label scanning, research and the sommelier use the Claude API and need an Anthropic API key.
Without one, Pourfolio still works as a manual catalogue with photos.

## Run it

Pourfolio is one container. It needs one folder for its data. An Anthropic API key, for the
AI features, is added afterwards in Settings.
A ready-built image for Intel/AMD and ARM machines is published on every change to `main`:

```
ghcr.io/garymackenzie/pourfolio:latest
```

| Setting | Value |
|---|---|
| Port | `8080` in the container |
| Volume | a folder of yours mounted at `/data` (database and photos; back this up) |
| Environment | none needed; optionally `POURFOLIO_PASSWORD` and the settings below |
| Health check | `GET /healthz` (built into the image) |

### Start it

```bash
docker run -d --name pourfolio --restart unless-stopped -p 8080:8080 -v "$PWD/data:/data" ghcr.io/garymackenzie/pourfolio:latest
```

Then open `http://<your-server>:8080`, and on a phone or tablet use "Add to Home Screen".
To turn on label scanning, research and the sommelier, create an API key at
https://platform.claude.com and paste it into Settings.

Anything that runs containers works the same way: give it the image, the port, the volume and
the environment from the table above. To build from source instead, copy `.env.example` to
`.env`, add your key, and run `docker compose up -d --build`.

To update by hand, pull `latest` again and recreate the container; your data is in the mounted
folder, not the container.

Step-by-step notes for particular hosts: [Synology](docs/synology.md).

### Automatic updates

Every change merged to `main` is published as a new `latest` image. A small updater container,
[Watchtower](https://github.com/nicholas-fedor/watchtower) (the maintained fork), can run beside
Pourfolio, check for a new image every few minutes, and recreate the Pourfolio container with the
same port, volume and environment when one appears. Nothing on your network is opened to the
internet: the server only makes outgoing requests to the registry.

```bash
docker run -d --name watchtower --restart unless-stopped -v /var/run/docker.sock:/var/run/docker.sock -e WATCHTOWER_LABEL_ENABLE=true -e WATCHTOWER_POLL_INTERVAL=300 -e WATCHTOWER_CLEANUP=true nickfedor/watchtower
```

| Setting | Meaning |
|---|---|
| `/var/run/docker.sock` mounted at the same path | lets Watchtower recreate containers |
| `WATCHTOWER_LABEL_ENABLE=true` | only update containers labelled for it |
| `WATCHTOWER_POLL_INTERVAL=300` | check every 5 minutes |
| `WATCHTOWER_CLEANUP=true` | remove the old image after updating |

The Pourfolio image already carries the label `com.centurylinklabs.watchtower.enable=true`, so
with these settings Watchtower updates Pourfolio and leaves your other containers alone.

Things to know:

- **The image must be pullable.** GitHub makes a new package private. Either make it public (on
  GitHub: your profile, **Packages**, `pourfolio`, **Package settings**, **Change visibility**),
  or give Watchtower a login: create a GitHub token with only the `read:packages` scope, put it
  in a Docker `config.json` with an entry for `ghcr.io`, mount that file at `/config.json` in the
  Watchtower container, and see Watchtower's registry documentation for the details.
- **Your data is safe across updates.** It lives in the mounted `/data` folder. When an update
  changes the database, Pourfolio first saves it as it was as a "before an update" backup, listed
  in Settings with the others.
- **Checking it worked.** Settings shows the build that is running and when it was built, to the
  minute, and says whether a newer version has been released (it asks GitHub when you open
  Settings, or when you press "Check now"). Watchtower's log records each check and update.
- **Pinning a version.** To stop following `main`, run a fixed tag such as `sha-1a2b3c4` instead
  of `latest`; Watchtower only updates when the tag you run changes.
- Watchtower has access to the Docker socket, which is full control of Docker on that machine.
  That is what lets it recreate containers; it is also why it is limited to labelled containers.

### HTTPS and access from outside your home

Pourfolio can serve HTTPS itself; no reverse proxy is needed. Choose where the certificate
comes from:

**A free Let's Encrypt certificate**, fetched and renewed automatically. You need a domain name
that points at your home (your own, or one from a dynamic DNS service), and ports 443 and 80
forwarded on your router to the container.

```bash
docker run -d --name pourfolio --restart unless-stopped -p 443:8080 -p 80:8000 -v "$PWD/data:/data" -e POURFOLIO_TLS_DOMAIN=wine.example.com -e POURFOLIO_PASSWORD=a-long-password ghcr.io/garymackenzie/pourfolio:latest
```

Let's Encrypt checks you control the name by fetching a file over plain HTTP on port 80, so
that port must reach the container from the internet, both the first time and at each renewal.
The certificate is kept in the data folder and renewed a month before it runs out. If it cannot
be fetched, the log and `http://<your-server>/` say why, and Pourfolio tries again every hour.

**A certificate you supply**, for example from your own certificate authority, or one another
tool keeps renewed. Mount the files and point at them:

```bash
docker run -d --name pourfolio --restart unless-stopped -p 443:8080 -p 80:8000 -v "$PWD/data:/data" -v "$PWD/certs:/certs:ro" -e POURFOLIO_TLS_CERT=/certs/fullchain.pem -e POURFOLIO_TLS_KEY=/certs/privkey.pem -e POURFOLIO_PASSWORD=a-long-password ghcr.io/garymackenzie/pourfolio:latest
```

When the files are replaced, Pourfolio picks up the new certificate within a minute, without a
restart.

With either, in the container:

| Port | What it serves |
|---|---|
| `8080` | the app, over HTTPS |
| `8000` | plain HTTP: Let's Encrypt's checks, and a redirect to HTTPS for everything else |

Things to know:

- **Set `POURFOLIO_PASSWORD`** before forwarding ports. Anyone opening the address is asked for
  it once per device and stays signed in for six months; after 8 wrong passwords an address is
  locked out for 15 minutes. It is the only thing between the internet and your cellar, since
  profiles have no passwords of their own, so make it long.
- **Use the HTTPS address everywhere**, at home too, and add it to your home screen from that
  address. If it does not open from inside your home network, your router does not loop back
  to itself: add the name to your local DNS pointing at the server's local address.
- **Ports 443 and 80 already taken** on that machine? Publish different host ports and have the
  router forward 443 and 80 to them. The outside ports must be 443 and 80 for Let's Encrypt; a
  supplied certificate works on any port.
- Settings shows the certificate in use and when it runs out.
- If you would rather put a reverse proxy in front, leave the TLS settings off and set
  `POURFOLIO_TRUST_PROXY=true` so wrong-password lockouts count the visitor's address.
- To keep Pourfolio off the public internet entirely, put the server and your phones on a
  private network such as Tailscale or WireGuard, with a supplied certificate if you want HTTPS.

## Configuration

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Optional alternative to entering the key in Settings; a key saved in Settings wins |
| `POURFOLIO_PASSWORD` | Optional shared password; each device signs in once. Set it before allowing access from outside |
| `POURFOLIO_TLS_DOMAIN` | Serve HTTPS with a Let's Encrypt certificate for this domain name |
| `POURFOLIO_TLS_EMAIL` | Optional contact address given to Let's Encrypt |
| `POURFOLIO_TLS_CERT`, `POURFOLIO_TLS_KEY` | Serve HTTPS with this certificate (full chain) and key file instead |
| `POURFOLIO_HTTP_PORT` | Plain-HTTP port used alongside HTTPS, default `8000` |
| `POURFOLIO_ACME_DIRECTORY` | Certificate authority to ask: default Let's Encrypt, `staging` for its test service, or any ACME directory URL |
| `POURFOLIO_TRUST_PROXY` | Set to `true` behind a reverse proxy, so wrong-password lockouts count the visitor's address |
| `POURFOLIO_MODEL` | Claude model to use, default `claude-sonnet-5-5`. `claude-opus-5-5` is more capable and costs about twice as much per call; Settings shows what the last 30 days used |
| `POURFOLIO_BARCODE_API` | Where barcodes are looked up, default `https://world.openfoodfacts.org`. Change it only to use a mirror of Open Food Facts |
| `POURFOLIO_DATA` | Data folder, default `./data` (`/data` in Docker) |
| `PORT` | Default `8080` (HTTPS when a TLS setting is on) |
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
- The Anthropic API key is not in backups or exports. It lives in `anthropic.key` in the data
  folder; re-enter it in Settings after restoring onto a new machine.
- A backup from an older version of Pourfolio restores into a newer one; the reverse is refused.

Automatic backups live in `backups` inside the data folder, which is the same disk as the cellar.
To protect against that disk failing, mount a folder from another drive into the container
(for example at `/backups`) and set `POURFOLIO_BACKUP_DIR=/backups`, or include the data folder
in whatever already backs up that machine.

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
