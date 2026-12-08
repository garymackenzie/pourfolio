import { useEffect, useState } from "react";
import type { InsightsStatus, OrderAnswer, SommelierAnswer } from "../../shared/types";
import { api } from "./api";
import { BottleCard, type Shared } from "./App";
import { ErrorNote, host, safeUrl, whereLabel } from "./ui";
import { WishButton } from "./Wishlist";

const IDEAS = {
  stock: ["What goes with roast lamb?", "Something for a hot afternoon", "What should we drink up soon?", "A bottle to impress a guest"],
  order: ["A wine to have with roast lamb", "A red for a curry night", "Something like our favourites, under £20", "Fizz for a birthday"],
};

export function Ask({ state, bottles, locations, placements, wishlist, users, me, refresh }: Shared) {
  const [mode, setMode] = useState<"stock" | "order">("stock");
  const [who, setWho] = useState<number[]>(users.map((u) => u.id));
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<SommelierAnswer | null>(null);
  const [order, setOrder] = useState<OrderAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const rated = bottles.filter((b) => b.ratings.length).length;

  const ask = async (q: string) => {
    if (!q.trim() || busy) return;
    setQuestion(q);
    setBusy(true);
    setError("");
    setAnswer(null);
    setOrder(null);
    try {
      if (mode === "order") setOrder(await api.order(q, who));
      else setAnswer(await api.ask(q, who));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };
  const card = (p: { bottle_id: number; why: string }) => {
    const b = bottles.find((x) => x.id === p.bottle_id);
    return b ? <BottleCard key={b.id} b={b} where={whereLabel(b, locations, placements)} why={p.why} /> : null;
  };

  return (
    <>
      <header className="masthead">
        <h1>Ask the sommelier</h1>
      </header>
      {!state.aiEnabled ? (
        <p className="note">The sommelier needs an Anthropic API key on the server. <a href="#/settings">More</a></p>
      ) : (
        <>
          <div className="segmented" role="radiogroup" aria-label="What kind of advice">
            <button role="radio" aria-checked={mode === "stock"} className={mode === "stock" ? "on" : ""} onClick={() => { setMode("stock"); setOrder(null); }}>What should I open?</button>
            <button role="radio" aria-checked={mode === "order"} className={mode === "order" ? "on" : ""} onClick={() => { setMode("order"); setAnswer(null); }}>What should I order?</button>
          </div>
          <p className="muted">
            {mode === "stock"
              ? "Recommendations from what you have in stock."
              : `Things you've had and liked, plus new bottles matched to your ratings${state.settings.shops ? `, checking ${state.settings.shops} first` : ""}. ${rated} bottle${rated === 1 ? "" : "s"} rated so far.`}
          </p>
          {users.length > 1 && (
            <div className="field">
              <span className="muted small">For</span>
              <div className="chips wrap">
                {users.map((u) => (
                  <button
                    key={u.id}
                    className={who.includes(u.id) ? "on" : ""}
                    aria-pressed={who.includes(u.id)}
                    onClick={() => setWho(who.includes(u.id) ? (who.length > 1 ? who.filter((x) => x !== u.id) : who) : [...who, u.id])}
                  >
                    {u.id === me.id ? `${u.name} (me)` : u.name}
                  </button>
                ))}
              </div>
            </div>
          )}
          <form className="form" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={mode === "stock" ? "What are you eating, or in the mood for?" : "I want a wine to have with…"} aria-label="Your question" />
            <button className="btn primary" disabled={busy || !question.trim()}>{busy ? (mode === "order" ? "Searching the shops…" : "Thinking…") : "Ask"}</button>
          </form>
          {busy && mode === "order" && <p className="note busy">Looking through your ratings and searching for what's on sale. This takes about a minute.</p>}
          {!answer && !order && !busy && (
            <div className="chips wrap">{IDEAS[mode].map((i) => <button key={i} onClick={() => ask(i)}>{i}</button>)}</div>
          )}
          <ErrorNote>{error}</ErrorNote>
          {!answer && !order && !busy && <Ideas state={state} wishlist={wishlist} refresh={refresh} card={card} />}
          {answer && (
            <>
              <p className="lede answer">{answer.answer}</p>
              <ul className="grid">{answer.picks.map(card)}</ul>
            </>
          )}
          {order && (
            <>
              <p className="lede answer">{order.answer}</p>
              {order.taste && <p className="note"><strong>Your taste:</strong> {order.taste}</p>}
              {order.had_before.length > 0 && (
                <>
                  <h2 className="subhead">You've had these and liked them</h2>
                  <ul className="grid">{order.had_before.map(card)}</ul>
                </>
              )}
              {order.new_picks.length > 0 && (
                <>
                  <h2 className="subhead">New to you</h2>
                  <ul className="grid">
                    {order.new_picks.map((p, i) => (
                      <li key={i} className="card pick">
                        <div className="card-body">
                          <h3>{[p.producer, p.name].filter(Boolean).join(" ")}</h3>
                          <p className="muted sub">{[p.vintage, p.style].filter(Boolean).join(" · ")}</p>
                          <p className="why">{p.why}</p>
                          <p className="meta">
                            {p.price && <span className="score">{p.price}</span>}
                            {safeUrl(p.url) ? <a href={safeUrl(p.url)} target="_blank" rel="noreferrer">{p.retailer || host(p.url)}</a> : <span>{p.retailer}</span>}
                          </p>
                          <p className="wish-actions">
                            <WishButton wish={{ name: p.name, producer: p.producer, vintage: p.vintage, style: p.style, note: p.why, retailer: p.retailer, price: p.price, url: p.url }} wishlist={wishlist} refresh={refresh} />
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </>
      )}
    </>
  );
}

const ago = (iso: string) => {
  const days = Math.floor((Date.now() - Date.parse(iso.replace(" ", "T") + "Z")) / 86400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : `${days} days ago`;
};

/** Ideas nobody asked for: what the ratings say, what to open next, and what to buy because of it. */
function Ideas({ state, wishlist, refresh, card }: Pick<Shared, "state" | "wishlist" | "refresh"> & { card: (p: { bottle_id: number; why: string }) => React.ReactNode }) {
  const [status, setStatus] = useState<InsightsStatus | null>(null);
  const [weekly, setWeekly] = useState(state.settings.weekly_insights);
  const [error, setError] = useState("");
  const working = status?.working ?? false;

  useEffect(() => {
    api.insights().then(setStatus).catch(() => {});
  }, []);
  // While a set is being written, ask every few seconds whether it is done.
  useEffect(() => {
    if (!working) return;
    const t = setInterval(() => api.insights().then(setStatus).catch(() => {}), 4000);
    return () => clearInterval(t);
  }, [working]);

  if (!status) return null;
  const ideas = status.latest;
  const write = async () => {
    setError("");
    try {
      setStatus(await api.refreshInsights());
    } catch (e) {
      setError((e as Error).message);
    }
  };
  const toggle = async (on: boolean) => {
    setWeekly(on);
    try {
      await api.saveSettings({ weekly_insights: on });
      await refresh();
    } catch (e) {
      setWeekly(!on);
      setError((e as Error).message);
    }
  };

  return (
    <section className="ideas" aria-label="Ideas for you">
      <h2 className="subhead">Ideas for you</h2>
      {!ideas && !working && (
        <p className="muted">
          {status.rated
            ? `A look at what your ratings say you like, what to open next, and what to try because of it${state.settings.shops ? `, checking ${state.settings.shops} for stock and offers` : ""}.`
            : "Rate a few bottles and this will work out what you like, and what to try next."}
        </p>
      )}
      {working && <p className="note busy">Reading your ratings and looking round the shops. This takes a minute or two; you can leave the page and come back.</p>}
      <ErrorNote>{error || (!working ? status.error : "")}</ErrorNote>
      {ideas && (
        <>
          <p className="lede answer">{ideas.taste}</p>
          {ideas.open_next.length > 0 && (
            <>
              <h3 className="ideas-head">Open next</h3>
              <ul className="grid">{ideas.open_next.map(card)}</ul>
            </>
          )}
          {ideas.to_buy.length > 0 && (
            <>
              <h3 className="ideas-head">Because of what you liked</h3>
              <ul className="grid">
                {ideas.to_buy.map((p, i) => (
                  <li key={i} className="card pick">
                    <div className="card-body">
                      <p className="because">{p.because}</p>
                      <h3>{[p.producer, p.name].filter(Boolean).join(" ")}</h3>
                      <p className="muted sub">{[p.vintage, p.style].filter(Boolean).join(" · ")}</p>
                      <p className="why">{p.why}</p>
                      <p className="meta">
                        {p.price && <span className="score">{p.price}</span>}
                        {p.offer && <span className="offer">{p.offer}</span>}
                        {safeUrl(p.url) ? <a href={safeUrl(p.url)} target="_blank" rel="noreferrer">{p.retailer || host(p.url)}</a> : <span>{p.retailer}</span>}
                      </p>
                      <p className="wish-actions">
                        <WishButton wish={{ name: p.name, producer: p.producer, vintage: p.vintage, style: p.style, category: p.category, note: p.why, retailer: p.retailer, price: p.price, url: p.url }} wishlist={wishlist} refresh={refresh} />
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          )}
          {ideas.shop_news && <p className="note"><strong>At the shops:</strong> {ideas.shop_news}</p>}
        </>
      )}
      <div className="ideas-foot">
        {ideas && <span className="muted small">Written {ago(ideas.created_at)}</span>}
        <button className={ideas ? "btn" : "btn primary"} disabled={working || !status.rated} onClick={write}>{working ? "Working…" : ideas ? "Write new ideas" : "Write my ideas"}</button>
        <label className="check">
          <input type="checkbox" checked={weekly} onChange={(e) => toggle(e.target.checked)} />
          <span>Write new ones every week</span>
        </label>
        <p className="muted small">Each set uses about as much API credit as one order question.</p>
      </div>
    </section>
  );
}
