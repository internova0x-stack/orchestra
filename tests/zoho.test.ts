// The Zoho Desk connector (Tomi, Dec 5: the first helpdesk): the connector against Zoho Desk's REST API with a
// stand-in fetch, "Sign in with Zoho" (state, data centres, the code swapped for a refresh token, the webhook added
// for the bank), the demo stand-in, and Disconnect taking the webhook out and revoking the sign-in.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { withTenant } from "../lib/tenant.ts";
import { zoho, zohoToken, ZOHO_DATA_CENTRES } from "../lib/crm/connectors.ts";
import { CrmError, OFFERED_KINDS, CRM_NAME } from "../lib/crm/contract.ts";
import { readZohoState, zohoState, zohoSignInUrl, ZOHO_SCOPES } from "../lib/crm/zohoAuth.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

type Call = { method: string; url: URL; headers: Record<string, string>; body: unknown };

/** A pretend Zoho: answers by path, records every call. */
function fakeZoho(routes: (c: Call) => { status?: number; body: unknown } | null) {
  const calls: Call[] = [];
  const fetcher = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const u = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const c: Call = { method: (init?.method ?? "GET").toUpperCase(), url: u, headers: Object.fromEntries(Object.entries((init?.headers ?? {}) as Record<string, string>)),
      body: init?.body ? JSON.parse(String(init.body)) : undefined };
    calls.push(c);
    if (u.pathname === "/oauth/v2/token" && !routes(c)) return new Response(JSON.stringify({ access_token: "at-1", expires_in: 3600 }), { status: 200 });
    const r = routes(c);
    return r ? new Response(JSON.stringify(r.body), { status: r.status ?? 200 }) : new Response(JSON.stringify({ errorCode: "URL_NOT_FOUND" }), { status: 404 });
  }) as typeof fetch;
  return { calls, fetcher };
}

const cfg = (over: Partial<Parameters<typeof zoho>[0]> = {}) => ({ accountsServer: "https://accounts.zoho.eu", clientId: "cid", clientSecret: "csecret",
  refreshToken: `rt-${Math.random()}`, orgId: "6400001", departmentId: "dept-1", sourceId: "0b7e4f7e-0000-4000-8000-000000000001", ...over });

test("Zoho Desk is the helpdesk offered (Zoho first, then HubSpot, then Zendesk)", () => {
  assert.deepEqual(OFFERED_KINDS, ["zoho", "hubspot", "zendesk"]);
  assert.equal(CRM_NAME.zoho, "Zoho Desk");
  assert.ok(ZOHO_SCOPES.includes("Desk.tickets.ALL") && ZOHO_SCOPES.includes("Desk.webhooks.CREATE"));
});

test("Zoho webhook: Ticket_Add and a customer's incoming thread name the ticket; the team's own replies and Zoho's check don't", () => {
  const c = zoho(cfg());
  assert.equal(c.ticketIdFrom([{ eventType: "Ticket_Add", orgId: "1", payload: { id: "31138000011969204" } }]), "31138000011969204");
  assert.equal(c.ticketIdFrom([{ eventType: "Ticket_Thread_Add", payload: { ticketId: "555", direction: "in" } }]), "555");
  assert.equal(c.ticketIdFrom([{ eventType: "Ticket_Thread_Add", payload: { ticketId: "555", direction: "out" } }]), null, "a reply the team sent");
  assert.equal(c.ticketIdFrom([{ eventType: "Ticket_Update", payload: { id: "9" } }]), null);
  assert.equal(c.ticketIdFrom(null), null, "Zoho's validation call has no ticket");
  assert.equal(c.ticketIdFrom({ ticketId: "77" }), "77", "a hand-made workflow call");
});

