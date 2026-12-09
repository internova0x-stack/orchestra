import { sideOfConversation } from "../sandbox.ts";
import type { Sql } from "../db.ts";
import { listCases, type CaseRow } from "../cases.ts";
import { acrossClients, DEMO_TENANT, tenantId, withTenant } from "../tenant.ts";
import { USE_CASES } from "../companyDocuments.ts";
import { listClients } from "./clients.ts";
import { logAccess, type OpsUser } from "./auth.ts";
import { triggerLabel } from "../tools.ts";
import { clientPack } from "../packs/index.ts";
import { simulatedRecords } from "../sample.ts";
import { warningsFor, type EarlyWarning } from "./warnings.ts";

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

/** Step 2, causes (docs/INSIGHTS.md): one reason, counted this period and the period before, with the clients it touched. */
export interface Cause { key: string; label: string; now: number; before: number; clients: string[] }
/** "I still need help" by topic: `of` is how many of that topic's conversations there were this period. */
export interface NeedHelp extends Cause { of: number }
/** A connection Alexis or the client relies on, and how it stands. "ok" means its last call succeeded; "unchecked" that it
 * has had no call yet. `lastOk` is when it last worked; `failures` (the connector only) is lookups and actions that failed with
 * an error this period and the one before (a refusal or Alexis's own bad input isn't counted). */
export interface Connection {
  client: string; what: string; state: "ok" | "failing" | "sample" | "not_connected" | "unchecked"; detail: string | null;
  lastOk: string | null; failures?: { now: number; before: number };
}
/** Webhook deliveries that failed, by endpoint and event. `endpoint` is the address without its query. */
export interface WebhookFailure { client: string; endpoint: string; event: string; now: number; before: number; lastStatus: number | null }
/** The back office's count of clients by how their connections stand (each client counted once, worst state first). */
export interface ConnectionSummary { clients: number; working: number; failing: number; notConnected: number; unchecked: number; sample: number }
export interface Causes {
  /** Why conversations went to a person: the handoff's trigger. */
  handoffs: Cause[];
  /** What stopped Alexis: refusals grouped by the rule or check and why. */
  stops: Cause[];
  needHelp: NeedHelp[];
  connections: Connection[];
  /** The back office only: every client's connections in one line, since `connections` there lists only the ones to look at. */
  summary?: ConnectionSummary;
  webhooks: WebhookFailure[];
}

