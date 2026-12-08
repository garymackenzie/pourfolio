import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { fillFrom, gaps, inScope } from "../shared/reread.js";

const whisky = { category: "other" as const, name: "Lagavulin 16", producer: "", vintage: null, style: "My own note", varietals: [], region: "Islay", country: "", abv: 43, volume_ml: 700, age_years: null, cask: "" };

test("a re-read fills what is empty and leaves what was entered", () => {
  const { patch, changed } = fillFrom(whisky, { category: "spirit", name: "Lagavulin 16 Year Old", producer: "Lagavulin", style: "Single malt Scotch", region: "Islay, Scotland", country: "Scotland", abv: 40, age_years: 16, cask: "Ex-bourbon", varietals: [], vintage: null });
  assert.deepEqual(patch, { category: "spirit", producer: "Lagavulin", country: "Scotland", age_years: 16, cask: "Ex-bourbon" });
  assert.deepEqual(changed, ["kind: spirit", "producer", "country", "age", "cask"]);
});

test("a kind someone chose is kept, and spirit details are not put on other drinks", () => {
  const wine = { ...whisky, category: "wine" as const };
  const { patch } = fillFrom(wine, { category: "spirit", age_years: 16, cask: "Sherry", producer: "Someone" });
  assert.deepEqual(patch, { producer: "Someone" });
  assert.deepEqual(gaps(wine), ["producer", "vintage", "varietals", "country"]);
  assert.equal(inScope({ ...wine, producer: "P", vintage: 2020, varietals: ["Syrah"], country: "France" }, "gaps"), false);
  assert.equal(inScope(whisky, "other"), true);
});

// A stand-in for the Anthropic API that reads every label as the same whisky.
const details = {
  category: "spirit", name: "Lagavulin 16", producer: "Lagavulin", vintage: null, style: "Single malt Scotch", varietals: [], region: "Islay", country: "Scotland", abv: 43, volume_ml: 700, age_years: 16, cask: "Ex-bourbon",
  sources: Object.fromEntries(["name", "producer", "vintage", "style", "varietals", "region", "country", "abv", "volume_ml", "age_years", "cask"].map((f) => [f, "label"])),
  confidence: "high", unsure: "",
};
let hits = 0;
const fake = http.createServer((req, res) => {
  req.resume();
  req.on("end", () => {
    hits++;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "tool_use", stop_sequence: null,
      content: [{ type: "tool_use", id: "toolu_test", name: "save_details", input: details }],
      usage: { input_tokens: 3000, output_tokens: 400 },
    }));
  });
});
await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
after(() => fake.close());

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-test-"));
process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-for-the-stand-in-server";
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
const { bottles, events, PHOTO_DIR } = await import("./db.js");
const { rereadPlan, rereadStatus, startReread } = await import("./reread.js");

test("a run re-reads the bottles in scope that have a photo, and reports what changed", async () => {
  fs.writeFileSync(path.join(PHOTO_DIR, "a.jpg"), "x");
  const a = bottles.create({ name: "Lagavulin 16", category: "other", photo: "a.jpg", quantity: 1 });
  bottles.create({ name: "No photo", category: "other", quantity: 1 });
  bottles.create({ name: "A wine", category: "wine", photo: "a.jpg", quantity: 1 });
  const plan = rereadPlan("other");
  assert.deepEqual([plan.readable.map((b) => b.id), plan.without_photo], [[a.id], 1]);

  const kindChanged: number[] = [];
  assert.equal(startReread("other", (id) => kindChanged.push(id)), true);
  assert.equal(startReread("other", () => {}), false, "one run at a time");
  for (let i = 0; i < 300 && rereadStatus()?.running; i++) await new Promise((r) => setTimeout(r, 10));

  const job = rereadStatus()!;
  assert.deepEqual([job.total, job.done, job.failed, hits], [1, 1, 0, 1]);
  assert.deepEqual(job.changed[0]?.what.slice(0, 2), ["kind: spirit", "producer"]);
  assert.deepEqual(kindChanged, [a.id]);
  const after = bottles.get(a.id)!;
  assert.deepEqual([after.category, after.age_years, after.cask, after.name], ["spirit", 16, "Ex-bourbon", "Lagavulin 16"]);
  assert.match(events.list(undefined, 5)[0]!.detail, /^Label re-read · kind: spirit/);
});
