import type { Sql } from "./db.ts";
import { type Market } from "./rules.ts";
import { acrossClients, tenantId, withTenant } from "./tenant.ts";
import { proposeChange } from "./ruleChanges.ts";
import type { StaffUser } from "./staff.ts";

// A client's home country, currency and price (Tomi, Dec 4: "Segmenting platform by country"; docs/EXPANSION.md, Part A
// step 2). Each client has a home country (`tenants.country`, one of MARKETS); it is billed in that country's currency
// (Nigeria in naira, Kenya in shillings, South Africa in rand, the UK in pounds (Dec 10, Tomi: "fix uk billing"), everyone
// else in US dollars). Orkestra's price list
// (`price_list`, the pricing slides of Dec 3, sample rates) holds Starter, Growth and Scale in each currency; choosing one
// of them for a client in the back office sets that client's Billing rules from it (its Rules screen still shows them, and
// Orkestra can agree other values). Enterprise is agreed with each client and billed in US dollars. AI is priced in US
// dollars (the ai_price_* rules), so its cost is turned into the bill's currency at the price list's sample rate.

export type BillingCurrency = "USD" | "GBP" | "NGN" | "KES" | "ZAR";

/** The currency each home country is billed in; any other market, and no home country, is billed in US dollars. */
const CURRENCY_OF: Partial<Record<Market, BillingCurrency>> = { UK: "GBP", NG: "NGN", KE: "KES", ZA: "ZAR" };
export const billingCurrencyOf = (country: string | null | undefined): BillingCurrency =>
  (country && CURRENCY_OF[country as Market]) || "USD";

/** How an amount in each currency is shown (the bill, the Rules screen's units). */
export const CURRENCY_SYMBOL: Record<BillingCurrency, string> = { USD: "$", GBP: "£", NGN: "₦", KES: "KSh ", ZAR: "R" };

/** The plans the price list holds, in order. Enterprise is agreed with each client, in US dollars. */
export const LISTED_PLANS = ["Starter", "Growth", "Scale"] as const;
export const PLAN_SUGGESTIONS = [...LISTED_PLANS, "Enterprise"];

export interface PriceRow {
  currency: BillingCurrency; plan: string; platform_fee: number; included: number; per_conversation: number; setup_fee: number;
  /** Units of this currency per US dollar (a sample rate, from the pricing slides): turns AI cost into the bill's currency. */
  usd_rate: number;
}

/** The pricing slides (Dec 3) as the price list's first values; kept by the database afterwards (sample rates). */
export const PRICE_LIST_SEED: PriceRow[] = [
  { currency: "USD", plan: "Starter", platform_fee: 150, included: 800, per_conversation: 0.2, setup_fee: 1000, usd_rate: 1 },
  { currency: "USD", plan: "Growth", platform_fee: 250, included: 1500, per_conversation: 0.2, setup_fee: 1000, usd_rate: 1 },
  { currency: "USD", plan: "Scale", platform_fee: 600, included: 4000, per_conversation: 0.15, setup_fee: 1000, usd_rate: 1 },
  // Pounds (Dec 10): the dollar prices at a sample 0.79 to the dollar, rounded.
  { currency: "GBP", plan: "Starter", platform_fee: 120, included: 800, per_conversation: 0.16, setup_fee: 800, usd_rate: 0.79 },
  { currency: "GBP", plan: "Growth", platform_fee: 200, included: 1500, per_conversation: 0.16, setup_fee: 800, usd_rate: 0.79 },
  { currency: "GBP", plan: "Scale", platform_fee: 475, included: 4000, per_conversation: 0.12, setup_fee: 800, usd_rate: 0.79 },
  { currency: "NGN", plan: "Starter", platform_fee: 200000, included: 800, per_conversation: 250, setup_fee: 1500000, usd_rate: 1500 },
  { currency: "NGN", plan: "Growth", platform_fee: 350000, included: 1500, per_conversation: 250, setup_fee: 1500000, usd_rate: 1500 },
  { currency: "NGN", plan: "Scale", platform_fee: 900000, included: 4000, per_conversation: 200, setup_fee: 1500000, usd_rate: 1500 },
  { currency: "KES", plan: "Starter", platform_fee: 19500, included: 800, per_conversation: 25, setup_fee: 130000, usd_rate: 129 },
  { currency: "KES", plan: "Growth", platform_fee: 32500, included: 1500, per_conversation: 25, setup_fee: 130000, usd_rate: 129 },
  { currency: "KES", plan: "Scale", platform_fee: 77500, included: 4000, per_conversation: 20, setup_fee: 130000, usd_rate: 129 },
  { currency: "ZAR", plan: "Starter", platform_fee: 2750, included: 800, per_conversation: 3.6, setup_fee: 18000, usd_rate: 18 },
  { currency: "ZAR", plan: "Growth", platform_fee: 4500, included: 1500, per_conversation: 3.6, setup_fee: 18000, usd_rate: 18 },
  { currency: "ZAR", plan: "Scale", platform_fee: 10800, included: 4000, per_conversation: 2.7, setup_fee: 18000, usd_rate: 18 },
];

