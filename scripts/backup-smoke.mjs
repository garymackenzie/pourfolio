// End-to-end check of backup and restore against a running Pourfolio server.
// Usage: node scripts/backup-smoke.mjs http://localhost:8080
// If the server has a password, pass it in POURFOLIO_PASSWORD; the script signs in first.
import assert from "node:assert/strict";

const base = process.argv[2] ?? "http://localhost:8080";
let user = null;
let cookie = "";

async function call(method, path, body, raw = false) {
  const headers = {};
  if (user) headers["X-Pourfolio-User"] = String(user);
  if (cookie) headers.Cookie = cookie;
  if (body && !raw) headers["Content-Type"] = "application/json";
  const res = await fetch(base + path, { method, headers, body: raw ? body : body && JSON.stringify(body) });
  return res;
}
const json = async (method, path, body) => {
  const res = await call(method, path, body);
  assert.ok(res.ok, `${method} ${path} -> ${res.status} ${await res.clone().text()}`);
  return res.json();
};

if (process.env.POURFOLIO_PASSWORD) {
  assert.equal((await call("GET", "/api/bottles")).status, 401, "the cellar is closed before signing in");
  const res = await call("POST", "/api/login", { password: process.env.POURFOLIO_PASSWORD });
  assert.equal(res.status, 200, "sign in");
  cookie = res.headers.getSetCookie()[0].split(";")[0];
}

// Something that is not an API key is refused, and the app never reports a key it does not have.
assert.equal((await call("PUT", "/api/ai-key", { key: "nope" })).status, 400, "a malformed key is refused");
assert.deepEqual((await json("GET", "/api/state")).aiKey, { source: "none", hint: "" });

// A cellar with a person, a bottle with a photo, and a rating.
user = (await json("POST", "/api/users", { name: "CI" })).id;
const jpeg = Buffer.from("/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAAA//EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z", "base64");
const { photo } = await json("POST", "/api/photos", { image: `data:image/jpeg;base64,${jpeg.toString("base64")}` });
const kept = await json("POST", "/api/bottles", { name: "Backup Test Rioja", kind: "wine", quantity: 2, photo, research: false });
await json("PUT", `/api/bottles/${kept.id}/rating`, { rating: 4 });
const before = await json("GET", "/api/bottles");

// Download a backup.
const dl = await call("GET", "/api/backup");
assert.equal(dl.status, 200, "backup download");
const zip = Buffer.from(await dl.arrayBuffer());
assert.equal(zip.subarray(0, 2).toString(), "PK", "backup is a zip");

// Change things after the backup: remove the bottle, add another.
assert.ok((await call("DELETE", `/api/bottles/${kept.id}`)).ok, "delete bottle");
await json("POST", "/api/bottles", { name: "Added After Backup", kind: "beer", quantity: 1, research: false });

// A file that is not a backup is refused and changes nothing.
const bad = await call("POST", "/api/restore", Buffer.from("not a backup"), true);
assert.equal(bad.status, 400, "bad file refused");
assert.deepEqual((await json("GET", "/api/bottles")).map((b) => b.name), ["Added After Backup"]);

// Restore the backup: the cellar is as it was, photo included.
const restored = await call("POST", "/api/restore", zip, true);
assert.equal(restored.status, 200, `restore -> ${await restored.clone().text()}`);
const result = await restored.json();
assert.deepEqual(await json("GET", "/api/bottles"), before, "bottles match the backup");
assert.equal((await call("GET", `/photos/${photo}`)).status, 200, "photo restored");

// The safety backup made before the restore is listed, and restoring it undoes the restore.
const status = await json("GET", "/api/backups");
assert.ok(JSON.stringify(status).includes(result.safety_backup), "safety backup listed");
await json("POST", `/api/backups/${result.safety_backup}/restore`);
assert.deepEqual((await json("GET", "/api/bottles")).map((b) => b.name), ["Added After Backup"]);

// The server still accepts writes after restores, and a manual backup can be saved.
await json("POST", "/api/bottles", { name: "Written After Restore", kind: "cider", quantity: 1, research: false });
await json("POST", "/api/backups");
console.log("backup and restore: ok");
