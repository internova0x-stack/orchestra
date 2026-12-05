import type { Sql } from "./db.ts";
import { listCases, type CaseRow } from "./cases.ts";
import { buildDashboard } from "./dashboard.ts";
import { Rules } from "./rules.ts";
import { tenantId } from "./tenant.ts";
import { CURRENCY_SYMBOL, clientCurrency, usdRate, type BillingCurrency } from "./pricing.ts";

// Platform fee plus usage (Tomi, Nov 23): what an institution pays Orkestra each month, worked out from the
// month's conversations and the plan on the Rules screen ("Billing", sample values). A monthly platform fee covers
// the console, Rules, routing, drafts and the APIs, with a number of conversations included; resolved by Alexis, ended
// without the customer confirming, or handed to the team, each counts once against them (Tomi, Dec 3: one count, as the pricing slide says), and past
// them each conversation is charged at one price. AI usage is measured on every model call (lib/usage.ts) and priced from the Rules
// screen, for Orkestra's own view of its cost, or shown as the bank's when it pays its AI provider directly.

export interface Billing {
  month: string;
  months: string[];
  /** How amounts are shown ("$", "₦", "KSh ", "R"). */
  currency: string;
  /** The bill's currency (the client's home country, lib/pricing.ts), and units of it per US dollar for AI cost. */
  currencyCode: BillingCurrency;
  usdRate: number;
  plan: { platformFee: number; included: number; perConversation: number; perListened: number; setupFee: number; bankPaysAi: boolean };
  usage: { conversations: number; resolvedByAlexis: number; endedUnconfirmed: number; handedOff: number; listened: number; other: number; billable: number };
  invoice: { platformFee: number; conversationCharge: number; listenCharge: number; total: number };
  value: { staffCostSaved: number; hoursSaved: number; returnMultiple: number | null };
  /** cost and perConversation in the bill's currency; costUsd as the AI provider charges it. */
  ai: { calls: number; inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number; cost: number; costUsd: number; perConversation: number | null };
  orchestra: { revenue: number; aiCost: number; margin: number; marginPct: number | null };
}

const r2 = (n: number) => Math.round(n * 100) / 100;
export const monthOf = (iso: string | Date) => new Date(iso).toISOString().slice(0, 7);

/** The month's bill from its conversations (pure, tested). */
export function priceMonth(
  rows: CaseRow[], rules: Rules, ai: Omit<Billing["ai"], "cost" | "costUsd" | "perConversation">, month: string, now = new Date(),
  money: { code: BillingCurrency; rate: number } = { code: "USD", rate: 1 },
): Omit<Billing, "months"> {
  const plan = {
    platformFee: rules.num("billing_platform_fee", 0),
    included: rules.num("billing_included", 0),
    perConversation: rules.num("billing_price_conversation", 0),
    perListened: rules.num("billing_price_listened", 0),
    setupFee: rules.num("billing_setup_fee", 0),
    bankPaysAi: rules.get("billing_bank_pays_ai")?.value.trim().toLowerCase() === "on",
  };
  const resolvedByAlexis = rows.filter((r) => r.status === "Resolved by Alexis").length;
  // Ended without the customer saying it was sorted (Dec 5, Tomi: "New status, still billed"): Alexis still handled it.
  const endedUnconfirmed = rows.filter((r) => r.status === "Ended, not confirmed").length;
  const handedOff = rows.filter((r) => r.references.length > 0).length;
  const listened = rows.filter((r) => r.status === "Listening").length;
  const billable = Math.max(0, resolvedByAlexis + endedUnconfirmed + handedOff - plan.included);
  const conversationCharge = r2(billable * plan.perConversation);
  const listenCharge = r2(listened * plan.perListened);
  const total = r2(plan.platformFee + conversationCharge + listenCharge);
  const d = buildDashboard(rows, rules, now);
  // AI is priced in US dollars (the ai_price_* rules); the bill's currency at the price list's sample rate.
  const costUsd = r2(
    (ai.inputTokens * rules.num("ai_price_input", 0) + ai.outputTokens * rules.num("ai_price_output", 0)
      + ai.cacheReadTokens * rules.num("ai_price_cache_read", 0) + ai.cacheWriteTokens * rules.num("ai_price_cache_write", 0)) / 1_000_000,
  );
  const cost = r2(costUsd * money.rate);
  const aiCostToOrchestra = plan.bankPaysAi ? 0 : cost;
  return {
    month,
    currency: CURRENCY_SYMBOL[money.code],
    currencyCode: money.code,
    usdRate: money.rate,
    plan,
    usage: { conversations: rows.length, resolvedByAlexis, endedUnconfirmed, handedOff, listened, other: rows.length - resolvedByAlexis - endedUnconfirmed - handedOff - listened, billable },
    invoice: { platformFee: plan.platformFee, conversationCharge, listenCharge, total },
    value: { staffCostSaved: d.totals.costSaved, hoursSaved: Math.round((d.totals.minutesSaved / 60) * 10) / 10, returnMultiple: total > 0 ? Math.round((d.totals.costSaved / total) * 10) / 10 : null },
    ai: { ...ai, cost, costUsd, perConversation: rows.length ? r2(cost / rows.length) : null },
    orchestra: { revenue: total, aiCost: aiCostToOrchestra, margin: r2(total - aiCostToOrchestra), marginPct: total > 0 ? Math.round(((total - aiCostToOrchestra) / total) * 100) : null },
  };
}

export async function billing(sql: Sql, month?: string | null, now = new Date()): Promise<Billing> {
  const all = await listCases(sql, now);
  const current = monthOf(now);
  const m = month && /^\d{4}-\d{2}$/.test(month) ? month : current;
  const rows = all.filter((r) => monthOf(r.started) === m);
  const start = new Date(`${m}-01T00:00:00Z`);
  const end = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1));
  const [u] = await sql<{ calls: number; i: string; o: string; cr: string; cw: string }[]>`
    select count(*)::int as calls, coalesce(sum(input_tokens),0)::text as i, coalesce(sum(output_tokens),0)::text as o,
      coalesce(sum(cache_read_tokens),0)::text as cr, coalesce(sum(cache_write_tokens),0)::text as cw
    from ai_usage where tenant_id = ${tenantId()} and created_at >= ${start} and created_at < ${end}`;
  const rules = await Rules.load(sql);
  const { currency: code } = await clientCurrency(sql);
  const rate = await usdRate(sql, code);
  const months = [...new Set([current, ...all.map((r) => monthOf(r.started))])].sort().reverse().slice(0, 12);
  return {
    ...priceMonth(rows, rules, { calls: u.calls, inputTokens: Number(u.i), outputTokens: Number(u.o), cacheReadTokens: Number(u.cr), cacheWriteTokens: Number(u.cw) }, m, now, { code, rate }),
    months,
  };
}
