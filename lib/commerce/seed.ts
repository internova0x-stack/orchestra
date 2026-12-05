import type { Sql } from "../db.ts";
import { withTenant } from "../tenant.ts";

// The simulated shop's sample records (Dec 5, docs/EXPANSION.md Part C step 3): a South African online store and
// marketplace, with invented customers and a marketplace seller. Dates are relative to now so the demo always looks
// current. Prices are sample values. Seeded for a sample client only (tenants.sample); seeding again replaces its records.
//
// Who is who (identity check: full name, the email on the account, and one of their order numbers; a seller: a payout number):
// - Thandi Mokoena, thandi.mokoena@example.com: ORD-10421 shipped, due tomorrow (tracking); ORD-10433 being packed (can be
//   cancelled); ORD-10388 delivered 10 days ago: trainers (returnable) and earphones (opened, final sale: not returnable).
// - Pieter van der Merwe, pieter.vdm@example.com: ORD-10402 charged twice (the duplicate can be refunded); ORD-10415 six
//   days past its delivery estimate, still in transit; ORD-10350 delivered 40 days ago (past the return window).
// - Lerato Dlamini, lerato.dlamini@example.com: ORD-10440, a R8,999 television delivered 3 days ago (a refund above the
//   cap: the team decides); ORD-10399 on a review hold; a voucher and R150 store credit.
// - Sipho Ndlovu, sipho@ndlovucrafts.example.com: sells as Ndlovu Crafts on the marketplace; payouts PO-551 paid, PO-552
//   processing, PO-553 on a review hold.

