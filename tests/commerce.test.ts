// The online commerce pack (Dec 5, docs/EXPANSION.md Part C step 3): the Commerce Connector contract, the simulated shop for
// sample clients, the identity check by the email on the account, and every commerce tool's checks in DEMO-SPEC's order.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { seedShop } from "../lib/commerce/seed.ts";
import { simulatedShop } from "../lib/commerce/simulated.ts";
import { httpShop } from "../lib/commerce/http.ts";
import { serveShop } from "../lib/commerce/serve.ts";
import { forgetSampleCache } from "../lib/sample.ts";
import { withTenant } from "../lib/tenant.ts";
import { runTool, type ToolCtx, type ToolResult, type StreamEvent } from "../lib/tools.ts";
import { createConversation, verifiedUser, type Conversation } from "../lib/session.ts";
import { checkIdentity, readAnswers } from "../lib/identity.ts";
import { RULE_SET } from "../lib/ruleSet.ts";
import { COMMERCE_RULES } from "../lib/packs/commerceRules.ts";
import { isEngineRule } from "../lib/packs/index.ts";
import { INTERNAL_LIMIT } from "../lib/toolkit.ts";
import { categoryOf } from "../lib/cases.ts";
import { COMMERCE_PACK } from "../lib/packs/commerce.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const T = "test-shop";
const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };

async function setUp() {
  const cl = await import("../lib/backoffice/clients.ts");
  await seed(raw!, new Date());
  await tearDown();
  assert.ok((await cl.addClient(sql!, owner, { name: "Test Shop", kind: "other", useCase: "commerce", markets: ["ZA"] })).ok);
  await raw!`update tenants set sample = true where id = ${T}`;
  forgetSampleCache();
  await seedShop(sql!, T, new Date());
}