test("Zoho connector: one access token from the right data centre, Desk calls name the organisation, and the ticket is read thread by thread", async () => {
  const { calls, fetcher } = fakeZoho((c) => {
    const p = c.url.pathname;
    if (p === "/api/v1/tickets/900") return { body: { id: "900", subject: "Card charge", email: "ada@x.example", channel: "EMAIL", contact: { firstName: "Ada", lastName: "Obi", email: "ada@x.example", phone: "+44 7700 900111" } } };
    if (p === "/api/v1/tickets/900/threads") return { body: { data: [
      { id: "t2", visibility: "public", direction: "out", createdTime: "2026-12-05T10:05:00Z", author: { type: "AGENT", name: "Ife" } },
      { id: "t1", visibility: "public", direction: "in", createdTime: "2026-12-05T10:00:00Z", author: { type: "END_USER", name: "Ada Obi" }, to: "Support <help@bank.example>" },
      { id: "t3", visibility: "private", direction: "out", createdTime: "2026-12-05T10:06:00Z", author: { type: "AGENT" } },
    ] } };
    if (p === "/api/v1/tickets/900/threads/t1") return { body: { plainText: "There's a charge I don't recognise." } };
    if (p === "/api/v1/tickets/900/threads/t2") return { body: { plainText: "We're looking into it." } };
    return null;
  });
  const conn = zoho(cfg(), fetcher);
  const t = await conn.fetchTicket("900");
  assert.equal(t?.source, "zoho");
  assert.deepEqual(t?.customer, { name: "Ada Obi", email: "ada@x.example", phone: "+44 7700 900111" });
  assert.deepEqual(t?.messages.map((m) => [m.from, m.text]), [["customer", "There's a charge I don't recognise."], ["agent", "We're looking into it."]], "oldest first; the private thread left out");
  assert.ok(!calls.some((c) => c.url.pathname.endsWith("/threads/t3")), "a private thread is never read");
  const desk = calls.filter((c) => c.url.pathname.startsWith("/api/v1/"));
  assert.ok(desk.every((c) => c.url.origin === "https://desk.zoho.eu"), "the EU data centre's Desk");
  assert.ok(desk.every((c) => c.headers.Authorization === "Zoho-oauthtoken at-1" && c.headers.orgId === "6400001" && c.headers.sourceId), "token, organisation and source on every call");
  const tokens = calls.filter((c) => c.url.pathname === "/oauth/v2/token");
  assert.equal(tokens.length, 1, "the access token is kept for the hour");
  assert.equal(tokens[0].url.origin, "https://accounts.zoho.eu");
  assert.equal(tokens[0].url.searchParams.get("grant_type"), "refresh_token");
});