export async function seedShop(sql: Sql, tenant: string, now = new Date()) {
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const ev = (days: number, text: string) => ({ at: ago(days).toISOString(), text });
  const item = (name: string, price: string, returnable = true, quantity = 1) => ({ name, quantity, price, returnable });
  await withTenant(tenant, async () => {
    for (const t of ["com_payouts", "com_vouchers", "com_returns", "com_orders", "com_customers"]) await sql`delete from ${sql(t)} where tenant_id = ${tenant}`;
    await sql`insert into com_customers ${sql([
      { tenant_id: tenant, id: "SC-1", full_name: "Thandi Mokoena", first_name: "Thandi", email: "thandi.mokoena@example.com", country: "ZA", kind: "shopper", store_name: null, store_credit: "0", currency: "ZAR" },
      { tenant_id: tenant, id: "SC-2", full_name: "Pieter van der Merwe", first_name: "Pieter", email: "pieter.vdm@example.com", country: "ZA", kind: "shopper", store_name: null, store_credit: "0", currency: "ZAR" },
      { tenant_id: tenant, id: "SC-3", full_name: "Lerato Dlamini", first_name: "Lerato", email: "lerato.dlamini@example.com", country: "ZA", kind: "shopper", store_name: null, store_credit: "150", currency: "ZAR" },
      { tenant_id: tenant, id: "SC-4", full_name: "Sipho Ndlovu", first_name: "Sipho", email: "sipho@ndlovucrafts.example.com", country: "ZA", kind: "seller", store_name: "Ndlovu Crafts", store_credit: "0", currency: "ZAR" },
    ])}`;
    const o = (r: Record<string, unknown>) => ({ seller: null, carrier: null, tracking: null, estimate: null, delivered_at: null, review_hold: false, refund_reference: null, cancel_reference: null, ...r,
      items: sql.json(r.items as never), events: sql.json((r.events ?? []) as never) });
    const orders = [
      o({ id: "ORD-10421", customer_id: "SC-1", placed_at: ago(3), status: "shipped", total: "1499", currency: "ZAR", paid_with: "card ending 4417", payment_status: "paid",
        items: [item("Rain jacket, navy, M", "1499")], carrier: "Courier", tracking: "CX88214410ZA", estimate: day(1),
        events: [ev(0.3, "Out of the Johannesburg hub, on the way to the delivery depot"), ev(1.5, "Collected by the courier"), ev(2, "Packed")] }),
      o({ id: "ORD-10433", customer_id: "SC-1", placed_at: ago(0.2), status: "packed", total: "649", currency: "ZAR", paid_with: "card ending 4417", payment_status: "paid",
        items: [item("Ceramic mugs, set of 4", "649")], events: [ev(0.1, "Being packed")] }),
      o({ id: "ORD-10388", customer_id: "SC-1", placed_at: ago(14), status: "delivered", total: "2398", currency: "ZAR", paid_with: "EFT", payment_status: "paid",
        items: [item("Running trainers, size 6", "1799"), item("Wireless earphones (opened: final sale)", "599", false)], carrier: "Courier", tracking: "CX87993102ZA",
        delivered_at: ago(10), events: [ev(10, "Delivered, signed for by T Mokoena"), ev(11, "Out for delivery")] }),
      o({ id: "ORD-10402", customer_id: "SC-2", placed_at: ago(4), status: "shipped", total: "1249", currency: "ZAR", paid_with: "card ending 9031", payment_status: "charged_twice",
        items: [item("Braai tool set", "1249")], carrier: "Courier", tracking: "CX88100457ZA", estimate: day(2), events: [ev(2, "Collected by the courier")] }),
      o({ id: "ORD-10415", customer_id: "SC-2", placed_at: ago(12), status: "shipped", total: "3150", currency: "ZAR", paid_with: "card ending 9031", payment_status: "paid",
        items: [item("Camping chair", "1050", true, 3)], carrier: "Courier", tracking: "CX88003219ZA", estimate: day(-6),
        events: [ev(7, "In transit to the Gqeberha depot"), ev(9, "Collected by the courier")] }),
      o({ id: "ORD-10350", customer_id: "SC-2", placed_at: ago(45), status: "delivered", total: "899", currency: "ZAR", paid_with: "card ending 9031", payment_status: "paid",
        items: [item("Desk lamp", "899")], carrier: "Courier", tracking: "CX86120044ZA", delivered_at: ago(40), events: [ev(40, "Delivered")] }),
      o({ id: "ORD-10440", customer_id: "SC-3", placed_at: ago(6), status: "delivered", total: "8999", currency: "ZAR", paid_with: "card ending 2280", payment_status: "paid",
        items: [item("55-inch television", "8999")], carrier: "Courier", tracking: "CX88301777ZA", delivered_at: ago(3), events: [ev(3, "Delivered, signed for by L Dlamini")], seller: null }),
      o({ id: "ORD-10399", customer_id: "SC-3", placed_at: ago(9), status: "placed", total: "5400", currency: "ZAR", paid_with: "card ending 2280", payment_status: "paid",
        items: [item("Gift cards, R1,800", "1800", false, 3)], review_hold: true }),
      o({ id: "ORD-10427", customer_id: "SC-3", placed_at: ago(2), status: "shipped", total: "720", currency: "ZAR", paid_with: "store credit and card ending 2280", payment_status: "paid",
        items: [item("Hand-woven basket", "720")], seller: "Ndlovu Crafts", carrier: "Courier", tracking: "CX88250090ZA", estimate: day(3), events: [ev(1, "Collected by the courier from the seller")] }),
    ];
    await sql`insert into com_orders ${sql(orders.map((r) => ({ tenant_id: tenant, ...r })))}`;
    await sql`insert into com_returns ${sql([
      { tenant_id: tenant, id: "RET-480", order_id: "ORD-10350", customer_id: "SC-2", status: "refunded", created_at: ago(38), items: ["Desk lamp"], reason: "Arrived scratched", refund_amount: "899", currency: "ZAR", reference: null },
    ])}`;
    await sql`insert into com_vouchers ${sql([
      { tenant_id: tenant, code: "WELCOME10", customer_id: "SC-3", kind: "percent", value: "10", currency: null, min_spend: "500", expires: day(-20), status: "expired" },
      { tenant_id: tenant, code: "LOYAL200", customer_id: "SC-3", kind: "amount", value: "200", currency: "ZAR", min_spend: "1000", expires: day(25), status: "active" },
    ])}`;
    await sql`insert into com_payouts ${sql([
      { tenant_id: tenant, id: "PO-551", seller_id: "SC-4", amount: "4380", currency: "ZAR", period: "Sales in the week before last", status: "paid", due_date: day(-7), paid_at: ago(7), failure: null, review_hold: false },
      { tenant_id: tenant, id: "PO-552", seller_id: "SC-4", amount: "3615", currency: "ZAR", period: "Sales last week", status: "processing", due_date: day(1), paid_at: null, failure: null, review_hold: false },
      { tenant_id: tenant, id: "PO-553", seller_id: "SC-4", amount: "12900", currency: "ZAR", period: "A bulk order last week", status: "scheduled", due_date: day(1), paid_at: null, failure: null, review_hold: true },
    ])}`;
  });
}
