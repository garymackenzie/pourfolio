import type { ReactNode } from "react";
import type { Bottle, Location } from "../../shared/types";

export const go = (path: string) => {
  location.hash = path;
};

/** A colour that stands for what is in the bottle. */
export function tint(b: Pick<Bottle, "category" | "style">): string {
  const s = b.style.toLowerCase();
  if (b.category === "beer") {
    if (/stout|porter|dark|black|dubbel|quad/.test(s)) return "#6b4226";
    if (/sour|gose|lambic|fruit/.test(s)) return "#d9627a";
    if (/lager|pils|helles|wheat|wit|kölsch|kolsch/.test(s)) return "#e9c75a";
    return "#d98a1f";
  }
  if (b.category === "cider") return "#a9c24a";
  if (b.category === "other") return "#8f86a0";
  if (/ros[eé]|pink/.test(s)) return "#f0a0aa";
  if (/spark|champ|cava|prosecco|cr[eé]mant|pet/.test(s)) return "#f0deaa";
  if (/white|blanc|bianco/.test(s)) return "#e3cf7a";
  if (/orange|amber/.test(s)) return "#e39a4c";
  if (/dessert|sweet|sauternes|tokaj/.test(s)) return "#e0b040";
  if (/fortified|port|sherry|madeira/.test(s)) return "#8a3b2e";
  return "#a3264a";
}

export function Glyph({ b }: { b: Pick<Bottle, "category" | "style"> }) {
  const c = tint(b);
  return (
    <svg viewBox="0 0 48 96" className="glyph" aria-hidden="true">
      {b.category === "beer" || b.category === "cider" ? (
        <>
          <path d="M19 6h10v18c0 6 7 8 7 18v42a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6V42c0-10 7-12 7-18z" fill={c} opacity=".9" />
          <rect x="18" y="3" width="12" height="6" rx="1.5" fill="#e0a93f" />
          <rect x="12" y="50" width="24" height="20" fill="#f3ece4" opacity=".85" />
        </>
      ) : (
        <>
          <path d="M20 4h8v24c0 7 8 9 8 20v38a6 6 0 0 1-6 6H18a6 6 0 0 1-6-6V48c0-11 8-13 8-20z" fill={c} opacity=".9" />
          <rect x="19.5" y="3" width="9" height="12" rx="1.5" fill="#00000055" />
          <rect x="12" y="54" width="24" height="22" fill="#f3ece4" opacity=".85" />
        </>
      )}
    </svg>
  );
}

export function Thumb({ b, className = "" }: { b: Bottle; className?: string }) {
  return (
    <div className={`thumb ${className}`} style={{ ["--tint" as string]: tint(b) }}>
      {b.photo ? <img src={`/photos/${b.photo}`} alt="" loading="lazy" /> : <Glyph b={b} />}
    </div>
  );
}

export const title = (b: Pick<Bottle, "name" | "producer">) =>
  b.producer && !b.name.toLowerCase().includes(b.producer.toLowerCase()) ? `${b.producer} ${b.name}` : b.name;

export function whereLabel(b: Bottle, locations: Location[]): string {
  const l = locations.find((x) => x.id === b.location_id);
  if (!l) return "";
  return b.shelf && l.shelves > 1 ? `${l.name} · shelf ${b.shelf}` : l.name;
}

export function money(amount: number | null | undefined, currency: string): string {
  if (amount == null) return "";
  if (/^[A-Z]{3}$/.test(currency)) {
    try {
      return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: amount >= 100 ? 0 : 2 }).format(amount);
    } catch {
      /* unknown code: fall through */
    }
  }
  return `${amount.toFixed(2)}${currency ? " " + currency : ""}`;
}

/** Where a bottle sits in its drinking window, if research gave one. */
export function windowFlag(b: Bottle): { label: string; tone: "warn" | "ok" | "wait" } | null {
  const r = b.research;
  if (!r || b.quantity === 0) return null;
  const year = new Date().getFullYear();
  if (r.drink_until != null && r.drink_until < year) return { label: "Past its window", tone: "warn" };
  if (r.drink_until != null && r.drink_until === year) return { label: "Drink this year", tone: "warn" };
  if (r.drink_from != null && r.drink_from > year) return { label: `Hold until ${r.drink_from}`, tone: "wait" };
  return null;
}

export function Score({ value }: { value: number | null | undefined }) {
  if (value == null) return null;
  return <span className="score" title="Consensus of the ratings found, out of 100">{Math.round(value)}</span>;
}

export function Stars({ value, onChange }: { value: number | null; onChange?: (v: number | null) => void }) {
  return (
    <span className={`stars ${onChange ? "editable" : ""}`} role={onChange ? "radiogroup" : "img"} aria-label={`${value ?? 0} of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const on = (value ?? 0) >= n;
        return onChange ? (
          <button key={n} type="button" className={on ? "on" : ""} aria-label={`${n} star${n > 1 ? "s" : ""}`} onClick={() => onChange(value === n ? null : n)}>
            ★
          </button>
        ) : (
          <span key={n} className={on ? "on" : ""}>★</span>
        );
      })}
    </span>
  );
}

export function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="section">
      <header>
        <h2>{title}</h2>
        {aside}
      </header>
      {children}
    </section>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return children ? <p className="note error" role="alert">{children}</p> : null;
}

export const host = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};

/** Only http(s) links are rendered as links; research URLs come from the web. */
export const safeUrl = (url: string) => (/^https?:\/\//i.test(url) ? url : undefined);
