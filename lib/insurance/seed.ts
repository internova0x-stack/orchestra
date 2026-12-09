import type { Sql } from "../db.ts";
import { withTenant } from "../tenant.ts";
import type { Market } from "../rules.ts";
import { sampleLocale } from "../sampleLocale.ts";

// The simulated insurer's sample records (Dec 5, docs/EXPANSION.md Part C step 3): a Nigerian insurer selling motor, home
// and health cover, with invented customers. Dates are relative to now so the demo always looks current. Premiums, sums
// insured and wording are sample values, not any real insurer's.
// Seeded for a sample client only (tenants.sample); seeding again replaces its records.
//
// Who is who (identity check: full name, date of birth, and a policy number):
// - Chidi Okeke, 1985-03-12, POL-M-20481: motor comprehensive on a 2018 Toyota Corolla, renewing in 20 days (a higher
//   renewal premium is set). This month's premium failed 6 days ago (card declined): inside the grace period, so it can be
//   collected again. A claim for a dented door is waiting for a police abstract.
// - Funmi Adebayo, 1990-07-25, POL-HL-33019 or POL-H-11502: a family health plan (Funmi, Tobi and Kemi) and home contents.
//   The home contents premium failed 45 days ago and the policy has lapsed (past the grace period: the team decides).
//   An outpatient claim was paid.
// - Tobi Adebayo, 1988-11-02, POL-HL-33019: covered under Funmi's health plan (information only, no changes).
// - Ngozi Umeh, 1982-05-19, POL-F-50210: holds Bayo Logistics Ltd's fleet motor policy. Three claims on it this year (the
//   next goes to the team); one claim is on a review hold.
// A signed-up company in another market gets the same people and situations in its own country and money (lib/sampleLocale.ts).

const WORDING: { product: string; section: string; title: string; body: string }[] = [
  { product: "Motor comprehensive", section: "1", title: "What is covered", body: "Accidental damage to the insured car, fire, and theft of the car or its parts. Your legal liability to other people for injury, death or damage to their property arising from the use of the insured car." },
  { product: "Motor comprehensive", section: "2", title: "What is not covered", body: "Damage while the car is driven by anyone without a valid licence or under the influence of alcohol or drugs; wear and tear, mechanical or electrical breakdown; use for hire or reward unless shown on the schedule; loss of use." },
  { product: "Motor comprehensive", section: "3", title: "Excess", body: "You pay the first part of each claim for damage to the insured car, as shown on the schedule. No excess applies to a claim only for theft of the whole car." },
  { product: "Motor comprehensive", section: "4", title: "Making a claim", body: "Tell us as soon as possible and within 30 days of the incident. Do not admit liability or agree to pay anyone. Report theft and any accident involving injury to the police." },
  { product: "Fleet motor", section: "1", title: "What is covered", body: "Accidental damage, fire and theft of each vehicle on the schedule, and legal liability to other people arising from their use in the policyholder's business." },
  { product: "Fleet motor", section: "2", title: "What is not covered", body: "Vehicles not on the schedule; drivers without a valid licence; wear and tear and breakdown; goods carried in the vehicles unless goods in transit cover is shown." },
  { product: "Fleet motor", section: "3", title: "Making a claim", body: "Tell us within 30 days of the incident through the fleet manager named on the schedule." },
  { product: "Home contents", section: "1", title: "What is covered", body: "The contents of your home against fire, lightning, flood, storm, and theft involving forcible and violent entry or exit." },
  { product: "Home contents", section: "2", title: "What is not covered", body: "Theft without forcible entry; damage that happens gradually; cash above the limit on the schedule; items used for business unless shown on the schedule." },
  { product: "Home contents", section: "3", title: "Making a claim", body: "Tell us within 30 days. Report theft to the police within 24 hours of discovering it." },
  { product: "Family health plan", section: "1", title: "What is covered", body: "Inpatient treatment in a hospital on the network; outpatient consultations, tests and prescribed drugs up to the yearly limit on the schedule; maternity care after the first 12 months of cover." },
  { product: "Family health plan", section: "2", title: "What is not covered", body: "Conditions you had before cover started, during the first 12 months; cosmetic treatment; treatment outside the network except in an emergency." },
  { product: "Family health plan", section: "3", title: "Making a claim", body: "At a network hospital show your card and the hospital claims from us directly. Elsewhere in an emergency, pay and send us the invoice and the doctor's report within 30 days." },
];

