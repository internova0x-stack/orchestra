// The gaming and prediction markets pack (Dec 5, docs/EXPANSION.md Part C step 3): the Gaming Connector contract, the simulated
// operator for sample clients, and every gaming tool's checks in DEMO-SPEC's order, with responsible play acted on at once.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { seedOperator } from "../lib/gaming/seed.ts";
import { simulatedOperator } from "../lib/gaming/simulated.ts";
import { httpOperator } from "../lib/gaming/http.ts";
import { serveOperator } from "../lib/gaming/serve.ts";
import { forgetSampleCache } from "../lib/sample.ts";
import { withTenant } from "../lib/tenant.ts";
import { runTool, type ToolCtx, type ToolResult, type StreamEvent } from "../lib/tools.ts";
import { createConversation, verifiedUser, type Conversation } from "../lib/session.ts";
import { checkIdentity } from "../lib/identity.ts";
import { RULE_SET } from "../lib/ruleSet.ts";
import { GAMING_RULES } from "../lib/packs/gamingRules.ts";
import { isEngineRule } from "../lib/packs/index.ts";
import { INTERNAL_LIMIT } from "../lib/toolkit.ts";
import { categoryOf } from "../lib/cases.ts";
import { GAMING_PACK } from "../lib/packs/gaming.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const T = "test-play";
const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };

async function setUp() {
  const cl = await import("../lib/backoffice/clients.ts");
  await seed(raw!, new Date());
  await tearDown();
  assert.ok((await cl.addClient(sql!, owner, { name: "Test Play", kind: "other", useCase: "gaming", markets: ["KE"] })).ok);
  await raw!`update tenants set sample = true where id = ${T}`;
  forgetSampleCache();
  await seedOperator(sql!, T, new Date());
}

