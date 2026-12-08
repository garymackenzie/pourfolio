import assert from "node:assert/strict";
import { test } from "node:test";
import { checkForUpdate } from "./update.js";

const sha = "a".repeat(64);
const newer = "b".repeat(64);
const github = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const commit = (s: string) => ({ sha: s, commit: { message: "Read labels in the background (#10)\n\nMore.", committer: { date: "2026-12-08T14:30:00Z" } } });

test("a build that matches the newest commit is the latest", async () => {
  const r = await checkForUpdate(true, sha, "someone/pourfolio", github(commit(sha)));
  assert.equal(r.status, "latest");
  assert.equal(r.latest?.title, "Read labels in the background (#10)");
});

test("a build behind the newest commit says so, and the answer is kept for a while", async () => {
  const r = await checkForUpdate(true, sha, "someone/pourfolio", github(commit(newer)));
  assert.equal(r.status, "behind");
  assert.equal(r.latest?.version, newer);
  const again = await checkForUpdate(false, sha, "someone/pourfolio", github(commit(sha)));
  assert.equal(again.status, "behind", "not asked again within ten minutes unless told to");
});

test("it says when it cannot tell", async () => {
  assert.equal((await checkForUpdate(true, "dev", "someone/pourfolio", github(commit(sha)))).status, "unknown");
  assert.match((await checkForUpdate(true, sha, "someone/pourfolio", github({}, 403))).reason, /403/);
  const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
  assert.match((await checkForUpdate(true, sha, "someone/pourfolio", down)).reason, /could not be reached/);
});
