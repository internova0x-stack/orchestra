import type { Pack } from "./types.ts";
import { GAMING_RULES } from "./gamingRules.ts";

// The gaming and prediction markets pack (Dec 5, docs/EXPANSION.md Part C step 3; Tomi chose it fourth): sports betting,
// casino and prediction-market operators. Its pieces: the Gaming Connector (lib/gaming/,
// public/openapi/gaming-connector-v1.yaml), the tools in lib/tools/gaming.ts, the rules in ./gamingRules.ts, Alexis's
// instructions in prompts/gaming.md, and the simulated operator for sample clients (lib/gaming/simulated.ts, lib/gaming/seed.ts).

const CATEGORY_BY_TOOL: Record<string, string> = {
  get_player_transactions: "Deposits and withdrawals", retry_withdrawal: "Deposits and withdrawals",
  get_bets: "Bets and settlement",
  get_bonuses: "Bonuses",
  get_player_account: "Account and verification",
  set_deposit_limit: "Responsible play", start_break: "Responsible play",
};

const AREA_BY_TRIGGER: Record<string, string> = {
  withdrawal_problem: "Deposits and withdrawals", deposit_problem: "Deposits and withdrawals",
  settlement_query: "Bets and settlement", bonus_query: "Bonuses", player_verification: "Account and verification",
  limit_increase_requested: "Responsible play", responsible_play: "Responsible play",
};

const CATEGORY_BY_WORDS: [RegExp, string][] = [
  [/\b(self[- ]?exclu\w*|cool(ing)?[- ]off|take a break|addict\w*|can'?t stop|problem gambl\w*|gambling problem|deposit limit|limit my|close my account)\b/i, "Responsible play"],
  [/\b(withdraw\w*|deposit\w*|cash ?out|m-?pesa|not credited|top[- ]?up)\b/i, "Deposits and withdrawals"],
  [/\b(bonus\w*|free bet|wager\w*|promo\w*)\b/i, "Bonuses"],
  [/\b(bet|bets|settle\w*|market|odds|void|result|won|lost|payout|prediction)\b/i, "Bets and settlement"],
  [/\b(verif\w*|kyc|id card|passport|documents?|age)\b/i, "Account and verification"],
];

const CATEGORY_EXAMPLES: Record<string, string> = {
  "Deposits and withdrawals": "a withdrawal that hasn't arrived, a deposit not credited",
  "Bets and settlement": "how a bet or market settled, a void market",
  Bonuses: "wagering left on a bonus, an expired bonus",
  "Account and verification": "verifying an account, documents still needed",
  "Responsible play": "a deposit limit, a cooling-off break, self-exclusion",
};

const DATA_KINDS = [
  { rule: "see_player_transactions", label: "Deposits and withdrawals", tools: ["get_player_transactions", "retry_withdrawal"] },
  { rule: "see_bets", label: "Bets and settlement", tools: ["get_bets"] },
  { rule: "see_bonuses", label: "Bonuses", tools: ["get_bonuses"] },
];

export const GAMING_PACK: Pack = {
  useCase: "gaming",
  name: "Gaming and prediction markets",
  tools: ["verify_player", "get_player_account", "get_player_transactions", "retry_withdrawal", "get_bets", "get_bonuses", "set_deposit_limit", "start_break"],
  staffTools: ["get_player_account", "get_player_transactions", "get_bets", "get_bonuses"],
  prompts: ["gaming.md"],
  identityTool: "verify_player",
  identityLabel: "Your account number (in the app under Account)",
  roles: { full: "the account holder", limited: "information only (no changes)" },
  otherRoute: "sign in to their account in the app or on the website and contact support from there",
  rules: GAMING_RULES.map((r) => r.id),
  categoryByTool: CATEGORY_BY_TOOL,
  areaByTrigger: AREA_BY_TRIGGER,
  categoryByWords: CATEGORY_BY_WORDS,
  categoryExamples: CATEGORY_EXAMPLES,
  dataKinds: DATA_KINDS,
  connector: "Gaming Connector (public/openapi/gaming-connector-v1.yaml, lib/gaming/)",
};
