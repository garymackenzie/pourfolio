import { useState } from "react";
import { CATEGORIES, type BottleInput, type Category, type WishlistInput, type WishlistItem } from "../../shared/types";
import { api } from "./api";
import type { Shared } from "./App";
import { ago, ErrorNote, go, host, safeUrl } from "./ui";

/** Two wishes are the same bottle if they share a name, producer and vintage, however they are capitalised. */
const sameWish = (a: WishlistInput, b: WishlistInput) =>
  (["name", "producer", "vintage"] as const).every((k) => (a[k] ?? "").trim().toLowerCase() === (b[k] ?? "").trim().toLowerCase());

export const onWishlist = (wishlist: WishlistItem[], w: WishlistInput) => wishlist.some((x) => sameWish(x, w));

/** What kind of drink a wish is, guessed from its style when nobody has said. */
function categoryOf(style: string): Category {
  if (/\b(cider|cidre|perry)\b/i.test(style)) return "cider";
  if (/\b(whisky|whiskey|scotch|bourbon|malt|gin|rum|rhum|vodka|tequila|mezcal|brandy|cognac|armagnac|calvados|liqueur|spirit)\b/i.test(style)) return "spirit";
  if (/\b(beer|ale|ipa|stout|porter|lager|pils|pilsner|saison|bitter|lambic|gose)\b/i.test(style)) return "beer";
  return "wine";
}

/** The start of a bottle record for a wish that has arrived. Everything can be changed on the form. */
export function wishToBottle(w: WishlistItem): BottleInput {
  const year = /\b(1[89]|20)\d\d\b/.exec(w.vintage);
  // A price is only carried over when it is plainly one figure: "£18.50", not "£15 to £20".
  const figures = w.price.replace(/,(\d{3})\b/g, "$1").match(/\d+(?:\.\d+)?/g) ?? [];
  const input: BottleInput = { category: w.category || categoryOf(w.style), photo: w.photo, name: w.name, producer: w.producer, style: w.style, purchased_from: w.retailer, reorder_url: w.url, notes: w.note };
  if (year) input.vintage = Number(year[0]);
  if (figures.length === 1) input.price_paid = Number(figures[0]);
  return input;
}

/** A wish made from the bottle form, for a scanned label that is wanted rather than owned. */
export function bottleToWish(b: BottleInput): WishlistInput {
  return {
    category: b.category ?? "",
    photo: b.photo ?? "",
    name: b.name ?? "",
    producer: b.producer ?? "",
    vintage: b.vintage ? String(b.vintage) : "",
    style: b.style ?? "",
    note: b.notes ?? "",
    retailer: b.purchased_from ?? "",
    price: b.price_paid ? [b.price_paid, b.currency].filter(Boolean).join(" ") : "",
    url: b.reorder_url ?? "",
  };
}

function WishForm({ initial, submitLabel, onSubmit, onCancel }: { initial: WishlistInput; submitLabel: string; onSubmit: (w: WishlistInput) => Promise<unknown>; onCancel: () => void }) {
  const [d, setD] = useState<WishlistInput>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const text = (k: keyof WishlistInput, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label>
      {label}
      <input value={(d[k] as string | undefined) ?? ""} onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} {...props} />
    </label>
  );
  return (
    <form
      className="form inline"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await onSubmit(d);
        } catch (err) {
          setError((err as Error).message);
          setBusy(false);
        }
      }}
    >
      <div className="segmented" role="radiogroup" aria-label="Kind">
        {CATEGORIES.map((c) => (
          <button key={c} type="button" role="radio" aria-checked={d.category === c} className={d.category === c ? "on" : ""} onClick={() => setD((x) => ({ ...x, category: x.category === c ? "" : c }))}>
            {c}
          </button>
        ))}
      </div>
      {text("name", "Name", { required: true, autoFocus: true, placeholder: "e.g. Les Clos Chablis Grand Cru" })}
      {text("producer", "Producer")}
      <div className="cols">
        {text("vintage", "Vintage", { placeholder: "2021, NV…" })}
        {text("style", "Style", { placeholder: "Red, IPA…" })}
      </div>
      <label>
        Why you want it
        <textarea rows={2} value={d.note ?? ""} onChange={(e) => setD((x) => ({ ...x, note: e.target.value }))} placeholder="Who recommended it, what it's for…" />
      </label>
      <div className="cols">
        {text("retailer", "Where you saw it", { placeholder: "Shop or website" })}
        {text("price", "Price", { placeholder: "£18.50" })}
      </div>
      {text("url", "Link", { type: "url", placeholder: "https://…" })}
      <ErrorNote>{error}</ErrorNote>
      <div className="actions">
        <button className="btn primary" disabled={busy}>{busy ? "Saving…" : submitLabel}</button>
        <button className="btn" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

