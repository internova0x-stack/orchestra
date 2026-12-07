import type { Sql } from "./db.ts";
import { SESSION_IDLE_MINUTES } from "./config.ts";
import { tenantId } from "./tenant.ts";
import { ALL_PACKS, ENGINE_CATEGORY_BY_TRIGGER, ENGINE_CATEGORY_BY_WORDS, GENERAL, clientPack, type Pack } from "./packs/index.ts";

// The Cases screen: every customer conversation, not only the ones handed to a person. Category,
// status and urgency are worked out from what is already recorded (the audit log, the handoffs and
// the conversation's own state), so nothing new is stored and nothing can drift out of step.

export type CaseStatus = "Listening" | "In progress" | "Taken over" | "Waiting for the team" | "Waiting on customer" | "Resolved by Alexis" | "Ended, not confirmed" | "Handed off" | "Needs approval" | "Resolved by staff";
export const STATUSES: CaseStatus[] = ["In progress", "Taken over", "Waiting for the team", "Waiting on customer", "Resolved by Alexis", "Ended, not confirmed", "Handed off", "Needs approval", "Resolved by staff"];
/** Still going: not resolved, not ended, and not a helpdesk ticket Orkestra only listens to (the Dashboard counts these too). */
export const OPEN: CaseStatus[] = ["In progress", "Taken over", "Waiting for the team", "Waiting on customer", "Handed off", "Needs approval"];

// The categories come from the engine (complaint, fraud, a general question) and from the packs (lib/packs/): a tool's area,
// a handoff's reason, the customer's own words. Tool and trigger names are unique across packs, so every pack's are read.
const CATEGORY_BY_TOOL: Record<string, string> = Object.assign({}, ...ALL_PACKS().map((p) => p.categoryByTool));
const CATEGORY_BY_TRIGGER: Record<string, string> = ENGINE_CATEGORY_BY_TRIGGER;
const AREA_BY_TRIGGER: Record<string, string> = Object.assign({}, ...ALL_PACKS().map((p) => p.areaByTrigger));
export { GENERAL };

/** Every category a conversation can have, for the Inbox's filter and the dashboard. */
export const ALL_CATEGORIES: string[] = [...new Set([...Object.values(CATEGORY_BY_TOOL), ...Object.values(AREA_BY_TRIGGER), ...Object.values(CATEGORY_BY_TRIGGER), GENERAL])].sort();

/**
 * Before any lookup (the identity check comes first), the customer's own words say what it's about.
 * Checked in order, so "card payment failed" is a failed payment, not a card question.
 */
const CATEGORY_BY_WORDS: [RegExp, string][] = [...ENGINE_CATEGORY_BY_WORDS, ...ALL_PACKS().flatMap((p) => p.categoryByWords)];

/**
 * The case's category: a complaint or fraud handoff first, then the first area Alexis looked into, then
 * the handoff's reason, then what the customer wrote.
 */
export function categoryOf(tools: string[], triggers: string[], words?: string | null, pack?: Pack | null): string {
  for (const t of triggers) if (CATEGORY_BY_TRIGGER[t]) return CATEGORY_BY_TRIGGER[t];
  for (const t of tools) if (CATEGORY_BY_TOOL[t]) return CATEGORY_BY_TOOL[t];
  for (const t of triggers) if (AREA_BY_TRIGGER[t]) return AREA_BY_TRIGGER[t];
  // The customer's own words, read against the client's own use case when it is known (a telco's "card" isn't a bank card).
  const byWords = pack !== undefined ? [...ENGINE_CATEGORY_BY_WORDS, ...(pack?.categoryByWords ?? [])] : CATEGORY_BY_WORDS;
  if (words) for (const [re, c] of byWords) if (re.test(words)) return c;
  return GENERAL;
}

/**
 * Every area a conversation went into (Dec 7, Tomi: a customer can raise a second issue mid-conversation): the main category
 * first (categoryOf, unchanged), then the others in the order they came up: the areas Alexis looked into, the handoffs' reasons
 * and the categories its cases were routed to. "General question" only when nothing else is known.
 */
export function categoriesOf(tools: string[], triggers: string[], words?: string | null, pack?: Pack | null, caseCategories: (string | null)[] = []): string[] {
  const out = [categoryOf(tools, triggers, words, pack)];
  const add = (c: string | null | undefined) => { if (c && c !== GENERAL && !out.includes(c)) out.push(c); };
  for (const t of tools) add(CATEGORY_BY_TOOL[t]);
  for (const t of triggers) add(CATEGORY_BY_TRIGGER[t] ?? AREA_BY_TRIGGER[t]);
  for (const c of caseCategories) add(c);
  return out;
}

/**
 * Which category a new case is routed by: its own reason first (a complaint, fraud, or the area the reason belongs to), then
 * the area Alexis looked into most recently, which is the issue in hand, not the one the conversation started with.
 */
export function routeCategory(toolsNewestFirst: string[], trigger: string): string {
  const own = CATEGORY_BY_TRIGGER[trigger] ?? AREA_BY_TRIGGER[trigger];
  if (own) return own;
  for (const t of toolsNewestFirst) if (CATEGORY_BY_TOOL[t]) return CATEGORY_BY_TOOL[t];
  return GENERAL;
}

