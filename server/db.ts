import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { fits, isSparkling } from "../shared/placement.js";
import type { Bottle, BottleInput, Event, Location, Placement, Pour, Research, Settings, User, UserRating, Zone } from "../shared/types.js";

export const DATA_DIR = path.resolve(process.env.POURFOLIO_DATA ?? "data");
export const PHOTO_DIR = path.join(DATA_DIR, "photos");
fs.mkdirSync(PHOTO_DIR, { recursive: true });

export const DB_FILE = path.join(DATA_DIR, "pourfolio.db");

// Schema changes are numbered and applied once each; the count lives in SQLite's user_version.
const MIGRATIONS: string[] = [
  `
CREATE TABLE IF NOT EXISTS locations (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fridge',
  shelves INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS bottles (
  id INTEGER PRIMARY KEY,
  category TEXT NOT NULL DEFAULT 'wine',
  name TEXT NOT NULL,
  producer TEXT NOT NULL DEFAULT '',
  vintage INTEGER,
  style TEXT NOT NULL DEFAULT '',
  varietals TEXT NOT NULL DEFAULT '[]',
  region TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  abv REAL,
  volume_ml INTEGER,
  quantity INTEGER NOT NULL DEFAULT 1,
  price_paid REAL,
  currency TEXT NOT NULL DEFAULT '',
  purchased_from TEXT NOT NULL DEFAULT '',
  purchased_at TEXT NOT NULL DEFAULT '',
  reorder_url TEXT NOT NULL DEFAULT '',
  location_id INTEGER REFERENCES locations(id) ON DELETE SET NULL,
  shelf INTEGER,
  notes TEXT NOT NULL DEFAULT '',
  my_rating INTEGER,
  photo TEXT NOT NULL DEFAULT '',
  research TEXT,
  research_status TEXT NOT NULL DEFAULT 'none',
  research_error TEXT NOT NULL DEFAULT '',
  researched_at TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS pours (
  id INTEGER PRIMARY KEY,
  bottle_id INTEGER NOT NULL REFERENCES bottles(id) ON DELETE CASCADE,
  poured_at TEXT NOT NULL DEFAULT (datetime('now')),
  rating INTEGER,
  note TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`,
  `
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE,
  colour TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE ratings (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bottle_id INTEGER NOT NULL REFERENCES bottles(id) ON DELETE CASCADE,
  rating INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, bottle_id)
);
CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  user_name TEXT NOT NULL DEFAULT '',
  bottle_id INTEGER REFERENCES bottles(id) ON DELETE SET NULL,
  bottle_name TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  detail TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE placements (
  id INTEGER PRIMARY KEY,
  bottle_id INTEGER NOT NULL REFERENCES bottles(id) ON DELETE CASCADE,
  location_id INTEGER NOT NULL REFERENCES locations(id) ON DELETE CASCADE,
  shelf INTEGER NOT NULL,
  slot INTEGER NOT NULL,
  UNIQUE (location_id, shelf, slot)
);
ALTER TABLE pours ADD COLUMN user_id INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bottles ADD COLUMN added_by INTEGER REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE bottles ADD COLUMN slot_width INTEGER NOT NULL DEFAULT 1;
ALTER TABLE locations ADD COLUMN slots INTEGER NOT NULL DEFAULT 0;
ALTER TABLE locations ADD COLUMN shelf_slots TEXT NOT NULL DEFAULT '{}';
ALTER TABLE locations ADD COLUMN alternating INTEGER NOT NULL DEFAULT 1;
ALTER TABLE locations ADD COLUMN zones TEXT NOT NULL DEFAULT '[]';
UPDATE bottles SET slot_width = 2 WHERE lower(style) LIKE '%spark%' OR lower(style) LIKE '%champ%';
`,
];
function open(): Database.Database {
  const d = new Database(DB_FILE);
  d.pragma("journal_mode = WAL");
  d.pragma("foreign_keys = ON");
  const applied = d.pragma("user_version", { simple: true }) as number;
  if (applied > MIGRATIONS.length) {
    d.close();
    throw new Error("This database was made by a newer version of Pourfolio. Update Pourfolio to open it.");
  }
  MIGRATIONS.slice(applied).forEach((sql, i) => {
    d.transaction(() => {
      d.exec(sql);
      d.pragma(`user_version = ${applied + i + 1}`);
    })();
  });
  // A research job cannot survive a restart, so anything left pending is stale.
  d.prepare(
    "UPDATE bottles SET research_status = 'error', research_error = 'Interrupted by a restart. Try again.' WHERE research_status = 'pending'",
  ).run();
  return d;
}

