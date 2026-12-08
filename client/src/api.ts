import type { AppState, Bottle, BottleInput, Location, Pour, ScanResult, Settings, SommelierAnswer } from "../../shared/types";

export class ApiError extends Error {
  constructor(message: string, public data: Record<string, unknown> = {}) {
    super(message);
  }
}

async function call<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError("Can't reach the Pourfolio server.");
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error ?? `Something went wrong (${res.status}).`, data);
  return data as T;
}

export const api = {
  state: () => call<AppState>("GET", "/api/state"),
  saveSettings: (s: Partial<Settings>) => call<Settings>("PUT", "/api/settings", s),
  bottles: () => call<Bottle[]>("GET", "/api/bottles"),
  bottle: (id: number) => call<{ bottle: Bottle; pours: Pour[] }>("GET", `/api/bottles/${id}`),
  createBottle: (b: BottleInput) => call<Bottle>("POST", "/api/bottles", b),
  updateBottle: (id: number, b: BottleInput) => call<Bottle>("PUT", `/api/bottles/${id}`, b),
  deleteBottle: (id: number) => call<{ ok: true }>("DELETE", `/api/bottles/${id}`),
  research: (id: number) => call<Bottle>("POST", `/api/bottles/${id}/research`),
  pour: (id: number, rating: number | null, note: string) =>
    call<{ bottle: Bottle; pours: Pour[] }>("POST", `/api/bottles/${id}/pour`, { rating, note }),
  scan: (image: string) => call<ScanResult>("POST", "/api/scan", { image }),
  uploadPhoto: (image: string) => call<{ photo: string }>("POST", "/api/photos", { image }),
  locations: () => call<Location[]>("GET", "/api/locations"),
  createLocation: (l: Partial<Location>) => call<Location>("POST", "/api/locations", l),
  updateLocation: (id: number, l: Partial<Location>) => call<Location>("PUT", `/api/locations/${id}`, l),
  deleteLocation: (id: number) => call<{ ok: true }>("DELETE", `/api/locations/${id}`),
  ask: (question: string) => call<SommelierAnswer>("POST", "/api/sommelier", { question }),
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
