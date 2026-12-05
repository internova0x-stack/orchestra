import type { Pack } from "./types.ts";
import { TELCO_RULES } from "./telcoRules.ts";

// The telcos and ISPs pack (Dec 4, docs/EXPANSION.md Part C step 3): mobile networks and home internet providers. Its
// pieces: the Telco Connector (lib/telco/, public/openapi/telco-connector-v1.yaml), the tools in lib/tools/telco.ts, the
// rules in ./telcoRules.ts, Alexis's instructions in prompts/telco.md, and the simulated telco for sample clients
// (lib/telco/simulated.ts, lib/telco/seed.ts).

const CATEGORY_BY_TOOL: Record<string, string> = {
  get_purchases: "Airtime and data", resend_purchase: "Airtime and data", refund_purchase: "Airtime and data",
  get_bills: "Bills and plans", get_plans: "Bills and plans", change_plan: "Bills and plans",
  check_network_status: "Network and outages",
  check_line: "Home internet and devices", restart_router: "Home internet and devices",
};

const AREA_BY_TRIGGER: Record<string, string> = {
  purchase_problem: "Airtime and data", bill_disputed: "Bills and plans", line_fault: "Home internet and devices",
  outage_not_listed: "Network and outages", sim_swap_requested: "SIM and number", number_porting_requested: "SIM and number",
};

const CATEGORY_BY_WORDS: [RegExp, string][] = [
  [/\b(sim|swap|port(ing)?|keep my number|lost my phone|stolen phone|puk)\b/i, "SIM and number"],
  [/\b(router|wifi|wi-fi|fibre|fiber|home internet|broadband|red light|los)\b/i, "Home internet and devices"],
  [/\b(no signal|no network|outage|network (is )?down|can'?t call|coverage)\b/i, "Network and outages"],
  [/\b(airtime|bundle|data|top ?up|recharge|credit)\b/i, "Airtime and data"],
  [/\b(bill|invoice|plan|upgrade|downgrade|charged|price)\b/i, "Bills and plans"],
];

const CATEGORY_EXAMPLES: Record<string, string> = {
  "Airtime and data": "a bundle or airtime that didn't arrive",
  "Bills and plans": "a bill that looks wrong, a plan change",
  "Network and outages": "no signal, an outage in an area",
  "SIM and number": "a lost phone, a new SIM, keeping a number",
  "Home internet and devices": "home internet down, a router fault",
};

const DATA_KINDS = [
  { rule: "see_lines", label: "Lines, plans and balances", tools: ["get_lines", "change_plan"] },
  { rule: "see_purchases", label: "Airtime and data purchases", tools: ["get_purchases", "resend_purchase", "refund_purchase"] },
  { rule: "see_telco_bills", label: "Bills", tools: ["get_bills"] },
  { rule: "see_line_checks", label: "Line checks and router restarts", tools: ["check_line", "restart_router"] },
];

export const TELCO_PACK: Pack = {
  useCase: "telco",
  name: "Telcos and ISPs",
  tools: ["verify_subscriber", "get_lines", "get_plans", "change_plan", "get_purchases", "resend_purchase", "refund_purchase",
    "get_bills", "check_network_status", "check_line", "restart_router"],
  staffTools: ["get_lines", "get_plans", "get_purchases", "get_bills", "check_network_status", "check_line"],
  prompts: ["telco.md"],
  identityTool: "verify_subscriber",
  identityLabel: "Your mobile number, or your home internet account number",
  roles: { full: "account holder", limited: "a user of a line on this account (information only, no changes)" },
  otherRoute: "a store, with their ID",
  rules: TELCO_RULES.map((r) => r.id),
  categoryByTool: CATEGORY_BY_TOOL,
  areaByTrigger: AREA_BY_TRIGGER,
  categoryByWords: CATEGORY_BY_WORDS,
  categoryExamples: CATEGORY_EXAMPLES,
  dataKinds: DATA_KINDS,
  connector: "Telco Connector (public/openapi/telco-connector-v1.yaml, lib/telco/)",
};
