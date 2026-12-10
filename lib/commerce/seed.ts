import type { Sql } from "../db.ts";
import { withTenant } from "../tenant.ts";
import type { Market } from "../rules.ts";
import { sampleLocale } from "../sampleLocale.ts";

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
// A signed-up company in another market gets the same people and situations in its own country and money (lib/sampleLocale.ts).

export async function seedShop(sql: Sql, tenant: string, now = new Date(), market?: Market | null, clear = true) {
  const L = sampleLocale("commerce", market), m = L.m;
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000);
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const ev = (days: number, text: string) => ({ at: ago(days).toISOString(), text });
  const item = (name: string, price: string, returnable = true, quantity = 1) => ({ name, quantity, price: m(price), returnable });
  const sum = (items: { price: string; quantity: number }[]) => { const t = Math.round(items.reduce((n, i) => n + Number(i.price) * i.quantity, 0) * 100) / 100; return Number.isInteger(t) ? String(t) : t.toFixed(2); };
  const track = (code: string) => code.replace(/ZA$/, L.iso);
  await withTenant(tenant, async () => {
    if (clear) await clearShop(sql, tenant);
    await sql`insert into com_customers ${sql(L.t([
      { tenant_id: tenant, id: "SC-1", full_name: "Thandi Mokoena", first_name: "Thandi", email: "thandi.mokoena@example.com", country: L.country, kind: "shopper", store_name: null, store_credit: m("0"), currency: L.currency },
      { tenant_id: tenant, id: "SC-2", full_name: "Pieter van der Merwe", first_name: "Pieter", email: "pieter.vdm@example.com", country: L.country, kind: "shopper", store_name: null, store_credit: m("0"), currency: L.currency },
      { tenant_id: tenant, id: "SC-3", full_name: "Lerato Dlamini", first_name: "Lerato", email: "lerato.dlamini@example.com", country: L.country, kind: "shopper", store_name: null, store_credit: m("150"), currency: L.currency },
      { tenant_id: tenant, id: "SC-4", full_name: "Sipho Ndlovu", first_name: "Sipho", email: "sipho@ndlovucrafts.example.com", country: L.country, kind: "seller", store_name: "Ndlovu Crafts", store_credit: m("0"), currency: L.currency },
    ]))}`;
    // An order's total is the sum of its items, in the market's money.
    const o = (r: Record<string, unknown>) => ({ seller: null, carrier: null, estimate: null, delivered_at: null, review_hold: false, refund_reference: null, cancel_reference: null, ...L.t(r),
      total: sum(r.items as never), tracking: r.tracking ? track(r.tracking as string) : null, items: sql.json(L.t(r.items) as never), events: sql.json(L.t(r.events ?? []) as never) });
    const orders = [
      o({ id: "ORD-10421", customer_id: "SC-1", placed_at: ago(3), status: "shipped", currency: L.currency, paid_with: "card ending 4417", payment_status: "paid",
        items: [item("Rain jacket, navy, M", "1499")], carrier: "Courier", tracking: "CX88214410ZA", estimate: day(1),
        events: [ev(0.3, "Out of the Johannesburg hub, on the way to the delivery depot"), ev(1.5, "Collected by the courier"), ev(2, "Packed")] }),
      o({ id: "ORD-10433", customer_id: "SC-1", placed_at: ago(0.2), status: "packed", currency: L.currency, paid_with: "card ending 4417", payment_status: "paid",
        items: [item("Ceramic mugs, set of 4", "649")], events: [ev(0.1, "Being packed")] }),
      o({ id: "ORD-10388", customer_id: "SC-1", placed_at: ago(14), status: "delivered", currency: L.currency, paid_with: "EFT", payment_status: "paid",
        items: [item("Running trainers, size 6", "1799"), item("Wireless earphones (opened: final sale)", "599", false)], carrier: "Courier", tracking: "CX87993102ZA",
        delivered_at: ago(10), events: [ev(10, "Delivered, signed for by T Mokoena"), ev(11, "Out for delivery")] }),
      o({ id: "ORD-10402", customer_id: "SC-2", placed_at: ago(4), status: "shipped", currency: L.currency, paid_with: "card ending 9031", payment_status: "charged_twice",
        items: [item("Braai tool set", "1249")], carrier: "Courier", tracking: "CX88100457ZA", estimate: day(2), events: [ev(2, "Collected by the courier")] }),
      o({ id: "ORD-10415", customer_id: "SC-2", placed_at: ago(12), status: "shipped", currency: L.currency, paid_with: "card ending 9031", payment_status: "paid",
        items: [item("Camping chair", "1050", true, 3)], carrier: "Courier", tracking: "CX88003219ZA", estimate: day(-6),
        events: [ev(7, "In transit to the Gqeberha depot"), ev(9, "Collected by the courier")] }),
      o({ id: "ORD-10350", customer_id: "SC-2", placed_at: ago(45), status: "delivered", currency: L.currency, paid_with: "card ending 9031", payment_status: "paid",
        items: [item("Desk lamp", "899")], carrier: "Courier", tracking: "CX86120044ZA", delivered_at: ago(40), events: [ev(40, "Delivered")] }),
      o({ id: "ORD-10440", customer_id: "SC-3", placed_at: ago(6), status: "delivered", currency: L.currency, paid_with: "card ending 2280", payment_status: "paid",
        items: [item("55-inch television", "8999")], carrier: "Courier", tracking: "CX88301777ZA", delivered_at: ago(3), events: [ev(3, "Delivered, signed for by L Dlamini")], seller: null }),
      o({ id: "ORD-10399", customer_id: "SC-3", placed_at: ago(9), status: "placed", currency: L.currency, paid_with: "card ending 2280", payment_status: "paid",
        items: [item(`Gift cards, ${L.money(1800)}`, "1800", false, 3)], review_hold: true }),
      o({ id: "ORD-10427", customer_id: "SC-3", placed_at: ago(2), status: "shipped", currency: L.currency, paid_with: "store credit and card ending 2280", payment_status: "paid",
        items: [item("Hand-woven basket", "720")], seller: "Ndlovu Crafts", carrier: "Courier", tracking: "CX88250090ZA", estimate: day(3), events: [ev(1, "Collected by the courier from the seller")] }),
    ];
    await sql`insert into com_orders ${sql(orders.map((r) => ({ tenant_id: tenant, ...r })))}`;
    await sql`insert into com_returns ${sql(L.t([
      { tenant_id: tenant, id: "RET-480", order_id: "ORD-10350", customer_id: "SC-2", status: "refunded", created_at: ago(38), items: ["Desk lamp"], reason: "Arrived scratched", refund_amount: m("899"), currency: L.currency, reference: null },
    ]))}`;
    await sql`insert into com_vouchers ${sql(L.t([
      { tenant_id: tenant, code: "WELCOME10", customer_id: "SC-3", kind: "percent", value: "10", currency: null, min_spend: m("500"), expires: day(-20), status: "expired" },
      { tenant_id: tenant, code: "LOYAL200", customer_id: "SC-3", kind: "amount", value: m("200"), currency: L.currency, min_spend: m("1000"), expires: day(25), status: "active" },
    ]))}`;
    await sql`insert into com_payouts ${sql(L.t([
      { tenant_id: tenant, id: "PO-551", seller_id: "SC-4", amount: m("4380"), currency: L.currency, period: "Sales in the week before last", status: "paid", due_date: day(-7), paid_at: ago(7), failure: null, review_hold: false },
      { tenant_id: tenant, id: "PO-552", seller_id: "SC-4", amount: m("3615"), currency: L.currency, period: "Sales last week", status: "processing", due_date: day(1), paid_at: null, failure: null, review_hold: false },
      { tenant_id: tenant, id: "PO-553", seller_id: "SC-4", amount: m("12900"), currency: L.currency, period: "A bulk order last week", status: "scheduled", due_date: day(1), paid_at: null, failure: null, review_hold: true },
    ]))}`;
  });
}

