import type { Pack } from "./types.ts";

// The payments and banking pack (Dec 4, docs/EXPANSION.md Part C step 2): everything Alexis needs that is about banking and
// payments, kept apart from the engine every use case shares (lib/packs/index.ts). Its pieces still live where they always
// did (the tools in lib/tools.ts and lib/tools/*, the Bank Connector in lib/bank/, the simulated bank in lib/seed.ts, the
// rule set in lib/ruleSet.ts); this file says which of them are the pack's. It imports nothing, so anything can read it.

/** Alexis's tools for banking and payments (the engine's own are in lib/packs/index.ts). */
const TOOLS = [
  "verify_identity", "send_one_time_code", "send_reset_link", "unlock_account",
  "get_transfer_status", "generate_proof_of_payment", "find_incoming_payment", "get_account_restrictions", "initiate_recall",
  "get_kyc_status", "get_balance", "get_fees", "draft_claim_pack",
  "get_card", "freeze_card", "unfreeze_card", "change_card_settings", "order_replacement", "list_transactions", "open_dispute",
  "find_payments", "get_reversal_status", "request_reversal", "waive_fee", "get_account_limits",
  "get_payment_by_id", "get_payment_timeline", "get_loan", "payoff_quote", "request_deferral", "get_payout_status", "list_holds",
  "get_bill_payment_status", "refund_bill_payment", "get_ussd_session",
  "check_payment_evidence", "get_checkout_payment", "check_transfer_status", "resend_merchant_notification", "refund_checkout_payment",
];

/** Each tool's area of the business, for the case's category. */
const CATEGORY_BY_TOOL: Record<string, string> = {
  get_transfer_status: "Payouts", initiate_recall: "Payouts", generate_proof_of_payment: "Payouts",
  find_incoming_payment: "Incoming payments",
  get_kyc_status: "Verification (KYC)",
  get_balance: "Balances",
  get_fees: "Fees and limits", waive_fee: "Fees and limits", get_account_limits: "Fees and limits",
  send_one_time_code: "Account access", send_reset_link: "Account access", unlock_account: "Account access",
  get_card: "Cards", freeze_card: "Cards", unfreeze_card: "Cards", change_card_settings: "Cards", order_replacement: "Cards",
  list_transactions: "Transactions and disputes", open_dispute: "Transactions and disputes",
  find_payments: "Failed payments and reversals", get_reversal_status: "Failed payments and reversals", request_reversal: "Failed payments and reversals",
  get_payment_by_id: "Payment tracing", get_payment_timeline: "Payment tracing",
  get_loan: "Loans", payoff_quote: "Loans", request_deferral: "Loans",
  get_payout_status: "Merchant payouts", list_holds: "Merchant payouts",
  get_bill_payment_status: "Airtime and bills", refund_bill_payment: "Airtime and bills",
  get_ussd_session: "USSD and agent banking",
  check_payment_evidence: "Checkout payments", get_checkout_payment: "Checkout payments", check_transfer_status: "Checkout payments",
  resend_merchant_notification: "Checkout payments", refund_checkout_payment: "Checkout payments",
};

/** When Alexis handed off without looking anything up, the handoff's reason names the area. */
const AREA_BY_TRIGGER: Record<string, string> = {
  payout_past_window: "Payouts", recall_over_cap: "Payouts", wrong_recipient: "Payouts",
  unallocated_payment_matched: "Incoming payments", incoming_not_found_proof_supplied: "Incoming payments",
  verification_past_window: "Verification (KYC)", stamped_document_requested: "Payouts",
  fee_or_rate_disputed: "Fees and limits",
  reversal_past_window: "Failed payments and reversals", reversal_not_arrived: "Failed payments and reversals",
  dispute_over_cap: "Transactions and disputes", card_problem: "Cards", contact_change_requested: "Account access",
  loan_hardship: "Loans", merchant_payout_problem: "Merchant payouts",
  bill_payment_problem: "Airtime and bills", agent_cash_problem: "USSD and agent banking",
  payer_not_matched: "Checkout payments", merchant_not_delivering: "Checkout payments", transfer_unmatched: "Checkout payments",
  checkout_refund_over_cap: "Checkout payments", checkout_payment_problem: "Checkout payments",
};

