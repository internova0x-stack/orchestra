// Clients on one platform, step 1 (Dec 1): the clients table, a client tag on every record Orkestra keeps, the request context.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { DEMO_TENANT, tenantId, withTenant } from "../lib/tenant.ts";

const url = process.env.TEST_DATABASE_URL;
const sql = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
// Setup writes rows for two clients with `sql` (outside the wall); Orkestra's own code runs behind it (`app`, lib/wall.ts).
const app = sql ? walled(sql) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await sql?.end(); });

test("tenant context: the demo client outside a request; the request's client inside, however deep", async () => {
  assert.equal(tenantId(), DEMO_TENANT);
  const seen = await withTenant("northbank", async () => { await new Promise((r) => setTimeout(r, 5)); return tenantId(); });
  assert.equal(seen, "northbank");
  assert.equal(tenantId(), DEMO_TENANT);
  assert.throws(() => withTenant("Bad Id!", () => 1));
});

test("every record Orkestra keeps carries a client; today's records belong to the demo client", { skip }, async () => {
  await seed(app!, new Date());
  const [demo] = await sql!`select name, status from tenants where id = 'demo'`;
  assert.deepEqual({ ...demo }, { name: "Demo bank", status: "live" });
  const tagged = await sql!<{ table_name: string }[]>`
    select table_name from information_schema.columns where column_name = 'tenant_id' and table_schema = 'public'`;
  for (const t of ["rules", "conversations", "audit_log", "escalations", "staff_users", "api_keys", "chat_widget", "email_channel", "ai_usage"]) {
    assert.ok(tagged.some((x) => x.table_name === t), `${t} has a client`);
  }
  // Besides the Demo bank, only the sample clients (the Demo telco, Part C step 4) have records after a reset.
  const [{ n }] = await sql!`select count(*)::int as n from rules where tenant_id <> 'demo' and tenant_id not in (select id from tenants where sample)`;
  assert.equal(n, 0);
  const [telco] = await sql!`select name, use_case, sample, status from tenants where id = 'demo-telco'`;
  assert.deepEqual({ ...telco }, { name: "Demo telco", use_case: "telco", sample: true, status: "live" });
});

// Step 2 (Dec 1): the client is worked out on every way in, from the record that identifies the caller.
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { tenantRequest, useTenant, tenantSource } from "../lib/tenant.ts";

test("tenant per request: each request starts as the demo client; what identifies the caller sets it, once", async () => {
  const seen = await tenantRequest(async () => {
    const start = [tenantId(), tenantSource()];
    useTenant("northbank", "API key");
    await new Promise((r) => setTimeout(r, 2));
    useTenant("northbank", "sign-in"); // the same client again is fine
    assert.throws(() => useTenant("demo", "widget key"), /another client/);
    return [...start, tenantId(), tenantSource()];
  })();
  assert.deepEqual(seen, ["demo", null, "northbank", "API key"]);
  // Two requests at once never see each other's client.
  const both = await Promise.all(["bank-a", "bank-b"].map((t) => tenantRequest(async () => { useTenant(t, "API key"); await new Promise((r) => setTimeout(r, 5)); return tenantId(); })()));
  assert.deepEqual(both, ["bank-a", "bank-b"]);
  useTenant("northbank", "API key"); // outside a request: nothing happens
  assert.equal(tenantId(), DEMO_TENANT);
});

test("every route handler under app/api runs in its own client scope", () => {
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (f === "route.ts") files.push(p); } };
  walk("app/api");
  assert.ok(files.length > 50);
  for (const f of files) {
    const src = readFileSync(f, "utf8");
    assert.doesNotMatch(src, /export (async )?function (GET|POST|PUT|PATCH|DELETE)\b/, `${f}: a handler not wrapped in tenantRequest`);
    assert.doesNotMatch(src, /export \{[^}]*\bas (GET|POST|PUT|PATCH|DELETE)\b/, `${f}: a handler not wrapped in tenantRequest`);
    const exported = [...src.matchAll(/export const (GET|POST|PUT|PATCH|DELETE) = (.*);/g)];
    assert.ok(exported.length > 0, `${f} exports a handler`);
    for (const m of exported) assert.match(m[2], /^tenantRequest\(/, `${f} ${m[1]}`);
  }
});

