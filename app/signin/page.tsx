"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { AuthShell } from "../components/AuthShell";

// Signing in to the bank's support console (lib/auth.ts). The first time, with no accounts yet, it creates the first
// operations admin instead.

const safe = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/signin") ? n : "/");

function SignIn() {
  const params = useSearchParams();
  const [setup, setSetup] = useState<boolean | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState(params.get("email") ?? "");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Forgot your password (Dec 4): ask for a reset link by email (lib/passwordReset.ts).
  const [forgot, setForgot] = useState(params.get("forgot") === "1");
  const [asked, setAsked] = useState(false);
  // Arriving from a confirmed sign-up (lib/signup.ts): the account is ready.
  const ready = params.get("ready") === "1";
  // Two-factor (lib/twoFactor.ts): after the right password, the code from the authenticator app.
  const [ticket, setTicket] = useState<string | null>(null);
  const [code, setCode] = useState("");

  useEffect(() => {
    fetch("/api/auth/signin", { cache: "no-store" }).then((r) => r.json()).then((j) => setSetup(Boolean(j.needsSetup))).catch(() => setSetup(false));
  }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(setup ? "/api/auth/setup" : "/api/auth/signin", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(setup ? { name, email, password } : { email, password }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) { setError(json.error ?? "That didn't work. Try again."); return; }
      if (json.twoFactor && json.ticket) { setTicket(json.ticket); setCode(""); setPassword(""); return; }
      window.location.assign(safe(params.get("next")));
    } catch {
      setError("Couldn't reach the app's server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function sendCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/two-factor", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ticket, code }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || json.ok === false) {
        setError(json.error ?? "That didn't work. Try again.");
        if (json.again) setTicket(null);
        setCode("");
        return;
      }
      const next = safe(params.get("next"));
      // Signed in with a recovery code: say how many are left on the Account page.
      window.location.assign(typeof json.recoveryLeft === "number" ? `/settings?recovery=${json.recoveryLeft}` : next);
    } catch {
      setError("Couldn't reach the app's server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  async function askForLink(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/forgot", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email }) });
      if (!res.ok) { setError("That didn't work. Try again."); return; }
      setAsked(true);
    } catch {
      setError("Couldn't reach the app's server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const backToSignIn = <button type="button" className="auth-link" onClick={() => { setForgot(false); setAsked(false); setError(null); }}>Back to sign in</button>;

  if (setup === null) return null;
  if (ticket) {
    return (
      <form className="auth-card" onSubmit={sendCode} noValidate>
        <h1 className="auth-title">Enter your code</h1>
        <p className="auth-lead">Open your authenticator app and type the 6-digit code for Orkestra.</p>
        <div className="auth-field">
          <label htmlFor="code">Code</label>
          <input id="code" inputMode="text" autoComplete="one-time-code" autoFocus value={code} onChange={(e) => setCode(e.target.value)} placeholder="123 456" />
          <span className="auth-hint">No phone? Type one of your recovery codes instead.</span>
        </div>
        {error && <div className="auth-error" role="alert">{error}</div>}
        <button className="auth-submit" type="submit" disabled={busy || code.trim().length < 6}>{busy ? "Checking…" : "Continue"}</button>
        <button type="button" className="auth-link" onClick={() => { setTicket(null); setError(null); setCode(""); }}>Back to sign in</button>
        <p className="auth-note">Lost your phone and your recovery codes? Ask an operations or IT admin in your team to reset your two-factor.</p>
      </form>
    );
  }
  if (forgot && !setup) {
    return asked ? (
      <div className="auth-card">
        <h1 className="auth-title">Check your email</h1>
        <p className="auth-lead">If {email.trim()} has a console account, we&apos;ve sent it a link to choose a new password. The link works once, for an hour.</p>
        <p className="auth-note">Nothing arrived after a few minutes? Check your spam folder, or ask an operations or IT admin in your team to give you a temporary password.</p>
        {backToSignIn}
      </div>
    ) : (
      <form className="auth-card" onSubmit={askForLink} noValidate>
        <h1 className="auth-title">Reset your password</h1>
        <p className="auth-lead">Enter your work email and we&apos;ll send you a link to choose a new password.</p>
        <div className="auth-field">
          <label htmlFor="email">Work email</label>
          <input id="email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        {error && <div className="auth-error" role="alert">{error}</div>}
        <button className="auth-submit" type="submit" disabled={busy || !email.trim()}>{busy ? "Sending…" : "Send the link"}</button>
        {backToSignIn}
      </form>
    );
  }
  return (
    <form className="auth-card" onSubmit={submit} noValidate>
      <h1 className="auth-title">{setup ? "Set up your console" : "Sign in to your account"}</h1>
      {ready && !setup && <p className="auth-note" role="status">Your account is ready. Sign in with the email and password you chose.</p>}
      {setup && <p className="auth-lead">Create the first account. It&apos;s an operations admin, who then adds the rest of the team.</p>}
      {setup && (
        <div className="auth-field">
          <label htmlFor="name">Your name</label>
          <input id="name" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
      )}
      <div className="auth-field">
        <label htmlFor="email">Work email</label>
        <input id="email" type="email" autoComplete="username" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      <div className="auth-field">
        <div className="auth-label-row">
          <label htmlFor="password">Password</label>
          {!setup && <button type="button" className="auth-link" onClick={() => { setForgot(true); setError(null); setPassword(""); }}>Forgot your password?</button>}
        </div>
        <input id="password" type="password" autoComplete={setup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
        {setup && <span className="auth-hint">At least 10 characters, with a number.</span>}
      </div>
      {error && <div className="auth-error" role="alert">{error}</div>}
      <button className="auth-submit" type="submit" disabled={busy || !email || !password || (setup && !name)}>{busy ? "Signing in…" : setup ? "Create account and sign in" : "Sign in"}</button>
    </form>
  );
}

export default function SignInPage() {
  return (
    <AuthShell aside={<>New to the team? Ask your operations admin to add you. New company? <a href="/get-started">Get started</a></>}>
      <Suspense fallback={null}><SignIn /></Suspense>
    </AuthShell>
  );
}