/** Before any lookup, the customer's own words say what it's about (checked in order, after the engine's). */
const CATEGORY_BY_WORDS: [RegExp, string][] = [
  [/\b(airtime|data bundle|electricity|token|dstv|gotv|bill payment|meter)\b/i, "Airtime and bills"],
  [/\b(ussd|\*\d{3}|agent|pos agent)\b/i, "USSD and agent banking"],
  [/\b(loan|repayment|instal?ment|defer)\b/i, "Loans"],
  [/\b(settlement|merchant payout|my payouts? from (card )?sales)\b/i, "Merchant payouts"],
  [/\b(proof of payment|payment confirmation|receipt)\b/i, "Payouts"],
  [/\b(failed|declined|debited|deducted|taken from my account|reversal|refund)\b/i, "Failed payments and reversals"],
  [/\b(dispute|charged twice|double charge|don'?t recogni[sz]e|unknown charge)\b/i, "Transactions and disputes"],
  [/\b(card|pin|atm)\b/i, "Cards"],
  [/\b(password|log ?in|locked|reset|can'?t sign in|access)\b/i, "Account access"],
  [/\b(verification|verify my (account|business)|kyc|documents?|open an account)\b/i, "Verification (KYC)"],
  [/\b(fee|charge|rate|fx|exchange|limit)\b/i, "Fees and limits"],
  [/\b(balance|how much (money|do i have))\b/i, "Balances"],
  [/\b(hasn'?t arrived|not received|paid us|incoming|customer (says|paid))\b/i, "Incoming payments"],
  [/\b(payout|transfer|sent|payment to|wire|swift|recall|wrong (account|supplier|recipient))\b/i, "Payouts"],
];

/** A plain example of what falls into each category, for the Routing page. */
const CATEGORY_EXAMPLES: Record<string, string> = {
  "Account access": "locked out, a password reset",
  "Airtime and bills": "airtime or a bill paid but not delivered",
  Balances: "a balance that looks wrong",
  Cards: "a lost, frozen or replacement card",
  "Checkout payments": "paid a merchant, nothing arrived",
  "Failed payments and reversals": "a failed payment still debited, a reversal",
  "Fees and limits": "a fee disputed, a limit to change",
  "Incoming payments": "a payment to them that hasn't arrived",
  Loans: "a payoff quote, a deferral",
  "Merchant payouts": "a delayed settlement, a held payout",
  "Payment tracing": "tracing a payment across banks",
  Payouts: "a late or failed payout, a recall",
  "Transactions and disputes": "a failed card payment, a double charge",
  "USSD and agent banking": "a USSD debit, an agent deposit",
  "Verification (KYC)": "documents rejected, a review taking long",
};

/** "What Alexis can see" (Nov 27): each switch and the tools that read that kind of data. */
const DATA_KINDS = [
  { rule: "see_balances", label: "Account balances", tools: ["get_balance"] },
  { rule: "see_payouts", label: "Payouts and their recipients", tools: ["get_transfer_status", "generate_proof_of_payment", "initiate_recall", "draft_claim_pack"] },
  { rule: "see_incoming", label: "Incoming payments", tools: ["find_incoming_payment"] },
  { rule: "see_cards", label: "Cards and card transactions", tools: ["get_card", "freeze_card", "unfreeze_card", "change_card_settings", "order_replacement", "list_transactions", "open_dispute", "find_payments", "get_payment_by_id", "get_payment_timeline", "get_reversal_status", "request_reversal"] },
  { rule: "see_fees", label: "Fees and charges", tools: ["get_fees", "waive_fee"] },
  { rule: "see_verification", label: "Verification (KYC) status and reasons", tools: ["get_kyc_status"] },
  { rule: "see_restrictions", label: "Account restrictions and limits", tools: ["get_account_restrictions", "get_account_limits"] },
  { rule: "see_loans", label: "Loans", tools: ["get_loan", "payoff_quote", "request_deferral"] },
  { rule: "see_merchant_payouts", label: "Merchant settlements and holds", tools: ["get_payout_status", "list_holds"] },
  { rule: "see_bills", label: "Bill and airtime payments, USSD sessions", tools: ["get_bill_payment_status", "refund_bill_payment", "get_ussd_session"] },
  { rule: "see_checkout", label: "Checkout payments (people who paid a merchant)", tools: ["check_payment_evidence", "get_checkout_payment", "check_transfer_status", "resend_merchant_notification", "refund_checkout_payment"] },
];

export const BANKING_PACK: Pack = {
  useCase: "payments_banking",
  name: "Payments and banking",
  tools: TOOLS,
  // Lookups Alexis may use for a member of the team (staff mode, use case 19): never actions on the account.
  staffTools: ["get_transfer_status", "find_incoming_payment", "get_kyc_status", "get_account_restrictions", "get_balance", "get_fees",
    "get_card", "list_transactions", "find_payments", "get_reversal_status", "get_account_limits", "get_payment_by_id", "get_payment_timeline",
    "get_loan", "payoff_quote", "get_payout_status", "list_holds", "get_bill_payment_status", "get_ussd_session"],
  // Alexis's instructions, in order: the Behaviour Guide's core instructions word for word, then the extended scope.
  prompts: ["core-instructions.md", "extended-scope.md"],
  identityTool: "verify_identity",
  // Every rule in lib/ruleSet.ts that isn't the engine's is this pack's.
  rules: "all others",
  categoryByTool: CATEGORY_BY_TOOL,
  areaByTrigger: AREA_BY_TRIGGER,
  moreTriggers: ["claim_draft", "checkout_refund_over_cap", "checkout_payment_problem"],
  categoryByWords: CATEGORY_BY_WORDS,
  categoryExamples: CATEGORY_EXAMPLES,
  dataKinds: DATA_KINDS,
  connector: "Bank Connector (public/openapi/bank-connector-v1.yaml, lib/bank/)",
  // Nigeria's own services (Part A step 3): bill payments and airtime through the bank, USSD codes and agent banking.
  toolMarkets: { get_bill_payment_status: ["NG"], refund_bill_payment: ["NG"], get_ussd_session: ["NG"] },
};
