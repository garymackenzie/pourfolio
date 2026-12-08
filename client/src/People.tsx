import { useEffect, useState, type FormEvent } from "react";
import type { Event, User } from "../../shared/types";
import { api } from "./api";
import type { Shared } from "./App";
import { ago, Avatar, ErrorNote } from "./ui";

function NewProfile({ onCreated, autoFocus }: { onCreated: (u: User) => void; autoFocus?: boolean }) {
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  return (
    <form
      className="row"
      onSubmit={async (e) => {
        e.preventDefault();
        try {
          onCreated(await api.createUser(name));
          setName("");
          setError("");
        } catch (err) {
          setError((err as Error).message);
        }
      }}
    >
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" aria-label="New profile name" autoFocus={autoFocus} maxLength={30} required />
      <button className="btn primary">Add</button>
      <ErrorNote>{error}</ErrorNote>
    </form>
  );
}

/** Shown until this device knows who is using it. */
/** Shown when the server has a password set and this device has not signed in yet. */
export function SignIn({ onDone }: { onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.signIn(password);
      onDone();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <main className="page center">
      <h1 className="wordmark">Pourfolio</h1>
      <form className="who" onSubmit={submit}>
        <p className="lede">Sign in to open the cellar</p>
        {/* A username field lets password managers save and fill the password. */}
        <input type="text" name="username" autoComplete="username" value="pourfolio" readOnly hidden />
        <input
          type="password"
          name="password"
          autoComplete="current-password"
          placeholder="Password"
          aria-label="Password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        {error && <ErrorNote>{error}</ErrorNote>}
        <button className="btn primary" disabled={busy || !password}>{busy ? "Signing in…" : "Sign in"}</button>
        <p className="muted small">This device stays signed in for six months.</p>
      </form>
    </main>
  );
}

export function WhoAreYou({ users, onPick, onCreated }: { users: User[]; onPick: (id: number) => void; onCreated: (u: User) => void }) {
  return (
    <main className="page center">
      <h1 className="wordmark">Pourfolio</h1>
      <div className="who">
        <p className="lede">{users.length ? "Who's this?" : "Who's keeping this cellar?"}</p>
        {users.length > 0 && (
          <div className="people">
            {users.map((u) => (
              <button key={u.id} className="person" onClick={() => onPick(u.id)}>
                <Avatar user={u} size={56} />
                {u.name}
              </button>
            ))}
          </div>
        )}
        <p className="muted small">
          {users.length
            ? "Or add someone new. Ratings and who added or opened what are kept per person."
            : "Add your name to start. Anyone you share the cellar with can add theirs, and each of you keeps your own ratings."}
        </p>
        <NewProfile onCreated={onCreated} autoFocus={users.length === 0} />
      </div>
    </main>
  );
}

/** One-tap profile switch, always in the corner: built for a shared tablet in the kitchen. */
export function ProfileSwitch({ users, me, onPick, onCreated }: { users: User[]; me: User; onPick: (id: number) => void; onCreated: (u: User) => void }) {
  const [open, setOpen] = useState(false);
  const [adding, setAdding] = useState(false);
  const others = users.filter((u) => u.id !== me.id);
  return (
    <div className="switch">
      {/* With two people, the other face is the whole switch. */}
      {others.length === 1 && !open && (
        <button className="chip-user quiet" onClick={() => onPick(others[0].id)} aria-label={`Switch to ${others[0].name}`}>
          <Avatar user={others[0]} size={26} />
        </button>
      )}
      <button className="chip-user" onClick={() => setOpen(!open)} aria-expanded={open} aria-label={`Using Pourfolio as ${me.name}. Switch profile`}>
        <Avatar user={me} size={30} />
        <span>{me.name}</span>
      </button>
      {open && (
        <div className="switch-menu" role="menu">
          {users.map((u) => (
            <button key={u.id} role="menuitemradio" aria-checked={u.id === me.id} className={u.id === me.id ? "on" : ""} onClick={() => { onPick(u.id); setOpen(false); }}>
              <Avatar user={u} /> {u.name}
            </button>
          ))}
          {adding ? (
            <NewProfile autoFocus onCreated={(u) => { onCreated(u); setAdding(false); setOpen(false); }} />
          ) : (
            <button onClick={() => setAdding(true)}>+ Add a person</button>
          )}
          <a href="#/activity" onClick={() => setOpen(false)}>Household activity</a>
        </div>
      )}
    </div>
  );
}

const VERB: Record<Event["action"], string> = {
  added: "added",
  poured: "opened",
  finished: "finished",
  removed: "removed",
  moved: "moved",
  restocked: "restocked",
  rated: "rated",
  edited: "edited",
};

export function EventList({ events, users, showBottle }: { events: Event[]; users: User[]; showBottle?: boolean }) {
  if (!events.length) return <p className="muted">Nothing yet.</p>;
  return (
    <ul className="events">
      {events.map((e) => (
        <li key={e.id}>
          <Avatar user={users.find((u) => u.id === e.user_id) ?? (e.user_name ? { name: e.user_name, colour: "#4a3d5a" } : null)} size={24} />
          <div>
            <strong>{e.user_name || "Someone"}</strong> {VERB[e.action]}{" "}
            {showBottle && (e.bottle_id ? <a href={`#/b/${e.bottle_id}`}>{e.bottle_name}</a> : <span>{e.bottle_name}</span>)}
            {e.detail && <span className="muted"> · {e.detail}</span>}
          </div>
          <time className="muted small">{ago(e.created_at)}</time>
        </li>
      ))}
    </ul>
  );
}

export function Activity({ users }: Shared) {
  const [events, setEvents] = useState<Event[] | null>(null);
  useEffect(() => {
    api.events().then(setEvents).catch(() => setEvents([]));
  }, []);
  return (
    <>
      <header className="masthead"><h1>Household activity</h1></header>
      {events ? <section className="section"><EventList events={events} users={users} showBottle /></section> : <p className="muted">Loading…</p>}
    </>
  );
}
