import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { drinkSoon, drinkSoonSummary } from "../../shared/drinksoon";
import type { AppState, Bottle, Category, Location, Placement, Pour, Scan, User, WishlistItem } from "../../shared/types";
import { api, me as device, onSignInNeeded } from "./api";
import { Add, Edit } from "./AddEdit";
import { Ask } from "./Ask";
import { Detail } from "./Detail";
import { DrinkSoon } from "./DrinkSoon";
import { OpenNow } from "./Open";
import { Activity, ProfileSwitch, SignIn, WhoAreYou } from "./People";
import { SettingsView } from "./Settings";
import { average, ErrorNote, go, money, Score, Stars, Thumb, title, whereLabel, windowFlag } from "./ui";
import { Where } from "./Where";
import { Wishlist } from "./Wishlist";

export interface Shared {
  state: AppState;
  bottles: Bottle[];
  locations: Location[];
  placements: Placement[];
  /** Label photos being read in the background, or read and waiting to be checked. */
  scans: Scan[];
  /** Bottles that have been opened and not yet finished, longest open first. */
  open: Pour[];
  /** Bottles the household wants to buy. */
  wishlist: WishlistItem[];
  users: User[];
  me: User;
  setMe: (id: number) => void;
  query: URLSearchParams;
  refresh: () => Promise<void>;
}

