import type { Sql } from "../db.ts";
import { isSample } from "../sample.ts";
import { operations } from "../agent.ts";
import { wallOn } from "../wall.ts";
import { DEMO_TENANT, acrossClients, tenantId, withTenant } from "../tenant.ts";
import { listClients, type ClientRow } from "./clients.ts";
import { logAccess, type OpsUser } from "./auth.ts";
import { copyBehind, hoursSince, latestReport, platformVersion, STALE_HOURS } from "./copies.ts";
import { isCopy } from "../copy.ts";
import { platformRegion, regionName } from "../dataRegion.ts";

// Issues (docs/BACK-OFFICE.md, step 5): what needs the Orkestra team's attention, per client, read from what the app
// already records: AI service errors and conversations left waiting by them, the Bank Connector's last check, webhook
// deliveries that failed, Alexis switched off or outage mode, overdue cases; and for the whole platform, the database
// wall being off. Each client's are worked out inside that client (the wall applies); never a conversation's content.

export type Severity = "stop" | "warn" | "info";
export interface Issue { client: string | null; clientName: string | null; kind: string; severity: Severity; text: string; since: Date | null }

const WINDOW_HOURS = 24;
/** Refused API calls in the window that make it a warning, and days without any call that count as gone quiet. */
const QUIET_REFUSED = 10;
const QUIET_DAYS = 3;

