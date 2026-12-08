import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-open-test-"));
const { bottles, pours, users } = await import("./db.js");
const { daysOpen, keepsDays, openFor } = await import("../shared/open.js");

test("an opened bottle leaves stock at once and stays open until it is finished", () => {
  const sam = users.create("Sam");
  const b = bottles.create({ name: "Rioja", quantity: 2 });
  assert.equal(bottles.pour(b.id, sam.id, null, "")!.quantity, 1);

  const [open] = pours.open();
  assert.equal(open.bottle_id, b.id);
  assert.equal(open.user_id, sam.id);
  assert.equal(open.finished_at, null);
  assert.ok(open.poured_at);

  const done = pours.finish(open.id, sam.id, 4, "better on day two")!;
  assert.ok(done.finished_at);
  assert.equal(done.rating, 4);
  assert.equal(done.note, "better on day two");
  assert.deepEqual(pours.open(), []);
  assert.equal(bottles.get(b.id)!.quantity, 1, "finishing does not take another out of stock");
  assert.deepEqual(bottles.get(b.id)!.ratings.map((r) => [r.user_id, r.rating, r.note]), [[sam.id, 4, "better on day two"]]);
});

test("finishing without a rating keeps what was said at opening", () => {
  const b = bottles.create({ name: "Chablis" });
  bottles.pour(b.id, null, 5, "lovely");
  const done = pours.finish(pours.open()[0].id, null, null, "")!;
  assert.equal(done.rating, 5);
  assert.equal(done.note, "lovely");
  assert.equal(bottles.get(b.id)!.ratings.length, 0, "nobody in particular rated it");
});

test("a bottle is only finished once", () => {
  const b = bottles.create({ name: "Shared on two phones" });
  bottles.pour(b.id, null, null, "");
  const { id } = pours.open()[0];
  assert.ok(pours.finish(id, null, null, ""));
  assert.equal(pours.finish(id, null, 2, "too late"), null);
  assert.equal(pours.get(id)!.rating, null);
  assert.equal(pours.finish(9999, null, null, ""), null);
});

test("a bottle finished as it is opened is never listed as open", () => {
  const b = bottles.create({ name: "A can of lager", category: "beer", quantity: 4 });
  assert.equal(bottles.pour(b.id, null, null, "", undefined, true)!.quantity, 3);
  assert.deepEqual(pours.open(), []);
  assert.ok(bottles.pours(b.id)[0].finished_at);
});

test("open bottles are listed longest open first, and go with their bottle when it is deleted", () => {
  const a = bottles.create({ name: "First" });
  const b = bottles.create({ name: "Second" });
  bottles.pour(a.id, null, null, "");
  bottles.pour(b.id, null, null, "");
  assert.deepEqual(pours.open().map((p) => p.bottle_id), [a.id, b.id]);
  bottles.remove(a.id);
  assert.deepEqual(pours.open().map((p) => p.bottle_id), [b.id]);
});

const utc = (d: Date) => d.toISOString().slice(0, 19).replace("T", " ");

test("how long a bottle has been open is counted in calendar days", () => {
  const now = new Date(2026, 11, 8, 9, 0); // a Tuesday morning, local time
  assert.equal(daysOpen(utc(new Date(2026, 11, 8, 8, 0)), now), 0);
  assert.equal(daysOpen(utc(new Date(2026, 11, 7, 21, 0)), now), 1, "last night is yesterday, though only twelve hours ago");
  assert.equal(daysOpen(utc(new Date(2026, 11, 4, 21, 0)), now), 4);
  assert.equal(daysOpen(utc(new Date(2026, 11, 9, 0, 0)), now), 0, "a clock that is slightly out never gives a negative");
});

test("the warning comes sooner for bubbles, and not at all for what keeps", () => {
  assert.equal(keepsDays({ category: "wine", style: "Red" }), 3);
  assert.equal(keepsDays({ category: "beer", style: "IPA" }), 3);
  assert.equal(keepsDays({ category: "wine", style: "Champagne" }), 1);
  assert.equal(keepsDays({ category: "wine", style: "Tawny Port" }), null);
  assert.equal(keepsDays({ category: "other", style: "Single malt" }), null);

  const now = new Date(2026, 11, 8, 20, 0);
  const ago = (days: number) => utc(new Date(2026, 11, 8 - days, 19, 0));
  const red = { category: "wine", style: "Red" } as const;
  assert.deepEqual(openFor(red, ago(0), now), { label: "opened today", long: false });
  assert.deepEqual(openFor(red, ago(1), now), { label: "opened yesterday", long: false });
  assert.deepEqual(openFor(red, ago(3), now), { label: "open 3 days", long: false });
  assert.deepEqual(openFor(red, ago(4), now), { label: "open 4 days", long: true });
  assert.deepEqual(openFor({ category: "wine", style: "Sparkling" }, ago(2), now), { label: "open 2 days", long: true });
  assert.deepEqual(openFor({ category: "other", style: "Whisky" }, ago(30), now), { label: "open 30 days", long: false });
});

test("an opening made by mistake can be put back, but only while the bottle is open", async () => {
  const { bottles, pours } = await import("./db.js");
  const b = bottles.create({ name: "Opened by mistake", quantity: 2 });
  bottles.pour(b.id, null, null, "");
  const open = pours.open().find((p) => p.bottle_id === b.id)!;
  assert.equal(bottles.get(b.id)!.quantity, 1);
  assert.ok(pours.putBack(open.id));
  assert.equal(bottles.get(b.id)!.quantity, 2);
  assert.equal(pours.open().some((p) => p.bottle_id === b.id), false);
  assert.equal(bottles.get(b.id)!.last_poured_at, null);
  // Once finished, it is drunk: there is nothing to put back.
  bottles.pour(b.id, null, null, "", undefined, true);
  const done = bottles.pours(b.id)[0]!;
  assert.equal(pours.putBack(done.id), null);
  assert.equal(bottles.get(b.id)!.quantity, 1);
});
