import type { Pack } from "./types.ts";
import { INSURANCE_RULES } from "./insuranceRules.ts";

// The insurance pack (Dec 5, docs/EXPANSION.md Part C step 3; Tomi chose it second): insurers selling motor, home, health,
// life and travel cover. Its pieces: the Insurance Connector (lib/insurance/, public/openapi/insurance-connector-v1.yaml),
// the tools in lib/tools/insurance.ts, the rules in ./insuranceRules.ts, Alexis's instructions in prompts/insurance.md, and
// the simulated insurer for sample clients (lib/insurance/simulated.ts, lib/insurance/seed.ts). Nothing in it decides
// cover or a claim.

const CATEGORY_BY_TOOL: Record<string, string> = {
  get_policies: "Policies and documents", get_policy_documents: "Policies and documents", send_policy_document: "Policies and documents",
  get_policy_wording: "Cover questions",
  get_premiums: "Premiums and renewals", retry_premium: "Premiums and renewals", set_auto_renew: "Premiums and renewals",
  start_claim: "Claims", get_claims: "Claims",
};

const AREA_BY_TRIGGER: Record<string, string> = {
  claim_started: "Claims", claim_query: "Claims", cover_question: "Cover questions",
  premium_problem: "Premiums and renewals", policy_change_requested: "Policies and documents",
};

const CATEGORY_BY_WORDS: [RegExp, string][] = [
  [/\b(claim|accident|stolen|theft|damage|damaged|dented|burst|flood|fire|hospital|crash|crashed|hit|burglary|broke into)\b/i, "Claims"],
  [/\b(covered|cover for|does my policy|excess|exclusion)\b/i, "Cover questions"],
  [/\b(premium|renew|renewal|lapse|lapsed|debit|payment failed|instal?lment)\b/i, "Premiums and renewals"],
  [/\b(policy|schedule|certificate|document|cancel|add a driver|change my car)\b/i, "Policies and documents"],
];

const CATEGORY_EXAMPLES: Record<string, string> = {
  "Policies and documents": "a certificate, a change to a policy",
  "Cover questions": "whether something is covered, the excess",
  "Premiums and renewals": "a premium that failed, a renewal",
  Claims: "starting a claim, a claim's progress",
};

const DATA_KINDS = [
  { rule: "see_policies", label: "Policies, cover and renewals", tools: ["get_policies", "get_policy_wording", "set_auto_renew"] },
  { rule: "see_policy_documents", label: "Policy documents", tools: ["get_policy_documents", "send_policy_document"] },
  { rule: "see_premiums", label: "Premium payments", tools: ["get_premiums", "retry_premium"] },
  { rule: "see_claims", label: "Claims", tools: ["get_claims", "start_claim"] },
];

export const INSURANCE_PACK: Pack = {
  useCase: "insurance",
  name: "Insurance",
  tools: ["verify_policyholder", "get_policies", "get_policy_wording", "get_policy_documents", "send_policy_document",
    "get_premiums", "retry_premium", "set_auto_renew", "start_claim", "get_claims"],
  staffTools: ["get_policies", "get_policy_wording", "get_policy_documents", "get_premiums", "get_claims"],
  prompts: ["insurance.md"],
  identityTool: "verify_policyholder",
  identityLabel: "A policy number (on your schedule or certificate)",
  roles: { full: "the policyholder", limited: "covered under this policy (information only, no changes)" },
  otherRoute: "call the insurer or visit a branch with their ID",
  rules: INSURANCE_RULES.map((r) => r.id),
  categoryByTool: CATEGORY_BY_TOOL,
  areaByTrigger: AREA_BY_TRIGGER,
  categoryByWords: CATEGORY_BY_WORDS,
  categoryExamples: CATEGORY_EXAMPLES,
  dataKinds: DATA_KINDS,
  connector: "Insurance Connector (public/openapi/insurance-connector-v1.yaml, lib/insurance/)",
};