async function tearDown() {
  for (const t of ["com_actions", "com_payouts", "com_vouchers", "com_returns", "com_orders", "com_trips", "com_food_orders", "com_customers",
    "escalations", "audit_log", "conversations", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
  await raw!`delete from ops_access_log where tenant_id = ${T}`;
  await raw!`delete from tenants where id = ${T}`;
  forgetSampleCache();
}

/** A conversation in the shop, verified as this customer (or not). */
async function session(customer: string | null) {
  const now = new Date();
  const conv = await createConversation(sql!, randomUUID(), null);
  let c: Conversation = conv;
  if (customer) {
    await sql!`update conversations set verified_user_id = ${customer}, verified_at = ${now}, last_activity = ${now} where tenant_id = ${T} and id = ${conv.id}`;
    c = { ...conv, verified_user_id: customer, verified_at: now, last_activity: now };
  }
  const user = await verifiedUser(sql!, c, now);
  const events: StreamEvent[] = [];
  const ctx = (): ToolCtx => ({ sql: sql!, conv: c, user, now, toolUseId: randomUUID(), emit: (e) => events.push(e) });
  return { conv: c, user, events, ctx };
}
type S = Awaited<ReturnType<typeof session>>;
const call = async (s: S, name: string, input: unknown = {}) => (await runTool(name, input, s.ctx())) as ToolResult;
async function yes(s: S) {
  const [row] = await sql!`update conversations set pending_action = jsonb_set(pending_action, '{confirmed}', 'true') where tenant_id = ${T} and id = ${s.conv.id} returning pending_action`;
  s.conv.pending_action = row.pending_action;
}

test("commerce contract: the HTTP client and the served paths match the OpenAPI file and the simulated shop", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      const sim = simulatedShop(sql!);
      const fetcher = (async (u: URL | string, init?: RequestInit) => {
        const url = new URL(String(u));
        assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer test-key-123456");
        const path = url.pathname.replace(/^\/v1\//, "").split("/").filter(Boolean).map(decodeURIComponent);
        const r = await serveShop(sim, init?.method ?? "GET", path, url.searchParams, init?.body ? JSON.parse(String(init.body)) : null, (init?.headers as Record<string, string>)["Idempotency-Key"] ?? null);
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      const http = httpShop("https://shop.example/v1", "test-key-123456", fetcher);
      assert.deepEqual(await http.verifyIdentity({ full_name: "Thandi Mokoena", email: " Thandi.Mokoena@example.com", order_number: "ord 10421" }), { customer_id: "SC-1" });
      assert.deepEqual(await http.verifyIdentity({ full_name: "Thandi Mokoena", email: "thandi.mokoena@example.com", order_number: "ORD-10402" }), { customer_id: null }, "someone else's order number");
      assert.deepEqual(await http.verifyIdentity({ full_name: "Sipho Ndlovu", email: "sipho@ndlovucrafts.example.com", order_number: "PO-552" }), { customer_id: "SC-4" }, "a seller's payout number");
      assert.deepEqual(await http.getCustomer("SC-4"), await sim.getCustomer("SC-4"));
      assert.equal(await http.getCustomer("nobody"), null);
      assert.deepEqual(await http.listOrders("SC-1", {}), await sim.listOrders("SC-1", {}));
      assert.deepEqual(await http.listOrders("SC-1", { id: "ORD-10402" }), [], "another customer's order is not theirs");
      assert.deepEqual(await http.listReturns("SC-2"), await sim.listReturns("SC-2"));
      assert.deepEqual(await http.listVouchers("SC-3"), await sim.listVouchers("SC-3"));
      assert.deepEqual(await http.listPayouts("SC-4"), await sim.listPayouts("SC-4"));
      assert.equal((await http.cancelOrder("SC-1", "ORD-10421", { reference: "CAN-1", requested_by: "test" }, "k1")).status, "shipped");
      const ret = await http.startReturn("SC-1", "ORD-10388", { items: ["Running trainers, size 6"], reason: "Too small" }, { reference: "RTN-1", requested_by: "test" }, "k2");
      assert.ok(ret.accepted && /^RET-\d+$/.test(ret.return_id!), JSON.stringify(ret));
      assert.equal(ret.label_sent_to, "t•••@example.com");
      assert.equal((await http.refundPayment("SC-2", "ORD-10415", { reference: "REF-1", requested_by: "test" }, "k3")).status, "paid", "nothing to refund");
      // No card or account numbers leave the shop: a payment method in words only.
      for (const o of await http.listOrders("SC-3", {})) assert.ok(!/\d{6,}/.test(o.paid_with), o.paid_with);
    });
    // Every path the server answers is in the OpenAPI file, and nothing else.
    const yaml = fs.readFileSync(new URL("../public/openapi/commerce-connector-v1.yaml", import.meta.url), "utf8");
    const paths = [...yaml.matchAll(/^  (\/[^:]+):$/gm)].map((m) => m[1]).sort();
    const served = [...fs.readFileSync(new URL("../lib/commerce/serve.ts", import.meta.url), "utf8").matchAll(/^\/\/ {3}.*$/gm)]
      .flatMap((l) => [...l[0].matchAll(/(?:GET|POST)\s+(\/\S+)/g)].map((m) => m[1]))
      .map((x) => x.replace(/\{id\}/g, "{customerId}").replace(/\{oid\}/g, "{orderId}").replace(/\{tid\}/g, "{tripId}"));
    assert.deepEqual([...new Set(served)].sort(), paths);
  } finally {
    await tearDown();
  }
});

test("commerce client: its rules, Alexis on, the identity check by email, other packs' tools refused", { skip }, async () => {
  await setUp();
  try {
    const ids = (await raw!`select id from rules where tenant_id = ${T}`).map((r) => r.id as string).sort();
    assert.deepEqual(ids, RULE_SET.filter((r) => isEngineRule(r) || COMMERCE_RULES.some((t) => t.id === r.id)).map((r) => r.id).sort());
    const demo = (await raw!`select id from rules where tenant_id = 'demo'`).map((r) => r.id as string);
    assert.ok(!demo.some((id) => COMMERCE_RULES.some((t) => t.id === id)), "a bank gets none of the shop's rules");
    // Every channel reads the form's answers the same way: a date of birth, or the email on the account.
    assert.deepEqual(readAnswers({ full_name: "Thandi Mokoena", email: "thandi.mokoena@example.com", registration_number: "ORD-10421" }),
      { full_name: "Thandi Mokoena", date_of_birth: "", registration_number: "ORD-10421", email: "thandi.mokoena@example.com" });
    assert.equal(readAnswers({ full_name: "Thandi Mokoena", registration_number: "ORD-10421" }), undefined, "no date of birth and no email is no answer");
    await withTenant(T, async () => {
      const { operations } = await import("../lib/agent.ts");
      assert.equal((await operations(sql!)).alexisOn, true);
      const answers = (full_name: string, email: string, n: string) => ({ full_name, date_of_birth: "", registration_number: n, email });
      assert.equal(await checkIdentity(sql!, answers("thandi mokoena", "THANDI.MOKOENA@example.com", "ORD 10388")), "SC-1");
      assert.equal(await checkIdentity(sql!, answers("Thandi Mokoena", "thandi@example.com", "ORD-10388")), null, "the wrong email");
      assert.equal(await checkIdentity(sql!, answers("Lerato Dlamini", "lerato.dlamini@example.com", "ORD-10421")), null, "another customer's order");
      assert.equal(await checkIdentity(sql!, answers("Sipho Ndlovu", "sipho@ndlovucrafts.example.com", "PO-551")), "SC-4");
      const s = await session(null);
      assert.equal(typeof (await runTool("verify_shopper", {}, s.ctx())), "symbol", "the form is shown");
      assert.deepEqual(s.events.find((e) => e.type === "identity_form"), { type: "identity_form", label: "One of your order or trip numbers (or, for a partner, a payout number)", second: "email" });
      assert.match((await call(s, "get_orders")).reason!, /Run verify_shopper first/);
      const sipho = await session("SC-4");
      assert.deepEqual([sipho.user!.business_name, sipho.user!.personal], ["Ndlovu Crafts", false]);
      const thandi = await session("SC-1");
      assert.deepEqual([thandi.user!.first_name, thandi.user!.personal], ["Thandi", true]);
      // A bank's, a telco's or an insurer's tool isn't Alexis's here, even asked for by name.
      for (const name of ["get_balance", "get_lines", "get_claims"]) assert.match((await call(thandi, name)).reason!, new RegExp(`no tool called ${name}`));
    });
    // And a shop's tool isn't Alexis's at the bank.
    const conv = await createConversation(sql!, randomUUID(), null);
    const r = (await runTool("get_orders", {}, { sql: sql!, conv, user: null, now: new Date(), toolUseId: randomUUID(), emit: () => {} })) as ToolResult;
    assert.match(r.reason!, /no tool called get_orders/);
    assert.equal(categoryOf([], [], "my parcel hasn't arrived", COMMERCE_PACK), "Orders and delivery");
    assert.equal(categoryOf([], [], "I was charged twice for my order", COMMERCE_PACK), "Payments");
    assert.equal(categoryOf([], [], "I want to return these shoes", COMMERCE_PACK), "Returns and refunds");
  } finally {
    await tearDown();
  }
});

test("commerce tools: orders and tracking, cancel, return (window, not returnable, cap), refund a double charge, hold, vouchers, payouts", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      // Thandi: one parcel on its way, one being packed, one delivered 10 days ago.
      const t = await session("SC-1");
      const orders = ((await call(t, "get_orders")).data as { orders: Record<string, unknown>[] }).orders;
      assert.deepEqual(orders.map((o) => o.order).sort(), ["ORD-10388", "ORD-10421", "ORD-10433"]);
      const jacket = ((await call(t, "get_orders", { order_id: "ord-10421" })).data as { orders: Record<string, unknown>[] }).orders[0];
      assert.equal(jacket.status, "On its way");
      assert.ok(jacket.couriers_estimate && !("days_past_estimate" in jacket), JSON.stringify(jacket));
      assert.ok((jacket.tracking_events as string[]).length === 3);
      assert.match(((await call(t, "get_orders", { order_id: "ORD-10402" })).data as { note: string }).note, /No order with that number/, "another customer's order");

      // Cancel: not once it has shipped; the packed one after her yes, once.
      assert.match((await call(t, "cancel_order", { order_id: "ORD-10421" })).reason!, /already shipped/);
      assert.match((await call(t, "cancel_order", { order_id: "ORD-10433" })).reason!, /CONFIRMATION_NEEDED/);
      assert.ok(t.events.some((e) => e.type === "confirm"));
      assert.equal((await raw!`select status from com_orders where tenant_id = ${T} and id = 'ORD-10433'`)[0].status, "packed", "nothing happens before her yes");
      await yes(t);
      const cancelled = await call(t, "cancel_order", { order_id: "ORD-10433" });
      assert.ok(cancelled.ok && /^CAN-/.test(cancelled.reference!), JSON.stringify(cancelled));
      assert.equal((await call(t, "cancel_order", { order_id: "ORD-10433" })).reference, cancelled.reference, "a second attempt returns the first reference");

      // Return: the earphones are final sale; the trainers after her yes, the label to her email (masked).
      assert.match((await call(t, "start_return", { order_id: "ORD-10388", items: ["earphones"], reason: "Don't like them" })).reason!, /not returnable/);
      assert.match((await call(t, "start_return", { order_id: "ORD-10388", items: ["a toaster"], reason: "x" })).reason!, /None of those items/);
      assert.match((await call(t, "start_return", { order_id: "ORD-10421", items: ["jacket"], reason: "x" })).reason!, /hasn't been delivered/);
      assert.match((await call(t, "start_return", { order_id: "ORD-10388", items: ["trainers"], reason: "Too small" })).reason!, /CONFIRMATION_NEEDED/);
      await yes(t);
      const ret = await call(t, "start_return", { order_id: "ORD-10388", items: ["trainers"], reason: "Too small" });
      assert.ok(ret.ok && /^RTN-/.test(ret.reference!), JSON.stringify(ret));
      assert.equal((ret.data as { label_sent_to: string }).label_sent_to, "t•••@example.com");
      assert.equal((await call(t, "start_return", { order_id: "ORD-10388", items: ["trainers"], reason: "Too small" })).reference, ret.reference);
      assert.ok(((await call(t, "get_returns")).data as { returns: unknown[] }).returns.length === 1);

      // Pieter: the double charge refunded after his yes; the late parcel goes to the team; past the return window.
      const p = await session("SC-2");
      const late = ((await call(p, "get_orders", { order_id: "ORD-10415" })).data as { orders: Record<string, unknown>[] }).orders[0];
      assert.ok(Number(late.days_past_estimate) >= 5 && /delivery_problem/.test(String(late.next)), JSON.stringify(late));
      assert.match((await call(p, "refund_payment", { order_id: "ORD-10415" })).reason!, /one charge/);
      assert.match((await call(p, "refund_payment", { order_id: "ORD-10402" })).reason!, /CONFIRMATION_NEEDED/);
      await yes(p);
      const refund = await call(p, "refund_payment", { order_id: "ORD-10402" });
      assert.ok(refund.ok && /^REF-/.test(refund.reference!), JSON.stringify(refund));
      assert.equal((await raw!`select payment_status from com_orders where tenant_id = ${T} and id = 'ORD-10402'`)[0].payment_status, "paid");
      assert.equal((await call(p, "refund_payment", { order_id: "ORD-10402" })).reference, refund.reference);
      assert.match((await call(p, "start_return", { order_id: "ORD-10350", items: ["Desk lamp"], reason: "Changed my mind" })).reason!, /past the return window/);
      const pr = ((await call(p, "get_returns")).data as { returns: Record<string, unknown>[] }).returns;
      assert.deepEqual([pr[0].return, pr[0].status], ["RET-480", "Refunded"]);

      // Lerato: the television is above the refund cap (the figure stays internal); an order on a review hold; her vouchers.
      const l = await session("SC-3");
      const over = await call(l, "start_return", { order_id: "ORD-10440", items: ["television"], reason: "Too big for the room" });
      assert.ok(over.reason!.includes(INTERNAL_LIMIT) && !/5[ ,]?000|8[ ,]?999/.test(over.reason!), String(over.reason));
      const [panel] = await raw!`select refusal_reason from audit_log where tenant_id = ${T} and tool = 'start_return' order by id desc limit 1`;
      assert.match(panel.refusal_reason, /refund cap/);
      // Run 22: a handoff she sends as out_of_scope after that refusal goes as the refusal's own trigger, to the Returns team.
      const handed = await call(l, "escalate_to_human", { trigger: "out_of_scope", urgency: "normal", request: "Return the television", checked: "ORD-10440, inside the window", did: "Tried to start the return", needed: "Approve the return", told: "Passed to the team" });
      assert.ok(handed.ok, String(handed.reason));
      const [esc] = await raw!`select trigger from escalations where tenant_id = ${T} and conversation_id = ${l.conv.id}`;
      assert.equal(esc.trigger, "return_problem");
      const held = ((await call(l, "get_orders", { order_id: "ORD-10399" })).data as { orders: Record<string, unknown>[] }).orders[0];
      assert.deepEqual(Object.keys(held).sort(), ["note", "order", "status"], "a held order shows the hold and nothing else");
      assert.match((await call(l, "cancel_order", { order_id: "ORD-10399" })).reason!, /review hold: no reason/);
      const v = (await call(l, "get_vouchers")).data as { store_credit: string; vouchers: Record<string, string>[] };
      assert.match(v.store_credit, /150/);
      assert.deepEqual(v.vouchers.map((x) => `${x.code} ${x.status}`).sort(), ["LOYAL200 Can be used", "WELCOME10 Expired"]);
      assert.match((await call(l, "get_seller_payouts")).reason!, /isn't a partner/);

      // Sipho, a marketplace seller: payouts, one on a review hold.
      const s = await session("SC-4");
      const payouts = ((await call(s, "get_seller_payouts")).data as { payouts: Record<string, string>[] }).payouts;
      assert.deepEqual(payouts.map((x) => `${x.payout} ${x.status}`).sort(), ["PO-551 Paid", "PO-552 Being paid", "PO-553 review hold"]);
      assert.deepEqual(Object.keys(payouts.find((x) => x.payout === "PO-553")!).sort(), ["note", "payout", "status"]);

      // The per-customer limit: past com_refunds_per_month in 30 days, the team decides.
      await raw!`update rules set value = '1' where tenant_id = ${T} and id = 'com_refunds_per_month'`;
      const t2 = await session("SC-1");
      await raw!`delete from com_actions where tenant_id = ${T} and kind = 'return' and record_id = 'ORD-10388'`;
      await raw!`insert into com_actions (tenant_id, reference, kind, record_id, customer_id, conversation_id) values (${T}, 'REF-1', 'refund', 'ORD-X', 'SC-1', ${t2.conv.id})`;
      const limited = await call(t2, "start_return", { order_id: "ORD-10388", items: ["trainers"], reason: "Too small" });
      assert.ok(limited.reason!.includes(INTERNAL_LIMIT), String(limited.reason));

      // Switches on the Rules screen: refused before anything else.
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'action_cancel_order'`;
      assert.match((await call(t, "cancel_order", { order_id: "ORD-10433" })).reason!, /switched off/);
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'see_orders'`;
      assert.match((await call(t, "get_orders")).reason!, /not to see orders/);
      await raw!`update rules set value = 'on' where tenant_id = ${T} and id in ('see_orders', 'action_cancel_order')`;
      // Every call is in the audit log, refusals included.
      const [{ n: rows }] = await raw!`select count(*)::int as n from audit_log where tenant_id = ${T} and tool in ('get_orders','cancel_order','start_return','refund_payment','get_returns','get_vouchers','get_seller_payouts')`;
      assert.ok(rows >= 30, String(rows));
    });
  } finally {
    await tearDown();
  }
});