test("the client comes from the sign-in, API key, widget key, email address, connector token and email link", { skip }, async () => {
  const { checkApiKey, createApiKey } = await import("../lib/api/keys.ts");
  const auth = await import("../lib/auth.ts");
  const widgetLib = await import("../lib/widget.ts");
  const em = await import("../lib/email/channel.ts");
  const crm = await import("../lib/crm/service.ts");
  const { staffUser } = await import("../lib/staff.ts");
  await seed(app!, new Date());
  await sql!`insert into tenants (id, name, status) values ('northbank', 'North Bank (test)', 'onboarding') on conflict (id) do nothing`;
  const bayo = (await staffUser(app!, "bayo"))!;
  const inRequest = <T>(fn: () => Promise<T>) => tenantRequest(async () => { const r = await fn(); return { r, tenant: tenantId(), source: tenantSource() }; })();
  try {
    // Console sign-in: the account's client, and accounts it adds belong to the same client.
    const hash = await auth.hashPassword("north-bank-1");
    await sql!`insert into staff_users (id, name, email, role, password_hash, tenant_id) values ('u-north', 'Nadia North', 'nadia@north.example', 'operations_admin', ${hash}, 'northbank')`;
    const signed = await inRequest(() => auth.signIn(app!, "nadia@north.example", "north-bank-1", null));
    assert.equal(signed.tenant, "northbank");
    const token = (signed.r as { token: string }).token;
    const [sess] = await sql!`select tenant_id from staff_sessions where staff_id = 'u-north'`;
    assert.equal(sess.tenant_id, "northbank");
    const req = new Request("https://orc.example/api/cases", { headers: { cookie: `${auth.SESSION_COOKIE}=${token}` } });
    const me = await inRequest(() => auth.requirePermission(app!, req, "inbox_view"));
    assert.deepEqual([me.tenant, me.source, (me.r as { tenant?: string }).tenant], ["northbank", "sign-in", "northbank"]);
    const added = await inRequest(async () => withTenant("northbank", () => auth.addMember(app!, (me.r as Parameters<typeof auth.addMember>[1]), { name: "Nora North", email: "nora@north.example", role: "support_agent" })));
    const [nora] = await sql!`select tenant_id from staff_users where id = ${(added.r as { id: string }).id}`;
    assert.equal(nora.tenant_id, "northbank");

    // API key: made by a northbank person, it identifies northbank.
    const made = await tenantRequest(async () => { useTenant("northbank", "sign-in"); return createApiKey(app!, "North CRM", "Nadia North"); })();
    const byKey = await inRequest(() => checkApiKey(app!, `Bearer ${made.key}`));
    assert.deepEqual([byKey.tenant, byKey.source], ["northbank", "API key"]);
    const badKey = await inRequest(() => checkApiKey(app!, "Bearer orc_nope0000_xxxxxxxxxxxxxxxxxxxxxxxx"));
    assert.deepEqual([badKey.r, badKey.tenant, badKey.source], [null, "demo", null], "an unknown key names no client");

    // Widget key.
    await sql!`delete from chat_widget`;
    await widgetLib.saveWidget(app!, bayo, { title: "Help", colour: "#123456", origins: "www.north.example" });
    await widgetLib.setWidgetLive(app!, bayo, true);
    await sql!`update chat_widget set tenant_id = 'northbank'`;
    const w = (await withTenant("northbank", () => widgetLib.widget(app!)))!;
    const byWidget = await inRequest(() => widgetLib.liveWidget(app!, w.key));
    assert.deepEqual([byWidget.tenant, byWidget.source], ["northbank", "widget key"]);

    // Support email's inbound address.
    await sql!`delete from email_channel`;
    assert.ok((await em.startEmail(app!, { address: "help@north.example", staff: bayo, baseUrl: "https://orc.example" })).ok);
    await sql!`update email_channel set tenant_id = 'northbank'`;
    const fwd = (await withTenant("northbank", () => em.emailChannel(app!)))!.forward_address;
    const byEmail = await inRequest(() => em.channelForAddress(app!, [`Help <${fwd.toUpperCase()}>`]));
    assert.deepEqual([byEmail.r, byEmail.tenant, byEmail.source], [true, "northbank", "support email address"]);
    const wrongEmail = await inRequest(() => em.channelForAddress(app!, ["guess@inbound.practice.example"]));
    assert.deepEqual([wrongEmail.r, wrongEmail.tenant], [false, "demo"]);

    // A connector's webhook token.
    const wt = await crm.webhookToken(app!, "zendesk");
    await sql!`update crm_connectors set tenant_id = 'northbank' where kind = 'zendesk'`;
    const byHook = await inRequest(() => crm.webhookTokenOk(app!, "zendesk", wt));
    assert.deepEqual([byHook.r, byHook.tenant, byHook.source], [true, "northbank", "connector webhook"]);

    // The one-use email form link: the conversation's client.
    const [conv] = await sql!`insert into conversations (id, tenant_id, email_link_token, email_link_expires) values (gen_random_uuid(), 'northbank', 'north-link-token-0123456789', now() + interval '1 hour') returning id`;
    const byLink = await inRequest(() => em.conversationForLink(app!, "north-link-token-0123456789"));
    assert.deepEqual([byLink.r?.id, byLink.tenant, byLink.source], [conv.id, "northbank", "email form link"]);
  } finally {
    // Leave the database as the other tests expect: everything belongs to the demo client.
    for (const t of ["conversations", "staff_sessions", "login_attempts", "sign_in_challenges", "audit_log"]) await sql!`delete from ${sql!(t)} where tenant_id = 'northbank'`;
    await sql!`delete from staff_sessions where staff_id in (select id from staff_users where tenant_id = 'northbank')`;
    await sql!`delete from staff_users where tenant_id = 'northbank'`;
    await sql!`delete from api_keys where tenant_id = 'northbank'`;
    await sql!`delete from chat_widget`;
    await sql!`delete from email_channel`;
    await sql!`delete from crm_connectors where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
  }
});

// Step 3, rules (Dec 1): each client has its own rules, market values, changes and history.
test("rules are each client's own: values, market values, changes, history and routing teams", { skip }, async () => {
  const { Rules } = await import("../lib/rules.ts");
  const rc = await import("../lib/ruleChanges.ts");
  const { editRule } = await import("../lib/ruleEdit.ts");
  const { teams } = await import("../lib/routing.ts");
  const { staffUser } = await import("../lib/staff.ts");
  await seed(app!, new Date());
  const bayo = (await staffUser(app!, "bayo"))!;
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  try {
    // North Bank starts from a copy of the rule set, then sets its own recall cap and a team of its own.
    await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
      select 'northbank', id, category, name, kind, origin, value, unit, source_url, sort, markets from rules where tenant_id = 'demo'`;
    await sql!`update rules set value = '500' where tenant_id = 'northbank' and id = 'recall_cap_usd'`;
    await sql!`update rules set value = 'North desk' where tenant_id = 'northbank' and id like 'route_%' and id <> 'route_auto_assign' and id <> 'route_overdue_raise'`;
    const demoCap = (await Rules.load(app!)).get("recall_cap_usd")!.value;
    assert.notEqual(demoCap, "500");
    assert.equal((await withTenant("northbank", () => Rules.load(app!))).get("recall_cap_usd")!.value, "500");
    assert.ok((await withTenant("northbank", () => teams(app!))).includes("North desk"));
    assert.ok(!(await teams(app!)).includes("North desk"), "the demo bank never sees North Bank's teams");

    // A change made for North Bank goes live there only, and only North Bank's history shows it.
    const out = await withTenant("northbank", () => rc.proposeChange(app!, { ruleId: "recall_cap_usd", market: "UK", value: "450", staff: bayo }));
    assert.equal(out.ok && out.status, "live");
    assert.equal((await withTenant("northbank", () => Rules.load(app!, "UK"))).get("recall_cap_usd")!.value, "450");
    assert.equal((await Rules.load(app!, "UK")).get("recall_cap_usd")!.value, demoCap);
    assert.equal((await withTenant("northbank", () => rc.ruleHistory(app!, "recall_cap_usd"))).length, 1);
    assert.equal((await rc.ruleHistory(app!, "recall_cap_usd")).length, 0);

    // A waiting change: the other client neither sees it nor can decide it.
    const ife = (await staffUser(app!, "ife"))!;
    const waiting = await withTenant("northbank", () => rc.proposeChange(app!, { ruleId: "recall_cap_usd", market: null, value: "400", staff: ife }));
    assert.equal(waiting.ok && waiting.status, "pending");
    const changeId = (waiting as { change: number }).change;
    assert.equal((await rc.pendingChanges(app!)).length, 0);
    assert.equal((await withTenant("northbank", () => rc.pendingChanges(app!))).length, 1);
    assert.deepEqual(await rc.decideChange(app!, changeId, bayo, true), { ok: false, error: "That change isn't there any more." });
    assert.deepEqual((await rc.decideMany(app!, [changeId], bayo, true)).done, []);
    assert.ok((await withTenant("northbank", () => rc.decideChange(app!, changeId, bayo, true))).ok);
    assert.equal((await withTenant("northbank", () => Rules.load(app!))).get("recall_cap_usd")!.value, "400");

    // The direct edit (S6's path) changes the demo bank's rule only.
    await editRule(app!, "recall_cap_usd", "2000");
    assert.equal((await Rules.load(app!)).get("recall_cap_usd")!.value, "2000");
    assert.equal((await withTenant("northbank", () => Rules.load(app!))).get("recall_cap_usd")!.value, "400");
  } finally {
    await sql!`delete from rule_changes where tenant_id = 'northbank'`;
    await sql!`delete from audit_log where tenant_id = 'northbank'`;
    await sql!`delete from rule_overrides where tenant_id = 'northbank'`;
    await sql!`delete from rules where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(app!, new Date());
  }
});

// Step 3, conversations, the activity log and Messages (Dec 1).
test("conversations and the activity log are each client's own: Messages, a case's activity, take-over, reviews, retention, erasure", { skip }, async () => {
  const { createConversation, loadConversation } = await import("../lib/session.ts");
  const { listCases } = await import("../lib/cases.ts");
  const { takeOver } = await import("../lib/takeover.ts");
  const { saveReview } = await import("../lib/review.ts");
  const { applyRetention, eraseCustomer } = await import("../lib/privacy.ts");
  const { staffUser } = await import("../lib/staff.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(app!, new Date());
  const bayo = (await staffUser(app!, "bayo"))!;
  const zainab = (await staffUser(app!, "zainab"))!;
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
    select 'northbank', id, category, name, kind, origin, value, unit, source_url, sort, markets from rules where tenant_id = 'demo'`;
  const msg = [{ role: "user", content: "Where is my payout?" }, { role: "assistant", content: [{ type: "text", text: "Let me check." }] }];
  const make = async (tenant: string, user: string) => withTenant(tenant, async () => {
    const id = randomUUID();
    await createConversation(app!, id, user);
    await sql!`update conversations set messages = ${sql!.json(msg as never)}, verified_user_id = ${user}, last_activity = now() where id = ${id}`;
    await sql!`insert into audit_log (tenant_id, conversation_id, user_id, tool_use_id, kind, tool, summary) values (${tenant}, ${id}, ${user}, ${`t-${id}`}, 'identity', 'verify_identity', 'verified')`;
    return id;
  });
  try {
    const north = await make("northbank", "ada");
    const demo = await make("demo", "ada");
    const [row] = await sql!`select tenant_id from conversations where id = ${north}`;
    assert.equal(row.tenant_id, "northbank", "a new conversation belongs to the request's client");

    // Messages lists only the client's own conversations; a conversation can't be opened from another client.
    const demoList = (await listCases(app!)).map((c) => c.id);
    const northList = (await withTenant("northbank", () => listCases(app!))).map((c) => c.id);
    assert.ok(demoList.includes(demo) && !demoList.includes(north));
    assert.ok(northList.includes(north) && !northList.includes(demo));
    assert.equal(await loadConversation(app!, north), null);
    assert.ok(await withTenant("northbank", () => loadConversation(app!, north)));

    // Acting on another client's conversation finds nothing.
    assert.ok(await takeOver(app!, north, bayo), "take-over refused");
    assert.equal((await sql!`select taken_over_by from conversations where id = ${north}`)[0].taken_over_by, null);
    assert.equal(await saveReview(app!, north, bayo, "good", null), "not_found");
    assert.equal((await sql!`select count(*)::int as n from conversation_reviews where conversation_id = ${north}`)[0].n, 0);

    // Erasing Ada's data at the demo bank leaves North Bank's conversation and its activity alone.
    const erased = await eraseCustomer(app!, zainab, demo);
    assert.ok(erased.ok);
    assert.equal((await sql!`select count(*)::int as n from conversations where id = ${demo}`)[0].n, 0);
    assert.equal((await sql!`select count(*)::int as n from conversations where id = ${north}`)[0].n, 1);
    const [act] = await sql!`select summary from audit_log where conversation_id = ${north}`;
    assert.equal(act.summary, "verified");
    assert.equal((await eraseCustomer(app!, zainab, north)).ok, false, "another client's conversation doesn't exist here");

    // Retention at the demo bank never deletes North Bank's old conversations.
    await sql!`update conversations set last_activity = now() - interval '4000 days' where id = ${north}`;
    await applyRetention(app!, new Date(), true);
    assert.equal((await sql!`select count(*)::int as n from conversations where id = ${north}`)[0].n, 1);
  } finally {
    await sql!`delete from conversations where tenant_id = 'northbank'`;
    await sql!`delete from audit_log where tenant_id = 'northbank'`;
    await sql!`delete from rules where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(app!, new Date());
  }
});

// Step 3, cases, routing and team members (Dec 1).
test("cases, routing and team members are each client's own", { skip }, async () => {
  const routing = await import("../lib/routing.ts");
  const { decide, staffUser } = await import("../lib/staff.ts");
  const auth = await import("../lib/auth.ts");
  const { Rules } = await import("../lib/rules.ts");
  await seed(app!, new Date());
  const bayo = (await staffUser(app!, "bayo"))!;
  const zainab = (await staffUser(app!, "zainab"))!;
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
    select 'northbank', id, category, name, kind, origin, value, unit, source_url, sort, markets from rules where tenant_id = 'demo'`;
  await sql!`update rules set value = 'on' where id = 'route_auto_assign'`;
  try {
    await sql!`insert into staff_users (tenant_id, id, name, email, role, teams) values
      ('northbank', 'u-nora', 'Nora North', 'nora@north.example', 'support_agent', '{"Payments team"}')`;
    const nora = { id: "u-nora", name: "Nora North", role: "support_agent" as const };
    await sql!`insert into escalations (tenant_id, reference, urgency, trigger, summary, team, respond_by) values
      ('northbank', 'ESC-N1', 'normal', 'records_missing_or_contradictory', '{}', 'Payments team', now() - interval '1 hour')`;

    // Team members and the team list: each client sees its own people only.
    assert.ok(!(await routing.members(app!)).some((m) => m.id === "u-nora"));
    assert.deepEqual((await withTenant("northbank", () => routing.members(app!))).map((m) => m.id), ["u-nora"]);
    assert.ok(!(await auth.listTeam(app!)).some((m) => m.id === "u-nora"));
    assert.equal(await staffUser(app!, "u-nora"), null);
    assert.ok(await withTenant("northbank", () => staffUser(app!, "u-nora")));
    // The demo bank's admin can't change North Bank's account.
    const upd = await auth.updateMember(app!, { ...zainab, email: null, must_change: false }, "u-nora", { role: "supervisor" });
    assert.equal(upd.ok, false);
    assert.equal((await sql!`select role from staff_users where id = 'u-nora'`)[0].role, "support_agent");

    // A case at North Bank: the demo bank can't pick it up, assign, move, decide or flag it.
    assert.equal(await routing.pickUp(app!, "ESC-N1", bayo), "not_found");
    assert.equal(await routing.assignTo(app!, "ESC-N1", "ife", bayo), "not_found");
    assert.equal(await routing.moveTeam(app!, "ESC-N1", "Cards team", bayo), "not_found");
    assert.equal((await decide(app!, "ESC-N1", "resolve", null, bayo)).ok, false);
    assert.ok(!(await routing.flagOverdue(app!)).includes("ESC-N1"));
    // A demo member can't be assigned a North Bank case, and North Bank can't assign a demo member.
    assert.equal(await withTenant("northbank", () => routing.assignTo(app!, "ESC-N1", "ife", bayo)), "not_a_member");
    // At North Bank, shared out to its own member.
    const rules = await withTenant("northbank", () => Rules.load(app!));
    assert.equal(await withTenant("northbank", () => routing.autoAssign(app!, "ESC-N1", "Payments team", rules)), "Nora North");
    assert.ok((await withTenant("northbank", () => routing.flagOverdue(app!))).length === 0, "assigned, so not flagged");
    assert.equal((await withTenant("northbank", () => decide(app!, "ESC-N1", "resolve", "done", nora))).ok, true);
    const [row] = await sql!`select status, assigned_to from escalations where reference = 'ESC-N1'`;
    assert.deepEqual({ ...row }, { status: "resolved", assigned_to: "Nora North" });
  } finally {
    await sql!`delete from escalations where tenant_id = 'northbank'`;
    await sql!`delete from audit_log where tenant_id = 'northbank'`;
    await sql!`delete from staff_users where tenant_id = 'northbank'`;
    await sql!`delete from rules where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(app!, new Date());
  }
});

// Step 3, actions (Dec 1): recalls, disputes, reversals, waivers, deferrals, proofs, claims, watches, outbox.
test("actions are each client's own: one per record within a client, invisible and unchangeable from another", { skip }, async () => {
  const { runTool } = await import("../lib/tools.ts");
  const { createConversation, verifiedUser } = await import("../lib/session.ts");
  const { receiveEvent } = await import("../lib/api/events.ts");
  const { watch, currentStatus } = await import("../lib/updates.ts");
  const { randomUUID } = await import("node:crypto");
  type Ctx = Parameters<typeof runTool>[2];
  await seed(app!, new Date());
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
    select 'northbank', id, category, name, kind, origin, value, unit, source_url, sort, markets from rules where tenant_id = 'demo'`;
  const now = new Date();
  // North Bank's own Bank Connector (step 4): a stand-in bank server serving the same sample records over HTTP.
  const stop = await northBankServer();
  const as = (tenant: string) => withTenant(tenant, async () => {
    const conv = await createConversation(app!, randomUUID(), "ada");
    await sql!`update conversations set verified_user_id = 'ada', verified_at = ${now} where id = ${conv.id}`;
    const c = { ...conv, verified_user_id: "ada", verified_at: now, last_activity: now };
    const user = await verifiedUser(app!, c, now);
    return (name: string, input: unknown) => withTenant(tenant, () => runTool(name, input, { sql: app!, conv: c, user, now, toolUseId: randomUUID(), emit: () => {} } as Ctx));
  });
  try {
    const north = await as("northbank");
    const demo = await as("demo");
    // Proof of payment: each client makes its own for the same payout, and never gets the other's back.
    const np = await north("generate_proof_of_payment", { reference: "PO-88021" }) as { ok: boolean; reference: string };
    const dp = await demo("generate_proof_of_payment", { reference: "PO-88021" }) as { ok: boolean; reference: string };
    assert.ok(np.ok && dp.ok);
    assert.notEqual(np.reference, dp.reference);
    assert.equal((await north("generate_proof_of_payment", { reference: "PO-88021" }) as { reference: string }).reference, np.reference, "a second try at the same client returns its first");
    const proofs = await sql!`select tenant_id, reference from proofs where transfer_id = 'PO-88021' order by tenant_id`;
    assert.deepEqual(proofs.map((p) => p.tenant_id), ["demo", "northbank"]);

    // A recall at North Bank: the demo bank's request for the same payout isn't a duplicate of it.
    const northRecall = "REC-N0001";
    await sql!`insert into recalls (tenant_id, reference, transfer_id, business_id, user_id, amount, currency, status)
      values ('northbank', ${northRecall}, 'PO-88150', 'brightline', 'ada', 3200, 'USD', 'requested')`;
    const dr = await demo("initiate_recall", { reference: "PO-88150", reason: "Sent to the wrong supplier" });
    assert.ok(!JSON.stringify(dr).includes(northRecall), "the demo bank never sees North Bank's recall");
    assert.ok(!/already/i.test(JSON.stringify(dr)), JSON.stringify(dr));
    const again = await north("initiate_recall", { reference: "PO-88150", reason: "Sent to the wrong supplier" });
    assert.ok(JSON.stringify(again).includes(northRecall), "at North Bank it is the first recall's reference");

    // The bank's status event for North Bank's recall, sent with the demo bank's key, finds nothing.
    assert.equal((await receiveEvent(app!, { id: `ev-${randomUUID()}`, type: "recall.updated", data: { reference: northRecall, status: "approved" } }) as { error?: string }).error, "not_found");
    assert.equal(await currentStatus(app!, "recall", northRecall), null);
    assert.ok(await withTenant("northbank", () => currentStatus(app!, "recall", northRecall)));

    // Watches: one per case within each client.
    await withTenant("northbank", () => watch(app!, { conversationId: null, holderId: "brightline", userId: "ada", kind: "recall", reference: "SAME-REF", label: "x", status: "requested" }));
    await watch(app!, { conversationId: null, holderId: "brightline", userId: "ada", kind: "recall", reference: "SAME-REF", label: "x", status: "requested" });
    assert.equal((await sql!`select count(*)::int as n from case_watches where reference = 'SAME-REF'`)[0].n, 2);
  } finally {
    await stop();
    for (const t of ["case_watches", "outbox", "proofs", "recalls", "disputes", "escalations", "conversations", "audit_log", "rules"]) await sql!`delete from ${sql!(t)} where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(app!, new Date());
  }
});

// Step 3, channels (Dec 1): one website chat and one support email per client.
test("each client has its own website chat and support email; the key and inbound address find the client", { skip }, async () => {
  const widgetLib = await import("../lib/widget.ts");
  const em = await import("../lib/email/channel.ts");
  const { staffUser } = await import("../lib/staff.ts");
  await seed(app!, new Date());
  const bayo = (await staffUser(app!, "bayo"))!;
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  const inRequest = <T>(fn: () => Promise<T>) => tenantRequest(async () => ({ r: await fn(), tenant: tenantId() }))();
  try {
    await sql!`delete from chat_widget`;
    await sql!`delete from email_channel`;
    // Both set up a website chat: two widgets, two keys, each with its own settings.
    await widgetLib.saveWidget(app!, bayo, { title: "Demo help", colour: "#111111", origins: "www.demo.example" });
    await widgetLib.setWidgetLive(app!, bayo, true);
    await withTenant("northbank", async () => {
      await widgetLib.saveWidget(app!, bayo, { title: "North help", colour: "#222222", origins: "www.north.example" });
      await widgetLib.setWidgetLive(app!, bayo, true);
    });
    const dw = (await widgetLib.widget(app!))!, nw = (await withTenant("northbank", () => widgetLib.widget(app!)))!;
    assert.equal(dw.title, "Demo help");
    assert.equal(nw.title, "North help");
    assert.notEqual(dw.key, nw.key);
    const byNorthKey = await inRequest(() => widgetLib.liveWidget(app!, nw.key));
    assert.deepEqual([byNorthKey.r?.title, byNorthKey.tenant], ["North help", "northbank"]);
    const byDemoKey = await inRequest(() => widgetLib.liveWidget(app!, dw.key));
    assert.deepEqual([byDemoKey.r?.title, byDemoKey.tenant], ["Demo help", "demo"]);
    // Pausing or removing the demo bank's chat leaves North Bank's alone.
    await widgetLib.removeWidget(app!, bayo);
    assert.equal(await widgetLib.widget(app!), null);
    assert.ok(await widgetLib.liveWidget(app!, nw.key));

    // Both connect a support email: each forwarding address finds its own client.
    assert.ok((await em.startEmail(app!, { address: "help@demo.example", staff: bayo, baseUrl: "https://orc.example" })).ok);
    assert.ok((await withTenant("northbank", () => em.startEmail(app!, { address: "help@north.example", staff: bayo, baseUrl: "https://orc.example" }))).ok);
    const de = (await em.emailChannel(app!))!, ne = (await withTenant("northbank", () => em.emailChannel(app!)))!;
    assert.deepEqual([de.address, ne.address], ["help@demo.example", "help@north.example"]);
    assert.notEqual(de.forward_address, ne.forward_address);
    assert.deepEqual(await inRequest(() => em.channelForAddress(app!, [ne.forward_address])), { r: true, tenant: "northbank" });
    assert.deepEqual(await inRequest(() => em.channelForAddress(app!, [de.forward_address])), { r: true, tenant: "demo" });
    await em.disconnectEmail(app!, bayo);
    assert.equal(await em.emailChannel(app!), null);
    assert.equal((await withTenant("northbank", () => em.emailChannel(app!)))?.address, "help@north.example");
    assert.deepEqual(await inRequest(() => em.channelForAddress(app!, [de.forward_address])), { r: false, tenant: "demo" });
  } finally {
    await sql!`delete from chat_widget`;
    await sql!`delete from email_channel`;
    await sql!`delete from audit_log where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(app!, new Date());
  }
});

// Step 3, API keys, webhooks, events and connectors (Dec 1).
test("API keys, webhook endpoints and deliveries, bank events and helpdesk connectors are each client's own", { skip }, async () => {
  const keys = await import("../lib/api/keys.ts");
  const hooks = await import("../lib/api/webhooks.ts");
  const { receiveEvent } = await import("../lib/api/events.ts");
  const crm = await import("../lib/crm/service.ts");
  await seed(app!, new Date());
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  const sent: string[] = [];
  hooks.setWebhookFetcher((async (url: string) => { sent.push(url); return new Response("ok", { status: 200 }); }) as never);
  try {
    // API keys: each client lists and revokes its own only; a key still finds its client.
    const nk = await withTenant("northbank", () => keys.createApiKey(app!, "North CRM", "Nadia"));
    const dk = await keys.createApiKey(app!, "Demo CRM", "Bayo");
    assert.equal(await keys.revokeApiKey(app!, nk.id), false, "the demo bank can't revoke North Bank's key");
    assert.equal((await tenantRequest(async () => { await keys.checkApiKey(app!, `Bearer ${nk.key}`); return tenantId(); })()), "northbank");
    assert.equal((await tenantRequest(async () => { await keys.checkApiKey(app!, `Bearer ${dk.key}`); return tenantId(); })()), "demo");

    // Webhooks: an event at North Bank goes to North Bank's endpoints only.
    await sql!`delete from webhook_endpoints`;
    await sql!`insert into webhook_endpoints (tenant_id, id, url, secret, events, created_by) values
      ('northbank', 'we_north', 'https://hooks.north.example/orc', 'whsec_n', '{case.updated}', 'Nadia'),
      ('demo', 'we_demo', 'https://hooks.demo.example/orc', 'whsec_d', '{case.updated}', 'Bayo')`;
    await withTenant("northbank", () => hooks.emitEvent(app!, "case.updated", { reference: "ESC-N1", status: "resolved" }));
    for (let i = 0; i < 50 && !sent.length; i++) await new Promise((r) => setTimeout(r, 20));
    assert.deepEqual(sent, ["https://hooks.north.example/orc"]);
    const deliveries = await sql!`select tenant_id, endpoint_id, status from webhook_deliveries`;
    assert.deepEqual(deliveries.map((d) => [d.tenant_id, d.endpoint_id, d.status]), [["northbank", "we_north", "delivered"]]);
    assert.equal(await hooks.retryPending(app!), 0);

    // The bank's events: the same event id from two banks is applied once at each.
    const evId = `ev-same-${Date.now()}`;
    const a = await receiveEvent(app!, { id: evId, type: "recall.updated", data: { reference: "REC-NONE", status: "approved" } });
    const b = await withTenant("northbank", () => receiveEvent(app!, { id: evId, type: "recall.updated", data: { reference: "REC-NONE", status: "approved" } }));
    assert.equal((a as { error?: string }).error, "not_found");
    assert.equal((b as { error?: string }).error, "not_found", "North Bank's copy wasn't taken for a repeat of the demo bank's");

    // Helpdesk connectors: each client's Zendesk has its own settings and webhook address.
    await crm.saveConnector(app!, "zendesk", { mode: "sandbox" }, "Bayo");
    const dt = await crm.webhookToken(app!, "zendesk");
    const nt = await withTenant("northbank", () => crm.webhookToken(app!, "zendesk"));
    assert.notEqual(dt, nt);
    assert.equal((await withTenant("northbank", () => crm.connectorSettings(app!))).find((c) => c.kind === "zendesk")!.mode, "off");
    assert.equal((await crm.connectorSettings(app!)).find((c) => c.kind === "zendesk")!.mode, "sandbox");
    assert.equal((await tenantRequest(async () => { await crm.webhookTokenOk(app!, "zendesk", nt); return tenantId(); })()), "northbank");
    assert.equal((await tenantRequest(async () => { await crm.webhookTokenOk(app!, "zendesk", dt); return tenantId(); })()), "demo");
    assert.equal(await crm.webhookTokenOk(app!, "freshdesk", nt), false, "a token is for its own product");
  } finally {
    hooks.setWebhookFetcher(null);
    for (const t of ["webhook_deliveries", "webhook_endpoints", "api_events_received", "api_keys", "crm_connectors", "audit_log"]) await sql!`delete from ${sql!(t)} where tenant_id = 'northbank'`;
    // Reset demo keeps keys, endpoints and connector settings: remove the demo bank's test ones too.
    await sql!`delete from webhook_endpoints where id = 'we_demo'`;
    await sql!`delete from api_keys where name = 'Demo CRM'`;
    await sql!`delete from crm_connectors where tenant_id = 'demo' and kind = 'zendesk'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(app!, new Date());
  }
});

// Step 3, billing and data protection (Dec 1).
test("AI usage and the bill are each client's own; retention runs on each client's own clock", { skip }, async () => {
  const { recordUsage } = await import("../lib/usage.ts");
  const { billing } = await import("../lib/billing.ts");
  const { applyRetention } = await import("../lib/privacy.ts");
  await seed(app!, new Date());
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
    select 'northbank', id, category, name, kind, origin, value, unit, source_url, sort, markets from rules where tenant_id = 'demo'`;
  try {
    await sql!`delete from ai_usage`;
    const usage = { input_tokens: 1000, output_tokens: 200 };
    await withTenant("northbank", () => recordUsage(app!, { purpose: "turn", model: "test-model", usage }));
    await withTenant("northbank", () => recordUsage(app!, { purpose: "turn", model: "test-model", usage }));
    await recordUsage(app!, { purpose: "turn", model: "test-model", usage });
    assert.deepEqual((await sql!`select tenant_id, count(*)::int as n from ai_usage group by 1 order by 1`).map((r) => [r.tenant_id, r.n]), [["demo", 1], ["northbank", 2]]);
    assert.equal((await billing(app!)).ai.calls, 1);
    assert.equal((await withTenant("northbank", () => billing(app!))).ai.calls, 2);

    // The demo bank's hourly retention run doesn't stop North Bank's.
    assert.ok(await applyRetention(app!, new Date(), true));
    assert.equal(await applyRetention(app!, new Date()), null, "the demo bank ran within the hour");
    assert.ok(await withTenant("northbank", () => applyRetention(app!, new Date())), "North Bank runs on its own clock");
  } finally {
    for (const t of ["ai_usage", "audit_log", "rules"]) await sql!`delete from ${sql!(t)} where tenant_id = 'northbank'`;
    await sql!`delete from app_meta where key = 'retention_ran_at:northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(app!, new Date());
  }
});

/** A stand-in for North Bank's own bank (the reference implementation over HTTP), stored as its Bank Connector. */
async function northBankServer(): Promise<() => Promise<void>> {
  const http = await import("node:http");
  const { simulatedBank } = await import("../lib/bank/simulated.ts");
  const { serveBank } = await import("../lib/bank/serve.ts");
  const { sealCreds } = await import("../lib/crm/credentials.ts");
  const { forgetBankCache } = await import("../lib/bank/clientBank.ts");
  const KEY = "north-bank-test-key";
  const server = http.createServer(async (req, res) => {
    let raw = "";
    for await (const c of req) raw += c;
    const url = new URL(req.url!, "http://x");
    if (req.headers.authorization !== `Bearer ${KEY}`) { res.writeHead(401).end("{}"); return; }
    const path = url.pathname.replace(/^\/v1\//, "").split("/").filter(Boolean).map(decodeURIComponent);
    const out = await serveBank(simulatedBank(app!), req.method!, path, url.searchParams, raw ? JSON.parse(raw) : null, (req.headers["idempotency-key"] as string) ?? null);
    res.writeHead(out.status, { "Content-Type": "application/json" }).end(JSON.stringify(out.body));
  });
  await new Promise<void>((r) => server.listen(0, r));
  const port = (server.address() as { port: number }).port;
  await sql!`insert into bank_connectors (tenant_id, base_url, key_sealed, key_last4, connected_by)
    values ('northbank', ${`http://127.0.0.1:${port}/v1`}, ${sealCreds({ key: KEY })}, ${KEY.slice(-4)}, 'test')
    on conflict (tenant_id) do update set base_url = excluded.base_url, key_sealed = excluded.key_sealed`;
  forgetBankCache();
  return async () => {
    await sql!`delete from bank_connectors where tenant_id = 'northbank'`;
    forgetBankCache();
    await new Promise<void>((r) => server.close(() => r()));
  };
}

// Step 4 (Dec 1): each client's own Bank Connector.
test("each client's own Bank Connector: checked before it's stored, key sealed; no connector, no bank; the demo keeps the simulated bank", { skip }, async () => {
  const cb = await import("../lib/bank/clientBank.ts");
  const { bank } = await import("../lib/bank/index.ts");
  const { runTool } = await import("../lib/tools.ts");
  const { createConversation, verifiedUser } = await import("../lib/session.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(app!, new Date());
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
    select 'northbank', id, category, name, kind, origin, value, unit, source_url, sort, markets from rules where tenant_id = 'demo'`;
  cb.forgetBankCache();
  try {
    // Not connected: North Bank never sees the simulated bank's invented records.
    assert.equal((await withTenant("northbank", () => cb.bankView(app!))).source, "none");
    await assert.rejects(withTenant("northbank", () => bank(app!).getUser("ada")), /No Bank Connector/);
    assert.equal((await cb.bankView(app!)).source, "simulated", "the demo bank keeps the simulated bank");
    assert.equal((await bank(app!).getUser("ada"))?.full_name, "Ada Okafor");

    // Connecting: a public https address only, and the key is checked before anything is stored.
    const seen: string[] = [];
    const stub = (status: number) => (async (url: URL | string, init?: RequestInit) => { seen.push(`${String(url)} ${(init?.headers as Record<string, string>).Authorization}`); return new Response("{}", { status }); }) as typeof fetch;
    const connect = (url: string, key: string, status = 404) => withTenant("northbank", () => cb.connectBank(app!, "Nadia North", { url, key }, stub(status)));
    assert.match((await connect("http://bank.north.example/v1", "k".repeat(20))).error!, /https/);
    assert.match((await connect("https://10.0.0.5/v1", "k".repeat(20))).error!, /public/);
    assert.match((await connect("https://bank.north.example/v1", "short")).error!, /API key/);
    assert.match((await connect("https://bank.north.example/v1", "north-secret-key-0001", 401)).error!, /refused the API key/);
    assert.equal((await sql!`select count(*)::int as n from bank_connectors`)[0].n, 0, "nothing stored after a failed check");
    const ok = await connect("https://bank.north.example/v1/", "north-secret-key-0001");
    assert.deepEqual(ok, { ok: true, host: "bank.north.example" });
    assert.match(seen.at(-1)!, /^https:\/\/bank\.north\.example\/v1\/users\/orchestra-connection-check Bearer north-secret-key-0001$/);
    const [row] = await sql!`select tenant_id, base_url, key_sealed, key_last4 from bank_connectors`;
    assert.deepEqual([row.tenant_id, row.base_url, row.key_last4], ["northbank", "https://bank.north.example/v1", "0001"]);
    assert.ok(!String(row.key_sealed).includes("north-secret-key"), "the key is stored sealed");
    const view = await withTenant("northbank", () => cb.bankView(app!));
    assert.equal(view.source, "client");
    assert.ok(!JSON.stringify(view).includes("north-secret-key"), "the key never goes back to the browser");
    assert.equal((await cb.bankView(app!)).source, "simulated", "North Bank's connector is North Bank's alone");
    assert.ok((await withTenant("northbank", () => cb.disconnectBank(app!, "Nadia North"))).ok);
    assert.equal((await sql!`select count(*)::int as n from bank_connectors`)[0].n, 0);

    // Connected for real (a stand-in bank server): Alexis's tools read North Bank's bank, and Orkestra's own records
    // for its payouts no longer need the simulated bank's tables.
    const stop = await northBankServer();
    try {
      const now = new Date();
      const tool = await withTenant("northbank", async () => {
        const conv = await createConversation(app!, randomUUID(), null);
        await sql!`update conversations set verified_user_id = 'ada', verified_at = ${now} where id = ${conv.id}`;
        const c = { ...conv, verified_user_id: "ada", verified_at: now, last_activity: now };
        const user = await verifiedUser(app!, c, now);
        return (name: string, input: unknown) => withTenant("northbank", () => runTool(name, input, { sql: app!, conv: c, user, now, toolUseId: randomUUID(), emit: () => {} } as Parameters<typeof runTool>[2]));
      });
      const status = await tool("get_transfer_status", { recipient: "Lumen Print" }) as { ok: boolean; data: unknown };
      assert.ok(status.ok, JSON.stringify(status));
      assert.match(JSON.stringify(status.data), /PO-88190/);
      await sql!`insert into recalls (tenant_id, reference, transfer_id, business_id, user_id, amount, currency, status)
        values ('northbank', 'REC-N9', 'NB-PAYOUT-1', 'nb-business', 'nb-user', 10, 'USD', 'requested')`;
    } finally {
      await stop();
    }
  } finally {
    for (const t of ["bank_connectors", "recalls", "conversations", "audit_log", "rules"]) await sql!`delete from ${sql!(t)} where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    cb.forgetBankCache();
    await seed(app!, new Date());
  }
});

// Real banks (Dec 1): who a conversation is with is kept on it when the bank's connector names the customer, so Messages,
// Cases and payment confirmations never read the simulated bank's tables; a bank event never touches the Demo bank's records.
test("a real bank's customers: names kept from its connector, never read from the simulated bank; its events never touch the demo's", { skip }, async () => {
  const { openConversation } = await import("../lib/api/channel.ts");
  const { listCases } = await import("../lib/cases.ts");
  const { receiveEvent } = await import("../lib/api/events.ts");
  const cb = await import("../lib/bank/clientBank.ts");
  await seed(app!, new Date());
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
    select 'northbank', id, category, name, kind, origin, value, unit, source_url, sort, markets from rules where tenant_id = 'demo'`;
  const stop = await northBankServer();
  try {
    const opened = await withTenant("northbank", () => openConversation(app!, { channel: "app", verified_user_id: "ada" })) as { conversation_id: string };
    const [c] = await sql!`select customer_name, holder_id, holder_name, holder_country from conversations where id = ${opened.conversation_id}`;
    assert.deepEqual({ ...c }, { customer_name: "Ada Okafor", holder_id: "brightline", holder_name: "Brightline Studios Ltd", holder_country: "United Kingdom" });
    await sql!`update conversations set messages = ${sql!.json([{ role: "user", content: "hello" }] as never)} where id = ${opened.conversation_id}`;
    // The simulated bank's record changes (or isn't there at all for a real bank): Messages still shows what the bank said.
    await sql!`update business_users set full_name = 'Someone Else' where id = 'ada'`;
    const row = (await withTenant("northbank", () => listCases(app!))).find((r) => r.id === opened.conversation_id)!;
    assert.deepEqual([row.customer, row.business], ["Ada Okafor", "Brightline Studios Ltd"]);

    // A verification event from North Bank is recorded for North Bank; the Demo bank's simulated record stays as it was.
    const [before] = await sql!`select verification_status from businesses where id = 'brightline'`;
    const other = before.verification_status === "approved" ? "failed" : "approved";
    const r = await withTenant("northbank", () => receiveEvent(app!, { id: `ev-${Date.now()}`, type: "verification.updated", data: { holder_id: "brightline", status: other } }));
    assert.ok((r as { ok: boolean }).ok);
    assert.equal((await sql!`select verification_status from businesses where id = 'brightline'`)[0].verification_status, before.verification_status);
  } finally {
    await stop();
    for (const t of ["api_events_received", "conversations", "audit_log", "rules"]) await sql!`delete from ${sql!(t)} where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    cb.forgetBankCache();
    await seed(app!, new Date());
  }
});

// Step 5 (Dec 1): the second wall in the database, and a scan of the code.
test("the database wall: a query that forgets its client sees only the request's client and can't write for another", { skip }, async () => {
  const { wallOn } = await import("../lib/wall.ts");
  const { acrossClients } = await import("../lib/tenant.ts");
  await seed(sql!, new Date());
  assert.equal(await wallOn(sql!), true, "the wall is on for this database");
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  try {
    await sql!`insert into audit_log (tenant_id, kind, tool, summary) values ('northbank', 'lookup', 't', 'north row')`;
    // A query with no client in it at all.
    const count = async () => Number((await app!`select count(*)::int as n from audit_log where summary = 'north row'`)[0].n);
    assert.equal(await count(), 0, "the demo client sees none of North Bank's rows");
    assert.equal(await withTenant("northbank", count), 1);
    assert.equal(await acrossClients(count), 1, "the lookups that find a client see every client");
    // Inside a transaction too.
    assert.equal(await app!.begin(async (tx) => Number((await tx`select count(*)::int as n from audit_log where summary = 'north row'`)[0].n)), 0);
    // Writing for another client is refused; a row written without a client takes the request's.
    await assert.rejects(app!`insert into audit_log (tenant_id, kind, tool, summary) values ('northbank', 'lookup', 't', 'sneaky')`, /row-level security/);
    await withTenant("northbank", async () => { await app!`insert into audit_log (kind, tool, summary) values ('lookup', 't', 'north row')`; });
    assert.equal(await withTenant("northbank", count), 2);
    const [{ t }] = await sql!`select tenant_id as t from audit_log where summary = 'north row' order by id desc limit 1`;
    assert.equal(t, "northbank");
    // Changing or deleting another client's rows does nothing.
    const upd = await app!`update audit_log set summary = 'changed' where summary = 'north row'`;
    assert.equal(upd.count, 0);
    // Nested fragments still work behind the wall.
    const frag = app!`and summary = ${"north row"}`;
    assert.equal(Number((await withTenant("northbank", async () => await app!`select count(*)::int as n from audit_log where kind = 'lookup' ${frag}`))[0].n), 2);
  } finally {
    await sql!`delete from audit_log where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
  }
});

test("code scan: every query on a client's records names its client, or is one of the listed lookups across clients", async () => {
  const CLIENT_TABLES = ["rules", "rule_changes", "rule_overrides", "conversations", "escalations", "proofs", "recalls", "disputes",
    "card_replacements", "reversals", "waivers", "deferral_requests", "claim_drafts", "case_watches", "outbox", "ai_usage",
    "crm_connectors", "crm_records", "crm_sandbox_calls", "chat_widget", "email_channel", "email_practice_sent",
    "conversation_reviews", "api_keys", "webhook_endpoints", "webhook_deliveries", "api_events_received", "staff_users",
    "staff_sessions", "login_attempts", "audit_log", "bank_connectors", "client_invites", "client_onboarding", "case_emails", "team_inboxes", "password_resets", "company_checks", "company_documents",
    "telco_accounts", "telco_subscribers", "telco_plans", "telco_lines", "telco_purchases", "telco_bills", "telco_outages", "telco_line_checks", "telco_actions",
    "ins_holders", "ins_customers", "ins_policies", "ins_wording", "ins_documents", "ins_premiums", "ins_claims", "ins_actions",
    "com_customers", "com_orders", "com_returns", "com_vouchers", "com_payouts", "com_actions", "com_trips", "com_food_orders",
    "gam_players", "gam_transactions", "gam_bets", "gam_bonuses", "gam_actions", "api_requests", "insight_summaries"];
  // The lookups that find a request's client (or that every client shares), each run inside acrossClients. (Those
  // that read tenant_id to find the client, like the API key and widget key lookups, name it and aren't listed.)
  const ACROSS = [
    ["lib/auth.ts", "from staff_users where password_hash is not null and active"],
    ["lib/auth.ts", "from staff_users where email ="],
    ["lib/backoffice/onboarding.ts", "from staff_users where email ="], // an email is one console account on the whole platform
    ["lib/signup.ts", "from staff_users where email ="], // sign-up: an email is one console account on the whole platform
    ["lib/auth.ts", "update staff_users set name ="],
    ["lib/auth.ts", "from login_attempts where email"],
    ["lib/auth.ts", "insert into login_attempts"],
    ["lib/auth.ts", "delete from staff_sessions where token_hash"],
    ["lib/auth.ts", "update staff_sessions set last_seen"],
    ["lib/passwordReset.ts", "from login_attempts where email"], // a reset lifts the sign-in lock, which is kept by email
  ];
  const files: string[] = [];
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.tsx?$/.test(f)) files.push(p); } };
  walk("lib"); walk("app");
  const skipFiles = new Set(["lib/schema.ts", "lib/seed.ts"]);
  const ref = new RegExp(`\\b(from|join|update|into|delete from)\\s+(${CLIENT_TABLES.join("|")})\\b`, "i");
  const sqlish = /\b(select|insert|update|delete)\b/i;
  // Every string and template literal in a file (a template with what's inside its ${…}), comments skipped.
  const literals = (src: string): { text: string; line: number }[] => {
    const out: { text: string; line: number }[] = [];
    const tmpl = (i: number): number => { // src[i] === "`"; returns the index after the closing backtick
      i++;
      while (i < src.length) {
        if (src[i] === "\\") { i += 2; continue; }
        if (src[i] === "`") return i + 1;
        if (src[i] === "$" && src[i + 1] === "{") { i = expr(i + 2); continue; }
        i++;
      }
      return i;
    };
    const expr = (i: number): number => { // after "${"; returns the index after the matching "}"
      let depth = 1;
      while (i < src.length && depth) {
        const c = src[i];
        if (c === "`") { i = tmpl(i); continue; }
        if (c === '"' || c === "'") { i = str(i); continue; }
        if (c === "{") depth++;
        else if (c === "}") depth--;
        i++;
      }
      return i;
    };
    const str = (i: number): number => { const q = src[i]; i++; while (i < src.length && src[i] !== q && src[i] !== "\n") { if (src[i] === "\\") i++; i++; } return i + 1; };
    let i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
      if (c === "/" && src[i + 1] === "*") { i = src.indexOf("*/", i + 2) + 2; if (i < 2) break; continue; }
      if (c === "`" || c === '"' || c === "'") {
        const end = c === "`" ? tmpl(i) : str(i);
        out.push({ text: src.slice(i, end), line: src.slice(0, i).split("\n").length });
        i = end;
        continue;
      }
      i++;
    }
    return out;
  };
  const problems: string[] = [];
  const used = new Set<string>();
  for (const f of files) {
    if (skipFiles.has(f)) continue;
    const src = readFileSync(f, "utf8");
    for (const lit of literals(src)) {
      if (!ref.test(lit.text) || !sqlish.test(lit.text) || /tenant_id/.test(lit.text)) continue;
      const allowed = ACROSS.find(([file, snippet]) => file === f && lit.text.replace(/\s+/g, " ").includes(snippet));
      if (allowed) { used.add(allowed.join(" ")); continue; }
      problems.push(`${f}:${lit.line}: ${lit.text.replace(/\s+/g, " ").slice(0, 120)}`);
    }
  }
  assert.deepEqual(problems, [], "queries on a client's records that don't name their client");
  assert.deepEqual(ACROSS.filter((a) => !used.has(a.join(" "))), [], "listed lookups that no longer exist (remove them from the list)");
});

// Step 6 (Dec 1): Reset demo resets the demo client only.
test("Reset demo resets only the demo bank: another client's records, rules, team and settings stay as they were", { skip }, async () => {
  const { randomUUID } = await import("node:crypto");
  const { Rules } = await import("../lib/rules.ts");
  await seed(sql!, new Date());
  await sql!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  const conv = randomUUID();
  try {
    await sql!`insert into rules (tenant_id, id, category, name, kind, origin, value, unit, source_url, sort, markets)
      select 'northbank', id, category, name, kind, origin, '123', unit, source_url, sort, markets from rules where tenant_id = 'demo' and id = 'recall_cap_usd'`;
    await sql!`insert into conversations (tenant_id, id, messages, last_activity) values ('northbank', ${conv}, '[{"role":"user","content":"hi"}]', now())`;
    await sql!`insert into audit_log (tenant_id, conversation_id, kind, tool, summary) values ('northbank', ${conv}, 'lookup', 't', 'north activity')`;
    // The same reference at both banks is fine: references are unique within a client.
    await sql!`insert into escalations (tenant_id, reference, conversation_id, urgency, trigger, summary) values
      ('northbank', 'ESC-1042', ${conv}, 'normal', 'records_missing_or_contradictory', '{}')`;
    await sql!`insert into staff_users (tenant_id, id, name, email, role) values ('northbank', 'u-nora', 'Nora North', 'nora@north.example', 'support_agent')`;
    // Some demo activity to be reset.
    const demoConv = randomUUID();
    await sql!`insert into conversations (id, messages, last_activity) values (${demoConv}, '[{"role":"user","content":"hi"}]', now())`;
    await sql!`update rules set value = '2000' where tenant_id = 'demo' and id = 'recall_cap_usd'`;
    const nextBefore = Number((await sql!`select last_value from escalation_seq`)[0].last_value);

    await seed(sql!, new Date()); // Reset demo

    // The demo bank is back to its starting data.
    assert.equal((await sql!`select count(*)::int as n from conversations where id = ${demoConv}`)[0].n, 0);
    assert.equal((await Rules.load(app!)).get("recall_cap_usd")!.value, "10000");
    assert.ok((await sql!`select count(*)::int as n from businesses`)[0].n > 0, "the simulated bank is reloaded");
    // North Bank's records are untouched.
    assert.equal((await sql!`select count(*)::int as n from conversations where id = ${conv}`)[0].n, 1);
    assert.equal((await sql!`select summary from audit_log where conversation_id = ${conv}`)[0].summary, "north activity");
    assert.equal((await sql!`select count(*)::int as n from escalations where tenant_id = 'northbank'`)[0].n, 1);
    assert.equal((await sql!`select value from rules where tenant_id = 'northbank' and id = 'recall_cap_usd'`)[0].value, "123");
    assert.equal((await sql!`select count(*)::int as n from staff_users where id = 'u-nora'`)[0].n, 1);
    // With another client on the platform, numbering keeps counting so no reference is handed out twice.
    assert.ok(Number((await sql!`select last_value from escalation_seq`)[0].last_value) >= nextBefore);
  } finally {
    for (const t of ["escalations", "audit_log", "conversations", "staff_users", "rules"]) await sql!`delete from ${sql!(t)} where tenant_id = 'northbank'`;
    await sql!`delete from tenants where id = 'northbank'`;
    await seed(sql!, new Date());
  }
  // With the demo bank alone again, Reset restarts the numbering as before.
  assert.equal(Number((await sql!`select last_value from escalation_seq`)[0].last_value), 1042);
});
