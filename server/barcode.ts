import type { BarcodeLookup, BottleInput, Category, ScanField } from "../shared/types.js";

/** A product as Open Food Facts describes it: only the parts used here, any of which may be missing. */
export interface OffProduct {
  product_name?: string;
  product_name_en?: string;
  generic_name?: string;
  brands?: string;
  categories_tags?: string[];
  origins_tags?: string[];
  manufacturing_places?: string;
  quantity?: string;
  product_quantity?: string | number;
  product_quantity_unit?: string;
  alcohol_100g?: string | number;
  image_front_url?: string;
  nutriments?: { alcohol?: string | number; alcohol_100g?: string | number; alcohol_value?: string | number };
}

const FIELDS = "product_name,product_name_en,generic_name,brands,categories_tags,origins_tags,manufacturing_places,quantity,product_quantity,product_quantity_unit,nutriments,image_front_url";
/** Says what is asking, as Open Food Facts requests, and nothing about who is running it. */
const USER_AGENT = "Pourfolio/1.0 (self-hosted cellar app)";

/** A retail barcode is 8 to 14 digits (EAN-8, UPC-A, EAN-13, GTIN-14). Spaces and dashes typed by hand are dropped. */
export function cleanBarcode(raw: string): string | null {
  const code = raw.replace(/[\s-]/g, "");
  return /^\d{8,14}$/.test(code) ? code : null;
}

/** "en:wines-from-france" -> "wines from france" */
const plain = (tag: string) => tag.replace(/^[a-z]{2,3}:/, "").replace(/-/g, " ");
const titleCase = (s: string) => s.replace(/(^|[\s-])\p{Ll}/gu, (c) => c.toUpperCase());
const num = (v: unknown): number | null => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v.replace(",", ".")) : NaN;
  return Number.isFinite(n) ? n : null;
};

function categoryOf(words: string[]): Category {
  const has = (re: RegExp) => words.some((w) => re.test(w));
  if (has(/\b(ciders?|perry|perries)\b/)) return "cider";
  // Not "ales": ginger ale is no beer, and every real ale is also filed under beers.
  if (has(/\bbeers?\b/)) return "beer";
  if (has(/\b(wines?|champagnes?)\b/)) return "wine";
  if (has(/\b(spirits?|whisk(?:y|ies|ey|eys)|gins?|rums?|vodkas?|tequilas?|mezcals?|brand(?:y|ies)|cognacs?|armagnacs?|liqueurs?|eaux? de vie)\b/)) return "spirit";
  return "other";
}

// The first match wins, so the order matters: a sparkling rosé is Sparkling, an IPA is not just a pale ale.
const WINE_STYLES: [RegExp, string][] = [
  [/\bchampagnes?\b/, "Champagne"],
  [/\b(sparkling|cremant|cavas?|prosecco)\b/, "Sparkling"],
  [/\b(fortified|ports?|sherry|sherries|madeira)\b/, "Fortified"],
  [/\b(dessert|sweet) wines?\b/, "Dessert"],
  [/\brose wines?\b/, "Rosé"],
  [/\bwhite wines?\b/, "White"],
  [/\bred wines?\b/, "Red"],
];
const BEER_STYLES: [RegExp, string][] = [
  [/\bindia pale ales?\b|\bipas?\b/, "IPA"],
  [/\bstouts?\b/, "Stout"],
  [/\bporters?\b/, "Porter"],
  [/\b(pils|pilsners?|pilseners?)\b/, "Pilsner"],
  [/\b(wheat|white|weiss|weizen) ?beers?\b|\bwitbiers?\b/, "Wheat beer"],
  [/\b(sours?|lambics?|gueuzes?)\b/, "Sour"],
  [/\bpale ales?\b/, "Pale ale"],
  [/\blagers?\b/, "Lager"],
  [/\bales?\b/, "Ale"],
];

function styleOf(category: Category, words: string[]): string | null {
  const table = category === "wine" ? WINE_STYLES : category === "beer" ? BEER_STYLES : [];
  for (const [re, style] of table) if (words.some((w) => re.test(w))) return style;
  return null;
}

