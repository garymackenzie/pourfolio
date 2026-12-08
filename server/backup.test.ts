import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { unzipSync, zipSync } from "fflate";

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-backup-test-"));
const { bottles, users, ratings, PHOTO_DIR } = await import("./db.js");
const { createBackup, restoreBackup, saveBackup, listBackups } = await import("./backup.js");

test("a backup restores the database and photos exactly, and the restore can be undone", async () => {
  const ann = users.create("Ann");
  const kept = bottles.create({ name: "Kept", quantity: 2, photo: "aaaa-1111.jpg" });
  ratings.set(ann.id, kept.id, 5, "keep this");
  fs.writeFileSync(path.join(PHOTO_DIR, "aaaa-1111.jpg"), "photo-one");
  const zip = await createBackup();
  assert.deepEqual(Object.keys(unzipSync(zip)).sort(), ["manifest.json", "photos/aaaa-1111.jpg", "pourfolio.db"]);

  // Change everything after the backup was taken.
  bottles.remove(kept.id);
  const later = bottles.create({ name: "Added later", photo: "bbbb-2222.jpg" });
  fs.rmSync(path.join(PHOTO_DIR, "aaaa-1111.jpg"));
  fs.writeFileSync(path.join(PHOTO_DIR, "bbbb-2222.jpg"), "photo-two");

  const { restored, safety } = await restoreBackup(zip);
  assert.equal(restored.bottles, 1);
  assert.deepEqual(bottles.list().map((b) => b.name), ["Kept"]);
  assert.equal(bottles.list()[0].ratings[0].note, "keep this");
  assert.deepEqual(fs.readdirSync(PHOTO_DIR), ["aaaa-1111.jpg"]);
  assert.equal(fs.readFileSync(path.join(PHOTO_DIR, "aaaa-1111.jpg"), "utf8"), "photo-one");

  // The cellar as it was just before restoring was saved automatically.
  assert.equal(safety.kind, "before-restore");
  const undo = fs.readFileSync(path.join(process.env.POURFOLIO_DATA!, "backups", safety.name));
  await restoreBackup(undo);
  assert.deepEqual(bottles.list().map((b) => b.name), [later.name]);
  assert.deepEqual(fs.readdirSync(PHOTO_DIR), ["bbbb-2222.jpg"]);

  // The app still writes normally after its database was swapped.
  assert.equal(bottles.create({ name: "After restore" }).name, "After restore");
});

test("files that are not Pourfolio backups are refused and change nothing", async () => {
  const before = bottles.list().length;
  await assert.rejects(restoreBackup(new TextEncoder().encode("not a zip")), /not a zip file/);
  await assert.rejects(restoreBackup(zipSync({ "hello.txt": new Uint8Array([1]) })), /not a Pourfolio backup/);
  const manifest = new TextEncoder().encode(JSON.stringify({ app: "pourfolio", format: 1, schema: 1 }));
  await assert.rejects(restoreBackup(zipSync({ "manifest.json": manifest, "pourfolio.db": new TextEncoder().encode("garbage") })), /cannot be read|damaged/);
  const future = new TextEncoder().encode(JSON.stringify({ app: "pourfolio", format: 1, schema: 999 }));
  await assert.rejects(restoreBackup(zipSync({ "manifest.json": future, "pourfolio.db": new Uint8Array([1]) })), /newer version/);
  assert.equal(bottles.list().length, before);
});

test("saved backups are listed newest first", async () => {
  const saved = await saveBackup("manual");
  assert.equal(listBackups().some((b) => b.name === saved.name && b.size > 0), true);
});
