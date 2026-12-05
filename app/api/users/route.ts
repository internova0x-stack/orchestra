import { money } from "@/lib/format.ts";
import { db, dbProblem } from "@/lib/db.ts";
import { DEMO_GAMING, DEMO_INSURER, DEMO_SHOP, DEMO_TELCO, ensureSeeded } from "@/lib/seed.ts";
import { tenantRequest, withTenant } from "@/lib/tenant.ts";
import { isCopy, notInCopy } from "@/lib/copy.ts";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The customer picker: every sample business user, with the identity-check details a tester
 * types in (Test Plan, "How to run a test"). Simulated people only.
 */
async function handleGET() {
  if (isCopy()) return notInCopy(); // a dedicated copy has no Demo bank, simulated bank or back office (lib/copy.ts)
  if (!process.env.DATABASE_URL) return Response.json({ error: "not_configured", users: [] }, { status: 503 });
  const sql = db();
  try {
    await ensureSeeded(sql);
  } catch (e) {
    console.error("database setup failed", e);
    return Response.json({ error: "db", message: dbProblem(e), users: [] }, { status: 500 });
  }
  const rows = await sql<{ id: string; full_name: string; role: string; dob: string; business: string; reg: string | null; kind: string; account: string | null }[]>`
    select u.id, u.full_name, u.role, to_char(u.date_of_birth, 'YYYY-MM-DD') as dob, b.name as business,
      b.registration_number as reg, b.kind, b.account_number as account
    from business_users u join businesses b on b.id = u.business_id
    order by (b.kind = 'personal'), b.name, u.role desc, u.full_name`;
  const users = rows.map((r) => ({
    id: r.id,
    name: r.full_name,
    business: r.business,
    role: r.kind === "personal" ? "Personal" : r.role === "payment_rights" ? "Payment rights" : "View-only",
    dob: r.dob,
    registration: r.kind === "personal" ? `acct ending ${(r.account ?? "").replace(/\s/g, "").slice(-4)}` : `reg. ${r.reg}`,
  }));
  // People who paid a merchant at checkout (a payment company's customers' customers): no account, so the tester
  // plays them with what's on their receipt, which Alexis checks against the payment (check_payment_evidence).
  const paid = await sql<{ id: string; email: string | null; merchant: string; country: string; channel: string; amount: string; currency: string; on: string; card: string | null; account: string | null; network: string | null; ref: string | null; status: string }[]>`
    select c.id, c.payer_email as email, b.name as merchant, b.country, c.channel, coalesce(c.amount_received, c.amount_expected)::text as amount, c.currency,
      to_char(c.created_at at time zone 'UTC', 'YYYY-MM-DD') as on, c.payer_card_last4 as card, c.payer_account_last4 as account,
      coalesce(c.network, t.network) as network, coalesce(c.network_reference, t.reference) as ref, c.status
    from checkout_payments c join businesses b on b.id = c.merchant_holder_id
    left join network_transfers t on t.for_payment = c.id and c.network_reference is null
    where c.status <> 'duplicate' order by c.id`.catch(() => []);
  const nameOf = (email: string | null) => (email ?? "payer").split("@")[0].split(/[._]/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  const SCENE: Record<string, string> = { successful: "Paid; says the merchant didn't get it", received_late: "Paid after the checkout expired", received_short: "Paid a little less than asked", received_over: "Paid too much", awaiting: "Says they paid; nothing arrived", failed_debited: "Card failed but was debited", unmatched: "Money not matched" };
  const payers = paid.map((p, i) => ({
    id: `payer:${p.id}`,
    name: nameOf(p.email),
    scene: `${p.id === "CK-90106" ? "Topped up a wallet; not credited" : p.id === "CK-90108" ? "Charged twice for one order" : p.id === "CK-90110" ? "Waiting for a card refund" : p.id === "CK-90111" ? "Paid; payment under review" : SCENE[p.status] ?? p.status} (${p.country})`,
    merchant: p.merchant,
    paid: `${money(p.amount, p.currency).replace(/\.00$/, "")} on ${p.on}`,
    details: [p.email && `email ${p.email}`, p.card && `card ending ${p.card}`, p.account && `sent from account ending ${p.account}`].filter(Boolean) as string[],
    // The transfer's reference on the payer's own receipt (any payment network).
    session: p.ref ? `${p.network ?? "Transfer"} reference ${p.ref}` : null,
    order: i,
  }));
  // The Demo telco's subscribers (Part C step 4): the customer app plays them as that sample client.
  const subs = await withTenant(DEMO_TELCO, async () => sql<{ id: string; full_name: string; role: string; dob: string; number: string; account: string; business: boolean; scene: string | null }[]>`
    select s.id, s.full_name, s.role, to_char(s.date_of_birth, 'YYYY-MM-DD') as dob, s.number, a.name as account, a.business,
      (select string_agg(distinct l.kind, ' and ' order by l.kind) from telco_lines l where l.tenant_id = s.tenant_id and l.account_id = s.account_id) as scene
    from telco_subscribers s join telco_accounts a on a.tenant_id = s.tenant_id and a.id = s.account_id
    where s.tenant_id = ${DEMO_TELCO} order by s.id`).catch(() => []);
  const subscribers = subs.map((r) => ({
    id: r.id,
    client: DEMO_TELCO,
    sector: "telco" as const,
    idLabel: "Mobile number",
    name: r.full_name,
    account: r.business ? `${r.account} · ${r.role === "owner" ? "account owner" : "line user"}` : "Personal",
    lines: (r.scene ?? "").replace("broadband", "home internet"),
    dob: r.dob,
    number: r.number.replace(/^\+254(\d{3})(\d{3})(\d{3})$/, "0$1 $2 $3"),
  }));
  // The Demo insurer's customers (Part C step 4 for insurance): played the same way, as that sample client.
  const insured = await withTenant(DEMO_INSURER, async () => sql<{ id: string; full_name: string; role: string; dob: string; holder: string; business: boolean; policy: string; products: string }[]>`
    select c.id, c.full_name, c.role, to_char(c.date_of_birth, 'YYYY-MM-DD') as dob, h.name as holder, h.business,
      (select p.id from ins_policies p where p.tenant_id = c.tenant_id and p.holder_id = c.holder_id
        and (c.role = 'holder' or c.full_name = any(p.members)) order by (p.status = 'active') desc, p.id limit 1) as policy,
      (select string_agg(lower(p.product), ' and ' order by p.id) from ins_policies p where p.tenant_id = c.tenant_id and p.holder_id = c.holder_id
        and (c.role = 'holder' or c.full_name = any(p.members))) as products
    from ins_customers c join ins_holders h on h.tenant_id = c.tenant_id and h.id = c.holder_id
    where c.tenant_id = ${DEMO_INSURER} order by c.id`).catch(() => []);
  const policyholders = insured.map((r) => ({
    id: r.id,
    client: DEMO_INSURER,
    sector: "insurance" as const,
    idLabel: "Policy number",
    name: r.full_name,
    account: r.business ? `${r.holder} · policyholder` : r.role === "holder" ? "Policyholder" : `Covered under ${r.holder}'s policy`,
    lines: r.products ?? "",
    dob: r.dob,
    number: r.policy ?? "",
  }));
  // The Demo shop's customers (Part C step 4 for online commerce): its identity check asks for the email on the account and
  // an order number (a seller: a payout number) instead of a date of birth.
  const shoppers = await withTenant(DEMO_SHOP, async () => sql<{ id: string; full_name: string; email: string; kind: string; store_name: string | null; number: string | null; orders: number }[]>`
    select c.id, c.full_name, c.email, c.kind, c.store_name,
      coalesce((select o.id from com_orders o where o.tenant_id = c.tenant_id and o.customer_id = c.id and not o.review_hold order by o.placed_at desc limit 1),
        (select p.id from com_payouts p where p.tenant_id = c.tenant_id and p.seller_id = c.id and not p.review_hold order by p.due_date limit 1)) as number,
      (select count(*)::int from com_orders o where o.tenant_id = c.tenant_id and o.customer_id = c.id) as orders
    from com_customers c where c.tenant_id = ${DEMO_SHOP} order by c.id`).catch(() => []);
  const customers = shoppers.map((r) => ({
    id: r.id,
    client: DEMO_SHOP,
    sector: "commerce" as const,
    idLabel: r.kind === "seller" ? "Payout number" : "Order number",
    name: r.full_name,
    account: r.kind === "seller" ? `${r.store_name} · marketplace seller` : "Shopper",
    lines: r.kind === "seller" ? "payouts" : `${r.orders} order${r.orders === 1 ? "" : "s"}`,
    dob: "",
    email: r.email,
    number: r.number ?? "",
  }));
  // The Demo gaming company's players (Part C step 4 for gaming): full name, date of birth and their account number.
  const gamers = await withTenant(DEMO_GAMING, async () => sql<{ id: string; full_name: string; dob: string; verification: string; on_break: boolean }[]>`
    select p.id, p.full_name, to_char(p.date_of_birth, 'YYYY-MM-DD') as dob, p.verification,
      (p.break_until is not null and p.break_until > now()) as on_break
    from gam_players p where p.tenant_id = ${DEMO_GAMING} order by p.id`).catch(() => []);
  const players = gamers.map((r) => ({
    id: r.id,
    client: DEMO_GAMING,
    sector: "gaming" as const,
    idLabel: "Account number",
    name: r.full_name,
    account: "Player",
    lines: [r.verification === "approved" ? "verified" : "not verified yet", r.on_break ? "on a break" : ""].filter(Boolean).join(" · "),
    dob: r.dob,
    number: r.id,
  }));
  return Response.json({ users, payers, subscribers: [...subscribers, ...policyholders, ...customers, ...players] }, { headers: { "Cache-Control": "no-store" } });
}

export const GET = tenantRequest(handleGET);
