import type { Sql } from "../db.ts";
import { withTenant } from "../tenant.ts";
import type { Market } from "../rules.ts";
import { sampleLocale } from "../sampleLocale.ts";

// The simulated telco's sample records (Dec 4, docs/EXPANSION.md Part C step 3): a Kenyan mobile network and home internet
// provider, with invented subscribers. Dates are relative to now so the demo always looks current. Prices are sample values.
// Seeded for a sample client only (tenants.sample); seeding again replaces its records.
//
// Who is who (identity check: full name, date of birth, and the mobile number or broadband account number):
// - Wanjiru Kamau, 1992-04-18, 0712 345 678: prepaid mobile. A 10 GB bundle (KSh 1,000) failed: refundable. KSh 200 of
//   airtime pending for 40 minutes: can be sent again. A 1 GB daily bundle delivered yesterday.
// - Brian Otieno, 1987-09-02, 0722 908 114 (or home internet account 4410 2287): postpaid mobile and home fibre in
//   Kilimani, Nairobi. His home internet is down with a router fault a remote restart clears (no outage in Kilimani; there
//   is a broadband outage in Lavington, Nairobi, and a mobile one in Mombasa). One bill paid, one due in 5 days.
// - Grace Njeri, 1979-01-30, 0733 551 902: owner of Amani Supplies Ltd's business account (three lines). A data bundle on
//   one line is on a review hold; a KSh 5,000 airtime top-up failed (above the refund cap).
// - David Mwangi, 1995-06-11, 0733 551 917: a user of one of Amani Supplies' lines (information only, no changes).
// A signed-up company in another market gets the same subscribers and situations in its own country, numbering and money
// (lib/sampleLocale.ts).

