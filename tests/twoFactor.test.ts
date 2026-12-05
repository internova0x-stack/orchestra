// Two-factor sign-in for the console (Dec 5, lib/twoFactor.ts).
import { test, after } from "node:test";
import assert from "node:assert/strict";
import postgres from "postgres";
import { walled } from "../lib/wall.ts";
import { seed } from "../lib/seed.ts";
import { base32, fromBase32, matchCode, stepAt, totpCode } from "../lib/twoFactor.ts";

const url = process.env.TEST_DATABASE_URL;
const raw = url ? postgres(url, { prepare: false, onnotice: () => {} }) : null;
const sql = raw ? walled(raw) : null;
const skip = !sql && "TEST_DATABASE_URL not set";
after(async () => { await raw?.end(); });

test("two-factor codes: the standard's own examples (RFC 6238, SHA-1), base32, the window and no reuse", () => {
  const secret = base32(Buffer.from("12345678901234567890"));
  assert.equal(secret, "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  assert.equal(fromBase32(secret).toString(), "12345678901234567890");
  // The RFC's 8-digit values, last 6 digits.
  assert.equal(totpCode(secret, Math.floor(59 / 30)), "287082");
  assert.equal(totpCode(secret, Math.floor(1111111109 / 30)), "081804");
  assert.equal(totpCode(secret, Math.floor(1234567890 / 30)), "005924");
  const now = 1_700_000_000_000;
  const at = stepAt(now);
  assert.equal(matchCode(secret, totpCode(secret, at), null, now), at);
  assert.equal(matchCode(secret, totpCode(secret, at - 1), null, now), at - 1, "a phone a little behind");
  assert.equal(matchCode(secret, totpCode(secret, at - 2), null, now), null, "too old");
  assert.equal(matchCode(secret, totpCode(secret, at), at, now), null, "a code is used once");
  assert.equal(matchCode(secret, "12345", null, now), null);
});

test("two-factor sign-in: set up, password then code, recovery codes once, required for everyone, admin reset, email reset can't skip it", { skip }, async () => {
  const auth = await import("../lib/auth.ts");
  const tf = await import("../lib/twoFactor.ts");
  const pr = await import("../lib/passwordReset.ts");
  const { openCreds } = await import("../lib/crm/credentials.ts");
  const { withTenant, tenantRequest } = await import("../lib/tenant.ts");
  const inRequest = <T,>(fn: () => Promise<T>) => tenantRequest(fn)();
  await seed(raw!, new Date());
  const pw = "sample-team-pass-1";
  await raw!`update staff_users set password_hash = ${await auth.hashPassword(pw)}, must_change = false, active = true where tenant_id = 'demo' and id in ('zainab', 'bayo')`;
  await raw!`delete from login_attempts where email like '%yourbank.example'`;
  await raw!`update staff_users set totp_sealed = null, totp_pending_sealed = null, totp_on_at = null, totp_last_step = null, recovery_hashes = '{}' where tenant_id = 'demo'`;
  const zainab = { id: "zainab", name: "Zainab Bello", email: "zainab@yourbank.example", role: "operations_admin" as const, must_change: false, tenant: "demo" };
  const bayo = { id: "bayo", name: "Bayo Martins", email: "bayo@yourbank.example", role: "supervisor" as const, must_change: false, tenant: "demo" };
  const secretOf = async (id: string) => openCreds((await raw!`select totp_sealed, totp_pending_sealed from staff_users where id = ${id}`)[0].totp_sealed
    ?? (await raw!`select totp_pending_sealed from staff_users where id = ${id}`)[0].totp_pending_sealed)!.secret;
  const cookie = (t: string) => new Request("https://orc.example/api/cases", { headers: { cookie: `${auth.SESSION_COOKIE}=${t}` } });
  try {
    // Without two-factor: the password signs in straight away.
    const plain = await auth.signIn(sql!, zainab.email, pw, null);
    assert.ok(plain.ok && plain.token);

    // Set up: a QR code and a key; a wrong code doesn't turn it on; the right one does, with 10 recovery codes.
    const started = await withTenant("demo", () => tf.startTwoFactor(sql!, zainab));
    assert.ok(started.ok && started.qr.startsWith("<svg") && started.key.length > 20);
    assert.equal((await withTenant("demo", () => tf.confirmTwoFactor(sql!, zainab, "000000"))).ok, false);
    const secret = await secretOf("zainab");
    // The step the set-up used (fixed here, so a 30-second boundary in the middle of the test changes nothing).
    const s0 = stepAt();
    const on = await withTenant("demo", () => tf.confirmTwoFactor(sql!, zainab, totpCode(secret, s0)));
    assert.ok(on.ok);
    const recovery = (on as { recoveryCodes: string[] }).recoveryCodes;
    assert.equal(recovery.length, 10);
    const [stored] = await raw!`select totp_sealed, recovery_hashes from staff_users where id = 'zainab'`;
    assert.ok(!stored.totp_sealed.includes(secret), "the secret is kept encrypted");
    assert.ok(!stored.recovery_hashes.includes(recovery[0]), "recovery codes only as hashes");

    // Signing in: the password gives a ticket, not a session; a wrong code is refused; the next code signs in.
    const first = await auth.signIn(sql!, zainab.email, pw, null);
    assert.ok(first.ok && first.twoFactor && first.ticket && !first.token);
    const wrong = await inRequest(() => auth.finishSignIn(sql!, first.ticket, "000000", null));
    assert.equal(wrong.ok, false);
    assert.equal((wrong as { again: boolean }).again, false);
    const used = await inRequest(() => auth.finishSignIn(sql!, first.ticket, totpCode(secret, s0), null));
    assert.equal(used.ok, false, "the code that turned it on can't be used again");
    const good = await inRequest(() => auth.finishSignIn(sql!, first.ticket, totpCode(secret, s0 + 1), null));
    assert.ok(good.ok, JSON.stringify(good));
    const me = await inRequest(() => auth.currentStaff(sql!, cookie((good as { token: string }).token)));
    assert.equal(me?.id, "zainab");
    assert.equal((await inRequest(() => auth.finishSignIn(sql!, first.ticket, totpCode(secret, s0 + 1), null))).ok, false, "a ticket works once");

    // A recovery code signs in once.
    const second = await auth.signIn(sql!, zainab.email, pw, null);
    const rec = await inRequest(() => auth.finishSignIn(sql!, (second as { ticket: string }).ticket, recovery[0].toUpperCase(), null));
    assert.ok(rec.ok);
    assert.equal((rec as { recoveryLeft: number }).recoveryLeft, 9);
    const third = await auth.signIn(sql!, zainab.email, pw, null);
    assert.equal((await inRequest(() => auth.finishSignIn(sql!, (third as { ticket: string }).ticket, recovery[0], null))).ok, false);

    // Five wrong codes end the ticket.
    const fourth = await auth.signIn(sql!, zainab.email, pw, null);
    let last: { ok: boolean; again?: boolean } = { ok: true };
    for (let i = 0; i < 5; i++) last = await inRequest(() => auth.finishSignIn(sql!, (fourth as { ticket: string }).ticket, "111111", null));
    assert.deepEqual([last.ok, last.again], [false, true]);
    await raw!`delete from login_attempts where email like '%yourbank.example'`;

    // A reset link by email chooses a new password but can't skip the code.
    const tok = "reset-token-for-test-0123456789";
    const { createHash } = await import("node:crypto");
    await raw!`insert into password_resets (tenant_id, staff_id, email, token_hash, practice, expires_at)
      values ('demo', 'zainab', ${zainab.email}, ${createHash("sha256").update(tok).digest("hex")}, true, ${new Date(Date.now() + 3_600_000)})`;
    const done = await pr.completePasswordReset(sql!, tok, "brand-new-pass-1", null);
    assert.ok(done.ok, JSON.stringify(done));
    assert.equal((done as { token: string | null }).token, null, "no session without the code");
    await raw!`update staff_users set password_hash = ${await auth.hashPassword(pw)} where id = 'zainab'`;
    await raw!`delete from login_attempts where email like '%yourbank.example'`;

    // Required for everyone: Bayo (no two-factor) signs in, but every screen refuses him until he sets it up.
    assert.ok((await withTenant("demo", () => tf.setRequired(sql!, zainab, true))).ok);
    const b = await auth.signIn(sql!, bayo.email, pw, null);
    const bReq = cookie((b as { token: string }).token);
    const bMe = await inRequest(() => auth.currentStaff(sql!, bReq));
    assert.equal(bMe?.must_two_factor, true);
    const refused = await inRequest(() => auth.requirePermission(sql!, bReq, "inbox_view"));
    assert.ok(refused instanceof Response && refused.status === 403);
    await withTenant("demo", () => tf.startTwoFactor(sql!, bayo));
    const bSecret = await secretOf("bayo");
    assert.ok((await withTenant("demo", () => tf.confirmTwoFactor(sql!, bayo, totpCode(bSecret, stepAt())))).ok);
    const allowed = await inRequest(() => auth.requirePermission(sql!, bReq, "inbox_view"));
    assert.ok(!(allowed instanceof Response));
    // Can't turn it off while required.
    assert.match((await withTenant("demo", () => tf.turnOffTwoFactor(sql!, bayo, totpCode(bSecret, stepAt() + 1)))).error!, /requires/);

    // Lost phone: an admin resets it (not their own); he is signed out and sets it up again.
    assert.equal((await withTenant("demo", () => tf.resetTwoFactor(sql!, zainab, "zainab"))).ok, false);
    assert.ok((await withTenant("demo", () => auth.updateMember(sql!, zainab, "bayo", { resetTwoFactor: true }))).ok);
    assert.equal(await inRequest(() => auth.currentStaff(sql!, bReq)), null, "signed out");
    const [bRow] = await raw!`select totp_on_at, recovery_hashes from staff_users where id = 'bayo'`;
    assert.deepEqual([bRow.totp_on_at, bRow.recovery_hashes], [null, []]);
    const team = await withTenant("demo", () => auth.listTeam(sql!));
    assert.equal(team.find((m) => m.id === "zainab")?.two_factor, true);

    // Not required any more: Zainab can turn hers off, with a code.
    assert.ok((await withTenant("demo", () => tf.setRequired(sql!, zainab, false))).ok);
    assert.equal((await withTenant("demo", () => tf.turnOffTwoFactor(sql!, zainab, "000000"))).ok, false);
    assert.ok((await withTenant("demo", () => tf.turnOffTwoFactor(sql!, zainab, recovery[1]))).ok);
    const back = await auth.signIn(sql!, zainab.email, pw, null);
    assert.ok(back.ok && back.token);
    const logs = await raw!`select summary from audit_log where tenant_id = 'demo' and tool = 'console_account' and summary like '%two-factor%'`;
    assert.ok(logs.length >= 5);
  } finally {
    await raw!`delete from password_resets where email like '%yourbank.example'`;
    await raw!`update tenants set require_two_factor = false where id = 'demo'`;
    await raw!`update staff_users set totp_sealed = null, totp_pending_sealed = null, totp_on_at = null, totp_last_step = null, recovery_hashes = '{}' where tenant_id = 'demo'`;
    await raw!`delete from sign_in_challenges`;
    await raw!`delete from login_attempts where email like '%yourbank.example'`;
    await seed(raw!, new Date());
  }
});
