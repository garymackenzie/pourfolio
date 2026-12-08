import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// A stand-in for the Anthropic API: slow enough to show scans overlap, and it fails on request.
let inFlight = 0;
let most = 0;
let fail = false;
const fake = http.createServer((req, res) => {
  req.resume();
  req.on("end", async () => {
    inFlight++;
    most = Math.max(most, inFlight);
    await new Promise((r) => setTimeout(r, 60));
    inFlight--;
    res.setHeader("content-type", "application/json");
    if (fail) {
      res.statusCode = 401;
      return res.end(JSON.stringify({ type: "error", error: { type: "authentication_error", message: "bad key" } }));
    }
    res.end(JSON.stringify({
      id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "tool_use", stop_sequence: null,
      content: [{ type: "tool_use", id: "toolu_test", name: "save_details", input: {
        category: "beer", name: "Jaipur", producer: "Thornbridge", vintage: null, style: "IPA", varietals: [], region: "", country: "England", abv: 5.9, volume_ml: 330, age_years: null, cask: "",
        sources: { name: "label", producer: "label", vintage: "blank", style: "label", varietals: "blank", region: "blank", country: "lookup", abv: "label", volume_ml: "label", age_years: "blank", cask: "blank" },
        confidence: "high", unsure: "",
      } }],
      usage: { input_tokens: 2000, output_tokens: 300 },
    }));
  });
});
await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
after(() => fake.close());

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-test-"));
process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-for-the-stand-in-server";
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
const { bottles, PHOTO_DIR, scans } = await import("./db.js");
const { enqueue, resumeScans } = await import("./scanqueue.js");

const photo = (name: string) => (fs.writeFileSync(path.join(PHOTO_DIR, name), "jpeg"), name);
const settled = async (ids: number[]) => {
  for (let i = 0; i < 200; i++) {
    if (ids.every((id) => scans.get(id)?.status !== "reading")) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("scans did not finish");
};

test("several scans are read in the background, more than one at a time", async () => {
  const made = ["a.jpg", "b.jpg", "c.jpg", "d.jpg"].map((f) => scans.create(photo(f), []));
  assert.ok(made.every((s) => s.status === "reading" && s.result === null));
  made.forEach((s) => enqueue(s.id));
  await settled(made.map((s) => s.id));
  for (const s of scans.list()) {
    assert.equal(s.status, "ready");
    assert.equal(s.result?.draft.name, "Jaipur");
    assert.equal(s.result?.sources.country, "lookup");
  }
  assert.ok(most > 1 && most <= 3, `read ${most} at once`);
});

test("a failed scan keeps its photos, says why, and can be picked up again", async () => {
  fail = true;
  const s = scans.create(photo("e.jpg"), [photo("e-back.jpg")]);
  enqueue(s.id);
  await settled([s.id]);
  assert.equal(scans.get(s.id)?.status, "failed");
  assert.match(scans.get(s.id)!.error, /API key was rejected/);
  assert.ok(fs.existsSync(path.join(PHOTO_DIR, "e.jpg")));

  // As after a restart: anything still marked as being read is read again.
  fail = false;
  scans.reading(s.id);
  resumeScans();
  await settled([s.id]);
  assert.equal(scans.get(s.id)?.status, "ready");
});

test("forgetting a scan gives back only the photos no bottle uses", () => {
  const kept = scans.create(photo("f.jpg"), [photo("f-back.jpg")]);
  bottles.create({ name: "Jaipur", photo: "f.jpg", more_photos: ["f-back.jpg"] });
  assert.deepEqual(scans.remove(kept.id), []);
  const dropped = scans.create(photo("g.jpg"), [photo("g-back.jpg")]);
  assert.deepEqual(scans.remove(dropped.id), ["g.jpg", "g-back.jpg"]);
  assert.equal(scans.get(dropped.id), null);
});
