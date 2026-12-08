import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-test-"));
const { bottles, DATA_DIR, PHOTO_DIR, scans } = await import("./db.js");
const { BACKUP_DIR } = await import("./backup.js");
const { storageUse } = await import("./storage.js");

test("storage is broken down by what is using it, and unused photos are counted apart", () => {
  const write = (dir: string, name: string, bytes: number) => (fs.mkdirSync(dir, { recursive: true }), fs.writeFileSync(path.join(dir, name), Buffer.alloc(bytes)));
  write(PHOTO_DIR, "front.jpg", 1000);
  write(PHOTO_DIR, "back.jpg", 500);
  write(PHOTO_DIR, "waiting.jpg", 300);
  write(PHOTO_DIR, "orphan.jpg", 70);
  write(BACKUP_DIR, "pourfolio-backup.zip", 4000);
  write(DATA_DIR, "anthropic.key", 20);
  bottles.create({ name: "Jaipur", photo: "front.jpg", more_photos: ["back.jpg"] });
  scans.create("waiting.jpg", []);

  const use = storageUse();
  assert.deepEqual(use.photos, { bytes: 1870, files: 4, unused: { bytes: 70, files: 1 } });
  assert.deepEqual(use.backups, { bytes: 4000, files: 1 });
  assert.deepEqual(use.other, { bytes: 20, files: 1 });
  assert.ok(use.database.bytes > 0 && use.database.files >= 1);
  assert.equal(use.total, use.database.bytes + 1870 + 4000 + 20);
});
