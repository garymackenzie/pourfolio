// Types shared by the server and the web app.

export type Category = "wine" | "beer" | "cider" | "spirit" | "other";
export const CATEGORIES: Category[] = ["wine", "beer", "cider", "spirit", "other"];

export interface Rating {
  source: string;
  score: string; // as published, e.g. "93/100" or "4.2/5"
  score100: number | null; // normalised to 0-100 where that is meaningful
  note: string;
  url: string;
}

export interface Research {
  summary: string;
  consensus_score100: number | null;
  consensus_note: string;
  ratings: Rating[];
  tasting_notes: string;
  pairing_summary: string;
  pairings: string[];
  serving: string;
  serve_temp_c?: number | null; // absent on research saved before this field existed
  drink_from: number | null;
  drink_until: number | null;
  drink_window_note: string;
  producer_story: string;
  region_notes: string;
  typical_price: number | null;
  price_currency: string;
  price_note: string;
  where_to_buy: { retailer: string; url: string; price: string }[];
  sources: { title: string; url: string }[];
}

export interface Bottle {
  id: number;
  category: Category;
  name: string;
  producer: string;
  vintage: number | null;
  style: string; // "Red", "Rosé", "IPA", "Dry cider"...
  varietals: string[];
  region: string;
  country: string;
  abv: number | null;
  volume_ml: number | null;
  /** Spirits: the age statement in years, or null when there is none. */
  age_years: number | null;
  /** Spirits: the cask or finish, e.g. "Oloroso sherry cask". May be empty. */
  cask: string;
  quantity: number;
  price_paid: number | null;
  currency: string;
  purchased_from: string;
  purchased_at: string;
  reorder_url: string;
  location_id: number | null;
  shelf: number | null;
  notes: string;
  /** Kept for an occasion, or otherwise not to be opened without thinking twice. */
  special: boolean;
  /** Why it is special, e.g. "For our tenth anniversary". May be empty. */
  special_note: string;
  /** The number under its barcode, when it was added by one. May be empty. */
  barcode: string;
  /** When one was last opened or, if later, finished (UTC, "YYYY-MM-DD HH:MM:SS"), or null if never. */
  last_poured_at: string | null;
  slot_width: 1 | 2; // 2 for Champagne-shaped bottles that crowd the neighbouring slot
  added_by: number | null;
  ratings: UserRating[];
  photo: string;
  /** Further photos of the same bottle, such as the back label. */
  more_photos: string[];
  research: Research | null;
  research_status: "none" | "pending" | "done" | "error";
  research_error: string;
  researched_at: string;
  created_at: string;
  updated_at: string;
}

export type BottleInput = Partial<
  Omit<
    Bottle,
    "id" | "research" | "research_status" | "research_error" | "researched_at" | "created_at" | "updated_at" | "ratings" | "added_by" | "last_poured_at"
  >
>;

export interface User {
  id: number;
  name: string;
  colour: string;
}

export interface UserRating {
  user_id: number;
  rating: number; // 1-5
  note: string;
  updated_at: string;
}

/** One physical bottle in one slot. A wide bottle also covers slot + 1. */
export interface Placement {
  id: number;
  bottle_id: number;
  location_id: number;
  shelf: number;
  slot: number;
}

export interface Zone {
  name: string;
  from: number; // first shelf, counting from the top
  to: number;
  temp_c: number;
}

export interface Event {
  id: number;
  user_id: number | null;
  user_name: string;
  bottle_id: number | null;
  bottle_name: string;
  /** "poured" is the opening of a bottle; "finished" is the end of one that was left open. */
  action: "added" | "poured" | "finished" | "removed" | "moved" | "restocked" | "rated" | "edited";
  detail: string;
  created_at: string;
}

export interface Location {
  id: number;
  name: string;
  kind: "fridge" | "rack" | "cellar" | "shelf" | "other";
  shelves: number;
  slots: number; // slots per shelf; 0 means shelves are tracked without individual slots
  shelf_slots: Record<string, number>; // per-shelf overrides, keyed by shelf number
  alternating: boolean; // bottles stored alternately neck-in and neck-out
  zones: Zone[];
}

/** One bottle taken out of stock and opened. It stays open until someone marks it finished. */
export interface Pour {
  id: number;
  bottle_id: number;
  /** Who opened it, if that profile still exists. */
  user_id: number | null;
  /** When it was opened (UTC, "YYYY-MM-DD HH:MM:SS"). */
  poured_at: string;
  /** When it was finished, or null while it is still open. */
  finished_at: string | null;
  rating: number | null;
  note: string;
}

export interface Settings {
  country: string;
  currency: string;
  shops: string; // favourite retailers, free text
  /** Write a fresh set of ideas every week, unasked. Off unless someone turns it on: each one spends API credit. */
  weekly_insights: boolean;
}

export interface AppState {
  settings: Settings;
  aiEnabled: boolean;
  model: string;
  /** Where the Anthropic API key comes from, and its last few characters. Never the key itself. */
  aiKey: { source: "settings" | "environment" | "none"; hint: string };
  /** The build that is running: a commit id, or "dev". */
  version: string;
  /** When this build was made, UTC to the minute, e.g. 2026-12-08T14:32Z. Empty when not built as an image. */
  built: string;
  /** Whether this server asks for a password. */
  signInRequired: boolean;
  /** HTTPS served by Pourfolio itself. */
  tls: { mode: "off" | "files" | "letsencrypt"; name: string; valid_until: string | null; problem: string };
}

/** Where a scanned field's value came from. */
export type FieldSource = "label" | "lookup";
export const SCAN_FIELDS = ["name", "producer", "vintage", "style", "varietals", "region", "country", "abv", "volume_ml", "age_years", "cask"] as const;
export type ScanField = (typeof SCAN_FIELDS)[number];

