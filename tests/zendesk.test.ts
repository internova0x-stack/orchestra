// The Zendesk connector (Tomi, Dec 5: the third helpdesk): Zendesk's ticket events, "Sign in with Zendesk" (Orkestra's
// global OAuth client, the account's own address, admins only), the webhook Orkestra adds and its signature, tokens
// renewed and saved one at a time (Zendesk replaces the refresh token every time), and Disconnect.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { withTenant } from "../lib/tenant.ts";
import { zendesk } from "../lib/crm/connectors.ts";
import { signState } from "../lib/crm/oauthState.ts";
import { verifyZendeskSignature, zendeskSignInUrl, zendeskSubdomain, ZENDESK_EVENTS, ZENDESK_SCOPES } from "../lib/crm/zendeskAuth.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

type Call = { method: string; url: URL; headers: Record<string, string>; body: Record<string, unknown> | undefined };

/** A pretend Zendesk: answers by path, records every call. */
function fakeZendesk(routes: (c: Call) => { status?: number; body: unknown } | null) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const c: Call = { method: (init?.method ?? "GET").toUpperCase(), url: u, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    const r = routes(c);
    return r ? new Response(r.status === 204 ? null : JSON.stringify(r.body), { status: r.status ?? 200 }) : new Response(JSON.stringify({ error: "RecordNotFound" }), { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

const event = (type: string, extra: Record<string, unknown> = {}) => ({ account_id: 1, detail: { id: "5158", requester_id: "77" }, event: {}, subject: "zen:ticket:5158", type: `zen:event-type:${type}`, ...extra });

test("Zendesk's events: a new ticket and a customer's public reply name the ticket; the team's replies, notes and other events don't", () => {
  const c = zendesk({ subdomain: "x", email: "", token: "" });
  assert.equal(c.ticketIdFrom(event("ticket.created")), "5158");
  assert.equal(c.ticketIdFrom(event("ticket.comment_added", { event: { comment: { is_public: true, author: { id: "77", is_staff: false } } } })), "5158");
  assert.equal(c.ticketIdFrom(event("ticket.comment_added", { event: { comment: { is_public: true, author: { id: "9", is_staff: true } } } })), null, "the team's reply (or Orkestra's)");
  assert.equal(c.ticketIdFrom(event("ticket.comment_added", { event: { comment: { is_public: false, author: { id: "77", is_staff: false } } } })), null, "an internal note");
  assert.equal(c.ticketIdFrom(event("ticket.priority_changed")), null);
  assert.equal(c.ticketIdFrom({ ticket_id: "77" }), "77", "a trigger's body still works");
  assert.deepEqual(ZENDESK_EVENTS, ["zen:event-type:ticket.created", "zen:event-type:ticket.comment_added"]);
});

test("Sign in with Zendesk: the address is tidied, the sign-in goes to that account's own Zendesk, and the state carries it", async () => {
  assert.equal(zendeskSubdomain("https://YourBank.zendesk.com/agent/tickets"), "yourbank");
  assert.equal(zendeskSubdomain("yourbank.zendesk.com"), "yourbank");
  assert.equal(zendeskSubdomain("evil.example/x"), null, "another site is never a Zendesk address");
  assert.equal(zendeskSubdomain("a b"), null);
  await withTenant("demo", async () => {
    process.env.ZENDESK_CLIENT_ID = "zdg-orkestra";
    const u = new URL(zendeskSignInUrl("https://console.orkestra.example", "zainab", "yourbank"));
    delete process.env.ZENDESK_CLIENT_ID;
    assert.equal(u.origin + u.pathname, "https://yourbank.zendesk.com/oauth/authorizations/new");
    assert.deepEqual([u.searchParams.get("client_id"), u.searchParams.get("redirect_uri"), u.searchParams.get("scope")],
      ["zdg-orkestra", "https://console.orkestra.example/api/admin/connectors/zendesk/callback", ZENDESK_SCOPES.join(" ")]);
    const { readStateExtra } = await import("../lib/crm/oauthState.ts");
    assert.equal(readStateExtra("zendesk", u.searchParams.get("state")!, "zainab"), "yourbank");
    assert.equal(readStateExtra("zendesk", u.searchParams.get("state")!, "dayo"), null, "someone else");
  });
});

test("Zendesk's signature: the webhook's secret over timestamp + body; changed, unsigned or old calls fail", () => {
  const secret = "dGhpc19zZWNyZXRfaXNfZm9yX3Rlc3Rpbmdfb25seQ==";
  const body = JSON.stringify(event("ticket.created"));
  const now = Date.parse("2026-12-05T10:00:30Z");
  const ts = "2026-12-05T10:00:00Z";
  const sig = createHmac("sha256", secret).update(ts + body).digest("base64");
  assert.equal(verifyZendeskSignature({ body, signature: sig, timestamp: ts }, secret, now), true);
  assert.equal(verifyZendeskSignature({ body: body.replace("5158", "5159"), signature: sig, timestamp: ts }, secret, now), false, "a changed body");
  assert.equal(verifyZendeskSignature({ body, signature: sig, timestamp: ts }, "other", now), false, "another secret");
  assert.equal(verifyZendeskSignature({ body, signature: null, timestamp: ts }, secret, now), false, "unsigned");
  assert.equal(verifyZendeskSignature({ body, signature: sig, timestamp: ts }, secret, now + 2 * 3600_000), false, "two hours later");
});

test("Sign in with Zendesk: admins only; the code becomes tokens kept encrypted; the webhook added with its secret; renewals saved one at a time; Disconnect removes both", { skip }, async () => {
  const { finishZendeskSignIn, zendeskBearer } = await import("../lib/crm/zendeskAuth.ts");
  const { disconnect, connector, connectorSettings } = await import("../lib/crm/service.ts");
  const { openCreds } = await import("../lib/crm/credentials.ts");
  await seed(raw!, new Date());
  await raw!`insert into tenants (id, name) values ('northbank', 'North Bank (test)') on conflict (id) do nothing`;
  await raw!`delete from crm_connectors where kind = 'zendesk'`;
  process.env.ZENDESK_CLIENT_ID = "zdg-orkestra";
  process.env.ZENDESK_CLIENT_SECRET = "zd-secret";
  let role = "agent";
  let renewals = 0;
  const { calls, fetcher } = fakeZendesk((c) => {
    const p = c.url.pathname;
    if (p === "/oauth/tokens" && c.body?.grant_type === "authorization_code") return { body: { access_token: "at-0", refresh_token: "rt-0-abcd", expires_in: 1800, token_type: "bearer" } };
    if (p === "/oauth/tokens" && c.body?.grant_type === "refresh_token") {
      // Like Zendesk: only the latest refresh token works, and each renewal replaces it.
      if (c.body.refresh_token !== `rt-${renewals}-abcd`) return { status: 400, body: { error: "invalid_grant" } };
      renewals++;
      return { body: { access_token: `at-${renewals}`, refresh_token: `rt-${renewals}-abcd`, expires_in: 1800 } };
    }
    if (p === "/api/v2/users/me.json") return { body: { user: { id: 42, role, name: "Zainab Bello" } } };
    if (p === "/api/v2/webhooks" && c.method === "POST") return { status: 201, body: { webhook: { id: "01WEBHOOK" } } };
    if (p === "/api/v2/webhooks/01WEBHOOK/signing_secret") return { body: { signing_secret: { algorithm: "SHA256", secret: "whsec-1" } } };
    if (p === "/api/v2/webhooks/01WEBHOOK" && c.method === "DELETE") return { status: 204, body: null };
    if (p === "/api/v2/oauth/tokens/current.json" && c.method === "DELETE") return { status: 204, body: null };
    return null;
  });
  const staff = { id: "zainab", name: "Zainab Bello" };
  try {
    await withTenant("demo", async () => {
      assert.deepEqual(await finishZendeskSignIn(sql!, { code: "c", state: signState("zendesk", "dayo", Date.now(), "yourbank") }, staff, "https://console.example", fetcher), { ok: false, error: "expired" });
      assert.deepEqual(await finishZendeskSignIn(sql!, { error: "access_denied", state: signState("zendesk", "zainab", Date.now(), "yourbank") }, staff, "https://console.example", fetcher), { ok: false, error: "cancelled" });
      assert.equal(calls.length, 0);
      // An agent, not an admin: not connected.
      assert.deepEqual(await finishZendeskSignIn(sql!, { code: "c0", state: signState("zendesk", "zainab", Date.now(), "yourbank") }, staff, "https://console.example", fetcher), { ok: false, error: "not_admin" });
      assert.equal((await connectorSettings(sql!)).find((c) => c.kind === "zendesk")!.mode, "off");
      role = "admin";
      calls.length = 0;
      const out = await finishZendeskSignIn(sql!, { code: "c1", state: signState("zendesk", "zainab", Date.now(), "yourbank") }, staff, "https://console.example", fetcher);
      assert.deepEqual(out, { ok: true, account: "yourbank.zendesk.com", webhook: true });
      const swap = calls.find((c) => c.body?.grant_type === "authorization_code")!;
      assert.equal(swap.url.href, "https://yourbank.zendesk.com/oauth/tokens", "the account's own Zendesk");
      assert.deepEqual([swap.body!.client_id, swap.body!.redirect_uri, swap.body!.refresh_token_expires_in], ["zdg-orkestra", "https://console.example/api/admin/connectors/zendesk/callback", 7776000]);
      const [row] = await sql!`select mode, credentials, secret_last4, external_account, webhook_token from crm_connectors where tenant_id = 'demo' and kind = 'zendesk'`;
      assert.deepEqual([row.mode, row.secret_last4, row.external_account], ["live", "abcd", "yourbank"]);
      assert.ok(!String(row.credentials).includes("rt-0"), "stored encrypted");
      const hook = calls.find((c) => c.url.pathname === "/api/v2/webhooks" && c.method === "POST")!;
      const w = hook.body!.webhook as Record<string, unknown>;
      assert.deepEqual([w.endpoint, w.http_method, w.request_format, w.subscriptions], [`https://console.example/api/v1/connectors/zendesk/webhook/${row.webhook_token}`, "POST", "json", ZENDESK_EVENTS]);
      assert.equal(hook.headers.Authorization, "Bearer at-0");
      const kept = openCreds(row.credentials as string)!;
      assert.deepEqual([kept.webhookId, kept.signingSecret], ["01WEBHOOK", "whsec-1"], "the secret that checks each call");

      // The access token ends: two calls at once renew it once, and the new refresh token is saved.
      await sql!`update crm_connectors set credentials = ${(await import("../lib/crm/credentials.ts")).sealCreds({ ...kept, accessUntil: "0" })} where tenant_id = 'demo' and kind = 'zendesk'`;
      const bearer = zendeskBearer(sql!, fetcher);
      const [a, b] = await Promise.all([bearer(), bearer()]);
      assert.deepEqual([a, b, renewals], ["at-1", "at-1", 1], "one renewal; the second call finds the new token");
      const [r2] = await sql!`select credentials from crm_connectors where tenant_id = 'demo' and kind = 'zendesk'`;
      assert.equal(openCreds(r2.credentials as string)!.refreshToken, "rt-1-abcd", "the new refresh token is kept");
      // The live connector uses it.
      calls.length = 0;
      // The connector as the live one builds it (lib/crm/service.ts liveConnector), against the stand-in.
      assert.ok(await connector(sql!, "zendesk"), "live");
      await zendesk({ subdomain: "yourbank", bearer: zendeskBearer(sql!, fetcher) }, fetcher).ping();
      assert.equal(calls.find((c) => c.url.pathname === "/api/v2/users/me.json")?.headers.Authorization, "Bearer at-1");
    });
    // Another client signing in with the same Zendesk account is refused.
    await withTenant("northbank", async () => {
      const again = await finishZendeskSignIn(sql!, { code: "c2", state: signState("zendesk", "kemi", Date.now(), "yourbank") }, { id: "kemi", name: "Kemi" }, "https://console.example", fetcher);
      assert.deepEqual(again, { ok: false, error: "elsewhere" });
    });
    await withTenant("demo", async () => {
      calls.length = 0;
      await disconnect(sql!, "zendesk", "Zainab Bello", fetcher);
      assert.ok(calls.some((c) => c.method === "DELETE" && c.url.pathname === "/api/v2/webhooks/01WEBHOOK"));
      assert.ok(calls.some((c) => c.method === "DELETE" && c.url.pathname === "/api/v2/oauth/tokens/current.json"));
      const [gone] = await sql!`select mode, credentials, external_account from crm_connectors where tenant_id = 'demo' and kind = 'zendesk'`;
      assert.deepEqual([gone.mode, gone.credentials, gone.external_account], ["off", null, null]);
    });
  } finally {
    delete process.env.ZENDESK_CLIENT_ID;
    delete process.env.ZENDESK_CLIENT_SECRET;
    await raw!`delete from crm_connectors where tenant_id = 'northbank'`;
  }
});

test("Zendesk demo: the sample ticket is read, sorted and written back as Zendesk would take it", { skip }, async () => {
  const { handleCrmWebhook, saveConnector } = await import("../lib/crm/service.ts");
  const { SAMPLE_WEBHOOK } = await import("../lib/crm/sandbox.ts");
  const { ruleClassify } = await import("../lib/listen.ts");
  await seed(raw!, new Date());
  await withTenant("demo", async () => {
    await sql!`delete from crm_sandbox_calls where tenant_id = 'demo' and kind = 'zendesk'`;
    await saveConnector(sql!, "zendesk", { mode: "sandbox", groups: { "Payments team": "360001" } }, "Bayo");
    const out = await handleCrmWebhook(sql!, "zendesk", SAMPLE_WEBHOOK.zendesk, { classify: async (t) => ({ analysis: ruleClassify(t) }), draft: false, consoleBase: "https://orchestra.example" });
    assert.ok(out.ok && out.analysed && out.written_back, JSON.stringify(out));
    const writes = await sql!<{ method: string; path: string; body: Record<string, unknown> }[]>`select method, path, body from crm_sandbox_calls where tenant_id = 'demo' and kind = 'zendesk' order by id`;
    const put = writes.find((w) => w.method === "PUT")!;
    assert.equal(put.path, "/api/v2/tickets/1001.json");
    const t = put.body.ticket as { additional_tags: string[]; group_id: number; comment: { public: boolean; body: string } };
    assert.ok(t.additional_tags.includes("ai-agent"));
    assert.equal(t.group_id, 360001);
    assert.equal(t.comment.public, false);
    assert.match(t.comment.body, /Orkestra \(AI\)[\s\S]*not identity-verified/);
    await saveConnector(sql!, "zendesk", { mode: "off" }, "Bayo");
  });
});
