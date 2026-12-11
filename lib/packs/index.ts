import type { Sql } from "../db.ts";
import { acrossClients, tenantId } from "../tenant.ts";
import type { DataKind, Pack } from "./types.ts";
import type { Market } from "../rules.ts";
import { BANKING_PACK } from "./banking.ts";
import { TELCO_PACK } from "./telco.ts";
import { INSURANCE_PACK } from "./insurance.ts";
import { COMMERCE_PACK } from "./commerce.ts";
import { GAMING_PACK } from "./gaming.ts";
export type { DataKind, Pack, PackLine } from "./types.ts";

// The engine and the packs (Dec 4, docs/EXPANSION.md Part C step 2). The engine is what every use case shares: the chat and
// its turn loop, identity first, confirmation before actions, caps and approvals, the audit log, no tipping off, the console,
// channels, the API, billing and the back office. A pack is what one use case adds: the connector to the client's systems,
// Alexis's tools and instructions, its rules, case categories and routing, the "What Alexis can see" switches, sample data
// and tests. Alexis gets the engine plus her client's pack, nothing else. A use case without a pack yet (Tomi, Dec 4: "stay
// off"): Alexis doesn't answer; every message waits for the client's own team, and the client can't go live.

/** The engine's own tools: in every use case. */
export const ENGINE_TOOLS = ["search_knowledge_base", "escalate_to_human", "find_case", "watch_case", "set_customer_country"];
/** The engine's staff-mode tools: drafts for the team, and the knowledge base and case lookups. */
export const ENGINE_STAFF_TOOLS = ["search_knowledge_base", "find_case", "summarise_case", "draft_reply", "draft_case_notes"];

/** The engine's rules: every client has these, whatever its use case. */
export const ENGINE_RULE_CATEGORIES = ["Operations", "Billing", "Data protection", "Response targets", "Listen mode"];
export const ENGINE_RULE_IDS = [
  "identity_attempts",
  "route_complaint", "route_fraud_and_scams", "route_general_question", "route_auto_assign", "route_overdue_raise",
  "notify_case_urgent", "notify_case_high", "notify_case_normal", "notify_case_overdue",
  "time_complaint", "time_fraud_and_scams", "time_general_question", "time_handoff_summary",
];
export const isEngineRule = (r: { id: string; category: string }) => ENGINE_RULE_CATEGORIES.includes(r.category) || ENGINE_RULE_IDS.includes(r.id);

