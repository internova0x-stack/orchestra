import { createHash, randomBytes } from "node:crypto";
import type { Sql } from "./db.ts";
import { hashPassword, passwordProblem, signIn } from "./auth.ts";
import { consoleUrl, notifyReady } from "./caseEmails.ts";
import { postmark } from "./email/provider.ts";
import { acrossClients, useTenant } from "./tenant.ts";

// Console password reset (Dec 4, Tomi: "Forgot password on the console is for clients. Clients should have a traditional
// password recovery flow"). Someone who forgot their console password types their work email; if it belongs to an active
// account, a one-use link valid for an hour is emailed to that address (Orkestra's own sender, ORCHESTRA_NOTIFY_FROM
// through Postmark; without them, practice mode: recorded, not sent). The answer is the same whether or not the email has
// an account. Choosing a new password ends the account's other sessions and lifts the sign-in lock. An admin can still
// give a temporary password on the Team page.

export const RESET_MINUTES = 60;
/** Links one email may ask for in an hour (more are quietly not sent). */
export const RESETS_PER_HOUR = 3;

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const cleanEmail = (e: unknown) => (typeof e === "string" ? e.trim().toLowerCase().slice(0, 200) : "");

type Fetch = typeof fetch;

/** Ask for a reset link. Always the same answer, so it never says whether an email has an account. */
export async function requestPasswordReset(sql: Sql, emailRaw: unknown, fetcher: Fetch = fetch): Promise<{ ok: true; sent?: boolean; practice?: boolean }> {
  const email = cleanEmail(emailRaw);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: true };
  const token = randomBytes(32).toString("base64url");
  // Across clients: an email is one console account on the whole platform, and it is how the account's client is found.
  const made = await acrossClients(() => sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(4232)`;
    const [u] = await tx<{ id: string; name: string; tenant_id: string; active: boolean; demo: boolean }[]>`
      select id, name, tenant_id, active, demo from staff_users where tenant_id is not null and email = ${email}`;
    // The sample team are invented people (their addresses aren't real): never.
    if (!u || !u.active || u.demo) return null;
    const [{ n }] = await tx<{ n: number }[]>`select count(*)::int as n from password_resets
      where tenant_id = ${u.tenant_id} and email = ${email} and created_at > now() - interval '1 hour'`;
    if (n >= RESETS_PER_HOUR) return null;
    await tx`update password_resets set cancelled_at = now() where tenant_id = ${u.tenant_id} and staff_id = ${u.id} and used_at is null and cancelled_at is null`;
    await tx`insert into password_resets (tenant_id, staff_id, email, token_hash, practice, expires_at)
      values (${u.tenant_id}, ${u.id}, ${email}, ${sha(token)}, ${!notifyReady()}, ${new Date(Date.now() + RESET_MINUTES * 60_000)})`;
    return u;
  }));
  if (!made) return { ok: true };
  useTenant(made.tenant_id, "password reset");
  const practice = !notifyReady();
  const link = `${consoleUrl()}/reset/${token}`;
  const body = [
    `Hello ${made.name},`,
    "",
    "Someone asked to reset the password for your Orkestra support console account. To choose a new one, open this link:",
    "",
    link,
    "",
    `It works once, for ${RESET_MINUTES} minutes. If you didn't ask for this, ignore this email: your password hasn't changed.`,
  ].join("\n");
  let error: string | null = null;
  if (!practice) {
    await postmark(fetcher).send({ from: process.env.ORCHESTRA_NOTIFY_FROM!.trim(), to: email, subject: "Reset your Orkestra password", text: body, headers: {} })
      .catch((err: Error) => { error = err.message.slice(0, 150); });
  }
  const who = email.replace(/^(.).*(@.*)$/, "$1•••$2");
  await acrossClients(async () => sql`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${made.tenant_id}, 'identity', 'console_account',
    ${`password reset link for ${made.name} (${who}) · ${error ? "not sent" : practice ? "practice: recorded, not sent" : "emailed"}`}, ${made.name})`);
  return { ok: true, sent: !error && !practice, practice };
}

/** The reset behind a link, if it can still be used. Across clients: the link is how the request's client is found. */
export async function resetFor(sql: Sql, token: string) {
  if (!token || token.length < 20 || token.length > 100) return null;
  return acrossClients(async () => {
    const [r] = await sql<{ id: number; tenant_id: string; staff_id: string; email: string; name: string }[]>`
      select r.id, r.tenant_id, r.staff_id, r.email, u.name from password_resets r
      join staff_users u on u.tenant_id = r.tenant_id and u.id = r.staff_id and u.active
      where r.token_hash = ${sha(token)} and r.used_at is null and r.cancelled_at is null and r.expires_at > now()`;
    if (!r) return null;
    useTenant(r.tenant_id, "password reset");
    return r;
  });
}

/** Choose the new password: the link is used up, other sessions end, the sign-in lock is lifted, and they're signed in. */
export async function completePasswordReset(sql: Sql, token: string, password: unknown, ua: string | null) {
  const gone = { ok: false as const, error: "This link has been used, has expired or was replaced. Ask for a new one from the sign-in page." };
  const r = await resetFor(sql, token);
  if (!r) return gone;
  const bad = passwordProblem(password);
  if (bad) return { ok: false as const, error: bad };
  const hash = await hashPassword(password as string);
  const done = await acrossClients(() => sql.begin(async (tx) => {
    const used = await tx`update password_resets set used_at = now() where tenant_id = ${r.tenant_id} and id = ${r.id} and used_at is null and cancelled_at is null returning id`;
    if (!used.length) return false;
    await tx`update staff_users set password_hash = ${hash}, must_change = false where tenant_id = ${r.tenant_id} and id = ${r.staff_id}`;
    await tx`delete from staff_sessions where tenant_id = ${r.tenant_id} and staff_id = ${r.staff_id}`;
    await tx`delete from login_attempts where email = ${r.email} and not ok`;
    await tx`insert into audit_log (tenant_id, kind, tool, summary, staff) values (${r.tenant_id}, 'identity', 'console_account',
      ${`${r.name} chose a new password from a reset link`}, ${r.name})`;
    return true;
  }));
  if (!done) return gone;
  const s = await signIn(sql, r.email, password, ua);
  return { ok: true as const, token: s.ok && s.token ? s.token : null };
}
