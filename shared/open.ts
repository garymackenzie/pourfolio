// How long a bottle has been open, and whether that is getting long for what is in it.
import { isSparkling } from "./placement.js";
import type { Bottle } from "./types.js";

const DAY = 86_400_000;
const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();

/** Nights since it was opened, by the calendar where the reader is: 0 today, 1 yesterday. */
export function daysOpen(pouredAtUtc: string, now = new Date()): number {
  const opened = new Date(pouredAtUtc.replace(" ", "T") + "Z");
  return Math.max(0, Math.round((midnight(now) - midnight(opened)) / DAY));
}

/**
 * Roughly how many days an opened bottle stays good, or null where it hardly matters.
 * Kept deliberately rough: bubbles go in a day or so, still wine and beer in about three,
 * and fortified wine and spirits keep for weeks.
 */
export function keepsDays(b: Pick<Bottle, "category" | "style">): number | null {
  const s = b.style.toLowerCase();
  if (b.category === "other" || b.category === "spirit" || /fortified|port|sherry|madeira|marsala/.test(s)) return null;
  return isSparkling(s) ? 1 : 3;
}

/** "opened today", "opened yesterday", "open 3 days", and whether that is longer than it keeps. */
export function openFor(b: Pick<Bottle, "category" | "style">, pouredAtUtc: string, now = new Date()): { label: string; long: boolean } {
  const days = daysOpen(pouredAtUtc, now);
  const keeps = keepsDays(b);
  return {
    label: days === 0 ? "opened today" : days === 1 ? "opened yesterday" : `open ${days} days`,
    long: keeps != null && days > keeps,
  };
}
