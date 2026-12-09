import { sideOf, sideOfConversation } from "../sandbox.ts";
import type { Sql } from "../db.ts";
import { listCases, type CaseRow } from "../cases.ts";
import { Rules } from "../rules.ts";
import { tenantId } from "../tenant.ts";

// Insights step 3, early warnings (docs/INSIGHTS.md; Dec 8, Tomi: "go ahead"). Worked out from the trend, never a guess by
// the AI: the last 7 days against the 4 weeks before them, whatever period the screen shows, because a trend needs a usual
// level to stand out from. Each warning says how sure it is and gives the figures behind it.
//
// How sure: for counts (a topic, errors, failures, a client going quiet) the chance that ordinary ups and downs alone would
// give a week this far from the usual level (a Poisson tail at the usual weekly average): under 1 in 100 is "Very likely",
// under 1 in 20 "Likely", anything else is not shown. For the resolution rate, the same chance from a two-proportion test.
// Deadlines and the plan's limit are forecasts, sure in proportion to how much of the way is already behind them.

export const WEEK = 7 * 86_400_000;
/** Weeks of usual level a client needs before its trends are compared (a new client has nothing to compare with). */
export const MIN_BASELINE_WEEKS = 2;

export type Sureness = "Very likely" | "Likely";
export type WarningKind = "topic_rising" | "errors_rising" | "connector_failures" | "webhook_failures" | "api_failures"
  | "resolution_falling" | "going_quiet" | "deadlines" | "plan_limit";

export interface EarlyWarning {
  kind: WarningKind;
  /** The client it is about (empty on a client's own screen). */
  client: string;
  title: string;
  /** The figures behind it, in words: this week, the usual level, and the range it came from. */
  figures: string;
  sure: Sureness;
  /** The chance ordinary ups and downs would give this (counts and rates); null for forecasts. */
  chance: number | null;
  /** Case references for the deadlines warning (a client's own screen only). */
  refs?: string[];
}

// --- the arithmetic (pure, tested) ---

function logFactorial(k: number): number { let s = 0; for (let i = 2; i <= k; i++) s += Math.log(i); return s; }
const logPoisson = (k: number, l: number) => (l === 0 ? (k === 0 ? 0 : -Infinity) : -l + k * Math.log(l) - logFactorial(k));

/** P(X >= k) for a Poisson count with mean `l`: how unusual a high week is. */
export function poissonAbove(k: number, l: number): number {
  if (k <= 0) return 1;
  let below = 0;
  for (let i = 0; i < k; i++) below += Math.exp(logPoisson(i, l));
  return Math.max(0, Math.min(1, 1 - below));
}

/** P(X <= k) for a Poisson count with mean `l`: how unusual a low week is. */
export function poissonBelow(k: number, l: number): number {
  let s = 0;
  for (let i = 0; i <= k; i++) s += Math.exp(logPoisson(i, l));
  return Math.min(1, s);
}

/** One-sided chance that rate a/n is this far below b/m by ordinary variation (two-proportion z-test). */
export function rateDropChance(a: number, n: number, b: number, m: number): number {
  if (n === 0 || m === 0) return 1;
  const p1 = a / n, p0 = b / m, p = (a + b) / (n + m);
  const se = Math.sqrt(p * (1 - p) * (1 / n + 1 / m));
  if (se === 0) return p1 < p0 ? 0 : 1;
  return normalBelow((p1 - p0) / se);
}

/** The standard normal's lower tail (Abramowitz and Stegun 7.1.26, accurate to about 1e-7). */
function normalBelow(z: number): number {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const y = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? (1 + y) / 2 : (1 - y) / 2;
}

export const sureness = (chance: number): Sureness | null => (chance < 0.01 ? "Very likely" : chance < 0.05 ? "Likely" : null);

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const range = (weeks: number[]) => (Math.min(...weeks) === Math.max(...weeks) ? `${weeks[0]}` : `${Math.min(...weeks)} to ${Math.max(...weeks)}`);
const usualWords = (weeks: number[]) => {
  const mean = weeks.reduce((a, b) => a + b, 0) / weeks.length;
  if (mean === 0) return `none in the ${weeks.length} weeks before`;
  return `usually ${Math.round(mean * 10) / 10} a week (${range(weeks)} in each of the ${weeks.length} weeks before)`;
};

