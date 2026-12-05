"use client";

import { useCallback, useEffect, useState } from "react";
import { SetCard } from "../Card";

// Settings → Notifications (Dec 5; moved from the Cases screen): when the team a case is routed to gets an email
// (lib/caseEmails.ts). Each switch is a rule: a supervisor's or operations admin's change applies at once, a support
// agent's waits for approval, like any rule change.

const EMAIL_SWITCHES = [
  ["notify_case_urgent", "An urgent case opens"],
  ["notify_case_high", "A high-urgency case opens"],
  ["notify_case_normal", "A normal case opens"],
  ["notify_case_overdue", "A case passes its response target with nobody on it"],
] as const;

export default function NotificationSettings() {
  const [switches, setSwitches] = useState<Record<string, boolean> | null>(null);
  const [perms, setPerms] = useState<string[]>([]);
  const [note, setNote] = useState<string | null>(null);
  const load = useCallback(() => fetch("/api/settings/notifications", { cache: "no-store" }).then((r) => r.json()).then((j) => setSwitches(j.switches ?? null)).catch(() => {}), []);
  useEffect(() => {
    load();
    fetch("/api/staff/users", { cache: "no-store" }).then((r) => r.json()).then((j) => setPerms(j.permissions ?? [])).catch(() => {});
  }, [load]);

  async function setSwitch(id: string, on: boolean) {
    setNote(null);
    const before = switches;
    if (switches) setSwitches({ ...switches, [id]: on });
    const r = await fetch(`/api/rules/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value: on ? "on" : "off", source: "Settings" }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j.ok) { setSwitches(before); setNote(j.error ?? "That didn't go through."); return; }
    setNote(perms.includes("rules_approve") ? "Saved: it applies to the next case." : "Your change is waiting for a supervisor's approval.");
    load();
  }

  if (!switches) return <div className="empty">Loading…</div>;
  const canEdit = perms.includes("rules_propose");
  return (
    <div className="set-body">
      <SetCard title="Case emails" intro={<>Email the team a case is routed to (its members, and its shared inbox on the <a className="case-link" href="/routing">Routing</a> page) when:</>}>
      <div className="dev-stack">
        {EMAIL_SWITCHES.map(([id, when]) => (
          <label key={id} className="cases-switch">
            <input type="checkbox" checked={Boolean(switches[id])} disabled={!canEdit} onChange={(e) => setSwitch(id, e.target.checked)} />
            <span>{when}</span>
          </label>
        ))}
      </div>
      <p className="label">Emails never include the customer&apos;s details or words: just the case, its urgency and a link to it.</p>
      {!canEdit && <p className="label">Read-only for your role.</p>}
      {note && <span className="label" role="status">{note}</span>}
      </SetCard>
    </div>
  );
}
