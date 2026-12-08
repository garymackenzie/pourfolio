import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// A stand-in for the Anthropic API that files a set of ideas straight away.
const requests: { tools: { name: string }[]; messages: { content: string }[] }[] = [];
const ideas = {
  taste: "You like structured reds.",
  open_next: [{ bottle_id: 1, why: "Near the end of its window." }, { bottle_id: 2, why: "Not in stock." }, { bottle_id: 99, why: "Not a bottle." }],
  to_buy: [{ name: "Gran Reserva", producer: "Bodega Test", vintage: "2016", style: "Red", category: "wine", because: "You gave the Reserva five stars", why: "The next step up.", retailer: "Corner Shop", url: "https://example.com/gran", price: "£28", offer: "10% off six" }],
  shop_news: "Corner Shop has 10% off six bottles.",
};
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    requests.push(JSON.parse(body));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: "msg_test", type: "message", role: "assistant", model: "claude-sonnet-5-5", stop_reason: "tool_use", stop_sequence: null,
      content: [{ type: "tool_use", id: "toolu_test", name: "save_ideas", input: ideas }],
      usage: { input_tokens: 5000, output_tokens: 900, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, server_tool_use: { web_search_requests: 4 } },
    }));
  });
});
await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
after(() => fake.close());

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-test-"));
process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-for-the-stand-in-server";
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
const { aiUsage, bottles, insights, ratings, settings, users, wishlist } = await import("./db.js");
const { insightsDue, insightsStatus, refreshInsights } = await import("./insights.js");

const settled = async () => {
  for (let i = 0; i < 200 && insightsStatus().working; i++) await new Promise((r) => setTimeout(r, 10));
};

test("the weekly set is not due until it is switched on and something is rated", () => {
  assert.equal(insightsDue(), false, "off by default");
  settings.set({ weekly_insights: true });
  assert.equal(settings.get().weekly_insights, true);
  assert.equal(insightsDue(), false, "nothing rated yet");
  const me = users.create({ name: "Sam" });
  const a = bottles.create({ name: "Reserva", producer: "Bodega Test", category: "wine", quantity: 2 });
  bottles.create({ name: "Finished", category: "wine", quantity: 0 });
  ratings.set(me.id, a.id, 5, "Lovely");
  assert.equal(insightsDue(), true);
});

test("a set is written in the background, kept, and tells the model what to leave out", async () => {
  wishlist.create({ name: "Wished Wine", producer: "Someone" }, null);
  assert.equal(refreshInsights(), true);
  assert.equal(refreshInsights(), false, "one at a time");
  await settled();
  const s = insightsStatus();
  assert.equal(s.error, "");
  assert.equal(s.latest?.taste, "You like structured reds.");
  assert.deepEqual(s.latest?.open_next.map((p) => p.bottle_id), [1], "only bottles in stock");
  assert.equal(s.latest?.to_buy[0]?.offer, "10% off six");
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0]!.tools.map((t) => t.name), ["web_search", "web_fetch", "save_ideas"]);
  assert.match(requests[0]!.messages[0]!.content, /Already on their wishlist: Someone Wished Wine/);
  assert.equal(aiUsage.summary().find((u) => u.kind === "insights")?.searches, 4);

  assert.equal(insightsDue(), false, "not again within the week");
  assert.equal(insightsDue(Date.now() + 8 * 24 * 3600_000), true, "due again a week on");

  refreshInsights();
  await settled();
  assert.match(requests[1]!.messages[0]!.content, /Already suggested in earlier weeks: Bodega Test Gran Reserva/);
  assert.deepEqual(insights.recentlySuggested(1), ["Bodega Test Gran Reserva"]);
});
