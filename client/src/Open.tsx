import { useState } from "react";
import { openFor } from "../../shared/open";
import type { Bottle, Pour, User } from "../../shared/types";
import { api } from "./api";
import type { Shared } from "./App";
import { ErrorNote, Stars, title } from "./ui";

/**
 * Bottles that are open and not yet finished, longest open first. On the Cellar page each is
 * named and links to its bottle; on a bottle's own page (`named` false) the name would only repeat.
 */
export function OpenNow({ pours, bottles, users, me, refresh, named = true }: Pick<Shared, "bottles" | "users" | "me" | "refresh"> & { pours: Pour[]; named?: boolean }) {
  const rows = pours.flatMap((p) => {
    const b = bottles.find((x) => x.id === p.bottle_id);
    return b ? [{ p, b }] : [];
  });
  if (!rows.length) return null;
  return (
    <section className="open-now" aria-label="Open now">
      {named && <h2>Open now</h2>}
      <ul>
        {rows.map(({ p, b }) => (
          <OpenBottle key={`${p.id}-${me.id}`} pour={p} bottle={b} users={users} me={me} refresh={refresh} named={named} />
        ))}
      </ul>
    </section>
  );
}

function OpenBottle({ pour, bottle, users, me, refresh, named }: { pour: Pour; bottle: Bottle; users: User[]; me: User; refresh: () => Promise<void>; named: boolean }) {
  const mine = bottle.ratings.find((r) => r.user_id === me.id)?.rating ?? null;
  const [finishing, setFinishing] = useState(false);
  const [rating, setRating] = useState<number | null>(mine);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const act = (fn: () => Promise<unknown>) => {
    setError("");
    fn().then(refresh).catch((e) => setError((e as Error).message));
  };

  const { label, long } = openFor(bottle, pour.poured_at);
  // In a household it helps to know whose bottle it is.
  const by = users.length > 1 ? users.find((u) => u.id === pour.user_id) : undefined;
  return (
    <li>
      <p className="open-what">
        {named ? <a href={`#/b/${bottle.id}`}>{title(bottle)}{bottle.vintage ? ` ${bottle.vintage}` : ""}</a> : <strong>One is open</strong>}
        <span className={long ? "open-age long" : "open-age"}>
          {label}{by && ` by ${by.name}`}{long && " · drink up"}
        </span>
      </p>
      {finishing ? (
        <form
          className="open-finish"
          onSubmit={(e) => {
            e.preventDefault();
            act(() => api.finish(pour.id, rating, note));
          }}
        >
          <div className="field">{me.name}, how was it? <Stars value={rating} onChange={setRating} /></div>
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for next time (optional)" aria-label="A note for next time" />
          <div className="actions">
            <button className="btn primary">Finished</button>
            <button type="button" className="btn" onClick={() => setFinishing(false)}>Not yet</button>
          </div>
        </form>
      ) : (
        <div className="open-do">
          <Stars value={mine} onChange={(v) => act(() => api.rate(bottle.id, v))} />
          <button
            className="btn"
            onClick={() => {
              setRating(mine);
              setFinishing(true);
            }}
          >
            Finished
          </button>
        </div>
      )}
      {!finishing && (
        <button className="link open-undo" onClick={() => confirm(`Put ${title(bottle)} back into stock, as if it had not been opened?`) && act(() => api.putBack(pour.id))}>
          Opened by mistake? Put it back
        </button>
      )}
      <ErrorNote>{error}</ErrorNote>
    </li>
  );
}
