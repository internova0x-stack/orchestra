// Insights step 3, early warnings (docs/INSIGHTS.md): worked out from the trend, each with how sure it is and its figures.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { poissonAbove, poissonBelow, rateDropChance, rising, falling, sureness } from "../lib/backoffice/warnings.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

test("warnings: the arithmetic of how sure", () => {
  assert.equal(poissonAbove(0, 3), 1);
  assert.ok(Math.abs(poissonAbove(1, 2) - (1 - Math.exp(-2))) < 1e-9);
  assert.ok(Math.abs(poissonBelow(0, 10) - Math.exp(-10)) < 1e-12);
  assert.ok(poissonAbove(12, 3) < 0.001, "12 in a week that usually has 3 is very unusual");
  assert.ok(poissonAbove(5, 3) > 0.05, "5 in a week that usually has 3 is ordinary");
  // 40% resolved this week (8 of 20) against 75% (60 of 80) before is a real fall; 70% against 75% isn't.
  assert.ok(rateDropChance(8, 20, 60, 80) < 0.01);
  assert.ok(rateDropChance(14, 20, 60, 80) > 0.05);
  assert.deepEqual([sureness(0.001), sureness(0.03), sureness(0.2)], ["Very likely", "Likely", null]);
});

test("warnings: rising and falling need a real change, not ordinary ups and downs", () => {
  assert.equal(rising(12, [3, 4, 2, 3])?.sure, "Very likely");
  assert.equal(rising(4, [0, 0, 0, 0]), null, "fewer than 5 is never a warning");
  assert.equal(rising(7, [4, 5, 3, 4]), null, "not double the usual level");
  assert.equal(rising(12, [3]), null, "one week of history is not enough to compare");
  assert.equal(rising(6, [0, 0]) !== null, true, "6 where there were none is a warning");
  assert.equal(falling(2, [12, 10, 11, 13])?.sure, "Very likely");
  assert.equal(falling(8, [12, 10, 11, 13]), null, "more than half the usual level");
  assert.equal(falling(0, [2, 3, 1, 2]), null, "a usual level under 5 a week is too low to say it went quiet");
});

test("warnings: a client's trends, deadlines and plan, worked out inside it; the back office names the client, figures only", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const ins = await import("../lib/backoffice/insights.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "warn-bank", N = "new-bank";
  const msgs = raw!.json([{ role: "user", content: "Where is my payout to Kemi?" }, { role: "assistant", content: [{ type: "text", text: "Let me check." }] }] as never);
  const conv = async (t: string, minutesAgo: number) => {
    const id = randomUUID(), at = new Date(Date.now() - minutesAgo * 60_000);
    await raw!`insert into conversations (tenant_id, id, messages, last_activity, created_at, customer_sorted) values (${t}, ${id}, ${msgs}, ${at}, ${at}, true)`;
    await raw!`insert into audit_log (tenant_id, conversation_id, kind, tool, summary, created_at) values (${t}, ${id}, 'lookup', 'get_transfer_status', 'looked up', ${at})`;
  };
  const DAY = 1440;
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "Warn Bank", kind: "bank", markets: ["UK"] })).ok);
    assert.ok((await cl.addClient(sql!, owner, { name: "New Bank", kind: "bank", markets: ["UK"] })).ok);
    await raw!`update tenants set created_at = now() - interval '60 days', status = 'live' where id = ${T}`;
    // Warn Bank: payouts usually 3 a week, 12 this week (its first conversation part-way through the oldest week, so 3 full weeks count); connector failures 8 this week, none before.
    for (let w = 1; w <= 4; w++) for (let i = 0; i < 3; i++) await conv(T, w * 7 * DAY + (i + 1) * 300);
    for (let i = 0; i < 12; i++) await conv(T, 2 + i * 600);
    for (let i = 0; i < 8; i++) await raw!`insert into audit_log (tenant_id, kind, tool, summary, created_at) values (${T}, 'error', 'get_payout', 'get_payout · error', now() - ${`${i + 1} hours`}::interval)`;
    // A case nobody has picked up, due in 10 minutes of a 2-hour window.
    await raw!`insert into escalations (tenant_id, reference, urgency, trigger, summary, respond_by, created_at) values (${T}, 'WARN-1', 'high', 'payout_past_window', ${raw!.json({ why: "late" })}, now() + interval '10 minutes', now() - interval '110 minutes')`;
    // A plan of 2 included conversations: two this month already.
    await raw!`update rules set value = '2' where tenant_id = ${T} and id = 'billing_included'`;
    // New Bank: added long ago, but its first conversation was this week: the same jump has no usual level to compare with.
    await raw!`update tenants set created_at = now() - interval '90 days' where id = ${N}`;
    for (let i = 0; i < 12; i++) await conv(N, 2 + i * 300);

    const own = await withTenant(T, () => ins.clientInsights(sql!, 30));
    const kinds = own.warnings.map((w) => w.kind);
    assert.ok(kinds.includes("topic_rising") && kinds.includes("connector_failures") && kinds.includes("deadlines") && kinds.includes("plan_limit"), kinds.join());
    const topic = own.warnings.find((w) => w.kind === "topic_rising")!;
    assert.deepEqual([topic.title, topic.sure], ["Payouts rising", "Very likely"]);
    assert.match(topic.figures, /^12 conversations in the last 7 days, usually 3 a week \(3 in each of the 3 weeks before\)$/);
    const due = own.warnings.find((w) => w.kind === "deadlines")!;
    assert.deepEqual([due.title, due.refs, due.sure], ["1 case on course to miss its deadline", ["WARN-1"], "Very likely"]);
    assert.equal(own.warnings.find((w) => w.kind === "plan_limit")!.title, "Past the plan's included conversations");
    assert.ok(own.warnings.every((w) => w.client === ""));
    // Not going quiet, resolution not falling: every conversation was resolved.
    assert.ok(!kinds.includes("going_quiet") && !kinds.includes("resolution_falling"));

    const v = await ins.insights(sql!, owner, 30);
    const mine = v.warnings.filter((w) => w.client === "Warn Bank");
    assert.deepEqual(mine.map((w) => w.kind).sort(), [...kinds].sort());
    assert.ok(mine.every((w) => !w.refs), "the back office gets counts, not case references");
    assert.ok(!v.warnings.some((w) => w.client === "New Bank" && w.kind === "topic_rising"), "a client too new to have a usual level");
    assert.ok(!JSON.stringify(v.warnings).includes("Kemi"));
  } finally {
    for (const t of [T, N]) {
      for (const tb of ["conversations", "escalations", "audit_log", "api_requests", "rule_overrides", "rules"]) await raw!`delete from ${raw!(tb)} where tenant_id = ${t}`;
      await raw!`delete from ops_access_log where tenant_id = ${t}`;
      await raw!`delete from tenants where id = ${t}`;
    }
    await seed(raw!, new Date());
  }
});
