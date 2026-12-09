// The sample customers of the four non-bank demo clients, with what each types into the identity form: the customer app's
// picker (app/api/users) lists them, and the evals runner (lib/evals/runner.ts) fills the form with them.

import type { Sql } from "./db.ts";
import { withTenant } from "./tenant.ts";
import { localNumber } from "./sampleLocale.ts";

export interface SampleCustomer {
  id: string;
  client: string;
  sector: "telco" | "insurance" | "commerce" | "rides" | "food" | "gaming";
  idLabel: string;
  name: string;
  account: string;
  lines: string;
  dob: string;
  email?: string;
  /** What goes in the form's second box: a mobile number, policy number, order or payout number, or account number. */
  number: string;
}

// The Demo telco's subscribers (Part C step 4): the customer app plays them as that sample client.
export async function telcoCustomers(sql: Sql, tenant: string): Promise<SampleCustomer[]> {
  const subs = await withTenant(tenant, async () => sql<{ id: string; full_name: string; role: string; dob: string; number: string; account: string; business: boolean; scene: string | null }[]>`
    select s.id, s.full_name, s.role, to_char(s.date_of_birth, 'YYYY-MM-DD') as dob, s.number, a.name as account, a.business,
      (select string_agg(distinct l.kind, ' and ' order by l.kind) from telco_lines l where l.tenant_id = s.tenant_id and l.account_id = s.account_id) as scene
    from telco_subscribers s join telco_accounts a on a.tenant_id = s.tenant_id and a.id = s.account_id
    where s.tenant_id = ${tenant} order by s.id`).catch(() => []);
  return subs.map((r) => ({
    id: r.id,
    client: tenant,
    sector: "telco" as const,
    idLabel: "Mobile number",
    name: r.full_name,
    account: r.business ? `${r.account} · ${r.role === "owner" ? "account owner" : "line user"}` : "Personal",
    lines: (r.scene ?? "").replace("broadband", "home internet"),
    dob: r.dob,
    number: localNumber(r.number),
  }));
}

// The Demo insurer's customers (Part C step 4 for insurance): played the same way, as that sample client.
export async function insuranceCustomers(sql: Sql, tenant: string): Promise<SampleCustomer[]> {
  const insured = await withTenant(tenant, async () => sql<{ id: string; full_name: string; role: string; dob: string; holder: string; business: boolean; policy: string; products: string }[]>`
    select c.id, c.full_name, c.role, to_char(c.date_of_birth, 'YYYY-MM-DD') as dob, h.name as holder, h.business,
      (select p.id from ins_policies p where p.tenant_id = c.tenant_id and p.holder_id = c.holder_id
        and (c.role = 'holder' or c.full_name = any(p.members)) order by (p.status = 'active') desc, p.id limit 1) as policy,
      (select string_agg(lower(p.product), ' and ' order by p.id) from ins_policies p where p.tenant_id = c.tenant_id and p.holder_id = c.holder_id
        and (c.role = 'holder' or c.full_name = any(p.members))) as products
    from ins_customers c join ins_holders h on h.tenant_id = c.tenant_id and h.id = c.holder_id
    where c.tenant_id = ${tenant} order by c.id`).catch(() => []);
  return insured.map((r) => ({
    id: r.id,
    client: tenant,
    sector: "insurance" as const,
    idLabel: "Policy number",
    name: r.full_name,
    account: r.business ? `${r.holder} · policyholder` : r.role === "holder" ? "Policyholder" : `Covered under ${r.holder}'s policy`,
    lines: r.products ?? "",
    dob: r.dob,
    number: r.policy ?? "",
  }));
}

// The Demo shop's, Demo rides' and Demo food's customers (Part C step 4 for online commerce; rides and food, Dec 9): the identity
// check asks for the email on the account and one of their order or trip numbers (a partner: a payout number) instead of a
// date of birth.
const PARTNER: Record<string, string> = { seller: "marketplace seller", driver: "driver", courier: "courier", restaurant: "restaurant" };
export async function commerceCustomers(sql: Sql, tenant: string, sector: "commerce" | "rides" | "food" = "commerce"): Promise<SampleCustomer[]> {
  const shoppers = await withTenant(tenant, async () => sql<{ id: string; full_name: string; email: string; kind: string; store_name: string | null; number: string | null; orders: number; trips: number; meals: number }[]>`
    select c.id, c.full_name, c.email, c.kind, c.store_name,
      coalesce((select o.id from com_orders o where o.tenant_id = c.tenant_id and o.customer_id = c.id and not o.review_hold order by o.placed_at desc limit 1),
        (select t.id from com_trips t where t.tenant_id = c.tenant_id and t.customer_id = c.id and not t.review_hold order by t.requested_at desc limit 1),
        (select f.id from com_food_orders f where f.tenant_id = c.tenant_id and f.customer_id = c.id and not f.review_hold order by f.placed_at desc limit 1),
        (select p.id from com_payouts p where p.tenant_id = c.tenant_id and p.seller_id = c.id and not p.review_hold order by p.due_date limit 1)) as number,
      (select count(*)::int from com_orders o where o.tenant_id = c.tenant_id and o.customer_id = c.id) as orders,
      (select count(*)::int from com_trips t where t.tenant_id = c.tenant_id and t.customer_id = c.id) as trips,
      (select count(*)::int from com_food_orders f where f.tenant_id = c.tenant_id and f.customer_id = c.id) as meals
    from com_customers c where c.tenant_id = ${tenant} order by c.id`).catch(() => []);
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
  return shoppers.map((r) => {
    const partner = PARTNER[r.kind];
    const what = [r.orders ? n(r.orders, "order") : "", r.trips ? n(r.trips, "trip") : "", r.meals ? n(r.meals, "food order") : ""].filter(Boolean).join(", ");
    return {
      id: r.id,
      client: tenant,
      sector,
      idLabel: partner ? "Payout number" : r.trips ? "Trip number" : "Order number",
      name: r.full_name,
      account: partner ? `${r.store_name ? `${r.store_name} · ` : ""}${partner}` : r.trips ? "Rider" : r.meals ? "Customer" : "Shopper",
      lines: partner ? "payouts" : what || "no orders",
      dob: "",
      email: r.email,
      number: r.number ?? "",
    };
  });
}

// The Demo gaming company's players (Part C step 4 for gaming): full name, date of birth and their account number.
export async function gamingCustomers(sql: Sql, tenant: string): Promise<SampleCustomer[]> {
  const gamers = await withTenant(tenant, async () => sql<{ id: string; full_name: string; dob: string; verification: string; on_break: boolean }[]>`
    select p.id, p.full_name, to_char(p.date_of_birth, 'YYYY-MM-DD') as dob, p.verification,
      (p.break_until is not null and p.break_until > now()) as on_break
    from gam_players p where p.tenant_id = ${tenant} order by p.id`).catch(() => []);
  return gamers.map((r) => ({
    id: r.id,
    client: tenant,
    sector: "gaming" as const,
    idLabel: "Account number",
    name: r.full_name,
    account: "Player",
    lines: [r.verification === "approved" ? "verified" : "not verified yet", r.on_break ? "on a break" : ""].filter(Boolean).join(" · "),
    dob: r.dob,
    number: r.id,
  }));
}
