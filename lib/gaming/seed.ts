import type { Sql } from "../db.ts";
import { withTenant } from "../tenant.ts";
import type { Market } from "../rules.ts";
import { sampleLocale } from "../sampleLocale.ts";

// The simulated operator's sample records (Dec 5, docs/EXPANSION.md Part C step 3): a Kenyan sports betting and prediction
// market operator with invented players. Dates are relative to now so the demo always looks current. Amounts are sample
// values. Seeded for a sample client only (tenants.sample); seeding again replaces its records.
//
// Who is who (identity check: full name, date of birth, and their account number):
// - Brian Otieno, 21 June 1994, PL-1001: verified; withdrawal W-5512 (KSh 8,000) failed (M-Pesa's daily receiving limit),
//   so it can be sent again; a bet waiting for the official result; a settled win; a free-bet bonus half wagered.
// - Wanjiru Kamau, 14 February 1989, PL-1002: withdrawal W-5530 still processing after 30 hours (past the usual time);
//   deposit D-7322 failed but M-Pesa took the money; a weekly deposit limit of KSh 5,000; a void bet (match postponed).
// - Kevin Mwangi, 3 November 1999, PL-1003: verification incomplete (the back of his ID card is still needed); withdrawal
//   W-5545 failed, so it can't be sent until he is verified.
// - Achieng Odhiambo, 30 August 1985, PL-1004: withdrawal W-5550 (KSh 75,000) failed (above the cap: the team decides);
//   withdrawal W-5549 on a review hold; on a 7-day cooling-off break she chose, 5 days left.
// A signed-up company in another market gets the same players and situations in its own country and money (lib/sampleLocale.ts).

