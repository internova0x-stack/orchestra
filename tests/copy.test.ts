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
  const { ruleInUseCase } = await import("../lib/packs/index.ts");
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
    assert.equal((await raw!`select count(*)::int as n from rules where tenant_id = 'north-bank'`)[0].n, RULE_SET.filter((r) => ruleInUseCase(r, "payments_banking")).length);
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
      const r = await cp.receiveReport(sql!, init.headers["Copy-Id"], init.headers["Webhook-Signature"], init.body);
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
    assert.ok(row.report.checklist.items.length, "the checklist travels with the report");
    // The back office's answer carries the status it holds: here, a pause reaches the copy and stops its Alexis.
    const { operations } = await import("../lib/agent.ts");
    await rep.applyInstructions(sql!, { status: "paused", pauseReason: "Contract on hold" });
    assert.deepEqual(await operations(sql!), { alexisOn: false, outage: null, paused: true });
    const [note] = await raw!`select summary from audit_log where tenant_id = 'north-bank' and tool = 'orchestra'`;
    assert.match(note.summary, /onboarding → paused \(Contract on hold\)/);
    await rep.applyInstructions(sql!, { status: "onboarding" });
    assert.equal((await operations(sql!)).paused, false);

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

// Step 3 (Dec 1): dedicated clients in the back office, from their copies' reports.
test("dedicated clients in the back office: figures, issues and checklist from the copy's report; stale reports; hosting charge; pause travels back", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const cp = await import("../lib/backoffice/copies.ts");
  const act = await import("../lib/backoffice/activity.ts");
  const is = await import("../lib/backoffice/issues.ts");
  const bb = await import("../lib/backoffice/billing.ts");
  const ob = await import("../lib/backoffice/onboarding.ts");
  const ac = await import("../lib/backoffice/access.ts");
  const { signature } = await import("../lib/api/webhooks.ts");
  await seed(raw!, new Date());
  const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"], hosting: "dedicated" })).ok);
    const north = async () => (await cl.listClients(sql!)).find((c) => c.id === T)!;
    // Before its copy is connected, and before its first report.
    assert.deepEqual((await is.issuesFor(sql!, await north())).map((i) => [i.kind, i.severity]), [["copy", "info"]]);
    const made = await cp.newCopySecret(sql!, owner, T);
    assert.match((await is.issuesFor(sql!, await north()))[0].text, /hasn't reported yet/);
    assert.equal((await ob.checklist(sql!, T)).items[0].detail, "Waiting for its copy's first report");

    // A report arrives (as a copy builds it).
    const month = new Date().toISOString().slice(0, 7);
    const report = {
      version: "abc1234", client: { id: T, name: "North Bank", status: "onboarding", team: 4, bank: "own", lastActivity: new Date().toISOString() },
      activity: { conversations: 12, thisMonth: 9, lastMonth: 3, resolvedByAlexis: 8, handedOff: 2, resolutionRate: 80, casesOpen: 2, casesOverdue: 1, minutesSaved: 90, costSaved: 22.5, costUnit: "£", days: [] },
      issues: [{ client: T, clientName: "North Bank", kind: "overdue", severity: "warn", text: "1 open case is overdue", since: new Date().toISOString() }],
      billing: { month, currency: "£", usage: { conversations: 9, resolvedByAlexis: 8, handedOff: 2, listened: 0 }, invoice: { platformFee: 1000, resolvedCharge: 0, handoffCharge: 0.4, listenCharge: 0, total: 1000.4 }, ai: { calls: 30, cost: 2.5 }, plan: { bankPaysAi: false } },
      checklist: { items: ob.ITEMS.map((i) => ({ ...i, done: true, detail: null })), ready: true, invite: null },
    };
    const body = JSON.stringify(report);
    const got = await cp.receiveReport(sql!, T, signature(made.secret!, body), body);
    assert.deepEqual(got, { ok: true, instructions: { status: "onboarding", pauseReason: null } });

    // Clients, activity, issues, checklist: from the report.
    const c = await north();
    assert.deepEqual([c.team, c.bank, Boolean(c.report_at)], [4, "own", true]);
    const a = await act.activityFor(sql!, c);
    assert.deepEqual([a.conversations, a.thisMonth, a.casesOverdue, a.costUnit, Boolean(a.reportAt)], [12, 9, 1, "£", true]);
    assert.deepEqual((await is.issuesFor(sql!, c)).map((i) => i.text), ["1 open case is overdue"]);
    assert.equal((await ob.checklist(sql!, T)).ready, true);
    // Go live works from the reported checklist.
    assert.deepEqual(await ob.goLive(sql!, owner, T), { ok: true });

    // Usage and billing: the copy's bill plus the hosting charge, set only for a dedicated client.
    assert.match(((await cl.editClient(sql!, owner, "demo", { hostingFee: "100" })) as { error?: string }).error!, /Only a dedicated client/);
    assert.ok((await cl.editClient(sql!, owner, T, { hostingFee: "£500" })).ok);
    const bill = (await bb.billingOverview(sql!, owner)).bills.find((b) => b.id === T)!;
    assert.deepEqual([bill.currency, bill.hostingFee, bill.invoice.total, bill.conversations, bill.noReport], ["£", 500, 1500.4, 9, false]);
    assert.equal(bill.invoice.conversationCharge, 0.4, "a copy not yet updated: its resolved and handed-off charges read as one");
    const other = (await bb.billingOverview(sql!, owner, "2020-01")).bills.find((b) => b.id === T)!;
    assert.deepEqual([other.noReport, other.invoice.total], [true, 500], "a month with no report: the hosting charge only");

    // A copy that has gone quiet is flagged (live: "Act now").
    await raw!`update ops_copies set last_report_at = now() - interval '3 hours' where client_id = ${T}`;
    const stale = await is.issuesFor(sql!, await north());
    assert.deepEqual([stale[0].kind, stale[0].severity], ["copy", "stop"]);
    assert.match(stale[0].text, /hasn't reported for 3 hours/);

    // Pausing it in the back office: the next report's answer tells the copy.
    assert.ok((await cl.pauseClient(sql!, owner, T, "Contract on hold")).ok);
    assert.deepEqual((await cp.receiveReport(sql!, T, signature(made.secret!, body), body)), { ok: true, instructions: { status: "paused", pauseReason: "Contract on hold" } });

    // What stays in the copy: its first-admin invite and its conversations.
    assert.match((await ob.createInvite(sql!, owner, T, { name: "Nadia", email: "nadia@north.example" })).error!, /its own settings/);
    assert.match((await ac.listConversationsFor(sql!, owner, T, "Customer complaint to look into")).error!, /stay in its own copy/);
  } finally {
    for (const t of ["audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Step 4 (Dec 1): the guide to set up a copy.
test("copy setup guide: settings prepared once (no database string or AI key), address checked, then the copy checked and its invite shown", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const cs = await import("../lib/backoffice/copySetup.ts");
  const cp = await import("../lib/backoffice/copies.ts");
  const { signature } = await import("../lib/api/webhooks.ts");
  await seed(raw!, new Date());
  const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK", "EU"], hosting: "dedicated" })).ok);
    // Its data region comes first (Dec 4): the copy is told where its database is.
    assert.match(((await cs.prepareCopy(sql!, owner, T, { adminName: "Nadia North", adminEmail: "nadia@north.example" }, "https://orc.example")) as { error?: string }).error!, /Record where its data is stored/);
    assert.ok((await cl.editClient(sql!, owner, T, { dataRegion: "uk-london" })).ok);
    assert.match(((await cs.prepareCopy(sql!, owner, "demo", { adminName: "X", adminEmail: "x@d.example" }, "https://orc.example")) as { error?: string }).error!, /Only a dedicated client/);
    assert.match(((await cs.prepareCopy(sql!, owner, T, { adminName: "", adminEmail: "nope" }, "https://orc.example")) as { error?: string }).error!, /first admin/);
    const p = await cs.prepareCopy(sql!, owner, T, { adminName: "Nadia North", adminEmail: "Nadia@North.example" }, "https://orc.example");
    assert.ok(p.ok);
    const env = Object.fromEntries(p.settings!.map((s) => [s.name, s.value]));
    assert.deepEqual([env.ORCHESTRA_COPY, env.ORCHESTRA_COPY_ID, env.ORCHESTRA_COPY_MARKETS, env.ORCHESTRA_COPY_REGION, env.ORCHESTRA_COPY_ADMIN_EMAIL, env.ORCHESTRA_BACK_OFFICE_URL], ["1", T, "UK,EU", "uk-london", "nadia@north.example", "https://orc.example"]);
    assert.ok(!("DATABASE_URL" in env) && !("ANTHROPIC_API_KEY" in env), "those two are pasted by hand, never prepared here");
    assert.ok(env.ORCHESTRA_COPY_INVITE.length >= 20 && env.ORCHESTRA_COPY_SECRET.startsWith("ocs_") && env.CREDENTIALS_KEY.length === 64);
    // The copy secret it prepared is the one the back office checks reports with.
    const body = JSON.stringify({ activity: {}, issues: [], billing: {} });
    assert.ok((await cp.receiveReport(sql!, T, signature(env.ORCHESTRA_COPY_SECRET, body), body)).ok);
    await raw!`update ops_copies set last_report_at = null where client_id = ${T}`;

    // The address: https and public only.
    assert.match((await cs.setCopyUrl(sql!, owner, T, "http://support.north.example")).error!, /https/);
    assert.match((await cs.setCopyUrl(sql!, owner, T, "https://192.168.1.9")).error!, /public/);
    assert.ok((await cs.setCopyUrl(sql!, owner, T, "https://support.north.example/")).ok);

    // The check, step by step: not reachable; reachable but not a copy; a copy that hasn't reported; working.
    const answer = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    const down = (async () => { throw new Error("ENOTFOUND"); }) as unknown as typeof fetch;
    assert.match((await cs.checkCopy(sql!, owner, T, down)).problem!, /Couldn't reach/);
    assert.match((await cs.checkCopy(sql!, owner, T, answer(200, { copy: false }))).problem!, /not as a dedicated copy/);
    const noReport = await cs.checkCopy(sql!, owner, T, answer(200, { copy: true }));
    assert.deepEqual([noReport.ready, noReport.invite], [false, null], "no invite link until it works");
    assert.match(noReport.problem!, /hasn't reported yet/);
    await raw!`update ops_copies set last_report_at = now() where client_id = ${T}`;
    const ok = await cs.checkCopy(sql!, owner, T, answer(200, { copy: true }));
    assert.equal(ok.ready, true);
    assert.equal(ok.invite!.link, `https://support.north.example/invite/${env.ORCHESTRA_COPY_INVITE}`);
    assert.equal((await cs.setupState(sql!, T))!.check_result, "working");
    // Once its report says the first admin has signed in, the used link isn't offered again.
    await raw!`update ops_copies set report = ${raw!.json({ checklist: { items: [{ id: "first_admin", done: true }] } } as never)} where client_id = ${T}`;
    const after = await cs.checkCopy(sql!, owner, T, answer(200, { copy: true }));
    assert.deepEqual([after.ready, after.adminSignedIn, after.invite], [true, true, null]);
    assert.ok(!JSON.stringify(await cs.setupState(sql!, T)).includes(env.ORCHESTRA_COPY_INVITE), "the state never shows a secret");
    const actions = (await raw!`select action from ops_access_log where tenant_id = ${T}`).map((r) => r.action);
    for (const a of ["prepared a copy's settings", "saved a copy's address", "checked a copy"]) assert.ok(actions.includes(a), a);
  } finally {
    for (const t of ["audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Step 5 (Dec 1): versions. Copies update by themselves; one still behind an hour after the platform moved is flagged.
test("copy versions: the platform's version and since when; a copy still behind after the grace hour is an issue", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const cp = await import("../lib/backoffice/copies.ts");
  const is = await import("../lib/backoffice/issues.ts");
  await seed(raw!, new Date());
  const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  const had = process.env.VERCEL_GIT_COMMIT_SHA;
  try {
    await raw!`delete from app_meta where key = 'platform_version'`;
    process.env.VERCEL_GIT_COMMIT_SHA = "aaaaaaaaaaaa1111";
    const v1 = await cp.platformVersion(sql!);
    assert.equal(v1.sha, "aaaaaaaaaaaa");
    assert.equal((await cp.platformVersion(sql!)).since.getTime(), v1.since.getTime(), "recorded once per version");
    process.env.VERCEL_GIT_COMMIT_SHA = "bbbbbbbbbbbb2222";
    const v2 = await cp.platformVersion(sql!);
    assert.ok(v2.sha === "bbbbbbbbbbbb" && v2.since >= v1.since, "a new version starts its own clock");

    // The rule on its own.
    const at = (ms: number) => new Date(v2.since.getTime() + ms);
    assert.equal(cp.copyBehind({ version: "bbbbbbbbbbbb", at: at(2 * 3_600_000) }, v2), false, "same version");
    assert.equal(cp.copyBehind({ version: "aaaaaaaaaaaa", at: at(10 * 60_000) }, v2), false, "still within the grace hour");
    assert.equal(cp.copyBehind({ version: "aaaaaaaaaaaa", at: at(2 * 3_600_000) }, v2), true, "behind after the hour");
    assert.equal(cp.copyBehind({ version: "aaaaaaaaaaaa", at: at(2 * 3_600_000) }, { sha: "local", since: v2.since }), false, "not judged on a local copy");

    // As an issue on a dedicated client: the platform moved two hours ago; its copy reported just now, still on the old one.
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"], hosting: "dedicated" })).ok);
    await raw!`update app_meta set value = ${JSON.stringify({ sha: "bbbbbbbbbbbb", since: new Date(Date.now() - 2 * 3_600_000).toISOString() })} where key = 'platform_version'`;
    await raw!`insert into ops_copies (client_id, secret_sealed, secret_last4, created_by, last_report_at, version, report)
      values (${T}, 'x', 'xxxx', 'test', now(), 'aaaaaaaaaaaa', ${raw!.json({ issues: [] } as never)})`;
    const north = (await cl.listClients(sql!)).find((c) => c.id === T)!;
    const issue = (await is.issuesFor(sql!, north)).find((i) => i.kind === "copy_version");
    assert.match(issue!.text, /runs version aaaaaaaaaaaa; the platform runs bbbbbbbbbbbb/);
    await raw!`update ops_copies set version = 'bbbbbbbbbbbb' where client_id = ${T}`;
    assert.ok(!(await is.issuesFor(sql!, north)).some((i) => i.kind === "copy_version"), "up to date: no issue");
  } finally {
    if (had === undefined) delete process.env.VERCEL_GIT_COMMIT_SHA; else process.env.VERCEL_GIT_COMMIT_SHA = had;
    await raw!`delete from app_meta where key = 'platform_version'`;
    for (const t of ["audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Expansion plan, Part A step 4 (Dec 4): where each client's data is stored.
test("data regions: the shared platform's region, a dedicated client's own, what its copy reports, and the console's Account page", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const is = await import("../lib/backoffice/issues.ts");
  const dr = await import("../lib/dataRegion.ts");
  const { signature } = await import("../lib/api/webhooks.ts");
  const cp = await import("../lib/backoffice/copies.ts");
  await seed(raw!, new Date());
  const owner = { id: "o", name: "Tomi Owner", email: "t@o.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  try {
    // The shared platform: not recorded until the Orkestra team records it; an unknown region is refused.
    await raw!`delete from app_meta where key = 'platform_data_region'`;
    assert.deepEqual(await dr.clientRegion(sql!, "demo"), { region: null, name: null, hosting: "shared" });
    assert.ok((await is.allIssues(sql!, owner)).some((i) => i.kind === "data_region"));
    assert.equal((await dr.savePlatformRegion(sql!, "mars-1")).ok, false);
    assert.ok((await dr.savePlatformRegion(sql!, "eu-frankfurt")).ok);
    assert.deepEqual(await dr.clientRegion(sql!, "demo"), { region: "eu-frankfurt", name: "European Union (Frankfurt)", hosting: "shared" });
    assert.ok(!(await is.allIssues(sql!, owner)).some((i) => i.kind === "data_region"));

    // A dedicated client keeps its own region (in its home country here); a shared client can't have one of its own.
    assert.match(((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["KE"], hosting: "dedicated", dataRegion: "atlantis" })) as { error?: string }).error!, /listed data regions/);
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["KE"], hosting: "dedicated", dataRegion: "ke-nairobi" })).ok);
    assert.deepEqual(await dr.clientRegion(sql!, T), { region: "ke-nairobi", name: "Kenya (Nairobi)", hosting: "dedicated" });
    assert.match(((await cl.editClient(sql!, owner, "demo", { dataRegion: "ke-nairobi" })) as { error?: string }).error!, /shared platform's region/);
    const [log] = await raw!`select detail from ops_access_log where tenant_id = ${T} and action = 'added a client' order by id desc limit 1`;
    assert.match(log.detail, /data in ke-nairobi/);

    // Its copy reports its region: the same, no issue; a different one (or none), an issue to check.
    const made = await cp.newCopySecret(sql!, owner, T);
    const send = async (dataRegion: string | null) => {
      const body = JSON.stringify({ version: "x", client: { id: T, name: "North Bank", dataRegion }, activity: {}, issues: [], billing: {} });
      assert.ok((await cp.receiveReport(sql!, T, signature(made.secret!, body), body)).ok);
      const c = (await cl.listClients(sql!)).find((x) => x.id === T)!;
      return { c, issue: (await is.issuesFor(sql!, c)).find((i) => i.kind === "copy_region") };
    };
    let r = await send("ke-nairobi");
    assert.deepEqual([r.c.data_region, r.c.reported_region, r.issue], ["ke-nairobi", "ke-nairobi", undefined]);
    r = await send("eu-ireland");
    assert.match(r.issue!.text, /reports its data is in European Union \(Ireland\), but Kenya \(Nairobi\) is recorded/);
    r = await send(null);
    assert.match(r.issue!.text, /ORCHESTRA_COPY_REGION/);

    // Inside a copy, its own setting says where it is.
    const before = { ...process.env };
    Object.assign(process.env, { ...ENV, ORCHESTRA_COPY_REGION: "uk-london" });
    try {
      assert.deepEqual(await dr.clientRegion(sql!, "north-bank"), { region: "uk-london", name: "United Kingdom (London)", hosting: "dedicated" });
    } finally {
      for (const k of [...Object.keys(ENV), "ORCHESTRA_COPY_REGION"]) if (before[k] === undefined) delete process.env[k]; else process.env[k] = before[k];
    }
  } finally {
    await raw!`delete from app_meta where key = 'platform_data_region'`;
    await raw!`delete from ops_copies where client_id = ${T}`;
    for (const t of ["audit_log", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});
