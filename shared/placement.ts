// Slot geometry, temperature zones and placement suggestions.
// Pure functions, shared by the server (validation) and the web app (drawing and suggesting).
import type { Bottle, Location, Placement, Zone } from "./types.js";

type BottleLike = Pick<Bottle, "id" | "category" | "style" | "slot_width"> & { research?: Bottle["research"] };

export const isSparkling = (style: string) => /spark|champ|cava|prosecco|cr[eé]mant|franciacorta|sekt|p[eé]t[- ]?nat/i.test(style);

export function slotsOn(l: Location, shelf: number): number {
  return Math.max(0, l.shelf_slots[String(shelf)] ?? l.slots);
}

export function zoneFor(l: Location, shelf: number): Zone | null {
  return l.zones.find((z) => shelf >= z.from && shelf <= z.to) ?? null;
}

/** In an alternating rack every other bottle goes in neck first, so you see its base. */
export function neckOut(l: Location, shelf: number, slot: number): boolean {
  return l.alternating && (shelf + slot) % 2 === 1;
}

/** The temperature a bottle would ideally be kept at, ready to serve. */
export function targetTemp(b: BottleLike): number {
  const researched = b.research?.serve_temp_c;
  if (typeof researched === "number" && researched > 0 && researched < 25) return researched;
  const s = b.style.toLowerCase();
  if (b.category === "beer") {
    if (/stout|porter|barley|quad|dubbel|tripel|imperial/.test(s)) return 12;
    if (/lager|pils|helles|k[oö]lsch|wheat|wit|sour|gose/.test(s)) return 5;
    return 8;
  }
  if (b.category === "cider") return 8;
  if (b.category === "other") return 12;
  if (b.category === "spirit") return 18; // room temperature: a spirit has no business in a wine fridge
  if (isSparkling(s)) return 7;
  if (/dessert|sweet|sauternes|tokaj|ice ?wine/.test(s)) return 8;
  if (/ros[eé]|pink/.test(s)) return 9;
  if (/white|blanc|bianco/.test(s)) return 10;
  if (/orange|amber/.test(s)) return 12;
  if (/fortified|port|sherry|madeira/.test(s)) return 14;
  return 15; // red, and anything unlabelled
}

/** slot -> placement covering it, for one shelf. */
export function occupancy(l: Location, shelf: number, placements: Placement[], widthOf: (bottleId: number) => number): Map<number, Placement> {
  const map = new Map<number, Placement>();
  for (const p of placements) {
    if (p.location_id !== l.id || p.shelf !== shelf) continue;
    for (let i = 0; i < widthOf(p.bottle_id); i++) map.set(p.slot + i, p);
  }
  return map;
}

/** Can a bottle of this width go here? `ignore` is a placement being moved. */
export function fits(l: Location, shelf: number, slot: number, width: number, placements: Placement[], widthOf: (id: number) => number, ignore?: number): boolean {
  if (shelf < 1 || shelf > l.shelves || slot < 1 || slot + width - 1 > slotsOn(l, shelf)) return false;
  const taken = occupancy(l, shelf, placements.filter((p) => p.id !== ignore), widthOf);
  for (let i = 0; i < width; i++) if (taken.has(slot + i)) return false;
  return true;
}

export interface Suggestion {
  location_id: number;
  shelf: number;
  slot: number;
  zone: Zone | null;
  target: number;
  reason: string;
}

/**
 * The best free slot for a bottle: the zone closest to its ideal temperature,
 * then beside another of the same bottle, then the first gap from the top.
 */
export function suggest(b: BottleLike, locations: Location[], placements: Placement[], bottles: BottleLike[], ignore?: number): Suggestion | null {
  const widthOf = (id: number) => bottles.find((x) => x.id === id)?.slot_width ?? 1;
  const target = targetTemp(b);
  let best: (Suggestion & { score: number }) | null = null;
  for (const l of locations) {
    if (l.slots === 0 && Object.keys(l.shelf_slots).length === 0) continue;
    for (let shelf = 1; shelf <= l.shelves; shelf++) {
      const zone = zoneFor(l, shelf);
      const taken = occupancy(l, shelf, placements.filter((p) => p.id !== ignore), widthOf);
      for (let slot = 1; slot <= slotsOn(l, shelf); slot++) {
        if (!fits(l, shelf, slot, b.slot_width, placements, widthOf, ignore)) continue;
        const beside = [slot - 1, slot + b.slot_width].some((n) => taken.get(n)?.bottle_id === b.id);
        // Lower is better. A location without zones ranks behind any zone within 6 degrees.
        const score = (zone ? Math.abs(zone.temp_c - target) : 6) * 100 - (beside ? 50 : 0) + shelf + slot / 100;
        if (!best || score < best.score) {
          const where = zone ? `${zone.name || "zone"} at ${zone.temp_c}°C, closest to its ideal ${target}°C` : "first free slot";
          best = { location_id: l.id, shelf, slot, zone, target, score, reason: beside ? `${where}, beside the same bottle` : where };
        }
      }
    }
  }
  if (!best) return null;
  const { score: _score, ...rest } = best;
  return rest;
}

/** Placed bottles sitting 3 degrees or more from ideal when a better zone has room. */
export function misplaced(locations: Location[], placements: Placement[], bottles: BottleLike[]): { placement: Placement; from: Zone; to: Suggestion }[] {
  const out: { placement: Placement; from: Zone; to: Suggestion }[] = [];
  for (const p of placements) {
    const l = locations.find((x) => x.id === p.location_id);
    const b = bottles.find((x) => x.id === p.bottle_id);
    const zone = l && zoneFor(l, p.shelf);
    if (!l || !b || !zone) continue;
    const off = Math.abs(zone.temp_c - targetTemp(b));
    if (off < 3) continue;
    const to = suggest(b, locations, placements, bottles, p.id);
    if (to?.zone && Math.abs(to.zone.temp_c - to.target) < off) out.push({ placement: p, from: zone, to });
  }
  return out;
}

export const isSlotted = (l: Location) => l.slots > 0 || Object.values(l.shelf_slots).some((n) => n > 0);
