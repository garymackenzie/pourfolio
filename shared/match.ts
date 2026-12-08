// Spotting a bottle that is already recorded, so adding it again can top up the
// existing record instead of making a second one. Pure functions, used by the web app.
import type { Bottle, BottleInput } from "./types.js";

/** What is being added: form values, so numbers may still be text. */
export interface MatchDraft {
  name?: string | null;
  producer?: string | null;
  vintage?: number | string | null;
  category?: Bottle["category"] | null;
  volume_ml?: number | string | null;
  barcode?: string | null;
}

type Existing = Pick<Bottle, "name" | "producer" | "vintage" | "category" | "volume_ml"> & { quantity?: number; barcode?: string };

// Words that say what kind of place made it rather than which one. People and labels
// include or drop them freely ("Château Margaux" / "Margaux", "Thornbridge Brewery" / "Thornbridge").
const NAME_FILLER = new Set(["the", "chateau", "ch", "domaine"]);
// A producer can lose more of them. A name cannot: "Estate Chardonnay" and "Chardonnay"
// from one producer are different wines.
const PRODUCER_FILLER = new Set([
  ...NAME_FILLER,
  "weingut", "bodega", "bodegas", "cantina", "tenuta", "maison", "cave", "caves",
  "winery", "wines", "wine", "vineyard", "vineyards", "estate", "estates", "cellars",
  "brewery", "brewing", "brewers", "brasserie", "brouwerij", "cidery", "cider",
  "co", "company", "ltd", "and",
]);

/** Lower case, no accents, no punctuation, one word per item. */
export function words(text: unknown): string[] {
  return String(text ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/æ/g, "ae")
    .replace(/œ/g, "oe")
    .replace(/ø/g, "o")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/** Drop filler words, unless that would leave nothing to compare. */
function significant(all: string[], filler: Set<string>): string[] {
  const kept = all.filter((w) => !filler.has(w));
  return kept.length ? kept : all;
}

/** Remove one run of `part` from `all`, if it is there. */
function without(all: string[], part: string[]): string[] {
  if (!part.length) return all;
  for (let i = 0; i + part.length <= all.length; i++) {
    if (part.every((w, j) => all[i + j] === w)) return [...all.slice(0, i), ...all.slice(i + part.length)];
  }
  return all;
}

const whole = (v: unknown): number | null => {
  const n = Math.trunc(Number(v));
  return v == null || v === "" || !Number.isFinite(n) || n <= 0 ? null : n;
};

interface Key {
  producer: string;
  /** The name with the producer and vintage taken out, so "Margaux" by "Château Margaux" equals "Château Margaux" by "Château Margaux". */
  wine: string;
  /** Producer and name together, as on the label. */
  full: string;
  /** The name as written, producer and all. */
  name: string;
  /** Whether the name alone says enough to match on when one side has no producer. */
  specific: boolean;
  vintage: number | null;
  volume: number | null;
  category: string;
}

function keyOf(b: MatchDraft): Key {
  const vintage = whole(b.vintage);
  const raw = words(b.name).filter((w) => vintage == null || w !== String(vintage));
  const producer = significant(words(b.producer), PRODUCER_FILLER);
  const name = significant(raw, NAME_FILLER);
  const wine = without(name, producer);
  return {
    producer: producer.join(""),
    wine: wine.join(""),
    full: [...producer, ...wine].join(""),
    name: name.join(""),
    specific: raw.length >= 2 && raw.join("").length >= 8,
    vintage,
    volume: whole(b.volume_ml),
    category: b.category ?? "",
  };
}

/** How sure a match is: 0 is no match, 2 is producer, name and vintage all agreeing. */
function strength(a: Key, b: Key): 0 | 1 | 2 {
  if (!a.full || !b.full) return 0;
  if (a.vintage !== b.vintage) return 0;
  if (a.category && b.category && a.category !== b.category) return 0;
  if (a.volume != null && b.volume != null && a.volume !== b.volume) return 0;
  if (!a.producer === !b.producer) return a.producer === b.producer && a.wine === b.wine ? 2 : 0;
  // Only one side names a producer: the names have to be equal (or one of them the whole label),
  // and say enough to be sure. "Reserve" alone could be anybody's.
  return (a.name === b.name || a.full === b.full) && a.specific && b.specific ? 1 : 0;
}

/**
 * The existing bottle that a new entry duplicates, or null.
 * Same producer, name and vintage, allowing for case, accents, punctuation and spacing.
 * A different vintage or a different known size is a different bottle.
 */
export function findMatch<T extends Existing>(draft: MatchDraft, existing: T[]): T | null {
  // The same barcode is the same product, whatever the two were called.
  const code = draft.barcode?.trim();
  const byCode = code ? existing.filter((b) => b.barcode === code) : [];
  if (byCode.length) return byCode.find((b) => (b.quantity ?? 0) > 0) ?? byCode[0]!;
  const d = keyOf(draft);
  if (!d.full) return null;
  let best: T | null = null;
  let bestScore = 0;
  for (const b of existing) {
    const k = keyOf(b);
    const s = strength(d, k);
    if (!s) continue;
    // Among several, prefer the surest, then the same known size, then one still in stock.
    const score = s * 4 + (d.volume != null && d.volume === k.volume ? 2 : 0) + ((b.quantity ?? 0) > 0 ? 1 : 0);
    if (score > bestScore) [best, bestScore] = [b, score];
  }
  return best;
}

const blank = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.length === 0);

