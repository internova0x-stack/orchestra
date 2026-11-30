// Dedicated copies (docs/DEDICATED-COPIES.md), step 1 (Dec 1): copy mode. The test builds a fresh database as a copy's
// first start does, then puts the shared platform's test database back as it was.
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

const ENV = {
  ORCHESTRA_COPY: "1", ORCHESTRA_COPY_ID: "north-bank", ORCHESTRA_COPY_NAME: "North Bank", ORCHESTRA_COPY_MARKETS: "UK,EU",
  ORCHESTRA_COPY_INVITE: "north-first-admin-invite-0123456789", ORCHESTRA_COPY_ADMIN_NAME: "Nadia North", ORCHESTRA_COPY_ADMIN_EMAIL: "nadia@north.example",
};
const fresh = () => { (globalThis as { __orchestraReady?: unknown }).__orchestraReady = undefined; };

test("copy mode: one institution with the standard rules and its invite; no Demo bank, simulated bank, Reset demo or back office", { skip }, async () => {
  const { ensureSeeded } = await import("../lib/seed.ts");
  const { tenantId, tenantRequest, acrossClients } = await import("../lib/tenant.ts");
  const { RULE_SET } = await import("../lib/ruleSet.ts");
  const auth = await import("../lib/auth.ts");
  const bo = await import("../lib/backoffice/auth.ts");
  const ob = await import("../lib/backoffice/onboarding.ts");
  const { bank } = await import("../lib/bank/index.ts");
  const { createConversation } = await import("../lib/session.ts");
  const { copyMode } = await import("../lib/copy.ts");
  const { randomUUID } = await import("node:crypto");
  await acrossClients(async () => await raw!.unsafe(`drop schema public cascade; create schema public;`));
  Object.assign(process.env, ENV);
  try {
    fresh();
    await ensureSeeded(sql!);
    // The institution, dedicated, with the standard rule set; nothing of the Demo bank's.
    const [t] = await raw!`select id, name, hosting, status, markets from tenants where id = 'north-bank'`;
    assert.deepEqual({ ...t }, { id: "north-bank", name: "North Bank", hosting: "dedicated", status: "onboarding", markets: ["UK", "EU"] });
    assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = 'north-bank'`)[0].n, RULE_SET.length);
    assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = 'demo'`)[0].n, 0, "no Demo bank rules");
    assert.equal((await raw!`select count(*)::int as n from businesses`)[0].n, 0, "no simulated bank");
    assert.equal((await raw!`select count(*)::int as n from staff_users`)[0].n, 0, "no sample team");

    // Every request belongs to the copy's institution; a conversation is its own.
    assert.equal(tenantId(), "north-bank");
    assert.equal(await tenantRequest(async () => tenantId())(), "north-bank");
    const conv = await createConversation(sql!, randomUUID(), null);
    assert.equal((await raw!`select tenant_id from conversations where id = ${conv.id}`)[0].tenant_id, "north-bank");

    // Not in a copy: Reset demo, the back office, the console's open first-time setup, the simulated bank.
    await assert.rejects(seed(sql!), /isn't part of a dedicated copy/);
    const ops = await bo.requireOps(sql!, new Request("https://north.example/api/back-office/clients"), "clients_view");
    assert.ok(ops instanceof Response && ops.status === 404);
    assert.equal(await auth.needsSetup(sql!), false);
    assert.equal((await auth.setupFirstAdmin(sql!, { name: "X", email: "x@north.example", password: "anything-1234" })).ok, false);
    await assert.rejects(bank(sql!).getUser("ada"), /No Bank Connector/);

    // The first operations admin arrives by the invite link from the copy's settings.
    const i = await tenantRequest(() => ob.inviteFor(sql!, ENV.ORCHESTRA_COPY_INVITE))();
    assert.deepEqual([i?.name, i?.email, i?.client], ["Nadia North", "nadia@north.example", "North Bank"]);
    const ok = await tenantRequest(() => ob.acceptInvite(sql!, ENV.ORCHESTRA_COPY_INVITE, "north-admin-pass-1", null))();
    assert.ok(ok.ok && ok.token);
    const me = await auth.currentStaff(sql!, new Request("https://north.example/", { headers: { cookie: `${auth.SESSION_COOKIE}=${ok.token}` } }));
    assert.deepEqual([me?.role, me?.tenant], ["operations_admin", "north-bank"]);
    assert.equal(auth.canFor(me!, "demo_reset"), false);
    // Starting again with the same settings changes nothing; a used invite isn't made again.
    fresh();
    await ensureSeeded(sql!);
    assert.equal((await raw!`select count(*)::int as n from client_invites`)[0].n, 1);
    assert.equal(await ob.inviteFor(sql!, ENV.ORCHESTRA_COPY_INVITE), null);
    // A bad short name is refused rather than guessed.
    process.env.ORCHESTRA_COPY_ID = "demo";
    assert.throws(() => copyMode(), /not demo/);
  } finally {
    for (const k of Object.keys(ENV)) delete process.env[k];
    await acrossClients(async () => await raw!.unsafe(`drop schema public cascade; create schema public;`));
    fresh();
    await seed(raw!, new Date());
  }
});

