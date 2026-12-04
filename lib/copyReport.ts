import type { Sql } from "./db.ts";
import { signature, later } from "./api/webhooks.ts";
import { billing } from "./billing.ts";
import { copyMode, copyReporting } from "./copy.ts";
import { listClients } from "./backoffice/clients.ts";
import { activityFor } from "./backoffice/activity.ts";
import { issuesFor } from "./backoffice/issues.ts";
import { checklist } from "./backoffice/onboarding.ts";
import { acrossClients } from "./tenant.ts";

// A dedicated copy's report to the back office (docs/DEDICATED-COPIES.md, step 2): figures only (activity, issues,
// usage and billing, its version), signed with its copy secret, sent at most once an hour as the copy is used (every
// request passes ensureSeeded, which calls maybeReport), and whenever a timer calls GET /api/copy/report. The outcome of
// the last attempt is kept in app_meta ('copy_report').

const EVERY_MS = 3_600_000;
const g = globalThis as unknown as { __orchestraCopyReportAt?: number };
type Fetch = typeof fetch;

/** What the copy reports: the same figures the back office works out for a shared client. */
export async function buildReport(sql: Sql, now = new Date()) {
  const copy = copyMode();
  if (!copy) throw new Error("not a dedicated copy");
  const c = (await listClients(sql)).find((x) => x.id === copy.id);
  if (!c) throw new Error("the copy's institution isn't set up yet");
  const [activity, issues, b, check] = await Promise.all([activityFor(sql, c, now), issuesFor(sql, c), billing(sql, null, now), checklist(sql, c.id)]);
  return {
    version: (process.env.VERCEL_GIT_COMMIT_SHA ?? "local").slice(0, 12),
    at: now.toISOString(),
    client: { id: c.id, name: c.name, dataRegion: copy.region, status: c.status, team: c.team, bank: c.bank, lastActivity: c.last_activity },
    activity, issues, checklist: check,
    billing: { month: b.month, currency: b.currency, usage: b.usage, invoice: b.invoice, ai: { calls: b.ai.calls, cost: b.ai.cost }, plan: b.plan },
  };
}

/** Build and send the report now. Never throws; the outcome is kept. */
export async function sendReport(sql: Sql, fetcher: Fetch = fetch): Promise<{ ok: boolean; error?: string }> {
  const to = copyReporting();
  if (!to) return { ok: false, error: "not set up to report (ORCHESTRA_BACK_OFFICE_URL and ORCHESTRA_COPY_SECRET)" };
  let out: { ok: boolean; error?: string };
  try {
    const body = JSON.stringify(await buildReport(sql));
    const res = await fetcher(`${to.url}/api/v1/copies/report`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "Copy-Id": copyMode()!.id, "Webhook-Signature": signature(to.secret, body) },
      body, signal: AbortSignal.timeout(15_000),
    });
    if (res.ok) {
      out = { ok: true };
      // The back office's answer carries the client's status there: a pause, resume or go live reaches the copy this way.
      const j = (await res.json().catch(() => ({}))) as { instructions?: { status?: string; pauseReason?: string | null } };
      await applyInstructions(sql, j.instructions);
    } else {
      out = { ok: false, error: `the back office answered ${res.status}: ${(await res.text().catch(() => "")).slice(0, 120)}` };
    }
  } catch (err) {
    out = { ok: false, error: `couldn't send: ${(err as Error).message.slice(0, 160)}` };
  }
  await acrossClients(async () => {
    await sql`insert into app_meta (key, value) values ('copy_report', ${JSON.stringify({ at: new Date().toISOString(), ...out })})
      on conflict (key) do update set value = excluded.value`;
  }).catch(() => {});
  return out;
}

/** At most once an hour, after the response: called on every request of a copy that is set up to report. */
export function maybeReport(sql: Sql) {
  if (!copyReporting()) return;
  const now = Date.now();
  if (g.__orchestraCopyReportAt && now - g.__orchestraCopyReportAt < EVERY_MS) return;
  g.__orchestraCopyReportAt = now;
  void later(async () => {
    // Another server process may have reported within the hour: the database remembers.
    const [row] = await acrossClients(async () => sql<{ value: string }[]>`select value from app_meta where key = 'copy_report'`).catch(() => []);
    const last = row ? Date.parse(JSON.parse(row.value).at ?? "") : 0;
    if (last && now - last < EVERY_MS) return;
    await sendReport(sql);
  });
}

/** The last attempt, for the copy's own console (and tests). */
export async function lastReport(sql: Sql): Promise<{ at: string; ok: boolean; error?: string } | null> {
  const [row] = await acrossClients(async () => sql<{ value: string }[]>`select value from app_meta where key = 'copy_report'`);
  return row ? JSON.parse(row.value) : null;
}

const STATUSES = ["onboarding", "listening", "live", "paused"];

/** The status the back office holds for this copy's institution, applied here (and noted in its activity log). */
export async function applyInstructions(sql: Sql, ins: { status?: string; pauseReason?: string | null } | undefined) {
  const copy = copyMode();
  const status = ins?.status;
  const reason = ins?.pauseReason ?? null;
  if (!copy || !status || !STATUSES.includes(status)) return;
  await acrossClients(async () => {
    const [t] = await sql<{ status: string }[]>`select status from tenants where id = ${copy.id}`;
    if (!t || t.status === status) return;
    await sql`update tenants set status = ${status}, pause_reason = ${status === "paused" ? reason : null},
      paused_at = ${status === "paused" ? new Date().toISOString() : null}, paused_by = ${status === "paused" ? "Orkestra" : null} where id = ${copy.id}`;
    await sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${copy.id}, 'rule_edit', 'orchestra',
      ${`Orkestra changed this institution's status: ${t.status} → ${status}${status === "paused" && reason ? ` (${reason})` : ""}`}, 'Orkestra')`;
  });
}
