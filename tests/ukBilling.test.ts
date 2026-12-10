// The UK is billed in pounds (Dec 10, Tomi: "fix uk billing"): a UK client's price comes from the pound price list, AI cost
// turns into pounds at its rate, and a UK client priced in dollars before is moved to pounds once, through its rule history.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed, billUkInPounds } from "../lib/seed.ts";
import { billingCurrencyOf, CURRENCY_SYMBOL, PRICE_LIST_SEED } from "../lib/pricing.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

test("UK billing: the UK is billed in pounds, with Starter, Growth and Scale in the price list", () => {
  assert.equal(billingCurrencyOf("UK"), "GBP");
  assert.equal(CURRENCY_SYMBOL.GBP, "£");
  assert.equal(billingCurrencyOf("US"), "USD");
  assert.deepEqual(PRICE_LIST_SEED.filter((r) => r.currency === "GBP").map((r) => r.plan), ["Starter", "Growth", "Scale"]);
});

test("UK billing: a UK client on Growth bills in pounds; one priced in dollars before is moved to pounds once", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const { billing } = await import("../lib/billing.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  await seed(raw!, new Date());
  const owner = { id: "o-own", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "thames-pay";
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "Thames Pay", kind: "fintech", markets: ["UK"], country: "UK", plan: "growth" })).ok);
    const rule = async (id: string) => ({ ...(await raw!`select value, unit from rules where tenant_id = ${T} and id = ${id}`)[0] });
    assert.deepEqual(await rule("billing_platform_fee"), { value: "200", unit: "£" });
    assert.equal((await withTenant(T, () => billing(sql!))).currencyCode, "GBP");

    // An older UK client still in dollars: moved to pounds at the list's rate (0.79), once, with history and an audit row.
    await raw!`update rules set value = '1000', unit = '$' where tenant_id = ${T} and id = 'billing_setup_fee'`;
    await raw!`delete from app_meta where key = 'uk_pounds_dec10'`;
    await raw!.begin((tx) => billUkInPounds(tx));
    assert.deepEqual(await rule("billing_setup_fee"), { value: "790", unit: "£" });
    assert.equal((await raw!`select count(*)::int as n from rule_changes where tenant_id = ${T} and rule_id = 'billing_setup_fee' and changed_by = 'Billed in pounds'`)[0].n, 1);
    await raw!.begin((tx) => billUkInPounds(tx));
    assert.deepEqual(await rule("billing_setup_fee"), { value: "790", unit: "£" }, "only once");
  } finally {
    for (const t of ["audit_log", "rule_changes", "rule_overrides", "rules", "client_onboarding"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`.catch(() => null);
    await raw!`delete from tenants where id = ${T}`;
  }
});