export async function seedInsurer(sql: Sql, tenant: string, now = new Date(), market?: Market | null) {
  const L = sampleLocale("insurance", market), m = L.m;
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  await withTenant(tenant, async () => {
    for (const t of ["ins_claims", "ins_premiums", "ins_documents", "ins_wording", "ins_policies", "ins_customers", "ins_holders"]) {
      await sql`delete from ${sql(t)} where tenant_id = ${tenant}`;
    }
    await sql`insert into ins_holders ${sql(L.t([
      { tenant_id: tenant, id: "PH-101", name: "Chidi Okeke", business: false, country: L.country, email: "chidi.okeke@example.com" },
      { tenant_id: tenant, id: "PH-102", name: "Funmi Adebayo", business: false, country: L.country, email: "funmi.adebayo@example.com" },
      { tenant_id: tenant, id: "PH-201", name: "Bayo Logistics Ltd", business: true, country: L.country, email: "fleet@bayologistics.example.com" },
    ]))}`;
    await sql`insert into ins_customers ${sql(L.t([
      { tenant_id: tenant, id: "CU-1", holder_id: "PH-101", full_name: "Chidi Okeke", first_name: "Chidi", date_of_birth: "1985-03-12", role: "holder" },
      { tenant_id: tenant, id: "CU-2", holder_id: "PH-102", full_name: "Funmi Adebayo", first_name: "Funmi", date_of_birth: "1990-07-25", role: "holder" },
      { tenant_id: tenant, id: "CU-3", holder_id: "PH-102", full_name: "Tobi Adebayo", first_name: "Tobi", date_of_birth: "1988-11-02", role: "insured" },
      { tenant_id: tenant, id: "CU-4", holder_id: "PH-201", full_name: "Ngozi Umeh", first_name: "Ngozi", date_of_birth: "1982-05-19", role: "holder" },
    ]))}`;
    await sql`insert into ins_policies ${sql(L.t([
      { tenant_id: tenant, id: "POL-M-20481", holder_id: "PH-101", product: "Motor comprehensive", kind: "motor", status: "active", start_date: day(-345), end_date: day(20),
        premium: m("28500"), currency: L.currency, frequency: "monthly", insured: "Toyota Corolla, 2018", sum_insured: m("9500000"), excess: m("100000"), auto_renew: true, renewal_premium: m("31000"), review_hold: false, members: [] },
      { tenant_id: tenant, id: "POL-HL-33019", holder_id: "PH-102", product: "Family health plan", kind: "health", status: "active", start_date: day(-200), end_date: day(165),
        premium: m("420000"), currency: L.currency, frequency: "annual", insured: "Funmi Adebayo and family", sum_insured: m("15000000"), excess: null, auto_renew: true, renewal_premium: null, review_hold: false,
        members: ["Funmi Adebayo", "Tobi Adebayo", "Kemi Adebayo"] },
      { tenant_id: tenant, id: "POL-H-11502", holder_id: "PH-102", product: "Home contents", kind: "home", status: "lapsed", start_date: day(-410), end_date: day(-45),
        premium: m("9800"), currency: L.currency, frequency: "monthly", insured: "Contents of 14 Admiralty Way, Lekki", sum_insured: m("6000000"), excess: m("50000"), auto_renew: false, renewal_premium: null, review_hold: false, members: [] },
      { tenant_id: tenant, id: "POL-F-50210", holder_id: "PH-201", product: "Fleet motor", kind: "motor", status: "active", start_date: day(-120), end_date: day(245),
        premium: m("3600000"), currency: L.currency, frequency: "annual", insured: "12 delivery vans on the schedule", sum_insured: m("180000000"), excess: m("250000"), auto_renew: true, renewal_premium: null, review_hold: false, members: [] },
    ]))}`;
    await sql`insert into ins_wording ${sql(L.t(WORDING).map((w, i) => ({ tenant_id: tenant, ...w, sort: i })))}`;
    await sql`insert into ins_documents ${sql(L.t([
      { tenant_id: tenant, id: "DOC-701", policy_id: "POL-M-20481", title: "Policy schedule", kind: "schedule", issued_at: ago(345) },
      { tenant_id: tenant, id: "DOC-702", policy_id: "POL-M-20481", title: "Certificate of motor insurance", kind: "certificate", issued_at: ago(345) },
      { tenant_id: tenant, id: "DOC-703", policy_id: "POL-M-20481", title: "Renewal notice", kind: "renewal", issued_at: ago(10) },
      { tenant_id: tenant, id: "DOC-711", policy_id: "POL-HL-33019", title: "Policy schedule and members", kind: "schedule", issued_at: ago(200) },
      { tenant_id: tenant, id: "DOC-712", policy_id: "POL-HL-33019", title: "Policy wording", kind: "wording", issued_at: ago(200) },
      { tenant_id: tenant, id: "DOC-721", policy_id: "POL-H-11502", title: "Policy schedule", kind: "schedule", issued_at: ago(410) },
      { tenant_id: tenant, id: "DOC-731", policy_id: "POL-F-50210", title: "Fleet schedule", kind: "schedule", issued_at: ago(120) },
    ]))}`;
    await sql`insert into ins_premiums ${sql(L.t([
      { tenant_id: tenant, id: "PRM-9001", holder_id: "PH-101", policy_id: "POL-M-20481", amount: m("28500"), currency: L.currency, due_date: day(-6), status: "failed", paid_with: "card ending 4417", failure: "card declined", paid_at: null, retry_reference: null },
      { tenant_id: tenant, id: "PRM-9000", holder_id: "PH-101", policy_id: "POL-M-20481", amount: m("28500"), currency: L.currency, due_date: day(-36), status: "paid", paid_with: "card ending 4417", failure: null, paid_at: ago(36), retry_reference: null },
      { tenant_id: tenant, id: "PRM-9101", holder_id: "PH-102", policy_id: "POL-H-11502", amount: m("9800"), currency: L.currency, due_date: day(-45), status: "failed", paid_with: "direct debit", failure: "insufficient funds", paid_at: null, retry_reference: null },
      { tenant_id: tenant, id: "PRM-9102", holder_id: "PH-102", policy_id: "POL-HL-33019", amount: m("420000"), currency: L.currency, due_date: day(-200), status: "paid", paid_with: "bank transfer", failure: null, paid_at: ago(201), retry_reference: null },
      { tenant_id: tenant, id: "PRM-9201", holder_id: "PH-201", policy_id: "POL-F-50210", amount: m("3600000"), currency: L.currency, due_date: day(-120), status: "paid", paid_with: "bank transfer", failure: null, paid_at: ago(121), retry_reference: null },
    ]))}`;
    await sql`insert into ins_claims ${sql(L.t([
      { tenant_id: tenant, id: "CLM-3087", holder_id: "PH-101", policy_id: "POL-M-20481", incident_date: day(-24), reported_at: ago(22), what_happened: "Rear door dented by a reversing bus at Ikeja", status: "awaiting_documents",
        documents_needed: ["A police abstract"], next_step: "The assessor's report is in; the claim moves on once the police abstract arrives", settled_amount: null, currency: L.currency, review_hold: false },
      { tenant_id: tenant, id: "CLM-3062", holder_id: "PH-102", policy_id: "POL-HL-33019", incident_date: day(-70), reported_at: ago(68), what_happened: "Outpatient treatment for Kemi at Reddington Hospital", status: "paid",
        documents_needed: [], next_step: null, settled_amount: m("86500"), currency: L.currency, review_hold: false },
      { tenant_id: tenant, id: "CLM-3071", holder_id: "PH-201", policy_id: "POL-F-50210", incident_date: day(-95), reported_at: ago(94), what_happened: "Van 4 rear-ended on the Lagos-Ibadan expressway", status: "paid",
        documents_needed: [], next_step: null, settled_amount: m("640000"), currency: L.currency, review_hold: false },
      { tenant_id: tenant, id: "CLM-3075", holder_id: "PH-201", policy_id: "POL-F-50210", incident_date: day(-60), reported_at: ago(59), what_happened: "Van 9 side mirror and door, Apapa", status: "approved",
        documents_needed: [], next_step: "Payment is being arranged", settled_amount: m("210000"), currency: L.currency, review_hold: false },
      { tenant_id: tenant, id: "CLM-3079", holder_id: "PH-201", policy_id: "POL-F-50210", incident_date: day(-30), reported_at: ago(29), what_happened: "Van 2 reported stolen in Ikorodu", status: "assessing",
        documents_needed: [], next_step: null, settled_amount: null, currency: L.currency, review_hold: true },
    ]))}`;
  });
}