test("Zoho connector: write-back, replies, notes and new tickets in Zoho Desk's own shapes", async () => {
  let channel = "EMAIL";
  const { calls, fetcher } = fakeZoho((c) => {
    const p = c.url.pathname;
    if (c.method === "GET" && p === "/api/v1/tickets/900") return { body: { id: "900", channel, email: "ada@x.example" } };
    if (p === "/api/v1/tickets/900/threads") return { body: { data: [{ id: "t1", direction: "in", to: "Support <help@bank.example>", createdTime: "2026-12-05T10:00:00Z" }] } };
    if (c.method === "POST" && p === "/api/v1/tickets") return { body: { id: "901" } };
    if (c.method !== "GET" && p.startsWith("/api/v1/")) return { body: {} };
    return null;
  });
  const conn = zoho(cfg(), fetcher);
  await conn.writeBack("900", { tags: ["ai-agent", "ai_cards"], priority: "urgent", groupId: "team-9", note: "Orkestra (AI) · Cards" });
  const w = calls.filter((c) => c.method !== "GET" && c.url.pathname.startsWith("/api/v1/"));
  assert.deepEqual(w.map((c) => `${c.method} ${c.url.pathname}`), ["PATCH /api/v1/tickets/900", "POST /api/v1/tickets/900/associateTag", "POST /api/v1/tickets/900/comments"]);
  assert.deepEqual(w[0].body, { priority: "High", teamId: "team-9" });
  assert.deepEqual(w[1].body, { tags: ["ai-agent", "ai_cards"] });
  assert.deepEqual(w[2].body, { content: "Orkestra (AI) · Cards", isPublic: false, contentType: "plainText" }, "an internal comment, never public");

  calls.length = 0;
  assert.deepEqual(await conn.reply("900", "Your card is frozen.", "Ife Adeyemi"), { public: true });
  const sent = calls.find((c) => c.url.pathname === "/api/v1/tickets/900/sendReply")!;
  assert.deepEqual(sent.body, { channel: "EMAIL", fromEmailAddress: "help@bank.example", to: "ada@x.example", content: "Your card is frozen.", contentType: "plainText" }, "from the address the customer wrote to");
  channel = "CHAT";
  calls.length = 0;
  assert.deepEqual(await conn.reply("900", "Hello", "Ife Adeyemi"), { public: false }, "another channel: left for the team as a comment");
  assert.ok(calls.some((c) => c.url.pathname === "/api/v1/tickets/900/comments" && /Reply to send \(from Ife Adeyemi/.test((c.body as { content: string }).content)));

  calls.length = 0;
  await conn.addNote("900", "Resolved by Bayo", { solve: true });
  assert.ok(calls.some((c) => c.method === "PATCH" && JSON.stringify(c.body) === JSON.stringify({ status: "Closed" })));

  calls.length = 0;
  const id = await conn.createTicket({ subject: "Late transfer", requester: { name: "David Park", email: "david.park@example.com", phone: null }, note: "Case notes", tags: ["ai-agent"], priority: "normal", groupId: null, status: "solved" });
  assert.equal(id, "901");
  const post = calls.find((c) => c.method === "POST" && c.url.pathname === "/api/v1/tickets")!;
  assert.deepEqual(post.body, { subject: "Late transfer", departmentId: "dept-1", priority: "Medium", status: "Closed", contact: { firstName: "David", lastName: "Park", email: "david.park@example.com" }, email: "david.park@example.com" });
  assert.ok(calls.some((c) => c.url.pathname === "/api/v1/tickets/901/comments"), "the case notes as an internal comment");
});

test("Zoho connector: an unknown data centre is never called; a refused sign-in is an error, not a token", async () => {
  const { calls, fetcher } = fakeZoho(() => null);
  await assert.rejects(zoho(cfg({ accountsServer: "https://accounts.evil.example" }), fetcher).ping(), /data centre/);
  assert.equal(calls.length, 0);
  const refused = fakeZoho((c) => (c.url.pathname === "/oauth/v2/token" ? { body: { error: "invalid_code" } } : null));
  await assert.rejects(zohoToken(cfg(), refused.fetcher), (e: unknown) => e instanceof CrmError && e.status === 401);
  await assert.rejects(zohoToken(cfg({ clientId: "" }), refused.fetcher), /isn't set up/);
  assert.ok(Object.keys(ZOHO_DATA_CENTRES).every((s) => /^https:\/\/accounts\.zoho(cloud)?\.[a-z.]+$/.test(s)));
});

test("Sign in with Zoho: the state is signed, for one person at one client, for ten minutes", async () => {
  await withTenant("demo", async () => {
    const s = zohoState("zainab");
    assert.equal(readZohoState(s, "zainab"), true);
    assert.equal(readZohoState(s, "dayo"), false, "someone else");
    assert.equal(readZohoState(s, "zainab", Date.now() + 11 * 60_000), false, "expired");
    assert.equal(readZohoState(s.replace(/.$/, (c) => (c === "A" ? "B" : "A")), "zainab"), false, "tampered");
    await withTenant("other-client", async () => { assert.equal(readZohoState(s, "zainab"), false, "another client"); });
    process.env.ZOHO_CLIENT_ID = "1000.TEST";
    const u = new URL(zohoSignInUrl("https://console.orkestra.example", "zainab"));
    delete process.env.ZOHO_CLIENT_ID;
    assert.equal(u.origin + u.pathname, "https://accounts.zoho.com/oauth/v2/auth");
    assert.deepEqual([u.searchParams.get("access_type"), u.searchParams.get("redirect_uri"), u.searchParams.get("scope")],
      ["offline", "https://console.orkestra.example/api/admin/connectors/zoho/callback", ZOHO_SCOPES.join(",")]);
  });
});

test("Sign in with Zoho: the code becomes an encrypted refresh token, the webhook is added for the bank, and Disconnect takes both away", { skip }, async () => {
  const { finishZohoSignIn } = await import("../lib/crm/zohoAuth.ts");
  const { disconnect, connectorSettings, connectWithCredentials } = await import("../lib/crm/service.ts");
  await seed(raw!, new Date());
  process.env.ZOHO_CLIENT_ID = "1000.TEST";
  process.env.ZOHO_CLIENT_SECRET = "test-secret";
  try {
    await withTenant("demo", async () => {
      const staff = { id: "zainab", name: "Zainab Bello" };
      let hook = 200;
      const { calls, fetcher } = fakeZoho((c) => {
        const p = c.url.pathname;
        if (p === "/oauth/v2/token" && c.url.searchParams.get("grant_type") === "authorization_code") return { body: { access_token: "at-0", refresh_token: "1000.refresh-secret-abcd", expires_in: 3600 } };
        if (p === "/api/v1/organizations") return { body: { data: [{ id: 6400001, companyName: "Brightline Bank", isDefault: true }] } };
        if (p === "/api/v1/departments") return { body: { data: [{ id: "d-2", isEnabled: true, isDefault: true }] } };
        if (p === "/api/v1/webhooks" && c.method === "POST") return hook === 200 ? { body: { id: "wh-1" } } : { status: hook, body: { errorCode: "FORBIDDEN" } };
        if (p.startsWith("/api/v1/webhooks/") && c.method === "DELETE") return { body: {} };
        if (p === "/oauth/v2/token/revoke") return { body: { status: "success" } };
        return null;
      });
      // Typed details are never the way in for Zoho.
      assert.deepEqual(await connectWithCredentials(sql!, "zoho", { refreshToken: "x" }, "Zainab Bello", fetcher), { ok: false, error: "Use Sign in with Zoho to connect Zoho Desk." });
      // A state from someone else, or a data centre Orkestra doesn't know: refused before Zoho is called.
      assert.deepEqual(await finishZohoSignIn(sql!, { code: "c", state: zohoState("dayo"), accountsServer: "https://accounts.zoho.eu" }, staff, "https://console.example", fetcher), { ok: false, error: "expired" });
      assert.deepEqual(await finishZohoSignIn(sql!, { code: "c", state: zohoState("zainab"), accountsServer: "https://evil.example" }, staff, "https://console.example", fetcher), { ok: false, error: "data_centre" });
      assert.deepEqual(await finishZohoSignIn(sql!, { error: "access_denied", state: zohoState("zainab") }, staff, "https://console.example", fetcher), { ok: false, error: "cancelled" });
      assert.equal(calls.length, 0);

      const out = await finishZohoSignIn(sql!, { code: "1000.code", state: zohoState("zainab"), accountsServer: "https://accounts.zoho.eu" }, staff, "https://console.example", fetcher);
      assert.deepEqual(out, { ok: true, account: "Brightline Bank (Europe data centre)", webhook: true });
      const swap = calls.find((c) => c.url.searchParams.get("grant_type") === "authorization_code")!;
      assert.equal(swap.url.origin, "https://accounts.zoho.eu", "the code goes back to the admin's own data centre");
      assert.equal(swap.url.searchParams.get("redirect_uri"), "https://console.example/api/admin/connectors/zoho/callback");
      const wh = calls.find((c) => c.url.pathname === "/api/v1/webhooks")!;
      const [row] = await sql!`select mode, credentials, account, secret_last4, webhook_token from crm_connectors where tenant_id = 'demo' and kind = 'zoho'`;
      assert.equal(row.mode, "live");
      assert.equal(row.secret_last4, "abcd");
      assert.ok(!String(row.credentials).includes("refresh-secret"), "stored encrypted");
      const body = wh.body as { url: string; subscriptions: Record<string, unknown>; ignoreSourceId: string };
      assert.equal(body.url, `https://console.example/api/v1/connectors/zoho/webhook/${row.webhook_token}`);
      assert.deepEqual(body.subscriptions, { Ticket_Add: null, Ticket_Thread_Add: { direction: "in" } });
      assert.match(body.ignoreSourceId, /^[0-9a-f-]{36}$/);
      assert.equal(wh.headers.orgId, "6400001");
      const s = (await connectorSettings(sql!)).find((c) => c.kind === "zoho")!;
      assert.equal(s.account, "Brightline Bank (Europe data centre)");

      // Disconnect: Orkestra's webhook comes out of Zoho Desk, the sign-in is revoked, the details are forgotten.
      calls.length = 0;
      await disconnect(sql!, "zoho", "Zainab Bello", fetcher);
      assert.ok(calls.some((c) => c.method === "DELETE" && c.url.pathname === "/api/v1/webhooks/wh-1"));
      const revoke = calls.find((c) => c.url.pathname === "/oauth/v2/token/revoke")!;
      assert.equal(revoke.url.searchParams.get("token"), "1000.refresh-secret-abcd");
      const [gone] = await sql!`select mode, credentials from crm_connectors where tenant_id = 'demo' and kind = 'zoho'`;
      assert.deepEqual([gone.mode, gone.credentials], ["off", null]);

      // A help desk on a plan without webhooks: still connected; the API page shows where to add it by hand.
      hook = 403;
      const out2 = await finishZohoSignIn(sql!, { code: "1000.code2", state: zohoState("zainab"), accountsServer: "https://accounts.zoho.eu" }, staff, "https://console.example", fetcher);
      assert.deepEqual(out2, { ok: true, account: "Brightline Bank (Europe data centre)", webhook: false });
      const [a] = await sql!`select summary from audit_log where tenant_id = 'demo' and tool = 'crm_connector' order by id desc limit 1`;
      assert.match(a.summary, /couldn't add the webhook automatically/);
      await disconnect(sql!, "zoho", "Zainab Bello", fetcher);
    });
  } finally {
    delete process.env.ZOHO_CLIENT_ID;
    delete process.env.ZOHO_CLIENT_SECRET;
  }
});

test("Zoho Desk demo: the sample ticket is read, sorted and written back as Zoho Desk would take it", { skip }, async () => {
  const { handleCrmWebhook, saveConnector } = await import("../lib/crm/service.ts");
  const { SAMPLE_WEBHOOK } = await import("../lib/crm/sandbox.ts");
  const { ruleClassify } = await import("../lib/listen.ts");
  await seed(raw!, new Date());
  await withTenant("demo", async () => {
    await sql!`delete from crm_sandbox_calls where tenant_id = 'demo' and kind = 'zoho'`;
    await saveConnector(sql!, "zoho", { mode: "sandbox", groups: { "Payments team": "team-pay" } }, "Bayo");
    const out = await handleCrmWebhook(sql!, "zoho", SAMPLE_WEBHOOK.zoho, { classify: async (t) => ({ analysis: ruleClassify(t) }), draft: false, consoleBase: "https://orchestra.example" });
    assert.ok(out.ok && out.analysed && out.written_back, JSON.stringify(out));
    const writes = await sql!<{ method: string; path: string; body: Record<string, unknown> }[]>`select method, path, body from crm_sandbox_calls where tenant_id = 'demo' and kind = 'zoho' order by id`;
    assert.deepEqual(writes.map((w) => `${w.method} ${w.path}`), ["PATCH /api/v1/tickets/3001", "POST /api/v1/tickets/3001/associateTag", "POST /api/v1/tickets/3001/comments"]);
    assert.equal(writes[0].body.teamId, "team-pay", "the Payments team's Zoho team");
    assert.ok((writes[1].body.tags as string[]).includes("ai-agent"));
    assert.match(String(writes[2].body.content), /Orkestra \(AI\)[\s\S]*not identity-verified/);
    assert.equal(writes[2].body.isPublic, false);
    const [c] = await sql!`select listen from conversations where tenant_id = 'demo' and id = ${out.ok ? out.conversation_id : ""}`;
    assert.equal(c.listen.source, "zoho");
    await saveConnector(sql!, "zoho", { mode: "off" }, "Bayo");
  });
});
