import { useState } from "react";
import { fits, isSlotted, misplaced, neckOut, occupancy, slotsOn, suggest, targetTemp, zoneFor } from "../../shared/placement";
import type { Bottle, Location, Placement, Zone } from "../../shared/types";
import { api } from "./api";
import type { Shared } from "./App";
import { ErrorNote, go, tint, title } from "./ui";

const KINDS: Location["kind"][] = ["fridge", "rack", "cellar", "shelf", "other"];

/** Cold zones read blue, cellar-temperature zones amber. */
const zoneColour = (z: Zone | null) => (z ? `hsl(${Math.round(215 - Math.min(Math.max((z.temp_c - 4) / 14, 0), 1) * 180)} 60% 55%)` : "transparent");

const initials = (b: Bottle) =>
  (b.producer || b.name)
    .split(/\s+/)
    .filter((w) => /^[\p{L}\d]/u.test(w) && !/^(the|de|du|la|le|les|domaine|ch[aâ]teau|bodegas?|weingut|tenuta)$/i.test(w))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("") || "?";

function Chip({ b, n, onClick, on }: { b: Bottle; n?: number; onClick?: () => void; on?: boolean }) {
  const inner = (
    <>
      <i />
      <span>{title(b)}{b.vintage ? ` ${b.vintage}` : ""}</span>
      {n != null && n > 1 && <b>×{n}</b>}
    </>
  );
  const style = { ["--tint" as string]: tint(b) };
  return onClick ? (
    <button className={`slot ${on ? "on" : ""}`} style={style} onClick={onClick}>{inner}</button>
  ) : (
    <a className="slot" style={style} href={`#/b/${b.id}`}>{inner}</a>
  );
}

// ---------- Location form ----------

