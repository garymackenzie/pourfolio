import { useEffect, useRef, useState } from "react";
import { api, type BackupStatus, type RestoreResult } from "./api";
import type { Shared } from "./App";
import type { AiUsageSummary, RereadPlan, StorageUse, UpdateCheck } from "../../shared/types";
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
        <p className="muted small">Each person keeps their own ratings, and the history shows who added, moved and opened what. Switch any time from the corner of the screen.</p>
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

      <AiKey state={state} refresh={refresh} />

      <Section title="Version">
        <p>
          Running build <code>{state.version.slice(0, 7)}</code>
          {state.built ? `, built ${when(state.built)}` : ""}.
        </p>
        <UpdateStatus running={state.version} />
        <p className="muted small">
          If an updater such as Watchtower is set up (see the README), new versions install themselves a few minutes after they are
          released, and the cellar is backed up first whenever an update changes the database.
        </p>
        {state.tls.mode !== "off" && (
          <p>
            HTTPS certificate{state.tls.name ? <> for <code>{state.tls.name}</code></> : null}
            {state.tls.valid_until ? `, valid until ${new Date(state.tls.valid_until).toLocaleDateString()}` : ""}.{" "}
            {state.tls.mode === "letsencrypt" ? "It is from Let's Encrypt and renews itself a month before then." : "It is the one supplied to the server."}
          </p>
        )}
        {state.tls.problem && <ErrorNote>{state.tls.problem}</ErrorNote>}
        {state.signInRequired && (
          <button className="btn" onClick={() => api.signOut().then(() => location.reload())}>Sign out on this device</button>
        )}
      </Section>

      {state.aiEnabled && <Reread refresh={refresh} />}

      <Backups bottles={bottles.length} refresh={refresh} />

      <Storage />
    </>
  );
}

/** Whether this is the newest version: checked when Settings opens, and again on request. */
function UpdateStatus({ running }: { running: string }) {
  const [check, setCheck] = useState<UpdateCheck | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = (fresh: boolean) => {
    setBusy(true);
    api.updateCheck(fresh).then(setCheck, () => setCheck(null)).finally(() => setBusy(false));
  };
  useEffect(() => ask(false), [running]);
  return (
    <p className={check?.status === "behind" ? "note" : undefined}>
      {!check && (busy ? "Checking for a newer version…" : "")}
      {check?.status === "latest" && "This is the latest version."}
      {check?.status === "behind" && check.latest && (
        <>
          A newer version is out: <code>{check.latest.version.slice(0, 7)}</code>, released {when(check.latest.released_at)} ({check.latest.title}).
          Its image is ready a few minutes after that.
        </>
      )}
      {check?.status === "unknown" && check.reason}{" "}
      {check && <span className="muted small">Checked {when(check.checked_at)}. </span>}
      <button className="link" disabled={busy} onClick={() => ask(true)}>{busy ? "Checking…" : "Check now"}</button>
    </p>
  );
}

const KIND_NAMES: Record<AiUsageSummary["kind"], string> = { scan: "Label scans", research: "Bottle research", sommelier: "Sommelier questions", order: "Order advice", insights: "Weekly ideas" };

/** What the last 30 days of scanning and research used, so the cost is no surprise. */
function AiUsageTable() {
  const [rows, setRows] = useState<AiUsageSummary[] | null>(null);
  useEffect(() => {
    api.aiUsage().then(setRows, () => setRows([]));
  }, []);
  if (!rows?.length) return null;
  const usd = (n: number | null) => (n == null ? "–" : n < 0.005 ? "<$0.01" : `$${n.toFixed(2)}`);
  const known = rows.every((r) => r.est_usd != null);
  const total = rows.reduce((n, r) => n + (r.est_usd ?? 0), 0);
  return (
    <>
      <table className="usage">
        <caption>Last 30 days</caption>
        <thead>
          <tr><th>Use</th><th>Calls</th><th>Tokens in / out</th><th>Searches</th><th>Est. cost</th><th>Each</th></tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.kind + r.model}>
              <td>{KIND_NAMES[r.kind] ?? r.kind}</td>
              <td>{r.calls}</td>
              <td>{(r.input_tokens + r.cache_write_tokens + r.cache_read_tokens).toLocaleString()} / {r.output_tokens.toLocaleString()}</td>
              <td>{r.searches}</td>
              <td>{usd(r.est_usd)}</td>
              <td>{usd(r.est_usd == null ? null : r.est_usd / r.calls)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        {known ? `About ${usd(total)} in all. ` : ""}Estimated from token counts at list prices; the Anthropic Console has the actual bill.
      </p>
    </>
  );
}

