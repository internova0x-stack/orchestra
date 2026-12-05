import { createHash, randomBytes } from "node:crypto";
import QRCode from "qrcode";
import type { Sql } from "../db.ts";
import { acrossClients } from "../tenant.ts";
import { openCreds, sealCreds } from "../crm/credentials.ts";
import { CHALLENGE_MINUTES, CHALLENGE_TRIES, DIGITS, ISSUER, STEP_SECONDS, base32, matchCode, newRecoveryCodes, recoveryHash } from "../twoFactor.ts";
import type { OpsUser } from "./auth.ts";

// Two-factor sign-in for the back office (Dec 5, Tomi: "build the back office 2FA", the launch blocker: the back office sees
// every client). The same authenticator-app codes and one-use recovery codes as the console (lib/twoFactor.ts), on the
// Orkestra team's own accounts, and required for everyone: a team member without it, after their password, sees only the
// set-up screen until it's on. It can't be turned off. Someone who lost their phone signs in with a recovery code, or an
// Owner or Admin resets it on the Team page (only an Owner resets an Owner's); an Owner who lost both resets it with
// their password from the console (resetOwnerFromConsole). Everything is written to the access log.

const sha = (s: string) => createHash("sha256").update(s).digest("hex");

interface Row { id: string; name: string; email: string; totp_sealed: string | null; totp_pending_sealed: string | null; totp_on_at: Date | null; totp_last_step: string | null; recovery_hashes: string[] }
const row = (sql: Sql, id: string) => acrossClients(async () => {
  const [u] = await sql<Row[]>`select id, name, email, totp_sealed, totp_pending_sealed, totp_on_at, totp_last_step, recovery_hashes from ops_users where id = ${id}`;
  return u;
});

async function log(sql: Sql, who: { id: string | null; name: string }, action: string, detail: string | null = null) {
  const { logAccess } = await import("./auth.ts");
  await logAccess(sql, who, action, { detail });
}

/** An authenticator code (once per time step) or a recovery code (once). Saves what was used. */
async function useCode(sql: Sql, u: Row, typed: unknown): Promise<"code" | "recovery" | null> {
  if (typeof typed !== "string" || typed.length > 40) return null;
  const secret = openCreds(u.totp_sealed)?.secret;
  return acrossClients(async () => {
    if (secret && /^\s*\d{3}\s?\d{3}\s*$/.test(typed)) {
      const step = matchCode(secret, typed, u.totp_last_step === null ? null : Number(u.totp_last_step));
      if (step === null) return null;
      const [won] = await sql`update ops_users set totp_last_step = ${step} where id = ${u.id} and (totp_last_step is null or totp_last_step < ${step}) returning id`;
      return won ? "code" : null;
    }
    const h = recoveryHash(typed);
    if (!u.recovery_hashes.includes(h)) return null;
    const [won] = await sql`update ops_users set recovery_hashes = array_remove(recovery_hashes, ${h}) where id = ${u.id} and ${h} = any(recovery_hashes) returning id`;
    return won ? "recovery" : null;
  });
}

/** On since when, and how many recovery codes are left. */
export async function opsTwoFactorStatus(sql: Sql, me: OpsUser) {
  const u = await row(sql, me.id);
  return { on: Boolean(u?.totp_on_at), since: u?.totp_on_at ?? null, recoveryLeft: u?.recovery_hashes.length ?? 0 };
}

/** Start setting it up: a new secret (kept until confirmed), as a QR code and a key to type. */
export async function startOpsTwoFactor(sql: Sql, me: OpsUser) {
  const u = await row(sql, me.id);
  if (!u) return { ok: false as const, error: "No such account." };
  if (u.totp_on_at) return { ok: false as const, error: "Two-factor is already on. To move it to another phone, ask an Owner or Admin to reset it." };
  const secret = base32(randomBytes(20));
  await acrossClients(async () => { await sql`update ops_users set totp_pending_sealed = ${sealCreds({ secret })} where id = ${u.id}`; });
  const label = `${ISSUER} back office:${u.email}`;
  const uri = `otpauth://totp/${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(`${ISSUER} back office`)}&algorithm=SHA1&digits=${DIGITS}&period=${STEP_SECONDS}`;
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1, errorCorrectionLevel: "M" });
  return { ok: true as const, key: secret.replace(/(.{4})/g, "$1 ").trim(), qr };
}

