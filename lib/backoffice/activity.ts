import type { Sql } from "../db.ts";
import { listCases } from "../cases.ts";
import { Rules } from "../rules.ts";
import { buildDashboard, type Dashboard } from "../dashboard.ts";
import { tenantId, withTenant } from "../tenant.ts";
import { listClients } from "./clients.ts";
import { logAccess, type OpsUser } from "./auth.ts";

// Activity and performance (docs/BACK-OFFICE.md, step 4): per client and for everyone together, the same figures the
// client's own console Dashboard shows (lib/dashboard.ts, from its conversations and its own "Time saved" rules), plus its
// cases waiting and overdue. Each client's figures are worked out inside that client (withTenant), so the database wall
// applies; only counts and minutes come back, never a conversation. Viewing the overview is in the access log.

export interface ClientActivity {
  id: string; name: string; status: string;
  conversations: number; thisMonth: number; lastMonth: number; resolvedByAlexis: number; handedOff: number; resolutionRate: number | null;
  casesOpen: number; casesOverdue: number; minutesSaved: number; costSaved: number; costUnit: string;
  days: Dashboard["days"]; lastActivity: Date | null;
}

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

/** One client's figures, worked out inside that client. */
export async function activityFor(sql: Sql, client: { id: string; name: string; status: string; last_activity: Date | null }, now = new Date()): Promise<ClientActivity> {
  return withTenant(client.id, async () => {
    const [rows, rules, [cases]] = await Promise.all([
      listCases(sql, now),
      Rules.load(sql),
      sql<{ open: number; overdue: number }[]>`select count(*) filter (where status = 'open')::int as open,
        count(*) filter (where status = 'open' and overdue_at is not null)::int as overdue from escalations where tenant_id = ${tenantId()}`,
    ]);
    const d = buildDashboard(rows, rules, now);
    const prev = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15));
    return {
      id: client.id, name: client.name, status: client.status,
      conversations: d.totals.conversations,
      thisMonth: rows.filter((r) => r.started.slice(0, 7) === monthKey(now)).length,
      lastMonth: rows.filter((r) => r.started.slice(0, 7) === monthKey(prev)).length,
      resolvedByAlexis: d.totals.resolvedByAlexis, handedOff: d.totals.handedOff, resolutionRate: d.totals.resolutionRate,
      casesOpen: cases.open, casesOverdue: cases.overdue,
      minutesSaved: d.totals.minutesSaved, costSaved: d.totals.costSaved, costUnit: d.totals.costUnit,
      days: d.days, lastActivity: client.last_activity,
    };
  });
}

/** Every client's figures and the totals for everyone together. */
export async function activityOverview(sql: Sql, by: OpsUser, now = new Date()) {
  const clients = await listClients(sql);
  const per: ClientActivity[] = [];
  for (const c of clients) per.push(await activityFor(sql, c, now));
  const sum = (k: keyof ClientActivity) => per.reduce((n, c) => n + (c[k] as number), 0);
  const resolved = sum("resolvedByAlexis"), handed = sum("handedOff");
  const days = (per[0]?.days ?? []).map((d, i) => ({ day: d.day, conversations: per.reduce((n, c) => n + (c.days[i]?.conversations ?? 0), 0) }));
  await logAccess(sql, by, "viewed activity for every client");
  return {
    totals: {
      clients: per.length, live: per.filter((c) => c.status === "live").length,
      conversations: sum("conversations"), thisMonth: sum("thisMonth"), lastMonth: sum("lastMonth"),
      resolvedByAlexis: resolved, handedOff: handed, resolutionRate: resolved + handed ? Math.round((resolved / (resolved + handed)) * 100) : null,
      casesOpen: sum("casesOpen"), casesOverdue: sum("casesOverdue"), minutesSaved: sum("minutesSaved"),
    },
    days,
    clients: per,
  };
}
