import { useState } from "react";
import { api } from "./api";
import type { Shared } from "./App";
import { ErrorNote, Section } from "./ui";

export function SettingsView({ state, bottles, refresh }: Shared) {
  const [country, setCountry] = useState(state.settings.country);
  const [currency, setCurrency] = useState(state.settings.currency);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  return (
    <>
      <header className="masthead"><h1>Settings</h1></header>

      <Section title="Where you are">
        <p className="muted">Used to find prices in your currency and retailers that deliver to you.</p>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.saveSettings({ country, currency });
              await refresh();
              setSaved(true);
              setError("");
            } catch (err) {
              setError((err as Error).message);
            }
          }}
        >
          <div className="cols">
            <label>Country<input value={country} onChange={(e) => { setCountry(e.target.value); setSaved(false); }} placeholder="e.g. United Kingdom" /></label>
            <label>Currency<input value={currency} maxLength={3} onChange={(e) => { setCurrency(e.target.value.toUpperCase()); setSaved(false); }} placeholder="e.g. GBP" /></label>
          </div>
          <ErrorNote>{error}</ErrorNote>
          <div className="actions"><button className="btn primary">{saved ? "Saved" : "Save"}</button></div>
        </form>
      </Section>

      <Section title="Label scanning and research">
        {state.aiEnabled ? (
          <p>On, using <code>{state.model}</code>. Each bottle researched makes one web-search request to the Anthropic API, billed to your key.</p>
        ) : (
          <p>
            Off. Set <code>ANTHROPIC_API_KEY</code> in the server's environment (see the README) and restart to scan labels, look up ratings and
            pairings, and ask the sommelier. Everything else works without it.
          </p>
        )}
      </Section>

      <Section title="Your data">
        <p>{bottles.length} bottle record{bottles.length === 1 ? "" : "s"}, stored in a single SQLite file on your server.</p>
        <div className="actions"><a className="btn" href="/api/export">Download everything as JSON</a></div>
      </Section>
    </>
  );
}
