// The Gaming Connector API, v1 (Dec 5, docs/EXPANSION.md Part C step 3): the gaming and prediction markets pack's contract.
//
// Orkestra reads a gaming or prediction-market operator's player records and asks it to act through this one contract, as
// the Bank Connector does for banks (lib/bank/contract.ts). The operator (or its middleware) implements it once; Orkestra
// calls it over HTTPS (lib/gaming/http.ts). The simulated operator implements the same contract in-process
// (lib/gaming/simulated.ts) for sample clients only. The machine-readable version is public/openapi/gaming-connector-v1.yaml.
//
// v1 covers: the identity check, the player (balances, verification, deposit limits, any break), deposits and withdrawals,
// sending a failed withdrawal again, bets and how each market settled, bonuses, lowering a deposit limit, and starting a break
// (cooling off or self-exclusion). Raising or removing a limit, ending a break early, refunding a deposit and deciding a
// disputed settlement are never done through it.
//
// Rules of the contract (as the Bank Connector's):
// - Every record belongs to a player. Orkestra always passes the verified player's id; the operator returns only theirs.
// - Card, account and wallet numbers never appear in full: a payment method is described in words ("M-Pesa ending 412").
// - Amounts are decimal strings in the currency's major unit ("8000.00"); currencies are ISO 4217. Times are ISO 8601.
// - A review hold comes back as a flag only. The operator never sends Orkestra the reason.
// - Actions carry an Idempotency-Key header: the same key twice returns the first result.

export interface PlayerCheck {
  full_name: string;
  date_of_birth: string;
  /** Their account number (player id), as they typed it. */
  account_number: string;
}

export interface DepositLimits { daily: string | null; weekly: string | null; monthly: string | null }

export interface Player {
  id: string;
  full_name: string;
  first_name: string;
  country: string;
  currency: string;
  balance: string;
  bonus_balance: string;
  /** The operator's identity and age checks on the player: incomplete, pending, approved, failed, blocked. */
  verification: "incomplete" | "pending" | "approved" | "failed" | "blocked";
  /** What is still needed for verification, in words, or null. */
  verification_needed: string | null;
  deposit_limits: DepositLimits;
  /** A limit increase the player asked for, waiting out its delay. */
  pending_increase: { period: "daily" | "weekly" | "monthly"; amount: string; effective_at: string } | null;
  /** A break the player chose: cooling off or self-exclusion, until when. Play and deposits are closed until then. */
  break: { kind: "cooling_off" | "self_exclusion"; until: string } | null;
  review_hold: boolean;
}

export interface Transaction {
  id: string;
  kind: "deposit" | "withdrawal";
  amount: string;
  currency: string;
  /** How, in words ("M-Pesa ending 412", "card ending 4417"). */
  method: string;
  status: "pending" | "processing" | "successful" | "failed" | "reversed";
  created_at: string;
  completed_at: string | null;
  /** Why it failed, in plain words; for a failed deposit, whether the money was taken. */
  failure: string | null;
  /** For a deposit: the payment provider took the money but the balance wasn't credited. */
  money_taken: boolean;
  review_hold: boolean;
  retry_reference: string | null;
}

export interface Bet {
  id: string;
  placed_at: string;
  /** The event or prediction market, in words. */
  market: string;
  selection: string;
  stake: string;
  odds: string;
  potential_return: string;
  currency: string;
  status: "open" | "won" | "lost" | "void" | "cashed_out";
  /** How the market stands: still open, waiting for the official result, settled, or void (stakes returned). */
  market_status: "open" | "awaiting_result" | "settled" | "void";
  /** When the result is expected, for a market waiting for one. */
  result_expected: string | null;
  settled_at: string | null;
  payout: string | null;
}

export interface Bonus {
  id: string;
  name: string;
  amount: string;
  currency: string;
  wagering_required: string;
  wagered: string;
  expires: string | null;
  status: "active" | "completed" | "expired" | "forfeited";
}

export interface GamActionRequest {
  reference: string;
  requested_by: string;
  reason?: string | null;
}

export interface GamActionResult {
  accepted: boolean;
  operator_reference: string | null;
  status: string;
}

/** Everything Alexis reads from an operator and asks it to do. */
export interface GamingConnector {
  verifyIdentity(check: PlayerCheck): Promise<{ player_id: string | null }>;
  getPlayer(id: string): Promise<Player | null>;
  listTransactions(playerId: string, q: { id?: string }): Promise<Transaction[]>;
  retryWithdrawal(playerId: string, transactionId: string, req: GamActionRequest, idempotencyKey: string): Promise<GamActionResult>;
  listBets(playerId: string, q: { id?: string }): Promise<Bet[]>;
  listBonuses(playerId: string): Promise<Bonus[]>;
  /** Lower (or set) a deposit limit; it applies at once. An increase or a removal is refused (`increase_not_allowed`). */
  setDepositLimit(playerId: string, limit: { period: "daily" | "weekly" | "monthly"; amount: string }, req: GamActionRequest, idempotencyKey: string): Promise<GamActionResult>;
  /** Start a break: cooling off or self-exclusion, for a number of days. It can't be ended early through this contract. */
  startBreak(playerId: string, brk: { kind: "cooling_off" | "self_exclusion"; days: number }, req: GamActionRequest, idempotencyKey: string): Promise<GamActionResult & { until?: string | null }>;
}