/** Where the Anthropic API key is entered, checked and removed. */
function AiKey({ state, refresh }: { state: Shared["state"]; refresh: () => Promise<void> }) {
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [note, setNote] = useState("");
  const { source, hint } = state.aiKey;
  const act = async (fn: () => Promise<string>) => {
    setBusy(true);
    setError("");
    setNote("");
    try {
      setNote(await fn());
      setKey("");
      await refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Section title="Label scanning and research">
      {source === "none" ? (
        <p>
          Off. Add an Anthropic API key to scan labels, look up ratings and pairings, and ask the sommelier. Everything else works without
          one. Create a key at <a className="link" href="https://platform.claude.com" target="_blank" rel="noreferrer">platform.claude.com</a>.
        </p>
      ) : (
        <p>
          On, using <code>{state.model}</code> with the key ending <code>{hint.replace("…", "")}</code>
          {source === "environment" ? ", which comes from the server's environment" : ""}. Each bottle researched makes one web-search
          request to the Anthropic API, billed to that key.
        </p>
      )}
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          act(async () => ((await api.saveAiKey(key)).checked ? "Key saved and accepted by Anthropic." : "Key saved. Anthropic could not be reached to check it."));
        }}
      >
        <input
          type="password"
          autoComplete="off"
          aria-label="Anthropic API key"
          placeholder={source === "none" ? "Paste an API key (sk-ant-…)" : "Paste a different key to replace it"}
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <button className="btn primary" disabled={busy || !key.trim()}>{busy ? "Checking…" : "Save key"}</button>
      </form>
      {note && <p className="muted small">{note}</p>}
      <ErrorNote>{error}</ErrorNote>
      {source !== "none" && <AiUsageTable />}
      {source === "settings" && (
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => confirm("Remove the saved API key?") && act(async () => (await api.removeAiKey(), "Key removed."))}>
            Remove the saved key
          </button>
        </div>
      )}
      <p className="muted small">
        The key is kept on the server, is never shown again, and is left out of backups and exports, so re-enter it after restoring onto a new
        machine.
      </p>
    </Section>
  );
}

