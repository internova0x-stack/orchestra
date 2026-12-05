import type { Sql } from "../db.ts";
import { listCases } from "../cases.ts";
import { Rules } from "../rules.ts";
import { buildDashboard, type Dashboard } from "../dashboard.ts";
import { tenantId, withTenant } from "../tenant.ts";
import { listClients } from "./clients.ts";
import { logAccess, type OpsUser } from "./auth.ts";
import { latestReport } from "./copies.ts";
import { isCopy } from "../copy.ts";

// Activity and performance (docs/BACK-OFFICE.md, step 4): per client and for everyone together, the same figures the
// client's own console Dashboard shows (lib/dashboard.ts, from its conversations and its own "Time saved" rules), plus its
// cases waiting and overdue. Each client's figures are worked out inside that client (withTenant), so the database wall
// applies; only counts and minutes come back, never a conversation. Viewing the overview is in the access log.

export interface ClientActivity {
  id: string; name: string; status: string;
  /** What the client does (Part C step 1). */
  useCase?: string | null;
  conversations: number; thisMonth: number; lastMonth: number; resolvedByAlexis: number; handedOff: number; resolutionRate: number | null;
  /** Ended without the customer saying it was sorted (Dec 5); absent in an older copy's report. */
  endedUnconfirmed?: number;
  casesOpen: number; casesOverdue: number; minutesSaved: number; costSaved: number; costUnit: string;
  days: Dashboard["days"]; lastActivity: Date | null;
  /** A dedicated client's figures come from its copy's latest report (Phase 3): when it arrived; null for a shared client. */
  reportAt?: Date | null;
}

const monthKey = (d: Date) => d.toISOString().slice(0, 7);

/** One client's figures, worked out inside that client. */
export async function activityFor(sql: Sql, client: { id: string; name: string; status: string; last_activity: Date | null; hosting?: string; use_case?: string | null }, now = new Date()): Promise<ClientActivity> {
  // A dedicated client's records are in its own copy: its figures are the ones its latest report carried.
  if (client.hosting === "dedicated" && !isCopy()) {
    const l = await latestReport(sql, client.id);
    const a = (l.report?.activity ?? null) as Partial<ClientActivity> | null;
    return {
      id: client.id, name: client.name, status: client.status, useCase: client.use_case ?? null,
      conversations: a?.conversations ?? 0, thisMonth: a?.thisMonth ?? 0, lastMonth: a?.lastMonth ?? 0,
      resolvedByAlexis: a?.resolvedByAlexis ?? 0, endedUnconfirmed: a?.endedUnconfirmed ?? 0, handedOff: a?.handedOff ?? 0, resolutionRate: a?.resolutionRate ?? null,
      casesOpen: a?.casesOpen ?? 0, casesOverdue: a?.casesOverdue ?? 0, minutesSaved: a?.minutesSaved ?? 0, costSaved: a?.costSaved ?? 0,
      costUnit: a?.costUnit ?? "$", days: a?.days ?? [], lastActivity: client.last_activity, reportAt: l.at,
    };
  }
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
      id: client.id, name: client.name, status: client.status, useCase: client.use_case ?? null,
      conversations: d.totals.conversations,
      thisMonth: rows.filter((r) => r.started.slice(0, 7) === monthKey(now)).length,
      lastMonth: rows.filter((r) => r.started.slice(0, 7) === monthKey(prev)).length,
      resolvedByAlexis: d.totals.resolvedByAlexis, endedUnconfirmed: d.totals.endedUnconfirmed, handedOff: d.totals.handedOff, resolutionRate: d.totals.resolutionRate,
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
  const sum = (k: keyof ClientActivity) => per.reduce((n, c) => n + ((c[k] as number | undefined) ?? 0), 0);
  const resolved = sum("resolvedByAlexis"), ended = sum("endedUnconfirmed"), handed = sum("handedOff");
  const days = (per.find((c) => c.days.length)?.days ?? []).map((d, i) => ({ day: d.day, conversations: per.reduce((n, c) => n + (c.days.find((x) => x.day === d.day)?.conversations ?? 0), 0) }));
  await logAccess(sql, by, "viewed activity for every client");
  return {
    totals: {
      clients: per.length, live: per.filter((c) => c.status === "live").length,
      conversations: sum("conversations"), thisMonth: sum("thisMonth"), lastMonth: sum("lastMonth"),
      resolvedByAlexis: resolved, endedUnconfirmed: ended, handedOff: handed, resolutionRate: resolved + ended + handed ? Math.round((resolved / (resolved + ended + handed)) * 100) : null,
      casesOpen: sum("casesOpen"), casesOverdue: sum("casesOverdue"), minutesSaved: sum("minutesSaved"),
    },
    days,
    clients: per,
  };
}
