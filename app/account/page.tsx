"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";

// Your own account: who you are, your role, where your organisation's data is stored, changing your password
// (required after a temporary one) and two-factor sign-in (lib/twoFactor.ts; required when the company says so).

function Account() {
  const params = useSearchParams();
  const first = params.get("first") === "1";
  const [me, setMe] = useState<{ name: string; email: string | null; roleName: string; must_change: boolean; must_two_factor?: boolean } | null>(null);
  const [region, setRegion] = useState<{ name: string | null; hosting: string } | null>(null);
  const [org, setOrg] = useState<{ name: string; useCase: string } | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => { fetch("/api/staff/users", { cache: "no-store" }).then((r) => r.json()).then((j) => { setMe(j.me ?? null); setRegion(j.dataRegion ?? null); setOrg(j.organisation ?? null); }).catch(() => {}); }, []);

  async function change(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    setErr(null);
    const res = await fetch("/api/auth/password", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ current, next }) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.ok === false) { setErr(j.error ?? "That didn't go through."); return; }
    setCurrent("");
    setNext("");
    if (me?.must_change) { window.location.assign("/"); return; }
    setMsg("Password changed.");
  }

  if (!me) return <div className="empty">Loading…</div>;
  return (
    <div className="dev-body">
      {(first || me.must_change) && <div className="secret-box" role="status"><b>Choose your own password.</b> You signed in with a temporary one; choose a new one to carry on.</div>}
      {!me.must_change && me.must_two_factor && <div className="secret-box" role="status"><b>Set up two-factor sign-in.</b> Your company requires it. Set it up below to carry on to the console.</div>}
      <dl className="summary">
        <div><dt>Name</dt><dd>{me.name}</dd></div>
        <div><dt>Email</dt><dd>{me.email}</dd></div>
        <div><dt>Role</dt><dd>{me.roleName}</dd></div>
        {org && <div><dt>Organisation</dt><dd>{org.name}<span className="label"> · {org.useCase}</span></dd></div>}
        {region && <div><dt>Your data is stored in</dt><dd>{region.name ?? "Not recorded yet: ask Orkestra"}<span className="label"> · {region.hosting === "dedicated" ? "your own dedicated copy" : "Orkestra's shared platform"}. Your customers' conversations and the activity log are kept there.</span></dd></div>}
      </dl>
      <h3 className="dev-h">Change your password</h3>
      <form className="dev-stack" onSubmit={change} style={{ maxWidth: 420 }}>
        <label className="sr-only" htmlFor="cur">Current password</label>
        <input id="cur" className="filter-input" type="password" autoComplete="current-password" placeholder={me.must_change ? "Temporary password" : "Current password"} value={current} onChange={(e) => setCurrent(e.target.value)} />
        <label className="sr-only" htmlFor="new">New password</label>
        <input id="new" className="filter-input" type="password" autoComplete="new-password" placeholder="New password (10+ characters, with a number)" value={next} onChange={(e) => setNext(e.target.value)} />
        {err && <div className="case-error" role="alert">{err}</div>}
        {msg && <div className="label" role="status">{msg}</div>}
        <button className="btn btn-primary" type="submit" disabled={!current || !next}>Change password</button>
      </form>
      {!me.must_change && <TwoFactor required={Boolean(me.must_two_factor)} recoveryLeft={params.get("recovery")} />}
    </div>
  );
}

interface TfStatus { on: boolean; since: string | null; recoveryLeft: number; required: boolean }