export interface Insights {
  days: Period; from: string; to: string; useCase: string | null; useCases: { id: string; name: string }[];
  totals: { now: Figures; before: Figures; clients: number; atRisk: number; watch: number };
  health: ClientHealth[]; topics: Topic[]; patterns: Pattern[]; causes: Causes;
  /** Step 3: early warnings across clients, the surest first (lib/backoffice/warnings.ts). */
  warnings: EarlyWarning[];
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


interface PeriodRecords {
  rows: CaseRow[]; audit: AuditCount[]; api: ApiCount[];
  handoffs: { trigger: string; current: boolean; n: number }[];
  /** Conversations where the customer answered "I still need help". */
  needHelp: { conversation_id: string; current: boolean }[];
  webhooks: { url: string; event: string; current: boolean; n: number; last_status: number | null }[];
}

/** The current client's conversations, grouped errors and refusals, and API calls since `prevStart` (inside withTenant). */
async function periodRecords(sql: Sql, cutoff: Date, prevStart: Date, now: Date): Promise<PeriodRecords> {
  const rows = await listCases(sql, now, { since: prevStart });
  const audit = await sql<AuditCount[]>`
    select kind, tool, coalesce(refusal_reason, summary) as reason, created_at >= ${cutoff} as current, count(*)::int as n, max(created_at) as last
    from audit_log where tenant_id = ${tenantId()} and kind in ('error', 'refusal') and created_at >= ${prevStart} ${sideOfConversation(sql, "conversation_id")}
    group by 1, 2, 3, 4`;
  const api = await sql<ApiCount[]>`
    select endpoint, status, at >= ${cutoff} as current, count(*)::int as n, count(*) filter (where status >= 400)::int as failed, max(at) as last
    from api_requests where tenant_id = ${tenantId()} and at >= ${prevStart}
    group by 1, 2, 3`;
  const handoffs = await sql<PeriodRecords["handoffs"]>`
    select trigger, created_at >= ${cutoff} as current, count(*)::int as n
    from escalations where tenant_id = ${tenantId()} and created_at >= ${prevStart} ${sideOfConversation(sql, "conversation_id")} group by 1, 2`;
  const needHelp = await sql<PeriodRecords["needHelp"]>`
    select distinct conversation_id, bool_or(created_at >= ${cutoff}) as current
    from audit_log where tenant_id = ${tenantId()} and tool = 'sorted_check' and summary = 'customer said they still need help'
      and created_at >= ${prevStart} and conversation_id is not null ${sideOfConversation(sql, "conversation_id")} group by 1`;
  const webhooks = await sql<PeriodRecords["webhooks"]>`
    select e.url, d.event, d.created_at >= ${cutoff} as current, count(*)::int as n,
      (array_agg(d.last_status order by d.created_at desc))[1] as last_status
    from webhook_deliveries d join webhook_endpoints e on e.tenant_id = d.tenant_id and e.id = d.endpoint_id
    where d.tenant_id = ${tenantId()} and d.status = 'failed' and d.created_at >= ${prevStart} group by 1, 2, 3`;
  return { rows, audit, api, handoffs, needHelp, webhooks };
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
  for (const a of got.audit.filter((x) => x.kind === "error")) {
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
  const cm = causeMaps();
  const warnings: EarlyWarning[] = [];

  for (const c of shared) {
    warnings.push(...(await withTenant(c.id, () => warningsFor(sql, { client: c.name, live: c.status === "live", createdAt: c.created_at, now }))));
    const got = await withTenant(c.id, () => periodRecords(sql, cutoff, prevStart, now));
    const conns = await withTenant(c.id, () => connectionsFor(sql, c.name, c.status === "live", got));
    cm.summary.clients += 1; cm.summary[clientState(conns)] += 1;
    cm.connections.push(...conns.filter((x) => x.state === "failing" || x.state === "unchecked" || x.state === "not_connected"));
    const cur = got.rows.filter((r) => new Date(r.started) >= cutoff);
    const prev = got.rows.filter((r) => new Date(r.started) < cutoff);
    const fNow = figuresFor(cur, got.audit, got.api, true), fBefore = figuresFor(prev, got.audit, got.api, false);
    totalsNow.push(fNow); totalsBefore.push(fBefore);
    health.push({ id: c.id, name: c.name, status: c.status, useCase: c.uc, useCaseName: useCaseName(c.uc), now: fNow, before: fBefore, ...healthOf(fNow, fBefore, c.status === "live") });

    collect(topicMap, patternMap, { id: c.id, name: c.name, uc: c.uc }, cur, prev, got);
    collectCauses(cm, c.name, cur, got);
  }

  const { topics, patterns } = finish(topicMap, patternMap);
  health.sort((a, b) => RANK[a.level] - RANK[b.level] || (a.score ?? 101) - (b.score ?? 101) || b.now.conversations - a.now.conversations);

  await logAccess(sql, by, `viewed insights (${days} days${useCase ? `, ${useCaseName(useCase)}` : ""})`);
  return {
    days, from: cutoff.toISOString(), to: now.toISOString(), useCase,
    useCases: USE_CASES.map((u) => ({ id: u.id, name: u.name })),
    totals: { now: sum(totalsNow), before: sum(totalsBefore), clients: shared.length, atRisk: health.filter((h) => h.level === "At risk").length, watch: health.filter((h) => h.level === "Watch").length },
    health, topics, patterns, causes: finishCauses(cm),
    warnings: warnings.sort((a, b) => (a.sure === b.sure ? (a.chance ?? 0) - (b.chance ?? 0) : a.sure === "Very likely" ? -1 : 1)),
    notIncluded: chosen.filter((c) => c.hosting === "dedicated").map((c) => ({ id: c.id, name: c.name })),
  };
}

/** A client's own insights (its console's Insights screen, Dec 8, Tomi: "insights for clients as well"): the same figures as
 * the back office works out for it, for the client the request belongs to only. */
export interface ClientInsights {
  days: Period; from: string; to: string; useCaseName: string;
  now: Figures; before: Figures; score: number | null; level: HealthLevel; reasons: string[];
  topics: Topic[]; patterns: Pattern[]; causes: Causes; warnings: EarlyWarning[];
}

export async function clientInsights(sql: Sql, days: Period = 30, now = new Date()): Promise<ClientInsights> {
  const cutoff = new Date(now.getTime() - days * 86_400_000);
  const prevStart = new Date(now.getTime() - 2 * days * 86_400_000);
  const [t] = await acrossClients(async () => sql<{ id: string; name: string; status: string; kind: string; use_case: string | null; created_at: Date }[]>`
    select id, name, status, kind, use_case, created_at from tenants where id = ${tenantId()}`);
  const uc = t?.use_case ?? (["bank", "fintech", "payments"].includes(t?.kind ?? "") ? "payments_banking" : "");
  const got = await periodRecords(sql, cutoff, prevStart, now);
  const cur = got.rows.filter((r) => new Date(r.started) >= cutoff);
  const prev = got.rows.filter((r) => new Date(r.started) < cutoff);
  const fNow = figuresFor(cur, got.audit, got.api, true), fBefore = figuresFor(prev, got.audit, got.api, false);
  const topicMap: TopicMap = new Map(), patternMap: PatternMap = new Map();
  collect(topicMap, patternMap, { id: tenantId(), name: t?.name ?? "", uc }, cur, prev, got);
  const { topics, patterns } = finish(topicMap, patternMap);
  const cm = causeMaps();
  collectCauses(cm, "", cur, got);
  cm.connections = await connectionsFor(sql, "", t?.status === "live", got);
  const { summary: _s, ...causes } = finishCauses(cm);
  const strip = <T extends { clients: string[] }>(l: T[]) => l.map((x) => ({ ...x, clients: [] }));
  return {
    days, from: cutoff.toISOString(), to: now.toISOString(), useCaseName: useCaseName(uc),
    causes: { ...causes, handoffs: strip(causes.handoffs), stops: strip(causes.stops), needHelp: strip(causes.needHelp), webhooks: causes.webhooks.map((w) => ({ ...w, client: "" })) },
    now: fNow, before: fBefore, ...healthOf(fNow, fBefore, t?.status === "live"),
    topics, patterns: patterns.map(({ clients: _c, ...p }) => ({ ...p, clients: [] })),
    warnings: await warningsFor(sql, { client: "", live: t?.status === "live", createdAt: t?.created_at ?? null, now, showRefs: true }),
  };
}

// ---------------------------------------------------------------- step 2: causes

type CauseMap = Map<string, Cause & { ids: Set<string>; of?: number }>;
interface CauseMaps { handoffs: CauseMap; stops: CauseMap; needHelp: CauseMap; connections: Connection[]; webhooks: WebhookFailure[]; summary: ConnectionSummary }
const causeMaps = (): CauseMaps => ({
  handoffs: new Map(), stops: new Map(), needHelp: new Map(), connections: [], webhooks: [],
  summary: { clients: 0, working: 0, failing: 0, notConnected: 0, unchecked: 0, sample: 0 },
});

/** A client's connections as one state, the worst first. */
function clientState(conns: Connection[]): keyof Omit<ConnectionSummary, "clients"> {
  const has = (s: Connection["state"]) => conns.some((x) => x.state === s);
  return has("failing") ? "failing" : has("not_connected") ? "notConnected" : has("unchecked") ? "unchecked" : has("sample") ? "sample" : "working";
}

/** A webhook address without its query or credentials, so nothing secret is shown. */
function endpointName(url: string): string {
  try { const u = new URL(url); return `${u.host}${u.pathname === "/" ? "" : u.pathname}`; } catch { return "an endpoint"; }
}

/** Lookups and actions that failed with an error (agent.ts: "{tool} · error"), not a missing tool or Alexis's bad input. */
const isToolFailure = (a: AuditCount) => a.kind === "error" && !!a.tool && a.reason === `${a.tool} · error`;

function add(map: CauseMap, key: string, label: string, client: string, n: number, current: boolean) {
  const c = map.get(key) ?? { key, label, now: 0, before: 0, clients: [], ids: new Set<string>() };
  if (current) c.now += n; else c.before += n;
  c.ids.add(client);
  map.set(key, c);
}

/** One client's causes: its handoff triggers, refusals, "I still need help" answers by topic, and failures. */
function collectCauses(m: CauseMaps, client: string, cur: CaseRow[], got: PeriodRecords) {
  for (const h of got.handoffs) add(m.handoffs, h.trigger, triggerLabel(h.trigger), client, h.n, h.current);
  for (const a of got.audit.filter((x) => x.kind === "refusal")) {
    const reason = normalReason(a.reason?.startsWith(`${a.tool} · `) ? a.reason.slice(String(a.tool).length + 3) : a.reason) || "No reason given";
    add(m.stops, reason.toLowerCase(), reason, client, a.n, a.current);
  }
  const category = new Map(got.rows.map((r) => [r.id, r.category]));
  for (const x of got.needHelp) {
    const cat = category.get(x.conversation_id);
    if (cat) add(m.needHelp, cat, cat, client, 1, x.current);
  }
  for (const r of cur) { const c = m.needHelp.get(r.category); if (c) c.of = (c.of ?? 0) + 1; }
  const hooks = new Map<string, WebhookFailure>();
  for (const w of got.webhooks) {
    const endpoint = endpointName(w.url), key = `${endpoint}|${w.event}`;
    const h = hooks.get(key) ?? { client, endpoint, event: w.event, now: 0, before: 0, lastStatus: null };
    if (w.current) { h.now += w.n; h.lastStatus = w.last_status ?? h.lastStatus; } else { h.before += w.n; h.lastStatus ??= w.last_status; }
    hooks.set(key, h);
  }
  m.webhooks.push(...[...hooks.values()].filter((h) => h.now > 0));
}

/** The client's connections as they stand now (inside withTenant): its connector to its own system, and its helpdesks. */
async function connectionsFor(sql: Sql, client: string, live: boolean, got: PeriodRecords): Promise<Connection[]> {
  const out: Connection[] = [];
  const pack = await clientPack(sql);
  const what = (pack?.connector ?? "Connector").replace(/\s*\(.*\)\s*$/, "");
  const [b] = await sql<{ last_ok_at: Date | null; last_error: string | null; last_error_at: Date | null }[]>`
    select last_ok_at, last_error, last_error_at from bank_connectors where tenant_id = ${tenantId()}`;
  const failed = got.audit.filter(isToolFailure);
  const failures = { now: failed.filter((a) => a.current).reduce((n, a) => n + a.n, 0), before: failed.filter((a) => !a.current).reduce((n, a) => n + a.n, 0) };
  if (b) out.push({ client, what, ...standing(b), failures });
  else if (tenantId() === DEMO_TENANT || (await simulatedRecords(sql))) out.push({ client, what, state: "sample", detail: "Sample records", lastOk: null, failures });
  else if (pack) out.push({ client, what, state: "not_connected", detail: live ? "Live without it: Alexis can't look anything up" : "Not live yet", lastOk: null, failures });
  const crm = await sql<{ kind: string; last_ok_at: Date | null; last_error: string | null; last_error_at: Date | null }[]>`
    select kind, last_ok_at, last_error, last_error_at from crm_connectors where tenant_id = ${tenantId()} and mode = 'live' order by kind`;
  for (const c of crm) {
    const name = c.kind === "hubspot" ? "HubSpot" : c.kind === "zoho" ? "Zoho Desk" : c.kind.charAt(0).toUpperCase() + c.kind.slice(1);
    out.push({ client, what: name, ...standing(c) });
  }
  return out;
}

/** How a connection stands from its last success and last error: failing if the error is the later, unchecked if neither. */
function standing(r: { last_ok_at: Date | null; last_error: string | null; last_error_at: Date | null }): Pick<Connection, "state" | "detail" | "lastOk"> {
  const lastOk = r.last_ok_at ? new Date(r.last_ok_at).toISOString() : null;
  if (r.last_error_at && (!r.last_ok_at || new Date(r.last_error_at) > new Date(r.last_ok_at))) return { state: "failing", detail: r.last_error, lastOk };
  if (!r.last_ok_at) return { state: "unchecked", detail: null, lastOk };
  return { state: "ok", detail: null, lastOk };
}

/** The fewest conversations in a topic before its "still need help" rate is ranked; topics with fewer go after, by count. */
export const RATE_MIN = 5;
/** Topics by the share of their conversations where the customer still needed help, highest first. */
export function byRate(rows: NeedHelp[]): NeedHelp[] {
  const rate = (r: NeedHelp) => (r.of ? r.now / r.of : 0);
  const ranked = rows.filter((r) => r.of >= RATE_MIN).sort((a, b) => rate(b) - rate(a) || b.now - a.now);
  return [...ranked, ...rows.filter((r) => r.of < RATE_MIN).sort((a, b) => b.now - a.now)];
}

function finishCauses(m: CauseMaps): Causes {
  const list = (map: CauseMap) => [...map.values()]
    .map(({ ids, of, ...c }) => ({ ...c, clients: [...ids].sort(), ...(of !== undefined || map === m.needHelp ? { of: of ?? 0 } : {}) }))
    .filter((c) => c.now > 0 || c.before > 0)
    .sort((a, b) => b.now - a.now || b.before - a.before);
  return {
    handoffs: list(m.handoffs), stops: list(m.stops), needHelp: byRate(list(m.needHelp) as NeedHelp[]), connections: m.connections,
    summary: m.summary, webhooks: m.webhooks.sort((a, b) => b.now - a.now),
  };
}
