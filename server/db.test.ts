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
  const after = bottles.pour(b.id, null, 4, "good")!;
  assert.equal(after.quantity, 0);
  assert.equal(bottles.pour(b.id, null, null, "")!.quantity, 0);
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
  assert.deepEqual(settings.set({ country: "United Kingdom", currency: "gbp" }), { country: "United Kingdom", currency: "GBP", shops: "", weekly_insights: false });
  assert.equal(settings.set({ shops: "Darcy's Wine, Cheltenham" }).shops, "Darcy's Wine, Cheltenham");
});

const { placements, users, ratings, events } = await import("./db.js");
const { suggest, misplaced, targetTemp, neckOut } = await import("../shared/placement.js");

test("the first profile inherits what was recorded before profiles existed", () => {
  const b = bottles.create({ name: "Old favourite", quantity: 2 });
  bottles.pour(b.id, null, 5, "from before"); // no user: rating is not attributed
  assert.deepEqual(bottles.get(b.id)!.ratings, []);
  const ann = users.create("Ann");
  const bob = users.create("Bob");
  assert.throws(() => users.create("ann"));
  ratings.set(ann.id, b.id, 5, "lovely");
  ratings.set(bob.id, b.id, 2, "");
  ratings.set(ann.id, b.id, 4, ""); // changing stars keeps the note
  assert.deepEqual(bottles.get(b.id)!.ratings.map((r) => [r.user_id, r.rating, r.note]), [[ann.id, 4, "lovely"], [bob.id, 2, ""]]);
  events.log(bob.id, "poured", b, "1 left");
  assert.equal(events.list(b.id)[0].user_name, "Bob");
});

test("slots: wide bottles take two, overlaps and overfilling are refused, pouring frees a slot", () => {
  const l = locations.create({ name: "Slotted", shelves: 2, slots: 4, shelf_slots: { "2": 3 } });
  const red = bottles.create({ name: "Red", style: "Red", quantity: 2 });
  const fizz = bottles.create({ name: "Fizz", style: "Champagne", quantity: 1 });
  assert.equal(fizz.slot_width, 2);
  placements.put({ bottle_id: red.id, location_id: l.id, shelf: 1, slot: 2 });
  assert.throws(() => placements.put({ bottle_id: fizz.id, location_id: l.id, shelf: 1, slot: 1 }), /two free slots/);
  assert.throws(() => placements.put({ bottle_id: fizz.id, location_id: l.id, shelf: 2, slot: 3 })); // would hang off the short shelf
  const f = placements.put({ bottle_id: fizz.id, location_id: l.id, shelf: 1, slot: 3 });
  assert.throws(() => placements.put({ bottle_id: red.id, location_id: l.id, shelf: 1, slot: 4 }), /taken/);
  const second = placements.put({ bottle_id: red.id, location_id: l.id, shelf: 2, slot: 1 });
  assert.throws(() => placements.put({ bottle_id: red.id, location_id: l.id, shelf: 2, slot: 2 }), /already in a slot/);
  placements.put({ id: f.id, bottle_id: fizz.id, location_id: l.id, shelf: 2, slot: 2 }); // move
  bottles.pour(red.id, null, null, "", second.id);
  const left = placements.list().filter((p) => p.bottle_id === red.id);
  assert.deepEqual(left.map((p) => [p.shelf, p.slot]), [[1, 2]]);
  locations.update(l.id, { name: "Slotted", shelves: 1, slots: 4 }); // shelf 2 disappears
  assert.equal(placements.list().filter((p) => p.bottle_id === fizz.id).length, 0);
});

test("suggestions pick the zone nearest the bottle's ideal temperature", () => {
  const l = locations.create({
    name: "Dual zone", shelves: 4, slots: 3,
    zones: [{ name: "Upper", from: 1, to: 2, temp_c: 7 }, { name: "Lower", from: 3, to: 4, temp_c: 13 }],
  });
  const red = bottles.create({ name: "Zone red", style: "Red", quantity: 2 });
  const white = bottles.create({ name: "Zone white", style: "White", quantity: 1 });
  const all = () => bottles.list();
  const only = [locations.get(l.id)!];
  assert.equal(targetTemp(red), 15);
  assert.deepEqual([suggest(red, only, [], all())!.shelf, suggest(white, only, [], all())!.shelf], [3, 1]);
  // A second bottle of the same wine goes beside the first.
  const first = placements.put({ bottle_id: red.id, location_id: l.id, shelf: 4, slot: 2 });
  const next = suggest(red, only, [first], all())!;
  assert.deepEqual([next.shelf, next.slot], [4, 1]);
  // A red left in the cold zone is flagged, with somewhere warmer to go.
  const cold = placements.put({ bottle_id: red.id, location_id: l.id, shelf: 1, slot: 1 });
  const flagged = misplaced(only, [first, cold], all());
  assert.equal(flagged.length, 1);
  assert.equal(flagged[0].to.zone!.temp_c, 13);
  assert.notEqual(neckOut(only[0], 1, 1), neckOut(only[0], 1, 2));
});

test("a bottle keeps its extra label photos, and deleting it reports every photo file", () => {
  const b = bottles.create({ name: "Two labels", photo: "front-1.jpg", more_photos: ["back-1.jpg", "../../etc/neck-1.jpg", ""] });
  assert.deepEqual(b.more_photos, ["back-1.jpg", "neck-1.jpg"]);
  assert.deepEqual(bottles.get(b.id)!.more_photos, ["back-1.jpg", "neck-1.jpg"]);
  assert.deepEqual(bottles.create({ name: "One label", photo: "only.jpg" }).more_photos, []);
  assert.deepEqual(bottles.remove(b.id), ["front-1.jpg", "back-1.jpg", "neck-1.jpg"]);
});

test("a special bottle keeps its flag and reason, and records when one was last opened", () => {
  const b = bottles.create({ name: "Krug Grande Cuvée", quantity: 2, special: true, special_note: "  For the tenth anniversary " });
  assert.equal(b.special, true);
  assert.equal(b.special_note, "For the tenth anniversary");
  assert.equal(b.last_poured_at, null);
  assert.equal(bottles.create({ name: "Everyday red" }).special, false);
  const after = bottles.pour(b.id, null, null, "")!;
  assert.match(after.last_poured_at ?? "", /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d$/);
  assert.equal(bottles.update(b.id, { special: false })!.special, false);
});

test("a spirit keeps its age statement and cask, and other kinds do without", () => {
  const b = bottles.create({ name: "Lagavulin 16", category: "spirit", style: "Single malt Scotch", age_years: "16" as never, cask: " Ex-bourbon and sherry ", abv: 43, volume_ml: 700 });
  assert.equal(b.category, "spirit");
  assert.equal(b.age_years, 16);
  assert.equal(b.cask, "Ex-bourbon and sherry");
  assert.equal(bottles.create({ name: "No age", category: "spirit", age_years: 0 }).age_years, null);
  assert.equal(bottles.create({ name: "Everyday red" }).age_years, null);
});
