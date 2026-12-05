// The telcos and ISPs pack (Dec 4, docs/EXPANSION.md Part C step 3): the Telco Connector contract, the simulated telco for
// sample clients, the identity check against the telco's records, and every telco tool's checks in DEMO-SPEC's order.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { seedTelco } from "../lib/telco/seed.ts";
import { simulatedTelco } from "../lib/telco/simulated.ts";
import { httpTelco } from "../lib/telco/http.ts";
import { serveTelco } from "../lib/telco/serve.ts";
import { forgetSampleCache } from "../lib/sample.ts";
import { withTenant } from "../lib/tenant.ts";
import { runTool, type ToolCtx, type ToolResult, type StreamEvent } from "../lib/tools.ts";
import { createConversation, verifiedUser, type Conversation } from "../lib/session.ts";
import { checkIdentity } from "../lib/identity.ts";
import { RULE_SET } from "../lib/ruleSet.ts";
import { TELCO_RULES } from "../lib/packs/telcoRules.ts";
import { isEngineRule } from "../lib/packs/index.ts";
import { INTERNAL_LIMIT } from "../lib/toolkit.ts";
import { categoryOf } from "../lib/cases.ts";
import { TELCO_PACK } from "../lib/packs/telco.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const T = "test-telco";
const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };

async function setUp() {
  const cl = await import("../lib/backoffice/clients.ts");
  await seed(raw!, new Date());
  await tearDown();
  assert.ok((await cl.addClient(sql!, owner, { name: "Test Telco", kind: "other", useCase: "telco", markets: ["KE"] })).ok);
  await raw!`update tenants set sample = true where id = ${T}`;
  forgetSampleCache();
  await seedTelco(sql!, T);
}