let db = open();

/** Whole-database operations, for backup and restore. */
export const database = {
  schemaVersion: MIGRATIONS.length,
  /** Write a consistent copy of the live database to a file. */
  snapshot: (dest: string) => db.backup(dest).then(() => undefined),
  /** Replace the live database with another SQLite file, upgrading it if it is from an older version. */
  replaceWith(file: string) {
    db.close();
    const previous = `${DB_FILE}.replaced`;
    fs.renameSync(DB_FILE, previous);
    for (const ext of ["-wal", "-shm"]) fs.rmSync(DB_FILE + ext, { force: true });
    try {
      fs.copyFileSync(file, DB_FILE);
      db = open();
      fs.rmSync(previous, { force: true });
    } catch (err) {
      // Put the old database back rather than leave the app without one.
      fs.rmSync(DB_FILE, { force: true });
      for (const ext of ["-wal", "-shm"]) fs.rmSync(DB_FILE + ext, { force: true });
      fs.renameSync(previous, DB_FILE);
      db = open();
      throw err;
    }
  },
  counts: () => db.prepare("SELECT (SELECT COUNT(*) FROM bottles) AS bottles, (SELECT COALESCE(SUM(quantity), 0) FROM bottles) AS in_stock").get() as { bottles: number; in_stock: number },
};

type Row = Record<string, unknown>;

function toBottle(r: Row, ratings: UserRating[] = []): Bottle {
  const { my_rating: _legacy, ...rest } = r;
  return {
    ...(rest as unknown as Bottle),
    varietals: JSON.parse((r.varietals as string) || "[]"),
    research: r.research ? (JSON.parse(r.research as string) as Research) : null,
    ratings,
  };
}

function ratingsFor(bottleId?: number): Map<number, UserRating[]> {
  const rows = (
    bottleId == null
      ? db.prepare("SELECT * FROM ratings ORDER BY user_id").all()
      : db.prepare("SELECT * FROM ratings WHERE bottle_id = ? ORDER BY user_id").all(bottleId)
  ) as (UserRating & { bottle_id: number })[];
  const map = new Map<number, UserRating[]>();
  for (const { bottle_id, ...r } of rows) map.set(bottle_id, [...(map.get(bottle_id) ?? []), r]);
  return map;
}

// Columns a client may write, with how each value is coerced before storage.
const str = (v: unknown) => (v == null ? "" : String(v).trim());
const num = (v: unknown) => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const int = (v: unknown) => {
  const n = num(v);
  return n == null ? null : Math.round(n);
};
const WRITABLE: Record<keyof BottleInput, (v: unknown) => unknown> = {
  category: (v) => (["wine", "beer", "cider", "other"].includes(v as string) ? v : "wine"),
  name: str,
  producer: str,
  vintage: int,
  style: str,
  varietals: (v) => JSON.stringify(Array.isArray(v) ? v.map(str).filter(Boolean) : []),
  region: str,
  country: str,
  abv: num,
  volume_ml: int,
  quantity: (v) => Math.max(0, int(v) ?? 1),
  price_paid: num,
  currency: (v) => str(v).toUpperCase(),
  purchased_from: str,
  purchased_at: str,
  reorder_url: str,
  location_id: int,
  shelf: int,
  notes: str,
  slot_width: (v) => (int(v) === 2 ? 2 : 1),
  photo: (v) => path.basename(str(v)),
};

function coerce(input: BottleInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(WRITABLE) as (keyof BottleInput)[]) {
    if (key in input) out[key] = WRITABLE[key](input[key]);
  }
  return out;
}

