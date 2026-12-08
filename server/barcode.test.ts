import assert from "node:assert/strict";
import { test } from "node:test";
import { cleanBarcode, draftFromProduct, lookUpBarcode, parseQuantity } from "./barcode.js";

// Shaped like the answers of GET /api/v2/product/<code>.json, cut down to the fields asked for.
const guinness = {
  code: "5000213101872",
  status: 1,
  status_verbose: "product found",
  product: {
    product_name: "Guinness Draught",
    brands: "Guinness, Diageo",
    categories_tags: ["en:beverages", "en:alcoholic-beverages", "en:beers", "en:stouts", "en:irish-beers"],
    origins_tags: ["en:ireland"],
    manufacturing_places: "Dublin, Ireland",
    quantity: "4 x 440ml",
    product_quantity: "1760",
    product_quantity_unit: "ml",
    nutriments: { alcohol: 4.1, alcohol_100g: 4.1, alcohol_unit: "% vol", energy_100g: 148 },
  },
};
const rioja = {
  product_name: "Rioja Reserva",
  brands: "Campo Viejo",
  categories_tags: ["en:beverages", "en:alcoholic-beverages", "en:wines", "en:red-wines", "en:wines-from-spain", "es:rioja"],
  quantity: "75 cl",
  nutriments: { alcohol: "13,5" },
};

const answering = (body: unknown, status = 200) => {
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const get = (async (url: string, init: { headers: Record<string, string> }) => {
    asked.push({ url, headers: init.headers });
    return new Response(JSON.stringify(body), { status });
  }) as unknown as typeof fetch;
  return { get, asked };
};

test("only 8 to 14 digits are a barcode; spaces and dashes typed by hand are forgiven", () => {
  assert.equal(cleanBarcode("5000213101872"), "5000213101872");
  assert.equal(cleanBarcode(" 5 000213-101872 "), "5000213101872");
  assert.equal(cleanBarcode("96385074"), "96385074");
  assert.equal(cleanBarcode("1234567"), null);
  assert.equal(cleanBarcode("123456789012345"), null);
  assert.equal(cleanBarcode("50002131018x2"), null);
  assert.equal(cleanBarcode("../../etc"), null);
});

test("sizes are read as millilitres for one bottle or can", () => {
  assert.deepEqual(parseQuantity("33 cl"), { volume_ml: 330, count: 1 });
  assert.deepEqual(parseQuantity("750 ml"), { volume_ml: 750, count: 1 });
  assert.deepEqual(parseQuantity("750ml e"), { volume_ml: 750, count: 1 });
  assert.deepEqual(parseQuantity("0,75 L"), { volume_ml: 750, count: 1 });
  assert.deepEqual(parseQuantity("1.5 litres"), { volume_ml: 1500, count: 1 });
  assert.deepEqual(parseQuantity("4 x 440ml"), { volume_ml: 440, count: 4 });
  assert.deepEqual(parseQuantity("6 × 33 cl"), { volume_ml: 330, count: 6 });
  assert.equal(parseQuantity("500 g"), null);
  assert.equal(parseQuantity(""), null);
  assert.equal(parseQuantity("5000 l"), null);
});

test("a beer found by barcode becomes a draft with every filled field marked as looked up", async () => {
  const off = answering(guinness);
  const r = await lookUpBarcode("5000213101872", off.get, "https://off.example/");
  assert.equal(r.status, "found");
  assert.ok(r.status === "found");
  assert.deepEqual(r.draft, {
    category: "beer", name: "Guinness Draught", producer: "Guinness", style: "Stout", country: "Ireland", abv: 4.1, volume_ml: 440, quantity: 4, barcode: "5000213101872",
  });
  assert.deepEqual(r.sources, { name: "lookup", producer: "lookup", style: "lookup", country: "lookup", abv: "lookup", volume_ml: "lookup" });

  // The service is told what is asking and the barcode, and nothing else.
  assert.equal(off.asked.length, 1);
  assert.match(off.asked[0]!.url, /^https:\/\/off\.example\/api\/v2\/product\/5000213101872\.json\?fields=/);
  assert.deepEqual(off.asked[0]!.headers, { accept: "application/json", "user-agent": "Pourfolio/1.0 (self-hosted cellar app)" });
});

