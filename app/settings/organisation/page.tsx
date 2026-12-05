"use client";

import { useEffect, useState } from "react";

// Settings → Organisation (Dec 5): who the organisation is, where its data is kept, its plan and company checks, and its
// sample data. Read here; each thing is changed where it lives (the back office sets markets and the data region).

interface Who {
  permissions: string[];
  organisation: { name: string; useCase: string; country: string | null; markets: string[]; status: string } | null;
  dataRegion: { name: string | null; hosting: string } | null;
  checks: string | null;
  sampleData?: boolean;
  demo?: boolean;
}

const STATUS: Record<string, string> = { onboarding: "Setting up", listening: "Listening (Alexis reads, doesn't reply)", live: "Live", paused: "Paused by Orkestra" };
const CHECKS: Record<string, string> = { pending: "Waiting for Orkestra's review", approved: "Approved", rejected: "Not approved: see Company checks", more: "Orkestra asked for more" };

export default function OrganisationSettings() {
  const [who, setWho] = useState<Who | null>(null);
  const [removing, setRemoving] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { fetch("/api/staff/users", { cache: "no-store" }).then((r) => r.json()).then(setWho).catch(() => {}); }, []);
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
    <div className="dev-body">
      <dl className="summary">
        <div><dt>Name</dt><dd>{o?.name ?? "—"}</dd></div>
        {o && <div><dt>What it does</dt><dd>{o.useCase}</dd></div>}
        {o?.country && <div><dt>Home country</dt><dd>{o.country}<span className="label"> · sets the currency you're billed in</span></dd></div>}
        {o && o.markets.length > 0 && <div><dt>Markets</dt><dd>{o.markets.join(", ")}<span className="label"> · where your customers are; Orkestra adds markets</span></dd></div>}
        {o && <div><dt>Status</dt><dd>{STATUS[o.status] ?? o.status}</dd></div>}
        {who.dataRegion && <div><dt>Your data is stored in</dt><dd>{who.dataRegion.name ?? "Not recorded yet: ask Orkestra"}<span className="label"> · {who.dataRegion.hosting === "dedicated" ? "your own dedicated copy" : "Orkestra's shared platform"}. Your customers' conversations and the activity log are kept there.</span></dd></div>}
        {who.checks && <div><dt>Company checks</dt><dd>{CHECKS[who.checks] ?? who.checks}{can("company_checks") && <> · <a className="case-link" href="/company">Open</a></>}</dd></div>}
        {can("billing_view") && <div><dt>Plan and usage</dt><dd><a className="case-link" href="/billing">Open plan and usage</a></dd></div>}
      </dl>
      {who.sampleData && (
        <>
          <h3 className="dev-h">Sample data</h3>
          <p className="label">Your console has invented customers and conversations to explore with. Your website chat, support email, API keys and helpdesk stay off until it goes. It goes by itself when you connect your own system on the API page.</p>
          {can("data_erase")
            ? <div className="dev-row"><button className="btn int-danger" onClick={removeSample} disabled={removing}>{removing ? "Removing…" : "Remove sample data"}</button></div>
            : <p className="label">An operations admin can remove it.</p>}
          {err && <div className="case-error" role="alert">{err}</div>}
        </>
      )}
    </div>
  );
}
