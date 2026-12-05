// The insurance pack (Dec 5, docs/EXPANSION.md Part C step 3): the Insurance Connector contract, the simulated insurer for
// sample clients, the identity check against the insurer's records, and every insurance tool's checks in DEMO-SPEC's order.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { seedInsurer } from "../lib/insurance/seed.ts";
import { simulatedInsurer } from "../lib/insurance/simulated.ts";
import { httpInsurer } from "../lib/insurance/http.ts";
import { serveInsurer } from "../lib/insurance/serve.ts";
import { forgetSampleCache } from "../lib/sample.ts";
import { withTenant } from "../lib/tenant.ts";
import { runTool, type ToolCtx, type ToolResult, type StreamEvent } from "../lib/tools.ts";
import { createConversation, verifiedUser, type Conversation } from "../lib/session.ts";
import { checkIdentity } from "../lib/identity.ts";
import { RULE_SET } from "../lib/ruleSet.ts";
import { INSURANCE_RULES } from "../lib/packs/insuranceRules.ts";
import { isEngineRule } from "../lib/packs/index.ts";
import { INTERNAL_LIMIT } from "../lib/toolkit.ts";
import { categoryOf } from "../lib/cases.ts";
import { INSURANCE_PACK } from "../lib/packs/insurance.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const T = "test-insurer";
const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };

async function setUp() {
  const cl = await import("../lib/backoffice/clients.ts");
  await seed(raw!, new Date());
  await tearDown();
  assert.ok((await cl.addClient(sql!, owner, { name: "Test Insurer", kind: "other", useCase: "insurance", markets: ["NG"] })).ok);
  await raw!`update tenants set sample = true where id = ${T}`;
  forgetSampleCache();
  await seedInsurer(sql!, T, new Date());
}