test("category, style and country are worked out from the category tags", () => {
  assert.deepEqual(draftFromProduct(rioja).draft, { category: "wine", name: "Rioja Reserva", producer: "Campo Viejo", style: "Red", country: "Spain", abv: 13.5, volume_ml: 750 });
  const of = (...tags: string[]) => draftFromProduct({ product_name: "x", categories_tags: tags }).draft;
  assert.equal(of("en:alcoholic-beverages", "en:ciders").category, "cider");
  assert.equal(of("en:alcoholic-beverages", "en:spirits", "en:whiskies").category, "spirit");
  assert.equal(of("en:alcoholic-beverages", "en:sakes").category, "other");
  assert.equal(of().category, "other");
  assert.equal(of("en:wines", "en:sparkling-wines", "en:rose-wines").style, "Sparkling");
  assert.equal(of("en:wines", "en:sparkling-wines", "en:champagnes", "en:wines-from-france").style, "Champagne");
  assert.equal(of("en:wines", "en:rose-wines").style, "Rosé");
  assert.equal(of("en:beers", "en:ales", "en:pale-ales", "en:india-pale-ales").style, "IPA");
  assert.equal(of("en:beers", "en:lagers", "en:beers-from-the-czech-republic").country, "Czech Republic");
  assert.equal(of("en:beers").style, undefined);
});

test("what the product page does not say is left out, not guessed", () => {
  const { draft, sources } = draftFromProduct({ product_name: " Mystery Brew ", categories_tags: ["en:beers"], quantity: "one bottle", nutriments: { alcohol: 0 } });
  assert.deepEqual(draft, { category: "beer", name: "Mystery Brew" });
  // The name counts as something the page says: a stout filed only under lagers is still a stout.
  assert.equal(draftFromProduct({ product_name: "Guinness Draught Stout", categories_tags: ["en:beers", "en:lagers"] }).draft.style, "Stout");
  assert.deepEqual(sources, { name: "lookup" });
  // The size falls back to the number Open Food Facts worked out itself.
  assert.equal(draftFromProduct({ product_name: "x", product_quantity: "568", product_quantity_unit: "ml" }).draft.volume_ml, 568);
  assert.equal(draftFromProduct({ product_name: "x", product_quantity: "500", product_quantity_unit: "g" }).draft.volume_ml, undefined);
});

test("an unknown barcode is not found, however the service says so", async () => {
  assert.equal((await lookUpBarcode("12345678", answering({ code: "12345678", status: 0, status_verbose: "product not found" }, 404).get)).status, "not_found");
  assert.equal((await lookUpBarcode("12345678", answering({ code: "12345678", status: 0, status_verbose: "product not found" }).get)).status, "not_found");
  assert.equal((await lookUpBarcode("12345678", answering({ code: "12345678", status: 1, product: { categories_tags: ["en:beers"] } }).get)).status, "not_found");
});

test("it says when the service cannot be asked", async () => {
  const busy = await lookUpBarcode("12345678", answering({}, 503).get);
  assert.ok(busy.status === "unavailable");
  assert.match(busy.reason, /503/);
  const down = (async () => { throw new Error("offline"); }) as unknown as typeof fetch;
  const r = await lookUpBarcode("12345678", down);
  assert.ok(r.status === "unavailable");
  assert.match(r.reason, /could not be reached/);
  const nonsense = (async () => new Response("<html>", { status: 200 })) as unknown as typeof fetch;
  assert.equal((await lookUpBarcode("12345678", nonsense)).status, "unavailable");
});
