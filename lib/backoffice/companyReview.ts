import type { Sql } from "../db.ts";
import { acrossClients, withTenant } from "../tenant.ts";
import { companyChecks, logChecks, type Decision } from "../companyChecks.ts";
import { consoleUrl, notifyReady } from "../caseEmails.ts";
import { postmark } from "../email/provider.ts";
import { logAccess, type OpsUser } from "./auth.ts";

// The review of company checks (Dec 4, docs/EXPANSION.md Part B step 3). The back office's "Company checks" queue lists
// every company whose checks wait (signed up, `tenants.checks = 'pending'`) or were turned down, with what is still missing.
// Owners and Admins decide (`company_checks_decide`):
// - Approve: only when nothing is missing (sent by the company, or filled in by Orkestra with documents seen elsewhere). Its
//   website chat, support email, API keys and webhooks start working and Go live is no longer blocked.
// - Ask for more, with a note: the checks open again for the company's admin, who sees the note on the Company checks page.
// - Reject, with a reason: everything stays switched off; asking for more later reopens it.
// Each decision is in the access log with the person's name (which the client's admins see on their Team page) and in the
// client's activity log; the client's operations admins are emailed (practice mode without Postmark: not sent).

export interface QueueRow {
  id: string; name: string; country: string | null; useCase: string | null; checks: string;
  status: "draft" | "submitted"; submittedAt: Date | null; updatedAt: Date | null;
  decision: Decision | null; decidedAt: Date | null; missing: string[];
}

/** The queue: sent for review first (oldest first), then drafts, then turned down. Shared-platform clients only. */
export async function checksQueue(sql: Sql): Promise<QueueRow[]> {
  const ids = await acrossClients(async () => sql<{ id: string; checks: string }[]>`select id, checks from tenants
    where checks in ('pending','rejected') and hosting = 'shared' order by created_at`);
  const rows: QueueRow[] = [];
  for (const t of ids) {
    const c = await withTenant(t.id, () => companyChecks(sql, t.id));
    rows.push({ id: t.id, name: c.company, country: c.country, useCase: c.useCase, checks: t.checks, status: c.status,
      submittedAt: c.submittedAt, updatedAt: c.updatedAt, decision: c.decision, decidedAt: c.decidedAt, missing: c.missing });
  }
  const rank = (r: QueueRow) => (r.checks === "rejected" ? 2 : r.status === "submitted" ? 0 : 1);
  return rows.sort((a, b) => rank(a) - rank(b) || +(a.submittedAt ?? a.updatedAt ?? 0) - +(b.submittedAt ?? b.updatedAt ?? 0));
}

const SUBJECT: Record<Decision, string> = {
  approved: "Your company has been approved by Orkestra",
  more: "Orkestra needs a little more for your company checks",
  rejected: "Your company checks were not approved",
};

/** Email the client's operations admins about the decision. Never throws; practice mode without Postmark. */
async function emailAdmins(sql: Sql, client: string, company: string, decision: Decision, note: string, fetcher: typeof fetch) {
  const to = await withTenant(client, async () => sql<{ email: string; name: string }[]>`select email, name from staff_users
    where tenant_id = ${client} and active and role = 'operations_admin' and email is not null order by name`);
  if (!to.length) return { emailed: 0, practice: !notifyReady() };
  if (!notifyReady()) return { emailed: to.length, practice: true };
  const link = `${consoleUrl()}/settings/organisation#checks`;
  const lines = decision === "approved" ? [
    `${company}'s company checks have been approved.`, "",
    "Your website chat, support email and API keys now work. When your onboarding is done, Orkestra will switch Alexis on for your customers.",
  ] : decision === "more" ? [
    `Orkestra reviewed ${company}'s company checks and needs a little more:`, "", note, "",
    `Make the changes on the Company checks page and send them again: ${link}`,
  ] : [
    `Orkestra could not approve ${company}'s company checks:`, "", note, "",
    "Alexis, your website chat, support email and API keys stay switched off. Reply to this email if you have questions.",
  ];
  let emailed = 0;
  for (const a of to) {
    const ok = await postmark(fetcher).send({ from: process.env.ORCHESTRA_NOTIFY_FROM!.trim(), to: a.email, subject: SUBJECT[decision],
      text: [`Hello ${a.name},`, "", ...lines].join("\n"), headers: {} }).then(() => true).catch(() => false);
    if (ok) emailed++;
  }
  return { emailed, practice: false };
}

/** Approve, ask for more or reject (Owners and Admins). A note is required to ask for more or to reject. */
export async function decideChecks(sql: Sql, by: OpsUser, client: string, decision: unknown, note: unknown, fetcher: typeof fetch = fetch) {
  if (decision !== "approved" && decision !== "more" && decision !== "rejected") return { ok: false as const, error: "Unknown decision." };
  const why = typeof note === "string" ? note.trim().slice(0, 1000) : "";
  if (decision !== "approved" && why.length < 3) return { ok: false as const, error: decision === "more" ? "Say what the company needs to add or fix (its admin sees this)." : "Say why (the company's admin sees this)." };
  const [t] = await acrossClients(async () => sql<{ checks: string | null; hosting: string | null }[]>`select checks, hosting from tenants where id = ${client}`);
  if (!t) return { ok: false as const, error: "That client isn't there." };
  if (t.checks !== "pending" && !(decision === "more" && t.checks === "rejected")) return { ok: false as const, error: t.checks === "approved" ? "That company is already approved." : t.checks === "rejected" ? "That company was turned down. Ask for more to open its checks again." : "That client has no company checks waiting." };
  const c = await withTenant(client, () => companyChecks(sql, client));
  if (decision === "approved" && c.missing.length) return { ok: false as const, error: `Still missing: ${c.missing.join("; ")}. Ask the company for them, or mark a document as seen elsewhere.` };
  const checks = decision === "approved" ? "approved" : decision === "rejected" ? "rejected" : "pending";
  // Rejected: locked as sent. More: open again for the company. Approved: kept as it was given.
  const status = decision === "more" ? "draft" : decision === "rejected" ? "submitted" : c.status;
  const changed = await acrossClients(async () => sql`update tenants set checks = ${checks}, checks_by = ${by.name}, checks_at = now()
    where id = ${client} and checks = ${t.checks} returning id`);
  if (!changed.length) return { ok: false as const, error: "Someone else decided at the same time. Reload and look again." };
  await withTenant(client, async () => {
    await sql`insert into company_checks (tenant_id, status, decision, decision_note, decided_by, decided_at)
      values (${client}, ${status}, ${decision}, ${why || null}, ${by.name}, now())
      on conflict (tenant_id) do update set status = excluded.status, decision = excluded.decision, decision_note = excluded.decision_note,
        decided_by = excluded.decided_by, decided_at = excluded.decided_at`;
    await logChecks(sql, client, "Orkestra", `company checks ${decision === "approved" ? "approved" : decision === "more" ? "returned: more needed" : "not approved"} by Orkestra${why ? ` · ${why}` : ""}`);
  });
  const action = decision === "approved" ? "approved a company's checks" : decision === "more" ? "asked a company for more" : "rejected a company's checks";
  await logAccess(sql, by, action, { tenant: client, detail: why || null });
  const mail = await emailAdmins(sql, client, c.company, decision, why, fetcher);
  return { ok: true as const, ...mail };
}