export interface Handoff { reference: string; urgency: string; status: string; action: { type?: string } | null; created_at: Date }

/**
 * Where the case stands. A person handling it now wins; then a handoff; then anything waiting on the customer; then the
 * customer's own "that's sorted" (Dec 5, Tomi: only a confirmed one is resolved by Alexis); then idle means it ended
 * without them saying so.
 */
export function statusOf(c: { handoffs: Handoff[]; waiting: boolean; lastActivity: Date; takenOverBy?: string | null; awaitingTeam?: string | null; sorted?: boolean | null }, now: Date): CaseStatus {
  if (c.takenOverBy) return "Taken over";
  if (c.awaitingTeam) return "Waiting for the team";
  const latest = [...c.handoffs].sort((a, b) => +new Date(b.created_at) - +new Date(a.created_at))[0];
  if (latest) {
    if (latest.status !== "open") return "Resolved by staff";
    return latest.action?.type === "recall" ? "Needs approval" : "Handed off";
  }
  if (c.waiting) return "Waiting on customer";
  if (c.sorted === true) return "Resolved by Alexis";
  return now.getTime() - new Date(c.lastActivity).getTime() > SESSION_IDLE_MINUTES * 60_000 ? "Ended, not confirmed" : "In progress";
}

const RANK: Record<string, number> = { urgent: 3, high: 2, normal: 1 };

/** The highest urgency among the case's handoffs; a case never handed off has none. */
export function urgencyOf(handoffs: Handoff[]): string | null {
  let best: string | null = null;
  for (const h of handoffs) if (!best || (RANK[h.urgency] ?? 0) > (RANK[best] ?? 0)) best = h.urgency;
  return best;
}

type Block = { type: string; text?: string; staff?: string };
type Message = { role: string; content: string | Block[] };

/**
 * The chat as people saw it: text only (tool calls and results left out), secrets already masked.
 * `staff` names the member of the team who wrote a reply after taking the conversation over.
 */
export function transcriptOf(messages: Message[] | null): { who: string; text: string; staff?: string }[] {
  const out: { who: string; text: string; staff?: string }[] = [];
  for (const m of messages ?? []) {
    if ((m.role as string) === "system") continue; // session notes for Alexis, never shown as chat
    if (typeof m.content === "string") {
      if (m.content.trim()) out.push({ who: m.role === "assistant" ? "Alexis" : "Customer", text: m.content });
      continue;
    }
    // One entry per speaker in a row: Alexis's text, then a person's reply, are shown apart.
    let cur: { who: string; text: string; staff?: string } | null = null;
    for (const b of m.content) {
      const piece = b.type === "text" && b.text?.trim() ? b.text : b.type === "image" ? "[Screenshot attached]" : "";
      if (!piece) continue;
      const who = m.role === "user" ? "Customer" : b.staff ? b.staff : "Alexis";
      if (cur && cur.who === who) cur.text += `\n${piece}`;
      else {
        cur = { who, text: piece, ...(b.staff ? { staff: b.staff } : {}) };
        out.push(cur);
      }
    }
  }
  return out;
}

export interface CaseRow {
  id: string; customer: string | null; business: string | null; verified: boolean;
  category: string; status: CaseStatus; urgency: string | null; references: string[]; takenOverBy: string | null;
  /** Other issues raised in the same conversation, besides the main category (none for most). */
  also: string[];
  /** The category each of its cases was routed to (null for a case from before Dec 7: count it under the main category). */
  caseCategories: (string | null)[];
  /** "web": the website chat widget (a conversation on the app channel started from a bank's website). */
  channel: "app" | "web" | "whatsapp" | "email" | "helpdesk"; subject: string | null;
  language: string; awaitingTeam: string | null; review: { rating: "good" | "needs_work"; note: string | null; by: string } | null;
  started: string; lastActivity: string; messages: number; firstMessage: string | null;
  /** Set when Alexis started the conversation with a proactive failure message (lib/proactive.ts). */
  startedBy: "alexis" | null;
  /** Listen mode: the helpdesk it came from, and Orkestra's routing. */
  listen: { source: string; externalId: string; team: string | null; urgency: string | null } | null;
}

interface ConvRow {
  id: string; created_at: Date; last_activity: Date; messages: Message[];
  pending_action: { confirmed?: boolean } | null; pending_identity_tool_id: string | null; pending_code: unknown; taken_over_by: string | null; customer_sorted: boolean | null;
  channel: "app" | "whatsapp" | "email" | "helpdesk"; email_subject: string | null;
  language: string; awaiting_team: string | null; review_rating: "good" | "needs_work" | null; review_note: string | null; reviewed_by: string | null;
  verified: boolean; customer: string | null; business: string | null; tools: string[] | null;
  origin: string | null; proactive: { text: string; delivered?: boolean } | null;
  listen: { source: string; external_id: string; subject: string | null; customer: { name: string | null }; analysis?: { category: string; urgency: string; team: string } } | null;
}

