import type { Sql } from "./db.ts";
import { Rules } from "./rules.ts";
import { acrossClients, tenantId } from "./tenant.ts";
import { postmark } from "./email/provider.ts";

// Case emails (Tomi, Dec 1: "Email the team on new cases"). When a case opens at an urgency the institution chose (urgent
// and high by default, switches on the Cases screen) and when a case passes its response target with nobody on it, the
// team it was routed to is emailed: its members (Team page) and its shared inbox if one is set (Routing page). The email
// comes from Orchestra's own notifications address (ORCHESTRA_NOTIFY_FROM, sent through Postmark with
// POSTMARK_SERVER_TOKEN); without both it runs in practice mode: recorded on the case, not sent. It carries the case's
// reference, urgency, team, why it was handed over, the response target and a link, never the customer's
// details or what they wrote. Each case sends each kind once. Runs after the response (from emitEvent), never blocking a turn.

export type CaseEmailKind = "opened" | "overdue";
const emailOk = (e: string) => /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(e);

export function notifyReady(): boolean {
  return Boolean(process.env.POSTMARK_SERVER_TOKEN?.trim() && process.env.ORCHESTRA_NOTIFY_FROM?.trim());
}

/** The console's public address, for the link in the email. */
export function consoleUrl(): string {
  const u = process.env.ORCHESTRA_PUBLIC_URL?.trim() || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3000");
  return u.replace(/\/+$/, "");
}

/** Who a team's case emails go to: its active members who work cases, and its shared inbox. */
export async function teamRecipients(sql: Sql, team: string): Promise<string[]> {
  const rows = await sql<{ email: string }[]>`
    select email from staff_users where tenant_id = ${tenantId()} and active and email is not null
      and role in ('support_agent','supervisor') and ${team} = any(teams)
    union
    select email from team_inboxes where tenant_id = ${tenantId()} and team = ${team}`;
  return [...new Set(rows.map((r) => r.email.trim().toLowerCase()).filter(emailOk))].sort();
}

/** Email the case's team, once per case and kind, if the institution's switches say so. Never throws. */
export async function notifyCase(sql: Sql, reference: string, kind: CaseEmailKind, fetcher: typeof fetch = fetch): Promise<{ sent: boolean; why?: string }> {
  try {
    const [c] = await sql<{ urgency: string; team: string | null; status: string; why: string | null; respond_by: Date | null; assigned_to: string | null; conversation_id: string | null }[]>`
      select e.urgency, e.team, e.status, e.summary->>'why' as why, e.respond_by, e.assigned_to, e.conversation_id
      from escalations e where e.tenant_id = ${tenantId()} and e.reference = ${reference}`;
    if (!c) return { sent: false, why: "no_case" };
    if (c.status !== "open") return { sent: false, why: "closed" };
    const rules = await Rules.load(sql);
    const on = kind === "overdue" ? rules.on("notify_case_overdue") : rules.on(`notify_case_${c.urgency}`);
    if (!on) return { sent: false, why: "switched_off" };
    if (kind === "overdue" && c.assigned_to) return { sent: false, why: "someone_on_it" };
    if (!c.team) return { sent: false, why: "no_team" };
    const to = await teamRecipients(sql, c.team);
    const [client] = await acrossClients(async () => sql<{ name: string }[]>`select name from tenants where id = ${tenantId()}`);
    const urgency = c.urgency[0].toUpperCase() + c.urgency.slice(1);
    const subject = kind === "opened"
      ? `${urgency} case ${reference} for the ${c.team}`
      : `Overdue: case ${reference} (${c.team}) has nobody on it`;
    const due = c.respond_by ? new Date(c.respond_by).toUTCString().replace(":00 GMT", " UTC") : null;
    const body = [
      kind === "opened" ? `A new ${c.urgency} case has been routed to the ${c.team}.` : `Case ${reference} has passed its response target and nobody has picked it up.`,
      "",
      `Reference: ${reference}`,
      `Urgency: ${urgency}`,
      `Team: ${c.team}`,
      ...(c.why ? [`Why it was handed over: ${c.why}`] : []),
      ...(due ? [`Response target: ${due}`] : []),
      "",
      `Open it: ${consoleUrl()}/cases?case=${encodeURIComponent(reference)}`,
      "",
      `${client?.name ?? "Your institution"} · sent by Orchestra. The case's details are in the console only. Change who gets these on the Team page (teams) and the Routing page (shared inbox), and when they're sent on the Cases screen ("How cases are handled").`,
    ].join("\n");
    const practice = !notifyReady();
    // Once per case and kind: whoever claims the row sends it.
    const claimed = await sql`insert into case_emails (tenant_id, reference, kind, team, recipients, subject, body, practice)
      values (${tenantId()}, ${reference}, ${kind}, ${c.team}, ${to}, ${subject}, ${body}, ${practice})
      on conflict (tenant_id, reference, kind) do nothing returning id`;
    if (!claimed.length) return { sent: false, why: "already_sent" };
    const id = (claimed[0] as { id: number }).id;
    let error: string | null = null;
    if (!to.length) error = "Nobody to email: the team has no members with an email and no shared inbox.";
    else if (!practice) {
      const from = process.env.ORCHESTRA_NOTIFY_FROM!.trim();
      for (const addr of to) {
        await postmark(fetcher).send({ from, to: addr, subject, text: body, headers: { "X-Orchestra-Case": reference } })
          .catch((err: Error) => { error = `${error ? `${error}; ` : ""}${addr}: ${err.message.slice(0, 150)}`; });
      }
    }
    if (error) await sql`update case_emails set error = ${error} where tenant_id = ${tenantId()} and id = ${id}`;
    const what = kind === "opened" ? "new case" : "overdue case";
    await sql`insert into audit_log (tenant_id, conversation_id, kind, tool, summary) values (${tenantId()}, ${c.conversation_id}, ${error && !to.length ? "error" : "action"}, 'case_email',
      ${`${reference} · ${what} email to the ${c.team}${to.length ? ` (${to.length} ${to.length === 1 ? "person" : "people"})` : ""} · ${error ? (to.length ? "some not sent" : "nobody to email") : practice ? "practice: recorded, not sent" : "sent"}`})`;
    return error && !to.length ? { sent: false, why: "nobody" } : { sent: true };
  } catch (err) {
    console.error("case email", err);
    return { sent: false, why: "error" };
  }
}

