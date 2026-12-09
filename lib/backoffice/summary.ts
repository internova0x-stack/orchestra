import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";
import { z } from "zod";
import type { Sql } from "../db.ts";
import { MODEL } from "../config.ts";
import { recordUsage, type Usage } from "../usage.ts";
import { acrossClients, tenantId } from "../tenant.ts";
import type { Causes, ClientHealth, Figures, Pattern, Topic } from "./insights.ts";
import type { EarlyWarning } from "./warnings.ts";

// Insights step 4, the written summary (docs/INSIGHTS.md; Tomi, Dec 8: "go ahead"). Alexis's model writes a short "what to
// look at this week" from the figures of steps 1 to 3 only. The figures are first turned into numbered lines (facts) here,
// in code: counts, rates, grouped reasons and warnings, never a conversation, a customer's words, name or records. The model
// sees only those lines and must cite the ones each point rests on; a point citing none is dropped, so every point on the
// screen points to its figure. It is written only when someone asks, kept, and its usage recorded like every model call
// (the client's own on its AI usage; the back office's on Orkestra's own, never a client's bill).

export type FactSection = "health" | "warnings" | "topics" | "causes" | "patterns";
export interface Fact { id: string; section: FactSection; label: string; text: string }
export const URGENCIES = ["now", "week", "watch"] as const;
export type Urgency = (typeof URGENCIES)[number];
/** One point: a short title, one sentence, how soon it needs someone (now, this week, keep an eye on), and its figures. */
export interface SummaryPoint { title: string; text: string; urgency: Urgency; figures: string[] }
export interface Summary { writtenAt: string; writtenBy: string | null; points: SummaryPoint[]; facts: Fact[] }

/** What the summary is written from: the last 7 days' figures, for the Orkestra team (every client) or one client. */
export interface SummaryInput {
  audience: "team" | "client";
  totals: { now: Figures; before: Figures };
  /** The client's own score (its screen). */
  own?: { score: number | null; level: string; reasons: string[] };
  /** Every client's health (the back office). */
  health?: ClientHealth[];
  topics: Topic[]; patterns: Pattern[]; causes: Causes; warnings: EarlyWarning[];
}

/** No minimum wait in tests; on the screens a new summary at most every few minutes, so a double click costs nothing. */
export const REWRITE_AFTER_MS = 5 * 60_000;

const rate = (n: number | null) => (n === null ? "none finished" : `${n}%`);
const words = (t: string) => (t.startsWith("/") ? t : (t.charAt(0).toUpperCase() + t.slice(1)).replace(/_/g, " "));
/** Anything that could still identify a person is taken out of a grouped reason before the model sees it. */
export function scrub(s: string): string {
  return s
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, "{email}")
    .replace(/\+?\d[\d\s-]{6,}\d/g, "{number}")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
}