const SAMPLE_TABLES = ["com_payouts", "com_vouchers", "com_returns", "com_orders", "com_trips", "com_food_orders", "com_customers"];
async function clearShop(sql: Sql, tenant: string) {
  for (const t of SAMPLE_TABLES) await sql`delete from ${sql(t)} where tenant_id = ${tenant}`;
}

// Demo rides (Dec 9, Tomi: online commerce includes ride-hailing): a ride service in Lagos, with invented riders and a driver.
// Fares are sample values. Identity: full name, the email on the account and one of their trip numbers (a driver: a payout).
// - Chidi Okeke, chidi.okeke@example.com: TRP-5501 yesterday cost ₦7,850 against a ₦5,200 estimate (12 minutes' waiting and a
//   toll, in the fare breakdown); TRP-5512 today, cancelled by him after the driver was 12 minutes late: its ₦1,000
//   cancellation fee can be refunded.
// - Amaka Eze, amaka.eze@example.com: TRP-5488 two days ago (she left something in the car: the team); TRP-5520 charged twice
//   (the duplicate can be refunded); TRP-5475, cancelled after the driver arrived on time: the fee stands.
// - Ngozi Adebayo, ngozi.adebayo@example.com: TRP-5530, an airport trip at ₦38,500 against a ₦21,000 estimate (a fare review:
//   the team); TRP-5531 on a review hold.
// - Tunde Bakare, tunde.bakare@example.com: drives for the service; payouts DP-301 paid, DP-302 being paid, DP-303 on a review hold.
export async function seedRides(sql: Sql, tenant: string, now = new Date(), market?: Market | null, clear = true) {
  const L = sampleLocale("rides", market), m = L.m;
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const H = 60, D = 1440;
  const fare = (...lines: [string, number][]) => sql.json(L.t(lines.map(([label, amount]) => ({ label, amount: Number(m(amount)).toFixed(2) }))) as never);
  const trip = (r: Record<string, unknown>) => ({ currency: L.currency, payment_status: "paid", driver_due_at: null, driver_arrived_at: null,
    completed_at: null, cancelled_at: null, cancellation_fee: null, fee_refund_reference: null, review_hold: false, refund_reference: null, ...L.t(r),
    fare_estimate: m(r.fare_estimate as string), fare: m(r.fare as string), ...(r.cancellation_fee ? { cancellation_fee: m(r.cancellation_fee as string) } : {}), fare_breakdown: r.fare_breakdown as never });
  await withTenant(tenant, async () => {
    if (clear) await clearShop(sql, tenant);
    await sql`insert into com_customers ${sql(L.t([
      { tenant_id: tenant, id: "RC-1", full_name: "Chidi Okeke", first_name: "Chidi", email: "chidi.okeke@example.com", country: "NG", kind: "shopper", store_name: null, store_credit: "0", currency: "NGN" },
      { tenant_id: tenant, id: "RC-2", full_name: "Amaka Eze", first_name: "Amaka", email: "amaka.eze@example.com", country: "NG", kind: "shopper", store_name: null, store_credit: "0", currency: "NGN" },
      { tenant_id: tenant, id: "RC-3", full_name: "Ngozi Adebayo", first_name: "Ngozi", email: "ngozi.adebayo@example.com", country: "NG", kind: "shopper", store_name: null, store_credit: "0", currency: "NGN" },
      { tenant_id: tenant, id: "RC-4", full_name: "Tunde Bakare", first_name: "Tunde", email: "tunde.bakare@example.com", country: "NG", kind: "driver", store_name: null, store_credit: "0", currency: "NGN" },
    ]).map((c) => ({ ...c, country: L.country, currency: L.currency })))}`;
    await sql`insert into com_trips ${sql([
      trip({ id: "TRP-5501", customer_id: "RC-1", requested_at: ago(D + 3 * H), status: "completed", pickup: "Admiralty Way, Lekki Phase 1", dropoff: "Isaac John Street, Ikeja GRA",
        driver: "Emeka", vehicle: "Toyota Corolla, grey", fare_estimate: "5200", fare: "7850", paid_with: "card ending 3318",
        fare_breakdown: fare(["Base fare", 600], ["Distance, 24.1 km", 3620], ["Time, 58 minutes", 2030], ["Waiting at pickup, 12 minutes", 1100], ["Toll, Lekki-Ikoyi Link Bridge", 500]),
        driver_due_at: ago(D + 3 * H - 7), driver_arrived_at: ago(D + 3 * H - 8), completed_at: ago(D + 3 * H - 80) }),
      trip({ id: "TRP-5512", customer_id: "RC-1", requested_at: ago(70), status: "cancelled_by_rider", pickup: "Ozumba Mbadiwe Avenue, Victoria Island", dropoff: "Herbert Macaulay Way, Yaba",
        driver: "Sola", vehicle: "Honda Accord, black", fare_estimate: "4100", fare: "1000", paid_with: "card ending 3318",
        fare_breakdown: fare(["Cancellation fee", 1000]), driver_due_at: ago(64), driver_arrived_at: null, cancelled_at: ago(52), cancellation_fee: "1000" }),
      trip({ id: "TRP-5488", customer_id: "RC-2", requested_at: ago(2 * D + 5 * H), status: "completed", pickup: "Adeola Odeku Street, Victoria Island", dropoff: "Commercial Avenue, Yaba",
        driver: "Ibrahim", vehicle: "Kia Rio, white", fare_estimate: "4600", fare: "4600", paid_with: "cash",
        fare_breakdown: fare(["Base fare", 600], ["Distance, 11.8 km", 2950], ["Time, 35 minutes", 1050]), driver_due_at: ago(2 * D + 5 * H - 5), driver_arrived_at: ago(2 * D + 5 * H - 4), completed_at: ago(2 * D + 5 * H - 40) }),
      trip({ id: "TRP-5520", customer_id: "RC-2", requested_at: ago(3 * D + 2 * H), status: "completed", pickup: "Bode Thomas Street, Surulere", dropoff: "Awolowo Road, Ikoyi",
        driver: "Kunle", vehicle: "Toyota Camry, blue", fare_estimate: "4300", fare: "4300", paid_with: "card ending 7720", payment_status: "charged_twice",
        fare_breakdown: fare(["Base fare", 600], ["Distance, 13.5 km", 2700], ["Time, 33 minutes", 1000]), driver_due_at: ago(3 * D + 2 * H - 6), driver_arrived_at: ago(3 * D + 2 * H - 6), completed_at: ago(3 * D + 2 * H - 40) }),
      trip({ id: "TRP-5475", customer_id: "RC-2", requested_at: ago(5 * D), status: "cancelled_by_rider", pickup: "Allen Avenue, Ikeja", dropoff: "Marina, Lagos Island",
        driver: "Tayo", vehicle: "Toyota Corolla, silver", fare_estimate: "6200", fare: "1000", paid_with: "card ending 7720",
        fare_breakdown: fare(["Cancellation fee", 1000]), driver_due_at: ago(5 * D - 5), driver_arrived_at: ago(5 * D - 4), cancelled_at: ago(5 * D - 11), cancellation_fee: "1000" }),
      trip({ id: "TRP-5530", customer_id: "RC-3", requested_at: ago(D + 9 * H), status: "completed", pickup: "Murtala Muhammed International Airport", dropoff: "Bourdillon Road, Ikoyi",
        driver: "Chinedu", vehicle: "Toyota Highlander, black", fare_estimate: "21000", fare: "38500", paid_with: "card ending 0457",
        fare_breakdown: fare(["Base fare", 1500], ["Distance, 31.2 km", 9360], ["Time, 2 hours 25 minutes", 8700], ["Airport pickup", 2500], ["Busy-time pricing, 1.6 ×", 16440]),
        driver_due_at: ago(D + 9 * H - 10), driver_arrived_at: ago(D + 9 * H - 12), completed_at: ago(D + 9 * H - 160) }),
      trip({ id: "TRP-5531", customer_id: "RC-3", requested_at: ago(6 * H), status: "completed", pickup: "Ajose Adeogun Street, Victoria Island", dropoff: "Admiralty Way, Lekki Phase 1",
        driver: "Musa", vehicle: "Hyundai Elantra, white", fare_estimate: "3900", fare: "3900", paid_with: "card ending 0457", review_hold: true,
        fare_breakdown: fare(["Base fare", 600], ["Distance, 9.4 km", 2350], ["Time, 32 minutes", 950]), completed_at: ago(6 * H - 40) }),
    ].map((r) => ({ tenant_id: tenant, ...r })))}`;
    await sql`insert into com_payouts ${sql(L.t([
      { tenant_id: tenant, id: "DP-301", seller_id: "RC-4", amount: "86400", currency: "NGN", period: "Trips in the week before last", status: "paid", due_date: day(-7), paid_at: new Date(now.getTime() - 7 * 86_400_000), failure: null, review_hold: false },
      { tenant_id: tenant, id: "DP-302", seller_id: "RC-4", amount: "92150", currency: "NGN", period: "Trips last week", status: "processing", due_date: day(1), paid_at: null, failure: null, review_hold: false },
      { tenant_id: tenant, id: "DP-303", seller_id: "RC-4", amount: "140000", currency: "NGN", period: "Bonus for trips in November", status: "scheduled", due_date: day(1), paid_at: null, failure: null, review_hold: true },
    ]).map((p) => ({ ...p, amount: m(p.amount), currency: L.currency })))}`;
  });
}

