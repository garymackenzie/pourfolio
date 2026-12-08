import { useState } from "react";
import type { OrderAnswer, SommelierAnswer } from "../../shared/types";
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