/** Confirm with the first code: it's on, and the recovery codes are shown once. */
export async function confirmOpsTwoFactor(sql: Sql, me: OpsUser, code: unknown) {
  const u = await row(sql, me.id);
  const secret = openCreds(u?.totp_pending_sealed ?? null)?.secret;
  if (!u || !secret) return { ok: false as const, error: "Start again: press Set up two-factor." };
  const step = typeof code === "string" ? matchCode(secret, code, null) : null;
  if (step === null) return { ok: false as const, error: "That code doesn't match. Check the time on your phone is set automatically, and type the newest code." };
  const codes = newRecoveryCodes();
  await acrossClients(async () => {
    await sql`update ops_users set totp_sealed = totp_pending_sealed, totp_pending_sealed = null, totp_on_at = now(), totp_last_step = ${step},
      recovery_hashes = ${codes.map(recoveryHash)} where id = ${u.id}`;
  });
  await log(sql, me, "turned on two-factor sign-in");
  return { ok: true as const, recoveryCodes: codes };
}

/** New recovery codes (the old ones stop working), with a current code. */
export async function newOpsRecovery(sql: Sql, me: OpsUser, code: unknown) {
  const u = await row(sql, me.id);
  if (!u?.totp_on_at) return { ok: false as const, error: "Two-factor isn't on." };
  if (!(await useCode(sql, u, code))) return { ok: false as const, error: "That code doesn't match." };
  const codes = newRecoveryCodes();
  await acrossClients(async () => { await sql`update ops_users set recovery_hashes = ${codes.map(recoveryHash)} where id = ${u.id}`; });
  await log(sql, me, "replaced their two-factor recovery codes");
  return { ok: true as const, recoveryCodes: codes };
}

/** Clears someone's two-factor and ends their sessions: they set it up again at their next sign-in. */
export async function clearOpsTwoFactor(sql: Sql, id: string) {
  await acrossClients(async () => {
    await sql`update ops_users set totp_sealed = null, totp_pending_sealed = null, totp_on_at = null, totp_last_step = null, recovery_hashes = '{}' where id = ${id}`;
    await sql`delete from ops_sessions where ops_user_id = ${id}`;
    await sql`delete from ops_sign_in_challenges where ops_user_id = ${id}`;
  });
}

/** After the right password, for someone with two-factor on: a one-use ticket for the second step. */
export async function startOpsChallenge(sql: Sql, id: string): Promise<string> {
  const ticket = randomBytes(32).toString("base64url");
  await acrossClients(async () => {
    await sql`delete from ops_sign_in_challenges where ops_user_id = ${id} or expires_at < now()`;
    await sql`insert into ops_sign_in_challenges (token_hash, ops_user_id, expires_at) values (${sha(ticket)}, ${id}, ${new Date(Date.now() + CHALLENGE_MINUTES * 60_000)})`;
  });
  return ticket;
}

/** The second step: the ticket and a code. The member's id when it matches; a reason otherwise. */
export async function answerOpsChallenge(sql: Sql, ticket: unknown, code: unknown) {
  if (typeof ticket !== "string" || ticket.length > 100) return { ok: false as const, again: true, error: "Sign in again." };
  const [c] = await acrossClients(async () => sql<{ ops_user_id: string; wrong: number; expired: boolean }[]>`
    select ops_user_id, wrong, expires_at < now() as expired from ops_sign_in_challenges where token_hash = ${sha(ticket)}`);
  if (!c || c.expired) return { ok: false as const, again: true, error: "That took too long. Sign in again." };
  const u = await row(sql, c.ops_user_id);
  if (!u?.totp_on_at) return { ok: false as const, again: true, error: "Sign in again." };
  const used = await useCode(sql, u, code);
  if (!used) {
    const wrong = c.wrong + 1;
    await acrossClients(async () => {
      if (wrong >= CHALLENGE_TRIES) await sql`delete from ops_sign_in_challenges where token_hash = ${sha(ticket)}`;
      else await sql`update ops_sign_in_challenges set wrong = ${wrong} where token_hash = ${sha(ticket)}`;
    });
    await log(sql, { id: u.id, name: u.name }, "sign-in failed: wrong two-factor code");
    return wrong >= CHALLENGE_TRIES
      ? { ok: false as const, again: true, error: "Too many wrong codes. Sign in again." }
      : { ok: false as const, again: false, error: "That code doesn't match. Type the newest code from your app, or a recovery code." };
  }
  await acrossClients(async () => { await sql`delete from ops_sign_in_challenges where token_hash = ${sha(ticket)}`; });
  const left = used === "recovery" ? u.recovery_hashes.length - 1 : null;
  if (used === "recovery") await log(sql, { id: u.id, name: u.name }, "signed in with a two-factor recovery code", `${left} left`);
  return { ok: true as const, id: u.id, name: u.name, recoveryLeft: left };
}
