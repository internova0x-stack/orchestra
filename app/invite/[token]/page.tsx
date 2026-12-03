"use client";

import { use, useEffect, useState } from "react";
import { AuthMessage, AuthShell } from "../../components/AuthShell";

// The first-admin invite (back office, step 3): the institution's first operations admin chooses a password and is
// signed in to its support console. The link is one-use and valid for 72 hours.

export default function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [invite, setInvite] = useState<{ client: string; name: string; email: string } | null | "gone">(null);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    fetch(`/api/invite/${encodeURIComponent(token)}`, { cache: "no-store" }).then(async (r) => setInvite(r.ok ? await r.json() : "gone")).catch(() => setInvite("gone"));
  }, [token]);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const r = await fetch(`/api/invite/${encodeURIComponent(token)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ password }) }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    setBusy(false);
    if (!r || !r.ok || j.ok === false) { setError(j.error ?? "That didn't work. Try again."); return; }
    window.location.assign("/");
  }
  if (invite === null) return null;
  return (
    <AuthShell>
      {invite === "gone" ? (
        <AuthMessage title="This invite link no longer works">It has been used, has expired or was replaced. Ask the Orkestra team for a new one.</AuthMessage>
      ) : (
        <form className="auth-card" onSubmit={submit} noValidate>
          <h1 className="auth-title">Set up your console</h1>
          <p className="auth-lead">Welcome, {invite.name}. You&apos;re setting up the support console for {invite.client} as its first operations admin. You then add the rest of your team.</p>
          <div className="auth-field">
            <label htmlFor="invite-email">Work email</label>
            <input id="invite-email" type="email" value={invite.email} readOnly autoComplete="username" />
          </div>
          <div className="auth-field">
            <label htmlFor="invite-password">Choose a password</label>
            <input id="invite-password" type="password" autoComplete="new-password" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
            <span className="auth-hint">At least 10 characters, with a number.</span>
          </div>
          {error && <div className="auth-error" role="alert">{error}</div>}
          <button className="auth-submit" type="submit" disabled={busy || !password}>{busy ? "Setting up…" : "Create my account and sign in"}</button>
        </form>
      )}
    </AuthShell>
  );
}
