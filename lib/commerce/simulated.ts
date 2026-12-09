import type { Sql } from "../db.ts";
import { tenantId } from "../tenant.ts";
import type { ComActionResult, ComCustomer, CommerceConnector, CustomerCheck, FoodOrder, Order, Payout, Return, Trip, Voucher } from "./contract.ts";

// The simulated shop behind the Commerce Connector API: the seeded com_* tables in this app's own database, one set per
// sample client (tenants.sample). Like a real shop it never sends card or account numbers.

const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const compact = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");
const str = (v: unknown) => (v == null ? null : String(v));
const up = (s: string) => s.trim().toUpperCase();
const done = (status: string, ref: string | null = null): ComActionResult => ({ accepted: true, shop_reference: ref, status });
const refused = (status: string): ComActionResult => ({ accepted: false, shop_reference: null, status });
const masked = (email: string) => { const [u, d] = email.split("@"); return `${u.charAt(0)}•••@${d}`; };

type TripRow = Omit<Trip, "requested_at" | "driver_due_at" | "driver_arrived_at" | "completed_at" | "cancelled_at"> & {
  requested_at: Date; driver_due_at: Date | null; driver_arrived_at: Date | null; completed_at: Date | null; cancelled_at: Date | null };
const TRIP_COLS = ["id", "requested_at", "status", "pickup", "dropoff", "driver", "vehicle", "fare_estimate", "fare", "currency", "fare_breakdown",
  "paid_with", "payment_status", "driver_due_at", "driver_arrived_at", "completed_at", "cancelled_at", "cancellation_fee", "fee_refund_reference",
  "review_hold", "refund_reference"];
const trip = (r: TripRow): Trip => ({ ...r, requested_at: iso(r.requested_at)!, driver_due_at: iso(r.driver_due_at), driver_arrived_at: iso(r.driver_arrived_at),
  completed_at: iso(r.completed_at), cancelled_at: iso(r.cancelled_at), fare_estimate: String(r.fare_estimate), fare: String(r.fare),
  cancellation_fee: str(r.cancellation_fee), fare_breakdown: r.fare_breakdown ?? [] });

type FoodRow = Omit<FoodOrder, "placed_at" | "estimate" | "delivered_at"> & { placed_at: Date; estimate: Date | null; delivered_at: Date | null };
const FOOD_COLS = ["id", "placed_at", "status", "restaurant", "items", "delivery_fee", "total", "currency", "paid_with", "payment_status", "courier",
  "estimate", "delivered_at", "events", "refunded_items", "missing_refund_reference", "review_hold", "refund_reference", "cancel_reference"];
const food = (r: FoodRow): FoodOrder => ({ ...r, placed_at: iso(r.placed_at)!, estimate: iso(r.estimate), delivered_at: iso(r.delivered_at),
  delivery_fee: String(r.delivery_fee), total: String(r.total), items: r.items ?? [], events: r.events ?? [], refunded_items: r.refunded_items ?? [] });

type OrderRow = Omit<Order, "placed_at" | "delivered_at" | "total" | "estimate"> & { placed_at: Date; delivered_at: Date | null; total: string; estimate: string | null };

