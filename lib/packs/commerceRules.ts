import type { RuleSeed } from "../ruleSet.ts";

// The online commerce pack's rules (Dec 5, docs/EXPANSION.md Part C step 3): what Alexis says (answers) and what her tools
// enforce (limits). All sample values, to be replaced by each shop's own on its Rules screen. Part of RULE_SET
// (lib/ruleSet.ts); only clients whose use case is online commerce get them.

const a = (id: string, category: string, name: string, value: string): RuleSeed => ({ id, category, name, kind: "answer", origin: "sample", value });
const l = (id: string, category: string, name: string, value: string, unit?: string): RuleSeed => ({ id, category, name, kind: "limit", origin: "sample", value, unit });

export const COMMERCE_RULES: RuleSeed[] = [
  // Orders and delivery
  a("com_delivery_times", "Orders and delivery", "Delivery times", "Orders are usually delivered within 2 to 4 business days in main centres and 3 to 7 elsewhere. The courier's estimate on the order is an estimate, not a promise"),
  a("com_address_change", "Orders and delivery", "Changing the delivery address", "The delivery address can't be changed in chat once an order is placed; the delivery team can arrange it with the courier before it ships"),
  a("com_not_received", "Orders and delivery", "Marked delivered but not received", "If an order shows as delivered but hasn't arrived, the delivery team checks with the courier, usually within 2 business days"),
  l("com_late_days", "Orders and delivery", "Days past the delivery estimate before Alexis hands a late order to the delivery team", "3", "days"),
  // Cancellations
  a("com_cancellations", "Cancellations", "Cancelling an order", "An order can be cancelled until it ships. The full amount goes back the way it was paid, usually within 3 to 5 business days for a card"),
  l("action_cancel_order", "Cancellations", "Alexis may cancel an order that hasn't shipped (switched on)", "on"),
  // Returns and refunds
  a("com_returns", "Returns and refunds", "Returns", "Most items can be returned within 30 days of delivery, unused and in their packaging. Opened earphones, underwear, gift cards and items marked final sale can't be returned. A free return label is emailed"),
  a("com_refund_timeline", "Returns and refunds", "When a return is refunded", "A return is refunded within 5 business days of it reaching the warehouse, the way it was paid"),
  l("com_return_days", "Returns and refunds", "Days after delivery that Alexis may still start a return", "30", "days"),
  l("com_refund_cap_zar", "Limits and approvals", "Return or refund Alexis may start without the team (ZAR)", "5000", "R"),
  l("com_refund_cap_ngn", "Limits and approvals", "Return or refund Alexis may start without the team (NGN)", "250000", "₦"),
  l("com_refund_cap_kes", "Limits and approvals", "Return or refund Alexis may start without the team (KES)", "40000", "KSh"),
  l("com_refund_cap_usd", "Limits and approvals", "Return or refund Alexis may start without the team (USD)", "300", "$"),
  l("com_refund_cap_gbp", "Limits and approvals", "Return or refund Alexis may start without the team (GBP)", "250", "£"),
  l("com_refund_cap_eur", "Limits and approvals", "Return or refund Alexis may start without the team (EUR)", "300", "€"),
  l("com_refunds_per_month", "Limits and approvals", "Returns and refunds per customer in 30 days before the team decides", "3", "refunds"),
  l("action_start_return", "Returns and refunds", "Alexis may start a return (switched on)", "on"),
  // Payments
  a("com_double_charge", "Payments", "Charged twice", "If one order was charged twice, the second charge is refunded the way it was paid, usually within 3 to 5 business days for a card"),
  a("com_failed_order_payment", "Payments", "Paid but the order failed", "If an order failed but the payment was taken, it is refunded the way it was paid"),
  a("com_payment_methods", "Payments", "How to pay", "By card, instant EFT or store credit; vouchers are entered at checkout"),
  l("action_refund_payment", "Payments", "Alexis may refund a duplicate charge or a failed order's payment (switched on)", "on"),
  // Vouchers
  a("com_vouchers", "Vouchers", "Vouchers and store credit", "A voucher works once, before its expiry date, on orders above its minimum spend. Store credit doesn't expire and is used automatically at checkout. An expired voucher can't be extended in chat"),
  // Seller payouts (a marketplace)
  a("com_payout_schedule", "Seller payouts", "When sellers are paid", "Sellers are paid weekly for delivered orders, 7 days after delivery, to the bank account on their seller account"),
  a("com_payout_holds", "Seller payouts", "A payout on hold", "A payout under review is checked by the seller support team; they contact the seller if anything is needed"),
  // What Alexis can see
  l("see_orders", "What Alexis can see", "Orders and delivery tracking", "on"),
  l("see_returns", "What Alexis can see", "Returns", "on"),
  l("see_vouchers", "What Alexis can see", "Vouchers and store credit", "on"),
  l("see_seller_payouts", "What Alexis can see", "Seller payouts", "on"),
  // Routing (the Routing page) and time saved (the Dashboard)
  a("route_orders_and_delivery", "Routing", "Team for: Orders and delivery", "Delivery team"),
  a("route_returns_and_refunds", "Routing", "Team for: Returns and refunds", "Returns team"),
  a("route_payments", "Routing", "Team for: Payments", "Payments team"),
  a("route_vouchers", "Routing", "Team for: Vouchers", "Customer support"),
  a("route_seller_payouts", "Routing", "Team for: Seller payouts", "Seller support team"),
  l("time_orders_and_delivery", "Time saved", "Staff handling time: orders and delivery", "5", "minutes"),
  l("time_returns_and_refunds", "Time saved", "Staff handling time: returns and refunds", "8", "minutes"),
  l("time_payments", "Time saved", "Staff handling time: payments", "7", "minutes"),
  l("time_vouchers", "Time saved", "Staff handling time: vouchers", "3", "minutes"),
  l("time_seller_payouts", "Time saved", "Staff handling time: seller payouts", "10", "minutes"),
];
