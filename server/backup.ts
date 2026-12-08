// Backups are single zip files holding a snapshot of the database and every photo.
import Database from "better-sqlite3";
import { unzipSync, zipSync } from "fflate";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { database, DATA_DIR, PHOTO_DIR } from "./db.js";

export const BACKUP_DIR = path.resolve(process.env.POURFOLIO_BACKUP_DIR ?? path.join(DATA_DIR, "backups"));
const EVERY_HOURS = Math.max(1, Number(process.env.POURFOLIO_BACKUP_HOURS) || 24);
const KEEP = Math.max(1, Number(process.env.POURFOLIO_BACKUP_KEEP) || 14);
export const backupPolicy = { everyHours: EVERY_HOURS, keep: KEEP, dir: BACKUP_DIR };

const NAME = /^pourfolio-(auto|manual|before-restore)-\d{4}-\d{2}-\d{2}-\d{6}\.zip$/;
const PHOTO = /^[A-Za-z0-9-]+\.jpg$/;

export interface BackupInfo {
  name: string;
  kind: "auto" | "manual" | "before-restore";
  created_at: string;
  size: number;
}

interface Manifest {
  app: "pourfolio";
  format: 1;
  schema: number;
  created_at: string;
  bottles: number;
  in_stock: number;
  photos: number;
}

/** Build a backup of the cellar as it is right now. */
export async function createBackup(): Promise<Uint8Array> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-backup-"));
  try {
    const snap = path.join(tmp, "pourfolio.db");
    await database.snapshot(snap);
    const photos = fs.readdirSync(PHOTO_DIR).filter((f) => PHOTO.test(f));
    const manifest: Manifest = {
      app: "pourfolio",
      format: 1,
      schema: database.schemaVersion,
      created_at: new Date().toISOString(),
      ...database.counts(),
      photos: photos.length,
    };
    const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
      "manifest.json": new TextEncoder().encode(JSON.stringify(manifest, null, 2)),
      "pourfolio.db": fs.readFileSync(snap),
    };
    // JPEGs are already compressed, so they are stored as they are.
    for (const f of photos) files[`photos/${f}`] = [fs.readFileSync(path.join(PHOTO_DIR, f)), { level: 0 }];
    return zipSync(files, { level: 6 });
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const stamp = (d = new Date()) => d.toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 15).replace(/^(\d{4})(\d{2})(\d{2})/, "$1-$2-$3");

/** Create a backup and keep it in the backup folder. */
export async function saveBackup(kind: BackupInfo["kind"]): Promise<BackupInfo> {
  fs.mkdirSync(BACKUP_DIR, { recursive: true });
  const name = `pourfolio-${kind}-${stamp()}.zip`;
  const tmp = path.join(BACKUP_DIR, `.${name}.partial`);
  fs.writeFileSync(tmp, await createBackup());
  fs.renameSync(tmp, path.join(BACKUP_DIR, name)); // never leave a half-written backup under a real name
  return listBackups().find((b) => b.name === name)!;
}

export function listBackups(): BackupInfo[] {
  if (!fs.existsSync(BACKUP_DIR)) return [];
  return fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => NAME.test(f))
    .map((name) => {
      const st = fs.statSync(path.join(BACKUP_DIR, name));
      return { name, kind: NAME.exec(name)![1] as BackupInfo["kind"], created_at: st.mtime.toISOString(), size: st.size };
    })
    .sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export function backupPath(name: string): string | null {
  const file = path.join(BACKUP_DIR, path.basename(name));
  return NAME.test(path.basename(name)) && fs.existsSync(file) ? file : null;
}

/** Read a backup's manifest and check it is one we can restore, without changing anything. */
function inspect(zip: Uint8Array): { manifest: Manifest; files: Record<string, Uint8Array> } {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(zip);
  } catch {
    throw new Error("That file is not a Pourfolio backup (it is not a zip file).");
  }
  let manifest: Manifest;
  try {
    manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  } catch {
    throw new Error("That zip file is not a Pourfolio backup.");
  }
  if (manifest.app !== "pourfolio" || !files["pourfolio.db"]) throw new Error("That zip file is not a Pourfolio backup.");
  if (manifest.schema > database.schemaVersion) {
    throw new Error("That backup was made by a newer version of Pourfolio. Update Pourfolio, then restore it.");
  }
  return { manifest, files };
}

/**
 * Replace everything with the contents of a backup. The current cellar is saved
 * as a "before-restore" backup first, so a mistaken restore can itself be undone.
 */
export async function restoreBackup(zip: Uint8Array): Promise<{ restored: Manifest; safety: BackupInfo }> {
  const { manifest, files } = inspect(zip);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-restore-"));
  try {
    const incoming = path.join(tmp, "pourfolio.db");
    fs.writeFileSync(incoming, files["pourfolio.db"]);
    // Open the incoming database on its own before trusting it.
    const check = new Database(incoming, { readonly: true });
    try {
      const ok = check.pragma("integrity_check", { simple: true });
      if (ok !== "ok") throw new Error("The database inside that backup is damaged.");
      check.prepare("SELECT COUNT(*) FROM bottles").get();
    } catch (err) {
      throw err instanceof Error && err.message.startsWith("The database") ? err : new Error("The database inside that backup cannot be read.");
    } finally {
      check.close();
    }

    const safety = await saveBackup("before-restore");
    database.replaceWith(incoming);
    for (const f of fs.readdirSync(PHOTO_DIR)) fs.rmSync(path.join(PHOTO_DIR, f), { force: true });
    for (const [name, data] of Object.entries(files)) {
      const base = path.basename(name);
      if (name === `photos/${base}` && PHOTO.test(base)) fs.writeFileSync(path.join(PHOTO_DIR, base), data);
    }
    prune();
    return { restored: manifest, safety };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

/** Keep the newest automatic backups, and the few most recent of the other kinds. */
function prune() {
  const all = listBackups();
  const drop = [
    ...all.filter((b) => b.kind === "auto").slice(KEEP),
    ...all.filter((b) => b.kind === "manual").slice(KEEP),
    ...all.filter((b) => b.kind === "before-restore").slice(3),
  ];
  for (const b of drop) fs.rmSync(path.join(BACKUP_DIR, b.name), { force: true });
}

let lastError = "";
export const backupStatus = () => ({ ...backupPolicy, lastError, backups: listBackups() });

async function tick() {
  try {
    const newest = listBackups().find((b) => b.kind === "auto");
    const due = !newest || Date.now() - new Date(newest.created_at).getTime() >= EVERY_HOURS * 3600_000;
    // An empty cellar has nothing worth keeping copies of.
    if (due && database.counts().bottles > 0) {
      await saveBackup("auto");
      prune();
    }
    lastError = "";
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
    console.error("automatic backup failed:", err);
  }
}

/** Take an automatic backup whenever the newest one is older than the interval. */
export function startBackupSchedule() {
  setTimeout(tick, 5_000).unref();
  setInterval(tick, 15 * 60_000).unref();
}