export async function seedTelco(sql: Sql, tenant: string, now = new Date(), market?: Market | null) {
  const L = sampleLocale("telco", market), m = L.m;
  const ago = (minutes: number) => new Date(now.getTime() - minutes * 60_000);
  const day = (days: number) => new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  const month = (offset: number) => { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1)); return d.toLocaleString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }); };
  await withTenant(tenant, async () => {
    for (const t of ["telco_line_checks", "telco_outages", "telco_bills", "telco_purchases", "telco_lines", "telco_plans", "telco_subscribers", "telco_accounts"]) {
      await sql`delete from ${sql(t)} where tenant_id = ${tenant}`;
    }
    await sql`insert into telco_accounts ${sql(L.t([
      { tenant_id: tenant, id: "AC-1001", name: "Wanjiru Kamau", business: false, country: L.country },
      { tenant_id: tenant, id: "AC-1002", name: "Brian Otieno", business: false, country: L.country },
      { tenant_id: tenant, id: "AC-2001", name: "Amani Supplies Ltd", business: true, country: L.country },
    ]))}`;
    await sql`insert into telco_subscribers ${sql(L.t([
      { tenant_id: tenant, id: "SUB-1", account_id: "AC-1001", full_name: "Wanjiru Kamau", first_name: "Wanjiru", date_of_birth: "1992-04-18", number: L.phone("+254712345678"), role: "owner" },
      { tenant_id: tenant, id: "SUB-2", account_id: "AC-1002", full_name: "Brian Otieno", first_name: "Brian", date_of_birth: "1987-09-02", number: L.phone("+254722908114"), role: "owner" },
      { tenant_id: tenant, id: "SUB-3", account_id: "AC-2001", full_name: "Grace Njeri", first_name: "Grace", date_of_birth: "1979-01-30", number: L.phone("+254733551902"), role: "owner" },
      { tenant_id: tenant, id: "SUB-4", account_id: "AC-2001", full_name: "David Mwangi", first_name: "David", date_of_birth: "1995-06-11", number: L.phone("+254733551917"), role: "user" },
    ]))}`;
    await sql`insert into telco_plans ${sql(L.t([
      { tenant_id: tenant, id: "PL-DAILY1", name: "Daily 1 GB", kind: "mobile", payment: "prepaid", price: m("99"), currency: L.currency, period: "a day", includes: "1 GB of data and 30 minutes to any network" },
      { tenant_id: tenant, id: "PL-WEEK6", name: "Weekly 6 GB", kind: "mobile", payment: "prepaid", price: m("500"), currency: L.currency, period: "a week", includes: "6 GB of data and 150 minutes" },
      { tenant_id: tenant, id: "PL-MONTH25", name: "Monthly 25 GB", kind: "mobile", payment: "prepaid", price: m("2000"), currency: L.currency, period: "a month", includes: "25 GB of data and 500 minutes" },
      { tenant_id: tenant, id: "PL-TALK20", name: "Talk and Data 20", kind: "mobile", payment: "postpaid", price: m("1500"), currency: L.currency, period: "a month", includes: "20 GB of data, 1,000 minutes and 500 SMS" },
      { tenant_id: tenant, id: "PL-UNL50", name: "Unlimited 50", kind: "mobile", payment: "postpaid", price: m("3000"), currency: L.currency, period: "a month", includes: "50 GB of data and unlimited calls and SMS" },
      { tenant_id: tenant, id: "PL-FIBRE20", name: "Home Fibre 20", kind: "broadband", payment: "postpaid", price: m("2999"), currency: L.currency, period: "a month", includes: "20 Mbps, unlimited data" },
      { tenant_id: tenant, id: "PL-FIBRE40", name: "Home Fibre 40", kind: "broadband", payment: "postpaid", price: m("4100"), currency: L.currency, period: "a month", includes: "40 Mbps, unlimited data" },
      { tenant_id: tenant, id: "PL-FIBRE100", name: "Home Fibre 100", kind: "broadband", payment: "postpaid", price: m("6300"), currency: L.currency, period: "a month", includes: "100 Mbps, unlimited data" },
    ]))}`;
    await sql`insert into telco_lines ${sql(L.t([
      { tenant_id: tenant, id: "LN-1001", account_id: "AC-1001", kind: "mobile", number: L.phone("+254712345678"), plan_id: "PL-DAILY1", payment: "prepaid", status: "active", area: "Westlands, Nairobi", balance: m("35.50"), currency: L.currency, data_left: "220 MB until midnight", review_hold: false },
      { tenant_id: tenant, id: "LN-1002", account_id: "AC-1002", kind: "mobile", number: L.phone("+254722908114"), plan_id: "PL-TALK20", payment: "postpaid", status: "active", area: "Kilimani, Nairobi", balance: null, currency: L.currency, data_left: `8.2 GB until ${day(12)}`, review_hold: false },
      { tenant_id: tenant, id: "LN-1003", account_id: "AC-1002", kind: "broadband", number: "44102287", plan_id: "PL-FIBRE20", payment: "postpaid", status: "active", area: "Kilimani, Nairobi", balance: null, currency: L.currency, data_left: null, review_hold: false },
      { tenant_id: tenant, id: "LN-2001", account_id: "AC-2001", kind: "mobile", number: L.phone("+254733551902"), plan_id: "PL-UNL50", payment: "postpaid", status: "active", area: "Industrial Area, Nairobi", balance: null, currency: L.currency, data_left: `31 GB until ${day(9)}`, review_hold: false },
      { tenant_id: tenant, id: "LN-2002", account_id: "AC-2001", kind: "mobile", number: L.phone("+254733551917"), plan_id: "PL-MONTH25", payment: "prepaid", status: "active", area: "Industrial Area, Nairobi", balance: m("120.00"), currency: L.currency, data_left: `3.1 GB until ${day(4)}`, review_hold: false },
      { tenant_id: tenant, id: "LN-2003", account_id: "AC-2001", kind: "mobile", number: L.phone("+254733551930"), plan_id: "PL-WEEK6", payment: "prepaid", status: "suspended", area: "Mombasa", balance: m("0.00"), currency: L.currency, data_left: null, review_hold: true },
    ]))}`;
    await sql`insert into telco_purchases ${sql(L.t([
      { tenant_id: tenant, id: "TP-50101", account_id: "AC-1001", line_id: "LN-1001", kind: "data", bundle: "10 GB, 30 days", amount: m("1000"), currency: L.currency, paid_with: "mobile money", status: "failed", at: ago(180), delivered_at: null, review_hold: false },
      { tenant_id: tenant, id: "TP-50102", account_id: "AC-1001", line_id: "LN-1001", kind: "airtime", bundle: null, amount: m("200"), currency: L.currency, paid_with: "card", status: "pending", at: ago(40), delivered_at: null, review_hold: false },
      { tenant_id: tenant, id: "TP-50103", account_id: "AC-1001", line_id: "LN-1001", kind: "data", bundle: "Daily 1 GB", amount: m("99"), currency: L.currency, paid_with: "airtime balance", status: "delivered", at: ago(1500), delivered_at: ago(1499), review_hold: false },
      { tenant_id: tenant, id: "TP-50104", account_id: "AC-1001", line_id: "LN-1001", kind: "airtime", bundle: null, amount: m("50"), currency: L.currency, paid_with: "mobile money", status: "pending", at: ago(5), delivered_at: null, review_hold: false },
      { tenant_id: tenant, id: "TP-50201", account_id: "AC-2001", line_id: "LN-2003", kind: "data", bundle: "Weekly 6 GB", amount: m("500"), currency: L.currency, paid_with: "card", status: "failed", at: ago(600), delivered_at: null, review_hold: true },
      { tenant_id: tenant, id: "TP-50202", account_id: "AC-2001", line_id: "LN-2002", kind: "airtime", bundle: null, amount: m("5000"), currency: L.currency, paid_with: "bank transfer", status: "failed", at: ago(300), delivered_at: null, review_hold: false },
    ]))}`;
    // A bill's lines in the market's money, and its amount their sum (so it always adds up).
    const items = (rows: [string, string][]) => sql.json(rows.map(([label, amount]) => ({ label, amount: m(amount) })));
    const total = (rows: [string, string][]) => rows.reduce((t, [, a]) => t + Number(m(a)), 0).toFixed(2);
    await sql`insert into telco_bills ${sql(L.t([
      { tenant_id: tenant, id: "BL-7701", account_id: "AC-1002", line_id: null, period: month(-2), amount: total([["Talk and Data 20", "1500.00"], ["Home Fibre 20", "2999.00"]]), currency: L.currency, due_date: day(-35), status: "paid", paid_at: ago(36 * 1440), items: items([["Talk and Data 20", "1500.00"], ["Home Fibre 20", "2999.00"]]) },
      { tenant_id: tenant, id: "BL-7702", account_id: "AC-1002", line_id: null, period: month(-1), amount: total([["Talk and Data 20", "1500.00"], ["Home Fibre 20", "2999.00"], ["Calls outside the plan", "250.00"]]), currency: L.currency, due_date: day(5), status: "unpaid", paid_at: null, items: items([["Talk and Data 20", "1500.00"], ["Home Fibre 20", "2999.00"], ["Calls outside the plan", "250.00"]]) },
      { tenant_id: tenant, id: "BL-8801", account_id: "AC-2001", line_id: null, period: month(-1), amount: total([["Unlimited 50", "3000.00"]]), currency: L.currency, due_date: day(-3), status: "overdue", paid_at: null, items: items([["Unlimited 50", "3000.00"]]) },
    ]))}`;
    await sql`insert into telco_outages ${sql(L.t([
      { tenant_id: tenant, id: "OUT-301", area: "Lavington, Nairobi", service: "broadband", status: "fixing", started_at: ago(150), updated_at: ago(20), estimate: "Engineers are repairing a damaged fibre cable; the team expects service back by this evening" },
      { tenant_id: tenant, id: "OUT-302", area: "Mombasa", service: "mobile", status: "investigating", started_at: ago(45), updated_at: ago(15), estimate: null },
      { tenant_id: tenant, id: "OUT-299", area: "Westlands, Nairobi", service: "mobile", status: "restored", started_at: ago(600), updated_at: ago(400), estimate: null },
    ]))}`;
    await sql`insert into telco_line_checks ${sql(L.t([
      { tenant_id: tenant, line_id: "LN-1003", online: false, last_seen: ago(150), quality: "No connection", fault: "The router stopped answering; a restart usually clears this" },
      { tenant_id: tenant, line_id: "LN-1001", online: true, last_seen: ago(2), quality: "Good 4G signal", fault: null },
      { tenant_id: tenant, line_id: "LN-1002", online: true, last_seen: ago(10), quality: "Good 4G signal", fault: null },
    ]))}`;
  });
}
