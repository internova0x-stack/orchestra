// Console password reset (Dec 4, Tomi: "Clients should have a traditional password recovery flow"): a one-use link
// emailed to the account's own address.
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

test("console password reset: emailed one-use link, same answer for unknown emails, limited, ends other sessions", { skip }, async () => {
  const pr = await import("../lib/passwordReset.ts");
  const auth = await import("../lib/auth.ts");
  await seed(raw!, new Date());
  const email = "ada@client.example";
  await raw!`delete from password_resets`;
  await raw!`delete from login_attempts`;
  await raw!`insert into staff_users (tenant_id, id, name, email, role, password_hash, must_change)
    values ('demo', 'ada-reset', 'Ada Client', ${email}, 'operations_admin', ${await auth.hashPassword("old-password-1")}, false)`;
  const env = { token: process.env.POSTMARK_SERVER_TOKEN, from: process.env.ORCHESTRA_NOTIFY_FROM, url: process.env.ORCHESTRA_PUBLIC_URL };
  const sent: { To: string; Subject: string; TextBody: string; From: string }[] = [];
  const fetcher = (async (_u: string, init: { body: string }) => {
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify({ MessageID: "m-1" }), { status: 200, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  try {
    // Practice mode (no sender set): recorded, nothing sent.
    delete process.env.POSTMARK_SERVER_TOKEN;
    delete process.env.ORCHESTRA_NOTIFY_FROM;
    assert.deepEqual(await pr.requestPasswordReset(sql!, email, fetcher), { ok: true, sent: false, practice: true });
    assert.equal(sent.length, 0);

    process.env.POSTMARK_SERVER_TOKEN = "test-token";
    process.env.ORCHESTRA_NOTIFY_FROM = "no-reply@orkestra.example";
    process.env.ORCHESTRA_PUBLIC_URL = "https://console.orkestra.example";
    // Unknown, sample-team and badly written emails get the same answer and nothing is sent.
    for (const e of ["nobody@client.example", "zainab@yourbank.example", "not an email"]) assert.deepEqual(await pr.requestPasswordReset(sql!, e, fetcher), { ok: true });
    assert.equal(sent.length, 0);

    // A real account: emailed to its own address, with a link to /reset/{token}; the earlier link is replaced.
    const signed = await auth.signIn(sql!, email, "old-password-1", null);
    assert.ok(signed.ok);
    const oldCookie = `${auth.SESSION_COOKIE}=${(signed as { token: string }).token}`;
    assert.deepEqual(await pr.requestPasswordReset(sql!, ` ${email.toUpperCase()} `, fetcher), { ok: true, sent: true, practice: false });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].To, email);
    assert.equal(sent[0].From, "no-reply@orkestra.example");
    const token = sent[0].TextBody.match(/https:\/\/console\.orkestra\.example\/reset\/([A-Za-z0-9_-]+)/)![1];
    assert.equal((await raw!`select count(*)::int as n from password_resets where token_hash = ${token}`)[0].n, 0, "only the hash is kept");

    // The link: wrong tokens don't work; a weak password is refused and the link survives it.
    assert.equal(await pr.resetFor(sql!, "x".repeat(43)), null);
    assert.equal((await pr.resetFor(sql!, token))!.email, email);
    assert.match((await pr.completePasswordReset(sql!, token, "short", null) as { error: string }).error, /10 characters/);
    for (let i = 0; i < 5; i++) await auth.signIn(sql!, email, "wrong-password-1", null);
    const done = await pr.completePasswordReset(sql!, token, "new-password-2", null);
    assert.ok(done.ok && done.token, "signed in with the new password");
    assert.equal(await auth.currentStaff(sql!, new Request("https://orc.example/", { headers: { cookie: oldCookie } })), null, "other sessions end");
    assert.ok((await auth.signIn(sql!, email, "new-password-2", null)).ok, "the lock is lifted");
    assert.equal((await auth.signIn(sql!, email, "old-password-1", null)).ok, false);
    // One use.
    assert.equal(await pr.resetFor(sql!, token), null);
    assert.equal((await pr.completePasswordReset(sql!, token, "another-pass-3", null)).ok, false);

    // At most RESETS_PER_HOUR links an hour for one email (two so far, the practice one included): one more is sent.
    for (let i = 0; i < 3; i++) await pr.requestPasswordReset(sql!, email, fetcher);
    assert.equal(sent.length, pr.RESETS_PER_HOUR - 1);
    // An expired link doesn't work.
    const last = sent.at(-1)!.TextBody.match(/\/reset\/([A-Za-z0-9_-]+)/)![1];
    await raw!`update password_resets set expires_at = now() - interval '1 minute' where staff_id = 'ada-reset' and used_at is null and cancelled_at is null`;
    assert.equal(await pr.resetFor(sql!, last), null);
    const log = await raw!`select summary from audit_log where tool = 'console_account' and summary like ${"%Ada Client%"}`;
    assert.ok(log.some((r) => /chose a new password/.test(r.summary)) && log.some((r) => /reset link .* emailed/.test(r.summary)));
  } finally {
    for (const [k, v] of [["POSTMARK_SERVER_TOKEN", env.token], ["ORCHESTRA_NOTIFY_FROM", env.from], ["ORCHESTRA_PUBLIC_URL", env.url]] as const) {
      if (v === undefined) delete process.env[k]; else process.env[k] = v;
    }
    await raw!`delete from password_resets`;
    await raw!`delete from login_attempts`;
    await raw!`delete from staff_sessions where staff_id = 'ada-reset'`;
    await raw!`delete from staff_users where id = 'ada-reset'`;
  }
});
