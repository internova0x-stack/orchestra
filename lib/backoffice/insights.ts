import type { Sql } from "../db.ts";
import { listCases, type CaseRow } from "../cases.ts";
import { acrossClients, tenantId, withTenant } from "../tenant.ts";
import { USE_CASES } from "../companyDocuments.ts";
import { listClients } from "./clients.ts";
import { logAccess, type OpsUser } from "./auth.ts";

// Intelligent insights (docs/INSIGHTS.md; Tomi, Dec 8: "its own section", "on the internal back office, not the client
// dashboard", "for more than just banks"). Step 1: patterns and business health. A period (7, 30 or 90 days) is compared
// with the one just before it. Each client's figures are worked out inside that client (withTenant: the database wall
// applies) and only counts, rates and grouped reasons come back: never a customer's words, name or records.

export const PERIODS = [7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

export interface Figures {
  conversations: number; resolved: number; ended: number; handedOff: number; finished: number;
  /** Shares of finished conversations, in whole percent; null with none finished. */
  resolutionRate: number | null; handoffRate: number | null; unconfirmedRate: number | null;
  errors: number; refusals: number; apiCalls: number; apiFailed: number;
}

export type HealthLevel = "At risk" | "Watch" | "Healthy" | "No activity";
export interface ClientHealth {
  id: string; name: string; status: string; useCase: string; useCaseName: string;
  now: Figures; before: Figures; score: number | null; level: HealthLevel; reasons: string[];
}

/** One kind of problem, grouped across clients. */
export interface Pattern { kind: "error" | "refusal" | "api"; what: string; reason: string; now: number; before: number; clients: string[]; lastSeen: string | null }
export interface Topic { useCase: string; useCaseName: string; category: string; now: number; before: number; clients: number; rising: boolean }

export interface Insights {
  days: Period; from: string; to: string; useCase: string | null; useCases: { id: string; name: string }[];
  totals: { now: Figures; before: Figures; clients: number; atRisk: number; watch: number };
  health: ClientHealth[]; topics: Topic[]; patterns: Pattern[];
  /** Dedicated clients: their records are in their own copy, not here yet (docs/INSIGHTS.md). */
  notIncluded: { id: string; name: string }[];
}

const pct = (n: number, d: number) => (d > 0 ? Math.round((n / d) * 100) : null);
const useCaseName = (id: string) => USE_CASES.find((u) => u.id === id)?.name ?? "Not set";

/** The same problem worded with different amounts, references or ids groups together. */
export function normalReason(s: string | null): string {
  return (s ?? "")
    .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, "{id}")
    .replace(/\b[A-Z]{2,5}-\d{2,}\b/g, "{ref}")
    .replace(/[$£€₦]\s?[\d,.]+|\b\d[\d,.]*\s?(KES|ZAR|NGN|USD|GBP|EUR|AED|CAD)\b/g, "{amount}")
    .replace(/\b\d[\d,.]*\b/g, "#")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 160);
}

interface AuditCount { kind: "error" | "refusal"; tool: string | null; reason: string; current: boolean; n: number; last: Date }
interface ApiCount { endpoint: string; status: number; current: boolean; n: number; failed: number; last: Date }

/** A period's figures from the conversations and the grouped audit and API counts. */
export function figuresFor(rows: CaseRow[], audit: AuditCount[], api: ApiCount[], current: boolean): Figures {
  const resolved = rows.filter((r) => r.status === "Resolved by Alexis").length;
  const ended = rows.filter((r) => r.status === "Ended, not confirmed").length;
  const handedOff = rows.filter((r) => r.references.length > 0).length;
  const finished = resolved + ended + handedOff;
  const a = audit.filter((x) => x.current === current), p = api.filter((x) => x.current === current);
  return {
    conversations: rows.length, resolved, ended, handedOff, finished,
    resolutionRate: pct(resolved, finished), handoffRate: pct(handedOff, finished), unconfirmedRate: pct(ended, finished),
    errors: a.filter((x) => x.kind === "error").reduce((n, x) => n + x.n, 0),
    refusals: a.filter((x) => x.kind === "refusal").reduce((n, x) => n + x.n, 0),
    apiCalls: p.reduce((n, x) => n + x.n, 0), apiFailed: p.reduce((n, x) => n + x.failed, 0),
  };
}

