// Intelligent insights, step 1 (docs/INSIGHTS.md): business health, topics and error patterns across clients, in the back office.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { normalReason, healthOf, type Figures } from "../lib/backoffice/insights.ts";
import { opsCan } from "../lib/backoffice/auth.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const F = (o: Partial<Figures>): Figures => {
  const f = { conversations: 0, resolved: 0, ended: 0, handedOff: 0, finished: 0, errors: 0, refusals: 0, apiCalls: 0, apiFailed: 0, ...o };
  const finished = o.finished ?? f.resolved + f.ended + f.handedOff;
  const pct = (n: number) => (finished ? Math.round((n / finished) * 100) : null);
  return { ...f, finished, resolutionRate: pct(f.resolved), handoffRate: pct(f.handedOff), unconfirmedRate: pct(f.ended), ...o };
};

test("insights: the same problem worded with different amounts, references and ids groups together", () => {
  assert.equal(normalReason("Above the $10,000 recall cap"), normalReason("Above the $2,500 recall cap"));
  assert.equal(normalReason("Above the $10,000 recall cap"), "Above the {amount} recall cap");
  assert.equal(normalReason("Already requested REC-5014"), normalReason("Already requested REC-77"));
  assert.equal(normalReason("Withdrawal 4 of 3 today"), "Withdrawal # of # today");
  assert.equal(normalReason("conv 3f2a1b4c-1111-2222-3333-444455556666 failed"), "conv {id} failed");
  assert.equal(normalReason(null), "");
});

test("insights: health from published thresholds, with its reasons", () => {
  // Doing well: Healthy, nothing to say.
  assert.deepEqual(healthOf(F({ conversations: 40, resolved: 30, ended: 4, handedOff: 6 }), F({ conversations: 35, resolved: 26, handedOff: 5, ended: 4 }), true), { score: 100, level: "Healthy", reasons: [] });
  // A low and falling resolution rate, many handoffs and frequent errors: At risk, each reason given.
  const bad = healthOf(F({ conversations: 30, resolved: 8, ended: 7, handedOff: 15, errors: 7 }), F({ conversations: 28, resolved: 20, handedOff: 5, ended: 3 }), true);
  assert.equal(bad.level, "At risk");
  assert.equal(bad.score, 100 - 25 - 15 - 10 - 20);
  assert.equal(bad.reasons.length, 4);
  assert.match(bad.reasons[1], /fell from 71% to 27%/);
  // A live client going quiet; a live client gone silent; a client never used.
  assert.equal(healthOf(F({ conversations: 6, resolved: 4, handedOff: 2 }), F({ conversations: 31, resolved: 20, handedOff: 5, ended: 6 }), true).reasons.at(-1), "Conversations fell from 31 to 6");
  assert.deepEqual(healthOf(F({}), F({ conversations: 12 }), true), { score: 40, level: "At risk", reasons: ["No conversations this period, after 12 the period before"] });
  assert.deepEqual(healthOf(F({}), F({}), false), { score: null, level: "No activity", reasons: [] });
  // Too few to tell: one conversation with one error costs 5, not 20; a rate needs 3 finished conversations.
  const one = healthOf(F({ conversations: 1, ended: 1, errors: 1 }), F({}), false);
  assert.deepEqual([one.score, one.level], [95, "Healthy"]);
  // Failed API calls count from 5 calls.
  assert.equal(healthOf(F({ conversations: 10, resolved: 8, handedOff: 2, apiCalls: 10, apiFailed: 4 }), F({}), true).score, 85);
});

test("insights: who may open them", async () => {
  const { can } = await import("../lib/auth.ts");
  assert.deepEqual((["support_agent", "supervisor", "operations_admin", "compliance", "management", "it_admin"] as const).map((r) => can(r, "insights_view")), [false, true, true, true, true, false]);
  assert.deepEqual((["owner", "admin", "support", "finance"] as const).map((r) => opsCan(r, "insights_view")), [true, true, true, false]);
});

