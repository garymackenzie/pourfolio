// Which bottles want drinking, worked out from the drinking window research gave each one.
// Pure functions, shared by the web app (the drink-soon view and the line on the Cellar page) and the tests.
import type { Bottle } from "./types.js";

type BottleLike = Pick<Bottle, "quantity"> & { category?: Bottle["category"] } & { research: Pick<NonNullable<Bottle["research"]>, "drink_from" | "drink_until"> | null };

export interface DrinkSoon<T> {
  /** The window closed before this year. Longest overdue first. */
  past: T[];
  /** The window closes this year. */
  thisYear: T[];
  /** The window closes next year: nothing to do yet, but worth knowing. */
  nextYear: T[];
  /** In stock, but with no window at all (not researched yet, or research could not say), so missing from the lists above. */
  noWindow: T[];
}

/**
 * Sort the bottles in stock by how soon their drinking window closes.
 * A bottle whose window has a start but no end is left out altogether: it has a window, just not one that runs out.
 * The year is passed in rather than read from the clock so the answer can be tested.
 */
export function drinkSoon<T extends BottleLike>(bottles: T[], year: number): DrinkSoon<T> {
  const out: DrinkSoon<T> = { past: [], thisYear: [], nextYear: [], noWindow: [] };
  for (const b of bottles) {
    if (b.quantity <= 0) continue;
    const until = b.research?.drink_until ?? null;
    if (until == null) {
      // Spirits do not have a drinking window, so they are not missing one.
      if (b.research?.drink_from == null && b.category !== "spirit") out.noWindow.push(b);
    } else if (until < year) out.past.push(b);
    else if (until === year) out.thisYear.push(b);
    else if (until === year + 1) out.nextYear.push(b);
  }
  // Soonest to close first; among those closing together, the one that has been ready longest.
  // Array.sort is stable, so anything still tied keeps the order it arrived in.
  const soonest = (a: T, b: T) =>
    (a.research?.drink_until ?? 0) - (b.research?.drink_until ?? 0) || (a.research?.drink_from ?? 0) - (b.research?.drink_from ?? 0);
  out.past.sort(soonest);
  out.thisYear.sort(soonest);
  out.nextYear.sort(soonest);
  return out;
}

/** How many physical bottles a list stands for: a case of six is six to drink, not one. */
export const bottleCount = (list: Pick<Bottle, "quantity">[]) => list.reduce((n, b) => n + b.quantity, 0);

/**
 * One quiet line for the Cellar page, e.g. "3 to drink this year, 1 past its window".
 * Empty when nothing is pressing, so the page says nothing at all.
 */
export function drinkSoonSummary(groups: Pick<DrinkSoon<Pick<Bottle, "quantity">>, "past" | "thisYear">): string {
  const due = bottleCount(groups.thisYear);
  const past = bottleCount(groups.past);
  return [due > 0 && `${due} to drink this year`, past > 0 && `${past} past ${past === 1 ? "its" : "their"} window`].filter(Boolean).join(", ");
}
