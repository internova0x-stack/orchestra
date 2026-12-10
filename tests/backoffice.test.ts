// The back office (docs/BACK-OFFICE.md), step 1 (Dec 1): the Orkestra team's own sign-in, roles and access log.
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

const req = (cookie = "", method = "GET") => new Request("https://orc.example/api/back-office/x", { method, headers: { cookie, origin: "https://orc.example" } });

test("back office: the first Owner only via a Demo bank operations admin; its own accounts, roles, sessions and access log", { skip }, async () => {
  const bo = await import("../lib/backoffice/auth.ts");
  const tf = await import("../lib/backoffice/twoFactor.ts");
  const { totpCode, stepAt } = await import("../lib/twoFactor.ts");
  // Two-factor is required for every back-office account (Dec 5): set it up with the code an authenticator app would show.
  const setUpTf = async (who: Parameters<typeof tf.startOpsTwoFactor>[1]) => {
    const st = await tf.startOpsTwoFactor(sql!, who);
    assert.ok(st.ok);
    const done = await tf.confirmOpsTwoFactor(sql!, who, totpCode((st as { key: string }).key.replace(/ /g, ""), stepAt()));
    assert.ok(done.ok);
    return (st as { key: string }).key.replace(/ /g, "");
  };
  const auth = await import("../lib/auth.ts");
  await seed(raw!, new Date());
  await raw!`delete from ops_users`;
  await raw!`delete from ops_access_log`;
  await raw!`delete from ops_login_attempts`;
  try {
    assert.equal(await bo.opsNeedsSetup(sql!), true);
    const owner = { name: "Tomi Owner", email: "tomi@orchestra.example", password: "back-office-1" };
    // A first visitor can't claim it.
    assert.match((await bo.setupFirstOwner(sql!, req(), owner)).error!, /operations admin of the Demo bank/);
    // Nor a support agent of the Demo bank.
    await raw!`update staff_users set password_hash = ${await auth.hashPassword("console-pass-1")}, must_change = false where id in ('zainab', 'ife')`;
    const ife = await auth.signIn(sql!, "ife@yourbank.example", "console-pass-1", null);
    assert.ok(ife.ok);
    assert.match((await bo.setupFirstOwner(sql!, req(`${auth.SESSION_COOKIE}=${(ife as { token: string }).token}`), owner)).error!, /operations admin/);
    // Nor a sample account (Dec 4: the sample team's one password may be given out in demos), even an operations admin.
    const zainab = await auth.signIn(sql!, "zainab@yourbank.example", "console-pass-1", null);
    const zainabCookie = `${auth.SESSION_COOKIE}=${(zainab as { token: string }).token}`;
    assert.match((await bo.setupFirstOwner(sql!, req(zainabCookie), owner)).error!, /operations admin/);
    // A real operations admin of the Demo bank signed in to the console can, once.
    await raw!`insert into staff_users (id, name, email, role, password_hash, must_change, tenant_id)
      values ('tomi-console', 'Tomi Console', ${owner.email}, 'operations_admin', ${await auth.hashPassword("console-pass-1")}, false, 'demo')
`;
    const tomi = await auth.signIn(sql!, owner.email, "console-pass-1", null);
    assert.ok(tomi.ok);
    const consoleCookie = `${auth.SESSION_COOKIE}=${(tomi as { token: string }).token}`;
    assert.deepEqual(await bo.setupFirstOwner(sql!, req(consoleCookie), owner), { ok: true });
    assert.equal(await bo.opsNeedsSetup(sql!), false);
    assert.match((await bo.setupFirstOwner(sql!, req(consoleCookie), { ...owner, email: "second@orchestra.example" })).error!, /already set up/);

    // Separate accounts: a console session doesn't open the back office, and a back-office session isn't a console one.
    assert.equal(await bo.currentOps(sql!, req(consoleCookie)), null);
    assert.equal(((await bo.opsSignIn(sql!, "zainab@yourbank.example", "console-pass-1", null)) as { ok: boolean }).ok, false);
    const s = await bo.opsSignIn(sql!, owner.email, owner.password, "test");
    assert.ok(s.ok);
    let opsCookie = `${bo.OPS_COOKIE}=${(s as { token: string }).token}`;
    assert.equal(await auth.currentStaff(sql!, req(`${auth.SESSION_COOKIE}=${(s as { token: string }).token}`)), null);
    const before = await bo.requireOps(sql!, req(opsCookie), "team_manage");
    assert.ok(before instanceof Response && before.status === 403, "nothing until two-factor is set up");
    assert.equal(((await before.json()) as { error: string }).error, "set_up_two_factor");
    await setUpTf((await bo.currentOps(sql!, req(opsCookie)))!);
    const me = await bo.requireOps(sql!, req(opsCookie), "team_manage");
    assert.ok(!(me instanceof Response) && me.role === "owner");

    // An Owner who forgot their password (Dec 3): only a Demo bank operations admin signed in to the console resets it.
    for (let i = 0; i < 5; i++) await bo.opsSignIn(sql!, owner.email, "wrong-password-1", null);
    assert.match(((await bo.opsSignIn(sql!, owner.email, owner.password, null)) as { error: string }).error, /Too many attempts/);
    assert.deepEqual(await bo.ownersForRecovery(sql!, req()), []);
    assert.deepEqual(await bo.ownersForRecovery(sql!, req(`${auth.SESSION_COOKIE}=${(ife as { token: string }).token}`)), []);
    assert.deepEqual(await bo.ownersForRecovery(sql!, req(zainabCookie)), [], "never a sample account");
    assert.match((await bo.resetOwnerFromConsole(sql!, req(zainabCookie), { owner: (await bo.ownersForRecovery(sql!, req(consoleCookie)))[0].id, password: "new-owner-pass-2" })).error!, /operations admin/);
    const owners = await bo.ownersForRecovery(sql!, req(consoleCookie));
    assert.deepEqual(owners.map((o) => o.email), [owner.email]);
    assert.match((await bo.resetOwnerFromConsole(sql!, req(), { owner: owners[0].id, password: "new-owner-pass-2" })).error!, /operations admin/);
    assert.match((await bo.resetOwnerFromConsole(sql!, req(consoleCookie), { owner: owners[0].id, password: "short" })).error!, /.+/);
    // Only one's own Owner account: another Owner (a different email) is neither listed nor reset from this console account.
    await raw!`insert into ops_users (id, name, email, role, password_hash) values ('o-other', 'Other Owner', 'other@orchestra.example', 'owner', ${await auth.hashPassword("other-owner-1")})`;
    assert.deepEqual((await bo.ownersForRecovery(sql!, req(consoleCookie))).map((o) => o.email), [owner.email]);
    assert.match((await bo.resetOwnerFromConsole(sql!, req(consoleCookie), { owner: "o-other", password: "new-owner-pass-2" })).error!, /same email/);
    assert.ok(((await bo.opsSignIn(sql!, "other@orchestra.example", "other-owner-1", null)) as { ok: boolean }).ok, "the other Owner's password is unchanged");
    await raw!`delete from ops_sessions where ops_user_id = 'o-other'`;
    await raw!`delete from ops_users where id = 'o-other'`;
    assert.deepEqual(await bo.resetOwnerFromConsole(sql!, req(consoleCookie), { owner: owners[0].id, password: "new-owner-pass-2" }), { ok: true, email: owner.email });
    assert.equal(await bo.currentOps(sql!, req(opsCookie)), null, "the Owner's other sessions end");
    assert.equal(((await bo.opsSignIn(sql!, owner.email, owner.password, null)) as { ok: boolean }).ok, false);
    const again = await bo.opsSignIn(sql!, owner.email, "new-owner-pass-2", null);
    assert.ok(again.ok && "token" in again, "the lock is lifted and the new password works; two-factor was reset too, so no code is asked");
    assert.equal((await bo.currentOps(sql!, req(`${bo.OPS_COOKIE}=${(again as { token: string }).token}`)))!.needs_two_factor, true, "set up again at once");
    owner.password = "new-owner-pass-2";
    opsCookie = `${bo.OPS_COOKIE}=${(again as { token: string }).token}`;

    // The Owner adds a Support member; Support can't manage the team or read the access log.
    const added = await bo.addOps(sql!, me as Exclude<typeof me, Response>, { name: "Sade Support", email: "sade@orchestra.example", role: "support" });
    assert.ok(added.ok);
    assert.equal((await bo.addOps(sql!, me as Exclude<typeof me, Response>, { name: "Again", email: "sade@orchestra.example", role: "support" })).ok, false);
    const ss = await bo.opsSignIn(sql!, "sade@orchestra.example", (added as { tempPassword: string }).tempPassword, null);
    const sadeCookie = `${bo.OPS_COOKIE}=${(ss as { token: string }).token}`;
    const first = await bo.requireOps(sql!, req(sadeCookie), "overview");
    assert.ok(first instanceof Response && first.status === 403, "a temporary password must be changed first");
    const sade = (await bo.currentOps(sql!, req(sadeCookie)))!;
    assert.equal((await bo.changeOpsPassword(sql!, sade, (added as { tempPassword: string }).tempPassword, "sade-new-pass-2")).ok, true);
    await setUpTf((await bo.currentOps(sql!, req(sadeCookie)))!);
    assert.ok(!((await bo.requireOps(sql!, req(sadeCookie), "overview")) instanceof Response));
    for (const p of ["team_manage", "access_log_view", "clients_manage", "billing_view"] as const) {
      const r = await bo.requireOps(sql!, req(sadeCookie), p);
      assert.ok(r instanceof Response && r.status === 403, p);
    }
    const viaOtherSite = await bo.requireOps(sql!, new Request("https://orc.example/x", { method: "POST", headers: { cookie: opsCookie, origin: "https://evil.example" } }), "team_manage");
    assert.ok(viaOtherSite instanceof Response && viaOtherSite.status === 403, "changes must come from this site");

    // An Owner always remains; switching someone off ends their sessions.
    const ownerUser = me as Exclude<typeof me, Response>;
    assert.match((await bo.updateOps(sql!, ownerUser, ownerUser.id, { role: "support" })).error!, /your own role/);
    assert.ok((await bo.updateOps(sql!, ownerUser, sade.id, { active: false })).ok);
    assert.equal(await bo.currentOps(sql!, req(sadeCookie)), null);

    // Five wrong passwords lock the email for 15 minutes.
    for (let i = 0; i < 5; i++) await bo.opsSignIn(sql!, owner.email, "wrong-pass-9", null);
    assert.match(((await bo.opsSignIn(sql!, owner.email, owner.password, null)) as { error: string }).error, /Too many attempts/);

    // The access log has it all, and the banks' database role can't read any of it.
    const log = (await bo.accessLog(sql!)).map((l) => l.action);
    for (const a of ["back office set up: first Owner", "signed in", "added a team member", "changed their password", "changed a team member", "sign-in failed"]) assert.ok(log.includes(a), a);
    for (const t of ["ops_users", "ops_sessions", "ops_login_attempts", "ops_access_log"]) {
      await assert.rejects(sql!`select 1 from ${sql!(t)} limit 1`, /permission denied/, `${t} is closed to the banks' requests`);
    }
  } finally {
    await raw!`delete from ops_users`;
    await raw!`delete from ops_login_attempts`;
    await raw!`update staff_users set password_hash = null, must_change = false where id in ('zainab', 'ife')`;
    await raw!`delete from staff_sessions`;
    await raw!`delete from staff_users where id = 'tomi-console'`;
  }
});