const num = (v: unknown) => Number(v);
const toRow = (r: Record<string, unknown>): PriceRow => ({
  currency: r.currency as BillingCurrency, plan: String(r.plan), platform_fee: num(r.platform_fee), included: num(r.included),
  per_conversation: num(r.per_conversation), setup_fee: num(r.setup_fee), usd_rate: num(r.usd_rate),
});

/** The whole price list (for the back office). It belongs to Orkestra, not to any client. */
export async function priceList(sql: Sql): Promise<PriceRow[]> {
  const rows = await acrossClients(async () => sql`select currency, plan, platform_fee, included, per_conversation, setup_fee, usd_rate from price_list`);
  const order = (r: PriceRow) => `${["USD", "GBP", "NGN", "KES", "ZAR"].indexOf(r.currency)}${LISTED_PLANS.indexOf(r.plan as never)}`;
  return rows.map(toRow).sort((a, b) => order(a).localeCompare(order(b)));
}

/** Units of a currency per US dollar (1 for dollars, or when the list has no rate for it). */
export async function usdRate(sql: Sql, currency: BillingCurrency): Promise<number> {
  if (currency === "USD") return 1;
  const [r] = await acrossClients(async () => sql<{ usd_rate: string }[]>`select usd_rate from price_list where currency = ${currency} order by plan limit 1`);
  const n = r ? Number(r.usd_rate) : NaN;
  return Number.isFinite(n) && n > 0 ? n : 1;
}

/** The current client's home country and billing currency. */
export async function clientCurrency(sql: Sql, client = tenantId()): Promise<{ country: string | null; currency: BillingCurrency }> {
  const [t] = await acrossClients(async () => sql<{ country: string | null }[]>`select country from tenants where id = ${client}`);
  const country = t?.country ?? null;
  return { country, currency: billingCurrencyOf(country) };
}

/** A plan name as the price list spells it ("growth" → "Growth"), or null when it isn't one of the listed plans. */
export const listedPlan = (plan: string | null | undefined): string | null =>
  LISTED_PLANS.find((p) => p.toLowerCase() === (plan ?? "").trim().toLowerCase()) ?? null;

/**
 * Set a client's Billing rules from the price list for its currency and plan (back office: on adding a client, or when its
 * home country or plan changes). Nothing changes for a plan that isn't listed (Enterprise, a pilot): those are agreed by
 * hand on its Rules screen. Each change goes through the client's rule history (live at once, source "Orkestra price
 * list"). Returns what was applied, or null.
 */
export async function applyListedPlan(sql: Sql, client: string, plan: string | null, country: string | null, by: string): Promise<PriceRow | null> {
  const name = listedPlan(plan);
  if (!name) return null;
  const currency = billingCurrencyOf(country);
  const [row] = await acrossClients(async () => sql`select currency, plan, platform_fee, included, per_conversation, setup_fee, usd_rate
    from price_list where currency = ${currency} and plan = ${name}`);
  if (!row) return null;
  const p = toRow(row);
  const sym = CURRENCY_SYMBOL[currency];
  const values: [string, number][] = [
    ["billing_platform_fee", p.platform_fee],
    ["billing_included", p.included],
    ["billing_price_conversation", p.per_conversation],
    ["billing_setup_fee", p.setup_fee],
  ];
  await withTenant(client, async () => {
    // Through the change workflow, live at once (Orkestra sets its own price), so each rule's history shows it and can restore.
    const staff = { id: "orkestra", name: by, role: "operations_admin" } as StaffUser;
    for (const [ruleId, value] of values) {
      await proposeChange(sql, { ruleId, market: null, value: String(value), staff, source: `Orkestra price list: ${name}, ${currency}` });
    }
    // The amounts are in the bill's currency: the Rules screen shows its symbol. The listen-mode price per ticket is a
    // sample in dollars; moved to another currency it is turned into it at the list's rate.
    const [listened] = await sql<{ value: string; unit: string | null }[]>`select value, unit from rules where tenant_id = ${client} and id = 'billing_price_listened'`;
    if (listened && listened.unit !== sym) {
      const was = listened.unit === "$" ? Number(listened.value) : NaN;
      if (Number.isFinite(was)) await proposeChange(sql, { ruleId: "billing_price_listened", market: null, value: String(Math.round(was * p.usd_rate * 100) / 100), staff, source: `Orkestra price list: ${currency}` }).catch(() => null);
    }
    await sql`update rules set unit = ${sym} where tenant_id = ${client} and id in ('billing_platform_fee', 'billing_price_conversation', 'billing_setup_fee', 'billing_price_listened')`;
  });
  return p;
}

/**
 * A client on a plan that isn't listed (Enterprise, a pilot) whose home country changed: its agreed amounts stay as they
 * are and are shown in the new currency, to be checked on its Rules screen (the back office says so).
 */
export async function useCurrencyUnits(sql: Sql, client: string, country: string | null) {
  const sym = CURRENCY_SYMBOL[billingCurrencyOf(country)];
  await acrossClients(async () => sql`update rules set unit = ${sym}
    where tenant_id = ${client} and id in ('billing_platform_fee', 'billing_price_conversation', 'billing_setup_fee', 'billing_price_listened')`);
}
