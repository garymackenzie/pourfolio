// Types shared by the server and the web app.

export type Category = "wine" | "beer" | "cider" | "other";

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
  quantity: number;
  price_paid: number | null;
  currency: string;
  purchased_from: string;
  purchased_at: string;
  reorder_url: string;
  location_id: number | null;
  shelf: number | null;
  notes: string;
  my_rating: number | null; // 1-5
  photo: string;
  research: Research | null;
  research_status: "none" | "pending" | "done" | "error";
  research_error: string;
  researched_at: string;
  created_at: string;
  updated_at: string;
}

export type BottleInput = Partial<
  Omit<Bottle, "id" | "research" | "research_status" | "research_error" | "researched_at" | "created_at" | "updated_at">
>;

export interface Location {
  id: number;
  name: string;
  kind: "fridge" | "rack" | "cellar" | "shelf" | "other";
  shelves: number;
}

export interface Pour {
  id: number;
  bottle_id: number;
  poured_at: string;
  rating: number | null;
  note: string;
}

export interface Settings {
  country: string;
  currency: string;
}

export interface AppState {
  settings: Settings;
  aiEnabled: boolean;
  model: string;
}

export interface ScanResult {
  photo: string;
  draft: BottleInput;
  confidence: "high" | "medium" | "low";
  unsure: string;
}

export interface SommelierAnswer {
  answer: string;
  picks: { bottle_id: number; why: string }[];
}
