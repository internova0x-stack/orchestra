// The back office (docs/BACK-OFFICE.md), step 1 (Dec 1): the Orchestra team's own sign-in, roles and access log.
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
    // An operations admin of the Demo bank signed in to the console can, once.
    const zainab = await auth.signIn(sql!, "zainab@yourbank.example", "console-pass-1", null);
    const consoleCookie = `${auth.SESSION_COOKIE}=${(zainab as { token: string }).token}`;
    assert.deepEqual(await bo.setupFirstOwner(sql!, req(consoleCookie), owner), { ok: true });
    assert.equal(await bo.opsNeedsSetup(sql!), false);
    assert.match((await bo.setupFirstOwner(sql!, req(consoleCookie), { ...owner, email: "second@orchestra.example" })).error!, /already set up/);

    // Separate accounts: a console session doesn't open the back office, and a back-office session isn't a console one.
    assert.equal(await bo.currentOps(sql!, req(consoleCookie)), null);
    assert.equal(((await bo.opsSignIn(sql!, "zainab@yourbank.example", "console-pass-1", null)) as { ok: boolean }).ok, false);
    const s = await bo.opsSignIn(sql!, owner.email, owner.password, "test");
    assert.ok(s.ok);
    const opsCookie = `${bo.OPS_COOKIE}=${(s as { token: string }).token}`;
    assert.equal(await auth.currentStaff(sql!, req(`${auth.SESSION_COOKIE}=${(s as { token: string }).token}`)), null);
    const me = await bo.requireOps(sql!, req(opsCookie), "team_manage");
    assert.ok(!(me instanceof Response) && me.role === "owner");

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
  }
});