export const bottles = {
  list(): Bottle[] {
    const ratings = ratingsFor();
    return (db.prepare("SELECT * FROM bottles ORDER BY created_at DESC, id DESC").all() as Row[]).map((r) =>
      toBottle(r, ratings.get(r.id as number)),
    );
  },
  get(id: number): Bottle | null {
    const r = db.prepare("SELECT * FROM bottles WHERE id = ?").get(id) as Row | undefined;
    return r ? toBottle(r, ratingsFor(id).get(id)) : null;
  },
  create(input: BottleInput, userId: number | null = null): Bottle {
    const values = coerce(input);
    if (!values.name) throw new Error("A bottle needs a name.");
    if (!("slot_width" in values)) values.slot_width = isSparkling(String(values.style ?? "")) ? 2 : 1;
    values.added_by = userId;
    const cols = Object.keys(values);
    const info = db
      .prepare(`INSERT INTO bottles (${cols.join(",")}) VALUES (${cols.map((c) => "@" + c).join(",")})`)
      .run(values);
    return this.get(Number(info.lastInsertRowid))!;
  },
  update(id: number, input: BottleInput): Bottle | null {
    const values = coerce(input);
    if ("name" in values && !values.name) throw new Error("A bottle needs a name.");
    const before = this.get(id);
    if (!before) return null;
    const cols = Object.keys(values);
    if (cols.length) {
      db.prepare(
        `UPDATE bottles SET ${cols.map((c) => `${c} = @${c}`).join(",")}, updated_at = datetime('now') WHERE id = @id`,
      ).run({ ...values, id });
    }
    const after = this.get(id)!;
    // A bottle that changed width may no longer fit where it was; fewer bottles need fewer slots.
    if (after.slot_width !== before.slot_width) db.prepare("DELETE FROM placements WHERE bottle_id = ?").run(id);
    placements.trim(id, after.quantity);
    return after;
  },
  remove(id: number): string {
    const photo = (db.prepare("SELECT photo FROM bottles WHERE id = ?").get(id) as { photo?: string } | undefined)?.photo;
    db.prepare("DELETE FROM bottles WHERE id = ?").run(id);
    return photo ?? "";
  },
  setResearchStatus(id: number, status: Bottle["research_status"], error = "") {
    db.prepare("UPDATE bottles SET research_status = ?, research_error = ? WHERE id = ?").run(status, error, id);
  },
  saveResearch(id: number, research: Research) {
    db.prepare(
      "UPDATE bottles SET research = ?, research_status = 'done', research_error = '', researched_at = datetime('now') WHERE id = ?",
    ).run(JSON.stringify(research), id);
  },
  /** Take one bottle out of stock, free its slot and log the pour. */
  pour(id: number, userId: number | null, rating: number | null, note: string, placementId?: number): Bottle | null {
    const tx = db.transaction(() => {
      const b = this.get(id);
      if (!b) return null;
      db.prepare("UPDATE bottles SET quantity = MAX(quantity - 1, 0), updated_at = datetime('now') WHERE id = ?").run(id);
      db.prepare("INSERT INTO pours (bottle_id, user_id, rating, note) VALUES (?, ?, ?, ?)").run(id, userId, rating, note);
      if (rating != null && userId != null) ratings.set(userId, id, rating, note);
      if (placementId != null) db.prepare("DELETE FROM placements WHERE id = ? AND bottle_id = ?").run(placementId, id);
      placements.trim(id, Math.max(b.quantity - 1, 0));
      return this.get(id);
    });
    return tx();
  },
  pours(id: number): Pour[] {
    return db.prepare("SELECT * FROM pours WHERE bottle_id = ? ORDER BY poured_at DESC, id DESC").all(id) as Pour[];
  },
};

const KINDS = ["fridge", "rack", "cellar", "shelf", "other"];
function cleanLocation(input: Partial<Location>) {
  const name = str(input.name);
  if (!name) throw new Error("A location needs a name.");
  const shelves = Math.min(40, Math.max(1, int(input.shelves) ?? 1));
  const cap = (v: unknown) => Math.min(30, Math.max(0, int(v) ?? 0));
  const shelf_slots: Record<string, number> = {};
  for (const [k, v] of Object.entries(input.shelf_slots ?? {})) {
    const shelf = int(k);
    if (shelf != null && shelf >= 1 && shelf <= shelves && v !== null && String(v) !== "") shelf_slots[String(shelf)] = cap(v);
  }
  const zones: Zone[] = (Array.isArray(input.zones) ? input.zones : [])
    .map((z) => ({ name: str(z.name), from: int(z.from) ?? 1, to: int(z.to) ?? shelves, temp_c: num(z.temp_c) ?? NaN }))
    .filter((z) => Number.isFinite(z.temp_c) && z.from >= 1 && z.to >= z.from)
    .map((z) => ({ ...z, to: Math.min(z.to, shelves) }));
  return {
    name,
    kind: KINDS.includes(input.kind as string) ? input.kind! : "fridge",
    shelves,
    slots: cap(input.slots),
    shelf_slots,
    alternating: input.alternating !== false,
    zones,
  };
}
const toLocation = (r: Row): Location => ({
  ...(r as unknown as Location),
  shelf_slots: JSON.parse(r.shelf_slots as string),
  zones: JSON.parse(r.zones as string),
  alternating: Boolean(r.alternating),
});
const locationRow = (v: ReturnType<typeof cleanLocation>) => ({
  ...v,
  shelf_slots: JSON.stringify(v.shelf_slots),
  zones: JSON.stringify(v.zones),
  alternating: v.alternating ? 1 : 0,
});

