import { useEffect, useState } from "react";
import { isSlotted, suggest } from "../../shared/placement";
import type { Bottle, Event, Location, Placement, User } from "../../shared/types";
import { api } from "./api";
import type { Shared } from "./App";
import { OpenNow } from "./Open";
import { EventList } from "./People";
import { Avatar, average, ErrorNote, go, host, money, safeUrl, Score, Section, Stars, Thumb, title, windowFlag } from "./ui";

export function Detail({ id, state, bottles, locations, placements, open, users, me, setMe, refresh }: Shared & { id: number }) {
  const b = bottles.find((x) => x.id === id);
  const [events, setEvents] = useState<Event[]>([]);
  const [pouring, setPouring] = useState(false);
  const [error, setError] = useState("");
  const openHere = open.filter((p) => p.bottle_id === id);

  // Reload the history whenever the bottle changes underneath us.
  const stamp = b ? `${b.updated_at}|${b.quantity}|${b.ratings.map((r) => r.updated_at).join()}|${placements.length}|${openHere.length}` : "";
  useEffect(() => {
    api.bottle(id).then((r) => setEvents(r.events)).catch(() => {});
  }, [id, stamp]);

  if (!b) return <p className="muted pad">That bottle isn't in the cellar. <a href="#/">Back to the cellar</a></p>;

  const act = async (fn: () => Promise<unknown>) => {
    try {
      setError("");
      await fn();
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const r = b.research;
  const flag = windowFlag(b);
  const loc = locations.find((l) => l.id === b.location_id);
  const mine = placements.filter((p) => p.bottle_id === b.id);
  const unslotted = b.quantity - mine.length;
  const anySlotted = locations.some(isSlotted);
  const tip = unslotted > 0 && anySlotted ? suggest(b, locations, placements, bottles) : null;
  const myRating = b.ratings.find((x) => x.user_id === me.id);
  const reorder = safeUrl(b.reorder_url) ?? safeUrl(r?.where_to_buy[0]?.url ?? "");
  const facts = [
    b.vintage,
    b.age_years != null && `${b.age_years} years old`,
    b.style,
    b.cask,
    b.varietals.join(", "),
    [b.region, b.country].filter(Boolean).join(", "),
    b.abv != null && `${b.abv}%`,
    b.volume_ml != null && `${b.volume_ml} ml`,
  ].filter(Boolean);

  return (
    <article className="detail">
      <a className="back" href="#/">‹ Cellar</a>
      {b.special && b.quantity > 0 && (
        <p className="special-banner">
          <span aria-hidden="true">✦</span> Special bottle{b.special_note && <em>{b.special_note}</em>}
        </p>
      )}
      <header className="hero">
        <Thumb b={b} className="large" />
        <div>
          <p className="eyebrow">{b.category}{b.producer && ` · ${b.producer}`}</p>
          <h1>{title(b)}</h1>
          <ul className="facts">{facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
          <p className="meta">
            <Score value={r?.consensus_score100} />
            {average(b) != null && <Stars value={average(b)} />}
            {flag && <span className={`pill ${flag.tone}`}>{flag.label}</span>}
            <span className="qty">{b.quantity > 0 ? `${b.quantity} in stock` : openHere.length ? "The last one is open" : "Finished"}</span>
          </p>
          <div className="actions">
            {b.quantity > 0 && <button className="btn primary" onClick={() => setPouring(true)}>Open one</button>}
            {reorder && <a className="btn" href={reorder} target="_blank" rel="noreferrer">Re-order</a>}
            <button className="btn" onClick={() => go(`/b/${b.id}/edit`)}>Edit</button>
          </div>
        </div>
      </header>
      {b.more_photos.length > 0 && (
        <div className="more-photos">
          {[b.photo, ...b.more_photos].filter(Boolean).map((p) => (
            <a key={p} href={`/photos/${p}`} target="_blank" rel="noreferrer"><img src={`/photos/${p}`} alt="Label photo" loading="lazy" /></a>
          ))}
        </div>
      )}

      <ErrorNote>{error}</ErrorNote>

      <OpenNow pours={openHere} bottles={bottles} users={users} me={me} refresh={refresh} named={false} />

      {pouring && (
        <PourSheet
          bottle={b}
          slots={mine}
          locations={locations}
          users={users}
          me={me}
          setMe={setMe}
          onCancel={() => setPouring(false)}
          onDone={(rating, note, placementId, finished) =>
            act(async () => {
              await api.pour(b.id, rating, note, placementId, b.special, finished);
              setPouring(false);
            })
          }
        />
      )}

      <Section title="Where it is">
        {mine.length > 0 && (
          <ul className="tags">
            {mine.map((p) => (
              <li key={p.id}>
                <a href={`#/where?focus=${p.id}`}>{locations.find((l) => l.id === p.location_id)?.name} · shelf {p.shelf}, slot {p.slot}</a>
              </li>
            ))}
          </ul>
        )}
        {tip && (
          <div className="tip">
            <p>
              <strong>Suggested spot:</strong> {locations.find((l) => l.id === tip.location_id)?.name}, shelf {tip.shelf}, slot {tip.slot}.{" "}
              <span className="muted">{tip.reason[0].toUpperCase() + tip.reason.slice(1)}.</span>
            </p>
            <div className="actions">
              <button className="btn primary" onClick={() => act(() => api.place({ bottle_id: b.id, location_id: tip.location_id, shelf: tip.shelf, slot: tip.slot }))}>
                Put it there
              </button>
              <a className="btn" href={`#/where?place=${b.id}`}>Choose on the map</a>
            </div>
          </div>
        )}
        {unslotted > 0 && anySlotted && !tip && b.quantity > 0 && (
          <p className="muted small">No free slot fits this bottle. <a href={`#/where?place=${b.id}`}>Open the map</a></p>
        )}
        {mine.length > 0 && unslotted > 0 && <p className="muted small">{unslotted} more not in a slot yet.</p>}
        {(mine.length === 0 || (loc && !isSlotted(loc))) && (
          <div className="row">
            <select
              aria-label="Location"
              value={b.location_id ?? ""}
              onChange={(e) => act(() => api.updateBottle(b.id, { location_id: e.target.value ? Number(e.target.value) : null, shelf: null }))}
            >
              <option value="">Not placed</option>
              {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </select>
            {loc && !isSlotted(loc) && loc.shelves > 1 && (
              <select aria-label="Shelf" value={b.shelf ?? ""} onChange={(e) => act(() => api.updateBottle(b.id, { shelf: e.target.value ? Number(e.target.value) : null }))}>
                <option value="">Any shelf</option>
                {Array.from({ length: loc.shelves }, (_, i) => <option key={i} value={i + 1}>Shelf {i + 1}{i === 0 ? " (top)" : ""}</option>)}
              </select>
            )}
          </div>
        )}
        {locations.length === 0 && <p className="muted small"><a href="#/where">Add your fridge or rack</a> to track where bottles live.</p>}
      </Section>

      <Section title={users.length > 1 ? "Our ratings" : "My rating"}>
        <ul className="our-ratings">
          {users.map((u) => {
            const r = b.ratings.find((x) => x.user_id === u.id);
            return (
              <li key={u.id}>
                <Avatar user={u} />
                <span className="who-name">{u.name}</span>
                {u.id === me.id ? (
                  <Stars value={r?.rating ?? null} onChange={(v) => act(() => api.rate(b.id, v))} />
                ) : r ? (
                  <Stars value={r.rating} />
                ) : (
                  <span className="muted small">Not rated</span>
                )}
                {r?.note && <p className="muted small">{r.note}</p>}
              </li>
            );
          })}
        </ul>
        {myRating && (
          <RatingNote key={`${me.id}-${myRating.note}`} initial={myRating.note} onSave={(note) => act(() => api.rate(b.id, myRating.rating, note))} />
        )}
      </Section>

      {b.research_status === "pending" && (
        <p className="note busy">Researching ratings, pairings and prices. This takes about a minute and carries on if you leave this page.</p>
      )}
      {b.research_status === "error" && (
        <p className="note error">
          Research failed: {b.research_error} <button className="link" onClick={() => act(() => api.research(b.id))}>Try again</button>
        </p>
      )}
      {b.research_status === "none" && (
        <p className="note">
          {state.aiEnabled ? (
            <>Not researched yet. <button className="link" onClick={() => act(() => api.research(b.id))}>Look it up</button></>
          ) : (
            <>Add an Anthropic API key on the server to look up ratings, pairings and prices. <a href="#/settings">More</a></>
          )}
        </p>
      )}

      {r && (
        <>
          <Section title="The verdict">
            <p className="lede">{r.summary}</p>
            {r.consensus_note && <p className="muted">{r.consensus_note}</p>}
          </Section>

          <Section title="Ratings">
            {r.ratings.length === 0 ? (
              <p className="muted">No published ratings found for this one.</p>
            ) : (
              <ul className="ratings">
                {r.ratings.map((x, i) => (
                  <li key={i}>
                    <strong>{x.score}</strong>
                    <div>
                      {safeUrl(x.url) ? <a href={safeUrl(x.url)} target="_blank" rel="noreferrer">{x.source}</a> : x.source}
                      {x.note && <p className="muted small">{x.note}</p>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Section>

          {r.tasting_notes && <Section title="Tastes like"><p>{r.tasting_notes}</p></Section>}

          {(r.pairings.length > 0 || r.pairing_summary) && (
            <Section title="Goes well with">
              <ul className="tags">{r.pairings.map((p) => <li key={p}>{p}</li>)}</ul>
              {r.pairing_summary && <p className="muted">{r.pairing_summary}</p>}
            </Section>
          )}

          <Section title="Serving and when to drink">
            {r.serving && <p>{r.serving}</p>}
            <p>
              {(r.drink_from != null || r.drink_until != null) && <strong>{r.drink_from ?? "Now"}–{r.drink_until ?? "?"}. </strong>}
              {r.drink_window_note}
            </p>
          </Section>

          {(r.producer_story || r.region_notes) && (
            <Section title="Where it's from">
              {r.producer_story && <p>{r.producer_story}</p>}
              {r.region_notes && <p>{r.region_notes}</p>}
            </Section>
          )}
        </>
      )}

      <Section title="Price and re-ordering">
        <dl className="kv">
          {b.price_paid != null && <><dt>You paid</dt><dd>{money(b.price_paid, b.currency || state.settings.currency)}{b.purchased_from && ` at ${b.purchased_from}`}{b.purchased_at && `, ${b.purchased_at}`}</dd></>}
          {b.price_paid == null && b.purchased_from && <><dt>Bought from</dt><dd>{b.purchased_from}{b.purchased_at && `, ${b.purchased_at}`}</dd></>}
          {r?.typical_price != null && <><dt>Typical price</dt><dd>{money(r.typical_price, r.price_currency)}</dd></>}
          {b.barcode && <><dt>Barcode</dt><dd>{b.barcode}</dd></>}
          {safeUrl(b.reorder_url) && <><dt>Your link</dt><dd><a href={safeUrl(b.reorder_url)} target="_blank" rel="noreferrer">{host(b.reorder_url)}</a></dd></>}
        </dl>
        {r?.price_note && <p className="muted">{r.price_note}</p>}
        {r && r.where_to_buy.length > 0 && (
          <ul className="shops">
            {r.where_to_buy.map((w, i) => (
              <li key={i}>
                {safeUrl(w.url) ? <a href={safeUrl(w.url)} target="_blank" rel="noreferrer">{w.retailer}</a> : w.retailer}
                <span>{w.price}</span>
              </li>
            ))}
          </ul>
        )}
        {!r && b.price_paid == null && !b.reorder_url && !b.purchased_from && <p className="muted">Nothing recorded yet.</p>}
      </Section>

      {b.notes && <Section title="My notes"><p className="pre">{b.notes}</p></Section>}

      <Section title="History"><EventList events={events} users={users} /></Section>

      {r && r.sources.length > 0 && (
        <details className="sources">
          <summary>Sources{b.researched_at && ` · researched ${b.researched_at.slice(0, 10)}`}</summary>
          <ul>
            {r.sources.map((s, i) => (
              <li key={i}>{safeUrl(s.url) ? <a href={safeUrl(s.url)} target="_blank" rel="noreferrer">{s.title || host(s.url)}</a> : s.title}</li>
            ))}
          </ul>
        </details>
      )}

      <footer className="detail-foot">
        {r && state.aiEnabled && b.research_status !== "pending" && (
          <button className="link" onClick={() => act(() => api.research(b.id))}>Research again</button>
        )}
        <button
          className="link danger"
          onClick={() => {
            if (confirm(`Remove ${title(b)} and its history from Pourfolio?`)) act(() => api.deleteBottle(b.id)).then(() => go("/"));
          }}
        >
          Delete bottle
        </button>
      </footer>
    </article>
  );
}

function RatingNote({ initial, onSave }: { initial: string; onSave: (note: string) => void }) {
  const [note, setNote] = useState(initial);
  return (
    <form className="row" onSubmit={(e) => { e.preventDefault(); onSave(note); }}>
      <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Your note on it" aria-label="Your note" />
      {note !== initial && <button className="btn">Save</button>}
    </form>
  );
}

function PourSheet({
  bottle, slots, locations, users, me, setMe, onCancel, onDone,
}: {
  bottle: Bottle;
  slots: Placement[];
  locations: Location[];
  users: User[];
  me: User;
  setMe: (id: number) => void;
  onCancel: () => void;
  onDone: (rating: number | null, note: string, placementId: number | undefined, finished: boolean) => void;
}) {
  const mine = bottle.ratings.find((r) => r.user_id === me.id);
  const [rating, setRating] = useState<number | null>(mine?.rating ?? null);
  const [note, setNote] = useState("");
  const [slot, setSlot] = useState<number | undefined>(slots[0]?.id);
  // A can of beer or cider is rarely left open for tomorrow; a bottle of wine often is.
  const [finished, setFinished] = useState(bottle.category === "beer" || bottle.category === "cider");
  useEffect(() => setRating(mine?.rating ?? null), [me.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // A special bottle asks first.
  const [sure, setSure] = useState(!bottle.special);
  if (!sure) {
    return (
      <div className="sheet special" role="alertdialog" aria-label="Open a special bottle?">
        <h2><span aria-hidden="true">✦</span> Are you sure?</h2>
        <p>
          This one is marked as special{bottle.special_note ? <>: <em>{bottle.special_note}</em>.</> : "."}
          {bottle.quantity === 1 ? " It is the only one." : ` There are ${bottle.quantity}.`}
        </p>
        <div className="actions">
          <button className="btn" onClick={onCancel} autoFocus>Keep it for now</button>
          <button className="btn primary" onClick={() => setSure(true)}>Yes, open it</button>
        </div>
      </div>
    );
  }
  return (
    <div className="sheet" role="dialog" aria-label="Open one">
      <h2>Opening one{bottle.quantity > 1 ? `, ${bottle.quantity - 1} left after this` : ", the last of it"}</h2>
      {users.length > 1 && (
        <div className="field">
          Who's opening it?
          <div className="chips wrap">
            {users.map((u) => (
              <button key={u.id} type="button" className={u.id === me.id ? "on" : ""} onClick={() => setMe(u.id)}>{u.name}</button>
            ))}
          </div>
        </div>
      )}
      {slots.length > 1 && (
        <div className="field">
          Which one?
          <div className="chips wrap">
            {slots.map((p) => (
              <button key={p.id} type="button" className={p.id === slot ? "on" : ""} onClick={() => setSlot(p.id)}>
                {locations.find((l) => l.id === p.location_id)?.name} {p.shelf}-{p.slot}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="field">{me.name}, how is it? <Stars value={rating} onChange={setRating} /></div>
      <p className="muted small">Not tasted it yet? Leave the stars empty: it waits at the top of the Cellar page, where you can rate it while it is open or when it is finished.</p>
      <label>
        A note for next time
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
      </label>
      <label className="check">
        <input type="checkbox" checked={finished} onChange={(e) => setFinished(e.target.checked)} />
        Finished already, nothing left for later
      </label>
      <div className="actions">
        <button className="btn primary" onClick={() => onDone(rating, note, slot, finished)}>Cheers</button>
        <button className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
