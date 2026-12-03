"use client";

import { Suspense, useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { LogoMark } from "../components/Logo";

// Signing in to the bank's support console (lib/auth.ts). The first time, with no accounts yet, it creates the first
// operations admin instead.

const safe = (n: string | null) => (n && n.startsWith("/") && !n.startsWith("//") && !n.startsWith("/signin") ? n : "/");

function SignIn() {
  const params = useSearchParams();
  const [setup, setSetup] = useState<boolean | null>(null);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [forgot, setForgot] = useState(false);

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
      window.location.assign(safe(params.get("next")));
    } catch {
      setError("Couldn't reach the app's server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  if (setup === null) return null;
  return (
    <form className="auth-card" onSubmit={submit} noValidate>
      <h1 className="auth-title">{setup ? "Set up your console" : "Sign in to your account"}</h1>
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
          {!setup && <button type="button" className="auth-link" aria-expanded={forgot} aria-controls="forgot-note" onClick={() => setForgot((v) => !v)}>Forgot your password?</button>}
        </div>
        <input id="password" type="password" autoComplete={setup ? "new-password" : "current-password"} value={password} onChange={(e) => setPassword(e.target.value)} />
        {setup && <span className="auth-hint">At least 10 characters, with a number.</span>}
        {forgot && <p className="auth-note" id="forgot-note">Ask an operations or IT admin in your team to reset it. They&apos;ll give you a temporary password to change when you sign in.</p>}
      </div>
      {error && <div className="auth-error" role="alert">{error}</div>}
      <button className="auth-submit" type="submit" disabled={busy || !email || !password || (setup && !name)}>{busy ? "Signing in…" : setup ? "Create account and sign in" : "Sign in"}</button>
    </form>
  );
}

export default function SignInPage() {
  return (
    <div className="auth-page">
      <div className="auth-backdrop" aria-hidden="true" />
      <main className="auth-main">
        <div className="auth-brand"><LogoMark className="auth-mark" />Orkestra</div>
        <Suspense fallback={null}><SignIn /></Suspense>
        <p className="auth-aside">New to the team? Ask your operations admin to add you.</p>
      </main>
      <footer className="auth-foot">
        <span>© Orkestra</span>
        <a href="https://www.orkestra.africa/privacy">Privacy</a>
        <a href="https://www.orkestra.africa/terms">Terms</a>
      </footer>
    </div>
  );
}