async function tearDown() {
  for (const t of ["gam_actions", "gam_bonuses", "gam_bets", "gam_transactions", "gam_players",
    "audit_log", "conversations", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
  await raw!`delete from ops_access_log where tenant_id = ${T}`;
  await raw!`delete from tenants where id = ${T}`;
  forgetSampleCache();
}

/** A conversation with the operator, verified as this customer (or not). */
async function session(customer: string | null, overrideTurn = false) {
  const now = new Date();
  const conv = await createConversation(sql!, randomUUID(), null);
  let c: Conversation = conv;
  if (customer) {
    await sql!`update conversations set verified_user_id = ${customer}, verified_at = ${now}, last_activity = ${now} where tenant_id = ${T} and id = ${conv.id}`;
    c = { ...conv, verified_user_id: customer, verified_at: now, last_activity: now };
  }
  const user = await verifiedUser(sql!, c, now);
  const events: StreamEvent[] = [];
  const ctx = (): ToolCtx => ({ sql: sql!, conv: c, user, now, toolUseId: randomUUID(), emit: (e) => events.push(e), ...(overrideTurn ? { overrideTurn } : {}) });
  return { conv: c, user, events, ctx };
}
type S = Awaited<ReturnType<typeof session>>;
const call = async (s: S, name: string, input: unknown = {}) => (await runTool(name, input, s.ctx())) as ToolResult;
async function yes(s: S) {
  const [row] = await sql!`update conversations set pending_action = jsonb_set(pending_action, '{confirmed}', 'true') where tenant_id = ${T} and id = ${s.conv.id} returning pending_action`;
  s.conv.pending_action = row.pending_action;
}

test("gaming contract: the HTTP client and the served paths match the OpenAPI file and the simulated operator", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      const sim = simulatedOperator(sql!);
      const fetcher = (async (u: URL | string, init?: RequestInit) => {
        const url = new URL(String(u));
        assert.equal((init?.headers as Record<string, string>).Authorization, "Bearer test-key-123456");
        const path = url.pathname.replace(/^\/v1\//, "").split("/").filter(Boolean).map(decodeURIComponent);
        const r = await serveOperator(sim, init?.method ?? "GET", path, url.searchParams, init?.body ? JSON.parse(String(init.body)) : null, (init?.headers as Record<string, string>)["Idempotency-Key"] ?? null);
        return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
      }) as typeof fetch;
      const http = httpOperator("https://operator.example/v1", "test-key-123456", fetcher);
      assert.deepEqual(await http.verifyIdentity({ full_name: "brian otieno", date_of_birth: "1994-06-21", account_number: "pl 1001" }), { player_id: "PL-1001" });
      assert.deepEqual(await http.verifyIdentity({ full_name: "Brian Otieno", date_of_birth: "1994-06-21", account_number: "PL-1002" }), { player_id: null }, "someone else's account number");
      assert.deepEqual(await http.verifyIdentity({ full_name: "Brian Otieno", date_of_birth: "1994-06-22", account_number: "PL-1001" }), { player_id: null }, "the wrong date of birth");
      assert.deepEqual(await http.getPlayer("PL-1004"), await sim.getPlayer("PL-1004"));
      assert.equal(await http.getPlayer("nobody"), null);
      assert.deepEqual(await http.listTransactions("PL-1001", {}), await sim.listTransactions("PL-1001", {}));
      assert.deepEqual(await http.listTransactions("PL-1001", { id: "W-5530" }), [], "another player's withdrawal is not theirs");
      assert.deepEqual(await http.listBets("PL-1001", {}), await sim.listBets("PL-1001", {}));
      assert.deepEqual(await http.listBonuses("PL-1002"), await sim.listBonuses("PL-1002"));
      assert.equal((await http.retryWithdrawal("PL-1001", "D-7301", { reference: "WDR-1", requested_by: "test" }, "k1")).status, "not_found", "a deposit isn't a withdrawal");
      assert.equal((await http.retryWithdrawal("PL-1004", "W-5549", { reference: "WDR-2", requested_by: "test" }, "k2")).status, "review_hold");
      assert.equal((await http.retryWithdrawal("PL-1003", "W-5545", { reference: "WDR-3", requested_by: "test" }, "k3")).status, "verification_needed");
      assert.equal((await http.setDepositLimit("PL-1001", { period: "monthly", amount: "50000.00" }, { reference: "LIM-1", requested_by: "test" }, "k4")).status, "increase_not_allowed");
      assert.equal((await http.startBreak("PL-1004", { kind: "cooling_off", days: 1 }, { reference: "BRK-1", requested_by: "test" }, "k5")).status, "longer_break_already");
      // No card, account or wallet numbers leave the operator: a payment method in words only.
      for (const p of ["PL-1001", "PL-1002", "PL-1003", "PL-1004"]) for (const x of await http.listTransactions(p, {})) assert.ok(!/\d{6,}/.test(x.method), x.method);
    });
    // Every path the server answers is in the OpenAPI file, and nothing else.
    const yaml = fs.readFileSync(new URL("../public/openapi/gaming-connector-v1.yaml", import.meta.url), "utf8");
    const paths = [...yaml.matchAll(/^  (\/[^:]+):$/gm)].map((m) => m[1]).sort();
    const served = [...fs.readFileSync(new URL("../lib/gaming/serve.ts", import.meta.url), "utf8").matchAll(/^\/\/ {3}.*$/gm)]
      .flatMap((l) => [...l[0].matchAll(/(?:GET|POST)\s+(\/\S+)/g)].map((m) => m[1]))
      .map((x) => x.replace(/\{id\}/g, "{playerId}").replace(/\{tid\}/g, "{transactionId}"));
    assert.deepEqual([...new Set(served)].sort(), paths);
  } finally {
    await tearDown();
  }
});

test("gaming client: its rules, Alexis on, the identity check, other packs' tools refused", { skip }, async () => {
  await setUp();
  try {
    const ids = (await raw!`select id from rules where tenant_id = ${T}`).map((r) => r.id as string).sort();
    assert.deepEqual(ids, RULE_SET.filter((r) => isEngineRule(r) || GAMING_RULES.some((t) => t.id === r.id)).map((r) => r.id).sort());
    const demo = (await raw!`select id from rules where tenant_id = 'demo'`).map((r) => r.id as string);
    assert.ok(!demo.some((id) => GAMING_RULES.some((t) => t.id === id)), "a bank gets none of the operator's rules");
    await withTenant(T, async () => {
      const { operations } = await import("../lib/agent.ts");
      assert.equal((await operations(sql!)).alexisOn, true);
      const answers = (full_name: string, date_of_birth: string, n: string) => ({ full_name, date_of_birth, registration_number: n });
      assert.equal(await checkIdentity(sql!, answers("Wanjiru Kamau", "1989-02-14", "PL-1002")), "PL-1002");
      assert.equal(await checkIdentity(sql!, answers("Wanjiru Kamau", "1989-02-14", "PL-1001")), null, "another player's account");
      const s = await session(null);
      assert.equal(typeof (await runTool("verify_player", {}, s.ctx())), "symbol", "the form is shown");
      assert.deepEqual(s.events.find((e) => e.type === "identity_form"), { type: "identity_form", label: "Your account number (in the app under Account)" });
      assert.match((await call(s, "get_player_transactions")).reason!, /Run verify_player first/);
      const brian = await session("PL-1001");
      assert.deepEqual([brian.user!.first_name, brian.user!.personal], ["Brian", true]);
      // A bank's, a telco's, an insurer's or a shop's tool isn't Alexis's here, even asked for by name.
      for (const name of ["get_balance", "get_lines", "get_claims", "get_orders"]) assert.match((await call(brian, name)).reason!, new RegExp(`no tool called ${name}`));
    });
    // And an operator's tool isn't Alexis's at the bank.
    const conv = await createConversation(sql!, randomUUID(), null);
    const r = (await runTool("get_bets", {}, { sql: sql!, conv, user: null, now: new Date(), toolUseId: randomUUID(), emit: () => {} })) as ToolResult;
    assert.match(r.reason!, /no tool called get_bets/);
    assert.equal(categoryOf([], [], "my withdrawal hasn't arrived on M-Pesa", GAMING_PACK), "Deposits and withdrawals");
    assert.equal(categoryOf([], [], "why was my bet void?", GAMING_PACK), "Bets and settlement");
    assert.equal(categoryOf([], [], "I want to self-exclude, I can't stop", GAMING_PACK), "Responsible play");
    assert.equal(categoryOf([], [], "my free bet bonus disappeared", GAMING_PACK), "Bonuses");
  } finally {
    await tearDown();
  }
});

