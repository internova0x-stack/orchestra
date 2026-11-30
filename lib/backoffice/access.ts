import type { Sql } from "../db.ts";
import { listCases, transcriptOf } from "../cases.ts";
import { acrossClients, tenantId, withTenant } from "../tenant.ts";
import { logAccess, type OpsUser } from "./auth.ts";

// The access log (docs/BACK-OFFICE.md, step 7). Every back-office action already writes `ops_access_log`; here:
// - each institution's operations admins read the entries about their institution in their own console;
// - an Owner or Admin reads a customer conversation only after writing a reason (Tomi, Dec 1): first a
//   list with no content (when, channel, status, category), then one conversation; both are logged with the reason, and
//   the institution's admins see them.

const REASON_MIN = 10;
const cleanReason = (r: unknown) => (typeof r === "string" ? r.trim().replace(/\s+/g, " ").slice(0, 300) : "");

/** For an institution's console: what the Orchestra team did at this institution, newest first. */
export async function orchestraAccessHere(sql: Sql, limit = 100) {
  const t = tenantId();
  return acrossClients(async () => sql<{ id: number; who: string; action: string; detail: string | null; at: Date }[]>`
    select id, who, action, detail, at from ops_access_log where tenant_id = ${t} order by id desc limit ${Math.min(Math.max(limit, 1), 500)}`);
}

/** An Owner or Admin, with a reason, lists a client's conversations: when, channel, status and category only, never content. */
export async function listConversationsFor(sql: Sql, by: OpsUser, tenant: string, reason: unknown) {
  const why = cleanReason(reason);
  if (why.length < REASON_MIN) return { ok: false as const, error: "Write why you need to look (at least a few words). The client's admins will see it." };
  const [t] = await acrossClients(async () => sql<{ hosting: string }[]>`select hosting from tenants where id = ${tenant}`);
  if (!t) return { ok: false as const, error: "No such client." };
  if (t.hosting === "dedicated") return { ok: false as const, error: "A dedicated client's conversations stay in its own copy: they can't be read from the back office." };
  const rows = await withTenant(tenant, () => listCases(sql));
  await logAccess(sql, by, "listed customer conversations", { tenant, detail: why });
  return {
    ok: true as const,
    conversations: rows.slice(0, 50).map((r) => ({ id: r.id, started: r.started, lastActivity: r.lastActivity, channel: r.channel, status: r.status, category: r.category, messages: r.messages })),
  };
}

/** An Owner or Admin, with a reason, reads one conversation of a client: what was said and the activity. Logged with the reason. */
export async function readConversationFor(sql: Sql, by: OpsUser, tenant: string, id: string, reason: unknown) {
  const why = cleanReason(reason);
  if (why.length < REASON_MIN) return { ok: false as const, error: "Write why you need to look (at least a few words). The client's admins will see it." };
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false as const, error: "No such conversation." };
  const found = await withTenant(tenant, async () => {
    const [c] = await sql<{ messages: never; proactive: { text: string } | null }[]>`
      select messages, proactive from conversations where tenant_id = ${tenantId()} and id = ${id} and mode = 'customer'`;
    if (!c) return null;
    const activity = await sql<{ summary: string; created_at: Date }[]>`select summary, created_at from audit_log where tenant_id = ${tenantId()} and conversation_id = ${id} order by id`;
    return { transcript: [...(c.proactive ? [{ who: "Alexis", text: c.proactive.text }] : []), ...transcriptOf(c.messages)], activity };
  });
  if (!found) return { ok: false as const, error: "No such conversation at this client." };
  await logAccess(sql, by, "read a customer conversation", { tenant, detail: `${id.slice(0, 8)} · ${why}` });
  return { ok: true as const, ...found };
}
