import type { Pack } from "./types.ts";
import { COMMERCE_RULES, FOOD_RULES, RIDES_RULES, SHOP_RULES } from "./commerceRules.ts";

// The online commerce pack (Dec 5, docs/EXPANSION.md Part C step 3; Tomi chose it third). Since Dec 9 (Tomi: "online commerce
// includes things like ride-hailing, e-commerce, food delivery") it has three business lines: shop (online shops and
// marketplaces), rides (ride-hailing) and food (food delivery); a client's tenants.lines picks its own (null: all of them).
// Its pieces: the Commerce Connector (lib/commerce/, public/openapi/commerce-connector-v1.yaml), the tools in
// lib/tools/commerce.ts, the rules in ./commerceRules.ts, Alexis's instructions in prompts/commerce.md plus one file per line,
// and the simulated records for sample clients (lib/commerce/simulated.ts, lib/commerce/seed.ts). The identity check asks for
// the email on the account in place of a date of birth. Shared by every line: the identity check, refunding a payment problem
// and partners' payouts (a seller's, a driver's, a courier's or a restaurant's).

const CATEGORY_BY_TOOL: Record<string, string> = {
  get_orders: "Orders and delivery", cancel_order: "Orders and delivery",
  start_return: "Returns and refunds", get_returns: "Returns and refunds",
  refund_payment: "Payments",
  get_vouchers: "Vouchers",
  get_seller_payouts: "Seller payouts",
  get_trips: "Trips and fares", refund_cancellation_fee: "Trips and fares",
  get_food_orders: "Food orders", cancel_food_order: "Food orders", refund_missing_items: "Food orders",
};

const AREA_BY_TRIGGER: Record<string, string> = {
  delivery_problem: "Orders and delivery", order_change_requested: "Orders and delivery",
  return_problem: "Returns and refunds", payment_problem: "Payments", voucher_problem: "Vouchers", payout_problem: "Seller payouts",
  fare_problem: "Trips and fares", lost_item: "Trips and fares", safety_incident: "Safety", food_problem: "Food orders",
};

const CATEGORY_BY_WORDS: [RegExp, string][] = [
  [/\b(unsafe|not safe|didn't feel safe|harass\w*|assault\w*|threaten\w*|dangerous driving|drunk)\b/i, "Safety"],
  [/\b(payout|paid out|seller|my store|my shop|my earnings|my restaurant)\b/i, "Seller payouts"],
  [/\b(charged twice|double charged|charged two|debited twice|payment failed|paid but)\b/i, "Payments"],
  [/\b(trip|ride|driver|fare|surge|cancellation fee|pickup|pick-up|left my|lost my)\b/i, "Trips and fares"],
  [/\b(food|meal|restaurant|missing item|spilled|spoiled|cold food|takeaway)\b/i, "Food orders"],
  [/\b(return|refund|exchange|faulty|broken|wrong size|wrong item)\b/i, "Returns and refunds"],
  [/\b(voucher|coupon|promo|discount code|store credit|gift card)\b/i, "Vouchers"],
  [/\b(order|delivery|delivered|courier|parcel|package|tracking|cancel|arrive|arrived|shipped)\b/i, "Orders and delivery"],
];

const CATEGORY_EXAMPLES: Record<string, string> = {
  "Orders and delivery": "where is my order, cancelling an order",
  "Returns and refunds": "returning an item, a refund's progress",
  Payments: "charged twice, paid but the order failed",
  Vouchers: "a voucher that didn't work, store credit",
  "Seller payouts": "a partner's payout: a seller, driver, courier or restaurant",
  "Trips and fares": "a fare higher than quoted, a cancellation fee, something left in a car",
  Safety: "someone who didn't feel safe on a trip or a delivery",
  "Food orders": "missing items, a late or wrong food order",
};

const DATA_KINDS = [
  { rule: "see_orders", label: "Orders and delivery tracking", tools: ["get_orders", "cancel_order", "refund_payment"] },
  { rule: "see_returns", label: "Returns", tools: ["get_returns", "start_return"] },
  { rule: "see_vouchers", label: "Vouchers and store credit", tools: ["get_vouchers"] },
  { rule: "see_seller_payouts", label: "Partner payouts", tools: ["get_seller_payouts"] },
  { rule: "see_trips", label: "Trips and fares", tools: ["get_trips", "refund_cancellation_fee"] },
  { rule: "see_food_orders", label: "Food orders", tools: ["get_food_orders", "cancel_food_order", "refund_missing_items"] },
];

export const COMMERCE_PACK: Pack = {
  useCase: "commerce",
  name: "Online commerce",
  tools: ["verify_shopper", "get_orders", "cancel_order", "start_return", "refund_payment", "get_returns", "get_vouchers", "get_seller_payouts",
    "get_trips", "refund_cancellation_fee", "get_food_orders", "cancel_food_order", "refund_missing_items"],
  staffTools: ["get_orders", "get_returns", "get_vouchers", "get_seller_payouts", "get_trips", "get_food_orders"],
  prompts: ["commerce.md"],
  lines: [
    { id: "shop", name: "Online shop or marketplace", tools: ["get_orders", "cancel_order", "start_return", "get_returns", "get_vouchers"], prompts: ["commerce-shop.md"], rules: SHOP_RULES },
    { id: "rides", name: "Ride-hailing", tools: ["get_trips", "refund_cancellation_fee"], prompts: ["commerce-rides.md"], rules: RIDES_RULES },
    { id: "food", name: "Food delivery", tools: ["get_food_orders", "cancel_food_order", "refund_missing_items"], prompts: ["commerce-food.md"], rules: FOOD_RULES },
  ],
  identityTool: "verify_shopper",
  identityLabel: "One of your order or trip numbers (or, for a partner, a payout number)",
  identitySecond: "email",
  roles: { full: "the account holder", limited: "information only (no changes)" },
  otherRoute: "sign in to their account on the website or app and contact support from there",
  rules: COMMERCE_RULES.map((r) => r.id),
  categoryByTool: CATEGORY_BY_TOOL,
  areaByTrigger: AREA_BY_TRIGGER,
  categoryByWords: CATEGORY_BY_WORDS,
  categoryExamples: CATEGORY_EXAMPLES,
  dataKinds: DATA_KINDS,
  connector: "Commerce Connector (public/openapi/commerce-connector-v1.yaml, lib/commerce/)",
};