/** The figures as numbered lines, most telling first within each section, capped so the model reads a page, not a report. */
export function summaryFacts(v: SummaryInput): Fact[] {
  const out: Omit<Fact, "id">[] = [];
  const team = v.audience === "team";
  const n = v.totals.now, b = v.totals.before;
  out.push({
    section: "health", label: "This week's figures",
    text: `Conversations ${n.conversations} (${b.conversations} the week before); resolved by Alexis ${rate(n.resolutionRate)} (${rate(b.resolutionRate)}); handed to a person ${rate(n.handoffRate)} (${rate(b.handoffRate)}); ended without the customer confirming ${rate(n.unconfirmedRate)} (${rate(b.unconfirmedRate)}); errors ${n.errors} (${b.errors}); stopped by a rule or check ${n.refusals} (${b.refusals}); failed API calls ${n.apiFailed} of ${n.apiCalls}.`,
  });
  if (v.own) {
    out.push({
      section: "health", label: "Health score",
      text: `Health score ${v.own.score ?? "none"} (${v.own.level})${v.own.reasons.length ? `; points lost for: ${v.own.reasons.map(scrub).join("; ")}` : "; nothing pulling it down"}.`,
    });
  }
  if (v.health) {
    const look = v.health.filter((h) => h.level === "At risk" || h.level === "Watch").slice(0, 8);
    for (const h of look) {
      out.push({
        section: "health", label: `${h.name}'s health`,
        text: `${h.name} (${h.useCaseName}${h.status !== "live" ? `, ${h.status}` : ""}): health ${h.score ?? "none"}, ${h.level}; ${h.reasons.map(scrub).join("; ") || "no reason given"}; ${h.now.conversations} conversations (${h.before.conversations} before), resolved by Alexis ${rate(h.now.resolutionRate)}.`,
      });
    }
    const count = (l: string) => v.health!.filter((h) => h.level === l).length;
    out.push({ section: "health", label: "Clients by health", text: `Clients: ${count("At risk")} at risk, ${count("Watch")} to watch, ${count("Healthy")} healthy, ${count("No activity")} with no activity.` });
  }
  for (const w of v.warnings.slice(0, 12)) {
    out.push({ section: "warnings", label: w.client ? `${w.client}: ${w.title}` : w.title, text: `Early warning, ${w.sure.toLowerCase()}: ${w.client ? `${w.client}, ` : ""}${w.title}. ${scrub(w.figures)}` });
  }
  for (const t of [...v.topics].sort((a, z) => z.now - a.now || z.before - a.before).slice(0, 8)) {
    out.push({
      section: "topics", label: `Topic: ${t.category}`,
      text: `Topic "${t.category}"${team ? ` (${t.useCaseName})` : ""}: ${t.now} conversations (${t.before} the week before)${t.rising ? ", marked rising" : ""}${team ? `, across ${t.clients} client${t.clients === 1 ? "" : "s"}` : ""}.`,
    });
  }
  const c = v.causes;
  const who = (l: string[]) => (team && l.length ? `; clients: ${l.slice(0, 5).join(", ")}${l.length > 5 ? ` and ${l.length - 5} more` : ""}` : "");
  for (const h of c.handoffs.slice(0, 5)) out.push({ section: "causes", label: `Handoffs: ${h.label}`, text: `Handed to a person because "${scrub(h.label)}": ${h.now} (${h.before} before)${who(h.clients)}.` });
  for (const s of c.stops.slice(0, 5)) out.push({ section: "causes", label: `Stopped: ${s.label}`, text: `Alexis stopped by "${scrub(s.label)}": ${s.now} (${s.before} before)${who(s.clients)}.` });
  for (const h of c.needHelp.slice(0, 5)) out.push({ section: "causes", label: `Still need help: ${h.label}`, text: `Customers said "I still need help" about ${scrub(h.label)}: ${h.now} of ${h.of} conversations on that topic (${h.before} before).` });
  if (c.summary) {
    const s = c.summary;
    out.push({ section: "causes", label: "Connections", text: `Connections across ${s.clients} clients: ${s.working} working, ${s.failing} failing, ${s.notConnected} not connected, ${s.unchecked} not checked yet, ${s.sample} on sample records.` });
  }
  for (const x of c.connections.filter((x) => x.state !== "ok" && x.state !== "sample").slice(0, 6)) {
    const state = { failing: "failing", not_connected: "not connected", unchecked: "not checked yet", ok: "working", sample: "on sample records" }[x.state];
    out.push({
      section: "causes", label: `${x.client ? `${x.client}: ` : ""}${x.what}`,
      text: `${x.client ? `${x.client}'s ` : ""}${x.what}: ${state}${x.detail ? ` (${scrub(x.detail)})` : ""}${x.failures ? `; ${x.failures.now} lookups or actions failed this week (${x.failures.before} before)` : ""}.`,
    });
  }
  for (const w of c.webhooks.slice(0, 5)) {
    out.push({ section: "causes", label: `${w.client ? `${w.client}: ` : ""}Webhook ${w.event}`, text: `Webhook deliveries that failed${w.client ? ` for ${w.client}` : ""}: ${w.event} to ${w.endpoint}, ${w.now} (${w.before} before)${w.lastStatus ? `, last answered ${w.lastStatus}` : ", no answer"}.` });
  }
  const KIND = { error: "Error", refusal: "Refused", api: "Failed API call" } as const;
  for (const p of v.patterns.slice(0, 8)) {
    out.push({
      section: "patterns", label: `${team && p.clients.length === 1 ? `${p.clients[0]}: ` : ""}${KIND[p.kind]}: ${words(p.what)}`,
      text: `${KIND[p.kind]} in ${words(p.what)}: "${scrub(p.reason) || "no reason given"}", ${p.now} (${p.before} before)${team ? `, ${p.clients.length} client${p.clients.length === 1 ? "" : "s"}` : ""}.`,
    });
  }
  return out.map((f, i) => ({ ...f, id: `F${i + 1}` }));
}

