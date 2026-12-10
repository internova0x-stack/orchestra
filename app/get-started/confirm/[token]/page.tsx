"use client";

import { use, useEffect, useState } from "react";
import { AuthMessage, AuthShell, RegSteps } from "../../../components/AuthShell";

// The link from the sign-up email (lib/signup.ts): a button creates the account, so a mail scanner that opens the link
// creates nothing. Then the person signs in with the email and password they chose.

export default function ConfirmSignup({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [state, setState] = useState<"ready" | "busy" | { error: string } | { email: string }>("ready");
  // A use case without company checks (Dec 10) has no third step: after signing in, the console.
  const [company, setCompany] = useState(false);
  useEffect(() => { fetch(`/api/signup/confirm/${encodeURIComponent(token)}`, { cache: "no-store" }).then((r) => r.json()).then((j) => setCompany(j.checks !== false)).catch(() => {}); }, [token]);
  async function confirm() {
    setState("busy");
    const r = await fetch(`/api/signup/confirm/${encodeURIComponent(token)}`, { method: "POST" }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    if (!r || !r.ok || j.ok === false) { setState({ error: j.error ?? "That didn't work. Try again." }); return; }
    window.location.assign(`/signin?ready=1&email=${encodeURIComponent(j.email ?? "")}&next=${encodeURIComponent(j.checks === false ? "/" : "/get-started/company")}`);
  }
  return (
    <AuthShell>
      {typeof state === "object" && "error" in state ? (
        <AuthMessage title="This link no longer works">{state.error}</AuthMessage>
      ) : (
        <>
        <RegSteps at={2} company={company} />
        <div className="auth-card">
          <h1 className="auth-title">Confirm your email</h1>
          <p className="auth-lead">Create your company&apos;s account, then sign in with the email and password you chose.{company ? " Last, tell us about your company." : ""}</p>
          <button className="auth-submit" type="button" onClick={confirm} disabled={state === "busy"}>{state === "busy" ? "Creating your account…" : "Confirm and create my account"}</button>
        </div>
        </>
      )}
    </AuthShell>
  );
}
