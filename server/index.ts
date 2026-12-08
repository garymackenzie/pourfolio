import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { apiKey } from "./apikey.js";
import { aiEnabled, askSommelier, checkKey, estimateUsd, explain, MODEL, orderAdvice, researchBottle } from "./ai.js";
import { isSignedIn, requireSignIn, securityHeaders, signIn, signInRequired, signOut } from "./auth.js";
import { listen, tlsStatus } from "./tls.js";
import { checkForUpdate } from "./update.js";
import { cleanBarcode, fetchProductPhoto, lookUpBarcode } from "./barcode.js";
import { removeUnusedPhotos, storageUse } from "./storage.js";
import { enqueue, resumeScans } from "./scanqueue.js";
import { rereadPlan, rereadStatus, startReread, stopReread } from "./reread.js";
import { insightsStatus, refreshInsights, startInsightsSchedule } from "./insights.js";
import { backupPath, backupStatus, createBackup, restoreBackup, saveBackup, startBackupSchedule } from "./backup.js";
import { aiUsage, bottles, events, scans, locations, PHOTO_DIR, placements, pours, ratings, settings, users, wishlist } from "./db.js";
import type { AppState, RereadPlan } from "../shared/types.js";

const app = new Hono();

app.use("*", securityHeaders);
/** For health checks: says only that the server is up. */
app.get("/healthz", (c) => c.json({ ok: true }));
app.get("/api/session", (c) => c.json({ required: signInRequired, signedIn: isSignedIn(c) }));
app.post("/api/login", async (c) => signIn(c, ((await c.req.json().catch(() => ({}))) as { password?: unknown })?.password));
app.post("/api/logout", (c) => signOut(c));
// The app's own files are public; the cellar (API and photos) is not.
app.use("/api/*", requireSignIn);
app.use("/photos/*", requireSignIn);

app.onError((err, c) => {
  console.error(err);
  return c.json({ error: explain(err) }, 500);
});

const NO_AI = "Scanning and research need an Anthropic API key. Add one in Settings.";
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const bodyOf = async (c: { req: { json: () => Promise<unknown> } }) => ((await c.req.json().catch(() => ({}))) ?? {}) as Record<string, any>;
/** The profile the request was made as, sent by the web app with every call. */
const who = (c: { req: { header: (k: string) => string | undefined } }): number | null => {
  const id = Number(c.req.header("X-Pourfolio-User"));
  return Number.isInteger(id) && users.get(id) ? id : null;
};
const describeSlot = (p: { location_id: number; shelf: number; slot: number }) =>
  `${locations.get(p.location_id)?.name ?? "somewhere"}, shelf ${p.shelf} slot ${p.slot}`;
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

app.get("/api/state", (c) => c.json<AppState>({ settings: settings.get(), aiEnabled: aiEnabled(), aiKey: apiKey.info(), model: MODEL, version: process.env.POURFOLIO_VERSION || "dev", built: process.env.POURFOLIO_BUILT || "", signInRequired, tls: tlsStatus() }));
/** Save an Anthropic API key entered in Settings, after checking the API accepts it. */
app.put("/api/ai-key", async (c) => {
  const key = String((await bodyOf(c)).key ?? "").trim();
  if (!/^[\x21-\x7e]{20,400}$/.test(key)) return c.json({ error: "That doesn't look like an API key. Paste the whole key, starting sk-ant-." }, 400);
  const check = await checkKey(key);
  if (check === "rejected") return c.json({ error: "Anthropic did not accept that key. Check it was copied whole and has not been deleted." }, 400);
  apiKey.set(key);
  return c.json({ ...apiKey.info(), checked: check === "ok" });
});
app.delete("/api/ai-key", (c) => {
  apiKey.clear();
  return c.json(apiKey.info());
});
/** How much room the cellar's data takes on the server. */
app.get("/api/storage", (c) => c.json(storageUse()));
/** Delete photos nothing shows any more. Backups made earlier still hold them. */
app.post("/api/storage/remove-unused-photos", (c) => c.json(removeUnusedPhotos()));
/** Is this the newest version? Asked of GitHub at most every ten minutes, or at once with ?fresh=1. */
app.get("/api/update-check", async (c) => c.json(await checkForUpdate(c.req.query("fresh") === "1")));
/** What the Claude API calls of the last 30 days used, per kind of call, with an estimated cost. */
app.get("/api/ai-usage", (c) => c.json(aiUsage.summary(30).map((u) => ({ ...u, est_usd: estimateUsd(u) }))));
app.put("/api/settings", async (c) => c.json(settings.set(await bodyOf(c))));

