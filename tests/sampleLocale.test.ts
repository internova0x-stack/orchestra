// Sample records in the company's market (Dec 9, Tomi: "yes match the sample"): a signed-up company gets each pack's sample
// people and situations in its own country, numbering and money (lib/sampleLocale.ts). Checked for every pack in every
// market: no name or place of the base market is left, the money is the market's, the amounts keep their place against the
// pack's cap, a telco number still matches what a customer types, and the base market (the demo clients) is unchanged.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { seed } from "../lib/seed.ts";
import { seedTelco } from "../lib/telco/seed.ts";
import { seedInsurer } from "../lib/insurance/seed.ts";
import { seedShop } from "../lib/commerce/seed.ts";
import { seedOperator } from "../lib/gaming/seed.ts";
import { localNumber, sampleLocale, BASE_MARKET } from "../lib/sampleLocale.ts";
import { MARKETS, type Market } from "../lib/rules.ts";
import { GAMING_RULES } from "../lib/packs/gamingRules.ts";
import { TELCO_RULES } from "../lib/packs/telcoRules.ts";
import { COMMERCE_RULES } from "../lib/packs/commerceRules.ts";

const url = process.env.TEST_DATABASE_URL;
const sql = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await sql?.end(); });

const T = "test-locale";
const PACK_TABLES = ["gam_bonuses", "gam_bets", "gam_transactions", "gam_players", "telco_line_checks", "telco_outages", "telco_bills", "telco_purchases",
  "telco_lines", "telco_plans", "telco_subscribers", "telco_accounts", "ins_claims", "ins_premiums", "ins_documents", "ins_wording", "ins_policies",
  "ins_customers", "ins_holders", "com_payouts", "com_vouchers", "com_returns", "com_orders", "com_trips", "com_food_orders", "com_customers"];
const BASE_WORDS: Record<string, string[]> = {
  gaming: ["Brian", "Otieno", "Wanjiru", "Kamau", "Kevin", "Mwangi", "Achieng", "Odhiambo", "M-Pesa", "Gor Mahia", "Nairobi", "Kenya"],
  telco: ["Wanjiru", "Brian", "Grace", "Njeri", "David", "Mwangi", "Amani", "Nairobi", "Kilimani", "Mombasa", "+254"],
  insurance: ["Chidi", "Okeke", "Funmi", "Adebayo", "Tobi", "Kemi", "Ngozi", "Umeh", "Bayo", "Lekki", "Ikeja", "Lagos", "Apapa", "Reddington"],
  commerce: ["Thandi", "Mokoena", "Pieter", "Merwe", "Lerato", "Dlamini", "Sipho", "Ndlovu", "Johannesburg", "Gqeberha", "Braai", "EFT", "R1,800"],
};
const CURRENCY: Record<Market, string> = { NG: "NGN", KE: "KES", ZA: "ZAR", US: "USD", UK: "GBP", EU: "EUR", CA: "USD", AE: "USD" };
const capOf = (rules: { id: string; value: string }[], prefix: string, currency: string) => Number(rules.find((r) => r.id === `${prefix}${currency.toLowerCase()}`)!.value);

async function clear() {
  for (const t of PACK_TABLES) await sql!`delete from ${sql!(t)} where tenant_id = ${T}`;
}
/** Every text the pack's records hold for the client, as one string. */
async function allText(tables: string[]) {
  const rows = [];
  for (const t of tables) rows.push(...(await sql!`select * from ${sql!(t)} where tenant_id = ${T}`));
  return JSON.stringify(rows);
}

