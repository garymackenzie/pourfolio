import type { RereadPlan, RereadStatus, AiUsageSummary, AppState, InsightsStatus, BarcodeLookup, Bottle, BottleInput, Event, Location, OrderAnswer, Placement, Pour, Scan, Settings, SommelierAnswer, StorageUse, UpdateCheck, User, WishlistInput, WishlistItem } from "../../shared/types";

export interface BackupInfo {
  name: string;
  kind: "auto" | "manual" | "before-restore" | "before-upgrade";
  created_at: string;
  size: number;
}
export interface BackupStatus {
  everyHours: number;
  keep: number;
  dir: string;
  lastError: string;
  backups: BackupInfo[];
}
export interface RestoreResult {
  bottles: number;
  backup_made_at: string;
  safety_backup: string;
}

export class ApiError extends Error {
  constructor(message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

// The server can ask for a password at any moment (first visit, or a session that ran out).
let askToSignIn = () => {};
export const onSignInNeeded = (fn: () => void) => {
  askToSignIn = fn;
};

/** Which profile this device is acting as. Remembered per device, sent with every request. */
export const me = {
  get: () => Number(localStorage.getItem("pourfolio.user")) || null,
  set: (id: number) => localStorage.setItem("pourfolio.user", String(id)),
};

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: { ...(body === undefined ? {} : { "Content-Type": "application/json" }), "X-Pourfolio-User": String(me.get() ?? "") },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the Pourfolio server.");
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && data.signIn) askToSignIn();
  if (!res.ok) throw new ApiError(data.error ?? `Something went wrong (${res.status}).`, data);
  return data as T;
}

export const api = {
  saveAiKey: (key: string) => call<AppState["aiKey"] & { checked: boolean }>("PUT", "/api/ai-key", { key }),
  removeUnusedPhotos: () => call<{ removed: number; bytes: number }>("POST", "/api/storage/remove-unused-photos"),
  rereadPlan: () => call<RereadPlan>("GET", "/api/reread"),
  reread: (scope: "other" | "gaps" | "all", research: boolean) => call<RereadStatus>("POST", "/api/reread", { scope, research }),
  stopReread: () => call<RereadStatus | null>("POST", "/api/reread/stop"),
  storage: () => call<StorageUse>("GET", "/api/storage"),
  updateCheck: (fresh = false) => call<UpdateCheck>("GET", `/api/update-check${fresh ? "?fresh=1" : ""}`),
  aiUsage: () => call<AiUsageSummary[]>("GET", "/api/ai-usage"),
  removeAiKey: () => call<AppState["aiKey"]>("DELETE", "/api/ai-key"),
  signIn: (password: string) => call<{ ok: true }>("POST", "/api/login", { password }),
  signOut: () => call<{ ok: true }>("POST", "/api/logout"),
  state: () => call<AppState>("GET", "/api/state"),
  saveSettings: (s: Partial<Settings>) => call<Settings>("PUT", "/api/settings", s),
  bottles: () => call<Bottle[]>("GET", "/api/bottles"),
  bottle: (id: number) => call<{ bottle: Bottle; events: Event[] }>("GET", `/api/bottles/${id}`),
  /** Save a new bottle. If it came off the wishlist, say which entry, and the server removes it. */
  createBottle: (b: BottleInput, fromWishlist?: number) => call<Bottle>("POST", "/api/bottles", fromWishlist == null ? b : { ...b, from_wishlist: fromWishlist }),
  updateBottle: (id: number, b: BottleInput) => call<Bottle>("PUT", `/api/bottles/${id}`, b),
  deleteBottle: (id: number) => call<{ ok: true }>("DELETE", `/api/bottles/${id}`),
  research: (id: number) => call<Bottle>("POST", `/api/bottles/${id}/research`),
  pour: (id: number, rating: number | null, note: string, placement_id?: number, sure = false, finished = false) =>
    call<Bottle>("POST", `/api/bottles/${id}/pour`, { rating, note, placement_id, sure, finished }),
  open: () => call<Pour[]>("GET", "/api/open"),
  putBack: (pourId: number) => call<{ ok: true }>("POST", `/api/pours/${pourId}/put-back`),
  finish: (pourId: number, rating: number | null, note = "") => call<Pour>("POST", `/api/pours/${pourId}/finish`, { rating, note }),
  rate: (id: number, rating: number | null, note = "") => call<Bottle>("PUT", `/api/bottles/${id}/rating`, { rating, note }),
  wishlist: () => call<WishlistItem[]>("GET", "/api/wishlist"),
  addWish: (w: WishlistInput) => call<WishlistItem>("POST", "/api/wishlist", w),
  updateWish: (id: number, w: WishlistInput) => call<WishlistItem>("PUT", `/api/wishlist/${id}`, w),
  removeWish: (id: number) => call<{ ok: true }>("DELETE", `/api/wishlist/${id}`),
  users: () => call<User[]>("GET", "/api/users"),
  createUser: (name: string) => call<User>("POST", "/api/users", { name }),
  events: () => call<Event[]>("GET", "/api/events"),
  placements: () => call<Placement[]>("GET", "/api/placements"),
  place: (p: { id?: number; bottle_id: number; location_id: number; shelf: number; slot: number }) => call<Placement>("POST", "/api/placements", p),
  unplace: (id: number) => call<{ ok: true }>("DELETE", `/api/placements/${id}`),
  startScan: (images: string[]) => call<Scan>("POST", "/api/scans", { images }),
  scans: () => call<Scan[]>("GET", "/api/scans"),
  retryScan: (id: number) => call<Scan>("POST", `/api/scans/${id}/retry`),
  removeScan: (id: number) => call<{ ok: true }>("DELETE", `/api/scans/${id}`),
  barcode: (code: string) => call<BarcodeLookup>("GET", `/api/barcode/${encodeURIComponent(code)}`),
  uploadPhoto: (image: string) => call<{ photo: string }>("POST", "/api/photos", { image }),
  locations: () => call<Location[]>("GET", "/api/locations"),
  createLocation: (l: Partial<Location>) => call<Location>("POST", "/api/locations", l),
  updateLocation: (id: number, l: Partial<Location>) => call<Location>("PUT", `/api/locations/${id}`, l),
  deleteLocation: (id: number) => call<{ ok: true }>("DELETE", `/api/locations/${id}`),
  backups: () => call<BackupStatus>("GET", "/api/backups"),
  backupNow: () => call<BackupInfo>("POST", "/api/backups"),
  restoreSaved: (name: string) => call<RestoreResult>("POST", `/api/backups/${encodeURIComponent(name)}/restore`),
  async restoreFile(file: File): Promise<RestoreResult> {
    const res = await fetch("/api/restore", { method: "POST", headers: { "Content-Type": "application/zip" }, body: file }).catch(() => null);
    if (!res) throw new ApiError("Can't reach the Pourfolio server.");
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiError(data.error ?? `Restore failed (${res.status}).`);
    return data;
  },
  ask: (question: string, forIds: number[]) => call<SommelierAnswer>("POST", "/api/sommelier", { question, for: forIds }),
  insights: () => call<InsightsStatus>("GET", "/api/insights"),
  refreshInsights: () => call<InsightsStatus>("POST", "/api/insights/refresh"),
  order: (question: string, forIds: number[]) => call<OrderAnswer>("POST", "/api/sommelier", { question, for: forIds, mode: "order" }),
};

/** Downscale a camera photo to a JPEG data URL that is quick to upload and plenty for label reading. */
export async function photoToJpeg(file: File, maxSide = 1600): Promise<string> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}
