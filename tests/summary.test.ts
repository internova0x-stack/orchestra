// Insights step 4, the written summary (docs/INSIGHTS.md): Alexis's model writes "what to look at this week" from the
// figures only; each point points to its figure; usage recorded. No real model call here: the model is a stand-in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { checkPoints, scrub, summaryFacts, writeSummary, type SummaryInput } from "../lib/backoffice/summary.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const F = (o: Partial<SummaryInput["totals"]["now"]> = {}) => ({
  conversations: 40, resolved: 20, ended: 5, handedOff: 15, finished: 40, resolutionRate: 50, handoffRate: 38, unconfirmedRate: 12,
  errors: 9, refusals: 4, apiCalls: 10, apiFailed: 1, ...o,
});
const INPUT: SummaryInput = {
  audience: "client",
  totals: { now: F(), before: F({ conversations: 30, resolutionRate: 70 }) },
  own: { score: 62, level: "Watch", reasons: ["Resolution rate fell 20 points"] },
  topics: [{ useCase: "payments_banking", useCaseName: "Payments and banking", category: "Payouts", now: 18, before: 6, clients: 1, rising: true }],
  patterns: [{ kind: "refusal", what: "find_customer", reason: "no account for kemi@mail.example, call +234 803 555 0101", now: 3, before: 0, clients: [], lastSeen: null }],
  causes: { handoffs: [{ key: "k", label: "Payout past its window", now: 7, before: 2, clients: [] }], stops: [], needHelp: [], connections: [], webhooks: [] },
  warnings: [{ kind: "topic_rising", client: "", title: "Payouts rising", figures: "18 conversations in the last 7 days, usually 6 a week", sure: "Very likely", chance: 0.001 }],
};

test("summary: the figures become numbered lines, with anything that could identify a person taken out", () => {
  const facts = summaryFacts(INPUT);
  assert.deepEqual(facts.map((f) => f.id), facts.map((_, i) => `F${i + 1}`));
  assert.deepEqual([...new Set(facts.map((f) => f.section))].sort(), ["causes", "health", "patterns", "topics", "warnings"]);
  const all = facts.map((f) => f.text).join("\n");
  assert.ok(!all.includes("kemi@") && !all.includes("803 555"), all);
  assert.match(all, /no account for \{email\}, call \{number\}/);
  assert.match(all, /Early warning, very likely: Payouts rising\. 18 conversations/);
  assert.match(all, /Topic "Payouts": 18 conversations \(6 the week before\), marked rising\./);
  assert.equal(scrub("a  b\n c"), "a b c");
});

test("summary: every point keeps only figures that exist, and a point pointing to none is dropped", () => {
  const facts = summaryFacts(INPUT);
  const got = checkPoints([
    { title: "Watch the plan", text: "Usage is climbing.", urgency: "watch", figures: ["F1"] },
    { title: "**Payouts** rising:", text: "**Payouts** are rising sharply.", urgency: "now", figures: ["f4", "F99"] },
    { text: "No title or urgency given. More here.", urgency: "soon", figures: ["F2"] },
    { text: "Something with no figure.", figures: ["F99"] },
    { text: "", figures: ["F1"] },
  ], facts);
  assert.deepEqual(got, [
    { title: "Payouts rising", text: "Payouts are rising sharply.", urgency: "now", figures: ["F4"] },
    { title: "No title or urgency given", text: "No title or urgency given. More here.", urgency: "week", figures: ["F2"] },
    { title: "Watch the plan", text: "Usage is climbing.", urgency: "watch", figures: ["F1"] },
  ], "most urgent first; a missing title is the first sentence; an unknown urgency is this week");
});

test("summary: the model sees the figures and nothing else; usage recorded; only cited figures kept", async () => {
  let sent = "";
  const used: { model: string; input?: number | null }[] = [];
  const got = await writeSummary(INPUT, async (model, u) => { used.push({ model, input: u?.input_tokens }); }, async (body) => {
    sent = JSON.stringify(body);
    return { model: "claude-sonnet-5-5", usage: { input_tokens: 900, output_tokens: 120 }, parsed_output: { points: [{ title: "Payout questions are rising", text: "Payouts are up threefold this week.", urgency: "week", figures: ["F4", "F3"] }] } };
  });
  assert.ok(!("error" in got));
  if ("error" in got) return;
  assert.deepEqual(got.points, [{ title: "Payout questions are rising", text: "Payouts are up threefold this week.", urgency: "week", figures: ["F4", "F3"] }]);
  assert.deepEqual(got.facts.map((f) => f.id), ["F3", "F4"]);
  assert.deepEqual(used, [{ model: "claude-sonnet-5-5", input: 900 }]);
  assert.match(sent, /F1\. Conversations 40/);
  assert.ok(!sent.includes("kemi@"));

  const none = await writeSummary(INPUT, async () => {}, async () => ({ parsed_output: null }));
  assert.deepEqual(none, { error: "unreadable" });
});

