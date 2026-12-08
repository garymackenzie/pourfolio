import Database from "better-sqlite3";
import { MIGRATIONS } from "./migrations.js";
import fs from "node:fs";
import path from "node:path";
import { fits, isSparkling } from "../shared/placement.js";
import type { Bottle, BottleInput, Event, Location, Placement, Pour, Research, Settings, User, UserRating, Zone, Insights, AiUsage, AiUsageSummary, Scan, WishlistInput, WishlistItem } from "../shared/types.js";
import { CATEGORIES, type Category } from "../shared/types.js";

export const DATA_DIR = path.resolve(process.env.POURFOLIO_DATA ?? "data");
export const PHOTO_DIR = path.join(DATA_DIR, "photos");
fs.mkdirSync(PHOTO_DIR, { recursive: true });

export const DB_FILE = path.join(DATA_DIR, "pourfolio.db");

// Schema changes are numbered and applied once each; the count lives in SQLite's user_version.
/** A copy of the database as an older version of Pourfolio left it, taken just before this version upgraded it. */
export const PRE_UPGRADE_FILE = `${DB_FILE}.before-upgrade`;

function open(startup = false): Database.Database {
  const d = new Database(DB_FILE);
  d.pragma("journal_mode = WAL");
  d.pragma("foreign_keys = ON");
  const applied = d.pragma("user_version", { simple: true }) as number;
  if (applied > MIGRATIONS.length) {
    d.close();
    throw new Error("This database was made by a newer version of Pourfolio. Update Pourfolio to open it.");
  }
  if (startup && applied > 0 && applied < MIGRATIONS.length) {
    // An update is about to change the database: keep a copy of it as it was.
    fs.rmSync(PRE_UPGRADE_FILE, { force: true });
    d.prepare("VACUUM INTO ?").run(PRE_UPGRADE_FILE);
    console.log(`Upgrading the database from version ${applied} to ${MIGRATIONS.length}; a backup of it as it was is being kept.`);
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

let db = open(true);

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
    more_photos: JSON.parse((r.more_photos as string) || "[]"),
    special: Boolean(r.special),
    last_poured_at: (r.last_poured_at as string | null) ?? null,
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
  category: (v) => (CATEGORIES.includes(v as Category) ? v : "wine"),
  name: str,
  producer: str,
  vintage: int,
  style: str,
  varietals: (v) => JSON.stringify(Array.isArray(v) ? v.map(str).filter(Boolean) : []),
  region: str,
  country: str,
  abv: num,
  volume_ml: int,
  age_years: (v) => {
    const n = int(v);
    return n != null && n > 0 && n <= 100 ? n : null;
  },
  cask: (v) => str(v).slice(0, 200),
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
  special: (v) => (v === true || v === 1 || v === "1" || v === "true" ? 1 : 0),
  special_note: (v) => str(v).slice(0, 200),
  barcode: (v) => str(v).replace(/\D/g, "").slice(0, 14),
  photo: (v) => path.basename(str(v)),
  more_photos: (v) => JSON.stringify(Array.isArray(v) ? v.map((p) => path.basename(str(p))).filter(Boolean).slice(0, 5) : []),
};

function coerce(input: BottleInput): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(WRITABLE) as (keyof BottleInput)[]) {
    if (key in input) out[key] = WRITABLE[key](input[key]);
  }
  return out;
}

const SELECT_BOTTLES = "SELECT *, (SELECT MAX(COALESCE(finished_at, poured_at)) FROM pours WHERE bottle_id = bottles.id) AS last_poured_at FROM bottles";

