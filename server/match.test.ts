import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bottle } from "../shared/types.js";
import { addTo, findMatch, words } from "../shared/match.js";

let nextId = 1;
const bottle = (over: Partial<Bottle>): Bottle => ({
  id: nextId++, category: "wine", name: "", producer: "", vintage: null, style: "", varietals: [], region: "", country: "",
  abv: null, volume_ml: null, quantity: 1, price_paid: null, currency: "GBP", purchased_from: "", purchased_at: "", reorder_url: "",
  location_id: null, shelf: null, notes: "", barcode: "", special: false, special_note: "", last_poured_at: null, slot_width: 1, added_by: null,
  ratings: [], photo: "", more_photos: [], research: null, research_status: "none", research_error: "", researched_at: "",
  created_at: "", updated_at: "", ...over,
});

const clos = bottle({ name: "Les Clos Chablis Grand Cru", producer: "Domaine Vincent Dauvissat", vintage: 2019, volume_ml: 750 });
const margaux = bottle({ name: "Château Margaux", producer: "Château Margaux", vintage: 2015, volume_ml: 750 });
const pavillon = bottle({ name: "Pavillon Rouge du Château Margaux", producer: "Château Margaux", vintage: 2015 });
const jaipur = bottle({ category: "beer", name: "Jaipur", producer: "Thornbridge Brewery", volume_ml: 330 });
const bolly = bottle({ name: "Special Cuvée Brut", producer: "Bollinger", volume_ml: 750 });
const cellar = [clos, margaux, pavillon, jaipur, bolly];

test("words: case, accents, punctuation and spacing fall away", () => {
  assert.deepEqual(words("  Château  d'Yquem,  Sauternes "), ["chateau", "d", "yquem", "sauternes"]);
  assert.deepEqual(words("Moët & Chandon"), ["moet", "and", "chandon"]);
  assert.deepEqual(words("Weißburgunder Spätlese"), ["weissburgunder", "spatlese"]);
  assert.deepEqual(words(null), []);
});

test("the same producer, name and vintage match", () => {
  assert.equal(findMatch({ name: "Les Clos Chablis Grand Cru", producer: "Domaine Vincent Dauvissat", vintage: 2019 }, cellar), clos);
});

test("case, accents, punctuation and spacing do not matter", () => {
  assert.equal(findMatch({ name: "LES CLOS,  chablis grand-cru", producer: "domaine vincent dauvissat", vintage: "2019" }, cellar), clos);
  assert.equal(findMatch({ name: "Chateau Margaux", producer: "CHATEAU MARGAUX", vintage: 2015 }, cellar), margaux);
  assert.equal(findMatch({ name: "Special Cuvee Brut", producer: "bollinger" }, cellar), bolly);
  const yquem = bottle({ name: "Château d'Yquem", producer: "Château d'Yquem", vintage: 2009 });
  assert.equal(findMatch({ name: "Chateau d Yquem", producer: "Ch. d’Yquem", vintage: 2009 }, [yquem]), yquem);
  const moet = bottle({ name: "Impérial Brut", producer: "Moët & Chandon" });
  assert.equal(findMatch({ name: "Imperial Brut", producer: "Moet and Chandon" }, [moet]), moet);
});

test("filler words on the producer are optional", () => {
  assert.equal(findMatch({ name: "Les Clos Chablis Grand Cru", producer: "Vincent Dauvissat", vintage: 2019 }, cellar), clos);
  assert.equal(findMatch({ category: "beer", name: "Jaipur", producer: "Thornbridge" }, cellar), jaipur);
  assert.equal(findMatch({ name: "The Special Cuvée Brut", producer: "Bollinger" }, cellar), bolly);
});

test("the producer may or may not be repeated in the name", () => {
  assert.equal(findMatch({ name: "Margaux", producer: "Château Margaux", vintage: 2015 }, [margaux]), margaux);
  assert.equal(findMatch({ category: "beer", name: "Thornbridge Jaipur", producer: "Thornbridge" }, cellar), jaipur);
  assert.equal(findMatch({ name: "Bollinger Special Cuvée Brut", producer: "Bollinger" }, cellar), bolly);
  assert.equal(findMatch({ name: "Château Margaux 2015", producer: "Château Margaux", vintage: 2015 }, cellar), margaux);
});

