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

## Run it with Docker

```bash
cp .env.example .env
```

Put your Anthropic API key in `.env` (create one at https://platform.claude.com), then:

```bash
docker compose up -d --build
```

Open `http://<your-server>:8080`. The database and photos live in `./data`; back that folder up.

On your phone, open the same address and use "Add to Home Screen". The camera works over plain
HTTP on your home network. If you expose Pourfolio beyond it, put it behind HTTPS and set
`POURFOLIO_PASSWORD` (the username is `pourfolio`).

## Configuration

| Variable | Purpose |
|---|---|
| `ANTHROPIC_API_KEY` | Enables scanning, research and the sommelier |
| `POURFOLIO_PASSWORD` | Optional shared password (HTTP basic auth, username `pourfolio`) |
| `POURFOLIO_MODEL` | Claude model to use, default `claude-opus-5-5` |
| `POURFOLIO_DATA` | Data folder, default `./data` (`/data` in Docker) |
| `PORT` | Default `8080` |

Set your country, currency and favourite shops in the app's Settings so prices and retailers are local.

Profiles have no passwords: they say who did what, they do not restrict access. Use
`POURFOLIO_PASSWORD` to keep the whole app private.

Each scan is one small vision request. Each research run is one request with up to eight web
searches, and is the main cost; it runs once when a bottle is added and again only if you ask.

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