/** Two-factor sign-in: set up with an authenticator app, recovery codes, turn off (lib/twoFactor.ts). */
function TwoFactor({ required, recoveryLeft }: { required: boolean; recoveryLeft: string | null }) {
  const [status, setStatus] = useState<TfStatus | null>(null);
  const [setup, setSetup] = useState<{ key: string; qr: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [asking, setAsking] = useState<"off" | "recovery" | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () => fetch("/api/account/two-factor", { cache: "no-store" }).then((r) => r.json()).then((j) => setStatus(typeof j.on === "boolean" ? j : null)).catch(() => {});
  useEffect(() => { load(); }, []);

  async function act(action: string) {
    setErr(null);
    setBusy(true);
    try {
      const res = await fetch("/api/account/two-factor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action, code }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok || j.ok === false) { setErr(j.error ?? "That didn't go through."); return; }
      setCode("");
      if (action === "start") setSetup({ key: j.key, qr: j.qr });
      if (j.recoveryCodes) { setCodes(j.recoveryCodes); setSetup(null); }
      if (action === "off") setAsking(null);
      if (action === "recovery") setAsking(null);
      await load();
    } finally {
      setBusy(false);
    }
  }

  if (!status) return null;
  const left = recoveryLeft !== null && /^\d+$/.test(recoveryLeft) ? Number(recoveryLeft) : null;
  return (
    <>
      <h3 className="dev-h">Two-factor sign-in</h3>
      {left !== null && <div className="secret-box" role="status"><b>You signed in with a recovery code.</b> {left === 0 ? "You have none left: make new ones below." : `You have ${left} left.`}</div>}
      {codes && (
        <div className="secret-box" role="status">
          <b>Your recovery codes</b>
          <p className="label">Shown once. Keep them somewhere safe, away from your phone (a password manager, or printed). Each one signs you in once if you lose your phone.</p>
          <div className="tf-codes">{codes.map((c) => <span key={c}>{c}</span>)}</div>
          <div className="dev-row">
            <button className="btn" onClick={() => navigator.clipboard?.writeText(codes.join("\n")).catch(() => {})}>Copy</button>
            <button className="btn btn-primary" onClick={() => { setCodes(null); if (required) window.location.assign("/"); }}>{required ? "I've saved them: continue" : "I've saved them"}</button>
          </div>
        </div>
      )}
      {status.on ? (
        <div className="dev-stack" style={{ maxWidth: 520 }}>
          <p className="label">On since {status.since ? new Date(status.since).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "—"}. After your password, you type the code from your authenticator app. {status.recoveryLeft} recovery code{status.recoveryLeft === 1 ? "" : "s"} left.{status.required ? " Your company requires it." : ""}</p>
          {asking ? (
            <form className="dev-row" onSubmit={(e) => { e.preventDefault(); act(asking); }}>
              <input className="filter-input dev-input" autoComplete="one-time-code" placeholder="Code from your app" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code from your app" autoFocus />
              <button className={`btn${asking === "off" ? " int-danger" : " btn-primary"}`} type="submit" disabled={busy || code.trim().length < 6}>{asking === "off" ? "Turn off" : "Make new codes"}</button>
              <button className="btn" type="button" onClick={() => { setAsking(null); setCode(""); setErr(null); }}>Cancel</button>
            </form>
          ) : (
            <div className="dev-row">
              <button className="btn" onClick={() => setAsking("recovery")}>New recovery codes</button>
              {!status.required && <button className="btn int-danger" onClick={() => setAsking("off")}>Turn off</button>}
            </div>
          )}
        </div>
      ) : setup ? (
        <div className="dev-stack" style={{ maxWidth: 520 }}>
          <p className="label">1. Open an authenticator app on your phone (Google Authenticator, Microsoft Authenticator, 1Password or similar) and scan this code.</p>
          <div className="tf-qr" dangerouslySetInnerHTML={{ __html: setup.qr }} aria-label="QR code for your authenticator app" role="img" />
          <p className="label">Can&apos;t scan it? Add an account by hand with this key: <span className="tf-key">{setup.key}</span></p>
          <p className="label">2. Type the 6-digit code the app shows.</p>
          <form className="dev-row" onSubmit={(e) => { e.preventDefault(); act("confirm"); }}>
            <input className="filter-input dev-input" inputMode="numeric" autoComplete="one-time-code" placeholder="123 456" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code from your app" autoFocus />
            <button className="btn btn-primary" type="submit" disabled={busy || code.trim().length < 6}>Turn on</button>
          </form>
        </div>
      ) : !codes && (
        <div className="dev-stack" style={{ maxWidth: 520 }}>
          <p className="label">Protect your account with a code from your phone, typed after your password. {required ? "Your company requires it." : "Recommended for everyone."}</p>
          <div className="dev-row"><button className="btn btn-primary" onClick={() => act("start")} disabled={busy}>Set up two-factor</button></div>
        </div>
      )}
      {err && <div className="case-error" role="alert">{err}</div>}
    </>
  );
}

export default function AccountPage() {
  return <Suspense fallback={null}><Account /></Suspense>;
}