export function Wishlist({ wishlist, users, refresh }: Shared) {
  // What is open: nothing, the form for a new entry, or the form for the entry with this id.
  const [open, setOpen] = useState<null | "new" | number>(null);
  const [error, setError] = useState("");
  const done = async () => {
    await refresh();
    setOpen(null);
  };
  const remove = (w: WishlistItem) =>
    confirm(`Take ${w.name} off the wishlist?`) && api.removeWish(w.id).then(refresh, (e) => setError((e as Error).message));

  return (
    <>
      <a className="back" href="#/">‹ Cellar</a>
      <header className="masthead">
        <h1>Wishlist</h1>
        <p className="muted">
          {wishlist.length === 0 ? "Bottles you'd like to buy" : `${wishlist.length} bottle${wishlist.length === 1 ? "" : "s"} to look out for`}
        </p>
      </header>

      {open === "new" ? (
        <WishForm initial={{}} submitLabel="Add to wishlist" onCancel={() => setOpen(null)} onSubmit={(w) => api.addWish(w).then(done)} />
      ) : (
        <button className="btn wish-add" onClick={() => setOpen("new")}>Add a bottle to the wishlist</button>
      )}
      <ErrorNote>{error}</ErrorNote>

      {wishlist.length === 0 && open !== "new" && (
        <div className="empty">
          <p className="lede">Nothing on the wishlist yet.</p>
          <p className="muted">
            Note down a bottle someone recommended, or add one from the sommelier's suggestions under <a href="#/ask">What should I order?</a>
          </p>
        </div>
      )}

      <ul className="grid wishes">
        {wishlist.map((w) =>
          open === w.id ? (
            <li key={w.id}>
              <WishForm initial={w} submitLabel="Save" onCancel={() => setOpen(null)} onSubmit={({ category, name, producer, vintage, style, note, retailer, price, url }) => api.updateWish(w.id, { category, name, producer, vintage, style, note, retailer, price, url }).then(done)} />
            </li>
          ) : (
            <li key={w.id} className="card pick">
              {w.photo && <img className="wish-photo" src={`/photos/${w.photo}`} alt="" loading="lazy" />}
              <div className="card-body">
                <h3>{[w.producer, w.name].filter(Boolean).join(" ")}</h3>
                {(w.vintage || w.style || w.category) && <p className="muted sub">{[w.vintage, w.style || w.category].filter(Boolean).join(" · ")}</p>}
                {w.note && <p className="why">{w.note}</p>}
                {(w.price || w.retailer || w.url) && (
                  <p className="meta">
                    {w.price && <span className="score">{w.price}</span>}
                    {safeUrl(w.url) ? <a href={safeUrl(w.url)} target="_blank" rel="noreferrer">{w.retailer || host(w.url)}</a> : <span>{w.retailer}</span>}
                  </p>
                )}
                <p className="muted small">
                  Added {[users.find((u) => u.id === w.added_by)?.name && `by ${users.find((u) => u.id === w.added_by)!.name}`, ago(w.created_at)].filter(Boolean).join(" · ")}
                </p>
                <div className="wish-actions">
                  <button className="btn primary" onClick={() => go(`/add?wish=${w.id}`)}>It's arrived</button>
                  <button className="link" onClick={() => setOpen(w.id)}>Edit</button>
                  <button className="link danger" onClick={() => remove(w)}>Remove</button>
                </div>
              </div>
            </li>
          ),
        )}
      </ul>
    </>
  );
}

/** A button that puts something on the wishlist, and afterwards says that it is there. */
export function WishButton({ wish, wishlist, refresh }: { wish: WishlistInput; wishlist: WishlistItem[]; refresh: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (onWishlist(wishlist, wish)) return <a className="pill wished" href="#/wishlist">✓ On the wishlist</a>;
  const add = async () => {
    setBusy(true);
    setError("");
    try {
      await api.addWish(wish);
      await refresh();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  return (
    <>
      <button className="link" disabled={busy} onClick={add}>{busy ? "Adding…" : "+ Add to wishlist"}</button>
      {error && <span className="muted small" role="alert">{error}</span>}
    </>
  );
}