async function tearDown() {
  for (const t of ["ins_actions", "ins_claims", "ins_premiums", "ins_documents", "ins_wording", "ins_policies", "ins_customers", "ins_holders",
    "audit_log", "conversations", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
  await raw!`delete from ops_access_log where tenant_id = ${T}`;
  await raw!`delete from tenants where id = ${T}`;
  forgetSampleCache();
}

/** A conversation in the insurer, verified as this customer (or not). */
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

test("insurance contract: the HTTP client and the served paths match the OpenAPI file and the simulated insurer", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      const sim = simulatedInsurer(sql!);
      const fetcher = (async (u: URL | string, init?: RequestInit) => {
        const url = new URL(String(u));
        assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer test-key-123456");
        const path = url.pathname.replace(/^\/v1\//, "").split("/").filter(Boolean).map(decodeURIComponent);
        const r = await serveInsurer(sim, init?.method ?? "GET", path, url.searchParams, init?.body ? JSON.parse(String(init.body)) : null, (init?.headers as Record<string, string>)["Idempotency-Key"] ?? null);
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      const http = httpInsurer("https://insurer.example/v1", "test-key-123456", fetcher);
      assert.deepEqual(await http.verifyIdentity({ full_name: "Chidi Okeke", date_of_birth: "1985-03-12", policy_number: "pol m 20481" }), { customer_id: "CU-1" });
      assert.deepEqual(await http.verifyIdentity({ full_name: "Chidi Okeke", date_of_birth: "1985-03-12", policy_number: "POL-HL-33019" }), { customer_id: null }, "someone else's policy number");
      assert.deepEqual(await http.getCustomer("CU-3"), await sim.getCustomer("CU-3"));
      assert.equal(await http.getCustomer("nobody"), null);
      assert.deepEqual(await http.listPolicies("PH-102"), await sim.listPolicies("PH-102"));
      assert.deepEqual(await http.getWording("PH-101", "POL-M-20481"), await sim.getWording("PH-101", "POL-M-20481"));
      assert.equal(await http.getWording("PH-102", "POL-M-20481"), null, "another policyholder's policy is not found");
      assert.deepEqual(await http.listDocuments("PH-101", "POL-M-20481"), await sim.listDocuments("PH-101", "POL-M-20481"));
      assert.deepEqual(await http.listPremiums("PH-101", { policy_id: "POL-M-20481" }), await sim.listPremiums("PH-101", { policy_id: "POL-M-20481" }));
      assert.deepEqual(await http.listClaims("PH-201", {}), await sim.listClaims("PH-201", {}));
      const sent = await http.sendDocument("PH-101", "POL-M-20481", "DOC-702", { reference: "DOC-1", requested_by: "test" }, "k1");
      assert.deepEqual([sent.status, sent.sent_to], ["sent", "c•••@example.com"]);
      assert.equal((await http.setAutoRenew("PH-102", "POL-H-11502", false, { reference: "REN-1", requested_by: "test" }, "k2")).status, "policy_lapsed");
      const claim = await http.startClaim("PH-101", "POL-M-20481", { incident_date: "2026-12-01", what_happened: "Windscreen cracked", where: "Lekki" }, { reference: "CLR-1", requested_by: "test" }, "k3");
      assert.ok(claim.accepted && /^CLM-\d+$/.test(claim.claim_id!), JSON.stringify(claim));
      // No card or account numbers leave the insurer: a payment method in words only.
      for (const p of await http.listPremiums("PH-101", {})) assert.ok(!/\d{6,}/.test(p.paid_with), p.paid_with);
    });
    // Every path the server answers is in the OpenAPI file, and nothing else.
    const yaml = fs.readFileSync(new URL("../public/openapi/insurance-connector-v1.yaml", import.meta.url), "utf8");
    const paths = [...yaml.matchAll(/^  (\/[^:]+):$/gm)].map((m) => m[1]).sort();
    const served = [...fs.readFileSync(new URL("../lib/insurance/serve.ts", import.meta.url), "utf8").matchAll(/^\/\/ {3}.*$/gm)]
      .flatMap((l) => [...l[0].matchAll(/(?:GET|POST)\s+(\/\S+)/g)].map((m) => m[1]))
      .map((x) => x.replace(/^\/customers\/\{id\}$/, "/customers/{customerId}").replace(/\{id\}/g, "{holderId}").replace(/\{pid\}/g, "{policyId}").replace(/\{did\}/g, "{documentId}").replace(/\{rid\}/g, "{premiumId}"));
    assert.deepEqual([...new Set(served)].sort(), paths);
  } finally {
    await tearDown();
  }
});

test("insurance client: its rules, Alexis on, the identity check against the insurer's records, other packs' tools refused", { skip }, async () => {
  await setUp();
  try {
    const ids = (await raw!`select id from rules where tenant_id = ${T}`).map((r) => r.id as string).sort();
    assert.deepEqual(ids, RULE_SET.filter((r) => isEngineRule(r) || INSURANCE_RULES.some((t) => t.id === r.id)).map((r) => r.id).sort());
    const demo = (await raw!`select id from rules where tenant_id = 'demo'`).map((r) => r.id as string);
    assert.ok(!demo.some((id) => INSURANCE_RULES.some((t) => t.id === id)), "a bank gets none of the insurer's rules");
    await withTenant(T, async () => {
      const { operations } = await import("../lib/agent.ts");
      assert.equal((await operations(sql!)).alexisOn, true);
      // Full name, date of birth, and a policy number they hold or are covered under (any spacing or case).
      assert.equal(await checkIdentity(sql!, { full_name: "chidi okeke", date_of_birth: "1985-03-12", registration_number: "POL M 20481" }), "CU-1");
      assert.equal(await checkIdentity(sql!, { full_name: "Tobi Adebayo", date_of_birth: "1988-11-02", registration_number: "POL-HL-33019" }), "CU-3");
      assert.equal(await checkIdentity(sql!, { full_name: "Tobi Adebayo", date_of_birth: "1988-11-03", registration_number: "POL-HL-33019" }), null);
      assert.equal(await checkIdentity(sql!, { full_name: "Chidi Okeke", date_of_birth: "1985-03-12", registration_number: "POL-F-50210" }), null, "another policyholder's number");
      const s = await session(null);
      assert.equal(typeof (await runTool("verify_policyholder", {}, s.ctx())), "symbol", "the form is shown");
      assert.deepEqual(s.events.find((e) => e.type === "identity_form"), { type: "identity_form", label: "A policy number (on your schedule or certificate)" });
      assert.match((await call(s, "get_policies")).reason!, /Run verify_policyholder first/);
      const n = await session("CU-4");
      assert.deepEqual([n.user!.business_name, n.user!.role, n.user!.personal], ["Bayo Logistics Ltd", "payment_rights", false]);
      const tobi = await session("CU-3");
      assert.deepEqual([tobi.user!.business_name, tobi.user!.role], ["Funmi Adebayo", "view_only"]);
      // A bank's or a telco's tool isn't Alexis's here, even asked for by name.
      assert.match((await call(n, "get_balance")).reason!, /no tool called get_balance/);
      assert.match((await call(n, "get_lines")).reason!, /no tool called get_lines/);
    });
    // And an insurer's tool isn't Alexis's at the bank.
    const conv = await createConversation(sql!, randomUUID(), null);
    const r = (await runTool("get_claims", {}, { sql: sql!, conv, user: null, now: new Date(), toolUseId: randomUUID(), emit: () => {} })) as ToolResult;
    assert.match(r.reason!, /no tool called get_claims/);
    assert.equal(categoryOf([], [], "someone hit my car this morning", INSURANCE_PACK), "Claims");
    assert.equal(categoryOf([], [], "my premium payment failed", INSURANCE_PACK), "Premiums and renewals");
  } finally {
    await tearDown();
  }
});

test("insurance tools: policies, wording, documents, premiums (collect again, grace), renewal, claims (limits, hold, role, once)", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      // Chidi: motor policy, a failed premium 6 days ago, a claim waiting for a police abstract.
      const c = await session("CU-1");
      const pol = ((await call(c, "get_policies")).data as { policies: Record<string, string>[] }).policies;
      assert.equal(pol.length, 1);
      assert.deepEqual([pol[0].status, pol[0].automatic_renewal], ["In force", "On"]);
      assert.ok(pol[0].renewal_premium && pol[0].excess);
      const wording = (await call(c, "get_policy_wording", { policy_id: "pol-m-20481" })).data as { wording: { section: string; text: string }[]; note: string };
      assert.ok(wording.wording.length >= 3 && /claims team/.test(wording.note));
      assert.match((await call(c, "get_policy_wording", { policy_id: "POL-HL-33019" })).reason!, /No policy with that number/, "another policyholder's policy");
      const docs = ((await call(c, "get_policy_documents", { policy_id: "POL-M-20481" })).data as { documents: { document: string }[] }).documents;
      assert.deepEqual(docs.map((d) => d.document).sort(), ["DOC-701", "DOC-702", "DOC-703"]);
      // Emailing a document: nothing without his yes; then once, to the address on file (masked).
      assert.match((await call(c, "send_policy_document", { policy_id: "POL-M-20481", document_id: "DOC-702" })).reason!, /CONFIRMATION_NEEDED/);
      assert.ok(c.events.some((e) => e.type === "confirm"));
      await yes(c);
      const sent = await call(c, "send_policy_document", { policy_id: "POL-M-20481", document_id: "DOC-702" });
      assert.ok(sent.ok && /^DOC-/.test(sent.reference!), JSON.stringify(sent));
      assert.equal((sent.data as { sent_to: string }).sent_to, "c•••@example.com");
      assert.match((await call(c, "send_policy_document", { policy_id: "POL-M-20481", document_id: "DOC-799" })).reason!, /No document/);

      // The failed premium: inside the grace period, collected once after his yes.
      const prem = ((await call(c, "get_premiums")).data as { premiums: { premium: string; status: string; next?: string }[] }).premiums;
      const failed = prem.find((p) => p.premium === "PRM-9001")!;
      assert.match(failed.status, /Failed: card declined/);
      assert.match(failed.next!, /retry_premium/);
      assert.match((await call(c, "retry_premium", { premium_id: "PRM-9000" })).reason!, /already paid/);
      assert.match((await call(c, "retry_premium", { premium_id: "PRM-9001" })).reason!, /CONFIRMATION_NEEDED/);
      assert.equal((await raw!`select status from ins_premiums where tenant_id = ${T} and id = 'PRM-9001'`)[0].status, "failed");
      await yes(c);
      const retried = await call(c, "retry_premium", { premium_id: "PRM-9001" });
      assert.ok(retried.ok && /^PRC-/.test(retried.reference!));
      assert.equal((await call(c, "retry_premium", { premium_id: "PRM-9001" })).reference, retried.reference, "a second attempt returns the first reference");

      // Automatic renewal off, after his yes.
      assert.match((await call(c, "set_auto_renew", { policy_id: "POL-M-20481", on: true })).reason!, /already on/);
      assert.match((await call(c, "set_auto_renew", { policy_id: "POL-M-20481", on: false })).reason!, /CONFIRMATION_NEEDED/);
      await yes(c);
      const off = await call(c, "set_auto_renew", { policy_id: "POL-M-20481", on: false });
      assert.ok(off.ok && /^REN-/.test(off.reference!));
      assert.equal((await raw!`select auto_renew from ins_policies where tenant_id = ${T} and id = 'POL-M-20481'`)[0].auto_renew, false);

      // A new claim: a date is needed; then after his yes; the same incident twice returns the first reference.
      assert.match((await call(c, "start_claim", { policy_id: "POL-M-20481", incident_date: "last week", what_happened: "Hit a pothole" })).reason!, /Ask for the date/);
      const today = new Date().toISOString().slice(0, 10);
      const claimIn = { policy_id: "POL-M-20481", incident_date: today, what_happened: "Windscreen cracked by a stone", where: "Third Mainland Bridge" };
      assert.match((await call(c, "start_claim", claimIn)).reason!, /CONFIRMATION_NEEDED/);
      await yes(c);
      const claim = await call(c, "start_claim", claimIn);
      assert.ok(claim.ok && /^CLR-/.test(claim.reference!), JSON.stringify(claim));
      const cd = claim.data as { claim: string; documents_asked_for: string[]; note: string };
      assert.match(cd.claim, /^CLM-\d+$/);
      assert.ok(cd.documents_asked_for.length > 0);
      assert.match(cd.note, /Never say it will be paid/);
      assert.equal((await call(c, "start_claim", claimIn)).reference, claim.reference);
      // An incident reported after the rule's days: the team starts it, and the number stays internal.
      const old = new Date(Date.now() - 45 * 86_400_000).toISOString().slice(0, 10);
      const late = await call(c, "start_claim", { policy_id: "POL-M-20481", incident_date: old, what_happened: "Scratched in a car park" });
      assert.ok(late.reason!.includes(INTERNAL_LIMIT) && !/30 days|45 days/.test(late.reason!), String(late.reason));
      const [panel] = await raw!`select refusal_reason from audit_log where tenant_id = ${T} and tool = 'start_claim' order by id desc limit 1`;
      assert.match(panel.refusal_reason, /Reported 4\d days after the incident/);
      const claims = ((await call(c, "get_claims", { claim_id: "CLM-3087" })).data as { claims: Record<string, unknown>[] }).claims;
      assert.deepEqual([claims[0].status, claims[0].documents_still_needed], ["Waiting for documents", ["A police abstract"]]);

      // Funmi: a lapsed home policy past the grace period; the paid health claim.
      const f = await session("CU-2");
      assert.match((await call(f, "retry_premium", { premium_id: "PRM-9101" })).reason!, /lapsed/);
      assert.match((await call(f, "set_auto_renew", { policy_id: "POL-H-11502", on: true })).reason!, /isn't in force/);
      assert.match((await call(f, "start_claim", { policy_id: "POL-H-11502", incident_date: today, what_happened: "Burglary" })).reason!, /isn't in force/);
      const fc = ((await call(f, "get_claims")).data as { claims: Record<string, string>[] }).claims;
      assert.equal(fc.find((x) => x.claim === "CLM-3062")!.settled, "₦86,500.00");
      // Tobi is covered under Funmi's plan: information, no changes; a document still goes to Funmi's address.
      const t = await session("CU-3");
      assert.ok((await call(t, "get_policies")).ok);
      assert.match((await call(t, "start_claim", { policy_id: "POL-HL-33019", incident_date: today, what_happened: "Clinic visit" })).reason!, /can't make changes/);
      assert.match((await call(t, "set_auto_renew", { policy_id: "POL-HL-33019", on: false })).reason!, /can't make changes/);
      assert.match((await call(t, "send_policy_document", { policy_id: "POL-HL-33019", document_id: "DOC-711" })).reason!, /CONFIRMATION_NEEDED/);

      // Ngozi (Bayo Logistics): a claim on a review hold, and the fleet's claim limit reached.
      const n = await session("CU-4");
      const nc = ((await call(n, "get_claims")).data as { claims: Record<string, string>[] }).claims;
      assert.deepEqual(Object.keys(nc.find((x) => x.claim === "CLM-3079")!).sort(), ["claim", "note", "policy", "status"], "a held claim shows the hold and nothing else");
      assert.equal(nc.find((x) => x.claim === "CLM-3079")!.status, "review hold");
      const over = await call(n, "start_claim", { policy_id: "POL-F-50210", incident_date: today, what_happened: "Van 7 hit a gate" });
      assert.ok(over.reason!.includes(INTERNAL_LIMIT) && !/\b3\b/.test(over.reason!), String(over.reason));
      // A held policy: nothing about it, whatever the tool.
      await raw!`update ins_policies set review_hold = true where tenant_id = ${T} and id = 'POL-F-50210'`;
      const held = ((await call(n, "get_policies")).data as { policies: Record<string, string>[] }).policies[0];
      assert.deepEqual(Object.keys(held).sort(), ["note", "policy", "product", "status"]);
      assert.match((await call(n, "get_policy_wording", { policy_id: "POL-F-50210" })).reason!, /review hold: no reason/);
      // Switches on the Rules screen: refused before anything else.
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'action_start_claim'`;
      assert.match((await call(c, "start_claim", claimIn)).reason!, /switched off/);
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'see_claims'`;
      assert.match((await call(c, "get_claims")).reason!, /not to see claims/);
      await raw!`update rules set value = 'on' where tenant_id = ${T} and id in ('see_claims', 'action_start_claim')`;
      // Every call is in the audit log, refusals included.
      const [{ n: rows }] = await raw!`select count(*)::int as n from audit_log where tenant_id = ${T} and tool in ('get_policies','get_policy_wording','get_policy_documents','send_policy_document','get_premiums','retry_premium','set_auto_renew','start_claim','get_claims')`;
      assert.ok(rows >= 35, String(rows));
    });
  } finally {
    await tearDown();
  }
});

// Part C step 4 for insurance (Dec 5): the Demo insurer beside the Demo bank and the Demo telco.
test("demo insurer: set up with the demo and reset with it; the customer app plays its customers", { skip }, async () => {
  const { DEMO_INSURER } = await import("../lib/seed.ts");
  const { useSampleClient } = await import("../lib/sample.ts");
  const { tenantId, tenantRequest } = await import("../lib/tenant.ts");
  const { ruleInUseCase } = await import("../lib/packs/index.ts");
  await seed(raw!, new Date());
  forgetSampleCache();
  const [t] = await raw!`select name, use_case, sample, status, country from tenants where id = ${DEMO_INSURER}`;
  assert.deepEqual({ ...t }, { name: "Demo insurer", use_case: "insurance", sample: true, status: "live", country: "NG" });
  const ids = (await raw!`select id from rules where tenant_id = ${DEMO_INSURER}`).map((r) => r.id).sort();
  assert.deepEqual(ids, RULE_SET.filter((r) => ruleInUseCase(r, "insurance")).map((r) => r.id).sort());
  assert.equal((await raw!`select count(*)::int as n from ins_customers where tenant_id = ${DEMO_INSURER}`)[0].n, 4);
  assert.deepEqual((await raw!`select role from staff_users where tenant_id = ${DEMO_INSURER} and demo order by role`).map((r) => r.role),
    ["compliance", "it_admin", "management", "operations_admin", "supervisor", "support_agent"]);
  assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = 'demo' and id like 'ins_%'`)[0].n, 0);

  // A customer picked in the customer app: the conversation is the Demo insurer's and knows who it's with.
  const id = randomUUID();
  await tenantRequest(async () => {
    assert.equal(await useSampleClient(sql!, DEMO_INSURER), true);
    assert.equal(tenantId(), DEMO_INSURER);
    await createConversation(sql!, id, "CU-3");
  })();
  const [c] = await raw!`select tenant_id, customer_name, holder_name from conversations where id = ${id}`;
  assert.deepEqual({ ...c }, { tenant_id: DEMO_INSURER, customer_name: "Tobi Adebayo", holder_name: "Funmi Adebayo" });
  await raw!`update ins_premiums set status = 'paid' where tenant_id = ${DEMO_INSURER} and id = 'PRM-9001'`;

  // Tobi's identity answers as the customer app shows them (the policy he's covered under).
  await withTenant(DEMO_INSURER, async () => {
    assert.equal(await checkIdentity(sql!, { full_name: "Tobi Adebayo", date_of_birth: "1988-11-02", registration_number: "POL-HL-33019" }), "CU-3");
  });

  // Reset demo empties its conversations and reloads its records.
  await seed(raw!, new Date());
  assert.equal((await raw!`select count(*)::int as n from conversations where tenant_id = ${DEMO_INSURER}`)[0].n, 0);
  assert.equal((await raw!`select status from ins_premiums where tenant_id = ${DEMO_INSURER} and id = 'PRM-9001'`)[0].status, "failed");
});
