"use client";

import { useCallback, useEffect, useState } from "react";

// The back office (docs/BACK-OFFICE.md): the Orchestra team's own place, separate from the banks' support console.
// Step 1: its own sign-in (the first Owner is created by a Demo bank operations admin signed in to the console), the
// Orchestra team's accounts and roles, and the access log. Clients and their figures come in the next steps.

interface Me { id: string; name: string; email: string; role: string; roleName: string; must_change: boolean; can: Record<string, boolean> }
interface Member { id: string; name: string; email: string; role: string; active: boolean; must_change: boolean; last_login_at: string | null }
interface Role { id: string; name: string; about: string }
interface LogRow { id: number; who: string; action: string; tenant: string | null; detail: string | null; at: string }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Never");

async function post(url: string, body: object, method = "POST") {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && j.ok !== false, j };
}

export default function BackOffice() {
  const [state, setState] = useState<{ me: Me | null; needsSetup: boolean; consoleAdmin: string | null } | null>(null);
  const load = useCallback(async () => {
    const j = await fetch("/api/back-office/auth", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    setState({ me: j.me ?? null, needsSetup: Boolean(j.needsSetup), consoleAdmin: j.consoleAdmin ?? null });
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!state) return null;
  if (!state.me) return <Outside needsSetup={state.needsSetup} consoleAdmin={state.consoleAdmin} onDone={load} />;
  if (state.me.must_change) return <Outside changePassword onDone={load} />;
  return <Inside me={state.me} onSignOut={load} />;
}

function Outside({ needsSetup, consoleAdmin, changePassword, onDone }: { needsSetup?: boolean; consoleAdmin?: string | null; changePassword?: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [next, setNext] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const out = changePassword
      ? await post("/api/back-office/auth", { action: "password", current: password, next })
      : await post("/api/back-office/auth", needsSetup ? { action: "setup", name, email, password } : { action: "signin", email, password });
    setBusy(false);
    if (!out.ok) { setError(out.j.error ?? "That didn't work. Try again."); return; }
    onDone();
  }
  return (
    <div className="login-page">
      <div className="banner" role="note">Prototype - simulated data</div>
      <div className="login-stage">
        <form className="login-card panel" onSubmit={submit}>
          <div className="wordmark">Orchestra <span>back office</span></div>
          {changePassword ? (
            <p className="label">Choose your own password to replace the temporary one.</p>
          ) : needsSetup && !consoleAdmin ? (
            <>
              <p className="label">The back office isn&apos;t set up yet. Its first Owner is created by an operations admin of the Demo bank.</p>
              <ol className="dev-list">
                <li>Sign in to the support console as an operations admin of the Demo bank.</li>
                <li>Come back to this page in the same browser.</li>
              </ol>
              <a className="btn btn-primary" href="/signin?next=/back-office">Sign in to the console</a>
            </>
          ) : needsSetup ? (
            <p className="label">Set up the back office: create its first Owner (you are signed in to the console as {consoleAdmin}). This is a separate account, only for the Orchestra team.</p>
          ) : (
            <p className="label">Sign in to the back office. It is for the Orchestra team only, with its own accounts.</p>
          )}
          {needsSetup && consoleAdmin && (
            <input className="filter-input" autoComplete="name" placeholder="Your name" aria-label="Your name" value={name} onChange={(e) => setName(e.target.value)} />
          )}
          {!changePassword && (!needsSetup || consoleAdmin) && (
            <input className="filter-input" type="email" autoComplete="username" placeholder="Email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
          )}
          {(changePassword || !needsSetup || consoleAdmin) && (
            <input className="filter-input" type="password" autoComplete={needsSetup ? "new-password" : "current-password"} aria-label={changePassword ? "Temporary password" : "Password"}
              placeholder={changePassword ? "Temporary password" : needsSetup ? "Choose a password (10+ characters, with a number)" : "Password"} value={password} onChange={(e) => setPassword(e.target.value)} />
          )}
          {changePassword && (
            <input className="filter-input" type="password" autoComplete="new-password" aria-label="New password" placeholder="New password (10+ characters, with a number)" value={next} onChange={(e) => setNext(e.target.value)} />
          )}
          {error && <div className="case-error" role="alert">{error}</div>}
          {(changePassword || !needsSetup || consoleAdmin) && (
            <button className="btn btn-primary" type="submit" disabled={busy || !password || (changePassword ? !next : !email || (needsSetup && !name))}>
              {busy ? "Checking…" : changePassword ? "Save my password" : needsSetup ? "Create the first Owner and sign in" : "Sign in"}
            </button>
          )}
        </form>
      </div>
    </div>
  );
}

function Inside({ me, onSignOut }: { me: Me; onSignOut: () => void }) {
  const [team, setTeam] = useState<Member[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [log, setLog] = useState<LogRow[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support");
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    if (me.can.team_manage) {
      const j = await fetch("/api/back-office/team", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
      setTeam(j.team ?? []);
      setRoles(j.roles ?? []);
    }
    if (me.can.access_log_view) {
      const j = await fetch("/api/back-office/log", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
      setLog(j.log ?? []);
    }
  }, [me.can.team_manage, me.can.access_log_view]);
  useEffect(() => { load(); }, [load]);
  async function act(url: string, body: object, method: string, done: (j: Record<string, unknown>) => void) {
    setErr(null);
    setMsg(null);
    const out = await post(url, body, method);
    if (!out.ok) { setErr(out.j.error ?? out.j.message ?? "That didn't go through."); return; }
    done(out.j);
    await load();
  }
  return (
    <div className="bo-page">
      <div className="banner" role="note">Prototype - simulated data</div>
      <header className="bo-head">
        <div className="wordmark">Orchestra <span>back office</span></div>
        <div className="bo-who">
          <span>{me.name}</span><span className="tag">{me.roleName}</span>
          <button className="btn" onClick={async () => { await post("/api/back-office/auth", { action: "signout" }); onSignOut(); }}>Sign out</button>
        </div>
      </header>
      <main className="dev-body">
        <p className="label">The Orchestra team&apos;s own place to set up clients and watch over them. Clients, onboarding and their figures arrive in the next steps.</p>
        {err && <div className="case-error" role="alert">{err}</div>}
        {msg && <div className="label" role="status">{msg}</div>}

        {me.can.team_manage && (
          <>
            <h3 className="dev-h">The Orchestra team</h3>
            {secret && (
              <div className="temp-pw" role="status">
                <div className="temp-pw-text">
                  <strong>Temporary password for {secret.who}</strong>
                  <span className="label">Shown once. Send it privately; they choose their own when they sign in.</span>
                </div>
                <code className="temp-pw-code">{secret.password}</code>
                <button className="btn" onClick={() => navigator.clipboard?.writeText(secret.password).catch(() => {})}>Copy</button>
                <button className="copy" onClick={() => setSecret(null)}>Done</button>
              </div>
            )}
            <form className="dev-row" onSubmit={(e) => { e.preventDefault(); void act("/api/back-office/team", { name, email, role }, "POST", (j) => { setSecret({ who: name, password: String(j.tempPassword) }); setName(""); setEmail(""); }); }}>
              <input className="filter-input dev-input" placeholder="Name" aria-label="Name" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="filter-input dev-input" type="email" placeholder="Email" aria-label="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <select className="team-select" aria-label="Role" value={role} onChange={(e) => setRole(e.target.value)}>
                {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <button className="btn btn-primary" type="submit" disabled={!name.trim() || !email.trim()}>Add</button>
            </form>
            <div className="bo-wrap">
              <table className="bo-table">
                <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Last sign-in</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {team.map((m) => (
                    <tr key={m.id}>
                      <td>{m.name}{m.id === me.id ? " (you)" : ""} {!m.active ? <span className="tag tag-declined">Off</span> : m.must_change ? <span className="tag tag-pending">Temporary password</span> : null}</td>
                      <td>{m.email}</td>
                      <td>
                        <select className="team-select" aria-label={`Role for ${m.name}`} value={m.role} disabled={m.id === me.id}
                          onChange={(e) => act(`/api/back-office/team/${m.id}`, { role: e.target.value }, "PATCH", () => setMsg(`Role changed for ${m.name}.`))}>
                          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                      </td>
                      <td>{when(m.last_login_at)}</td>
                      <td className="bo-actions">
                        {m.id !== me.id && <button className="btn" onClick={() => act(`/api/back-office/team/${m.id}`, { reset: true }, "PATCH", (j) => setSecret({ who: m.name, password: String(j.tempPassword) }))}>Reset password</button>}
                        {m.id !== me.id && <button className="btn" onClick={() => act(`/api/back-office/team/${m.id}`, { active: !m.active }, "PATCH", () => setMsg(`${m.name} switched ${m.active ? "off" : "on"}.`))}>{m.active ? "Switch off" : "Switch on"}</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <h3 className="dev-h">What each role can do</h3>
            <dl className="summary">{roles.map((r) => <div key={r.id}><dt>{r.name}</dt><dd>{r.about}</dd></div>)}</dl>
          </>
        )}

        {me.can.access_log_view && (
          <>
            <h3 className="dev-h">Access log</h3>
            <p className="label">Everything the Orchestra team does here: sign-ins, team changes and, from the next steps, every client page opened.</p>
            <div className="bo-wrap">
              <table className="bo-table">
                <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Client</th><th scope="col">Detail</th></tr></thead>
                <tbody>
                  {log.map((l) => (
                    <tr key={l.id}><td>{when(l.at)}</td><td>{l.who}</td><td>{l.action}</td><td>{l.tenant ?? "—"}</td><td>{l.detail ?? ""}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
        {!me.can.team_manage && <p className="label">Signed in as {me.roleName}. Clients and their figures arrive in the next steps.</p>}
      </main>
    </div>
  );
}