test("summary: worked out from a client's figures, never its conversations; kept per client and in the back office; usage on the right bill", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const ins = await import("../lib/backoffice/insights.ts");
  const sm = await import("../lib/backoffice/summary.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "sum-bank";
  const WORDS = "my payout to Kemi Adeyemi never arrived";
  const msgs = raw!.json([{ role: "user", content: WORDS }, { role: "assistant", content: [{ type: "text", text: "Let me check." }] }] as never);
  const stand = (seen: string[]) => async (body: unknown) => {
    seen.push(JSON.stringify(body));
    return { model: "claude-sonnet-5-5", usage: { input_tokens: 700, output_tokens: 90 }, parsed_output: { points: [{ title: "Steady week", text: "Conversations held steady.", urgency: "watch", figures: ["F1"] }] } };
  };
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "Sum Bank", kind: "bank", markets: ["UK"] })).ok);
    for (let i = 0; i < 6; i++) {
      const id = randomUUID(), at = new Date(Date.now() - (i + 1) * 3_600_000);
      await raw!`insert into conversations (tenant_id, id, messages, last_activity, created_at, customer_name) values (${T}, ${id}, ${msgs}, ${at}, ${at}, 'Kemi Adeyemi')`;
      await raw!`insert into audit_log (tenant_id, conversation_id, kind, tool, summary, refusal_reason, created_at) values (${T}, ${id}, 'refusal', 'find_customer', 'refused', 'no account for kemi@mail.example', ${at})`;
    }
    const seen: string[] = [];
    // The client's own: its figures, its usage.
    const own = await withTenant(T, async () => {
      const v = await ins.clientInsights(sql!, 7);
      const got = await sm.writeSummary({ audience: "client", totals: { now: v.now, before: v.before }, own: v, topics: v.topics, patterns: v.patterns, causes: v.causes, warnings: v.warnings }, sm.clientUsage(sql!), stand(seen) as never);
      assert.ok(!("error" in got));
      if ("error" in got) throw new Error();
      await sm.saveClientSummary(sql!, got, "Zainab");
      return sm.latestClientSummary(sql!);
    });
    assert.equal(own?.writtenBy, "Zainab");
    assert.deepEqual(own?.points, [{ title: "Steady week", text: "Conversations held steady.", urgency: "watch", figures: ["F1"] }]);
    assert.ok(sm.fresh(own));
    const [u] = await raw!`select purpose, input_tokens from ai_usage where tenant_id = ${T}`;
    assert.deepEqual({ ...u }, { purpose: "insights_summary", input_tokens: 700 });
    assert.equal(await withTenant("demo", () => sm.latestClientSummary(sql!)), null, "another client doesn't see it");

    // The back office: every client, Orkestra's own usage, never a client's bill.
    const before = (await raw!`select count(*)::int as n from ai_usage`)[0].n;
    const v = await ins.insights(sql!, owner, 7);
    const got = await sm.writeSummary({ audience: "team", totals: v.totals, health: v.health, topics: v.topics, patterns: v.patterns, causes: v.causes, warnings: v.warnings }, sm.teamUsage(sql!), stand(seen) as never);
    if ("error" in got) throw new Error("unreadable");
    await sm.saveTeamSummary(sql!, "all", got, owner.name);
    assert.equal((await sm.latestTeamSummary(sql!, "all"))?.writtenBy, "Tomi Owner");
    assert.equal(await sm.latestTeamSummary(sql!, "payments_banking"), null);
    assert.equal((await raw!`select count(*)::int as n from ai_usage`)[0].n, before, "nothing on any client's bill");
    assert.equal((await raw!`select count(*)::int as n from ops_ai_usage where purpose = 'insights_summary'`)[0].n, 1);

    // What the model saw, both times: figures, never the customer's words, name or email.
    assert.equal(seen.length, 2);
    for (const s of seen) {
      assert.ok(!s.includes("Kemi") && !s.includes("kemi@") && !s.includes("never arrived"), s);
      assert.match(s, /no account for \{email\}/);
    }
  } finally {
    for (const tb of ["insight_summaries", "ai_usage", "conversations", "audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(tb)} where tenant_id = ${T}`;
    await raw!`delete from ops_insight_summaries`;
    await raw!`delete from ops_ai_usage`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});