/**
 * A health level with its reasons, from simple published thresholds (nothing hidden): it starts at 100 and loses points
 * for a low or falling resolution rate, many handoffs or unconfirmed endings, errors, failed API calls, and a live client
 * going quiet. 80 and above is Healthy, 60 to 79 Watch, below 60 At risk.
 */
export function healthOf(now: Figures, before: Figures, live: boolean): { score: number | null; level: HealthLevel; reasons: string[] } {
  if (now.conversations === 0 && now.apiCalls === 0) {
    if (live && before.conversations > 0) return { score: 40, level: "At risk", reasons: [`No conversations this period, after ${before.conversations} the period before`] };
    return { score: null, level: "No activity", reasons: [] };
  }
  let score = 100;
  const reasons: string[] = [];
  const lose = (points: number, why: string) => { score -= points; reasons.push(why); };
  if (now.resolutionRate !== null && now.finished >= 3) {
    if (now.resolutionRate < 40) lose(25, `Alexis resolved only ${now.resolutionRate}% of finished conversations`);
    else if (now.resolutionRate < 60) lose(10, `Alexis resolved ${now.resolutionRate}% of finished conversations`);
    if (before.resolutionRate !== null && before.finished >= 3 && before.resolutionRate - now.resolutionRate >= 10) {
      lose(15, `Resolution fell from ${before.resolutionRate}% to ${now.resolutionRate}%`);
    }
  }
  if (now.handoffRate !== null && now.finished >= 3 && now.handoffRate >= 50) lose(10, `${now.handoffRate}% of finished conversations went to a person`);
  if (now.unconfirmedRate !== null && now.finished >= 3 && now.unconfirmedRate >= 40) lose(10, `${now.unconfirmedRate}% ended without the customer confirming`);
  // Errors weigh by how often they happen once there are enough conversations to tell (10 or more); a few, fewer points.
  const perHundred = now.conversations >= 10 ? (now.errors / now.conversations) * 100 : 0;
  if (now.errors > 0 && perHundred >= 10) lose(20, `${now.errors} error${now.errors === 1 ? "" : "s"} (${Math.round(perHundred)} per 100 conversations)`);
  else if (now.errors > 0) lose(5, `${now.errors} error${now.errors === 1 ? "" : "s"}`);
  const failShare = pct(now.apiFailed, now.apiCalls);
  if (failShare !== null && now.apiCalls >= 5 && failShare >= 20) lose(15, `${failShare}% of API calls failed`);
  if (live && before.conversations >= 10 && now.conversations < before.conversations / 2) {
    lose(15, `Conversations fell from ${before.conversations} to ${now.conversations}`);
  }
  score = Math.max(0, score);
  return { score, level: score >= 80 ? "Healthy" : score >= 60 ? "Watch" : "At risk", reasons };
}

const RANK: Record<HealthLevel, number> = { "At risk": 0, Watch: 1, Healthy: 2, "No activity": 3 };

function sum(list: Figures[]): Figures {
  const t = list.reduce((a, f) => ({
    conversations: a.conversations + f.conversations, resolved: a.resolved + f.resolved, ended: a.ended + f.ended,
    handedOff: a.handedOff + f.handedOff, finished: a.finished + f.finished, errors: a.errors + f.errors,
    refusals: a.refusals + f.refusals, apiCalls: a.apiCalls + f.apiCalls, apiFailed: a.apiFailed + f.apiFailed,
  }), { conversations: 0, resolved: 0, ended: 0, handedOff: 0, finished: 0, errors: 0, refusals: 0, apiCalls: 0, apiFailed: 0 });
  return { ...t, resolutionRate: pct(t.resolved, t.finished), handoffRate: pct(t.handedOff, t.finished), unconfirmedRate: pct(t.ended, t.finished) };
}


interface PeriodRecords { rows: CaseRow[]; audit: AuditCount[]; api: ApiCount[] }

