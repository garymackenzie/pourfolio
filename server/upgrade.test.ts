import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import Database from "better-sqlite3";
import { unzipSync } from "fflate";
import { MIGRATIONS } from "./migrations.js";

// A cellar left behind by the first version of Pourfolio, before this version starts.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-upgrade-test-"));
process.env.POURFOLIO_DATA = dir;
const old = new Database(path.join(dir, "pourfolio.db"));
old.exec(MIGRATIONS[0]);
old.pragma("user_version = 1");
old.prepare("INSERT INTO bottles (name, quantity) VALUES ('From the old version', 3)").run();
old.prepare("INSERT INTO pours (bottle_id, poured_at, rating) VALUES (1, '2024-05-01 19:30:00', 4), (1, '2025-01-12 20:00:00', NULL)").run();
old.close();

const { bottles, pours, PRE_UPGRADE_FILE } = await import("./db.js");
const { keepPreUpgradeBackup, listBackups, backupPath, restoreBackup } = await import("./backup.js");

test("bottles poured before open bottles were tracked come through as finished", () => {
  assert.deepEqual(pours.open(), [], "nobody's history turns into a shelf of open bottles");
  assert.deepEqual(
    bottles.pours(1).map((p) => [p.poured_at, p.finished_at, p.rating]),
    [["2025-01-12 20:00:00", "2025-01-12 20:00:00", null], ["2024-05-01 19:30:00", "2024-05-01 19:30:00", 4]],
  );
  // One opened after the update is open until it is finished.
  bottles.pour(1, null, null, "");
  assert.equal(pours.open().length, 1);
  assert.ok(pours.finish(pours.open()[0].id, null, null, ""));
  bottles.update(1, { quantity: 3 });
});

test("an update that changes the database keeps a backup of it as it was", async () => {
  assert.ok(MIGRATIONS.length > 1, "this test needs at least one upgrade step");
  assert.deepEqual(bottles.list().map((b) => b.name), ["From the old version"]);
  assert.ok(fs.existsSync(PRE_UPGRADE_FILE));

  const saved = await keepPreUpgradeBackup();
  assert.equal(saved?.kind, "before-upgrade");
  assert.ok(!fs.existsSync(PRE_UPGRADE_FILE), "the working copy is removed once the backup is saved");
  assert.deepEqual(listBackups().map((b) => b.kind), ["before-upgrade"]);

  const files = unzipSync(fs.readFileSync(backupPath(saved!.name)!));
  const manifest = JSON.parse(new TextDecoder().decode(files["manifest.json"]));
  assert.equal(manifest.schema, 1, "the backup holds the database before the upgrade");
  assert.equal(manifest.bottles, 1);
  assert.equal(manifest.in_stock, 3);

  // It restores like any other backup, upgrading again on the way in.
  bottles.create({ name: "Added after the update" });
  await restoreBackup(fs.readFileSync(backupPath(saved!.name)!));
  assert.deepEqual(bottles.list().map((b) => b.name), ["From the old version"]);
  assert.equal(await keepPreUpgradeBackup(), null);
});
