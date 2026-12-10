// Sample data for a signed-up company (Dec 5, Tomi: "in their own console"; lib/sampleData.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

const CLIENT = "lakeside-mobile";
const INS_TABLES = ["ins_actions", "ins_claims", "ins_premiums", "ins_documents", "ins_wording", "ins_policies", "ins_customers", "ins_holders"];
const TELCO_TABLES = ["telco_actions", "telco_line_checks", "telco_outages", "telco_bills", "telco_purchases", "telco_lines", "telco_plans", "telco_subscribers", "telco_accounts"];

async function cleanUp(id: string) {
  await raw!`delete from staff_sessions where tenant_id = ${id}`;
  await raw!`delete from staff_users where tenant_id = ${id}`;
  for (const tb of [...TELCO_TABLES, ...INS_TABLES, "conversations", "bank_connectors", "api_keys", "audit_log", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(tb)} where tenant_id = ${id}`;
  await raw!`delete from tenants where id = ${id}`;
}

test("sample data: a signed-up telco gets its own sample subscribers, played only by its own team; real channels stay closed; Remove sample data clears it and keeps the audit log", { skip }, async () => {
  const su = await import("../lib/signup.ts");
  const auth = await import("../lib/auth.ts");
  const sd = await import("../lib/sampleData.ts");
  const sample = await import("../lib/sample.ts");
  const ob = await import("../lib/backoffice/onboarding.ts");
  const { checkApiKey, createApiKey } = await import("../lib/api/keys.ts");
  const { telco } = await import("../lib/telco/index.ts");
  const { withTenant, tenantId, tenantRequest, DEMO_TENANT } = await import("../lib/tenant.ts");
  const inRequest = <T,>(fn: () => Promise<T>) => tenantRequest(fn)();
  await seed(raw!, new Date());
  await cleanUp(CLIENT);
  await raw!`delete from signups`;
  delete process.env.RESEND_API_KEY;
  try {
    // Signed up (practice mode, so the Orkestra team creates the account): it starts with sample data for its use case.
    assert.ok((await su.requestSignup(sql!, { company: "Lakeside Mobile", address: "Lakeside Towers, Kisumu", website: "lakeside.example", market: "KE", useCase: "telco", name: "Achieng Otieno", email: "achieng@lakeside.example", password: "lakeside-pass-1" }, "v1")).ok);
    const w = (await su.waitingSignups(sql!)).find((x) => x.email === "achieng@lakeside.example")!;
    const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
    const made = await su.createSignupAccount(sql!, owner, w.id);
    assert.ok(made.ok);
    assert.equal((made as { client: string }).client, CLIENT);
    const [t] = await raw!`select sample, sample_data from tenants where id = ${CLIENT}`;
    assert.deepEqual({ ...t }, { sample: false, sample_data: true });
    const [{ n: subs }] = await raw!`select count(*)::int as n from telco_subscribers where tenant_id = ${CLIENT}`;
    assert.ok(subs > 0, "its own copy of the sample subscribers");
    const first = (await raw!`select id from telco_subscribers where tenant_id = ${CLIENT} order by id limit 1`)[0].id as string;
    await withTenant(CLIENT, async () => {
      assert.equal(await sample.simulatedRecords(sql!), true);
      assert.equal(await sd.hasSampleData(sql!), true);
      assert.ok((await telco(sql!).getSubscriber(first)), "its tools read the sample records");
    });

    // The customer app plays them only for someone signed in to that company's console.
    const signedIn = await auth.signIn(sql!, "achieng@lakeside.example", "lakeside-pass-1", null);
    assert.ok(signedIn.ok);
    const token = (signedIn as { token: string }).token;
    const asHer = new Request("https://orc.example/api/chat", { headers: { cookie: `${auth.SESSION_COOKIE}=${token}` } });
    const stranger = new Request("https://orc.example/api/chat");
    await inRequest(async () => {
      assert.equal(await sample.useSampleClient(sql!, CLIENT), false, "not by naming it");
      assert.equal(await sample.useSampleClient(sql!, CLIENT, stranger), false, "not without signing in");
      assert.equal(tenantId(), DEMO_TENANT);
    });
    await inRequest(async () => {
      assert.equal(await sample.useSampleClient(sql!, CLIENT, asHer), true);
      assert.equal(tenantId(), CLIENT);
    });
    // Someone from the Demo bank can't play it either.
    const demo = await auth.signIn(sql!, "zainab@yourbank.example", "zainab-pass-123", null);
    if (demo.ok) {
      const asDemo = new Request("https://orc.example/api/chat", { headers: { cookie: `${auth.SESSION_COOKIE}=${(demo as { token: string }).token}` } });
      await inRequest(async () => assert.equal(await sample.useSampleClient(sql!, CLIENT, asDemo), false));
    }

    // While it's on: real channels stay closed even once approved, and it can't go live.
    const key = await withTenant(CLIENT, () => createApiKey(sql!, "Test key", "Achieng"));
    await raw!`update tenants set checks = 'approved' where id = ${CLIENT}`;
    assert.equal(await checkApiKey(sql!, `Bearer ${key.key}`), null);
    assert.match((await ob.goLive(sql!, owner, CLIENT)).error!, /sample data/);

    // A sample conversation, then Remove sample data: records and conversations go, the audit log stays.
    await raw!`insert into conversations (id, tenant_id, messages) values (gen_random_uuid(), ${CLIENT}, '[]'::jsonb)`;
    await raw!`insert into audit_log (tenant_id, kind, tool, summary) values (${CLIENT}, 'lookup', 'get_subscriber', 'sample lookup')`;
    const out = await withTenant(CLIENT, () => sd.removeSampleData(sql!, "Achieng Otieno"));
    assert.deepEqual(out, { ok: true, removed: true });
    const [{ n: left }] = await raw!`select count(*)::int as n from telco_subscribers where tenant_id = ${CLIENT}`;
    assert.equal(left, 0);
    const [{ n: convs }] = await raw!`select count(*)::int as n from conversations where tenant_id = ${CLIENT}`;
    assert.equal(convs, 0);
    const logs = await raw!`select tool, staff from audit_log where tenant_id = ${CLIENT} order by id`;
    assert.ok(logs.some((l) => l.tool === "get_subscriber"), "the audit log is kept");
    assert.ok(logs.some((l) => l.tool === "sample_data" && l.staff === "Achieng Otieno"), "the removal is logged");
    await withTenant(CLIENT, async () => {
      assert.equal(await sample.simulatedRecords(sql!), false);
      await assert.rejects(telco(sql!).getSubscriber(first), /No Telco Connector/, "its own connector now, none yet");
      assert.deepEqual(await sd.removeSampleData(sql!, "Achieng Otieno"), { ok: true, removed: false }, "only once");
    });
    await inRequest(async () => assert.equal(await sample.useSampleClient(sql!, CLIENT, asHer), false, "nothing left to play"));
    assert.ok(await checkApiKey(sql!, `Bearer ${key.key}`), "its real channels open");
    // The Demo telco's records are untouched.
    const [{ n: demoSubs }] = await raw!`select count(*)::int as n from telco_subscribers where tenant_id = 'demo-telco'`;
    assert.ok(demoSubs > 0);
  } finally {
    await raw!`delete from signups`;
    await cleanUp(CLIENT);
    await raw!`delete from ops_access_log where tenant_id = ${CLIENT}`;
    await raw!`delete from login_attempts where email like '%lakeside.example'`;
  }
});

test("sample data: connecting its own system removes it by itself", { skip }, async () => {
  const sd = await import("../lib/sampleData.ts");
  const { connectBank } = await import("../lib/bank/clientBank.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const id = "harbour-insure";
  await cleanUp(id);
  try {
    await raw!`insert into tenants (id, name, status, use_case, kind, markets, country) values (${id}, 'Harbour Insure', 'onboarding', 'insurance', 'other', '{ZA}', 'ZA')`;
    await sd.loadSampleData(sql!, id, "insurance");
    const [{ n: before }] = await raw!`select count(*)::int as n from ins_customers where tenant_id = ${id}`;
    assert.ok(before > 0);
    // Its Insurance Connector answers the check (any answer but a failure counts as reachable).
    const fetcher = (async () => new Response(JSON.stringify({ error: "not_found" }), { status: 404, headers: { "content-type": "application/json" } })) as unknown as typeof fetch;
    const r = await withTenant(id, () => connectBank(sql!, "Lindiwe Dube", { url: "https://insurer.example/support-connector/v1", key: "ik_live_0123456789abcdef" }, fetcher));
    assert.ok(r.ok, JSON.stringify(r));
    const [t] = await raw!`select sample_data from tenants where id = ${id}`;
    assert.equal(t.sample_data, false);
    const [{ n: after }] = await raw!`select count(*)::int as n from ins_customers where tenant_id = ${id}`;
    assert.equal(after, 0);
    const [log] = await raw!`select summary from audit_log where tenant_id = ${id} and tool = 'sample_data'`;
    assert.match(log.summary, /own connector was connected/);
  } finally {
    await cleanUp(id);
  }
});
