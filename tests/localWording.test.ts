// How people pay and are paid, by market (Dec 10, market gap check; Tomi: "fix 1 first"): the gaming and commerce answers
// name each key market's own payment methods, and a market without its own value gets wording that names no country's.
import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed, DEMO_GAMING, DEMO_FOOD } from "../lib/seed.ts";
import { withTenant } from "../lib/tenant.ts";
import { Rules, type Market } from "../lib/rules.ts";
import { RULE_SET, SEED_OVERRIDES, LOCAL_WORDING_RULES } from "../lib/ruleSet.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });
before(async () => { if (raw) await seed(raw, new Date()); });

const KEY_MARKETS: Market[] = ["NG", "KE", "ZA", "US", "UK"];
// Each method belongs to the markets listed; it must not appear in any other market's value or in the default.
const LOCAL: [RegExp, Market[]][] = [[/M-Pesa/i, ["KE"]], [/\bEFT\b|PayShap/i, ["ZA"]], [/USSD/i, ["NG"]], [/\bACH\b/, ["US"]], [/Faster Payments|open banking/i, ["UK"]]];

test("local wording: every key market has its own payment wording, and no country's method is in another market's", () => {
  for (const id of ["gam_deposit_times", "gam_withdrawal_times", "com_payment_methods", "food_partner_payouts"]) {
    assert.ok(LOCAL_WORDING_RULES.includes(id), id);
    const base = RULE_SET.find((r) => r.id === id)!.value;
    for (const [re] of LOCAL) assert.doesNotMatch(base, re, `${id}: the default names no country's method`);
    for (const m of KEY_MARKETS) {
      const own = SEED_OVERRIDES.filter((o) => o.rule === id && o.market === m);
      assert.equal(own.length, 1, `${id} has one value for ${m}`);
      for (const [re, markets] of LOCAL) if (!markets.includes(m)) assert.doesNotMatch(own[0].value, re, `${id} in ${m}`);
    }
  }
});

test("local wording: the demo gaming and food clients answer with the customer's market's methods", { skip }, async () => {
  await withTenant(DEMO_GAMING, async () => {
    assert.match((await Rules.load(sql!, "KE")).get("gam_withdrawal_times")!.value, /M-Pesa/);
    assert.match((await Rules.load(sql!, "NG")).get("gam_deposit_times")!.value, /USSD/);
    assert.doesNotMatch((await Rules.load(sql!, "UK")).get("gam_deposit_times")!.value, /M-Pesa/);
    assert.doesNotMatch((await Rules.load(sql!, "CA")).get("gam_withdrawal_times")!.value, /M-Pesa/);
  });
  await withTenant(DEMO_FOOD, async () => {
    assert.match((await Rules.load(sql!, "KE")).get("food_partner_payouts")!.value, /M-Pesa/);
    assert.doesNotMatch((await Rules.load(sql!, "ZA")).get("food_partner_payouts")!.value, /M-Pesa/);
  });
});

// Minimum age and helplines by market (Dec 10, Tomi: "gaming and helpline next").
test("gaming by market: the UK, US and South Africa name their national helpline, and the US its own minimum age", { skip }, async () => {
  await withTenant(DEMO_GAMING, async () => {
    assert.match((await Rules.load(sql!, "UK")).get("gam_support_line")!.value, /0808 8020 133/);
    assert.match((await Rules.load(sql!, "US")).get("gam_support_line")!.value, /1-800-GAMBLER/);
    assert.match((await Rules.load(sql!, "ZA")).get("gam_support_line")!.value, /0800 006 008/);
    assert.match((await Rules.load(sql!, "US")).get("gam_minimum_age")!.value, /21/);
    assert.match((await Rules.load(sql!, "KE")).get("gam_minimum_age")!.value, /18/);
    assert.doesNotMatch((await Rules.load(sql!, "UK")).get("gam_support_line")!.value, /sample/i);
  });
});
