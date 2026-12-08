// Temporary: try reader settings on the test photos in Node. Not committed.
import fs from "node:fs";
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
prepareZXingModule({ overrides: { wasmBinary: fs.readFileSync("node_modules/zxing-wasm/dist/reader/zxing_reader.wasm").buffer } });
for (const f of process.argv.slice(2)) {
  const bytes = new Uint8Array(fs.readFileSync(f));
  const out = {};
  for (const [label, opts] of Object.entries({
    all: { tryHarder: true, tryRotate: true, tryDownscale: true, tryDenoise: true },
    nodenoise: { tryHarder: true, tryRotate: true, tryDownscale: true },
    anyformat: { tryHarder: true, tryRotate: true, tryDownscale: true, formats: [] },
  })) {
    const r = await readBarcodes(bytes, { formats: ["EAN13", "EAN8", "UPCA"], maxNumberOfSymbols: 1, ...opts });
    out[label] = r.map((x) => `${x.format}:${x.text}:${x.error || ""}`).join(",") || "-";
  }
  console.log(f.split("/").pop(), JSON.stringify(out));
}
