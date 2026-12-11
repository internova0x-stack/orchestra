// The engine and its packs (Dec 4, docs/EXPANSION.md Part C step 2): Alexis gets the engine every use case shares plus her
// client's pack (payments and banking, telcos, insurance, online commerce, gaming). A client in a use case without a pack has
// Alexis off (Tomi: "stay off"): every message waits for its team, it gets only the engine's rules, a banking tool is refused,
// and it can't go live.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { ENGINE_TOOLS, ENGINE_STAFF_TOOLS, PACKS, ALL_PACKS, isEngineRule, ruleInUseCase, toolsFor } from "../lib/packs/index.ts";
import { BANKING_PACK } from "../lib/packs/banking.ts";
import { TOOL_NAMES, toolDefinitions } from "../lib/tools.ts";
import { RULE_SET } from "../lib/ruleSet.ts";
import { USE_CASES } from "../lib/companyDocuments.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const names = (mode: "customer" | "staff", pack = BANKING_PACK as typeof BANKING_PACK | null) =>
  toolDefinitions(mode, pack).map((t) => (t as { name: string }).name).sort();

test("packs: every tool is the engine's or exactly one pack's; banking keeps every tool it had", () => {
  for (const n of TOOL_NAMES) {
    const owners = [ENGINE_TOOLS.includes(n) || ENGINE_STAFF_TOOLS.includes(n) ? "engine" : null, ...ALL_PACKS().filter((p) => p.tools.includes(n)).map((p) => p.useCase)].filter(Boolean);
    assert.equal(owners.length, 1, `${n}: ${owners.join(", ") || "nobody"}`);
  }
  for (const p of ALL_PACKS()) for (const n of [...p.tools, ...p.staffTools]) assert.ok(TOOL_NAMES.includes(n), `${p.useCase}: ${n} isn't a tool`);
  for (const p of ALL_PACKS()) for (const n of p.staffTools) assert.ok(p.tools.includes(n), `${n}: a staff tool is one of the pack's tools`);
  for (const p of ALL_PACKS()) assert.ok((USE_CASES as readonly { id: string }[]).some((u) => u.id === p.useCase), p.useCase);
  // Banking: all of Alexis's tools, as before the split (the engine's staff-only ones are for the team).
  const staffOnly = ENGINE_STAFF_TOOLS.filter((n) => !ENGINE_TOOLS.includes(n));
  assert.deepEqual(names("customer"), TOOL_NAMES.filter((n) => !staffOnly.includes(n) && !PACKS.telco.tools.includes(n) && !PACKS.insurance.tools.includes(n) && !PACKS.commerce.tools.includes(n) && !PACKS.gaming.tools.includes(n)).sort());
  assert.deepEqual(new Set(names("staff")), toolsFor(BANKING_PACK, "staff"));
  // No pack: the engine alone (not offered to the model at all while Alexis is off, but the engine is all there is).
  assert.deepEqual(names("customer", null), [...ENGINE_TOOLS].sort());
  assert.deepEqual(names("staff", null), [...ENGINE_STAFF_TOOLS].sort());
  // Rules: the engine's are every use case's; the rest belong to banking.
  assert.ok(RULE_SET.some(isEngineRule) && RULE_SET.some((r) => !isEngineRule(r)));
  for (const id of ["alexis_enabled", "outage_mode", "retention_conversation_days", "route_complaint", "time_complaint", "notify_case_urgent"]) assert.ok(isEngineRule(RULE_SET.find((r) => r.id === id)!), id);
  for (const id of ["recall_cap_usd", "see_balances", "route_payouts"]) { const r = RULE_SET.find((x) => x.id === id); if (r) assert.ok(!isEngineRule(r), id); }
  assert.deepEqual(Object.keys(PACKS), ["payments_banking", "telco", "insurance", "commerce", "gaming"]);
});

test("packs: a handoff gives only the client's own reasons or general ones, never another industry's (Dec 11, gaming eval run)", () => {
  const reasons = (pack: Parameters<typeof toolDefinitions>[1]) => {
    const t = (toolDefinitions("customer", pack) as unknown as { name: string; input_schema: { properties: { trigger: { enum: string[] } } } }[]).find((d) => d.name === "escalate_to_human")!;
    return t.input_schema.properties.trigger.enum;
  };
  const gaming = reasons(PACKS.gaming);
  const banking = reasons(BANKING_PACK);
  for (const t of ["withdrawal_problem", "responsible_play", "formal_complaint", "out_of_scope", "customer_asked_for_human", "review_hold", "scam_in_progress"]) assert.ok(gaming.includes(t), t);
  for (const t of ["payout_past_window", "recall_over_cap", "claim_draft", "delivery_problem", "claim_started", "line_fault"]) assert.ok(!gaming.includes(t), t);
  for (const t of ["payout_past_window", "claim_draft", "checkout_refund_over_cap", "formal_complaint"]) assert.ok(banking.includes(t), t);
  for (const t of ["withdrawal_problem", "delivery_problem"]) assert.ok(!banking.includes(t), t);
  // Every reason is still offered to some client.
  const all = new Set(ALL_PACKS().flatMap((p) => reasons(p)));
  assert.deepEqual(reasons(null).filter((t) => !all.has(t)), []);
});

