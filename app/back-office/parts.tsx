"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { LogoMark } from "../components/Logo";
import { AuthMessage, AuthShell } from "../components/AuthShell";
import { CompanyForm, type Checks } from "../components/CompanyForm";

// The back office (docs/BACK-OFFICE.md): the Orkestra team's own place, separate from the banks' support console. Its
// sign-in and frame (BackOfficeShell, from app/back-office/layout.tsx) and the sections its pages show (Dec 1, Tomi: one page
// per section instead of all on one).
// Step 1: its own sign-in (the first Owner is created by a Demo bank operations admin signed in to the console), the
// Orkestra team's accounts and roles, and the access log. Step 2: clients (list, page, add, edit, pause, resume).

interface Me { id: string; name: string; email: string; role: string; roleName: string; must_change: boolean; needs_two_factor?: boolean; can: Record<string, boolean> }
interface Member { id: string; name: string; email: string; role: string; active: boolean; must_change: boolean; two_factor?: boolean; last_login_at: string | null }
interface Role { id: string; name: string; about: string }
interface LogRow { id: number; who: string; action: string; tenant: string | null; detail: string | null; at: string }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Never");

async function post(url: string, body: object, method = "POST") {
  const r = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  return { ok: r.ok && j.ok !== false, j };
}

export function BackOfficeShell({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<{ me: Me | null; needsSetup: boolean; consoleAdmin: string | null; owners: Owner[]; copy?: boolean } | null>(null);
  const load = useCallback(async () => {
    const j = await fetch("/api/back-office/auth", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    setState({ me: j.me ?? null, needsSetup: Boolean(j.needsSetup), consoleAdmin: j.consoleAdmin ?? null, owners: j.owners ?? [], copy: j.error === "not_in_copy" });
  }, []);
  useEffect(() => { load(); }, [load]);
  if (!state) return null;
  if (state.copy) {
    return (
      <AuthShell product="Back office">
        <AuthMessage title="Not on a dedicated copy">This is a dedicated copy for one institution. The back office lives only on the shared Orkestra platform.</AuthMessage>
      </AuthShell>
    );
  }
  if (!state.me) return <Outside needsSetup={state.needsSetup} consoleAdmin={state.consoleAdmin} owners={state.owners} onDone={load} />;
  if (state.me.must_change) return <Outside changePassword onDone={load} />;
  // Two-factor is required for every Orkestra team account (Dec 5): until it's on, only the set-up screen.
  if (state.me.needs_two_factor) return <SetUpTwoFactor me={state.me} onDone={load} />;
  return <Shell me={state.me} onSignOut={load}>{children}</Shell>;
}

interface Owner { id: string; label: string }

function Outside({ needsSetup, consoleAdmin, owners = [], changePassword, onDone }: { needsSetup?: boolean; consoleAdmin?: string | null; owners?: Owner[]; changePassword?: boolean; onDone: () => void }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [next, setNext] = useState("");
  const [owner, setOwner] = useState(owners[0]?.id ?? "");
  // An Owner who forgot their password: reset by a Demo bank operations admin signed in to the console (Dec 3).
  const [recover, setRecover] = useState(() => typeof window !== "undefined" && new URLSearchParams(window.location.search).has("reset"));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Two-factor (Dec 5): after the right password, the code from the authenticator app.
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState("");
  async function submitCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const out = await post("/api/back-office/auth", { action: "code", ticket, code });
    setBusy(false);
    if (!out.ok) {
      setError(out.j.error ?? "That didn't work. Try again.");
      if (out.j.again) { setTicket(null); setCode(""); }
      return;
    }
    // Signed in with a recovery code: say how many are left on Your account.
    if (typeof out.j.recoveryLeft === "number") { window.location.assign(`/back-office/account?recovery=${out.j.recoveryLeft}`); return; }
    onDone();
  }
  if (ticket) {
    return (
      <AuthShell product="Back office" aside={<button type="button" className="auth-link" onClick={() => { setTicket(null); setCode(""); setError(null); }}>Back to sign in</button>}>
        <form className="auth-card" onSubmit={submitCode} noValidate>
          <h1 className="auth-title">Enter your code</h1>
          <p className="auth-lead">Open your authenticator app and type the 6-digit code for the Orkestra back office.</p>
          <div className="auth-field">
            <label htmlFor="bo-code">Code</label>
            <input id="bo-code" inputMode="text" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="123 456" />
            <span className="auth-hint">No phone? Type one of your recovery codes instead.</span>
          </div>
          {error && <div className="auth-error" role="alert">{error}</div>}
          <button className="auth-submit" type="submit" disabled={busy || code.trim().length < 6}>{busy ? "Checking…" : "Continue"}</button>
          <p className="auth-note">Lost your phone and your recovery codes? Ask an Owner or Admin to reset your two-factor on the Team page.</p>
        </form>
      </AuthShell>
    );
  }
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const out = changePassword
      ? await post("/api/back-office/auth", { action: "password", current: password, next })
      : recover
        ? await post("/api/back-office/auth", { action: "recover", owner: owner || owners[0]?.id, password })
        : await post("/api/back-office/auth", needsSetup ? { action: "setup", name, email, password } : { action: "signin", email, password });
    setBusy(false);
    if (!out.ok) { setError(out.j.error ?? "That didn't work. Try again."); return; }
    if (out.j.twoFactor && out.j.ticket) { setTicket(String(out.j.ticket)); setPassword(""); return; }
    onDone();
  }
  const notSetUp = needsSetup && !consoleAdmin;
  const recovering = recover && !changePassword && !needsSetup;
  const needConsole = (needsSetup || recovering) && !consoleAdmin;
  const noOwner = recovering && Boolean(consoleAdmin) && owners.length === 0;
  const title = changePassword ? "Choose a new password" : notSetUp ? "The back office isn’t set up yet" : needsSetup ? "Set up the back office"
    : recovering ? "Reset an Owner’s password" : "Sign in to the back office";
  const back = <button type="button" className="auth-link" onClick={() => { setRecover(false); setError(null); setPassword(""); }}>Back to sign in</button>;
  return (
    <AuthShell product="Back office" aside={changePassword || needConsole ? (recovering ? back : undefined) : recovering ? back : "For the Orkestra team only, with its own accounts."}>
      <form className="auth-card" onSubmit={submit} noValidate>
        <h1 className="auth-title">{title}</h1>
        {changePassword ? (
          <p className="auth-lead">Replace the temporary password with one of your own.</p>
        ) : needConsole ? (
          <>
            <p className="auth-lead">{recovering ? "You reset your own Owner password while signed in to the console as an operations admin of the Demo bank, with the same email." : "Its first Owner is created by an operations admin of the Demo bank."}</p>
            <ol className="auth-steps">
              <li>Sign in to the support console as an operations admin of the Demo bank{recovering ? ", with the same email as your back-office account" : ""}.</li>
              <li>Come back to this page in the same browser.</li>
            </ol>
            <a className="auth-submit auth-submit-link" href={recovering ? "/signin?next=%2Fback-office%3Freset" : "/signin?next=/back-office"}>Sign in to the console</a>
          </>
        ) : needsSetup ? (
          <p className="auth-lead">Create its first Owner. You&apos;re signed in to the console as {consoleAdmin}; this is a separate account, only for the Orkestra team.</p>
        ) : recovering ? (
          owners.length ? (
            <p className="auth-lead">You&apos;re signed in to the console as {consoleAdmin}. Choose a new password for your Owner account; its other sessions end and you&apos;re signed in.</p>
          ) : (
            <p className="auth-lead">You&apos;re signed in to the console as {consoleAdmin}, but no back-office Owner has the same email. Only the Owner with your console email can be reset here; anyone else is reset by an Owner on the back office's Team page.</p>
          )
        ) : null}
        {needsSetup && consoleAdmin && (
          <div className="auth-field">
            <label htmlFor="bo-name">Your name</label>
            <input id="bo-name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        )}
        {recovering && consoleAdmin && owners.length > 0 && (
          <div className="auth-field">
            <label htmlFor="bo-owner">Owner</label>
            <select id="bo-owner" value={owner || owners[0]?.id || ""} onChange={(e) => setOwner(e.target.value)}>
              {owners.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </div>
        )}
        {!changePassword && !needConsole && !recovering && (
          <div className="auth-field">
            <label htmlFor="bo-email">Email</label>
            <input id="bo-email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
        )}
        {!needConsole && !noOwner && (
          <div className="auth-field">
            <div className="auth-label-row">
              <label htmlFor="bo-password">{changePassword ? "Temporary password" : needsSetup ? "Choose a password" : recovering ? "New password" : "Password"}</label>
              {!changePassword && !needsSetup && !recovering && <button type="button" className="auth-link" onClick={() => { setRecover(true); setError(null); setPassword(""); }}>Forgot your password?</button>}
            </div>
            <input id="bo-password" type="password" autoComplete={needsSetup || recovering ? "new-password" : "current-password"} autoFocus={changePassword || recovering} value={password} onChange={(e) => setPassword(e.target.value)} />
            {(needsSetup || recovering) && <span className="auth-hint">At least 10 characters, with a number.</span>}
          </div>
        )}
        {changePassword && (
          <div className="auth-field">
            <label htmlFor="bo-next">New password</label>
            <input id="bo-next" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
            <span className="auth-hint">At least 10 characters, with a number.</span>
          </div>
        )}
        {error && <div className="auth-error" role="alert">{error}</div>}
        {!needConsole && !noOwner && (
          <button className="auth-submit" type="submit" disabled={busy || !password || (changePassword ? !next : recovering ? owners.length === 0 : !email || (needsSetup && !name))}>
            {busy ? "Checking…" : changePassword ? "Save my password" : needsSetup ? "Create the first Owner and sign in" : recovering ? "Set the new password and sign in" : "Sign in"}
          </button>
        )}
      </form>
    </AuthShell>
  );
}

/** The back office's frame for a signed-in member of the Orkestra team: the header, the menu (only the pages their role
 * may open) and the page. */
function Shell({ me, onSignOut, children }: { me: Me; onSignOut: () => void; children: React.ReactNode }) {
  const path = usePathname();
  const pages = NAV.filter((n) => me.can[n.perm]);
  // Someone whose role doesn't include this page goes to the first page it does (Finance: Usage and billing).
  useEffect(() => {
    const here = NAV.find((n) => n.href === path);
    if (here && !me.can[here.perm] && pages[0]) window.location.replace(pages[0].href);
  }, [path, me, pages]);
  return (
    <div className="bo-page">
      <header className="bo-head">
        <div className="wordmark"><LogoMark />Orkestra <span>back office</span></div>
        <div className="bo-who">
          <Link href="/back-office/account" className="bo-me">{me.name}</Link><span className="tag">{me.roleName}</span>
          <button className="btn" onClick={async () => { await post("/api/back-office/auth", { action: "signout" }); onSignOut(); }}>Sign out</button>
        </div>
      </header>
      <div className="bo-shell">
        <nav className="bo-nav" aria-label="Back office">
          {pages.map((n) => <Link key={n.href} href={n.href} className="bo-nav-link" aria-current={path === n.href ? "page" : undefined}>{n.label}</Link>)}
        </nav>
        <main className="dev-body bo-main">
          <MeCtx.Provider value={me}>{children}</MeCtx.Provider>
        </main>
      </div>
    </div>
  );
}

const NAV: { href: string; label: string; perm: string }[] = [
  { href: "/back-office", label: "Overview", perm: "clients_view" },
  { href: "/back-office/clients", label: "Clients", perm: "clients_view" },
  { href: "/back-office/insights", label: "Insights", perm: "insights_view" },
  { href: "/back-office/evals", label: "Evals", perm: "evals_view" },
  { href: "/back-office/checks", label: "Company checks", perm: "company_checks_view" },
  { href: "/back-office/billing", label: "Usage and billing", perm: "billing_view" },
  { href: "/back-office/team", label: "Team", perm: "team_manage" },
  { href: "/back-office/access-log", label: "Access log", perm: "access_log_view" },
];

const MeCtx = createContext<Me | null>(null);
/** The signed-in member of the Orkestra team (inside the back office's frame). */
export function useMe(): Me {
  const me = useContext(MeCtx);
  if (!me) throw new Error("useMe outside the back office");
  return me;
}

/** The Orkestra team's accounts and what each role can do (Owners and Admins). */
export function TeamSection() {
  const me = useMe();
  const [team, setTeam] = useState<Member[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support");
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const j = await fetch("/api/back-office/team", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    setTeam(j.team ?? []);
    setRoles(j.roles ?? []);
  }, []);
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
    <>
      {err && <div className="case-error" role="alert">{err}</div>}
      {msg && <div className="label" role="status">{msg}</div>}
            <h2 className="bo-title">The Orkestra team</h2>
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
                {roles.filter((r) => r.id !== "owner" || me.can.owners_manage).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
              <button className="btn btn-primary" type="submit" disabled={!name.trim() || !email.trim()}>Add</button>
            </form>
            <div className="bo-wrap">
              <table className="bo-table">
                <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Last sign-in</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
                <tbody>
                  {team.map((m) => { const locked = m.id === me.id || (m.role === "owner" && !me.can.owners_manage); return (
                    <tr key={m.id}>
                      <td>{m.name}{m.id === me.id ? " (you)" : ""} {!m.active ? <span className="tag tag-declined">Off</span> : m.must_change ? <span className="tag tag-pending">Temporary password</span> : !m.two_factor ? <span className="tag tag-pending">Two-factor not set up</span> : null}</td>
                      <td>{m.email}</td>
                      <td>
                        <select className="team-select" aria-label={`Role for ${m.name}`} value={m.role} disabled={locked}
                          onChange={(e) => act(`/api/back-office/team/${m.id}`, { role: e.target.value }, "PATCH", () => setMsg(`Role changed for ${m.name}.`))}>
                          {roles.filter((r) => r.id !== "owner" || me.can.owners_manage || m.role === "owner").map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                        </select>
                      </td>
                      <td>{when(m.last_login_at)}</td>
                      <td className="bo-actions">
                        {!locked && <button className="btn" onClick={() => act(`/api/back-office/team/${m.id}`, { reset: true }, "PATCH", (j) => setSecret({ who: m.name, password: String(j.tempPassword) }))}>Reset password</button>}
                        {!locked && m.two_factor && <button className="btn" onClick={() => { if (window.confirm(`Reset ${m.name}'s two-factor? They're signed out and set it up again with their phone at their next sign-in.`)) void act(`/api/back-office/team/${m.id}`, { resetTwoFactor: true }, "PATCH", () => setMsg(`${m.name}'s two-factor was reset. They set it up again at their next sign-in.`)); }}>Reset two-factor</button>}
                        {!locked && <button className="btn" onClick={() => act(`/api/back-office/team/${m.id}`, { active: !m.active }, "PATCH", () => setMsg(`${m.name} switched ${m.active ? "off" : "on"}.`))}>{m.active ? "Switch off" : "Switch on"}</button>}
                      </td>
                    </tr>
                  ); })}
                </tbody>
              </table>
            </div>
            {!me.can.owners_manage && <p className="label">Only an Owner can make someone an Owner or change an Owner&apos;s account.</p>}
            <h3 className="dev-h">What each role can do</h3>
            <dl className="summary">{roles.map((r) => <div key={r.id}><dt>{r.name}</dt><dd>{r.about}</dd></div>)}</dl>
    </>
  );
}

/** Everything the Orkestra team does in the back office (Owners and Admins). */
export function AccessLogSection() {
  const [log, setLog] = useState<LogRow[]>([]);
  useEffect(() => { fetch("/api/back-office/log", { cache: "no-store" }).then((r) => r.json()).then((j) => setLog(j.log ?? [])).catch(() => {}); }, []);
  return (
    <>
            <h2 className="bo-title">Access log</h2>
            <p className="label">Everything the Orkestra team does here: sign-ins, team changes, every client page opened and every change to a client.</p>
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
  );
}

interface Client {
  id: string; name: string; address?: string | null; website?: string | null; kind: string; hosting: string; status: string; plan: string | null; markets: string[];
  country: string | null; currency: string;
  data_region: string | null; reported_region: string | null;
  use_case: string | null; lines: string[] | null; checks: string | null; checks_by: string | null; checks_at: string | null;
  created_at: string; created_by: string | null; paused_at: string | null; paused_by: string | null; pause_reason: string | null;
  team: number; bank: "own" | "demo" | "none"; last_activity: string | null;
  hosting_fee: number | null; report_at: string | null;
}
interface Opt { id: string; name: string }

const USE_CASE_NAME: Record<string, string> = { payments_banking: "Payments and banking", telco: "Telcos and ISPs", insurance: "Insurance", commerce: "Online commerce", gaming: "Gaming and prediction markets" };
/** What a client does: its use case, and for payments and banking its kind (Part C step 1). */
const whatItDoes = (c: { use_case: string | null; kind: string }, kindName: (k: string) => string) =>
  `${USE_CASE_NAME[c.use_case ?? "payments_banking"] ?? c.use_case}${(c.use_case ?? "payments_banking") === "payments_banking" && c.kind !== "other" ? ` · ${kindName(c.kind)}` : ""}`;

/** The use case, then the kind of institution only for payments and banking (any other use case is kind "other"). */
function UseCasePick({ useCase, setUseCase, kind, setKind, kinds, offered = [], lines, setLines }: { useCase: string; setUseCase: (v: string) => void; kind: string; setKind: (v: string) => void; kinds: Opt[];
  offered?: Opt[]; lines?: string[]; setLines?: (v: string[]) => void }) {
  return (
    <>
      <label><span className="label">Use case</span>
        <select className="team-select" value={useCase} onChange={(e) => { setUseCase(e.target.value); if (e.target.value === "payments_banking" && kind === "other") setKind("bank"); }}>
          {Object.entries(USE_CASE_NAME).map(([id, n]) => <option key={id} value={id}>{n}</option>)}
        </select></label>
      {useCase === "payments_banking" && <label><span className="label">Kind</span>
        <select className="team-select" value={kind} onChange={(e) => setKind(e.target.value)}>{kinds.filter((k) => k.id !== "other").map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}</select></label>}
      {offered.length > 0 && lines && setLines && <>
        <span className="label">Business lines (each brings its tools, rules and sample customers)</span>
        <div className="bo-checks" role="group" aria-label="Business lines">{offered.map((l) => (
          <label key={l.id} className="team-check"><input type="checkbox" checked={lines.includes(l.id)}
            onChange={() => setLines(lines.includes(l.id) ? lines.filter((x) => x !== l.id) : [...lines, l.id])} /> {l.name}</label>
        ))}</div>
      </>}
    </>
  );
}

const STATUS_TAG: Record<string, string> = { live: "tag-live", paused: "tag-declined", onboarding: "tag-pending", listening: "" };
const BANK: Record<Client["bank"], string> = { own: "Connected", demo: "Simulated bank (demo)", none: "Not connected" };

export function Clients({ canManage, canRead, onChange }: { canManage: boolean; canRead: boolean; onChange: () => void }) {
  const [clients, setClients] = useState<Client[]>([]);
  const [kinds, setKinds] = useState<Opt[]>([]);
  const [markets, setMarkets] = useState<Opt[]>([]);
  const [statuses, setStatuses] = useState<Record<string, string>>({});
  const [platformV, setPlatformV] = useState("");
  const [plans, setPlans] = useState<string[]>([]);
  const [regions, setRegions] = useState<Opt[]>([]);
  const [packs, setPacks] = useState<string[]>([]);
  const [lineOpts, setLineOpts] = useState<Record<string, Opt[]>>({});
  const [platformRegion, setPlatformRegion] = useState("");
  const [open, setOpen] = useState<Client | null>(null);
  const [openAct, setOpenAct] = useState<Act | null>(null);
  const [openIssues, setOpenIssues] = useState<IssueRow[]>([]);
  const [openCopy, setOpenCopy] = useState<CopyInfo | null>(null);
  const [adding, setAdding] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const j = await fetch("/api/back-office/clients", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    setClients(j.clients ?? []);
    setKinds(j.kinds ?? []);
    setMarkets(j.markets ?? []);
    setStatuses(j.statuses ?? {});
    setPlatformV(j.platformVersion ?? "");
    setPlans(j.plans ?? []);
    setRegions(j.regions ?? []);
    setPacks(j.packs ?? []);
    setLineOpts(j.lines ?? {});
    setPlatformRegion(j.platformRegion ?? "");
  }, []);
  useEffect(() => { load(); }, [load]);
  async function openClient(id: string) {
    setErr(null);
    const j = await fetch(`/api/back-office/clients/${encodeURIComponent(id)}`, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    if (j.client) { setOpen(j.client); setOpenAct(j.activity ?? null); setOpenIssues(j.issues ?? []); setOpenCopy(j.copy ?? null); setAdding(false); }
  }
  async function act(body: object, done: string) {
    if (!open) return;
    setErr(null);
    setMsg(null);
    const out = await post(`/api/back-office/clients/${encodeURIComponent(open.id)}`, body, "PATCH");
    if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return; }
    setMsg(done);
    await load();
    await openClient(open.id);
    onChange();
  }
  const kindName = (k: string) => kinds.find((x) => x.id === k)?.name ?? k;
  return (
    <>
      <div className="bo-row">
        <span className="label">Every institution on the platform. Select one to open its page.{platformV ? ` The platform runs version ${platformV}.` : ""}</span>
        {canManage && <button className="btn btn-primary" onClick={() => { setAdding(true); setOpen(null); setErr(null); }}>Add a client</button>}
      </div>
      <PlatformRegion regions={regions} value={platformRegion} canManage={canManage} onSaved={async (name) => { setErr(null); setMsg(`Recorded: the shared platform's data is stored in ${name}.`); await load(); }} onError={setErr} />
      {err && <div className="case-error" role="alert">{err}</div>}
      {msg && <div className="label" role="status">{msg}</div>}
      {adding && <AddClient kinds={kinds} lineOpts={lineOpts} markets={markets} plans={plans} regions={regions} onCancel={() => setAdding(false)}
        onAdded={async (id, name) => { setAdding(false); setMsg(`${name} added, with the standard rule set. Next: its onboarding.`); await load(); await openClient(id); onChange(); }} />}
      {open && <ClientPanel c={open} act0={openAct} issues={openIssues} copy={openCopy} canRead={canRead} canManage={canManage} kindName={kindName} statuses={statuses} kinds={kinds} markets={markets} plans={plans} regions={regions} platformRegion={platformRegion} packs={packs} lineOpts={lineOpts} onClose={() => setOpen(null)} act={act} onReload={async () => { await load(); await openClient(open.id); onChange(); }} />}
      <div className="bo-wrap">
        <table className="bo-table">
          <thead><tr><th scope="col">Client</th><th scope="col">Use case</th><th scope="col">Markets</th><th scope="col">Billed in</th><th scope="col">Status</th><th scope="col">Bank Connector</th><th scope="col">Team</th><th scope="col">Last activity</th></tr></thead>
          <tbody>
            {clients.map((c) => (
              <tr key={c.id} className={open?.id === c.id ? "bo-selected" : ""}>
                <td><button className="bo-link" onClick={() => openClient(c.id)}>{c.name}</button> <span className="label">{c.hosting === "dedicated" ? "dedicated" : ""}{c.checks === "pending" ? " · checks waiting" : ""}</span></td>
                <td>{whatItDoes(c, kindName)}</td>
                <td>{c.markets.join(", ") || "—"}</td>
                <td>{c.currency}{c.plan ? <span className="label"> · {c.plan}</span> : null}</td>
                <td><span className={`tag ${STATUS_TAG[c.status] ?? ""}`}>{statuses[c.status] ?? c.status}</span></td>
                <td>{BANK[c.bank]}</td>
                <td>{c.team}</td>
                <td>{when(c.last_activity)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Signups markets={markets} onCreated={async (id) => { await load(); await openClient(id); onChange(); }} />
    </>
  );
}

interface Waiting { id: number; company: string; market: string; use_case: string; name: string; email: string; practice: boolean; existing: boolean; created_at: string; expires_at: string }
interface SignupSettings { blockedDomains: string[]; perAddressPerHour: number; perHour: number }

/** Companies that signed up on Get started and haven't confirmed their email yet (lib/signup.ts), and the sign-up settings. */
function Signups({ markets, onCreated }: { markets: Opt[]; onCreated: (id: string) => void }) {
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const [settings, setSettings] = useState<SignupSettings | null>(null);
  const [canManage, setCanManage] = useState(false);
  const [domains, setDomains] = useState("");
  const [perAddress, setPerAddress] = useState("");
  const [perHour, setPerHour] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const load = useCallback(async () => {
    const j = await fetch("/api/back-office/signups", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (!j?.settings) return;
    setWaiting(j.waiting ?? []);
    setSettings(j.settings);
    setCanManage(Boolean(j.canManage));
    setDomains(j.settings.blockedDomains.join("\n"));
    setPerAddress(String(j.settings.perAddressPerHour));
    setPerHour(String(j.settings.perHour));
  }, []);
  useEffect(() => { load(); }, [load]);
  async function act(body: object, done: string) {
    setErr(null);
    setMsg(null);
    const out = await post("/api/back-office/signups", body);
    if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return null; }
    setMsg(done);
    await load();
    return out.j;
  }
  if (!settings) return null;
  const market = (id: string) => markets.find((m) => m.id === id)?.name ?? id;
  return (
    <div className="bo-onb">
      <h4 className="int-lbl">Sign-ups waiting for their email to be confirmed</h4>
      <p className="label">Companies that signed up on the Get started page. Once they open the link in their email, they appear above as a client in onboarding, with their company checks waiting for approval. When the email couldn&apos;t reach them, check who they are, then create the account for them.</p>
      {err && <div className="case-error" role="alert">{err}</div>}
      {msg && <div className="label" role="status">{msg}</div>}
      {waiting.length ? (
        <div className="bo-wrap">
          <table className="bo-table">
            <thead><tr><th scope="col">Company</th><th scope="col">Market</th><th scope="col">Use case</th><th scope="col">Person</th><th scope="col">Signed up</th>{canManage && <th scope="col"><span className="sr-only">Actions</span></th>}</tr></thead>
            <tbody>
              {waiting.map((w) => (
                <tr key={w.id}>
                  <td>{w.company}</td>
                  <td>{market(w.market)}</td>
                  <td>{USE_CASE_NAME[w.use_case] ?? w.use_case}</td>
                  <td>{w.name}<br /><span className="label">{w.email}{w.existing ? " · already has an account" : ""}{w.practice ? " · email not sent (practice mode)" : ""}</span></td>
                  <td>{when(w.created_at)}</td>
                  {canManage && (
                    <td><div className="dev-row">
                      {!w.existing && <button className="btn" onClick={async () => { if (window.confirm(`Create ${w.company}'s account for ${w.name} (${w.email})? Only do this once you know who they are.`)) { const j = await act({ action: "create", id: w.id }, `${w.company}'s account is created. ${w.name} can sign in with the password they chose.`); if (j?.client) onCreated(String(j.client)); } }}>Create the account</button>}
                      <button className="btn" onClick={() => act({ action: "drop", id: w.id }, "Removed.")}>Remove</button>
                    </div></td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="label">None waiting.</p>}
      <h4 className="int-lbl">Sign-up settings</h4>
      {canManage ? (
        <div className="int-form">
          <label><span className="label">Free email domains refused for the work email (one per line)</span>
            <textarea className="filter-input" rows={5} value={domains} onChange={(e) => setDomains(e.target.value)} /></label>
          <label><span className="label">Sign-ups an hour from one address</span><input className="filter-input" inputMode="numeric" value={perAddress} onChange={(e) => setPerAddress(e.target.value)} /></label>
          <label><span className="label">Sign-ups an hour in all</span><input className="filter-input" inputMode="numeric" value={perHour} onChange={(e) => setPerHour(e.target.value)} /></label>
          <div className="dev-row"><button className="btn" onClick={() => act({ action: "settings", blockedDomains: domains, perAddressPerHour: perAddress, perHour }, "Sign-up settings saved.")}>Save settings</button></div>
        </div>
      ) : (
        <p className="label">{settings.blockedDomains.length} free email domains refused · {settings.perAddressPerHour} sign-ups an hour from one address · {settings.perHour} an hour in all.</p>
      )}
    </div>
  );
}

const regionLabel = (regions: Opt[], id: string | null | undefined) => regions.find((r) => r.id === id)?.name ?? null;

/** Where the shared platform's data is stored (one region for every shared client; lib/dataRegion.ts). */
function PlatformRegion({ regions, value, canManage, onSaved, onError }: { regions: Opt[]; value: string; canManage: boolean; onSaved: (name: string) => void; onError: (e: string) => void }) {
  const [pick, setPick] = useState(value);
  useEffect(() => { setPick(value); }, [value]);
  const name = regionLabel(regions, value);
  if (!canManage) return <p className="label">The shared platform&apos;s data is stored in: {name ?? "not recorded yet"}.</p>;
  return (
    <div className="dev-row">
      <label><span className="label">The shared platform&apos;s data is stored in (where its database is hosted; every shared client&apos;s console shows it)</span>
        <select className="team-select" value={pick} onChange={(e) => setPick(e.target.value)}>
          {!value && <option value="">Not recorded yet: choose its region</option>}
          {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select></label>
      <button className="btn" disabled={!pick || pick === value} onClick={async () => {
        const out = await post("/api/back-office/platform", { dataRegion: pick }, "PATCH");
        if (!out.ok) onError(out.j.error ?? "That didn't go through."); else onSaved(regionLabel(regions, pick) ?? pick);
      }}>Save</button>
    </div>
  );
}

/** A dedicated client's data region: where its copy's database is hosted. */
function RegionSelect({ regions, value, onChange }: { regions: Opt[]; value: string; onChange: (v: string) => void }) {
  return (
    <label><span className="label">Data region (where its copy&apos;s database is hosted; for in-country storage, a region in its home country)</span>
      <select className="team-select" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Not decided yet</option>
        {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select></label>
  );
}

function MarketPicks({ markets, value, onChange }: { markets: Opt[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="bo-checks" role="group" aria-label="Markets">
      {markets.map((m) => (
        <label key={m.id} className="team-check">
          <input type="checkbox" checked={value.includes(m.id)} onChange={(e) => onChange(e.target.checked ? [...value, m.id] : value.filter((x) => x !== m.id))} /> {m.name}
        </label>
      ))}
    </div>
  );
}

/** The home country (one of the picked markets; it sets the bill's currency) and the plan (a listed one takes its prices). */
function HomeAndPlan({ markets, picked, country, setCountry, plan, setPlan, plans }: {
  markets: Opt[]; picked: string[]; country: string; setCountry: (v: string) => void; plan: string; setPlan: (v: string) => void; plans: string[];
}) {
  const options = markets.filter((m) => picked.includes(m.id));
  const value = picked.includes(country) ? country : picked[0] ?? "";
  return (
    <>
      <label><span className="label">Home country (sets the bill&apos;s currency: Nigeria naira, Kenya shillings, South Africa rand, others US dollars)</span>
        <select className="team-select" value={value} onChange={(e) => setCountry(e.target.value)} disabled={!options.length}>
          {options.length ? options.map((m) => <option key={m.id} value={m.id}>{m.name}</option>) : <option value="">Choose its markets first</option>}
        </select></label>
      <label><span className="label">Plan (Starter, Growth or Scale takes its prices from the price list; any other is agreed on its Rules screen)</span>
        <input className="filter-input" list="bo-plans" value={plan} onChange={(e) => setPlan(e.target.value)} placeholder="For example Growth" />
        <datalist id="bo-plans">{plans.map((p) => <option key={p} value={p} />)}</datalist></label>
    </>
  );
}

function AddClient({ kinds, lineOpts, markets, plans, regions, onCancel, onAdded }: { kinds: Opt[]; lineOpts: Record<string, Opt[]>; markets: Opt[]; plans: string[]; regions: Opt[]; onCancel: () => void; onAdded: (id: string, name: string) => void }) {
  const [name, setName] = useState("");
  const [kind, setKind] = useState("bank");
  const [useCase, setUseCase] = useState("payments_banking");
  const [lines, setLines] = useState<string[]>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [country, setCountry] = useState("");
  const [plan, setPlan] = useState("");
  const [hosting, setHosting] = useState("shared");
  const [region, setRegion] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form className="panel bo-panel" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      setErr(null);
      const out = await post("/api/back-office/clients", { name, kind, useCase, ...((lineOpts[useCase] ?? []).length ? { lines } : {}), markets: picked, country: picked.includes(country) ? country : picked[0], plan, hosting, ...(hosting === "dedicated" ? { dataRegion: region } : {}) });
      setBusy(false);
      if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return; }
      onAdded(String(out.j.id), name);
    }}>
      <h4 className="int-lbl">Add a client</h4>
      <p className="label">It starts in onboarding with the standard rule set. Its first admin is invited in the next step.</p>
      <label><span className="label">Name</span><input className="filter-input" value={name} onChange={(e) => setName(e.target.value)} placeholder="For example North Bank plc" /></label>
      <UseCasePick useCase={useCase} setUseCase={(u) => { setUseCase(u); setLines((lineOpts[u] ?? []).map((l) => l.id)); }} kind={kind} setKind={setKind} kinds={kinds} offered={lineOpts[useCase] ?? []} lines={lines} setLines={setLines} />
      <span className="label">Markets</span>
      <MarketPicks markets={markets} value={picked} onChange={setPicked} />
      <HomeAndPlan markets={markets} picked={picked} country={country} setCountry={setCountry} plan={plan} setPlan={setPlan} plans={plans} />
      <label><span className="label">Hosting</span>
        <select className="team-select" value={hosting} onChange={(e) => setHosting(e.target.value)}>
          <option value="shared">Shared platform</option><option value="dedicated">Dedicated copy (enterprise)</option>
        </select></label>
      {hosting === "dedicated" && <RegionSelect regions={regions} value={region} onChange={setRegion} />}
      {err && <div className="case-error" role="alert">{err}</div>}
      <div className="dev-row">
        <button className="btn btn-primary" type="submit" disabled={busy || name.trim().length < 2 || !picked.length}>{busy ? "Adding…" : "Add client"}</button>
        <button className="btn" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}

function ClientPanel({ c, act0, issues, copy, canRead, canManage, kindName, statuses, kinds, markets, plans, regions, platformRegion, packs, lineOpts, onClose, act, onReload }: {
  c: Client; act0: Act | null; issues: IssueRow[]; copy: CopyInfo | null; canRead: boolean; canManage: boolean; kindName: (k: string) => string; statuses: Record<string, string>; kinds: Opt[]; markets: Opt[]; plans: string[]; regions: Opt[]; platformRegion: string; packs: string[]; lineOpts: Record<string, Opt[]>;
  onClose: () => void; act: (body: object, done: string) => Promise<void>; onReload: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(c.name);
  const [kind, setKind] = useState(c.kind);
  const [useCase, setUseCase] = useState(c.use_case ?? "payments_banking");
  const allLines = (u: string | null) => (lineOpts[u ?? ""] ?? []).map((l) => l.id);
  const [lines, setLines] = useState<string[]>(c.lines ?? allLines(c.use_case));
  const [picked, setPicked] = useState<string[]>(c.markets);
  const [plan, setPlan] = useState(c.plan ?? "");
  const [country, setCountry] = useState(c.country ?? "");
  const [fee, setFee] = useState(c.hosting_fee != null ? String(c.hosting_fee) : "");
  const [region, setRegion] = useState(c.data_region ?? "");
  const [reason, setReason] = useState("");
  useEffect(() => { setName(c.name); setKind(c.kind); setUseCase(c.use_case ?? "payments_banking"); setLines(c.lines ?? allLines(c.use_case)); setPicked(c.markets); setPlan(c.plan ?? ""); setCountry(c.country ?? ""); setRegion(c.data_region ?? ""); setEditing(false); setReason(""); }, [c]);
  return (
    <section className="panel bo-panel" aria-label={c.name}>
      <div className="bo-row">
        <h4 className="int-lbl">{c.name}</h4>
        <button className="copy" onClick={onClose}>Close</button>
      </div>
      {c.status === "paused" && (
        <div className="case-error" role="status">Paused {when(c.paused_at)} by {c.paused_by}: {c.pause_reason}. Its Alexis isn&apos;t answering; every message waits for its own team.</div>
      )}
      {!editing ? (
        <dl className="summary">
          <div><dt>Short name</dt><dd className="ref">{c.id}</dd></div>
          <div><dt>Use case</dt><dd>{whatItDoes(c, kindName)}</dd></div>
          {(lineOpts[c.use_case ?? ""] ?? []).length > 0 && <div><dt>Business lines</dt><dd>{(lineOpts[c.use_case ?? ""] ?? []).filter((l) => !c.lines || c.lines.includes(l.id)).map((l) => l.name).join(", ")}</dd></div>}
          <div><dt>Alexis</dt><dd>{packs.includes(c.use_case ?? "payments_banking")
            ? `${USE_CASE_NAME[c.use_case ?? "payments_banking"]} pack`
            : "No pack for this use case yet: Alexis doesn't answer, every message waits for its team, and it can't go live"}</dd></div>
          {c.address && <div><dt>Address</dt><dd>{c.address}</dd></div>}
          {c.website && <div><dt>Website</dt><dd><a className="bo-link" href={c.website} target="_blank" rel="noopener noreferrer">{c.website.replace(/^https:\/\//, "")}</a></dd></div>}
          <div><dt>Markets</dt><dd>{c.markets.join(", ") || "—"}</dd></div>
          <div><dt>Home country</dt><dd>{markets.find((m) => m.id === c.country)?.name ?? "—"} · billed in {c.currency}</dd></div>
          {c.checks && <div><dt>Company checks</dt><dd>{c.checks === "approved" ? `Approved${c.checks_by ? ` by ${c.checks_by}` : ""} ${when(c.checks_at)}` : c.checks === "pending" ? "Waiting for approval (it signed itself up): its website chat, support email and API keys don't work and it can't go live until then" : c.checks === "not_needed" ? "Not needed (switched off for sign-ups)" : "Rejected"}</dd></div>}
          <div><dt>Plan</dt><dd>{c.plan ?? "—"}</dd></div>
          <div><dt>Hosting</dt><dd>{c.hosting === "dedicated" ? "Dedicated copy (enterprise)" : "Shared platform"}</dd></div>
          <div><dt>Data stored in</dt><dd>{c.hosting === "dedicated"
            ? <>{regionLabel(regions, c.data_region) ?? "Not decided yet"}{c.reported_region && c.reported_region !== c.data_region ? <span className="label"> · its copy reports {regionLabel(regions, c.reported_region) ?? c.reported_region}</span> : c.reported_region ? <span className="label"> · confirmed by its copy</span> : null}</>
            : <>{regionLabel(regions, platformRegion) ?? "The shared platform's region (not recorded yet)"}<span className="label"> · shared platform</span></>}</dd></div>
          {c.hosting === "dedicated" && <div><dt>Hosting charge</dt><dd>{c.hosting_fee != null ? `${c.hosting_fee.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} a month` : "Not set"}</dd></div>}
          {c.hosting === "dedicated" && <div><dt>Figures</dt><dd>{c.report_at ? `From its copy's report, ${when(c.report_at)}` : "Waiting for its copy's first report"}</dd></div>}
          <div><dt>Status</dt><dd>{statuses[c.status] ?? c.status}</dd></div>
          <div><dt>Bank Connector</dt><dd>{BANK[c.bank]}</dd></div>
          <div><dt>Team accounts</dt><dd>{c.team}</dd></div>
          <div><dt>Last customer activity</dt><dd>{when(c.last_activity)}</dd></div>
          <div><dt>Added</dt><dd>{when(c.created_at)}{c.created_by ? ` by ${c.created_by}` : ""}</dd></div>
        </dl>
      ) : (
        <div className="int-form">
          <label><span className="label">Name</span><input className="filter-input" value={name} onChange={(e) => setName(e.target.value)} /></label>
          <UseCasePick useCase={useCase} setUseCase={(u) => { setUseCase(u); setLines(allLines(u)); }} kind={kind} setKind={setKind} kinds={kinds} offered={lineOpts[useCase] ?? []} lines={lines} setLines={setLines} />
          <span className="label">Markets</span>
          <MarketPicks markets={markets} value={picked} onChange={setPicked} />
          <HomeAndPlan markets={markets} picked={picked} country={country} setCountry={setCountry} plan={plan} setPlan={setPlan} plans={plans} />
          {c.hosting === "dedicated" && <RegionSelect regions={regions} value={region} onChange={setRegion} />}
          {c.hosting === "dedicated" && <label><span className="label">Monthly hosting charge (in its billing currency)</span><input className="filter-input" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="For example 500" /></label>}
          <div className="dev-row">
            <button className="btn btn-primary" onClick={() => act({ action: "edit", name, kind, useCase, ...((lineOpts[useCase] ?? []).length ? { lines } : {}), markets: picked, country: picked.includes(country) ? country : picked[0], plan, ...(c.hosting === "dedicated" ? { hostingFee: fee, dataRegion: region } : {}) }, "Saved.")}>Save</button>
            <button className="btn" onClick={() => setEditing(false)}>Cancel</button>
          </div>
        </div>
      )}
      {!editing && (
        <div className="bo-onb">
          <h4 className="int-lbl">Issues</h4>
          {issues.length ? <IssueList issues={issues} showClient={false} /> : <p className="label">Nothing needs attention.</p>}
        </div>
      )}
      {!editing && c.hosting === "dedicated" && canManage && <CopySetup c={c} onDone={onReload} />}
      {!editing && c.hosting === "dedicated" && <CopyLink c={c} copy={copy} canManage={canManage} onDone={onReload} />}
      {!editing && act0 && <ClientFigures a={act0} />}
      {!editing && <Onboarding c={c} canManage={canManage} onLive={onReload} />}
      {!editing && canRead && c.hosting !== "dedicated" && <CompanyChecks c={c} onDecided={onReload} />}
      {!editing && canRead && c.hosting !== "dedicated" && <ReadConversation c={c} />}
      <p className="label">{c.hosting === "dedicated" ? "Its customer conversations stay in its own copy and are never shown here." : `Customer conversations aren't shown here${canRead ? " unless you give a reason below" : ""}.`} Opening this page is in the access log.</p>
      {canManage && !editing && (
        c.status === "paused" ? (
          <div className="dev-row"><button className="btn btn-primary" onClick={() => act({ action: "resume" }, `${c.name} resumed: its Alexis answers again.`)}>Resume</button></div>
        ) : (
          <div className="dev-row">
            <button className="btn" onClick={() => setEditing(true)}>Edit</button>
            <input className="filter-input dev-input" placeholder="Why pause it? (its team sees this)" aria-label="Reason for pausing" value={reason} onChange={(e) => setReason(e.target.value)} />
            <button className="btn int-danger" disabled={reason.trim().length < 3} onClick={() => { if (window.confirm(`Pause ${c.name}? Its Alexis stops answering until it is resumed.`)) void act({ action: "pause", reason }, `${c.name} paused.`); }}>Pause</button>
          </div>
        )
      )}
    </section>
  );
}

/** A client's company checks (Part B steps 2 and 3; Owners and Admins). Opening them, and each document, is in the access
 * log, which the client's operations admins see. Owners and Admins fill them in on the company's behalf, mark a document as
 * seen elsewhere, and decide: approve (nothing missing), ask for more or reject (with a note the company's admin sees). */
function CompanyChecks({ c, onDecided }: { c: { id: string; name: string; checks: string | null }; onDecided: () => void }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const [info, setInfo] = useState<Checks | null>(null);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => { setOpen(false); setInfo(null); setErr(null); setMsg(null); setNote(""); }, [c.id]);
  const api = `/api/back-office/clients/${encodeURIComponent(c.id)}/company`;
  async function decide(decision: "approved" | "more" | "rejected") {
    const ask = decision === "approved" ? `Approve ${c.name}'s company checks? Its website chat, support email and API keys start working, and it can go live once its onboarding is done.`
      : decision === "more" ? `Send this to ${c.name}'s admins and open their checks again?` : `Reject ${c.name}'s company checks? Everything stays switched off and its admins are told why.`;
    if (!window.confirm(ask)) return;
    setErr(null);
    setMsg(null);
    const out = await post(api, { action: "decide", decision, note });
    if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return; }
    const told = out.j.practice ? " (practice mode: the email to its admins is recorded, not sent)" : out.j.emailed ? ` Its admins were emailed.` : " It has no admin with an email to tell.";
    setMsg((decision === "approved" ? `${c.name} approved.` : decision === "more" ? `Sent back to ${c.name} for more.` : `${c.name} rejected.`) + told);
    setNote("");
    setRound((n) => n + 1);
    onDecided();
  }
  const waiting = c.checks === "pending" || c.checks === "rejected";
  return (
    <div className="bo-onb">
      <h4 className="int-lbl">Company checks{c.checks === "not_needed" ? " · not needed" : c.checks ? ` · ${c.checks === "pending" ? "waiting for approval" : c.checks}` : " · not needed (set up by Orkestra)"}</h4>
      {!open ? (
        <div className="dev-row"><button className="btn" onClick={() => setOpen(true)}>Open its company details and documents</button><span className="label">Opening them is in the access log, which their admins see.</span></div>
      ) : (
        <>
          <CompanyForm key={round} api={api} reviewer onLoaded={setInfo} />
          {info?.decision && <p className="label">Last decision: {info.decision === "approved" ? "approved" : info.decision === "more" ? "asked for more" : "rejected"} by {info.decidedBy}, {when(info.decidedAt)}{info.decisionNote ? ` · ${info.decisionNote}` : ""}</p>}
          {me.can.company_checks_decide && waiting && (
            <div className="int-form" style={{ maxWidth: 640 }}>
              <label><span className="label">Note to the company&apos;s admins (needed to ask for more or to reject; they see it and it&apos;s emailed to them)</span>
                <textarea className="filter-input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder="For example: the CR12 is older than three months; upload a current one." /></label>
              <div className="dev-row">
                {c.checks === "pending" && <button className="btn btn-primary" disabled={!info || info.missing.length > 0} title={info?.missing.length ? "Something is still missing" : undefined} onClick={() => decide("approved")}>Approve</button>}
                <button className="btn" disabled={note.trim().length < 3} onClick={() => decide("more")}>Ask for more</button>
                {c.checks === "pending" && <button className="btn int-danger" disabled={note.trim().length < 3} onClick={() => decide("rejected")}>Reject</button>}
              </div>
            </div>
          )}
        </>
      )}
      {err && <div className="case-error" role="alert">{err}</div>}
      {msg && <div className="label" role="status">{msg}</div>}
    </div>
  );
}

interface QueueRow { id: string; name: string; country: string | null; useCase: string | null; checks: string; status: "draft" | "submitted"; submittedAt: string | null; updatedAt: string | null; decision: string | null; decidedAt: string | null; missing: string[] }

/** The Company checks queue (Part B step 3): sent for review first, then drafts, then turned down. */
export function ChecksSection() {
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [pick, setPick] = useState<QueueRow | null>(null);
  const load = useCallback(async () => {
    const j = await fetch("/api/back-office/checks", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    setRows(j?.queue ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);
  const where = (r: QueueRow) => r.checks === "rejected" ? `Rejected ${when(r.decidedAt)}`
    : r.status === "submitted" ? `Sent for review ${when(r.submittedAt)}`
      : r.decision === "more" ? `Asked for more ${when(r.decidedAt)}` : `Draft${r.updatedAt ? `, last saved ${when(r.updatedAt)}` : ", nothing saved yet"}`;
  return (
    <>
      <h3 className="dev-h">Company checks</h3>
      <p className="label">Companies that signed themselves up wait here until an Owner or Admin approves them. Until then Alexis doesn&apos;t answer their customers and their website chat, support email and API keys don&apos;t work.</p>
      {!rows ? <div className="empty">Loading…</div> : !rows.length ? <div className="empty">No company is waiting.</div> : (
        <table className="bo-table">
          <thead><tr><th>Company</th><th>Market</th><th>Use case</th><th>Where it is</th><th>Still missing</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={pick?.id === r.id ? "picked" : ""} onClick={() => setPick(r)} style={{ cursor: "pointer" }}>
                <td><b>{r.name}</b></td><td>{r.country ?? "—"}</td><td>{r.useCase ?? "—"}</td><td>{where(r)}</td>
                <td>{r.missing.length ? r.missing.length : "Nothing"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {pick && <CompanyChecks c={{ id: pick.id, name: pick.name, checks: pick.checks }} onDecided={load} />}
    </>
  );
}

interface Item { id: string; name: string; how: string; done: boolean; detail: string | null }
interface Check { items: Item[]; ready: boolean; invite: { name: string; email: string; created_by: string; created_at: string; expires_at: string; used_at: string | null } | null }

/** For a dedicated copy, each item is done in the copy itself and arrives with its next report. */
const DEDICATED_HOW: Record<string, string> = {
  first_admin: "Done once the first admin has used the invite link from the copy's settings.",
  rules_reviewed: "Done once their team changes a rule in their copy (after going through the Rules screen with them).",
};

/** A client's onboarding (step 3): the checklist from its own records, the first-admin invite and Go live. */
function Onboarding({ c, canManage, onLive }: { c: Client; canManage: boolean; onLive: () => void }) {
  const [check, setCheck] = useState<Check | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const url = `/api/back-office/clients/${encodeURIComponent(c.id)}/onboarding`;
  const load = useCallback(async () => {
    const j = await fetch(url, { cache: "no-store" }).then((r) => r.json()).catch(() => null);
    if (j?.items) setCheck(j);
  }, [url]);
  useEffect(() => { setLink(null); setMsg(null); setErr(null); load(); }, [load]);
  async function act(body: object, done: (j: Record<string, unknown>) => string) {
    setErr(null);
    setMsg(null);
    const out = await post(url, body);
    if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return; }
    setMsg(done(out.j));
    await load();
  }
  if (!check) return null;
  const left = check.items.filter((i) => !i.done).length;
  const canGoLive = c.status === "onboarding" || c.status === "listening";
  return (
    <div className="bo-onb">
      <h4 className="int-lbl">Onboarding {c.status === "live" ? "(live)" : `· ${left ? `${left} to do` : "ready to go live"}`}</h4>
      <ol className="bo-checklist">
        {check.items.map((i) => (
          <li key={i.id} className={i.done ? "done" : ""}>
            <span className="bo-tick" aria-hidden="true">{i.done ? "✓" : ""}</span>
            <span><b>{i.name}</b>{i.detail ? <span className="label"> · {i.detail}</span> : null}{!i.done && <span className="label bo-how">{c.hosting === "dedicated" ? DEDICATED_HOW[i.id] ?? i.how : i.how}</span>}</span>
            {i.id === "rules_reviewed" && canManage && c.hosting !== "dedicated" && (
              <button className="btn" onClick={() => act({ action: "rules_reviewed", done: !i.done }, () => (i.done ? "Unticked." : "Ticked: rules reviewed."))}>{i.done ? "Untick" : "Tick"}</button>
            )}
          </li>
        ))}
      </ol>
      {err && <div className="case-error" role="alert">{err}</div>}
      {msg && <div className="label" role="status">{msg}</div>}
      {canManage && (
        <>
          <h4 className="int-lbl">First-admin invite</h4>
          {c.hosting === "dedicated" && <p className="label">A dedicated copy&apos;s first admin is invited through the copy&apos;s own settings (its setup guide); the checklist above comes from its reports.</p>}
          {check.invite && !check.invite.used_at && (
            <p className="label">
              {new Date(check.invite.expires_at) < new Date() ? "Expired" : `Valid until ${when(check.invite.expires_at)}`}: {check.invite.name} ({check.invite.email}), sent by {check.invite.created_by}. A new invite replaces it.
            </p>
          )}
          {check.invite?.used_at && <p className="label">Accepted by {check.invite.name} ({check.invite.email}) {when(check.invite.used_at)}.</p>}
          {c.hosting === "dedicated" ? null : link ? (
            <div className="temp-pw" role="status">
              <div className="temp-pw-text">
                <strong>The invite link</strong>
                <span className="label">Shown once. Send it to them privately; it works once, for 72 hours.</span>
              </div>
              <code className="temp-pw-code bo-link-code">{link}</code>
              <button className="btn" onClick={() => navigator.clipboard?.writeText(link).then(() => setCopied(true)).catch(() => {})}>{copied ? "Copied" : "Copy"}</button>
              <button className="copy" onClick={() => setLink(null)}>Done</button>
            </div>
          ) : (
            <form className="dev-row" onSubmit={(e) => { e.preventDefault(); void act({ action: "invite", name, email }, (j) => { setCopied(false); setLink(`${window.location.origin}${String(j.path)}`); setName(""); setEmail(""); return ""; }); }}>
              <input className="filter-input dev-input" placeholder="Their name" aria-label="Their name" value={name} onChange={(e) => setName(e.target.value)} />
              <input className="filter-input dev-input" type="email" placeholder="Their work email" aria-label="Their work email" value={email} onChange={(e) => setEmail(e.target.value)} />
              <button className="btn btn-primary" type="submit" disabled={!name.trim() || !email.trim()}>Create the invite link</button>
            </form>
          )}
          {canGoLive && (
            <div className="dev-row">
              <button className="btn btn-primary" disabled={!check.ready} onClick={() => { if (window.confirm(`Make ${c.name} live?`)) void act({ action: "go_live" }, () => { onLive(); return `${c.name} is live.`; }); }}>Go live</button>
              {!check.ready && <span className="label">Every item above must be done first.</span>}
            </div>
          )}
        </>
      )}
    </div>
  );
}

interface Act {
  id: string; name: string; status: string; useCase?: string | null; conversations: number; thisMonth: number; lastMonth: number; resolvedByAlexis: number; handedOff: number;
  resolutionRate: number | null; casesOpen: number; casesOverdue: number; minutesSaved: number;
  days: { day: string; conversations: number; minutesSaved: number }[]; lastActivity: string | null;
}
interface Overview {
  totals: { clients: number; live: number; conversations: number; thisMonth: number; lastMonth: number; resolvedByAlexis: number; handedOff: number; resolutionRate: number | null; casesOpen: number; casesOverdue: number; minutesSaved: number };
  days: { day: string; conversations: number }[];
  clients: Act[];
}
const hours = (m: number) => (m >= 60 ? `${Math.round((m / 60) * 10) / 10} h` : `${m} min`);
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);
const dayName = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short" });

/** Step 4: activity and performance for every client and everyone together (figures only). */
export function Activity() {
  const [o, setO] = useState<Overview | null>(null);
  useEffect(() => { fetch("/api/back-office/activity", { cache: "no-store" }).then((r) => r.json()).then((j) => j.totals && setO(j)).catch(() => {}); }, []);
  if (!o) return null;
  const t = o.totals;
  const top = Math.max(1, ...o.days.map((d) => d.conversations));
  return (
    <>
      <h3 className="dev-h">Activity</h3>
      <div className="bo-stats">
        <div><span className="label">Clients</span><b>{t.clients}</b><span className="label">{t.live} live</span></div>
        <div><span className="label">Conversations this month</span><b>{t.thisMonth}</b><span className="label">{t.lastMonth} last month</span></div>
        <div><span className="label">Resolved by Alexis</span><b>{pct(t.resolutionRate)}</b><span className="label">{t.resolvedByAlexis} resolved · {t.handedOff} handed to a team</span></div>
        <div><span className="label">Cases open</span><b>{t.casesOpen}</b><span className="label">{t.casesOverdue} overdue</span></div>
        <div><span className="label">Time saved</span><b>{hours(t.minutesSaved)}</b><span className="label">{t.conversations} conversations in all</span></div>
      </div>
      <div className="bo-days" aria-label="Conversations each day, last 7 days, every client">
        {o.days.map((d) => (
          <div key={d.day} className="bo-day" title={`${d.day}: ${d.conversations}`}>
            <span className="bo-bar" style={{ height: `${Math.round((d.conversations / top) * 48)}px` }} />
            <span className="label">{dayName(d.day)}</span>
          </div>
        ))}
      </div>
      <div className="bo-wrap">
        <table className="bo-table">
          <thead><tr><th scope="col">Client</th><th scope="col">This month</th><th scope="col">Resolved by Alexis</th><th scope="col">Handed to a team</th><th scope="col">Cases open</th><th scope="col">Overdue</th><th scope="col">Time saved</th></tr></thead>
          <tbody>
            {o.clients.map((c) => (
              <tr key={c.id}>
                <td>{c.name}{c.useCase ? <span className="label"> · {USE_CASE_NAME[c.useCase] ?? c.useCase}</span> : null}</td><td>{c.thisMonth}</td><td>{pct(c.resolutionRate)} ({c.resolvedByAlexis})</td><td>{c.handedOff}</td>
                <td>{c.casesOpen}</td><td>{c.casesOverdue ? <span className="tag tag-declined">{c.casesOverdue}</span> : 0}</td><td>{hours(c.minutesSaved)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="label">The same figures as each client&apos;s own Dashboard, from its conversations and its own handling times. No conversation is shown here.</p>
    </>
  );
}

function ClientFigures({ a }: { a: Act }) {
  return (
    <div className="bo-onb">
      <h4 className="int-lbl">Activity</h4>
      <dl className="summary">
        <div><dt>Conversations</dt><dd>{a.thisMonth} this month · {a.lastMonth} last month · {a.conversations} in all</dd></div>
        <div><dt>Resolved by Alexis</dt><dd>{pct(a.resolutionRate)} ({a.resolvedByAlexis} resolved, {a.handedOff} handed to their team)</dd></div>
        <div><dt>Cases</dt><dd>{a.casesOpen} open · {a.casesOverdue} overdue</dd></div>
        <div><dt>Time saved</dt><dd>{hours(a.minutesSaved)}</dd></div>
        <div><dt>Last 7 days</dt><dd>{a.days.map((d) => `${dayName(d.day)} ${d.conversations}`).join(" · ")}</dd></div>
      </dl>
    </div>
  );
}

interface IssueRow { client: string | null; clientName: string | null; kind: string; severity: "stop" | "warn" | "info"; text: string; since: string | null }
const SEVERITY: Record<IssueRow["severity"], { tag: string; word: string }> = {
  stop: { tag: "tag-declined", word: "Act now" }, warn: { tag: "tag-pending", word: "Check" }, info: { tag: "", word: "Note" },
};

function IssueList({ issues, showClient }: { issues: IssueRow[]; showClient: boolean }) {
  return (
    <ul className="bo-issues">
      {issues.map((i, n) => (
        <li key={`${i.client}-${i.kind}-${n}`}>
          <span className={`tag ${SEVERITY[i.severity].tag}`}>{SEVERITY[i.severity].word}</span>
          <span>{showClient && <b>{i.clientName ?? "The platform"}: </b>}{i.text}{i.since ? <span className="label"> · since {when(i.since)}</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

/** Step 5: what needs the Orkestra team's attention, for every client and the platform. */
export function Issues() {
  const [issues, setIssues] = useState<IssueRow[] | null>(null);
  useEffect(() => { fetch("/api/back-office/issues", { cache: "no-store" }).then((r) => r.json()).then((j) => setIssues(j.issues ?? [])).catch(() => setIssues([])); }, []);
  if (!issues) return null;
  const serious = issues.filter((i) => i.severity !== "info").length;
  return (
    <>
      <h3 className="dev-h">Issues {serious ? <span className="tag tag-declined">{serious}</span> : null}</h3>
      {issues.length ? <IssueList issues={issues} showClient /> : <p className="label">Nothing needs attention at any client.</p>}
    </>
  );
}

interface Bill {
  id: string; name: string; status: string; currency: string; conversations: number; resolvedByAlexis: number; handedOff: number; listened: number;
  invoice: { platformFee: number; conversationCharge: number; listenCharge: number; total: number };
  aiCost: number; aiCalls: number; aiPaidBy: "orchestra" | "client"; margin: number; marginPct: number | null;
  hostingFee: number; reportAt: string | null; noReport?: boolean;
}
interface PriceRow { currency: string; symbol: string; plan: string; platform_fee: number; included: number; per_conversation: number; setup_fee: number; usd_rate: number }
interface BillingView { prices?: PriceRow[]; month: string; months: string[]; bills: Bill[]; totals: { currency: string; clients: number; conversations: number; revenue: number; aiCost: number; margin: number }[] }
const money = (cur: string, n: number) => `${cur}${n.toLocaleString("en-GB", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const monthName = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString("en-GB", { month: "long", year: "numeric" });

/** Step 6: every client's month, its bill, AI cost and margin, side by side (Owners, Admins, Finance). */
export function BillingSection() {
  const [month, setMonth] = useState("");
  const [v, setV] = useState<BillingView | null>(null);
  useEffect(() => {
    fetch(`/api/back-office/billing${month ? `?month=${month}` : ""}`, { cache: "no-store" }).then((r) => r.json()).then((j) => j.bills && setV(j)).catch(() => {});
  }, [month]);
  if (!v) return null;
  return (
    <>
      <div className="bo-row">
        <h2 className="bo-title">Usage and billing</h2>
        <select className="team-select" aria-label="Month" value={v.month} onChange={(e) => setMonth(e.target.value)}>
          {v.months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}
        </select>
      </div>
      <div className="bo-stats">
        {v.totals.map((t) => (
          <div key={t.currency}>
            <span className="label">Billed in {monthName(v.month)} ({t.currency})</span><b>{money(t.currency, t.revenue)}</b>
            <span className="label">{t.clients} client{t.clients === 1 ? "" : "s"} · {t.conversations} conversations · AI cost {money(t.currency, t.aiCost)} · margin {money(t.currency, t.margin)}</span>
          </div>
        ))}
      </div>
      <div className="bo-wrap">
        <table className="bo-table">
          <thead><tr><th scope="col">Client</th><th scope="col">Conversations</th><th scope="col">Resolved by Alexis</th><th scope="col">Handed to a team</th><th scope="col">Platform fee</th><th scope="col">Usage</th><th scope="col">Bill</th><th scope="col">AI cost</th><th scope="col">Margin</th></tr></thead>
          <tbody>
            {v.bills.map((b) => (
              <tr key={b.id}>
                <td>{b.name}{b.hostingFee ? <span className="label"> · hosting {money(b.currency, b.hostingFee)}</span> : null}{b.noReport ? <span className="label"> · no report for this month</span> : null}</td><td>{b.conversations}</td><td>{b.resolvedByAlexis}</td><td>{b.handedOff}</td>
                <td>{money(b.currency, b.invoice.platformFee)}</td>
                <td>{money(b.currency, b.invoice.conversationCharge + b.invoice.listenCharge)}</td>
                <td><b>{money(b.currency, b.invoice.total)}</b></td>
                <td>{money(b.currency, b.aiCost)}{b.aiPaidBy === "client" ? <span className="label"> (they pay)</span> : null}</td>
                <td>{money(b.currency, b.margin)}{b.marginPct !== null ? <span className="label"> ({b.marginPct}%)</span> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="label">Each client&apos;s month as its own Plan and usage page shows it: its plan from its Rules screen (sample values until agreed), its conversations and its measured AI usage. A dedicated client&apos;s comes from its copy&apos;s latest report, with its monthly hosting charge added to the bill. Viewing this is in the access log.</p>
      {v.prices && v.prices.length > 0 && (
        <>
          <h3 className="bo-title">Price list</h3>
          <div className="bo-wrap">
            <table className="bo-table">
              <thead><tr><th scope="col">Currency</th><th scope="col">Plan</th><th scope="col">Monthly fee</th><th scope="col">Conversations included</th><th scope="col">Then each</th><th scope="col">Setup and launch (once)</th><th scope="col">Sample rate to $1</th></tr></thead>
              <tbody>
                {v.prices.map((p) => (
                  <tr key={`${p.currency}-${p.plan}`}>
                    <td>{p.currency}</td><td>{p.plan}</td>
                    <td>{money(p.symbol, p.platform_fee)}</td><td>{p.included.toLocaleString("en-GB")}</td>
                    <td>{money(p.symbol, p.per_conversation)}</td><td>{money(p.symbol, p.setup_fee)}</td>
                    <td>{p.currency === "USD" ? "—" : p.usd_rate.toLocaleString("en-GB")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="label">From the pricing slides. A client&apos;s home country sets its currency: Nigeria naira, Kenya shillings, South Africa rand, every other market US dollars. Choosing Starter, Growth or Scale for a client sets its Billing rules from this list; Enterprise and any other plan are agreed with the client and set on its Rules screen. AI is priced in US dollars and turned into each bill&apos;s currency at the sample rate, so check the rates before relying on the margins.</p>
        </>
      )}
    </>
  );
}

interface ConvMeta { id: string; started: string; lastActivity: string; channel: string; status: string; category: string; messages: number }

/** Owners and Admins: read a customer conversation after writing why (logged; the client's admins see it). */
function ReadConversation({ c }: { c: Client }) {
  const [reason, setReason] = useState("");
  const [list, setList] = useState<ConvMeta[] | null>(null);
  const [reading, setReading] = useState<{ id: string; transcript: { who: string; text: string }[]; activity: { summary: string; created_at: string }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { setReason(""); setList(null); setReading(null); setErr(null); }, [c.id]);
  const url = `/api/back-office/clients/${encodeURIComponent(c.id)}/conversations`;
  async function ask(body: object) {
    setErr(null);
    const out = await post(url, { reason, ...body });
    if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return null; }
    return out.j;
  }
  return (
    <div className="bo-onb">
      <h4 className="int-lbl">Read a customer conversation (Owners and Admins)</h4>
      <p className="label">Only when you need to, for example a complaint or an error to investigate. Write why first: the reason is in the access log and {c.name}&apos;s admins see it in their console.</p>
      <div className="dev-row">
        <input className="filter-input dev-input" placeholder="Why do you need to look?" aria-label="Reason for reading a conversation" value={reason} onChange={(e) => setReason(e.target.value)} />
        <button className="btn" disabled={reason.trim().length < 10} onClick={async () => { const j = await ask({}); if (j) { setList(j.conversations as ConvMeta[]); setReading(null); } }}>List conversations</button>
      </div>
      {err && <div className="case-error" role="alert">{err}</div>}
      {list && !reading && (
        list.length === 0 ? <p className="label">No conversations.</p> : (
          <div className="bo-wrap">
            <table className="bo-table">
              <thead><tr><th scope="col">Started</th><th scope="col">Channel</th><th scope="col">Category</th><th scope="col">Status</th><th scope="col">Messages</th><th scope="col"><span className="sr-only">Read</span></th></tr></thead>
              <tbody>{list.map((m) => (
                <tr key={m.id}><td>{when(m.started)}</td><td>{m.channel}</td><td>{m.category}</td><td>{m.status}</td><td>{m.messages}</td>
                  <td className="bo-actions"><button className="btn" onClick={async () => { const j = await ask({ conversation: m.id }); if (j) setReading({ id: m.id, transcript: j.transcript as never, activity: j.activity as never }); }}>Read</button></td></tr>
              ))}</tbody>
            </table>
          </div>
        )
      )}
      {reading && (
        <div className="panel bo-panel">
          <div className="bo-row"><b>Conversation {reading.id.slice(0, 8)}</b><button className="copy" onClick={() => setReading(null)}>Back to the list</button></div>
          {reading.transcript.map((t, i) => <p key={i}><b>{t.who}:</b> {t.text}</p>)}
          {reading.activity.length > 0 && <>
            <h4 className="int-lbl">Activity</h4>
            <ul className="bo-issues">{reading.activity.map((a, i) => <li key={i}><span className="label">{when(a.created_at)}</span><span>{a.summary}</span></li>)}</ul>
          </>}
        </div>
      )}
    </div>
  );
}

interface CopyInfo { platformVersion?: string; behind?: boolean; secret_last4: string; created_by: string; created_at: string; last_report_at: string | null; version: string | null; last_refused_at: string | null; last_refused: string | null }

/** Dedicated copies (Phase 3, step 2): the copy's secret and when it last reported. */
function CopyLink({ c, copy, canManage, onDone }: { c: Client; copy: CopyInfo | null; canManage: boolean; onDone: () => void }) {
  const [shown, setShown] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  async function make() {
    if (copy && !window.confirm("Make a new secret? The copy stops reporting until its settings have the new one.")) return;
    setErr(null);
    const out = await post(`/api/back-office/clients/${encodeURIComponent(c.id)}/copy`, {});
    if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return; }
    setCopied(false);
    setShown([`ORCHESTRA_COPY=1`, `ORCHESTRA_COPY_ID=${c.id}`, `ORCHESTRA_COPY_NAME=${c.name}`, `ORCHESTRA_COPY_MARKETS=${c.markets.join(",")}`,
      `ORCHESTRA_BACK_OFFICE_URL=${window.location.origin}`, `ORCHESTRA_COPY_SECRET=${String(out.j.secret)}`].join("\n"));
    onDone();
  }
  return (
    <div className="bo-onb">
      <h4 className="int-lbl">Dedicated copy</h4>
      <dl className="summary">
        <div><dt>Last report</dt><dd>{copy?.last_report_at ? when(copy.last_report_at) : "Never"}</dd></div>
        {copy?.version && <div><dt>Version</dt><dd>{copy.version} {copy.version === copy.platformVersion ? <span className="tag tag-live">up to date</span> : copy.behind ? <span className="tag tag-pending">behind the platform ({copy.platformVersion})</span> : <span className="label">(the platform runs {copy.platformVersion}; copies update by themselves within the hour)</span>}</dd></div>}
        {copy?.last_refused && <div><dt>Last refused</dt><dd>{when(copy.last_refused_at)}: {copy.last_refused.replace(/_/g, " ")}</dd></div>}
        <div><dt>Copy secret</dt><dd>{copy ? `ending ${copy.secret_last4}, made ${when(copy.created_at)} by ${copy.created_by}` : "None yet"}</dd></div>
      </dl>
      {shown && (
        <div className="temp-pw" role="status">
          <div className="temp-pw-text">
            <strong>Settings for the copy (shown once)</strong>
            <span className="label">Paste these into the copy&apos;s Vercel project (Settings, Environment Variables), then redeploy it. It reports within the hour as it is used.</span>
          </div>
          <code className="temp-pw-code bo-link-code bo-pre">{shown}</code>
          <button className="btn" onClick={() => navigator.clipboard?.writeText(shown).then(() => setCopied(true)).catch(() => {})}>{copied ? "Copied" : "Copy"}</button>
          <button className="copy" onClick={() => setShown(null)}>Done</button>
        </div>
      )}
      {err && <div className="case-error" role="alert">{err}</div>}
      {canManage && !shown && <div className="dev-row"><button className="btn" onClick={make}>{copy ? "Make a new copy secret" : "Make the copy secret"}</button></div>}
    </div>
  );
}

interface SetupState { copy_url: string | null; prepared_at: string | null; admin_name: string | null; admin_email: string | null; checked_at: string | null; check_result: string | null; last_report_at: string | null }
interface CheckResult { ready: boolean; answers: boolean; isCopy: boolean; reported: boolean; problem: string | null; adminSignedIn?: boolean; invite: { link: string; name: string | null; email: string | null } | null }

/** Dedicated copies, step 4: the guide to set up a client's copy, step by step. */
function CopySetup({ c, onDone }: { c: Client; onDone: () => void }) {
  const [st, setSt] = useState<SetupState | null>(null);
  const [open, setOpen] = useState(false);
  const [adminName, setAdminName] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [settings, setSettings] = useState<{ name: string; value: string; note: string }[] | null>(null);
  const [url, setUrl] = useState("");
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [copied, setCopied] = useState("");
  const base = `/api/back-office/clients/${encodeURIComponent(c.id)}/copy-setup`;
  const load = useCallback(async () => {
    const j = await fetch(base, { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    setSt(j.setup ?? null);
    if (j.setup?.copy_url) setUrl(j.setup.copy_url);
  }, [base]);
  useEffect(() => { setSettings(null); setCheck(null); setErr(null); load(); }, [load]);
  async function act(body: object) {
    setErr(null);
    const out = await post(base, body);
    if (!out.ok) { setErr(out.j.error ?? "That didn't go through."); return null; }
    await load();
    onDone();
    return out.j;
  }
  const copyText = (key: string, text: string) => navigator.clipboard?.writeText(text).then(() => setCopied(key)).catch(() => {});
  const working = st?.check_result === "working";
  const project = `orchestra-${c.id}`;
  return (
    <div className="bo-onb">
      <div className="bo-row">
        <h4 className="int-lbl">Set up its copy {working ? "· working" : st?.prepared_at ? "· in progress" : ""}</h4>
        <button className="btn" onClick={() => setOpen(!open)} aria-expanded={open}>{open ? "Hide the guide" : "Open the guide"}</button>
      </div>
      {open && (
        <ol className="bo-guide">
          <li>
            <b>Create its database in Supabase.</b>
            <span className="label">In Orkestra&apos;s Supabase account: New project, named <span className="ref">{project}</span>, in the region nearest {c.name}; save the database password somewhere safe. When it is ready, press Connect and copy the <b>Transaction pooler</b> string (port 6543), with the password filled in.</span>
          </li>
          <li>
            <b>Create its project in Vercel.</b>
            <span className="label">In Orkestra&apos;s Vercel account: Add New, Project, import the <span className="ref">orchestra</span> repository from GitHub, and name it <span className="ref">{project}</span>. Leave its production branch as <span className="ref">main</span>: that is how it updates by itself with every release. Don&apos;t deploy yet: first open Environment Variables (step 3).</span>
          </li>
          <li>
            <b>Paste its settings.</b>
            <span className="label">Add these two by hand (only you have them): <span className="ref">DATABASE_URL</span> = the string from step 1, and <span className="ref">ANTHROPIC_API_KEY</span> = Orkestra&apos;s key. Then prepare the rest here: they include a one-use invite for its first admin. They are shown once; paste them all into Vercel&apos;s Environment Variables (it takes the whole block), then Deploy.</span>
            {!settings ? (
              <form className="dev-row" onSubmit={async (e) => { e.preventDefault(); const j = await act({ action: "prepare", adminName, adminEmail }); if (j) { setSettings(j.settings as never); setCopied(""); } }}>
                <input className="filter-input dev-input" placeholder="First admin's name" aria-label="First admin's name" value={adminName} onChange={(e) => setAdminName(e.target.value)} />
                <input className="filter-input dev-input" type="email" placeholder="Their work email" aria-label="First admin's work email" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} />
                <button className="btn btn-primary" type="submit" disabled={!adminName.trim() || !adminEmail.trim()}>{st?.prepared_at ? "Prepare new settings" : "Prepare the settings"}</button>
              </form>
            ) : (
              <div className="temp-pw" role="status">
                <div className="temp-pw-text">
                  <strong>Its settings (shown once)</strong>
                  <span className="label">Copy the block and paste it into Vercel&apos;s Environment Variables, for Production.</span>
                </div>
                <code className="temp-pw-code bo-link-code bo-pre">{settings.map((x) => `${x.name}=${x.value}`).join("\n")}</code>
                <button className="btn" onClick={() => copyText("settings", settings.map((x) => `${x.name}=${x.value}`).join("\n"))}>{copied === "settings" ? "Copied" : "Copy"}</button>
                <button className="copy" onClick={() => setSettings(null)}>Done</button>
              </div>
            )}
            {st?.prepared_at && !settings && <span className="label">Prepared {when(st.prepared_at)} for {st.admin_name} ({st.admin_email}). Preparing again makes a new secret and invite: paste the new block and redeploy.</span>}
          </li>
          <li>
            <b>Give it its address.</b>
            <span className="label">In the Vercel project: Settings, Domains, add its address (for example support.{c.id.replace(/-/g, "")}.com) and add the DNS record Vercel shows at the institution&apos;s domain provider. Until then, the address Vercel gives it (ending .vercel.app) works too.</span>
            <form className="dev-row" onSubmit={(e) => { e.preventDefault(); void act({ action: "address", url }); }}>
              <input className="filter-input dev-input" type="url" placeholder="https://support.northbank.com" aria-label="The copy's address" value={url} onChange={(e) => setUrl(e.target.value)} />
              <button className="btn" type="submit" disabled={!url.trim()}>Save the address</button>
            </form>
          </li>
          <li>
            <b>Check it, then send the first admin their invite.</b>
            <span className="label">Open its address once in a browser (a copy reports as it is used), then check.</span>
            <div className="dev-row"><button className="btn btn-primary" disabled={!st?.copy_url} onClick={async () => { const j = await act({ action: "check" }); if (j) setCheck(j as never); }}>Check the copy</button></div>
            {check && (
              <ul className="bo-issues">
                <li><span className={`tag ${check.answers ? "tag-live" : "tag-declined"}`}>{check.answers ? "✓" : "✗"}</span><span>It answers at its address</span></li>
                <li><span className={`tag ${check.isCopy ? "tag-live" : "tag-declined"}`}>{check.isCopy ? "✓" : "✗"}</span><span>It runs as a dedicated copy</span></li>
                <li><span className={`tag ${check.reported ? "tag-live" : "tag-declined"}`}>{check.reported ? "✓" : "✗"}</span><span>It has reported to the back office</span></li>
              </ul>
            )}
            {check?.problem && <div className="case-error" role="status">{check.problem}</div>}
            {check?.ready && check.adminSignedIn && <p className="label">The copy works, and its first admin has already signed in: nothing more to send.</p>}
            {check?.invite && (
              <div className="temp-pw" role="status">
                <div className="temp-pw-text">
                  <strong>The copy works. Send this to {check.invite.name} ({check.invite.email})</strong>
                  <span className="label">Their one-use invite: valid 72 hours from the copy&apos;s first start. They choose a password and arrive in their own console.</span>
                </div>
                <code className="temp-pw-code bo-link-code">{check.invite.link}</code>
                <button className="btn" onClick={() => copyText("invite", check.invite!.link)}>{copied === "invite" ? "Copied" : "Copy"}</button>
              </div>
            )}
            {!check && st?.checked_at && <span className="label">Last checked {when(st.checked_at)}: {st.check_result}</span>}
          </li>
        </ol>
      )}
      {err && <div className="case-error" role="alert">{err}</div>}
    </div>
  );
}

/** Two-factor set-up, required before anything else in the back office (Dec 5, lib/backoffice/twoFactor.ts). */
function SetUpTwoFactor({ me, onDone }: { me: Me; onDone: () => void }) {
  const [setup, setSetup] = useState<{ key: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function act(action: "tf_start" | "tf_confirm") {
    setBusy(true);
    setError(null);
    const out = await post("/api/back-office/auth", { action, code });
    setBusy(false);
    if (!out.ok) { setError(out.j.error ?? "That didn't work. Try again."); return; }
    setCode("");
    if (action === "tf_start") setSetup({ key: String(out.j.key), qr: String(out.j.qr) });
    else setCodes(out.j.recoveryCodes as string[]);
  }
  const signOut = <button type="button" className="auth-link" onClick={async () => { await post("/api/back-office/auth", { action: "signout" }); onDone(); }}>Sign out</button>;
  return (
    <AuthShell product="Back office" aside={signOut}>
      <div className="auth-card">
        {codes ? (
          <>
            <h1 className="auth-title">Save your recovery codes</h1>
            <p className="auth-lead">Shown once. Keep them somewhere safe, away from your phone (a password manager, or printed). Each one signs you in once if you lose your phone.</p>
            <div className="tf-codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
            <button type="button" className="btn" onClick={() => navigator.clipboard?.writeText(codes.join("\n")).catch(() => {})}>Copy</button>
            <button type="button" className="auth-submit" onClick={onDone}>I&apos;ve saved them: continue</button>
          </>
        ) : setup ? (
          <form onSubmit={(e) => { e.preventDefault(); void act("tf_confirm"); }} noValidate className="dev-stack">
            <h1 className="auth-title">Set up two-factor sign-in</h1>
            <p className="auth-lead">1. Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password or similar) and scan this code.</p>
            <div className="tf-qr" dangerouslySetInnerHTML={{ __html: setup.qr }} aria-label="QR code for your authenticator app" role="img" />
            <p className="auth-hint">Can&apos;t scan it? Add an account by hand with this key: <span className="tf-key">{setup.key}</span></p>
            <div className="auth-field">
              <label htmlFor="bo-tf-code">2. Type the 6-digit code the app shows</label>
              <input id="bo-tf-code" inputMode="numeric" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="123 456" />
            </div>
            {error && <div className="auth-error" role="alert">{error}</div>}
            <button className="auth-submit" type="submit" disabled={busy || code.trim().length < 6}>{busy ? "Checking…" : "Turn on and continue"}</button>
          </form>
        ) : (
          <>
            <h1 className="auth-title">Set up two-factor sign-in</h1>
            <p className="auth-lead">The back office shows every client, so every Orkestra team account signs in with a code from a phone as well as a password. Set it up once, {me.name.split(" ")[0]}, and you&apos;re in.</p>
            {error && <div className="auth-error" role="alert">{error}</div>}
            <button type="button" className="auth-submit" disabled={busy} onClick={() => act("tf_start")}>{busy ? "Starting…" : "Set up two-factor"}</button>
          </>
        )}
      </div>
    </AuthShell>
  );
}

/** Your own account (Dec 5): two-factor on since when, recovery codes left, new recovery codes. */
export function AccountSection() {
  const me = useMe();
  const [status, setStatus] = useState<{ since: string | null; recoveryLeft: number } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [asking, setAsking] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const out = await post("/api/back-office/auth", { action: "tf_status" });
    if (out.ok) setStatus({ since: out.j.since ?? null, recoveryLeft: Number(out.j.recoveryLeft ?? 0) });
  }, []);
  useEffect(() => { void load(); }, [load]);
  const recovered = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("recovery") : null;
  return (
    <>
      <h2 className="bo-title">Your account</h2>
      <dl className="summary">
        <div><dt>Name</dt><dd>{me.name}</dd></div>
        <div><dt>Email</dt><dd>{me.email}</dd></div>
        <div><dt>Role</dt><dd>{me.roleName}</dd></div>
      </dl>
      <h3 className="dev-h">Two-factor sign-in</h3>
      {recovered !== null && /^\d+$/.test(recovered) && <div className="secret-box" role="status"><b>You signed in with a recovery code.</b> {recovered === "0" ? "You have none left: make new ones below." : `You have ${recovered} left.`}</div>}
      {codes && (
        <div className="secret-box" role="status">
          <b>Your new recovery codes</b>
          <p className="label">Shown once; the old ones no longer work. Keep them somewhere safe, away from your phone.</p>
          <div className="tf-codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
          <div className="dev-row">
            <button className="btn" onClick={() => navigator.clipboard?.writeText(codes.join("\n")).catch(() => {})}>Copy</button>
            <button className="btn btn-primary" onClick={() => setCodes(null)}>I&apos;ve saved them</button>
          </div>
        </div>
      )}
      {status && (
        <p className="label">
          On since {status.since ? new Date(status.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"}. Required for every
          Orkestra team account. {status.recoveryLeft} recovery code{status.recoveryLeft === 1 ? "" : "s"} left. To move it to a new phone, ask an Owner or Admin to reset it on the Team page.
        </p>
      )}
      {asking ? (
        <form className="dev-row" onSubmit={async (e) => {
          e.preventDefault();
          setError(null);
          const out = await post("/api/back-office/auth", { action: "tf_recovery", code });
          if (!out.ok) { setError(out.j.error ?? "That didn't work."); return; }
          setCodes(out.j.recoveryCodes as string[]); setAsking(false); setCode(""); void load();
        }}>
          <input className="filter-input dev-input" autoComplete="one-time-code" placeholder="Code from your app" aria-label="Code from your app" value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
          <button className="btn btn-primary" type="submit" disabled={code.trim().length < 6}>Make new codes</button>
          <button className="btn" type="button" onClick={() => { setAsking(false); setCode(""); setError(null); }}>Cancel</button>
        </form>
      ) : (
        <div className="dev-row"><button className="btn" onClick={() => setAsking(true)}>New recovery codes</button></div>
      )}
      {error && <div className="case-error" role="alert">{error}</div>}
    </>
  );
}
