import type { Sql } from "../db.ts";
import { tenantId } from "../tenant.ts";
import type { Claim, CustomerCheck, InsActionResult, InsCustomer, InsuranceConnector, Policy, PolicyDocument, Premium, WordingSection } from "./contract.ts";

// The simulated insurer behind the Insurance Connector API: the seeded ins_* tables in this app's own database, one set
// per sample client (tenants.sample). Like a real insurer it never sends card or account numbers.

const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const str = (v: unknown) => (v == null ? null : String(v));
const up = (s: string) => s.trim().toUpperCase();
const done = (status: string, ref: string | null = null): InsActionResult => ({ accepted: true, insurer_reference: ref, status });
const refused = (status: string): InsActionResult => ({ accepted: false, insurer_reference: null, status });

/** What the claims team asks for first, by kind of policy (the simulated insurer's own list). */
const FIRST_DOCUMENTS: Record<string, string[]> = {
  motor: ["Photos of the damage", "The other driver's details, if any", "A police abstract if anyone was hurt or the car was stolen"],
  home: ["Photos of the damage", "Receipts or proof of value for what was lost", "A police abstract for a theft"],
  health: ["The hospital or clinic's invoice", "The doctor's report"],
  travel: ["Tickets or booking confirmations", "Receipts for the costs claimed"],
  life: ["The death certificate", "The claimant's ID"],
};

type PolicyRow = Omit<Policy, "start_date" | "end_date" | "premium" | "sum_insured" | "excess" | "renewal_premium"> & {
  start_date: string; end_date: string; premium: string; sum_insured: string | null; excess: string | null; renewal_premium: string | null;
};