/**
 * A count that rose: `now` this week against `weeks` before. It must be at least 5, at least double the usual level, and
 * unlikely to be ordinary ups and downs.
 */
export function rising(now: number, weeks: number[]): { sure: Sureness; chance: number } | null {
  if (weeks.length < MIN_BASELINE_WEEKS || now < 5) return null;
  const mean = weeks.reduce((a, b) => a + b, 0) / weeks.length;
  if (now < 2 * mean) return null;
  const chance = poissonAbove(now, Math.max(mean, 0.25));
  const sure = sureness(chance);
  return sure ? { sure, chance } : null;
}

/** A count that fell: a usual level of 5 or more a week, this week at most half of it, and unlikely to be ordinary. */
export function falling(now: number, weeks: number[]): { sure: Sureness; chance: number } | null {
  if (weeks.length < MIN_BASELINE_WEEKS) return null;
  const mean = weeks.reduce((a, b) => a + b, 0) / weeks.length;
  if (mean < 5 || now > mean / 2) return null;
  const chance = poissonBelow(now, mean);
  const sure = sureness(chance);
  return sure ? { sure, chance } : null;
}

// --- the records ---

interface WeekCounts { key: string; label: string; weeks: number[] }

/** Which week a moment falls in: 0 the last 7 days, 1 to 4 the weeks before, -1 outside. */
const weekOf = (at: Date | string, now: Date) => {
  const w = Math.floor((now.getTime() - new Date(at).getTime()) / WEEK);
  return w >= 0 && w <= 4 ? w : -1;
};

function countByWeek<T>(items: T[], at: (x: T) => Date | string, key: (x: T) => string | null, label: (x: T) => string, now: Date, n = (_: T) => 1): WeekCounts[] {
  const m = new Map<string, WeekCounts>();
  for (const x of items) {
    const w = weekOf(at(x), now), k = key(x);
    if (w < 0 || k === null) continue;
    const c = m.get(k) ?? { key: k, label: label(x), weeks: [0, 0, 0, 0, 0] };
    c.weeks[w] += n(x);
    m.set(k, c);
  }
  return [...m.values()];
}

/** The weeks of usual level this client has had (it may be newer than 4 weeks), most recent first. */
const baselineWeeks = (weeks: number[], usable: number) => weeks.slice(1, 1 + usable);

