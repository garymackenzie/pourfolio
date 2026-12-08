import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";

// A stand-in for the Anthropic API that answers every request with a call to the filing tool.
const requests: { tools: { name: string; user_location?: { country: string } }[] }[] = [];
const details = {
  category: "wine", name: "Chablis", producer: "Domaine Test", vintage: 2022, style: "White", varietals: ["Chardonnay"],
  region: "Chablis", country: "France", abv: 12.5, volume_ml: 750, age_years: null, cask: "",
  sources: { name: "label", producer: "label", vintage: "label", style: "lookup", varietals: "lookup", region: "label", country: "lookup", abv: "label", volume_ml: "label", age_years: "blank", cask: "blank" },
  confidence: "high", unsure: "",
};
const fake = http.createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    requests.push(JSON.parse(body));
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({
      id: "msg_test", type: "message", role: "assistant", model: "claude-opus-5-5", stop_reason: "tool_use", stop_sequence: null,
      content: [{ type: "tool_use", id: "toolu_test", name: "save_details", input: details }],
      usage: { input_tokens: 3000, output_tokens: 400, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, server_tool_use: { web_search_requests: 1 } },
    }));
  });
});
await new Promise<void>((done) => fake.listen(0, "127.0.0.1", done));
after(() => fake.close());

process.env.POURFOLIO_DATA = fs.mkdtempSync(path.join(os.tmpdir(), "pourfolio-test-"));
process.env.ANTHROPIC_API_KEY = "sk-ant-test-key-for-the-stand-in-server";
process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(fake.address() as { port: number }).port}`;
const { aiUsage } = await import("./db.js");
const { estimateUsd, scanLabels } = await import("./ai.js");

test("a scan stops at the request that files the details, and its usage is recorded", async () => {
  const out = await scanLabels(["AAAA"], "United Kingdom");
  assert.equal(out.draft.name, "Chablis");
  assert.equal(out.sources.varietals, "lookup");
  assert.equal(requests.length, 1, "no closing request after the details are filed");
  assert.equal(requests[0]!.tools.find((t) => t.name === "web_search")?.user_location?.country, "GB");

  const [row] = aiUsage.summary();
  assert.ok(row);
  assert.deepEqual(
    { kind: row.kind, model: row.model, calls: row.calls, requests: row.requests, input: row.input_tokens, output: row.output_tokens, searches: row.searches },
    { kind: "scan", model: "claude-opus-5-5", calls: 1, requests: 1, input: 3000, output: 400, searches: 1 },
  );
});

test("cost is estimated from list prices, and only for models whose prices are known", () => {
  const u = { input_tokens: 1_000_000, cache_write_tokens: 0, cache_read_tokens: 1_000_000, output_tokens: 100_000, searches: 10 };
  assert.equal(estimateUsd({ ...u, model: "claude-opus-5-5" }), 4 + 0.4 + 2 + 0.1);
  assert.equal(estimateUsd({ ...u, model: "claude-sonnet-5-5-20260901" }), 2 + 0.2 + 1 + 0.1);
  assert.equal(estimateUsd({ ...u, model: "something-else" }), null);
});
