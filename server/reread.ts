import fs from "node:fs";
import path from "node:path";
import { explain, scanLabels } from "./ai.js";
import { bottles, events, PHOTO_DIR, settings } from "./db.js";
import { fillFrom, inScope, type RereadScope } from "../shared/reread.js";
import type { Bottle, RereadStatus } from "../shared/types.js";

const AT_ONCE = Math.max(1, Number(process.env.POURFOLIO_SCAN_CONCURRENCY) || 3);

const photosOf = (b: Bottle) => [b.photo, ...b.more_photos].filter((f) => f && fs.existsSync(path.join(PHOTO_DIR, path.basename(f))));

/** The bottles a scope covers, split by whether there is a photo to read. */
export function rereadPlan(scope: RereadScope) {
  const covered = bottles.list().filter((b) => inScope(b, scope));
  const readable = covered.filter((b) => photosOf(b).length > 0);
  return { readable, without_photo: covered.length - readable.length };
}

let job: RereadStatus | null = null;
let stop = false;

export const rereadStatus = () => job;

async function one(id: number, onKindChange: (id: number) => void) {
  const b = bottles.get(id);
  if (!b) return;
  const photos = photosOf(b).map((f) => fs.readFileSync(path.join(PHOTO_DIR, path.basename(f))).toString("base64"));
  const { draft } = await scanLabels(photos, settings.get().country);
  // Read the bottle again: someone may have edited it while the label was being read.
  const now = bottles.get(id);
  if (!now) return;
  const { patch, changed } = fillFrom(now, draft);
  if (!changed.length) return;
  const after = bottles.update(id, patch)!;
  events.log(null, "edited", after, `Label re-read · ${changed.join(", ")}`);
  job!.changed.push({ bottle_id: id, name: [after.producer, after.name].filter(Boolean).join(" "), what: changed });
  if (patch.category) onKindChange(id);
}

/** Go back over bottles' label photos in the background. Returns false if a run is already going. */
export function startReread(scope: RereadScope, onKindChange: (id: number) => void): boolean {
  if (job?.running) return false;
  const ids = rereadPlan(scope).readable.map((b) => b.id);
  job = { running: true, total: ids.length, done: 0, failed: 0, error: "", changed: [], stopped: false };
  stop = false;
  const mine = job;
  const worker = async () => {
    for (let id = ids.shift(); id != null && !stop; id = ids.shift()) {
      try {
        await one(id, onKindChange);
      } catch (err) {
        mine.failed++;
        mine.error = explain(err);
        console.error(`re-reading bottle ${id} failed:`, mine.error);
      }
      mine.done++;
    }
  };
  void Promise.all(Array.from({ length: AT_ONCE }, worker)).finally(() => {
    mine.stopped = stop;
    mine.running = false;
  });
  return true;
}

/** Stop after the labels being read right now. */
export function stopReread() {
  stop = true;
}