export const locations = {
  list(): Location[] {
    return (db.prepare("SELECT * FROM locations ORDER BY id").all() as Row[]).map(toLocation);
  },
  get(id: number): Location | null {
    const r = db.prepare("SELECT * FROM locations WHERE id = ?").get(id) as Row | undefined;
    return r ? toLocation(r) : null;
  },
  create(input: Partial<Location>): Location {
    const v = cleanLocation(input);
    const info = db
      .prepare(
        "INSERT INTO locations (name, kind, shelves, slots, shelf_slots, alternating, zones) VALUES (@name, @kind, @shelves, @slots, @shelf_slots, @alternating, @zones)",
      )
      .run(locationRow(v));
    return this.get(Number(info.lastInsertRowid))!;
  },
  update(id: number, input: Partial<Location>): Location {
    const v = cleanLocation(input);
    db.prepare(
      "UPDATE locations SET name = @name, kind = @kind, shelves = @shelves, slots = @slots, shelf_slots = @shelf_slots, alternating = @alternating, zones = @zones WHERE id = @id",
    ).run({ ...locationRow(v), id });
    // Bottles on a shelf that no longer exists stay in the location, unshelved.
    db.prepare("UPDATE bottles SET shelf = NULL WHERE location_id = ? AND shelf > ?").run(id, v.shelves);
    // Slots that no longer exist give their bottles back to the unslotted tray.
    const l = this.get(id)!;
    const all = placements.list();
    for (const p of all.filter((x) => x.location_id === id)) {
      if (!fits(l, p.shelf, p.slot, placements.widthOf(p.bottle_id), all, placements.widthOf, p.id)) {
        db.prepare("DELETE FROM placements WHERE id = ?").run(p.id);
      }
    }
    return l;
  },
  remove(id: number) {
    db.prepare("UPDATE bottles SET shelf = NULL WHERE location_id = ?").run(id);
    db.prepare("DELETE FROM locations WHERE id = ?").run(id);
  },
};

export const placements = {
  list(): Placement[] {
    return db.prepare("SELECT * FROM placements ORDER BY location_id, shelf, slot").all() as Placement[];
  },
  widthOf(bottleId: number): number {
    return (db.prepare("SELECT slot_width FROM bottles WHERE id = ?").get(bottleId) as { slot_width: number } | undefined)?.slot_width ?? 1;
  },
  /** Put one bottle in a slot, or move an existing placement there. */
  put(input: { id?: number; bottle_id: number; location_id: number; shelf: number; slot: number }): Placement {
    const b = bottles.get(input.bottle_id);
    const l = locations.get(input.location_id);
    if (!b || !l) throw new Error("No such bottle or location.");
    const all = this.list();
    if (!fits(l, input.shelf, input.slot, b.slot_width, all, this.widthOf, input.id)) {
      throw new Error(b.slot_width === 2 ? "A wide bottle needs two free slots side by side." : "That slot is taken.");
    }
    if (input.id != null) {
      db.prepare("UPDATE placements SET location_id = ?, shelf = ?, slot = ? WHERE id = ? AND bottle_id = ?").run(
        input.location_id, input.shelf, input.slot, input.id, b.id,
      );
    } else {
      if (all.filter((p) => p.bottle_id === b.id).length >= b.quantity) throw new Error("Every bottle of this is already in a slot.");
      input.id = Number(
        db.prepare("INSERT INTO placements (bottle_id, location_id, shelf, slot) VALUES (?, ?, ?, ?)").run(b.id, l.id, input.shelf, input.slot)
          .lastInsertRowid,
      );
    }
    return db.prepare("SELECT * FROM placements WHERE id = ?").get(input.id) as Placement;
  },
  remove(id: number): Placement | null {
    const p = db.prepare("SELECT * FROM placements WHERE id = ?").get(id) as Placement | undefined;
    db.prepare("DELETE FROM placements WHERE id = ?").run(id);
    return p ?? null;
  },
  /** Keep at most `quantity` placements for a bottle, dropping the most recent first. */
  trim(bottleId: number, quantity: number) {
    db.prepare(
      "DELETE FROM placements WHERE bottle_id = ? AND id NOT IN (SELECT id FROM placements WHERE bottle_id = ? ORDER BY id LIMIT ?)",
    ).run(bottleId, bottleId, quantity);
  },
};