function LocationForm({ initial, onSave, onCancel }: { initial: Partial<Location>; onSave: (l: Partial<Location>) => Promise<void>; onCancel: () => void }) {
  const [l, setL] = useState<Partial<Location>>({ kind: "fridge", shelves: 6, slots: 6, name: "", alternating: true, zones: [], shelf_slots: {}, ...initial });
  const [overrides, setOverrides] = useState(Object.entries(initial.shelf_slots ?? {}).map(([k, v]) => `${k}:${v}`).join(", "));
  const [error, setError] = useState("");
  const zones = l.zones ?? [];
  const setZone = (i: number, patch: Partial<Zone>) => setL({ ...l, zones: zones.map((z, j) => (j === i ? { ...z, ...patch } : z)) });
  return (
    <form
      className="form inline"
      onSubmit={async (e) => {
        e.preventDefault();
        const shelf_slots: Record<string, number> = {};
        for (const part of overrides.split(",")) {
          const [k, v] = part.split(":").map((x) => Number(x.trim()));
          if (Number.isInteger(k) && Number.isInteger(v)) shelf_slots[String(k)] = v;
        }
        try {
          await onSave({ ...l, shelf_slots });
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <label>Name<input required autoFocus value={l.name} onChange={(e) => setL({ ...l, name: e.target.value })} placeholder="e.g. Wine fridge" /></label>
      <div className="cols three">
        <label>
          Kind
          <select value={l.kind} onChange={(e) => setL({ ...l, kind: e.target.value as Location["kind"] })}>
            {KINDS.map((k) => <option key={k}>{k}</option>)}
          </select>
        </label>
        <label>Shelves<input type="number" inputMode="numeric" min={1} max={40} value={l.shelves} onChange={(e) => setL({ ...l, shelves: Number(e.target.value) })} /></label>
        <label>Slots per shelf<input type="number" inputMode="numeric" min={0} max={30} value={l.slots} onChange={(e) => setL({ ...l, slots: Number(e.target.value) })} /></label>
      </div>
      <p className="muted small">Set slots to 0 for somewhere you only track by shelf, like a cupboard.</p>
      <label>
        Shelves with a different number of slots
        <input value={overrides} onChange={(e) => setOverrides(e.target.value)} placeholder="shelf:slots, e.g. 6:4 for a short bottom shelf" />
      </label>
      <label className="check">
        <input type="checkbox" checked={l.alternating !== false} onChange={(e) => setL({ ...l, alternating: e.target.checked })} />
        Bottles alternate neck-in, neck-out (the densest way to pack a shelf)
      </label>

      <h3>Temperature zones</h3>
      {zones.map((z, i) => (
        <div className="zone-row" key={i}>
          <label>Name<input value={z.name} onChange={(e) => setZone(i, { name: e.target.value })} placeholder="Upper" /></label>
          <label>From shelf<input type="number" min={1} max={l.shelves} value={z.from} onChange={(e) => setZone(i, { from: Number(e.target.value) })} /></label>
          <label>To shelf<input type="number" min={1} max={l.shelves} value={z.to} onChange={(e) => setZone(i, { to: Number(e.target.value) })} /></label>
          <label>°C<input type="number" step="0.5" value={z.temp_c} onChange={(e) => setZone(i, { temp_c: Number(e.target.value) })} /></label>
          <button type="button" className="link danger" onClick={() => setL({ ...l, zones: zones.filter((_, j) => j !== i) })} aria-label="Remove zone">✕</button>
        </div>
      ))}
      <button
        type="button"
        className="link"
        onClick={() => setL({ ...l, zones: [...zones, { name: zones.length ? "Lower" : "Upper", from: zones.length ? Math.min((zones.at(-1)?.to ?? 0) + 1, l.shelves ?? 1) : 1, to: l.shelves ?? 1, temp_c: zones.length ? 13 : 7 }] })}
      >
        + Add a zone
      </button>
      <ErrorNote>{error}</ErrorNote>
      <div className="actions">
        <button className="btn primary">Save</button>
        <button className="btn" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

// ---------- The fridge drawing ----------

type Selection = { bottle: Bottle; moving?: Placement } | null;

function Fridge({
  l, bottles, placements, sel, picked, tip, onSlot, onBottle,
}: {
  l: Location;
  bottles: Bottle[];
  placements: Placement[];
  sel: Selection;
  picked: Placement | null;
  tip: { location_id: number; shelf: number; slot: number } | null;
  onSlot: (shelf: number, slot: number) => void;
  onBottle: (p: Placement) => void;
}) {
  const widthOf = (id: number) => bottles.find((b) => b.id === id)?.slot_width ?? 1;
  const widest = Math.max(...Array.from({ length: l.shelves }, (_, i) => slotsOn(l, i + 1)), 1);
  return (
    <ol className="fridge" style={{ ["--cols" as string]: widest }}>
      {Array.from({ length: l.shelves }, (_, i) => {
        const shelf = i + 1;
        const n = slotsOn(l, shelf);
        const zone = zoneFor(l, shelf);
        const taken = occupancy(l, shelf, placements, widthOf);
        const cells = [];
        for (let slot = 1; slot <= n; slot++) {
          const p = taken.get(slot);
          if (p && p.slot !== slot) continue; // second half of a wide bottle
          const b = p && bottles.find((x) => x.id === p.bottle_id);
          if (p && b) {
            cells.push(
              <button
                key={slot}
                className={`disc ${neckOut(l, shelf, slot) ? "neck" : "base"} ${b.slot_width === 2 ? "wide" : ""} ${picked?.id === p.id ? "picked" : ""} ${sel?.moving?.id === p.id ? "lifting" : ""}`}
                style={{ ["--tint" as string]: tint(b), gridColumn: `span ${b.slot_width}` }}
                onClick={() => onBottle(p)}
                aria-label={`${title(b)}, shelf ${shelf} slot ${slot}`}
                title={title(b)}
              >
                <span>{initials(b)}</span>
              </button>,
            );
          } else {
            const ok = sel != null && fits(l, shelf, slot, sel.bottle.slot_width, placements, widthOf, sel.moving?.id);
            const best = ok && tip?.location_id === l.id && tip.shelf === shelf && tip.slot === slot;
            cells.push(
              <button
                key={slot}
                className={`disc empty ${ok ? "target" : ""} ${best ? "suggested" : ""}`}
                disabled={!ok}
                onClick={() => onSlot(shelf, slot)}
                aria-label={`Empty, shelf ${shelf} slot ${slot}${best ? ", suggested" : ""}`}
              />,
            );
          }
        }
        return (
          <li key={shelf} style={{ ["--zone" as string]: zoneColour(zone) }} className={zone ? "zoned" : ""}>
            <span className="shelf-no">{shelf}</span>
            <div className="slots">{n ? cells : <em>No slots</em>}</div>
            <span className="temp">{zone && (zone.from === shelf ? `${zone.temp_c}°` : "")}</span>
          </li>
        );
      })}
    </ol>
  );
}

// ---------- Page ----------

export function Where({ bottles, locations, placements, query, refresh }: Shared) {
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [error, setError] = useState("");
  const stock = bottles.filter((b) => b.quantity > 0);
  const placedCount = (id: number) => placements.filter((p) => p.bottle_id === id).length;

  const placeId = Number(query.get("place"));
  const [sel, setSel] = useState<Selection>(() => {
    const b = stock.find((x) => x.id === placeId);
    return b && placedCount(b.id) < b.quantity ? { bottle: b } : null;
  });
  const [picked, setPicked] = useState<Placement | null>(() => placements.find((p) => p.id === Number(query.get("focus"))) ?? null);

  // The suggestions sit below the layout, folded away until asked for; this device remembers which.
  const [tidyOpen, setTidyOpen] = useState(() => localStorage.getItem("pourfolio.tidy-open") === "1");

  const slotted = locations.filter(isSlotted);
  const tip = sel ? suggest(sel.bottle, locations, placements, bottles, sel.moving?.id) : null;
  // Bottles waiting for a slot: unplaced, and not living somewhere that is only tracked by shelf.
  const tray = stock
    .map((b) => ({ b, n: b.quantity - placedCount(b.id) }))
    .filter(({ b, n }) => n > 0 && !locations.some((l) => l.id === b.location_id && !isSlotted(l)));
  const tidy = misplaced(locations, placements, bottles);
  const pickedBottle = picked && bottles.find((b) => b.id === picked.bottle_id);

  const act = async (fn: () => Promise<unknown>) => {
    try {
      setError("");
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const put = (l: Location, shelf: number, slot: number) => {
    if (!sel) return;
    const s = sel;
    act(async () => {
      await api.place({ id: s.moving?.id, bottle_id: s.bottle.id, location_id: l.id, shelf, slot });
      // Keep placing while more of the same bottle are waiting.
      const left = s.moving ? 0 : s.bottle.quantity - placedCount(s.bottle.id) - 1;
      setSel(left > 0 ? { bottle: s.bottle } : null);
      if (query.has("place") && left <= 0) go("/where");
    });
  };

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
          <p className="muted">Add your wine fridge with its shelves, slots and temperature zones, and Pourfolio draws it and suggests where each bottle should go.</p>
        </div>
      )}

      <ErrorNote>{error}</ErrorNote>

      {sel && (
        <div className="bar placing">
          <p>
            <strong>{sel.moving ? "Moving" : "Placing"} {title(sel.bottle)}.</strong>{" "}
            {tip ? <>Tap a highlighted slot. The glowing one is suggested: {tip.reason}.</> : "No free slot fits it."}
            {sel.bottle.slot_width === 2 && " It needs two slots side by side."}
          </p>
          <button className="btn" onClick={() => { setSel(null); if (query.has("place")) go("/where"); }}>Done</button>
        </div>
      )}
      {!sel && picked && pickedBottle && (
        <div className="bar">
          <p>
            <strong>{title(pickedBottle)}{pickedBottle.vintage ? ` ${pickedBottle.vintage}` : ""}</strong>
            <span className="muted"> · shelf {picked.shelf}, slot {picked.slot} · ideal {targetTemp(pickedBottle)}°C</span>
          </p>
          <div className="actions">
            <a className="btn primary" href={`#/b/${pickedBottle.id}`}>Open</a>
            <button className="btn" onClick={() => { setSel({ bottle: pickedBottle, moving: picked }); setPicked(null); }}>Move</button>
            <button className="btn" onClick={() => act(async () => { await api.unplace(picked.id); setPicked(null); })}>Take out</button>
          </div>
        </div>
      )}

      {slotted.length > 0 && tray.length > 0 && (
        <section className="unit plain">
          <header><div><h2>Waiting for a slot</h2><p className="muted small">Tap one, then tap where it goes</p></div></header>
          <div className="shelf">
            {tray.map(({ b, n }) => (
              <Chip key={b.id} b={b} n={n} on={sel?.bottle.id === b.id && !sel.moving} onClick={() => { setPicked(null); setSel(sel?.bottle.id === b.id ? null : { bottle: b }); }} />
            ))}
          </div>
        </section>
      )}

      <div className="units">
        {locations.map((l) => {
          const here = stock.filter((b) => b.location_id === l.id);
          const total = isSlotted(l) ? placements.filter((p) => p.location_id === l.id).length : here.reduce((n, b) => n + b.quantity, 0);
          const loose = here.filter((b) => !b.shelf || b.shelf > l.shelves);
          return (
            <section key={l.id} className={`unit ${l.kind}`}>
              <header>
                <div>
                  <h2>{l.name}</h2>
                  <p className="muted small">
                    {l.kind} · {total} bottle{total === 1 ? "" : "s"}
                    {l.zones.length > 0 && ` · ${l.zones.map((z) => `${z.name || "zone"} ${z.temp_c}°C`).join(", ")}`}
                  </p>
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
              {isSlotted(l) ? (
                <Fridge
                  l={l}
                  bottles={bottles}
                  placements={placements}
                  sel={sel}
                  picked={picked}
                  tip={tip}
                  onSlot={(shelf, slot) => put(l, shelf, slot)}
                  onBottle={(p) => { if (!sel) setPicked(picked?.id === p.id ? null : p); }}
                />
              ) : (
                <>
                  <ol className="shelves">
                    {Array.from({ length: l.shelves }, (_, i) => {
                      const on = here.filter((b) => b.shelf === i + 1);
                      return (
                        <li key={i}>
                          <span className="shelf-no">{l.shelves > 1 ? i + 1 : ""}</span>
                          <div className="shelf">{on.length ? on.map((b) => <Chip key={b.id} b={b} n={b.quantity} />) : <em>Empty</em>}</div>
                        </li>
                      );
                    })}
                  </ol>
                  {l.shelves > 1 && loose.length > 0 && (
                    <div className="loose">
                      <p className="muted small">In here, shelf not recorded</p>
                      <div className="shelf">{loose.map((b) => <Chip key={b.id} b={b} n={b.quantity} />)}</div>
                    </div>
                  )}
                </>
              )}
              {isSlotted(l) && l.alternating && <p className="muted small legend"><i className="disc base mini" /> base towards you <i className="disc neck mini" /> neck towards you</p>}
            </section>
          );
        })}
      </div>

      {tidy.length > 0 && !sel && (
        <details
          className="unit plain tidy-box"
          open={tidyOpen}
          onToggle={(e) => {
            const open = (e.target as HTMLDetailsElement).open;
            setTidyOpen(open);
            localStorage.setItem("pourfolio.tidy-open", open ? "1" : "0");
          }}
        >
          <summary>
            <h2>Worth moving <span className="count">{tidy.length}</span></h2>
            <p className="muted small">Bottles sitting in the wrong temperature zone</p>
          </summary>
          <ul className="tidy">
            {tidy.map(({ placement, from, to }) => {
              const b = bottles.find((x) => x.id === placement.bottle_id)!;
              return (
                <li key={placement.id}>
                  <span>
                    <strong>{title(b)}</strong> is at {from.temp_c}°C on shelf {placement.shelf}; it wants about {to.target}°C.
                  </span>
                  <button className="btn" onClick={() => act(() => api.place({ id: placement.id, bottle_id: b.id, location_id: to.location_id, shelf: to.shelf, slot: to.slot }))}>
                    Move to shelf {to.shelf}, slot {to.slot}
                  </button>
                </li>
              );
            })}
          </ul>
        </details>
      )}

      {slotted.length === 0 && tray.length > 0 && locations.length > 0 && (
        <section className="unit plain">
          <header><div><h2>Not placed</h2><p className="muted small">Open a bottle to say where it lives</p></div></header>
          <div className="shelf">{tray.map(({ b, n }) => <Chip key={b.id} b={b} n={n} />)}</div>
        </section>
      )}
    </>
  );
}
