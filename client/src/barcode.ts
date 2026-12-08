// Reading a barcode out of a still photo, in the browser.
// A photo rather than live video because a camera stream needs HTTPS, and Pourfolio often runs over plain HTTP at home.

/** The browser's own barcode reader, where there is one (Chrome on Android; not Safari on an iPhone). */
interface NativeDetector {
  detect(image: ImageBitmapSource): Promise<{ rawValue: string }[]>;
}
declare const BarcodeDetector: (new (options: { formats: string[] }) => NativeDetector) | undefined;

/**
 * The longest side, in pixels, to hand to the reader. Nearly full size first, because shrinking a photo
 * taken from a little too far away smears the thin bars together; then smaller, which copes better with noise.
 * (An iPhone will not draw a canvas much bigger than the first of these anyway.)
 */
const SIDES = [3200, 1600];

const digits = (s: string | undefined) => (s && /^\d{8,14}$/.test(s) ? s : null);

async function withBrowser(image: ImageBitmap): Promise<string | null> {
  if (typeof BarcodeDetector === "undefined") return null;
  try {
    const found = await new BarcodeDetector({ formats: ["ean_13", "ean_8", "upc_a"] }).detect(image);
    return found.map((f) => digits(f.rawValue)).find(Boolean) ?? null;
  } catch {
    return null;
  }
}

/**
 * The fallback, and the only way on an iPhone: zxing-cpp compiled to WebAssembly.
 * It is about a megabyte, so it is fetched (from this server, never a CDN) only when a barcode is first scanned.
 */
type Reader = typeof import("zxing-wasm/reader");
let reader: Promise<Reader> | undefined;
const loadReader = () =>
  (reader ??= Promise.all([import("zxing-wasm/reader"), import("zxing-wasm/reader/zxing_reader.wasm?url")])
    .then(([lib, { default: wasm }]) => {
      lib.prepareZXingModule({ overrides: { locateFile: (file: string, dir: string) => (file.endsWith(".wasm") ? wasm : dir + file) } });
      return lib;
    })
    // A failed download is not remembered, so the next scan tries again.
    .catch((e) => {
      reader = undefined;
      throw e;
    }));

async function withLibrary(image: ImageBitmap): Promise<string | null> {
  const { readBarcodes } = await loadReader();
  const longest = Math.max(image.width, image.height);
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  for (const side of SIDES) {
    // No point reading a small photo twice at the same size.
    if (side !== SIDES[0] && longest <= side) break;
    const scale = Math.min(1, side / longest);
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
    // Phone photos are tilted, sideways, a little soft and have the barcode somewhere in the middle: try hard.
    const found = await readBarcodes(ctx.getImageData(0, 0, canvas.width, canvas.height), {
      formats: ["EAN13", "EAN8", "UPCA"],
      tryHarder: true,
      tryRotate: true,
      tryDownscale: true,
      tryDenoise: true,
      maxNumberOfSymbols: 1,
    });
    const code = found.map((f) => digits(f.text)).find(Boolean);
    if (code) return code;
  }
  return null;
}

/** The number in the barcode in this photo, or null if none could be read. */
export async function readBarcode(file: Blob): Promise<string | null> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  try {
    return (await withBrowser(image)) ?? (await withLibrary(image));
  } finally {
    image.close();
  }
}