test("packs: a client whose use case has no pack has Alexis off, engine rules only, banking tools refused, Go live blocked", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const ob = await import("../lib/backoffice/onboarding.ts");
  const { operations, runTurn } = await import("../lib/agent.ts");
  const { runTool } = await import("../lib/tools.ts");
  const { createConversation } = await import("../lib/session.ts");
  const { issuesFor } = await import("../lib/backoffice/issues.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  // Every use case has a pack now (gaming was the last, Dec 5); the stay-off path stays for a use case added before its pack,
  // played here by taking the gaming pack away for the test.
  const gaming = PACKS.gaming;
  delete PACKS.gaming;
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "Coast Games", kind: "other", useCase: "gaming", markets: ["KE"] })).ok);
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank plc", kind: "bank", markets: ["UK"] })).ok);

    // Rules: the engine's alone without a pack; the whole banking set for the bank.
    const ids = async (t: string) => (await raw!`select id from rules where tenant_id = ${t}`).map((r) => r.id as string).sort();
    assert.deepEqual(await ids("coast-games"), RULE_SET.filter(isEngineRule).map((r) => r.id).sort());
    assert.equal((await ids("north-bank-plc")).length, RULE_SET.filter((r) => ruleInUseCase(r, "payments_banking")).length);
    assert.equal((await raw!`select count(*)::int as n from rule_overrides where tenant_id = 'coast-games' and rule_id not in (select id from rules where tenant_id = 'coast-games')`)[0].n, 0);

    // Alexis is off for the gaming client (not for the bank): its customer's message waits for its team, with no model call.
    assert.deepEqual(await withTenant("coast-games", () => operations(sql!)), { alexisOn: false, outage: null, paused: false, noPack: true });
    assert.equal((await withTenant("north-bank-plc", () => operations(sql!))).noPack, undefined);
    const events: { type: string }[] = [];
    await withTenant("coast-games", () => runTurn(sql!, { conversationId: randomUUID(), typingUserId: null, message: "My winnings haven't arrived" }, (e) => events.push(e)));
    assert.ok(events.some((e) => e.type === "team_queue"), JSON.stringify(events));
    const [q] = await raw!`select summary from audit_log where tenant_id = 'coast-games' and tool = 'alexis_enabled'`;
    assert.match(q.summary, /isn't available for this use case yet/);
    assert.equal((await raw!`select count(*)::int as n from ai_usage where tenant_id = 'coast-games'`)[0].n, 0, "no model call");

    // A banking tool is refused for it, even if asked for by name; an engine tool still runs its own checks.
    await withTenant("coast-games", async () => {
      const conv = await createConversation(sql!, randomUUID(), null);
      const ctx = { sql: sql!, conv, user: null, now: new Date(), toolUseId: randomUUID(), emit: () => {} };
      const out = await runTool("get_balance", {}, ctx);
      assert.equal((out as { ok: boolean }).ok, false);
      const kb = await runTool("search_knowledge_base", { query: "opening hours" }, ctx);
      assert.ok(typeof kb === "object" && "ok" in kb);
    });

    // The back office: an issue saying so (not "switched off by their team"), and Go live is blocked.
    const issues = await issuesFor(sql!, { id: "coast-games", name: "Coast Games", status: "onboarding" });
    assert.ok(issues.some((i) => i.kind === "no_pack") && !issues.some((i) => i.kind === "alexis_off" || i.kind === "bank"), JSON.stringify(issues));
    assert.match(((await ob.goLive(sql!, owner, "coast-games")) as { error?: string }).error!, /no pack/);
  } finally {
    for (const t of ["audit_log", "conversations", "rule_changes", "rule_overrides", "rules", "ai_usage"]) await raw!`delete from ${raw!(t)} where tenant_id in ('north-bank-plc', 'coast-games')`;
    await raw!`delete from ops_access_log where tenant_id in ('north-bank-plc', 'coast-games')`;
    await raw!`delete from tenants where id in ('north-bank-plc', 'coast-games')`;
    PACKS.gaming = gaming;
    await seed(raw!, new Date());
  }
});
