import type { Sql } from "../db.ts";
import { tenantId } from "../tenant.ts";
import type { Bill, Line, LineCheck, Outage, Plan, Purchase, Subscriber, SubscriberCheck, TelcoActionResult, TelcoConnector } from "./contract.ts";

// The simulated telco behind the Telco Connector API: the seeded telco_* tables in this app's own database, one set per
// sample client (tenants.sample). Like a real telco it sends only the last 4 digits of a number.

const iso = (d: Date | string | null) => (d == null ? null : new Date(d).toISOString());
const letters = (s: string) => s.toLowerCase().replace(/[^a-z]/g, "");
const digits = (s: string) => s.replace(/\D/g, "");
const last4 = (s: string) => digits(s).slice(-4);
const str = (v: unknown) => (v == null ? null : String(v));
const up = (s: string) => s.trim().toUpperCase();
const done = (status: string, ref: string | null = null): TelcoActionResult => ({ accepted: true, telco_reference: ref, status });
const refused = (status: string): TelcoActionResult => ({ accepted: false, telco_reference: null, status });

/** A number as typed and as stored are the same if their last 9 digits are (with or without the country code). */
const sameNumber = (a: string, b: string) => { const x = digits(a), y = digits(b); return x.length >= 6 && y.length >= 6 && x.slice(-9) === y.slice(-9); };

type LineRow = { id: string; account_id: string; kind: Line["kind"]; number: string; plan_id: string | null; plan_name: string | null; payment: Line["payment"];
  status: Line["status"]; area: string | null; balance: string | null; currency: string; data_left: string | null; review_hold: boolean };
type PurchaseRow = { id: string; line_id: string; number: string; kind: Purchase["kind"]; bundle: string | null; amount: string; currency: string; paid_with: string;
  status: Purchase["status"]; at: Date; delivered_at: Date | null; resent_reference: string | null; refund_reference: string | null; review_hold: boolean };