/** The current client's conversations, grouped errors and refusals, and API calls since `prevStart` (inside withTenant). */
async function periodRecords(sql: Sql, cutoff: Date, prevStart: Date, now: Date): Promise<PeriodRecords> {
  const rows = await listCases(sql, now, { since: prevStart });
  const audit = await sql<AuditCount[]>`
    select kind, tool, coalesce(refusal_reason, summary) as reason, created_at >= ${cutoff} as current, count(*)::int as n, max(created_at) as last
    from audit_log where tenant_id = ${tenantId()} and kind in ('error', 'refusal') and created_at >= ${prevStart}
    group by 1, 2, 3, 4`;
  const api = await sql<ApiCount[]>`
    select endpoint, status, at >= ${cutoff} as current, count(*)::int as n, count(*) filter (where status >= 400)::int as failed, max(at) as last
    from api_requests where tenant_id = ${tenantId()} and at >= ${prevStart}
    group by 1, 2, 3`;
  return { rows, audit, api };
}

/** A tool's name in words: "start_claim" → "Start claim". */
export const toolWords = (t: string) => (t.charAt(0).toUpperCase() + t.slice(1)).replace(/_/g, " ");

type TopicMap = Map<string, Topic & { ids: Set<string> }>;
type PatternMap = Map<string, Pattern & { ids: Set<string> }>;

/** One client's conversations by topic, and its errors, refusals and failed API calls grouped by what failed and why. */
function collect(topicMap: TopicMap, patternMap: PatternMap, c: { id: string; name: string; uc: string }, cur: CaseRow[], prev: CaseRow[], got: PeriodRecords) {
  for (const [list, isNow] of [[cur, true], [prev, false]] as const) {
    for (const r of list) {
      const key = `${c.uc}|${r.category}`;
      const t = topicMap.get(key) ?? { useCase: c.uc, useCaseName: useCaseName(c.uc), category: r.category, now: 0, before: 0, clients: 0, rising: false, ids: new Set<string>() };
      if (isNow) t.now++; else t.before++;
      t.ids.add(c.id);
      topicMap.set(key, t);
    }
  }
  for (const a of got.audit) {
    // "start_claim · error" says no more than the tool's name: worded once.
    const plain = normalReason(a.tool && a.reason?.startsWith(`${a.tool} · `) ? a.reason.slice(a.tool.length + 3) : a.reason);
    const reason = plain === "error" || !plain ? (a.kind === "error" ? "Failed with an error" : "No reason given") : plain;
    const what = a.tool ?? (a.kind === "error" ? "Alexis" : "a check");
    const key = `${a.kind}|${what}|${reason}`;
    const p = patternMap.get(key) ?? { kind: a.kind, what, reason, now: 0, before: 0, clients: [], lastSeen: null, ids: new Set<string>() };
    if (a.current) p.now += a.n; else p.before += a.n;
    p.ids.add(c.name);
    const last = new Date(a.last).toISOString();
    if (!p.lastSeen || last > p.lastSeen) p.lastSeen = last;
    patternMap.set(key, p);
  }
  for (const a of got.api.filter((x) => x.failed > 0)) {
    const key = `api|${a.endpoint}|${a.status}`;
    const p = patternMap.get(key) ?? { kind: "api" as const, what: a.endpoint, reason: `Answered ${a.status}`, now: 0, before: 0, clients: [], lastSeen: null, ids: new Set<string>() };
    if (a.current) p.now += a.failed; else p.before += a.failed;
    p.ids.add(c.name);
    const last = new Date(a.last).toISOString();
    if (!p.lastSeen || last > p.lastSeen) p.lastSeen = last;
    patternMap.set(key, p);
  }
}

function finish(topicMap: TopicMap, patternMap: PatternMap): { topics: Topic[]; patterns: Pattern[] } {
  const topics = [...topicMap.values()]
    .map(({ ids, ...t }) => ({ ...t, clients: ids.size, rising: t.now >= 3 && t.now >= Math.max(1, t.before) * 1.5 }))
    .sort((a, b) => b.now - a.now || b.before - a.before);
  const patterns = [...patternMap.values()]
    .map(({ ids, ...p }) => ({ ...p, clients: [...ids].sort() }))
    .filter((p) => p.now > 0 || p.before > 0)
    .sort((a, b) => b.now - a.now || b.clients.length - a.clients.length);
  return { topics, patterns };
}