/** A case's emails, newest first, for its page in Cases. */
export async function caseEmailsFor(sql: Sql, reference: string) {
  return sql<{ kind: string; team: string | null; recipients: string[]; practice: boolean; error: string | null; created_at: Date }[]>`
    select kind, team, recipients, practice, error, created_at from case_emails where tenant_id = ${tenantId()} and reference = ${reference} order by id desc`;
}

/** Set or clear a team's shared inbox (Routing page; supervisors and operations admins). */
export async function setTeamInbox(sql: Sql, team: string, email: unknown, by: { name: string }) {
  const { teams } = await import("./routing.ts");
  if (!(await teams(sql)).includes(team)) return { ok: false as const, error: "No such team." };
  const addr = typeof email === "string" ? email.trim().toLowerCase().slice(0, 200) : "";
  if (addr && !emailOk(addr)) return { ok: false as const, error: "That doesn't look like an email address." };
  if (addr) await sql`insert into team_inboxes (tenant_id, team, email, set_by) values (${tenantId()}, ${team}, ${addr}, ${by.name})
    on conflict (tenant_id, team) do update set email = excluded.email, set_by = excluded.set_by, set_at = now()`;
  else await sql`delete from team_inboxes where tenant_id = ${tenantId()} and team = ${team}`;
  await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenantId()}, 'rule_edit', 'team_inbox',
    ${`${team} · shared inbox for case emails ${addr ? `set to ${addr}` : "removed"} by ${by.name}`}, ${by.name})`;
  return { ok: true as const };
}

const SWEEP_MS = 5 * 60_000;
const g = globalThis as { __orchestraOverdueSweepAt?: number };

/**
 * Overdue cases are found whenever the Cases screen loads; so that the email doesn't wait for someone to look, every
 * request also checks every client's cases at most every 5 minutes, after the response (from ensureSeeded). A copy checks
 * its own institution; the shared platform its shared clients (a dedicated client's cases are in its copy).
 */
export function maybeSweepOverdue(sql: Sql) {
  if (!process.env.NEXT_RUNTIME) return; // only in the app itself (tests call flagOverdue themselves)
  const now = Date.now();
  if (g.__orchestraOverdueSweepAt && now - g.__orchestraOverdueSweepAt < SWEEP_MS) return;
  g.__orchestraOverdueSweepAt = now;
  void import("./api/webhooks.ts").then(({ later }) => later(async () => {
    const { copyMode } = await import("./copy.ts");
    const { withTenant } = await import("./tenant.ts");
    const { flagOverdue } = await import("./routing.ts");
    const home = copyMode()?.id;
    const clients = home ? [{ id: home }] : await acrossClients(async () => sql<{ id: string }[]>`select id from tenants where hosting = 'shared'`);
    for (const c of clients) await withTenant(c.id, () => flagOverdue(sql)).catch((err) => console.error("overdue sweep", c.id, err));
  })).catch(() => {});
}
