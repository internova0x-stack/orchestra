// The Commerce Connector API, v1 (Dec 5, docs/EXPANSION.md Part C step 3): the online commerce pack's contract.
//
// Orkestra reads a shop's or marketplace's records and asks it to act through this one contract, as the Bank Connector does
// for banks (lib/bank/contract.ts). The shop (or its middleware) implements it once; Orkestra calls it over HTTPS
// (lib/commerce/http.ts). The simulated shop implements the same contract in-process (lib/commerce/simulated.ts) for sample
// clients only. The machine-readable version is public/openapi/commerce-connector-v1.yaml.
//
// v1 covers: the identity check, the customer, their orders with delivery tracking, cancelling an order before it ships,
// starting a return, refunding a duplicate charge or a failed order's payment, returns, vouchers and store credit, and a
// marketplace seller's payouts. Changing a delivery address, a refund outside these cases and lifting a payout hold are never
// done through it.
//
// Business lines (Dec 9, Tomi: "online commerce includes things like ride-hailing, e-commerce, food delivery"): a business runs
// one or more of shop (the above), rides (trips, fares, cancellation fees) and food (food orders from restaurants, missing
// items, cancelling before the restaurant accepts). A connector serves the methods of the lines its business runs. Partners
// (marketplace sellers, drivers, couriers, restaurants) are paid out through the same payouts. A trip's driver is named by
// first name and vehicle only; a driver's or courier's phone number never comes through it.
//
// Rules of the contract (as the Bank Connector's):
// - Every record belongs to a customer. Orkestra always passes the verified customer's id; the shop returns only theirs.
// - Card and account numbers never appear; a payment method is described in words ("card ending 4417" at most). An email
//   address the shop sends to comes back masked ("t•••@example.com").
// - Amounts are decimal strings in the currency's major unit ("500.00"); currencies are ISO 4217. Times are ISO 8601.
// - A review hold comes back as a flag only. The shop never sends Orkestra the reason.
// - Actions carry an Idempotency-Key header: the same key twice returns the first result.

export interface CustomerCheck {
  full_name: string;
  /** The email address on their account. */
  email: string;
  /** One of their order numbers (or, for a marketplace seller, one of their payout numbers), as they typed it. */
  order_number: string;
}

export interface ComCustomer {
  id: string;
  full_name: string;
  first_name: string;
  /** shopper: buys from the shop, rides or orders food. A partner is paid out: seller (sells through the marketplace),
   *  driver (drives for the ride service), courier (delivers food), restaurant (sells food through the service). */
  kind: "shopper" | "seller" | "driver" | "courier" | "restaurant";
  store_name: string | null;
  country: string;
  store_credit: string;
  currency: string;
}

export interface OrderItem { name: string; quantity: number; price: string; returnable: boolean }
export interface OrderEvent { at: string; text: string }

export interface Order {
  id: string;
  placed_at: string;
  status: "placed" | "packed" | "shipped" | "delivered" | "cancelled" | "returned";
  total: string;
  currency: string;
  /** How it was paid, in words ("card ending 4417", "EFT", "store credit"). */
  paid_with: string;
  /** paid; charged_twice (a duplicate charge to refund); failed (the order failed but the payment was taken); refunded. */
  payment_status: "paid" | "charged_twice" | "refunded" | "failed";
  /** The marketplace seller who sells it, or null for the shop's own stock. */
  seller: string | null;
  items: OrderItem[];
  carrier: string | null;
  tracking: string | null;
  /** The delivery estimate (the carrier's, never a promise). */
  estimate: string | null;
  delivered_at: string | null;
  /** The delivery's tracking events, newest first. */
  events: OrderEvent[];
  review_hold: boolean;
  refund_reference: string | null;
  cancel_reference: string | null;
}

export interface Return {
  id: string;
  order_id: string;
  status: "requested" | "label_sent" | "received" | "refunded" | "rejected";
  created_at: string;
  items: string[];
  refund_amount: string | null;
  currency: string;
}

export interface Voucher {
  code: string;
  kind: "amount" | "percent";
  value: string;
  currency: string | null;
  min_spend: string | null;
  expires: string | null;
  status: "active" | "used" | "expired";
}

export interface Payout {
  id: string;
  amount: string;
  currency: string;
  /** The sales it pays for, in words ("Sales 1 to 7 December"). */
  period: string;
  status: "scheduled" | "processing" | "paid" | "failed";
  due_date: string;
  paid_at: string | null;
  failure: string | null;
  review_hold: boolean;
}

