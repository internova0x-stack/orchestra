// Every call to the Orkestra API is recorded for its client (Dec 5, Tomi: "build all three"): the record, the client's own
// view of it (API page → Recent API calls) and the back office's warnings.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";

const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url; // the recorder writes through db(), as the routes do
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => {
  await raw?.end();
  await (globalThis as unknown as { __orchestraSql?: { end: () => Promise<void> } }).__orchestraSql?.end();
});

test("endpointOf groups calls by address: ids become {id}", async () => {
  const { endpointOf } = await import("../lib/api/requestLog.ts");
  assert.equal(endpointOf("https://x.example/api/v1/conversations/0b13bce4-8d2e-510d-b1e8-548aa6d1c4ed/messages?key=ak_secret"), "/api/v1/conversations/{id}/messages");
});

test("API calls are recorded for the key's client: worked, refused with the reason, never the key or the contents", { skip }, async () => {
  const { logged, apiActivity } = await import("../lib/api/requestLog.ts");
  const { requireKey } = await import("../lib/api/auth.ts");
  const { createApiKey, revokeApiKey } = await import("../lib/api/keys.ts");
  const { tenantRequest, withTenant } = await import("../lib/tenant.ts");
  await seed(raw!, new Date());
  await raw!`delete from api_requests`;
  try {
    const made = await withTenant("demo", () => createApiKey(sql!, "Core app", "Zainab"));
    // A stand-in route, wrapped as the real ones are.
    const route = tenantRequest(logged(async (req: Request) => {
      const key = await requireKey(sql!, req);
      if (key instanceof Response) return key;
      const body = (await req.json().catch(() => ({}))) as { customer?: string };
      if (!body.customer) return Response.json({ error: "bad_request", message: "Say which customer." }, { status: 400 });
      return Response.json({ ok: true }, { status: 201 });
    }));
    const call = (key: string, body: unknown) => route(new Request("https://orc.example/api/v1/conversations/0b13bce4-8d2e-510d-b1e8-548aa6d1c4ed/messages", {
      method: "POST", headers: { authorization: `Bearer ${key}`, "content-type": "application/json" }, body: JSON.stringify(body) }));

    assert.equal((await call(made.key, { customer: "Maya Osei, account 12345678" })).status, 201);
    assert.equal((await call(made.key, {})).status, 400);
    assert.equal((await call(made.key.slice(0, -4) + "AAAA", { customer: "x" })).status, 401, "the secret part copied wrong");
    assert.equal((await call("ak_nobodyxx_" + "x".repeat(30), {})).status, 401, "a key nobody has");
    await withTenant("demo", () => revokeApiKey(sql!, made.id));
    const refused = await call(made.key, { customer: "x" });
    assert.equal(refused.status, 401);
    assert.doesNotMatch(JSON.stringify(await refused.json()), /revoked/, "the caller isn't told why");

    const rows = await raw!`select tenant_id, method, endpoint, status, error, message, key_id, key_name from api_requests order by id`;
    assert.equal(rows.length, 4, "the key nobody has can't be linked to a client");
    assert.ok(rows.every((r) => r.tenant_id === "demo" && r.key_id === made.id && r.key_name === "Core app" && r.endpoint === "/api/v1/conversations/{id}/messages"));
    assert.deepEqual(rows.map((r) => r.status), [201, 400, 401, 401]);
    assert.match(rows[1].message, /Say which customer/);
    assert.match(rows[2].message, /secret part doesn't match/);
    assert.match(rows[3].message, /revoked/);
    const all = JSON.stringify(await raw!`select * from api_requests`);
    assert.doesNotMatch(all, /Maya|12345678/, "no contents");
    // The secret is everything after the id: it can contain "_" itself, so don't split on it.
    assert.ok(!all.includes(made.key.slice(`ak_${made.key.slice(3, 11)}_`.length)), "never the key");

    // The client's own view; another client sees none of it.
    const mine = await withTenant("demo", () => apiActivity(sql!, false));
    assert.deepEqual([mine.last24.calls, mine.last24.refused, mine.rows.length], [4, 3, 4]);
    assert.equal((await withTenant("demo", () => apiActivity(sql!, true))).rows.length, 3);
    assert.equal((await withTenant("demo-telco", () => apiActivity(sql!, false))).rows.length, 0);
  } finally {
    await raw!`delete from api_requests`;
    await raw!`delete from api_keys where name = 'Core app'`;
  }
});

test("back office: API calls that never worked, refused calls, and a client that went quiet", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const is = await import("../lib/backoffice/issues.ts");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  const add = (status: number, ago: string, message: string | null = null) =>
    raw!`insert into api_requests (tenant_id, at, method, endpoint, status, message, key_name) values (${T}, now() - ${ago}::interval, 'POST', '/api/v1/conversations', ${status}, ${message}, 'Core app')`;
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"] })).ok);
    const kinds = async () => (await is.issuesFor(sql!, (await cl.listClients(sql!)).find((c) => c.id === T)!)).filter((i) => i.kind.startsWith("api_"));

    await add(401, "2 hours", "This API key was revoked. Create a new one on the API page.");
    await add(401, "1 hour", "This API key was revoked. Create a new one on the API page.");
    let k = await kinds();
    assert.deepEqual(k.map((i) => [i.kind, i.severity]), [["api_never", "warn"]]);
    assert.match(k[0].text, /none of its 2 calls has worked yet.*revoked/);

    await add(201, "30 minutes");
    k = await kinds();
    assert.deepEqual(k.map((i) => [i.kind, i.severity]), [["api_refused", "info"]], "a few refused calls once some work");
    for (let i = 0; i < 10; i++) await add(400, "10 minutes", "Say which customer.");
    assert.deepEqual((await kinds()).map((i) => [i.kind, i.severity]), [["api_refused", "warn"]]);

    await raw!`update api_requests set at = at - interval '5 days' where tenant_id = ${T}`;
    k = await kinds();
    assert.deepEqual(k.map((i) => i.kind), ["api_quiet"], "nothing refused in the last day; calls stopped 5 days ago");
    assert.match(k[0].text, /no calls for 5 days/);
  } finally {
    await raw!`delete from api_requests where tenant_id = ${T}`;
    for (const t of ["audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});
