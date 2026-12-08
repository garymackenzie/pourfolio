import { useRef, useState } from "react";
import type { Bottle, BottleInput, Category, Location, ScanResult } from "../../shared/types";
import { api, ApiError, photoToJpeg } from "./api";
import type { Shared } from "./App";
import { isSlotted, isSparkling } from "../../shared/placement";
import { ErrorNote, go } from "./ui";

type Draft = BottleInput & { varietalsText?: string };

function BottleForm({
  initial,
  locations,
  defaultCurrency,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial: Draft;
  locations: Location[];
  defaultCurrency: string;
  submitLabel: string;
  onSubmit: (b: BottleInput) => Promise<void>;
  onCancel: () => void;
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
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));
  const text = (k: keyof Draft, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>
      {label}
      <input value={(d[k] as string | number | null | undefined) ?? ""} onChange={(e) => set(k, e.target.value as never)} {...props} />
    </label>
  );
  const loc = locations.find((l) => l.id === Number(d.location_id));
  const grapes = d.category === "beer" ? "Hops / malts" : d.category === "cider" ? "Apples" : "Grapes";

  return (
    <form
      className="form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        const { varietalsText, ...rest } = d;
        if (!widthTouched) rest.slot_width = isSparkling(String(rest.style ?? "")) ? 2 : 1;
        if (tried) rest.quantity = 0;
        try {
          await onSubmit({ ...rest, varietals: (varietalsText ?? "").split(",").map((s) => s.trim()).filter(Boolean) });
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <div className="segmented" role="radiogroup" aria-label="Category">
        {(["wine", "beer", "cider", "other"] as Category[]).map((c) => (
          <button key={c} type="button" role="radio" aria-checked={d.category === c} className={d.category === c ? "on" : ""} onClick={() => set("category", c)}>
            {c}
          </button>
        ))}
      </div>

      {text("name", "Name", { required: true, placeholder: d.category === "wine" ? "e.g. Les Clos Chablis Grand Cru" : "" })}
      {text("producer", d.category === "beer" ? "Brewery" : d.category === "cider" ? "Cidery" : "Producer")}
      <div className="cols">
        {text("vintage", "Vintage", { type: "number", inputMode: "numeric", min: 1800, max: 2100, placeholder: "NV" })}
        {text("style", "Style", { placeholder: d.category === "wine" ? "Red, White, Rosé…" : d.category === "beer" ? "IPA, Stout…" : "" })}
      </div>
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
      <label className="check">
        <input
          type="checkbox"
          checked={widthTouched ? d.slot_width === 2 : isSparkling(String(d.style ?? ""))}
          onChange={(e) => { setWidthTouched(true); set("slot_width", e.target.checked ? 2 : 1); }}
        />
        Wide bottle (Champagne shape): takes two slots in a rack
      </label>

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
    </form>
  );
}

export function Add({ state, locations, refresh }: Shared) {
  const [step, setStep] = useState<"start" | "reading" | "form">("start");
  const [preview, setPreview] = useState("");
  const [scan, setScan] = useState<Partial<ScanResult>>({});
  const [error, setError] = useState("");
  const camera = useRef<HTMLInputElement>(null);
  const library = useRef<HTMLInputElement>(null);

  const onPhoto = async (file?: File) => {
    if (!file) return;
    setError("");
    let image: string;
    try {
      image = await photoToJpeg(file);
    } catch {
      setError("That file couldn't be opened as a photo.");
      return;
    }
    setPreview(image);
    setStep("reading");
    try {
      setScan(state.aiEnabled ? await api.scan(image) : await api.uploadPhoto(image));
    } catch (e) {
      // The server keeps the photo even when reading it fails.
      setScan({ photo: e instanceof ApiError ? (e.data.photo as string | undefined) : undefined });
      setError(`${(e as Error).message} You can fill in the details by hand.`);
    }
    setStep("form");
  };

  if (step === "start") {
    return (
      <>
        <header className="masthead"><h1>Add a bottle</h1></header>
        <div className="add-start">
          <button className="btn primary big" onClick={() => camera.current?.click()}>
            {state.aiEnabled ? "Scan a label" : "Take a photo"}
          </button>
          <button className="btn big" onClick={() => library.current?.click()}>Choose a photo</button>
          <button className="btn big" onClick={() => setStep("form")}>Enter by hand</button>
          <input ref={camera} type="file" accept="image/*" capture="environment" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
          <input ref={library} type="file" accept="image/*" hidden onChange={(e) => onPhoto(e.target.files?.[0])} />
          <p className="muted">
            {state.aiEnabled
              ? "Get the front label square and in focus. Pourfolio reads the name, producer, vintage and region, then looks up the rest."
              : "Label reading is off because the server has no Anthropic API key. Photos are still saved with the bottle."}
          </p>
          <ErrorNote>{error}</ErrorNote>
        </div>
      </>
    );
  }

  if (step === "reading") {
    return (
      <div className="reading">
        <img src={preview} alt="The photo being read" />
        <p className="note busy">{state.aiEnabled ? "Reading the label…" : "Saving the photo…"}</p>
      </div>
    );
  }

  return (
    <>
      <header className="masthead"><h1>{scan.draft ? "Check the details" : "Add a bottle"}</h1></header>
      {preview && <img className="scan-preview" src={preview} alt="Label photo" />}
      {scan.draft && (scan.confidence !== "high" || scan.unsure) && (
        <p className="note">{scan.unsure || "Some of this was hard to read."} Have a look before saving.</p>
      )}
      <ErrorNote>{error}</ErrorNote>
      <BottleForm
        initial={{ ...scan.draft, photo: scan.photo ?? "" }}
        locations={locations}
        defaultCurrency={state.settings.currency}
        submitLabel={state.aiEnabled ? "Save and look it up" : "Save"}
        onCancel={() => go("/")}
        onSubmit={async (b) => {
          const created = await api.createBottle(b);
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
