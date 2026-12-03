"use client";

import { Suspense, useState } from "react";
import { useSearchParams } from "next/navigation";
import { safeNext } from "@/lib/sitePassword";
import { AuthShell } from "../components/AuthShell";

function LoginForm() {
  const params = useSearchParams();
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/login", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) { setError((json as { error?: string }).error ?? "That didn't work. Try again."); return; }
      window.location.assign(safeNext(params.get("next")));
    } catch {
      setError("Couldn't reach the app's server. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="auth-card" onSubmit={submit} noValidate>
      <h1 className="auth-title">This site is private</h1>
      <p className="auth-lead">Enter the password you were given to continue.</p>
      <div className="auth-field">
        <label htmlFor="site-password">Password</label>
        <input id="site-password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
      </div>
      {error && <div className="auth-error" role="alert">{error}</div>}
      <button className="auth-submit" type="submit" disabled={busy || !password}>{busy ? "Checking…" : "Continue"}</button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <AuthShell>
      <Suspense fallback={null}><LoginForm /></Suspense>
    </AuthShell>
  );
}