const Written = z.object({
  points: z.array(z.object({
    title: z.string().describe("A short headline, at most 8 words, saying what is happening, like: Payout questions are rising"),
    text: z.string().describe("One short plain sentence, at most 22 words: the key figure and what to do or check"),
    urgency: z.enum(URGENCIES).describe("now: needs someone today (a deadline about to be missed, something broken); week: worth acting on this week; watch: keep an eye on"),
    figures: z.array(z.string()).describe("The ids of the figures this point rests on, like F3"),
  })).describe("Three to five points, the most important first"),
});

function system(audience: SummaryInput["audience"]) {
  const reader = audience === "team"
    ? "Orkestra's own team, who run an AI customer support agent (Alexis) for many client businesses"
    : "the support leaders of one business whose customers are served by an AI support agent, Alexis, and their own team";
  return `You write a short "what to look at this week" for ${reader}, from the numbered figures below and nothing else.
- Three to five points, the most important first: what is new, getting worse or about to miss a deadline before what is steady.
- Each point has a short headline (at most 8 words, a plain statement, no figures needed) and one short sentence, at most 22 words, with the key figure and what to do or check. One subject per point: never join two unrelated things.
- Mark how soon each needs someone: now (today: a deadline about to be missed, something broken), week, or watch. At most two points are now; most are week.
- Cite the ids of the figures each point rests on. Use only what the figures say: never guess a cause they don't give (say what to check instead), and never invent a number.
- Where figures are few (a handful of conversations), say so rather than drawing a conclusion.
- If nothing stands out, one point saying so, citing the overall figures.
- Plain English, no headings, no bullet characters, no bold, no emoji. Speak to the reader as "you".`;
}

type Parse = (body: Parameters<Anthropic["messages"]["parse"]>[0]) => Promise<{ parsed_output: z.infer<typeof Written> | null; usage?: Usage | null; model?: string }>;
const defaultParse: Parse = (body) => new Anthropic({ maxRetries: 4 }).messages.parse(body) as never;

