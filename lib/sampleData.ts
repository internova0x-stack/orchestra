import type { Sql } from "./db.ts";
import { acrossClients, tenantId, withTenant } from "./tenant.ts";
import { forgetSampleCache } from "./sample.ts";
import { forgetBankCache } from "./bank/clientBank.ts";
import { seedTelco } from "./telco/seed.ts";
import { seedInsurer } from "./insurance/seed.ts";
import { seedCommerceLines } from "./commerce/seed.ts";
import { seedOperator } from "./gaming/seed.ts";
import { marketOf } from "./rules.ts";

// Sample data for a signed-up company (Tomi, Dec 5: "in their own console"). When a company signs up, its console starts
// with sample records for its use case, so its team can play a customer in the customer app and watch Alexis, the
// activity panel, Messages and Cases work before connecting anything. Its records are the simulated ones while
// tenants.sample_data is on (lib/sample.ts simulatedRecords): a telco, insurer, shop or gaming company gets its own copy of
// that pack's sample records; a bank or payment company uses the simulated bank, the one shared with the Demo bank.
// While it is on, the company's real channels stay closed (API keys, website chat, support email, helpdesk webhooks),
// so no real customer is ever answered from invented records, and it can't go live. It goes when the company presses
// Remove sample data, or by itself when the company connects its own system (lib/bank/clientBank.ts connectBank).
// The records are in the company's home country (tenants.country): its names, places, phone numbers and money
// (lib/sampleLocale.ts, Dec 9).

/** Each pack's simulated records (and the actions taken on them), per client. The simulated bank is shared, so not here. */
const PACK_TABLES: Record<string, string[]> = {
  telco: ["telco_actions", "telco_line_checks", "telco_outages", "telco_bills", "telco_purchases", "telco_lines", "telco_plans", "telco_subscribers", "telco_accounts"],
  insurance: ["ins_actions", "ins_claims", "ins_premiums", "ins_documents", "ins_wording", "ins_policies", "ins_customers", "ins_holders"],
  commerce: ["com_actions", "com_payouts", "com_vouchers", "com_returns", "com_orders", "com_trips", "com_food_orders", "com_customers"],
  gaming: ["gam_actions", "gam_bonuses", "gam_bets", "gam_transactions", "gam_players"],
};

/** What the sample conversations left behind: conversations, cases and Orkestra's own records of actions. The audit log stays. */
const CONVERSATION_TABLES = ["case_emails", "conversation_reviews", "outbox", "case_watches", "claim_drafts", "deferral_requests", "waivers", "reversals",
  "disputes", "card_replacements", "recalls", "proofs", "crm_records", "escalations", "conversations"];

/** Load a new client's sample records for its use case and switch sample data on. */
export async function loadSampleData(sql: Sql, tenant: string, useCase: string, now = new Date()): Promise<void> {
  const [t] = await acrossClients(async () => sql<{ country: string | null; lines: string[] | null }[]>`select country, lines from tenants where id = ${tenant}`);
  const market = marketOf(t?.country);
  await withTenant(tenant, async () => {
    if (useCase === "telco") await seedTelco(sql, tenant, now, market);
    else if (useCase === "insurance") await seedInsurer(sql, tenant, now, market);
    // An online commerce company: the records of each business line it chose (shop, rides, food; none chosen: all three).
    else if (useCase === "commerce") await seedCommerceLines(sql, tenant, t?.lines ?? null, now, market);
    else if (useCase === "gaming") await seedOperator(sql, tenant, now, market);
    // payments_banking: the simulated bank (shared); other use cases have no pack yet, so nothing to show.
  });
  await acrossClients(async () => sql`update tenants set sample_data = true where id = ${tenant} and not sample`);
  forgetSampleCache();
}

/** Whether the current client is exploring with sample data. */
export async function hasSampleData(sql: Sql): Promise<boolean> {
  const [t] = await acrossClients(async () => sql<{ sample_data: boolean }[]>`select sample_data from tenants where id = ${tenantId()}`);
  return Boolean(t?.sample_data);
}

/**
 * Remove the current client's sample data: its sample records, and the conversations and cases made with them (all of
 * the client's, since its real channels were closed meanwhile). The audit log stays, as it always does. Then its
 * records come from its own connector.
 */
export async function removeSampleData(sql: Sql, by: string, why = "removed on the console"): Promise<{ ok: true; removed: boolean }> {
  const tenant = tenantId();
  const [t] = await acrossClients(async () => sql<{ sample_data: boolean; use_case: string | null }[]>`select sample_data, use_case from tenants where id = ${tenant}`);
  if (!t?.sample_data) return { ok: true, removed: false };
  const withClient = new Set((await acrossClients(async () => sql<{ table_name: string }[]>`select table_name from information_schema.columns
    where table_schema = 'public' and column_name = 'tenant_id'`)).map((r) => r.table_name));
  await sql.begin(async (tx) => {
    for (const table of [...(PACK_TABLES[t.use_case ?? ""] ?? []), ...CONVERSATION_TABLES]) {
      if (withClient.has(table)) await tx`delete from ${tx(table)} where tenant_id = ${tenant}`;
    }
    await tx`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${tenant}, 'action', 'sample_data',
      ${`Sample data removed (${why}): sample records, conversations and cases deleted; the audit log is kept`}, ${by})`;
  });
  await acrossClients(async () => sql`update tenants set sample_data = false where id = ${tenant}`);
  forgetSampleCache();
  forgetBankCache();
  return { ok: true, removed: true };
}