/** A client's early warnings, worked out inside it (withTenant). `live`: a live client can go quiet; a sample one can't. */
export async function warningsFor(sql: Sql, opts: { client: string; live: boolean; createdAt: Date | null; now?: Date; showRefs?: boolean }): Promise<EarlyWarning[]> {
  const now = opts.now ?? new Date();
  const client = opts.client;
  const out: EarlyWarning[] = [];
  // Full weeks of usual level the client has had, from the later of when it was added and its first conversation (a client
  // added long ago that started last week has no usual level yet): 10 days gives one, more than 5 weeks gives four.
  const [first] = await sql<{ at: Date | null }[]>`select min(created_at) as at from conversations c where c.tenant_id = ${tenantId()} ${sideOf(sql)}`;
  const startedAt = Math.max(opts.createdAt ? new Date(opts.createdAt).getTime() : 0, first?.at ? new Date(first.at).getTime() : now.getTime());
  const age = Math.floor((now.getTime() - startedAt) / WEEK) - 1;
  const usable = Math.max(0, Math.min(4, age));
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const since = new Date(Math.min(now.getTime() - 5 * WEEK, monthStart.getTime()));
  const rows = (await listCases(sql, now, { since })).filter((r) => r.status !== "Listening");

  if (usable >= MIN_BASELINE_WEEKS) {
    // Topics rising.
    for (const t of countByWeek(rows, (r) => r.started, (r) => r.category, (r) => r.category, now)) {
      const base = baselineWeeks(t.weeks, usable), r = rising(t.weeks[0], base);
      if (r) out.push({ kind: "topic_rising", client, title: `${t.label} rising`, figures: `${plural(t.weeks[0], "conversation")} in the last 7 days, ${usualWords(base)}`, ...r });
    }
    // Errors, connector failures, webhook and API failures rising.
    const audit = await sql<{ tool: string | null; summary: string | null; created_at: Date }[]>`
      select tool, summary, created_at from audit_log where tenant_id = ${tenantId()} and kind = 'error' and created_at >= ${new Date(now.getTime() - 5 * WEEK)} ${sideOfConversation(sql, "conversation_id")}`;
    const isConnector = (a: { tool: string | null; summary: string | null }) => !!a.tool && a.summary === `${a.tool} · error`;
    const conn = countByWeek(audit.filter(isConnector), (a) => a.created_at, () => "c", () => "", now)[0];
    if (conn) {
      const base = baselineWeeks(conn.weeks, usable), r = rising(conn.weeks[0], base);
      if (r) out.push({ kind: "connector_failures", client, title: "Connector failures climbing", figures: `${plural(conn.weeks[0], "lookup or action", "lookups or actions")} failed with an error in the last 7 days, ${usualWords(base)}`, ...r });
    }
    const other = countByWeek(audit.filter((a) => !isConnector(a)), (a) => a.created_at, () => "e", () => "", now)[0];
    if (other) {
      const base = baselineWeeks(other.weeks, usable), r = rising(other.weeks[0], base);
      if (r) out.push({ kind: "errors_rising", client, title: "Other errors rising", figures: `${plural(other.weeks[0], "error")} in the last 7 days, ${usualWords(base)}. Error patterns shows which.`, ...r });
    }
    const hooks = await sql<{ created_at: Date }[]>`
      select created_at from webhook_deliveries where tenant_id = ${tenantId()} and status = 'failed' and created_at >= ${new Date(now.getTime() - 5 * WEEK)}`;
    const wh = countByWeek(hooks, (h) => h.created_at, () => "w", () => "", now)[0];
    if (wh) {
      const base = baselineWeeks(wh.weeks, usable), r = rising(wh.weeks[0], base);
      if (r) out.push({ kind: "webhook_failures", client, title: "Webhook deliveries failing more", figures: `${plural(wh.weeks[0], "delivery", "deliveries")} failed in the last 7 days, ${usualWords(base)}`, ...r });
    }
    const api = await sql<{ at: Date }[]>`
      select at from api_requests where tenant_id = ${tenantId()} and status >= 400 and at >= ${new Date(now.getTime() - 5 * WEEK)}`;
    const ap = countByWeek(api, (x) => x.at, () => "a", () => "", now)[0];
    if (ap) {
      const base = baselineWeeks(ap.weeks, usable), r = rising(ap.weeks[0], base);
      if (r) out.push({ kind: "api_failures", client, title: "Calls to the API failing more", figures: `${plural(ap.weeks[0], "call")} refused or failed in the last 7 days, ${usualWords(base)}`, ...r });
    }
    // Resolution rate falling: the last 7 days against the 4 weeks before, at least 10 finished this week and 20 before.
    const done = (r: CaseRow) => r.status === "Resolved by Alexis" || r.status === "Ended, not confirmed" || r.references.length > 0;
    const thisWeek = rows.filter((r) => weekOf(r.started, now) === 0 && done(r));
    const before = rows.filter((r) => { const w = weekOf(r.started, now); return w >= 1 && w <= usable && done(r); });
    const res = (l: CaseRow[]) => l.filter((r) => r.status === "Resolved by Alexis").length;
    if (thisWeek.length >= 10 && before.length >= 20) {
      const a = res(thisWeek), b = res(before);
      const nowPct = Math.round((a / thisWeek.length) * 100), beforePct = Math.round((b / before.length) * 100);
      const chance = rateDropChance(a, thisWeek.length, b, before.length), sure = sureness(chance);
      if (sure && beforePct - nowPct >= 10) {
        out.push({ kind: "resolution_falling", client, title: "Resolution rate falling", figures: `${nowPct}% resolved by Alexis in the last 7 days (${a} of ${thisWeek.length}), against ${beforePct}% in the ${plural(usable, "week")} before (${b} of ${before.length})`, sure, chance });
      }
    }
    // Going quiet: a live client with a usual level of 5 or more a week, this week at most half of it.
    if (opts.live) {
      const all = [0, 0, 0, 0, 0];
      for (const r of rows) { const w = weekOf(r.started, now); if (w >= 0) all[w] += 1; }
      const base = baselineWeeks(all, usable), f = falling(all[0], base);
      if (f) out.push({ kind: "going_quiet", client, title: "Going quiet", figures: `${plural(all[0], "conversation")} in the last 7 days, ${usualWords(base)}`, ...f });
    }
  }

  // Deadlines: open cases nobody has picked up whose time left is less than the time this client usually takes to pick one
  // up (the median over the last 30 days, from 5 or more cases), or, without that history, less than a quarter of their window.
  const open = await sql<{ reference: string; created_at: Date; respond_by: Date }[]>`
    select reference, created_at, respond_by from escalations where tenant_id = ${tenantId()} and status = 'open' ${sideOfConversation(sql, "conversation_id")}
      and assigned_to is null and overdue_at is null and respond_by is not null and respond_by > ${now} order by respond_by`;
  if (open.length) {
    const picked = await sql<{ mins: number }[]>`
      select extract(epoch from (assigned_at - created_at)) / 60 as mins from escalations
      where tenant_id = ${tenantId()} and assigned_at is not null and created_at >= ${new Date(now.getTime() - 30 * 86_400_000)} ${sideOfConversation(sql, "conversation_id")}`;
    const mins = picked.map((p) => Number(p.mins)).filter((n) => n >= 0).sort((a, b) => a - b);
    const median = mins.length >= 5 ? mins[Math.floor(mins.length / 2)] : null;
    const late = open.filter((c) => {
      const left = (new Date(c.respond_by).getTime() - now.getTime()) / 60_000;
      const window = (new Date(c.respond_by).getTime() - new Date(c.created_at).getTime()) / 60_000;
      return median !== null ? left < median : left < window / 4;
    });
    if (late.length) {
      const soonest = Math.max(1, Math.round((new Date(late[0].respond_by).getTime() - now.getTime()) / 60_000));
      const due = soonest < 90 ? `${soonest} minutes` : `${Math.round(soonest / 60)} hours`;
      out.push({
        kind: "deadlines", client, title: `${plural(late.length, "case")} on course to miss ${late.length === 1 ? "its" : "their"} deadline`,
        figures: median !== null
          ? `Nobody has picked ${late.length === 1 ? "it" : "them"} up, and less time is left than the ${Math.round(median)} minutes cases usually wait to be picked up (the first is due in ${due})`
          : `Nobody has picked ${late.length === 1 ? "it" : "them"} up, and less than a quarter of the time to respond is left (the first is due in ${due})`,
        // Already past the usual wait or into the last quarter: the more of the window gone, the surer.
        sure: late.some((c) => (new Date(c.respond_by).getTime() - now.getTime()) / 60_000 < (median ?? (new Date(c.respond_by).getTime() - new Date(c.created_at).getTime()) / 60_000) / 2) ? "Very likely" : "Likely",
        chance: null, ...(opts.showRefs ? { refs: late.map((c) => c.reference) } : {}),
      });
    }
  }

  // The plan's included conversations: this month's so far, carried on at the same pace to the month's end. Only from the
  // 7th day, so a busy first day isn't taken as the month's pace.
  const rules = await Rules.load(sql);
  const included = rules.num("billing_included", 0);
  if (included > 0) {
    const counted = rows.filter((r) => new Date(r.started) >= monthStart && (r.status === "Resolved by Alexis" || r.status === "Ended, not confirmed" || r.references.length > 0)).length;
    const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
    const day = (now.getTime() - monthStart.getTime()) / 86_400_000;
    const projected = day > 0 ? Math.round((counted / day) * days) : counted;
    if (counted >= included * 0.9 || (day >= 7 && projected > included)) {
      out.push({
        kind: "plan_limit", client, title: counted >= included ? "Past the plan's included conversations" : "Heading past the plan's included conversations",
        figures: `${counted} of ${included} used so far this month (day ${now.getUTCDate()} of ${days}); at this pace about ${projected} by the month's end. Past ${included}, each is charged.`,
        sure: counted >= included * 0.9 ? "Very likely" : "Likely", chance: null,
      });
    }
  }

  const order = (w: EarlyWarning) => (w.sure === "Very likely" ? 0 : 1);
  return out.sort((a, b) => order(a) - order(b) || (a.chance ?? 0) - (b.chance ?? 0));
}