/** The engine's case categories: a complaint, fraud, or a general question, in every use case. */
export const GENERAL = "General question";
export const ENGINE_CATEGORY_BY_TRIGGER: Record<string, string> = {
  formal_complaint: "Complaint",
  scam_in_progress: "Fraud and scams",
  account_takeover_suspected: "Fraud and scams",
};
export const ENGINE_CATEGORY_BY_WORDS: [RegExp, string][] = [
  [/\b(complain|complaint|unacceptable|disgusted|ombudsman)\b/i, "Complaint"],
  [/\b(scam|fraud|hacked|stolen|didn'?t (make|authori[sz]e)|not me)\b/i, "Fraud and scams"],
];
export const ENGINE_CATEGORY_EXAMPLES: Record<string, string> = {
  Complaint: "a formal complaint",
  "Fraud and scams": "a scam in progress, a charge they didn't make",
  "General question": "how something works",
};

/** Every pack built so far, by use case. */
export const PACKS: Record<string, Pack> = { [BANKING_PACK.useCase]: BANKING_PACK, [TELCO_PACK.useCase]: TELCO_PACK, [INSURANCE_PACK.useCase]: INSURANCE_PACK, [COMMERCE_PACK.useCase]: COMMERCE_PACK, [GAMING_PACK.useCase]: GAMING_PACK };

export const packFor = (useCase: string | null | undefined): Pack | null => PACKS[useCase ?? ""] ?? null;

/** Every pack's pieces together, for what doesn't depend on the client (a tool's category, a data switch). */
export const ALL_PACKS = (): Pack[] => Object.values(PACKS);

/** A pack's own handoff reasons. */
const ownTriggers = (p: Pack): string[] => [...Object.keys(p.areaByTrigger), ...(p.moreTriggers ?? [])];

/** The handoff reasons Alexis may give for a client (Dec 11, gaming eval run: she handed a late withdrawal off as banking's
 *  "payout past its window", which a gaming client has no team for): every reason except another pack's own. The general
 *  ones (a complaint, fraud, a review hold, asked for a human, out of scope...) belong to no pack and stay for everyone. */
export function handoffTriggers(pack: Pack | null, all: readonly string[]): string[] {
  const mine = new Set(pack ? ownTriggers(pack) : []);
  const others = new Set(ALL_PACKS().filter((p) => p !== pack && p.useCase !== pack?.useCase).flatMap(ownTriggers));
  return all.filter((t) => mine.has(t) || !others.has(t));
}
export const allDataKinds = (): DataKind[] => ALL_PACKS().flatMap((p) => p.dataKinds);

/** The current client's use case (tenants.use_case). */
export async function clientUseCase(sql: Sql, tenant = tenantId()): Promise<string> {
  const [t] = await acrossClients(async () => sql<{ use_case: string }[]>`select use_case from tenants where id = ${tenant}`);
  return t?.use_case ?? "payments_banking";
}

/** The current client's pack, or null while its use case has none. */
export async function clientPack(sql: Sql, tenant = tenantId()): Promise<Pack | null> {
  const [t] = await acrossClients(async () => sql<{ use_case: string; lines: string[] | null }[]>`select use_case, lines from tenants where id = ${tenant}`);
  return withLines(packFor(t?.use_case ?? "payments_banking"), t?.lines ?? null);
}

/**
 * A pack as one client has it: only its business lines' tools, and their instructions after the pack's own (null: every
 * line). A shop isn't offered the rides tools, and its Alexis isn't told how trips work.
 */
export function withLines(pack: Pack | null, lines: readonly string[] | null): Pack | null {
  if (!pack?.lines) return pack;
  const chosen = pack.lines.filter((l) => !lines || lines.includes(l.id));
  const dropped = new Set(pack.lines.filter((l) => !chosen.includes(l)).flatMap((l) => l.tools));
  return {
    ...pack,
    tools: pack.tools.filter((n) => !dropped.has(n)),
    staffTools: pack.staffTools.filter((n) => !dropped.has(n)),
    prompts: [...pack.prompts, ...chosen.flatMap((l) => l.prompts)],
  };
}

/** The business lines a use case offers (the online commerce kit's shop, rides and food), for sign-up and the back office. */
export const linesOf = (useCase: string | null | undefined) => (packFor(useCase)?.lines ?? []).map((l) => ({ id: l.id, name: l.name }));

/**
 * The lines a company chose (Dec 10): at least one of its use case's lines; all of them is stored as null (every line, as the
 * demo clients and older clients have it). A use case without lines takes none.
 */
export function cleanLines(useCase: string, chosen: unknown): { ok: true; lines: string[] | null } | { ok: false; error: string } {
  const offered = linesOf(useCase).map((l) => l.id);
  if (!offered.length) return { ok: true, lines: null };
  if (chosen === undefined || chosen === null) return { ok: true, lines: null };
  const list = Array.isArray(chosen) ? [...new Set(chosen.map(String))] : [];
  if (!list.length) return { ok: false, error: "Choose at least one of your business lines." };
  if (list.some((l) => !offered.includes(l))) return { ok: false, error: "That isn't one of the business lines on offer." };
  return { ok: true, lines: list.length === offered.length ? null : offered.filter((l) => list.includes(l)) };
}

/** The current client's business lines (tenants.lines; null: every line its pack has). */
export async function clientLines(sql: Sql, tenant = tenantId()): Promise<string[] | null> {
  const [t] = await acrossClients(async () => sql<{ lines: string[] | null }[]>`select lines from tenants where id = ${tenant}`);
  return t?.lines ?? null;
}

/** The business line a rule belongs to, if any (a client without that line doesn't get it). */
export const lineOfRule = (id: string): string | null => {
  for (const p of ALL_PACKS()) for (const l of p.lines ?? []) if (l.rules.includes(id)) return l.id;
  return null;
};

/** The lines a pack offers, with the line each of its tools belongs to (none: shared by every line). */
export const lineOfTool = (pack: Pack | null, tool: string): string | null => pack?.lines?.find((l) => l.tools.includes(tool))?.id ?? null;

/**
 * The tools Alexis has for this pack (null: no pack, only the engine's). With the client's markets, a tool that only makes
 * sense in other markets (`pack.toolMarkets`, Part A step 3) is left out: a UK-only bank is never offered Nigeria's USSD tool.
 */
export function toolsFor(pack: Pack | null, mode: "customer" | "staff", markets?: readonly string[] | null): Set<string> {
  const all = mode === "staff" ? [...ENGINE_STAFF_TOOLS, ...(pack?.staffTools ?? [])] : [...ENGINE_TOOLS, ...(pack?.tools ?? [])];
  return new Set(markets ? all.filter((n) => toolMarketsOf(pack, n)?.some((m) => markets.includes(m)) ?? true) : all);
}

/** The markets a tool works in, or null for every market. */
export function toolMarketsOf(pack: Pack | null, name: string): Market[] | null {
  return pack?.toolMarkets?.[name] ?? null;
}

/** The current client's markets (tenants.markets). */
export async function clientMarkets(sql: Sql, tenant = tenantId()): Promise<string[]> {
  const [t] = await acrossClients(async () => sql<{ markets: string[] | null }[]>`select markets from tenants where id = ${tenant}`);
  return t?.markets ?? [];
}

/** Whether a rule belongs to a use case: the engine's always; a pack's only for its use case. */
export function ruleInUseCase(r: { id: string; category: string }, useCase: string): boolean {
  if (isEngineRule(r)) return true;
  const pack = packFor(useCase);
  if (!pack) return false;
  return pack.rules === "all others" ? !ALL_PACKS().some((p) => p !== pack && Array.isArray(p.rules) && p.rules.includes(r.id)) : pack.rules.includes(r.id);
}

/** The use cases a rule belongs to (for adding a new rule to existing clients). */
export function useCasesOfRule(r: { id: string; category: string }, useCases: readonly { id: string }[]): string[] {
  return useCases.map((u) => u.id).filter((u) => ruleInUseCase(r, u));
}
