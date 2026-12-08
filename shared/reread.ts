import { SCAN_FIELDS, type Bottle, type BottleInput, type Category, type ScanField } from "./types.js";

/** Which bottles to go back over. */
export type RereadScope = "other" | "gaps" | "all";

const blank = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);
// Fields that only make sense for one kind of drink.
const ONLY_FOR: Partial<Record<ScanField, Category>> = { age_years: "spirit", cask: "spirit" };
const LABELS: Record<ScanField | "category", string> = {
  category: "kind", name: "name", producer: "producer", vintage: "vintage", style: "style", varietals: "varietals", region: "region",
  country: "country", abv: "ABV", volume_ml: "size", age_years: "age", cask: "cask",
};

/** The details a bottle could have but does not. */
export function gaps(b: Pick<Bottle, ScanField | "category">): ScanField[] {
  return SCAN_FIELDS.filter((f) => blank(b[f]) && (!ONLY_FOR[f] || ONLY_FOR[f] === b.category));
}

export function inScope(b: Pick<Bottle, ScanField | "category">, scope: RereadScope): boolean {
  if (scope === "all") return true;
  if (scope === "other") return b.category === "other";
  return b.category === "other" || gaps(b).length > 0;
}

/**
 * What a fresh reading of the label adds to a bottle. It only fills in what is empty, and only
 * gives a kind to a bottle filed under "other": anything a person entered is left as it is.
 */
export function fillFrom(b: Pick<Bottle, ScanField | "category">, read: Partial<Pick<Bottle, ScanField | "category">>): { patch: BottleInput; changed: string[] } {
  const patch: BottleInput = {};
  const changed: string[] = [];
  let category = b.category;
  if (b.category === "other" && read.category && read.category !== "other") {
    category = patch.category = read.category;
    changed.push(`${LABELS.category}: ${read.category}`);
  }
  for (const f of SCAN_FIELDS) {
    if (!blank(b[f]) || blank(read[f])) continue;
    if (ONLY_FOR[f] && ONLY_FOR[f] !== category) continue;
    (patch as Record<string, unknown>)[f] = read[f];
    changed.push(LABELS[f]);
  }
  return { patch, changed };
}