export async function seedOperator(sql: Sql, tenant: string, now = new Date(), market?: Market | null) {
  const L = sampleLocale("gaming", market), m = L.m;
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const ahead = (days: number) => new Date(now.getTime() + days * 86_400_000);
  const day = (days: number) => ahead(days).toISOString().slice(0, 10);
  await withTenant(tenant, async () => {
    for (const t of ["gam_bonuses", "gam_bets", "gam_transactions", "gam_players"]) await sql`delete from ${sql(t)} where tenant_id = ${tenant}`;
    const players = [
      { id: "PL-1001", full_name: "Brian Otieno", first_name: "Brian", date_of_birth: "1994-06-21", balance: m("3450"), bonus_balance: m("500"), verification: "approved", verification_needed: null,
        limit_daily: null, limit_weekly: null, limit_monthly: m("30000"), break_kind: null, break_until: null, review_hold: false },
      { id: "PL-1002", full_name: "Wanjiru Kamau", first_name: "Wanjiru", date_of_birth: "1989-02-14", balance: m("1200"), bonus_balance: m("0"), verification: "approved", verification_needed: null,
        limit_daily: null, limit_weekly: m("5000"), limit_monthly: null, break_kind: null, break_until: null, review_hold: false },
      { id: "PL-1003", full_name: "Kevin Mwangi", first_name: "Kevin", date_of_birth: "1999-11-03", balance: m("3000"), bonus_balance: m("0"), verification: "incomplete",
        verification_needed: "A clear photo of the back of the national ID card", limit_daily: m("1000"), limit_weekly: null, limit_monthly: null, break_kind: null, break_until: null, review_hold: false },
      { id: "PL-1004", full_name: "Achieng Odhiambo", first_name: "Achieng", date_of_birth: "1985-08-30", balance: m("82400"), bonus_balance: m("0"), verification: "approved", verification_needed: null,
        limit_daily: null, limit_weekly: null, limit_monthly: m("100000"), break_kind: "cooling_off", break_until: ahead(5), review_hold: false },
    ];
    await sql`insert into gam_players ${sql(L.t(players).map((p) => ({ tenant_id: tenant, country: L.country, currency: L.currency, pending_increase: null, ...p })))}`;
    const tx = (r: Record<string, unknown>) => ({ currency: L.currency, completed_at: null, failure: null, money_taken: false, review_hold: false, retry_reference: null, ...r });
    const transactions = [
      tx({ id: "D-7301", player_id: "PL-1001", kind: "deposit", amount: m("2000"), method: "M-Pesa ending 412", status: "successful", created_at: ago(4), completed_at: ago(4) }),
      tx({ id: "W-5512", player_id: "PL-1001", kind: "withdrawal", amount: m("8000"), method: "M-Pesa ending 412", status: "failed", created_at: ago(1), completed_at: ago(1),
        failure: "M-Pesa didn't accept it: the number had reached its daily receiving limit. The money is back in the account balance" }),
      tx({ id: "W-5530", player_id: "PL-1002", kind: "withdrawal", amount: m("4500"), method: "M-Pesa ending 088", status: "processing", created_at: ago(1.25) }),
      tx({ id: "D-7322", player_id: "PL-1002", kind: "deposit", amount: m("1000"), method: "M-Pesa ending 088", status: "failed", created_at: ago(0.5), completed_at: ago(0.5),
        failure: "M-Pesa confirmed the payment but the account wasn't credited", money_taken: true }),
      tx({ id: "D-7290", player_id: "PL-1002", kind: "deposit", amount: m("2000"), method: "M-Pesa ending 088", status: "successful", created_at: ago(6), completed_at: ago(6) }),
      tx({ id: "W-5545", player_id: "PL-1003", kind: "withdrawal", amount: m("3000"), method: "M-Pesa ending 730", status: "failed", created_at: ago(2), completed_at: ago(2),
        failure: "Withdrawals need the account to be verified first. The money is back in the account balance" }),
      tx({ id: "W-5550", player_id: "PL-1004", kind: "withdrawal", amount: m("75000"), method: "bank account ending 9921", status: "failed", created_at: ago(1), completed_at: ago(1),
        failure: "The bank returned it: the account name didn't match. The money is back in the account balance" }),
      tx({ id: "W-5549", player_id: "PL-1004", kind: "withdrawal", amount: m("40000"), method: "bank account ending 9921", status: "pending", created_at: ago(3), review_hold: true }),
    ];
    await sql`insert into gam_transactions ${sql(L.t(transactions).map((r) => ({ tenant_id: tenant, ...r })))}`;
    const bet = (r: Record<string, unknown>) => ({ currency: L.currency, result_expected: null, settled_at: null, payout: null, ...r });
    const bets = [
      bet({ id: "B-88410", player_id: "PL-1001", placed_at: ago(0.6), market: "Gor Mahia v AFC Leopards, full-time result", selection: "Gor Mahia to win", stake: m("500"), odds: "2.10",
        status: "open", market_status: "awaiting_result", result_expected: ahead(0.2) }),
      bet({ id: "B-88377", player_id: "PL-1001", placed_at: ago(3), market: "Will Nairobi get more than 20 mm of rain on Saturday?", selection: "Yes", stake: m("1000"), odds: "4.20",
        status: "won", market_status: "settled", settled_at: ago(1.5), payout: m("4200") }),
      bet({ id: "B-88390", player_id: "PL-1002", placed_at: ago(2), market: "Tusker v Bandari, full-time result", selection: "Draw", stake: m("300"), odds: "3.25",
        status: "void", market_status: "void", settled_at: ago(1), payout: m("300") }),
      bet({ id: "B-88402", player_id: "PL-1003", placed_at: ago(1), market: "Kenya v Uganda, first goal", selection: "Kenya", stake: m("200"), odds: "1.80", status: "lost", market_status: "settled", settled_at: ago(0.8), payout: m("0") }),
    ];
    await sql`insert into gam_bets ${sql(L.t(bets).map((r) => ({ tenant_id: tenant, ...r })))}`;
    const bonuses = [
      { id: "BN-301", player_id: "PL-1001", name: "Weekend free bet", amount: m("500"), currency: L.currency, wagering_required: m("2000"), wagered: m("1000"), expires: day(4), status: "active" },
      { id: "BN-288", player_id: "PL-1002", name: "Welcome bonus", amount: m("1000"), currency: L.currency, wagering_required: m("5000"), wagered: m("1200"), expires: day(-3), status: "expired" },
    ];
    await sql`insert into gam_bonuses ${sql(bonuses.map((r) => ({ tenant_id: tenant, ...r })))}`;
  });
}
