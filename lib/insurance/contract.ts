// The Insurance Connector API, v1 (Dec 5, docs/EXPANSION.md Part C step 3): the insurance pack's contract.
//
// Orkestra reads an insurer's records and asks it to act through this one contract, as the Bank Connector does for banks
// (lib/bank/contract.ts) and the Telco Connector for telcos (lib/telco/contract.ts). The insurer (or its middleware)
// implements it once; Orkestra calls it over HTTPS (lib/insurance/http.ts). The simulated insurer implements the same
// contract in-process (lib/insurance/simulated.ts) for sample clients only. The machine-readable version is
// public/openapi/insurance-connector-v1.yaml.
//
// v1 covers: the identity check, the customer, their policies and documents, the policy wording (what it says, never a
// decision on cover), premium payments and collecting a failed one again, renewals and automatic renewal, starting a claim
// (the first notice of loss, which the claims team then takes) and claim status. Nothing in it decides cover or a claim.
//
// Rules of the contract (as the Bank Connector's):
// - Every record belongs to a policyholder (a person, or a business with a group policy). Orkestra always passes the
//   verified customer's policyholder id; the insurer returns only that policyholder's records.
// - Card and account numbers never appear; a payment method is described in words ("card ending 4417" at most).
// - Amounts are decimal strings in the currency's major unit ("500.00"); currencies are ISO 4217. Times are ISO 8601.
// - A review hold comes back as a flag only. The insurer never sends Orkestra the reason.
// - Actions carry an Idempotency-Key header: the same key twice returns the first result.

export interface CustomerCheck {
  full_name: string;
  date_of_birth: string; // YYYY-MM-DD
  /** A policy number the customer holds or is covered under, as they typed it. */
  policy_number: string;
}

export interface InsCustomer {
  id: string;
  full_name: string;
  first_name: string;
  /** holder: holds the policies and may change them. insured: covered under someone else's policy (information only). */
  role: "holder" | "insured";
  holder_id: string;
  holder_name: string;
  /** A business policyholder (a group or fleet policy) rather than a person. */
  business: boolean;
  country: string;
}

export type PolicyKind = "motor" | "health" | "home" | "life" | "travel";

export interface Policy {
  id: string;
  /** The product's name, as the insurer sells it ("Motor comprehensive"). */
  product: string;
  kind: PolicyKind;
  status: "active" | "lapsed" | "cancelled";
  start_date: string; // YYYY-MM-DD
  /** When it ends or renews. */
  end_date: string;
  premium: string;
  currency: string;
  frequency: "monthly" | "annual";
  /** What or who is insured, in words ("Toyota Axio, 2016"; "Amina and two children"). */
  insured: string;
  sum_insured: string | null;
  excess: string | null;
  auto_renew: boolean;
  /** The premium offered for the next period, once the insurer has set it. */
  renewal_premium: string | null;
  /** People covered under it besides the holder (group and family policies). */
  members: string[];
  review_hold: boolean;
}

export interface WordingSection {
  section: string;
  title: string;
  /** The wording, exactly as the policy document has it. */
  body: string;
}

export interface PolicyDocument {
  id: string;
  policy_id: string;
  title: string;
  kind: "schedule" | "certificate" | "wording" | "receipt" | "renewal";
  issued_at: string;
}

export interface Premium {
  id: string;
  policy_id: string;
  amount: string;
  currency: string;
  due_date: string;
  status: "paid" | "failed" | "due";
  /** How it is collected, in words ("card ending 4417", "M-Pesa", "direct debit"). */
  paid_with: string;
  /** Why a collection failed, in plain words ("card declined"), or null. */
  failure: string | null;
  paid_at: string | null;
  retry_reference: string | null;
}

export type ClaimStatus = "received" | "assessing" | "awaiting_documents" | "approved" | "declined" | "paid";

export interface Claim {
  id: string;
  policy_id: string;
  incident_date: string;
  reported_at: string;
  what_happened: string;
  status: ClaimStatus;
  documents_needed: string[];
  /** The claims team's own next step, as it words it. */
  next_step: string | null;
  settled_amount: string | null;
  currency: string | null;
  review_hold: boolean;
}

export interface NewClaim {
  incident_date: string; // YYYY-MM-DD
  what_happened: string;
  where?: string | null;
}

export interface InsActionRequest {
  reference: string;
  requested_by: string;
  reason?: string | null;
}

export interface InsActionResult {
  accepted: boolean;
  insurer_reference: string | null;
  status: string;
}

/** Everything Alexis reads from an insurer and asks it to do. */
export interface InsuranceConnector {
  verifyIdentity(check: CustomerCheck): Promise<{ customer_id: string | null }>;
  getCustomer(id: string): Promise<InsCustomer | null>;
  listPolicies(holderId: string): Promise<Policy[]>;
  getWording(holderId: string, policyId: string): Promise<WordingSection[] | null>;
  listDocuments(holderId: string, policyId: string): Promise<PolicyDocument[]>;
  sendDocument(holderId: string, policyId: string, documentId: string, req: InsActionRequest, idempotencyKey: string): Promise<InsActionResult & { sent_to?: string | null }>;
  listPremiums(holderId: string, q: { policy_id?: string }): Promise<Premium[]>;
  retryPremium(holderId: string, premiumId: string, req: InsActionRequest, idempotencyKey: string): Promise<InsActionResult>;
  setAutoRenew(holderId: string, policyId: string, on: boolean, req: InsActionRequest, idempotencyKey: string): Promise<InsActionResult>;
  startClaim(holderId: string, policyId: string, claim: NewClaim, req: InsActionRequest, idempotencyKey: string): Promise<InsActionResult & { claim_id?: string | null }>;
  listClaims(holderId: string, q: { id?: string }): Promise<Claim[]>;
}