test("a different vintage is a different bottle", () => {
  assert.equal(findMatch({ name: "Les Clos Chablis Grand Cru", producer: "Domaine Vincent Dauvissat", vintage: 2020 }, cellar), null);
  assert.equal(findMatch({ name: "Les Clos Chablis Grand Cru", producer: "Domaine Vincent Dauvissat" }, cellar), null);
  assert.equal(findMatch({ name: "Les Clos Chablis Grand Cru", producer: "Domaine Vincent Dauvissat", vintage: "" }, cellar), null);
  assert.equal(findMatch({ name: "Special Cuvée Brut", producer: "Bollinger", vintage: 2014 }, cellar), null);
});

test("non-vintage bottles match on producer and name", () => {
  assert.equal(findMatch({ category: "beer", name: "jaipur", producer: "thornbridge brewery", vintage: null }, cellar), jaipur);
  assert.equal(findMatch({ name: "Special Cuvée Brut", producer: "Bollinger", vintage: "" }, cellar), bolly);
});

test("a different size is a different bottle when both sizes are known", () => {
  const draft = { name: "Les Clos Chablis Grand Cru", producer: "Domaine Vincent Dauvissat", vintage: 2019 };
  assert.equal(findMatch({ ...draft, volume_ml: 1500 }, cellar), null);
  assert.equal(findMatch({ ...draft, volume_ml: "750" }, cellar), clos);
  assert.equal(findMatch({ ...draft, volume_ml: "" }, cellar), clos);
  const unsized = bottle({ ...draft, volume_ml: null });
  assert.equal(findMatch({ ...draft, volume_ml: 1500 }, [unsized]), unsized);
});

test("a different category is a different thing", () => {
  assert.equal(findMatch({ category: "cider", name: "Jaipur", producer: "Thornbridge" }, cellar), null);
});

test("near-miss names do not match", () => {
  const by = (name: string, producer = "Domaine Vincent Dauvissat", vintage: number | null = 2019) => findMatch({ name, producer, vintage }, cellar);
  assert.equal(by("Les Preuses Chablis Grand Cru"), null);
  assert.equal(by("Les Clos Chablis"), null);
  assert.equal(by("Clos Chablis Grand Cru"), null);
  assert.equal(by("Les Clos Chablis Grand Cru", "Domaine René et Vincent Dauvissat"), null);
  assert.equal(by("Les Clos Chablis Grand Cru", "Domaine William Fèvre"), null);
  // The second wine of the same château is not the first.
  assert.equal(findMatch({ name: "Pavillon Rouge", producer: "Château Margaux", vintage: 2015 }, [margaux]), null);
  assert.equal(findMatch({ name: "Margaux", producer: "Château Palmer", vintage: 2015 }, [margaux]), null);
  // Filler in a name is not dropped beyond château and the like.
  const chard = bottle({ name: "Chardonnay", producer: "Kumeu River", vintage: 2022 });
  assert.equal(findMatch({ name: "Estate Chardonnay", producer: "Kumeu River", vintage: 2022 }, [chard]), null);
  assert.equal(findMatch({ name: "Chardonnay Reserve", producer: "Kumeu River", vintage: 2022 }, [chard]), null);
  assert.equal(findMatch({ category: "beer", name: "Jaipur X", producer: "Thornbridge" }, cellar), null);
  assert.equal(findMatch({ name: "Special Cuvée Rosé", producer: "Bollinger" }, cellar), null);
});

test("with a producer on one side only, the names must be equal and specific", () => {
  assert.equal(findMatch({ name: "Les Clos Chablis Grand Cru", vintage: 2019 }, cellar), clos);
  assert.equal(findMatch({ name: "Domaine Vincent Dauvissat Les Clos Chablis Grand Cru", vintage: 2019 }, cellar), clos);
  assert.equal(findMatch({ name: "Château Margaux", vintage: 2015 }, cellar), margaux);
  // One short word could be anybody's.
  assert.equal(findMatch({ category: "beer", name: "Jaipur" }, cellar), null);
  const merlot = bottle({ name: "Merlot", producer: "Some Estate", vintage: 2020 });
  assert.equal(findMatch({ name: "Merlot", vintage: 2020 }, [merlot]), null);
  assert.equal(findMatch({ name: "Les Clos", vintage: 2019 }, cellar), null);
});

test("with no producer on either side, equal names match", () => {
  const house = bottle({ name: "House Red", vintage: null });
  assert.equal(findMatch({ name: "house red" }, [house]), house);
  assert.equal(findMatch({ name: "House White" }, [house]), null);
});

