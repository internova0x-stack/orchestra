// The Telco Connector API, v1 (Dec 4, docs/EXPANSION.md Part C step 3): the telcos and ISPs pack's contract.
//
// Orkestra reads a telco's or an internet provider's records and asks it to act through this one contract, as the Bank
// Connector does for banks (lib/bank/contract.ts). The telco (or its middleware) implements it once; Orkestra calls it over
// HTTPS (lib/telco/http.ts). The simulated telco implements the same contract in-process (lib/telco/simulated.ts) for
// sample clients only. The machine-readable version is public/openapi/telco-connector-v1.yaml.
//
// v1 covers: the identity check, the subscriber, their lines (mobile numbers and broadband connections) and plans, airtime
// and data purchases (re-send, refund), bills, the plans on offer and a plan change, network status by area, a line check
// and a router restart. SIM swaps and number porting are never done through this contract: Alexis hands them to the team.
//
// Rules of the contract (as the Bank Connector's):
// - Every record belongs to an account (a subscriber's own, or a business's). Orkestra always passes the verified
//   subscriber's account id; the telco returns only that account's records.
// - Phone numbers, SIM numbers and broadband account numbers come back as their last 4 digits only.
// - Amounts are decimal strings in the currency's major unit ("500.00"); currencies are ISO 4217. Times are ISO 8601.
// - A review hold comes back as a flag only. The telco never sends Orkestra the reason.
// - Actions carry an Idempotency-Key header: the same key twice returns the first result.

export interface SubscriberCheck {
  full_name: string;
  date_of_birth: string; // YYYY-MM-DD
  /** The mobile number or the broadband account number, as the subscriber typed it. */
  number: string;
}

export interface Subscriber {
  id: string;
  full_name: string;
  first_name: string;
  /** owner: holds the account and may change it. user: uses a line on someone else's account (information only). */
  role: "owner" | "user";
  account_id: string;
  account_name: string;
  /** A business account (several lines, a company name) rather than a person's own. */
  business: boolean;
  country: string;
}

export interface Line {
  id: string;
  kind: "mobile" | "broadband";
  /** The mobile number's or the broadband account number's last 4 digits. */
  number_last4: string;
  plan_id: string | null;
  plan_name: string | null;
  payment: "prepaid" | "postpaid";
  status: "active" | "suspended" | "barred";
  /** Where a broadband line is installed, or a mobile line's home area: matched against network status. */
  area: string | null;
  /** Prepaid: the airtime balance; postpaid: null. */
  balance: string | null;
  currency: string;
  /** Data left on the current bundle, as the telco words it ("2.4 GB until 12 December"). */
  data_left: string | null;
  review_hold: boolean;
}

export type PurchaseStatus = "delivered" | "pending" | "failed";

export interface Purchase {
  id: string;
  line_id: string;
  number_last4: string;
  kind: "airtime" | "data";
  /** The bundle bought, for data ("10 GB, 30 days"). */
  bundle: string | null;
  amount: string;
  currency: string;
  /** How it was paid: "card", "bank transfer", "mobile money" or "airtime balance". */
  paid_with: string;
  status: PurchaseStatus;
  at: string;
  delivered_at: string | null;
  resent_reference: string | null;
  refund_reference: string | null;
  review_hold: boolean;
}

export interface Bill {
  id: string;
  line_id: string | null;
  period: string;
  amount: string;
  currency: string;
  due_date: string; // YYYY-MM-DD
  status: "paid" | "unpaid" | "overdue";
  paid_at: string | null;
  items: { label: string; amount: string }[];
}

export interface Plan {
  id: string;
  name: string;
  kind: "mobile" | "broadband";
  payment: "prepaid" | "postpaid";
  price: string;
  currency: string;
  period: string;
  includes: string;
}

export interface Outage {
  id: string;
  area: string;
  service: "mobile" | "broadband" | "both";
  status: "investigating" | "fixing" | "restored";
  started_at: string;
  updated_at: string;
  /** The telco's own estimate, as it words it: never a promise. */
  estimate: string | null;
}

export interface LineCheck {
  line_id: string;
  online: boolean;
  last_seen: string | null;
  /** Broadband: the line's speed now; mobile: the signal where it was last seen. */
  quality: string | null;
  /** A fault the telco's own check found, in plain words, or null. */
  fault: string | null;
}

export interface TelcoActionRequest {
  reference: string;
  requested_by: string;
  reason?: string | null;
}

export interface TelcoActionResult {
  accepted: boolean;
  telco_reference: string | null;
  status: string;
}

/** Everything Alexis reads from a telco and asks it to do. */
export interface TelcoConnector {
  verifyIdentity(check: SubscriberCheck): Promise<{ subscriber_id: string | null }>;
  getSubscriber(id: string): Promise<Subscriber | null>;
  listLines(accountId: string): Promise<Line[]>;
  searchPurchases(accountId: string, q: { id?: string; kind?: "airtime" | "data"; amount?: number }): Promise<Purchase[]>;
  resendPurchase(accountId: string, purchaseId: string, req: TelcoActionRequest, idempotencyKey: string): Promise<TelcoActionResult>;
  refundPurchase(accountId: string, purchaseId: string, req: TelcoActionRequest, idempotencyKey: string): Promise<TelcoActionResult>;
  listBills(accountId: string, q: { id?: string }): Promise<Bill[]>;
  listPlans(q: { kind?: "mobile" | "broadband"; payment?: "prepaid" | "postpaid" }): Promise<Plan[]>;
  changePlan(accountId: string, lineId: string, planId: string, req: TelcoActionRequest, idempotencyKey: string): Promise<TelcoActionResult & { effective?: string | null }>;
  getNetworkStatus(q: { area?: string }): Promise<Outage[]>;
  checkLine(accountId: string, lineId: string): Promise<LineCheck | null>;
  restartRouter(accountId: string, lineId: string, req: TelcoActionRequest, idempotencyKey: string): Promise<TelcoActionResult>;
}
