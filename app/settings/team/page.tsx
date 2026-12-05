"use client";

import { useCallback, useEffect, useState } from "react";
import { SetCard } from "../Card";

// Settings → Team and security (Dec 5; formerly the Team page, /team). Team accounts (operations and IT admins): add people with a role, change roles, switch accounts off, reset passwords.
// New and reset passwords are temporary: shown once here, and the person chooses their own when they sign in.

interface Member { id: string; name: string; email: string | null; role: string; active: boolean; has_password?: boolean; must_change?: boolean; last_login_at: string | null; teams: string[]; two_factor?: boolean }
interface RoleInfo { id: string; name: string; about: string }

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "Never");

export default function TeamPage() {
  const [team, setTeam] = useState<Member[]>([]);
  const [roles, setRoles] = useState<RoleInfo[]>([]);
  // Team members (Nov 30): each account's teams, from the names the routing rules use.
  const [allTeams, setAllTeams] = useState<string[]>([]);
  const [editing, setEditing] = useState<{ id: string; teams: string[] } | null>(null);
  const [meId, setMeId] = useState("");
  // Supervisors see the team read-only (Dec 1); only operations and IT admins change accounts (the server checks too).
  const [canManage, setCanManage] = useState(false);
  // Two-factor sign-in for everyone (lib/twoFactor.ts).
  const [requireTwoFactor, setRequireTwoFactor] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState("support_agent");
  const [secret, setSecret] = useState<{ who: string; password: string } | null>(null);
  const [demoPw, setDemoPw] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => { const close = () => { setMenu(null); setEditing(null); }; window.addEventListener("click", close); return () => window.removeEventListener("click", close); }, []);

  const load = useCallback(async () => {
    const j = await fetch("/api/team", { cache: "no-store" }).then((r) => r.json()).catch(() => ({}));
    setTeam(j.team ?? []);
    setRoles(j.roles ?? []);
    setMeId(j.me ?? "");
    setCanManage(j.canManage === true);
    setRequireTwoFactor(j.requireTwoFactor === true);
    setAllTeams(j.teams ?? []);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function call(url: string, method: string, body: object) {
    setErr(null);
    setMsg(null);
    const res = await fetch(url, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await res.json().catch(() => ({}));
    if (!res.ok || j.ok === false) { setErr(j.error ?? j.message ?? "That didn't go through."); return null; }
    await load();
    return j;
  }

  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? id;
  return (
    <div className="set-body">
      {err && <div className="case-error" role="alert">{err}</div>}
      {msg && <div className="label" role="status">{msg}</div>}
      {secret && (
        <div className="temp-pw" role="status">
          <div className="temp-pw-text">
            <b>Temporary password for {secret.who}</b>
            <span className="label">Shown once. Send it privately; they choose their own when they sign in.</span>
          </div>
          <code className="temp-pw-code">{secret.password}</code>
          <button className="btn" onClick={() => { navigator.clipboard?.writeText(secret.password).then(() => setCopied(true)).catch(() => {}); }}>{copied ? "Copied" : "Copy"}</button>
          <button className="copy" onClick={() => { setSecret(null); setCopied(false); }}>Done</button>
        </div>
      )}

      {!canManage && <p className="label">Read-only: operations admins and IT admins add people, change roles and teams, and reset passwords.</p>}
      {canManage && <>
      <SetCard title="Add someone" intro="They get a temporary password, shown once, and choose their own when they first sign in.">
      <form className="dev-row" onSubmit={async (e) => { e.preventDefault(); const j = await call("/api/team", "POST", { name, email, role }); if (j) { setCopied(false); setSecret({ who: name, password: j.tempPassword }); setName(""); setEmail(""); } }}>
        <input className="filter-input dev-input" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} aria-label="Name" />
        <input className="filter-input dev-input" type="email" placeholder="Work email" value={email} onChange={(e) => setEmail(e.target.value)} aria-label="Work email" />
        <select value={role} onChange={(e) => setRole(e.target.value)} aria-label="Role" className="team-select">
          {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </select>
        <button className="btn btn-primary" type="submit" disabled={!name.trim() || !email.trim()}>Add</button>
      </form>
      </SetCard>
      <SetCard title="Sign-in security">
      <div className="dev-row team-security">
        <button role="switch" aria-checked={requireTwoFactor} aria-label="Require two-factor sign-in for everyone" className={`int-toggle${requireTwoFactor ? " on" : ""}`}
          onClick={async () => { const j = await call("/api/team", "PATCH", { requireTwoFactor: !requireTwoFactor }); if (j) setMsg(requireTwoFactor ? "Two-factor is no longer required." : "Two-factor is now required: anyone without it sets it up at their next screen."); }} />
        <span><b>Require two-factor sign-in for everyone</b><br /><span className="label">Everyone types a code from an authenticator app after their password. Anyone who hasn&apos;t set it up is asked to before they can use the console. Each person turns it on in Settings → Your account.</span></span>
      </div>
      </SetCard>
      </>}

      <SetCard title="People" intro="Everyone who can sign in to your console, their role and the teams their cases come from.">
      <div className="team-wrap">
        <table className="dash-table team-table">
          <colgroup><col className="c-name" /><col className="c-email" /><col className="c-role" /><col className="c-teams" /><col className="c-when" /><col className="c-more" /></colgroup>
          <thead><tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Teams</th><th scope="col">Last sign-in</th><th scope="col"><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {team.map((m) => (
              <tr key={m.id}>
                <td>
                  <div className="team-name" title={m.name}>{m.name}{m.id === meId ? " (you)" : ""}</div>
                  {!m.active ? <span className="tag tag-declined">Off</span> : !canManage ? null : !m.has_password ? <span className="tag">No password yet</span> : m.must_change ? <span className="tag tag-pending">Temporary password</span> : null}
                  {canManage && m.active && (m.two_factor ? <span className="tag tag-live">Two-factor on</span> : requireTwoFactor ? <span className="tag tag-pending">Two-factor not set up</span> : null)}
                </td>
                <td className="team-email" title={m.email ?? ""}>{m.email ?? "—"}</td>
                <td>
                  {!canManage ? <div className="team-name" title={roleName(m.role)}>{roleName(m.role)}</div> : <select value={m.role} disabled={m.id === meId} aria-label={`Role for ${m.name}`} className="team-select" onChange={(e) => call(`/api/team/${m.id}`, "PATCH", { role: e.target.value })}>
                    {roles.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>}
                </td>
                <td className="team-teams">
                  {!canManage ? (m.teams.length ? <div className="team-name" title={m.teams.join(", ")}>{m.teams.join(", ")}</div> : <span className="label">No team</span>) : <button className="team-teams-btn" aria-expanded={editing?.id === m.id} aria-label={`Teams for ${m.name}`} title={m.teams.join(", ")}
                    onClick={(e) => { e.stopPropagation(); setEditing(editing?.id === m.id ? null : { id: m.id, teams: [...m.teams] }); }}>
                    {m.teams.length ? m.teams.join(", ") : <span className="label">No team</span>}
                  </button>}
                  {canManage && editing?.id === m.id && (
                    <div className="team-teams-pop" role="dialog" aria-label={`Teams for ${m.name}`} onClick={(e) => e.stopPropagation()}>
                      {allTeams.map((t) => (
                        <label key={t} className="team-check">
                          <input type="checkbox" checked={editing.teams.includes(t)}
                            onChange={(e) => setEditing({ id: m.id, teams: e.target.checked ? [...editing.teams, t] : editing.teams.filter((x) => x !== t) })} />
                          {t}
                        </label>
                      ))}
                      <span className="label">Teams come from the routing rules (Rules screen, Routing).</span>
                      <div className="dev-row">
                        <button className="btn btn-primary" onClick={async () => { const j = await call(`/api/team/${m.id}`, "PATCH", { teams: editing.teams }); if (j) { setEditing(null); setMsg(`Teams saved for ${m.name}.`); } }}>Save</button>
                        <button className="btn" onClick={() => setEditing(null)}>Cancel</button>
                      </div>
                    </div>
                  )}
                </td>
                <td>{when(m.last_login_at)}</td>
                <td className="team-more">
                  {canManage && <button className="int-dots" aria-label={`More for ${m.name}`} aria-expanded={menu === m.id} onClick={(e) => { e.stopPropagation(); setMenu(menu === m.id ? null : m.id); }}>···</button>}
                  {canManage && menu === m.id && (
                    <span className="int-menu" role="menu" onClick={(e) => e.stopPropagation()}>
                      <button role="menuitem" onClick={async () => { setMenu(null); const j = await call(`/api/team/${m.id}`, "PATCH", { reset: true }); if (j) { setCopied(false); setSecret({ who: m.name, password: j.tempPassword }); } }}>Reset password</button>
                      {m.two_factor && m.id !== meId && <button role="menuitem" onClick={async () => { setMenu(null); if (!window.confirm(`Reset ${m.name}'s two-factor? They are signed out and set it up again with a new phone.`)) return; const j = await call(`/api/team/${m.id}`, "PATCH", { resetTwoFactor: true }); if (j) setMsg(`${m.name}'s two-factor was reset. They set it up again when they next sign in.`); }}>Reset two-factor</button>}
                      {m.id !== meId && <button role="menuitem" className={m.active ? "danger" : ""} onClick={() => { setMenu(null); call(`/api/team/${m.id}`, "PATCH", { active: !m.active }); }}>{m.active ? "Switch off" : "Switch on"}</button>}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      </SetCard>

      <OrchestraAccess />
      <SetCard title="What each role can do">
      <dl className="summary">
        {roles.map((r) => <div key={r.id}><dt>{r.name}</dt><dd>{roleName(r.id) && r.about}</dd></div>)}
      </dl>
      </SetCard>

      {canManage && <>
      <SetCard title="Try each role (demo)">
      <p className="label">The sample team (Ife, Bayo, Zainab, Lara, Musa, Dayo: invented people, one per role, emails ending @yourbank.example) can sign in with one password you choose here.</p>
      <form className="dev-row" onSubmit={async (e) => { e.preventDefault(); const j = await call("/api/team/demo", "POST", { password: demoPw }); if (j) { setMsg(`The sample team can now sign in with that password (${j.count} accounts).`); setDemoPw(""); } }}>
        <input className="filter-input dev-input" type="password" autoComplete="new-password" placeholder="A password for the sample team" value={demoPw} onChange={(e) => setDemoPw(e.target.value)} aria-label="Sample team password" />
        <button className="btn" type="submit" disabled={!demoPw}>Let the sample team sign in</button>
      </form>
      </SetCard>
      </>}
    </div>
  );
}

/**
 * What the Orkestra team did at this institution (back office access log, Dec 1): shown to operations admins only. It
 * includes any customer conversation an Orkestra Owner read, with the reason they wrote.
 */
function OrchestraAccess() {
  const [entries, setEntries] = useState<{ id: number; who: string; action: string; detail: string | null; at: string }[] | null>(null);
  useEffect(() => {
    fetch("/api/orchestra-access", { cache: "no-store" }).then(async (r) => { if (r.ok) setEntries((await r.json()).entries ?? []); }).catch(() => {});
  }, []);
  if (!entries) return null;
  return (
    <SetCard title="Orkestra team access" intro="What the Orkestra team did for your institution in its back office, including any customer conversation one of its Owners or Admins read, and the reason they gave.">
      {entries.length === 0 ? <p className="label">Nothing yet.</p> : (
        <div className="team-wrap">
          <table className="bo-table">
            <thead><tr><th scope="col">When</th><th scope="col">Who</th><th scope="col">What</th><th scope="col">Detail</th></tr></thead>
            <tbody>{entries.map((e) => <tr key={e.id}><td>{when(e.at)}</td><td>{e.who}</td><td>{e.action}</td><td>{e.detail ?? ""}</td></tr>)}</tbody>
          </table>
        </div>
      )}
    </SetCard>
  );
}
