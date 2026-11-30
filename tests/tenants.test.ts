// Clients on one platform, step 1 (Dec 1): the clients table, a client tag on every record Orchestra keeps, the request context.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { seed } from "../lib/seed.ts";
import { DEMO_TENANT, tenantId, withTenant } from "../lib/tenant.ts";

const url = process.env.TEST_DATABASE_URL;
const sql = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await sql?.end(); });

test("tenant context: the demo client outside a request; the request's client inside, however deep", async () => {
  assert.equal(tenantId(), DEMO_TENANT);
  const seen = await withTenant("northbank", async () => { await new Promise((r) => setTimeout(r, 5)); return tenantId(); });
  assert.equal(seen, "northbank");
  assert.equal(tenantId(), DEMO_TENANT);
  assert.throws(() => withTenant("Bad Id!", () => 1));
});

test("every record Orchestra keeps carries a client; today's records belong to the demo client", { skip }, async () => {
  await seed(sql!, new Date());
  const [demo] = await sql!`select name, status from tenants where id = 'demo'`;
  assert.deepEqual({ ...demo }, { name: "Demo bank", status: "live" });
  const tagged = await sql!<{ table_name: string }[]>`
    select table_name from information_schema.columns where column_name = 'tenant_id' and table_schema = 'public'`;
  for (const t of ["rules", "conversations", "audit_log", "escalations", "staff_users", "api_keys", "chat_widget", "email_channel", "ai_usage"]) {
    assert.ok(tagged.some((x) => x.table_name === t), `${t} has a client`);
  }
  const [{ n }] = await sql!`select count(*)::int as n from rules where tenant_id <> 'demo'`;
  assert.equal(n, 0);
});