test("nothing to go on matches nothing", () => {
  assert.equal(findMatch({ name: "" }, cellar), null);
  assert.equal(findMatch({ name: "  ", producer: "Bollinger" }, [bottle({ name: "Bollinger", producer: "" })]), null);
  assert.equal(findMatch({ name: "Anything", producer: "Anyone" }, []), null);
});

test("finished and tried-elsewhere records still match, but one in stock is preferred", () => {
  const gone = bottle({ name: "Rioja Reserva", producer: "La Rioja Alta", vintage: 2016, quantity: 0 });
  const here = bottle({ name: "Rioja Reserva", producer: "La Rioja Alta", vintage: 2016, quantity: 3 });
  const draft = { name: "Rioja Reserva", producer: "La Rioja Alta", vintage: 2016 };
  assert.equal(findMatch(draft, [gone]), gone);
  assert.equal(findMatch(draft, [gone, here]), here);
});

test("among several matches the same known size wins", () => {
  const draft = { name: "Rioja Reserva", producer: "La Rioja Alta", vintage: 2016 };
  const unsized = bottle({ ...draft, quantity: 2 });
  const standard = bottle({ ...draft, volume_ml: 750, quantity: 0 });
  assert.equal(findMatch({ ...draft, volume_ml: 750 }, [unsized, standard]), standard);
});

test("adding to a bottle raises stock and fills gaps without overwriting", () => {
  const had = bottle({ name: "Rioja Reserva", producer: "La Rioja Alta", vintage: 2016, quantity: 2, region: "Rioja", photo: "old.jpg", price_paid: 20 });
  const change = addTo(had, {
    name: "rioja reserva", quantity: 3, region: "Rioja Alta", country: "Spain", abv: 13.5, varietals: ["Tempranillo"],
    photo: "new.jpg", more_photos: ["back.jpg"], price_paid: 25, currency: "EUR", notes: "", purchased_at: "2026-01-05",
  });
  // The new batch cost something different, so that is kept as a line in the notes.
  assert.deepEqual(change, { quantity: 5, varietals: ["Tempranillo"], country: "Spain", abv: 13.5, purchased_at: "2026-01-05", notes: "Added 3 on 2026-01-05: 25 EUR each." });
});

test("a new batch's price, shop and note are added to the notes, not dropped", () => {
  const had = bottle({ name: "Rioja Reserva", quantity: 1, price_paid: 20, purchased_from: "Darcy's", notes: "Lovely with lamb." });
  const change = addTo(had, { quantity: 6, price_paid: 18, currency: "GBP", purchased_from: "The Wine Society", purchased_at: "2026-03-01", notes: "Case offer." });
  assert.equal(change.notes, "Lovely with lamb.\nAdded 6 on 2026-03-01: 18 GBP each, from The Wine Society. Case offer.");
  // The same price from the same shop, with nothing new to say, adds no line.
  assert.equal(addTo(had, { quantity: 1, price_paid: 20, purchased_from: "Darcy's" }).notes, undefined);
});

test("the same barcode is the same bottle, whatever it is called", () => {
  const have = [bottle({ id: 1, name: "Jaipur", producer: "Thornbridge", barcode: "5060195920014" }), bottle({ id: 2, name: "Jaipur IPA 330ml" })];
  assert.equal(findMatch({ name: "Thornbridge Jaipur India Pale Ale", barcode: "5060195920014" }, have)?.id, 1);
  assert.equal(findMatch({ name: "Something else", barcode: "0000000000000" }, have), null);
});

test("adding takes the photos, price and place when the record has none", () => {
  const had = bottle({ name: "Rioja Reserva", quantity: 0 });
  const change = addTo(had, { quantity: "2" as never, photo: "new.jpg", more_photos: ["back.jpg"], price_paid: 25, currency: "EUR", location_id: 4, shelf: 2 });
  assert.deepEqual(change, { quantity: 2, price_paid: 25, currency: "EUR", photo: "new.jpg", more_photos: ["back.jpg"], location_id: 4, shelf: 2 });
});

test("a tried-elsewhere entry leaves stock and place alone", () => {
  const had = bottle({ name: "Rioja Reserva", quantity: 2 });
  assert.deepEqual(addTo(had, { quantity: 0, abv: 14, location_id: 4 }), { abv: 14 });
});
