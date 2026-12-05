import type { Sql } from "../db.ts";
import { tenantId } from "../tenant.ts";
import type { ComActionResult, ComCustomer, CommerceConnector, CustomerCheck, Order, Payout, Return, Voucher } from "./contract.ts";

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

    async refundPayment(customerId, orderId, req) {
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
  };
}