/** Every customer conversation, newest activity first. */
export async function listCases(sql: Sql, now = new Date()): Promise<CaseRow[]> {
  const pack = await clientPack(sql);
  const convs = await sql<ConvRow[]>`
    select c.id, c.created_at, c.last_activity, c.messages, c.origin, c.proactive, c.listen, c.pending_action, c.pending_identity_tool_id, c.pending_code, c.taken_over_by, c.customer_sorted, c.channel, c.email_subject, c.language, c.awaiting_team,
      rv.rating as review_rating, rv.note as review_note, rv.reviewed_by,
      c.verified_user_id is not null as verified,
      c.customer_name as customer, c.holder_name as business,
      (select array_agg(a.tool order by a.id) from audit_log a where a.tenant_id = c.tenant_id and a.conversation_id = c.id and a.tool is not null) as tools
    from conversations c
      left join conversation_reviews rv on rv.tenant_id = c.tenant_id and rv.conversation_id = c.id
    where c.tenant_id = ${tenantId()} and c.mode = 'customer' and (jsonb_array_length(c.messages) > 0 or (c.origin = 'alexis' and (c.proactive->>'delivered')::boolean))
    order by c.last_activity desc
    limit 300`;
  const handoffs = await sql<(Handoff & { conversation_id: string; trigger: string; category: string | null })[]>`
    select reference, conversation_id, urgency, status, action, trigger, category, created_at from escalations
    where tenant_id = ${tenantId()} and conversation_id is not null`;
  const byConv = new Map<string, (Handoff & { trigger: string; category: string | null })[]>();
  for (const h of handoffs) byConv.set(h.conversation_id, [...(byConv.get(h.conversation_id) ?? []), h]);

  return convs.map((c) => {
    const hs = byConv.get(c.id) ?? [];
    const transcript = transcriptOf(c.messages);
    const waiting = Boolean((c.pending_action && !c.pending_action.confirmed) || c.pending_identity_tool_id || c.pending_code);
    const [main, ...also] = c.listen?.analysis?.category
      ? [c.listen.analysis.category]
      : categoriesOf(c.tools ?? [], hs.map((h) => h.trigger), [c.email_subject, ...transcript.filter((m) => m.who === "Customer").map((m) => m.text)].filter(Boolean).join("\n"), pack, hs.map((h) => h.category));
    return {
      id: c.id,
      customer: c.customer ?? c.listen?.customer.name ?? null,
      business: c.business,
      verified: c.verified,
      category: main,
      also,
      caseCategories: hs.map((h) => h.category),
      // A proactive message nobody has replied to yet is waiting on the customer, never resolved (or billed).
      // A ticket Orkestra listens to is the team's in their helpdesk: never resolved by Alexis (or billed as such).
      status: c.origin === "listen" ? "Listening" : c.origin === "alexis" && transcript.length === 0 ? "Waiting on customer" : statusOf({ handoffs: hs, waiting, lastActivity: c.last_activity, takenOverBy: c.taken_over_by, awaitingTeam: c.awaiting_team, sorted: c.customer_sorted }, now),
      language: c.language ?? "en",
      awaitingTeam: c.awaiting_team,
      review: c.review_rating ? { rating: c.review_rating, note: c.review_note, by: c.reviewed_by! } : null,
      takenOverBy: c.taken_over_by,
      channel: c.origin === "widget" ? "web" : c.channel ?? "app",
      subject: c.email_subject ?? c.listen?.subject ?? null,
      urgency: c.listen?.analysis?.urgency ?? urgencyOf(hs),
      references: hs.map((h) => h.reference),
      started: new Date(c.created_at).toISOString(),
      lastActivity: new Date(c.last_activity).toISOString(),
      messages: transcript.length,
      firstMessage: transcript.find((m) => m.who === "Customer")?.text.slice(0, 140) ?? (c.proactive ? `Alexis: ${c.proactive.text.slice(0, 130)}` : null),
      startedBy: c.origin === "alexis" ? "alexis" : null,
      listen: c.listen ? { source: c.listen.source, externalId: c.listen.external_id, team: c.listen.analysis?.team ?? null, urgency: c.listen.analysis?.urgency ?? null } : null,
    };
  });
}

/** The numbers at the top of the Cases screen, counted from the same rows as the list. */
export function caseCounts(rows: CaseRow[]) {
  const n = (s: CaseStatus[]) => rows.filter((r) => s.includes(r.status)).length;
  const byAlexis = n(["Resolved by Alexis"]);
  const ended = n(["Ended, not confirmed"]);
  const handedOff = rows.filter((r) => r.references.length > 0).length;
  const finished = byAlexis + ended + handedOff;
  return {
    total: rows.length,
    open: n(OPEN),
    resolvedByAlexis: byAlexis,
    endedUnconfirmed: ended,
    handedOff,
    urgentOpen: rows.filter((r) => r.urgency === "urgent" && OPEN.includes(r.status)).length,
    // Of the conversations that have finished or gone to a person, the share the customer confirmed Alexis sorted.
    withoutPerson: finished > 0 ? Math.round((byAlexis / finished) * 100) : null,
    finished,
  };
}
