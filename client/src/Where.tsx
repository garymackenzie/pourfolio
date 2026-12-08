import { useState } from "react";
import type { Bottle, Location } from "../../shared/types";
import { api } from "./api";
import type { Shared } from "./App";
import { ErrorNote, tint, title } from "./ui";

const KINDS: Location["kind"][] = ["fridge", "rack", "cellar", "shelf", "other"];

function Slot({ b }: { b: Bottle }) {
  return (
    <a className="slot" href={`#/b/${b.id}`} style={{ ["--tint" as string]: tint(b) }}>
      <i />
      <span>{title(b)}{b.vintage ? ` ${b.vintage}` : ""}</span>
      {b.quantity > 1 && <b>×{b.quantity}</b>}
    </a>
  );
}

function LocationForm({ initial, onSave, onCancel }: { initial: Partial<Location>; onSave: (l: Partial<Location>) => Promise<void>; onCancel: () => void }) {
  const [l, setL] = useState<Partial<Location>>({ kind: "fridge", shelves: 6, name: "", ...initial });
  const [error, setError] = useState("");
  return (
    <form
      className="form inline"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          await onSave(l);
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <label>Name<input required autoFocus value={l.name} onChange={(e) => setL({ ...l, name: e.target.value })} placeholder="e.g. Wine fridge" /></label>
      <div className="cols">
        <label>
          Kind
          <select value={l.kind} onChange={(e) => setL({ ...l, kind: e.target.value as Location["kind"] })}>
            {KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        <label>Shelves<input type="number" inputMode="numeric" min={1} max={40} value={l.shelves} onChange={(e) => setL({ ...l, shelves: Number(e.target.value) })} /></label>
      </div>
      <ErrorNote>{error}</ErrorNote>
      <div className="actions">
        <button className="btn primary">Save</button>
        <button className="btn" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function Where({ bottles, locations, refresh }: Shared) {
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const stock = bottles.filter((b) => b.quantity > 0);
  const unplaced = stock.filter((b) => !locations.some((l) => l.id === b.location_id));

  return (
    <>
      <header className="masthead">
        <h1>Where everything is</h1>
        {editing === null && <button className="btn" onClick={() => setEditing("new")}>Add a location</button>}
      </header>

      {editing === "new" && (
        <LocationForm
          initial={{}}
          onCancel={() => setEditing(null)}
          onSave={async (l) => {
            await api.createLocation(l);
            await refresh();
            setEditing(null);
          }}
        />
      )}

      {locations.length === 0 && editing === null && (
        <div className="empty">
          <p className="lede">No locations yet.</p>
          <p className="muted">Add your wine fridge, a rack or the cupboard under the stairs, say how many shelves it has, and place bottles on them.</p>
        </div>
      )}

      {locations.map((l) => {
        const here = stock.filter((b) => b.location_id === l.id);
        const loose = here.filter((b) => !b.shelf || b.shelf > l.shelves);
        const total = here.reduce((n, b) => n + b.quantity, 0);
        return (
          <section key={l.id} className={`unit ${l.kind}`}>
            <header>
              <div>
                <h2>{l.name}</h2>
                <p className="muted small">{l.kind} · {total} bottle{total === 1 ? "" : "s"}</p>
              </div>
              <button className="link" onClick={() => setEditing(editing === l.id ? null : l.id)}>Edit</button>
            </header>
            {editing === l.id && (
              <>
                <LocationForm
                  initial={l}
                  onCancel={() => setEditing(null)}
                  onSave={async (v) => {
                    await api.updateLocation(l.id, v);
                    await refresh();
                    setEditing(null);
                  }}
                />
                <button
                  className="link danger"
                  onClick={async () => {
                    if (!confirm(`Remove ${l.name}? Its bottles stay in the cellar, unplaced.`)) return;
                    await api.deleteLocation(l.id);
                    await refresh();
                    setEditing(null);
                  }}
                >
                  Remove this location
                </button>
              </>
            )}
            <ol className="shelves">
              {Array.from({ length: l.shelves }, (_, i) => {
                const on = here.filter((b) => b.shelf === i + 1);
                return (
                  <li key={i}>
                    <span className="shelf-no">{l.shelves > 1 ? i + 1 : ""}</span>
                    <div className="shelf">{on.length ? on.map((b) => <Slot key={b.id} b={b} />) : <em>Empty</em>}</div>
                  </li>
                );
              })}
            </ol>
            {l.shelves > 1 && loose.length > 0 && (
              <div className="loose">
                <p className="muted small">In here, shelf not recorded</p>
                <div className="shelf">{loose.map((b) => <Slot key={b.id} b={b} />)}</div>
              </div>
            )}
          </section>
        );
      })}

      {unplaced.length > 0 && (
        <section className="unit plain">
          <header><div><h2>Not placed</h2><p className="muted small">Open a bottle to say where it lives</p></div></header>
          <div className="shelf">{unplaced.map((b) => <Slot key={b.id} b={b} />)}</div>
        </section>
      )}
    </>
  );
}
