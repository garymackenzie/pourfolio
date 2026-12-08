import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-test-"));
const { bottles, users, wishlist } = await import("./db.js");

test("a wish keeps what was seen, who added it and when", () => {
  const sam = users.create("Sam");
  const w = wishlist.create({ name: "  Côte-Rôtie ", producer: "Jamet", vintage: "2019", style: "Red", note: "Matches the Rhônes we rate highly", retailer: "The Wine Society", price: "about £95", url: "https://example.com/jamet" }, sam.id);
  assert.equal(w.name, "Côte-Rôtie");
  assert.equal(w.vintage, "2019");
  assert.equal(w.price, "about £95");
  assert.equal(w.added_by, sam.id);
  assert.match(w.created_at, /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.deepEqual(wishlist.get(w.id), w);
});

test("a wish needs a name, and only that", () => {
  assert.throws(() => wishlist.create({ name: " ", producer: "Somebody" }));
  const w = wishlist.create({ name: "Something a friend poured" });
  assert.equal(w.producer, "");
  assert.equal(w.added_by, null);
  assert.throws(() => wishlist.update(w.id, { name: "" }));
});

test("editing a wish changes only what was sent, and cannot change who added it", () => {
  const w = wishlist.create({ name: "Jaipur", style: "IPA", price: "£2.50" });
  const after = wishlist.update(w.id, { price: "£2.80", added_by: 99, id: 1234 } as never)!;
  assert.equal(after.price, "£2.80");
  assert.equal(after.style, "IPA");
  assert.equal(after.added_by, null);
  assert.equal(after.id, w.id);
  assert.equal(wishlist.update(987654, { name: "Nobody" }), null);
});

test("the newest wish is listed first, and a removed wish is gone without touching the cellar", () => {
  const stocked = bottles.create({ name: "Already here" });
  const first = wishlist.create({ name: "First" });
  const second = wishlist.create({ name: "Second" });
  const names = wishlist.list().map((w) => w.name);
  assert.ok(names.indexOf("Second") < names.indexOf("First"));
  wishlist.remove(first.id);
  assert.equal(wishlist.get(first.id), null);
  assert.ok(wishlist.get(second.id));
  assert.ok(bottles.get(stocked.id));
});

test("a wish keeps its kind and its photo, and the photo is only given up when nothing else shows it", async () => {
  const { bottles, wishlist } = await import("./db.js");
  const kept = wishlist.create({ name: "Jaipur", category: "beer", photo: "../label-a.jpg" });
  assert.equal(kept.category, "beer");
  assert.equal(kept.photo, "label-a.jpg");
  assert.equal(wishlist.create({ name: "Odd", category: "sake" as never }).category, "");
  // It arrived and the bottle took the photo: removing the wish must not delete it.
  bottles.create({ name: "Jaipur", photo: "label-a.jpg" });
  assert.deepEqual(wishlist.remove(kept.id), []);
  const dropped = wishlist.create({ name: "Never bought", photo: "label-b.jpg" });
  assert.deepEqual(wishlist.remove(dropped.id), ["label-b.jpg"]);
});