export function simulatedTelco(sql: Sql): TelcoConnector {
  const t = () => tenantId();
  const line = (r: LineRow): Line => ({ id: r.id, kind: r.kind, number_last4: last4(r.number), plan_id: r.plan_id, plan_name: r.plan_name, payment: r.payment,
    status: r.status, area: r.area, balance: str(r.balance), currency: r.currency, data_left: r.data_left, review_hold: r.review_hold });
  const purchase = (r: PurchaseRow): Purchase => ({ id: r.id, line_id: r.line_id, number_last4: last4(r.number), kind: r.kind, bundle: r.bundle, amount: String(r.amount),
    currency: r.currency, paid_with: r.paid_with, status: r.status, at: iso(r.at)!, delivered_at: iso(r.delivered_at), resent_reference: r.resent_reference,
    refund_reference: r.refund_reference, review_hold: r.review_hold });
  const ownLine = async (accountId: string, lineId: string) => (await sql<LineRow[]>`select l.*, p.name as plan_name from telco_lines l
    left join telco_plans p on p.tenant_id = l.tenant_id and p.id = l.plan_id
    where l.tenant_id = ${t()} and l.account_id = ${accountId} and upper(l.id) = ${up(lineId)}`)[0] ?? null;

  return {
    /** Full name, date of birth, and the subscriber's own mobile number or broadband account number. */
    async verifyIdentity(c: SubscriberCheck) {
      const name = letters(c.full_name ?? "");
      const dob = (c.date_of_birth ?? "").slice(0, 10);
      if (!name || !dob || digits(c.number ?? "").length < 6) return { subscriber_id: null };
      const rows = await sql<{ id: string; full_name: string; dob: string; number: string }[]>`select id, full_name, to_char(date_of_birth, 'YYYY-MM-DD') as dob, number
        from telco_subscribers where tenant_id = ${t()}`;
      const s = rows.find((r) => letters(r.full_name) === name && r.dob === dob && sameNumber(r.number, c.number));
      return { subscriber_id: s?.id ?? null };
    },

    async getSubscriber(id: string): Promise<Subscriber | null> {
      const [s] = await sql<Subscriber[]>`select s.id, s.full_name, s.first_name, s.role, s.account_id, a.name as account_name, a.business, a.country
        from telco_subscribers s join telco_accounts a on a.tenant_id = s.tenant_id and a.id = s.account_id
        where s.tenant_id = ${t()} and s.id = ${id}`;
      return s ?? null;
    },

    async listLines(accountId) {
      const rows = await sql<LineRow[]>`select l.*, p.name as plan_name from telco_lines l
        left join telco_plans p on p.tenant_id = l.tenant_id and p.id = l.plan_id
        where l.tenant_id = ${t()} and l.account_id = ${accountId} order by l.id`;
      return rows.map(line);
    },

    async searchPurchases(accountId, q) {
      const rows = await sql<PurchaseRow[]>`select p.*, l.number from telco_purchases p
        join telco_lines l on l.tenant_id = p.tenant_id and l.id = p.line_id
        where p.tenant_id = ${t()} and p.account_id = ${accountId}
          ${q.id ? sql`and upper(p.id) = ${up(q.id)}` : sql``}
          ${q.kind ? sql`and p.kind = ${q.kind}` : sql``}
          ${q.amount ? sql`and p.amount = ${q.amount}` : sql``}
        order by p.at desc limit 20`;
      return rows.map(purchase);
    },

    async resendPurchase(accountId, purchaseId, req) {
      const [p] = await sql<{ status: string; resent_reference: string | null }[]>`select status, resent_reference from telco_purchases
        where tenant_id = ${t()} and account_id = ${accountId} and upper(id) = ${up(purchaseId)}`;
      if (!p) return refused("not_found");
      if (p.resent_reference) return done("already_resent", p.resent_reference);
      if (p.status === "delivered") return refused("already_delivered");
      await sql`update telco_purchases set status = 'delivered', delivered_at = now(), resent_reference = ${req.reference}
        where tenant_id = ${t()} and account_id = ${accountId} and upper(id) = ${up(purchaseId)}`;
      return done("delivered", req.reference);
    },

    async refundPurchase(accountId, purchaseId, req) {
      const [p] = await sql<{ status: string; refund_reference: string | null }[]>`select status, refund_reference from telco_purchases
        where tenant_id = ${t()} and account_id = ${accountId} and upper(id) = ${up(purchaseId)}`;
      if (!p) return refused("not_found");
      if (p.refund_reference) return done("already_refunded", p.refund_reference);
      if (p.status !== "failed") return refused(p.status);
      await sql`update telco_purchases set refund_reference = ${req.reference}
        where tenant_id = ${t()} and account_id = ${accountId} and upper(id) = ${up(purchaseId)}`;
      return done("refunded", req.reference);
    },

    async listBills(accountId, q) {
      const rows = await sql<(Omit<Bill, "amount" | "due_date" | "paid_at"> & { amount: string; due_date: string; paid_at: Date | null })[]>`
        select id, line_id, period, amount::text as amount, currency, to_char(due_date, 'YYYY-MM-DD') as due_date, status, paid_at, items
        from telco_bills where tenant_id = ${t()} and account_id = ${accountId} ${q.id ? sql`and upper(id) = ${up(q.id)}` : sql``}
        order by due_date desc limit 6`;
      return rows.map((b) => ({ ...b, paid_at: iso(b.paid_at) }));
    },

    async listPlans(q) {
      return [...(await sql<Plan[]>`select id, name, kind, payment, price::text as price, currency, period, includes from telco_plans
        where tenant_id = ${t()} ${q.kind ? sql`and kind = ${q.kind}` : sql``} ${q.payment ? sql`and payment = ${q.payment}` : sql``}
        order by kind, payment, price`)];
    },

    async changePlan(accountId, lineId, planId, req) {
      const l = await ownLine(accountId, lineId);
      if (!l) return refused("not_found");
      const [p] = await sql<{ id: string; kind: string; payment: string }[]>`select id, kind, payment from telco_plans where tenant_id = ${t()} and upper(id) = ${up(planId)}`;
      if (!p || p.kind !== l.kind || p.payment !== l.payment) return refused("plan_not_available");
      if (l.plan_id === p.id) return refused("already_on_plan");
      await sql`update telco_lines set plan_id = ${p.id} where tenant_id = ${t()} and id = ${l.id}`;
      return { ...done("changed", req.reference), effective: new Date().toISOString() };
    },

    async getNetworkStatus(q) {
      const rows = await sql<(Omit<Outage, "started_at" | "updated_at"> & { started_at: Date; updated_at: Date })[]>`
        select id, area, service, status, started_at, updated_at, estimate from telco_outages
        where tenant_id = ${t()} ${q.area ? sql`and (area ilike ${"%" + q.area.trim().slice(0, 60) + "%"} or ${q.area.trim().slice(0, 60)} ilike '%' || area || '%')` : sql``}
          and (status <> 'restored' or updated_at > now() - interval '1 day')
        order by started_at desc limit 10`;
      return rows.map((o) => ({ ...o, started_at: iso(o.started_at)!, updated_at: iso(o.updated_at)! }));
    },

    async checkLine(accountId, lineId): Promise<LineCheck | null> {
      const l = await ownLine(accountId, lineId);
      if (!l) return null;
      const [c] = await sql<{ online: boolean; last_seen: Date | null; quality: string | null; fault: string | null }[]>`select online, last_seen, quality, fault
        from telco_line_checks where tenant_id = ${t()} and line_id = ${l.id}`;
      return c ? { line_id: l.id, online: c.online, last_seen: iso(c.last_seen), quality: c.quality, fault: c.fault } : { line_id: l.id, online: l.status === "active", last_seen: null, quality: null, fault: null };
    },

    async restartRouter(accountId, lineId, req) {
      const l = await ownLine(accountId, lineId);
      if (!l) return refused("not_found");
      if (l.kind !== "broadband") return refused("not_broadband");
      // The restart clears a router fault the check found; a fault in the network or the line stays.
      await sql`update telco_line_checks set online = true, last_seen = now(), fault = null
        where tenant_id = ${t()} and line_id = ${l.id} and fault ilike '%router%'`;
      return done("restarting", req.reference);
    },
  };
}