/** One client's issues. */
export async function issuesFor(sql: Sql, c: Pick<ClientRow, "id" | "name" | "status"> & { hosting?: string }): Promise<Issue[]> {
  // A dedicated client: the issues its copy reported, and whether its copy is reporting at all.
  if (c.hosting === "dedicated" && !isCopy()) {
    const l = await latestReport(sql, c.id);
    const mine = (kind: string, severity: Severity, text: string, since: Date | null = null): Issue => ({ client: c.id, clientName: c.name, kind, severity, text, since });
    if (!l.secret) return [mine("copy", "info", "Dedicated copy not connected yet: make its copy secret on its page")];
    if (!l.at) return [mine("copy", c.status === "live" ? "stop" : "warn", "Its copy hasn't reported yet")];
    const h = hoursSince(l.at)!;
    const out = h >= STALE_HOURS ? [mine("copy", c.status === "live" ? "stop" : "warn", `Its copy hasn't reported for ${h} hours: its figures may be out of date`, l.at)] : [];
    const pv = await platformVersion(sql);
    // Where its data is kept: the region its copy reports must be the one recorded for it (lib/dataRegion.ts).
    const reportedRegion = (l.report?.client as { dataRegion?: string | null } | null | undefined)?.dataRegion ?? null;
    const [t] = await acrossClients(async () => sql<{ data_region: string | null }[]>`select data_region from tenants where id = ${c.id}`);
    if (t?.data_region !== reportedRegion) {
      out.push(mine("copy_region", "warn", reportedRegion
        ? `Its copy reports its data is in ${regionName(reportedRegion) ?? reportedRegion}, but ${t?.data_region ? `${regionName(t.data_region)} is recorded for it` : "no region is recorded for it"}: check where its database is and correct one of them`
        : "Its copy doesn't report where its data is stored: add ORCHESTRA_COPY_REGION to its settings in Vercel", l.at));
    }
    if (copyBehind(l, pv)) out.push(mine("copy_version", "warn", `Its copy runs version ${l.version}; the platform runs ${pv.sha}: its automatic update may have failed (check the copy's deployments in Vercel)`, l.at));
    const reported = Array.isArray(l.report?.issues) ? (l.report!.issues as Issue[]) : [];
    return [...out, ...reported.map((i) => ({ ...i, client: c.id, clientName: c.name, since: i.since ? new Date(i.since) : null }))];
  }
  return withTenant(c.id, async () => {
    const t = tenantId();
    const [[f], ops] = await Promise.all([
      sql<{
        errors: number; last_error: string | null; last_error_at: Date | null; waiting_ai: number;
        bank_set: boolean; bank_err: string | null; bank_err_at: Date | null;
        hooks_failed: number; hooks_retrying: number; hook_err_at: Date | null; overdue: number; oldest_overdue: Date | null;
        api_refused: number; api_last_refused: string | null; api_last_refused_at: Date | null; api_calls_30d: number; api_ok_30d: number;
        api_first_at: Date | null; api_last_at: Date | null;
      }[]>`select
        (select count(*)::int from api_requests where tenant_id = ${t} and status >= 400 and at > now() - make_interval(hours => ${WINDOW_HOURS})) as api_refused,
        (select method || ' ' || endpoint || ' → ' || status || coalesce(': ' || coalesce(message, error), '') from api_requests where tenant_id = ${t} and status >= 400 order by at desc, id desc limit 1) as api_last_refused,
        (select max(at) from api_requests where tenant_id = ${t} and status >= 400) as api_last_refused_at,
        (select count(*)::int from api_requests where tenant_id = ${t}) as api_calls_30d,
        (select count(*)::int from api_requests where tenant_id = ${t} and status < 400) as api_ok_30d,
        (select min(at) from api_requests where tenant_id = ${t}) as api_first_at,
        (select max(at) from api_requests where tenant_id = ${t}) as api_last_at,
        (select count(*)::int from audit_log where tenant_id = ${t} and kind = 'error' and created_at > now() - make_interval(hours => ${WINDOW_HOURS})) as errors,
        (select summary from audit_log where tenant_id = ${t} and kind = 'error' order by id desc limit 1) as last_error,
        (select max(created_at) from audit_log where tenant_id = ${t} and kind = 'error') as last_error_at,
        (select count(*)::int from conversations where tenant_id = ${t} and awaiting_team = 'ai_unavailable') as waiting_ai,
        exists (select 1 from bank_connectors where tenant_id = ${t}) as bank_set,
        (select last_error from bank_connectors where tenant_id = ${t}) as bank_err,
        (select last_error_at from bank_connectors where tenant_id = ${t}) as bank_err_at,
        (select count(*)::int from webhook_deliveries where tenant_id = ${t} and status = 'failed' and created_at > now() - interval '7 days') as hooks_failed,
        (select count(*)::int from webhook_deliveries where tenant_id = ${t} and status = 'pending' and attempts > 0) as hooks_retrying,
        (select max(created_at) from webhook_deliveries where tenant_id = ${t} and status <> 'delivered' and attempts > 0) as hook_err_at,
        (select count(*)::int from escalations where tenant_id = ${t} and status = 'open' and overdue_at is not null) as overdue,
        (select min(overdue_at) from escalations where tenant_id = ${t} and status = 'open' and overdue_at is not null) as oldest_overdue`,
      operations(sql),
    ]);
    const out: Issue[] = [];
    const add = (kind: string, severity: Severity, text: string, since: Date | null = null) => out.push({ client: c.id, clientName: c.name, kind, severity, text, since });
    if (f.errors) add("ai_errors", f.errors >= 5 ? "stop" : "warn", `${f.errors} error${f.errors === 1 ? "" : "s"} in the last ${WINDOW_HOURS} hours (latest: ${(f.last_error ?? "").slice(0, 120)})`, f.last_error_at);
    if (f.waiting_ai) add("ai_waiting", "stop", `${f.waiting_ai} conversation${f.waiting_ai === 1 ? " is" : "s are"} waiting for their team because the AI service was unavailable`);
    if (f.bank_err) add("bank", "stop", `Bank Connector failing its check: ${f.bank_err}`, f.bank_err_at);
    else if (!f.bank_set && !ops.noPack && c.id !== DEMO_TENANT && c.status === "live" && !(await isSample(sql, c.id))) add("bank", "stop", "Live without a Bank Connector: Alexis can't look anything up");
    if (f.hooks_failed) add("webhooks", "warn", `${f.hooks_failed} webhook deliver${f.hooks_failed === 1 ? "y" : "ies"} failed for good in the last 7 days`, f.hook_err_at);
    else if (f.hooks_retrying) add("webhooks", "warn", `${f.hooks_retrying} webhook deliver${f.hooks_retrying === 1 ? "y is" : "ies are"} failing and being retried`, f.hook_err_at);
    // Calls to the Orkestra API (lib/api/requestLog.ts, kept 30 days): refused calls, a client whose calls have never
    // worked, and one that was calling and went quiet (Tomi, Dec 5).
    const days = (d: Date | null) => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000) : 0);
    if (f.api_calls_30d && !f.api_ok_30d) add("api_never", "warn", `Trying to use the Orkestra API, but none of its ${f.api_calls_30d} call${f.api_calls_30d === 1 ? "" : "s"} has worked yet (latest: ${(f.api_last_refused ?? "").slice(0, 140)})`, f.api_first_at);
    else if (f.api_refused) add("api_refused", f.api_refused >= QUIET_REFUSED ? "warn" : "info", `${f.api_refused} Orkestra API call${f.api_refused === 1 ? "" : "s"} refused in the last ${WINDOW_HOURS} hours (latest: ${(f.api_last_refused ?? "").slice(0, 140)})`, f.api_last_refused_at);
    if (f.api_ok_30d && days(f.api_last_at) >= QUIET_DAYS) add("api_quiet", "info", `Was calling the Orkestra API, then stopped: no calls for ${days(f.api_last_at)} days`, f.api_last_at);
    if (ops.paused) add("paused", "info", "Paused by Orkestra: Alexis isn't answering");
    else if (ops.noPack) add("no_pack", "info", "No Alexis pack yet for its use case: Alexis doesn't answer, every message waits for its team, and it can't go live");
    else if (!ops.alexisOn) add("alexis_off", c.status === "live" ? "warn" : "info", "Alexis is switched off by their team: every message waits for them");
    if (ops.outage) add("outage", "warn", `Outage mode is on: "${ops.outage.slice(0, 100)}"`);
    if (f.overdue) add("overdue", f.overdue >= 5 ? "stop" : "warn", `${f.overdue} open case${f.overdue === 1 ? " is" : "s are"} overdue`, f.oldest_overdue);
    return out;
  });
}

const ORDER: Record<Severity, number> = { stop: 0, warn: 1, info: 2 };

/** Every client's issues, and the platform's, most serious first. Viewing them is in the access log. */
export async function allIssues(sql: Sql, by: OpsUser): Promise<Issue[]> {
  const out: Issue[] = [];
  // Outside the wall, the walled handle is the plain one: the check tries the restricted role itself.
  if (!(await acrossClients(() => wallOn(sql)))) {
    out.push({ client: null, clientName: null, kind: "wall_off", severity: "warn", text: "The database wall is off: this database doesn't let the app use its restricted role. Each query still names its client.", since: null });
  }
  if (!(await platformRegion(sql))) {
    out.push({ client: null, clientName: null, kind: "data_region", severity: "info", text: "Where the shared platform's data is stored isn't recorded yet: choose its region on the Clients page", since: null });
  }
  for (const c of await listClients(sql)) out.push(...(await issuesFor(sql, c)));
  await logAccess(sql, by, "viewed issues for every client");
  return out.sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || (b.since?.getTime() ?? 0) - (a.since?.getTime() ?? 0));
}
