import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-test-"));
const { bottles, locations, settings } = await import("./db.js");

test("creating a bottle coerces loose input", () => {
  const b = bottles.create({ name: "  Jaipur ", category: "beer", abv: "5.9" as never, quantity: "6" as never, varietals: ["Chinook", ""], currency: "gbp" });
  assert.equal(b.name, "Jaipur");
  assert.equal(b.abv, 5.9);
  assert.equal(b.quantity, 6);
  assert.deepEqual(b.varietals, ["Chinook"]);
  assert.equal(b.currency, "GBP");
  assert.equal(b.research_status, "none");
});

test("a bottle needs a name", () => {
  assert.throws(() => bottles.create({ name: " " }));
});

test("pouring takes one out of stock, logs it and never goes below zero", () => {
  const b = bottles.create({ name: "Last one", quantity: 1 });
  const after = bottles.pour(b.id, 4, "good")!;
  assert.equal(after.quantity, 0);
  assert.equal(after.my_rating, 4);
  assert.equal(bottles.pour(b.id, null, "")!.quantity, 0);
  assert.equal(bottles.pours(b.id).length, 2);
});

test("shrinking or removing a location keeps its bottles", () => {
  const l = locations.create({ name: "Fridge", shelves: 5 });
  const b = bottles.create({ name: "Top shelf", location_id: l.id, shelf: 5 });
  locations.update(l.id, { name: "Fridge", shelves: 3 });
  assert.equal(bottles.get(b.id)!.shelf, null);
  assert.equal(bottles.get(b.id)!.location_id, l.id);
  locations.remove(l.id);
  assert.equal(bottles.get(b.id)!.location_id, null);
});

test("settings round-trip", () => {
  assert.deepEqual(settings.set({ country: "United Kingdom", currency: "gbp" }), { country: "United Kingdom", currency: "GBP" });
});
