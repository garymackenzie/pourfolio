import Anthropic from "@anthropic-ai/sdk";
import { apiKey } from "./apikey.js";
import { aiUsage } from "./db.js";
import { betaZodOutputFormat, betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { SCAN_FIELDS, type AiUsage, type Bottle, type Insights, type OrderAnswer, type Research, type ScanField, type ScanResult, type Settings, type SommelierAnswer, type User } from "../shared/types.js";

export const MODEL = process.env.POURFOLIO_MODEL ?? "claude-sonnet-5-5";
export const aiEnabled = () => apiKey.get() !== "";

// One client per key, so a key changed in Settings takes effect on the next request.
let _client: { key: string; sdk: Anthropic } | null = null;
function client(): Anthropic {
  const key = apiKey.get();
  if (_client?.key !== key) _client = { key, sdk: new Anthropic({ apiKey: key }) };
  return _client.sdk;
}

/** Ask the API whether it accepts a key, without spending anything. */
export async function checkKey(key: string): Promise<"ok" | "rejected" | "unreachable"> {
  try {
    await new Anthropic({ apiKey: key, maxRetries: 1, timeout: 15_000 }).models.list({ limit: 1 });
    return "ok";
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return "rejected";
    return "unreachable";
  }
}

// If the model declines a request, the API retries it on a fallback model in the same call.
const FALLBACK: { betas: Anthropic.Beta.AnthropicBeta[]; fallbacks: "default" } = {
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
};

/** Turn an SDK error into a sentence worth showing in the app. */
export function explain(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The Anthropic API key was rejected. Check it in Settings.";
  if (err instanceof Anthropic.PermissionDeniedError) return "The API key is not allowed to use this model or web search.";
  if (err instanceof Anthropic.RateLimitError) return "Rate limited by the Anthropic API. Try again in a minute.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach the Anthropic API. Check the server's internet connection.";
  if (err instanceof Anthropic.APIError) return `Anthropic API error ${err.status ?? ""}: ${err.message}`;
  return err instanceof Error ? err.message : String(err);
}

// ---------- Usage ----------

type Kind = AiUsage["kind"];

/** Keep a record of what a call used. Never lets bookkeeping fail the call itself. */
function record(kind: Kind, messages: Anthropic.Beta.BetaMessage[]) {
  if (!messages.length) return;
  try {
    const sum = (f: (u: Anthropic.Beta.BetaUsage) => number | null | undefined) => messages.reduce((n, m) => n + (f(m.usage) ?? 0), 0);
    aiUsage.record({
      kind,
      model: messages[messages.length - 1]!.model,
      requests: messages.length,
      input_tokens: sum((u) => u.input_tokens),
      cache_write_tokens: sum((u) => u.cache_creation_input_tokens),
      cache_read_tokens: sum((u) => u.cache_read_input_tokens),
      output_tokens: sum((u) => u.output_tokens),
      searches: sum((u) => u.server_tool_use?.web_search_requests),
    });
  } catch (err) {
    console.error("Could not record AI usage:", err);
  }
}

// US dollars per million tokens: input, output. Cache reads cost a tenth of input, cache writes 1.25 times.
const PRICES: [prefix: string, input: number, output: number][] = [
  ["claude-opus-5-5", 4, 20],
  ["claude-sonnet-5-5", 2, 10],
];
const SEARCH_USD = 10 / 1000;

/** Estimated cost of some usage in US dollars, or null when the model's prices are not known here. */
export function estimateUsd(u: Pick<AiUsage, "model" | "input_tokens" | "cache_write_tokens" | "cache_read_tokens" | "output_tokens" | "searches">): number | null {
  const price = PRICES.find(([prefix]) => u.model.startsWith(prefix));
  if (!price) return null;
  const [, input, output] = price;
  const tokens = (u.input_tokens * input + u.cache_write_tokens * input * 1.25 + u.cache_read_tokens * input * 0.1 + u.output_tokens * output) / 1e6;
  return tokens + u.searches * SEARCH_USD;
}

type RunnerParams = Parameters<Anthropic["beta"]["messages"]["toolRunner"]>[0];

/**
 * Run a search-then-file conversation and stop the moment the filing tool has been called.
 * Left to itself the runner would send one more request after the tool runs, carrying every
 * search result again, only to hear the model say it is finished.
 */
async function runUntilFiled(kind: Kind, params: RunnerParams, filed: () => boolean): Promise<Anthropic.Beta.BetaMessage | undefined> {
  const runner = client().beta.messages.toolRunner(params);
  const seen: Anthropic.Beta.BetaMessage[] = [];
  try {
    for await (const message of runner) {
      seen.push(message as Anthropic.Beta.BetaMessage);
      await runner.generateToolResponse();
      if (filed()) break;
    }
  } finally {
    record(kind, seen);
  }
  return seen[seen.length - 1];
}

/** Drop empty values from data sent to the model: they cost tokens and say nothing. */
function compact<T extends Record<string, unknown>>(o: T): Partial<T> {
  const empty = (v: unknown) => v == null || v === "" || (Array.isArray(v) && v.every(empty));
  return Object.fromEntries(Object.entries(o).filter(([, v]) => !empty(v))) as Partial<T>;
}

// Web search results lean towards the searcher's country when it is known.
const COUNTRY_CODES: Record<string, string> = {
  "united kingdom": "GB", uk: "GB", "great britain": "GB", britain: "GB", england: "GB", scotland: "GB", wales: "GB", "northern ireland": "GB",
  "united states": "US", usa: "US", "united states of america": "US", america: "US",
  ireland: "IE", france: "FR", germany: "DE", spain: "ES", italy: "IT", portugal: "PT", netherlands: "NL", belgium: "BE",
  switzerland: "CH", austria: "AT", sweden: "SE", norway: "NO", denmark: "DK", finland: "FI", poland: "PL",
  canada: "CA", australia: "AU", "new zealand": "NZ", "south africa": "ZA", japan: "JP", singapore: "SG", "hong kong": "HK",
};
function webSearch(max_uses: number, country = "") {
  const c = country.trim();
  const code = /^[A-Za-z]{2}$/.test(c) ? c.toUpperCase().replace("UK", "GB") : COUNTRY_CODES[c.toLowerCase()];
  return {
    type: "web_search_20260318" as const,
    name: "web_search" as const,
    max_uses,
    ...(code ? { user_location: { type: "approximate" as const, country: code } } : {}),
  };
}

// ---------- Label scan ----------

const Source = z.enum(["label", "lookup", "blank"]);
const ScanSchema = z.object({
  category: z.enum(["wine", "beer", "cider", "spirit", "other"]).describe('"spirit" for whisky, gin, rum, brandy, liqueurs and the like'),
  name: z.string().describe("The name as a person would say it, without the producer or vintage"),
  producer: z.string().describe("Winery, brewery, cidery or distillery. Empty if not identifiable"),
  vintage: z.number().int().nullable().describe("Vintage year printed on a label. Null for non-vintage or if no label shows it; never looked up"),
  style: z.string().describe('Short style, e.g. "Red", "White", "Rosé", "Sparkling", "IPA", "Stout", "Dry cider", "Single malt Scotch", "London dry gin"'),
  varietals: z.array(z.string()).describe("Grapes, hops or apple varieties; for a spirit, the grain or main botanicals if stated"),
  region: z.string().describe("Appellation or region, most specific first"),
  country: z.string(),
  abv: z.number().nullable().describe("Alcohol percent"),
  volume_ml: z.number().int().nullable().describe("Bottle or can size in millilitres. Only if printed"),
  age_years: z.number().int().nullable().describe("Spirits only: the age statement in years, as printed. Null for anything else, or when no age is stated; never looked up"),
  cask: z.string().describe('Spirits only: the cask or finish, e.g. "Oloroso sherry cask". Empty otherwise'),
  sources: z
    .object(Object.fromEntries(SCAN_FIELDS.map((f) => [f, Source])) as Record<ScanField, typeof Source>)
    .describe(
      'For each field, where its value came from. "label": the value is printed on a label in the photos. "lookup": it is not printed; you worked it out from what is printed or found it by searching. "blank": you left the field empty.',
    ),
  confidence: z.enum(["high", "medium", "low"]),
  unsure: z.string().describe("One short sentence on anything you could not read, could not find, or are not sure of. Empty if nothing"),
});

const SCAN_SYSTEM = `You fill in the details of one bottle or can for a personal cellar app that catalogues wine, beer, cider and spirits. You are given one or more photos of the same bottle: usually the front label, sometimes also the back label or neck.

Work in two passes.
1. Read every photo and take down what is printed: back labels often carry the grapes, alcohol, size, region and importer that the front leaves out. Keep the original spelling and accents of names.
2. For fields no label shows, fill them in when you can do so reliably. Some follow firmly from what is printed (a Chablis is Chardonnay from Burgundy, France). For the rest, search the web for this exact product, using the producer, name and vintage you read, and use what the producer's own page or reputable retailers say about it: typically the grapes or blend, region, country, style and alcohol.

Never look up or guess the vintage, a spirit's age statement or the bottle size: those describe the bottle in the owner's hand, so they come from a label or stay empty. A vintage is the harvest year, printed on its own or beside the name; a founding date ("since 1875"), a lot or bottling code, or a best-before date is not one.

Search only when it will fill a field that is still empty: if the labels and what follows from them already cover everything, save without searching. One search naming the producer, the name and the vintage is normally enough. If the photos do not identify the product well enough to search for it, do not search; leave the unknown fields empty. A blank is better than a wrong guess: the owner checks the form before saving.

Mark each field's source honestly as "label", "lookup" or "blank". The owner sees looked-up fields in a different colour so they know which ones to double-check. When you are done, call save_details once.`;

export interface ScanOutput {
  draft: ScanResult["draft"];
  sources: ScanResult["sources"];
  confidence: ScanResult["confidence"];
  unsure: string;
}

/** Read one or more photos of the same bottle, then look up what the labels do not say. */
export async function scanLabels(jpegsBase64: string[], country = ""): Promise<ScanOutput> {
  const filed: { out?: z.infer<typeof ScanSchema> } = {};
  const save = betaZodTool({
    name: "save_details",
    description: "File the details of this bottle. Call once, when finished.",
    inputSchema: ScanSchema,
    run: (input) => {
      filed.out = input;
      return "Saved.";
    },
  });
  const final = await runUntilFiled("scan", {
    model: MODEL,
    max_tokens: 8000,
    max_iterations: 6,
    ...FALLBACK,
    system: SCAN_SYSTEM,
    output_config: { effort: "low" },
    tools: [webSearch(3, country), save],
    messages: [
      {
        role: "user",
        content: [
          ...jpegsBase64.flatMap((data, i) => [
            { type: "text" as const, text: `Photo ${i + 1} of ${jpegsBase64.length}:` },
            { type: "image" as const, source: { type: "base64" as const, media_type: "image/jpeg" as const, data } },
          ]),
          { type: "text" as const, text: "Fill in the details of this bottle or can." },
        ],
      },
    ],
  }, () => filed.out !== undefined);
  const out = filed.out;
  if (!out) {
    if (final?.stop_reason === "refusal") throw new Error("The model declined to read this photo.");
    throw new Error("Could not read the label. Try a sharper photo, or enter the details by hand.");
  }
  const { confidence, unsure, sources: claimed, ...draft } = out;
  // Only report a source for fields that actually have a value.
  const sources: ScanResult["sources"] = {};
  for (const f of SCAN_FIELDS) {
    const v = draft[f];
    const filled = Array.isArray(v) ? v.length > 0 : v !== null && v !== "";
    if (filled) sources[f] = claimed[f] === "label" ? "label" : "lookup";
  }
  return { draft, sources, confidence, unsure };
}

// ---------- Research ----------

const ResearchSchema = z.object({
  summary: z.string().describe("Two or three sentences: what this is and whether it is any good"),
  consensus_score100: z.number().nullable().describe("Your overall read of the ratings found, on a 0-100 scale. Null if no ratings were found"),
  consensus_note: z.string().describe("One sentence on how the sources agree or differ, and whether scores are for this vintage"),
  ratings: z.array(
    z.object({
      source: z.string().describe("Critic or site, e.g. Wine Spectator, Decanter, Vivino, CellarTracker, Untappd, RateBeer"),
      score: z.string().describe('Exactly as published, e.g. "93/100", "4.2/5 (1,812 ratings)"'),
      score100: z.number().nullable().describe("Normalised to 0-100, null if it does not convert sensibly"),
      note: z.string().describe("Vintage or caveat, or a short quote. May be empty"),
      url: z.string().describe("Page where you saw this score"),
    }),
  ),
  tasting_notes: z.string(),
  pairing_summary: z.string().describe("One or two sentences on why it suits the foods below"),
  pairings: z.array(z.string()).describe("4 to 8 specific dishes or foods"),
  serving: z.string().describe("Serving temperature, glass, and whether to decant or let it warm"),
  serve_temp_c: z.number().nullable().describe("Ideal serving temperature in Celsius as a single number, used to choose a fridge zone"),
  drink_from: z.number().int().nullable().describe("First year of the drinking window, null if not applicable"),
  drink_until: z.number().int().nullable(),
  drink_window_note: z.string().describe('E.g. "Drink now; will hold to 2030" or "Best fresh, within 3 months of canning"'),
  producer_story: z.string().describe("Who makes it and what they are known for, a short paragraph"),
  region_notes: z.string().describe("Where it comes from and what that place brings to the drink"),
  typical_price: z.number().nullable().describe("Typical current retail price per bottle or can in the owner's currency"),
  price_currency: z.string().describe("ISO currency code of typical_price"),
  price_note: z.string().describe("Range seen, pack sizes, or availability caveats"),
  where_to_buy: z.array(
    z.object({ retailer: z.string(), url: z.string(), price: z.string().describe("As listed, may be empty") }),
  ),
  sources: z.array(z.object({ title: z.string(), url: z.string() })),
});

const RESEARCH_SYSTEM = `You research a single bottle for the owner of a home cellar (wine, beer, cider and spirits), using web search, then file your findings by calling the save_research tool exactly once.

The owner reads this on their phone while deciding what to open and whether to buy more, so they need: how well it is rated and by whom, what it tastes like, what to eat with it, where it comes from, when to drink it, what it costs, and where they can re-order it.

Ratings are the part that must be exact. Record only scores you actually saw in search results, with the URL of the page, in the form the source published them. Prefer scores for the owner's vintage; when you can only find another vintage or a non-vintage aggregate, say so in the note. If you find no ratings, return an empty list and a null consensus rather than estimating: an invented score would be worse than none.

For re-ordering, look for retailers that ship to the owner's country and list this exact product, and give direct product page URLs. If the owner names favourite shops, check those first and list them first when they stock it; other retailers are still welcome after them. If it appears to be sold out or unavailable, say so in price_note.

A spirit is a different kind of bottle. Its ratings come from places such as Whiskybase, Distiller, Difford's Guide and the major competitions. It has no drinking window: leave drink_from and drink_until null, and use drink_window_note to say how it keeps once opened. Serving is neat, with water, over ice or in named cocktails, and serve_temp_c is room temperature unless it is better chilled. Pairings may be foods or cocktails. Make sure prices are for the same age statement and bottle size.

Tasting notes, pairings, serving advice and background can draw on your own knowledge where search adds nothing. Write plainly, for a curious drinker rather than a trade buyer.

Search efficiently. Start with one query naming the producer, the name and the vintage, read what it returns, then search again only for what is still missing: usually critic or community scores, a current price, or a favourite shop's listing. Do not repeat a search to confirm something you already have. When you have what you need, call save_research.`;

function describe(b: Bottle): string {
  const lines = [
    `Category: ${b.category}`,
    `Name: ${b.name}`,
    b.producer && `Producer: ${b.producer}`,
    b.vintage && `Vintage: ${b.vintage}`,
    b.style && `Style: ${b.style}`,
    b.varietals.length && `Varietals: ${b.varietals.join(", ")}`,
    b.region && `Region: ${b.region}`,
    b.country && `Country: ${b.country}`,
    b.abv && `ABV: ${b.abv}%`,
    b.volume_ml && `Size: ${b.volume_ml} ml`,
    b.age_years && `Age statement: ${b.age_years} years`,
    b.cask && `Cask: ${b.cask}`,
  ];
  return lines.filter(Boolean).join("\n");
}

export async function researchBottle(b: Bottle, s: Settings): Promise<Research> {
  const filed: { research?: Research } = {};
  const save = betaZodTool({
    name: "save_research",
    description: "File the finished research for this bottle. Call once, after searching.",
    inputSchema: ResearchSchema,
    run: (input) => {
      filed.research = input;
      return "Saved.";
    },
  });

  const owner = [
    s.shops ? `Their favourite shops: ${s.shops}.` : "",
    s.country ? `The owner lives in ${s.country}.` : "The owner's country is not set; prefer large international retailers.",
    s.currency ? `Give prices in ${s.currency}.` : "Give prices in the currency of the listings you find.",
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
  ]
    .filter(Boolean)
    .join(" ");

  const final = await runUntilFiled("research", {
    model: MODEL,
    max_tokens: 16000,
    max_iterations: 8,
    ...FALLBACK,
    system: RESEARCH_SYSTEM,
    output_config: { effort: "medium" },
    tools: [webSearch(8, s.country), save],
    messages: [{ role: "user", content: `${describe(b)}\n\n${owner}` }],
  }, () => filed.research !== undefined);

  if (filed.research) return filed.research;
  if (final?.stop_reason === "refusal") throw new Error("The model declined to research this bottle.");
  throw new Error("Research finished without filing any findings. Try again.");
}

// ---------- Sommelier ----------

/** The household's ratings of a bottle, by name, for the model to read. */
function ratingsByName(b: Bottle, users: User[]) {
  return b.ratings.map((r) => ({ who: users.find((u) => u.id === r.user_id)?.name ?? "someone", stars: r.rating, note: r.note }));
}

function audience(users: User[], forIds: number[]): string {
  const names = users.filter((u) => forIds.includes(u.id)).map((u) => u.name);
  if (!names.length || names.length === users.length) return users.length > 1 ? "This is for the whole household; weigh everyone's ratings." : "";
  return `This is for ${names.join(" and ")}. Weigh their ratings above anyone else's.`;
}

const SommelierSchema = z.object({
  answer: z.string().describe("A short, direct answer in plain prose, 2 to 5 sentences"),
  picks: z.array(z.object({ bottle_id: z.number().int(), why: z.string().describe("One sentence") })),
});

const SOMMELIER_SYSTEM = `You are the sommelier for one household's cellar of wine, beer, cider and spirits. You are given the bottles currently in stock as JSON (fields with nothing recorded are left out) and a question, usually about what to open for a meal, an occasion or a mood.

Recommend from what is in stock: up to three picks, best first, each identified by its bottle id. Take drinking windows into account, and favour bottles that should be drunk soon over ones that will improve with time when both suit. The household's own star ratings (1 to 5) say what they like; where people in the household disagree about a bottle, say so. A bottle marked "special" is being kept, for the reason given when there is one. Pick it only when the question is an occasion that deserves it or matches that reason, and say in the why that it is one they have been saving; for an ordinary meal, leave it out even if it would suit.

If nothing in stock fits well, say so honestly and name the closest option, and in the answer say what kind of bottle would be worth buying for this.`;

export async function askSommelier(question: string, stock: Bottle[], users: User[], forIds: number[]): Promise<SommelierAnswer> {
  const inventory = stock.map((b) => compact({
    id: b.id,
    category: b.category,
    name: [b.producer, b.name, b.vintage].filter(Boolean).join(" "),
    style: b.style,
    varietals: b.varietals,
    age_years: b.age_years,
    cask: b.cask,
    region: [b.region, b.country].filter(Boolean).join(", "),
    quantity: b.quantity,
    special: b.special ? b.special_note || "yes" : undefined,
    household_ratings: ratingsByName(b, users),
    score: b.research?.consensus_score100,
    tasting: b.research?.tasting_notes,
    pairs_with: b.research?.pairings,
    drink_from: b.research?.drink_from,
    drink_until: b.research?.drink_until,
    drink_window: b.research?.drink_window_note,
    notes: b.notes,
  }));
  const res = await client().beta.messages.parse({
    model: MODEL,
    max_tokens: 4000,
    ...FALLBACK,
    system: SOMMELIER_SYSTEM,
    output_config: { effort: "medium", format: betaZodOutputFormat(SommelierSchema) },
    messages: [
      {
        role: "user",
        content: `In stock (today is ${new Date().toISOString().slice(0, 10)}):\n${JSON.stringify(inventory)}\n\n${audience(users, forIds)}\n\nQuestion: ${question}`,
      },
    ],
  });
  record("sommelier", [res]);
  if (res.stop_reason === "refusal" || !res.parsed_output) throw new Error("The sommelier could not answer that.");
  const ids = new Set(stock.map((b) => b.id));
  return { answer: res.parsed_output.answer, picks: res.parsed_output.picks.filter((p) => ids.has(p.bottle_id)) };
}

// ---------- What should I order? ----------

const OrderSchema = z.object({
  answer: z.string().describe("Two to four sentences: what to order for this and why it suits them"),
  taste: z.string().describe("One or two sentences on what this household's ratings say they like, or that there is too little to go on"),
  had_before: z.array(z.object({ bottle_id: z.number().int(), why: z.string().describe("One sentence, mentioning how they rated it") })),
  new_picks: z.array(
    z.object({
      name: z.string(),
      producer: z.string(),
      vintage: z.string().describe("Year, NV, or empty"),
      style: z.string(),
      why: z.string().describe("One or two sentences tying it to the dish and to what they have liked"),
      retailer: z.string().describe("Shop where you saw it listed"),
      url: z.string().describe("Direct product page URL from your search results"),
      price: z.string().describe("As listed"),
    }),
  ),
});

const ORDER_SYSTEM = `You advise one household on what wine, beer, cider or spirits to buy for a meal, occasion or mood. You are given every bottle they have recorded, in stock or finished, with each person's star ratings (1 to 5) and notes (fields with nothing recorded are left out), then a question. Use web search to find what they can actually order, then file your advice by calling save_advice exactly once.

Give two kinds of recommendation:

had_before: bottles from their own record that suit the question and that they rated 4 or 5, best first, by bottle id. These are the safest advice you can give, so look here first. Leave out anything they rated 3 or below. Up to three.

new_picks: up to four bottles they have not recorded, chosen to suit the question and to match their taste. Work their taste out from the ratings: which styles, grapes, regions, producers and price range score well with them, and what they marked down. Every new pick must be something you saw listed for sale in your search results, with its product page URL and listed price. Do not recommend from memory alone: a bottle they cannot find is no use to them.

If they name favourite shops, search those first and prefer them when they stock something suitable; fill in from other retailers that deliver to their country when they do not. Say in the answer when a pick is from a favourite shop.

Search efficiently: decide from their record what styles to look for, then search for those at the favourite shops or retailers in their country. Do not search for bottles already in their record.

If they have rated very little, say so in taste and lean on what generally suits the dish.`;

export async function orderAdvice(question: string, all: Bottle[], users: User[], forIds: number[], s: Settings): Promise<OrderAnswer> {
  const filed: { advice?: z.infer<typeof OrderSchema> } = {};
  const save = betaZodTool({
    name: "save_advice",
    description: "File the finished buying advice. Call once, after searching.",
    inputSchema: OrderSchema,
    run: (input) => {
      filed.advice = input;
      return "Saved.";
    },
  });
  const history = all.map((b) => compact({
    id: b.id,
    category: b.category,
    name: [b.producer, b.name, b.vintage].filter(Boolean).join(" "),
    style: b.style,
    varietals: b.varietals,
    region: [b.region, b.country].filter(Boolean).join(", "),
    in_stock: b.quantity,
    paid: b.price_paid != null ? `${b.price_paid} ${b.currency}` : null,
    bought_from: b.purchased_from,
    household_ratings: ratingsByName(b, users),
    pairs_with: b.research?.pairings,
  }));
  const context = [
    s.shops ? `Favourite shops: ${s.shops}.` : "",
    s.country ? `They live in ${s.country}.` : "",
    s.currency ? `Give prices in ${s.currency}.` : "",
    audience(users, forIds),
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
  ]
    .filter(Boolean)
    .join(" ");

  const final = await runUntilFiled("order", {
    model: MODEL,
    max_tokens: 16000,
    max_iterations: 8,
    ...FALLBACK,
    system: ORDER_SYSTEM,
    output_config: { effort: "medium" },
    tools: [webSearch(8, s.country), save],
    messages: [{ role: "user", content: `Their record:\n${JSON.stringify(history)}\n\n${context}\n\nQuestion: ${question}` }],
  }, () => filed.advice !== undefined);
  if (!filed.advice) {
    if (final?.stop_reason === "refusal") throw new Error("The model declined to answer that.");
    throw new Error("The search finished without any advice. Try again.");
  }
  const rated = new Set(all.filter((b) => b.ratings.length).map((b) => b.id));
  return { ...filed.advice, had_before: filed.advice.had_before.filter((p) => rated.has(p.bottle_id)) };
}

// ---------- Ideas for the week ----------

const InsightsSchema = z.object({
  taste: z.string().describe("Two or three sentences on what this household's ratings say they like and what they mark down, naming styles, grapes, regions or producers. Say so when there is too little to go on"),
  open_next: z.array(z.object({ bottle_id: z.number().int(), why: z.string().describe("One sentence: why this one, and why now") })),
  to_buy: z.array(
    z.object({
      name: z.string(),
      producer: z.string(),
      vintage: z.string().describe("Year, NV, or empty"),
      style: z.string(),
      category: z.enum(["wine", "beer", "cider", "spirit", "other"]),
      because: z.string().describe('The bottle or bottles of theirs this follows from, e.g. "You gave the 2019 Rioja Reserva five stars"'),
      why: z.string().describe("One or two sentences on what it has in common with those, and what is different enough to be worth trying"),
      retailer: z.string().describe("Shop where you saw it listed"),
      url: z.string().describe("Direct product page URL from your search results"),
      price: z.string().describe("As listed"),
      offer: z.string().describe("Any offer on it, as the shop words it. Empty if none"),
    }),
  ),
  shop_news: z.string().describe("One to three sentences on what their favourite shops have on offer or new in right now that fits their taste, naming the shop. If you found nothing, or no shop is named, say that plainly"),
});

const INSIGHTS_SYSTEM = `You write a short set of ideas, once a week, for one household that keeps a cellar of wine, beer, cider and spirits. You are given every bottle they have recorded, in stock or finished, with each person's star ratings (1 to 5) and notes (fields with nothing recorded are left out). Use web search to see what their favourite shops are selling and offering now, then file your ideas by calling save_ideas exactly once.

Nobody asked a question. The household opens the app and reads this, so it should tell them something they would not have worked out themselves: a pattern in what they like, and where that pattern points next.

taste: work it out from the ratings and notes, not from what they happen to own. Be specific, and mention what they marked down as well as what they liked. Where people in the household differ, say how.

open_next: up to three bottles that are in stock, by bottle id. Choose ones they are likely to enjoy given their ratings of similar bottles, and favour any that are at or near the end of their drinking window. Leave out bottles marked "special" unless their window is closing.

to_buy: up to five bottles they have not recorded, each one following from something they rated 4 or 5: the same producer's next wine up, the same grape from a neighbouring region, the same style from a maker they have not tried. Say which of their bottles it follows from. Spread the picks across the kinds of drink they rate well instead of offering five of one thing, and keep to the price range they usually pay unless an offer makes a dearer bottle worth a mention. Every pick must be something you saw listed for sale in your search results, with its product page URL and listed price: a bottle they cannot find is no use to them. Do not repeat anything in the lists of bottles already suggested or already on their wishlist.

If they name favourite shops, start there. Search for each shop's current offers and new arrivals, and open the shop's own pages with web_fetch when a search result points at a useful list. Prefer what those shops stock; fill in from other retailers that deliver to their country only when the favourites have nothing suitable. Put what the favourite shops are offering in shop_news.

Search efficiently: decide from the record which two or three directions are worth following, then look for those. If they have rated very little, say so in taste, keep to_buy short, and do not invent a pattern.`;

export async function weeklyInsights(all: Bottle[], users: User[], s: Settings, skip: { suggested: string[]; wished: string[] }): Promise<Omit<Insights, "id" | "created_at">> {
  const filed: { ideas?: z.infer<typeof InsightsSchema> } = {};
  const save = betaZodTool({
    name: "save_ideas",
    description: "File this week's ideas. Call once, after searching.",
    inputSchema: InsightsSchema,
    run: (input) => {
      filed.ideas = input;
      return "Saved.";
    },
  });
  const history = all.map((b) => compact({
    id: b.id,
    category: b.category,
    name: [b.producer, b.name, b.vintage].filter(Boolean).join(" "),
    style: b.style,
    varietals: b.varietals,
    age_years: b.age_years,
    cask: b.cask,
    region: [b.region, b.country].filter(Boolean).join(", "),
    in_stock: b.quantity,
    special: b.special ? b.special_note || "yes" : undefined,
    paid: b.price_paid != null ? `${b.price_paid} ${b.currency}` : null,
    bought_from: b.purchased_from,
    household_ratings: ratingsByName(b, users),
    score: b.research?.consensus_score100,
    drink_until: b.research?.drink_until,
    last_opened: b.last_poured_at?.slice(0, 10),
  }));
  const context = [
    s.shops ? `Favourite shops: ${s.shops}.` : "They have not named a favourite shop.",
    s.country ? `They live in ${s.country}.` : "",
    s.currency ? `Give prices in ${s.currency}.` : "",
    `Today is ${new Date().toISOString().slice(0, 10)}.`,
  ]
    .filter(Boolean)
    .join(" ");
  const avoid = [
    skip.suggested.length ? `Already suggested in earlier weeks: ${skip.suggested.join("; ")}.` : "",
    skip.wished.length ? `Already on their wishlist: ${skip.wished.join("; ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const final = await runUntilFiled("insights", {
    model: MODEL,
    max_tokens: 16000,
    max_iterations: 12,
    ...FALLBACK,
    system: INSIGHTS_SYSTEM,
    output_config: { effort: "medium" },
    tools: [webSearch(8, s.country), { type: "web_fetch_20260318", name: "web_fetch", max_uses: 4, max_content_tokens: 8000 }, save],
    messages: [{ role: "user", content: `Their record:\n${JSON.stringify(history)}\n\n${context}${avoid ? `\n\n${avoid}` : ""}` }],
  }, () => filed.ideas !== undefined);
  if (!filed.ideas) {
    if (final?.stop_reason === "refusal") throw new Error("The model declined to write this week's ideas.");
    throw new Error("The search finished without any ideas. Try again.");
  }
  const stocked = new Set(all.filter((b) => b.quantity > 0).map((b) => b.id));
  return { ...filed.ideas, open_next: filed.ideas.open_next.filter((p) => stocked.has(p.bottle_id)).slice(0, 3), to_buy: filed.ideas.to_buy.slice(0, 5) };
}
