import { useEffect, useMemo, useRef, useState } from "react";
import { CATEGORIES, type BarcodeLookup, type Bottle, type BottleInput, type FieldSource, type Location, type ScanField, type ScanResult } from "../../shared/types";
import { api, photoToJpeg } from "./api";
import { readBarcode } from "./barcode";
import type { Shared } from "./App";
import { addTo, findMatch } from "../../shared/match";
import { isSlotted, isSparkling } from "../../shared/placement";
import { ErrorNote, go, title } from "./ui";
import { bottleToWish, wishToBottle } from "./Wishlist";

type Draft = BottleInput & { varietalsText?: string };

function BottleForm({
  initial,
  sources = {},
  locations,
  defaultCurrency,
  submitLabel,
  onSubmit,
  onWish,
  onCancel,
  existing,
  onAddTo,
}: {
  initial: Draft;
  /** After a scan: which fields were read from a label and which were looked up. */
  sources?: ScanResult["sources"];
  locations: Location[];
  defaultCurrency: string;
  submitLabel: string;
  onSubmit: (b: BottleInput) => Promise<void>;
  /** When given, the form also offers to put the bottle on the wishlist instead of saving it. */
  onWish?: (b: BottleInput) => Promise<void>;
  onCancel: () => void;
  /** When adding: the bottles already recorded, so the same one is not recorded twice by accident. */
  existing?: Bottle[];
  /** The person chose to add this entry to a bottle that is already there. */
  onAddTo?: (twin: Bottle, entry: BottleInput) => Promise<void>;
}) {
  const [d, setD] = useState<Draft>({
    category: "wine",
    quantity: 1,
    currency: defaultCurrency,
    slot_width: isSparkling(initial.style ?? "") ? 2 : 1,
    ...initial,
    varietalsText: (initial.varietals ?? []).join(", "),
  });
  const [widthTouched, setWidthTouched] = useState(initial.slot_width != null);
  const isNew = !("id" in initial);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // A field keeps its colour until the person changes it: after that it is theirs.
  const [marks, setMarks] = useState<ScanResult["sources"]>(sources);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => {
    setD((x) => ({ ...x, [k]: v }));
    const field = (k === "varietalsText" ? "varietals" : k) as ScanField;
    if (marks[field]) setMarks(({ [field]: _gone, ...rest }) => rest);
  };
  const text = (k: keyof Draft, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => {
    const from: FieldSource | undefined = marks[(k === "varietalsText" ? "varietals" : k) as ScanField];
    return (
      <label className={from ? `from-${from}` : undefined}>
        <span>
          {label}
          {from && <em className="src">{from === "label" ? "read from label" : "looked up"}</em>}
        </span>
        <input value={(d[k] as string | number | null | undefined) ?? ""} onChange={(e) => set(k, e.target.value as never)} {...props} />
      </label>
    );
  };
  const from = new Set(Object.values(sources));
  // The bottle already recorded that this looks like, if any. Mentioned quietly while typing, asked about on saving.
  const twin = useMemo(
    () => (existing && onAddTo ? findMatch(d, existing) : null),
    [existing, onAddTo, d.name, d.producer, d.vintage, d.category, d.volume_ml, d.barcode], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [asking, setAsking] = useState<{ twin: Bottle; entry: BottleInput } | null>(null);
  const entry = (): BottleInput => {
    const { varietalsText, ...rest } = d;
    if (!widthTouched) rest.slot_width = isSparkling(String(rest.style ?? "")) ? 2 : 1;
    if (tried) rest.quantity = 0;
    return { ...rest, varietals: (varietalsText ?? "").split(",").map((s) => s.trim()).filter(Boolean) };
  };
  const save = async (job: () => Promise<void>) => {
    setBusy(true);
    setError("");
    try {
      await job();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
      setAsking(null);
    }
  };
  const loc = locations.find((l) => l.id === Number(d.location_id));
  const spirit = d.category === "spirit";
  const grapes = d.category === "beer" ? "Hops / malts" : d.category === "cider" ? "Apples" : spirit ? "Grain or botanicals" : "Grapes";

  return (
    <>
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const b = entry();
        // Already recorded? Ask before making a second record of the same bottle.
        if (twin) setAsking({ twin, entry: b });
        else save(() => onSubmit(b));
      }}
    >
      {from.size > 0 && (
        <p className="legend">
          {from.has("label") && <span className="key from-label">Read from the label</span>}
          {from.has("lookup") && <span className="key from-lookup">Looked up or worked out: worth a check</span>}
        </p>
      )}
      <div className="segmented" role="radiogroup" aria-label="Category">
        {CATEGORIES.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={d.category === c} className={d.category === c ? "on" : ""} onClick={() => set("category", c)}>
            {c}
          </button>
        ))}
      </div>

      {text("name", "Name", { required: true, placeholder: d.category === "wine" ? "e.g. Les Clos Chablis Grand Cru" : "" })}
      {text("producer", d.category === "beer" ? "Brewery" : d.category === "cider" ? "Cidery" : spirit ? "Distillery or maker" : "Producer")}
      <div className="cols">
        {spirit
          ? text("age_years", "Age (years)", { type: "number", inputMode: "numeric", min: 1, max: 100, placeholder: "No age statement" })
          : text("vintage", "Vintage", { type: "number", inputMode: "numeric", min: 1800, max: 2100, placeholder: "NV" })}
        {text("style", spirit ? "Type" : "Style", { placeholder: d.category === "wine" ? "Red, White, Rosé…" : d.category === "beer" ? "IPA, Stout…" : spirit ? "Single malt Scotch, London dry gin…" : "" })}
      </div>
      {spirit && (
        <div className="cols">
          {text("cask", "Cask or finish", { maxLength: 200, placeholder: "e.g. Oloroso sherry cask" })}
          {text("vintage", "Distilled or vintage year", { type: "number", inputMode: "numeric", min: 1800, max: 2100, placeholder: "If stated" })}
        </div>
      )}
      {twin && (
        <p className="muted small" role="status">
          You already have this: <a className="link" href={`#/b/${twin.id}`}>{fullTitle(twin)}</a>, {inStock(twin)}.
        </p>
      )}
      {text("varietalsText", grapes, { placeholder: "Separate with commas" })}
      <div className="cols">
        {text("region", "Region")}
        {text("country", "Country")}
      </div>
      <div className="cols three">
        {text("abv", "ABV %", { type: "number", inputMode: "decimal", step: "0.1", min: 0, max: 80 })}
        {text("volume_ml", "Size (ml)", { type: "number", inputMode: "numeric", min: 0 })}
        {!tried && text("quantity", "Quantity", { type: "number", inputMode: "numeric", min: 0, required: true })}
      </div>
      {isNew && (
        <label className="check">
          <input type="checkbox" checked={tried} onChange={(e) => setTried(e.target.checked)} />
          Tried elsewhere: record and rate it without adding to stock
        </label>
      )}
      {!spirit && (
      <label className="check">
        <input
          type="checkbox"
          checked={widthTouched ? d.slot_width === 2 : isSparkling(String(d.style ?? ""))}
          onChange={(e) => { setWidthTouched(true); set("slot_width", e.target.checked ? 2 : 1); }}
        />
        Wide bottle (Champagne shape): takes two slots in a rack
      </label>
      )}

      {!tried && (
        <>
          <label className="check">
            <input type="checkbox" checked={!!d.special} onChange={(e) => set("special", e.target.checked)} />
            Special bottle: ask before anyone opens it
          </label>
          {d.special && text("special_note", "What makes it special?", { maxLength: 200, placeholder: "e.g. For our tenth anniversary" })}
        </>
      )}

      {!tried && <h3>Where it is</h3>}
      <div className="cols" hidden={tried}>
        <label>
          Location
          <select value={d.location_id ?? ""} onChange={(e) => setD((x) => ({ ...x, location_id: e.target.value ? Number(e.target.value) : null, shelf: null }))}>
            <option value="">Not placed</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
        </label>
        {loc && !isSlotted(loc) && loc.shelves > 1 && (
          <label>
            Shelf
            <select value={d.shelf ?? ""} onChange={(e) => set("shelf", e.target.value ? Number(e.target.value) : null)}>
              <option value="">Any shelf</option>
              {Array.from({ length: loc.shelves }, (_, i) => <option key={i} value={i + 1}>Shelf {i + 1}{i === 0 ? " (top)" : ""}</option>)}
            </select>
          </label>
        )}
      </div>
      {!tried && loc && isSlotted(loc) && <p className="muted small">You can pick its exact slot after saving; Pourfolio will suggest one.</p>}

      <h3>Buying</h3>
      <div className="cols three">
        {text("price_paid", "Price paid (each)", { type: "number", inputMode: "decimal", step: "0.01", min: 0 })}
        {text("currency", "Currency", { maxLength: 3, placeholder: "GBP" })}
        {text("purchased_at", "Bought on", { type: "date" })}
      </div>
      {text("purchased_from", "Bought from", { placeholder: "Shop, website or person" })}
      {text("reorder_url", "Re-order link", { type: "url", placeholder: "https://…" })}

      <label>
        Notes
        <textarea rows={3} value={d.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
      </label>

      <ErrorNote>{error}</ErrorNote>
      <div className="actions">
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
        <button className="btn" type="button" onClick={onCancel}>Cancel</button>
      </div>
      {onWish && (
        <p className="muted small">
          Don't have it yet?{" "}
          <button className="link" type="button" disabled={busy} onClick={(e) => e.currentTarget.form?.reportValidity() && save(() => onWish(entry()))}>Add it to the wishlist instead</button>
        </p>
      )}
    </form>
    {asking && onAddTo && (
      <DuplicateSheet
        twin={asking.twin}
        more={Number(asking.entry.quantity) || 0}
        busy={busy}
        onAdd={() => save(() => onAddTo(asking.twin, asking.entry))}
        onSeparate={() => save(() => onSubmit(asking.entry))}
        onCancel={() => setAsking(null)}
      />
    )}
    </>
  );
}

