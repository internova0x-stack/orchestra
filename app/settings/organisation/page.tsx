"use client";

import { useEffect, useState } from "react";
import { CompanyForm } from "../../components/CompanyForm";
import { SetCard } from "../Card";

// Settings → Organisation (Dec 5): who the organisation is, where its data is kept, its plan and company checks, and its
// sample data. Company checks live here too (Dec 5, Tomi: "Remove company checks and put it in profile"): a signed-up
// company's operations admins fill them in and see their progress below the summary (#checks). Read here; each thing is changed where it lives (the back office sets markets and the data region).

interface Who {
  permissions: string[];
  organisation: { name: string; address?: string | null; website?: string | null; useCase: string; country: string | null; markets: string[]; status: string } | null;
  dataRegion: { name: string | null; hosting: string } | null;
  checks: string | null;
  registration?: { given: number; total: number; sent: boolean; more: boolean } | null;
  sampleData?: boolean;
  demo?: boolean;
}

const STATUS: Record<string, string> = { onboarding: "Setting up", listening: "Listening (Alexis reads, doesn't reply)", live: "Live", paused: "Paused by Orkestra" };

/** Where the company's registration stands, in words (Dec 5). */
function checksText(w: Who) {
  if (w.checks === null) return "Done by the Orkestra team when it set up your company";
  if (w.checks === "not_needed") return "Not needed";
  if (w.checks === "approved") return "Approved by Orkestra";
  if (w.checks === "rejected") return "Not approved";
  const r = w.registration;
  if (r?.sent) return "With Orkestra for review";
  return `${r?.more ? "Orkestra asked for more" : "Not sent yet"}${r ? ` · ${r.given} of ${r.total} given` : ""}`;
}

export default function OrganisationSettings() {
  const [who, setWho] = useState<Who | null>(null);
  const [removing, setRemoving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { fetch("/api/staff/users", { cache: "no-store" }).then((r) => r.json()).then(setWho).catch(() => {}); }, []);
  // View more and old /company links arrive with #checks; the section appears only once loaded, so scroll to it then.
  useEffect(() => { if (who && window.location.hash === "#checks") setTimeout(() => document.getElementById("checks")?.scrollIntoView({ block: "start" }), 300); }, [who]);
  if (!who) return <div className="empty">Loading…</div>;
  const o = who.organisation;
  const can = (p: string) => who.permissions.includes(p);

  async function removeSample() {
    if (!window.confirm("Remove the sample data? The sample customers, conversations and cases are deleted, and your real channels can then be switched on. The activity log is kept.")) return;
    setRemoving(true);
    setErr(null);
    const r = await fetch("/api/sample-data", { method: "POST" }).catch(() => null);
    if (r?.ok) window.location.reload(); else { setRemoving(false); setErr("The sample data couldn't be removed. Please try again."); }
  }

  return (
    <div className="set-body">
      <SetCard title="Organisation" intro="Your company as Orkestra knows it. Orkestra sets the markets and where your data is stored.">
      <dl className="summary">
        <div><dt>Name</dt><dd>{o?.name ?? "—"}</dd></div>
        {o?.address && <div><dt>Address</dt><dd>{o.address}</dd></div>}
        {o?.website && <div><dt>Website</dt><dd><a className="case-link" href={o.website} target="_blank" rel="noopener noreferrer">{o.website.replace(/^https:\/\//, "")}</a></dd></div>}
        {o && <div><dt>What it does</dt><dd>{o.useCase}</dd></div>}
        {o?.country && <div><dt>Home country</dt><dd>{o.country}<span className="label"> · sets the currency you're billed in</span></dd></div>}
        {o && o.markets.length > 0 && <div><dt>Markets</dt><dd>{o.markets.join(", ")}<span className="label"> · where your customers are; Orkestra adds markets</span></dd></div>}
        {o && <div><dt>Status</dt><dd>{STATUS[o.status] ?? o.status}</dd></div>}
        {who.dataRegion && <div><dt>Your data is stored in</dt><dd>{who.dataRegion.name ?? "Not recorded yet: ask Orkestra"}<span className="label"> · {who.dataRegion.hosting === "dedicated" ? "your own dedicated copy" : "Orkestra's shared platform"}. Your customers' conversations and the activity log are kept there.</span></dd></div>}
        {who.checks !== "not_needed" && <div><dt>Company checks</dt><dd>{checksText(who)}{who.checks && who.checks !== "not_needed" && can("company_checks") && <> · <a className="case-link" href="#checks">See below</a></>}</dd></div>}
        {can("billing_view") && <div><dt>Plan and usage</dt><dd><a className="case-link" href="/billing">Open plan and usage</a></dd></div>}
      </dl>
      </SetCard>
      {who.checks && who.checks !== "not_needed" && can("company_checks") && (
        <SetCard id="checks" title="Company checks" intro="What Orkestra checks before Alexis answers your customers: your registration, who runs and owns the company, and your licence where one is needed.">
          <CompanyForm api="/api/company" embedded />
        </SetCard>
      )}
      {who.sampleData && (
        <SetCard id="sample-data" title="Sample data">
          <p className="label">Your console has sample customers to explore with: turn on Sandbox at the top of any screen to see their conversations. Your website chat, support email, API keys and helpdesk stay off while it's here. It goes by itself when you connect your own system in Developers → Connectors, or you can remove it now; the Sandbox toggle goes with it.</p>
          {can("data_erase")
            ? <div className="dev-row"><button className="btn int-danger" onClick={removeSample} disabled={removing}>{removing ? "Removing…" : "Remove sample data"}</button></div>
            : <p className="label">An operations admin can remove it.</p>}
          {err && <div className="case-error" role="alert">{err}</div>}
        </SetCard>
      )}
    </div>
  );
}