// ---------- Bottles ----------

app.get("/api/bottles", (c) => c.json(bottles.list()));

app.post("/api/bottles", async (c) => {
  const body = await bodyOf(c);
  let created;
  try {
    created = bottles.create(body, who(c));
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
  // A bottle that was on the wishlist has arrived: it is stock now, not a wish.
  const wish = Number.isInteger(body.from_wishlist) ? wishlist.get(body.from_wishlist) : null;
  if (wish) for (const photo of wishlist.remove(wish.id)) fs.rm(path.join(PHOTO_DIR, path.basename(photo)), { force: true }, () => {});
  const how = created.quantity > 0 ? `${created.quantity} to stock` : "as tried elsewhere";
  events.log(who(c), "added", created, wish ? `${how}, from the wishlist` : how);
  if (aiEnabled() && body.research !== false) startResearch(created.id);
  return c.json(bottles.get(created.id), 201);
});

app.get("/api/bottles/:id", (c) => {
  const b = bottles.get(idOf(c));
  return b ? c.json({ bottle: b, events: events.list(b.id) }) : c.json({ error: "No such bottle." }, 404);
});

app.put("/api/bottles/:id", async (c) => {
  try {
    const before = bottles.get(idOf(c));
    const b = bottles.update(idOf(c), await bodyOf(c));
    if (!b || !before) return c.json({ error: "No such bottle." }, 404);
    if (b.quantity > before.quantity) events.log(who(c), "restocked", b, `${before.quantity} to ${b.quantity}`);
    else if (b.quantity < before.quantity) events.log(who(c), "edited", b, `stock corrected from ${before.quantity} to ${b.quantity}`);
    if (b.location_id !== before.location_id || b.shelf !== before.shelf) {
      const l = b.location_id == null ? null : locations.get(b.location_id);
      events.log(who(c), "moved", b, l ? `to ${l.name}${b.shelf ? `, shelf ${b.shelf}` : ""}` : "to nowhere in particular");
    }
    return c.json(b);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});

app.delete("/api/bottles/:id", (c) => {
  const doomed = bottles.get(idOf(c));
  if (doomed) events.log(who(c), "removed", doomed, "deleted the record");
  for (const photo of bottles.remove(idOf(c))) fs.rm(path.join(PHOTO_DIR, path.basename(photo)), { force: true }, () => {});
  return c.json({ ok: true });
});

app.post("/api/bottles/:id/research", (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  const id = idOf(c);
  if (!bottles.get(id)) return c.json({ error: "No such bottle." }, 404);
  startResearch(id);
  return c.json(bottles.get(id));
});

const stars = (v: unknown) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 5 ? (v as number) : null);

app.post("/api/bottles/:id/pour", async (c) => {
  const body = await bodyOf(c);
  const rating = stars(body.rating);
  const note = String(body.note ?? "").trim();
  const before = bottles.get(idOf(c));
  if (!before) return c.json({ error: "No such bottle." }, 404);
  if (before.quantity < 1) return c.json({ error: "There are none left to open." }, 400);
  // A special bottle is only opened on purpose.
  if (before.special && body.sure !== true) return c.json({ error: "This is a special bottle. Confirm that you mean to open it.", special: true }, 409);
  // It stays open until someone says it is finished, unless it was finished there and then (a can, a bottle shared round the table).
  const finished = body.finished === true;
  const b = bottles.pour(before.id, who(c), rating, note, Number.isInteger(body.placement_id) ? body.placement_id : undefined, finished)!;
  events.log(who(c), "poured", b, [rating && `${rating}★`, note, finished && "finished it", `${b.quantity} left`].filter(Boolean).join(" · "));
  return c.json(b);
});

/** Bottles that have been opened and not yet finished. */
app.get("/api/open", (c) => c.json(pours.open()));

/** The end of an open bottle, optionally with the current profile's rating and a note. */
app.post("/api/pours/:id/finish", async (c) => {
  const body = await bodyOf(c);
  const rating = stars(body.rating);
  const note = String(body.note ?? "").trim();
  const before = pours.get(idOf(c));
  if (!before) return c.json({ error: "No such open bottle." }, 404);
  const done = pours.finish(before.id, who(c), rating, note);
  // Someone else got there first: it is finished either way, and is only logged once.
  if (!done) return c.json(before);
  events.log(who(c), "finished", bottles.get(done.bottle_id), [rating && `${rating}★`, note].filter(Boolean).join(" · "));
  return c.json(done);
});

/** Undo an opening made by mistake: the bottle goes back into stock. */
app.post("/api/pours/:id/put-back", (c) => {
  const p = pours.putBack(idOf(c));
  if (!p) return c.json({ error: "That bottle is no longer open, so it cannot be put back." }, 409);
  const b = bottles.get(p.bottle_id);
  if (b) events.log(who(c), "restocked", b, `put back: opened by mistake · ${b.quantity} in stock`);
  return c.json({ ok: true });
});

/** Set or clear the current profile's rating of a bottle. */
app.put("/api/bottles/:id/rating", async (c) => {
  const user = who(c);
  const b = bottles.get(idOf(c));
  if (!b) return c.json({ error: "No such bottle." }, 404);
  if (user == null) return c.json({ error: "Choose who you are first." }, 400);
  const body = await bodyOf(c);
  const rating = stars(body.rating);
  const note = String(body.note ?? "").trim();
  if (rating == null) ratings.clear(user, b.id);
  else {
    ratings.set(user, b.id, rating, note);
    events.log(user, "rated", b, [`${rating}★`, note].filter(Boolean).join(" · "));
  }
  return c.json(bottles.get(b.id));
});

// ---------- Wishlist ----------

app.get("/api/wishlist", (c) => c.json(wishlist.list()));
app.post("/api/wishlist", async (c) => {
  try {
    return c.json(wishlist.create(await bodyOf(c), who(c)), 201);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});
app.put("/api/wishlist/:id", async (c) => {
  try {
    const w = wishlist.update(idOf(c), await bodyOf(c));
    return w ? c.json(w) : c.json({ error: "That is no longer on the wishlist." }, 404);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});
app.delete("/api/wishlist/:id", (c) => {
  for (const photo of wishlist.remove(idOf(c))) fs.rm(path.join(PHOTO_DIR, path.basename(photo)), { force: true }, () => {});
  return c.json({ ok: true });
});

// ---------- People & history ----------

app.get("/api/users", (c) => c.json(users.list()));
app.post("/api/users", async (c) => {
  try {
    return c.json(users.create((await bodyOf(c)).name), 201);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});
app.get("/api/events", (c) => c.json(events.list(undefined, 200)));

// ---------- Slots ----------

app.get("/api/placements", (c) => c.json(placements.list()));
app.post("/api/placements", async (c) => {
  const body = await bodyOf(c);
  try {
    const moving = Number.isInteger(body.id);
    const p = placements.put({ id: moving ? body.id : undefined, bottle_id: Number(body.bottle_id), location_id: Number(body.location_id), shelf: Number(body.shelf), slot: Number(body.slot) });
    const b = bottles.get(p.bottle_id);
    // The first slot a bottle is given also becomes its home location.
    if (b && b.location_id == null) bottles.update(b.id, { location_id: p.location_id });
    events.log(who(c), "moved", b, `to ${describeSlot(p)}`);
    return c.json(p, moving ? 200 : 201);
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});
app.delete("/api/placements/:id", (c) => {
  const p = placements.remove(idOf(c));
  if (p) events.log(who(c), "moved", bottles.get(p.bottle_id), `out of ${describeSlot(p)}`);
  return c.json({ ok: true });
});

// ---------- Scan ----------

const JPEG = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/;
const MAX_SCAN_PHOTOS = 4;

/** Take one or more photos of the same bottle (front label, back label) and read them in the background. */
app.post("/api/scans", async (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  const body = await bodyOf(c);
  const images: unknown[] = Array.isArray(body.images) ? body.images : [];
  if (!images.length) return c.json({ error: "Expected at least one JPEG photo." }, 400);
  if (images.length > MAX_SCAN_PHOTOS) return c.json({ error: `Up to ${MAX_SCAN_PHOTOS} photos of one bottle can be read at once.` }, 400);
  const data: string[] = [];
  for (const image of images) {
    const m = JPEG.exec(String(image ?? ""));
    if (!m) return c.json({ error: "Expected JPEG photos." }, 400);
    if (m[1].length > 8_000_000) return c.json({ error: "One of those photos is too large." }, 413);
    data.push(m[1]);
  }
  const [photo, ...more_photos] = data.map((d) => {
    const name = `${randomUUID()}.jpg`;
    fs.writeFileSync(path.join(PHOTO_DIR, name), Buffer.from(d, "base64"));
    return name;
  });
  const scan = scans.create(photo, more_photos);
  enqueue(scan.id);
  return c.json(scan, 202);
});

/** Scans being read, and those read and waiting to be checked. */
app.get("/api/scans", (c) => c.json(scans.list()));

/** Read a scan's photos again, after a failure. */
app.post("/api/scans/:id/retry", (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  const scan = scans.get(idOf(c));
  if (!scan) return c.json({ error: "No such scan." }, 404);
  if (scan.status === "failed") {
    scans.reading(scan.id);
    enqueue(scan.id);
  }
  return c.json(scans.get(scan.id));
});

/** Forget a scan: after it has been saved as a bottle, or to discard it. Photos no bottle uses are deleted. */
app.delete("/api/scans/:id", (c) => {
  for (const photo of scans.remove(idOf(c))) fs.rm(path.join(PHOTO_DIR, path.basename(photo)), { force: true }, () => {});
  return c.json({ ok: true });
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

// ---------- Barcodes ----------

/** Look a barcode up in Open Food Facts. It is free and uses no Claude API credit. */
app.get("/api/barcode/:code", async (c) => {
  const code = cleanBarcode(c.req.param("code"));
  if (!code) return c.json({ error: "A barcode has 8 to 14 digits. Check the number printed under the bars." }, 400);
  const found = await lookUpBarcode(code);
  if (found.status !== "found") return c.json(found);
  // Keep the product's own picture as the bottle's photo, when there is one.
  const { image_url, ...rest } = found;
  const photo = image_url ? await fetchProductPhoto(image_url) : null;
  if (photo) {
    const name = `${randomUUID()}.jpg`;
    fs.writeFileSync(path.join(PHOTO_DIR, name), photo);
    rest.draft.photo = name;
  }
  return c.json(rest);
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
  const body = await bodyOf(c);
  const question = String(body.question ?? "").trim();
  if (!question) return c.json({ error: "Ask a question first." }, 400);
  const forIds: number[] = Array.isArray(body.for) ? body.for.map(Number) : [];
  if (body.mode === "order") return c.json(await orderAdvice(question, bottles.list(), users.list(), forIds, settings.get()));
  const stock = bottles.list().filter((b) => b.quantity > 0);
  if (!stock.length) return c.json({ error: "There is nothing in stock to choose from yet." }, 400);
  return c.json(await askSommelier(question, stock, users.list(), forIds));
});

// ---------- Ideas for the week ----------

app.get("/api/insights", (c) => c.json(insightsStatus()));
/** Start writing a new set now. The answer comes back at once; the page asks again until it is done. */
app.post("/api/insights/refresh", (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  if (!insightsStatus().rated) return c.json({ error: "Rate a few bottles first: the ideas are worked out from your ratings." }, 400);
  refreshInsights();
  return c.json(insightsStatus(), 202);
});

// ---------- Re-reading labels ----------

const SCOPES = ["other", "gaps", "all"] as const;
app.get("/api/reread", (c) => {
  const plans = SCOPES.map((s) => [s, rereadPlan(s)] as const);
  const scans = aiUsage.summary(30).filter((u) => u.kind === "scan");
  const usd = scans.map(estimateUsd);
  const calls = scans.reduce((n, u) => n + u.calls, 0);
  return c.json<RereadPlan>({
    counts: Object.fromEntries(plans.map(([s, p]) => [s, p.readable.length])) as RereadPlan["counts"],
    without_photo: Object.fromEntries(plans.map(([s, p]) => [s, p.without_photo])) as RereadPlan["without_photo"],
    est_usd_each: calls && usd.every((v) => v != null) ? usd.reduce<number>((n, v) => n + v!, 0) / calls : null,
    job: rereadStatus(),
  });
});
app.post("/api/reread", async (c) => {
  if (!aiEnabled()) return c.json({ error: NO_AI }, 503);
  const body = await bodyOf(c);
  const scope = SCOPES.find((s) => s === body.scope);
  if (!scope) return c.json({ error: "Choose which bottles to re-read." }, 400);
  if (!rereadPlan(scope).readable.length) return c.json({ error: "None of those bottles has a label photo to read." }, 400);
  const again = body.research !== false;
  if (!startReread(scope, (id) => { if (again) startResearch(id); })) return c.json({ error: "A re-read is already running." }, 409);
  return c.json(rereadStatus(), 202);
});
app.post("/api/reread/stop", (c) => {
  stopReread();
  return c.json(rereadStatus());
});

// ---------- Backups ----------

const zipName = () => `pourfolio-backup-${new Date().toISOString().slice(0, 10)}.zip`;
const sendZip = (c: { body: Function }, data: Uint8Array | Buffer, name: string) =>
  c.body(data, 200, { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${name}"` });

/** A fresh backup of everything, as a download. */
app.get("/api/backup", async (c) => sendZip(c, await createBackup(), zipName()));

app.get("/api/backups", (c) => c.json(backupStatus()));
app.post("/api/backups", async (c) => c.json(await saveBackup("manual"), 201));
app.get("/api/backups/:name", (c) => {
  const file = backupPath(c.req.param("name"));
  return file ? sendZip(c, fs.readFileSync(file), path.basename(file)) : c.json({ error: "No such backup." }, 404);
});

const restored = (r: Awaited<ReturnType<typeof restoreBackup>>) => (resumeScans(), {
  ok: true,
  bottles: r.restored.bottles,
  backup_made_at: r.restored.created_at,
  safety_backup: r.safety.name,
});

/** Restore from an uploaded backup file (the request body is the zip itself). */
app.post("/api/restore", async (c) => {
  const zip = new Uint8Array(await c.req.arrayBuffer());
  if (!zip.length) return c.json({ error: "Choose a backup file first." }, 400);
  try {
    return c.json(restored(await restoreBackup(zip)));
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});

/** Restore from one of the backups kept on the server. */
app.post("/api/backups/:name/restore", async (c) => {
  const file = backupPath(c.req.param("name"));
  if (!file) return c.json({ error: "No such backup." }, 404);
  try {
    return c.json(restored(await restoreBackup(fs.readFileSync(file))));
  } catch (err) {
    return c.json({ error: explain(err) }, 400);
  }
});

// ---------- Export ----------

app.get("/api/export", (c) => {
  c.header("Content-Disposition", `attachment; filename="pourfolio-${new Date().toISOString().slice(0, 10)}.json"`);
  const all = bottles.list();
  return c.json({
    exported_at: new Date().toISOString(),
    settings: settings.get(),
    users: users.list(),
    locations: locations.list(),
    placements: placements.list(),
    events: events.list(undefined, 100000),
    bottles: all,
    wishlist: wishlist.list(),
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
listen(app, port, () => {
  if (!aiEnabled()) console.log("No Anthropic API key yet: add one in Settings to turn on label scanning and research.");
  startBackupSchedule();
  resumeScans();
  startInsightsSchedule();
});