const fullTitle = (b: Bottle) => `${title(b)}${b.vintage ? ` ${b.vintage}` : ""}`;
const inStock = (b: Bottle) => (b.quantity > 0 ? `${b.quantity} in stock` : "none in stock");

/** Asked on saving a new bottle that is already recorded: top up the existing record, or keep two? */
function DuplicateSheet({
  twin, more, busy, onAdd, onSeparate, onCancel,
}: {
  twin: Bottle;
  /** How many are being added. None when it was only tried elsewhere. */
  more: number;
  busy: boolean;
  onAdd: () => void;
  onSeparate: () => void;
  onCancel: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onCancel();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  return (
    <div className="sheet-over" onClick={(e) => e.target === e.currentTarget && !busy && onCancel()}>
      <div className="sheet" role="alertdialog" aria-modal="true" aria-label="You already have this">
        <h2>You already have this</h2>
        <p>
          <a className="link" href={`#/b/${twin.id}`}>{fullTitle(twin)}</a>, {inStock(twin)}.{" "}
          {more > 0
            ? `Add ${more} more to it, or keep it as a separate bottle?`
            : "Note this on it, or keep it as a separate record? Its stock stays as it is."}
        </p>
        <div className="actions">
          <button className="btn primary" disabled={busy} onClick={onAdd} autoFocus>
            {busy ? "Saving…" : more > 0 ? `Add ${more} to it` : "Use that one"}
          </button>
          <button className="btn" disabled={busy} onClick={onSeparate}>Keep separate</button>
          <button className="link" disabled={busy} onClick={onCancel}>Cancel</button>
        </div>
      </div>
    </div>
  );
}

const MAX_PHOTOS = 4;

/** The scans in hand: being read, ready to check, or failed. */
function ScanQueue({ scans, refresh }: Pick<Shared, "scans" | "refresh">) {
  const [error, setError] = useState("");
  if (!scans.length) return null;
  const act = (fn: () => Promise<unknown>) => fn().then(refresh, (e) => setError((e as Error).message));
  const reading = scans.filter((s) => s.status === "reading").length;
  return (
    <section className="queue" aria-label="Scanned bottles">
      <h2>{reading ? `Reading ${reading} ${reading === 1 ? "label" : "labels"}…` : "Scanned and waiting for you"}</h2>
      <ul>
        {scans.map((s) => {
          const d = s.result?.draft;
          const name = [d?.producer, d?.name, d?.vintage].filter(Boolean).join(" ");
          return (
            <li key={s.id} className={s.status}>
              <img src={`/photos/${s.photo}`} alt="" />
              <div>
                {s.status === "reading" && <p className="busy-text">Reading the label…</p>}
                {s.status === "ready" && (
                  <>
                    <p className="name">{name || "Label read"}</p>
                    <a className="btn primary" href={`#/add/scan/${s.id}`}>Check and save</a>
                  </>
                )}
                {s.status === "failed" && (
                  <>
                    <p className="small">{s.error || "Could not read this label."}</p>
                    <div className="row">
                      <button className="btn" onClick={() => act(() => api.retryScan(s.id))}>Try again</button>
                      <a className="btn" href={`#/add/scan/${s.id}`}>Enter by hand</a>
                    </div>
                  </>
                )}
              </div>
              <button
                className="link discard"
                aria-label={`Discard ${name || "this scan"}`}
                onClick={() => confirm("Discard this scan and its photos?") && act(() => api.removeScan(s.id))}
              >
                Discard
              </button>
            </li>
          );
        })}
      </ul>
      <ErrorNote>{error}</ErrorNote>
    </section>
  );
}

export function Add({ state, bottles, locations, scans, wishlist, query, refresh, scanId }: Shared & { scanId?: number }) {
  // "It's arrived" on the wishlist opens this form filled in from the entry, which goes once the bottle is saved.
  const wish = wishlist.find((w) => w.id === Number(query.get("wish")));
  const [step, setStep] = useState<"start" | "barcode" | "photos" | "sending" | "form">(wish ? "form" : "start");
  const [photos, setPhotos] = useState<string[]>([]);
  const [saved, setSaved] = useState<{ photo?: string; more_photos?: string[] }>({});
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);
  const barcodeCamera = useRef<HTMLInputElement>(null);
  // A barcode being dealt with: the number once known, what is happening now, and what went wrong.
  const [barcode, setBarcode] = useState({ code: "", busy: "", problem: "" });
  const [found, setFound] = useState<Extract<BarcodeLookup, { status: "found" }> | null>(null);
  // Set when the details are going to be typed in after a barcode found nothing, so the number is not lost.
  const [keptCode, setKeptCode] = useState("");

  const lookUpBarcode = async (code: string) => {
    setBarcode({ code, busy: "Looking it up…", problem: "" });
    try {
      const r = await api.barcode(code);
      if (r.status === "found") {
        setFound(r);
        setStep("form");
        return;
      }
      const problem = r.status === "not_found" ? `Open Food Facts doesn't know barcode ${r.code}.` : r.reason;
      setBarcode({ code: r.code, busy: "", problem: `${problem} You can scan the label or enter it by hand instead.` });
    } catch (e) {
      setBarcode({ code, busy: "", problem: (e as Error).message });
    }
  };

  const onBarcodePhoto = async (file?: File) => {
    if (!file) return;
    setStep("barcode");
    setBarcode((b) => ({ ...b, busy: "Reading the barcode…", problem: "" }));
    const code = await readBarcode(file).catch(() => null);
    if (code) return lookUpBarcode(code);
    setBarcode((b) => ({ ...b, busy: "", problem: "No barcode could be read from that photo. Try again with the bars sharp, well lit and filling most of the picture, or type the number printed under them." }));
  };

  // Backing out of the camera lands on the barcode screen, where the number can be typed instead.
  // React does not pass on a file input's "cancel", so it is listened for directly.
  useEffect(() => {
    const input = barcodeCamera.current;
    if (step !== "start" || !input) return;
    const onCancel = () => setStep("barcode");
    input.addEventListener("cancel", onCancel);
    return () => input.removeEventListener("cancel", onCancel);
  }, [step, scanId]);

  const onPhoto = async (file?: File) => {
    if (!file) return;
    setError("");
    try {
      const image = await photoToJpeg(file);
      setPhotos((all) => [...all, image].slice(0, MAX_PHOTOS));
      setStep("photos");
    } catch {
      setError("That file couldn't be opened as a photo.");
    }
  };

  // With label reading on, the photos go off to be read and the next bottle can be scanned straight away.
  const send = async () => {
    setError("");
    setStep("sending");
    try {
      if (state.aiEnabled) {
        await api.startScan(photos);
        await refresh();
        setPhotos([]);
        setSent(true);
        setStep("start");
      } else {
        const files = await Promise.all(photos.map((p) => api.uploadPhoto(p)));
        setSaved({ photo: files[0].photo, more_photos: files.slice(1).map((x) => x.photo) });
        setStep("form");
      }
    } catch (e) {
      setError((e as Error).message);
      setStep("photos");
    }
  };

  // Add a new entry to a bottle that is already recorded: more stock, and any details it was missing.
  const topUp = async (twin: Bottle, entry: BottleInput) => {
    // Someone may have poured one since this page loaded, so count from what the server has now.
    const { bottle } = await api.bottle(twin.id);
    const change = addTo(bottle, entry);
    if (Object.keys(change).length) await api.updateBottle(bottle.id, change);
  };

  const pickers = (
    <>
      <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={library} type="file" accept="image/*" hidden onChange={(e) => { onPhoto(e.target.files?.[0]); e.target.value = ""; }} />
      <input ref={barcodeCamera} type="file" accept="image/*" capture="environment" hidden aria-label="Photo of a barcode" onChange={(e) => { onBarcodePhoto(e.target.files?.[0]); e.target.value = ""; }} />
    </>
  );

  // Checking one scan that has been read (or filling in one that could not be).
  if (scanId != null) {
    const scan = scans.find((s) => s.id === scanId);
    if (!scan) return <p className="muted pad">That scan has already been saved or discarded. <a className="link" href="#/add">Back to adding</a></p>;
    const all = [scan.photo, ...scan.more_photos];
    const r = scan.result;
    return (
      <>
        <header className="masthead"><h1>{r ? "Check the details" : "Add a bottle"}</h1></header>
        <div className="scan-previews">{all.map((p, i) => <img key={p} className="scan-preview" src={`/photos/${p}`} alt={`Label photo ${i + 1}`} />)}</div>
        {r && (r.confidence !== "high" || r.unsure) && <p className="note">{r.unsure || "Some of this was hard to read."} Have a look before saving.</p>}
        {scan.status === "failed" && <ErrorNote>{`${scan.error} You can fill in the details by hand.`}</ErrorNote>}
        {scan.status === "reading" ? (
          <p className="note busy">Still reading this label. The details will appear here in a moment. <a className="link" href="#/add">Back to scanning</a></p>
        ) : (
        <BottleForm
          initial={{ ...r?.draft, photo: scan.photo, more_photos: scan.more_photos }}
          sources={r?.sources}
          locations={locations}
          defaultCurrency={state.settings.currency}
          submitLabel="Save and look it up"
          onCancel={() => go("/add")}
          existing={bottles}
          onAddTo={async (twin, entry) => {
            // The photos are kept if the bottle had none; otherwise they go with the scan.
            await topUp(twin, entry);
            await api.removeScan(scan.id);
            await refresh();
            // More waiting? Back to the list, as after an ordinary save.
            go(scans.some((s) => s.id !== scan.id) ? "/add" : `/b/${twin.id}`);
          }}
          onSubmit={async (b) => {
            const created = await api.createBottle(b);
            await api.removeScan(scan.id);
            await refresh();
            // More waiting? Back to the list. Otherwise show the bottle just saved.
            go(scans.some((s) => s.id !== scan.id) ? "/add" : `/b/${created.id}`);
          }}
          onWish={async (b) => {
            // The wish keeps the front label; the scan and its other photos go.
            await api.addWish(bottleToWish(b));
            await api.removeScan(scan.id);
            await refresh();
            go("/wishlist");
          }}
        />
        )}
      </>
    );
  }

  if (step === "start") {
    return (
      <>
        <header className="masthead"><h1>Add a bottle</h1></header>
        <div className="add-start">
          {sent && <p className="note">Sent. It is being read in the background, so you can scan the next one now.</p>}
          <button className="btn primary big" onClick={() => camera.current?.click()}>
            {state.aiEnabled ? (scans.length || sent ? "Scan another label" : "Scan a label") : "Take a photo"}
          </button>
          <button className="btn big" onClick={() => barcodeCamera.current?.click()}>Scan a barcode</button>
          <div className="pair">
            <button className="btn big" onClick={() => library.current?.click()}>Choose a photo</button>
            <button className="btn big" onClick={() => setStep("form")}>Enter by hand</button>
          </div>
          {pickers}
          <p className="muted">
            {state.aiEnabled
              ? "Start with the front label, square and in focus. You can add the back label too. Labels are read in the background, so you can scan a whole case one after another and check them afterwards."
              : "Label reading is off because no Anthropic API key has been added in Settings. Photos are still saved with the bottle."}
            {" "}A barcode is quickest for beer and supermarket wine.
          </p>
          <ErrorNote>{error}</ErrorNote>
        </div>
        <ScanQueue scans={scans} refresh={refresh} />
      </>
    );
  }

  if (step === "barcode") {
    const busy = !!barcode.busy;
    return (
      <>
        <header className="masthead"><h1>Scan a barcode</h1></header>
        <div className="add-start">
          {busy && <p className="note busy">{barcode.busy}</p>}
          <ErrorNote>{barcode.problem}</ErrorNote>
          <button className="btn primary big" disabled={busy} onClick={() => barcodeCamera.current?.click()}>
            {barcode.problem ? "Photograph it again" : "Photograph the barcode"}
          </button>
          <form className="barcode-entry" onSubmit={(e) => { e.preventDefault(); lookUpBarcode(barcode.code.replace(/[\s-]/g, "")); }}>
            <label htmlFor="barcode-number">Or type the number under the bars</label>
            <input
              id="barcode-number"
              inputMode="numeric"
              autoComplete="off"
              required
              pattern="[\d\s\-]{8,20}"
              title="8 to 14 digits"
              placeholder="e.g. 5000213101872"
              value={barcode.code}
              disabled={busy}
              onChange={(e) => setBarcode({ code: e.target.value, busy: "", problem: barcode.problem })}
            />
            <button className="btn" disabled={busy}>Look it up</button>
          </form>
          {barcode.problem && (
            <div className="pair">
              <button className="btn big" disabled={busy} onClick={() => camera.current?.click()}>{state.aiEnabled ? "Scan the label" : "Take a photo"}</button>
              <button className="btn big" disabled={busy} onClick={() => { setKeptCode(barcode.code.replace(/[\s-]/g, "")); setStep("form"); }}>Enter by hand</button>
            </div>
          )}
          {pickers}
          <p className="muted">
            Fill the picture with the barcode. It is looked up in Open Food Facts, a free public database: only the number is sent, and no Claude API credit is used.
          </p>
          <button className="link" disabled={busy} onClick={() => { setBarcode({ code: "", busy: "", problem: "" }); setStep("start"); }}>Back</button>
        </div>
      </>
    );
  }

  if (step === "photos" || step === "sending") {
    const full = photos.length >= MAX_PHOTOS;
    const busy = step === "sending";
    return (
      <>
        <header className="masthead"><h1>{photos.length === 1 ? "Add the back label?" : `${photos.length} photos`}</h1></header>
        <div className="add-start">
          <ul className="shots">
            {photos.map((p, i) => (
              <li key={i}>
                <img src={p} alt={`Photo ${i + 1}`} />
                <button className="link" disabled={busy} onClick={() => { const rest = photos.filter((_, j) => j !== i); setPhotos(rest); if (!rest.length) setStep("start"); }}>Remove</button>
              </li>
            ))}
          </ul>
          <button className="btn primary big" disabled={busy} onClick={send}>
            {busy ? "Sending…" : state.aiEnabled ? (photos.length === 1 ? "Read this label" : "Read these labels") : "Continue"}
          </button>
          {!full && <button className="btn big" disabled={busy} onClick={() => camera.current?.click()}>Photograph another side</button>}
          {!full && <button className="btn big" disabled={busy} onClick={() => library.current?.click()}>Choose another photo</button>}
          {pickers}
          <p className="muted">
            {full
              ? `That's the most photos one bottle can have here.`
              : "The back label often has the grapes, alcohol and size. The first photo is the one shown in the cellar."}
          </p>
          <ErrorNote>{error}</ErrorNote>
        </div>
      </>
    );
  }

  return (
    <>
      <header className="masthead"><h1>{wish ? "It's arrived" : "Add a bottle"}</h1></header>
      {wish && <p className="note">Filled in from the wishlist. Check the details and say where it's going; saving takes it off the wishlist.</p>}
      {photos.length > 0 && (
        <div className="scan-previews">{photos.map((p, i) => <img key={i} className="scan-preview" src={p} alt={`Label photo ${i + 1}`} />)}</div>
      )}
      {photos.length === 0 && (found?.draft.photo || wish?.photo) && (
        <div className="scan-previews"><img className="scan-preview" src={`/photos/${found?.draft.photo || wish?.photo}`} alt="Its picture" /></div>
      )}
      {found && <p className="note">Found by its barcode ({found.code}) in Open Food Facts, which anyone can edit. Have a look before saving.</p>}
      <BottleForm
        initial={{
          ...(wish && wishToBottle(wish)),
          ...found?.draft,
          // Keep the number even though the lookup found nothing, so a second scan of it is recognised.
          ...(keptCode && /^\d{8,14}$/.test(keptCode) ? { barcode: keptCode } : {}),
          // A photo taken now wins; otherwise the product's own picture, or the one the wish carried.
          photo: saved.photo ?? found?.draft.photo ?? wish?.photo ?? "",
          more_photos: saved.more_photos ?? [],
        }}
        sources={found?.sources}
        locations={locations}
        defaultCurrency={state.settings.currency}
        submitLabel={state.aiEnabled ? "Save and look it up" : "Save"}
        onCancel={() => go(wish ? "/wishlist" : "/")}
        existing={bottles}
        onAddTo={async (twin, entry) => {
          await topUp(twin, entry);
          // It arrived as more of something already here: that still takes it off the wishlist.
          if (wish) await api.removeWish(wish.id);
          await refresh();
          go(`/b/${twin.id}`);
        }}
        onSubmit={async (b) => {
          const created = await api.createBottle(b, wish?.id);
          await refresh();
          go(`/b/${created.id}`);
        }}
      />
    </>
  );
}

export function Edit({ id, state, bottles, locations, refresh }: Shared & { id: number }) {
  const b: Bottle | undefined = bottles.find((x) => x.id === id);
  if (!b) return <p className="muted pad">That bottle isn't in the cellar.</p>;
  return (
    <>
      <header className="masthead"><h1>Edit bottle</h1></header>
      <BottleForm
        initial={b}
        locations={locations}
        defaultCurrency={state.settings.currency}
        submitLabel="Save"
        onCancel={() => go(`/b/${id}`)}
        onSubmit={async (input) => {
          await api.updateBottle(id, input);
          await refresh();
          go(`/b/${id}`);
        }}
      />
    </>
  );
}