const KIND = { auto: "Automatic", manual: "Saved by hand", "before-restore": "Before a restore", "before-upgrade": "Before an update" };
const size = (n: number) => (n > 1_048_576 ? `${(n / 1_048_576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const when = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

/** What the cellar's data takes up on the server, largest first. */
function Storage() {
  const [use, setUse] = useState<StorageUse | null>(null);
  const [note, setNote] = useState("");
  const load = () => api.storage().then(setUse, () => setUse(null));
  useEffect(() => {
    load();
  }, []);
  const tidy = () =>
    api.removeUnusedPhotos().then((r) => {
      setNote(r.removed ? `Removed ${r.removed} (${size(r.bytes)}).` : "Nothing was removed: photos saved in the last hour are left alone in case a bottle is still being added.");
      return load();
    }, (e) => setNote((e as Error).message));
  if (!use) return null;
  const count = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const rows = [
    { name: "Backups", ...use.backups, detail: count(use.backups.files, "backup") },
    { name: "Photos", ...use.photos, detail: count(use.photos.files, "photo") },
    { name: "Database", ...use.database, detail: "Bottles, ratings, history and research" },
    { name: "Other", ...use.other, detail: "The saved API key and certificates" },
  ]
    .filter((r) => r.bytes > 0)
    .sort((a, b) => b.bytes - a.bytes);
  return (
    <Section title="Data store size">
      <p>
        <strong>{size(use.total)}</strong> on the server in all.
      </p>
      <ul className="storage">
        {rows.map((r) => (
          <li key={r.name}>
            <span className="what">{r.name}<small>{r.detail}</small></span>
            <span className="bar-track" aria-hidden="true"><i style={{ width: `${Math.max(2, (r.bytes / use.total) * 100)}%` }} /></span>
            <span className="how-much">{size(r.bytes)}</span>
          </li>
        ))}
      </ul>
      {use.photos.unused.files > 0 && (
        <p className="muted small">
          {count(use.photos.unused.files, "photo")} ({size(use.photos.unused.bytes)}) no longer {use.photos.unused.files === 1 ? "belongs" : "belong"} to any bottle, wish or scan.{" "}
          <button className="link" onClick={() => confirm("Delete the photos that nothing uses any more? Earlier backups still hold them.") && tidy()}>Remove them</button>
        </p>
      )}
      {note && <p className="muted small">{note}</p>}
      <p className="muted small">Each backup holds a full copy of the database and photos, so backups are usually the largest part.</p>
    </Section>
  );
}

function Backups({ bottles, refresh }: { bottles: number; refresh: () => Promise<void> }) {
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<RestoreResult | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const load = () => api.backups().then(setStatus).catch((e) => setError((e as Error).message));
  useEffect(() => {
    load();
  }, []);

  const run = async (label: string, fn: () => Promise<RestoreResult | unknown>, isRestore = false) => {
    setBusy(label);
    setError("");
    setDone(null);
    try {
      const result = await fn();
      if (isRestore) {
        setDone(result as RestoreResult);
        await refresh();
      }
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
    setBusy("");
  };
  const sure = (what: string) =>
    confirm(`Replace everything in Pourfolio with ${what}?\n\nThe cellar as it is now will be saved first as a "before a restore" backup, so you can undo this.`);
  const auto = status?.backups.find((b) => b.kind === "auto");

  return (
    <Section title="Backups">
      <p>
        {bottles} bottle record{bottles === 1 ? "" : "s"}. A backup is one zip file holding the whole cellar: every bottle, rating, the history,
        your fridge layouts and all the photos.
      </p>
      <div className="actions">
        <a className="btn primary" href="/api/backup">Download a backup</a>
        <button className="btn" disabled={!!busy} onClick={() => picker.current?.click()}>{busy === "file" ? "Restoring…" : "Restore from a file"}</button>
        <input
          ref={picker}
          type="file"
          accept=".zip,application/zip"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file && sure(`the backup "${file.name}"`)) run("file", () => api.restoreFile(file), true);
          }}
        />
      </div>
      {done && (
        <p className="note">
          Restored {done.bottles} bottle record{done.bottles === 1 ? "" : "s"} from the backup made {when(done.backup_made_at)}. What was here before is
          saved below as a "before a restore" backup.
        </p>
      )}
      <ErrorNote>{error}</ErrorNote>

      {status && (
        <>
          <p className="muted">
            Pourfolio also saves a backup by itself every {status.everyHours === 24 ? "day" : `${status.everyHours} hours`} and keeps the newest{" "}
            {status.keep}. {auto ? `The last one was ${when(auto.created_at)}.` : "The first is made shortly after you add a bottle."} They are stored
            on the server in <code>{status.dir}</code>.
          </p>
          {status.lastError && <ErrorNote>The last automatic backup failed: {status.lastError}</ErrorNote>}
          {status.backups.length > 0 && (
            <ul className="backups">
              {status.backups.map((b) => (
                <li key={b.name}>
                  <div>
                    <strong>{when(b.created_at)}</strong>
                    <span className="muted small"> · {KIND[b.kind]} · {size(b.size)}</span>
                  </div>
                  <span className="actions">
                    <a className="link" href={`/api/backups/${encodeURIComponent(b.name)}`}>Download</a>
                    <button className="link" disabled={!!busy} onClick={() => sure(`the backup from ${when(b.created_at)}`) && run(b.name, () => api.restoreSaved(b.name), true)}>
                      {busy === b.name ? "Restoring…" : "Restore"}
                    </button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="actions">
            <button className="btn" disabled={!!busy} onClick={() => run("now", api.backupNow)}>{busy === "now" ? "Saving…" : "Save a backup on the server now"}</button>
            <a className="link" href="/api/export">Download the data as JSON instead</a>
          </div>
          <p className="muted small">
            Backups kept on the server sit on the same disk as the cellar itself. To survive that disk failing, download one now and then, or
            point the backup folder at another drive (see the README).
          </p>
        </>
      )}
    </Section>
  );
}

type Scope = "other" | "gaps" | "all";
const SCOPE_NAMES: Record<Scope, string> = { gaps: "Missing details", other: "Kind “Other”", all: "All" };

/** Go back over the label photos of bottles already saved, to fill in what the app has since learned to record. */
function Reread({ refresh }: { refresh: () => Promise<void> }) {
  const [plan, setPlan] = useState<RereadPlan | null>(null);
  const [scope, setScope] = useState<Scope>("gaps");
  const [research, setResearch] = useState(true);
  const [sure, setSure] = useState(false);
  const [error, setError] = useState("");
  const load = () => api.rereadPlan().then(setPlan, () => {});
  const running = plan?.job?.running ?? false;
  useEffect(() => {
    load();
  }, []);
  // While a run is going, follow it; when it ends, show the bottles as they now are.
  useEffect(() => {
    if (!running) return;
    const t = setInterval(load, 3000);
    return () => {
      clearInterval(t);
      refresh();
    };
  }, [running]);

  if (!plan) return null;
  const n = plan.counts[scope];
  const skipped = plan.without_photo[scope];
  const job = plan.job;
  const cost = plan.est_usd_each != null && n ? ` Going by recent label readings, about $${(plan.est_usd_each * n).toFixed(2)} of API credit.` : "";
  const start = async () => {
    setError("");
    setSure(false);
    try {
      await api.reread(scope, research);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  return (
    <Section title="Re-read labels">
      <p className="muted">
        When Pourfolio learns to record something new, such as a spirit's age and cask, this goes back over the label photos of bottles you already have and
        fills in what is missing. Nothing you entered is overwritten: it only fills empty details, and gives a kind to bottles filed under "Other".
      </p>
      {running && job ? (
        <>
          <p className="note busy" role="status">Reading labels: {job.done} of {job.total} done.</p>
          <button className="btn" onClick={() => api.stopReread().then(load)}>Stop</button>
        </>
      ) : (
        <>
          <div className="segmented" role="radiogroup" aria-label="Which bottles">
            {(Object.keys(SCOPE_NAMES) as Scope[]).map((s) => (
              <button key={s} role="radio" aria-checked={scope === s} className={scope === s ? "on" : ""} onClick={() => { setScope(s); setSure(false); }}>
                {SCOPE_NAMES[s]} ({plan.counts[s]})
              </button>
            ))}
          </div>
          {skipped > 0 && <p className="muted small">{skipped} more {skipped === 1 ? "has" : "have"} no label photo, so cannot be re-read.</p>}
          <label className="check">
            <input type="checkbox" checked={research} onChange={(e) => setResearch(e.target.checked)} />
            <span>Look up ratings and prices again for any whose kind changes</span>
          </label>
          {sure ? (
            <div className="note">
              <p>Re-read the labels of {n} bottle{n === 1 ? "" : "s"}?{cost}</p>
              <p className="wish-actions">
                <button className="btn primary" onClick={start}>Yes, re-read</button>
                <button className="btn" onClick={() => setSure(false)}>Cancel</button>
              </p>
            </div>
          ) : (
            <button className="btn" disabled={!n} onClick={() => setSure(true)}>Re-read {n} bottle{n === 1 ? "" : "s"}</button>
          )}
        </>
      )}
      <ErrorNote>{error}</ErrorNote>
      {job && !running && (
        <div className="reread-result">
          <p>
            {job.stopped ? "Stopped after" : "Finished:"} {job.done} of {job.total} read, {job.changed.length} updated
            {job.failed ? `, ${job.failed} could not be read` : ""}.
          </p>
          {job.failed > 0 && <ErrorNote>{job.error}</ErrorNote>}
          {job.changed.length > 0 && (
            <ul className="plain">
              {job.changed.map((c) => (
                <li key={c.bottle_id}><a href={`#/bottle/${c.bottle_id}`}>{c.name}</a> <span className="muted small">· {c.what.join(", ")}</span></li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Section>
  );
}
