import fs from "node:fs";
import path from "node:path";
import type { StorageUse } from "../shared/types.js";
import { BACKUP_DIR } from "./backup.js";
import { bottles, DATA_DIR, DB_FILE, PHOTO_DIR, scans } from "./db.js";

/** Every file under a folder, with its size. A folder that is missing is simply empty. */
function files(dir: string): { file: string; bytes: number }[] {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    const file = path.join(dir, e.name);
    if (e.isDirectory()) return files(file);
    try {
      return e.isFile() ? [{ file, bytes: fs.statSync(file).size }] : [];
    } catch {
      return []; // deleted while we were counting
    }
  });
}
const sum = (list: { bytes: number }[]) => list.reduce((n, f) => n + f.bytes, 0);
const within = (dir: string, file: string) => !path.relative(dir, file).startsWith("..");

/** How much room the data folder takes, and what is taking it. */
export function storageUse(): StorageUse {
  const all = files(DATA_DIR);
  // Backups normally live inside the data folder, but can be pointed elsewhere.
  const backups = within(DATA_DIR, BACKUP_DIR) ? all.filter((f) => within(BACKUP_DIR, f.file)) : files(BACKUP_DIR);
  const photos = all.filter((f) => within(PHOTO_DIR, f.file));
  // SQLite keeps recent changes in side files next to the database until it folds them in.
  const database = all.filter((f) => f.file.startsWith(DB_FILE));
  const counted = new Set([...backups, ...photos, ...database].map((f) => f.file));
  const other = all.filter((f) => !counted.has(f.file));

  // A photo is in use while a bottle shows it or a scan is waiting on it.
  const used = new Set<string>();
  for (const b of bottles.list()) for (const p of [b.photo, ...b.more_photos]) if (p) used.add(p);
  for (const s of scans.list()) for (const p of [s.photo, ...s.more_photos]) if (p) used.add(p);
  const unused = photos.filter((f) => !used.has(path.basename(f.file)));

  const part = (list: { bytes: number }[]) => ({ bytes: sum(list), files: list.length });
  return {
    total: sum(database) + sum(photos) + sum(backups) + sum(other),
    database: part(database),
    photos: { ...part(photos), unused: part(unused) },
    backups: part(backups),
    other: part(other),
  };
}
