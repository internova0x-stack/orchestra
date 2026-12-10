import type { RuleSeed } from "../ruleSet.ts";

// The gaming and prediction markets pack's rules (Dec 5, docs/EXPANSION.md Part C step 3): what Alexis says (answers) and
// what her tools enforce (limits). All sample values, to be replaced by each operator's own on its Rules screen (age and
// identity rules differ by country and licence). Part of RULE_SET (lib/ruleSet.ts); only clients whose use case is gaming
// get them.

const a = (id: string, category: string, name: string, value: string): RuleSeed => ({ id, category, name, kind: "answer", origin: "sample", value });
const l = (id: string, category: string, name: string, value: string, unit?: string): RuleSeed => ({ id, category, name, kind: "limit", origin: "sample", value, unit });

export const GAMING_RULES: RuleSeed[] = [
  // Deposits and withdrawals
  a("gam_deposit_times", "Deposits and withdrawals", "How long a deposit takes", "Card, bank and mobile money deposits usually show in the balance within a few minutes"),
  a("gam_withdrawal_times", "Deposits and withdrawals", "How long a withdrawal takes", "Mobile money and e-wallet withdrawals usually arrive within 1 hour; bank withdrawals within 1 to 3 business days. Withdrawals go only to a payment method in the player's own name"),
  a("gam_deposit_taken", "Deposits and withdrawals", "Deposit taken but not credited", "If the payment provider took the money but the balance wasn't credited, the payments team checks it with the provider and credits or refunds it, usually within 1 business day"),
  l("gam_withdrawal_hours", "Deposits and withdrawals", "Hours a withdrawal may stay pending or processing before Alexis hands it to the payments team", "24", "hours"),
  l("action_retry_withdrawal", "Deposits and withdrawals", "Alexis may send a failed withdrawal again (switched on)", "on"),
  // Limits and approvals
  l("gam_withdrawal_cap_kes", "Limits and approvals", "Withdrawal Alexis may send again without the team (KES)", "50000", "KSh"),
  l("gam_withdrawal_cap_ngn", "Limits and approvals", "Withdrawal Alexis may send again without the team (NGN)", "500000", "₦"),
  l("gam_withdrawal_cap_zar", "Limits and approvals", "Withdrawal Alexis may send again without the team (ZAR)", "7000", "R"),
  l("gam_withdrawal_cap_usd", "Limits and approvals", "Withdrawal Alexis may send again without the team (USD)", "400", "$"),
  l("gam_withdrawal_cap_gbp", "Limits and approvals", "Withdrawal Alexis may send again without the team (GBP)", "300", "£"),
  l("gam_withdrawal_cap_eur", "Limits and approvals", "Withdrawal Alexis may send again without the team (EUR)", "350", "€"),
  l("gam_retries_per_month", "Limits and approvals", "Withdrawals sent again per player in 30 days before the team decides", "3", "withdrawals"),
  // Bets and settlement
  a("gam_settlement", "Bets and settlement", "How markets settle", "A market settles on the official result, usually within 1 hour of it. A void market (a postponed or abandoned event) returns the stake. A disputed settlement is checked by the trading team"),
  a("gam_no_tips", "Bets and settlement", "Tips and predictions", "Support never gives tips, predictions or advice on what to bet"),
  // Bonuses
  a("gam_bonus_terms", "Bonuses", "How bonuses work", "A bonus must be wagered the number of times its terms say before it can be withdrawn, before its expiry date. An expired bonus can't be brought back in chat"),
  // Account and verification
  a("gam_minimum_age", "Account and verification", "Minimum age", "Players must be 18 or older; the account is verified with a national ID or passport before the first withdrawal"),
  a("gam_verification", "Account and verification", "Verifying an account", "Upload the documents asked for in the app under Account, Verification; checks usually take up to 1 business day"),
  // Responsible play
  a("gam_limits_info", "Responsible play", "Deposit limits", "A player can set a daily, weekly or monthly deposit limit. Lowering one applies at once; raising or removing one takes effect only after 24 hours and is handled by the team"),
  a("gam_breaks_info", "Responsible play", "Taking a break", "A cooling-off break closes the account to play and deposits for 1 to 42 days; self-exclusion for 6 months or more. Neither can be ended early. Withdrawals stay open"),
  a("gam_support_line", "Responsible play", "Where to get help", "Free, confidential support with gambling is available from a gambling support helpline (sample: replace with the operator's local helpline)"),
  l("gam_cooling_off_max_days", "Responsible play", "Longest cooling-off break Alexis may start", "42", "days"),
  l("gam_self_exclusion_min_days", "Responsible play", "Shortest self-exclusion Alexis may start", "180", "days"),
  l("action_set_deposit_limit", "Responsible play", "Alexis may lower a deposit limit (switched on)", "on"),
  l("action_start_break", "Responsible play", "Alexis may start a cooling-off break or self-exclusion (switched on)", "on"),
  // What Alexis can see
  l("see_player_transactions", "What Alexis can see", "Deposits and withdrawals", "on"),
  l("see_bets", "What Alexis can see", "Bets and settlement", "on"),
  l("see_bonuses", "What Alexis can see", "Bonuses", "on"),
  // Routing (the Routing page) and time saved (the Dashboard)
  a("route_deposits_and_withdrawals", "Routing", "Team for: Deposits and withdrawals", "Payments team"),
  a("route_bets_and_settlement", "Routing", "Team for: Bets and settlement", "Trading team"),
  a("route_bonuses", "Routing", "Team for: Bonuses", "Customer support"),
  a("route_account_and_verification", "Routing", "Team for: Account and verification", "Verification team"),
  a("route_responsible_play", "Routing", "Team for: Responsible play", "Safer gambling team"),
  l("time_deposits_and_withdrawals", "Time saved", "Staff handling time: deposits and withdrawals", "7", "minutes"),
  l("time_bets_and_settlement", "Time saved", "Staff handling time: bets and settlement", "6", "minutes"),
  l("time_bonuses", "Time saved", "Staff handling time: bonuses", "4", "minutes"),
  l("time_account_and_verification", "Time saved", "Staff handling time: account and verification", "6", "minutes"),
  l("time_responsible_play", "Time saved", "Staff handling time: responsible play", "8", "minutes"),
];
