"use client";

import { use, useEffect, useState } from "react";
import { AuthMessage, AuthShell } from "../../components/AuthShell";

// Choosing a new console password from an emailed reset link (lib/passwordReset.ts): one use, valid for an hour.

export default function ResetPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [reset, setReset] = useState<{ email: string } | null | "gone">(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`/api/auth/reset/${encodeURIComponent(token)}`, { cache: "no-store" }).then(async (r) => setReset(r.ok ? await r.json() : "gone")).catch(() => setReset("gone"));
  }, [token]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await fetch(`/api/auth/reset/${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r || !r.ok || j.ok === false) { setError(j.error ?? "That didn't work. Try again."); return; }
    window.location.assign("/");
  }
  if (reset === null) return null;
  return (
    <AuthShell>
      {reset === "gone" ? (
        <AuthMessage title="This link no longer works">It has been used, has expired or was replaced by a newer one. <a href="/signin?forgot=1">Ask for a new link</a>.</AuthMessage>
      ) : (
        <form className="auth-card" onSubmit={submit} noValidate>
          <h1 className="auth-title">Choose a new password</h1>
          <p className="auth-lead">Your other sessions will be signed out.</p>
          <div className="auth-field">
            <label htmlFor="reset-email">Work email</label>
            <input id="reset-email" type="email" value={reset.email} readOnly autoComplete="username" />
          </div>
          <div className="auth-field">
            <label htmlFor="reset-password">New password</label>
            <input id="reset-password" type="password" autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            <span className="auth-hint">At least 10 characters, with a number.</span>
          </div>
          {error && <div className="auth-error" role="alert">{error}</div>}
          <button className="auth-submit" type="submit" disabled={busy || !password}>{busy ? "Saving…" : "Save and sign in"}</button>
        </form>
      )}
    </AuthShell>
  );
}
