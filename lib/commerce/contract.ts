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
  /** shopper: buys from the shop. seller: sells through the marketplace and is paid out. */
  kind: "shopper" | "seller";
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
  refundPayment(customerId: string, orderId: string, req: ComActionRequest, idempotencyKey: string): Promise<ComActionResult>;
  listReturns(customerId: string): Promise<Return[]>;
  listVouchers(customerId: string): Promise<{ store_credit: string; currency: string; vouchers: Voucher[] }>;
  listPayouts(customerId: string): Promise<Payout[]>;
}
