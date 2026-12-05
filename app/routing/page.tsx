"use client";

import { useCallback, useEffect, useState } from "react";
import { RESET_EVENT } from "../components/events";

// Routing (Tomi, Nov 30: "the routing should be for determining which team the different categories of issues are
// routed to"): one row per category of issue and the team it goes to. A change goes through the rules' change workflow
// (lib/ruleChanges.ts): a supervisor's or operations admin's applies to the next case; a support agent's waits for one
// of them. The switches about how the team works cases (sharing out, overdue) are on the Cases screen.

interface Row { category: string; rule: string; team: string; example: string | null; members: string[]; pending: { id: number; team: string; by: string } | null }
interface Me { role: string }
const NEW = "__new__";

export default function RoutingPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [teams, setTeams] = useState<string[]>([]);
  const [inboxes, setInboxes] = useState<Record<string, string>>({});
  const [inboxDraft, setInboxDraft] = useState<Record<string, string>>({});
  const [perms, setPerms] = useState<string[]>([]);
  const [me, setMe] = useState<Me | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [newTeam, setNewTeam] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<{ text: string; tone: "ok" | "stop" } | null>(null);

  const load = useCallback(async () => {
    const r = await fetch("/api/routing", { cache: "no-store" }).catch(() => null);
    const j = r ? await r.json().catch(() => ({})) : {};
    setRows(j.categories ?? []);
    setTeams(j.teams ?? []);
    setInboxes(j.inboxes ?? {});
    setInboxDraft(j.inboxes ?? {});
  }, []);
  useEffect(() => {
    load();
    fetch("/api/staff/users", { cache: "no-store" }).then((r) => r.json()).then((j) => { setPerms(j.permissions ?? []); setMe(j.me ?? null); }).catch(() => {});
    window.addEventListener(RESET_EVENT, load);
    return () => window.removeEventListener(RESET_EVENT, load);
  }, [load]);

  const canChange = perms.includes("rules_propose");
  const canApprove = perms.includes("rules_approve");

  async function change(row: Row, team: string) {
    const value = team.trim().slice(0, 60);
    if (!value || value === row.team) return;
    setBusy(row.rule);
    setNote(null);
    try {
      const r = await fetch(`/api/rules/${row.rule}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ value, source: "Routing page" }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) { setNote({ text: j.error ?? "That didn't go through.", tone: "stop" }); return; }
      setNote({ text: canApprove ? `${row.category} now goes to ${value}. It applies to the next case.` : `Your change for ${row.category} is waiting for a supervisor's approval.`, tone: "ok" });
      setAdding(null);
      setNewTeam("");
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function saveInbox(team: string) {
    setBusy(`inbox-${team}`);
    setNote(null);
    try {
      const email = (inboxDraft[team] ?? "").trim();
      const r = await fetch("/api/routing", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ team, email }) });
      const j = await r.json().catch(() => ({}));
      setNote(!r.ok || !j.ok ? { text: j.error ?? "That didn't go through.", tone: "stop" } : { text: email ? `Case emails for the ${team} also go to ${email}.` : `The ${team}'s shared inbox was removed.`, tone: "ok" });
      await load();
    } finally {
      setBusy(null);
    }
  }

  async function decide(row: Row, approve: boolean) {
    if (!row.pending) return;
    setBusy(row.rule);
    try {
      const r = await fetch("/api/rules/changes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [row.pending.id], decision: approve ? "approve" : "decline" }) });
      const j = await r.json().catch(() => ({}));
      setNote(!r.ok || j.ok === false ? { text: j.error ?? "That didn't go through.", tone: "stop" } : { text: approve ? `${row.category} now goes to ${row.pending.team}.` : "Change declined.", tone: "ok" });
      await load();
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="routing-page">
      <p className="label routing-lead">
        Which team each category of issue goes to when Alexis hands it to a person. Changes apply to the next case.
        {canChange && !canApprove ? " Your changes wait for a supervisor's approval." : ""}
        {" "}Sharing cases out and overdue handling are on the Cases screen.
      </p>
      {note && <div className={`int-note ${note.tone}`} role="status">{note.text}</div>}
      <div className="panel routing-panel">
        <table className="dash-table routing-table">
          <thead><tr><th scope="col">Category of issue</th><th scope="col">Goes to</th><th scope="col">People in that team</th></tr></thead>
          <tbody>
            {rows === null && <tr><td colSpan={3} className="label">Loading…</td></tr>}
            {rows?.map((r) => (
              <tr key={r.rule}>
                <td>
                  <div className="routing-cat">{r.category}</div>
                  {r.example && <div className="label">{r.example}</div>}
                </td>
                <td>
                  {adding === r.rule ? (
                    <form className="routing-new" onSubmit={(e) => { e.preventDefault(); change(r, newTeam); }}>
                      <label className="sr-only" htmlFor={`new-${r.rule}`}>New team name</label>
                      <input id={`new-${r.rule}`} className="filter-input" placeholder="e.g. Settlements team" value={newTeam} maxLength={60} autoFocus onChange={(e) => setNewTeam(e.target.value)} />
                      <button className="btn btn-primary" disabled={!newTeam.trim() || busy === r.rule}>Save</button>
                      <button type="button" className="btn" onClick={() => { setAdding(null); setNewTeam(""); }}>Cancel</button>
                    </form>
                  ) : (
                    <select className="routing-select" aria-label={`Team for ${r.category}`} value={r.team} disabled={!canChange || busy === r.rule || Boolean(r.pending)}
                      onChange={(e) => (e.target.value === NEW ? setAdding(r.rule) : change(r, e.target.value))}>
                      {[...new Set([r.team, ...teams])].map((t) => <option key={t} value={t}>{t}</option>)}
                      {canChange && <option value={NEW}>New team…</option>}
                    </select>
                  )}
                  {r.pending && (
                    <div className="routing-pending">
                      <span className="label">Waiting: to <b>{r.pending.team}</b>, asked by {r.pending.by}</span>
                      {canApprove && me && (
                        <span className="dev-row">
                          <button className="btn btn-primary" disabled={busy === r.rule} onClick={() => decide(r, true)}>Approve</button>
                          <button className="btn" disabled={busy === r.rule} onClick={() => decide(r, false)}>Decline</button>
                        </span>
                      )}
                    </div>
                  )}
                </td>
                <td className={r.members.length ? "" : "label"}>
                  {r.members.length ? r.members.join(", ") : <>No one yet · <a className="case-link" href="/settings/team">add people in Settings → Team and security</a></>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="panel routing-panel">
        <h2 className="routing-h">Shared inbox for case emails</h2>
        <p className="label">
          When a case is emailed to a team (switches on the Cases screen), its people get it; a team can also have a shared
          inbox, such as payments-team@yourbank.com. {canApprove ? "" : "Supervisors and operations admins set these."}
        </p>
        <table className="dash-table routing-table routing-inbox">
          <thead><tr><th scope="col">Team</th><th scope="col">Shared inbox</th></tr></thead>
          <tbody>
            {teams.map((t) => (
              <tr key={t}>
                <td><div className="routing-cat">{t}</div></td>
                <td>
                  {canApprove ? (
                    <form className="routing-new" onSubmit={(e) => { e.preventDefault(); saveInbox(t); }}>
                      <label className="sr-only" htmlFor={`inbox-${t}`}>Shared inbox for {t}</label>
                      <input id={`inbox-${t}`} type="email" className="filter-input" placeholder="None" value={inboxDraft[t] ?? ""} maxLength={200}
                        onChange={(e) => setInboxDraft({ ...inboxDraft, [t]: e.target.value })} />
                      <button className="btn" disabled={busy === `inbox-${t}` || (inboxDraft[t] ?? "") === (inboxes[t] ?? "")}>Save</button>
                    </form>
                  ) : (
                    <span className={inboxes[t] ? "" : "label"}>{inboxes[t] ?? "None"}</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