// Details a new entry may know that the existing record does not.
const FILL = ["producer", "style", "varietals", "region", "country", "abv", "volume_ml", "purchased_from", "purchased_at", "reorder_url"] as const;

/**
 * What to change on an existing bottle when a new entry is added to it:
 * the stock goes up by the entry's quantity, and gaps are filled from the entry.
 * Nothing already recorded is overwritten.
 */
/** "Added 6 on 2026-12-08: 12.50 GBP each, from Darcy's. Gift from Sam." or "" when the entry adds nothing new. */
function batchNote(existing: Bottle, entry: BottleInput, more: number): string {
  const said = (v: unknown) => (blank(v) ? "" : String(v).trim());
  const price = existing.price_paid != null && !blank(entry.price_paid) && Number(entry.price_paid) !== existing.price_paid ? `${entry.price_paid}${entry.currency ? ` ${entry.currency}` : ""} each` : "";
  const from = !blank(existing.purchased_from) && said(entry.purchased_from) && said(entry.purchased_from) !== existing.purchased_from ? `from ${said(entry.purchased_from)}` : "";
  const note = !blank(existing.notes) && said(entry.notes) && !existing.notes.includes(said(entry.notes)) ? said(entry.notes) : "";
  if (!price && !from && !note) return "";
  const on = said(entry.purchased_at) || new Date().toISOString().slice(0, 10);
  const head = more > 0 ? `Added ${more} on ${on}` : `Noted on ${on}`;
  const facts = [price, from].filter(Boolean).join(", ");
  return [facts ? `${head}: ${facts}.` : `${head}.`, note].filter(Boolean).join(" ");
}

export function addTo(existing: Bottle, entry: BottleInput): BottleInput {
  const out: BottleInput = {};
  const more = Math.max(0, whole(entry.quantity) ?? 0);
  if (more > 0) out.quantity = existing.quantity + more;
  const fill = out as Record<string, unknown>;
  for (const k of FILL) if (blank(existing[k]) && !blank(entry[k])) fill[k] = entry[k];
  if (blank(existing.barcode) && !blank(entry.barcode)) out.barcode = entry.barcode;
  // What this batch cost and where it came from is kept as a line in the notes when the
  // record already holds an earlier batch's details, so it is not lost.
  const batch = batchNote(existing, entry, more);
  if (batch) out.notes = [existing.notes, batch].filter(Boolean).join("\n");
  else if (blank(existing.notes) && !blank(entry.notes)) out.notes = entry.notes;
  // A price means little without its currency, so they travel together.
  if (existing.price_paid == null && !blank(entry.price_paid)) {
    out.price_paid = entry.price_paid;
    if (entry.currency) out.currency = entry.currency;
  }
  // Photos come as a set: the back label belongs with its front.
  if (!existing.photo && entry.photo) {
    out.photo = entry.photo;
    if (!existing.more_photos.length && entry.more_photos?.length) out.more_photos = entry.more_photos;
  }
  // Where the new ones were put only matters if some were added and the record had no home.
  if (more > 0 && existing.location_id == null && entry.location_id != null) {
    out.location_id = entry.location_id;
    if (entry.shelf != null) out.shelf = entry.shelf;
  }
  return out;
}
