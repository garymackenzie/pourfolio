import { useState } from "react";
import { api } from "./api";
import type { Shared } from "./App";
import { Avatar, ErrorNote, Section } from "./ui";

export function SettingsView({ state, bottles, users, me, setMe, refresh }: Shared) {
  const [country, setCountry] = useState(state.settings.country);
  const [currency, setCurrency] = useState(state.settings.currency);
  const [shops, setShops] = useState(state.settings.shops);
  const [name, setName] = useState("");
  const [userError, setUserError] = useState("");
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");

  return (
    <>
      <header className="masthead"><h1>Settings</h1></header>

      <Section title="Who shares this cellar">
        <ul className="our-ratings">
          {users.map((u) => (
            <li key={u.id}>
              <Avatar user={u} />
              <span className="who-name">{u.name}</span>
              {u.id === me.id ? <span className="muted small">Using this device now</span> : <button className="link" onClick={() => setMe(u.id)}>Switch to {u.name}</button>}
            </li>
          ))}
        </ul>
        <form
          className="row"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.createUser(name);
              setName("");
              setUserError("");
              await refresh();
            } catch (err) {
              setUserError((err as Error).message);
            }
          }}
        >
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Add a person" aria-label="New profile name" maxLength={30} required />
          <button className="btn">Add</button>
        </form>
        <ErrorNote>{userError}</ErrorNote>
        <p className="muted small">Each person keeps their own ratings, and the history shows who added, moved and poured what. Switch any time from the corner of the screen.</p>
      </Section>

      <Section title="Where you are and where you shop">
        <p className="muted">Used to find prices in your currency and retailers that deliver to you.</p>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              await api.saveSettings({ country, currency, shops });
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
          <label>
            Favourite shops
            <input value={shops} onChange={(e) => { setShops(e.target.value); setSaved(false); }} placeholder="e.g. Darcy's Wine, Cheltenham" maxLength={300} />
          </label>
          <p className="muted small">Checked first for re-ordering and for "what should I order?". Other retailers are still suggested when these don't stock something.</p>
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