function useHash(): string {
  const [hash, setHash] = useState(location.hash.slice(1) || "/");
  useEffect(() => {
    const on = () => {
      setHash(location.hash.slice(1) || "/");
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

export function App() {
  const route = useHash();
  const [state, setState] = useState<AppState | null>(null);
  const [bottles, setBottles] = useState<Bottle[]>([]);
  const [locations, setLocations] = useState<Location[]>([]);
  const [placements, setPlacements] = useState<Placement[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [scans, setScans] = useState<Scan[]>([]);
  const [open, setOpen] = useState<Pour[]>([]);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [meId, setMeId] = useState<number | null>(device.get());
  const [error, setError] = useState("");
  const [signingIn, setSigningIn] = useState(false);
  useEffect(() => onSignInNeeded(() => setSigningIn(true)), []);
  const setMe = (id: number) => {
    device.set(id);
    setMeId(id);
  };

  const loaded = useRef<string | null>(null);
  const [outdated, setOutdated] = useState(false);
  // Pick up the new version straight away, unless a form is open that would lose what was typed.
  const midForm = /^\/(add|b\/\d+\/edit)/.test(route);
  useEffect(() => {
    if (outdated && !midForm) location.reload();
  }, [outdated, midForm]);

  const refresh = useCallback(async () => {
    try {
      const [s, b, l, p, u, sc, w, o] = await Promise.all([api.state(), api.bottles(), api.locations(), api.placements(), api.users(), api.scans(), api.wishlist(), api.open()]);
      setScans(sc);
      setWishlist(w);
      setOpen(o);
      // The server has been updated under this page: its code no longer matches the server's.
      loaded.current ??= s.version;
      if (s.version !== loaded.current) setOutdated(true);
      setBottles(b);
      setLocations(l);
      setPlacements(p);
      setUsers(u);
      setState(s);
      setError("");
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Other people change the cellar from their own devices: catch up when this one
  // comes back into view, and every half minute while it sits open on the counter.
  useEffect(() => {
    const onShow = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", onShow);
    window.addEventListener("focus", onShow);
    const t = setInterval(onShow, 30000);
    return () => {
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("focus", onShow);
      clearInterval(t);
    };
  }, [refresh]);

  // Research runs on the server; keep checking while any bottle is waiting on it.
  // Label reading does too.
  const pending = bottles.some((b) => b.research_status === "pending") || scans.some((x) => x.status === "reading");
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(refresh, 4000);
    return () => clearInterval(t);
  }, [pending, refresh]);

  if (signingIn) {
    return (
      <SignIn
        onDone={() => {
          setSigningIn(false);
          refresh();
        }}
      />
    );
  }

  if (!state) {
    return (
      <main className="page center">
        <h1 className="wordmark">Pourfolio</h1>
        {error ? <ErrorNote>{error}</ErrorNote> : <p className="muted">Opening the cellar…</p>}
      </main>
    );
  }

  const me = users.find((u) => u.id === meId);
  const onCreated = (u: User) => {
    setUsers((all) => [...all, u]);
    setMe(u.id);
    refresh();
  };
  if (!me) return <WhoAreYou users={users} onPick={setMe} onCreated={onCreated} />;

  const [path, search = ""] = route.split("?");
  const shared: Shared = { state, bottles, locations, placements, scans, wishlist, open, users, me, setMe, query: new URLSearchParams(search), refresh };
  const parts = path.split("/").filter(Boolean);
  let view;
  let tab = "cellar";
  if (parts[0] === "b" && parts[1]) {
    const id = Number(parts[1]);
    view = parts[2] === "edit" ? <Edit key={id} id={id} {...shared} /> : <Detail key={id} id={id} {...shared} />;
  } else if (parts[0] === "add") {
    tab = "add";
    const scanId = parts[1] === "scan" ? Number(parts[2]) : undefined;
    view = <Add key={scanId ?? (search || "new")} scanId={scanId} {...shared} />;
  } else if (parts[0] === "where") {
    tab = "where";
    view = <Where key={search} {...shared} />;
  } else if (parts[0] === "ask") {
    tab = "ask";
    view = <Ask {...shared} />;
  } else if (parts[0] === "drink-soon") {
    // Reached from the Cellar page, so the Cellar tab stays lit.
    view = <DrinkSoon {...shared} />;
  } else if (parts[0] === "wishlist") {
    view = <Wishlist {...shared} />;
  } else if (parts[0] === "activity") {
    tab = "";
    view = <Activity {...shared} />;
  } else if (parts[0] === "settings") {
    tab = "settings";
    view = <SettingsView {...shared} />;
  } else {
    view = <Cellar {...shared} />;
  }

  const toCheck = scans.filter((x) => x.status !== "reading").length;
  return (
    <>
      <ProfileSwitch users={users} me={me} onPick={setMe} onCreated={onCreated} />
      <main className="page">
        {/* The cellar page carries the name large; every other page carries it small. */}
        {view.type !== Cellar && <a className="brand" href="#/" aria-label="Pourfolio: back to the cellar">Pourfolio</a>}
        {error && <ErrorNote>{error}</ErrorNote>}
        {outdated && (
          <p className="note">
            Pourfolio has been updated since this page was opened, and some things here will not work until it is reloaded.{" "}
            <button className="link" onClick={() => location.reload()}>Reload now</button>
          </p>
        )}
        {view}
      </main>
      <nav className="tabs" aria-label="Main">
        <a href="#/" className={tab === "cellar" ? "on" : ""}><Icon d="M4 20V9l8-5 8 5v11M9 20v-6h6v6" />Cellar</a>
        <a href="#/where" className={tab === "where" ? "on" : ""}><Icon d="M6 3h12v18H6zM6 9h12M6 15h12" />Where</a>
        <a href="#/add" className={`add ${tab === "add" ? "on" : ""}`} aria-label={toCheck ? `Add a bottle (${toCheck} scanned and waiting to be checked)` : "Add a bottle"}>
          <Icon d="M12 5v14M5 12h14" />
          {toCheck > 0 && <span className="badge">{toCheck}</span>}
        </a>
        <a href="#/ask" className={tab === "ask" ? "on" : ""}><Icon d="M8 3h8c0 6-1 9-4 10-3-1-4-4-4-10zM12 13v7M8 21h8" />Ask</a>
        <a href="#/settings" className={tab === "settings" ? "on" : ""}><Icon d="M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4" />Settings</a>
      </nav>
    </>
  );
}

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

type Filter = "all" | Category | "finished";
type Sort = "recent" | "name" | "score" | "ours" | "soon" | "vintage";

const SORTS: Record<Sort, (a: Bottle, b: Bottle) => number> = {
  recent: () => 0, // the server already returns newest first
  name: (a, b) => title(a).localeCompare(title(b)),
  score: (a, b) => (b.research?.consensus_score100 ?? -1) - (a.research?.consensus_score100 ?? -1),
  ours: (a, b) => (average(b) ?? -1) - (average(a) ?? -1),
  soon: (a, b) => (a.research?.drink_until ?? 9999) - (b.research?.drink_until ?? 9999),
  vintage: (a, b) => (a.vintage ?? 9999) - (b.vintage ?? 9999),
};

const TO_RATE_DAYS = 14;
const skipped = {
  key: "pourfolio.rate-later",
  get: (): string[] => JSON.parse(localStorage.getItem("pourfolio.rate-later") || "[]"),
  add: (k: string) => localStorage.setItem("pourfolio.rate-later", JSON.stringify([...skipped.get(), k].slice(-200))),
};

/**
 * Bottles opened lately that this person has not rated yet. One that is still open is not
 * asked about here: it is listed under "Open now", with its stars, until it is finished.
 */
function ToRate({ bottles, open, me, refresh }: Pick<Shared, "bottles" | "open" | "me" | "refresh">) {
  const [, redraw] = useState(0);
  const since = Date.now() - TO_RATE_DAYS * 86_400_000;
  const gone = skipped.get();
  const waiting = bottles
    .filter((b) => !open.some((p) => p.bottle_id === b.id))
    .filter((b) => b.last_poured_at && Date.parse(b.last_poured_at.replace(" ", "T") + "Z") > since)
    .filter((b) => !b.ratings.some((r) => r.user_id === me.id) && !gone.includes(`${me.id}:${b.id}:${b.last_poured_at}`))
    .sort((a, b) => (b.last_poured_at ?? "").localeCompare(a.last_poured_at ?? ""));
  if (!waiting.length) return null;
  return (
    <section className="to-rate" aria-label="Opened lately, waiting for your rating">
      <h2>Opened lately: how was it, {me.name}?</h2>
      <ul>
        {waiting.map((b) => (
          <li key={b.id}>
            <a href={`#/b/${b.id}`}>{title(b)}{b.vintage ? ` ${b.vintage}` : ""}</a>
            <Stars value={null} onChange={(v) => v != null && api.rate(b.id, v).then(refresh)} />
            <button className="link" onClick={() => { skipped.add(`${me.id}:${b.id}:${b.last_poured_at}`); redraw((n) => n + 1); }}>Not now</button>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Cellar({ state, bottles, locations, placements, wishlist, open, users, me, refresh }: Shared) {
  const [filter, setFilter] = useState<Filter>("all");
  const [sort, setSort] = useState<Sort>("recent");
  const [q, setQ] = useState("");

  const stock = useMemo(() => bottles.filter((b) => b.quantity > 0), [bottles]);
  const count = (c?: Category) => stock.filter((b) => !c || b.category === c).reduce((n, b) => n + b.quantity, 0);
  const value = stock.reduce((sum, b) => sum + (b.price_paid ?? b.research?.typical_price ?? 0) * b.quantity, 0);
  const finished = bottles.length - stock.length;
  const soon = useMemo(() => drinkSoonSummary(drinkSoon(stock, new Date().getFullYear())), [stock]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return (filter === "finished" ? bottles.filter((b) => b.quantity === 0) : stock)
      .filter((b) => filter === "all" || filter === "finished" || b.category === filter)
      .filter(
        (b) =>
          !needle ||
          [b.name, b.producer, b.style, b.region, b.country, b.vintage, ...b.varietals, whereLabel(b, locations, placements)]
            .join(" ")
            .toLowerCase()
            .includes(needle),
      )
      .slice()
      .sort(SORTS[sort]);
  }, [bottles, stock, filter, sort, q, locations, placements]);

  const chips: [Filter, string, number][] = [
    ["all", "All", count()],
    ["wine", "Wine", count("wine")],
    ["beer", "Beer", count("beer")],
    ["cider", "Cider", count("cider")],
    ["spirit", "Spirits", count("spirit")],
    ["other", "Other", count("other")],
  ];

  return (
    <>
      <header className="masthead">
        <h1 className="wordmark">Pourfolio</h1>
        <p className="muted">
          {count() === 0 ? "Nothing in stock yet" : `${count()} bottle${count() === 1 ? "" : "s"} in stock`}
          {value > 0 && ` · about ${money(value, state.settings.currency)}`}
        </p>
      </header>

      {soon && <a className="pill warn drink-soon-link" href="#/drink-soon">{soon} ›</a>}

      {!state.settings.country && bottles.length > 0 && (
        <p className="note">
          <a href="#/settings">Set your country and currency</a> so prices and places to re-order are local to you.
        </p>
      )}

      <OpenNow pours={open} bottles={bottles} users={users} me={me} refresh={refresh} />
      <ToRate bottles={bottles} open={open} me={me} refresh={refresh} />

      {bottles.length === 0 ? (
        <div className="empty">
          <p className="lede">Your cellar is empty.</p>
          <p className="muted">Photograph a label and Pourfolio fills in the rest: ratings, pairings, where it's from and where to buy more.</p>
          <button className="btn primary" onClick={() => go("/add")}>Add your first bottle</button>
          <a href="#/wishlist">{wishlist.length ? `Wishlist (${wishlist.length})` : "Or start a wishlist of bottles to buy"}</a>
        </div>
      ) : (
        <>
          <div className="toolbar">
            <input type="search" placeholder="Search" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search" />
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Sort by">
              <option value="recent">Recently added</option>
              <option value="name">Name</option>
              <option value="score">Critics' favourites</option>
              <option value="ours">Our favourites</option>
              <option value="soon">Drink soonest</option>
              <option value="vintage">Oldest vintage</option>
            </select>
          </div>
          <div className="chip-row">
          <div className="chips" role="tablist">
            {chips
              .filter(([key, , n]) => key === "all" || n > 0)
              .map(([key, label, n]) => (
                <button key={key} role="tab" aria-selected={filter === key} className={filter === key ? "on" : ""} onClick={() => setFilter(key)}>
                  {label} <span>{n}</span>
                </button>
              ))}
            {finished > 0 && (
              <button role="tab" aria-selected={filter === "finished"} className={filter === "finished" ? "on" : ""} onClick={() => setFilter("finished")}>
                Finished &amp; tried <span>{finished}</span>
              </button>
            )}
          </div>
          {/* Not a filter: the wishlist is its own page, so it sits apart from the chips that are. */}
          <a className="wish-link" href="#/wishlist">Wishlist{wishlist.length > 0 && <span>{wishlist.length}</span>}</a>
          </div>

          {shown.length === 0 && <p className="muted pad">Nothing matches.</p>}
          <ul className="grid">
            {shown.map((b) => (
              <BottleCard key={b.id} b={b} where={whereLabel(b, locations, placements)} />
            ))}
          </ul>
        </>
      )}
    </>
  );
}

/** `window` replaces the usual "Past its window" pill, for lists that already say so and want the years instead. */
export function BottleCard({ b, where, why, window }: { b: Bottle; where: string; why?: string; window?: ReturnType<typeof windowFlag> }) {
  const flag = window ?? windowFlag(b);
  return (
    <li>
      <a className={`card ${b.quantity === 0 ? "finished" : ""}`} href={`#/b/${b.id}`}>
        <Thumb b={b} />
        <div className="card-body">
          <h3>{title(b)}</h3>
          <p className="muted sub">{[b.vintage, b.age_years && `${b.age_years} years`, b.style, b.region || b.country].filter(Boolean).join(" · ")}</p>
          {why && <p className="why">{why}</p>}
          <p className="meta">
            {b.research_status === "pending" ? <span className="pill busy">Researching…</span> : <Score value={b.research?.consensus_score100} />}
            {average(b) != null && <Stars value={average(b)} />}
            {b.special && b.quantity > 0 && <span className="pill special" title={b.special_note || "Special bottle"}>✦ Special</span>}
            {flag && <span className={`pill ${flag.tone}`}>{flag.label}</span>}
            {where && <span className="pill">{where}</span>}
            {b.quantity !== 1 && <span className="qty">×{b.quantity}</span>}
          </p>
        </div>
      </a>
    </li>
  );
}
