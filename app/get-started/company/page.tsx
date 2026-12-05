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
    <AuthShell wide aside={<a href="/">Finish later and open the console</a>}>
      <RegSteps at={3} />
      <div className="auth-card reg-card">
        <h1 className="auth-title">Tell us about your company</h1>
        <p className="auth-lead">
          The last step of registering. We check every company before Alexis answers its customers. Give what you have now;
          anything missing can be added later from the console, where you&apos;ll see what&apos;s still needed.
        </p>
        {state === "loading" ? <p className="label">Loading…</p>
          : state === "sent" ? (
            <div className="reg-done" role="status">
              <p><b>Sent for review.</b> We&apos;ll email you when your company is approved, or if we need anything more. Meanwhile, set up your rules, team and channels.</p>
              <a className="auth-submit" href="/">Open the console</a>
            </div>
          ) : <CompanyForm api="/api/company" registration onSent={() => setState("sent")} />}
      </div>
    </AuthShell>
  );
}