/** Where it was made, not where it is sold: the origin if given, else a "wines from France" kind of category. */
function countryOf(p: OffProduct, words: string[]): string | null {
  const origin = p.origins_tags?.find((t) => /^en:[a-z-]+$/.test(t) && !/unknown|european-union/.test(t));
  if (origin) return titleCase(plain(origin));
  const from = words.map((w) => /^(?:wines?|beers?|ciders?) from (.+)$/.exec(w)?.[1]).find(Boolean);
  if (from) return titleCase(from.replace(/^the /, ""));
  const made = p.manufacturing_places?.split(",").pop()?.trim();
  return made && /^[\p{L} .'-]{3,40}$/u.test(made) ? made : null;
}

const ML_PER: Record<string, number> = { ml: 1, cl: 10, dl: 100, l: 1000, lt: 1000, litre: 1000, litres: 1000, liter: 1000, liters: 1000 };

/**
 * The size of one bottle or can, and how many the barcode covers.
 * "33 cl" -> 330 ml, one. "0,75 L" -> 750 ml, one. "4 x 440ml" -> 440 ml, four.
 */
export function parseQuantity(text: string): { volume_ml: number; count: number } | null {
  const m = /(?:(\d{1,3})\s*[x×*]\s*)?(\d+(?:[.,]\d+)?)\s*(ml|cl|dl|litres?|liters?|lt|l)\b/i.exec(text);
  if (!m) return null;
  const volume = Math.round(Number(m[2]!.replace(",", ".")) * ML_PER[m[3]!.toLowerCase()]!);
  // A size that makes no sense for a drink ("0.5 ml", "5000 l") is more likely a typo than a size.
  if (volume < 20 || volume > 30_000) return null;
  return { volume_ml: volume, count: m[1] ? Math.max(1, Number(m[1])) : 1 };
}

type Sources = Extract<BarcodeLookup, { status: "found" }>["sources"];

/** Turn what Open Food Facts knows into the start of a bottle, leaving out anything it does not say. */
export function draftFromProduct(p: OffProduct): { draft: BottleInput; sources: Sources } {
  const words = (p.categories_tags ?? []).map(plain);
  const category = categoryOf(words);
  const draft: BottleInput = { category };
  const name = (p.product_name || p.product_name_en || p.generic_name || "").trim();
  if (name) draft.name = name.slice(0, 200);
  const producer = p.brands?.split(",")[0]?.trim();
  if (producer) draft.producer = producer.slice(0, 200);
  // The name often says what the categories do not: "Draught Stout" filed only under beers.
  const style = styleOf(category, [name.toLowerCase(), ...words]);
  if (style) draft.style = style;
  const country = countryOf(p, words);
  if (country) draft.country = country;
  const abv = num(p.nutriments?.alcohol) ?? num(p.alcohol_100g) ?? num(p.nutriments?.alcohol_100g) ?? num(p.nutriments?.alcohol_value);
  if (abv != null && abv > 0 && abv <= 80) draft.abv = Math.round(abv * 10) / 10;
  const size = parseQuantity(p.quantity ?? "");
  const listed = num(p.product_quantity);
  if (size) {
    draft.volume_ml = size.volume_ml;
    // A multipack's barcode stands for every can in it.
    if (size.count > 1) draft.quantity = size.count;
  } else if (listed != null && listed >= 20 && listed <= 30_000 && (p.product_quantity_unit ?? "ml") === "ml") {
    draft.volume_ml = Math.round(listed);
  }
  // Open Food Facts is written by volunteers, so every field it filled in is marked as worth a check.
  const sources: Sources = {};
  for (const f of ["name", "producer", "style", "country", "abv", "volume_ml"] satisfies ScanField[]) if (draft[f] != null) sources[f] = "lookup";
  return { draft, sources };
}

/**
 * Look a barcode up in Open Food Facts: free, needs no key, and is told nothing but the number.
 * The address can be changed, for testing or to use a mirror.
 */
export async function lookUpBarcode(
  code: string,
  get: typeof fetch = fetch,
  base = process.env.POURFOLIO_BARCODE_API || "https://world.openfoodfacts.org",
): Promise<BarcodeLookup> {
  const unavailable = (reason: string): BarcodeLookup => ({ status: "unavailable", code, reason });
  try {
    const res = await get(`${base.replace(/\/+$/, "")}/api/v2/product/${code}.json?fields=${FIELDS}`, {
      headers: { accept: "application/json", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(10_000),
    });
    // An unknown barcode is answered with 404 or, from older servers, with 200 and "status": 0.
    if (res.status === 404) return { status: "not_found", code };
    if (!res.ok) return unavailable(`Open Food Facts answered ${res.status} when asked about this barcode.`);
    const body = (await res.json()) as { status?: number | string; product?: OffProduct };
    if (!body.product || Number(body.status) === 0) return { status: "not_found", code };
    const { draft, sources } = draftFromProduct(body.product);
    // A page with neither a name nor a maker is no better than no page.
    if (!draft.name && !draft.producer) return { status: "not_found", code };
    draft.barcode = code;
    const image = body.product.image_front_url;
    return { status: "found", code, draft, sources, ...(image && /^https?:\/\//.test(image) ? { image_url: image } : {}) };
  } catch {
    return unavailable("Open Food Facts could not be reached to look this barcode up.");
  }
}

/**
 * Fetch a product's picture to keep as the bottle's photo. Only a JPEG of sensible size, and only
 * from Open Food Facts or the address the lookup was pointed at. Any trouble just means no photo.
 */
export async function fetchProductPhoto(
  url: string,
  get: typeof fetch = fetch,
  base = process.env.POURFOLIO_BARCODE_API || "https://world.openfoodfacts.org",
): Promise<Buffer | null> {
  try {
    const host = new URL(url).hostname;
    if (!host.endsWith("openfoodfacts.org") && host !== new URL(base).hostname) return null;
    const res = await get(url, { headers: { "user-agent": USER_AGENT }, signal: AbortSignal.timeout(8_000) });
    if (!res.ok || !/^image\/jpe?g/.test(res.headers.get("content-type") ?? "")) return null;
    const bytes = Buffer.from(await res.arrayBuffer());
    // JPEG files start FF D8; anything else is not what it claims to be.
    return bytes.length > 500 && bytes.length <= 6_000_000 && bytes[0] === 0xff && bytes[1] === 0xd8 ? bytes : null;
  } catch {
    return null;
  }
}