/** A ride (the rides line). Amounts as everywhere; times ISO 8601. */
export interface Trip {
  id: string;
  requested_at: string;
  status: "driver_on_way" | "in_progress" | "completed" | "cancelled_by_rider" | "cancelled_by_driver";
  pickup: string;
  dropoff: string;
  /** The driver's first name and the vehicle, never their phone number. */
  driver: string | null;
  vehicle: string | null;
  /** The fare quoted when the trip was booked, and what was charged. */
  fare_estimate: string;
  fare: string;
  currency: string;
  /** Why the fare is what it is, line by line ("Base fare", "Waiting time, 12 minutes"). */
  fare_breakdown: { label: string; amount: string }[];
  paid_with: string;
  payment_status: "paid" | "charged_twice" | "refunded" | "failed";
  /** When the driver was due at the pickup, and when they arrived (null if they never did). */
  driver_due_at: string | null;
  driver_arrived_at: string | null;
  completed_at: string | null;
  cancelled_at: string | null;
  /** The fee charged for a cancellation, if any, and its refund once given. */
  cancellation_fee: string | null;
  fee_refund_reference: string | null;
  review_hold: boolean;
  refund_reference: string | null;
}

export interface FoodItem { name: string; quantity: number; price: string }

/** A food order (the food line). */
export interface FoodOrder {
  id: string;
  placed_at: string;
  /** placed: waiting for the restaurant to accept (can be cancelled); accepted and preparing: being made; picked_up: on its way. */
  status: "placed" | "accepted" | "preparing" | "picked_up" | "delivered" | "cancelled";
  restaurant: string;
  items: FoodItem[];
  delivery_fee: string;
  total: string;
  currency: string;
  paid_with: string;
  payment_status: "paid" | "charged_twice" | "refunded" | "failed";
  /** The courier's first name, never their phone number. */
  courier: string | null;
  /** The delivery estimate (the service's, never a promise). */
  estimate: string | null;
  delivered_at: string | null;
  events: OrderEvent[];
  /** Items already refunded as missing, and that refund's reference. */
  refunded_items: string[];
  missing_refund_reference: string | null;
  review_hold: boolean;
  refund_reference: string | null;
  cancel_reference: string | null;
}

export interface ComActionRequest {
  reference: string;
  requested_by: string;
  reason?: string | null;
}

export interface ComActionResult {
  accepted: boolean;
  shop_reference: string | null;
  status: string;
}

/** Everything Alexis reads from a shop and asks it to do. */
export interface CommerceConnector {
  verifyIdentity(check: CustomerCheck): Promise<{ customer_id: string | null }>;
  getCustomer(id: string): Promise<ComCustomer | null>;
  listOrders(customerId: string, q: { id?: string }): Promise<Order[]>;
  cancelOrder(customerId: string, orderId: string, req: ComActionRequest, idempotencyKey: string): Promise<ComActionResult>;
  startReturn(customerId: string, orderId: string, ret: { items: string[]; reason: string }, req: ComActionRequest, idempotencyKey: string): Promise<ComActionResult & { return_id?: string | null; label_sent_to?: string | null }>;
  /** A payment problem on an order, a trip or a food order (line: which kind of record the id is; a shop's order by default). */
  refundPayment(customerId: string, orderId: string, req: ComActionRequest, idempotencyKey: string, line?: Line): Promise<ComActionResult>;
  listReturns(customerId: string): Promise<Return[]>;
  listVouchers(customerId: string): Promise<{ store_credit: string; currency: string; vouchers: Voucher[] }>;
  listPayouts(customerId: string): Promise<Payout[]>;
  // The rides line.
  listTrips(customerId: string, q: { id?: string }): Promise<Trip[]>;
  refundCancellationFee(customerId: string, tripId: string, req: ComActionRequest, idempotencyKey: string): Promise<ComActionResult>;
  // The food line.
  listFoodOrders(customerId: string, q: { id?: string }): Promise<FoodOrder[]>;
  cancelFoodOrder(customerId: string, orderId: string, req: ComActionRequest, idempotencyKey: string): Promise<ComActionResult>;
  refundMissingItems(customerId: string, orderId: string, items: string[], req: ComActionRequest, idempotencyKey: string): Promise<ComActionResult & { amount?: string | null }>;
}

/** The business lines of online commerce (tenants.lines). */
export const LINES = ["shop", "rides", "food"] as const;
export type Line = (typeof LINES)[number];
/** A partner is paid out; everyone else is a customer of the business. */
export const PARTNER_KINDS = ["seller", "driver", "courier", "restaurant"] as const;
export const isPartner = (kind: string) => (PARTNER_KINDS as readonly string[]).includes(kind);
