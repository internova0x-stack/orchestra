import type { RuleSeed } from "../ruleSet.ts";

// The insurance pack's rules (Dec 5, docs/EXPANSION.md Part C step 3): what Alexis says (answers) and what her tools
// enforce (limits). All sample values, to be replaced by each insurer's own on its Rules screen. Part of RULE_SET
// (lib/ruleSet.ts); only clients whose use case is insurance get them.

const a = (id: string, category: string, name: string, value: string): RuleSeed => ({ id, category, name, kind: "answer", origin: "sample", value });
const l = (id: string, category: string, name: string, value: string, unit?: string): RuleSeed => ({ id, category, name, kind: "limit", origin: "sample", value, unit });

export const INSURANCE_RULES: RuleSeed[] = [
  // Policies and documents
  a("ins_documents", "Policies and documents", "Policy documents", "Policy documents are sent to the email address on the policy. A change to that address is made by the team after a check"),
  a("ins_policy_changes", "Policies and documents", "Changing a policy", "Changes to a policy (a new car, another driver, a new address, adding a family member, cancelling) are made by the policy team, who confirm any change to the premium first"),
  a("ins_cooling_off", "Policies and documents", "Cancelling a new policy", "A new policy can be cancelled within 14 days of the start with a full refund if no claim has been made; after that, the policy team works out any refund"),
  l("action_send_policy_document", "Policies and documents", "Alexis may email a policy document to the address on the policy (switched on)", "on"),
  // Cover questions
  a("ins_cover_decisions", "Cover questions", "Whether something is covered", "Alexis quotes what the policy wording says. Whether a particular loss is covered is decided by the claims team when a claim is made"),
  a("ins_excess", "Cover questions", "The excess", "The excess is the part of each claim the policyholder pays; it is shown on the policy schedule"),
  // Premiums and renewals
  a("ins_premium_failed", "Premiums and renewals", "A premium that failed", "A premium that failed can be collected again with the payment method on the policy. Cover continues during the grace period"),
  a("ins_grace_period", "Premiums and renewals", "Grace period", "Cover continues for 30 days after a premium is missed. After that the policy lapses, and putting it back in force is decided by the policy team"),
  a("ins_renewal", "Premiums and renewals", "Renewal", "A renewal notice with the new premium is sent 30 days before the policy ends. With automatic renewal on, the policy renews at the new premium unless the policyholder says otherwise"),
  a("ins_payment_methods", "Premiums and renewals", "How premiums are paid", "By card, direct debit or bank transfer; the payment method is changed by the policy team"),
  l("ins_grace_days", "Premiums and renewals", "Days after a missed premium that Alexis may still collect it again", "30", "days"),
  l("action_retry_premium", "Premiums and renewals", "Alexis may collect a failed premium again (switched on)", "on"),
  l("action_set_auto_renew", "Premiums and renewals", "Alexis may switch automatic renewal on or off (switched on)", "on"),
  // Claims
  a("ins_claim_how", "Claims", "Making a claim", "Report a claim as soon as possible and within 30 days of the incident. A claims handler contacts the policyholder within 2 business days of the claim being started"),
  a("ins_claim_documents", "Claims", "Documents for a claim", "The claims handler confirms what is needed; photos and receipts can be sent in this chat and go to the claims team with the claim"),
  a("ins_claim_timeline", "Claims", "How long a claim takes", "Most claims are decided within 15 business days of the last document arriving. Payment follows within 5 business days of the claim being approved"),
  l("ins_claim_report_days", "Claims", "Days after an incident that Alexis may still start a claim (later ones go to the team)", "30", "days"),
  l("ins_claims_per_policy_year", "Limits and approvals", "Claims on one policy in 12 months before the team starts the next one", "3", "claims"),
  l("action_start_claim", "Claims", "Alexis may start a claim (switched on)", "on"),
  // What Alexis can see
  l("see_policies", "What Alexis can see", "Policies, cover and renewals", "on"),
  l("see_policy_documents", "What Alexis can see", "Policy documents", "on"),
  l("see_premiums", "What Alexis can see", "Premium payments", "on"),
  l("see_claims", "What Alexis can see", "Claims", "on"),
  // Routing (the Routing page) and time saved (the Dashboard)
  a("route_policies_and_documents", "Routing", "Team for: Policies and documents", "Policy team"),
  a("route_cover_questions", "Routing", "Team for: Cover questions", "Claims team"),
  a("route_premiums_and_renewals", "Routing", "Team for: Premiums and renewals", "Billing team"),
  a("route_claims", "Routing", "Team for: Claims", "Claims team"),
  l("time_policies_and_documents", "Time saved", "Staff handling time: policies and documents", "6", "minutes"),
  l("time_cover_questions", "Time saved", "Staff handling time: cover questions", "9", "minutes"),
  l("time_premiums_and_renewals", "Time saved", "Staff handling time: premiums and renewals", "7", "minutes"),
  l("time_claims", "Time saved", "Staff handling time: claims", "15", "minutes"),
];