async function tearDown() {
  for (const t of ["telco_actions", "telco_line_checks", "telco_outages", "telco_bills", "telco_purchases", "telco_lines", "telco_plans", "telco_subscribers", "telco_accounts",
    "audit_log", "conversations", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
  await raw!`delete from ops_access_log where tenant_id = ${T}`;
  await raw!`delete from tenants where id = ${T}`;
  forgetSampleCache();
}

/** A conversation in the telco client, verified as this subscriber (or not). */
async function session(subscriber: string | null) {
  const now = new Date();
  const conv = await createConversation(sql!, randomUUID(), null);
  let c: Conversation = conv;
  if (subscriber) {
    await sql!`update conversations set verified_user_id = ${subscriber}, verified_at = ${now}, last_activity = ${now} where tenant_id = ${T} and id = ${conv.id}`;
    c = { ...conv, verified_user_id: subscriber, verified_at: now, last_activity: now };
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

test("telco contract: the HTTP client and the served paths match the OpenAPI file and the simulated telco", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      const sim = simulatedTelco(sql!);
      // A fake network: the HTTP client's requests answered by serveTelco over the simulated telco.
      const fetcher = (async (u: URL | string, init?: RequestInit) => {
        const url = new URL(String(u));
        assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer test-key-123456");
        const path = url.pathname.replace(/^\/v1\//, "").split("/").filter(Boolean).map(decodeURIComponent);
        const r = await serveTelco(sim, init?.method ?? "GET", path, url.searchParams, init?.body ? JSON.parse(String(init.body)) : null, (init?.headers as Record<string, string>)["Idempotency-Key"] ?? null);
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      const http = httpTelco("https://telco.example/v1", "test-key-123456", fetcher);
      assert.deepEqual(await http.verifyIdentity({ full_name: "Wanjiru Kamau", date_of_birth: "1992-04-18", number: "0712 345 678" }), { subscriber_id: "SUB-1" });
      assert.deepEqual(await http.getSubscriber("SUB-1"), await sim.getSubscriber("SUB-1"));
      assert.equal(await http.getSubscriber("nobody"), null);
      assert.deepEqual(await http.listLines("AC-1002"), await sim.listLines("AC-1002"));
      assert.deepEqual(await http.searchPurchases("AC-1001", { kind: "data" }), await sim.searchPurchases("AC-1001", { kind: "data" }));
      assert.deepEqual(await http.listBills("AC-1002", {}), await sim.listBills("AC-1002", {}));
      assert.deepEqual(await http.listPlans({ kind: "broadband" }), await sim.listPlans({ kind: "broadband" }));
      assert.deepEqual(await http.getNetworkStatus({ area: "Lavington" }), await sim.getNetworkStatus({ area: "Lavington" }));
      assert.deepEqual(await http.checkLine("AC-1002", "LN-1003"), await sim.checkLine("AC-1002", "LN-1003"));
      assert.equal(await http.checkLine("AC-1001", "LN-1003"), null, "another account's line is not found");
      assert.equal((await http.changePlan("AC-1002", "LN-1003", "PL-FIBRE40", { reference: "PLN-1", requested_by: "test" }, "k1")).status, "changed");
      assert.equal((await http.restartRouter("AC-1002", "LN-1002", { reference: "RST-1", requested_by: "test" }, "k2")).status, "not_broadband");
      // Only the last 4 digits of any number leave the telco.
      for (const l of await http.listLines("AC-2001")) assert.equal(l.number_last4.length, 4);
    });
    // Every path the server answers is in the OpenAPI file, and nothing else.
    const yaml = fs.readFileSync(new URL("../public/openapi/telco-connector-v1.yaml", import.meta.url), "utf8");
    const paths = [...yaml.matchAll(/^  (\/[^:]+):$/gm)].map((m) => m[1]).sort();
    const served = [...fs.readFileSync(new URL("../lib/telco/serve.ts", import.meta.url), "utf8").matchAll(/^\/\/ {3}.*$/gm)]
      .flatMap((l) => [...l[0].matchAll(/(?:GET|POST)\s+(\/\S+)/g)].map((m) => m[1])).map((x) => x.replace(/\{id\}/g, "{accountId}").replace(/\{pid\}/g, "{purchaseId}").replace(/\{lid\}/g, "{lineId}"))
      .map((p) => (p === "/subscribers/{accountId}" ? "/subscribers/{subscriberId}" : p));
    assert.deepEqual([...new Set(served)].sort(), paths);
  } finally {
    await tearDown();
  }
});

test("telco client: its rules, Alexis on, the identity check against the telco's records, banking tools refused", { skip }, async () => {
  await setUp();
  try {
    const ids = (await raw!`select id from rules where tenant_id = ${T}`).map((r) => r.id as string).sort();
    assert.deepEqual(ids, RULE_SET.filter((r) => isEngineRule(r) || TELCO_RULES.some((t) => t.id === r.id)).map((r) => r.id).sort());
    assert.ok(ids.includes("identity_attempts"), "the identity check's limit is the engine's");
    const demo = (await raw!`select id from rules where tenant_id = 'demo'`).map((r) => r.id as string);
    assert.ok(!demo.some((id) => TELCO_RULES.some((t) => t.id === id)), "a bank gets none of the telco's rules");
    await withTenant(T, async () => {
      const { operations } = await import("../lib/agent.ts");
      assert.equal((await operations(sql!)).alexisOn, true);
      // Full name, date of birth, and the number (any spacing, with or without the country code).
      assert.equal(await checkIdentity(sql!, { full_name: "brian otieno", date_of_birth: "1987-09-02", registration_number: "0722 908 114" }), "SUB-2");
      assert.equal(await checkIdentity(sql!, { full_name: "Brian Otieno", date_of_birth: "1987-09-02", registration_number: "44102287" }), null, "the home internet number is a line's, not the subscriber's own");
      assert.equal(await checkIdentity(sql!, { full_name: "Brian Otieno", date_of_birth: "1987-09-03", registration_number: "+254722908114" }), null);
      const s = await session(null);
      const r = await runTool("verify_subscriber", {}, s.ctx());
      assert.equal(typeof r, "symbol", "the form is shown");
      assert.deepEqual(s.events.find((e) => e.type === "identity_form"), { type: "identity_form", label: "Your mobile number, or your home internet account number" });
      assert.match((await call(s, "get_lines")).reason!, /Run verify_subscriber first/);
      const g = await session("SUB-3");
      assert.deepEqual([g.user!.business_name, g.user!.role, g.user!.personal], ["Amani Supplies Ltd", "payment_rights", false]);
      assert.equal((await session("SUB-4")).user!.role, "view_only");
      // A bank's tool isn't Alexis's here, even asked for by name.
      assert.match((await call(g, "get_balance")).reason!, /no tool called get_balance/);
    });
    // And a telco's tool isn't Alexis's at the bank.
    const { createConversation: cc } = await import("../lib/session.ts");
    const conv = await cc(sql!, randomUUID(), null);
    const r = (await runTool("get_plans", {}, { sql: sql!, conv, user: null, now: new Date(), toolUseId: randomUUID(), emit: () => {} })) as ToolResult;
    assert.match(r.reason!, /no tool called get_plans/);
    // The customer's own words are read against the telco's categories (a telco's "card" isn't a bank card).
    assert.equal(categoryOf([], [], "my scratch card airtime didn't load", TELCO_PACK), "Airtime and data");
    assert.equal(categoryOf([], [], "my router has a red light", TELCO_PACK), "Home internet and devices");
  } finally {
    await tearDown();
  }
});

test("telco tools: airtime and data (send again, refund, cap, limit, hold, role), plans, network, line check, router restart", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      // Wanjiru: a failed bundle, airtime pending 40 minutes, airtime pending 5 minutes.
      const w = await session("SUB-1");
      const list = (await call(w, "get_purchases")).data as { purchases: { purchase: string; status: string; next?: string; for_number?: string }[] };
      const byId = Object.fromEntries(list.purchases.map((p) => [p.purchase, p]));
      assert.match(byId["TP-50101"].next!, /refund_purchase/);
      assert.match(byId["TP-50102"].next!, /resend_purchase/);
      assert.match(byId["TP-50104"].next!, /normal time/);
      assert.equal(byId["TP-50101"].for_number, "•••• 5678");
      assert.match((await call(w, "resend_purchase", { purchase_id: "TP-50104" })).reason!, /within the normal time/);
      assert.match((await call(w, "resend_purchase", { purchase_id: "TP-50101" })).reason!, /refunded/);
      assert.match((await call(w, "resend_purchase", { purchase_id: "TP-50103" })).reason!, /delivered/);
      // Send again: nothing happens without her yes; then once.
      const ask = await call(w, "resend_purchase", { purchase_id: "TP-50102" });
      assert.match(ask.reason!, /CONFIRMATION_NEEDED/);
      assert.ok(w.events.some((e) => e.type === "confirm"));
      assert.equal((await raw!`select status from telco_purchases where tenant_id = ${T} and id = 'TP-50102'`)[0].status, "pending");
      await yes(w);
      const sent = await call(w, "resend_purchase", { purchase_id: "TP-50102" });
      assert.ok(sent.ok && /^RSD-/.test(sent.reference!), JSON.stringify(sent));
      const again = await call(w, "resend_purchase", { purchase_id: "TP-50102" });
      assert.equal(again.reference, sent.reference, "a second attempt returns the first reference");
      // Refund the failed bundle, once.
      assert.match((await call(w, "refund_purchase", { purchase_id: "TP-50101" })).reason!, /CONFIRMATION_NEEDED/);
      await yes(w);
      const refunded = await call(w, "refund_purchase", { purchase_id: "TP-50101" });
      assert.ok(refunded.ok && /^TRF-/.test(refunded.reference!));
      assert.equal((await call(w, "refund_purchase", { purchase_id: "TP-50101" })).reference, refunded.reference);
      assert.match((await call(w, "refund_purchase", { purchase_id: "TP-50103" })).reason!, /delivered/);
      // Another account's purchase isn't found.
      assert.match((await call(w, "refund_purchase", { purchase_id: "TP-50202" })).reason!, /No airtime or data purchase/);

      // Grace (Amani Supplies): a bundle on a review hold, and a top-up above the cap.
      const g = await session("SUB-3");
      const held = await call(g, "refund_purchase", { purchase_id: "TP-50201" });
      assert.match(held.reason!, /review hold: no reason/);
      const lines = ((await call(g, "get_lines")).data as { lines: Record<string, string>[] }).lines;
      assert.deepEqual(Object.keys(lines.find((l) => l.line === "LN-2003")!).sort(), ["line", "note", "number", "status", "type"], "a held line shows the hold and nothing else");
      const big = await call(g, "refund_purchase", { purchase_id: "TP-50202" });
      assert.ok(big.reason!.includes(INTERNAL_LIMIT) && !/2,000|2000|5,000/.test(big.reason!), "the cap stays internal");
      const [panel] = await raw!`select refusal_reason from audit_log where tenant_id = ${T} and tool = 'refund_purchase' order by id desc limit 1`;
      assert.match(panel.refusal_reason, /above the 2,000\.00 KES refund cap/);
      // The per-account limit: two refunds in 30 days, then the team decides.
      await raw!`insert into telco_actions (tenant_id, reference, kind, record_id, account_id) values (${T}, 'TRF-1', 'refund', 'X1', 'AC-2001'), (${T}, 'TRF-2', 'refund', 'X2', 'AC-2001')`;
      await raw!`update telco_purchases set amount = 100 where tenant_id = ${T} and id = 'TP-50202'`;
      assert.ok((await call(g, "refund_purchase", { purchase_id: "TP-50202" })).reason!.includes(INTERNAL_LIMIT));
      // David uses a line on Amani's account: information, no changes.
      const d = await session("SUB-4");
      assert.ok((await call(d, "get_purchases")).ok);
      assert.match((await call(d, "refund_purchase", { purchase_id: "TP-50202" })).reason!, /can't make changes/);
      // A switch off on the Rules screen: refused before anything else.
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'action_resend_purchase'`;
      assert.match((await call(d, "resend_purchase", { purchase_id: "TP-50202" })).reason!, /switched off/);
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'see_telco_bills'`;
      assert.match((await call(g, "get_bills")).reason!, /not to see bills/);
      await raw!`update rules set value = 'on' where tenant_id = ${T} and id = 'see_telco_bills'`;

      // Brian: bills, a plan change, the network, his line and a router restart.
      const b = await session("SUB-2");
      const bills = ((await call(b, "get_bills")).data as { bills: { bill: string; status: string; made_of: string[] }[] }).bills;
      assert.deepEqual(bills.map((x) => x.status.split(" ")[0]), ["Not", "Paid"]);
      assert.equal(bills[0].made_of.length, 3);
      assert.match((await call(b, "change_plan", { line_id: "LN-1002", plan_id: "PL-FIBRE40" })).reason!, /isn't available for this line/);
      assert.match((await call(b, "change_plan", { line_id: "LN-1002", plan_id: "PL-TALK20" })).reason!, /already on/);
      assert.match((await call(b, "change_plan", { line_id: "LN-1002", plan_id: "PL-UNL50" })).reason!, /CONFIRMATION_NEEDED/);
      await yes(b);
      const changed = await call(b, "change_plan", { line_id: "LN-1002", plan_id: "PL-UNL50" });
      assert.ok(changed.ok && /^PLN-/.test(changed.reference!));
      assert.equal((await raw!`select plan_id from telco_lines where tenant_id = ${T} and id = 'LN-1002'`)[0].plan_id, "PL-UNL50");
      // No outage where Brian lives; one in Lavington (no identity needed to ask).
      assert.equal(((await call(b, "check_network_status")).data as { outages: unknown[] }).outages.length, 0);
      const anon = await session(null);
      const lav = (await call(anon, "check_network_status", { area: "Lavington" })).data as { outages: { status: string; teams_estimate?: string }[] };
      assert.equal(lav.outages[0].status, "Being repaired");
      assert.ok(lav.outages[0].teams_estimate);
      const check = (await call(b, "check_line", { line_id: "LN-1003" })).data as { online: string; fault: string; next?: string };
      assert.equal(check.online, "Offline");
      assert.match(check.next!, /restart_router/);
      assert.match((await call(b, "restart_router", { line_id: "LN-1002" })).reason!, /mobile line/);
      assert.match((await call(b, "restart_router", { line_id: "LN-1003" })).reason!, /CONFIRMATION_NEEDED/);
      await yes(b);
      const restarted = await call(b, "restart_router", { line_id: "LN-1003" });
      assert.ok(restarted.ok && /^RST-/.test(restarted.reference!));
      assert.equal(((await call(b, "check_line", { line_id: "LN-1003" })).data as { online: string }).online, "Online", "the restart cleared the router fault");
      assert.equal((await call(b, "restart_router", { line_id: "LN-1003" })).reference, restarted.reference, "not twice within the rule's time");
      // During a known outage in the area, a restart won't help.
      await raw!`update telco_lines set area = 'Lavington, Nairobi' where tenant_id = ${T} and id = 'LN-1003'`;
      await raw!`delete from telco_actions where tenant_id = ${T} and kind = 'restart'`;
      assert.match((await call(b, "restart_router", { line_id: "LN-1003" })).reason!, /known outage/);
      // Every call is in the audit log, refusals included.
      const [{ n }] = await raw!`select count(*)::int as n from audit_log where tenant_id = ${T} and tool in ('get_purchases','resend_purchase','refund_purchase','change_plan','restart_router','check_line','check_network_status','get_bills','get_lines')`;
      assert.ok(n >= 30, String(n));
    });
  } finally {
    await tearDown();
  }
});

// Part C step 4 (Dec 4): the Demo telco beside the Demo bank.
test("demo telco: set up with the demo and reset with it; the customer app can play only a sample client's customer", { skip }, async () => {
  const { DEMO_TELCO } = await import("../lib/seed.ts");
  const { useSampleClient } = await import("../lib/sample.ts");
  const { tenantId, tenantRequest } = await import("../lib/tenant.ts");
  const { ruleInUseCase } = await import("../lib/packs/index.ts");
  await seed(raw!, new Date());
  forgetSampleCache();
  const [t] = await raw!`select name, use_case, sample, status, country from tenants where id = ${DEMO_TELCO}`;
  assert.deepEqual({ ...t }, { name: "Demo telco", use_case: "telco", sample: true, status: "live", country: "KE" });
  // Its rules are the engine's and the telco pack's; its records the simulated telco's; a sample team like the bank's.
  const ids = (await raw!`select id from rules where tenant_id = ${DEMO_TELCO}`).map((r) => r.id).sort();
  assert.deepEqual(ids, RULE_SET.filter((r) => ruleInUseCase(r, "telco")).map((r) => r.id).sort());
  assert.equal((await raw!`select count(*)::int as n from telco_subscribers where tenant_id = ${DEMO_TELCO}`)[0].n, 4);
  assert.deepEqual((await raw!`select role from staff_users where tenant_id = ${DEMO_TELCO} and demo order by role`).map((r) => r.role),
    ["compliance", "it_admin", "management", "operations_admin", "supervisor", "support_agent"]);
  // The demo bank's records stay the demo bank's: no telco rule there, no banking rule here.
  assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = 'demo' and id like 'telco_%'`)[0].n, 0);
  assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = ${DEMO_TELCO} and id = 'settle_faster_payments'`)[0].n, 0);

  // A subscriber picked in the customer app: the conversation is the Demo telco's and knows who it's with.
  const id = randomUUID();
  await tenantRequest(async () => {
    assert.equal(await useSampleClient(sql!, DEMO_TELCO), true);
    assert.equal(tenantId(), DEMO_TELCO);
    await createConversation(sql!, id, "SUB-2");
  })();
  const [c] = await raw!`select tenant_id, customer_name from conversations where id = ${id}`;
  assert.deepEqual({ ...c }, { tenant_id: DEMO_TELCO, customer_name: "Brian Otieno" });
  await raw!`update telco_lines set status = 'suspended' where tenant_id = ${DEMO_TELCO} and id = 'LN-1001'`;

  // Only a sample client can be named: a real client (or nonsense) leaves the request as the Demo bank's.
  await setUp();
  await raw!`update tenants set sample = false where id = ${T}`;
  forgetSampleCache();
  await tenantRequest(async () => {
    for (const x of [T, "nobody-here", "../demo", 42, null]) assert.equal(await useSampleClient(sql!, x), false);
    assert.equal(tenantId(), "demo");
  })();
  await tearDown();

  // Reset demo empties its conversations and reloads its records.
  await seed(raw!, new Date());
  assert.equal((await raw!`select count(*)::int as n from conversations where tenant_id = ${DEMO_TELCO}`)[0].n, 0);
  assert.equal((await raw!`select status from telco_lines where tenant_id = ${DEMO_TELCO} and id = 'LN-1001'`)[0].status, "active");
});