/** Insights for every shared client (or one use case), for the last `days` days against the period before. */
export async function insights(sql: Sql, by: OpsUser, days: Period = 30, useCase: string | null = null, now = new Date()): Promise<Insights> {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const prevStart = new Date(now.getTime() - 2 * days * 86_400_000);
  const all = await listClients(sql);
  const withCase = all.map((c) => ({ ...c, uc: c.use_case ?? (["bank", "fintech", "payments"].includes(c.kind) ? "payments_banking" : "") }));
  const chosen = withCase.filter((c) => !useCase || c.uc === useCase);
  const shared = chosen.filter((c) => c.hosting !== "dedicated");

  const health: ClientHealth[] = [];
  const topicMap: TopicMap = new Map();
  const patternMap: PatternMap = new Map();
  const totalsNow: Figures[] = [], totalsBefore: Figures[] = [];

  for (const c of shared) {
    const got = await withTenant(c.id, () => periodRecords(sql, cutoff, prevStart, now));
    const cur = got.rows.filter((r) => new Date(r.started) >= cutoff);
    const prev = got.rows.filter((r) => new Date(r.started) < cutoff);
    const fNow = figuresFor(cur, got.audit, got.api, true), fBefore = figuresFor(prev, got.audit, got.api, false);
    totalsNow.push(fNow); totalsBefore.push(fBefore);
    health.push({ id: c.id, name: c.name, status: c.status, useCase: c.uc, useCaseName: useCaseName(c.uc), now: fNow, before: fBefore, ...healthOf(fNow, fBefore, c.status === "live") });

    collect(topicMap, patternMap, { id: c.id, name: c.name, uc: c.uc }, cur, prev, got);
  }

  const { topics, patterns } = finish(topicMap, patternMap);
  health.sort((a, b) => RANK[a.level] - RANK[b.level] || (a.score ?? 101) - (b.score ?? 101) || b.now.conversations - a.now.conversations);

  await logAccess(sql, by, `viewed insights (${days} days${useCase ? `, ${useCaseName(useCase)}` : ""})`);
  return {
    days, from: cutoff.toISOString(), to: now.toISOString(), useCase,
    useCases: USE_CASES.map((u) => ({ id: u.id, name: u.name })),
    totals: { now: sum(totalsNow), before: sum(totalsBefore), clients: shared.length, atRisk: health.filter((h) => h.level === "At risk").length, watch: health.filter((h) => h.level === "Watch").length },
    health, topics, patterns,
    notIncluded: chosen.filter((c) => c.hosting === "dedicated").map((c) => ({ id: c.id, name: c.name })),
  };
}

/** A client's own insights (its console's Insights screen, Dec 8, Tomi: "insights for clients as well"): the same figures as
 * the back office works out for it, for the client the request belongs to only. */
export interface ClientInsights {
  days: Period; from: string; to: string; useCaseName: string;
  now: Figures; before: Figures; score: number | null; level: HealthLevel; reasons: string[];
  topics: Topic[]; patterns: Pattern[];
}

export async function clientInsights(sql: Sql, days: Period = 30, now = new Date()): Promise<ClientInsights> {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const prevStart = new Date(now.getTime() - 2 * days * 86_400_000);
  const [t] = await acrossClients(async () => sql<{ id: string; name: string; status: string; kind: string; use_case: string | null }[]>`
    select id, name, status, kind, use_case from tenants where id = ${tenantId()}`);
  const uc = t?.use_case ?? (["bank", "fintech", "payments"].includes(t?.kind ?? "") ? "payments_banking" : "");
  const got = await periodRecords(sql, cutoff, prevStart, now);
  const cur = got.rows.filter((r) => new Date(r.started) >= cutoff);
  const prev = got.rows.filter((r) => new Date(r.started) < cutoff);
  const fNow = figuresFor(cur, got.audit, got.api, true), fBefore = figuresFor(prev, got.audit, got.api, false);
  const topicMap: TopicMap = new Map(), patternMap: PatternMap = new Map();
  collect(topicMap, patternMap, { id: tenantId(), name: t?.name ?? "", uc }, cur, prev, got);
  const { topics, patterns } = finish(topicMap, patternMap);
  return {
    days, from: cutoff.toISOString(), to: now.toISOString(), useCaseName: useCaseName(uc),
    now: fNow, before: fBefore, ...healthOf(fNow, fBefore, t?.status === "live"),
    topics, patterns: patterns.map(({ clients: _c, ...p }) => ({ ...p, clients: [] })),
  };
}