test("insights: across clients, each client's figures its own, topics and patterns grouped, figures only, logged", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const ins = await import("../lib/backoffice/insights.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "north-bank", D = "dedicated-bank";
  const msgs = raw!.json([{ role: "user", content: "Where is my payout to Kemi?" }, { role: "assistant", content: [{ type: "text", text: "Let me check." }] }] as never);
  const conv = async (t: string, daysAgo: number, tool: string, sorted: boolean | null) => {
    const id = randomUUID(), at = new Date(Date.now() - daysAgo * 86_400_000);
    await raw!`insert into conversations (tenant_id, id, messages, last_activity, created_at, customer_sorted) values (${t}, ${id}, ${msgs}, ${at}, ${at}, ${sorted})`;
    await raw!`insert into audit_log (tenant_id, conversation_id, kind, tool, summary, created_at) values (${t}, ${id}, 'lookup', ${tool}, 'looked up', ${at})`;
    return id;
  };
  try {
    await raw!`delete from conversations where tenant_id = 'demo'`;
    await raw!`delete from audit_log where tenant_id = 'demo'`;
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"] })).ok);
    assert.ok((await cl.addClient(sql!, owner, { name: "Dedicated Bank", kind: "bank", markets: ["UK"], hosting: "dedicated" } as never)).ok);
    // North Bank: 4 payout conversations this week (3 confirmed sorted), 1 the week before; the demo: 2 card conversations.
    const northIds: string[] = [];
    for (let i = 0; i < 4; i++) northIds.push(await conv(T, 1 + i, "get_transfer_status", i < 3 ? true : null));
    await conv(T, 10, "get_transfer_status", true);
    await conv("demo", 2, "get_card", true);
    await conv("demo", 3, "get_card", null);
    // The same refusal with different amounts at both clients; an error at North Bank only; failed API calls at the demo.
    await raw!`insert into audit_log (tenant_id, kind, tool, summary, refusal_reason, created_at) values
      (${T}, 'refusal', 'initiate_recall', 'initiate_recall · refused', 'Above the $10,000 recall cap', now() - interval '1 day'),
      ('demo', 'refusal', 'initiate_recall', 'initiate_recall · refused', 'Above the $2,500 recall cap', now() - interval '2 days'),
      (${T}, 'error', 'get_transfer_status', 'get_transfer_status · error', null, now() - interval '1 day')`;
    // Causes: a handoff at each client, an "I still need help" on one North Bank payout, a failed webhook and a failing helpdesk at North Bank.
    await raw!`insert into escalations (tenant_id, reference, conversation_id, urgency, trigger, summary, created_at) values
      (${T}, 'INS-T-1', ${northIds[3]}, 'high', 'payout_past_window', ${raw!.json({ why: "late" })}, now() - interval '1 day'),
      ('demo', 'INS-T-2', null, 'high', 'payout_past_window', ${raw!.json({ why: "late" })}, now() - interval '2 days')`;
    await raw!`insert into audit_log (tenant_id, conversation_id, kind, tool, summary, created_at) values (${T}, ${northIds[3]}, 'lookup', 'sorted_check', 'customer said they still need help', now() - interval '1 day')`;
    await raw!`insert into webhook_endpoints (tenant_id, id, url, secret, events, created_by) values (${T}, 'ins-ep', 'https://example.test/h?token=secret', 's', '{case.created}', 'test')`;
    await raw!`insert into webhook_deliveries (tenant_id, endpoint_id, event_id, event, payload, status) values (${T}, 'ins-ep', 'e1', 'case.created', '{}', 'failed')`;
    await raw!`insert into crm_connectors (tenant_id, kind, mode, last_ok_at, last_error, last_error_at) values (${T}, 'zendesk', 'live', now() - interval '2 days', 'Zendesk answered 401', now() - interval '1 hour'), (${T}, 'hubspot', 'live', null, null, null)`;
    await raw!`insert into api_requests (tenant_id, at, method, endpoint, status, ms) values ('demo', now() - interval '1 day', 'POST', '/api/v1/conversations', 401, 5), ('demo', now() - interval '1 day', 'POST', '/api/v1/conversations', 401, 5)`;

    const v = await ins.insights(sql!, owner, 7);
    const north = v.health.find((h) => h.id === T)!, demo = v.health.find((h) => h.id === "demo")!;
    assert.deepEqual([north.now.conversations, north.before.conversations, north.now.resolved, north.now.errors, north.now.refusals], [4, 1, 3, 1, 1]);
    assert.deepEqual([demo.now.conversations, demo.now.resolved, demo.now.refusals, demo.now.errors, demo.now.apiFailed], [2, 1, 1, 0, 2]);
    assert.deepEqual(v.totals.now.conversations, 6);
    // Topics: payouts rising at North Bank (4 against 1), cards at the demo.
    const payouts = v.topics.find((t) => t.category === "Payouts")!;
    assert.deepEqual([payouts.now, payouts.before, payouts.clients, payouts.rising], [4, 1, 1, true]);
    assert.equal(v.topics.find((t) => t.category === "Cards")!.now, 2);
    // Causes: the two recall refusals are one stop across both clients (no longer an error pattern); handoffs by trigger.
    assert.ok(!v.patterns.some((p) => p.kind === "refusal"));
    const recall = v.causes.stops.find((c) => c.label === "Above the {amount} recall cap")!;
    assert.deepEqual([recall.now, recall.clients], [2, ["Demo bank", "North Bank"]]);
    assert.deepEqual(v.causes.handoffs.map((c) => [c.key, c.label, c.now, c.clients]), [["payout_past_window", "Payout past its normal window", 2, ["Demo bank", "North Bank"]]]);
    assert.deepEqual(v.causes.needHelp.map((c) => [c.label, c.now, c.of]), [["Payouts", 1, 4]]);
    // Connections: the back office lists only what to look at (no connector yet, a helpdesk never called, a failing one), with every client counted once.
    const north2 = v.causes.connections.filter((c) => c.client === "North Bank");
    assert.deepEqual(north2.map((c) => [c.what, c.state, c.detail]), [["Bank Connector", "not_connected", "Not live yet"], ["HubSpot", "unchecked", null], ["Zendesk", "failing", "Zendesk answered 401"]]);
    assert.ok(north2[2].lastOk, "a failing helpdesk says when it last worked");
    const s = v.causes.summary!;
    assert.equal(s.clients, v.health.length);
    assert.equal(s.working + s.failing + s.notConnected + s.unchecked + s.sample, s.clients);
    assert.ok(s.failing >= 1);
    // Webhook deliveries that failed: by endpoint and event, the address without its query.
    assert.deepEqual(v.causes.webhooks.map((w) => [w.client, w.endpoint, w.event, w.now]), [["North Bank", "example.test/h", "case.created", 1]]);
    // Patterns: the error is worded once; API failures grouped.
    assert.equal(v.patterns.find((p) => p.kind === "error")!.reason, "Failed with an error");
    assert.deepEqual(v.patterns.filter((p) => p.kind === "api").map((p) => [p.what, p.reason, p.now]), [["/api/v1/conversations", "Answered 401", 2]]);
    // A dedicated client's records are in its own copy: listed as not included.
    assert.deepEqual(v.notIncluded.map((c) => c.name), ["Dedicated Bank"]);
    assert.ok(!v.health.some((h) => h.id === D));
    // Figures only: never a customer's words.
    assert.ok(!JSON.stringify(v).includes("Kemi"), "figures only, never a conversation");
    // A client's own Insights screen: the same figures as the back office has for it, and nothing of any other client.
    const { withTenant } = await import("../lib/tenant.ts");
    const own = await withTenant(T, () => ins.clientInsights(sql!, 7));
    assert.deepEqual([own.now, own.before, own.score, own.level], [north.now, north.before, north.score, north.level]);
    assert.deepEqual(own.topics.map((t) => [t.category, t.now]), [["Payouts", 4]]);
    assert.deepEqual(own.patterns.map((p) => [p.kind, p.what, p.now, p.clients]), [["error", "get_transfer_status", 1, []]]);
    assert.deepEqual(own.causes.stops.map((c) => [c.label, c.now, c.clients]), [["Above the {amount} recall cap", 1, []]]);
    assert.deepEqual(own.causes.handoffs.map((c) => [c.key, c.now, c.clients]), [["payout_past_window", 1, []]]);
    // Its connector carries the lookups and actions that failed with an error (the North Bank error above).
    const ownConns = own.causes.connections;
    assert.deepEqual(ownConns.map((c) => [c.what, c.state]), [["Bank Connector", "not_connected"], ["HubSpot", "unchecked"], ["Zendesk", "failing"]]);
    assert.deepEqual(ownConns[0].failures, { now: 1, before: 0 });
    assert.equal(own.causes.summary, undefined);
    assert.deepEqual(own.causes.webhooks.map((w) => [w.client, w.endpoint]), [["", "example.test/h"]]);
    assert.ok(!JSON.stringify(own).includes("Demo bank") && !JSON.stringify(own).includes("Kemi"));
    // One use case only.
    assert.ok((await ins.insights(sql!, owner, 7, "telco")).health.every((h) => h.useCase === "telco"));
    const [log] = await raw!`select action from ops_access_log where action like 'viewed insights%' order by id desc limit 1`;
    assert.equal(log.action, "viewed insights (7 days, Telcos and ISPs)");
  } finally {
    for (const t of [T, D]) {
      for (const tb of ["conversations", "escalations", "audit_log", "api_requests", "rule_overrides", "rules", "webhook_deliveries", "webhook_endpoints", "crm_connectors"]) await raw!`delete from ${raw!(tb)} where tenant_id = ${t}`;
      await raw!`delete from ops_access_log where tenant_id = ${t}`;
      await raw!`delete from tenants where id = ${t}`;
    }
    await raw!`delete from api_requests where tenant_id = 'demo'`;
    await raw!`delete from escalations where reference like 'INS-T-%'`;
    await seed(raw!, new Date());
  }
});

test("insights: still need help ranked by rate, small topics after, the screen's minimum the same", async () => {
  const { byRate, RATE_MIN } = await import("../lib/backoffice/insights.ts");
  const row = (label: string, now: number, of: number) => ({ key: label, label, now, before: 0, clients: [], of });
  // 3 of 42 (7%) is less of a problem than 2 of 8 (25%); 1 of 2 is too few to compare and goes last.
  assert.deepEqual(byRate([row("Payouts", 3, 42), row("Bets", 1, 2), row("Cards", 2, 8)]).map((r) => r.label), ["Cards", "Payouts", "Bets"]);
  const { readFileSync } = await import("node:fs");
  assert.match(readFileSync(new URL("../app/components/Causes.tsx", import.meta.url), "utf8"), new RegExp(`export const RATE_MIN = ${RATE_MIN};`));
});
