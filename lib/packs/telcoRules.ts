import type { RuleSeed } from "../ruleSet.ts";

// The telcos and ISPs pack's rules (Dec 4, docs/EXPANSION.md Part C step 3): what Alexis says (answers) and what her tools
// enforce (limits). All sample values, to be replaced by each telco's own on its Rules screen. Part of RULE_SET
// (lib/ruleSet.ts); only clients whose use case is telcos and ISPs get them.

const a = (id: string, category: string, name: string, value: string): RuleSeed => ({ id, category, name, kind: "answer", origin: "sample", value });
const l = (id: string, category: string, name: string, value: string, unit?: string): RuleSeed => ({ id, category, name, kind: "limit", origin: "sample", value, unit });

export const TELCO_RULES: RuleSeed[] = [
  // Airtime and data
  a("telco_purchase_pending", "Airtime and data", "Airtime or data not arrived yet", "Airtime and data usually arrive within a few minutes. One still pending after 15 minutes can be sent again"),
  a("telco_purchase_failed", "Airtime and data", "A purchase that failed", "A purchase that failed is refunded the way it was paid: to mobile money or the airtime balance at once, to a card within 5 to 10 business days"),
  a("telco_bundle_validity", "Airtime and data", "How long a data bundle lasts", "A bundle lasts for the days in its name from the moment it arrives; data left at the end expires unless the bundle says it rolls over"),
  a("telco_wrong_number", "Airtime and data", "Bought for the wrong number", "Airtime or data sent to a wrong number that is in use can't be taken back by Alexis; the team asks the network to look into it"),
  l("purchase_resend_after_minutes", "Airtime and data", "A pending purchase can be sent again after", "15", "minutes"),
  l("action_resend_purchase", "Airtime and data", "Alexis may send a stuck airtime or data purchase again (switched on)", "on"),
  l("action_refund_purchase", "Airtime and data", "Alexis may refund a failed airtime or data purchase (switched on)", "on"),
  l("telco_refund_cap_kes", "Limits and approvals", "Airtime or data refund cap (KES)", "2000", "KSh"),
  l("telco_refund_cap_ngn", "Limits and approvals", "Airtime or data refund cap (NGN)", "20000", "₦"),
  l("telco_refund_cap_zar", "Limits and approvals", "Airtime or data refund cap (ZAR)", "300", "R"),
  l("telco_refund_cap_usd", "Limits and approvals", "Airtime or data refund cap (USD)", "20", "$"),
  l("telco_refund_cap_gbp", "Limits and approvals", "Airtime or data refund cap (GBP)", "15", "£"),
  l("telco_refund_cap_eur", "Limits and approvals", "Airtime or data refund cap (EUR)", "20", "€"),
  l("telco_refunds_per_month", "Limits and approvals", "Airtime or data refunds per account in 30 days before the team decides", "2", "refunds"),
  // Bills and plans
  a("telco_bill_due", "Bills and plans", "When a bill is due", "Postpaid bills are issued on the 1st of the month and due 14 days later. A bill still unpaid 7 days after its due date can pause outgoing calls and data until it is paid"),
  a("telco_bill_pay", "Bills and plans", "How to pay a bill", "Pay in the app, by mobile money with the account number as the reference, or by card"),
  a("telco_plan_change", "Bills and plans", "Changing plan", "A new plan starts at once. Moving to a dearer plan adds the difference for the rest of the month to the next bill; moving to a cheaper one starts at once with no refund for the current month"),
  l("action_change_plan", "Bills and plans", "Alexis may change a line's plan (switched on)", "on"),
  // Network
  a("telco_outage_updates", "Network", "Outages and repairs", "The network team posts updates while it works on an outage. The time to fix is the team's estimate, never a promise"),
  a("telco_mobile_data_help", "Network", "Mobile data not working", "Check mobile data is on and roaming is off at home, restart the phone, and check the access point (APN) is set to the network's own (sample: internet)"),
  a("telco_roaming", "Network", "Using the phone abroad", "Switch roaming on in the app before travelling; a roaming bundle costs less than paying as you go abroad"),
  // Home internet and devices
  a("telco_router_steps", "Home internet and devices", "Router not connecting", "Check the power and the fibre cable, turn the router off for 30 seconds and on again, then wait 5 minutes for the lights. A red LOS light means a fault on the line that needs a technician"),
  a("telco_technician", "Home internet and devices", "A technician visit", "A technician visit is booked by the team, who call to agree a time"),
  l("action_restart_router", "Home internet and devices", "Alexis may restart a home router remotely (switched on)", "on"),
  l("router_restart_minutes", "Home internet and devices", "Least time between two remote restarts of the same router", "30", "minutes"),
  // SIM and number
  a("telco_sim_swap", "SIM and number", "SIM swap or a new SIM", "A SIM swap or a replacement SIM is done in a store with the subscriber's original ID, never by chat or phone, because it is how most number takeovers happen"),
  a("telco_porting", "SIM and number", "Moving a number between networks", "To move a number to another network, the new network starts it with the porting code sent by SMS; to bring a number here, start in a store with ID. It takes up to 2 business days"),
  // What Alexis can see
  l("see_lines", "What Alexis can see", "Lines, plans and balances", "on"),
  l("see_purchases", "What Alexis can see", "Airtime and data purchases", "on"),
  l("see_telco_bills", "What Alexis can see", "Bills", "on"),
  l("see_line_checks", "What Alexis can see", "Line checks and router restarts", "on"),
  // Routing (the Routing page) and time saved (the Dashboard)
  a("route_airtime_and_data", "Routing", "Team for: Airtime and data", "Prepaid team"),
  a("route_bills_and_plans", "Routing", "Team for: Bills and plans", "Billing team"),
  a("route_network_and_outages", "Routing", "Team for: Network and outages", "Network team"),
  a("route_sim_and_number", "Routing", "Team for: SIM and number", "Security team"),
  a("route_home_internet_and_devices", "Routing", "Team for: Home internet and devices", "Technical support team"),
  l("time_airtime_and_data", "Time saved", "Staff handling time: airtime and data", "6", "minutes"),
  l("time_bills_and_plans", "Time saved", "Staff handling time: bills and plans", "8", "minutes"),
  l("time_network_and_outages", "Time saved", "Staff handling time: network and outages", "7", "minutes"),
  l("time_sim_and_number", "Time saved", "Staff handling time: SIM and number", "10", "minutes"),
  l("time_home_internet_and_devices", "Time saved", "Staff handling time: home internet and devices", "12", "minutes"),
];
