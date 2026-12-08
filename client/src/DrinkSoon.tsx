import { useMemo } from "react";
import { bottleCount, drinkSoon } from "../../shared/drinksoon";
import type { Bottle } from "../../shared/types";
import { BottleCard, type Shared } from "./App";
import { whereLabel } from "./ui";

/** "2019–2024", the same way the bottle's own page writes it; a single year when the window opens and closes in one. */
function years(b: Bottle): string {
  const { drink_from: from, drink_until: until } = b.research ?? {};
  return from === until ? String(until) : `${from ?? "Now"}–${until ?? "?"}`;
}

/** Why the window is what it is and, for a bottle being kept, what it is being kept for: worth seeing before deciding to open it. */
const why = (b: Bottle) => [b.research?.drink_window_note, b.special && b.special_note && `✦ ${b.special_note}`].filter(Boolean).join(" ");

const bottlesWord = (n: number) => `${n} bottle${n === 1 ? "" : "s"}`;

/** What is in stock and wants drinking: past its window, due this year, and what is coming next year. */
export function DrinkSoon({ bottles, locations, placements }: Shared) {
  const year = new Date().getFullYear();
  const groups = useMemo(() => drinkSoon(bottles, year), [bottles, year]);
  const unknown = bottleCount(groups.noWindow);

  // Each card carries the years of its window in place of the usual "Past its window" pill: the heading already says that.
  const group = (heading: string, list: Bottle[], tone: "warn" | "wait", quiet = false) =>
    list.length > 0 && (
      <section className={`drink-group ${quiet ? "quiet" : ""}`}>
        <h2>
          {heading} <span>{bottlesWord(bottleCount(list))}</span>
        </h2>
        <ul className="grid">
          {list.map((b) => (
            <BottleCard key={b.id} b={b} where={whereLabel(b, locations, placements)} why={why(b)} window={{ label: years(b), tone }} />
          ))}
        </ul>
      </section>
    );

  const nothing = !groups.past.length && !groups.thisYear.length && !groups.nextYear.length;
  return (
    <>
      <a className="back" href="#/">‹ Cellar</a>
      <header className="masthead">
        <h1>Drink soon</h1>
        <p className="muted">Bottles in stock whose drinking window has closed or is about to.</p>
      </header>

      {nothing && <p className="muted pad">Nothing needs drinking soon.</p>}
      {group("Past their window", groups.past, "warn")}
      {group("Drink this year", groups.thisYear, "warn")}
      {group(`Coming up in ${year + 1}`, groups.nextYear, "wait", true)}

      {unknown > 0 && (
        <p className="muted small">
          {bottlesWord(unknown)} in stock {unknown === 1 ? "has" : "have"} no drinking window yet, so {nothing ? "there may be more to list" : "this list may not be complete"}.
        </p>
      )}
    </>
  );
}
