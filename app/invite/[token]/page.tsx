"use client";

import { use, useEffect, useState } from "react";
import { LogoMark } from "../../components/Logo";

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
    <div className="login-page">
      <div className="banner" role="note">Prototype - simulated data</div>
      <div className="login-stage">
        <form className="login-card panel" onSubmit={submit}>
          <div className="wordmark"><LogoMark />Orchestra</div>
          {invite === "gone" ? (
            <p className="label">This invite link has been used, has expired or was replaced. Ask the Orchestra team for a new one.</p>
          ) : (
            <>
              <p className="label">Welcome, {invite.name}. You&apos;re invited to set up the support console for {invite.client}, as its first operations admin. You then add the rest of your team.</p>
              <input className="filter-input" type="email" value={invite.email} readOnly aria-label="Your work email" autoComplete="username" />
              <input className="filter-input" type="password" autoComplete="new-password" autoFocus placeholder="Choose a password (10+ characters, with a number)"
                aria-label="Choose a password" value={password} onChange={(e) => setPassword(e.target.value)} />
              {error && <div className="case-error" role="alert">{error}</div>}
              <button className="btn btn-primary" type="submit" disabled={busy || !password}>{busy ? "Setting up…" : "Create my account and sign in"}</button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
