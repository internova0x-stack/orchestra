// The HubSpot connector (Tomi, Dec 5: the second helpdesk): the connector against HubSpot's CRM API with a stand-in
// fetch, "Sign in with HubSpot" (the app's OAuth on HubSpot's developer platform, one account per client), the app's
// signed webhook for new tickets, the demo stand-in, and Disconnect deleting the sign-in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { withTenant } from "../lib/tenant.ts";
import { hubspot } from "../lib/crm/connectors.ts";
import { CRM_NAME, OFFERED_KINDS } from "../lib/crm/contract.ts";
import { HUBSPOT_SCOPES, hubspotSignInUrl, verifyHubSpotSignature } from "../lib/crm/hubspotAuth.ts";
import { signState } from "../lib/crm/oauthState.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

type Call = { method: string; url: URL; headers: Record<string, string>; body: unknown; form: URLSearchParams | null };

/** A pretend HubSpot: answers by path, records every call. */
function fakeHubSpot(routes: (c: Call) => { status?: number; body: unknown } | null) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const headers = Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>));
    const isForm = headers["Content-Type"] === "application/x-www-form-urlencoded";
    const c: Call = { method: (init?.method ?? "GET").toUpperCase(), url: u, headers,
      body: init?.body && !isForm ? JSON.parse(String(init.body)) : undefined, form: isForm ? new URLSearchParams(String(init?.body)) : null };
    calls.push(c);
    const r = routes(c);
    if (!r && u.pathname === "/oauth/v3/token") return new Response(JSON.stringify({ access_token: "at-1", expires_in: 1800 }), { status: 200 });
    return r ? new Response(JSON.stringify(r.body), { status: r.status ?? 200 }) : new Response(JSON.stringify({ status: "error", category: "OBJECT_NOT_FOUND" }), { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

const app = () => ({ clientId: "hs-client", clientSecret: "hs-secret", refreshToken: `rt-${Math.random()}` });

test("HubSpot is offered after Zoho Desk (Zoho, then HubSpot, then Zendesk); the app asks for exactly what the code uses", () => {
  assert.deepEqual(OFFERED_KINDS, ["zoho", "hubspot", "zendesk"]);
  assert.equal(CRM_NAME.hubspot.startsWith("HubSpot"), true);
  const meta = JSON.parse(readFileSync(new URL("../integrations/hubspot-app/src/app/app-hsmeta.json", import.meta.url), "utf8"));
  assert.deepEqual([...meta.config.auth.requiredScopes].sort(), [...HUBSPOT_SCOPES].sort(), "the app's requiredScopes and HUBSPOT_SCOPES agree");
  assert.ok(meta.config.auth.redirectUrls.includes("https://console.orkestra.africa/api/admin/connectors/hubspot/callback"));
  const hooks = JSON.parse(readFileSync(new URL("../integrations/hubspot-app/src/app/webhooks/webhooks-hsmeta.json", import.meta.url), "utf8"));
  assert.equal(hooks.config.settings.targetUrl, "https://console.orkestra.africa/api/v1/hubspot/events");
});

test("HubSpot webhook: a new ticket names it; other objects and other events don't; a workflow's call still works", () => {
  const c = hubspot({ accessToken: "t" });
  assert.equal(c.ticketIdFrom([{ objectId: 8001, subscriptionType: "object.creation", objectTypeId: "0-5", portalId: 1 }]), "8001");
  assert.equal(c.ticketIdFrom([{ objectId: 5, subscriptionType: "object.creation", objectTypeId: "0-1", portalId: 1 }]), null, "a new contact");
  assert.equal(c.ticketIdFrom([{ objectId: 5, subscriptionType: "object.propertyChange", objectTypeId: "0-5" }]), null, "a change, not a new ticket");
  assert.equal(c.ticketIdFrom({ objectId: 77 }), "77", "a workflow's Send a webhook");
});

test("HubSpot connector: a 30-minute token from the refresh token (form body, kept), and the ticket read with its contact and emails", async () => {
  const { calls, fetcher } = fakeHubSpot((c) => {
    const p = c.url.pathname;
    if (p === "/crm/v3/objects/tickets/8001") return { body: { id: "8001", createdAt: "2026-12-05T09:00:00Z", properties: { subject: "Transfer not received", content: "<p>I sent money on Monday<br>and it hasn't arrived.</p>" },
      associations: { contacts: { results: [{ id: "c-1" }] }, emails: { results: [{ id: "e-1" }, { id: "e-2" }] } } } };
    if (p === "/crm/v3/objects/contacts/c-1") return { body: { properties: { firstname: "Ada", lastname: "Obi", email: "ada@x.example", phone: null } } };
    if (p === "/crm/v3/objects/emails/batch/read") return { body: { results: [
      { id: "e-2", properties: { hs_email_text: "We're checking with the payments team.", hs_email_direction: "EMAIL", hs_timestamp: "2026-12-05T09:10:00Z" } },
      { id: "e-1", properties: { hs_email_text: null, hs_email_html: "<div>Any news? It's for rent.</div>", hs_email_direction: "INCOMING_EMAIL", hs_timestamp: "2026-12-05T09:05:00Z" } },
    ] } };
    return null;
  });
  const conn = hubspot(app(), fetcher);
  const t = await conn.fetchTicket("8001");
  assert.equal(t?.source, "hubspot");
  assert.deepEqual(t?.customer, { name: "Ada Obi", email: "ada@x.example", phone: null });
  assert.deepEqual(t?.messages.map((m) => [m.from, m.text]), [
    ["customer", "I sent money on Monday\nand it hasn't arrived."],
    ["customer", "Any news? It's for rent."],
    ["agent", "We're checking with the payments team."],
  ], "the description, then the emails oldest first; the customer's incoming ones as the customer");
  const tokens = calls.filter((c) => c.url.pathname === "/oauth/v3/token");
  assert.equal(tokens.length, 1, "one access token for all four calls");
  assert.equal(tokens[0].url.origin, "https://api.hubspot.com");
  assert.equal(tokens[0].url.search, "", "nothing secret in the address");
  assert.deepEqual([tokens[0].form?.get("grant_type"), tokens[0].form?.get("client_id")], ["refresh_token", "hs-client"]);
  const api = calls.filter((c) => c.url.pathname.startsWith("/crm/"));
  assert.ok(api.every((c) => c.url.origin === "https://api.hubapi.com" && c.headers.Authorization === "Bearer at-1"));
  const batch = api.find((c) => c.url.pathname.endsWith("/batch/read"))!;
  assert.deepEqual((batch.body as { inputs: unknown[] }).inputs, [{ id: "e-1" }, { id: "e-2" }]);
});

test("HubSpot connector: write-back sets priority and owner and adds a note on the ticket; a reply waits for the team as a note", async () => {
  const { calls, fetcher } = fakeHubSpot((c) => (c.url.pathname.startsWith("/crm/") && c.method !== "GET" ? { body: { id: "n-1" } } : null));
  const conn = hubspot(app(), fetcher);
  await conn.writeBack("8001", { tags: ["ai-agent", "ai_payments"], priority: "urgent", groupId: "owner-7", note: "Orkestra (AI) · Payments" });
  const w = calls.filter((c) => c.url.pathname.startsWith("/crm/"));
  assert.deepEqual(w.map((c) => `${c.method} ${c.url.pathname}`), ["PATCH /crm/v3/objects/tickets/8001", "POST /crm/v3/objects/notes"]);
  assert.deepEqual(w[0].body, { properties: { hs_ticket_priority: "URGENT", hubspot_owner_id: "owner-7" } });
  const n = w[1].body as { properties: { hs_note_body: string }; associations: { to: { id: string }; types: { associationTypeId: number }[] }[] };
  assert.match(n.properties.hs_note_body, /Orkestra \(AI\) · Payments<br>Tags: ai-agent, ai_payments/);
  assert.deepEqual([n.associations[0].to.id, n.associations[0].types[0].associationTypeId], ["8001", 228]);
  calls.length = 0;
  assert.deepEqual(await conn.reply("8001", "Your transfer arrived.", "Ife Adeyemi"), { public: false });
  assert.match((calls.find((c) => c.url.pathname === "/crm/v3/objects/notes")!.body as { properties: { hs_note_body: string } }).properties.hs_note_body, /Reply to send \(from Ife Adeyemi/);
});

test("HubSpot's signature (v3): the right secret, address, body and time pass; anything changed or older than five minutes doesn't", () => {
  const secret = "hs-secret";
  const body = JSON.stringify([{ objectId: 8001, subscriptionType: "object.creation", objectTypeId: "0-5", portalId: 990001 }]);
  const now = 1_780_000_000_000;
  const ts = String(now - 30_000);
  const sign = (uri: string, b = body, t = ts) => createHmac("sha256", secret).update(`POST${uri}${b}${t}`).digest("base64");
  const at = "https://console.orkestra.africa/api/v1/hubspot/events";
  const ok = { method: "POST", uris: [at], body, signature: sign(at), timestamp: ts };
  assert.equal(verifyHubSpotSignature(ok, secret, now), true);
  assert.equal(verifyHubSpotSignature(ok, "another-secret", now), false, "another app's secret");
  assert.equal(verifyHubSpotSignature({ ...ok, body: body.replace("990001", "990002") }, secret, now), false, "a changed body");
  assert.equal(verifyHubSpotSignature(ok, secret, now + 5 * 60_000), false, "older than five minutes");
  assert.equal(verifyHubSpotSignature({ ...ok, signature: null }, secret, now), false, "unsigned");
  assert.equal(verifyHubSpotSignature({ ...ok, uris: ["http://localhost:3000/api/v1/hubspot/events", at] }, secret, now), true, "the public address, when the server saw another");
  // HubSpot signs the address with these query characters decoded.
  const q = `${at}?x=a:b/c`;
  assert.equal(verifyHubSpotSignature({ ...ok, uris: [`${at}?x=a%3Ab%2Fc`], signature: sign(q) }, secret, now), true);
  assert.equal(verifyHubSpotSignature(ok, "", now), false, "no secret set: nothing passes");
});

test("Sign in with HubSpot: the address asks for the scopes, comes back to the console, and carries a signed state", async () => {
  await withTenant("demo", async () => {
    process.env.HUBSPOT_CLIENT_ID = "hs-client";
    const u = new URL(hubspotSignInUrl("https://console.orkestra.example", "zainab"));
    delete process.env.HUBSPOT_CLIENT_ID;
    assert.equal(u.origin + u.pathname, "https://app.hubspot.com/oauth/authorize");
    assert.deepEqual([u.searchParams.get("client_id"), u.searchParams.get("redirect_uri"), u.searchParams.get("scope")],
      ["hs-client", "https://console.orkestra.example/api/admin/connectors/hubspot/callback", HUBSPOT_SCOPES.join(" ")]);
    assert.ok(u.searchParams.get("state")?.includes("."));
  });
});

test("Sign in with HubSpot: the code becomes an encrypted refresh token, one HubSpot account belongs to one client, the webhook finds it, and Disconnect deletes the sign-in", { skip }, async () => {
  const { finishHubSpotSignIn, clientForPortal } = await import("../lib/crm/hubspotAuth.ts");
  const { disconnect, connectorSettings, connectWithCredentials } = await import("../lib/crm/service.ts");
  await seed(raw!, new Date());
  await raw!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await raw!`delete from crm_connectors where kind = 'hubspot'`;
  process.env.HUBSPOT_CLIENT_ID = "hs-client";
  process.env.HUBSPOT_CLIENT_SECRET = "hs-secret";
  let ticketsStatus = 200;
  const { calls, fetcher } = fakeHubSpot((c) => {
    const p = c.url.pathname;
    if (p === "/oauth/v3/token" && c.form?.get("grant_type") === "authorization_code") return { body: { access_token: "at-0", refresh_token: "na1-refresh-secret-wxyz", hub_id: 990001, expires_in: 1800 } };
    if (p === "/oauth/v3/token/introspect") return { body: { active: true, hub_id: 990001, hub_domain: "brightline.example.com" } };
    if (p === "/crm/v3/objects/tickets") return ticketsStatus === 200 ? { body: { results: [] } } : { status: ticketsStatus, body: { category: "MISSING_SCOPES" } };
    if (p.startsWith("/oauth/v1/refresh-tokens/") && c.method === "DELETE") return { status: 204, body: {} };
    return null;
  });
  const staff = { id: "zainab", name: "Zainab Bello" };
  try {
    await withTenant("demo", async () => {
      // Typed details are never the way in for HubSpot.
      assert.deepEqual(await connectWithCredentials(sql!, "hubspot", { accessToken: "x" }, "Zainab Bello", fetcher), { ok: false, error: "Use Sign in with HubSpot to connect HubSpot." });
      // A state from someone else, or another product's state: refused before HubSpot is called.
      assert.deepEqual(await finishHubSpotSignIn(sql!, { code: "c", state: signState("hubspot", "dayo") }, staff, "https://console.example", fetcher), { ok: false, error: "expired" });
      assert.deepEqual(await finishHubSpotSignIn(sql!, { code: "c", state: signState("zoho", "zainab") }, staff, "https://console.example", fetcher), { ok: false, error: "expired" });
      assert.deepEqual(await finishHubSpotSignIn(sql!, { error: "access_denied", state: signState("hubspot", "zainab") }, staff, "https://console.example", fetcher), { ok: false, error: "cancelled" });
      assert.equal(calls.length, 0);
      // An account whose admin can't read tickets: not connected.
      ticketsStatus = 403;
      assert.deepEqual(await finishHubSpotSignIn(sql!, { code: "c0", state: signState("hubspot", "zainab") }, staff, "https://console.example", fetcher), { ok: false, error: "no_tickets" });
      ticketsStatus = 200;
      calls.length = 0;

      const out = await finishHubSpotSignIn(sql!, { code: "c1", state: signState("hubspot", "zainab") }, staff, "https://console.example", fetcher);
      assert.deepEqual(out, { ok: true, account: "brightline.example.com (HubSpot account 990001)" });
      const swap = calls.find((c) => c.form?.get("grant_type") === "authorization_code")!;
      assert.deepEqual([swap.url.href, swap.form?.get("redirect_uri"), swap.form?.get("client_secret")],
        ["https://api.hubspot.com/oauth/v3/token", "https://console.example/api/admin/connectors/hubspot/callback", "hs-secret"]);
      const [row] = await sql!`select mode, credentials, secret_last4, external_account from crm_connectors where tenant_id = 'demo' and kind = 'hubspot'`;
      assert.deepEqual([row.mode, row.secret_last4, row.external_account], ["live", "wxyz", "990001"]);
      assert.ok(!String(row.credentials).includes("refresh-secret"), "stored encrypted");
      assert.equal((await connectorSettings(sql!)).find((c) => c.kind === "hubspot")!.account, "brightline.example.com (HubSpot account 990001)");
    });
    // The app's webhook names the account; the account finds the client.
    assert.equal(await clientForPortal(sql!, "990001"), "demo");
    assert.equal(await clientForPortal(sql!, "990002"), null, "an account nobody connected");
    // Another client signing in with the same HubSpot account is refused.
    await withTenant("northbank", async () => {
      const again = await finishHubSpotSignIn(sql!, { code: "c2", state: signState("hubspot", "kemi") }, { id: "kemi", name: "Kemi" }, "https://console.example", fetcher);
      assert.deepEqual(again, { ok: false, error: "elsewhere" });
    });
    assert.equal(await clientForPortal(sql!, "990001"), "demo");

    await withTenant("demo", async () => {
      calls.length = 0;
      await disconnect(sql!, "hubspot", "Zainab Bello", fetcher);
      const del = calls.find((c) => c.method === "DELETE")!;
      assert.equal(del.url.href, "https://api.hubapi.com/oauth/v1/refresh-tokens/na1-refresh-secret-wxyz");
      const [gone] = await sql!`select mode, credentials, external_account from crm_connectors where tenant_id = 'demo' and kind = 'hubspot'`;
      assert.deepEqual([gone.mode, gone.credentials, gone.external_account], ["off", null, null]);
    });
    assert.equal(await clientForPortal(sql!, "990001"), null, "disconnected: the webhook's events are dropped");
  } finally {
    delete process.env.HUBSPOT_CLIENT_ID;
    delete process.env.HUBSPOT_CLIENT_SECRET;
    await raw!`delete from crm_connectors where tenant_id = 'northbank'`;
  }
});

test("HubSpot demo: the sample ticket is read, sorted and written back as HubSpot would take it", { skip }, async () => {
  const { handleCrmWebhook, saveConnector } = await import("../lib/crm/service.ts");
  const { SAMPLE_WEBHOOK } = await import("../lib/crm/sandbox.ts");
  const { ruleClassify } = await import("../lib/listen.ts");
  await seed(raw!, new Date());
  await withTenant("demo", async () => {
    await sql!`delete from crm_sandbox_calls where tenant_id = 'demo' and kind = 'hubspot'`;
    await saveConnector(sql!, "hubspot", { mode: "sandbox", groups: { "Payments team": "owner-pay" } }, "Bayo");
    const out = await handleCrmWebhook(sql!, "hubspot", SAMPLE_WEBHOOK.hubspot, { classify: async (t) => ({ analysis: ruleClassify(t) }), draft: false, consoleBase: "https://orchestra.example" });
    assert.ok(out.ok && out.analysed && out.written_back, JSON.stringify(out));
    const writes = await sql!<{ method: string; path: string; body: Record<string, unknown> }[]>`select method, path, body from crm_sandbox_calls where tenant_id = 'demo' and kind = 'hubspot' order by id`;
    assert.ok(writes.some((w) => w.method === "PATCH" && w.path === "/crm/v3/objects/tickets/8001"));
    assert.match(JSON.stringify(writes), /Orkestra \(AI\)[\s\S]*not identity-verified/);
    const [c] = await sql!`select listen from conversations where tenant_id = 'demo' and id = ${out.ok ? out.conversation_id : ""}`;
    assert.equal(c.listen.source, "hubspot");
    await saveConnector(sql!, "hubspot", { mode: "off" }, "Bayo");
  });
});