// Step 2 (Dec 1): clients.
test("back office clients: add with the standard rule set, open (logged), edit, pause (its Alexis stops) and resume", { skip }, async () => {
  const bo = await import("../lib/backoffice/auth.ts");
  const cl = await import("../lib/backoffice/clients.ts");
  const { operations, runTurn } = await import("../lib/agent.ts");
  const { RULE_SET, SEED_OVERRIDES } = await import("../lib/ruleSet.ts");
  const { TELCO_RULES } = await import("../lib/packs/telcoRules.ts");
  const { INSURANCE_RULES } = await import("../lib/packs/insuranceRules.ts");
  const { COMMERCE_RULES } = await import("../lib/packs/commerceRules.ts");
  const { GAMING_RULES } = await import("../lib/packs/gamingRules.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const support = { ...owner, id: "o-sup", name: "Sade Support", role: "support" as const };
  try {
    assert.equal(cl.idFrom("North Bank plc!"), "north-bank-plc");
    assert.match(((await cl.addClient(sql!, owner, { name: "North Bank plc", kind: "bank", markets: ["UK", "XX"] })) as { error?: string }).error!, /Unknown market: XX/);
    assert.match(((await cl.addClient(sql!, owner, { name: "North Bank plc", kind: "bank", markets: [] })) as { error?: string }).error!, /at least one market/);
    const added = await cl.addClient(sql!, owner, { name: "North Bank plc", kind: "bank", markets: ["UK", "NG"], plan: "Pilot" });
    assert.deepEqual(added, { ok: true, id: "north-bank-plc" });
    assert.match(((await cl.addClient(sql!, owner, { name: "North Bank plc", kind: "bank", markets: ["UK"] })) as { error?: string }).error!, /already exists/);
    // The standard rule set, with its sample values (not the demo bank's edits) and its market values.
    await raw!`update rules set value = '2000' where tenant_id = 'demo' and id = 'recall_cap_usd'`;
    const [{ n }] = await raw!`select count(*)::int as n from rules where tenant_id = 'north-bank-plc'`;
    assert.equal(n, RULE_SET.filter((r) => !TELCO_RULES.some((t) => t.id === r.id) && !INSURANCE_RULES.some((t) => t.id === r.id) && !COMMERCE_RULES.some((t) => t.id === r.id) && !GAMING_RULES.some((t) => t.id === r.id)).length, "the banking set: every rule but the other packs'");
    assert.equal((await raw!`select value from rules where tenant_id = 'north-bank-plc' and id = 'recall_cap_usd'`)[0].value, RULE_SET.find((r) => r.id === "recall_cap_usd")!.value);
    assert.equal((await raw!`select count(*)::int as n from rule_overrides where tenant_id = 'north-bank-plc'`)[0].n,
      SEED_OVERRIDES.filter((o) => ![...TELCO_RULES, ...INSURANCE_RULES, ...COMMERCE_RULES, ...GAMING_RULES].some((t) => t.id === o.rule)).length, "the banking rules' market values only");

    // The list and a page; opening the page is logged with the client.
    const list = await cl.listClients(sql!);
    const north = list.find((c) => c.id === "north-bank-plc")!;
    assert.deepEqual([north.status, north.bank, north.team, north.markets], ["onboarding", "none", 0, ["UK", "NG"]]);
    assert.equal(list.find((c) => c.id === "demo")!.bank, "demo");
    assert.ok(await cl.clientPage(sql!, support, "north-bank-plc"));
    const [entry] = await raw!`select who, action, tenant_id from ops_access_log order by id desc limit 1`;
    assert.deepEqual({ ...entry }, { who: "Sade Support", action: "opened a client page", tenant_id: "north-bank-plc" });
    assert.equal(await cl.clientPage(sql!, support, "nobody"), null);

    // Edit.
    assert.ok((await cl.editClient(sql!, owner, "north-bank-plc", { plan: "Standard", markets: ["UK"] })).ok);
    assert.deepEqual((await cl.listClients(sql!)).find((c) => c.id === "north-bank-plc")!.markets, ["UK"]);

    // Every client has a use case (Part C step 1): left out, payments and banking; another use case is kind "other"; payments
    // and banking needs a bank, fintech or payment company; an unknown one is refused.
    assert.equal(north.use_case, "payments_banking");
    assert.ok((await cl.listClients(sql!)).every((c) => c.use_case), "every client has one");
    assert.match(((await cl.addClient(sql!, owner, { name: "Coast Mobile", kind: "bank", useCase: "airlines", markets: ["KE"] })) as { error?: string }).error!, /use case/);
    assert.match(((await cl.addClient(sql!, owner, { name: "Coast Mobile", kind: "other", useCase: "payments_banking", markets: ["KE"] })) as { error?: string }).error!, /bank, fintech or payment company/);
    assert.ok((await cl.addClient(sql!, owner, { name: "Coast Mobile", kind: "bank", useCase: "telco", markets: ["KE"] })).ok);
    let coast = (await cl.listClients(sql!)).find((c) => c.id === "coast-mobile")!;
    assert.deepEqual([coast.use_case, coast.kind], ["telco", "other"]);
    assert.ok((await cl.editClient(sql!, owner, "coast-mobile", { useCase: "insurance" })).ok);
    assert.match(((await cl.editClient(sql!, owner, "coast-mobile", { useCase: "payments_banking" })) as { error?: string }).error!, /bank, fintech or payment company/);
    assert.ok((await cl.editClient(sql!, owner, "coast-mobile", { useCase: "payments_banking", kind: "fintech" })).ok);
    coast = (await cl.listClients(sql!)).find((c) => c.id === "coast-mobile")!;
    assert.deepEqual([coast.use_case, coast.kind], ["payments_banking", "fintech"]);
    const [changed] = await raw!`select detail from ops_access_log where tenant_id = 'coast-mobile' and action = 'changed a client' order by id desc limit 1`;
    assert.match(changed.detail, /use case → Payments and banking · kind → fintech/);
    await assert.rejects(raw!`update tenants set use_case = null where id = 'coast-mobile'`, "the database keeps one on every client");

    // Pause: a reason is needed; its Alexis stops answering and the customer's message waits for its team.
    assert.match((await cl.pauseClient(sql!, owner, "north-bank-plc", "")).error!, /Say why/);
    await raw!`update tenants set status = 'live' where id = 'north-bank-plc'`;
    assert.ok((await cl.pauseClient(sql!, owner, "north-bank-plc", "Contract on hold")).ok);
    assert.equal((await cl.pauseClient(sql!, owner, "north-bank-plc", "again")).ok, false);
    assert.deepEqual(await withTenant("north-bank-plc", () => operations(sql!)), { alexisOn: false, outage: null, paused: true });
    assert.equal((await operations(sql!)).paused, false, "the demo bank isn't paused");
    const conv = randomUUID();
    const events: { type: string }[] = [];
    await withTenant("north-bank-plc", () => runTurn(sql!, { conversationId: conv, typingUserId: null, message: "Hello?" }, (e) => events.push(e)));
    assert.ok(events.some((e) => e.type === "team_queue"), JSON.stringify(events));
    const [q] = await raw!`select summary from audit_log where tenant_id = 'north-bank-plc' and tool = 'alexis_enabled'`;
    assert.match(q.summary, /paused by Orkestra/);
    // Resume: back to the status it had.
    assert.deepEqual(await cl.resumeClient(sql!, owner, "north-bank-plc"), { ok: true, status: "live" });
    assert.equal((await withTenant("north-bank-plc", () => operations(sql!))).alexisOn, true);
    const actions = (await bo.accessLog(sql!)).filter((l) => l.tenant_id === "north-bank-plc").map((l) => l.action);
    for (const a of ["added a client", "opened a client page", "changed a client", "paused a client", "resumed a client"]) assert.ok(actions.includes(a), a);
    // Support reads; only Owners and Onboarding change clients.
    assert.ok(bo.opsCan("support", "clients_view") && !bo.opsCan("support", "clients_manage") && bo.opsCan("admin", "clients_manage") && !bo.opsCan("finance", "clients_view"));
  } finally {
    for (const t of ["audit_log", "conversations", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id in ('north-bank-plc', 'coast-mobile')`;
    await raw!`delete from ops_access_log where tenant_id in ('north-bank-plc', 'coast-mobile')`;
    await raw!`delete from tenants where id in ('north-bank-plc', 'coast-mobile')`;
    await seed(raw!, new Date());
  }
});

// Tomi, Dec 1: "Make the onboarding role admin and have all rights", only Owners assign Owner rights.
test("back office Admin: every right except making someone an Owner or changing an Owner's account", { skip }, async () => {
  const bo = await import("../lib/backoffice/auth.ts");
  const { SCHEMA } = await import("../lib/schema.ts");
  await seed(raw!, new Date());
  await raw!`delete from ops_users`;
  try {
    for (const p of Object.keys(bo.OPS_PERMISSIONS) as (keyof typeof bo.OPS_PERMISSIONS)[]) {
      assert.equal(bo.opsCan("admin", p), p !== "owners_manage", p);
      assert.equal(bo.opsCan("owner", p), true, p);
    }
    // An account that had the old Onboarding role becomes an Admin when the app upgrades.
    await raw!`alter table ops_users drop constraint if exists ops_users_role_check`;
    await raw!`insert into ops_users (id, name, email, role) values ('o-on', 'Ola Onboarding', 'ola@orchestra.example', 'onboarding')`;
    await raw!.unsafe(SCHEMA);
    assert.equal((await raw!`select role from ops_users where id = 'o-on'`)[0].role, "admin");
    await assert.rejects(raw!`update ops_users set role = 'onboarding' where id = 'o-on'`, /ops_users_role_check/);

    const owner = { id: "o-own", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
    const admin = { id: "o-on", name: "Ola Onboarding", email: "ola@orchestra.example", role: "admin" as const, must_change: false };
    await raw!`insert into ops_users (id, name, email, role, password_hash) values ('o-own', 'Tomi Owner', 'tomi@orchestra.example', 'owner', 'x')`;
    // An Admin manages the rest of the team…
    const sup = await bo.addOps(sql!, admin, { name: "Sade Support", email: "sade@orchestra.example", role: "support" });
    assert.ok(sup.ok);
    assert.ok((await bo.updateOps(sql!, admin, (sup as { id: string }).id, { role: "finance" })).ok);
    assert.ok((await bo.updateOps(sql!, admin, (sup as { id: string }).id, { reset: true })).ok);
    // …but never makes an Owner or touches an Owner's account.
    assert.match((await bo.addOps(sql!, admin, { name: "New Owner", email: "new@orchestra.example", role: "owner" })).error!, /Only an Owner/);
    assert.match((await bo.updateOps(sql!, admin, (sup as { id: string }).id, { role: "owner" })).error!, /Only an Owner/);
    for (const change of [{ role: "support" }, { active: false }, { reset: true }]) {
      assert.match((await bo.updateOps(sql!, admin, "o-own", change)).error!, /Only an Owner/, JSON.stringify(change));
    }
    assert.equal((await raw!`select role, active from ops_users where id = 'o-own'`)[0].role, "owner");
    // An Owner can make an Admin an Owner.
    assert.ok((await bo.updateOps(sql!, owner, "o-on", { role: "owner" })).ok);
  } finally {
    await raw!`delete from ops_users`;
  }
});

// Step 3 (Dec 1): onboarding.
test("onboarding: the checklist from the client's records, the one-use first-admin invite, and go live", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const ob = await import("../lib/backoffice/onboarding.ts");
  const auth = await import("../lib/auth.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"] })).ok);
    let c = await ob.checklist(sql!, T);
    assert.deepEqual(c.items.map((i) => i.done), [false, false, false, false, false, false]);
    assert.match((await ob.goLive(sql!, owner, T)).error!, /Not ready yet: First admin signed in/);

    // The invite: an email already in use is refused; a new invite replaces the old one; only its hash is kept.
    await raw!`update staff_users set email = 'zainab@yourbank.example' where id = 'zainab'`;
    assert.match((await ob.createInvite(sql!, owner, T, { name: "Zed", email: "zainab@yourbank.example" })).error!, /already has a console account/);
    const first = await ob.createInvite(sql!, owner, T, { name: "Nadia North", email: "nadia@north.example" });
    const second = await ob.createInvite(sql!, owner, T, { name: "Nadia North", email: "nadia@north.example" });
    assert.ok(first.ok && second.ok);
    const tok = (p: string) => p.replace("/invite/", "");
    assert.equal(await ob.inviteFor(sql!, tok((first as { path: string }).path)), null, "replaced");
    const t2 = tok((second as { path: string }).path);
    assert.equal((await ob.inviteFor(sql!, t2))?.client, "North Bank");
    assert.equal((await raw!`select count(*)::int as n from client_invites where token_hash = ${t2}`)[0].n, 0, "the link itself isn't stored");
    c = await ob.checklist(sql!, T);
    assert.match(c.items[0].detail!, /Invite sent to nadia@north.example/);

    // Accepting: a weak password is refused; then the first operations admin of North Bank, signed in to its console.
    assert.match((await ob.acceptInvite(sql!, t2, "short", null)).error!, /10 characters/);
    const ok = await ob.acceptInvite(sql!, t2, "north-admin-1", null);
    assert.ok(ok.ok && ok.token);
    const staff = await auth.currentStaff(sql!, new Request("https://orc.example/", { headers: { cookie: `${auth.SESSION_COOKIE}=${ok.token}` } }));
    assert.deepEqual([staff?.name, staff?.role, staff?.tenant], ["Nadia North", "operations_admin", T]);
    assert.equal((await ob.acceptInvite(sql!, t2, "north-admin-1", null)).ok, false, "one use only");
    // Another institution's operations admin can't reset the demo (Reset demo is the Demo bank's own), nor see the button.
    const reset = await auth.requirePermission(sql!, new Request("https://orc.example/api/reset", { method: "POST", headers: { cookie: `${auth.SESSION_COOKIE}=${ok.token}`, origin: "https://orc.example" } }), "demo_reset");
    assert.ok(reset instanceof Response && reset.status === 403);
    assert.equal(auth.canFor({ role: "operations_admin", tenant: T }, "demo_reset"), false);
    assert.equal(auth.canFor({ role: "operations_admin", tenant: "demo" }, "demo_reset"), true);

    // The rest of the checklist, from North Bank's own records.
    await ob.markRulesReviewed(sql!, owner, T, true);
    await raw!`insert into staff_users (tenant_id, id, name, email, role) values (${T}, 'u-nb2', 'Ned North', 'ned@north.example', 'support_agent')`;
    await raw!`insert into api_keys (tenant_id, id, name, prefix, hash, created_by) values (${T}, 'nbkey001', 'North CRM', 'orc_nbkey001_…', 'x', 'Nadia')`;
    await raw!`insert into conversations (tenant_id, id, messages) values (${T}, ${randomUUID()}, '[{"role":"user","content":"hi"}]')`;
    c = await ob.checklist(sql!, T);
    assert.deepEqual(c.items.filter((i) => !i.done).map((i) => i.id), ["bank"]);
    await raw!`insert into bank_connectors (tenant_id, base_url, key_sealed, key_last4, connected_by, last_ok_at) values (${T}, 'https://bank.north.example/v1', 'x', '0001', 'Nadia', now())`;
    c = await ob.checklist(sql!, T);
    assert.equal(c.ready, true);
    assert.deepEqual(await ob.goLive(sql!, owner, T), { ok: true });
    assert.equal((await raw!`select status from tenants where id = ${T}`)[0].status, "live");
    assert.equal((await ob.goLive(sql!, owner, T)).ok, false, "already live");
    // The demo bank's checklist counts the simulated bank as its Bank Connector.
    assert.equal((await ob.checklist(sql!, "demo")).items.find((i) => i.id === "bank")!.done, true);
    const actions = (await raw!`select action from ops_access_log where tenant_id = ${T}`).map((r) => r.action);
    for (const a of ["sent the first-admin invite", "first admin accepted the invite", "ticked rules reviewed", "made a client live"]) assert.ok(actions.includes(a), a);
  } finally {
    for (const t of ["bank_connectors", "api_keys", "conversations", "staff_sessions", "staff_users", "audit_log", "client_invites", "client_onboarding", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Step 4 (Dec 1): activity and performance.
test("activity: each client's figures match its own Dashboard and never mix; the overview adds them up; viewing is logged", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const act = await import("../lib/backoffice/activity.ts");
  const { dashboard } = await import("../lib/dashboard.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  const msgs = raw!.json([{ role: "user", content: "Where is my payout?" }, { role: "assistant", content: [{ type: "text", text: "Let me check." }] }] as never);
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"] })).ok);
    // Two demo conversations (one handed off, overdue) and three at North Bank.
    const d1 = randomUUID();
    await raw!`insert into conversations (id, messages, last_activity, created_at) values (${d1}, ${msgs}, now() - interval '1 hour', now() - interval '1 hour'), (${randomUUID()}, ${msgs}, now() - interval '2 hours', now() - interval '2 hours')`;
    await raw!`insert into escalations (reference, conversation_id, urgency, trigger, summary, overdue_at) values ('ESC-D1', ${d1}, 'high', 'records_missing_or_contradictory', '{}', now())`;
    for (let i = 0; i < 3; i++) await raw!`insert into conversations (tenant_id, id, messages, last_activity, created_at) values (${T}, ${randomUUID()}, ${msgs}, now() - interval '30 minutes', now() - interval '30 minutes')`;

    const clients = await cl.listClients(sql!);
    const demo = await act.activityFor(sql!, clients.find((c) => c.id === "demo")!);
    const north = await act.activityFor(sql!, clients.find((c) => c.id === T)!);
    // The same figures as each client's own console Dashboard.
    const own = await dashboard(sql!);
    assert.deepEqual([demo.conversations, demo.resolvedByAlexis, demo.handedOff, demo.minutesSaved], [own.totals.conversations, own.totals.resolvedByAlexis, own.totals.handedOff, own.totals.minutesSaved]);
    const ownNorth = await withTenant(T, () => dashboard(sql!));
    assert.equal(north.conversations, ownNorth.totals.conversations);
    assert.deepEqual([demo.conversations, north.conversations, north.thisMonth], [2, 3, 3]);
    assert.deepEqual([demo.casesOpen, demo.casesOverdue, north.casesOpen], [1, 1, 0]);

    // The overview adds every client up, and viewing it is logged.
    const o = await act.activityOverview(sql!, owner);
    assert.equal(o.totals.conversations, 5);
    assert.equal(o.totals.casesOverdue, 1);
    assert.equal(o.days.at(-1)!.conversations, o.clients.reduce((n, c) => n + c.days.at(-1)!.conversations, 0));
    assert.ok(!JSON.stringify(o).includes("Where is my payout"), "figures only, never a conversation");
    const [log] = await raw!`select action from ops_access_log order by id desc limit 1`;
    assert.equal(log.action, "viewed activity for every client");
  } finally {
    for (const t of ["conversations", "escalations", "audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Step 5 (Dec 1): issues.
test("issues: each client's from its own records (AI errors, Bank Connector, webhooks, Alexis off, outage, overdue), most serious first", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const is = await import("../lib/backoffice/issues.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-test", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"] })).ok);
    const north = () => cl.listClients(sql!).then((l) => l.find((c) => c.id === T)!);
    assert.deepEqual(await is.issuesFor(sql!, await north()), [], "a new client in onboarding has nothing to flag");
    await raw!`update tenants set status = 'live' where id = ${T}`;
    assert.deepEqual((await is.issuesFor(sql!, await north())).map((i) => [i.kind, i.severity]), [["bank", "stop"]], "live without a Bank Connector");

    // Plant one of each at North Bank.
    for (let i = 0; i < 5; i++) await raw!`insert into audit_log (tenant_id, kind, summary) values (${T}, 'error', 'Alexis · something went wrong · AI service unavailable')`;
    await raw!`insert into conversations (tenant_id, id, awaiting_team) values (${T}, ${randomUUID()}, 'ai_unavailable')`;
    await raw!`insert into bank_connectors (tenant_id, base_url, key_sealed, key_last4, connected_by, last_error, last_error_at) values (${T}, 'https://bank.north.example/v1', 'x', '0001', 'Nadia', 'The bank refused the API key.', now())`;
    await raw!`insert into webhook_endpoints (tenant_id, id, url, secret, events, created_by) values (${T}, 'we_n', 'https://hooks.north.example', 's', '{case.updated}', 'Nadia')`;
    await raw!`insert into webhook_deliveries (tenant_id, endpoint_id, event_id, event, payload, status, attempts) values (${T}, 'we_n', 'evt_1', 'case.updated', '{}', 'failed', 5)`;
    await raw!`insert into escalations (tenant_id, reference, urgency, trigger, summary, overdue_at) values (${T}, 'ESC-N1', 'high', 'records_missing_or_contradictory', '{}', now() - interval '2 hours')`;
    await raw!`update rules set value = 'off' where tenant_id = ${T} and id = 'alexis_enabled'`;
    await raw!`update rules set value = 'on' where tenant_id = ${T} and id = 'outage_mode'`;
    const kinds = (await is.issuesFor(sql!, await north())).map((i) => i.kind).sort();
    assert.deepEqual(kinds, ["ai_errors", "ai_waiting", "alexis_off", "bank", "outage", "overdue", "webhooks"]);

    // Everyone's together: North Bank's never appear as the demo bank's; the most serious come first; viewing is logged.
    const all = await is.allIssues(sql!, owner);
    assert.ok(all.every((i) => i.client === T || i.client === "demo" || i.client === "demo-telco" || i.client === null));
    assert.ok(!all.some((i) => i.client === "demo" && i.text.includes("refused the API key")));
    assert.ok(!all.some((i) => i.kind === "wall_off"), "the wall is on here");
    const order = all.map((i) => i.severity);
    assert.deepEqual(order, [...order].sort((a, b) => ["stop", "warn", "info"].indexOf(a) - ["stop", "warn", "info"].indexOf(b)));
    assert.equal(all[0].severity, "stop");
    assert.equal((await raw!`select action from ops_access_log order by id desc limit 1`)[0].action, "viewed issues for every client");
  } finally {
    for (const t of ["webhook_deliveries", "webhook_endpoints", "escalations", "bank_connectors", "conversations", "audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Step 6 (Dec 1): usage and billing.
test("usage and billing: each client's month as its own Plan and usage shows it, totals per currency, logged", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const bb = await import("../lib/backoffice/billing.ts");
  const bo = await import("../lib/backoffice/auth.ts");
  const { billing } = await import("../lib/billing.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const finance = { id: "o-fin", name: "Femi Finance", email: "femi@orchestra.example", role: "finance" as const, must_change: false };
  const T = "north-bank";
  const msgs = raw!.json([{ role: "user", content: "hi" }, { role: "assistant", content: [{ type: "text", text: "Hello." }] }] as never);
  try {
    // Its home country sets the bill's currency (Dec 4): North Bank is in Kenya, on Growth, so it bills in shillings from the
    // price list; it has 3 conversations and some AI usage; the demo bank (no home country) 1, in dollars.
    assert.match(((await cl.addClient(sql!, { ...finance, role: "owner" }, { name: "North Bank", kind: "bank", markets: ["KE"], country: "NG" })) as { error?: string }).error!, /one of the client's markets/);
    assert.ok((await cl.addClient(sql!, { ...finance, role: "owner" }, { name: "North Bank", kind: "bank", markets: ["KE", "UK"], plan: "growth" })).ok);
    const rule = async (id: string) => (await raw!`select value, unit from rules where tenant_id = ${T} and id = ${id}`)[0];
    assert.deepEqual(await rule("billing_platform_fee"), { value: "32500", unit: "KSh " });
    assert.deepEqual([(await rule("billing_included")).value, (await rule("billing_price_conversation")).value, (await rule("billing_setup_fee")).value], ["1500", "25", "130000"]);
    const hist = await raw!`select source, changed_by from rule_changes where tenant_id = ${T} and rule_id = 'billing_platform_fee'`;
    assert.deepEqual(hist.map((h) => h.source), ["Orkestra price list: Growth, KES"], "in the rule's history, so it can be restored");
    assert.equal((await raw!`select plan, country from tenants where id = ${T}`)[0].plan, "Growth");
    await raw!`update rules set value = '900' where tenant_id = ${T} and id = 'billing_platform_fee'`;
    for (let i = 0; i < 3; i++) await raw!`insert into conversations (tenant_id, id, messages, last_activity, created_at) values (${T}, ${randomUUID()}, ${msgs}, now() - interval '1 hour', now() - interval '1 hour')`;
    await raw!`insert into conversations (id, messages, last_activity, created_at) values (${randomUUID()}, ${msgs}, now() - interval '1 hour', now() - interval '1 hour')`;
    await raw!`insert into ai_usage (tenant_id, purpose, model, input_tokens, output_tokens) values (${T}, 'turn', 'm', 100000, 20000)`;

    const o = await bb.billingOverview(sql!, finance);
    const north = o.bills.find((b) => b.id === T)!, demo = o.bills.find((b) => b.id === "demo")!;
    const ownNorth = await withTenant(T, () => billing(sql!));
    const ownDemo = await billing(sql!);
    assert.deepEqual(north.invoice, ownNorth.invoice);
    assert.deepEqual(demo.invoice, ownDemo.invoice);
    assert.equal(north.aiCost, ownNorth.ai.cost);
    assert.deepEqual([north.currency, ownNorth.currencyCode, north.conversations, demo.conversations], ["KSh ", "KES", 3, 1]);
    assert.equal(north.invoice.platformFee, 900);
    // AI is priced in dollars and turned into shillings at the price list's sample rate (129).
    assert.ok(ownNorth.ai.costUsd > 0);
    assert.equal(ownNorth.ai.cost, Math.round(ownNorth.ai.costUsd * 129 * 100) / 100);
    assert.equal(ownDemo.currencyCode, "USD");
    // Totals per currency, never added across currencies.
    assert.deepEqual(o.totals.map((t) => t.currency).sort(), ["$", "KSh ", "R", "₦"].sort());
    // The Demo telco (a sample client in Kenya, Part C step 4) bills in shillings too.
    const ksh = o.bills.filter((b) => b.currency === "KSh ").reduce((n, b) => n + b.invoice.total, 0);
    assert.equal(o.totals.find((t) => t.currency === "KSh ")!.revenue, Math.round(ksh * 100) / 100);
    assert.equal((await raw!`select action from ops_access_log order by id desc limit 1`)[0].action, "viewed usage and billing for every client");

    // A new home country re-prices a listed plan in its currency; an unlisted plan keeps its agreed amounts.
    const owner = { ...finance, role: "owner" as const };
    assert.ok((await cl.editClient(sql!, owner, T, { markets: ["KE", "ZA"], country: "ZA" })).ok);
    assert.deepEqual(await rule("billing_platform_fee"), { value: "4500", unit: "R" });
    assert.equal((await withTenant(T, () => billing(sql!))).currencyCode, "ZAR");
    assert.ok((await cl.editClient(sql!, owner, T, { plan: "Enterprise" })).ok);
    await raw!`update rules set value = '15000' where tenant_id = ${T} and id = 'billing_platform_fee'`;
    assert.ok((await cl.editClient(sql!, owner, T, { markets: ["KE"], country: "KE" })).ok);
    assert.deepEqual(await rule("billing_platform_fee"), { value: "15000", unit: "KSh " });
    assert.match((await raw!`select detail from ops_access_log where tenant_id = ${T} and action = 'changed a client' order by id desc limit 1`)[0].detail, /home country → KE, billed in KES/);
    // Finance reads billing and nothing else about clients; Support doesn't read billing.
    assert.ok(bo.opsCan("finance", "billing_view") && !bo.opsCan("finance", "clients_view") && !bo.opsCan("support", "billing_view"));
  } finally {
    for (const t of ["ai_usage", "conversations", "audit_log", "rule_changes", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Step 7 (Dec 1): the access log, and reading a conversation with a reason.
test("access log: an Owner or Admin reads a conversation only with a reason; the client's operations admins see it, no one else does", { skip }, async () => {
  const cl = await import("../lib/backoffice/clients.ts");
  const ac = await import("../lib/backoffice/access.ts");
  const bo = await import("../lib/backoffice/auth.ts");
  const auth = await import("../lib/auth.ts");
  const { withTenant } = await import("../lib/tenant.ts");
  const { randomUUID } = await import("node:crypto");
  await seed(raw!, new Date());
  const owner = { id: "o-own", name: "Tomi Owner", email: "tomi@orchestra.example", role: "owner" as const, must_change: false };
  const T = "north-bank";
  const conv = randomUUID();
  try {
    assert.ok((await cl.addClient(sql!, owner, { name: "North Bank", kind: "bank", markets: ["UK"] })).ok);
    await raw!`insert into conversations (tenant_id, id, messages, last_activity, created_at) values (${T}, ${conv},
      ${raw!.json([{ role: "user", content: "My card was charged twice" }, { role: "assistant", content: [{ type: "text", text: "Let me look." }] }] as never)}, now(), now())`;
    await raw!`insert into audit_log (tenant_id, conversation_id, kind, tool, summary) values (${T}, ${conv}, 'lookup', 'list_transactions', 'list_transactions · 2 found')`;

    // Owners only; never without a reason.
    assert.ok(bo.opsCan("owner", "conversations_open") && bo.opsCan("admin", "conversations_open") && !bo.opsCan("support", "conversations_open") && !bo.opsCan("finance", "conversations_open"));
    assert.match((await ac.listConversationsFor(sql!, owner, T, "check")).error!, /Write why/);
    // The list has no content.
    const list = await ac.listConversationsFor(sql!, owner, T, "Customer complaint about a double charge");
    assert.ok(list.ok);
    assert.equal(list.conversations!.length, 1);
    assert.ok(!JSON.stringify(list).includes("charged twice"), "the list shows no content");
    // Reading one, with the reason, logged.
    const read = await ac.readConversationFor(sql!, owner, T, conv, "Customer complaint about a double charge");
    assert.ok(read.ok);
    assert.equal(read.transcript![0].text, "My card was charged twice");
    assert.equal(read.activity![0].summary, "list_transactions · 2 found");
    assert.equal((await ac.readConversationFor(sql!, owner, "demo", conv, "Customer complaint about a double charge")).ok, false, "only within its own client");

    // North Bank's operations admins see it in their console; the demo bank's don't.
    const here = await withTenant(T, () => ac.orchestraAccessHere(sql!));
    const actions = here.map((e) => e.action);
    assert.ok(actions.includes("read a customer conversation") && actions.includes("listed customer conversations") && actions.includes("added a client"));
    assert.match(here.find((e) => e.action === "read a customer conversation")!.detail!, /Customer complaint about a double charge/);
    assert.ok(!(await ac.orchestraAccessHere(sql!)).some((e) => e.action === "read a customer conversation"), "the demo bank never sees North Bank's");
    assert.ok(auth.can("operations_admin", "orchestra_access_view") && !auth.can("support_agent", "orchestra_access_view") && !auth.can("supervisor", "orchestra_access_view"));
  } finally {
    for (const t of ["conversations", "audit_log", "rule_overrides", "rules"]) await raw!`delete from ${raw!(t)} where tenant_id = ${T}`;
    await raw!`delete from ops_access_log where tenant_id = ${T}`;
    await raw!`delete from tenants where id = ${T}`;
    await seed(raw!, new Date());
  }
});

// Two-factor sign-in for the back office (Dec 5, Tomi: "build the back office 2FA").
test("back office two-factor: the code after the password, recovery codes once, wrong codes, resets by an Owner or Admin", { skip }, async () => {
  const bo = await import("../lib/backoffice/auth.ts");
  const tf = await import("../lib/backoffice/twoFactor.ts");
  const { totpCode, stepAt } = await import("../lib/twoFactor.ts");
  const auth = await import("../lib/auth.ts");
  await seed(raw!, new Date());
  await raw!`delete from ops_users`;
  await raw!`delete from ops_login_attempts`;
  try {
    await raw!`insert into ops_users (id, name, email, role, password_hash) values
      ('o-ada', 'Ada Owner', 'ada@orchestra.example', 'owner', ${await auth.hashPassword("ada-owner-pass-1")}),
      ('o-bo', 'Bo Admin', 'bo@orchestra.example', 'admin', ${await auth.hashPassword("bo-admin-pass-1")})`;
    const cookie = (t: string) => req(`${bo.OPS_COOKIE}=${t}`);
    const first = await bo.opsSignIn(sql!, "ada@orchestra.example", "ada-owner-pass-1", null);
    assert.ok(first.ok && "token" in first);
    const ada = (await bo.currentOps(sql!, cookie(first.token!)))!;
    assert.equal(ada.needs_two_factor, true);
    const st = await tf.startOpsTwoFactor(sql!, ada);
    assert.ok(st.ok && st.qr.includes("<svg"));
    const key = st.key.replace(/ /g, "");
    assert.match((await tf.confirmOpsTwoFactor(sql!, ada, "000000")).error ?? (totpCode(key, stepAt()) === "000000" ? "doesn't match" : ""), /doesn't match/);
    const on = await tf.confirmOpsTwoFactor(sql!, ada, totpCode(key, stepAt()));
    assert.ok(on.ok && on.recoveryCodes.length === 10);
    const [stored] = await raw!`select totp_sealed, recovery_hashes from ops_users where id = 'o-ada'`;
    assert.ok(!String(stored.totp_sealed).includes(key), "the secret is sealed");
    assert.ok(!stored.recovery_hashes.includes(on.recoveryCodes[0]), "recovery codes kept only as hashes");
    assert.ok((await tf.startOpsTwoFactor(sql!, ada)).ok === false, "can't be set up twice or turned off");

    // Next sign-in: the password gives a ticket, not a session.
    const s2 = await bo.opsSignIn(sql!, "ada@orchestra.example", "ada-owner-pass-1", null);
    assert.ok(s2.ok && "twoFactor" in s2 && !("token" in s2));
    const ticket = (s2 as { ticket: string }).ticket;
    const bad = await bo.finishOpsSignIn(sql!, ticket, "123 45x", null);
    assert.equal(bad.ok, false);
    // The code used to switch it on can't be used again (one use per time step); the next one can.
    const next = totpCode(key, stepAt() + 1);
    const good = await bo.finishOpsSignIn(sql!, ticket, next, null);
    assert.ok(good.ok, "the next code signs in");
    assert.equal((await bo.currentOps(sql!, cookie((good as { token: string }).token)))!.needs_two_factor, false);
    assert.equal((await bo.finishOpsSignIn(sql!, ticket, next, null)).ok, false, "a ticket works once");
    // Five wrong codes end the ticket.
    const s3 = (await bo.opsSignIn(sql!, "ada@orchestra.example", "ada-owner-pass-1", null)) as { ticket: string };
    for (let i = 0; i < 4; i++) assert.equal((await bo.finishOpsSignIn(sql!, s3.ticket, "999999", null) as { again?: boolean }).again, false);
    assert.match(((await bo.finishOpsSignIn(sql!, s3.ticket, "999999", null)) as { error: string }).error, /Too many wrong codes/);
    // A recovery code works once and says how many are left.
    const s4 = (await bo.opsSignIn(sql!, "ada@orchestra.example", "ada-owner-pass-1", null)) as { ticket: string };
    const rec = await bo.finishOpsSignIn(sql!, s4.ticket, on.recoveryCodes[0].toUpperCase(), null);
    assert.ok(rec.ok && rec.recoveryLeft === 9);
    const s5 = (await bo.opsSignIn(sql!, "ada@orchestra.example", "ada-owner-pass-1", null)) as { ticket: string };
    assert.equal((await bo.finishOpsSignIn(sql!, s5.ticket, on.recoveryCodes[0], null)).ok, false);

    // Resets: an Admin can't reset an Owner's; nobody resets their own; an Owner resets an Admin's, ending their sessions.
    const boIn = await bo.opsSignIn(sql!, "bo@orchestra.example", "bo-admin-pass-1", null);
    const boUser = (await bo.currentOps(sql!, cookie((boIn as { token: string }).token)))!;
    const st2 = await tf.startOpsTwoFactor(sql!, boUser);
    assert.ok((await tf.confirmOpsTwoFactor(sql!, boUser, totpCode((st2 as { key: string }).key.replace(/ /g, ""), stepAt()))).ok);
    assert.match((await bo.updateOps(sql!, boUser, "o-ada", { resetTwoFactor: true })).error!, /Only an Owner/);
    assert.match((await bo.updateOps(sql!, ada, "o-ada", { resetTwoFactor: true })).error!, /your own two-factor/);
    assert.ok((await bo.updateOps(sql!, ada, "o-bo", { resetTwoFactor: true })).ok);
    assert.equal(await bo.currentOps(sql!, cookie((boIn as { token: string }).token)), null, "signed out");
    const boAgain = await bo.opsSignIn(sql!, "bo@orchestra.example", "bo-admin-pass-1", null);
    assert.ok(boAgain.ok && "token" in boAgain, "no code asked: set it up again");
    assert.ok((await bo.listOps(sql!)).some((m) => m.id === "o-bo" && !m.two_factor));

    const log = (await bo.accessLog(sql!)).map((l) => `${l.action} ${l.detail ?? ""}`);
    for (const a of ["turned on two-factor sign-in", "sign-in failed: wrong two-factor code", "signed in with a two-factor recovery code", "two-factor reset"]) assert.ok(log.some((l) => l.includes(a)), a);
  } finally {
    await raw!`delete from ops_users`;
    await raw!`delete from ops_login_attempts`;
  }
});
