import { useEffect, useState } from "react";
import type { Bottle, Pour } from "../../shared/types";
import { api } from "./api";
import type { Shared } from "./App";
import { ErrorNote, go, host, money, safeUrl, Score, Section, Stars, Thumb, title, windowFlag } from "./ui";

export function Detail({ id, state, bottles, locations, refresh }: Shared & { id: number }) {
  const b = bottles.find((x) => x.id === id);
  const [pours, setPours] = useState<Pour[]>([]);
  const [pouring, setPouring] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.bottle(id).then((r) => setPours(r.pours)).catch(() => {});
  }, [id]);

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
  const reorder = safeUrl(b.reorder_url) ?? safeUrl(r?.where_to_buy[0]?.url ?? "");
  const facts = [
    b.vintage,
    b.style,
    b.varietals.join(", "),
    [b.region, b.country].filter(Boolean).join(", "),
    b.abv != null && `${b.abv}%`,
    b.volume_ml != null && `${b.volume_ml} ml`,
  ].filter(Boolean);

  return (
    <article className="detail">
      <a className="back" href="#/">‹ Cellar</a>
      <header className="hero">
        <Thumb b={b} className="large" />
        <div>
          <p className="eyebrow">{b.category}{b.producer && ` · ${b.producer}`}</p>
          <h1>{title(b)}</h1>
          <ul className="facts">{facts.map((f, i) => <li key={i}>{f}</li>)}</ul>
          <p className="meta">
            <Score value={r?.consensus_score100} />
            {b.my_rating != null && <Stars value={b.my_rating} />}
            {flag && <span className={`pill ${flag.tone}`}>{flag.label}</span>}
            <span className="qty">{b.quantity === 0 ? "Finished" : `${b.quantity} in stock`}</span>
          </p>
          <div className="actions">
            {b.quantity > 0 && <button className="btn primary" onClick={() => setPouring(true)}>Pour one</button>}
            {reorder && <a className="btn" href={reorder} target="_blank" rel="noreferrer">Re-order</a>}
            <button className="btn" onClick={() => go(`/b/${b.id}/edit`)}>Edit</button>
          </div>
        </div>
      </header>

      <ErrorNote>{error}</ErrorNote>

      {pouring && (
        <PourSheet
          bottle={b}
          onCancel={() => setPouring(false)}
          onDone={(rating, note) =>
            act(async () => {
              const res = await api.pour(b.id, rating, note);
              setPours(res.pours);
              setPouring(false);
            })
          }
        />
      )}

      <Section title="Where it is">
        <div className="row">
          <select
            aria-label="Location"
            value={b.location_id ?? ""}
            onChange={(e) => act(() => api.updateBottle(b.id, { location_id: e.target.value ? Number(e.target.value) : null, shelf: null }))}
          >
            <option value="">Not placed</option>
            {locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select>
          {loc && loc.shelves > 1 && (
            <select aria-label="Shelf" value={b.shelf ?? ""} onChange={(e) => act(() => api.updateBottle(b.id, { shelf: e.target.value ? Number(e.target.value) : null }))}>
              <option value="">Any shelf</option>
              {Array.from({ length: loc.shelves }, (_, i) => <option key={i} value={i + 1}>Shelf {i + 1}{i === 0 ? " (top)" : ""}</option>)}
            </select>
          )}
        </div>
        {locations.length === 0 && <p className="muted small"><a href="#/where">Add your fridge or rack</a> to track where bottles live.</p>}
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

      {pours.length > 0 && (
        <Section title="Pour history">
          <ul className="pours">
            {pours.map((p) => (
              <li key={p.id}>
                <span className="muted">{p.poured_at.slice(0, 10)}</span>
                {p.rating != null && <Stars value={p.rating} />}
                {p.note && <span>{p.note}</span>}
              </li>
            ))}
          </ul>
        </Section>
      )}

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

function PourSheet({ bottle, onCancel, onDone }: { bottle: Bottle; onCancel: () => void; onDone: (rating: number | null, note: string) => void }) {
  const [rating, setRating] = useState<number | null>(bottle.my_rating);
  const [note, setNote] = useState("");
  return (
    <div className="sheet" role="dialog" aria-label="Pour one">
      <h2>Pouring one{bottle.quantity > 1 ? `, ${bottle.quantity - 1} left after this` : ", the last of it"}</h2>
      <label>How was it? <Stars value={rating} onChange={setRating} /></label>
      <label>
        A note for next time
        <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional" />
      </label>
      <div className="actions">
        <button className="btn primary" onClick={() => onDone(rating, note)}>Cheers</button>
        <button className="btn" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}