export function simulatedInsurer(sql: Sql): InsuranceConnector {
  const t = () => tenantId();
  const policy = (r: PolicyRow): Policy => ({ ...r, premium: String(r.premium), sum_insured: str(r.sum_insured), excess: str(r.excess), renewal_premium: str(r.renewal_premium), members: r.members ?? [] });
  const ownPolicy = async (holderId: string, policyId: string) => (await sql<{ id: string; kind: string; status: string; auto_renew: boolean; product: string }[]>`
    select id, kind, status, auto_renew, product from ins_policies where tenant_id = ${t()} and holder_id = ${holderId} and upper(id) = ${up(policyId)}`)[0] ?? null;

  return {
    /** Full name, date of birth, and a policy number held by (or covering) this customer's policyholder. */
    async verifyIdentity(c: CustomerCheck) {
      const name = letters(c.full_name ?? "");
      const dob = (c.date_of_birth ?? "").slice(0, 10);
      const number = compact(c.policy_number ?? "");
      if (!name || !dob || number.length < 4) return { customer_id: null };
      const rows = await sql<{ id: string; full_name: string; dob: string; holder_id: string }[]>`select id, full_name, to_char(date_of_birth, 'YYYY-MM-DD') as dob, holder_id
        from ins_customers where tenant_id = ${t()}`;
      const policies = await sql<{ id: string; holder_id: string }[]>`select id, holder_id from ins_policies where tenant_id = ${t()}`;
      const c2 = rows.find((r) => letters(r.full_name) === name && r.dob === dob && policies.some((p) => p.holder_id === r.holder_id && compact(p.id) === number));
      return { customer_id: c2?.id ?? null };
    },

    async getCustomer(id: string): Promise<InsCustomer | null> {
      const [r] = await sql<InsCustomer[]>`select c.id, c.full_name, c.first_name, c.role, c.holder_id, h.name as holder_name, h.business, h.country
        from ins_customers c join ins_holders h on h.tenant_id = c.tenant_id and h.id = c.holder_id
        where c.tenant_id = ${t()} and c.id = ${id}`;
      return r ?? null;
    },

    async listPolicies(holderId) {
      const rows = await sql<PolicyRow[]>`select id, product, kind, status, to_char(start_date, 'YYYY-MM-DD') as start_date, to_char(end_date, 'YYYY-MM-DD') as end_date,
        premium::text as premium, currency, frequency, insured, sum_insured::text as sum_insured, excess::text as excess, auto_renew,
        renewal_premium::text as renewal_premium, members, review_hold
        from ins_policies where tenant_id = ${t()} and holder_id = ${holderId} order by id`;
      return rows.map(policy);
    },

    async getWording(holderId, policyId): Promise<WordingSection[] | null> {
      const p = await ownPolicy(holderId, policyId);
      if (!p) return null;
      return [...(await sql<WordingSection[]>`select section, title, body from ins_wording where tenant_id = ${t()} and product = ${p.product} order by sort, section`)];
    },

    async listDocuments(holderId, policyId): Promise<PolicyDocument[]> {
      const p = await ownPolicy(holderId, policyId);
      if (!p) return [];
      const rows = await sql<(Omit<PolicyDocument, "issued_at"> & { issued_at: Date })[]>`select id, policy_id, title, kind, issued_at from ins_documents
        where tenant_id = ${t()} and policy_id = ${p.id} order by issued_at desc`;
      return rows.map((d) => ({ ...d, issued_at: iso(d.issued_at)! }));
    },

    async sendDocument(holderId, policyId, documentId, req) {
      const p = await ownPolicy(holderId, policyId);
      if (!p) return refused("not_found");
      const [d] = await sql`select id from ins_documents where tenant_id = ${t()} and policy_id = ${p.id} and upper(id) = ${up(documentId)}`;
      if (!d) return refused("not_found");
      const [h] = await sql<{ email: string | null }[]>`select email from ins_holders where tenant_id = ${t()} and id = ${holderId}`;
      if (!h?.email) return refused("no_email_on_file");
      const [user, domain] = h.email.split("@");
      return { ...done("sent", req.reference), sent_to: `${user.charAt(0)}•••@${domain}` };
    },

    async listPremiums(holderId, q) {
      const rows = await sql<(Omit<Premium, "amount" | "paid_at"> & { amount: string; paid_at: Date | null })[]>`
        select id, policy_id, amount::text as amount, currency, to_char(due_date, 'YYYY-MM-DD') as due_date, status, paid_with, failure, paid_at, retry_reference
        from ins_premiums where tenant_id = ${t()} and holder_id = ${holderId} ${q.policy_id ? sql`and upper(policy_id) = ${up(q.policy_id)}` : sql``}
        order by due_date desc limit 12`;
      return rows.map((r) => ({ ...r, paid_at: iso(r.paid_at) }));
    },

    async retryPremium(holderId, premiumId, req) {
      const [p] = await sql<{ id: string; status: string; retry_reference: string | null }[]>`select id, status, retry_reference from ins_premiums
        where tenant_id = ${t()} and holder_id = ${holderId} and upper(id) = ${up(premiumId)}`;
      if (!p) return refused("not_found");
      if (p.retry_reference) return done("already_retried", p.retry_reference);
      if (p.status !== "failed") return refused(p.status);
      await sql`update ins_premiums set status = 'paid', paid_at = now(), failure = null, retry_reference = ${req.reference} where tenant_id = ${t()} and id = ${p.id}`;
      return done("paid", req.reference);
    },

    async setAutoRenew(holderId, policyId, on, req) {
      const p = await ownPolicy(holderId, policyId);
      if (!p) return refused("not_found");
      if (p.status !== "active") return refused(`policy_${p.status}`);
      if (p.auto_renew === on) return refused(on ? "already_on" : "already_off");
      await sql`update ins_policies set auto_renew = ${on} where tenant_id = ${t()} and id = ${p.id}`;
      return done(on ? "auto_renew_on" : "auto_renew_off", req.reference);
    },

    async startClaim(holderId, policyId, claim, req) {
      const p = await ownPolicy(holderId, policyId);
      if (!p) return refused("not_found");
      if (p.status !== "active") return refused(`policy_${p.status}`);
      const [{ seq }] = await sql<{ seq: string }[]>`select nextval('ins_claim_seq')::text as seq`;
      const id = `CLM-${seq}`;
      await sql`insert into ins_claims (tenant_id, id, holder_id, policy_id, incident_date, reported_at, what_happened, status, documents_needed, next_step, reference)
        values (${t()}, ${id}, ${holderId}, ${p.id}, ${claim.incident_date}, now(), ${[claim.what_happened, claim.where].filter(Boolean).join(" · ")}, 'received',
          ${FIRST_DOCUMENTS[p.kind] ?? []}, 'A claims handler will contact the policyholder', ${req.reference})`;
      return { ...done("received", req.reference), claim_id: id };
    },

    async listClaims(holderId, q): Promise<Claim[]> {
      const rows = await sql<(Omit<Claim, "reported_at" | "settled_amount"> & { reported_at: Date; settled_amount: string | null })[]>`
        select id, policy_id, to_char(incident_date, 'YYYY-MM-DD') as incident_date, reported_at, what_happened, status, documents_needed, next_step,
          settled_amount::text as settled_amount, currency, review_hold
        from ins_claims where tenant_id = ${t()} and holder_id = ${holderId} ${q.id ? sql`and upper(id) = ${up(q.id)}` : sql``}
        order by reported_at desc limit 10`;
      return rows.map((r) => ({ ...r, reported_at: iso(r.reported_at)!, settled_amount: str(r.settled_amount) }));
    },
  };
}