const COLOURS = ["#c23a5e", "#e0a93f", "#6aa9bf", "#8fbf6a", "#b58ad6", "#e58a5a"];

export const users = {
  list(): User[] {
    return db.prepare("SELECT id, name, colour FROM users ORDER BY id").all() as User[];
  },
  get(id: number): User | null {
    return (db.prepare("SELECT id, name, colour FROM users WHERE id = ?").get(id) as User | undefined) ?? null;
  },
  create(nameInput: unknown): User {
    const name = str(nameInput).slice(0, 30);
    if (!name) throw new Error("A profile needs a name.");
    const existing = this.list();
    if (existing.some((u) => u.name.toLowerCase() === name.toLowerCase())) throw new Error(`There is already a profile called ${name}.`);
    const id = Number(
      db.prepare("INSERT INTO users (name, colour) VALUES (?, ?)").run(name, COLOURS[existing.length % COLOURS.length]).lastInsertRowid,
    );
    if (existing.length === 0) {
      // Everything recorded before profiles existed belongs to the first person.
      db.prepare("INSERT INTO ratings (user_id, bottle_id, rating) SELECT ?, id, my_rating FROM bottles WHERE my_rating IS NOT NULL").run(id);
      db.prepare("UPDATE pours SET user_id = ? WHERE user_id IS NULL").run(id);
      db.prepare("UPDATE bottles SET added_by = ? WHERE added_by IS NULL").run(id);
    }
    return this.get(id)!;
  },
};

export const ratings = {
  set(userId: number, bottleId: number, rating: number, note: string) {
    db.prepare(
      `INSERT INTO ratings (user_id, bottle_id, rating, note) VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, bottle_id) DO UPDATE SET rating = excluded.rating,
         note = CASE WHEN excluded.note = '' THEN note ELSE excluded.note END, updated_at = datetime('now')`,
    ).run(userId, bottleId, Math.min(5, Math.max(1, Math.round(rating))), note);
  },
  clear(userId: number, bottleId: number) {
    db.prepare("DELETE FROM ratings WHERE user_id = ? AND bottle_id = ?").run(userId, bottleId);
  },
};

export const events = {
  log(userId: number | null, action: Event["action"], bottle: Pick<Bottle, "id" | "name" | "producer"> | null, detail = "") {
    const user = userId == null ? null : users.get(userId);
    const name = bottle ? [bottle.producer, bottle.name].filter(Boolean).join(" ") : "";
    db.prepare("INSERT INTO events (user_id, user_name, bottle_id, bottle_name, action, detail) VALUES (?, ?, ?, ?, ?, ?)").run(
      user?.id ?? null, user?.name ?? "", bottle?.id ?? null, name, action, detail,
    );
  },
  list(bottleId?: number, limit = 100): Event[] {
    return (
      bottleId == null
        ? db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT ?").all(limit)
        : db.prepare("SELECT * FROM events WHERE bottle_id = ? ORDER BY id DESC LIMIT ?").all(bottleId, limit)
    ) as Event[];
  },
};

export const settings = {
  get(): Settings {
    const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return { country: map.country ?? "", currency: map.currency ?? "", shops: map.shops ?? "" };
  },
  set(input: Partial<Settings>): Settings {
    const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    if (input.country != null) put.run("country", str(input.country));
    if (input.currency != null) put.run("currency", str(input.currency).toUpperCase().slice(0, 3));
    if (input.shops != null) put.run("shops", str(input.shops).slice(0, 300));
    return this.get();
  },
};