// Part C step 4 for online commerce (Dec 5): the Demo shop beside the Demo bank, the Demo telco and the Demo insurer.
test("demo shop: set up with the demo and reset with it; the customer app plays its customers", { skip }, async () => {
  const { DEMO_SHOP } = await import("../lib/seed.ts");
  const { useSampleClient } = await import("../lib/sample.ts");
  const { tenantId, tenantRequest } = await import("../lib/tenant.ts");
  const { lineOfRule, ruleInUseCase } = await import("../lib/packs/index.ts");
  await seed(raw!, new Date());
  forgetSampleCache();
  const [t] = await raw!`select name, use_case, sample, status, country from tenants where id = ${DEMO_SHOP}`;
  assert.deepEqual({ ...t }, { name: "Demo shop", use_case: "commerce", sample: true, status: "live", country: "ZA" });
  const ids = (await raw!`select id from rules where tenant_id = ${DEMO_SHOP}`).map((r) => r.id).sort();
  assert.deepEqual(ids, RULE_SET.filter((r) => ruleInUseCase(r, "commerce") && [null, "shop"].includes(lineOfRule(r.id))).map((r) => r.id).sort(), "the shop line's rules and the shared ones, not rides' or food's");
  assert.equal((await raw!`select count(*)::int as n from com_customers where tenant_id = ${DEMO_SHOP}`)[0].n, 4);
  assert.deepEqual((await raw!`select role from staff_users where tenant_id = ${DEMO_SHOP} and demo order by role`).map((r) => r.role),
    ["compliance", "it_admin", "management", "operations_admin", "supervisor", "support_agent"]);
  assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = 'demo' and id like 'com_%'`)[0].n, 0);

  // A customer picked in the customer app: the conversation is the Demo shop's and knows who it's with.
  const id = randomUUID();
  await tenantRequest(async () => {
    assert.equal(await useSampleClient(sql!, DEMO_SHOP), true);
    assert.equal(tenantId(), DEMO_SHOP);
    await createConversation(sql!, id, "SC-4");
  })();
  const [c] = await raw!`select tenant_id, customer_name, holder_name from conversations where id = ${id}`;
  assert.deepEqual({ ...c }, { tenant_id: DEMO_SHOP, customer_name: "Sipho Ndlovu", holder_name: "Ndlovu Crafts" });
  await raw!`update com_orders set status = 'cancelled' where tenant_id = ${DEMO_SHOP} and id = 'ORD-10433'`;

  // Thandi's identity answers as the customer app shows them (the email on her account and her latest order).
  await withTenant(DEMO_SHOP, async () => {
    assert.equal(await checkIdentity(sql!, { full_name: "Thandi Mokoena", date_of_birth: "", email: "thandi.mokoena@example.com", registration_number: "ORD-10433" }), "SC-1");
  });

  // Reset demo empties its conversations and reloads its records.
  await seed(raw!, new Date());
  assert.equal((await raw!`select count(*)::int as n from conversations where tenant_id = ${DEMO_SHOP}`)[0].n, 0);
  assert.equal((await raw!`select status from com_orders where tenant_id = ${DEMO_SHOP} and id = 'ORD-10433'`)[0].status, "packed");
});

test("commerce routing: a handoff goes to the team its own trigger names, not the team of the order looked up first", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      const base = { urgency: "normal", request: "r", checked: "c", did: "d", needed: "n", told: "t" };
      for (const [trigger, team] of [["return_problem", "Returns team"], ["payment_problem", "Payments team"], ["delivery_problem", "Delivery team"]] as const) {
        const s = await session("SC-2");
        await call(s, "get_orders");
        const esc = await call(s, "escalate_to_human", { ...base, trigger });
        assert.equal((esc.data as { team: string }).team, team, trigger);
        const [row] = await sql!`select team from escalations where tenant_id = ${T} and reference = ${esc.reference!}`;
        assert.equal(row.team, team, trigger);
      }
    });
  } finally {
    await tearDown();
  }
});