export interface ScanResult {
  /** The first photo, shown as the bottle's picture. */
  photo: string;
  /** Any further photos (back label, neck). */
  more_photos: string[];
  draft: BottleInput;
  /** For each field that was filled in: read from a label, or looked up / worked out. */
  sources: Partial<Record<ScanField, FieldSource>>;
  confidence: "high" | "medium" | "low";
  unsure: string;
}

/** What looking a barcode up in Open Food Facts came back with. */
export type BarcodeLookup =
  | { status: "found"; code: string; draft: BottleInput; sources: Partial<Record<ScanField, FieldSource>>; /** The product's picture, for the server to fetch. */ image_url?: string }
  // No such product there.
  | { status: "not_found"; code: string }
  // The service could not be asked, or did not answer properly.
  | { status: "unavailable"; code: string; reason: string };

export interface SommelierAnswer {
  answer: string;
  picks: { bottle_id: number; why: string }[];
}

export interface OrderAnswer {
  answer: string;
  taste: string;
  had_before: { bottle_id: number; why: string }[];
  new_picks: { name: string; producer: string; vintage: string; style: string; why: string; retailer: string; url: string; price: string }[];
}

/** Ideas written from the whole record: what the household likes, what to open next and what to buy. */
export interface Insights {
  id: number;
  created_at: string;
  /** What the ratings say this household likes. */
  taste: string;
  /** Bottles in stock worth opening next. */
  open_next: { bottle_id: number; why: string }[];
  /** Bottles they have not had, seen on sale, chosen because of ones they liked. */
  to_buy: {
    name: string;
    producer: string;
    vintage: string;
    style: string;
    category: Category | "";
    /** The bottle of theirs this follows from, in words. */
    because: string;
    why: string;
    retailer: string;
    url: string;
    price: string;
    /** An offer on it, as the shop words it. Empty when there is none. */
    offer: string;
  }[];
  /** What the favourite shops have on offer or new in at the moment, or that nothing was found. */
  shop_news: string;
}

export interface InsightsStatus {
  latest: Insights | null;
  /** A new set is being written now. */
  working: boolean;
  /** Why the last attempt failed. Empty when it did not. */
  error: string;
  /** How many bottles have a rating: with none there is nothing to go on. */
  rated: number;
}

/** A run back over the label photos of bottles already in the cellar. */
export interface RereadStatus {
  running: boolean;
  total: number;
  done: number;
  failed: number;
  /** Why the most recent failure happened. */
  error: string;
  /** Bottles the run added something to, and what. */
  changed: { bottle_id: number; name: string; what: string[] }[];
  /** Whether it was stopped before the end. */
  stopped: boolean;
}

export interface RereadPlan {
  /** Bottles in each scope that have a photo to read. */
  counts: Record<"other" | "gaps" | "all", number>;
  /** Bottles in each scope with no photo, which cannot be re-read. */
  without_photo: Record<"other" | "gaps" | "all", number>;
  /** What reading one label has cost lately, in US dollars. Null when there is nothing to go on. */
  est_usd_each: number | null;
  job: RereadStatus | null;
}

/** A bottle the household wants to buy. Not stock: it becomes a bottle when it arrives. */
export interface WishlistItem {
  id: number;
  name: string;
  producer: string;
  /** wine, beer, cider or other; empty when nobody has said. */
  category: Category | "";
  /** A label photo, when the wish came from a scan. May be empty. */
  photo: string;
  /** As written, e.g. "2021" or "NV". */
  vintage: string;
  style: string;
  /** Why it is wanted, or anything else worth remembering. */
  note: string;
  /** Where it was seen for sale. */
  retailer: string;
  /** As seen, e.g. "£18.50" or "about $30". */
  price: string;
  url: string;
  added_by: number | null;
  created_at: string;
}
export type WishlistInput = Partial<Omit<WishlistItem, "id" | "added_by" | "created_at">>;

/** One call to the Claude API (which may be several requests), as billed. */
export interface AiUsage {
  id: number;
  at: string;
  kind: "scan" | "research" | "sommelier" | "order" | "insights";
  model: string;
  requests: number;
  /** Input tokens billed at the full rate. */
  input_tokens: number;
  cache_write_tokens: number;
  cache_read_tokens: number;
  output_tokens: number;
  /** Web searches made. */
  searches: number;
}
export type AiUsageSummary = Omit<AiUsage, "id" | "at"> & { calls: number; /** Estimated cost in US dollars, null when the model's prices are not known. */ est_usd: number | null };

/** A set of label photos being read in the background, waiting to be checked and saved as a bottle. */
export interface Scan {
  id: number;
  created_at: string;
  /** reading: with the model now. ready: read, waiting to be checked. failed: could not be read; the photos are kept. */
  status: "reading" | "ready" | "failed";
  photo: string;
  more_photos: string[];
  result: Pick<ScanResult, "draft" | "sources" | "confidence" | "unsure"> | null;
  error: string;
}

/** How much room the data folder takes on the server, in bytes, and what is taking it. */
export interface StorageUse {
  total: number;
  /** The database and the side files SQLite keeps beside it. */
  database: { bytes: number; files: number };
  /** Label photos; `unused` are those no bottle or waiting scan refers to. */
  photos: { bytes: number; files: number; unused: { bytes: number; files: number } };
  backups: { bytes: number; files: number };
  /** Anything else in the folder, such as the saved API key and certificates. */
  other: { bytes: number; files: number };
}

/** Whether a newer version than the one running has been released. */
export interface UpdateCheck {
  /** latest: running the newest. behind: a newer one exists. unknown: could not tell, see reason. */
  status: "latest" | "behind" | "unknown";
  reason: string;
  latest: { version: string; released_at: string; title: string } | null;
  checked_at: string;
}