export const bottles = {
  list(): Bottle[] {
    const ratings = ratingsFor();
    return (db.prepare(`${SELECT_BOTTLES} ORDER BY created_at DESC, id DESC`).all() as Row[]).map((r) =>
      toBottle(r, ratings.get(r.id as number)),
    );
  },
  get(id: number): Bottle | null {
    const r = db.prepare(`${SELECT_BOTTLES} WHERE id = ?`).get(id) as Row | undefined;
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
  /** Delete a bottle; returns the photo files that belonged to it. */
  remove(id: number): string[] {
    const b = this.get(id);
    db.prepare("DELETE FROM bottles WHERE id = ?").run(id);
    return b ? [b.photo, ...b.more_photos].filter(Boolean) : [];
  },
  setResearchStatus(id: number, status: Bottle["research_status"], error = "") {
    db.prepare("UPDATE bottles SET research_status = ?, research_error = ? WHERE id = ?").run(status, error, id);
  },
  saveResearch(id: number, research: Research) {
    db.prepare(
      "UPDATE bottles SET research = ?, research_status = 'done', research_error = '', researched_at = datetime('now') WHERE id = ?",
    ).run(JSON.stringify(research), id);
  },
  /**
   * Take one bottle out of stock, free its slot and log the pour. The bottle is then open,
   * until it is marked finished; `finished` says it was finished there and then.
   */
  pour(id: number, userId: number | null, rating: number | null, note: string, placementId?: number, finished = false): Bottle | null {
    const tx = db.transaction(() => {
      const b = this.get(id);
      if (!b) return null;
      db.prepare("UPDATE bottles SET quantity = MAX(quantity - 1, 0), updated_at = datetime('now') WHERE id = ?").run(id);
      db.prepare("INSERT INTO pours (bottle_id, user_id, rating, note, finished_at) VALUES (?, ?, ?, ?, CASE WHEN ? THEN datetime('now') END)").run(
        id, userId, rating, note, finished ? 1 : 0,
      );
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

/** Opened bottles. One with no finished_at is still open somewhere in the house. */
export const pours = {
  get(id: number): Pour | null {
    return (db.prepare("SELECT * FROM pours WHERE id = ?").get(id) as Pour | undefined) ?? null;
  },
  /**
   * Undo an opening made by mistake: the bottle goes back into stock and the opening is forgotten.
   * Only while it is still open. Its slot is not restored; it waits to be placed again.
   */
  putBack(id: number): Pour | null {
    return db.transaction(() => {
      const p = db.prepare("SELECT * FROM pours WHERE id = ? AND finished_at IS NULL").get(id) as Pour | undefined;
      if (!p) return null;
      db.prepare("DELETE FROM pours WHERE id = ?").run(id);
      db.prepare("UPDATE bottles SET quantity = quantity + 1, updated_at = datetime('now') WHERE id = ?").run(p.bottle_id);
      return p;
    })();
  },
  /** Bottles that are open now, the longest open first. */
  open(): Pour[] {
    return db.prepare("SELECT * FROM pours WHERE finished_at IS NULL ORDER BY poured_at, id").all() as Pour[];
  },
  /**
   * Mark an open bottle finished, with the finisher's rating and note if they gave one.
   * Returns null if it was not open: two people may both tap Finished, and only the first counts.
   */
  finish(id: number, userId: number | null, rating: number | null, note: string): Pour | null {
    const tx = db.transaction(() => {
      const done = db
        .prepare(
          `UPDATE pours SET finished_at = datetime('now'), rating = COALESCE(?, rating),
             note = CASE WHEN ? = '' THEN note ELSE ? END
           WHERE id = ? AND finished_at IS NULL`,
        )
        .run(rating, note, note, id);
      if (!done.changes) return null;
      const p = this.get(id)!;
      if (rating != null && userId != null) ratings.set(userId, p.bottle_id, rating, note);
      return p;
    });
    return tx();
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

/** What each call to the Claude API used, so its cost can be seen and compared over time. */
export const aiUsage = {
  record(u: Omit<AiUsage, "id" | "at">) {
    db.prepare(
      `INSERT INTO ai_usage (kind, model, requests, input_tokens, cache_write_tokens, cache_read_tokens, output_tokens, searches)
       VALUES (@kind, @model, @requests, @input_tokens, @cache_write_tokens, @cache_read_tokens, @output_tokens, @searches)`,
    ).run(u);
  },
  /** Totals per kind of call over the last so-many days. */
  summary(days = 30): AiUsageSummary[] {
    return db
      .prepare(
        `SELECT kind, model, COUNT(*) AS calls, SUM(requests) AS requests, SUM(input_tokens) AS input_tokens,
                SUM(cache_write_tokens) AS cache_write_tokens, SUM(cache_read_tokens) AS cache_read_tokens,
                SUM(output_tokens) AS output_tokens, SUM(searches) AS searches
         FROM ai_usage WHERE at >= datetime('now', ?) GROUP BY kind, model ORDER BY kind, model`,
      )
      .all(`-${Math.max(1, Math.round(days))} days`) as AiUsageSummary[];
  },
};

export const insights = {
  latest(): Insights | null {
    const r = db.prepare("SELECT id, created_at, result FROM insights ORDER BY id DESC LIMIT 1").get() as { id: number; created_at: string; result: string } | undefined;
    return r ? { ...JSON.parse(r.result), id: r.id, created_at: r.created_at } : null;
  },
  /** Names suggested for buying in the last few sets, so the next set can offer something new. */
  recentlySuggested(sets = 4): string[] {
    const rows = db.prepare("SELECT result FROM insights ORDER BY id DESC LIMIT ?").all(sets) as { result: string }[];
    return rows.flatMap((r) => (JSON.parse(r.result) as Insights).to_buy.map((p) => [p.producer, p.name].filter(Boolean).join(" ")));
  },
  save(result: Omit<Insights, "id" | "created_at">): Insights {
    db.prepare("INSERT INTO insights (result) VALUES (?)").run(JSON.stringify(result));
    db.prepare("DELETE FROM insights WHERE id NOT IN (SELECT id FROM insights ORDER BY id DESC LIMIT 12)").run();
    return this.latest()!;
  },
};

const toScan = (r: Record<string, unknown>): Scan => ({
  ...(r as unknown as Scan),
  more_photos: JSON.parse((r.more_photos as string) || "[]"),
  result: r.result ? JSON.parse(r.result as string) : null,
});

/** Label photos read in the background. A scan lasts until it is saved as a bottle or discarded. */
export const scans = {
  list(): Scan[] {
    return (db.prepare("SELECT * FROM scans ORDER BY id").all() as Record<string, unknown>[]).map(toScan);
  },
  get(id: number): Scan | null {
    const r = db.prepare("SELECT * FROM scans WHERE id = ?").get(id) as Record<string, unknown> | undefined;
    return r ? toScan(r) : null;
  },
  create(photo: string, more_photos: string[]): Scan {
    const { lastInsertRowid } = db.prepare("INSERT INTO scans (photo, more_photos) VALUES (?, ?)").run(photo, JSON.stringify(more_photos));
    return this.get(Number(lastInsertRowid))!;
  },
  reading(id: number) {
    db.prepare("UPDATE scans SET status = 'reading', error = '' WHERE id = ?").run(id);
  },
  ready(id: number, result: NonNullable<Scan["result"]>) {
    db.prepare("UPDATE scans SET status = 'ready', result = ?, error = '' WHERE id = ?").run(JSON.stringify(result), id);
  },
  failed(id: number, error: string) {
    db.prepare("UPDATE scans SET status = 'failed', error = ? WHERE id = ?").run(error, id);
  },
  /** Forget a scan. Returns the photo files that no bottle uses, for the caller to delete. */
  remove(id: number): string[] {
    const scan = this.get(id);
    db.prepare("DELETE FROM scans WHERE id = ?").run(id);
    if (!scan) return [];
    return [scan.photo, ...scan.more_photos].filter((f) => f && !photoInUse(f));
  },
};

// Wishlist text is free-form, but nothing on it needs to be long.
const WISH_FIELDS: Record<keyof WishlistInput, number> = { category: 10, photo: 80, name: 200, producer: 200, vintage: 20, style: 80, note: 1000, retailer: 200, price: 40, url: 1000 };
function cleanWish(input: WishlistInput): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(WISH_FIELDS) as (keyof WishlistInput)[]) {
    if (key in input) out[key] = str(input[key]).slice(0, WISH_FIELDS[key]);
  }
  if ("category" in out && !CATEGORIES.includes(out.category as Category)) out.category = "";
  if ("photo" in out) out.photo = path.basename(out.photo!);
  return out;
}

/** Bottles the household wants to buy. An entry lasts until it is removed, or the bottle arrives and is added to stock. */
export const wishlist = {
  list(): WishlistItem[] {
    return db.prepare("SELECT * FROM wishlist ORDER BY created_at DESC, id DESC").all() as WishlistItem[];
  },
  get(id: number): WishlistItem | null {
    return (db.prepare("SELECT * FROM wishlist WHERE id = ?").get(id) as WishlistItem | undefined) ?? null;
  },
  create(input: WishlistInput, userId: number | null = null): WishlistItem {
    const values: Record<string, unknown> = cleanWish(input);
    if (!values.name) throw new Error("A wishlist entry needs a name.");
    values.added_by = userId;
    const cols = Object.keys(values);
    const info = db.prepare(`INSERT INTO wishlist (${cols.join(",")}) VALUES (${cols.map((c) => "@" + c).join(",")})`).run(values);
    return this.get(Number(info.lastInsertRowid))!;
  },
  update(id: number, input: WishlistInput): WishlistItem | null {
    const values = cleanWish(input);
    if ("name" in values && !values.name) throw new Error("A wishlist entry needs a name.");
    const cols = Object.keys(values);
    if (cols.length) db.prepare(`UPDATE wishlist SET ${cols.map((c) => `${c} = @${c}`).join(",")} WHERE id = @id`).run({ ...values, id });
    return this.get(id);
  },
  /** Forget a wish. Returns its photo if nothing else uses it, for the caller to delete. */
  remove(id: number): string[] {
    const wish = this.get(id);
    db.prepare("DELETE FROM wishlist WHERE id = ?").run(id);
    return wish?.photo && !photoInUse(wish.photo) ? [wish.photo] : [];
  },
};

/** Whether a bottle, a wish or a waiting scan still shows this photo. */
export function photoInUse(file: string): boolean {
  const like = `%"${file}"%`;
  return !!(
    db.prepare("SELECT 1 FROM bottles WHERE photo = ? OR more_photos LIKE ? LIMIT 1").get(file, like) ||
    db.prepare("SELECT 1 FROM wishlist WHERE photo = ? LIMIT 1").get(file) ||
    db.prepare("SELECT 1 FROM scans WHERE photo = ? OR more_photos LIKE ? LIMIT 1").get(file, like)
  );
}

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
    return { country: map.country ?? "", currency: map.currency ?? "", shops: map.shops ?? "", weekly_insights: map.weekly_insights === "1" };
  },
  set(input: Partial<Settings>): Settings {
    const put = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
    if (input.country != null) put.run("country", str(input.country));
    if (input.currency != null) put.run("currency", str(input.currency).toUpperCase().slice(0, 3));
    if (input.shops != null) put.run("shops", str(input.shops).slice(0, 300));
    if (input.weekly_insights != null) put.run("weekly_insights", input.weekly_insights ? "1" : "");
    return this.get();
  },
};
