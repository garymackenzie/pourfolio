import fs from "node:fs";
import path from "node:path";
import { explain, scanLabels } from "./ai.js";
import { PHOTO_DIR, scans, settings } from "./db.js";

// Labels are read a few at a time: enough to keep a run of bottles moving
// without tripping the API's rate limits.
const AT_ONCE = Math.max(1, Number(process.env.POURFOLIO_SCAN_CONCURRENCY) || 3);
const waiting: number[] = [];
let running = 0;

async function read(id: number) {
  const scan = scans.get(id);
  if (!scan || scan.status !== "reading") return; // discarded while it waited
  try {
    const photos = [scan.photo, ...scan.more_photos].map((f) => fs.readFileSync(path.join(PHOTO_DIR, path.basename(f))).toString("base64"));
    const result = await scanLabels(photos, settings.get().country);
    scans.ready(id, result);
  } catch (err) {
    console.error(`scan ${id} failed:`, err);
    scans.failed(id, explain(err));
  }
}

function pump() {
  while (running < AT_ONCE && waiting.length) {
    const id = waiting.shift()!;
    running++;
    read(id).finally(() => {
      running--;
      pump();
    });
  }
}

/** Read a scan's photos in the background. Returns at once. */
export function enqueue(id: number) {
  if (!waiting.includes(id)) waiting.push(id);
  pump();
}

/** Pick up scans that were still being read when the server stopped, or that came back with a restore. */
export function resumeScans() {
  for (const s of scans.list()) if (s.status === "reading") enqueue(s.id);
}