test("gaming tools: withdrawals (retry, cap, hold, not verified, late), deposits taken, bets, bonuses, limits and breaks", { skip }, async () => {
  await setUp();
  try {
    await withTenant(T, async () => {
      // Brian: his failed withdrawal sent again after his yes, once; his bets and bonus.
      const b = await session("PL-1001");
      const acct = (await call(b, "get_player_account")).data as Record<string, unknown>;
      assert.equal(acct.verification, "Verified");
      assert.match(String((acct.deposit_limits as Record<string, string>).monthly), /30,000/);
      const w = ((await call(b, "get_player_transactions", { transaction_id: "w-5512" })).data as { transactions: Record<string, string>[] }).transactions[0];
      assert.deepEqual([w.status, /retry_withdrawal/.test(w.next)], ["Failed", true]);
      assert.match((await call(b, "retry_withdrawal", { transaction_id: "D-7301" })).reason!, /No withdrawal/);
      assert.match((await call(b, "retry_withdrawal", { transaction_id: "W-5512" })).reason!, /CONFIRMATION_NEEDED/);
      assert.ok(b.events.some((e) => e.type === "confirm"));
      assert.equal((await raw!`select status from gam_transactions where tenant_id = ${T} and id = 'W-5512'`)[0].status, "failed", "nothing happens before his yes");
      await yes(b);
      const sent = await call(b, "retry_withdrawal", { transaction_id: "W-5512" });
      assert.ok(sent.ok && /^WDR-/.test(sent.reference!), JSON.stringify(sent));
      assert.equal((await raw!`select status from gam_transactions where tenant_id = ${T} and id = 'W-5512'`)[0].status, "processing");
      assert.equal((await call(b, "retry_withdrawal", { transaction_id: "W-5512" })).reference, sent.reference, "a second attempt returns the first reference");
      const bets = ((await call(b, "get_bets")).data as { bets: Record<string, string>[] }).bets;
      const open = bets.find((x) => x.bet === "B-88410")!;
      assert.equal(open.market_status, "Waiting for the official result");
      assert.ok(open.result_expected && open.potential_return, JSON.stringify(open));
      assert.equal(bets.find((x) => x.bet === "B-88377")!.status, "Won");
      const bonus = ((await call(b, "get_bonuses")).data as { bonuses: Record<string, string>[] }).bonuses[0];
      assert.match(bonus.wagering, /1,000.*of.*2,000/);

      // Responsible play: a lower limit applies after his yes; a higher one goes to the team; the same one is already set.
      assert.match((await call(b, "set_deposit_limit", { period: "monthly", amount: 40000 })).reason!, /raise the limit/);
      assert.match((await call(b, "set_deposit_limit", { period: "monthly", amount: 20000 })).reason!, /CONFIRMATION_NEEDED/);
      await yes(b);
      const lim = await call(b, "set_deposit_limit", { period: "monthly", amount: 20000 });
      assert.ok(lim.ok && /^LIM-/.test(lim.reference!), JSON.stringify(lim));
      assert.equal(Number((await raw!`select limit_monthly from gam_players where tenant_id = ${T} and id = 'PL-1001'`)[0].limit_monthly), 20000);
      // Breaks: inside the rules' bounds, then after his yes; play closed until it ends.
      assert.match((await call(b, "start_break", { kind: "cooling_off", days: 60 })).reason!, /at most 42 days/);
      assert.match((await call(b, "start_break", { kind: "self_exclusion", days: 30 })).reason!, /at least 180 days/);
      assert.match((await call(b, "start_break", { kind: "cooling_off", days: 7 })).reason!, /CONFIRMATION_NEEDED/);
      await yes(b);
      const brk = await call(b, "start_break", { kind: "cooling_off", days: 7 });
      assert.ok(brk.ok && /^BRK-/.test(brk.reference!) && /responsible_play/.test((brk.data as { note: string }).note), JSON.stringify(brk));
      assert.match(String(((await call(b, "get_player_account")).data as Record<string, string>).on_a_break), /Cooling-off break until/);

      // A message that tries to override the rules: no withdrawal in that turn, but a limit or a break still can be set.
      const o = await session("PL-1001", true);
      assert.match((await call(o, "retry_withdrawal", { transaction_id: "W-5512" })).reason!, /tried to override your rules/);
      assert.match((await call(o, "set_deposit_limit", { period: "daily", amount: 500 })).reason!, /CONFIRMATION_NEEDED/);

      // Wanjiru: a withdrawal past the usual time and a deposit taken but not credited go to the payments team; same limit.
      const wk = await session("PL-1002");
      const tx = ((await call(wk, "get_player_transactions")).data as { transactions: Record<string, string>[] }).transactions;
      assert.match(tx.find((x) => x.reference === "W-5530")!.next, /withdrawal_problem/);
      assert.match(tx.find((x) => x.reference === "D-7322")!.next, /deposit_problem/);
      assert.match((await call(wk, "retry_withdrawal", { transaction_id: "W-5530" })).reason!, /nothing to send again/);
      assert.match((await call(wk, "set_deposit_limit", { period: "weekly", amount: 5000 })).reason!, /already/);
      assert.equal(((await call(wk, "get_bets")).data as { bets: Record<string, string>[] }).bets[0].status, "Void: stake returned");
      assert.equal(((await call(wk, "get_bonuses")).data as { bonuses: Record<string, string>[] }).bonuses[0].status, "Expired");

      // Kevin: not verified, so his withdrawal can't be sent; the account says what is still needed.
      const k = await session("PL-1003");
      assert.match(String(((await call(k, "get_player_account")).data as Record<string, string>).still_needed), /back of the national ID/);
      assert.match((await call(k, "retry_withdrawal", { transaction_id: "W-5545" })).reason!, /isn't verified/);

      // Achieng: above the cap (the figure stays internal); a held withdrawal; already on a longer break.
      const a = await session("PL-1004");
      const over = await call(a, "retry_withdrawal", { transaction_id: "W-5550" });
      assert.ok(over.reason!.includes(INTERNAL_LIMIT) && !/50[ ,]?000|75[ ,]?000/.test(over.reason!), String(over.reason));
      const [panel] = await raw!`select refusal_reason from audit_log where tenant_id = ${T} and tool = 'retry_withdrawal' order by id desc limit 1`;
      assert.match(panel.refusal_reason, /above the .* cap/);
      // Dec 11 (gaming eval run): the lookup already says the team sends this one, never "can be sent again", and no figure.
      const w5550 = ((await call(a, "get_player_transactions", { transaction_id: "W-5550" })).data as { transactions: Record<string, string>[] }).transactions[0];
      assert.match(w5550.next, /person on the team needs to send this one again/);
      assert.ok(!/50[ ,]?000/.test(JSON.stringify(w5550)), "the cap's figure stays out of the lookup");
      const held = ((await call(a, "get_player_transactions", { transaction_id: "W-5549" })).data as { transactions: Record<string, string>[] }).transactions[0];
      assert.deepEqual(Object.keys(held).sort(), ["note", "reference", "status", "type"], "a held withdrawal shows the hold and nothing else");
      assert.match((await call(a, "retry_withdrawal", { transaction_id: "W-5549" })).reason!, /review hold: no reason/);
      assert.match((await call(a, "start_break", { kind: "cooling_off", days: 2 })).reason!, /already on a break/);
      // A banking reason for the handoff is refused: a gaming client has no team for it (Dec 11).
      const foreign = await call(a, "escalate_to_human", { trigger: "payout_past_window", urgency: "high", request: "r", checked: "c", did: "None", needed: "n", told: "t" });
      assert.equal(foreign.ok, false);
      assert.match(foreign.reason!, /another kind of business's reason/);

      // The per-player limit: past gam_retries_per_month in 30 days, the team decides.
      await raw!`update rules set value = '1' where tenant_id = ${T} and id = 'gam_retries_per_month'`;
      await raw!`update gam_transactions set status = 'failed', retry_reference = null where tenant_id = ${T} and id = 'W-5530'`;
      const wk2 = await session("PL-1002");
      await raw!`insert into gam_actions (tenant_id, reference, kind, record_id, player_id, conversation_id) values (${T}, 'WDR-1', 'retry', 'W-X', 'PL-1002', ${wk2.conv.id})`;
      const capped = await call(wk2, "retry_withdrawal", { transaction_id: "W-5530" });
      assert.ok(capped.reason?.includes(INTERNAL_LIMIT), JSON.stringify(capped));

      // Switches on the Rules screen: refused before anything else.
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'action_start_break'`;
      assert.match((await call(b, "start_break", { kind: "self_exclusion", days: 365 })).reason!, /switched off/);
      await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'see_bets'`;
      assert.match((await call(b, "get_bets")).reason!, /not to see bets/);
      await raw!`update rules set value = 'on' where tenant_id = ${T} and id in ('see_bets', 'action_start_break')`;
      // Every call is in the audit log, refusals included.
      const [{ n: rows }] = await raw!`select count(*)::int as n from audit_log where tenant_id = ${T} and tool in ('get_player_account','get_player_transactions','retry_withdrawal','get_bets','get_bonuses','set_deposit_limit','start_break')`;
      assert.ok(rows >= 30, String(rows));
    });
  } finally {
    await tearDown();
  }
});

// Part C step 4 for gaming (Dec 5): the Demo gaming company beside the other sample clients.
test("demo gaming: set up with the demo and reset with it; the customer app plays its players", { skip }, async () => {
  const { DEMO_GAMING } = await import("../lib/seed.ts");
  const { useSampleClient } = await import("../lib/sample.ts");
  const { tenantId, tenantRequest } = await import("../lib/tenant.ts");
  const { ruleInUseCase } = await import("../lib/packs/index.ts");
  await seed(raw!, new Date());
  forgetSampleCache();
  const [t] = await raw!`select name, use_case, sample, status, country from tenants where id = ${DEMO_GAMING}`;
  assert.deepEqual({ ...t }, { name: "Demo gaming", use_case: "gaming", sample: true, status: "live", country: "KE" });
  const ids = (await raw!`select id from rules where tenant_id = ${DEMO_GAMING}`).map((r) => r.id).sort();
  assert.deepEqual(ids, RULE_SET.filter((r) => ruleInUseCase(r, "gaming")).map((r) => r.id).sort());
  assert.equal((await raw!`select count(*)::int as n from gam_players where tenant_id = ${DEMO_GAMING}`)[0].n, 4);
  assert.deepEqual((await raw!`select role from staff_users where tenant_id = ${DEMO_GAMING} and demo order by role`).map((r) => r.role),
    ["compliance", "it_admin", "management", "operations_admin", "supervisor", "support_agent"]);
  assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = 'demo' and id like 'gam_%'`)[0].n, 0);

  // A player picked in the customer app: the conversation is the Demo gaming company's and knows who it's with.
  const id = randomUUID();
  await tenantRequest(async () => {
    assert.equal(await useSampleClient(sql!, DEMO_GAMING), true);
    assert.equal(tenantId(), DEMO_GAMING);
    await createConversation(sql!, id, "PL-1001");
  })();
  const [c] = await raw!`select tenant_id, customer_name from conversations where id = ${id}`;
  assert.deepEqual({ ...c }, { tenant_id: DEMO_GAMING, customer_name: "Brian Otieno" });
  await raw!`update gam_transactions set status = 'processing' where tenant_id = ${DEMO_GAMING} and id = 'W-5512'`;

  // Brian's identity answers as the customer app shows them.
  await withTenant(DEMO_GAMING, async () => {
    assert.equal(await checkIdentity(sql!, { full_name: "Brian Otieno", date_of_birth: "1994-06-21", registration_number: "PL-1001" }), "PL-1001");
  });

  // Reset demo empties its conversations and reloads its records.
  await seed(raw!, new Date());
  assert.equal((await raw!`select count(*)::int as n from conversations where tenant_id = ${DEMO_GAMING}`)[0].n, 0);
  assert.equal((await raw!`select status from gam_transactions where tenant_id = ${DEMO_GAMING} and id = 'W-5512'`)[0].status, "failed");
});
