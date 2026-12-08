import { useState } from "react";
import type { SommelierAnswer } from "../../shared/types";
import { api } from "./api";
import { BottleCard, type Shared } from "./App";
import { ErrorNote, whereLabel } from "./ui";

const IDEAS = ["What goes with roast lamb?", "Something for a hot afternoon", "What should I drink up soon?", "A bottle to impress a guest"];

export function Ask({ state, bottles, locations }: Shared) {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<SommelierAnswer | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const ask = async (q: string) => {
    if (!q.trim() || busy) return;
    setQuestion(q);
    setBusy(true);
    setError("");
    setAnswer(null);
    try {
      setAnswer(await api.ask(q));
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy(false);
  };

  return (
    <>
      <header className="masthead">
        <h1>Ask the sommelier</h1>
        <p className="muted">Recommendations from what you actually have in stock.</p>
      </header>
      {!state.aiEnabled ? (
        <p className="note">The sommelier needs an Anthropic API key on the server. <a href="#/settings">More</a></p>
      ) : (
        <>
          <form className="form" onSubmit={(e) => { e.preventDefault(); ask(question); }}>
            <textarea rows={2} value={question} onChange={(e) => setQuestion(e.target.value)} placeholder="What are you eating, or in the mood for?" aria-label="Your question" />
            <button className="btn primary" disabled={busy || !question.trim()}>{busy ? "Thinking…" : "Ask"}</button>
          </form>
          {!answer && !busy && (
            <div className="chips wrap">{IDEAS.map((i) => <button key={i} onClick={() => ask(i)}>{i}</button>)}</div>
          )}
          <ErrorNote>{error}</ErrorNote>
          {answer && (
            <>
              <p className="lede answer">{answer.answer}</p>
              <ul className="grid">
                {answer.picks.map((p) => {
                  const b = bottles.find((x) => x.id === p.bottle_id);
                  return b ? <BottleCard key={b.id} b={b} where={whereLabel(b, locations)} why={p.why} /> : null;
                })}
              </ul>
            </>
          )}
        </>
      )}
    </>
  );
}