export function simulatedShop(sql: Sql): CommerceConnector {
  const t = () => tenantId();
  const order = (r: OrderRow): Order => ({ ...r, placed_at: iso(r.placed_at)!, delivered_at: iso(r.delivered_at), total: String(r.total), items: r.items ?? [], events: r.events ?? [] });
  const ownOrder = async (customerId: string, orderId: string) => (await sql<OrderRow[]>`select id, placed_at, status, total::text as total, currency, paid_with,
      payment_status, seller, items, carrier, tracking, to_char(estimate, 'YYYY-MM-DD') as estimate, delivered_at, events, review_hold, refund_reference, cancel_reference
    from com_orders where tenant_id = ${t()} and customer_id = ${customerId} and upper(id) = ${up(orderId)}`)[0] ?? null;

  return {
    /** Full name, the email on the account, and one of their order numbers (a seller: one of their payout numbers). */
    async verifyIdentity(c: CustomerCheck) {
      const name = letters(c.full_name ?? "");
      const email = (c.email ?? "").trim().toLowerCase();
      const number = compact(c.order_number ?? "");
      if (!name || !email.includes("@") || number.length < 4) return { customer_id: null };
      const [row] = await sql<{ id: string; full_name: string }[]>`select id, full_name from com_customers where tenant_id = ${t()} and lower(email) = ${email}`;
      if (!row || letters(row.full_name) !== name) return { customer_id: null };
      const orders = await sql<{ id: string }[]>`select id from com_orders where tenant_id = ${t()} and customer_id = ${row.id}
        union all select id from com_trips where tenant_id = ${t()} and customer_id = ${row.id}
        union all select id from com_food_orders where tenant_id = ${t()} and customer_id = ${row.id}
        union all select id from com_payouts where tenant_id = ${t()} and seller_id = ${row.id}`;
      return { customer_id: orders.some((o) => compact(o.id) === number) ? row.id : null };
    },

    async getCustomer(id: string): Promise<ComCustomer | null> {
      const [r] = await sql<ComCustomer[]>`select id, full_name, first_name, kind, store_name, country, store_credit::text as store_credit, currency
        from com_customers where tenant_id = ${t()} and id = ${id}`;
      return r ?? null;
    },

    async listOrders(customerId, q) {
      const rows = await sql<OrderRow[]>`select id, placed_at, status, total::text as total, currency, paid_with, payment_status, seller, items, carrier, tracking,
          to_char(estimate, 'YYYY-MM-DD') as estimate, delivered_at, events, review_hold, refund_reference, cancel_reference
        from com_orders where tenant_id = ${t()} and customer_id = ${customerId} ${q.id ? sql`and upper(id) = ${up(q.id)}` : sql``}
        order by placed_at desc limit 10`;
      return rows.map(order);
    },

    async cancelOrder(customerId, orderId, req) {
      const o = await ownOrder(customerId, orderId);
      if (!o) return refused("not_found");
      if (o.cancel_reference) return done("already_cancelled", o.cancel_reference);
      if (!["placed", "packed"].includes(o.status)) return refused(o.status);
      await sql`update com_orders set status = 'cancelled', payment_status = 'refunded', cancel_reference = ${req.reference}, refund_reference = ${req.reference},
        events = ${sql.json([{ at: new Date().toISOString(), text: "Cancelled at the customer's request; refunded the way it was paid" }, ...(o.events ?? [])] as never)}
        where tenant_id = ${t()} and id = ${o.id}`;
      return done("cancelled", req.reference);
    },

    async startReturn(customerId, orderId, ret, req) {
      const o = await ownOrder(customerId, orderId);
      if (!o) return refused("not_found");
      if (o.status !== "delivered") return refused(o.status);
      const items = (o.items ?? []).filter((i) => ret.items.some((n) => letters(n) === letters(i.name)));
      if (!items.length) return refused("no_such_item");
      if (items.some((i) => !i.returnable)) return refused("not_returnable");
      const [{ seq }] = await sql<{ seq: string }[]>`select nextval('com_return_seq')::text as seq`;
      const id = `RET-${seq}`;
      const amount = items.reduce((n, i) => n + Number(i.price) * i.quantity, 0);
      await sql`insert into com_returns (tenant_id, id, order_id, customer_id, status, created_at, items, reason, refund_amount, currency, reference)
        values (${t()}, ${id}, ${o.id}, ${customerId}, 'label_sent', now(), ${items.map((i) => i.name)}, ${ret.reason}, ${amount}, ${o.currency}, ${req.reference})`;
      const [c] = await sql<{ email: string }[]>`select email from com_customers where tenant_id = ${t()} and id = ${customerId}`;
      return { ...done("label_sent", req.reference), return_id: id, label_sent_to: c ? masked(c.email) : null };
    },

    async refundPayment(customerId, orderId, req, _key, line = "shop") {
      if (line !== "shop") {
        const table = line === "rides" ? "com_trips" : "com_food_orders";
        const [r] = await sql<{ id: string; payment_status: string; refund_reference: string | null }[]>`select id, payment_status, refund_reference
          from ${sql(table)} where tenant_id = ${t()} and customer_id = ${customerId} and upper(id) = ${up(orderId)}`;
        if (!r) return refused("not_found");
        if (r.refund_reference) return done("already_refunded", r.refund_reference);
        if (!["charged_twice", "failed"].includes(r.payment_status)) return refused(r.payment_status);
        await sql`update ${sql(table)} set payment_status = ${r.payment_status === "charged_twice" ? "paid" : "refunded"}, refund_reference = ${req.reference}
          where tenant_id = ${t()} and id = ${r.id}`;
        return done("refunded", req.reference);
      }
      const o = await ownOrder(customerId, orderId);
      if (!o) return refused("not_found");
      if (o.refund_reference) return done("already_refunded", o.refund_reference);
      if (!["charged_twice", "failed"].includes(o.payment_status)) return refused(o.payment_status);
      await sql`update com_orders set payment_status = ${o.payment_status === "charged_twice" ? "paid" : "refunded"}, refund_reference = ${req.reference}
        where tenant_id = ${t()} and id = ${o.id}`;
      return done("refunded", req.reference);
    },

    async listReturns(customerId): Promise<Return[]> {
      const rows = await sql<(Omit<Return, "created_at" | "refund_amount"> & { created_at: Date; refund_amount: string | null })[]>`
        select id, order_id, status, created_at, items, refund_amount::text as refund_amount, currency
        from com_returns where tenant_id = ${t()} and customer_id = ${customerId} order by created_at desc limit 10`;
      return rows.map((r) => ({ ...r, created_at: iso(r.created_at)!, refund_amount: str(r.refund_amount) }));
    },

    async listVouchers(customerId) {
      const [c] = await sql<{ store_credit: string; currency: string }[]>`select store_credit::text as store_credit, currency from com_customers where tenant_id = ${t()} and id = ${customerId}`;
      const vouchers = await sql<Voucher[]>`select code, kind, value::text as value, currency, min_spend::text as min_spend, to_char(expires, 'YYYY-MM-DD') as expires, status
        from com_vouchers where tenant_id = ${t()} and customer_id = ${customerId} order by code`;
      return { store_credit: c?.store_credit ?? "0", currency: c?.currency ?? "", vouchers: [...vouchers] };
    },

    async listPayouts(customerId): Promise<Payout[]> {
      const rows = await sql<(Omit<Payout, "paid_at" | "amount"> & { paid_at: Date | null; amount: string })[]>`
        select id, amount::text as amount, currency, period, status, to_char(due_date, 'YYYY-MM-DD') as due_date, paid_at, failure, review_hold
        from com_payouts where tenant_id = ${t()} and seller_id = ${customerId} order by due_date desc limit 10`;
      return rows.map((r) => ({ ...r, paid_at: iso(r.paid_at) }));
    },

    async listTrips(customerId, q) {
      const rows = await sql<TripRow[]>`select ${sql(TRIP_COLS)} from com_trips
        where tenant_id = ${t()} and customer_id = ${customerId} ${q.id ? sql`and upper(id) = ${up(q.id)}` : sql``} order by requested_at desc limit 10`;
      return rows.map(trip);
    },

    async refundCancellationFee(customerId, tripId, req) {
      const [r] = await sql<TripRow[]>`select ${sql(TRIP_COLS)} from com_trips where tenant_id = ${t()} and customer_id = ${customerId} and upper(id) = ${up(tripId)}`;
      if (!r) return refused("not_found");
      if (r.fee_refund_reference) return done("already_refunded", r.fee_refund_reference);
      if (r.cancellation_fee == null || Number(r.cancellation_fee) <= 0) return refused("no_fee");
      await sql`update com_trips set fee_refund_reference = ${req.reference} where tenant_id = ${t()} and id = ${r.id}`;
      return done("refunded", req.reference);
    },

    async listFoodOrders(customerId, q) {
      const rows = await sql<FoodRow[]>`select ${sql(FOOD_COLS)} from com_food_orders
        where tenant_id = ${t()} and customer_id = ${customerId} ${q.id ? sql`and upper(id) = ${up(q.id)}` : sql``} order by placed_at desc limit 10`;
      return rows.map(food);
    },

    async cancelFoodOrder(customerId, orderId, req) {
      const [o] = await sql<FoodRow[]>`select ${sql(FOOD_COLS)} from com_food_orders where tenant_id = ${t()} and customer_id = ${customerId} and upper(id) = ${up(orderId)}`;
      if (!o) return refused("not_found");
      if (o.cancel_reference) return done("already_cancelled", o.cancel_reference);
      if (o.status !== "placed") return refused(o.status);
      await sql`update com_food_orders set status = 'cancelled', payment_status = 'refunded', cancel_reference = ${req.reference}, refund_reference = ${req.reference},
        events = ${sql.json([{ at: new Date().toISOString(), text: "Cancelled before the restaurant accepted it; refunded the way it was paid" }, ...(o.events ?? [])] as never)}
        where tenant_id = ${t()} and id = ${o.id}`;
      return done("cancelled", req.reference);
    },

    async refundMissingItems(customerId, orderId, items, req) {
      const [o] = await sql<FoodRow[]>`select ${sql(FOOD_COLS)} from com_food_orders where tenant_id = ${t()} and customer_id = ${customerId} and upper(id) = ${up(orderId)}`;
      if (!o) return refused("not_found");
      if (o.missing_refund_reference) return done("already_refunded", o.missing_refund_reference);
      if (o.status !== "delivered") return refused(o.status);
      const chosen = (o.items ?? []).filter((i) => items.some((n) => letters(n) === letters(i.name)));
      if (!chosen.length) return refused("no_such_item");
      const amount = chosen.reduce((n, i) => n + Number(i.price) * i.quantity, 0);
      await sql`update com_food_orders set refunded_items = ${chosen.map((i) => i.name)}, missing_refund_reference = ${req.reference}
        where tenant_id = ${t()} and id = ${o.id}`;
      return { ...done("refunded", req.reference), amount: amount.toFixed(2) };
    },
  };
}
