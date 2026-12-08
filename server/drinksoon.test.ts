import assert from "node:assert/strict";
import { test } from "node:test";
import { bottleCount, drinkSoon, drinkSoonSummary } from "../shared/drinksoon.js";

/** A bottle with just the parts the grouping reads. */
const bottle = (name: string, drink_until: number | null, extra: { quantity?: number; drink_from?: number | null; research?: null } = {}) => ({
  name,
  quantity: extra.quantity ?? 1,
  research: extra.research === null ? null : { drink_from: extra.drink_from ?? null, drink_until },
});
const names = (list: { name: string }[]) => list.map((b) => b.name);

test("bottles are grouped by the year their window closes", () => {
  const g = drinkSoon(
    [bottle("later", 2030), bottle("next", 2027), bottle("now", 2026), bottle("gone", 2024), bottle("long gone", 2019)],
    2026,
  );
  assert.deepEqual(names(g.past), ["long gone", "gone"], "longest overdue first");
  assert.deepEqual(names(g.thisYear), ["now"]);
  assert.deepEqual(names(g.nextYear), ["next"]);
  assert.deepEqual(names(g.noWindow), []);
});

test("bottles closing in the same year go by how long they have been ready, then by the order given", () => {
  const g = drinkSoon([bottle("b", 2026, { drink_from: 2024 }), bottle("a", 2026, { drink_from: 2020 }), bottle("c", 2026, { drink_from: 2024 })], 2026);
  assert.deepEqual(names(g.thisYear), ["a", "b", "c"]);
});

test("finished bottles are left out of everything", () => {
  const g = drinkSoon([bottle("drunk", 2020, { quantity: 0 }), bottle("drunk, unresearched", null, { quantity: 0, research: null })], 2026);
  assert.deepEqual(g, { past: [], thisYear: [], nextYear: [], noWindow: [] });
});

test("bottles with no window are counted apart, so the list is known to be partial", () => {
  const g = drinkSoon(
    [bottle("not researched", null, { research: null }), bottle("research had no window", null), bottle("open-ended", null, { drink_from: 2028 }), bottle("now", 2026)],
    2026,
  );
  assert.deepEqual(names(g.noWindow), ["not researched", "research had no window"]);
  assert.deepEqual(names(g.thisYear), ["now"], "a window with a start but no end is neither listed nor called missing");
});

test("the summary counts physical bottles and stays silent when nothing is pressing", () => {
  const g = drinkSoon([bottle("case", 2026, { quantity: 2 }), bottle("one", 2026), bottle("old", 2020), bottle("next", 2027)], 2026);
  assert.equal(bottleCount(g.thisYear), 3);
  assert.equal(drinkSoonSummary(g), "3 to drink this year, 1 past its window");
  assert.equal(drinkSoonSummary(drinkSoon([bottle("old", 2020, { quantity: 2 })], 2026)), "2 past their window");
  assert.equal(drinkSoonSummary(drinkSoon([bottle("one", 2026)], 2026)), "1 to drink this year");
  assert.equal(drinkSoonSummary(drinkSoon([bottle("next", 2027), bottle("none", null)], 2026)), "", "next year alone is not worth a line");
});