// Demo food (Dec 9, Tomi: online commerce includes food delivery): a food delivery service in Nairobi, with invented customers, a
// courier and a restaurant. Prices are sample values. Identity: full name, email and one of their order numbers (partners: a payout).
// - Wanjiru Kamau, wanjiru.kamau@example.com: FD-8801 delivered 35 minutes ago from Savanna Grill (the fries were missing: they
//   can be refunded); FD-8810 placed 4 minutes ago, not yet accepted by the restaurant (can be cancelled).
// - Otieno Odhiambo, otieno.odhiambo@example.com: FD-8795 picked up, 30 minutes past its estimate (late: the team);
//   FD-8770 delivered 3 days ago (too late for a missing-items refund in chat); FD-8790 charged twice (can be refunded).
// - Faith Wambui, faith.wambui@example.com: FD-8760, an office lunch of KSh 46,150 delivered 2 hours ago (a refund above the cap:
//   the team); FD-8805 on a review hold.
// - Achieng Otieno, achieng.otieno@example.com: delivers for the service; payouts CP-201 paid, CP-202 being paid, CP-203 failed.
// - Baraka Mwangi, baraka@savannagrill.example.com: Savanna Grill's owner; payouts RP-401 paid, RP-402 on a review hold.
export async function seedFood(sql: Sql, tenant: string, now = new Date(), market?: Market | null, clear = true) {
  const L = sampleLocale("food", market), m = L.m;
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const D = 1440;
  const items = (...l: [string, number, number?][]) => sql.json(L.t(l.map(([name, price, quantity]) => ({ name, quantity: quantity ?? 1, price: Number(m(price)).toFixed(2) }))) as never);
  const ev = (minutes: number, text: string) => ({ at: ago(minutes).toISOString(), text });
  const order = (r: Record<string, unknown>) => ({ currency: L.currency, delivery_fee: m("150"), payment_status: "paid", courier: null, estimate: null,
    delivered_at: null, refunded_items: [], missing_refund_reference: null, review_hold: false, refund_reference: null, cancel_reference: null, ...L.t(r),
    total: m(r.total as string), ...(r.delivery_fee ? { delivery_fee: m(r.delivery_fee as string) } : {}), items: r.items as never, events: sql.json(L.t(r.events ?? []) as never) });
  await withTenant(tenant, async () => {
    if (clear) await clearShop(sql, tenant);
    await sql`insert into com_customers ${sql(L.t([
      { tenant_id: tenant, id: "FC-1", full_name: "Wanjiru Kamau", first_name: "Wanjiru", email: "wanjiru.kamau@example.com", country: "KE", kind: "shopper", store_name: null, store_credit: "0", currency: "KES" },
      { tenant_id: tenant, id: "FC-2", full_name: "Otieno Odhiambo", first_name: "Otieno", email: "otieno.odhiambo@example.com", country: "KE", kind: "shopper", store_name: null, store_credit: "0", currency: "KES" },
      { tenant_id: tenant, id: "FC-3", full_name: "Faith Wambui", first_name: "Faith", email: "faith.wambui@example.com", country: "KE", kind: "shopper", store_name: null, store_credit: "0", currency: "KES" },
      { tenant_id: tenant, id: "FC-4", full_name: "Achieng Otieno", first_name: "Achieng", email: "achieng.otieno@example.com", country: "KE", kind: "courier", store_name: null, store_credit: "0", currency: "KES" },
      { tenant_id: tenant, id: "FC-5", full_name: "Baraka Mwangi", first_name: "Baraka", email: "baraka@savannagrill.example.com", country: "KE", kind: "restaurant", store_name: "Savanna Grill", store_credit: "0", currency: "KES" },
    ]).map((c) => ({ ...c, country: L.country, currency: L.currency })))}`;
    await sql`insert into com_food_orders ${sql([
      order({ id: "FD-8801", customer_id: "FC-1", placed_at: ago(85), status: "delivered", restaurant: "Savanna Grill", total: "2080", paid_with: "M-Pesa",
        items: items(["Chicken burger", 750, 2], ["Masala fries", 250], ["Passion juice", 180]), courier: "Brian", estimate: ago(40), delivered_at: ago(35),
        events: [ev(35, "Delivered"), ev(55, "Picked up by Brian"), ev(80, "Accepted by Savanna Grill")] }),
      order({ id: "FD-8810", customer_id: "FC-1", placed_at: ago(4), status: "placed", restaurant: "Lotus Noodle Bar", total: "1450", paid_with: "card ending 6604",
        items: items(["Chicken chow mein", 650, 2]), estimate: new Date(now.getTime() + 41 * 60_000), events: [ev(4, "Sent to Lotus Noodle Bar, waiting for them to accept")] }),
      order({ id: "FD-8795", customer_id: "FC-2", placed_at: ago(95), status: "picked_up", restaurant: "Kilimani Kitchen", total: "1850", paid_with: "M-Pesa",
        items: items(["Beef pilau", 850], ["Chapati", 100, 3], ["Kachumbari", 150], ["Soda", 100, 4]), courier: "Kevin", estimate: ago(30),
        events: [ev(50, "Picked up by Kevin"), ev(88, "Accepted by Kilimani Kitchen")] }),
      order({ id: "FD-8770", customer_id: "FC-2", placed_at: ago(3 * D + 60), status: "delivered", restaurant: "Savanna Grill", total: "1650", paid_with: "M-Pesa",
        items: items(["Grilled tilapia", 1200], ["Ugali", 150], ["Sukuma wiki", 150]), courier: "Brian", estimate: ago(3 * D + 15), delivered_at: ago(3 * D + 20),
        events: [ev(3 * D + 20, "Delivered")] }),
      order({ id: "FD-8790", customer_id: "FC-2", placed_at: ago(D + 120), status: "delivered", restaurant: "Lotus Noodle Bar", total: "1320", paid_with: "card ending 1189", payment_status: "charged_twice",
        items: items(["Vegetable fried rice", 580], ["Spring rolls", 295, 2]), courier: "Mercy", estimate: ago(D + 75), delivered_at: ago(D + 80),
        events: [ev(D + 80, "Delivered")] }),
      order({ id: "FD-8760", customer_id: "FC-3", placed_at: ago(180), status: "delivered", restaurant: "Kilimani Kitchen", total: "46150", paid_with: "card ending 2093",
        items: items(["Catering tray, beef pilau", 2300, 20]), delivery_fee: "150", courier: "Kevin", estimate: ago(125), delivered_at: ago(120),
        events: [ev(120, "Delivered"), ev(150, "Picked up by Kevin")] }),
      order({ id: "FD-8805", customer_id: "FC-3", placed_at: ago(50), status: "placed", restaurant: "Savanna Grill", total: "3900", paid_with: "card ending 2093",
        items: items(["Family platter", 3750]), review_hold: true }),
    ].map((r) => ({ tenant_id: tenant, ...r })))}`;
    await sql`insert into com_payouts ${sql(L.t([
      { tenant_id: tenant, id: "CP-201", seller_id: "FC-4", amount: "9850", currency: "KES", period: "Deliveries in the week before last", status: "paid", due_date: day(-7), paid_at: new Date(now.getTime() - 7 * 86_400_000), failure: null, review_hold: false },
      { tenant_id: tenant, id: "CP-202", seller_id: "FC-4", amount: "11240", currency: "KES", period: "Deliveries last week", status: "processing", due_date: day(1), paid_at: null, failure: null, review_hold: false },
      { tenant_id: tenant, id: "CP-203", seller_id: "FC-4", amount: "2600", currency: "KES", period: "Tips last week", status: "failed", due_date: day(-2), paid_at: null, failure: "The M-Pesa number on the account didn't accept the payment", review_hold: false },
      { tenant_id: tenant, id: "RP-401", seller_id: "FC-5", amount: "184300", currency: "KES", period: "Orders in the week before last", status: "paid", due_date: day(-7), paid_at: new Date(now.getTime() - 7 * 86_400_000), failure: null, review_hold: false },
      { tenant_id: tenant, id: "RP-402", seller_id: "FC-5", amount: "212000", currency: "KES", period: "Orders last week", status: "scheduled", due_date: day(1), paid_at: null, failure: null, review_hold: true },
    ]).map((p) => ({ ...p, amount: m(p.amount), currency: L.currency })))}`;
  });
}


/**
 * A signed-up online commerce company's sample records (Dec 10, Tomi: "yes go ahead"): one set per business line it chose
 * (tenants.lines; null: all three), in its own market. The lines' records never share a number (SC-, RC-, FC-; ORD-, TRP-, FD-).
 */
export async function seedCommerceLines(sql: Sql, tenant: string, lines: readonly string[] | null, now = new Date(), market?: Market | null) {
  const want = (l: string) => !lines || lines.includes(l);
  await withTenant(tenant, () => clearShop(sql, tenant));
  if (want("shop")) await seedShop(sql, tenant, now, market, false);
  if (want("rides")) await seedRides(sql, tenant, now, market, false);
  if (want("food")) await seedFood(sql, tenant, now, market, false);
}
