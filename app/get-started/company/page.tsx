"use client";

import { useEffect, useState } from "react";
import { AuthShell, RegSteps } from "../../components/AuthShell";
import { CompanyForm } from "../../components/CompanyForm";

// Registration, step 3 (Tomi, Dec 5: "Isn't that part of the registration process? By the time users are in, we should
// have that information"). After confirming their email and signing in, a signed-up company's admin gives its company
// details, directors and owners and documents here, before the console, and sends them for review. Anything they don't
// have yet can wait: "Finish later" opens the console, where Company checks shows what is still missing.

export default function RegisterCompany() {
  const [state, setState] = useState<"loading" | "ready" | "sent">("loading");
  useEffect(() => {
    fetch("/api/staff/users", { cache: "no-store" }).then(async (r) => {
      if (r.status === 401) { window.location.assign("/signin?next=/get-started/company"); return; }
      const j = await r.json().catch(() => ({}));
      // Only a company that signed itself up and hasn't been approved, and only its operations admins.
      if (j.checks !== "pending" || !(j.permissions ?? []).includes("company_checks")) { window.location.assign("/"); return; }
      setState("ready");
    }).catch(() => setState("ready"));
  }, []);
  return (
    <AuthShell wide aside={state === "sent" ? undefined : <a href="/">Finish later and open the console</a>}>
      <RegSteps at={3} />
      {state === "sent" ? (
        <div className="auth-card reg-sent" role="status">
          <span className="reg-sent-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="28" height="28"><path d="M6 12.5 10.2 16.5 18 8" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" /></svg>
          </span>
          <h1 className="auth-title">Sent for review</h1>
          <p className="auth-lead">
            We&apos;ll email you when your company is approved, or if we need anything more. Meanwhile, you can set up your rules,
            team and channels.
          </p>
          <a className="auth-submit auth-submit-link" href="/">Open the console</a>
        </div>
      ) : (
        <div className="auth-card reg-card">
          <h1 className="auth-title">Tell us about your company</h1>
          <p className="auth-lead">
            The last step of registering. We check every company before Alexis answers its customers. Give what you have now;
            anything missing can be added later from the console, where you&apos;ll see what&apos;s still needed.
          </p>
          {state === "loading" ? <p className="label">Loading…</p>
            : <CompanyForm api="/api/company" registration onSent={() => setState("sent")} />}
        </div>
      )}
    </AuthShell>
  );
}