test("sample records follow the company's market", { skip }, async () => {
  await seed(sql!, new Date());
  await sql!`insert into tenants (id, name) values (${T}, 'Test locale') on conflict (id) do nothing`;
  try {
    for (const m of MARKETS.map((x) => x.id)) {
      const cur = CURRENCY[m];
      // Gaming: W-5512 under the cap, W-5550 above it.
      await clear();
      await seedOperator(sql!, T, new Date(), m);
      const text = await allText(["gam_players", "gam_transactions", "gam_bets", "gam_bonuses"]);
      if (m !== BASE_MARKET.gaming) for (const w of BASE_WORDS.gaming) assert.ok(!text.includes(w), `gaming ${m}: "${w}" left`);
      const gcap = capOf(GAMING_RULES, "gam_withdrawal_cap_", cur);
      const tx = Object.fromEntries((await sql!<{ id: string; amount: string; currency: string }[]>`select id, amount, currency from gam_transactions where tenant_id = ${T}`).map((r) => [r.id, r]));
      assert.equal(tx["W-5512"].currency, cur);
      assert.ok(Number(tx["W-5512"].amount) < gcap && Number(tx["W-5550"].amount) > gcap, `gaming ${m}: amounts against the cap`);
      const [pl] = await sql!<{ country: string; currency: string }[]>`select country, currency from gam_players where tenant_id = ${T} and id = 'PL-1001'`;
      assert.deepEqual(pl, { country: m, currency: cur });

      // Telco: TP-50101 under the cap, TP-50202 above it; bills add up; a number typed the local way matches the stored one.
      await clear();
      await seedTelco(sql!, T, new Date(), m);
      const ttext = await allText(["telco_accounts", "telco_subscribers", "telco_lines", "telco_purchases", "telco_outages", "telco_bills"]);
      if (m !== BASE_MARKET.telco) for (const w of BASE_WORDS.telco) assert.ok(!ttext.includes(w), `telco ${m}: "${w}" left`);
      const tcap = capOf(TELCO_RULES, "telco_refund_cap_", cur);
      const tp = Object.fromEntries((await sql!<{ id: string; amount: string; currency: string }[]>`select id, amount, currency from telco_purchases where tenant_id = ${T}`).map((r) => [r.id, r]));
      assert.equal(tp["TP-50101"].currency, cur);
      assert.ok(Number(tp["TP-50101"].amount) <= tcap && Number(tp["TP-50202"].amount) > tcap, `telco ${m}: amounts against the cap`);
      for (const b of await sql!<{ amount: string; items: { amount: string }[] }[]>`select amount, items from telco_bills where tenant_id = ${T}`) {
        assert.equal(Number(b.amount).toFixed(2), b.items.reduce((t, i) => t + Number(i.amount), 0).toFixed(2), `telco ${m}: a bill adds up`);
      }
      const numbers = (await sql!<{ number: string }[]>`select number from telco_subscribers where tenant_id = ${T}`).map((r) => r.number);
      assert.equal(new Set(numbers.map((n) => n.replace(/\D/g, "").slice(-9))).size, numbers.length, `telco ${m}: numbers stay distinct`);
      for (const n of numbers) assert.equal(localNumber(n).replace(/\D/g, "").slice(-9), n.replace(/\D/g, "").slice(-9), `telco ${m}: ${localNumber(n)} matches ${n}`);

      // Insurance: the premium paid matches the policy's.
      await clear();
      await seedInsurer(sql!, T, new Date(), m);
      const itext = await allText(["ins_holders", "ins_customers", "ins_policies", "ins_premiums", "ins_claims"]);
      if (m !== BASE_MARKET.insurance) for (const w of BASE_WORDS.insurance) assert.ok(!itext.includes(w), `insurance ${m}: "${w}" left`);
      const [pol] = await sql!<{ premium: string; currency: string }[]>`select premium, currency from ins_policies where tenant_id = ${T} and id = 'POL-M-20481'`;
      const [prm] = await sql!<{ amount: string }[]>`select amount from ins_premiums where tenant_id = ${T} and id = 'PRM-9001'`;
      assert.equal(pol.currency, cur);
      assert.equal(Number(prm.amount), Number(pol.premium));

      // Online shop: ORD-10388 under the cap, ORD-10440 above it; a total is the sum of its items.
      await clear();
      await seedShop(sql!, T, new Date(), m);
      const ctext = await allText(["com_customers", "com_orders", "com_returns", "com_vouchers", "com_payouts"]);
      if (m !== BASE_MARKET.commerce) for (const w of BASE_WORDS.commerce) assert.ok(!ctext.includes(w), `shop ${m}: "${w}" left`);
      const ccap = capOf(COMMERCE_RULES, "com_refund_cap_", cur);
      const orders = await sql!<{ id: string; total: string; currency: string; items: { price: string; quantity: number }[] }[]>`select id, total, currency, items from com_orders where tenant_id = ${T}`;
      const o = Object.fromEntries(orders.map((r) => [r.id, r]));
      assert.equal(o["ORD-10388"].currency, cur);
      assert.ok(Number(o["ORD-10388"].total) < ccap && Number(o["ORD-10440"].total) > ccap, `shop ${m}: amounts against the cap`);
      for (const r of orders) assert.equal(Number(r.total).toFixed(2), r.items.reduce((t, i) => t + Number(i.price) * i.quantity, 0).toFixed(2), `shop ${m}: ${r.id} adds up`);
    }
  } finally {
    await clear();
    await sql!`delete from tenants where id = ${T}`;
  }
});

test("the base market leaves the records as they were", () => {
  for (const pack of ["telco", "insurance", "commerce", "gaming"] as const) {
    const L = sampleLocale(pack);
    assert.equal(L.market, BASE_MARKET[pack]);
    assert.equal(L.m("1499"), "1499");
    assert.equal(L.t("Thandi Mokoena, Brian Otieno, Chidi Okeke"), "Thandi Mokoena, Brian Otieno, Chidi Okeke");
    assert.equal(L.phone("+254712345678"), "+254712345678");
  }
  assert.equal(sampleLocale("commerce").money(1800), "R1,800");
  assert.equal(localNumber("+254712345678"), "0712 345 678");
});