/** Points the model wrote, checked: each keeps only the figures that exist, and one citing none is dropped. */
export function checkPoints(raw: { title?: string; text: string; urgency?: string; figures: string[] }[], facts: Fact[]): SummaryPoint[] {
  const ids = new Set(facts.map((f) => f.id));
  const tidy = (s: string, n: number) => s.replace(/[*#_`]+/g, "").replace(/^[-•\s]+/, "").replace(/\s+/g, " ").trim().slice(0, n);
  const rank = (u: Urgency) => URGENCIES.indexOf(u);
  return raw
    .map((p) => ({
      title: tidy(p.title ?? "", 90).replace(/[.:]$/, ""),
      text: tidy(p.text, 400),
      urgency: (URGENCIES as readonly string[]).includes(p.urgency ?? "") ? (p.urgency as Urgency) : "week",
      figures: [...new Set(p.figures.map((f) => f.trim().toUpperCase()).filter((f) => ids.has(f)))],
    }))
    .filter((p) => p.text && p.figures.length)
    .map((p) => ({ ...p, title: p.title || p.text.split(/(?<=\.)\s/)[0].replace(/\.$/, "").slice(0, 90) }))
    .slice(0, 6)
    // Most urgent first, keeping the model's order within each.
    .sort((a, b) => rank(a.urgency) - rank(b.urgency));
}

/** Writes the summary: the facts go to the model, its points come back checked. Usage is recorded by `record`. */
export async function writeSummary(
  v: SummaryInput,
  record: (model: string, usage: Usage | null | undefined) => Promise<void>,
  parse: Parse = defaultParse,
): Promise<{ points: SummaryPoint[]; facts: Fact[] } | { error: "unreadable" }> {
  const facts = summaryFacts(v);
  const res = await parse({
    model: MODEL,
    max_tokens: 4000,
    system: system(v.audience),
    messages: [{ role: "user", content: `The last 7 days against the 7 days before:\n${facts.map((f) => `${f.id}. ${f.text}`).join("\n")}` }],
    output_config: { format: zodOutputFormat(Written) },
  });
  await record(res.model ?? MODEL, res.usage);
  const points = checkPoints(res.parsed_output?.points ?? [], facts);
  if (!points.length) return { error: "unreadable" };
  const used = new Set(points.flatMap((p) => p.figures));
  return { points, facts: facts.filter((f) => used.has(f.id)) };
}

// ---------------------------------------------------------------- kept summaries

const shape = (r: { written_at: Date; written_by: string | null; points: SummaryPoint[]; facts: Fact[] } | undefined): Summary | null =>
  r ? { writtenAt: new Date(r.written_at).toISOString(), writtenBy: r.written_by, points: r.points, facts: r.facts } : null;

/** The client's latest summary (its own screen). */
export async function latestClientSummary(sql: Sql): Promise<Summary | null> {
  const [r] = await sql<{ written_at: Date; written_by: string | null; points: SummaryPoint[]; facts: Fact[] }[]>`
    select written_at, written_by, points, facts from insight_summaries where tenant_id = ${tenantId()} order by written_at desc limit 1`;
  return shape(r);
}

export async function saveClientSummary(sql: Sql, s: { points: SummaryPoint[]; facts: Fact[] }, by: string): Promise<Summary> {
  const [r] = await sql<{ written_at: Date; written_by: string | null; points: SummaryPoint[]; facts: Fact[] }[]>`
    insert into insight_summaries (tenant_id, written_by, points, facts) values (${tenantId()}, ${by}, ${sql.json(s.points as never)}, ${sql.json(s.facts as never)})
    returning written_at, written_by, points, facts`;
  return shape(r)!;
}

/** The back office's latest summary for a scope: 'all' or a use case. */
export async function latestTeamSummary(sql: Sql, scope: string): Promise<Summary | null> {
  // The back office's own tables are closed to the clients' database role: read across clients.
  const [r] = await acrossClients(async () => sql<{ written_at: Date; written_by: string | null; points: SummaryPoint[]; facts: Fact[] }[]>`
    select written_at, written_by, points, facts from ops_insight_summaries where scope = ${scope} order by written_at desc limit 1`);
  return shape(r);
}

export async function saveTeamSummary(sql: Sql, scope: string, s: { points: SummaryPoint[]; facts: Fact[] }, by: string): Promise<Summary> {
  const [r] = await acrossClients(async () => sql<{ written_at: Date; written_by: string | null; points: SummaryPoint[]; facts: Fact[] }[]>`
    insert into ops_insight_summaries (scope, written_by, points, facts) values (${scope}, ${by}, ${sql.json(s.points as never)}, ${sql.json(s.facts as never)})
    returning written_at, written_by, points, facts`);
  return shape(r)!;
}

/** A client's model call goes on its own AI usage, like every other. */
export const clientUsage = (sql: Sql) => (model: string, usage: Usage | null | undefined) => recordUsage(sql, { purpose: "insights_summary", model, usage });

/** The back office's model call is Orkestra's own: recorded, but on no client's bill. */
export const teamUsage = (sql: Sql) => async (model: string, usage: Usage | null | undefined) => {
  if (!usage) return;
  try {
    await acrossClients(async () => sql`insert into ops_ai_usage (purpose, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens)
      values ('insights_summary', ${model}, ${usage.input_tokens ?? 0}, ${usage.output_tokens ?? 0}, ${usage.cache_read_input_tokens ?? 0}, ${usage.cache_creation_input_tokens ?? 0})`);
  } catch (err) {
    console.error("usage not recorded", err);
  }
};

/** Is the latest one recent enough to hand back instead of writing again? */
export const fresh = (s: Summary | null, now = Date.now()) => !!s && now - new Date(s.writtenAt).getTime() < REWRITE_AFTER_MS;
