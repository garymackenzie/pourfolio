import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { basicAuth } from "hono/basic-auth";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { aiEnabled, askSommelier, explain, MODEL, researchBottle, scanLabel } from "./ai.js";
import { bottles, locations, PHOTO_DIR, settings } from "./db.js";
import type { AppState } from "../shared/types.js";

const app = new Hono();

if (process.env.POURFOLIO_PASSWORD) {
  app.use("*", basicAuth({ username: "pourfolio", password: process.env.POURFOLIO_PASSWORD }));
}

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: explain(err) }, 500);
});

const NO_AI = "Scanning and research need an Anthropic API key. Set ANTHROPIC_API_KEY on the server and restart.";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const bodyOf = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, any>;
const idOf = (c: { req: { param: (k: string) => string } }) => Number(c.req.param("id"));

function startResearch(id: number) {
  const b = bottles.get(id);
  if (!b || b.research_status === "pending") return;
  bottles.setResearchStatus(id, "pending");
  researchBottle(b, settings.get())
    .then((r) => bottles.saveResearch(id, r))
    .catch((err) => {
      console.error(`research for bottle ${id} failed:`, err);
      bottles.setResearchStatus(id, "error", explain(err));
    });
}

// ---------- App state & settings ----------

app.get("/api/state", (c) => c.json<AppState>({ settings: settings.get(), aiEnabled: aiEnabled(), model: MODEL }));
app.put("/api/settings", async (c) => c.json(settings.set(await bodyOf(c))));

// ---------- Bottles ----------

app.get("/api/bottles", (c) => c.json(bottles.list()));

app.post("/api/bottles", async (c) => {
  const body = await bodyOf(c);
  let created;
  try {
    created = bottles.create(body);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
  if (aiEnabled() && body.research !== false) startResearch(created.id);
  return c.json(bottles.get(created.id), 201);
});

app.get("/api/bottles/:id", (c) => {
  const b = bottles.get(idOf(c));
  return b ? c.json({ bottle: b, pours: bottles.pours(b.id) }) : c.json({ error: "No such bottle." }, 404);
});

app.put("/api/bottles/:id", async (c) => {
  try {
    const b = bottles.update(idOf(c), await bodyOf(c));
    return b ? c.json(b) : c.json({ error: "No such bottle." }, 404);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});

app.delete("/api/bottles/:id", (c) => {
  const photo = bottles.remove(idOf(c));
  if (photo) fs.rm(path.join(PHOTO_DIR, path.basename(photo)), { force: true }, () => {});
  return c.json({ ok: true });
});

app.post("/api/bottles/:id/research", (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  const id = idOf(c);
  if (!bottles.get(id)) return c.json({ error: "No such bottle." }, 404);
  startResearch(id);
  return c.json(bottles.get(id));
});

app.post("/api/bottles/:id/pour", async (c) => {
  const body = await bodyOf(c);
  const rating = Number.isInteger(body.rating) && body.rating >= 1 && body.rating <= 5 ? body.rating : null;
  const b = bottles.pour(idOf(c), rating, String(body.note ?? "").trim());
  return b ? c.json({ bottle: b, pours: bottles.pours(b.id) }) : c.json({ error: "No such bottle." }, 404);
});

// ---------- Scan ----------

app.post("/api/scan", async (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  const { image } = await bodyOf(c);
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(image ?? ""));
  if (!m) return c.json({ error: "Expected a JPEG photo." }, 400);
  if (m[1].length > 8_000_000) return c.json({ error: "That photo is too large." }, 413);
  const photo = `${randomUUID()}.jpg`;
  fs.writeFileSync(path.join(PHOTO_DIR, photo), Buffer.from(m[1], "base64"));
  try {
    return c.json({ photo, ...(await scanLabel(m[1])) });
  } catch (err) {
    // Keep the photo so the bottle can still be added by hand.
    console.error("scan failed:", err);
    return c.json({ error: explain(err), photo }, 502);
  }
});

/** Attach a photo without scanning it (manual entry, or no API key). */
app.post("/api/photos", async (c) => {
  const { image } = await bodyOf(c);
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(image ?? ""));
  if (!m || m[1].length > 8_000_000) return c.json({ error: "Expected a JPEG photo under 6 MB." }, 400);
  const photo = `${randomUUID()}.jpg`;
  fs.writeFileSync(path.join(PHOTO_DIR, photo), Buffer.from(m[1], "base64"));
  return c.json({ photo });
});

app.get("/photos/:file", (c) => {
  const file = path.join(PHOTO_DIR, path.basename(c.req.param("file")));
  if (!fs.existsSync(file)) return c.notFound();
  return c.body(fs.readFileSync(file), 200, {
    "Content-Type": "image/jpeg",
    "Cache-Control": "private, max-age=31536000, immutable",
  });
});

// ---------- Locations ----------

app.get("/api/locations", (c) => c.json(locations.list()));
app.post("/api/locations", async (c) => {
  try {
    return c.json(locations.create(await bodyOf(c)), 201);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});
app.put("/api/locations/:id", async (c) => {
  try {
    return c.json(locations.update(idOf(c), await bodyOf(c)));
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});
app.delete("/api/locations/:id", (c) => {
  locations.remove(idOf(c));
  return c.json({ ok: true });
});

// ---------- Sommelier ----------

app.post("/api/sommelier", async (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  const question = String((await bodyOf(c)).question ?? "").trim();
  if (!question) return c.json({ error: "Ask a question first." }, 400);
  const stock = bottles.list().filter((b) => b.quantity > 0);
  if (!stock.length) return c.json({ error: "There is nothing in stock to choose from yet." }, 400);
  return c.json(await askSommelier(question, stock));
});

// ---------- Export ----------

app.get("/api/export", (c) => {
  c.header("Content-Disposition", `attachment; filename="pourfolio-${new Date().toISOString().slice(0, 10)}.json"`);
  const all = bottles.list();
  return c.json({
    exported_at: new Date().toISOString(),
    settings: settings.get(),
    locations: locations.list(),
    bottles: all.map((b) => ({ ...b, pours: bottles.pours(b.id) })),
  });
});

// ---------- Web app ----------

const here = path.dirname(fileURLToPath(import.meta.url));
const clientDir = [path.join(here, "../client"), path.join(here, "../dist/client")].find((d) =>
  fs.existsSync(path.join(d, "index.html")),
);
if (clientDir) {
  app.use("*", serveStatic({ root: path.relative(process.cwd(), clientDir) || "." }));
}

const port = Number(process.env.PORT ?? 8080);
serve({ fetch: app.fetch, port }, () => {
  console.log(`Pourfolio is pouring on http://localhost:${port}`);
  if (!aiEnabled()) console.log("No ANTHROPIC_API_KEY set: label scanning and research are off.");
});
