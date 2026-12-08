import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import type { Bottle, BottleInput, Location, Pour, Research, Settings } from "../shared/types.js";

export const DATA_DIR = path.resolve(process.env.POURFOLIO_DATA ?? "data");
export const PHOTO_DIR = path.join(DATA_DIR, "photos");
fs.mkdirSync(PHOTO_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, "pourfolio.db"));
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

db.exec(`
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
`);

// A research job cannot survive a restart, so anything left pending is stale.
db.prepare(
  "UPDATE bottles SET research_status = 'error', research_error = 'Interrupted by a restart. Try again.' WHERE research_status = 'pending'",
).run();

type Row = Record<string, unknown>;

function toBottle(r: Row): Bottle {
  return {
    ...(r as unknown as Bottle),
    varietals: JSON.parse((r.varietals as string) || "[]"),
    research: r.research ? (JSON.parse(r.research as string) as Research) : null,
  };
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
  my_rating: (v) => {
    const n = int(v);
    return n == null ? null : Math.min(5, Math.max(1, n));
  },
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
    return (db.prepare("SELECT * FROM bottles ORDER BY created_at DESC, id DESC").all() as Row[]).map(toBottle);
  },
  get(id: number): Bottle | null {
    const r = db.prepare("SELECT * FROM bottles WHERE id = ?").get(id) as Row | undefined;
    return r ? toBottle(r) : null;
  },
  create(input: BottleInput): Bottle {
    const values = coerce(input);
    if (!values.name) throw new Error("A bottle needs a name.");
    const cols = Object.keys(values);
    const info = db
      .prepare(`INSERT INTO bottles (${cols.join(",")}) VALUES (${cols.map((c) => "@" + c).join(",")})`)
      .run(values);
    return this.get(Number(info.lastInsertRowid))!;
  },
  update(id: number, input: BottleInput): Bottle | null {
    const values = coerce(input);
    if ("name" in values && !values.name) throw new Error("A bottle needs a name.");
    const cols = Object.keys(values);
    if (cols.length) {
      db.prepare(
        `UPDATE bottles SET ${cols.map((c) => `${c} = @${c}`).join(",")}, updated_at = datetime('now') WHERE id = @id`,
      ).run({ ...values, id });
    }
    return this.get(id);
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
  /** Take one bottle out of stock and log the pour. */
  pour(id: number, rating: number | null, note: string): Bottle | null {
    const tx = db.transaction(() => {
      const b = this.get(id);
      if (!b) return null;
      db.prepare("UPDATE bottles SET quantity = MAX(quantity - 1, 0), updated_at = datetime('now') WHERE id = ?").run(id);
      db.prepare("INSERT INTO pours (bottle_id, rating, note) VALUES (?, ?, ?)").run(id, rating, note);
      if (rating != null) db.prepare("UPDATE bottles SET my_rating = ? WHERE id = ?").run(rating, id);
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
  return {
    name,
    kind: KINDS.includes(input.kind as string) ? input.kind! : "fridge",
    shelves: Math.min(40, Math.max(1, int(input.shelves) ?? 1)),
  };
}

export const locations = {
  list(): Location[] {
    return db.prepare("SELECT * FROM locations ORDER BY id").all() as Location[];
  },
  create(input: Partial<Location>): Location {
    const v = cleanLocation(input);
    const info = db.prepare("INSERT INTO locations (name, kind, shelves) VALUES (@name, @kind, @shelves)").run(v);
    return { id: Number(info.lastInsertRowid), ...v } as Location;
  },
  update(id: number, input: Partial<Location>): Location {
    const v = cleanLocation(input);
    db.prepare("UPDATE locations SET name = @name, kind = @kind, shelves = @shelves WHERE id = @id").run({ ...v, id });
    // Bottles on a shelf that no longer exists stay in the location, unshelved.
    db.prepare("UPDATE bottles SET shelf = NULL WHERE location_id = ? AND shelf > ?").run(id, v.shelves);
    return { id, ...v } as Location;
  },
  remove(id: number) {
    db.prepare("UPDATE bottles SET shelf = NULL WHERE location_id = ?").run(id);
    db.prepare("DELETE FROM locations WHERE id = ?").run(id);
  },
};

export const settings = {
  get(): Settings {
    const rows = db.prepare("SELECT key, value FROM settings").all() as { key: string; value: string }[];
    const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
    return { country: map.country ?? "", currency: map.currency ?? "" };
  },
  set(input: Partial<Settings>): Settings {
    const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    if (input.country != null) put.run("country", str(input.country));
    if (input.currency != null) put.run("currency", str(input.currency).toUpperCase().slice(0, 3));
    return this.get();
  },
};