// Step 2 (Dec 1): a copy reports its figures to the back office, signed.
test("copy reports: built in the copy, signed with its secret, stored by the back office; anything else refused and noted", { skip }, async () => {
  const { ensureSeeded } = await import("../lib/seed.ts");
  const { acrossClients } = await import("../lib/tenant.ts");
  const { signature } = await import("../lib/api/webhooks.ts");
  const { sealCreds } = await import("../lib/crm/credentials.ts");
  const cp = await import("../lib/backoffice/copies.ts");
  const rep = await import("../lib/copyReport.ts");
  const { randomUUID } = await import("node:crypto");
  await acrossClients(async () => await raw!.unsafe(`drop schema public cascade; create schema public;`));
  Object.assign(process.env, ENV);
  const SECRET = "ocs_north-copy-secret-0123456789abcdef";
  try {
    fresh();
    await ensureSeeded(sql!);
    // Stand in for the back office's side in the same database: the copy is known, with its secret.
    await raw!`insert into ops_copies (client_id, secret_sealed, secret_last4, created_by) values ('north-bank', ${sealCreds({ secret: SECRET })}, 'cdef', 'test')`;
    await raw!`insert into conversations (tenant_id, id, messages, last_activity, created_at) values ('north-bank', ${randomUUID()},
      ${raw!.json([{ role: "user", content: "My card was charged twice" }, { role: "assistant", content: [{ type: "text", text: "Let me look." }] }] as never)}, now(), now())`;

    // Not set up to report yet: nothing is sent.
    assert.match((await rep.sendReport(sql!)).error!, /not set up to report/);
    process.env.ORCHESTRA_BACK_OFFICE_URL = "https://orchestra.example";
    process.env.ORCHESTRA_COPY_SECRET = SECRET;
    // The copy builds, signs and sends; the back office's side checks and stores it.
    const sent: { url: string; headers: Record<string, string>; body: string }[] = [];
    const fetcher = (async (url: string, init: { headers: Record<string, string>; body: string }) => {
      sent.push({ url, headers: init.headers, body: init.body });
      const r = await cp.receiveReport(sql!, init.headers["Orchestra-Copy"], init.headers["Orchestra-Signature"], init.body);
      return new Response(JSON.stringify(r), { status: r.ok ? 200 : r.status });
    }) as unknown as typeof fetch;
    assert.deepEqual(await rep.sendReport(sql!, fetcher), { ok: true });
    assert.equal(sent[0].url, "https://orchestra.example/api/v1/copies/report");
    assert.ok(!sent[0].body.includes("charged twice"), "figures only, never a conversation");
    const [row] = await raw!`select last_report_at, report, version from ops_copies where client_id = 'north-bank'`;
    assert.ok(row.last_report_at);
    assert.equal(row.report.activity.conversations, 1);
    assert.equal(row.report.billing.currency, "$");
    assert.equal((await rep.lastReport(sql!))?.ok, true);

    // Refused: a wrong signature, an old one, an unknown copy, a client that isn't dedicated.
    const body = sent[0].body;
    assert.equal((await cp.receiveReport(sql!, "north-bank", signature("ocs_wrong", body), body)).error, "bad_signature");
    assert.equal((await cp.receiveReport(sql!, "north-bank", signature(SECRET, body, Math.floor(Date.now() / 1000) - 600), body)).error, "bad_signature");
    assert.equal((await cp.receiveReport(sql!, "south-bank", signature(SECRET, body), body)).error, "unknown_copy");
    const [noted] = await raw!`select last_refused from ops_copies where client_id = 'north-bank'`;
    assert.equal(noted.last_refused, "bad_signature");
    // A new secret from the back office: the old one stops working at once; the new one is stored sealed.
    const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
    const made = await cp.newCopySecret(sql!, owner, "north-bank");
    assert.ok(made.ok && made.secret!.startsWith("ocs_"));
    assert.equal((await cp.receiveReport(sql!, "north-bank", signature(SECRET, body), body)).error, "bad_signature");
    assert.ok((await cp.receiveReport(sql!, "north-bank", signature(made.secret!, body), body)).ok);
    assert.ok(!JSON.stringify(await raw!`select secret_sealed from ops_copies`).includes(made.secret!));
    await raw!`update tenants set hosting = 'shared' where id = 'north-bank'`;
    assert.equal((await cp.receiveReport(sql!, "north-bank", signature(SECRET, body), body)).error, "not_dedicated");
    assert.match((await cp.newCopySecret(sql!, owner, "north-bank")).error!, /Only a dedicated client/);
  } finally {
    for (const k of [...Object.keys(ENV), "ORCHESTRA_BACK_OFFICE_URL", "ORCHESTRA_COPY_SECRET"]) delete process.env[k];
    await acrossClients(async () => await raw!.unsafe(`drop schema public cascade; create schema public;`));
    fresh();
    await seed(raw!, new Date());
  }
});
