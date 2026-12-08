import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { unzipSync } from "fflate";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-key-test-"));
process.env.POURFOLIO_DATA = dir;
delete process.env.ANTHROPIC_API_KEY;
const { apiKey } = await import("./apikey.js");
const { aiEnabled } = await import("./ai.js");
const { createBackup } = await import("./backup.js");
const { bottles } = await import("./db.js");

test("a key saved in Settings turns the AI features on, wins over the environment, and can be removed", () => {
  assert.deepEqual(apiKey.info(), { source: "none", hint: "" });
  assert.equal(aiEnabled(), false);

  process.env.ANTHROPIC_API_KEY = "sk-ant-from-environment-AAAA";
  assert.deepEqual(apiKey.info(), { source: "environment", hint: "…AAAA" });
  assert.equal(aiEnabled(), true);

  apiKey.set("  sk-ant-from-settings-BBBB\n");
  assert.deepEqual(apiKey.info(), { source: "settings", hint: "…BBBB" });
  assert.equal(apiKey.get(), "sk-ant-from-settings-BBBB");
  assert.equal(fs.statSync(path.join(dir, "anthropic.key")).mode & 0o777, 0o600);

  apiKey.clear();
  assert.equal(apiKey.info().source, "environment");
  delete process.env.ANTHROPIC_API_KEY;
  assert.equal(aiEnabled(), false);
});

test("the key is never part of a backup", async () => {
  apiKey.set("sk-ant-secret-that-must-not-leak-CCCC");
  bottles.create({ name: "Any bottle" });
  const files = unzipSync(await createBackup());
  for (const [name, data] of Object.entries(files)) {
    assert.ok(!Buffer.from(data).includes("must-not-leak"), `${name} contains the key`);
  }
  assert.deepEqual(Object.keys(files).sort(), ["manifest.json", "pourfolio.db"]);
});
